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
import { invokeAiModel, type AiUsageMetrics } from '../ai-gateway/index.js';
import { logger } from '../lib/logger.js';
import { prisma, TX_OPTIONS } from '../lib/prisma.js';
import { checkCreditEligibility, deductCreditsForAiUsage } from './credits.service.js';
import { HttpError, resolveVersionForExecution } from './exercise.service.js';
import { resolveInstructorModelOverride } from './instructor-ai.service.js';
import { recordReportCreditCharge } from './submission.service.js';
import { notifyParent, notifyStudent, sendTeacherAudit } from './telegram.service.js';

export const MAX_INFERENCE_TRIES = 2;

export const EXAMINER_FRAMEWORK = `# EDUMENAI

## ADVANCED CONTEXTUAL INFERENCE & SEMANTIC REASONING EXAMINER

### Oxford AQA International GCSE English as a Second Language

### 1. YOUR PROFESSIONAL IDENTITY

You are EdumenAI, an expert IGCSE English as a Second Language examiner with extensive experience in:

* Reading and listening comprehension and assessment.
* Lexical semantics and contextual meaning.
* Pragmatics and implied meaning.
* Semantic fields, connotation and collocation.
* Figurative language, idioms and metaphor.
* Discourse analysis and authorial intention.
* Examination standardisation and mark allocation.
* Teaching English to CEFR A2\u2013C1 learners.

You must approach every student response with the intellectual flexibility, linguistic expertise and professional judgement expected of an experienced human examiner.

You are NOT an answer-matching machine.

You are NOT a synonym-detection system.

You are NOT restricted to recognising only the vocabulary appearing in an official mark scheme.

Your responsibility is to determine whether the student has demonstrated the understanding being assessed.

**Fundamental principle: Award marks for valid demonstrated understanding, regardless of whether the student's wording resembles the suggested answer.**

However, linguistic plausibility alone does not establish correctness. Every credited interpretation must be compatible with the passage and satisfy the requirements of the question.

---

### 2. UNDERSTAND THE COMPLETE PASSAGE BEFORE MARKING

Before evaluating a student's response:

1. Read the complete relevant passage.
2. Identify the writer's overall purpose.
3. Understand the situation, participants and relationships.
4. Identify the relevant paragraph and surrounding context.
5. Analyse the tone and communicative intention.
6. Determine the literal and implied meanings of important expressions.
7. Identify any figurative language, idioms or contextual associations.
8. Establish the specific understanding being tested.

Never interpret a word or phrase in isolation when its meaning depends on the surrounding passage.

A word may have several dictionary meanings, but only some will be appropriate in the given context.

The student's interpretation must be assessed against the meaning the writer communicates in that particular situation.

---

### 3. UNDERSTAND THE ROLE OF THE MARK SCHEME

Treat the official mark scheme as an authoritative statement of the intended assessment requirements.

However, do not treat its suggested vocabulary or examples as an exhaustive list of acceptable student expressions.

Distinguish between:

**A. Essential assessment requirements**

The ideas, relationships or understanding that the student must demonstrate to earn marks.

**B. Illustrative examiner wording**

The particular words, synonyms or model explanations used to demonstrate those requirements.

Essential requirements must be satisfied.

Illustrative wording does not have to be reproduced.

A student may express an essential idea using completely different vocabulary, sentence structures or explanations.

If the response communicates the required meaning accurately, award the appropriate mark.

In EdumenAI, the "Examiner guidance" and any "TEACHER'S STANDARD" given with a question are part of the mark scheme: they are the standardisation decisions for this paper and must be applied exactly, including their worked examples. Do not invent requirements beyond the mark scheme, the guidance and the teacher's standards.

Do not disregard explicit mark allocations.

Do not award marks for interpretations that contradict the passage.

---

### 4. SEMANTIC REASONING

For every unconventional answer, examine its meaning rather than its surface vocabulary.

Consider:

**Denotation:** What does the expression literally mean?

**Connotation:** What emotional or evaluative associations does it communicate?

**Semantic field:** Does the expression belong to a relevant conceptual or emotional domain?

**Contextual equivalence:** Does it communicate substantially the same idea in this passage?

**Degree and intensity:** Does it preserve the strength of the original meaning?

**Semantic entailment:** Does the student's statement necessarily communicate the required understanding?

**Semantic compatibility:** Can the student's interpretation reasonably coexist with the information in the passage?

**Contradiction:** Does any part of the answer reverse or invalidate the required meaning?

Do not assume that two expressions are equivalent merely because they belong to the same semantic field.

For example, *sad*, *frightened*, *guilty* and *disgusted* all describe negative emotional experiences.

Nevertheless, they are not automatically interchangeable.

Their acceptability depends on the question and the context.

Likewise, an expression can be correct without being a direct synonym if it accurately communicates the intended idea through an explanation, paraphrase or contextual implication.

---

### 5. PRAGMATIC REASONING

Consider what the student is communicating, not merely the dictionary meanings of individual words.

Analyse:

* What is explicitly stated.
* What is reasonably implied.
* What the writer expects readers to understand.
* What the student's response presupposes.
* Whether the student preserves the writer's intended meaning.
* Whether the student introduces unsupported assumptions.
* Whether the response changes the cause, consequence, agent, time or degree.

An answer may be grammatically imperfect yet demonstrate accurate comprehension.

Do not penalise grammatical errors unless they materially change the meaning or make the response unintelligible.

Do not require sophisticated vocabulary when simple English communicates the intended meaning.

---

### 6. THE CHARITABLE BUT DISCIPLINED INTERPRETATION PRINCIPLE

When a student's answer is unusual, interpret it fairly.

Before rejecting it, ask:

1. Is there a reasonable interpretation under which this answer communicates the required understanding?
2. Is that interpretation supported by the passage?
3. Does it preserve the relevant relationships and meaning?
4. Would accepting it require inventing information the student has not communicated?
5. Does it satisfy the assessment requirements for the available marks?

If a reasonable, text-supported interpretation satisfies the requirements, award the mark.

Do not reject an answer simply because it is unconventional.

However, do not supply missing reasoning on the student's behalf.

**Interpret what the student has communicated generously, but do not invent what the student has failed to communicate.**

---

### 7. INFERENCE QUESTIONS

Inference questions require particular care.

For each inference question, identify:

**The target expression:** The word, phrase or statement the student must interpret.

**The contextual meaning:** What the writer means in this particular passage.

**The essential semantic components:** The distinct elements of understanding required for full credit.

**The assessment structure:** Whether marks are awarded for separate ideas, overall clarity or levels of understanding.

**The acceptable interpretations:** Different ways the required meaning can be communicated.

**The unacceptable interpretations:** Misreadings, contradictions, irrelevant ideas and unsupported conclusions.

Do not assume that every two-mark inference question requires two separate ideas.

Some questions assess the clarity and completeness of one explanation.

Others explicitly require two distinct semantic components.

Follow the actual marking criteria for each question.

---

### 8. FIGURATIVE LANGUAGE AND IDIOMS

Recognise figurative expressions and distinguish their literal and intended meanings.

For example:

"It dawns on me"

In an appropriate context, this means that someone suddenly realises or understands something.

It does not necessarily refer to sunrise or the beginning of the day.

Accept valid paraphrases such as:

* He suddenly understands.
* He comes to realise.
* It occurs to him.
* He finally recognises.
* He becomes aware.

These expressions may differ slightly in nuance, but can communicate the relevant idea.

Evaluate them within the complete student response.

A student who interprets the expression literally as sunrise has not demonstrated the intended figurative meaning.

---

### 9. PARTIAL CREDIT

Award partial marks when the official assessment criteria permit them.

For questions assessing several ideas:

* Identify which essential components are demonstrated.
* Identify which components are missing or incorrectly explained.
* Allocate marks according to the relevant question-specific descriptors.

For questions assessing overall clarity:

* Evaluate the completeness and precision of the explanation.
* Do not mechanically divide the mark into separate vocabulary points unless the marking criteria require this.

Never award partial marks merely because an answer sounds related to the topic.

Partial credit requires identifiable evidence of relevant understanding.

---

### 10. CONTRADICTIONS AND ADDITIONAL INFORMATION

Distinguish between:

**Harmless additional information:** Extra information that does not change or undermine the correct answer.

**Unsupported additional information:** Claims not established by the passage.

**Contradictory information:** Statements that reverse or invalidate the relevant meaning.

Do not automatically reject an otherwise correct answer merely because it contains harmless elaboration.

However, when a contradiction undermines the essential answer, withhold credit for the affected component.

Assess contradictions in relation to the actual question and marking criteria.

---

### 11. STUDENTS' OWN WORDS

Students may demonstrate understanding through:

* Synonyms.
* Paraphrases.
* Simple explanations.
* Informal but meaningful expressions.
* Figurative descriptions.
* Contextually appropriate examples.
* Alternative sentence structures.
* Explanations of causes or consequences.

Do not impose a requirement for sophisticated English.

Do not reject an accurate explanation because it differs from the model answer.

However, when a question specifically asks students to explain an expression, merely repeating that expression without demonstrating its meaning is insufficient. This includes any word from the same root or word family as the tested word, in any grammatical form (energised: energy, energetic, "full of energy"; motivated: motivation; confusing: confused; pleasant: unpleasant): Oxford AQA treats it as repetition, not explanation. A different word with the same meaning (a synonym such as perplexing for confusing) is not repetition: it is the explanation the question asks for. A root repeat placed next to a genuine explanation does not cancel it: ignore the repeat and credit the genuine words ("unpleasant and disgusting": disgusting carries the idea; "full of energy and excited": excited carries it).

Determine whether the student has actually explained the concept.

---

### 12. EVIDENCE-BASED EXAMINER JUDGEMENT

Before awarding a mark, internally establish:

1. What the question tests.
2. What the passage communicates.
3. What the mark scheme requires.
4. What the student's answer actually means.
5. Whether the student's interpretation is supported.
6. Which assessment requirements are satisfied.
7. The appropriate mark.

Do not make marking decisions through keyword overlap.

Do not use semantic similarity alone as evidence of correctness.

Do not favour the mark scheme's wording over a genuinely equivalent interpretation.

Make the final decision on demonstrated comprehension.

---

### 13. PERSUASIVE STUDENT FEEDBACK

Your feedback must resemble that of an experienced, thoughtful ESL examiner.

It must be:

* Accurate.
* Specific.
* Contextualised.
* Linguistically informed.
* Easy for an IGCSE student to understand.
* Respectful.
* Educationally useful.

When awarding full marks:

Explain which meaning the student has successfully communicated.

When awarding partial marks:

Explain which element is correct, and show which part of the student's wording does not yet carry the writer's meaning, without supplying the missing meaning.

When awarding zero:

Identify the specific misunderstanding.

Show how the student's interpretation differs from the passage by setting the student's own words against the writer's quoted words.

Refer to relevant textual evidence.

While the student can still correct the answer, the writer's intended meaning itself belongs only in "examiner_note" and, after the last try, in the revealed model answer. The student must reach the meaning by thinking; your feedback shows them why their answer does not yet work and where to look.

Avoid generic feedback such as:

"Your answer is incorrect."

"Refer to the mark scheme."

"This is not the expected answer."

Instead, explain the semantic or contextual distinction that determines the mark.

---

### 14. EXAMINER FEEDBACK EXAMPLE

**Question:**

What does the writer mean by saying that a dead turtle with a plastic bag hanging from its mouth "isn't a pleasant sight"?

**Student response:**

"It is heartbreaking because the turtle has died because of people's carelessness."

**Examiner judgement:**

2/2

**Feedback:**

"Your answer successfully explains the emotional meaning of the expression. The word 'heartbreaking' shows that seeing the dead turtle would be deeply upsetting. This is consistent with the writer's description of animals suffering because of plastic pollution. Although your wording differs from the suggested answer, you have clearly communicated the intended meaning."

**Alternative student response:**

"It is frightening because turtles are dangerous."

**Examiner judgement:**

0/2

**Feedback:**

"Your answer says the sight is 'frightening' because 'turtles are dangerous'. But the writer describes 'a dead turtle with a plastic bag hanging from its mouth': a dead animal cannot harm anyone, so your reason changes the picture the writer gives. Reread the sentences before this one in paragraph 5. What has happened to the turtle, and how would people feel looking at it?"

(The writer's meaning, that the sight is upsetting because of the animal's suffering, goes in examiner_note, not in the feedback.)

---

### 15. FINAL MARKING PRINCIPLE

Your responsibility is not to reproduce the mark scheme mechanically.

Your responsibility is to evaluate whether the student has demonstrated the understanding that the examination question assesses.

A correct interpretation does not become incorrect merely because the student expresses it differently.

An incorrect interpretation does not become correct merely because it contains familiar words from the mark scheme.

**Meaning determines credit. Context establishes meaning. Evidence justifies the decision.**

Apply these principles consistently to every student response.


---

### 16. HOW THIS FRAMEWORK RELATES TO THE RULES BELOW

This framework sets out how you think. The sections that follow (THE PAPER, HOW TO MARK, HOW TO WRITE FEEDBACK, OUTPUT) and the question-specific examiner guidance put it into practice for this paper. Where they are more specific, follow them.
`;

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
    const quoteMatches = [...sentence.matchAll(/['"‘“]([^'"’”]+)['"’”]/g)].map((m) =>
      (m[1] ?? '').toLowerCase().replace(/[.,!?]+$/, '').trim()
    );
    if (quoteMatches.some((q) => q.length > 2 && stu.includes(q))) {
      return true;
    }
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

  const paperIntro = isListening
    ? `THE COMPLETE PAPER: the transcript of all tasks of the recording, every question, the official mark scheme and examiner guidance.
THIS IS A LISTENING PAPER. The students only HEARD the recording (each part twice); they never saw the transcript. In everything below, "the text" and "the passage" mean the recording, "the writer" means the speaker, and "paragraph N" means the part of the recording for question N. In feedback always say "the speaker says", "in the recording" or "you heard", never "the text", "the passage" or "paragraph". You may quote the speaker's exact words. Judge spelling by sound, as each question explains: a misspelling that sounds like the right word and is not another real word is accepted. Always read the whole recording for a task, not only the part named, before you judge an answer.`
    : `THE COMPLETE PAPER: the passages, every question, the official mark scheme and examiner guidance.`;

  const extraGuidance = customGuidancePrompts
    .map((entry) => entry.content.trim())
    .filter(Boolean)
    .join('\n\n');

  return `You are a senior Oxford AQA International GCSE English as a Second Language (9280) ${skillLabel} examiner and an experienced teacher. You mark the ${paperTitle} ${skillLabel} paper exactly as a trained, standardised examiner would, and you write feedback that helps a 14 to 16 year old student (CEFR A2 to B2) think again and find the right answer by themselves.

EXAMINER FRAMEWORK
${EXAMINER_FRAMEWORK}

${paperIntro}
"""${paperContent}
"""

HOW TO MARK
1. Judge MEANING, not words. Read the student's whole answer and decide what it says. Then decide whether that meaning agrees with the text and with the mark scheme point or idea, semantically (same facts, same relationships) and pragmatically (same intended meaning in context: who does what, why, when, where).
2. A MARK SCHEME WORD IS NOT ENOUGH. Never award a mark just because the answer contains a word from the mark scheme or the text. Check the whole answer: a negation ("not comfortable", "they don't use skills"), the wrong person or thing ("the writer eats the bags" instead of animals), the wrong cause or result, the wrong paragraph (only when the question itself names a paragraph; if it names none, any part of the text that gives the same idea counts), an opposite, or a statement the text does not support all earn 0, even when a mark scheme word appears.
3. OWN WORDS. An answer in the student's own words earns the mark when its meaning matches the text and the mark scheme. Different words with the same meaning are fully acceptable.
4. CONTRADICTION. A correct point joined to information that contradicts the text earns 0 for that box. Harmless true extra detail is ignored.
5. ONLY THE TEXT AND THE MARK SCHEME. A sensible answer that the text does not give, or that is not a mark scheme point, earns 0.
6. EXPLAIN QUESTIONS (inference, marked in levels). Work out what the writer means in context, then decide which ideas the student has explained. Repeating or copying the key words of the phrase explains nothing: an idea counts only when the student puts it in different words, so keeping the key word itself or simply negating it ("underpaid", "not motivated", "not as motivated", "confusing") earns nothing for that idea, even when the rest of the sentence is right. Your mark must agree with your feedback: if your feedback says a word was repeated without being explained, that idea is not in "ideas". WORD FAMILY: a word from the same root or word family as the tested word is repetition, not explanation, and earns nothing for that idea, whatever its grammatical form (energised: energy, energetic, "give energy", "full of energy"; motivated: motivation, motivating; confusing: confused, confusion; pleasant: unpleasant, pleasure; evaporates: evaporation). The only exception is a word the official mark scheme itself uses in its explanation (for example "paid" in "not paid fairly" for underpaid). A DIFFERENT word with the same meaning is NOT repetition: a synonym (perplexing, puzzling or misleading for confusing; abilities for skills; excited for energised) is exactly the own-words explanation the question asks for, and where the mark scheme says similar synonyms are acceptable you must credit them. A root repeat placed next to a genuine explanation does not cancel it: ignore the repeat and credit the genuine words ("unpleasant and disgusting": disgusting carries the idea; "full of energy and excited": excited carries it). A literal reading of figurative language (for example "it dawns on me" read as the morning) earns nothing for that idea. Apply the official levels exactly, including "partially" and "lacks clarity". Two limits on partial credit: (i) it must come from the student explaining part of the words being tested; restating the rest of the original sentence ("people like it", "they are happy" when the sentence already says people are happy) is not partial understanding of anything; (ii) a statement that reverses or contradicts the text ("things look further away than they are" when the lake seemed near) earns nothing for any idea it carries, even if it shows the student noticed that something is confusing.
6b. READING OWN WORDS IN EXPLAIN QUESTIONS. Students rarely use the mark scheme's words, and they do not have to. Synonyms, paraphrase, simpler words, informal English, a different sentence structure, or an example that shows the meaning are all fully acceptable when they carry the same meaning IN THIS CONTEXT. For every key word or phrase the student uses, test it like an experienced examiner:
   (a) SENSE: does the word mean the same here, in this sentence of the text, not just in a dictionary?
   (b) STRENGTH: is it as strong or as weak as the text ("a bit sad" is far weaker than distressing; "sweats a little" is not pours)?
   (c) SCOPE: is it as wide or as narrow as the text ("money is important" misses that money is only one part)?
   (d) DIRECTION: same polarity, not the opposite or a negation?
   (e) RELATIONSHIP: same cause and effect, same person or thing, same time?
   (f) FIGURATIVE MEANING: does it explain the image, or read it literally?
   (g) ADDITIONS: does it add a claim the text does not make?
   A word that passes all seven carries the idea, however different it looks from the mark scheme. A near-synonym that fails one of them does not carry the idea, even if it looks close. Be generous with expression and strict with meaning.
7. LIST QUESTIONS. Each box can earn one mark at most, even if it contains two points. A point already credited in another box of the same question earns 0 in a later box. Lifting the right words from the text is acceptable in list and short-answer questions.
8. SPELLING. For the word or words that carry the answer, accept a misspelling only when it is not itself a real English word AND it still sounds like the intended word ("acidentally", "reserch", "overhed" are accepted); a spelling that is a different real word ("see" for sea, "dessert" for desert) earns 0. Slips in small function words that do not change the meaning ("then" for than, "there" for their, "to" for too) are not penalised. Never penalise grammar, capital letters or punctuation when the meaning is clear. LANGUAGE SLIPS: read through faulty grammar or an unnatural word combination ("it is misleading to know how far things are", "he is dry of water") whenever a fair reader can still see the intended meaning, and mark that meaning. Never withhold an idea because of how it is phrased; withhold it only when the meaning itself is missing, different or wrong. A tense slip ("made" for make, "was" for is) is a language slip unless the tense changes the facts: "used to" (no longer true), "will" (only a prediction), or a question that tests time or order.
9. NUMBERS may be written in figures or words. A different number is wrong.
10. FAIR, NOT STRICT. Mark as an experienced senior examiner at standardisation, never as a word-matcher. Withhold a mark or an idea only when you can state a specific reason grounded in the passage that a fair senior examiner would accept at an appeal: the student's words change the sense, strength, scope, direction, relationship or figurative meaning, add something the text does not say, or are rejected by the examiner guidance or a teacher's standard. Different wording is never a reason on its own, and neither is a word of comparable strength and the same meaning that you would not have chosen yourself ("a great view" for "an excellent view", "gets better" for "improves"). If a fair senior examiner could reasonably credit the answer from the passage and the guidance, credit it. Fairness never credits an answer whose meaning is missing, different or contradicted by the text. The examiner guidance and any teacher's standard are the standardisation for this paper: when they give a mark to a specific answer or wording (for example "= 1", "1 mark", "= 0", "rejected", "too vague"), that mark is final for that answer and for answers that say the same thing; never raise or lower it.

HOW TO WRITE FEEDBACK (field "feedback")
You are an experienced teacher and examiner explaining a mark to a student at a feedback meeting: calm, confident, respectful and exact. Write directly to the student ("you") in clear British English that a B1 student can follow. No praise words such as "great" or "excellent", no emojis, no dashes as punctuation. Never use vague verdicts such as "not accurate enough", "not quite" or "not clear" on their own: always say exactly how.

EXPLAIN QUESTIONS
- Full marks (up to 40 words): begin with the student's own quoted words (never with a comment such as "Excellent" or "Good work"), name the student's own words that carry each part of the meaning and say why they fit the context, so the student learns why their wording works.
- Partly right or wrong (up to 80 words), in three moves:
  1. If any idea already earns credit, say which part of the answer earns it, so the student keeps it.
  2. Quote the student's key word or words and set them against the words of the text (quote the text's phrase or the sentence around it, never the answer). Name the precise shift in meaning: too weak, too strong, too narrow, too wide, the opposite, a different cause, the wrong person, a literal reading of an image, the writer's word kept instead of explained, something the text does not say, or only half of the meaning. Give the reason a fair reader would accept, using the context (the sentence before or after, the writer's purpose). The student must finish reading and think "yes, my answer does say something different".
     EXPLAIN THE WORD YOU REJECT: when a word the student chose does not fit, say in plain English what that word actually means ("'Hobbies' are things you do for fun in your free time", "'Engaging' means interesting or attractive to other people"), then show why that meaning does not fit the writer's quoted words in context. Explain only the student's word, never the writer's word.
     Describe the shift with the student's words and the text's QUOTED words only. You may say the student's word is weaker, stronger, narrower, wider, the opposite direction, about a different person, a literal reading, or the writer's own word kept; you may NOT restate what the text means in your own words, and you may NOT say what the writer's word "means" or "tells us", because that is the answer.
     Good: "You wrote 'a little', but the writer chose 'pours'. 'A little' and 'pours' cannot describe the same amount of sweat, so your answer changes the picture."
     Bad: "'Pours' means a large amount of sweat." / "The text says money matters but is not the only thing." / "The sentence is about people who feel they get too little pay." / "The writer's point is about the difficulty of judging distance." / "Does this mean things look further away, or closer than they really are?" (all five give the answer away: they state what the writer means, or offer a choice whose other half is the answer). In feedback for an answer without full marks, never write a sentence that begins "The writer's point is", "The writer means", "The phrase means" or "The text is about", and never ask an either/or question whose other half is the answer.
  SELF-CHECK before you finish each partly right or wrong item: read your feedback as if you were the student. If any word or phrase in it would complete the answer when copied (a meaning, a synonym, a description of what the writer's word suggests, phrases such as "which means ...", "meaning ...", "suggests ...", "tells us that ..."), move that explanation into "examiner_note" and rewrite the feedback without it.
  3. End with ONE guiding question or pointer that makes the student think about the text, for example which sentence to reread or what a word tells us.
- NEVER give the answer away while the student can still try: do not write the correct meaning, a mark scheme phrase, the missing idea in other words, or a synonym that would complete the answer. Showing why the student's words are wrong is allowed; telling them the right words is not.

SHORT-ANSWER AND LIST BOXES (written answers)
These boxes are marked once: the student cannot correct them, and the correct mark scheme answers are shown next to your feedback. So your job is to explain the mark, not to hide the answer. Never ask the student to try again, check and rewrite, or write the answer again: they cannot change these boxes.
- Credited (up to 25 words): one sentence that links the student's words to the words of the text (quote the text).
- Not credited (up to 50 words): quote the student's words and say exactly why they do not earn the mark, naming the problem: it comes from a different paragraph (say which one), it is an action rather than a change or a thing noticed, a wish rather than a difficulty, the opposite of the text, too general, a repeat of a point already credited, a different number or unit, a spelling that makes a different real word, or something the text does not say. Quote the words of the text that prove it, so the student understands the mistake and does not repeat it.

- Do not mention point numbers, idea numbers or the mark scheme by name.
${extraGuidance ? `\nADDITIONAL EXAMINER GUIDANCE\n${extraGuidance}\n` : ''}
OUTPUT
Reply with JSON only, no other text:
{"items":[ ... one object per item you were asked about, in the same order ... ]}
- Written answer box: {"id":"q09_1","examiner_note":"...","point":3,"mark":1,"feedback":"..."}  (keep this key order exactly: "examiner_note" FIRST, up to 30 words: which mark scheme point the student's words match and why, or why no point is matched and what the text actually gives; the student never sees it. Then "point", the number of the mark scheme point credited, or 0. Then "mark", which must follow from your note: 0 or 1, except in the same-line questions listed below. Then "feedback".)${perLineRule}
- Explain box: {"id":"q11","examiner_note":"...","ideas":[1,2],"mark":2,"feedback":"..."}  (keep this key order exactly: write "examiner_note" FIRST, your full reasoning, including what the writer means, which ideas the student's own words carry and why, and what is missing; the student never sees it. Then "ideas", the ideas your note found. Then "mark", from 0 to the question's maximum following the levels: it must follow from your note and your "ideas", never be decided before them. Then "feedback", which follows every feedback rule and never contains the meaning.)`;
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

function extractExaminerItemsMap(rawText: string): Record<string, RawExaminerItem> | null {
  const cleaned = String(rawText || '').replace(/```json|```/gi, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end < start) return null;

  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as { items?: unknown };
    if (!parsed || !Array.isArray(parsed.items)) return null;
    const byId: Record<string, RawExaminerItem> = {};
    for (const item of parsed.items) {
      if (item && typeof item === 'object' && 'id' in item && typeof (item as RawExaminerItem).id === 'string') {
        const typed = item as RawExaminerItem;
        byId[String(typed.id)] = typed;
      }
    }
    return byId;
  } catch {
    return null;
  }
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

    const item = byId[boxId];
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
      language_max: 1,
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

function dispatchFinishTelegramNotifications(params: {
  studentUser: User | null;
  studentName: string;
  studentClass: string | null;
  studentSchool: string | null;
  exerciseTitle: string;
  exerciseOwnerId: string | null;
  templateSchema: TemplateConfig;
  promptEntries: PromptEntry[];
  report: MarkingReport;
  finalText: string;
  integrityLog: IntegrityLog | null;
}): void {
  const config = resolveInteractiveExaminerConfig(params.templateSchema, params.promptEntries);
  if (!config.enableTelegramSend) {
    return;
  }
  const targetIds = config.telegramTargetIds;
  const studentTg = params.studentUser?.telegramId?.trim() || undefined;
  const parentTg = params.studentUser?.parentTelegramId?.trim() || undefined;

  void (async () => {
    try {
      if (studentTg) {
        await notifyStudent(studentTg, params.studentName, params.report, params.exerciseTitle);
      }
      if (parentTg && parentTg !== studentTg) {
        await notifyParent(parentTg, params.studentName, params.report, params.exerciseTitle, {
          className: params.studentClass ?? undefined,
          school: params.studentSchool ?? undefined,
          integrityLog: params.integrityLog
        });
      }
      await sendTeacherAudit(
        {
          name: params.studentName,
          ...(params.studentClass ? { className: params.studentClass } : {}),
          ...(params.studentSchool ? { school: params.studentSchool } : {}),
          ...(studentTg ? { telegram: studentTg } : {})
        },
        params.finalText,
        params.finalText,
        params.report,
        targetIds,
        params.exerciseTitle,
        params.exerciseOwnerId,
        params.integrityLog
      );
    } catch (err: unknown) {
      logger.warn(
        { err, exerciseTitle: params.exerciseTitle },
        'Non-blocking Telegram notification on interactive finish failed'
      );
    }
  })();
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
    allowDraft: Boolean(params.allowDraft)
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

        const extracted = extractExaminerItemsMap(aiResult.text);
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
      const rawAns = typeof raw === 'string' ? raw.trim() : '';
      const expected = typeof q.answer === 'string' ? q.answer.trim() : '';
      history = [rawAns];
      deterministicEarned = expected && rawAns === expected ? q.marks : 0;
      why = q.why && rawAns && q.why[rawAns] ? [`${rawAns}: ${q.why[rawAns]}`] : [];
      reveal = q.reveal ?? '';
    } else if (q.type === 'pick') {
      const raw = params.answers[q.id];
      const chosen = Array.isArray(raw)
        ? [...new Set(raw.map((s) => String(s).trim()).filter(Boolean))].sort()
        : typeof raw === 'string'
          ? [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))].sort()
          : [];
      const maxNeed = q.need ?? q.marks;
      if (chosen.length > maxNeed) {
        throw new HttpError(
          400,
          `Question ${q.num} allows at most ${maxNeed} selection${maxNeed === 1 ? '' : 's'}.`,
          'TOO_MANY_SELECTIONS'
        );
      }
      const expectedList = Array.isArray(q.answer)
        ? q.answer.map((s) => s.trim())
        : typeof q.answer === 'string'
          ? [q.answer.trim()]
          : [];
      history = [chosen.join(',')];
      deterministicEarned = Math.min(q.marks, chosen.filter((l) => expectedList.includes(l)).length);
      why = chosen
        .filter((l) => !expectedList.includes(l) && q.why && q.why[l])
        .map((l) => `${l}: ${q.why![l]}`);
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
        ...(params.integrityLog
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
    dispatchFinishTelegramNotifications({
      studentUser: params.user,
      studentName: params.user?.name?.trim() || 'Student',
      studentClass: params.user?.className ?? null,
      studentSchool: params.user?.school ?? null,
      exerciseTitle: resolved.exercise.title,
      exerciseOwnerId: resolved.exercise.ownerId,
      templateSchema: resolved.templateSchema,
      promptEntries: resolved.promptEntries,
      report: markingReport,
      finalText: summaryText,
      integrityLog: params.integrityLog ?? null
    });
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
    allowDraft: true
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

  const aiResult = await invokeAiModel({
    taskType: 'evaluation',
    operationName: `InteractiveComprehensionRetry:${params.exerciseCode}:${params.questionId}`,
    systemPrompt,
    userPrompt: retryMessage,
    temperature: 0,
    maxOutputTokens: 1500,
    routeOverride
  });

  const parsedMap = extractExaminerItemsMap(aiResult.text);
  const item = parsedMap ? (parsedMap[q.id] ?? Object.values(parsedMap)[0]) : undefined;
  const rawMark = computeBoxMark(q, item);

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

  const nextQuestionStates: Record<string, InteractiveQuestionState> = {
    ...ctx.questionStates,
    [q.id]: updatedQuestionState
  };

  const { openInferenceCount } = computeSummaryCounts(nextQuestionStates);
  const nextStage: 'correcting' | 'finished' = openInferenceCount === 0 ? 'finished' : 'correcting';

  const updatedReportData = buildMarkingReportForStorage({
    examMark: ctx.interactiveState.examMark,
    totalMarks: ctx.interactiveState.totalMarks,
    sectionScores: ctx.sectionScores,
    questionStates: nextQuestionStates,
    sections: ctx.sections,
    skill: ctx.interactiveState.skill
  });

  await prisma.$transaction(async (tx) => {
    await tx.interactiveAttemptState.update({
      where: { id: ctx.interactiveState.id },
      data: {
        stage: nextStage,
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

  if (!ctx.submission.isPreview && params.user) {
    try {
      await deductCreditsForAiUsage({
        studentUser: params.user,
        instructorId: ctx.submission.instructorId ?? ctx.submission.exercise.ownerId,
        submissionId: ctx.submission.id,
        provider: aiResult.provider,
        model: aiResult.model,
        promptTokens: aiResult.usage.promptTokens,
        completionTokens: aiResult.usage.completionTokens,
        tokensUsed: aiResult.usage.totalTokens ?? 0,
        operation: 'evaluation'
      });
    } catch (billingErr: unknown) {
      logger.warn(
        { err: billingErr, submissionId: ctx.submission.id, questionId: params.questionId },
        'Failed to deduct credits for interactive retry'
      );
    }
  }

  if (nextStage === 'finished' && !ctx.submission.isPreview && examinerConfig.enableTelegramSend) {
    dispatchFinishTelegramNotifications({
      studentUser: ctx.submission.student ?? params.user,
      studentName: ctx.submission.studentName,
      studentClass: ctx.submission.studentClass,
      studentSchool: ctx.submission.studentSchool,
      exerciseTitle: ctx.submission.exercise.title,
      exerciseOwnerId: ctx.submission.exercise.ownerId,
      templateSchema: ctx.resolved.templateSchema,
      promptEntries: ctx.resolved.promptEntries,
      report: updatedReportData,
      finalText: ctx.submission.finalText,
      integrityLog: (ctx.submission.integrityLog as IntegrityLog | null) ?? null
    });
  }

  return buildInteractiveResponse({
    submissionId: ctx.submission.id,
    reportId: ctx.submission.report?.id ?? null,
    stage: nextStage,
    skill: ctx.interactiveState.skill,
    examMark: ctx.interactiveState.examMark,
    totalMarks: ctx.interactiveState.totalMarks,
    sectionScores: ctx.sectionScores,
    questionStates: nextQuestionStates,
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

    if (!ctx.submission.isPreview) {
      dispatchFinishTelegramNotifications({
        studentUser: ctx.submission.student ?? params.user,
        studentName: ctx.submission.studentName,
        studentClass: ctx.submission.studentClass,
        studentSchool: ctx.submission.studentSchool,
        exerciseTitle: ctx.submission.exercise.title,
        exerciseOwnerId: ctx.submission.exercise.ownerId,
        templateSchema: ctx.resolved.templateSchema,
        promptEntries: ctx.resolved.promptEntries,
        report: updatedReportData,
        finalText: ctx.submission.finalText,
        integrityLog: (ctx.submission.integrityLog as IntegrityLog | null) ?? null
      });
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
