import { z } from 'zod';
import { AiDetectionReportViewSchema } from './integrity.schema.js';
import { MarkingReportSchema } from './marking-report.schema.js';
import { TranscriptionMetaSchema } from './assessment.schema.js';

export const PARTNER_API_SCOPES = [
  'catalog:read',
  'ocr',
  'grade:single',
  'grade:paper',
  'integrity'
] as const;

export const PartnerApiScopeSchema = z.enum(PARTNER_API_SCOPES);
export type PartnerApiScope = z.infer<typeof PartnerApiScopeSchema>;

export const PartnerSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(64)
  .regex(
    /^[a-z0-9-]+$/,
    'Partner slug may only contain lowercase letters, numbers, and hyphens.'
  );

export const PartnerApiKeyViewSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  ownerName: z.string().nullable().optional(),
  ownerEmail: z.string().nullable().optional(),
  ownerRole: z.enum(['STUDENT', 'INSTRUCTOR', 'ADMIN']).optional(),
  name: z.string(),
  partnerSlug: z.string().nullable(),
  keyPrefix: z.string(),
  scopes: z.array(PartnerApiScopeSchema),
  rateLimitPerMin: z.number().int(),
  isActive: z.boolean(),
  expiresAt: z.string().datetime().nullable(),
  lastUsedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export type PartnerApiKeyView = z.infer<typeof PartnerApiKeyViewSchema>;

export const CreatePartnerApiKeySchema = z.object({
  name: z.string().trim().min(2).max(120),
  partnerSlug: PartnerSlugSchema.nullable().optional(),
  scopes: z.array(PartnerApiScopeSchema).min(1).default([...PARTNER_API_SCOPES]),
  rateLimitPerMin: z.number().int().min(1).max(300).default(30),
  expiresAt: z.string().datetime().nullable().optional(),
  ownerId: z.string().trim().min(1).optional()
});
export type CreatePartnerApiKeyInput = z.infer<typeof CreatePartnerApiKeySchema>;

export const UpdatePartnerApiKeySchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  partnerSlug: PartnerSlugSchema.nullable().optional(),
  scopes: z.array(PartnerApiScopeSchema).min(1).optional(),
  rateLimitPerMin: z.number().int().min(1).max(300).optional(),
  isActive: z.boolean().optional(),
  expiresAt: z.string().datetime().nullable().optional()
});
export type UpdatePartnerApiKeyInput = z.infer<typeof UpdatePartnerApiKeySchema>;

export const PartnerApiKeySecretResponseSchema = z.object({
  key: PartnerApiKeyViewSchema,
  apiKey: z.string()
});
export type PartnerApiKeySecretResponse = z.infer<typeof PartnerApiKeySecretResponseSchema>;

export const PartnerGradeSingleRequestSchema = z
  .object({
    exerciseCode: z.string().trim().min(1).max(64),
    studentText: z.string().trim().min(1).max(50_000),
    taskPrompt: z.string().max(10_000).optional().default(''),
    studentFirstName: z.string().trim().max(120).optional(),
    includeIntegrity: z
      .union([z.boolean(), z.enum(['true', 'false'])])
      .optional()
      .transform((val) => val === true || val === 'true')
  });
export type PartnerGradeSingleRequest = z.infer<typeof PartnerGradeSingleRequestSchema>;

export const PartnerCreditsSummarySchema = z.object({
  creditsDeducted: z.number().int().nonnegative(),
  balanceAfter: z.number().int().nonnegative(),
  isLowCredit: z.boolean()
});
export type PartnerCreditsSummary = z.infer<typeof PartnerCreditsSummarySchema>;

export interface PartnerUsageSummary {
  provider: string;
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  latencyMs: number | null;
}

export interface PartnerCatalogPayload {
  exercises: Array<{
    code: string;
    skill: string;
    title: string;
    description: string | null;
    totalMarks: number;
    isOfficial: boolean;
    promptKeys: Array<{ key: string; label: string; taskType: string }>;
  }>;
  paperExercises: Array<{
    skill: string;
    code: string;
    title: string;
    subtitle: string | null;
    totalMarks: number;
    contentMax: number | null;
    languageMax: number | null;
    questionRange: string | null;
  }>;
  markSchemes: Array<{
    id: string;
    title: string;
    paperCode: string;
    examSession: string | null;
    totalMarks: number;
    isOfficial: boolean;
  }>;
}

export interface PartnerOcrResponseData {
  exerciseCode: string;
  promptKey: string;
  mimeType: string;
  text: string;
  transcriptionMeta: z.infer<typeof TranscriptionMetaSchema> | null;
  credits: PartnerCreditsSummary;
  usage?: PartnerUsageSummary;
}

export interface PartnerGradeSingleResponseData {
  exerciseCode: string;
  report: z.infer<typeof MarkingReportSchema>;
  aiDetection?: z.infer<typeof AiDetectionReportViewSchema> | null;
  credits: PartnerCreditsSummary;
  usage?: PartnerUsageSummary;
}
