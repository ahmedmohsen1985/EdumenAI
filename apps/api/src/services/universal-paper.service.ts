import crypto from 'node:crypto';
import type { Prisma, User } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import {
  ReorderMarkSchemesSchema,
  UpdateInstructorPaperGraderSettingsSchema,
  UpsertReadingMarkSchemeSchema,
  UpsertUniversalPromptExerciseSchema,
  type CustomMarkSchemeSummary,
  type PaperGraderAssignedInstructor,
  type PaperGraderIntegrityConfig,
  type PaperGraderIntegrityItem,
  type PaperGraderSkillVisibility,
  type PaperGraderVisibilitySummary,
  type ReadingMarkSchemeSection,
  type ReadingMarkSchemeView,
  type UniversalPaperSkill,
  type UniversalPromptExerciseView,
  type UniversalPromptSlot,
  type UpsertReadingMarkScheme,
  type UpsertUniversalPromptExercise
} from '@edumenai/shared';
import { extractAndParseJson } from '../ai-gateway/evaluation.pipeline.js';
import { AiServiceError, invokeAiModel } from '../ai-gateway/index.js';
import { appCache } from '../lib/cache.js';
import { logger } from '../lib/logger.js';
import { prisma, TX_OPTIONS } from '../lib/prisma.js';
import { getIntegrityConfig } from './ai-detector.service.js';
import { checkCreditEligibility, deductCreditsForAiUsage } from './credits.service.js';
import { HttpError } from './exercise.service.js';
import { createNotification } from './notification.service.js';

export const SYSTEM_PAPER_EXERCISE_CODES: Record<UniversalPaperSkill, string> = {
  WRITING: 'universal-paper-writing',
  READING: 'universal-paper-reading',
  LISTENING: 'universal-paper-listening'
};

interface SeedExerciseSpec {
  skill: UniversalPaperSkill;
  code: string;
  title: string;
  subtitle: string;
  sortOrder: number;
  totalMarks: number;
  contentMax: number | null;
  languageMax: number | null;
  questionRange: string;
  attachPdfToEvaluator: boolean;
  prompts: UniversalPromptSlot[];
}

const DEFAULT_WRITING_EXERCISES: readonly SeedExerciseSpec[] = [
  {
    skill: 'WRITING',
    code: 'ex1',
    title: 'Exercise 1 — Photo Description',
    subtitle: 'Short descriptive writing (30–50 words · 9 marks)',
    sortOrder: 1,
    totalMarks: 9,
    contentMax: 6,
    languageMax: 3,
    questionRange: 'Q01',
    attachPdfToEvaluator: true,
    prompts: [
      {
        key: 'rubric_and_anchors',
        label: 'Rubric and Anchors',
        role: 'rubric',
        content: [
          'Oxford AQA International GCSE ESL 9280/W — Question 01 (9 marks total).',
          'Content & Communication (max 6 marks):',
          '- Level 3 (5–6): The response is relevant and detailed. Communication is clear.',
          '- Level 2 (3–4): The response is mostly relevant. There is some delay in communication.',
          '- Level 1 (1–2): The response contains some relevant words and/or phrases.',
          '- Below Level 1 (0): Content is below the required standard for Level 1.',
          'Language (max 3 marks):',
          '- Level 3 (3): Spelling and punctuation are accurate.',
          '- Level 2 (2): Some complex words are spelt correctly. Sentence demarcation is usually accurate.',
          '- Level 1 (1): Simple words are usually spelt correctly. There is some appropriate use of punctuation.',
          '- Below Level 1 (0): Language is below the required standard for Level 1.',
          'Notes: Credit widely accepted geographical variations of spelling where appropriate. Approximate target is 30–50 words, and all work produced must be marked and credited.'
        ].join('\n')
      },
      {
        key: 'marker_protocol',
        label: 'Marker Protocol',
        role: 'protocol',
        content: [
          '1. Verify relevance directly against the photograph attached for Q01.',
          '2. Reward concrete visual details (people, clothing, setting, actions, background, colours, atmosphere).',
          '3. List specific "Earned" visual/content details concisely, identify grammar/spelling/demarcation errors accurately, and keep Content (0–6) and Language (0–3) strictly within limits.'
        ].join('\n')
      },
      {
        key: 'ocr_handwritten',
        label: 'OCR Handwritten',
        role: 'ocr',
        content: [
          'Locate Question 01 (Photo Description, ~9 marks).',
          'Transcribe the handwritten response verbatim (preserving spelling errors, punctuation, crossed-out words skipped). Also extract the question rubric line above the photograph and note the exact page number.'
        ].join('\n')
      }
    ]
  },
  {
    skill: 'WRITING',
    code: 'ex2',
    title: 'Exercise 2 — Transactional Writing (Letter / Email)',
    subtitle: 'Semi-formal/informal letter with 3 compulsory bullet points (50–70 words · 12 marks)',
    sortOrder: 2,
    totalMarks: 12,
    contentMax: 6,
    languageMax: 6,
    questionRange: 'Q02',
    attachPdfToEvaluator: false,
    prompts: [
      {
        key: 'rubric_and_anchors',
        label: 'Rubric and Anchors',
        role: 'rubric',
        content: [
          'Oxford AQA International GCSE ESL 9280/W — Question 02 (12 marks total).',
          'Three compulsory bullet points must be addressed for full Content marks.',
          'Content & Communication (max 6 marks):',
          '- Level 3 (5–6): Relevant and detailed. Communication is clear. Full coverage of all 3 key points.',
          '- Level 2 (3–4): Mostly relevant. Some delay in communication. Partial coverage of key points.',
          '- Level 1 (1–2): Contains some relevant words/phrases. Minimal coverage of key points.',
          '- Below Level 1 (0): Below required standard.',
          'Language (max 6 marks):',
          '- Level 3 (5–6): Spelling and punctuation are accurate. Uses a wide variety of appropriate vocabulary and grammatical structures.',
          '- Level 2 (3–4): Some complex words spelt correctly. Sentence demarcation usually accurate. Some variety of vocabulary and structures.',
          '- Level 1 (1–2): Simple words usually spelt correctly. Some punctuation. Vocabulary and structures limited, repetitive, or inappropriate.',
          'Word count guidance ~50–70 words; mark and credit all work produced.'
        ].join('\n')
      },
      {
        key: 'marker_protocol',
        label: 'Marker Protocol',
        role: 'protocol',
        content: [
          '1. Check all 3 compulsory bullet points from the printed prompt.',
          '2. Reward appropriate letter/email register, clear paragraphing, and lexical range.',
          '3. Highlight specific comma splices, tense errors, or missing bullet points in the examiner note and revision tip.'
        ].join('\n')
      },
      {
        key: 'ocr_handwritten',
        label: 'OCR Handwritten',
        role: 'ocr',
        content: [
          'Locate Question 02 (50–70 word Letter, [12 marks]).',
          'Extract the full question prompt including its 3 bullet points, and transcribe the student handwritten letter verbatim including salutation and sign-off.'
        ].join('\n')
      }
    ]
  },
  {
    skill: 'WRITING',
    code: 'ex3',
    title: 'Exercise 3 — Extended Structured Writing (Article / Blog)',
    subtitle: 'Four compulsory bullet points (70–90 words · 16 marks)',
    sortOrder: 3,
    totalMarks: 16,
    contentMax: 8,
    languageMax: 8,
    questionRange: 'Q03',
    attachPdfToEvaluator: false,
    prompts: [
      {
        key: 'rubric_and_anchors',
        label: 'Rubric and Anchors',
        role: 'rubric',
        content: [
          'Oxford AQA International GCSE ESL 9280/W — Question 03 (16 marks total).',
          'Four compulsory bullet points must be covered.',
          'Content & Communication (max 8 marks):',
          '- Level 4 (7–8): Excellent, fully relevant and detailed, conveying a wide range of detail. Clear and coherent.',
          '- Level 3 (5–6): Good, almost always relevant, conveys a range of detail with occasional ambiguity.',
          '- Level 2 (3–4): Satisfactory, generally relevant with some variety in detail; occasional breakdowns.',
          '- Level 1 (1–2): Limited attempt; lacks clarity with frequent breakdowns.',
          'Language (max 8 marks):',
          '- Level 4 (7–8): Spelling & punctuation accurate. Wide variety of effective vocabulary & structures.',
          '- Level 3 (5–6): Spelling & punctuation generally accurate. Variety of appropriate vocabulary & structures.',
          '- Level 2 (3–4): More accurate than inaccurate. Some success in variation.',
          '- Level 1 (1–2): Frequent errors; limited/repetitive vocabulary and structures.',
          'May span two consecutive pages (e.g. pages 4–5); credit all work produced.'
        ].join('\n')
      },
      {
        key: 'marker_protocol',
        label: 'Marker Protocol',
        role: 'protocol',
        content: [
          '1. Verify coverage of all 4 compulsory bullet points.',
          '2. Apply best-fit level judgment across Content (0–8) and Language (0–8).',
          '3. Cite exact words praised and exact misspellings/punctuation slips (e.g. "alot", comma omissions).'
        ].join('\n')
      },
      {
        key: 'ocr_handwritten',
        label: 'OCR Handwritten',
        role: 'ocr',
        content: [
          'Locate Question 03 (70–90 word Article/Blog, [16 marks]). Remember Q03 answers often continue onto the next lined page (or Additional pages at the end). Combine all continuation paragraphs into one complete transcription for Q03 and record the primary page number.'
        ].join('\n')
      }
    ]
  },
  {
    skill: 'WRITING',
    code: 'ex4',
    title: 'Exercise 4 — Persuasive / Argumentative Article',
    subtitle: 'Extended essay with optional guiding bullets (100–150 words · 23 marks)',
    sortOrder: 4,
    totalMarks: 23,
    contentMax: 8,
    languageMax: 15,
    questionRange: 'Q04',
    attachPdfToEvaluator: false,
    prompts: [
      {
        key: 'rubric_and_anchors',
        label: 'Rubric and Anchors',
        role: 'rubric',
        content: [
          'Oxford AQA International GCSE ESL 9280/W — Question 04 (23 marks total).',
          'Bullet points ("You could include") are optional prompts to guide students, NOT compulsory.',
          'Content & Communication (max 8 marks):',
          '- Level 4 (7–8): Excellent, fully relevant and detailed, wide range of detail, clear and coherent.',
          '- Level 3 (5–6): Good, almost always relevant, range of detail, generally coherent.',
          '- Level 2 (3–4): Satisfactory, generally relevant; occasional breakdowns.',
          '- Level 1 (1–2): Limited attempt; frequent breakdowns.',
          'Language (max 15 marks):',
          '- Level 5 (13–15): Sophisticated vocabulary & grammatical structures for effect; complex sentences handled with confidence; fluent & effective; high accuracy with only occasional minor errors.',
          '- Level 4 (10–12): Varied vocabulary with some success in structures for effect; complex sentences generally secure; good accuracy.',
          '- Level 3 (7–9): Some success in variety; complex sentences attempted and sometimes successful; general accuracy.',
          '- Level 2 (4–6): Clear attempt at variety; simple sentences generally secure; more accuracy than inaccuracy.',
          '- Level 1 (1–3): Little range; short/insecure sentences; frequent errors.'
        ].join('\n')
      },
      {
        key: 'marker_protocol',
        label: 'Marker Protocol',
        role: 'protocol',
        content: [
          '1. Distinguish carefully between Level 4 (10–12) and Level 5 (13–15) on Language: comma splices, sentence fragments ("Which is why..."), or run-on sentences cap Language within Level 4 even when vocabulary is strong.',
          '2. Provide detailed inline correction list, positive content feedback, and an upgraded Level 5 corrected version using <mark> and <ins> tags.'
        ].join('\n')
      },
      {
        key: 'ocr_handwritten',
        label: 'OCR Handwritten',
        role: 'ocr',
        content: [
          'Locate Question 04 (100–150 word Article/Essay, [23 marks]). Check continuation pages immediately after Q04 as well as any filled Additional pages at the end labeled Question 04. Transcribe verbatim without auto-correcting student mistakes.'
        ].join('\n')
      }
    ]
  }
];

const DEFAULT_READING_EXERCISES: readonly SeedExerciseSpec[] = [
  {
    skill: 'READING',
    code: 'ex1',
    title: 'Exercise 1 — Text 1 (Short Email / Narrative)',
    subtitle: 'Questions 01–06 · Objective MCQ (6 marks)',
    sortOrder: 1,
    totalMarks: 6,
    contentMax: null,
    languageMax: null,
    questionRange: 'Q01–06',
    attachPdfToEvaluator: false,
    prompts: [
      {
        key: 'rubric_and_anchors',
        label: 'Rubric and Anchors',
        role: 'rubric',
        content: [
          'Oxford AQA International GCSE ESL 9280/R — Text 1 (Questions 01 to 06 · 1 mark each · Total 6 marks).',
          'Accept only the exact correct option letter (A, B, or C) matching the text / official mark scheme.',
          'Award 1 mark for exact match, 0 marks otherwise.'
        ].join('\n')
      },
      {
        key: 'marker_protocol',
        label: 'Marker Protocol',
        role: 'protocol',
        content: [
          '1. Verify each handwritten letter in the box against the mark scheme (or the source passage if grading in Universal mode).',
          '2. Quote the exact evidence phrase from Text 1 explaining why the chosen letter is right or wrong.'
        ].join('\n')
      },
      {
        key: 'ocr_handwritten',
        label: 'OCR Handwritten',
        role: 'ocr',
        content: [
          'Inspect Questions 01–06 carefully. Look directly inside each small square answer box to read the handwritten letter (A, B, or C). Be extra careful distinguishing curved vs straight strokes (e.g. A vs C vs B). Record exact question number, option text, student letter, pageNumber, and vertical yPercent.'
        ].join('\n')
      }
    ]
  },
  {
    skill: 'READING',
    code: 'ex2',
    title: 'Exercise 2 — Text 2 (Informative Article)',
    subtitle: 'Questions 07–14 · Short Answer, Synonym & Multi-MCQ (12 marks)',
    sortOrder: 2,
    totalMarks: 12,
    contentMax: null,
    languageMax: null,
    questionRange: 'Q07–14',
    attachPdfToEvaluator: false,
    prompts: [
      {
        key: 'rubric_and_anchors',
        label: 'Rubric and Anchors',
        role: 'rubric',
        content: [
          'Oxford AQA International GCSE ESL 9280/R — Text 2 (Questions 07 to 14 · Total 12 marks).',
          'Open responses: accept reasonable spelling variations where intended meaning is not lost and would be understood if spoken phonetically.',
          'List questions (e.g. Q09 [2 marks]): credit distinct valid points matching mark scheme; reject overly vague restatements that miss required specificity.',
          'Own-words vocabulary questions (e.g. Q11 [2 marks]): award 1 mark per explained idea/component.',
          'Two-box MCQ questions (Q12, Q13 [2 marks each]): accept letters in any order; 1 mark per correct letter.'
        ].join('\n')
      },
      {
        key: 'marker_protocol',
        label: 'Marker Protocol',
        role: 'protocol',
        content: [
          'Evaluate each question strictly item-by-item without inflating or deducting unfairly: check exact question phrasing (e.g. "what can you learn" vs location) and credit every valid bullet even if written phonetically.'
        ].join('\n')
      },
      {
        key: 'ocr_handwritten',
        label: 'OCR Handwritten',
        role: 'ocr',
        content: [
          'Locate Text 2 and Questions 07–14. Include the printed reading passage text so the evaluator has full context, and transcribe every handwritten line (including numbered list lines 1, 2 and double MCQ boxes) verbatim per question number with exact pageNumber and yPercent.'
        ].join('\n')
      }
    ]
  },
  {
    skill: 'READING',
    code: 'ex3',
    title: 'Exercise 3 — Text 3 (Extended Feature Article)',
    subtitle: 'Questions 15–24 · Retrieval, Synonyms, Grammar-Aware Lists & 4-of-8 MCQ (18 marks)',
    sortOrder: 3,
    totalMarks: 18,
    contentMax: null,
    languageMax: null,
    questionRange: 'Q15–24',
    attachPdfToEvaluator: false,
    prompts: [
      {
        key: 'rubric_and_anchors',
        label: 'Rubric and Anchors',
        role: 'rubric',
        content: [
          'Oxford AQA International GCSE ESL 9280/R — Text 3 (Questions 15 to 24 · Total 18 marks).',
          'Enforce grammatical form requirements when specified (e.g. past tense verbs on Q18/Q19 when required by the mark scheme).',
          'Own-words 2-mark questions require explaining BOTH semantic components of the quoted phrase.',
          'Four-statement MCQ (Q20 [4 marks]): letters A–H accepted in any order; 1 mark per correct letter.',
          'Accept reasonable spelling variations on open responses where meaning is unambiguous.'
        ].join('\n')
      },
      {
        key: 'marker_protocol',
        label: 'Marker Protocol',
        role: 'protocol',
        content: [
          'Check tense alignment where required, verify each of the 4 boxes on Q20 individually, and break down "Earned" vs "Missed" clearly for multi-mark items.'
        ].join('\n')
      },
      {
        key: 'ocr_handwritten',
        label: 'OCR Handwritten',
        role: 'ocr',
        content: [
          'Locate Text 3 and Questions 15–24. Transcribe Text 3 paragraphs concisely and every student handwritten response/box letter for Q15–Q24 verbatim with exact pageNumber and yPercent. Skip any crossed-out words.'
        ].join('\n')
      }
    ]
  },
  {
    skill: 'READING',
    code: 'ex4',
    title: 'Exercise 4 — Text 4 (Longest Literary / Analytical Text)',
    subtitle: 'Questions 25–35 · Nuanced Inference, Own-Words & Text Analysis (24 marks)',
    sortOrder: 4,
    totalMarks: 24,
    contentMax: null,
    languageMax: null,
    questionRange: 'Q25–35',
    attachPdfToEvaluator: false,
    prompts: [
      {
        key: 'rubric_and_anchors',
        label: 'Rubric and Anchors',
        role: 'rubric',
        content: [
          'Oxford AQA International GCSE ESL 9280/R — Text 4 (Questions 25 to 35 · Total 24 marks).',
          '3-mark own-words explanation (Q25 [3 marks]): 1 mark per distinct element explained accurately in candidate own words (do not credit direct lifting of the target words).',
          'List questions (Q26 [4 marks], Q28 [3 marks], Q33 [4 marks], Q34 [2 marks]): check verb form / specificity criteria.',
          'Accept reasonable spelling variations where phonetic meaning is preserved.'
        ].join('\n')
      },
      {
        key: 'marker_protocol',
        label: 'Marker Protocol',
        role: 'protocol',
        content: [
          'Award partial credit (e.g. 2/3 or 1/2) transparently according to component breakdown, clearly stating which phrase element was earned and which missed.'
        ].join('\n')
      },
      {
        key: 'ocr_handwritten',
        label: 'OCR Handwritten',
        role: 'ocr',
        content: [
          'Locate Text 4 and Questions 25–35. Include Text 4 paragraphs and transcribe all handwritten answers and MCQ boxes for Q25–Q35 verbatim with exact pageNumber and yPercent.'
        ].join('\n')
      }
    ]
  }
];

const DEFAULT_LISTENING_EXERCISES: readonly SeedExerciseSpec[] = [
  {
    skill: 'LISTENING',
    code: 'task1',
    title: 'Task 1 — Short Statements / Extracts',
    subtitle: 'Questions 01–04 · 4 short statements MCQ (8 marks)',
    sortOrder: 1,
    totalMarks: 8,
    contentMax: null,
    languageMax: null,
    questionRange: 'Q01–04',
    attachPdfToEvaluator: false,
    prompts: [
      {
        key: 'rubric_and_anchors',
        label: 'Rubric and Anchors',
        role: 'rubric',
        content: [
          'Oxford AQA International GCSE ESL 9280/L — Task 1 (Questions 01 to 04 · 8 marks total).',
          'Four short everyday statements/dialogues tested via multiple-choice questions (A, B, or C).',
          'Accept only the exact correct option letter(s) matching the official mark scheme or transcript evidence.',
          'Right-speaker & right-time distractor rule: speakers routinely mention distractor options as past habits, rejected alternatives, or another person\'s preference before confirming the actual answer — credit only the final affirmed point by the target speaker at the relevant time.'
        ].join('\n')
      },
      {
        key: 'marker_protocol',
        label: 'Marker Protocol',
        role: 'protocol',
        content: [
          '1. Verify each handwritten letter inside the square MCQ box(es) for Q01–Q04 against the mark scheme (or extracted question prompts in Universal AI mode).',
          '2. When marks are lost, explain clearly why the chosen distractor reflects the wrong speaker, wrong time frame, or a rejected option.'
        ].join('\n')
      },
      {
        key: 'ocr_handwritten',
        label: 'OCR Handwritten',
        role: 'ocr',
        content: [
          'Locate Task 1 and Questions 01–04 (including any sub-parts such as 01.1, 01.2). Look directly inside each small square MCQ answer box to read the handwritten letter (A, B, or C) carefully, distinguishing curved vs straight strokes. Transcribe exact question number, printed prompt & options, student letter, pageNumber, and vertical yPercent.'
        ].join('\n')
      }
    ]
  },
  {
    skill: 'LISTENING',
    code: 'task2',
    title: 'Task 2 — Conversation (Short Answers)',
    subtitle: 'Questions 05–08 · Dialogue comprehension & short answers (8 marks)',
    sortOrder: 2,
    totalMarks: 8,
    contentMax: null,
    languageMax: null,
    questionRange: 'Q05–08',
    attachPdfToEvaluator: false,
    prompts: [
      {
        key: 'rubric_and_anchors',
        label: 'Rubric and Anchors',
        role: 'rubric',
        content: [
          'Oxford AQA International GCSE ESL 9280/L — Task 2 (Questions 05 to 08 · 8 marks total).',
          'Conversation between two speakers tested via short-answer retrieval and note-completion items.',
          'Sound-based spelling acceptance rule: accept phonetic or imperfect misspellings whenever the intended English word is clear and unambiguous when spoken aloud, provided it does not form a different valid word with the wrong meaning.',
          'Right-speaker & right-time distractor rule: verify both which speaker expresses the point and when it occurs (past vs present vs future); reject points belonging to the other speaker or retracted later in the conversation.',
          'Do not penalise minor grammatical errors unless meaning is obscured.'
        ].join('\n')
      },
      {
        key: 'marker_protocol',
        label: 'Marker Protocol',
        role: 'protocol',
        content: [
          '1. Grade each short-answer line and multi-mark item in Q05–Q08 strictly against the mark scheme (or question focus in Universal AI mode).',
          '2. Apply sound-based spelling acceptance generously when phonetics match the target word, while enforcing speaker attribution and time/tense accuracy.'
        ].join('\n')
      },
      {
        key: 'ocr_handwritten',
        label: 'OCR Handwritten',
        role: 'ocr',
        content: [
          'Locate Task 2 and Questions 05–08. Transcribe printed question prompts, speaker context, and every handwritten student response verbatim WITHOUT auto-correcting spelling so sound-based marking can be applied fairly. Skip crossed-out words and record exact pageNumber and yPercent.'
        ].join('\n')
      }
    ]
  },
  {
    skill: 'LISTENING',
    code: 'task3',
    title: 'Task 3 — Talk / Presentation (Gap Fill)',
    subtitle: 'Questions 09–12 · Sentence & note gap-fill completion (8 marks)',
    sortOrder: 3,
    totalMarks: 8,
    contentMax: null,
    languageMax: null,
    questionRange: 'Q09–12',
    attachPdfToEvaluator: false,
    prompts: [
      {
        key: 'rubric_and_anchors',
        label: 'Rubric and Anchors',
        role: 'rubric',
        content: [
          'Oxford AQA International GCSE ESL 9280/L — Task 3 (Questions 09 to 12 · 8 marks total).',
          'Monologue talk or presentation with sentence/note gap-fill completion items.',
          'Sound-based spelling acceptance rule: accept reasonable phonetic spellings that clearly represent the target word when read aloud, unless the misspelling creates a different valid word with an incorrect meaning.',
          'Right-speaker & right-time distractor rule: ensure the filled item matches the exact time frame and context of the sentence frame rather than a distractor mentioned earlier/later in the talk. Numbers, dates, times, and prices must be accurate.'
        ].join('\n')
      },
      {
        key: 'marker_protocol',
        label: 'Marker Protocol',
        role: 'protocol',
        content: [
          '1. Check each numbered gap in Q09–Q12 individually against the mark scheme and surrounding sentence frame.',
          '2. Credit unambiguous phonetic spellings, and clearly note if a distractor value, wrong unit, or mismatched grammatical fit caused a lost mark.'
        ].join('\n')
      },
      {
        key: 'ocr_handwritten',
        label: 'OCR Handwritten',
        role: 'ocr',
        content: [
          'Locate Task 3 and Questions 09–12. Transcribe the full printed gap-fill sentences/notes (clearly indicating each numbered blank) and transcribe every handwritten word or number inside each gap verbatim without auto-correcting spelling. Record exact pageNumber and yPercent.'
        ].join('\n')
      }
    ]
  },
  {
    skill: 'LISTENING',
    code: 'task4',
    title: 'Task 4 — Interview (Short Answers / Table)',
    subtitle: 'Questions 13–16 · Interview comprehension & table completion (8 marks)',
    sortOrder: 4,
    totalMarks: 8,
    contentMax: null,
    languageMax: null,
    questionRange: 'Q13–16',
    attachPdfToEvaluator: false,
    prompts: [
      {
        key: 'rubric_and_anchors',
        label: 'Rubric and Anchors',
        role: 'rubric',
        content: [
          'Oxford AQA International GCSE ESL 9280/L — Task 4 (Questions 13 to 16 · 8 marks total).',
          'Interview between host/interviewer and guest tested via short answers and structured table completion.',
          'Right-speaker & right-time distractor rule: interviewers often suggest an assumption or cite another person\'s opinion that the interviewee corrects, qualifies, or contrasts with the past — award marks ONLY for the target speaker\'s confirmed point at the specified time.',
          'Sound-based spelling acceptance rule: accept phonetic spellings where intended meaning is clear when spoken aloud; require answers to match the specific table column or question focus.'
        ].join('\n')
      },
      {
        key: 'marker_protocol',
        label: 'Marker Protocol',
        role: 'protocol',
        content: [
          '1. Verify each question and table cell in Q13–Q16 against column headings/question focus and mark scheme points.',
          '2. Explicitly verify speaker attribution (interviewer vs interviewee) and temporal accuracy, and list earned vs missed points on multi-mark items.'
        ].join('\n')
      },
      {
        key: 'ocr_handwritten',
        label: 'OCR Handwritten',
        role: 'ocr',
        content: [
          'Locate Task 4 and Questions 13–16 (including any completion tables). Capture table column headers, row labels, printed question prompts, and every handwritten answer inside each table cell or answer line verbatim without auto-correcting spelling. Record exact pageNumber and yPercent.'
        ].join('\n')
      }
    ]
  },
  {
    skill: 'LISTENING',
    code: 'task5',
    title: 'Task 5 — Extended Talk (MCQ / Tick-Box / Short & Own-Words)',
    subtitle: 'Questions 17–21 · Mixed MCQ, tick-box, short answer & own-words (8 marks)',
    sortOrder: 5,
    totalMarks: 8,
    contentMax: null,
    languageMax: null,
    questionRange: 'Q17–21',
    attachPdfToEvaluator: false,
    prompts: [
      {
        key: 'rubric_and_anchors',
        label: 'Rubric and Anchors',
        role: 'rubric',
        content: [
          'Oxford AQA International GCSE ESL 9280/L — Task 5 (Questions 17 to 21 · 8 marks total).',
          'Extended talk featuring mixed item formats: MCQ, tick-box statement selection, short answers, and own-words / inference questions.',
          'MCQ & Tick-Box rule: award 1 mark per correct option/ticked box; if the candidate ticks more than the permitted number of boxes, deduct 1 mark per excess tick (minimum 0) per Oxford AQA rubric.',
          'Sound-based spelling & own-words rule: accept phonetic spellings on open responses where meaning is clear; on own-words items, credit accurate paraphrase of speaker attitude, reason, or implication.',
          'Right-speaker & right-time distractor rule: watch carefully for hedging, attitude shifts, and rejected alternatives across the talk.'
        ].join('\n')
      },
      {
        key: 'marker_protocol',
        label: 'Marker Protocol',
        role: 'protocol',
        content: [
          '1. Apply item-appropriate marking for MCQ letters, tick-box count limits, short retrieval, and own-words paraphrase in Q17–Q21.',
          '2. Explain distractor traps, missing own-words elements, or excess-tick penalties concisely in examinerNote.'
        ].join('\n')
      },
      {
        key: 'ocr_handwritten',
        label: 'OCR Handwritten',
        role: 'ocr',
        content: [
          'Locate Task 5 and Questions 17–21. Read every MCQ letter box, every tick-box grid (explicitly listing which statement letters/rows are ticked vs blank), and every handwritten short or own-words response verbatim without auto-correcting spelling. Record exact pageNumber and yPercent.'
        ].join('\n')
      }
    ]
  }
];

const OFFICIAL_JUNE_2026_READING_MS: UpsertReadingMarkScheme = {
  title: 'Oxford AQA 9280/R — June 2026 (Official)',
  paperCode: 'Jun26/9280/R',
  examSession: 'June 2026',
  totalMarks: 60,
  isActive: true,
  sections: [
    {
      exerciseCode: 'ex1',
      title: 'Text 1 — Email (Kris to Uncle Marius)',
      textTitle: 'Text 1 Email',
      maxMarks: 6,
      questions: [
        { qNum: '01', marks: 1, topic: 'Identifying Information', questionType: 'mcq', acceptedAnswers: ['B (Last month)'], markingGuidance: '1 mark for B.' },
        { qNum: '02', marks: 1, topic: 'Identifying Information', questionType: 'mcq', acceptedAnswers: ['B (Guitar)'], markingGuidance: '1 mark for B.' },
        { qNum: '03', marks: 1, topic: 'Main Point of Paragraph', questionType: 'mcq', acceptedAnswers: ['A (To tell the reader about band practices)'], markingGuidance: '1 mark for A.' },
        { qNum: '04', marks: 1, topic: 'Identifying Correct Statement', questionType: 'mcq', acceptedAnswers: ['C (Some teachers went to the show.)'], markingGuidance: '1 mark for C.' },
        { qNum: '05', marks: 1, topic: 'Identifying Details', questionType: 'mcq', acceptedAnswers: ['C (University)'], markingGuidance: '1 mark for C.' },
        { qNum: '06', marks: 1, topic: 'Main Purpose', questionType: 'mcq', acceptedAnswers: ['A (To describe his musical activities)'], markingGuidance: '1 mark for A.' }
      ]
    },
    {
      exerciseCode: 'ex2',
      title: 'Text 2 — Walking in the countryside',
      textTitle: 'Text 2 Walking in the countryside',
      maxMarks: 12,
      questions: [
        { qNum: '07', marks: 1, topic: 'Identifying Specific Information', questionType: 'short_answer', acceptedAnswers: ['The positive effect on your health'], markingGuidance: 'Accept any reasonable variation that does not affect overall meaning.' },
        { qNum: '08', marks: 1, topic: 'Identifying Specific Information', questionType: 'short_answer', acceptedAnswers: ['Check the weather forecast'], markingGuidance: 'Accept any reasonable variation that does not affect overall meaning.' },
        { qNum: '09', marks: 2, topic: 'Retrieving Information (Any 2)', questionType: 'list', acceptedAnswers: ['The difficulty of the route', 'How accessible the paths are', 'Your own fitness levels', 'Your own experience'], markingGuidance: 'Accept any two; 1 mark each.' },
        { qNum: '10', marks: 1, topic: 'Main Point of Paragraph', questionType: 'mcq', acceptedAnswers: ['A (To explain what to take with you when you go walking)'], markingGuidance: '1 mark for A.' },
        { qNum: '11', marks: 2, topic: 'Vocabulary in Context ("lift your spirits")', questionType: 'vocabulary', acceptedAnswers: ['raise/improve/positively alter + well-being/outlook/morale'], markingGuidance: '2 marks: both ideas ("lift" + "spirits"); 1 mark: one idea or partially both.' },
        { qNum: '12', marks: 2, topic: 'Identifying Correct Statements (Any order)', questionType: 'multi_mcq', acceptedAnswers: ['C (Stay on pathways.)', 'D (Walking with others is often best.)'], markingGuidance: 'Max 2 marks; accept letters in any order.' },
        { qNum: '13', marks: 2, topic: 'Identifying Correct Statements (Any order)', questionType: 'multi_mcq', acceptedAnswers: ['B (Keeping walking equipment clean is vital.)', 'C (Walking can lead to a good night\'s rest.)'], markingGuidance: 'Max 2 marks; accept letters in any order.' },
        { qNum: '14', marks: 1, topic: 'Main Purpose of Whole Text', questionType: 'mcq', acceptedAnswers: ['A (To give advice on walking outdoors)'], markingGuidance: '1 mark for A.' }
      ]
    },
    {
      exerciseCode: 'ex3',
      title: 'Text 3 — Training to be a teacher',
      textTitle: 'Text 3 Training to be a teacher',
      maxMarks: 18,
      questions: [
        { qNum: '15', marks: 1, topic: 'Identifying Correct Statement', questionType: 'mcq', acceptedAnswers: ['A (The most common way to train is by taking a university course.)'], markingGuidance: '1 mark for A.' },
        { qNum: '16', marks: 1, topic: 'Main Point of Paragraph', questionType: 'mcq', acceptedAnswers: ['B (What the training course consisted of.)'], markingGuidance: '1 mark for B.' },
        { qNum: '17', marks: 1, topic: 'Vocabulary ("grasp")', questionType: 'vocabulary', acceptedAnswers: ['understand / comprehend / appreciate'], markingGuidance: '1 mark for valid synonym/explanation of "grasp".' },
        { qNum: '18', marks: 3, topic: 'Retrieving Actions (Any 3, Past Tense)', questionType: 'list', acceptedAnswers: ['Took notes', 'Read to (some) children', 'Worked with (small) groups', 'Asked students what they liked (about school)', 'Helped (them) with spellings'], markingGuidance: 'Accept any 3; verb form required: Past tense. Award 1 mark per correct point even on same line.' },
        { qNum: '19', marks: 2, topic: 'Vocabulary ("whirlwind of emotions")', questionType: 'vocabulary', acceptedAnswers: ['something overwhelming/chaos/confusion + feelings/sensations/reactions'], markingGuidance: '2 marks for both components; 1 mark for one or partial both.' },
        { qNum: '20', marks: 4, topic: 'Identifying Four Mentioned Things (Any order)', questionType: 'multi_mcq', acceptedAnswers: ['A (He had a form class.)', 'D (He delivered a lesson.)', 'E (He recorded himself teaching.)', 'G (He had a mock interview.)'], markingGuidance: 'Max 4 marks; accept letters in any order.' },
        { qNum: '21', marks: 1, topic: 'Vocabulary ("considered")', questionType: 'vocabulary', acceptedAnswers: ['thought about / reflected on / reviewed'], markingGuidance: '1 mark for valid synonym.' },
        { qNum: '22', marks: 2, topic: 'Retrieving Information (Any 2)', questionType: 'list', acceptedAnswers: ['Became more confident', '(Liked) the company of colleagues', '(Found) the lecturers helpful', '(Most of) it was fun', 'Working with young people', 'Young people were thoughtful', 'Young people were keen (to learn)'], markingGuidance: 'Accept any two; 1 mark each.' },
        { qNum: '23', marks: 2, topic: 'Vocabulary ("climb up the ladder")', questionType: 'vocabulary', acceptedAnswers: ['get on/ascend/make progress + career/promotion/profession'], markingGuidance: '2 marks for both components; 1 mark for one or partial both.' },
        { qNum: '24', marks: 1, topic: 'Whole Article Summary', questionType: 'mcq', acceptedAnswers: ['B (It describes training to be a teacher.)'], markingGuidance: '1 mark for B.' }
      ]
    },
    {
      exerciseCode: 'ex4',
      title: 'Text 4 — Beyond the Village',
      textTitle: 'Text 4 Beyond the Village',
      maxMarks: 24,
      questions: [
        { qNum: '25', marks: 3, topic: 'Vocabulary ("heeded her sage advice")', questionType: 'vocabulary', acceptedAnswers: ['listened to/followed/took notice of ("heeded") + wise/sensible/thoughtful ("sage") + guidance/recommendation/direction ("advice")'], markingGuidance: '3 marks: all three ideas; 2 marks: two or partially three; 1 mark: one or partially two.' },
        { qNum: '26', marks: 4, topic: 'Retrieving Routine Actions (Any 4, Verb Form)', questionType: 'list', acceptedAnswers: ['Rise/get up at 6 am', 'Have breakfast', '(Have a) shower', 'Help his father / help with the animals', 'Catch the bus', 'Spend the day in lessons', 'Walk home', 'Complete his homework', 'Play games'], markingGuidance: 'Accept any 4; verb form required.' },
        { qNum: '27', marks: 2, topic: 'Vocabulary ("permanent contentment")', questionType: 'vocabulary', acceptedAnswers: ['eternal/never-ending/forever + satisfaction/happiness/joy'], markingGuidance: '2 marks for both ideas; 1 mark for one or partial both.' },
        { qNum: '28', marks: 3, topic: 'Retrieving House Details (Any 3)', questionType: 'list', acceptedAnswers: ['At the other end of the village', 'Large', 'Made from (local) stone', 'Brightly decorated', 'Ornate wood carvings', 'Small kitchen (that smelt pungent)'], markingGuidance: 'Accept any 3.' },
        { qNum: '29', marks: 1, topic: 'Main Point of Paragraph 4', questionType: 'mcq', acceptedAnswers: ['A (To describe a place that was important to the writer)'], markingGuidance: '1 mark for A.' },
        { qNum: '30', marks: 1, topic: 'Vocabulary ("collapsed")', questionType: 'vocabulary', acceptedAnswers: ['fell apart / disintegrated / fell to pieces'], markingGuidance: '1 mark.' },
        { qNum: '31', marks: 2, topic: 'Identifying Correct Statements (Any order)', questionType: 'multi_mcq', acceptedAnswers: ['C (The grandfather had a very old bike.)', 'D (The grandfather was friendly towards his neighbours.)'], markingGuidance: 'Max 2 marks; accept letters in any order.' },
        { qNum: '32', marks: 1, topic: 'Sentence Meaning', questionType: 'mcq', acceptedAnswers: ['B (The writer knew it was time to explore, even though he loved his home.)'], markingGuidance: '1 mark for B.' },
        { qNum: '33', marks: 4, topic: 'Retrieving Phrases Showing Worry (Any 4)', questionType: 'list', acceptedAnswers: ['(Leaving home) would be tough', 'I had some sleepless nights', 'I had some odd dreams', 'Wondered if I was making a mistake', 'I would (aimlessly) wander the village', 'Lost in my thoughts', 'Conflicting feelings (about leaving home)', 'I had tears in my eyes'], markingGuidance: 'Accept any 4; credit valid variations.' },
        { qNum: '34', marks: 2, topic: 'Retrieving Diversity Evidence (Any 2)', questionType: 'list', acceptedAnswers: ['(Like) a miniature version of the world', 'People from all walks of life there', 'Heard ten/lots of different languages (being spoken)'], markingGuidance: 'Accept any 2.' },
        { qNum: '35', marks: 1, topic: 'Main Idea of Whole Text', questionType: 'mcq', acceptedAnswers: ['A (It\'s about the experience of leaving a well-loved place.)'], markingGuidance: '1 mark for A.' }
      ]
    }
  ]
};

const OFFICIAL_JUNE_2026_LISTENING_MS: UpsertReadingMarkScheme = {
  title: 'Oxford AQA 9280/L — June 2026 Listening',
  paperCode: 'Jun26/9280/L',
  examSession: 'June 2026',
  totalMarks: 40,
  isActive: true,
  sections: [
    {
      exerciseCode: 'task1',
      title: 'Task 1 — Four short statements',
      textTitle: 'Task 1 Four short statements',
      maxMarks: 8,
      questions: [
        { qNum: '01.1', marks: 1, topic: 'Club Preference', questionType: 'mcq', acceptedAnswers: ['B (Dance club)'], markingGuidance: '1 mark for B ("I\'d like to join a dance club"). Reject A (already Wednesday) & C (already Tuesday).' },
        { qNum: '01.2', marks: 1, topic: 'Availability', questionType: 'mcq', acceptedAnswers: ['C (Thursday evening)'], markingGuidance: '1 mark for C ("I\'m free every Thursday evening").' },
        { qNum: '02.1', marks: 1, topic: 'Shopping Companion', questionType: 'mcq', acceptedAnswers: ['A (Her brother)'], markingGuidance: '1 mark for A ("so I went with my brother"). Reject B (gift recipient) & C (busy).' },
        { qNum: '02.2', marks: 1, topic: 'Gift Purchased', questionType: 'mcq', acceptedAnswers: ['B (A baseball cap)'], markingGuidance: '1 mark for B ("I only bought a baseball cap"). Reject A & C (brother bought shoes and watch).' },
        { qNum: '03.1', marks: 1, topic: 'Classroom Change', questionType: 'mcq', acceptedAnswers: ['B (Room 36)'], markingGuidance: '1 mark for B ("Mr Wu\'s class will move from room 44 to room 36"). Reject C (old room 44).' },
        { qNum: '03.2', marks: 1, topic: 'Group Meeting in Gym', questionType: 'mcq', acceptedAnswers: ['C (The drama group)'], markingGuidance: '1 mark for C ("Mrs Wong\'s drama group will move to the gym").' },
        { qNum: '04.1', marks: 1, topic: 'Holiday Duration', questionType: 'mcq', acceptedAnswers: ['C (Two weeks)'], markingGuidance: '1 mark for C ("we\'re going for two weeks"). Reject B (ten days is usual, not this time).' },
        { qNum: '04.2', marks: 1, topic: 'Speaker Activity Choice', questionType: 'mcq', acceptedAnswers: ['A (A night market)'], markingGuidance: '1 mark for A ("I want to visit a night market"). Reject B (sister) & C (parents).' }
      ]
    },
    {
      exerciseCode: 'task2',
      title: 'Task 2 — Planning a charity event',
      textTitle: 'Task 2 Planning a charity event',
      maxMarks: 8,
      questions: [
        {
          qNum: '05',
          marks: 2,
          topic: 'Charitable Causes Mentioned',
          questionType: 'list',
          acceptedAnswers: ['Madalina: Animal(s) / animal welfare / help animals', 'Ramin: People in poverty / poor people'],
          markingGuidance: 'Box 1 (Madalina): animal(s), animal welfare, help animals = 1. Box 2 (Ramin): people in poverty, poor people, people in poverties = 1; reject "poverty" alone or "help people" (too vague). "Raise money" / "organise an event" = 0.'
        },
        {
          qNum: '06',
          marks: 2,
          topic: 'Fun Run Advantage & Disadvantage',
          questionType: 'short_answer',
          acceptedAnswers: ['Advantage: (It\'s a) healthy (activity) / easy to organise', 'Disadvantage: It might/could rain / some people don\'t like (or dislike) running'],
          markingGuidance: 'Box 1 = Advantage; Box 2 = Disadvantage. Reject spellings "healty" / "healt". Reject "many people dislike running" (wrong quantifier). Misspellings of optional "(activity)" ignored.'
        },
        {
          qNum: '07',
          marks: 2,
          topic: 'Talent Show Activities (Any 2, Verb Required)',
          questionType: 'list',
          acceptedAnswers: ['Compete for a prize', 'Sing (a song)', 'Play a (musical) instrument', 'Tell (some) jokes', 'Read a story', 'Share/Show a piece of art'],
          markingGuidance: 'MUST include a verb/gerund (bare nouns like "songs"/"jokes"/"a piece of art" = 0). One activity per box. Reject "compete for a price", "tell a story" (merged), "share art", "share a peace of art".'
        },
        {
          qNum: '08',
          marks: 2,
          topic: 'People Asked for Help',
          questionType: 'list',
          acceptedAnswers: ['Headteacher (head teacher / head)', 'Classmates (their class / people in their class)'],
          markingGuidance: 'WHO they ask, one per box. Reject "teacher" alone (not headteacher). Reject answers stating actions ("send email", "create a poster") instead of WHO.'
        }
      ]
    },
    {
      exerciseCode: 'task3',
      title: 'Task 3 — A university open day',
      textTitle: 'Task 3 A university open day',
      maxMarks: 8,
      questions: [
        { qNum: '09', marks: 1, topic: 'Gap Fill: Choices After School', questionType: 'short_answer', acceptedAnswers: ['Options'], markingGuidance: 'Accept "options", "option", "opptions", "different options". Reject "opitions", "information".' },
        { qNum: '10', marks: 2, topic: 'Gap Fill: At the Open Day', questionType: 'list', acceptedAnswers: ['Gap 1: Campus', 'Gap 2: Coursework'], markingGuidance: 'Gap 1 = Campus (accept "campos", "campuss"; reject "compos", "campas", "campuse", "campers"). Gap 2 = Coursework (accept "courswork", "course-work", "cousework"; reject "causework", "cost work", "classwork").' },
        { qNum: '11', marks: 3, topic: 'Gap Fill: During the Day', questionType: 'list', acceptedAnswers: ['Gap 1: Lecture', 'Gap 2: Apartment', 'Gap 3: Explore'], markingGuidance: 'Gap 1 = Lecture (accept "lectur"; reject "lecter", "liecture", "leacture", "licture"). Gap 2 = Apartment (accept "appartment", "apartments", "appartments", "apartement"; reject "apartrooms", "department"). Gap 3 = Explore (reject "explode", "look around", "discover").' },
        { qNum: '12', marks: 2, topic: 'Gap Fill: Thoughts on the Day', questionType: 'list', acceptedAnswers: ['Gap 1: Decision', 'Gap 2: Subjects'], markingGuidance: 'Gap 1 = Decision (accept "desision", "dicision", "decission"; reject "decsion", "dessicin", "desiction"). Gap 2 = Subjects (accept "subject", "subjects they offer"; reject "subjets", "sujects").' }
      ]
    },
    {
      exerciseCode: 'task4',
      title: 'Task 4 — Padel',
      textTitle: 'Task 4 Padel',
      maxMarks: 8,
      questions: [
        { qNum: '13', marks: 1, topic: 'Why Sara Started Padel', questionType: 'short_answer', acceptedAnswers: ['She wanted a new challenge'], markingGuidance: 'Accept spellings "chalenge", "chalange". Reject "she wanted a challenge" ("new" needed), "new change", "enjoys doing sports", "played tennis since childhood", or a multi-reason scattergun list.' },
        { qNum: '14', marks: 1, topic: 'Typical Match Duration', questionType: 'short_answer', acceptedAnswers: ['Ninety minutes / 90 minutes / an hour and a half / three sets'], markingGuidance: 'Reject "ninty minutes", "ninety minuets" (different real word), "nineteen minutes", "31 hours", or bare "ninety" without unit.' },
        {
          qNum: '15',
          marks: 3,
          topic: 'Padel vs Tennis Differences (Any 3)',
          questionType: 'list',
          acceptedAnswers: ['(Usually) played indoors', 'Different equipment / padel ball is smaller', 'Smaller court / size of the court / don\'t have to run as much', 'Matches are (often) shorter'],
          markingGuidance: 'Only 4 valid points exist; credit first 3 answers max (1 mark per distinct point). "Smaller court", "size of the court", and "don\'t have to run as much" are ALL the SAME point (max 1 mark). Accept "different equipments", "size of course", "paddle". Strictly REJECT "courth" (= 0).'
        },
        {
          qNum: '16',
          marks: 3,
          topic: 'Reasons Sara Recommends Padel (Any 3)',
          questionType: 'list',
          acceptedAnswers: ['Easy to learn / learn the rules in (about) half an hour', 'Usually play padel with a partner', 'Social sport / good way to get to know people', '(Quite) a safe sport / unusual to get injured', 'It\'s (a lot of) fun'],
          markingGuidance: 'Credit first 3 distinct points (1 mark each). "Social sport and a good way to meet people" in one box or split across boxes counts as ONE point (1 mark total).'
        }
      ]
    },
    {
      exerciseCode: 'task5',
      title: 'Task 5 — Responsible tourism',
      textTitle: 'Task 5 Responsible tourism',
      maxMarks: 8,
      questions: [
        { qNum: '17', marks: 1, topic: 'Example of Responsible Tourism', questionType: 'mcq', acceptedAnswers: ['C (Travelling without harming the environment)'], markingGuidance: '1 mark for C.' },
        {
          qNum: '18',
          marks: 2,
          topic: 'Own Words ("do your homework")',
          questionType: 'inference',
          acceptedAnswers: ['Research / find out / look for / prepare (Idea 1) + ways to travel responsibly / eco-friendly places to stay / travel without harming environment (Idea 2)'],
          markingGuidance: '2 marks: both ideas in own words. 1 mark: one idea or partial both (e.g. "do research about your trip", repeating "enjoyable and sustainable trip"). 0 marks: literal school/household tasks or repeating "homework".'
        },
        {
          qNum: '19',
          marks: 2,
          topic: 'Table: Behaving Responsibly',
          questionType: 'list',
          acceptedAnswers: ['Travelling: Use public transport', 'Shopping: Buy souvenirs from local artists'],
          markingGuidance: 'All parts of each column required. Travelling: "use public transport" = 1; reject "use transport", "public transport" (no verb), "bublic"/"puplic". Shopping: "buy souvenirs from local artists" = 1 (accept "souvoniers", "suveniers", "souveiners"; reject "sovieners", "souvounires", "solvners", "souvenours", "local shops", "local markets", "items").'
        },
        {
          qNum: '20',
          marks: 2,
          topic: 'Own Words ("a picture is worth a thousand words")',
          questionType: 'inference',
          acceptedAnswers: ['A photograph / an image (Idea 1) + says more than words can / has a powerful impact / inspires or teaches others to travel responsibly (Idea 2)'],
          markingGuidance: '2 marks: both ideas in own words. 1 mark: one idea or partial both (e.g. synonym for picture without "more than words/inspire/impact", or keeps "picture" + gives Idea 2). Reject keeping "picture" for Idea 1 or "worth" for Idea 2.'
        },
        { qNum: '21', marks: 1, topic: 'Overall Message', questionType: 'mcq', acceptedAnswers: ['A (It\'s not difficult to travel more responsibly)'], markingGuidance: '1 mark for A.' }
      ]
    }
  ]
};

function toPromptExerciseView(row: {
  id: string;
  skill: 'WRITING' | 'READING' | 'LISTENING' | 'SPEAKING';
  code: string;
  title: string;
  subtitle: string | null;
  sortOrder: number;
  isActive: boolean;
  totalMarks: number;
  contentMax: number | null;
  languageMax: number | null;
  questionRange: string | null;
  attachPdfToEvaluator: boolean;
  prompts: unknown;
  createdAt: Date;
  updatedAt: Date;
}): UniversalPromptExerciseView {
  const prompts = Array.isArray(row.prompts)
    ? (row.prompts as UniversalPromptSlot[])
    : [];
  return {
    id: row.id,
    skill:
      row.skill === 'READING'
        ? 'READING'
        : row.skill === 'LISTENING'
          ? 'LISTENING'
          : 'WRITING',
    code: row.code,
    title: row.title,
    subtitle: row.subtitle,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    totalMarks: row.totalMarks,
    contentMax: row.contentMax,
    languageMax: row.languageMax,
    questionRange: row.questionRange,
    attachPdfToEvaluator: row.attachPdfToEvaluator,
    prompts,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

function toMarkSchemeView(row: {
  id: string;
  ownerId: string | null;
  owner?: { name: string | null } | null;
  title: string;
  paperCode: string;
  examSession: string | null;
  totalMarks: number;
  isActive: boolean;
  sortOrder: number;
  sections: unknown;
  createdAt: Date;
  updatedAt: Date;
}): ReadingMarkSchemeView {
  const sections = Array.isArray(row.sections)
    ? (row.sections as ReadingMarkSchemeSection[])
    : [];
  return {
    id: row.id,
    ownerId: row.ownerId,
    ownerName: row.owner?.name ?? null,
    title: row.title,
    paperCode: row.paperCode,
    examSession: row.examSession,
    totalMarks: row.totalMarks,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
    sections,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

async function ensureSystemExercise(skill: UniversalPaperSkill): Promise<{
  exerciseId: string;
  promptVersionId: string;
  integrityEnabled: boolean;
  title: string;
  code: string;
}> {
  const code = SYSTEM_PAPER_EXERCISE_CODES[skill];
  const isWriting = skill === 'WRITING';
  const isListening = skill === 'LISTENING';
  const existing = await prisma.exercise.findUnique({
    where: { code },
    include: {
      promptVersions: {
        where: { isActive: true, status: 'PUBLISHED' },
        orderBy: { version: 'desc' },
        take: 1
      }
    }
  });

  if (existing && existing.promptVersions[0]) {
    return {
      exerciseId: existing.id,
      promptVersionId: existing.promptVersions[0].id,
      integrityEnabled: existing.integrityEnabled,
      title: existing.title,
      code: existing.code
    };
  }

  try {
    const created = await prisma.$transaction(async (tx) => {
      const exercise =
        existing ??
        (await tx.exercise.create({
          data: {
            code,
            skill,
            title: isWriting
              ? 'Full Paper PDF Grader — Writing (9280/W)'
              : isListening
                ? 'Full Paper PDF Grader — Listening (9280/L)'
                : 'Full Paper PDF Grader — Reading (9280/R)',
            description: isWriting
              ? 'Oxford AQA 9280/W full handwritten script grading with margin annotations.'
              : isListening
                ? 'Oxford AQA 9280/L full listening paper grading with sound-based spelling & mark scheme matching.'
                : 'Oxford AQA 9280/R full reading paper grading with mark scheme matching.',
            totalMarks: isListening ? 40 : 60,
            integrityEnabled: isWriting,
            isSystemPaperTool: true
          }
        }));

      if (existing && !existing.isSystemPaperTool) {
        await tx.exercise.update({
          where: { id: existing.id },
          data: { isSystemPaperTool: true }
        });
      }

      const version = await tx.promptVersion.create({
        data: {
          exerciseId: exercise.id,
          version: 1,
          status: 'PUBLISHED',
          isActive: true,
          publishedAt: new Date(),
          transcriptionPrompt: `System Universal Paper OCR (${skill})`,
          evaluationPrompt: `System Universal Paper Evaluator (${skill})`,
          rubricPrompt: 'Managed via Admin -> Universal Prompts Manager.',
          markingSchema: { type: 'universal_paper_grader', skill },
          templateSchema: { version: 1, layout: 'paper-grader', blocks: [] }
        }
      });

      return {
        exerciseId: exercise.id,
        promptVersionId: version.id,
        integrityEnabled: exercise.integrityEnabled,
        title: exercise.title,
        code: exercise.code
      };
    });

    return created;
  } catch (err) {
    // Handle concurrent first-seed P2002 unique race gracefully
    const raced = await prisma.exercise.findUnique({
      where: { code },
      include: {
        promptVersions: {
          where: { isActive: true, status: 'PUBLISHED' },
          orderBy: { version: 'desc' },
          take: 1
        }
      }
    });
    if (raced && raced.promptVersions[0]) {
      return {
        exerciseId: raced.id,
        promptVersionId: raced.promptVersions[0].id,
        integrityEnabled: raced.integrityEnabled,
        title: raced.title,
        code: raced.code
      };
    }
    throw err;
  }
}

type UniversalSeedResult = {
  writingExercise: { exerciseId: string; promptVersionId: string; integrityEnabled: boolean; title: string; code: string };
  readingExercise: { exerciseId: string; promptVersionId: string; integrityEnabled: boolean; title: string; code: string };
  listeningExercise: { exerciseId: string; promptVersionId: string; integrityEnabled: boolean; title: string; code: string };
};

let cachedSeedResult: UniversalSeedResult | null = null;
let pendingSeedPromise: Promise<UniversalSeedResult> | null = null;

export function clearUniversalSeedCache(): void {
  cachedSeedResult = null;
}

/**
 * Idempotently ensure Writing/Reading/Listening system exercises, official Universal Prompt slots,
 * and the official June 2026 Reading Mark Scheme are ready in PostgreSQL.
 * Result is cached in memory after first successful run so requests avoid redundant DB queries
 * and admin-deleted official items are not resurrected on subsequent requests.
 */
export async function ensureUniversalPaperSeeded(): Promise<UniversalSeedResult> {
  if (cachedSeedResult) {
    return cachedSeedResult;
  }
  if (!pendingSeedPromise) {
    pendingSeedPromise = runEnsureUniversalPaperSeeded()
      .then((result) => {
        cachedSeedResult = result;
        return result;
      })
      .finally(() => {
        pendingSeedPromise = null;
      });
  }
  return pendingSeedPromise;
}

async function runEnsureUniversalPaperSeeded(): Promise<UniversalSeedResult> {
  const [
    writingExercise,
    readingExercise,
    listeningExercise,
    writingCount,
    readingCount,
    listeningCount,
    officialMsCount,
    officialListeningJun26
  ] = await Promise.all([
    ensureSystemExercise('WRITING'),
    ensureSystemExercise('READING'),
    ensureSystemExercise('LISTENING'),
    prisma.universalPromptExercise.count({ where: { skill: 'WRITING' } }),
    prisma.universalPromptExercise.count({ where: { skill: 'READING' } }),
    prisma.universalPromptExercise.count({ where: { skill: 'LISTENING' } }),
    prisma.readingMarkScheme.count({ where: { ownerId: null } }),
    prisma.readingMarkScheme.findFirst({
      where: {
        ownerId: null,
        paperCode: OFFICIAL_JUNE_2026_LISTENING_MS.paperCode
      },
      select: { id: true }
    })
  ]);

  if (writingCount === 0) {
    for (const spec of DEFAULT_WRITING_EXERCISES) {
      await prisma.universalPromptExercise.upsert({
        where: { skill_code: { skill: 'WRITING', code: spec.code } },
        create: {
          skill: 'WRITING',
          code: spec.code,
          title: spec.title,
          subtitle: spec.subtitle,
          sortOrder: spec.sortOrder,
          isActive: true,
          totalMarks: spec.totalMarks,
          contentMax: spec.contentMax,
          languageMax: spec.languageMax,
          questionRange: spec.questionRange,
          attachPdfToEvaluator: spec.attachPdfToEvaluator,
          prompts: spec.prompts as unknown as Prisma.InputJsonValue
        },
        update: {}
      });
    }
  }

  if (readingCount === 0) {
    for (const spec of DEFAULT_READING_EXERCISES) {
      await prisma.universalPromptExercise.upsert({
        where: { skill_code: { skill: 'READING', code: spec.code } },
        create: {
          skill: 'READING',
          code: spec.code,
          title: spec.title,
          subtitle: spec.subtitle,
          sortOrder: spec.sortOrder,
          isActive: true,
          totalMarks: spec.totalMarks,
          contentMax: spec.contentMax,
          languageMax: spec.languageMax,
          questionRange: spec.questionRange,
          attachPdfToEvaluator: spec.attachPdfToEvaluator,
          prompts: spec.prompts as unknown as Prisma.InputJsonValue
        },
        update: {}
      });
    }
  }

  if (listeningCount < DEFAULT_LISTENING_EXERCISES.length) {
    for (const spec of DEFAULT_LISTENING_EXERCISES) {
      await prisma.universalPromptExercise.upsert({
        where: { skill_code: { skill: 'LISTENING', code: spec.code } },
        create: {
          skill: 'LISTENING',
          code: spec.code,
          title: spec.title,
          subtitle: spec.subtitle,
          sortOrder: spec.sortOrder,
          isActive: true,
          totalMarks: spec.totalMarks,
          contentMax: spec.contentMax,
          languageMax: spec.languageMax,
          questionRange: spec.questionRange,
          attachPdfToEvaluator: spec.attachPdfToEvaluator,
          prompts: spec.prompts as unknown as Prisma.InputJsonValue
        },
        update: {}
      });
    }
  }

  if (officialMsCount === 0) {
    await prisma.readingMarkScheme.create({
      data: {
        ownerId: null,
        title: OFFICIAL_JUNE_2026_READING_MS.title,
        paperCode: OFFICIAL_JUNE_2026_READING_MS.paperCode,
        examSession: OFFICIAL_JUNE_2026_READING_MS.examSession ?? null,
        totalMarks: OFFICIAL_JUNE_2026_READING_MS.totalMarks,
        isActive: true,
        sections: OFFICIAL_JUNE_2026_READING_MS.sections as unknown as Prisma.InputJsonValue
      }
    });
  }

  if (!officialListeningJun26) {
    await prisma.readingMarkScheme.create({
      data: {
        ownerId: null,
        title: OFFICIAL_JUNE_2026_LISTENING_MS.title,
        paperCode: OFFICIAL_JUNE_2026_LISTENING_MS.paperCode,
        examSession: OFFICIAL_JUNE_2026_LISTENING_MS.examSession ?? null,
        totalMarks: OFFICIAL_JUNE_2026_LISTENING_MS.totalMarks,
        isActive: true,
        sections: OFFICIAL_JUNE_2026_LISTENING_MS.sections as unknown as Prisma.InputJsonValue
      }
    });
  }

  return { writingExercise, readingExercise, listeningExercise };
}

export async function listUniversalPromptExercises(
  skill?: UniversalPaperSkill,
  options?: { onlyActive?: boolean; includePrompts?: boolean }
): Promise<UniversalPromptExerciseView[]> {
  await ensureUniversalPaperSeeded();
  const includePrompts = options?.includePrompts !== false;
  const rows = await prisma.universalPromptExercise.findMany({
    where: {
      ...(skill ? { skill } : {}),
      ...(options?.onlyActive ? { isActive: true } : {})
    },
    orderBy: [{ skill: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }]
  });
  return rows.map((row) => {
    const view = toPromptExerciseView(row);
    return includePrompts ? view : { ...view, prompts: [] };
  });
}

export async function createUniversalPromptExercise(
  rawInput: unknown
): Promise<UniversalPromptExerciseView> {
  await ensureUniversalPaperSeeded();
  const parsed: UpsertUniversalPromptExercise = UpsertUniversalPromptExerciseSchema.parse(rawInput);

  const created = await prisma.universalPromptExercise.create({
    data: {
      skill: parsed.skill,
      code: parsed.code.toLowerCase(),
      title: parsed.title,
      subtitle: parsed.subtitle ?? null,
      sortOrder: parsed.sortOrder,
      isActive: parsed.isActive,
      totalMarks: parsed.totalMarks,
      contentMax: parsed.contentMax ?? null,
      languageMax: parsed.languageMax ?? null,
      questionRange: parsed.questionRange ?? null,
      attachPdfToEvaluator: parsed.attachPdfToEvaluator,
      prompts: parsed.prompts as unknown as Prisma.InputJsonValue
    }
  });
  appCache.delPrefix('paper-grader:');
  return toPromptExerciseView(created);
}

function isPrismaRecordNotFound(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { code?: unknown }).code === 'P2025');
}

export async function updateUniversalPromptExercise(
  id: string,
  rawInput: unknown
): Promise<UniversalPromptExerciseView> {
  const parsed = UpsertUniversalPromptExerciseSchema.parse(rawInput);
  try {
    const updated = await prisma.universalPromptExercise.update({
      where: { id },
      data: {
        skill: parsed.skill,
        code: parsed.code.toLowerCase(),
        title: parsed.title,
        subtitle: parsed.subtitle ?? null,
        sortOrder: parsed.sortOrder,
        isActive: parsed.isActive,
        totalMarks: parsed.totalMarks,
        contentMax: parsed.contentMax ?? null,
        languageMax: parsed.languageMax ?? null,
        questionRange: parsed.questionRange ?? null,
        attachPdfToEvaluator: parsed.attachPdfToEvaluator,
        prompts: parsed.prompts as unknown as Prisma.InputJsonValue
      }
    });
    appCache.delPrefix('paper-grader:');
    return toPromptExerciseView(updated);
  } catch (err) {
    if (isPrismaRecordNotFound(err)) {
      throw new HttpError(404, 'Universal prompt exercise not found.', 'NOT_FOUND');
    }
    throw err;
  }
}

export async function deleteUniversalPromptExercise(id: string): Promise<{ deleted: true; id: string }> {
  try {
    await prisma.universalPromptExercise.delete({ where: { id } });
  } catch (err) {
    if (isPrismaRecordNotFound(err)) {
      throw new HttpError(404, 'Universal prompt exercise not found.', 'NOT_FOUND');
    }
    throw err;
  }
  appCache.delPrefix('paper-grader:');
  return { deleted: true, id };
}

export async function listReadingMarkSchemes(params: {
  viewerUser?: User | null;
  isAdmin?: boolean;
  instructorId?: string | null;
  instructorIds?: string[];
  onlyActive?: boolean;
  includeSections?: boolean;
}): Promise<ReadingMarkSchemeView[]> {
  await ensureUniversalPaperSeeded();
  const includeSections = params.includeSections !== false;

  let where: Prisma.ReadingMarkSchemeWhereInput = {};
  const activeFilter = params.onlyActive ? { isActive: true } : {};

  if (params.isAdmin || params.viewerUser?.role === 'ADMIN') {
    where = { ...activeFilter };
  } else if (params.viewerUser?.role === 'INSTRUCTOR') {
    where = {
      ...activeFilter,
      OR: [{ ownerId: null }, { ownerId: params.viewerUser.id }]
    };
  } else if (params.viewerUser?.role === 'STUDENT') {
    const approved = await prisma.studentInstructor.findMany({
      where: { studentId: params.viewerUser.id, status: 'APPROVED' },
      select: { instructorId: true }
    });
    const approvedIds = approved.map((a) => a.instructorId);
    const approvedSet = new Set(approvedIds);
    const requestedIds = Array.from(
      new Set(
        [
          ...(params.instructorIds ?? []),
          ...(params.instructorId ? [params.instructorId] : [])
        ]
          .map((id) => id.trim())
          .filter(Boolean)
      )
    );
    const hasExplicitScope =
      params.instructorIds !== undefined ||
      Boolean(params.instructorId && params.instructorId.trim());
    const scopedInstructor = hasExplicitScope
      ? requestedIds.filter((id) => approvedSet.has(id))
      : approvedIds;

    where = {
      ...activeFilter,
      OR: [
        { ownerId: null },
        ...(scopedInstructor.length > 0 ? [{ ownerId: { in: scopedInstructor } }] : [])
      ]
    };
  } else {
    where = { ...activeFilter, ownerId: null };
  }

  const rows = await prisma.readingMarkScheme.findMany({
    where,
    include: { owner: { select: { name: true } } },
    orderBy: [{ ownerId: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'desc' }]
  });

  return rows.map((row) => {
    const view = toMarkSchemeView(row);
    if (includeSections) return view;
    // Public/student view: keep only non-sensitive section shells (code/title/max marks) so clients can
    // still classify Reading vs Listening schemes; NEVER expose questions, acceptedAnswers or markingGuidance.
    return {
      ...view,
      sections: view.sections.map((sec) => ({
        exerciseCode: sec.exerciseCode,
        title: sec.title,
        textTitle: sec.textTitle,
        maxMarks: sec.maxMarks,
        questions: []
      }))
    };
  });
}

export async function getReadingMarkSchemeById(id: string): Promise<ReadingMarkSchemeView | null> {
  const row = await prisma.readingMarkScheme.findUnique({
    where: { id },
    include: { owner: { select: { name: true } } }
  });
  return row ? toMarkSchemeView(row) : null;
}

export async function createReadingMarkScheme(
  rawInput: unknown,
  ownerId: string | null
): Promise<ReadingMarkSchemeView> {
  const parsed = UpsertReadingMarkSchemeSchema.parse(rawInput);
  const created = await prisma.$transaction(async (tx) => {
    const maxOrder = await tx.readingMarkScheme.aggregate({
      where: { ownerId: ownerId ?? null },
      _max: { sortOrder: true }
    });

    return tx.readingMarkScheme.create({
      data: {
        ownerId,
        title: parsed.title,
        paperCode: parsed.paperCode,
        examSession: parsed.examSession ?? null,
        totalMarks: parsed.totalMarks,
        isActive: parsed.isActive,
        sortOrder: (maxOrder._max.sortOrder ?? 0) + 1,
        sections: parsed.sections as unknown as Prisma.InputJsonValue
      },
      include: { owner: { select: { name: true } } }
    });
  }, TX_OPTIONS);
  return toMarkSchemeView(created);
}

export async function reorderReadingMarkSchemes(
  rawInput: unknown,
  viewerUser: User | null,
  isAdmin: boolean
): Promise<ReadingMarkSchemeView[]> {
  const input = ReorderMarkSchemesSchema.parse(rawInput ?? {});
  const uniqueIds = Array.from(new Set(input.orderedIds));
  const adminAccess = isAdmin || viewerUser?.role === 'ADMIN';

  if (!adminAccess && viewerUser?.role !== 'INSTRUCTOR') {
    throw new HttpError(403, 'You do not have permission to reorder Reading Mark Schemes.', 'FORBIDDEN');
  }

  await prisma.$transaction(async (tx) => {
    const existing = await tx.readingMarkScheme.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, ownerId: true }
    });

    if (!adminAccess) {
      const hasNonOwned = existing.some((item) => item.ownerId !== viewerUser?.id);
      if (hasNonOwned) {
        throw new HttpError(
          403,
          'You can only reorder your own custom Reading Mark Schemes.',
          'FORBIDDEN'
        );
      }
    }

    const existingSet = new Set(existing.map((item) => item.id));
    const validIds = uniqueIds.filter((id) => existingSet.has(id));

    if (validIds.length === 0) {
      throw new HttpError(
        400,
        'No valid mark schemes provided for reordering.',
        'INVALID_MARK_SCHEME_ORDER'
      );
    }

    await Promise.all(
      validIds.map((id, idx) =>
        tx.readingMarkScheme.update({
          where: { id },
          data: { sortOrder: idx + 1 }
        })
      )
    );
  }, TX_OPTIONS);

  return listReadingMarkSchemes({ viewerUser, isAdmin, onlyActive: false });
}

export async function updateReadingMarkScheme(
  id: string,
  rawInput: unknown,
  viewerUser: User | null,
  isAdmin: boolean
): Promise<ReadingMarkSchemeView> {
  const existing = await prisma.readingMarkScheme.findUnique({ where: { id } });
  if (!existing) {
    throw new HttpError(404, 'Reading Mark Scheme not found.', 'NOT_FOUND');
  }
  if (!isAdmin && viewerUser?.role !== 'ADMIN') {
    if (!viewerUser || viewerUser.role !== 'INSTRUCTOR' || existing.ownerId !== viewerUser.id) {
      throw new HttpError(403, 'You can only edit your own custom Reading Mark Schemes.', 'FORBIDDEN');
    }
  }

  const parsed = UpsertReadingMarkSchemeSchema.parse(rawInput);
  const updated = await prisma.readingMarkScheme.update({
    where: { id },
    data: {
      title: parsed.title,
      paperCode: parsed.paperCode,
      examSession: parsed.examSession ?? null,
      totalMarks: parsed.totalMarks,
      isActive: parsed.isActive,
      sections: parsed.sections as unknown as Prisma.InputJsonValue
    },
    include: { owner: { select: { name: true } } }
  });
  return toMarkSchemeView(updated);
}

export async function deleteReadingMarkScheme(
  id: string,
  viewerUser: User | null,
  isAdmin: boolean
): Promise<{ deleted: true; id: string }> {
  const existing = await prisma.readingMarkScheme.findUnique({ where: { id } });
  if (!existing) {
    throw new HttpError(404, 'Reading Mark Scheme not found.', 'NOT_FOUND');
  }
  if (!isAdmin && viewerUser?.role !== 'ADMIN') {
    if (!viewerUser || viewerUser.role !== 'INSTRUCTOR' || existing.ownerId !== viewerUser.id) {
      throw new HttpError(403, 'You can only delete your own custom Reading Mark Schemes.', 'FORBIDDEN');
    }
  }
  await prisma.readingMarkScheme.delete({ where: { id } });
  return { deleted: true, id };
}

const MAX_MARK_SCHEME_PDF_BYTES = 20 * 1024 * 1024;
const MAX_MARK_SCHEME_PDF_PAGES = 40;

/**
 * Use the Vision AI model to parse an uploaded Oxford AQA 9280/R (Reading) or
 * 9280/L (Listening) Mark Scheme PDF into structured sections & questions.
 */
export async function extractReadingMarkSchemeFromPdf(
  pdfBuffer: Buffer,
  fileName: string,
  options?: { actorUser?: User | null }
): Promise<UpsertReadingMarkScheme> {
  if (!pdfBuffer || pdfBuffer.byteLength === 0) {
    throw new HttpError(400, 'Please upload a non-empty Mark Scheme PDF.', 'EMPTY_PDF');
  }
  if (pdfBuffer.byteLength > MAX_MARK_SCHEME_PDF_BYTES) {
    throw new HttpError(400, 'Uploaded PDF exceeds the 20 MB size limit.', 'PDF_TOO_LARGE');
  }

  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: true });
  } catch {
    throw new HttpError(
      400,
      'Unable to read uploaded PDF. Ensure the file is a valid PDF document.',
      'INVALID_PDF'
    );
  }
  if (pdfDoc.isEncrypted) {
    throw new HttpError(
      400,
      'Uploaded PDF is password-protected or encrypted. Please upload an unlocked PDF copy.',
      'ENCRYPTED_PDF'
    );
  }
  const pageCount = pdfDoc.getPageCount();
  if (pageCount < 1 || pageCount > MAX_MARK_SCHEME_PDF_PAGES) {
    throw new HttpError(
      400,
      `Uploaded PDF has ${pageCount} pages. Supported range is 1 to ${MAX_MARK_SCHEME_PDF_PAGES} pages.`,
      'INVALID_PAGE_COUNT'
    );
  }

  const actorUser = options?.actorUser ?? null;
  if (actorUser) {
    await checkCreditEligibility(actorUser, null);
  }

  const prompt = [
    'You are an Oxford AQA International GCSE ESL (9280/R Reading and 9280/L Listening) Mark Scheme parser.',
    'Detect whether the PDF is a Listening paper (9280/L -> Tasks 1–5, exerciseCode "task1".."task5", ~40 marks, including sub-questions like "01.1") OR a Reading paper (9280/R -> Texts 1–4, exerciseCode "ex1".."ex4", ~60 marks).',
    'Extract ALL sections and ALL questions from this PDF Mark Scheme verbatim, preserving accepted/rejected phonetic spellings, verb requirements, and level descriptors.',
    'Return STRICT JSON matching this exact structure (no markdown code fences):',
    '{',
    '  "title": "Oxford AQA 9280/L — <Session Year> Listening" or "Oxford AQA 9280/R — <Session Year>",',
    '  "paperCode": "<e.g. Jun26/9280/L or Jun25/9280/R from header/footer>",',
    '  "examSession": "<e.g. June 2026>",',
    '  "totalMarks": 40,',
    '  "isActive": true,',
    '  "sections": [',
    '    {',
    '      "exerciseCode": "task1", // use "task1".."task5" for 9280/L Listening, or "ex1".."ex4" for 9280/R Reading',
    '      "title": "Task 1",',
    '      "textTitle": "Task 1 title",',
    '      "maxMarks": 8,',
    '      "questions": [',
    '        {',
    '          "qNum": "01.1",',
    '          "marks": 1,',
    '          "topic": "Short topic label",',
    '          "questionType": "mcq", // one of mcq | multi_mcq | short_answer | vocabulary | inference | list',
    '          "acceptedAnswers": ["..."],',
    '          "markingGuidance": "Exact guidance / phonetic spelling rulings / verb form / partial mark rules"',
    '        }',
    '      ]',
    '    }',
    '  ]',
    '}'
  ].join('\n');

  let provider = '';
  let model = '';
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let parsedJson: Record<string, unknown> | null = null;

  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await invokeAiModel({
        taskType: 'vision',
        operationName: 'Extract Paper Mark Scheme',
        systemPrompt:
          'Extract Reading (9280/R) and Listening (9280/L) Mark Schemes accurately into clean JSON. Preserve every accepted answer option, phonetic spelling note, synonym, and partial-mark instruction.',
        userPrompt:
          attempt === 0
            ? prompt
            : `${prompt}\n\nCRITICAL: Return ONLY one valid RFC-8259 JSON object with properly escaped strings and no markdown code fences.`,
        files: [
          {
            base64: pdfBuffer.toString('base64'),
            mimeType: 'application/pdf',
            filename: fileName || 'mark-scheme.pdf'
          }
        ],
        temperature: attempt === 0 ? 0.1 : 0,
        maxOutputTokens: 8192
      });

      provider = response.provider;
      model = response.model;
      promptTokens += response.usage.promptTokens ?? 0;
      completionTokens += response.usage.completionTokens ?? 0;
      totalTokens += response.usage.totalTokens ?? 0;

      try {
        parsedJson = extractAndParseJson(response.text, response.provider, response.model);
        break;
      } catch (parseErr) {
        const isRetryable =
          parseErr instanceof AiServiceError &&
          (parseErr.code === 'INVALID_AI_JSON' || parseErr.code === 'EMPTY_AI_RESPONSE');
        if (!isRetryable || attempt === 1) {
          throw parseErr;
        }
        logger.warn(
          { provider: response.provider, model: response.model },
          '[MarkSchemeExtract] Invalid AI JSON on first attempt; retrying once'
        );
      }
    }
  } finally {
    if (actorUser && (totalTokens > 0 || promptTokens > 0 || completionTokens > 0)) {
      try {
        await deductCreditsForAiUsage({
          studentUser: actorUser,
          directBilledUserId: actorUser.id,
          submissionId: null,
          provider: provider || 'openrouter',
          model: model || 'unknown',
          promptTokens: promptTokens > 0 ? promptTokens : null,
          completionTokens: completionTokens > 0 ? completionTokens : null,
          tokensUsed: totalTokens > 0 ? totalTokens : promptTokens + completionTokens,
          operation: 'mark_scheme_extract'
        });
      } catch (billingErr) {
        logger.warn(
          { err: billingErr, userId: actorUser.id },
          '[MarkSchemeExtract] Credit deduction failed'
        );
      }
    }
  }

  const validated = UpsertReadingMarkSchemeSchema.safeParse(parsedJson);
  if (!validated.success) {
    logger.warn({ issues: validated.error.issues }, 'Mark scheme extraction schema mismatch');
    throw new HttpError(
      422,
      'Could not structure this PDF into a Reading Mark Scheme automatically. Please review fields manually.',
      'INVALID_MARK_SCHEME_FORMAT'
    );
  }
  return validated.data;
}

const UNIVERSAL_PAPER_SKILLS: readonly UniversalPaperSkill[] = ['WRITING', 'READING', 'LISTENING'];
const CUSTOM_MARK_SCHEME_TTL_MS = 30 * 60 * 1000;

export function isListeningMarkScheme(ms: ReadingMarkSchemeView): boolean {
  const code = ms.paperCode.toUpperCase();
  const title = ms.title.toUpperCase();
  if (code.includes('9280/L') || code.includes('9280L') || title.includes('LISTENING')) {
    return true;
  }
  return ms.sections.some((s) => /^task\d+/i.test(s.exerciseCode));
}

export function markSchemeMatchesSkill(
  ms: ReadingMarkSchemeView,
  skill: 'READING' | 'LISTENING'
): boolean {
  const isListening = isListeningMarkScheme(ms);
  return skill === 'LISTENING' ? isListening : !isListening;
}

function formatPaperSkillTitle(skill: UniversalPaperSkill): string {
  if (skill === 'WRITING') return 'Writing';
  if (skill === 'LISTENING') return 'Listening';
  return 'Reading';
}

async function loadGlobalPaperGraderVisibilityMap(): Promise<Map<UniversalPaperSkill, boolean>> {
  const rows = await prisma.exercise.findMany({
    where: { code: { in: Object.values(SYSTEM_PAPER_EXERCISE_CODES) } },
    select: { code: true, isVisible: true }
  });
  const codeToSkill = new Map<string, UniversalPaperSkill>([
    [SYSTEM_PAPER_EXERCISE_CODES.WRITING, 'WRITING'],
    [SYSTEM_PAPER_EXERCISE_CODES.READING, 'READING'],
    [SYSTEM_PAPER_EXERCISE_CODES.LISTENING, 'LISTENING']
  ]);
  const map = new Map<UniversalPaperSkill, boolean>([
    ['WRITING', true],
    ['READING', true],
    ['LISTENING', true]
  ]);
  for (const row of rows) {
    const skill = codeToSkill.get(row.code);
    if (skill) {
      map.set(skill, row.isVisible);
    }
  }
  return map;
}

export async function setAdminPaperGraderVisibility(
  skill: UniversalPaperSkill,
  isVisible: boolean
): Promise<PaperGraderSkillVisibility> {
  await ensureUniversalPaperSeeded();
  const updated = await prisma.exercise.update({
    where: { code: SYSTEM_PAPER_EXERCISE_CODES[skill] },
    data: { isVisible },
    select: { isVisible: true }
  });
  return {
    skill,
    globalVisible: updated.isVisible,
    effectiveVisible: true,
    hiddenReason: updated.isVisible ? null : 'ADMIN_HIDDEN'
  };
}

export async function getPaperGraderIntegrityConfig(): Promise<PaperGraderIntegrityConfig> {
  const [seeded, integrityCfg] = await Promise.all([
    ensureUniversalPaperSeeded(),
    getIntegrityConfig()
  ]);

  return {
    globalAiDetectorEnabled: integrityCfg.aiDetectorEnabled,
    items: [
      {
        skill: 'WRITING',
        code: seeded.writingExercise.code,
        title: seeded.writingExercise.title,
        integrityEnabled: seeded.writingExercise.integrityEnabled
      },
      {
        skill: 'READING',
        code: seeded.readingExercise.code,
        title: seeded.readingExercise.title,
        integrityEnabled: seeded.readingExercise.integrityEnabled
      },
      {
        skill: 'LISTENING',
        code: seeded.listeningExercise.code,
        title: seeded.listeningExercise.title,
        integrityEnabled: seeded.listeningExercise.integrityEnabled
      }
    ]
  };
}

export async function setPaperGraderIntegrityEnabled(
  skill: UniversalPaperSkill,
  integrityEnabled: boolean
): Promise<PaperGraderIntegrityItem> {
  await ensureUniversalPaperSeeded();
  const updated = await prisma.exercise.update({
    where: { code: SYSTEM_PAPER_EXERCISE_CODES[skill] },
    data: { integrityEnabled },
    select: {
      code: true,
      title: true,
      integrityEnabled: true
    }
  });
  clearUniversalSeedCache();
  return {
    skill,
    code: updated.code,
    title: updated.title,
    integrityEnabled: updated.integrityEnabled
  };
}

export async function getPaperGraderVisibilityForViewer(
  viewerUser: User | null,
  isAdmin: boolean
): Promise<PaperGraderVisibilitySummary> {
  const globalVisibleMap = await loadGlobalPaperGraderVisibilityMap();

  if (isAdmin || (viewerUser?.role === 'ADMIN' && viewerUser.accountStatus === 'ACTIVE')) {
    return {
      skills: UNIVERSAL_PAPER_SKILLS.map((skill) => {
        const globalVisible = globalVisibleMap.get(skill) ?? true;
        return {
          skill,
          globalVisible,
          effectiveVisible: true,
          hiddenReason: globalVisible ? null : 'ADMIN_HIDDEN'
        };
      })
    };
  }

  if (viewerUser?.role === 'INSTRUCTOR' && viewerUser.accountStatus === 'ACTIVE') {
    const [settings, assignmentGroups] = await Promise.all([
      prisma.paperGraderInstructorSetting.findMany({
        where: { instructorId: viewerUser.id },
        select: { skill: true, isVisible: true }
      }),
      prisma.paperGraderAssignment.groupBy({
        by: ['skill'],
        where: { instructorId: viewerUser.id },
        _count: { _all: true }
      })
    ]);

    const settingMap = new Map<UniversalPaperSkill, boolean>();
    for (const s of settings) {
      if (s.skill === 'WRITING' || s.skill === 'READING' || s.skill === 'LISTENING') {
        settingMap.set(s.skill, s.isVisible);
      }
    }
    const countMap = new Map<UniversalPaperSkill, number>();
    for (const g of assignmentGroups) {
      if (g.skill === 'WRITING' || g.skill === 'READING' || g.skill === 'LISTENING') {
        countMap.set(g.skill, g._count._all);
      }
    }

    return {
      skills: UNIVERSAL_PAPER_SKILLS.map((skill) => {
        const globalVisible = globalVisibleMap.get(skill) ?? true;
        const instructorVisible = settingMap.get(skill) ?? true;
        return {
          skill,
          globalVisible,
          effectiveVisible: true,
          hiddenReason: !globalVisible
            ? 'ADMIN_HIDDEN'
            : !instructorVisible
              ? 'INSTRUCTOR_HIDDEN'
              : null,
          instructorHidden: !instructorVisible,
          assignedStudentCount: countMap.get(skill) ?? 0
        };
      })
    };
  }

  if (viewerUser?.role === 'STUDENT') {
    const enrollments = await prisma.studentInstructor.findMany({
      where: {
        studentId: viewerUser.id,
        status: 'APPROVED',
        instructor: {
          role: 'INSTRUCTOR',
          accountStatus: 'ACTIVE'
        }
      },
      select: {
        instructorId: true,
        instructor: { select: { id: true, name: true } }
      }
    });
    const approvedInstructorIds = enrollments.map((e) => e.instructorId);
    const instructorNameMap = new Map(
      enrollments.map((e) => [e.instructorId, e.instructor.name ?? null])
    );

    const [instructorSettings, studentAssignments] =
      approvedInstructorIds.length > 0
        ? await Promise.all([
            prisma.paperGraderInstructorSetting.findMany({
              where: {
                instructorId: { in: approvedInstructorIds },
                skill: { in: [...UNIVERSAL_PAPER_SKILLS] }
              },
              select: { instructorId: true, skill: true, isVisible: true }
            }),
            prisma.paperGraderAssignment.findMany({
              where: {
                studentId: viewerUser.id,
                instructorId: { in: approvedInstructorIds },
                skill: { in: [...UNIVERSAL_PAPER_SKILLS] }
              },
              select: { instructorId: true, skill: true, note: true }
            })
          ])
        : [[], []];

    return {
      skills: UNIVERSAL_PAPER_SKILLS.map((skill) => {
        const globalVisible = globalVisibleMap.get(skill) ?? true;

        const assignedByInstructors: PaperGraderAssignedInstructor[] = [];
        const assignedSet = new Set<string>();
        for (const a of studentAssignments) {
          if (a.skill !== skill || assignedSet.has(a.instructorId)) continue;
          assignedSet.add(a.instructorId);
          assignedByInstructors.push({
            instructorId: a.instructorId,
            instructorName: instructorNameMap.get(a.instructorId) ?? null,
            note: a.note ?? null
          });
        }

        const hiddenByInstructorIds: string[] = [];
        for (const s of instructorSettings) {
          if (s.skill === skill && !s.isVisible && !assignedSet.has(s.instructorId)) {
            hiddenByInstructorIds.push(s.instructorId);
          }
        }

        if (!globalVisible) {
          return {
            skill,
            globalVisible: false,
            effectiveVisible: false,
            hiddenReason: 'ADMIN_HIDDEN',
            assignedByInstructors,
            hiddenByInstructorIds
          };
        }

        if (assignedByInstructors.length > 0) {
          return {
            skill,
            globalVisible: true,
            effectiveVisible: true,
            hiddenReason: null,
            assignedByInstructors,
            hiddenByInstructorIds
          };
        }

        const hiddenByAllApproved =
          approvedInstructorIds.length > 0 &&
          hiddenByInstructorIds.length === approvedInstructorIds.length;

        return {
          skill,
          globalVisible: true,
          effectiveVisible: !hiddenByAllApproved,
          hiddenReason: hiddenByAllApproved ? 'INSTRUCTOR_HIDDEN' : null,
          assignedByInstructors,
          hiddenByInstructorIds
        };
      })
    };
  }

  return {
    skills: UNIVERSAL_PAPER_SKILLS.map((skill) => {
      const globalVisible = globalVisibleMap.get(skill) ?? true;
      return {
        skill,
        globalVisible,
        effectiveVisible: globalVisible,
        hiddenReason: globalVisible ? null : 'ADMIN_HIDDEN'
      };
    })
  };
}

export async function assertViewerCanAccessPaperGrader(
  skill: UniversalPaperSkill,
  viewerUser: User | null,
  isAdmin: boolean
): Promise<PaperGraderSkillVisibility> {
  const summary = await getPaperGraderVisibilityForViewer(viewerUser, isAdmin);
  const entry = summary.skills.find((s) => s.skill === skill);
  if (!entry || !entry.effectiveVisible) {
    throw new HttpError(
      403,
      entry?.hiddenReason === 'ADMIN_HIDDEN'
        ? `The ${formatPaperSkillTitle(skill)} Full Paper Grader is currently hidden by the administrator.`
        : `The ${formatPaperSkillTitle(skill)} Full Paper Grader is currently hidden by your instructor.`,
      'PAPER_GRADER_HIDDEN'
    );
  }
  return entry;
}

export interface InstructorPaperGraderAssignedStudent {
  studentId: string;
  studentName: string | null;
  email: string | null;
  className: string | null;
  school: string | null;
  note: string | null;
  assignedAt: string;
}

export interface InstructorPaperGraderSkillSettings {
  skill: UniversalPaperSkill;
  globalVisible: boolean;
  isVisible: boolean;
  integrityEnabled: boolean;
  assignedStudents: InstructorPaperGraderAssignedStudent[];
}

export async function resolveOptedInWritingPaperInstructorId(
  instructorIds: string[]
): Promise<string | null> {
  const uniqueIds = Array.from(
    new Set(instructorIds.map((id) => id.trim()).filter(Boolean))
  );
  if (uniqueIds.length === 0) {
    return null;
  }

  const rows = await prisma.paperGraderInstructorSetting.findMany({
    where: {
      instructorId: { in: uniqueIds },
      skill: 'WRITING',
      integrityEnabled: true
    },
    select: { instructorId: true }
  });
  const optedInSet = new Set(rows.map((row) => row.instructorId));
  return uniqueIds.find((id) => optedInSet.has(id)) ?? null;
}

export interface InstructorPaperGraderSettingsPayload {
  skills: InstructorPaperGraderSkillSettings[];
  approvedStudents: Array<{
    id: string;
    name: string | null;
    email: string | null;
    className: string | null;
    school: string | null;
  }>;
}

export async function getInstructorPaperGraderSettings(
  instructorId: string
): Promise<InstructorPaperGraderSettingsPayload> {
  const [globalVisibleMap, settings, assignments, enrollments] = await Promise.all([
    loadGlobalPaperGraderVisibilityMap(),
    prisma.paperGraderInstructorSetting.findMany({
      where: { instructorId },
      select: { skill: true, isVisible: true, integrityEnabled: true }
    }),
    prisma.paperGraderAssignment.findMany({
      where: { instructorId },
      include: {
        student: {
          select: { id: true, name: true, email: true, className: true, school: true }
        }
      },
      orderBy: [{ createdAt: 'desc' }]
    }),
    prisma.studentInstructor.findMany({
      where: { instructorId, status: 'APPROVED' },
      include: {
        student: {
          select: { id: true, name: true, email: true, className: true, school: true }
        }
      },
      orderBy: { student: { name: 'asc' } }
    })
  ]);

  const settingMap = new Map<UniversalPaperSkill, boolean>();
  const integrityMap = new Map<UniversalPaperSkill, boolean>();
  for (const s of settings) {
    if (s.skill === 'WRITING' || s.skill === 'READING' || s.skill === 'LISTENING') {
      settingMap.set(s.skill, s.isVisible);
      integrityMap.set(s.skill, Boolean(s.integrityEnabled));
    }
  }

  return {
    skills: UNIVERSAL_PAPER_SKILLS.map((skill) => ({
      skill,
      globalVisible: globalVisibleMap.get(skill) ?? true,
      isVisible: settingMap.get(skill) ?? true,
      integrityEnabled: skill === 'WRITING' ? (integrityMap.get(skill) ?? false) : false,
      assignedStudents: assignments
        .filter((a) => a.skill === skill)
        .map((a) => ({
          studentId: a.studentId,
          studentName: a.student.name ?? null,
          email: a.student.email ?? null,
          className: a.student.className ?? null,
          school: a.student.school ?? null,
          note: a.note ?? null,
          assignedAt: a.createdAt.toISOString()
        }))
    })),
    approvedStudents: enrollments.map((e) => ({
      id: e.student.id,
      name: e.student.name ?? null,
      email: e.student.email ?? null,
      className: e.student.className ?? null,
      school: e.student.school ?? null
    }))
  };
}

export async function updateInstructorPaperGraderSettings(
  instructorId: string,
  skill: UniversalPaperSkill,
  rawInput: unknown
): Promise<InstructorPaperGraderSettingsPayload> {
  const parsed = UpdateInstructorPaperGraderSettingsSchema.parse(rawInput ?? {});
  const requestedStudentIds =
    parsed.assignedStudentIds !== undefined
      ? Array.from(new Set(parsed.assignedStudentIds.map((id) => id.trim()).filter(Boolean)))
      : undefined;

  if (requestedStudentIds !== undefined && requestedStudentIds.length > 0) {
    const approved = await prisma.studentInstructor.findMany({
      where: {
        instructorId,
        studentId: { in: requestedStudentIds },
        status: 'APPROVED'
      },
      select: { studentId: true }
    });
    const approvedSet = new Set(approved.map((a) => a.studentId));
    const invalid = requestedStudentIds.filter((id) => !approvedSet.has(id));
    if (invalid.length > 0) {
      throw new HttpError(
        403,
        'You can only assign students who are approved in your roster.',
        'FORBIDDEN'
      );
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.paperGraderInstructorSetting.upsert({
      where: { instructorId_skill: { instructorId, skill } },
      create: {
        instructorId,
        skill,
        isVisible: parsed.isVisible,
        integrityEnabled: skill === 'WRITING' ? Boolean(parsed.integrityEnabled) : false
      },
      update: {
        isVisible: parsed.isVisible,
        ...(skill === 'WRITING' && parsed.integrityEnabled !== undefined
          ? { integrityEnabled: parsed.integrityEnabled }
          : {})
      }
    });

    if (requestedStudentIds !== undefined) {
      const existingRows = await tx.paperGraderAssignment.findMany({
        where: { instructorId, skill },
        select: { studentId: true }
      });
      const existingSet = new Set(existingRows.map((r) => r.studentId));
      const requestedSet = new Set(requestedStudentIds);

      const toRemove = existingRows
        .filter((r) => !requestedSet.has(r.studentId))
        .map((r) => r.studentId);
      const toAdd = requestedStudentIds.filter((id) => !existingSet.has(id));
      const toKeep = requestedStudentIds.filter((id) => existingSet.has(id));

      if (toRemove.length > 0) {
        await tx.paperGraderAssignment.deleteMany({
          where: { instructorId, skill, studentId: { in: toRemove } }
        });
      }

      if (parsed.note !== undefined && toKeep.length > 0) {
        await tx.paperGraderAssignment.updateMany({
          where: { instructorId, skill, studentId: { in: toKeep } },
          data: { note: parsed.note ?? null }
        });
      }

      if (toAdd.length > 0) {
        await tx.paperGraderAssignment.createMany({
          data: toAdd.map((studentId) => ({
            instructorId,
            studentId,
            skill,
            note: parsed.note ?? null
          })),
          skipDuplicates: true
        });

        const instructor = await tx.user.findUnique({
          where: { id: instructorId },
          select: { name: true }
        });
        const skillLabel = formatPaperSkillTitle(skill);
        const instructorLabel = instructor?.name?.trim() || 'Your instructor';
        const trimmedNote = parsed.note?.trim() || '';

        for (const studentId of toAdd) {
          await createNotification(tx, {
            userId: studentId,
            type: 'SYSTEM',
            title: `New Full Paper Grader Assignment (${skillLabel})`,
            body: trimmedNote
              ? `${instructorLabel} assigned you the ${skillLabel} Full Paper Grader: ${trimmedNote}`
              : `${instructorLabel} assigned you the ${skillLabel} Full Paper Grader.`,
            link: `/exercises/paper-grader/${skill.toLowerCase()}`,
            metadata: { kind: 'paper_grader_assignment', skill, instructorId }
          });
        }
      }
    }
  }, TX_OPTIONS);

  return getInstructorPaperGraderSettings(instructorId);
}

function buildCustomMarkSchemeCacheKey(userId: string, token: string): string {
  return `paper:custom-ms:${userId}:${token}`;
}

async function extractAndStoreCustomMarkScheme(
  pdfBuffer: Buffer,
  fileName: string,
  skill: 'READING' | 'LISTENING',
  actorUser: User
): Promise<{ scheme: ReadingMarkSchemeView; token: string }> {
  const extracted = await extractReadingMarkSchemeFromPdf(pdfBuffer, fileName, { actorUser });
  const token = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const scheme: ReadingMarkSchemeView = {
    id: `custom:${token}`,
    ownerId: actorUser.id,
    ownerName: actorUser.name ?? null,
    title: extracted.title,
    paperCode: extracted.paperCode,
    examSession: extracted.examSession ?? null,
    totalMarks: extracted.totalMarks,
    isActive: true,
    sortOrder: 0,
    sections: extracted.sections,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  if (!markSchemeMatchesSkill(scheme, skill)) {
    throw new HttpError(
      400,
      `Uploaded Mark Scheme "${scheme.title}" (${scheme.paperCode}) does not match ${skill === 'LISTENING' ? 'Listening (9280/L)' : 'Reading (9280/R)'}.`,
      'MARK_SCHEME_SKILL_MISMATCH'
    );
  }

  appCache.set(
    buildCustomMarkSchemeCacheKey(actorUser.id, token),
    scheme,
    CUSTOM_MARK_SCHEME_TTL_MS
  );
  return { scheme, token };
}

export async function extractAndCacheCustomMarkScheme(
  pdfBuffer: Buffer,
  fileName: string,
  skill: 'READING' | 'LISTENING',
  actorUser: User
): Promise<CustomMarkSchemeSummary> {
  const { scheme, token } = await extractAndStoreCustomMarkScheme(
    pdfBuffer,
    fileName,
    skill,
    actorUser
  );
  const questionCount = scheme.sections.reduce((sum, sec) => sum + sec.questions.length, 0);

  return {
    customMarkSchemeToken: token,
    title: scheme.title,
    paperCode: scheme.paperCode,
    examSession: scheme.examSession ?? null,
    totalMarks: scheme.totalMarks,
    sectionCount: scheme.sections.length,
    questionCount
  };
}

export function getCachedCustomMarkScheme(
  userId: string,
  token: string
): ReadingMarkSchemeView | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  return appCache.get<ReadingMarkSchemeView>(buildCustomMarkSchemeCacheKey(userId, trimmed)) ?? null;
}

export async function resolveCustomMarkSchemeForGrading(params: {
  actorUser: User;
  skill: 'READING' | 'LISTENING';
  customMarkSchemeToken?: string | null;
  customMarkSchemePdfBuffer?: Buffer | null;
  customMarkSchemeFileName?: string | null;
}): Promise<ReadingMarkSchemeView> {
  const token = params.customMarkSchemeToken?.trim() || '';
  if (token) {
    const cached = getCachedCustomMarkScheme(params.actorUser.id, token);
    if (cached) {
      if (!markSchemeMatchesSkill(cached, params.skill)) {
        throw new HttpError(
          400,
          `Uploaded Mark Scheme "${cached.title}" (${cached.paperCode}) does not match ${params.skill === 'LISTENING' ? 'Listening (9280/L)' : 'Reading (9280/R)'}.`,
          'MARK_SCHEME_SKILL_MISMATCH'
        );
      }
      return cached;
    }
  }

  if (params.customMarkSchemePdfBuffer && params.customMarkSchemePdfBuffer.byteLength > 0) {
    const { scheme } = await extractAndStoreCustomMarkScheme(
      params.customMarkSchemePdfBuffer,
      params.customMarkSchemeFileName || 'custom-mark-scheme.pdf',
      params.skill,
      params.actorUser
    );
    return scheme;
  }

  throw new HttpError(
    400,
    'Your uploaded custom Mark Scheme session has expired. Please re-upload the Mark Scheme PDF.',
    'CUSTOM_MARK_SCHEME_EXPIRED'
  );
}
