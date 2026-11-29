import { z } from 'zod';

/**
 * Milestone 2: Background AI Content Detector & Integrity Screening Contracts.
 */

export const SOW_AI_DETECTION_DISCLAIMER =
  'Indicative educator-assistance screening tool only. Probabilistic AI-detection scores reflect statistical patterns—including natural variations in ESL student writing—and should not be construed as infallible forensic or legal proof of academic misconduct.';

export const AiDetectionStatusSchema = z.enum([
  'PENDING',
  'PROCESSING',
  'COMPLETED',
  'FAILED',
  'SKIPPED'
]);
export type AiDetectionStatus = z.infer<typeof AiDetectionStatusSchema>;

export const AiDetectionVerdictSchema = z.enum([
  'LIKELY_HUMAN',
  'MIXED_SIGNALS',
  'FLAGGED_AI_ASSISTED',
  'INSUFFICIENT_TEXT'
]);
export type AiDetectionVerdict = z.infer<typeof AiDetectionVerdictSchema>;

export const AiDetectionSignalTypeSchema = z.enum([
  'stylometric',
  'burstiness',
  'perplexity',
  'mixed'
]);
export type AiDetectionSignalType = z.infer<typeof AiDetectionSignalTypeSchema>;

export const AiDetectionFlaggedSectionSchema = z.object({
  excerpt: z.string().min(1).max(600),
  probability: z.number().int().min(0).max(100),
  signalType: AiDetectionSignalTypeSchema,
  reason: z.string().min(1).max(400)
});
export type AiDetectionFlaggedSection = z.infer<typeof AiDetectionFlaggedSectionSchema>;

export const AiDetectionLocalMetricsSchema = z.object({
  wordCount: z.number().int().nonnegative(),
  sentenceCount: z.number().int().nonnegative(),
  paragraphCount: z.number().int().nonnegative(),
  avgSentenceLength: z.number().nonnegative(),
  sentenceLengthStdDev: z.number().nonnegative(),
  burstinessIndex: z.number().nonnegative(),
  lexicalDiversity: z.number().min(0).max(1),
  avgWordLength: z.number().nonnegative(),
  transitionPhraseHits: z.number().int().nonnegative()
});
export type AiDetectionLocalMetrics = z.infer<typeof AiDetectionLocalMetricsSchema>;

export const AiDetectionResultSchema = z.object({
  verdict: AiDetectionVerdictSchema,
  confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  overallProbability: z.number().int().min(0).max(100),
  stylometricScore: z.number().int().min(0).max(100),
  burstinessScore: z.number().int().min(0).max(100),
  perplexityScore: z.number().int().min(0).max(100),
  localMetrics: AiDetectionLocalMetricsSchema,
  summary: z.string(),
  flaggedSections: z.array(AiDetectionFlaggedSectionSchema).max(6).default([]),
  disclaimer: z.string(),
  errorMessage: z.string().optional()
});
export type AiDetectionResult = z.infer<typeof AiDetectionResultSchema>;

export const AiDetectionReportViewSchema = z.object({
  status: AiDetectionStatusSchema,
  score: z.number().int().min(0).max(100).nullable(),
  flagged: z.boolean(),
  threshold: z.number().int().min(40).max(90).nullable(),
  includeInInstructorPdf: z.boolean().optional(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  tokens: z.number().int().nullable(),
  latencyMs: z.number().int().nullable(),
  detectedAt: z.string().nullable(),
  result: AiDetectionResultSchema.nullable()
});
export type AiDetectionReportView = z.infer<typeof AiDetectionReportViewSchema>;
