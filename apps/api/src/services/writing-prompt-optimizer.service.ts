import type { Prisma } from '@prisma/client';
import {
  PromptEntrySchema,
  TemplateSchema,
  type PromptEntry,
  type TemplateConfig
} from '@edumenai/shared';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { publishExerciseAdmin, saveExerciseDraftAdmin } from './exercise.service.js';

export interface MarksLimitsLike {
  contentMax: number;
  languageMax: number;
  totalMarks: number;
}

export interface PromptOptimizationItemResult {
  key: string;
  label: string;
  changed: boolean;
  charsBefore: number;
  charsAfter: number;
  estTokensBefore: number;
  estTokensAfter: number;
}

export interface ExerciseOptimizationResult {
  code: string;
  title: string;
  skill: string;
  versionId: string;
  versionNumber: number;
  publishedVersionNumber: number | null;
  changed: boolean;
  charsBefore: number;
  charsAfter: number;
  estTokensBefore: number;
  estTokensAfter: number;
  prompts: PromptOptimizationItemResult[];
}

export interface LegacyPromptOptimizationReport {
  dryRun: boolean;
  scannedCount: number;
  optimizedCount: number;
  skippedCount: number;
  totalCharsBefore: number;
  totalCharsAfter: number;
  savedChars: number;
  savedPct: number;
  estTokensBefore: number;
  estTokensAfter: number;
  results: ExerciseOptimizationResult[];
}

const COMPACT_OCR_HEADER = 'STRICT VERBATIM HANDWRITING TRANSCRIPTION ENGINE (EdumenAI Compact)';
const COMPACT_CALIBRATION_HEADER = '=== EDUMENAI MARKING CALIBRATION PROTOCOL (COMPACT) ===';
const UNIFIED_CORE_RULES_HEADER = '=== SHARED LANGUAGE & ERROR-DETECTION RULES (UNIFIED) ===';

export function buildWritingOutputContract(limits: MarksLimitsLike): string {
  return `OUTPUT CONTRACT (EdumenAI): Return ONLY valid JSON matching the MarkingReport schema enforced by the system (marks, justification, errors, content_feedback, corrected_version). Content max ${limits.contentMax}, Language max ${limits.languageMax}, Total max ${limits.totalMarks}. In "errors" list every genuine error with the student's text copied verbatim in "original", the minimal fix in "correction", a precise category name (Spelling, Word Boundary, Subject-Verb Agreement, Verb Tense, Article, Preposition, Word Form, Word Choice, Comma Splice, Run-on Sentence, Sentence Fragment, Comma Use, Apostrophe, Capital Letter, etc.) and a one-sentence plain-English explanation that clearly quotes the student's wrong text in single quotes and the correct form in single quotes (e.g., "You wrote 'don't', but 'the city' is singular so use 'doesn't'."). Never flag a mid-sentence capital on an ordinary word, a valid British/American spelling, or correct English worded differently. Never mention word count. Never use em dashes. "corrected_version" must reproduce the complete response with direct error corrections wrapped in <mark>...</mark> tags AND, whenever Content is below ${limits.contentMax} (marks.content < ${limits.contentMax}), must also include 1 to 3 concise, A2-B1 suggested detail or phrasing enhancements wrapped in <ins>...</ins> tags matching your "content_feedback" notes (omit <ins> only when Content earns full marks). Address the student by first name as given in the user message.`;
}

function estimateTokens(chars: number): number {
  return chars > 0 ? Math.ceil(chars / 4) : 0;
}

function normalizePromptWhitespace(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/^={12,}\s*$/gm, '---')
    .replace(/(?:\n---){2,}/g, '\n---')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const COMPACT_WRITING_OCR_PROMPT = `You are a ${COMPACT_OCR_HEADER} for students' English handwritten work.

CORE RULE: TRANSCRIBE LITERALLY, DO NOT CORRECT. Visual evidence overrides linguistic probability and context. Reproduce every misspelling, grammar slip, punctuation mark, and case exactly as written (e.g. "striken", "fullfill", "goverments", "poverty striken people", "people should encouraged to donate"). Never improve or reconstruct English from meaning.

RULES:
1. PARAGRAPHS & SPACING: Separate EVERY distinct or indented handwritten paragraph with a blank line (\\n\\n) - NEVER merge separate paragraphs into one wall of text. Only join across a page break when a sentence clearly continues mid-sentence without indentation. Reflow physical margin line-wraps inside the same paragraph into normal spaces, always preserve a space after punctuation and between words, and keep student numbering/bullets on their own lines.
2. LETTER-BY-LETTER SCRUTINY: Before deciding an uncertain word, inspect individual strokes (a/e, e/i, i/l, n/r, n/u, m/rn, c/e, o/a, t/l, s/r, v/u) and compare disputed letter shapes/capitalisation internally against the same writer's unambiguous letters elsewhere on the page. Do not pick a valid English word over what is visibly written.
3. PUNCTUATION & CASE: Preserve visible commas, full stops, apostrophes, hyphens, colons, semicolons, question/exclamation marks, and capital/lowercase letters as written. Do not invent or remove punctuation or auto-capitalise sentences.
4. DELETIONS & INSERTIONS: Omit crossed-out/deleted text completely (never emit [-text-]). Place student insertions written above or between lines inline at their intended position without markers.
5. UNCERTAINTY: Give the most likely visible reading normally; use [illegible] only when no responsible reading is possible. Never output [?word?], [?], [case?], [punctuation?], [unclear: ...], PAGE_TYPE tags, markdown formatting, or commentary.
6. VERIFY ACCURACY: Check each word visually against the handwriting without autocorrecting or adding commentary.

OUTPUT: Return strictly valid JSON matching the system's structured schema ("pages_detected", "writer_handwriting_profile", "genuine_spelling_errors", "transcription") with no extra text.`;

export function optimizeWritingTranscriptionPrompt(raw: string): {
  content: string;
  changed: boolean;
} {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { content: raw, changed: false };
  }

  const isLegacyV1Compact =
    trimmed.includes(COMPACT_OCR_HEADER) &&
    !trimmed.includes('Separate EVERY distinct or indented handwritten paragraph');

  if (trimmed.includes(COMPACT_OCR_HEADER) && !isLegacyV1Compact) {
    return { content: raw, changed: false };
  }

  const isLegacyVerboseOcr =
    trimmed.length > 2600 &&
    (/STRICT VERBATIM HANDWRITING TRANSCRIPTION ENGINE/i.test(trimmed) ||
      /MANDATORY VISUAL-FIDELITY AUDIT/i.test(trimmed) ||
      /THE ONLY FIVE MARKERS YOU MAY ADD/i.test(trimmed) ||
      /EDUMENAI OUTPUT OVERRIDE/i.test(trimmed));

  if (!isLegacyV1Compact && !isLegacyVerboseOcr) {
    return { content: raw, changed: false };
  }

  return {
    content: COMPACT_WRITING_OCR_PROMPT,
    changed: COMPACT_WRITING_OCR_PROMPT !== raw
  };
}

function extractOverrideSectionsPreservingAnchors(overrideBody: string): string {
  const cleanedBody = overrideBody
    .replace(/\r\n/g, '\n')
    .replace(/^\s*PRECEDENCE\.[\s\S]*?(?=\n\s*\d+\.|\n\s*===|$)/i, '')
    .replace(/\n?\s*Return the report in the EdumenAI structured JSON format enforced by the system\.?\s*$/i, '')
    .trim();

  const sec5Match = /(?:^|\n)(?:\d+\.\s*)?OFFICIAL STANDARDISATION ANCHORS\b[\s\S]*?(?=\n(?:\d+\.\s*)?(?:USING THE ANCHORS AS A BOUNDARY|SEPARATE DIAGNOSIS FROM MARKING|MANDATORY SILENT VERIFICATION)\b|$)/i.exec(
    cleanedBody
  );
  const sec6Match = /(?:^|\n)(?:\d+\.\s*)?USING THE ANCHORS AS A BOUNDARY\b[\s\S]*?(?=\n(?:\d+\.\s*)?(?:SEPARATE DIAGNOSIS FROM MARKING|MANDATORY SILENT VERIFICATION)\b|$)/i.exec(
    cleanedBody
  );

  if (sec5Match || sec6Match) {
    return [sec5Match?.[0]?.trim(), sec6Match?.[0]?.trim()].filter(Boolean).join('\n\n');
  }

  // Fallback for Exercise 1/2/4 variants that may use slightly different section titles:
  // strip only pure boilerplate clauses while keeping every anchor & exercise-specific rule verbatim.
  return cleanedBody
    .replace(
      /(?:^|\n)\d+\.\s*(?:CORRECT ASSESSMENT STRUCTURE|WORD-COUNT SAFEGUARD|SEPARATE DIAGNOSIS FROM MARKING|MANDATORY SILENT VERIFICATION)\b[\s\S]*?(?=\n\d+\.|\n===\s*END OF|$)/gi,
      ''
    )
    .trim();
}

export function optimizeWritingCalibrationPrompt(raw: string): {
  content: string;
  changed: boolean;
} {
  const normalized = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return { content: raw, changed: false };
  }
  if (normalized.includes(COMPACT_CALIBRATION_HEADER)) {
    return { content: raw, changed: false };
  }

  const isLegacyCalibration =
    /MANDATORY MARKING ACCURACY AND CALIBRATION PROTOCOL/i.test(normalized) ||
    /OFFICIAL-EXAMINER CALIBRATION OVERRIDE/i.test(normalized);

  if (!isLegacyCalibration) {
    return { content: raw, changed: false };
  }

  const scalesMatch =
    /SCALES FOR THIS PAPER\.[\s\S]*?(?=\n\s*1\.\s+KEEP THE TWO JOBS|\n\s*===|$)/i.exec(normalized);
  const safeguardsMatch =
    /(?:^|\n)(?:10\.\s*)?SAFEGUARDS FOR THIS EXERCISE\b[\s\S]*?(?=\n\s*(?:11\.\s*)?SILENT MARKING SEQUENCE|\n\s*===|$)/i.exec(
      normalized
    );

  const overrideRegex =
    /===\s*([^\n]*OFFICIAL-EXAMINER CALIBRATION OVERRIDE[^\n]*)\s*===([\s\S]*?)(?====\s*END OF[^\n]*OVERRIDE[^\n]*===|$)/gi;
  const extractedOverrides: Array<{ header: string; body: string }> = [];
  let ovMatch: RegExpExecArray | null;
  while ((ovMatch = overrideRegex.exec(normalized)) !== null) {
    const header = (ovMatch[1] ?? '').trim();
    const body = extractOverrideSectionsPreservingAnchors(ovMatch[2] ?? '');
    if (body) {
      extractedOverrides.push({ header, body });
    }
  }

  const parts: string[] = [
    COMPACT_CALIBRATION_HEADER,
    'PRECEDENCE: Governs HOW you reach a mark using best fit against the official Oxford AQA descriptors and standardisation anchors below. Output strictly in the system-enforced EdumenAI JSON format and direct no-praise examiner tone.'
  ];

  if (scalesMatch?.[0]?.trim()) {
    parts.push(scalesMatch[0].trim());
  }

  parts.push(`CORE CALIBRATION RULES:
1. TWO SEPARATE JOBS: Judge Content and Language marks holistically against the Oxford AQA descriptors and nearest anchors BEFORE building the error table. Never calculate, reduce, or cap Language marks from error-table row count.
2. BEST FIT & REPEATED SLIPS: Choose the predominant band first, then place the mark inside that band. Repeated instances of the same spelling or grammar pattern count as ONE recurring weakness, not multiple unrelated failures. Credit ambitious vocabulary and attempted variety proportionately.
3. JUDGE SCALES INDEPENDENTLY: Score Content without penalising spelling/grammar unless meaning breaks down, and score Language without compensating for thin Content.
4. WORD COUNT SAFEGUARD: Stated word ranges are approximate guidance. Mark and credit all work produced; never penalise or automatically reward length. Judge relevance, development, specificity, and coherence directly.
5. LANGUAGE VARIETIES & ERROR CLASSIFICATION: Accept valid British, American, and standard geographical spellings without penalty. Separate (A) definite errors (include in error table using exact single category without double-counting), (B) unnatural but understandable phrasing ("Awkward expression"), and (C) optional stylistic improvements (never flag or rewrite).
6. SILENT PRE-OUTPUT CHECK: Internally confirm (never reveal) scale limits, Content/Language independence, anchor alignment, anti-harshness/anti-generosity balance, and that total = content + language.`);

  if (safeguardsMatch?.[0]?.trim()) {
    const cleanSafeguards = safeguardsMatch[0].trim().replace(/^10\.\s*/, '');
    parts.push(cleanSafeguards);
  }

  for (const ov of extractedOverrides) {
    parts.push(`=== ${ov.header} ===\n${ov.body}`);
  }

  parts.push('Return the report in the EdumenAI structured JSON format enforced by the system.');

  const optimized = normalizePromptWhitespace(parts.join('\n\n'));
  if (optimized.length >= raw.length) {
    return { content: raw, changed: false };
  }
  return {
    content: optimized,
    changed: optimized !== raw
  };
}

const UNIFIED_WRITING_CORE_RULES = `${UNIFIED_CORE_RULES_HEADER}

RUN ONE COMPLETE SENTENCE-BY-SENTENCE AUDIT BEFORE BUILDING THE ERROR TABLE (catch every real mistake; invent none):
1. SPLIT & CHECK SENTENCE BOUNDARIES: Split at '.', '?', '!'. Scan EVERY comma: if the clause after a comma has its own subject + verb and could stand alone with no joining word, flag as 'Comma Splice' (report every splice in a long sentence, not just the first). Two independent clauses with no punctuation/conjunction = 'Run-on Sentence'. "Such as..." or phrase after a wrong full stop = 'Sentence Fragment'. Missing capital after '.'/'?'/'!', or lowercase proper noun (names, places, days, months, languages, "I") = 'Capitalisation'. Ignore mid-sentence capitals on common nouns (transcription artefacts).
2. SUBJECT-VERB & PRONOUN AGREEMENT: Check EVERY verb against its true subject, including compound subjects ("debates, events, and lessons make", not "makes"), distant subjects, "there is/are" + plural, "a number/lot/couple/plenty of" + plural verb, and relative clauses ('which'/'that'/'who'). Accept BOTH British and American collective noun forms. Plural noun -> plural pronoun.
3. SPELLING & WORD BOUNDARIES (LETTER BY LETTER): Inspect every word independently, especially 6+ letter words and double letters/vowels/silent letters ('environment', 'extremely', 'emissions', 'definitely', 'separate', 'government', 'knowledge', 'accommodation', 'restaurant', 'perseverance', 'opportunities', 'independently', 'responsibility'). 'team work' -> 'teamwork', 'every one' -> 'everyone', 'an other' -> 'another', BUT "a lot" (two words) is CORRECT. Accept valid British/American spelling variants ('colour/color', 'organise/organize', 'centre/center', 'theatre/theater', 'practise/practice').
4. WORD CHOICE, PREPOSITIONS, ARTICLES, VERBS & TENSE: Check collocated prepositions ('interested in', 'good at', 'keen on', 'depend on', 'listen to', 'similar to', 'different from', 'arrive at [place]/in [city]', 'take part in', 'succeed in', 'apply/wait/reason/responsible for', 'afraid/proud/capable of', 'help [someone] with', 'agree with [person]/on [plan]', 'discuss' + no preposition, "on weekdays" not "at weekdays"). Check singular countable nouns for missing 'a'/'an'/'the', countable vs uncountable ('amount'/'less'/'much' vs 'number'/'fewer'/'many'), wrong word forms ("advice" noun vs "advise" verb, "to easy" -> "too easy", "highly intelligence" -> "high intelligence", "&" in formal prose -> "and"), broken comparatives, doubled connectives ("But however"), passive formation ('was written', 'is considered'), verb tense consistency, and conditional matches (never "If you study..., you would...").
5. PUNCTUATION & COMMA RULES (INCLUDE SENTENCE STRUCTURE CONTEXT):
   - FANBOYS ('for, and, nor, but, or, yet, so'): Comma before FANBOYS ONLY when BOTH sides are complete independent clauses ('compound sentence'). NO comma when sharing the same subject ('simple sentence with compound predicate'). Oxford comma in lists is optional either way.
   - Subordinating Conjunctions (AWHITEBUS: 'although, when, if, though, even though, because, unless, since, after, before, while, until, so that'): Fronted subordinate clause takes a comma ('complex sentence'); main clause first usually takes NO comma before 'because'/'since'/'if'/'when' unless mid-sentence 'although'/'though'/'whereas' clearly adds extra non-essential info.
   - Relative Clauses ('Check C3'): "that" is ALWAYS defining (NO commas around it - never delete an unrelated comma elsewhere just because "that" follows). After an already-identified noun (proper name or my/our/his + unique person/thing), "who"/"which" is non-defining and takes commas on BOTH sides if mid-sentence. For other "who"/"which" clauses, apply the WHY test: essential = NO commas; extra info = commas before 'which'/'who' and closing comma if mid-sentence (never miss comma before non-defining 'which').
   - Phrase Positions ('Check C4'): Opening adverb/phrase before main subject takes a comma ('Firstly, ...' / 'In the background, ...'). Middle phrase about the subject takes commas on BOTH sides. End phrase answering WHERE/WHEN/HOW takes NO comma. End -ing phrase showing RESULT takes a comma before it ('She finished early, giving her time...').
   - Adjectives & Quantifiers ('Check C1'): Two or more descriptive adjectives before one noun take a comma ('a large, white envelope'); one adjective takes NO comma; quantifiers/numbers ('many', 'several', 'countless', 'three', 'both', 'all') take NO comma before an adjective ('many tall mountains'). NEVER mark adjective order.
   - Perception Verbs ('Check C2'): see/hear/watch/notice/feel/observe/spot + object + -ing takes NO comma ('see a cable car moving', never 'car, moving').
   - Possessive apostrophes: Check singular/plural possessives ('people's', 'today's'). Check hanging/dangling -ing/-ed participles only if attachment genuinely confuses meaning. Re-read the last sentence on its own.

DO NOT PENALISE (NEVER FLAG OR MENTION):
- Space before punctuation ("word , next") or extra spaces (transcription artefacts).
- Mid-sentence capitals on common nouns (transcription artefacts), OR capitals/exclamation marks used for emphasis ("UNFORGETTABLE!").
- Missing full stop on the very last sentence only.
- Valid British or American spelling variants; collective noun agreement ('is'/'are'); "a lot" (two words); Oxford comma either way; "till" (standard English - only flag after tell/say/know/think/hear needing 'that', or purpose needing 'so that'); digits ('15%', '2 AM'); adjective order.
- Comma before descriptive -ing/-ed phrase after a complete clause (except perception verbs above).
- Length or word count (NEVER mention word count anywhere; never penalise or reward length).
- Formal connective tucked inside a clause with commas on both sides ("The children, however, were smiling.").

BREVITY, INTEGRITY & EXACT ERROR LABELS:
- Repeated errors: Count the SAME repeated mistake/rule ONCE against Language mark; group or note repetitions clearly so a single habit never drops a band.
- Zero invented errors: Verify per row that 'original' != 'correction', a real rule is broken, it is not merely style preference, and it is not a transcription artefact. Show the MINIMUM change (do not insert new words when fixing punctuation). NEVER use em dashes anywhere.
- Brevity: Reader is 14-15 years old. Every error explanation is ONE short plain-English sentence naming the error type and quoting the student's wording; Content/Language feedback are 1-2 sentences each.
- Exact Error Type Labels: 'Spelling', 'Grammar', 'Punctuation' (include sentence structure context), 'Word Choice', 'Capitalisation', 'Run-on Sentence', 'Comma Splice', 'Non-defining Clause', 'Passive Voice' (or schema-matching concise category).`;

function findFirstMatchIndex(text: string, patterns: RegExp[]): number {
  let earliest = -1;
  for (const rx of patterns) {
    const m = rx.exec(text);
    if (m && (earliest === -1 || m.index < earliest)) {
      earliest = m.index;
    }
  }
  return earliest;
}

export function optimizeWritingExaminerPrompt(
  raw: string,
  limits?: MarksLimitsLike
): {
  content: string;
  changed: boolean;
} {
  let text = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (!text) {
    return { content: raw, changed: false };
  }
  if (text.includes(UNIFIED_CORE_RULES_HEADER)) {
    return { content: raw, changed: false };
  }

  const isLegacyExaminer =
    /edumenai-core-rules/i.test(text) ||
    /EMBEDDED LANGUAGE ERROR DETECTION GUIDE/i.test(text) ||
    /MANDATORY 7-POINT SENTENCE-BY-SENTENCE PRE-SCAN/i.test(text) ||
    /MANDATORY SENTENCE SWEEP/i.test(text) ||
    /END OF SHARED CORE RULES/i.test(text);

  if (!isLegacyExaminer) {
    return { content: raw, changed: false };
  }

  // 1. (Deferred) legacy file pointer header strip happens only after the shared block is replaced.
  const legacyHeaderRx =
    /^This file holds everything specific to this exercise:[\s\S]*?(?=={10,}\s*\nROLE\s*\n={10,})/i;

  // 2. Replace the huge duplicated Error Detection / edumenai-core-rules block once.
  const regionStart = findFirstMatchIndex(text, [
    /={10,}\s*\nERROR DETECTION\s*\n={10,}/i,
    /\*\*=== MANDATORY SENTENCE SWEEP/i,
    /\*\*=== ERROR DETECTION \(catch everything/i,
    /WHAT THIS FILE IS\s*\nEvery rule that must be identical/i,
    /\*\*=== EMBEDDED LANGUAGE ERROR DETECTION GUIDE ===\*\*/i
  ]);

  let replacedSharedBlock = false;
  if (regionStart !== -1) {
    const tail = text.slice(regionStart);
    const endMatch =
      /END OF SHARED CORE RULES(?:\s*\n={10,})*/i.exec(tail) ??
      /\*\*=== END OF ERROR DETECTION GUIDE ===\*\*(?:\s*\n={10,})*/i.exec(tail) ??
      /\n={10,}\s*\n(?=BEST-FIT REMINDERS|EXERCISE \d+ SPECIFICS|TONE CHECK|OUTPUT FORMAT)/i.exec(
        tail
      );
    if (endMatch) {
      const regionEnd = regionStart + endMatch.index + endMatch[0].length;
      text = `${text.slice(0, regionStart).trimEnd()}\n\n${UNIFIED_WRITING_CORE_RULES}\n\n${text
        .slice(regionEnd)
        .trimStart()}`;
      replacedSharedBlock = true;
    }
  }

  if (replacedSharedBlock) {
    // Remove top legacy file pointer header only when the shared block was actually replaced.
    text = text.replace(legacyHeaderRx, '');

    // Strip the redundant COMMONLY MISSED ERRORS bullet list now covered by unified rules.
    text = text.replace(
      /\*\*COMMONLY MISSED ERRORS \([^)]*\):\*\*\s*\n(?:- [^\n]*\n?)+/i,
      ''
    );

    // Strip redundant MARK-VS-FEEDBACK INDEPENDENCE recap when TWO JOBS, TWO STANDARDS is present.
    if (/TWO JOBS, TWO STANDARDS/i.test(text)) {
      text = text.replace(
        /\*\*MARK-VS-FEEDBACK INDEPENDENCE - THE CORE DISTINCTION:\*\*\s*\n[\s\S]*?(?=\n={10,}|\n\*\*#1 PRIORITY|\n\*\*===|\n---)/i,
        ''
      );
    }

    // Strip redundant short Anchor recap list when full **ANCHOR definitions already exist above.
    if (/\*\*ANCHOR\s+[A-Z0-9-]+/i.test(text)) {
      text = text.replace(
        /\*\*Anchors for Content allocation \(refer to standardisation anchors above\):\*\*\s*\n(?:- [^\n]*\n?)+/i,
        ''
      );
    }

    // Strip duplicate standalone "Before adding ANY error table row" reminder lines outside unified rules.
    const unifiedIdx = text.indexOf(UNIFIED_CORE_RULES_HEADER);
    const unifiedEndIdx =
      unifiedIdx !== -1 ? unifiedIdx + UNIFIED_WRITING_CORE_RULES.length : -1;
    if (unifiedEndIdx !== -1) {
      const afterUnified = text
        .slice(unifiedEndIdx)
        .replace(
          /^Before adding ANY error table row: verify (?:the )?student's text is ACTUALLY wrong\.[^\n]*$/gim,
          ''
        );
      text = `${text.slice(0, unifiedEndIdx)}${afterUnified}`;
    }
  }

  // 3. Refresh older OUTPUT CONTRACT line to include latest <ins> guidance if limits are known.
  let contractRefreshed = false;
  if (limits && /\nOUTPUT CONTRACT \(EdumenAI\):[^\n]*$/i.test(text)) {
    const refreshedText = text.replace(
      /\nOUTPUT CONTRACT \(EdumenAI\):[^\n]*$/i,
      `\n${buildWritingOutputContract(limits)}`
    );
    contractRefreshed = refreshedText !== text;
    text = refreshedText;
  }

  const optimized = normalizePromptWhitespace(text);
  if (optimized.length >= raw.length && !contractRefreshed) {
    return { content: raw, changed: false };
  }
  return {
    content: optimized,
    changed: optimized !== raw
  };
}

export function extractMarksLimitsFromExercise(
  templateSchema: TemplateConfig | Record<string, unknown> | null | undefined,
  fallbackTotalMarks: number
): MarksLimitsLike {
  const safeTotal =
    Number.isFinite(fallbackTotalMarks) && fallbackTotalMarks > 0
      ? Math.floor(fallbackTotalMarks)
      : 23;
  const parsed = TemplateSchema.safeParse(templateSchema);
  if (parsed.success) {
    const evalBlock = parsed.data.blocks.find((b) => b.type === 'examiner_evaluation');
    const props = (evalBlock?.props ?? {}) as Record<string, unknown>;
    const toPos = (v: unknown): number | undefined => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 1 ? Math.floor(n) : undefined;
    };
    const contentMax = toPos(props.contentMax);
    const languageMax = toPos(props.languageMax);
    const totalMarks = toPos(props.totalMarks) ?? safeTotal;
    if (contentMax !== undefined && languageMax !== undefined) {
      return { contentMax, languageMax, totalMarks };
    }
    if (totalMarks === 9) return { contentMax: 6, languageMax: 3, totalMarks: 9 };
    if (totalMarks === 12) return { contentMax: 6, languageMax: 6, totalMarks: 12 };
    if (totalMarks === 16) return { contentMax: 8, languageMax: 8, totalMarks: 16 };
    if (totalMarks === 23) return { contentMax: 8, languageMax: 15, totalMarks: 23 };
  }
  const half = Math.floor(safeTotal / 2);
  return { contentMax: half, languageMax: safeTotal - half, totalMarks: safeTotal };
}

export function optimizeExercisePromptEntries(
  entries: PromptEntry[],
  limits?: MarksLimitsLike
): {
  entries: PromptEntry[];
  changed: boolean;
  charsBefore: number;
  charsAfter: number;
  estTokensBefore: number;
  estTokensAfter: number;
  perPrompt: PromptOptimizationItemResult[];
} {
  let anyChanged = false;
  let totalBefore = 0;
  let totalAfter = 0;
  const perPrompt: PromptOptimizationItemResult[] = [];

  const nextEntries = entries.map((entry) => {
    const rawContent = String(entry.content || '');
    const charsBefore = rawContent.length;
    totalBefore += charsBefore;

    // Never alter Reading/Listening comprehension guidance or task extraction prompts.
    if (entry.key === 'comprehension_examiner_guidance' || entry.key === 'task_extraction') {
      totalAfter += charsBefore;
      perPrompt.push({
        key: entry.key,
        label: entry.label,
        changed: false,
        charsBefore,
        charsAfter: charsBefore,
        estTokensBefore: estimateTokens(charsBefore),
        estTokensAfter: estimateTokens(charsBefore)
      });
      return entry;
    }

    let result: { content: string; changed: boolean } = { content: rawContent, changed: false };
    if (
      entry.key === 'transcription_prompt' ||
      (entry.taskType === 'vision' &&
        /STRICT VERBATIM HANDWRITING TRANSCRIPTION ENGINE|MANDATORY VISUAL-FIDELITY AUDIT/i.test(
          rawContent
        ))
    ) {
      result = optimizeWritingTranscriptionPrompt(rawContent);
    } else if (
      entry.key === 'marking_calibration' ||
      (entry.taskType === 'evaluation' &&
        (/MANDATORY MARKING ACCURACY AND CALIBRATION PROTOCOL/i.test(rawContent) ||
          /OFFICIAL-EXAMINER CALIBRATION OVERRIDE/i.test(rawContent)))
    ) {
      result = optimizeWritingCalibrationPrompt(rawContent);
    } else if (entry.key === 'examiner_rubric' || entry.taskType === 'evaluation') {
      result = optimizeWritingExaminerPrompt(rawContent, limits);
    }

    const charsAfter = result.content.length;
    totalAfter += charsAfter;
    if (result.changed) {
      anyChanged = true;
    }

    perPrompt.push({
      key: entry.key,
      label: entry.label,
      changed: result.changed,
      charsBefore,
      charsAfter,
      estTokensBefore: estimateTokens(charsBefore),
      estTokensAfter: estimateTokens(charsAfter)
    });

    return result.changed ? PromptEntrySchema.parse({ ...entry, content: result.content }) : entry;
  });

  return {
    entries: nextEntries,
    changed: anyChanged,
    charsBefore: totalBefore,
    charsAfter: totalAfter,
    estTokensBefore: estimateTokens(totalBefore),
    estTokensAfter: estimateTokens(totalAfter),
    perPrompt
  };
}

function parseRawPromptEntries(raw: Prisma.JsonValue | unknown): PromptEntry[] {
  if (!Array.isArray(raw)) return [];
  const parsed: PromptEntry[] = [];
  for (const item of raw) {
    const res = PromptEntrySchema.safeParse(item);
    if (res.success) parsed.push(res.data);
  }
  return parsed;
}

export async function optimizeLegacyExercisesAdmin(options?: {
  dryRun?: boolean;
  code?: string;
  publish?: boolean;
}): Promise<LegacyPromptOptimizationReport> {
  const dryRun = Boolean(options?.dryRun);
  const shouldPublish = options?.publish !== false;
  const filterCode = options?.code?.trim();

  const exercises = await prisma.exercise.findMany({
    where: {
      ...(filterCode ? { code: filterCode } : {})
    },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    include: {
      promptVersions: {
        orderBy: [{ isActive: 'desc' }, { version: 'desc' }],
        take: 3
      }
    }
  });

  const results: ExerciseOptimizationResult[] = [];
  let optimizedCount = 0;
  let skippedCount = 0;
  let totalCharsBefore = 0;
  let totalCharsAfter = 0;

  for (const ex of exercises) {
    const activeVersion = ex.promptVersions.find((v) => v.isActive) ?? null;
    const targetVersion = activeVersion ?? ex.promptVersions[0] ?? null;
    if (!targetVersion) {
      skippedCount += 1;
      continue;
    }

    const entries = parseRawPromptEntries(targetVersion.promptEntries);
    if (entries.length === 0) {
      skippedCount += 1;
      continue;
    }

    const limits = extractMarksLimitsFromExercise(
      targetVersion.templateSchema as Record<string, unknown>,
      ex.totalMarks
    );
    const optimized = optimizeExercisePromptEntries(entries, limits);

    totalCharsBefore += optimized.charsBefore;
    totalCharsAfter += optimized.charsAfter;

    let finalVersionNumber = targetVersion.version;
    let finalPublishedVersion: number | null = activeVersion ? activeVersion.version : null;

    if (optimized.changed) {
      optimizedCount += 1;
      if (!dryRun) {
        const saved = await saveExerciseDraftAdmin(ex.code, {
          promptEntries: optimized.entries
        });
        finalVersionNumber = saved.draftVersion.version;
        if (shouldPublish && activeVersion) {
          const published = await publishExerciseAdmin(ex.code, saved.draftVersion.id);
          finalPublishedVersion = published.publishedVersion.version;
        }
        logger.info(
          {
            code: ex.code,
            charsBefore: optimized.charsBefore,
            charsAfter: optimized.charsAfter,
            publishedVersion: finalPublishedVersion
          },
          '[WritingPromptOptimizer] Optimized legacy exercise prompts'
        );
      }
    } else {
      skippedCount += 1;
    }

    results.push({
      code: ex.code,
      title: ex.title,
      skill: ex.skill,
      versionId: targetVersion.id,
      versionNumber: finalVersionNumber,
      publishedVersionNumber: finalPublishedVersion,
      changed: optimized.changed,
      charsBefore: optimized.charsBefore,
      charsAfter: optimized.charsAfter,
      estTokensBefore: optimized.estTokensBefore,
      estTokensAfter: optimized.estTokensAfter,
      prompts: optimized.perPrompt
    });
  }

  const savedChars = Math.max(0, totalCharsBefore - totalCharsAfter);
  const savedPct =
    totalCharsBefore > 0 ? Math.round((savedChars / totalCharsBefore) * 1000) / 10 : 0;

  return {
    dryRun,
    scannedCount: exercises.length,
    optimizedCount,
    skippedCount,
    totalCharsBefore,
    totalCharsAfter,
    savedChars,
    savedPct,
    estTokensBefore: estimateTokens(totalCharsBefore),
    estTokensAfter: estimateTokens(totalCharsAfter),
    results
  };
}
