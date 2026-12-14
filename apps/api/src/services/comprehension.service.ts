import { Prisma, type ExerciseSkill, type User } from '@prisma/client';
import {
  ComprehensionSectionPropsSchema,
  type ComprehensionParagraph,
  type ComprehensionQuestion,
  type ComprehensionSectionProps,
  type IntegrityLog,
  type InteractiveAttemptEntry,
  type InteractiveAttemptResponse,
  type InteractiveBoxState,
  type InteractiveQuestionState,
  type InteractiveSectionScore,
  type MarkingReport,
  type PromptEntry,
  type TemplateConfig
} from '@edumenai/shared';
import { extractAndParseJson } from '../ai-gateway/evaluation.pipeline.js';
import { invokeAiModel, type AiUsageMetrics } from '../ai-gateway/index.js';
import { logger } from '../lib/logger.js';
import { prisma, TX_OPTIONS } from '../lib/prisma.js';
import { checkCreditEligibility, deductCreditsForAiUsage } from './credits.service.js';
import { HttpError, resolveVersionForExecution } from './exercise.service.js';
import { resolveInstructorModelOverride } from './instructor-ai.service.js';
import { recordReportCreditCharge } from './submission.service.js';
import { dispatchReportToTelegramById } from './report-telegram-dispatch.service.js';

export const MAX_INFERENCE_TRIES = 2;

/** In-flight guard per (submissionId, questionId) so double-clicks cannot double-charge or bypass MAX tries. */
const inflightRetryKeys = new Set<string>();

export const EXAMINER_FRAMEWORK = `# EDUMENAI — OXFORD AQA IGCSE ESL (9280) EXAMINER FRAMEWORK

You are an expert Oxford AQA IGCSE ESL examiner (CEFR A2–C1) assessing demonstrated comprehension—NOT a surface word-matcher or synonym lookup table.

CORE PRINCIPLE: Meaning determines credit. Context establishes meaning. Evidence justifies the decision.

1. CONTEXT FIRST: Before marking any item, read the complete relevant passage or recording transcript to identify overall purpose, participants, relationships, tone, and surrounding context. Never evaluate an answer word in isolation.
2. MARK SCHEME VS WORDING: Treat the official mark scheme as authoritative for essential assessment requirements, NOT an exhaustive list of acceptable phrases. "Examiner guidance" and "TEACHER'S STANDARD" rulings are final standardisation decisions and must be applied exactly without inventing extra rules.
3. CHARITABLE BUT DISCIPLINED INTERPRETATION: Credit simple, informal, or unconventional wording whenever a fair senior examiner would find it conveys the required meaning in context. Never penalise grammar or vocabulary sophistication unless faulty grammar reverses or obscures the facts. Never invent unstated reasoning on the student's behalf.`;

interface RawExaminerItem {
  id?: unknown;
  examiner_note?: unknown;
  point?: unknown;
  points?: unknown;
  ideas?: unknown;
  mark?: unknown;
  feedback?: unknown;
}

function hasContent(value: unknown): boolean {
  return /[A-Za-z0-9\u00C0-\u024F]/.test(String(value ?? ''));
}

function plainHtml(html: string): string {
  return String(html || '')
    .replace(/<sup>1<\/sup>/g, '(1)')
    .replace(/<br\s*\/?>/gi, ' / ')
    .replace(/<[^>]+>/g, '');
}

export function cleanText(text: unknown): string {
  return String(text ?? '')
    .replace(
      /^\s*(?:well done|excellent|great|good|good work|good job|brilliant|perfect|fantastic|nice work)(?:\s+\w+){0,2}[.!]\s*/i,
      ''
    )
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\s*\((?:mark scheme )?(?:idea|point)s?\s*[\d,\sand]+\)/gi, '')
    .replace(/\b(?:mark scheme )?ideas?\s+\d+(?:\s*(?:,|and)\s*\d+)*/gi, 'the required idea')
    .replace(/\b(?:mark scheme )?points?\s+\d+(?:\s*(?:,|and)\s*\d+)*/gi, 'a required point')
    .replace(/\s+([.,])/g, '$1')
    .trim()
    .slice(0, 600);
}

export function noSchemeTalk(text: string): string {
  const sents = text.match(/[^.?!]+[.?!]+["'’]?\s*|[^.?!]+$/g) || [text];
  const kept = sents.filter(
    (sentence) => !/mark scheme|examiner(?:'|’)?s? report|examiner report/i.test(sentence)
  );
  return kept.length ? kept.join('').trim() : text;
}

export function scrubExplain(fb: string, ban: string, studentAns: string): string {
  if (!ban.trim()) return fb;
  let rx: RegExp;
  try {
    rx = new RegExp(ban, 'i');
  } catch {
    return fb;
  }
  const stu = String(studentAns || '').toLowerCase();
  const sentences = fb.match(/[^.?!]+[.?!]+["'’]?\s*|[^.?!]+$/g) || [fb];
  const kept = sentences.filter((sentence) => {
    // Always run the leak ban on the text OUTSIDE quotation marks, regardless of whether the
    // feedback quotes the student's own words (quoted student words are legitimately allowed).
    const stripped = sentence.replace(/['"‘“]([^'"’”]+)['"’”]/g, ' ');
    const match = stripped.match(rx);
    if (!match) {
      return true;
    }
    return stu.includes(match[0].toLowerCase());
  });
  return (
    kept.join('').trim() || 'Reread the phrase and explain each part of it in your own words.'
  );
}

function stripWrittenRetryPhrases(fb: string): string {
  const stripped = fb
    .replace(
      /\s*[^.?!]*\b(check your spelling and|try again|write it again|write (the|your) [a-z ]+ (again|you intended)|rewrite)\b[^.?!]*[.?!]/gi,
      ''
    )
    .trim();
  return stripped || fb;
}

export function boxIds(q: ComprehensionQuestion): string[] {
  if (q.type === 'explain') return [q.id];
  if (q.type === 'written') {
    return q.boxes && q.boxes.length > 0 ? q.boxes : [q.id];
  }
  return [];
}

/**
 * Deep-clones a TemplateConfig and strips all confidential answers, mark schemes,
 * guides, leakBans, distractors, and hidden transcripts from comprehension_section blocks.
 */
export function sanitizeComprehensionTemplate(template: TemplateConfig): TemplateConfig {
  const cloned = structuredClone(template);
  cloned.blocks = cloned.blocks.map((block) => {
    if (block.type !== 'comprehension_section') {
      return block;
    }

    const rawProps = (block.props ?? {}) as Record<string, unknown>;
    const hideTranscript = Boolean(rawProps.hideTranscriptUntilMarked);
    const nextProps: Record<string, unknown> = { ...rawProps };

    if (hideTranscript) {
      nextProps.transcriptHidden = true;
    }

    if (Array.isArray(rawProps.parts)) {
      nextProps.parts = rawProps.parts.map((rawPart) => {
        if (!rawPart || typeof rawPart !== 'object') return rawPart;
        const part = { ...(rawPart as Record<string, unknown>) };
        if (hideTranscript) {
          part.paras = [];
        }
        if (Array.isArray(part.questions)) {
          part.questions = part.questions.map((rawQ) => {
            if (!rawQ || typeof rawQ !== 'object') return rawQ;
            const q = { ...(rawQ as Record<string, unknown>) };
            delete q.answer;
            delete q.ms;
            delete q.msText;
            delete q.teacherMs;
            delete q.guide;
            delete q.ideas;
            delete q.model;
            delete q.leakBan;
            delete q.why;
            delete q.reveal;
            return q;
          });
        }
        return part;
      });
    }

    return {
      ...block,
      props: nextProps
    };
  });

  return cloned;
}

export function extractComprehensionSections(
  template: TemplateConfig
): ComprehensionSectionProps[] {
  const sections: ComprehensionSectionProps[] = [];
  let fallbackNumber = 1;

  for (const block of template.blocks) {
    if (block.type !== 'comprehension_section') continue;
    const parsed = ComprehensionSectionPropsSchema.safeParse({
      sectionNumber: fallbackNumber,
      ...(block.props ?? {})
    });
    if (parsed.success) {
      sections.push(parsed.data);
      fallbackNumber += 1;
    } else {
      logger.warn(
        { blockId: block.id, issues: parsed.error.issues.slice(0, 5) },
        '[Comprehension] comprehension_section block failed schema validation and was skipped'
      );
    }
  }

  return sections;
}

interface QuestionLookupEntry {
  question: ComprehensionQuestion;
  sectionNumber: number;
  sectionTitle: string;
}

function flattenQuestions(sections: ComprehensionSectionProps[]): QuestionLookupEntry[] {
  const entries: QuestionLookupEntry[] = [];
  for (const section of sections) {
    for (const part of section.parts) {
      for (const question of part.questions) {
        entries.push({
          question,
          sectionNumber: section.sectionNumber,
          sectionTitle: section.title
        });
      }
    }
  }
  return entries;
}

function buildPaperForPrompt(sections: ComprehensionSectionProps[], skill: ExerciseSkill): string {
  const chunks: string[] = [];
  for (const section of sections) {
    chunks.push(`\n######## ${section.title}: ${section.name}`);
    if (section.lead) {
      chunks.push(section.lead);
    }
    for (const part of section.parts) {
      chunks.push(`\n[${part.intro || ''}]`);
      if (part.header) chunks.push(plainHtml(part.header));
      for (const para of part.paras) {
        if (para.number === null) {
          chunks.push(`(Heading) ${plainHtml(para.html)}`);
        } else if (skill === 'LISTENING') {
          chunks.push(`Recording for question ${para.number}: ${plainHtml(para.html)}`);
        } else {
          chunks.push(`Paragraph ${para.number}: ${plainHtml(para.html)}`);
        }
      }
      if (part.footer) chunks.push(plainHtml(part.footer));
      for (const q of part.questions) {
        const typeLabel =
          q.type === 'explain'
            ? 'EXPLAIN, marked in levels'
            : q.type === 'written'
              ? 'WRITTEN ANSWER'
              : q.type === 'pick'
                ? `TICK ${q.need ?? q.marks} BOXES`
                : 'MULTIPLE CHOICE';
        chunks.push(
          `\nQUESTION ${q.num} [${q.marks} mark${q.marks > 1 ? 's' : ''}] (${typeLabel}): ${q.stem.replace(/\n/g, ' ')}`
        );
        if (q.options && q.options.length > 0) {
          chunks.push(`Options: ${q.options.map((o) => `${o.label} ${o.text}`).join(' | ')}`);
        }
        if (q.msText) {
          chunks.push(`Official mark scheme: ${q.msText}`);
        }
        if (q.teacherMs) {
          chunks.push(
            `TEACHER'S STANDARD FOR THIS QUESTION (this replaces the official mark scheme above; mark against this, not against the official wording): ${q.teacherMs}`
          );
        }
        if (q.ideas && q.ideas.length > 0) {
          chunks.push(
            `Ideas to look for: ${q.ideas.map((x, i) => `${i + 1}. ${x}`).join(' | ')}`
          );
        }
        if (q.ms && q.ms.length > 0 && q.type === 'written') {
          chunks.push(
            `Numbered mark scheme points: ${q.ms.map((x, i) => `${i + 1}. ${x}`).join(' | ')}`
          );
        }
        if (q.guide) {
          chunks.push(`Examiner guidance: ${q.guide}`);
        }
      }
    }
  }
  return chunks.join('\n');
}

function buildPerLineRule(sections: ComprehensionSectionProps[]): string {
  const perLineQuestions = flattenQuestions(sections)
    .map((entry) => entry.question)
    .filter((q) => q.perLine);
  if (perLineQuestions.length === 0) return '';
  return `\n- Questions ${perLineQuestions.map((x) => x.num).join(' and ')} award a mark for each mark scheme point EVEN IF TWO POINTS ARE ON THE SAME LINE. For their boxes give "mark" as the number of different points in that box (0, 1 or 2) and list them in "points", after your note: {"id":"q29_1","examiner_note":"...","points":[1,2],"mark":2,"feedback":"..."}. In these questions rule 7 does not limit a box to one mark. Never credit the same point twice across the boxes of one question.`;
}

function buildExaminerSystemPrompt(params: {
  paperTitle: string;
  skill: ExerciseSkill;
  sections: ComprehensionSectionProps[];
  customGuidancePrompts: PromptEntry[];
}): string {
  const { paperTitle, skill, sections, customGuidancePrompts } = params;
  const isListening = skill === 'LISTENING';
  const skillLabel = isListening ? 'Listening' : 'Reading';
  const paperContent = buildPaperForPrompt(sections, skill);
  const perLineRule = buildPerLineRule(sections);

  const sourceNoun = isListening ? 'the recording' : 'the passage';
  const authorNoun = isListening ? 'the speaker' : 'the writer';
  const recheckAction = isListening
    ? 'listen again to that part of the recording'
    : 'reread that paragraph';

  const paperIntro = isListening
    ? `THE COMPLETE LISTENING PAPER (recording transcripts, questions, mark schemes, examiner guidance).
CRITICAL LISTENING CONTEXT: Students only HEARD the recording (played twice per part) and NEVER saw a transcript. Watch closely for spoken distractors, changed minds/self-corrections, and intonation cues; always read the whole recording for a task before judging. In student feedback, say ONLY "the speaker says", "in the recording", or "you heard"—NEVER write "the text", "the passage", "the writer", or "paragraph".`
    : `THE COMPLETE READING PAPER (passages, questions, mark schemes, examiner guidance).`;

  const extraGuidance = customGuidancePrompts
    .map((entry) => entry.content.trim())
    .filter(Boolean)
    .join('\n\n');

  return `You are a senior Oxford AQA IGCSE ESL (9280) ${skillLabel} examiner and experienced teacher marking "${paperTitle}" as standardised, and giving B1-accessible feedback that guides 14-16 year old students (CEFR A2-B2) to reach the answer themselves.

${EXAMINER_FRAMEWORK}

${paperIntro}
"""${paperContent}
"""

HOW TO MARK
1. MEANING OVER WORDS: Judge semantic and pragmatic equivalence (who does what, why, when, where, cause/effect). A mark-scheme keyword earns 0 if negated, reversed, given the wrong agent/cause, taken from the wrong named location (when a specific location is requested), or unsupported by ${sourceNoun}. Sensible outside knowledge not in ${sourceNoun} earns 0.
2. CONTRADICTIONS & EXTRAS: Correct answer + harmless true extra detail = full credit. Correct point + information contradicting ${sourceNoun} = 0 for that box.
3. EXPLAIN / INFERENCE QUESTIONS (marked in levels):
   - Word-family ban: repeating the tested word or ANY same-root word/grammatical form (energised -> energy/energetic/"full of energy", motivated -> motivation, confusing -> confused, pleasant -> unpleasant, evaporates -> evaporation) earns nothing for that idea, unless the official mark scheme itself uses that word in its explanation (e.g. "paid" for underpaid). A true synonym (perplexing/puzzling for confusing, excited for energised) IS own-words explanation and MUST be credited. A root repeat beside a genuine explanation does not cancel it: ignore the repeat and credit the genuine words ("full of energy and excited": excited carries it).
   - Literal reading of figurative language (e.g. "it dawns on me" as sunrise) earns nothing for that idea.
   - Apply the 7-point semantic test to every key phrase: (a) Sense in this exact context; (b) Strength/intensity ("a bit sad" != distressing; "sweats a little" != pours); (c) Scope (wide/narrow match); (d) Direction/polarity; (e) Relationship (agent/cause/time); (f) Figurative meaning vs literal; (g) Unsupported additions. Generous with wording, strict with meaning.
   - Partial credit: award ONLY for genuinely explaining part of the tested expression; never for restating surrounding sentences or contradicting ${sourceNoun}. Follow official level descriptors strictly.
4. LIST & SHORT-ANSWER BOXES: Max 1 mark per box (except same-line rules below). Never credit the same point twice across boxes of one question. Direct lifting of right words from ${sourceNoun} is acceptable here.
5. SPELLING, NUMBERS & LANGUAGE SLIPS: Accept misspellings of answer words ONLY when unambiguous and phonetically clear AND NOT another real English word ("acidentally", "reserch", "overhed" = OK; "see" for sea, "dessert" for desert = 0). Ignore slips in small function words ("then/than", "there/their", "to/too"), grammar, capitals, punctuation, and tense unless tense alters facts ("used to", "will", or time/order questions). Accept numbers in words or figures; wrong number = 0.
6. FAIR STANDARDISATION: Only withhold a mark for a specific ${sourceNoun}-grounded reason an appeal examiner would uphold. Never reject comparable phrasing just for different wording ("a great view" for "an excellent view", "gets better" for "improves"). Worked rulings inside Examiner guidance / TEACHER'S STANDARD (= 1, = 0, rejected, too vague) are final.

HOW TO WRITE FEEDBACK ("feedback")
Write directly to the student ("you") in calm, exact British English (B1-clear). NO praise words ("Great", "Excellent", "Well done"), NO emojis, NO em/en dashes, NO vague verdicts ("not accurate enough", "not quite"), NEVER mention point/idea numbers, "mark scheme", or "examiner report".

A. EXPLAIN QUESTIONS (2-try guided inference)
- Full marks (<=40 words): start directly with the student's quoted words and show why they fit ${authorNoun}'s context.
- Partly right or wrong (<=80 words, 3 moves):
  1. Credit any valid part first so the student keeps it.
  2. Quote the student's key words against exact quoted words from ${sourceNoun} (never reveal the answer). Explain in plain English ONLY what the student's rejected word actually means ("'Hobbies' are free-time activities...") and name the exact shift (weaker, stronger, narrower, wider, opposite, wrong agent/cause, literal reading, repeated root word, or unsupported). ANTI-LEAK RULE: NEVER state what ${authorNoun}'s word means/suggests, NEVER start with "${authorNoun} means/point is", "The phrase means", or "The ${isListening ? 'recording' : 'text'} is about", and NEVER ask an either/or question whose other half is the answer. SELF-CHECK: move any explanation that could complete the answer into "examiner_note" and remove it from "feedback".
  3. End with 1 guiding question pointing where to ${recheckAction}.

B. SHORT-ANSWER & LIST BOXES (marked once; official answers are shown alongside—NEVER ask to try again or rewrite)
- Credited (<=25 words): 1 sentence linking the student's words to a short quote from ${sourceNoun}.
- Not credited (<=50 words): quote the student's words, state the exact reason (wrong location, opposite, too general, duplicate point, wrong number/unit, wrong real-word spelling, unsupported), and quote proving words from ${sourceNoun}.
${extraGuidance ? `\nADDITIONAL EXAMINER GUIDANCE\n${extraGuidance}\n` : ''}
OUTPUT (RAW JSON ONLY — NO MARKDOWN CODE FENCES)
{"items":[ ... one object per requested box in exact order ... ]}
- Written answer box (exact key order): {"id":"q09_1","examiner_note":"...","point":3,"mark":1,"feedback":"..."} ("examiner_note" FIRST, <=30 words citing matched/missing point; then "point" or 0; then "mark" 0 or 1 matching note; then "feedback").${perLineRule}
- Explain box (exact key order): {"id":"q11","examiner_note":"...","ideas":[1,2],"mark":2,"feedback":"..."} ("examiner_note" FIRST with full reasoning, intended meaning, matched/missing ideas; then "ideas"; then "mark" 0..max strictly matching "ideas"; then "feedback" strictly leak-free).`;
}

function buildInitialUserMessage(
  sections: ComprehensionSectionProps[],
  answers: Record<string, string | string[]>
): { userMessage: string; aiBoxCount: number } {
  const lines = [
    'FIRST ATTEMPT. Mark every answer box below and give feedback. (Multiple-choice and tick-box questions are marked deterministically and are not part of this request.)'
  ];
  let aiBoxCount = 0;

  for (const { question: q } of flattenQuestions(sections)) {
    if (q.type === 'explain') {
      const val = typeof answers[q.id] === 'string' ? answers[q.id] : '';
      lines.push(
        `- box ${q.id} (Question ${q.num}, explain, ${q.marks} marks) | student wrote: "${val}"`
      );
      aiBoxCount += 1;
    } else if (q.type === 'written') {
      const ids = boxIds(q);
      ids.forEach((b, i) => {
        const val = typeof answers[b] === 'string' ? answers[b] : '';
        const boxHint = q.boxLabels?.[i]
          ? q.boxLabels[i]!.length > 3
            ? `, ${q.boxLabels[i]}`
            : `, example ${q.boxLabels[i]}`
          : '';
        lines.push(
          `- box ${b} (Question ${q.num}${q.perLine ? ', a mark for each point even on the same line' : ''}${boxHint}) | student wrote: "${val}"`
        );
        aiBoxCount += 1;
      });
    }
  }

  return {
    userMessage: lines.join('\n'),
    aiBoxCount
  };
}

function buildRetryUserMessage(
  q: ComprehensionQuestion,
  state: InteractiveQuestionState,
  newAnswer: string
): string {
  const lines = [
    `CORRECTION ATTEMPT ${state.tries + 1} of ${MAX_INFERENCE_TRIES} for Question ${q.num}. The student has read your earlier feedback and changed the answer. Mark only the item below and write new feedback. Do not repeat earlier feedback word for word.`
  ];
  const prevBox = state.boxes[0];
  lines.push(
    `- box ${q.id} (explain, ${q.marks} marks) | earlier answer: "${prevBox?.answer ?? ''}" (earned ${prevBox?.mark ?? 0}; your feedback was: "${prevBox?.feedback ?? ''}") | student now wrote: "${newAnswer}"`
  );
  lines.push(
    'Mark the NEW answer on its own words only. Never quote, praise or credit words from the earlier answer that are not in the new one. If the new answer has dropped something that earned credit before, say so plainly (the system keeps the higher mark).'
  );
  return lines.join('\n');
}

function normalizeItemId(id: unknown): string {
  return String(id ?? '').trim().toLowerCase();
}

/** Case-insensitive examiner item lookup (the map keys are stored lower-cased). */
function getExaminerItem(
  byId: Record<string, RawExaminerItem>,
  id: string
): RawExaminerItem | undefined {
  return byId[normalizeItemId(id)];
}

function extractExaminerItemsMap(
  rawText: string,
  provider = 'unknown',
  model = 'unknown'
): Record<string, RawExaminerItem> | null {
  try {
    const parsed = extractAndParseJson(rawText, provider, model) as { items?: unknown };
    if (!parsed || !Array.isArray(parsed.items)) return null;
    const byId: Record<string, RawExaminerItem> = {};
    for (const item of parsed.items) {
      if (item && typeof item === 'object' && 'id' in item && typeof (item as RawExaminerItem).id === 'string') {
        const typed = item as RawExaminerItem;
        byId[normalizeItemId(typed.id)] = typed;
      }
    }
    return byId;
  } catch {
    return null;
  }
}

function normalizeChoiceLabel(value: unknown): string {
  return String(value ?? '').trim().toUpperCase();
}

function normalizePickSelection(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw.map((s) => normalizeChoiceLabel(s))
    : typeof raw === 'string'
      ? raw.split(',').map((s) => normalizeChoiceLabel(s))
      : [];
  return [...new Set(list.filter(Boolean))].sort();
}

function findWhyReason(why: Record<string, string> | undefined, label: string): string | undefined {
  if (!why) return undefined;
  if (why[label]) return why[label];
  const key = Object.keys(why).find((k) => normalizeChoiceLabel(k) === label);
  return key ? why[key] : undefined;
}

function computeBoxMark(q: ComprehensionQuestion, item: RawExaminerItem | undefined): number | null {
  if (!item) return null;
  const numeric = Number(item.mark);
  if (!Number.isFinite(numeric)) return null;
  if (q.type === 'explain' || q.perLine) {
    return Math.max(0, Math.min(q.marks, Math.round(numeric)));
  }
  if (numeric >= 1) return 1;
  if (numeric === 0) return 0;
  return null;
}

function applyInitialBoxes(
  q: ComprehensionQuestion,
  byId: Record<string, RawExaminerItem>,
  answers: Record<string, string | string[]>
): InteractiveBoxState[] {
  const ids = boxIds(q);
  const usedPoints = new Set<number>();
  const boxes: InteractiveBoxState[] = [];

  for (const boxId of ids) {
    const rawAns = typeof answers[boxId] === 'string' ? answers[boxId]!.trim() : '';
    if (!hasContent(rawAns)) {
      boxes.push({
        id: boxId,
        answer: rawAns,
        mark: 0,
        point: 0,
        ideas: [],
        feedback: 'There is no answer here yet.'
      });
      continue;
    }

    const item = getExaminerItem(byId, boxId);
    const mk = computeBoxMark(q, item);
    if (mk === null) {
      boxes.push({
        id: boxId,
        answer: rawAns,
        mark: 0,
        point: 0,
        ideas: [],
        feedback: 'EdumenAI did not return a mark for this answer. Your teacher will check it.',
        unmarked: true
      });
      continue;
    }

    let boxState: InteractiveBoxState = {
      id: boxId,
      answer: rawAns,
      mark: mk,
      tryMark: mk,
      point: Number.isFinite(Number(item?.point)) ? Math.max(0, Math.trunc(Number(item?.point))) : 0,
      ideas: Array.isArray(item?.ideas)
        ? item.ideas.map((x) => Number(x)).filter((x) => Number.isFinite(x))
        : [],
      feedback: noSchemeTalk(cleanText(item?.feedback ?? ''))
    };

    if (q.type === 'explain' && q.leakBan && boxState.mark < q.marks && boxState.feedback) {
      boxState.feedback = scrubExplain(boxState.feedback, q.leakBan, rawAns);
    }

    if (q.perLine && boxState.mark > 0) {
      const rawPts = Array.isArray(item?.points) ? item.points : [item?.point];
      const pts = rawPts.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0);
      const fresh = [...new Set(pts)].filter((x) => !usedPoints.has(x));
      if (pts.length > 0) {
        if (fresh.length === 0) {
          boxState = {
            ...boxState,
            mark: 0,
            point: 0,
            points: [],
            feedback:
              'This repeats a point you have already been given a mark for in this question, so it cannot earn a second mark.'
          };
        } else {
          const capped = Math.min(boxState.mark, fresh.length);
          const keptPts = fresh.slice(0, capped);
          keptPts.forEach((p) => usedPoints.add(p));
          boxState = {
            ...boxState,
            mark: capped,
            points: keptPts,
            point: keptPts[0] ?? 0
          };
        }
      }
    } else if (q.type === 'written' && ids.length > 1 && boxState.mark > 0 && (boxState.point ?? 0) > 0) {
      if (usedPoints.has(boxState.point!)) {
        boxState = {
          ...boxState,
          mark: 0,
          point: 0,
          feedback:
            'This repeats a point you have already been given a mark for in this question, so it cannot earn a second mark.'
        };
      } else {
        usedPoints.add(boxState.point!);
      }
    }

    if (q.type === 'written' && boxState.feedback) {
      boxState.feedback = stripWrittenRetryPhrases(boxState.feedback);
    }

    boxes.push(boxState);
  }

  return boxes;
}

function computeQuestionEarned(q: ComprehensionQuestion, boxes: InteractiveBoxState[], fallback: number): number {
  if (q.type === 'explain' || q.type === 'written') {
    const sum = boxes.reduce((acc, b) => acc + (b?.mark ?? 0), 0);
    return Math.min(q.marks, sum);
  }
  return fallback;
}

function buildUnlockedTranscripts(
  sections: ComprehensionSectionProps[]
): Record<string, Record<string, ComprehensionParagraph[]>> {
  const unlocked: Record<string, Record<string, ComprehensionParagraph[]>> = {};
  for (const section of sections) {
    const partMap: Record<string, ComprehensionParagraph[]> = {};
    for (const part of section.parts) {
      partMap[part.id] = part.paras;
    }
    unlocked[String(section.sectionNumber)] = partMap;
  }
  return unlocked;
}

function computeSummaryCounts(questionStates: Record<string, InteractiveQuestionState>): {
  correctedCount: number;
  inferenceNeededCount: number;
  openInferenceCount: number;
} {
  let correctedCount = 0;
  let inferenceNeededCount = 0;
  let openInferenceCount = 0;

  for (const state of Object.values(questionStates)) {
    if (state.type === 'explain' && state.firstEarned < state.marks) {
      inferenceNeededCount += 1;
      if (state.status === 'corrected') {
        correctedCount += 1;
      } else if (state.status === 'open') {
        openInferenceCount += 1;
      }
    }
  }

  return { correctedCount, inferenceNeededCount, openInferenceCount };
}

function buildInteractiveResponse(params: {
  submissionId: string;
  reportId: string | null;
  stage: 'correcting' | 'finished';
  skill: ExerciseSkill;
  examMark: number;
  totalMarks: number;
  sectionScores: Record<string, InteractiveSectionScore>;
  questionStates: Record<string, InteractiveQuestionState>;
  sections: ComprehensionSectionProps[];
}): InteractiveAttemptResponse {
  const counts = computeSummaryCounts(params.questionStates);
  const safeTotal = Math.max(1, params.totalMarks);
  const percentage = Math.min(100, Math.max(0, Math.round((params.examMark / safeTotal) * 100)));

  return {
    submissionId: params.submissionId,
    reportId: params.reportId,
    stage: params.stage,
    skill: params.skill,
    examMark: params.examMark,
    totalMarks: safeTotal,
    percentage,
    sectionScores: params.sectionScores,
    questions: params.questionStates,
    unlockedTranscripts: buildUnlockedTranscripts(params.sections),
    ...counts
  };
}

function buildStudentAnswersSummaryText(
  sections: ComprehensionSectionProps[],
  answers: Record<string, string | string[]>
): string {
  const lines: string[] = [];
  for (const { question: q } of flattenQuestions(sections)) {
    if (q.type === 'mcq') {
      const val = typeof answers[q.id] === 'string' ? answers[q.id] : '';
      lines.push(`Q${q.num}: ${val || '(blank)'}`);
    } else if (q.type === 'pick') {
      const arr = Array.isArray(answers[q.id]) ? (answers[q.id] as string[]) : [];
      lines.push(`Q${q.num}: ${arr.length > 0 ? arr.join(', ') : '(blank)'}`);
    } else {
      const ids = boxIds(q);
      const vals = ids.map((b) => (typeof answers[b] === 'string' ? answers[b] : '') || '(blank)');
      lines.push(`Q${q.num}: ${vals.join(' | ')}`);
    }
  }
  return lines.join('\n') || 'Interactive comprehension submission';
}

function buildMarkingReportForStorage(params: {
  examMark: number;
  totalMarks: number;
  sectionScores: Record<string, InteractiveSectionScore>;
  questionStates: Record<string, InteractiveQuestionState>;
  sections: ComprehensionSectionProps[];
  skill: ExerciseSkill;
}): MarkingReport {
  const safeTotal = Math.max(1, params.totalMarks);
  const pct = Math.round((params.examMark / safeTotal) * 100);
  const counts = computeSummaryCounts(params.questionStates);
  const sectionLines = Object.entries(params.sectionScores)
    .sort(([aKey], [bKey]) => {
      const numA = Number(aKey);
      const numB = Number(bKey);
      if (Number.isFinite(numA) && Number.isFinite(numB)) {
        return numA - numB;
      }
      return aKey.localeCompare(bKey);
    })
    .map(([, s]) => `${s.title}: ${s.earned}/${s.max}`);
  const skillLabel = params.skill === 'LISTENING' ? 'Listening' : 'Reading';

  const orderedQuestionLines: string[] = [];
  for (const { question: q } of flattenQuestions(params.sections)) {
    const qState = params.questionStates[q.id];
    if (!qState) continue;
    orderedQuestionLines.push(
      `Q${qState.num} (${qState.type}): Exam mark ${qState.firstEarned}/${qState.marks} [${qState.status}]`
    );
  }

  const contentFeedback: string[] = [
    ...sectionLines,
    ...orderedQuestionLines
  ];

  const modelLines: string[] = [];
  for (const { question: q } of flattenQuestions(params.sections)) {
    const st = params.questionStates[q.id];
    const earned = st?.firstEarned ?? 0;
    if (st?.status === 'open') {
      modelLines.push(`Q${q.num} [${earned}/${q.marks}]: (In progress — revealed after correction)`);
      continue;
    }
    const msSummary =
      q.type === 'mcq'
        ? `Correct: ${String(q.answer ?? '')}`
        : q.type === 'pick'
          ? `Correct: ${Array.isArray(q.answer) ? q.answer.join(', ') : String(q.answer ?? '')}`
          : q.model || q.teacherMs || q.msText || '';
    modelLines.push(`Q${q.num} [${earned}/${q.marks}]: ${msSummary}`);
  }

  return {
    marks: {
      content: Math.min(params.examMark, safeTotal),
      content_max: safeTotal,
      language: 0,
      language_max: 0,
      total: Math.min(params.examMark, safeTotal),
      total_max: safeTotal
    },
    justification: {
      content: `${skillLabel} comprehension exam mark: ${params.examMark}/${safeTotal} (${pct}%). Inference questions corrected: ${counts.correctedCount}/${counts.inferenceNeededCount}.`,
      language: `Interactive ${skillLabel.toLowerCase()} comprehension assessment — marks awarded strictly against the official mark scheme.`
    },
    errors: [],
    content_feedback: contentFeedback,
    corrected_version: modelLines.join('\n') || 'Interactive comprehension completed.'
  };
}

function resolveInteractiveExaminerConfig(
  template: TemplateConfig,
  promptEntries: PromptEntry[]
): {
  customGuidancePrompts: PromptEntry[];
  enableTelegramSend: boolean;
  telegramTargetIds: string[] | undefined;
} {
  const evalBlock = template.blocks.find((b) => b.type === 'examiner_evaluation');
  const boundKeys = (evalBlock?.bindings?.promptKeys ?? [])
    .map((k) => k.trim())
    .filter(Boolean);

  const customGuidancePrompts =
    boundKeys.length > 0
      ? boundKeys
          .map((k) => promptEntries.find((e) => e.key === k))
          .filter((e): e is PromptEntry => Boolean(e))
      : promptEntries.filter((e) => e.taskType === 'evaluation');

  const enableTelegramSend = evalBlock?.bindings?.enableTelegramSend !== false;
  const rawTargetIds = evalBlock?.bindings?.telegramTargetIds;
  const cleanedTargetIds = Array.isArray(rawTargetIds)
    ? rawTargetIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];

  return {
    customGuidancePrompts,
    enableTelegramSend,
    telegramTargetIds: cleanedTargetIds.length > 0 ? cleanedTargetIds : undefined
  };
}

function triggerInteractiveTelegramPdfDispatch(reportId: string): void {
  void dispatchReportToTelegramById({
    reportId,
    respectTemplateDisable: true
  }).catch((err: unknown) => {
    logger.warn({ err, reportId }, 'Non-blocking Telegram PDF dispatch on interactive finish failed');
  });
}

export async function submitInteractiveComprehension(params: {
  exerciseCode: string;
  user: User | null;
  answers: Record<string, string | string[]>;
  integrityLog?: IntegrityLog;
  isPreview?: boolean;
  allowDraft?: boolean;
  versionId?: string;
  explicitInstructorId?: string | null;
}): Promise<InteractiveAttemptResponse> {
  const isPreview = Boolean(params.isPreview);
  const resolved = await resolveVersionForExecution(params.exerciseCode, {
    versionId: params.versionId,
    allowDraft: Boolean(params.allowDraft),
    allowHidden: Boolean((isPreview || params.versionId) && params.allowDraft)
  });

  const sections = extractComprehensionSections(resolved.templateSchema);
  const allEntries = flattenQuestions(sections);

  if (allEntries.length === 0) {
    throw new HttpError(
      400,
      `Exercise "${params.exerciseCode}" does not contain any comprehension sections.`,
      'NO_COMPREHENSION_SECTIONS'
    );
  }

  let resolvedInstructorId = resolved.exercise.ownerId ?? null;
  if (!resolvedInstructorId && params.explicitInstructorId?.trim()) {
    resolvedInstructorId = params.explicitInstructorId.trim();
  }

  // Validate deterministic pick limits BEFORE any AI call so invalid payloads never burn tokens.
  for (const { question: q } of allEntries) {
    if (q.type !== 'pick') continue;
    const chosen = normalizePickSelection(params.answers[q.id]);
    const maxNeed = q.need ?? q.marks;
    if (chosen.length > maxNeed) {
      throw new HttpError(
        400,
        `Question ${q.num} allows at most ${maxNeed} selection${maxNeed === 1 ? '' : 's'}.`,
        'TOO_MANY_SELECTIONS'
      );
    }
  }

  const { userMessage, aiBoxCount } = buildInitialUserMessage(sections, params.answers);
  const hasNonEmptyAiAnswer = allEntries.some(({ question: q }) => {
    if (q.type !== 'explain' && q.type !== 'written') return false;
    return boxIds(q).some((b) => hasContent(params.answers[b]));
  });

  let aiItemsById: Record<string, RawExaminerItem> = {};
  let aiProvider = 'deterministic';
  let aiModel = 'rule-based';
  let aiUsage: AiUsageMetrics = {
    promptTokens: null,
    completionTokens: null,
    totalTokens: null,
    latencyMs: null
  };

  const examinerConfig = resolveInteractiveExaminerConfig(
    resolved.templateSchema,
    resolved.promptEntries
  );

  if (aiBoxCount > 0 && hasNonEmptyAiAnswer) {
    if (!isPreview && params.user) {
      await checkCreditEligibility(params.user, resolvedInstructorId);
    }

    const systemPrompt = buildExaminerSystemPrompt({
      paperTitle: resolved.exercise.title,
      skill: resolved.exercise.skill,
      sections,
      customGuidancePrompts: examinerConfig.customGuidancePrompts
    });

    const evalOverrideInstructorId =
      resolvedInstructorId ??
      (params.user?.role === 'INSTRUCTOR' && params.user.accountStatus === 'ACTIVE'
        ? params.user.id
        : null);
    const routeOverride = await resolveInstructorModelOverride(evalOverrideInstructorId, 'evaluation');

    let parsedItems: Record<string, RawExaminerItem> | null = null;
    let lastError: unknown = null;

    for (let attempt = 0; attempt < 2 && !parsedItems; attempt += 1) {
      try {
        const aiResult = await invokeAiModel({
          taskType: 'evaluation',
          operationName: `InteractiveComprehensionSubmit:${params.exerciseCode}`,
          systemPrompt,
          userPrompt: userMessage,
          temperature: 0,
          maxOutputTokens: 8192,
          routeOverride
        });

        aiProvider = aiResult.provider;
        aiModel = aiResult.model;
        aiUsage = {
          promptTokens: (aiUsage.promptTokens ?? 0) + (aiResult.usage.promptTokens ?? 0),
          completionTokens: (aiUsage.completionTokens ?? 0) + (aiResult.usage.completionTokens ?? 0),
          totalTokens: (aiUsage.totalTokens ?? 0) + (aiResult.usage.totalTokens ?? 0),
          latencyMs: (aiUsage.latencyMs ?? 0) + (aiResult.usage.latencyMs ?? 0)
        };

        const extracted = extractExaminerItemsMap(aiResult.text, aiResult.provider, aiResult.model);
        if (extracted) {
          parsedItems = extracted;
        } else {
          lastError = new Error('Examiner response did not contain valid items JSON.');
        }
      } catch (err) {
        lastError = err;
        logger.warn({ err, attempt, exerciseCode: params.exerciseCode }, 'Interactive AI marking attempt failed');
      }
    }

    if (!parsedItems) {
      if (lastError instanceof Error) {
        throw lastError;
      }
      throw new HttpError(502, 'AI examiner could not mark this submission.', 'AI_MARKING_FAILED');
    }
    aiItemsById = parsedItems;
  }

  const questionStates: Record<string, InteractiveQuestionState> = {};
  const sectionScores: Record<string, InteractiveSectionScore> = {};
  let examMark = 0;
  let computedTotalMarks = 0;

  for (const section of sections) {
    sectionScores[String(section.sectionNumber)] = {
      title: section.title,
      earned: 0,
      max: 0
    };
  }

  for (const { question: q, sectionNumber, sectionTitle } of allEntries) {
    const secKey = String(sectionNumber);
    if (!sectionScores[secKey]) {
      sectionScores[secKey] = { title: sectionTitle, earned: 0, max: 0 };
    }

    let boxes: InteractiveBoxState[] = [];
    let history: string[] = [];
    let deterministicEarned = 0;
    let why: string[] | undefined;
    let reveal: string | undefined;

    if (q.type === 'mcq') {
      const raw = params.answers[q.id];
      const rawAns = normalizeChoiceLabel(typeof raw === 'string' ? raw : '');
      const expected = normalizeChoiceLabel(typeof q.answer === 'string' ? q.answer : '');
      history = [rawAns];
      deterministicEarned = expected && rawAns === expected ? q.marks : 0;
      const whyReason = rawAns ? findWhyReason(q.why, rawAns) : undefined;
      why = whyReason ? [`${rawAns}: ${whyReason}`] : [];
      reveal = q.reveal ?? '';
    } else if (q.type === 'pick') {
      const chosen = normalizePickSelection(params.answers[q.id]);
      const expectedList = Array.isArray(q.answer)
        ? q.answer.map((s) => normalizeChoiceLabel(s))
        : typeof q.answer === 'string'
          ? [normalizeChoiceLabel(q.answer)]
          : [];
      history = [chosen.join(',')];
      deterministicEarned = Math.min(q.marks, chosen.filter((l) => expectedList.includes(l)).length);
      why = chosen
        .filter((l) => !expectedList.includes(l) && findWhyReason(q.why, l))
        .map((l) => `${l}: ${findWhyReason(q.why, l)}`);
      reveal = q.reveal ?? '';
    } else {
      boxes = applyInitialBoxes(q, aiItemsById, params.answers);
    }

    const firstEarned = computeQuestionEarned(q, boxes, deterministicEarned);
    const status: InteractiveQuestionState['status'] =
      firstEarned >= q.marks ? 'full' : q.type === 'explain' ? 'open' : 'shown';
    const maxTries = q.type === 'explain' ? MAX_INFERENCE_TRIES : 0;

    const attempts: InteractiveAttemptEntry[] =
      q.type === 'explain'
        ? [
            {
              label: 'Exam answer',
              answer: boxes[0]?.answer ?? '',
              mark: boxes[0]?.mark ?? 0,
              feedback: boxes[0]?.feedback ?? ''
            }
          ]
        : [];

    const includeAnswers = status === 'full' || status === 'shown';
    const qState: InteractiveQuestionState = {
      questionId: q.id,
      num: q.num,
      type: q.type,
      marks: q.marks,
      sectionNumber,
      status,
      firstEarned,
      earnedNow: firstEarned,
      tries: 0,
      maxTries,
      history,
      boxes,
      attempts,
      ...(why !== undefined ? { why } : {}),
      ...(includeAnswers && reveal ? { reveal } : {}),
      ...(includeAnswers && (q.type === 'mcq' || q.type === 'pick') && q.answer !== undefined
        ? { correctAnswer: q.answer }
        : {}),
      ...(includeAnswers && (q.teacherMs || q.msText)
        ? { msText: q.teacherMs || q.msText }
        : {}),
      ...(includeAnswers && q.type === 'explain' && q.model ? { modelAnswer: q.model } : {})
    };

    questionStates[q.id] = qState;
    sectionScores[secKey]!.earned += firstEarned;
    sectionScores[secKey]!.max += q.marks;
    examMark += firstEarned;
    computedTotalMarks += q.marks;
  }

  const totalMarks = computedTotalMarks > 0 ? computedTotalMarks : Math.max(1, resolved.exercise.totalMarks);
  const { openInferenceCount } = computeSummaryCounts(questionStates);
  const stage: 'correcting' | 'finished' = openInferenceCount === 0 ? 'finished' : 'correcting';

  const summaryText = buildStudentAnswersSummaryText(sections, params.answers);
  const markingReport = buildMarkingReportForStorage({
    examMark,
    totalMarks,
    sectionScores,
    questionStates,
    sections,
    skill: resolved.exercise.skill
  });

  const persisted = await prisma.$transaction(async (tx) => {
    const submission = await tx.submission.create({
      data: {
        exerciseId: resolved.exercise.id,
        promptVersionId: resolved.version.id,
        studentId: params.user?.id ?? null,
        instructorId: resolvedInstructorId,
        studentName: params.user?.name?.trim() || 'Student',
        studentClass: params.user?.className ?? null,
        studentSchool: params.user?.school ?? null,
        taskPrompt: `Interactive ${resolved.exercise.skill.toLowerCase()} comprehension — ${resolved.exercise.title}`,
        rawText: summaryText,
        finalText: summaryText,
        isPreview,
        formData: {
          interactiveAnswers: params.answers,
          skill: resolved.exercise.skill
        } as unknown as Prisma.InputJsonValue,
        ...(resolved.exercise.integrityEnabled !== false && params.integrityLog
          ? { integrityLog: params.integrityLog as unknown as Prisma.InputJsonValue }
          : {}),
        status: 'COMPLETED'
      }
    });

    const report = await tx.evaluationReport.create({
      data: {
        submissionId: submission.id,
        marksContent: markingReport.marks.content,
        marksContentMax: markingReport.marks.content_max,
        marksLanguage: markingReport.marks.language,
        marksLanguageMax: markingReport.marks.language_max,
        marksTotal: markingReport.marks.total,
        marksTotalMax: markingReport.marks.total_max,
        justification: markingReport.justification as unknown as Prisma.InputJsonValue,
        errors: markingReport.errors as unknown as Prisma.InputJsonValue,
        contentFeedback: markingReport.content_feedback as unknown as Prisma.InputJsonValue,
        correctedVersion: markingReport.corrected_version,
        provider: aiProvider,
        model: aiModel,
        promptTokens: aiUsage.promptTokens,
        completionTokens: aiUsage.completionTokens,
        totalTokens: aiUsage.totalTokens,
        latencyMs: aiUsage.latencyMs
      }
    });

    await tx.interactiveAttemptState.create({
      data: {
        submissionId: submission.id,
        skill: resolved.exercise.skill,
        stage,
        examMark,
        totalMarks,
        firstAnswers: params.answers as unknown as Prisma.InputJsonValue,
        questionStates: questionStates as unknown as Prisma.InputJsonValue,
        sectionScores: sectionScores as unknown as Prisma.InputJsonValue
      }
    });

    return {
      submissionId: submission.id,
      reportId: report.id
    };
  }, TX_OPTIONS);

  if (!isPreview && params.user && aiProvider !== 'deterministic') {
    try {
      const deduction = await deductCreditsForAiUsage({
        studentUser: params.user,
        instructorId: resolvedInstructorId,
        submissionId: persisted.submissionId,
        provider: aiProvider,
        model: aiModel,
        promptTokens: aiUsage.promptTokens,
        completionTokens: aiUsage.completionTokens,
        tokensUsed: aiUsage.totalTokens ?? 0,
        operation: 'evaluation'
      });
      await recordReportCreditCharge(
        persisted.reportId,
        deduction.creditsDeducted,
        deduction.estimatedCostUsd
      );
    } catch (billingErr: unknown) {
      logger.warn(
        { err: billingErr, exerciseCode: params.exerciseCode, submissionId: persisted.submissionId },
        'Failed to deduct credits for interactive comprehension submit'
      );
    }
  }

  if (stage === 'finished' && !isPreview && examinerConfig.enableTelegramSend) {
    triggerInteractiveTelegramPdfDispatch(persisted.reportId);
  }

  return buildInteractiveResponse({
    submissionId: persisted.submissionId,
    reportId: persisted.reportId,
    stage,
    skill: resolved.exercise.skill,
    examMark,
    totalMarks,
    sectionScores,
    questionStates,
    sections
  });
}

async function loadInteractiveSubmissionContext(params: {
  exerciseCode: string;
  submissionId: string;
  user: User | null;
  isAdminAuthorized: boolean;
}) {
  const submission = await prisma.submission.findUnique({
    where: { id: params.submissionId },
    include: {
      exercise: true,
      student: true,
      report: true,
      interactiveState: true
    }
  });

  if (!submission || submission.exercise.code !== params.exerciseCode || !submission.interactiveState) {
    throw new HttpError(
      404,
      `Interactive attempt "${params.submissionId}" not found for exercise "${params.exerciseCode}".`,
      'INTERACTIVE_ATTEMPT_NOT_FOUND'
    );
  }

  const isAdmin = params.isAdminAuthorized || params.user?.role === 'ADMIN';
  const isExerciseOwner = Boolean(params.user && submission.exercise.ownerId === params.user.id);
  const isSubmissionInstructor = Boolean(params.user && submission.instructorId === params.user.id);
  const isOwnerStudent = Boolean(params.user && submission.studentId === params.user.id);

  if (submission.isPreview) {
    const isActiveInstructorOwner = Boolean(
      params.user?.role === 'INSTRUCTOR' &&
        params.user.accountStatus === 'ACTIVE' &&
        isExerciseOwner
    );
    if (!isAdmin && !isActiveInstructorOwner) {
      throw new HttpError(403, 'You do not have permission to access this preview attempt.', 'FORBIDDEN');
    }
  } else {
    if (!params.user && !isAdmin) {
      throw new HttpError(401, 'Authentication is required.', 'AUTH_REQUIRED');
    }
    if (!isAdmin && !isOwnerStudent && !isExerciseOwner && !isSubmissionInstructor) {
      throw new HttpError(403, 'You do not have permission to access this attempt.', 'FORBIDDEN');
    }
  }

  const resolved = await resolveVersionForExecution(params.exerciseCode, {
    versionId: submission.promptVersionId,
    allowDraft: true,
    allowHidden: true
  });

  const sections = extractComprehensionSections(resolved.templateSchema);
  const questionStates = (submission.interactiveState.questionStates ?? {}) as unknown as Record<
    string,
    InteractiveQuestionState
  >;
  const sectionScores = (submission.interactiveState.sectionScores ?? {}) as unknown as Record<
    string,
    InteractiveSectionScore
  >;

  return {
    submission,
    interactiveState: submission.interactiveState,
    resolved,
    sections,
    questionStates,
    sectionScores
  };
}

export async function retryInteractiveInference(params: {
  exerciseCode: string;
  submissionId: string;
  questionId: string;
  answer: string;
  user: User | null;
  isAdminAuthorized: boolean;
}): Promise<InteractiveAttemptResponse> {
  const inflightKey = `${params.submissionId}:${params.questionId}`;
  if (inflightRetryKeys.has(inflightKey)) {
    throw new HttpError(
      409,
      'A correction for this question is already being checked. Please wait for the result.',
      'RETRY_IN_PROGRESS'
    );
  }
  inflightRetryKeys.add(inflightKey);
  try {
    return await retryInteractiveInferenceLocked(params);
  } finally {
    inflightRetryKeys.delete(inflightKey);
  }
}

async function retryInteractiveInferenceLocked(params: {
  exerciseCode: string;
  submissionId: string;
  questionId: string;
  answer: string;
  user: User | null;
  isAdminAuthorized: boolean;
}): Promise<InteractiveAttemptResponse> {
  const ctx = await loadInteractiveSubmissionContext({
    exerciseCode: params.exerciseCode,
    submissionId: params.submissionId,
    user: params.user,
    isAdminAuthorized: params.isAdminAuthorized
  });

  // Only the student (or admin/owner in preview) can submit retries
  const isAdmin = params.isAdminAuthorized || params.user?.role === 'ADMIN';
  if (!ctx.submission.isPreview && !isAdmin && ctx.submission.studentId !== params.user?.id) {
    throw new HttpError(403, 'Only the attempt owner can submit corrections.', 'FORBIDDEN');
  }

  if (ctx.interactiveState.stage !== 'correcting') {
    throw new HttpError(400, 'This attempt is already finished.', 'ATTEMPT_ALREADY_FINISHED');
  }

  const qEntry = flattenQuestions(ctx.sections).find((e) => e.question.id === params.questionId);
  if (!qEntry) {
    throw new HttpError(404, `Question "${params.questionId}" not found.`, 'QUESTION_NOT_FOUND');
  }

  const q = qEntry.question;
  if (q.type !== 'explain') {
    throw new HttpError(
      400,
      'Only inference (explain) questions support interactive retries.',
      'RETRY_NOT_SUPPORTED'
    );
  }

  const qState = ctx.questionStates[params.questionId];
  if (!qState) {
    throw new HttpError(404, `Question state "${params.questionId}" not found.`, 'QUESTION_STATE_NOT_FOUND');
  }

  if (qState.status !== 'open') {
    throw new HttpError(400, 'This question is no longer open for correction.', 'QUESTION_NOT_OPEN');
  }

  if (qState.tries >= qState.maxTries) {
    throw new HttpError(400, 'Maximum correction tries have been reached.', 'MAX_TRIES_REACHED');
  }

  const trimmedAnswer = params.answer.trim();
  if (!hasContent(trimmedAnswer)) {
    throw new HttpError(400, 'Please write an answer before checking.', 'EMPTY_ANSWER');
  }

  if (!ctx.submission.isPreview && params.user) {
    await checkCreditEligibility(params.user, ctx.submission.instructorId ?? ctx.submission.exercise.ownerId);
  }

  const examinerConfig = resolveInteractiveExaminerConfig(
    ctx.resolved.templateSchema,
    ctx.resolved.promptEntries
  );
  const systemPrompt = buildExaminerSystemPrompt({
    paperTitle: ctx.submission.exercise.title,
    skill: ctx.interactiveState.skill,
    sections: ctx.sections,
    customGuidancePrompts: examinerConfig.customGuidancePrompts
  });
  const retryMessage = buildRetryUserMessage(q, qState, trimmedAnswer);

  const routeOverride = await resolveInstructorModelOverride(
    ctx.submission.instructorId ?? ctx.submission.exercise.ownerId,
    'evaluation'
  );

  const aiUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let aiProvider = '';
  let aiModel = '';
  let item: RawExaminerItem | undefined;
  let rawMark: number | null = null;

  try {
    for (let attempt = 0; attempt < 2 && rawMark === null; attempt += 1) {
      const aiResult = await invokeAiModel({
        taskType: 'evaluation',
        operationName: `InteractiveComprehensionRetry:${params.exerciseCode}:${params.questionId}`,
        systemPrompt,
        userPrompt: retryMessage,
        temperature: 0,
        maxOutputTokens: attempt === 0 ? 1500 : 3000,
        routeOverride
      });

      aiProvider = aiResult.provider;
      aiModel = aiResult.model;
      aiUsage.promptTokens += aiResult.usage.promptTokens ?? 0;
      aiUsage.completionTokens += aiResult.usage.completionTokens ?? 0;
      aiUsage.totalTokens += aiResult.usage.totalTokens ?? 0;

      const parsedMap = extractExaminerItemsMap(aiResult.text, aiResult.provider, aiResult.model);
      const candidate = parsedMap
        ? (getExaminerItem(parsedMap, q.id) ?? Object.values(parsedMap)[0])
        : undefined;
      const candidateMark = computeBoxMark(q, candidate);
      if (candidateMark !== null) {
        item = candidate;
        rawMark = candidateMark;
      } else {
        logger.warn(
          { submissionId: params.submissionId, questionId: params.questionId, attempt },
          '[Comprehension] Retry examiner response unreadable; retrying once if attempts remain'
        );
      }
    }
  } finally {
    // Bill all consumed tokens (including failed/unreadable attempts) and add them to the report's running total.
    if (
      !ctx.submission.isPreview &&
      params.user &&
      aiProvider &&
      (aiUsage.totalTokens > 0 || aiUsage.promptTokens > 0 || aiUsage.completionTokens > 0)
    ) {
      try {
        const deduction = await deductCreditsForAiUsage({
          studentUser: params.user,
          instructorId: ctx.submission.instructorId ?? ctx.submission.exercise.ownerId,
          submissionId: ctx.submission.id,
          provider: aiProvider,
          model: aiModel,
          promptTokens: aiUsage.promptTokens,
          completionTokens: aiUsage.completionTokens,
          tokensUsed: aiUsage.totalTokens,
          operation: 'evaluation'
        });
        if (ctx.submission.report?.id) {
          const priorCredits = Number(ctx.submission.report.creditsCharged ?? 0);
          const priorCost = Number(ctx.submission.report.estimatedCostUsd ?? 0);
          const nextCost = priorCost + (deduction.estimatedCostUsd ?? 0);
          await recordReportCreditCharge(
            ctx.submission.report.id,
            priorCredits + deduction.creditsDeducted,
            nextCost > 0 ? Number(nextCost.toFixed(6)) : null
          );
        }
      } catch (billingErr: unknown) {
        logger.warn(
          { err: billingErr, submissionId: ctx.submission.id, questionId: params.questionId },
          'Failed to deduct credits for interactive retry'
        );
      }
    }
  }

  if (rawMark === null) {
    throw new HttpError(
      502,
      'EdumenAI could not score this correction attempt. Your try has not been used.',
      'AI_RETRY_UNREADABLE'
    );
  }

  const prevBox = qState.boxes[0];
  const tryMark = rawMark;
  const kept = Boolean(prevBox && prevBox.mark > tryMark);
  const finalMark = kept && prevBox ? prevBox.mark : tryMark;

  let feedback = noSchemeTalk(cleanText(item?.feedback ?? ''));
  if (q.leakBan && finalMark < q.marks && feedback) {
    const priorAnswers = [
      trimmedAnswer,
      prevBox?.answer ?? '',
      ...(qState.attempts ?? []).map((a) => a.answer)
    ].join(' ');
    feedback = scrubExplain(feedback, q.leakBan, priorAnswers);
  }
  if (kept && feedback) {
    feedback = `${feedback} Your earlier, higher mark is kept.`;
  }

  const nextBox: InteractiveBoxState = {
    id: q.id,
    answer: trimmedAnswer,
    mark: finalMark,
    tryMark,
    ideas: Array.isArray(item?.ideas)
      ? item.ideas.map((x) => Number(x)).filter((x) => Number.isFinite(x))
      : [],
    feedback,
    ...(kept ? { kept: true } : {})
  };

  const nextTries = qState.tries + 1;
  const nextEarnedNow = Math.min(q.marks, finalMark);
  const nextStatus: InteractiveQuestionState['status'] =
    nextEarnedNow >= q.marks
      ? 'corrected'
      : nextTries >= qState.maxTries
        ? 'revealed'
        : 'open';

  const nextAttempts: InteractiveAttemptEntry[] = [
    ...(qState.attempts ?? []),
    {
      label: `Try ${nextTries}`,
      answer: trimmedAnswer,
      mark: tryMark,
      feedback
    }
  ];

  const shouldRevealAnswers = nextStatus === 'corrected' || nextStatus === 'revealed';
  const updatedQuestionState: InteractiveQuestionState = {
    ...qState,
    status: nextStatus,
    earnedNow: nextEarnedNow,
    tries: nextTries,
    boxes: [nextBox],
    attempts: nextAttempts,
    ...(shouldRevealAnswers && (q.teacherMs || q.msText)
      ? { msText: q.teacherMs || q.msText }
      : {}),
    ...(shouldRevealAnswers && q.model ? { modelAnswer: q.model } : {})
  };

  const commitResult = await prisma.$transaction(async (tx) => {
    // Serialize concurrent retries / finish on the same attempt row.
    await tx.$queryRaw`SELECT id FROM "InteractiveAttemptState" WHERE "submissionId" = ${params.submissionId} FOR UPDATE`;

    const fresh = await tx.interactiveAttemptState.findUnique({
      where: { id: ctx.interactiveState.id }
    });
    if (!fresh) {
      throw new HttpError(404, 'Interactive attempt not found.', 'INTERACTIVE_ATTEMPT_NOT_FOUND');
    }
    if (fresh.stage !== 'correcting') {
      throw new HttpError(400, 'This attempt is already finished.', 'ATTEMPT_ALREADY_FINISHED');
    }

    const freshStates = (fresh.questionStates ?? {}) as unknown as Record<
      string,
      InteractiveQuestionState
    >;
    const freshQ = freshStates[q.id];
    if (
      !freshQ ||
      freshQ.status !== 'open' ||
      freshQ.tries >= freshQ.maxTries ||
      freshQ.tries !== qState.tries
    ) {
      throw new HttpError(
        409,
        'This question changed while your correction was being checked. Please refresh and try again.',
        'RETRY_STATE_CONFLICT'
      );
    }

    // Merge ONLY this question into the freshly locked row so concurrent retries on other questions survive.
    const mergedQuestionStates: Record<string, InteractiveQuestionState> = {
      ...freshStates,
      [q.id]: updatedQuestionState
    };
    const freshSectionScores = (fresh.sectionScores ?? {}) as unknown as Record<
      string,
      InteractiveSectionScore
    >;
    const mergedOpenCount = computeSummaryCounts(mergedQuestionStates).openInferenceCount;
    const mergedStage: 'correcting' | 'finished' = mergedOpenCount === 0 ? 'finished' : 'correcting';

    const mergedReportData = buildMarkingReportForStorage({
      examMark: fresh.examMark,
      totalMarks: fresh.totalMarks,
      sectionScores: freshSectionScores,
      questionStates: mergedQuestionStates,
      sections: ctx.sections,
      skill: fresh.skill
    });

    await tx.interactiveAttemptState.update({
      where: { id: fresh.id },
      data: {
        stage: mergedStage,
        questionStates: mergedQuestionStates as unknown as Prisma.InputJsonValue
      }
    });

    if (ctx.submission.report) {
      await tx.evaluationReport.update({
        where: { id: ctx.submission.report.id },
        data: {
          justification: mergedReportData.justification as unknown as Prisma.InputJsonValue,
          contentFeedback: mergedReportData.content_feedback as unknown as Prisma.InputJsonValue,
          correctedVersion: mergedReportData.corrected_version
        }
      });
    }

    return {
      stage: mergedStage,
      questionStates: mergedQuestionStates,
      sectionScores: freshSectionScores,
      examMark: fresh.examMark,
      totalMarks: fresh.totalMarks
    };
  }, TX_OPTIONS);

  const nextStage = commitResult.stage;

  if (nextStage === 'finished' && !ctx.submission.isPreview && examinerConfig.enableTelegramSend && ctx.submission.report?.id) {
    triggerInteractiveTelegramPdfDispatch(ctx.submission.report.id);
  }

  return buildInteractiveResponse({
    submissionId: ctx.submission.id,
    reportId: ctx.submission.report?.id ?? null,
    stage: nextStage,
    skill: ctx.interactiveState.skill,
    examMark: commitResult.examMark,
    totalMarks: commitResult.totalMarks,
    sectionScores: commitResult.sectionScores,
    questionStates: commitResult.questionStates,
    sections: ctx.sections
  });
}

export async function finishInteractiveAttempt(params: {
  exerciseCode: string;
  submissionId: string;
  user: User | null;
  isAdminAuthorized: boolean;
}): Promise<InteractiveAttemptResponse> {
  const ctx = await loadInteractiveSubmissionContext({
    exerciseCode: params.exerciseCode,
    submissionId: params.submissionId,
    user: params.user,
    isAdminAuthorized: params.isAdminAuthorized
  });

  const isAdmin = params.isAdminAuthorized || params.user?.role === 'ADMIN';
  if (!ctx.submission.isPreview && !isAdmin && ctx.submission.studentId !== params.user?.id) {
    throw new HttpError(403, 'Only the attempt owner can finish this attempt.', 'FORBIDDEN');
  }

  const questionLookup = new Map(
    flattenQuestions(ctx.sections).map((entry) => [entry.question.id, entry.question])
  );

  const nextQuestionStates: Record<string, InteractiveQuestionState> = {};
  for (const [qId, state] of Object.entries(ctx.questionStates)) {
    const q = questionLookup.get(qId);
    if (state.status === 'open') {
      nextQuestionStates[qId] = {
        ...state,
        status: 'revealed',
        ...(q?.reveal ? { reveal: q.reveal } : {}),
        ...(q && (q.type === 'mcq' || q.type === 'pick') && q.answer !== undefined
          ? { correctAnswer: q.answer }
          : {}),
        ...(q && (q.teacherMs || q.msText) ? { msText: q.teacherMs || q.msText } : {}),
        ...(q?.model ? { modelAnswer: q.model } : {})
      };
    } else {
      nextQuestionStates[qId] = state;
    }
  }

  const wasAlreadyFinished = ctx.interactiveState.stage === 'finished';
  const updatedReportData = buildMarkingReportForStorage({
    examMark: ctx.interactiveState.examMark,
    totalMarks: ctx.interactiveState.totalMarks,
    sectionScores: ctx.sectionScores,
    questionStates: nextQuestionStates,
    sections: ctx.sections,
    skill: ctx.interactiveState.skill
  });

  if (!wasAlreadyFinished) {
    await prisma.$transaction(async (tx) => {
      await tx.interactiveAttemptState.update({
        where: { id: ctx.interactiveState.id },
        data: {
          stage: 'finished',
          questionStates: nextQuestionStates as unknown as Prisma.InputJsonValue
        }
      });

      if (ctx.submission.report) {
        await tx.evaluationReport.update({
          where: { id: ctx.submission.report.id },
          data: {
            justification: updatedReportData.justification as unknown as Prisma.InputJsonValue,
            contentFeedback: updatedReportData.content_feedback as unknown as Prisma.InputJsonValue,
            correctedVersion: updatedReportData.corrected_version
          }
        });
      }
    }, TX_OPTIONS);

    if (!ctx.submission.isPreview && ctx.submission.report?.id) {
      triggerInteractiveTelegramPdfDispatch(ctx.submission.report.id);
    }
  }

  return buildInteractiveResponse({
    submissionId: ctx.submission.id,
    reportId: ctx.submission.report?.id ?? null,
    stage: 'finished',
    skill: ctx.interactiveState.skill,
    examMark: ctx.interactiveState.examMark,
    totalMarks: ctx.interactiveState.totalMarks,
    sectionScores: ctx.sectionScores,
    questionStates: nextQuestionStates,
    sections: ctx.sections
  });
}

export async function getInteractiveAttemptState(params: {
  exerciseCode: string;
  submissionId: string;
  user: User | null;
  isAdminAuthorized: boolean;
}): Promise<InteractiveAttemptResponse> {
  const ctx = await loadInteractiveSubmissionContext({
    exerciseCode: params.exerciseCode,
    submissionId: params.submissionId,
    user: params.user,
    isAdminAuthorized: params.isAdminAuthorized
  });

  const stage =
    ctx.interactiveState.stage === 'finished' ? 'finished' : 'correcting';

  return buildInteractiveResponse({
    submissionId: ctx.submission.id,
    reportId: ctx.submission.report?.id ?? null,
    stage,
    skill: ctx.interactiveState.skill,
    examMark: ctx.interactiveState.examMark,
    totalMarks: ctx.interactiveState.totalMarks,
    sectionScores: ctx.sectionScores,
    questionStates: ctx.questionStates,
    sections: ctx.sections
  });
}
