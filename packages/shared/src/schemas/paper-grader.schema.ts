import { z } from 'zod';
import { ErrorItemSchema } from './marking-report.schema.js';

export const UniversalPromptSlotRoleSchema = z.enum(['rubric', 'protocol', 'ocr', 'custom']);
export type UniversalPromptSlotRole = z.infer<typeof UniversalPromptSlotRoleSchema>;

export const UniversalPromptSlotSchema = z.object({
  key: z.string().min(1).max(64),
  label: z.string().min(1).max(120),
  role: UniversalPromptSlotRoleSchema.default('custom'),
  content: z.string().default('')
});
export type UniversalPromptSlot = z.infer<typeof UniversalPromptSlotSchema>;

export const UniversalPaperSkillSchema = z.enum(['WRITING', 'READING', 'LISTENING']);
export type UniversalPaperSkill = z.infer<typeof UniversalPaperSkillSchema>;

export const UniversalPromptExerciseViewSchema = z.object({
  id: z.string(),
  skill: UniversalPaperSkillSchema,
  code: z.string(),
  title: z.string(),
  subtitle: z.string().nullable().optional(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
  totalMarks: z.number().int().positive(),
  contentMax: z.number().int().nonnegative().nullable().optional(),
  languageMax: z.number().int().nonnegative().nullable().optional(),
  questionRange: z.string().nullable().optional(),
  attachPdfToEvaluator: z.boolean(),
  prompts: z.array(UniversalPromptSlotSchema),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export type UniversalPromptExerciseView = z.infer<typeof UniversalPromptExerciseViewSchema>;

export const UpsertUniversalPromptExerciseSchema = z.object({
  skill: UniversalPaperSkillSchema,
  code: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Code must use letters, digits, dashes, or underscores.'),
  title: z.string().trim().min(1).max(160),
  subtitle: z.string().trim().max(240).nullable().optional(),
  sortOrder: z.number().int().min(0).max(999).default(1),
  isActive: z.boolean().default(true),
  totalMarks: z.number().int().min(1).max(200),
  contentMax: z.number().int().min(0).max(200).nullable().optional(),
  languageMax: z.number().int().min(0).max(200).nullable().optional(),
  questionRange: z.string().trim().max(64).nullable().optional(),
  attachPdfToEvaluator: z.boolean().default(false),
  prompts: z.array(UniversalPromptSlotSchema).min(1)
}).superRefine((data, ctx) => {
  if (
    typeof data.contentMax === 'number' &&
    typeof data.languageMax === 'number' &&
    data.contentMax + data.languageMax > data.totalMarks
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['totalMarks'],
      message: 'contentMax + languageMax cannot exceed totalMarks.'
    });
  }
});
export type UpsertUniversalPromptExercise = z.infer<typeof UpsertUniversalPromptExerciseSchema>;

export const ReadingMarkSchemeQuestionSchema = z.object({
  qNum: z.string().min(1),
  marks: z.number().int().min(1).max(50),
  topic: z.string().default('Reading Comprehension'),
  questionType: z.enum(['mcq', 'multi_mcq', 'short_answer', 'vocabulary', 'inference', 'list']).default('short_answer'),
  acceptedAnswers: z.array(z.string()).default([]),
  markingGuidance: z.string().default('')
});
export type ReadingMarkSchemeQuestion = z.infer<typeof ReadingMarkSchemeQuestionSchema>;

export const ReadingMarkSchemeSectionSchema = z.object({
  exerciseCode: z.string().min(1),
  title: z.string().default(''),
  textTitle: z.string().default(''),
  maxMarks: z.number().int().min(1).max(200),
  questions: z.array(ReadingMarkSchemeQuestionSchema).default([])
});
export type ReadingMarkSchemeSection = z.infer<typeof ReadingMarkSchemeSectionSchema>;

export const ReadingMarkSchemeViewSchema = z.object({
  id: z.string(),
  ownerId: z.string().nullable().optional(),
  ownerName: z.string().nullable().optional(),
  title: z.string(),
  paperCode: z.string(),
  examSession: z.string().nullable().optional(),
  totalMarks: z.number().int().positive(),
  isActive: z.boolean(),
  sortOrder: z.number().int().default(0),
  sections: z.array(ReadingMarkSchemeSectionSchema),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export type ReadingMarkSchemeView = z.infer<typeof ReadingMarkSchemeViewSchema>;

export const ReorderMarkSchemesSchema = z.object({
  orderedIds: z.array(z.string().min(1)).min(1).max(500)
});
export type ReorderMarkSchemes = z.infer<typeof ReorderMarkSchemesSchema>;

export const UpsertReadingMarkSchemeSchema = z.object({
  title: z.string().trim().min(1).max(200),
  paperCode: z.string().trim().min(1).max(80),
  examSession: z.string().trim().max(80).nullable().optional(),
  totalMarks: z.number().int().min(1).max(200).default(60),
  isActive: z.boolean().default(true),
  sections: z.array(ReadingMarkSchemeSectionSchema).min(1)
});
export type UpsertReadingMarkScheme = z.infer<typeof UpsertReadingMarkSchemeSchema>;

export const PaperQuestionResultSchema = z.object({
  qNum: z.string(),
  exerciseCode: z.string(),
  pageNumber: z.number().int().min(1).default(1),
  yPercent: z.number().min(0).max(100).optional(),
  topic: z.string(),
  awardedMarks: z.number().int().min(0),
  maxMarks: z.number().int().min(1),
  contentMarks: z.number().int().min(0).optional(),
  contentMax: z.number().int().min(0).optional(),
  languageMarks: z.number().int().min(0).optional(),
  languageMax: z.number().int().min(0).optional(),
  levelContent: z.string().optional(),
  levelLanguage: z.string().optional(),
  studentAnswer: z.string().default(''),
  correctAnswer: z.string().optional(),
  earnedPoints: z.array(z.string()).default([]),
  missedPoints: z.array(z.string()).default([]),
  examinerNote: z.string().default(''),
  revisionTip: z.string().optional(),
  errors: z.array(ErrorItemSchema).optional(),
  contentFeedback: z.array(z.string()).optional(),
  correctedVersion: z.string().optional()
});
export type PaperQuestionResult = z.infer<typeof PaperQuestionResultSchema>;

export const PaperRevisionFocusItemSchema = z.object({
  topic: z.string(),
  questionRef: z.string(),
  marksLost: z.number().int().min(1),
  advice: z.string()
});
export type PaperRevisionFocusItem = z.infer<typeof PaperRevisionFocusItemSchema>;

export const UniversalPaperGradingResultSchema = z.object({
  version: z.literal(1).default(1),
  skill: UniversalPaperSkillSchema,
  selectedExerciseCodes: z.array(z.string()),
  detectedPaperCode: z.string().nullable().optional(),
  markSchemeId: z.string().nullable().optional(),
  markSchemeTitle: z.string().nullable().optional(),
  paperMismatchWarning: z.string().nullable().optional(),
  coverPageNumber: z.number().int().min(1).nullable().optional(),
  includedPageNumbers: z.array(z.number().int().min(1)).default([]),
  totalAwarded: z.number().int().min(0),
  totalMax: z.number().int().min(1),
  percentage: z.number().min(0).max(100),
  performanceBand: z.string(),
  overallSummary: z.array(z.string()).default([]),
  revisionFocus: z.array(PaperRevisionFocusItemSchema).default([]),
  questions: z.array(PaperQuestionResultSchema).default([]),
  pageMarks: z
    .record(
      z.string(),
      z.object({
        awarded: z.number().int().min(0),
        max: z.number().int().min(0)
      })
    )
    .default({})
});
export type UniversalPaperGradingResult = z.infer<typeof UniversalPaperGradingResultSchema>;

export const PaperGraderHiddenReasonSchema = z.enum(['ADMIN_HIDDEN', 'INSTRUCTOR_HIDDEN']);
export type PaperGraderHiddenReason = z.infer<typeof PaperGraderHiddenReasonSchema>;

export const PaperGraderAssignedInstructorSchema = z.object({
  instructorId: z.string(),
  instructorName: z.string().nullable(),
  note: z.string().nullable().optional()
});
export type PaperGraderAssignedInstructor = z.infer<typeof PaperGraderAssignedInstructorSchema>;

export const PaperGraderSkillVisibilitySchema = z.object({
  skill: UniversalPaperSkillSchema,
  globalVisible: z.boolean(),
  effectiveVisible: z.boolean(),
  hiddenReason: PaperGraderHiddenReasonSchema.nullable(),
  instructorHidden: z.boolean().optional(),
  assignedStudentCount: z.number().int().nonnegative().optional(),
  assignedByInstructors: z.array(PaperGraderAssignedInstructorSchema).optional(),
  hiddenByInstructorIds: z.array(z.string()).optional()
});
export type PaperGraderSkillVisibility = z.infer<typeof PaperGraderSkillVisibilitySchema>;

export const PaperGraderVisibilitySummarySchema = z.object({
  skills: z.array(PaperGraderSkillVisibilitySchema)
});
export type PaperGraderVisibilitySummary = z.infer<typeof PaperGraderVisibilitySummarySchema>;

export const UpdatePaperGraderGlobalVisibilitySchema = z.object({
  isVisible: z.boolean()
});
export type UpdatePaperGraderGlobalVisibility = z.infer<typeof UpdatePaperGraderGlobalVisibilitySchema>;

export const UpdateInstructorPaperGraderSettingsSchema = z.object({
  isVisible: z.boolean(),
  integrityEnabled: z.boolean().optional(),
  assignedStudentIds: z.array(z.string().min(1)).max(500).optional(),
  note: z.string().trim().max(300).nullable().optional()
});
export type UpdateInstructorPaperGraderSettings = z.infer<
  typeof UpdateInstructorPaperGraderSettingsSchema
>;

export const CustomMarkSchemeSummarySchema = z.object({
  customMarkSchemeToken: z.string(),
  title: z.string(),
  paperCode: z.string(),
  examSession: z.string().nullable().optional(),
  totalMarks: z.number().int().positive(),
  sectionCount: z.number().int().nonnegative(),
  questionCount: z.number().int().nonnegative()
});
export type CustomMarkSchemeSummary = z.infer<typeof CustomMarkSchemeSummarySchema>;

export const PaperGraderIntegrityItemSchema = z.object({
  skill: UniversalPaperSkillSchema,
  code: z.string(),
  title: z.string(),
  integrityEnabled: z.boolean()
});
export type PaperGraderIntegrityItem = z.infer<typeof PaperGraderIntegrityItemSchema>;

export const PaperGraderIntegrityConfigSchema = z.object({
  globalAiDetectorEnabled: z.boolean(),
  items: z.array(PaperGraderIntegrityItemSchema)
});
export type PaperGraderIntegrityConfig = z.infer<typeof PaperGraderIntegrityConfigSchema>;

export const UpdatePaperGraderIntegritySchema = z.object({
  integrityEnabled: z.boolean()
});
export type UpdatePaperGraderIntegrity = z.infer<typeof UpdatePaperGraderIntegritySchema>;
