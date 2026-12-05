import { z } from 'zod';
import { AiTaskTypeSchema } from './template.schema.js';
import { TelegramGroupChatIdSchema } from './validation.js';

export const AiProviderIdSchema = z.enum(['google', 'openai', 'anthropic', 'openrouter']);

export const UpsertAiProviderConfigSchema = z.object({
  provider: AiProviderIdSchema,
  apiKey: z.string().optional(),
  clearApiKey: z.boolean().optional(),
  baseUrl: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  isDefault: z.boolean().optional(),
  isEnabled: z.boolean().optional(),
  extraConfig: z.record(z.unknown()).nullable().optional()
});

export const AiProviderConfigViewSchema = z.object({
  id: z.string().optional(),
  provider: AiProviderIdSchema,
  hasApiKey: z.boolean(),
  apiKeyMasked: z.string().nullable(),
  baseUrl: z.string().nullable(),
  model: z.string().nullable(),
  isDefault: z.boolean(),
  isEnabled: z.boolean(),
  extraConfig: z.record(z.unknown()).nullable(),
  source: z.enum(['database', 'env', 'none']),
  updatedAt: z.string().datetime().nullable().optional()
});

export const UpsertAiTaskRouteSchema = z.object({
  taskType: AiTaskTypeSchema,
  provider: AiProviderIdSchema,
  model: z.string().min(1),
  fallbackProvider: AiProviderIdSchema.nullable().optional(),
  fallbackModel: z.string().nullable().optional(),
  fallbackEnabled: z.boolean().optional(),
  maxTokens: z.number().int().positive().nullable().optional(),
  temperature: z.number().min(0).max(2).nullable().optional(),
  reasoningConfig: z.record(z.unknown()).nullable().optional(),
  isActive: z.boolean().optional()
});

export const AiTaskRouteViewSchema = UpsertAiTaskRouteSchema.extend({
  id: z.string().optional(),
  fallbackProvider: AiProviderIdSchema.nullable().optional(),
  fallbackModel: z.string().nullable().optional(),
  fallbackEnabled: z.boolean().default(false),
  fallbackHasApiKey: z.boolean().optional(),
  isActive: z.boolean(),
  source: z.enum(['database', 'env', 'default']),
  updatedAt: z.string().datetime().nullable().optional()
});

export const PlatformIntegrityConfigViewSchema = z.object({
  aiDetectorEnabled: z.boolean(),
  sensitivityThreshold: z.number().int().min(40).max(90),
  minWordCount: z.number().int().min(20).max(300),
  includeInInstructorPdf: z.boolean(),
  alertTeacherOnTelegram: z.boolean(),
  updatedAt: z.string().datetime().nullable().optional()
});

export const UpdateIntegrityConfigSchema = z.object({
  aiDetectorEnabled: z.boolean().optional(),
  sensitivityThreshold: z.number().int().min(40).max(90).optional(),
  minWordCount: z.number().int().min(20).max(300).optional(),
  includeInInstructorPdf: z.boolean().optional(),
  alertTeacherOnTelegram: z.boolean().optional()
});

export const UpsertTelegramConfigSchema = z.object({
  botToken: z.string().optional(),
  isEnabled: z.boolean()
});

export const TelegramConfigViewSchema = z.object({
  hasBotToken: z.boolean(),
  botTokenMasked: z.string().nullable(),
  isEnabled: z.boolean(),
  source: z.enum(['database', 'env', 'none']),
  updatedAt: z.string().datetime().nullable().optional()
});

export const CreateTelegramTargetSchema = z.object({
  name: z.string().min(1),
  chatId: TelegramGroupChatIdSchema,
  description: z.string().optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional()
});

export const UpdateTelegramTargetSchema = CreateTelegramTargetSchema.partial();

export const TelegramTargetViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  chatId: z.string(),
  description: z.string().nullable(),
  isDefault: z.boolean(),
  isActive: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

export type AiProviderId = z.infer<typeof AiProviderIdSchema>;
export type UpsertAiProviderConfig = z.infer<typeof UpsertAiProviderConfigSchema>;
export type AiProviderConfigView = z.infer<typeof AiProviderConfigViewSchema>;
export type UpsertAiTaskRoute = z.infer<typeof UpsertAiTaskRouteSchema>;
export type AiTaskRouteView = z.infer<typeof AiTaskRouteViewSchema>;
export type PlatformIntegrityConfigView = z.infer<typeof PlatformIntegrityConfigViewSchema>;
export type UpdateIntegrityConfig = z.infer<typeof UpdateIntegrityConfigSchema>;

export const UpsertModelPricingOverrideSchema = z.object({
  provider: z.string().trim().min(1).max(40).default('openrouter'),
  model: z.string().trim().min(1).max(200),
  displayName: z.string().trim().max(200).nullable().optional(),
  inputPricePerMillion: z.number().min(0).max(5000),
  outputPricePerMillion: z.number().min(0).max(5000),
  allowedForInstructors: z.boolean().optional(),
  isBlocked: z.boolean().optional(),
  notes: z.string().trim().max(500).nullable().optional()
});
export type UpsertModelPricingOverride = z.infer<typeof UpsertModelPricingOverrideSchema>;

export interface ModelPricingOverrideView {
  id: string;
  provider: string;
  model: string;
  displayName: string | null;
  inputPricePerMillion: number;
  outputPricePerMillion: number;
  allowedForInstructors: boolean;
  isBlocked: boolean;
  notes: string | null;
  updatedAt: string;
}

export interface OpenRouterModelInfo {
  id: string;
  name: string;
  contextLength: number | null;
  inputPricePerMillion: number;
  outputPricePerMillion: number;
  supportsVision: boolean;
  supportsPdf: boolean;
  supportsStructuredOutputs: boolean;
  isFree: boolean;
  pricingSource: 'openrouter' | 'override';
  allowedForInstructors: boolean;
  isBlocked: boolean;
  estimatedCreditsPerEval: number;
}

export const UpdateInstructorAiPreferencesSchema = z.object({
  preferredEvalModel: z.string().trim().min(1).max(200).nullable().optional(),
  preferredVisionModel: z.string().trim().min(1).max(200).nullable().optional()
});
export type UpdateInstructorAiPreferences = z.infer<
  typeof UpdateInstructorAiPreferencesSchema
>;

export interface InstructorAiPreferencesView {
  preferredEvalModel: string | null;
  preferredVisionModel: string | null;
  sponsorStudentCredits: boolean;
  creditBalance: number;
  openRouterReady: boolean;
  policy: {
    mode: 'OPEN_CATALOG' | 'CURATED_ONLY';
    maxPricePerMillion: number | null;
    creditUsdValue: number;
    markupPercent: number;
  };
  platformDefaults: {
    evalProvider: string;
    evalModel: string;
    visionProvider: string;
    visionModel: string;
  };
}
export type UpsertTelegramConfig = z.infer<typeof UpsertTelegramConfigSchema>;
export type TelegramConfigView = z.infer<typeof TelegramConfigViewSchema>;
export type CreateTelegramTarget = z.infer<typeof CreateTelegramTargetSchema>;
export type UpdateTelegramTarget = z.infer<typeof UpdateTelegramTargetSchema>;
export type TelegramTargetView = z.infer<typeof TelegramTargetViewSchema>;
