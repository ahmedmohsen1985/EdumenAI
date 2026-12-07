import { z } from 'zod';
import { AiProviderIdSchema } from './settings.schema.js';
import { ExerciseSkillSchema } from './template.schema.js';

export const CoTeacherExerciseTypeSchema = z.enum([
  'EX1_PHOTO',
  'EX2_EMAIL',
  'EX3_BLOG',
  'EX3_REPORT',
  'EX4_ARTICLE'
]);

export const CoTeacherInputModeSchema = z.enum([
  'PHOTO_STIMULUS',
  'TEXT_AND_BULLETS',
  'OPEN_STUDY',
  'AUDIO_LISTENING'
]);

export const CoTeacherSessionStatusSchema = z.enum([
  'ACTIVE',
  'COMPLETED',
  'TERMINATED_CONDUCT',
  'ABANDONED'
]);

export const CoTeacherMessageOriginSchema = z.enum([
  'TYPED',
  'HANDWRITING_SCAN',
  'SYSTEM_OPENING',
  'SYSTEM_FINISH'
]);

export const CoTeacherClassificationSchema = z.enum([
  'EXCELLENT',
  'AVERAGE',
  'NEEDS_SUPPORT'
]);

export const CoTeacherSessionModeSchema = z.enum(['WRITING_TASK', 'RL_QUESTION']);

export const CoTeacherRLSkillSchema = z.enum(['READING', 'LISTENING']);

export const CoTeacherRLQuestionTypeSchema = z.enum(['MCQ', 'PICK', 'WRITTEN', 'EXPLAIN']);

export const CoTeacherRLConcernSchema = z.enum([
  'hint',
  'why',
  'mark',
  'ms',
  'find',
  'word',
  'next',
  'other'
]);

export const CO_TEACHER_RL_CONCERNS = {
  hint: {
    key: 'hint',
    title: 'Help me think',
    subtitle: 'I have not answered yet',
    label: 'Has not answered yet: wants help to think',
    mode: 'HINT',
    step3Title: "Let's think together",
    showAnswerBlock: false,
    needsAnswer: false
  },
  why: {
    key: 'why',
    title: 'Why is my answer wrong?',
    subtitle: 'I lost marks',
    label: 'Does not understand why their answer is wrong',
    mode: 'CORRECT',
    step3Title: 'Show me your answer',
    showAnswerBlock: true,
    needsAnswer: true
  },
  mark: {
    key: 'mark',
    title: 'I think I deserve the mark',
    subtitle: 'Check my answer',
    label: 'Thinks their answer should get the mark',
    mode: 'CHECK',
    step3Title: 'Show me your answer',
    showAnswerBlock: true,
    needsAnswer: true
  },
  ms: {
    key: 'ms',
    title: 'Explain the answer',
    subtitle: "I don't get the mark scheme",
    label: 'Does not understand the mark scheme answer',
    mode: 'EXPLAIN',
    step3Title: 'Tell me a little more',
    showAnswerBlock: true,
    needsAnswer: false
  },
  find: {
    key: 'find',
    title: 'Where is the answer?',
    subtitle: "I can't find it",
    label: 'Cannot find where the answer is',
    mode: 'LOCATE',
    step3Title: "Let's find it",
    showAnswerBlock: false,
    needsAnswer: false
  },
  word: {
    key: 'word',
    title: "A word I don't know",
    subtitle: 'In the question or text',
    label: 'Does not understand a word',
    mode: 'WORD',
    step3Title: 'Which word?',
    showAnswerBlock: false,
    needsAnswer: false
  },
  next: {
    key: 'next',
    title: 'Do better next time',
    subtitle: 'Stop this mistake',
    label: 'Wants to avoid this mistake next time',
    mode: 'STRATEGY',
    step3Title: 'Show me your answer',
    showAnswerBlock: true,
    needsAnswer: true
  },
  other: {
    key: 'other',
    title: 'Something else',
    subtitle: 'Ask me anything',
    label: 'Something else',
    mode: 'OTHER',
    step3Title: 'What would you like to ask?',
    showAnswerBlock: false,
    needsAnswer: false
  }
} as const;

export const CO_TEACHER_EXERCISE_META = {
  EX1_PHOTO: {
    code: 'ex1',
    label: 'Exercise 1 - Photo description',
    marks: 9,
    words: '30–50 words',
    isPhoto: true
  },
  EX2_EMAIL: {
    code: 'ex2',
    label: 'Exercise 2 - Email / letter',
    marks: 12,
    words: '50–70 words',
    isPhoto: false
  },
  EX3_BLOG: {
    code: 'ex3',
    label: 'Exercise 3 - Blog / informal',
    marks: 16,
    words: '70–90 words',
    isPhoto: false
  },
  EX3_REPORT: {
    code: 'ex3report',
    label: 'Exercise 3 - Short report',
    marks: 16,
    words: '70–90 words',
    isPhoto: false
  },
  EX4_ARTICLE: {
    code: 'ex4',
    label: 'Exercise 4 - Article',
    marks: 23,
    words: '100–150 words',
    isPhoto: false
  }
} as const;

export const CO_TEACHER_EXERCISE_DEFAULTS = {
  EX1_PHOTO: {
    rubric: 'Look closely at this photograph. Describe what you see.',
    introLine: '',
    wordTarget: 'Your description should be between 30 and 50 words.',
    bullets: [] as string[]
  },
  EX2_EMAIL: {
    rubric: '',
    introLine: 'In your email, you must:',
    wordTarget: 'Your email should be between 50 and 70 words.',
    bullets: ['', '', '']
  },
  EX3_BLOG: {
    rubric: '',
    introLine: 'You must write about:',
    wordTarget: 'Your blog should be between 70 and 90 words.',
    bullets: ['', '', '', '']
  },
  EX3_REPORT: {
    rubric: '',
    introLine: 'Your report must include:',
    wordTarget: 'Your report should be between 70 and 90 words.',
    bullets: ['', '', '', '']
  },
  EX4_ARTICLE: {
    rubric: '',
    introLine: 'You could argue:',
    wordTarget: 'Your article should be between 100 and 150 words.',
    bullets: ['', '']
  }
} as const;

// Dynamic Preset Schemas (Admin CRUD)
export const CreateCoTeacherPresetSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, 'Slug must be lowercase letters, numbers, and hyphens only'),
  subject: z.string().trim().min(2).max(120).default('Oxford AQA IGCSE ESL'),
  skill: ExerciseSkillSchema.nullable().optional(),
  label: z.string().trim().min(2).max(160),
  description: z.string().trim().max(500).nullable().optional(),
  marks: z.number().int().min(1).max(200).nullable().optional(),
  wordsRange: z.string().trim().max(80).nullable().optional(),
  inputMode: CoTeacherInputModeSchema.default('TEXT_AND_BULLETS'),
  forbidDescribingImage: z.boolean().default(false),
  enableHandwritingOcr: z.boolean().default(true),
  defaultRubric: z.string().trim().max(500).nullable().optional(),
  defaultIntroLine: z.string().trim().max(300).nullable().optional(),
  defaultWordTarget: z.string().trim().max(200).nullable().optional(),
  defaultBullets: z.array(z.string().trim().max(400)).max(8).nullable().optional(),
  systemPromptOverride: z.string().max(200_000).nullable().optional(),
  openingPromptOverride: z.string().max(10_000).nullable().optional(),
  closingPromptOverride: z.string().max(40_000).nullable().optional(),
  ocrPromptOverride: z.string().max(40_000).nullable().optional(),
  providerOverride: AiProviderIdSchema.nullable().optional(),
  modelOverride: z.string().trim().max(120).nullable().optional(),
  ocrProviderOverride: AiProviderIdSchema.nullable().optional(),
  ocrModelOverride: z.string().trim().max(120).nullable().optional(),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(999).default(10)
});

export const UpdateCoTeacherPresetSchema = CreateCoTeacherPresetSchema.partial();

export const CreateCoTeacherTaskSchema = z.object({
  presetId: z.string().min(1).optional().nullable(),
  presetSlug: z.string().min(1).optional().nullable(),
  exerciseType: CoTeacherExerciseTypeSchema.optional().default('EX4_ARTICLE'),
  title: z.string().trim().min(2).max(160).optional(),
  rubric: z.string().trim().max(500).optional().nullable(),
  questionText: z.string().trim().max(12000).optional().nullable(),
  introLine: z.string().trim().max(300).optional().nullable(),
  bullets: z.array(z.string().trim().max(400)).max(8).optional().nullable(),
  wordTarget: z.string().trim().max(200).optional().nullable(),
  customExtract: z.string().trim().max(4000).optional().nullable(),
  stimulusImageBase64: z.string().max(14_000_000).optional().nullable(),
  stimulusImageMime: z
    .enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
    .optional()
    .nullable(),
  stimulusKind: z.enum(['PHOTO', 'QUESTION_SHOT', 'PASSAGE_DOC']).optional().nullable(),
  telegramTargetIds: z.array(z.string().min(1)).max(10).optional().nullable(),
  isPublished: z.boolean().optional().default(false)
});

export const StartCoTeacherSessionSchema = z.object({
  taskId: z.string().min(1).optional(),
  shareCode: z.string().min(1).optional(),
  isPreview: z.boolean().optional().default(false)
});

export const SendCoTeacherMessageSchema = z.object({
  content: z.string().trim().min(1).max(12000),
  origin: z.enum(['TYPED', 'HANDWRITING_SCAN']).optional().default('TYPED'),
  rawTranscription: z.string().max(16000).optional().nullable(),
  pageType: z.string().max(40).optional().nullable()
});

export const CoTeacherWritingModuleOverridesSchema = z.object({
  EX1_PHOTO: z.string().max(40_000).nullable().optional(),
  EX2_EMAIL: z.string().max(40_000).nullable().optional(),
  EX3_BLOG: z.string().max(40_000).nullable().optional(),
  EX3_REPORT: z.string().max(40_000).nullable().optional(),
  EX4_ARTICLE: z.string().max(40_000).nullable().optional()
});

export const UpdateCoTeacherConfigSchema = z.object({
  isEnabled: z.boolean().optional(),
  enableWriting: z.boolean().optional(),
  enableReading: z.boolean().optional(),
  enableListening: z.boolean().optional(),
  allowStudentSelfSetup: z.boolean().optional(),
  defaultDailyMessageLimit: z.number().int().min(1).max(100).nullable().optional(),
  usePromptCache: z.boolean().optional(),
  sendLeaveNoticeToTelegram: z.boolean().optional(),
  subjectLabel: z.string().trim().min(3).max(200).optional(),
  systemPromptCore: z.string().max(200_000).nullable().optional(),
  transcriptionPrompt: z.string().max(40_000).nullable().optional(),
  audioTranscriptionPrompt: z.string().max(40_000).nullable().optional(),
  closingPromptTemplate: z.string().max(40_000).nullable().optional(),
  writingModuleOverrides: CoTeacherWritingModuleOverridesSchema.nullable().optional(),
  ocrProviderOverride: AiProviderIdSchema.nullable().optional(),
  ocrModelOverride: z.string().trim().max(120).nullable().optional(),
  rlMaxMessagesPerQuestion: z.number().int().min(1).max(200).nullable().optional(),
  rlMaxMessagesPerDay: z.number().int().min(1).max(500).nullable().optional(),
  rlSystemPromptCore: z.string().max(200_000).nullable().optional(),
  rlSummaryPrompt: z.string().max(40_000).nullable().optional(),
  rlProviderOverride: AiProviderIdSchema.nullable().optional(),
  rlModelOverride: z.string().trim().max(120).nullable().optional(),
  rlTelegramTargetIds: z.array(z.string().min(1)).max(10).nullable().optional()
});

export const StartCoTeacherRLSessionSchema = z.object({
  paperQuestionId: z.string().min(1),
  concern: CoTeacherRLConcernSchema,
  answer: z.string().trim().max(4000).optional().nullable(),
  mark: z.string().trim().max(40).optional().nullable(),
  word: z.string().trim().max(200).optional().nullable(),
  note: z.string().trim().max(2000).optional().nullable(),
  isPreview: z.boolean().optional().default(false)
});

export const CoTeacherRLSecretSchema = z.object({
  answer: z.union([z.string(), z.array(z.string())]).optional().nullable(),
  msText: z.string().optional().default(''),
  ms: z.array(z.string()).optional().nullable(),
  teacherMs: z.string().optional().nullable(),
  guide: z.string().optional().nullable(),
  why: z.record(z.string(), z.string()).optional().nullable(),
  reveal: z.string().optional().nullable(),
  ideas: z.array(z.string()).optional().nullable(),
  hl: z.string().optional().nullable(),
  model: z.string().optional().nullable(),
  leakBan: z.string().optional().nullable()
});

export const CreateCoTeacherPaperSchema = z.object({
  skill: CoTeacherRLSkillSchema,
  series: z.string().trim().min(2).max(120),
  fileKey: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .regex(/^[a-zA-Z0-9._-]+$/, 'File key may only contain letters, numbers, dots, underscores, and hyphens')
    .optional(),
  subject: z.string().trim().min(2).max(160).default('Oxford AQA IGCSE ESL (9280)'),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(9999).default(100)
});

export const UpdateCoTeacherPaperSchema = CreateCoTeacherPaperSchema.partial();

export const UpsertCoTeacherPaperQuestionSchema = z.object({
  externalId: z.string().trim().min(1).max(60),
  num: z.string().trim().min(1).max(30),
  textIndex: z.number().int().min(0).default(0),
  textNumber: z.number().int().min(1).default(1),
  textTitle: z.string().trim().min(1).max(120),
  textName: z.string().trim().min(1).max(200),
  partIndex: z.number().int().min(0).default(0),
  partIntro: z.string().max(4000).optional().nullable(),
  paras: z.array(z.tuple([z.string().nullable(), z.string()])).default([]),
  questionOrder: z.number().int().min(0).default(0),
  type: CoTeacherRLQuestionTypeSchema.default('WRITTEN'),
  marks: z.number().int().min(1).max(50).default(1),
  stem: z.string().trim().min(1).max(8000),
  options: z.array(z.tuple([z.string(), z.string()])).optional().nullable(),
  boxes: z.number().int().min(1).max(20).default(1),
  boxLabels: z.array(z.string()).optional().nullable(),
  need: z.number().int().min(1).max(20).optional().nullable(),
  secret: CoTeacherRLSecretSchema,
  isActive: z.boolean().default(true)
});

export const CoTeacherAudioCueItemSchema = z.object({
  label: z.string().trim().min(1).max(30),
  seconds: z.number().min(0)
});

export const CoTeacherAudioCueGroupSchema = z.object({
  group: z.string().trim().min(1).max(80),
  items: z.array(CoTeacherAudioCueItemSchema)
});

export const ImportCoTeacherRLBankSchema = z.object({
  content: z.string().min(20).max(45_000_000),
  skillFilter: z.enum(['ALL', 'READING', 'LISTENING']).default('ALL'),
  overwriteExisting: z.boolean().default(true)
});

export const CreateCoTeacherExtractSchema = z.object({
  externalKey: z.string().trim().min(2).max(80).regex(/^[a-zA-Z0-9._-]+$/),
  source: z.string().trim().min(2).max(160),
  topics: z.array(z.string().trim().min(2).max(80)).min(1).max(10),
  text: z.string().trim().min(10).max(5000),
  isActive: z.boolean().optional().default(true)
});

export type CoTeacherExerciseType = z.infer<typeof CoTeacherExerciseTypeSchema>;
export type CoTeacherInputMode = z.infer<typeof CoTeacherInputModeSchema>;
export type CoTeacherSessionStatus = z.infer<typeof CoTeacherSessionStatusSchema>;
export type CoTeacherMessageOrigin = z.infer<typeof CoTeacherMessageOriginSchema>;
export type CoTeacherClassification = z.infer<typeof CoTeacherClassificationSchema>;
export type CoTeacherSessionMode = z.infer<typeof CoTeacherSessionModeSchema>;
export type CoTeacherRLSkill = z.infer<typeof CoTeacherRLSkillSchema>;
export type CoTeacherRLQuestionType = z.infer<typeof CoTeacherRLQuestionTypeSchema>;
export type CoTeacherRLConcern = z.infer<typeof CoTeacherRLConcernSchema>;
export type CoTeacherRLSecret = z.infer<typeof CoTeacherRLSecretSchema>;
export type StartCoTeacherRLSessionInput = z.input<typeof StartCoTeacherRLSessionSchema>;
export type CreateCoTeacherPaperInput = z.input<typeof CreateCoTeacherPaperSchema>;
export type UpdateCoTeacherPaperInput = z.input<typeof UpdateCoTeacherPaperSchema>;
export type UpsertCoTeacherPaperQuestionInput = z.input<typeof UpsertCoTeacherPaperQuestionSchema>;
export type ImportCoTeacherRLBankInput = z.input<typeof ImportCoTeacherRLBankSchema>;
export type CoTeacherAudioCueItem = z.infer<typeof CoTeacherAudioCueItemSchema>;
export type CoTeacherAudioCueGroup = z.infer<typeof CoTeacherAudioCueGroupSchema>;
export type CreateCoTeacherPresetInput = z.input<typeof CreateCoTeacherPresetSchema>;
export type UpdateCoTeacherPresetInput = z.input<typeof UpdateCoTeacherPresetSchema>;
export type CreateCoTeacherTaskInput = z.input<typeof CreateCoTeacherTaskSchema>;
export type StartCoTeacherSessionInput = z.input<typeof StartCoTeacherSessionSchema>;
export type SendCoTeacherMessageInput = z.input<typeof SendCoTeacherMessageSchema>;
export type UpdateCoTeacherConfigInput = z.input<typeof UpdateCoTeacherConfigSchema>;
export type CreateCoTeacherExtractInput = z.input<typeof CreateCoTeacherExtractSchema>;

export interface CoTeacherPresetPublicView {
  id: string;
  slug: string;
  subject: string;
  skill: 'WRITING' | 'READING' | 'LISTENING' | 'SPEAKING' | null;
  label: string;
  description: string | null;
  marks: number | null;
  wordsRange: string | null;
  inputMode: CoTeacherInputMode;
  forbidDescribingImage: boolean;
  enableHandwritingOcr: boolean;
  defaultRubric: string | null;
  defaultIntroLine: string | null;
  defaultWordTarget: string | null;
  defaultBullets: string[];
  isActive: boolean;
  sortOrder: number;
}

export interface CoTeacherPresetAdminView extends CoTeacherPresetPublicView {
  systemPromptOverride: string | null;
  openingPromptOverride: string | null;
  closingPromptOverride: string | null;
  ocrPromptOverride: string | null;
  providerOverride: 'google' | 'openai' | 'anthropic' | 'openrouter' | null;
  modelOverride: string | null;
  ocrProviderOverride: 'google' | 'openai' | 'anthropic' | 'openrouter' | null;
  ocrModelOverride: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CoTeacherPublicConfigView {
  isEnabled: boolean;
  enableWriting: boolean;
  enableReading: boolean;
  enableListening: boolean;
  allowStudentSelfSetup: boolean;
  defaultDailyMessageLimit: number | null;
  rlMaxMessagesPerQuestion: number | null;
  rlMaxMessagesPerDay: number | null;
  subjectLabel: string;
}

export interface CoTeacherAdminConfigView extends CoTeacherPublicConfigView {
  usePromptCache: boolean;
  sendLeaveNoticeToTelegram: boolean;
  systemPromptCore: string | null;
  transcriptionPrompt: string | null;
  audioTranscriptionPrompt: string | null;
  closingPromptTemplate: string | null;
  writingModuleOverrides: Partial<Record<CoTeacherExerciseType, string>>;
  ocrProviderOverride: 'google' | 'openai' | 'anthropic' | 'openrouter' | null;
  ocrModelOverride: string | null;
  rlSystemPromptCore: string | null;
  rlSummaryPrompt: string | null;
  rlProviderOverride: 'google' | 'openai' | 'anthropic' | 'openrouter' | null;
  rlModelOverride: string | null;
  rlTelegramTargetIds: string[];
  usingDefaultSystemPrompt: boolean;
  usingDefaultTranscriptionPrompt: boolean;
  usingDefaultAudioPrompt: boolean;
  usingDefaultClosingPrompt: boolean;
  usingDefaultRlSystemPrompt: boolean;
  usingDefaultRlSummaryPrompt: boolean;
  updatedAt: string | null;
}

export interface CoTeacherPaperSummaryView {
  id: string;
  skill: CoTeacherRLSkill;
  series: string;
  fileKey: string;
  subject: string;
  hasAudio: boolean;
  audioCues: CoTeacherAudioCueGroup[];
  audioNote: string | null;
  isActive: boolean;
  sortOrder: number;
  questionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CoTeacherPaperQuestionPublicView {
  id: string;
  paperId: string;
  paperSkill: CoTeacherRLSkill;
  paperSeries: string;
  externalId: string;
  num: string;
  textIndex: number;
  textNumber: number;
  textTitle: string;
  textName: string;
  partIndex: number;
  partIntro: string | null;
  /** Hidden (empty) when paperSkill === 'LISTENING' and transcript is suppressed in HINT mode */
  paras: Array<[string | null, string]>;
  questionOrder: number;
  type: CoTeacherRLQuestionType;
  marks: number;
  stem: string;
  options: Array<[string, string]> | null;
  boxes: number;
  boxLabels: string[] | null;
  need: number | null;
  isActive: boolean;
}

export interface CoTeacherPaperQuestionAdminView extends CoTeacherPaperQuestionPublicView {
  secret: CoTeacherRLSecret;
  createdAt: string;
  updatedAt: string;
}

export interface CoTeacherRLPaperDetailPublicView {
  paper: CoTeacherPaperSummaryView;
  questions: CoTeacherPaperQuestionPublicView[];
}

export interface CoTeacherRLImportResult {
  papersImported: number;
  papersUpdated: number;
  questionsUpserted: number;
  skippedPapers: number;
  details: Array<{
    fileKey: string;
    skill: CoTeacherRLSkill;
    series: string;
    questions: number;
    hasAudio?: boolean;
    cueCount?: number;
  }>;
}

export interface CoTeacherTaskView {
  id: string;
  shareCode: string;
  ownerId: string | null;
  ownerName: string | null;
  createdByRole: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN';
  presetId: string | null;
  presetSlug: string | null;
  presetSkill: 'WRITING' | 'READING' | 'LISTENING' | 'SPEAKING' | null;
  presetSubject: string | null;
  inputMode: CoTeacherInputMode;
  enableHandwritingOcr: boolean;
  exerciseType: CoTeacherExerciseType;
  exerciseLabel: string;
  marks: number | null;
  wordsRange: string | null;
  title: string;
  rubric: string | null;
  questionText: string | null;
  introLine: string | null;
  bullets: string[];
  wordTarget: string | null;
  customExtract: string | null;
  hasStimulusImage: boolean;
  stimulusKind: 'PHOTO' | 'QUESTION_SHOT' | 'PASSAGE_DOC' | null;
  stimulusImageDataUrl?: string | null;
  hasStimulusAudio: boolean;
  stimulusAudioFileName: string | null;
  stimulusAudioUrl?: string | null;
  hasAudioTranscript: boolean;
  dailyMessageLimitOverride: number | null;
  effectiveDailyLimit: number | null;
  telegramTargetIds: string[];
  isPublished: boolean;
  isActive: boolean;
  sessionCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CoTeacherMessageView {
  id: string;
  role: 'user' | 'assistant';
  origin: CoTeacherMessageOrigin;
  content: string;
  rawTranscription: string | null;
  pageType: string | null;
  createdAt: string;
}

export interface CoTeacherTeacherReportParsed {
  classification: CoTeacherClassification;
  studentLevel: string;
  overallPerformance: string;
  bulletDevelopment: string;
  strengths: string;
  weaknesses: string;
  repeatedErrors: string;
  recommendedFollowUp: string;
  motivationLevel: string;
  wellbeingNote: string;
  behaviouralConcerns: string;
}

export interface CoTeacherSessionSummaryView {
  id: string;
  sessionMode: CoTeacherSessionMode;
  taskId: string | null;
  taskShareCode: string | null;
  taskTitle: string;
  exerciseType: CoTeacherExerciseType;
  exerciseLabel: string;
  paperQuestionId: string | null;
  rlSkill: CoTeacherRLSkill | null;
  rlSeries: string | null;
  rlQuestionNum: string | null;
  rlConcern: CoTeacherRLConcern | null;
  rlNeedsMarkReview: boolean;
  rlOutcome: string | null;
  rlReteachNote: string | null;
  studentId: string;
  studentName: string;
  studentClass: string | null;
  instructorId: string | null;
  sessionDay: string;
  isPreview: boolean;
  status: CoTeacherSessionStatus;
  studentMessageCount: number;
  dailyLimitSnapshot: number | null;
  conductCount: number;
  wellbeingFlagged: boolean;
  wellbeingNote: string | null;
  classification: CoTeacherClassification | null;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  creditsCharged: number;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CoTeacherSessionDetailView extends CoTeacherSessionSummaryView {
  task: CoTeacherTaskView | null;
  rlQuestion: CoTeacherPaperQuestionPublicView | null;
  rlPaperId?: string | null;
  rlPaperHasAudio?: boolean;
  rlAudioCues?: CoTeacherAudioCueGroup[];
  rlAudioNote?: string | null;
  rlInitialAnswer: string | null;
  rlInitialMark: string | null;
  rlTargetWord: string | null;
  rlStudentNote: string | null;
  messages: CoTeacherMessageView[];
  studentSummary: string | null;
  teacherReportRaw?: string | null;
  teacherReportParsed?: CoTeacherTeacherReportParsed | null;
  canSendMessage: boolean;
  remainingMessages: number | null;
  resumed: boolean;
}

export interface CoTeacherTranscribeResult {
  pageType: 'HANDWRITING_ONLY' | 'MIXED_PAGE' | 'TYPED_ONLY' | 'FAKE_HANDWRITING';
  markedText: string;
  cleanText: string;
  doubtCount: number;
  rejectedReason: string | null;
}

export interface CoTeacherExtractView {
  id: string;
  externalKey: string;
  source: string;
  topics: string[];
  text: string;
  isActive: boolean;
  createdAt: string;
}

export interface CoTeacherAllPromptDefaultsView {
  writingCore: string;
  writingModules: Record<CoTeacherExerciseType, string>;
  writingTranscription: string;
  writingClosing: string;
  rlSystemPrompt: string;
  rlSummaryPrompt: string;
}
