import { z } from 'zod';
import { AiProviderIdSchema } from './settings.schema.js';
import { ExerciseSkillSchema } from './template.schema.js';

export const MAX_ASSISTANT_USER_INPUT_CHARS = 4000;
export const MAX_ASSISTANT_HISTORY_MESSAGE_CHARS = 12000;

export const AssistantChatRoleSchema = z.enum(['user', 'assistant']);
export type AssistantChatRole = z.infer<typeof AssistantChatRoleSchema>;

export const AssistantChatMessageSchema = z.object({
  role: AssistantChatRoleSchema,
  content: z.string().trim().min(1).max(MAX_ASSISTANT_HISTORY_MESSAGE_CHARS)
});
export type AssistantChatMessage = z.infer<typeof AssistantChatMessageSchema>;

export const AssistantProfileSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/, 'Use lowercase letters, numbers, hyphens, or underscores.');

export const AssistantChatRequestSchema = z
  .object({
    profileSlug: AssistantProfileSlugSchema.optional(),
    messages: z.array(AssistantChatMessageSchema).min(1).max(30)
  })
  .superRefine((data, ctx) => {
    const last = data.messages[data.messages.length - 1];
    if (!last || last.role !== 'user') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['messages'],
        message: 'The latest message must be from the user.'
      });
      return;
    }
    if (last.content.length > MAX_ASSISTANT_USER_INPUT_CHARS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['messages', data.messages.length - 1, 'content'],
        message: 'Your message is too long. Please keep each question under 4,000 characters.'
      });
    }
  });
export type AssistantChatRequest = z.infer<typeof AssistantChatRequestSchema>;

// Strictly privacy-safe: never exposes provider, model, tokens, or latency to students/instructors
export const AssistantChatResponseSchema = z.object({
  reply: z.string()
});
export type AssistantChatResponse = z.infer<typeof AssistantChatResponseSchema>;

// Public profile view (never exposes systemPrompt or provider/model overrides)
export const AssistantProfilePublicSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  skill: ExerciseSkillSchema.nullable(),
  title: z.string(),
  subtitle: z.string(),
  scopeNotice: z.string(),
  welcomeMessage: z.string(),
  quickQuestions: z.array(z.string()),
  highlightTags: z.array(z.string()),
  isDefault: z.boolean(),
  sortOrder: z.number().int()
});
export type AssistantProfilePublic = z.infer<typeof AssistantProfilePublicSchema>;

// Admin profile view (includes systemPrompt and optional model routing override)
export const AssistantProfileAdminSchema = AssistantProfilePublicSchema.extend({
  systemPrompt: z.string(),
  providerOverride: AiProviderIdSchema.nullable(),
  modelOverride: z.string().nullable(),
  isEnabled: z.boolean(),
  knowledgeCount: z.number().int().min(0).optional(),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type AssistantProfileAdmin = z.infer<typeof AssistantProfileAdminSchema>;

export const CreateAssistantProfileSchema = z.object({
  slug: AssistantProfileSlugSchema,
  name: z.string().trim().min(2).max(60),
  skill: ExerciseSkillSchema.nullable().optional(),
  title: z.string().trim().min(2).max(120),
  subtitle: z.string().trim().min(2).max(500),
  scopeNotice: z.string().trim().max(400).default(''),
  welcomeMessage: z.string().trim().min(2).max(1500),
  systemPrompt: z.string().trim().min(20).max(500000),
  quickQuestions: z.array(z.string().trim().min(2).max(160)).max(8).default([]),
  highlightTags: z.array(z.string().trim().min(1).max(32)).max(30).default([]),
  providerOverride: AiProviderIdSchema.nullable().optional(),
  modelOverride: z.string().trim().max(120).nullable().optional(),
  isEnabled: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  sortOrder: z.number().int().min(0).max(999).default(10)
});
export type CreateAssistantProfile = z.infer<typeof CreateAssistantProfileSchema>;

export const UpdateAssistantProfileSchema = CreateAssistantProfileSchema.partial();
export type UpdateAssistantProfile = z.infer<typeof UpdateAssistantProfileSchema>;

export const AssistantPublicConfigSchema = z.object({
  isEnabled: z.boolean(),
  title: z.string(),
  subtitle: z.string(),
  scopeNotice: z.string(),
  welcomeMessage: z.string(),
  quickQuestions: z.array(z.string()),
  maxHistoryMessages: z.number().int().min(4).max(30),
  profiles: z.array(AssistantProfilePublicSchema)
});
export type AssistantPublicConfig = z.infer<typeof AssistantPublicConfigSchema>;

export const AssistantAdminConfigSchema = z.object({
  isEnabled: z.boolean(),
  title: z.string(),
  subtitle: z.string(),
  scopeNotice: z.string(),
  welcomeMessage: z.string(),
  systemPrompt: z.string(),
  quickQuestions: z.array(z.string()),
  maxHistoryMessages: z.number().int().min(4).max(30),
  updatedAt: z.string().nullable()
});
export type AssistantAdminConfig = z.infer<typeof AssistantAdminConfigSchema>;

export const UpdateAssistantConfigSchema = z.object({
  isEnabled: z.boolean().optional(),
  title: z.string().trim().min(2).max(120).optional(),
  subtitle: z.string().trim().min(2).max(500).optional(),
  scopeNotice: z.string().trim().max(400).optional(),
  welcomeMessage: z.string().trim().min(2).max(1500).optional(),
  systemPrompt: z.string().trim().min(20).max(500000).optional(),
  quickQuestions: z.array(z.string().trim().min(2).max(160)).max(8).optional(),
  maxHistoryMessages: z.number().int().min(4).max(30).optional()
});
export type UpdateAssistantConfig = z.infer<typeof UpdateAssistantConfigSchema>;

export const AssistantKnowledgeCategorySchema = z.enum([
  'reading_session',
  'listening_session',
  'inference_bank',
  'writing_grammar',
  'writing_technique',
  'writing_exam_bank',
  'writing_vocab',
  'custom'
]);
export type AssistantKnowledgeCategory = z.infer<typeof AssistantKnowledgeCategorySchema>;

export const AssistantKnowledgeEntrySchema = z.object({
  id: z.string(),
  profileId: z.string(),
  category: AssistantKnowledgeCategorySchema,
  code: z.string(),
  title: z.string(),
  keywords: z.array(z.string()),
  content: z.string(),
  isEnabled: z.boolean(),
  sortOrder: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type AssistantKnowledgeEntry = z.infer<typeof AssistantKnowledgeEntrySchema>;

export const CreateAssistantKnowledgeEntrySchema = z.object({
  category: AssistantKnowledgeCategorySchema.default('custom'),
  code: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, 'Use letters, numbers, hyphens, or underscores.'),
  title: z.string().trim().min(2).max(160),
  keywords: z.array(z.string().trim().min(1).max(120)).max(200).default([]),
  content: z.string().trim().min(10).max(100000),
  isEnabled: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(9999).default(100)
});
export type CreateAssistantKnowledgeEntry = z.infer<typeof CreateAssistantKnowledgeEntrySchema>;

export const UpdateAssistantKnowledgeEntrySchema = CreateAssistantKnowledgeEntrySchema.partial();
export type UpdateAssistantKnowledgeEntry = z.infer<typeof UpdateAssistantKnowledgeEntrySchema>;
