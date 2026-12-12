import { z } from 'zod';
import { IntegrityLogSchema } from './credits.schema.js';
import { ExerciseSkillSchema } from './template.schema.js';

export const AudioExtractCueSchema = z.object({
  id: z.string().min(1),
  taskLabel: z.string().trim().min(1).max(64).default('Task 1'),
  label: z.string().trim().min(1).max(32),
  startSeconds: z.number().min(0),
  endSeconds: z.number().min(0).optional()
});
export type AudioExtractCue = z.infer<typeof AudioExtractCueSchema>;

export const ListeningAudioPlayerPropsSchema = z.object({
  title: z.string().trim().max(160).default('Listening Recording'),
  note: z.string().trim().max(500).default('Press an extract number to jump directly to that recording section.'),
  audioAssetId: z.string().trim().nullable().optional(),
  audioUrl: z.string().trim().nullable().optional(),
  cues: z.array(AudioExtractCueSchema).default([])
});
export type ListeningAudioPlayerProps = z.infer<typeof ListeningAudioPlayerPropsSchema>;

export const ComprehensionQuestionTypeSchema = z.enum(['mcq', 'pick', 'written', 'explain']);
export type ComprehensionQuestionType = z.infer<typeof ComprehensionQuestionTypeSchema>;

export const ComprehensionOptionSchema = z.object({
  label: z.string().min(1).max(8),
  text: z.string().min(1)
});
export type ComprehensionOption = z.infer<typeof ComprehensionOptionSchema>;

export const ComprehensionParagraphSchema = z.object({
  number: z.string().nullable(),
  html: z.string()
});
export type ComprehensionParagraph = z.infer<typeof ComprehensionParagraphSchema>;

export const ComprehensionQuestionSchema = z.object({
  id: z.string().min(1),
  num: z.string().min(1),
  type: ComprehensionQuestionTypeSchema,
  marks: z.number().int().min(1).max(30),
  stem: z.string().min(1),
  // MCQ / Pick fields
  options: z.array(ComprehensionOptionSchema).optional(),
  answer: z.union([z.string(), z.array(z.string())]).optional(),
  need: z.number().int().min(1).max(10).optional(),
  why: z.record(z.string()).optional(),
  reveal: z.string().optional(),
  // Written / Explain fields
  boxes: z.array(z.string()).optional(),
  boxLabels: z.array(z.string()).optional(),
  boxPre: z.array(z.string()).optional(),
  perLine: z.boolean().optional(),
  ms: z.array(z.string()).optional(),
  msText: z.string().optional(),
  teacherMs: z.string().optional(),
  guide: z.string().optional(),
  ideas: z.array(z.string()).optional(),
  model: z.string().optional(),
  hl: z.string().optional(),
  leakBan: z.string().optional()
});
export type ComprehensionQuestion = z.infer<typeof ComprehensionQuestionSchema>;

export const ComprehensionPartSchema = z.object({
  id: z.string().min(1),
  intro: z.string().optional(),
  header: z.string().optional(),
  footer: z.string().optional(),
  instruction: z.string().optional(),
  paras: z.array(ComprehensionParagraphSchema).default([]),
  questions: z.array(ComprehensionQuestionSchema).default([])
});
export type ComprehensionPart = z.infer<typeof ComprehensionPartSchema>;

export const ComprehensionSectionPropsSchema = z.object({
  sectionNumber: z.number().int().min(1).default(1),
  title: z.string().trim().min(1).max(80).default('Text 1'),
  name: z.string().trim().min(1).max(200).default('Reading Passage'),
  lead: z.string().optional(),
  hideTranscriptUntilMarked: z.boolean().default(false),
  transcriptHidden: z.boolean().optional(),
  parts: z.array(ComprehensionPartSchema).default([])
});
export type ComprehensionSectionProps = z.infer<typeof ComprehensionSectionPropsSchema>;

export const InteractiveBoxStateSchema = z.object({
  id: z.string(),
  answer: z.string(),
  mark: z.number().int().min(0),
  tryMark: z.number().int().min(0).optional(),
  point: z.number().int().min(0).optional(),
  points: z.array(z.number().int()).optional(),
  ideas: z.array(z.number().int()).optional(),
  feedback: z.string().default(''),
  kept: z.boolean().optional(),
  unmarked: z.boolean().optional()
});
export type InteractiveBoxState = z.infer<typeof InteractiveBoxStateSchema>;

export const InteractiveAttemptEntrySchema = z.object({
  label: z.string(),
  answer: z.string(),
  mark: z.number().int().min(0),
  feedback: z.string()
});
export type InteractiveAttemptEntry = z.infer<typeof InteractiveAttemptEntrySchema>;

export const InteractiveQuestionStatusSchema = z.enum([
  'full',
  'open',
  'corrected',
  'shown',
  'revealed'
]);
export type InteractiveQuestionStatus = z.infer<typeof InteractiveQuestionStatusSchema>;

export const InteractiveQuestionStateSchema = z.object({
  questionId: z.string(),
  num: z.string(),
  type: ComprehensionQuestionTypeSchema,
  marks: z.number().int().min(1),
  sectionNumber: z.number().int().min(1),
  status: InteractiveQuestionStatusSchema,
  firstEarned: z.number().int().min(0),
  earnedNow: z.number().int().min(0),
  tries: z.number().int().min(0),
  maxTries: z.number().int().min(0),
  history: z.array(z.string()).default([]),
  boxes: z.array(InteractiveBoxStateSchema).default([]),
  attempts: z.array(InteractiveAttemptEntrySchema).default([]),
  why: z.array(z.string()).optional(),
  reveal: z.string().optional(),
  correctAnswer: z.union([z.string(), z.array(z.string())]).optional(),
  msText: z.string().optional(),
  modelAnswer: z.string().optional()
});
export type InteractiveQuestionState = z.infer<typeof InteractiveQuestionStateSchema>;

export const InteractiveSectionScoreSchema = z.object({
  title: z.string(),
  earned: z.number().int().min(0),
  max: z.number().int().min(0)
});
export type InteractiveSectionScore = z.infer<typeof InteractiveSectionScoreSchema>;

export const SubmitInteractiveRequestSchema = z.object({
  answers: z
    .record(
      z.string().max(120),
      z.union([z.string().max(2000), z.array(z.string().max(2000)).max(20)])
    )
    .refine((obj) => Object.keys(obj).length <= 100, {
      message: 'Too many answer entries submitted (maximum 100).'
    }),
  instructorId: z.string().min(1).nullable().optional(),
  integrityLog: IntegrityLogSchema.optional(),
  isPreview: z.boolean().optional()
});
export type SubmitInteractiveRequest = z.infer<typeof SubmitInteractiveRequestSchema>;

export const RetryInteractiveRequestSchema = z.object({
  submissionId: z.string().min(1).max(128),
  questionId: z.string().min(1).max(128),
  answer: z.string().max(2000)
});
export type RetryInteractiveRequest = z.infer<typeof RetryInteractiveRequestSchema>;

export const FinishInteractiveRequestSchema = z.object({
  submissionId: z.string().min(1)
});
export type FinishInteractiveRequest = z.infer<typeof FinishInteractiveRequestSchema>;

export const InteractiveAttemptResponseSchema = z.object({
  submissionId: z.string(),
  reportId: z.string().nullable(),
  stage: z.enum(['correcting', 'finished']),
  skill: ExerciseSkillSchema,
  examMark: z.number().int().min(0),
  totalMarks: z.number().int().min(1),
  percentage: z.number().min(0).max(100),
  sectionScores: z.record(InteractiveSectionScoreSchema),
  questions: z.record(InteractiveQuestionStateSchema),
  unlockedTranscripts: z
    .record(z.record(z.array(ComprehensionParagraphSchema)))
    .optional(),
  correctedCount: z.number().int().min(0),
  inferenceNeededCount: z.number().int().min(0),
  openInferenceCount: z.number().int().min(0)
});
export type InteractiveAttemptResponse = z.infer<typeof InteractiveAttemptResponseSchema>;

export const InteractivePersistedReportSchema = z.object({
  skill: ExerciseSkillSchema,
  stage: z.enum(['correcting', 'finished']),
  examMark: z.number().int().min(0),
  totalMarks: z.number().int().min(1),
  percentage: z.number().min(0).max(100),
  sectionScores: z.record(InteractiveSectionScoreSchema),
  questions: z.record(InteractiveQuestionStateSchema),
  correctedCount: z.number().int().min(0),
  inferenceNeededCount: z.number().int().min(0),
  openInferenceCount: z.number().int().min(0),
  sections: z.array(ComprehensionSectionPropsSchema).default([])
});
export type InteractivePersistedReport = z.infer<typeof InteractivePersistedReportSchema>;
