import { z } from 'zod';

/**
 * Credits, Billing Configuration, Token Metrics & Anti-Cheat Integrity Contracts.
 */

export const CreditTransactionTypeSchema = z.enum([
  'WELCOME_BONUS',
  'TOP_UP',
  'DEDUCTION',
  'ADJUSTMENT',
  'REFUND'
]);
export type CreditTransactionType = z.infer<typeof CreditTransactionTypeSchema>;

export const IntegrityEventTypeSchema = z.enum([
  'tab_switch',
  'window_blur',
  'paste_blocked',
  'copy_blocked',
  'cut_blocked',
  'right_click_blocked'
]);
export type IntegrityEventType = z.infer<typeof IntegrityEventTypeSchema>;

export const IntegrityEventSchema = z.object({
  type: IntegrityEventTypeSchema,
  timestamp: z.string(),
  detail: z.string().max(200).optional()
});
export type IntegrityEvent = z.infer<typeof IntegrityEventSchema>;

export const IntegrityLogSchema = z.object({
  enabled: z.boolean(),
  tabSwitchCount: z.number().int().nonnegative().default(0),
  windowBlurCount: z.number().int().nonnegative().default(0),
  pasteBlockedCount: z.number().int().nonnegative().default(0),
  copyBlockedCount: z.number().int().nonnegative().default(0),
  rightClickBlockedCount: z.number().int().nonnegative().default(0),
  totalViolations: z.number().int().nonnegative().default(0),
  events: z.array(IntegrityEventSchema).max(100).default([])
});
export type IntegrityLog = z.infer<typeof IntegrityLogSchema>;

export const InstructorModelModeSchema = z.enum(['OPEN_CATALOG', 'CURATED_ONLY']);
export type InstructorModelMode = z.infer<typeof InstructorModelModeSchema>;

export const UpdateBillingConfigSchema = z.object({
  tokensPerCredit: z.number().int().min(100).max(100000).optional(),
  welcomeBonusCredits: z.number().int().min(0).max(10000).optional(),
  lowCreditThreshold: z.number().int().min(0).max(1000).optional(),
  enforceCredits: z.boolean().optional(),
  creditUsdValue: z.number().min(0.0001).max(1).optional(),
  markupPercent: z.number().min(0).max(500).optional(),
  instructorModelMode: InstructorModelModeSchema.optional(),
  instructorMaxPricePerMillion: z.number().min(0.01).max(1000).nullable().optional()
});
export type UpdateBillingConfig = z.infer<typeof UpdateBillingConfigSchema>;

export const AdminAdjustCreditsSchema = z.object({
  amount: z.number().int().refine((n) => n !== 0, 'Amount must be non-zero.'),
  type: z.enum(['TOP_UP', 'ADJUSTMENT', 'REFUND']).default('TOP_UP'),
  note: z.string().trim().min(2).max(300)
});
export type AdminAdjustCredits = z.infer<typeof AdminAdjustCreditsSchema>;

export interface PlatformBillingConfigView {
  tokensPerCredit: number;
  welcomeBonusCredits: number;
  lowCreditThreshold: number;
  enforceCredits: boolean;
  creditUsdValue: number;
  markupPercent: number;
  instructorModelMode: InstructorModelMode;
  instructorMaxPricePerMillion: number | null;
  metricsResetAt?: string | null;
  updatedAt: string | null;
}

export const ResetFinanceCountersModeSchema = z.enum([
  'counters_only',
  'restore_history',
  'purge_test_data'
]);
export type ResetFinanceCountersMode = z.infer<typeof ResetFinanceCountersModeSchema>;

export const ResetFinanceCountersSchema = z.object({
  mode: ResetFinanceCountersModeSchema.default('counters_only'),
  resetUserBalances: z.boolean().default(false),
  confirmText: z.string().optional(),
  dryRun: z.boolean().default(false)
});
export type ResetFinanceCountersInput = z.infer<typeof ResetFinanceCountersSchema>;

export interface FinanceResetCounts {
  creditTransactions: number;
  submissions: number;
  evaluationReports: number;
  paperAssets: number;
  interactiveStates: number;
  coTeacherSessions: number;
  coTeacherMessages: number;
  notifications: number;
  usersWithNonZeroBalance: number;
}

export interface FinanceResetResponse {
  dryRun: boolean;
  mode: ResetFinanceCountersMode;
  metricsResetAt: string | null;
  counts: FinanceResetCounts;
  balancesResetCount: number;
}

export interface CreditTransactionView {
  id: string;
  userId: string;
  actorUserId: string | null;
  submissionId: string | null;
  type: CreditTransactionType;
  amount: number;
  balanceAfter: number;
  tokensUsed: number | null;
  provider: string | null;
  model: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  estimatedCostUsd: number | null;
  operation: string | null;
  note: string | null;
  createdAt: string;
}

export interface MyCreditsPayload {
  creditBalance: number;
  lowCreditThreshold: number;
  isLowCredit: boolean;
  enforceCredits: boolean;
  sponsorStudentCredits: boolean;
  transactions: CreditTransactionView[];
}

export interface TokenMetricsAvailableModel {
  key: string;
  provider: string;
  model: string;
  evaluations: number;
}

export type MetricsOperationKey =
  | 'evaluation'
  | 'ocr'
  | 'ai_detection'
  | 'self_study_integrity';

export interface OperationMetricsRow {
  operation: MetricsOperationKey;
  label: string;
  billingLabel: string;
  runs: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  creditsDeducted: number;
  billedValueUsd: number;
  netProfitUsd: number;
  marginPercent: number;
}

export interface UserConsumptionMetricsRow {
  userId: string;
  name: string;
  email: string | null;
  role: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN';
  creditBalance: number;
  totalRuns: number;
  evaluationRuns: number;
  ocrRuns: number;
  integrityRuns: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  evaluationCredits: number;
  ocrCredits: number;
  integrityCredits: number;
  totalCreditsDeducted: number;
  estimatedCostUsd: number;
  billedValueUsd: number;
  netProfitUsd: number;
  marginPercent: number;
}

export interface RoleFinancialSummary {
  activeUsers: number;
  totalRuns: number;
  totalTokens: number;
  estimatedCostUsd: number;
  creditsDeducted: number;
  billedValueUsd: number;
  netProfitUsd: number;
  marginPercent: number;
}

export interface TokenMetricsResponse {
  periodDays: number;
  modelFilter: string | null;
  metricsResetAt?: string | null;
  availableModels: TokenMetricsAvailableModel[];
  summary: {
    totalEvaluations: number;
    totalOperations: number;
    totalOcrRuns: number;
    totalIntegrityRuns: number;
    totalSelfStudyIntegrityRuns: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
    totalTokens: number;
    avgLatencyMs: number;
    totalCreditsDeducted: number;
    totalStudentCreditsDeducted: number;
    totalInstructorCreditsDeducted: number;
    totalEstimatedCostUsd: number;
    selfStudyAbsorbedCostUsd: number;
    selfStudyAbsorbedTokens: number;
    totalBilledValueUsd: number;
    estimatedNetProfitUsd: number;
    estimatedMarginPercent: number;
    creditUsdValue: number;
    markupPercent: number;
    vatReferencePercent: number;
  };
  byOperation: OperationMetricsRow[];
  byRole: {
    student: RoleFinancialSummary;
    instructor: RoleFinancialSummary;
  };
  byUser: UserConsumptionMetricsRow[];
  byProviderModel: Array<{
    provider: string;
    model: string;
    evaluations: number;
    totalTokens: number;
    promptTokens: number;
    completionTokens: number;
    avgLatencyMs: number;
    estimatedCostUsd: number;
    creditsDeducted: number;
    billedValueUsd: number;
    netProfitUsd: number;
    inputPricePerMillion: number | null;
    outputPricePerMillion: number | null;
  }>;
  byExercise: Array<{
    exerciseCode: string;
    exerciseTitle: string;
    evaluations: number;
    totalTokens: number;
    estimatedCostUsd: number;
  }>;
  daily: Array<{
    date: string;
    evaluations: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    creditsDeducted: number;
    estimatedCostUsd: number;
    billedValueUsd: number;
    netProfitUsd: number;
  }>;
}
