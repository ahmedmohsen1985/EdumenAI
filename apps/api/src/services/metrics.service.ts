import {
  ResetFinanceCountersSchema,
  type FinanceResetCounts,
  type FinanceResetResponse,
  type MetricsOperationKey,
  type OperationMetricsRow,
  type RoleFinancialSummary,
  type TokenMetricsAvailableModel,
  type TokenMetricsResponse,
  type UserConsumptionMetricsRow
} from '@edumenai/shared';
import { appCache } from '../lib/cache.js';
import { logger } from '../lib/logger.js';
import { prisma, TX_OPTIONS } from '../lib/prisma.js';
import { getBillingConfig } from './credits.service.js';
import { HttpError } from './exercise.service.js';
import { resolveModelPricing, type ResolvedModelPricing } from './openrouter-catalog.service.js';

function roundUsd(value: number): number {
  return Number(value.toFixed(6));
}

function calcMarginPercent(billedUsd: number, costUsd: number): number {
  if (billedUsd <= 0) return 0;
  return Number((((billedUsd - costUsd) / billedUsd) * 100).toFixed(2));
}

type DeductionFamily = 'evaluation' | 'ocr' | 'ai_detection' | 'other';

/**
 * Maps every CreditDeductionOperation onto an analytics family so assistant / co-teacher /
 * preflight / partner operations are never miscounted as "Examiner Evaluation" runs.
 */
function classifyDeductionOperation(operation: string | null | undefined): DeductionFamily {
  switch (operation) {
    case 'ocr':
    case 'co_teacher_ocr':
    case 'partner_api:ocr':
      return 'ocr';
    case 'ai_detection':
    case 'partner_api:ai_detection':
      return 'ai_detection';
    case 'assistant_chat':
    case 'paper_preflight':
    case 'mark_scheme_extract':
    case 'partner_api:paper_preflight':
    case 'co_teacher_turn':
    case 'co_teacher_audio':
    case 'co_teacher_summary':
      return 'other';
    default:
      // 'evaluation', 'partner_api:grade_single', 'partner_api:grade_paper', legacy null
      return 'evaluation';
  }
}

function matchesModelFilter(
  provider: string,
  model: string,
  normalizedFilter: string
): boolean {
  return `${provider}::${model}` === normalizedFilter || model === normalizedFilter;
}

function computeTokenCostUsd(params: {
  storedCostUsd: number | null;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  pricing?: ResolvedModelPricing;
}): number {
  if (params.storedCostUsd !== null && Number.isFinite(params.storedCostUsd)) {
    return params.storedCostUsd;
  }

  const { pricing, promptTokens, completionTokens, totalTokens } = params;
  if (
    pricing &&
    (pricing.inputPricePerMillion !== null || pricing.outputPricePerMillion !== null)
  ) {
    const inPrice = pricing.inputPricePerMillion ?? 0;
    const outPrice = pricing.outputPricePerMillion ?? 0;
    if (promptTokens > 0 || completionTokens > 0) {
      return (promptTokens / 1_000_000) * inPrice + (completionTokens / 1_000_000) * outPrice;
    }
    if (totalTokens > 0) {
      return (
        ((totalTokens * 0.7) / 1_000_000) * inPrice +
        ((totalTokens * 0.3) / 1_000_000) * outPrice
      );
    }
  }
  return 0;
}

export async function getTokenConsumptionMetrics(
  days = 30,
  modelFilter?: string | null
): Promise<TokenMetricsResponse> {
  const periodDays = Math.min(Math.max(Math.trunc(Number.isFinite(days) ? days : 30), 1), 365);
  const normalizedFilter =
    typeof modelFilter === 'string' && modelFilter.trim().length > 0
      ? modelFilter.trim()
      : null;

  return appCache.getOrSet(
    `metrics:tokens:${periodDays}:${
      normalizedFilter ? encodeURIComponent(normalizedFilter.slice(0, 200)) : 'all'
    }`,
    async () => {
      const billing = await getBillingConfig();
      const windowSince = new Date(Date.now() - periodDays * 24 * 60 * 60 * 1000);
      const resetDate = billing.metricsResetAt ? new Date(billing.metricsResetAt) : null;
      const effectiveSince =
        resetDate && !Number.isNaN(resetDate.getTime()) && resetDate > windowSince
          ? resetDate
          : windowSince;

      const [reports, deductions] = await Promise.all([
        prisma.evaluationReport.findMany({
          where: {
            createdAt: { gte: effectiveSince },
            submission: { isPreview: false }
          },
          select: {
            provider: true,
            model: true,
            promptTokens: true,
            completionTokens: true,
            totalTokens: true,
            estimatedCostUsd: true,
            creditsCharged: true,
            latencyMs: true,
            createdAt: true,
            submissionId: true,
            aiDetectionStatus: true,
            aiDetectionProvider: true,
            aiDetectionModel: true,
            aiDetectionTokens: true,
            aiDetectionPromptTokens: true,
            aiDetectionCompletionTokens: true,
            aiDetectionCostUsd: true,
            aiDetectionCreditsCharged: true,
            aiDetectionBillingScope: true,
            aiDetectionBilledUserId: true,
            aiDetectionLatencyMs: true,
            aiDetectedAt: true,
            submission: {
              select: {
                studentId: true,
                instructorId: true,
                exercise: {
                  select: {
                    code: true,
                    title: true
                  }
                }
              }
            }
          }
        }),
        prisma.creditTransaction.findMany({
          where: {
            type: 'DEDUCTION',
            createdAt: { gte: effectiveSince }
          },
          select: {
            userId: true,
            amount: true,
            tokensUsed: true,
            promptTokens: true,
            completionTokens: true,
            provider: true,
            model: true,
            estimatedCostUsd: true,
            operation: true,
            submissionId: true,
            createdAt: true,
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                role: true,
                creditBalance: true
              }
            }
          }
        })
      ]);

      const availableMap = new Map<string, TokenMetricsAvailableModel>();
      const submissionModelMap = new Map<string, { provider: string; model: string }>();
      const uniquePairKeys = new Set<string>();

      const registerAvailableModel = (provider: string, model: string) => {
        const key = `${provider}::${model}`;
        uniquePairKeys.add(key);
        const existing = availableMap.get(key);
        if (existing) {
          existing.evaluations += 1;
        } else {
          availableMap.set(key, {
            key,
            provider,
            model,
            evaluations: 1
          });
        }
      };

      for (const row of reports) {
        submissionModelMap.set(row.submissionId, {
          provider: row.provider,
          model: row.model
        });
        registerAvailableModel(row.provider, row.model);

        if (
          row.aiDetectionStatus === 'COMPLETED' &&
          row.aiDetectionProvider &&
          row.aiDetectionModel
        ) {
          registerAvailableModel(row.aiDetectionProvider, row.aiDetectionModel);
        }
      }

      for (const tx of deductions) {
        if (tx.provider && tx.model) {
          uniquePairKeys.add(`${tx.provider}::${tx.model}`);
          if (classifyDeductionOperation(tx.operation) !== 'evaluation') {
            registerAvailableModel(tx.provider, tx.model);
          }
        }
      }

      const availableModels = Array.from(availableMap.values()).sort(
        (a, b) => b.evaluations - a.evaluations || a.model.localeCompare(b.model)
      );

      const resolvedPricingEntries = await Promise.all(
        Array.from(uniquePairKeys).map(async (key) => {
          const sepIdx = key.indexOf('::');
          const provider = key.slice(0, sepIdx);
          const model = key.slice(sepIdx + 2);
          return {
            key,
            pricing: await resolveModelPricing(provider, model)
          };
        })
      );

      const pricingMap = new Map(
        resolvedPricingEntries.map((entry) => [entry.key, entry.pricing])
      );

      const opBuckets: Record<
        MetricsOperationKey,
        {
          operation: MetricsOperationKey;
          label: string;
          billingLabel: string;
          runs: number;
          promptTokens: number;
          completionTokens: number;
          totalTokens: number;
          estimatedCostUsd: number;
          creditsDeducted: number;
        }
      > = {
        evaluation: {
          operation: 'evaluation',
          label: 'Examiner Evaluation',
          billingLabel: 'Student / Sponsored Instructor',
          runs: 0,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          estimatedCostUsd: 0,
          creditsDeducted: 0
        },
        ocr: {
          operation: 'ocr',
          label: 'Handwriting OCR',
          billingLabel: 'Student / Sponsored Instructor',
          runs: 0,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          estimatedCostUsd: 0,
          creditsDeducted: 0
        },
        ai_detection: {
          operation: 'ai_detection',
          label: 'Academic Integrity',
          billingLabel: 'Instructor-Billed',
          runs: 0,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          estimatedCostUsd: 0,
          creditsDeducted: 0
        },
        self_study_integrity: {
          operation: 'self_study_integrity',
          label: 'Self-Study Usage (Integrity)',
          billingLabel: 'Platform-Absorbed',
          runs: 0,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          estimatedCostUsd: 0,
          creditsDeducted: 0
        }
      };

      const providerModelMap = new Map<
        string,
        {
          provider: string;
          model: string;
          evaluations: number;
          totalTokens: number;
          promptTokens: number;
          completionTokens: number;
          latencySum: number;
          latencyCount: number;
          estimatedCostUsd: number;
          creditsDeducted: number;
        }
      >();

      const getOrCreatePm = (provider: string, model: string) => {
        const pmKey = `${provider}::${model}`;
        let pm = providerModelMap.get(pmKey);
        if (!pm) {
          pm = {
            provider,
            model,
            evaluations: 0,
            totalTokens: 0,
            promptTokens: 0,
            completionTokens: 0,
            latencySum: 0,
            latencyCount: 0,
            estimatedCostUsd: 0,
            creditsDeducted: 0
          };
          providerModelMap.set(pmKey, pm);
        }
        return pm;
      };

      const exerciseMap = new Map<
        string,
        {
          exerciseCode: string;
          exerciseTitle: string;
          evaluations: number;
          totalTokens: number;
          estimatedCostUsd: number;
        }
      >();

      const getOrCreateExercise = (code: string, title: string) => {
        let ex = exerciseMap.get(code);
        if (!ex) {
          ex = {
            exerciseCode: code,
            exerciseTitle: title,
            evaluations: 0,
            totalTokens: 0,
            estimatedCostUsd: 0
          };
          exerciseMap.set(code, ex);
        }
        return ex;
      };

      const dailyMap = new Map<
        string,
        {
          date: string;
          evaluations: number;
          promptTokens: number;
          completionTokens: number;
          totalTokens: number;
          creditsDeducted: number;
          estimatedCostUsd: number;
        }
      >();

      const getOrCreateDaily = (dateKey: string) => {
        let bucket = dailyMap.get(dateKey);
        if (!bucket) {
          bucket = {
            date: dateKey,
            evaluations: 0,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            creditsDeducted: 0,
            estimatedCostUsd: 0
          };
          dailyMap.set(dateKey, bucket);
        }
        return bucket;
      };

      const userMap = new Map<
        string,
        {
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
        }
      >();

      const getOrCreateUser = (txUser: {
        id: string;
        name: string | null;
        email: string | null;
        role: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN';
        creditBalance: number;
      }) => {
        let bucket = userMap.get(txUser.id);
        if (!bucket) {
          bucket = {
            userId: txUser.id,
            name: txUser.name?.trim() || txUser.email || 'Unknown User',
            email: txUser.email ?? null,
            role: txUser.role,
            creditBalance: txUser.creditBalance,
            totalRuns: 0,
            evaluationRuns: 0,
            ocrRuns: 0,
            integrityRuns: 0,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            evaluationCredits: 0,
            ocrCredits: 0,
            integrityCredits: 0,
            totalCreditsDeducted: 0,
            estimatedCostUsd: 0
          };
          userMap.set(txUser.id, bucket);
        }
        return bucket;
      };

      // Index evaluation & AI detection transactions by submissionId to avoid double counting
      const evalTxBySubmission = new Map<string, (typeof deductions)[number]>();
      const billedIntegritySubmissions = new Set<string>();
      for (const tx of deductions) {
        if (tx.submissionId) {
          const family = classifyDeductionOperation(tx.operation);
          if (family === 'ai_detection') {
            billedIntegritySubmissions.add(tx.submissionId);
          } else if (family === 'evaluation' && !evalTxBySubmission.has(tx.submissionId)) {
            evalTxBySubmission.set(tx.submissionId, tx);
          }
        }
      }

      let totalPromptTokens = 0;
      let totalCompletionTokens = 0;
      let totalTokens = 0;
      let totalEstimatedCostUsd = 0;
      let totalCreditsDeducted = 0;
      let totalStudentCreditsDeducted = 0;
      let totalInstructorCreditsDeducted = 0;
      let latencySum = 0;
      let latencyCount = 0;

      const filteredEvalReports = normalizedFilter
        ? reports.filter((row) =>
            matchesModelFilter(row.provider, row.model, normalizedFilter)
          )
        : reports;

      const accountedEvalReportSubmissions = new Set<string>();

      // Pass A: Evaluation Reports (source of truth for Evaluation tokens, cost & latency)
      for (const row of filteredEvalReports) {
        accountedEvalReportSubmissions.add(row.submissionId);
        const prompt = row.promptTokens ?? 0;
        const completion = row.completionTokens ?? 0;
        const total = row.totalTokens ?? prompt + completion;
        const pmKey = `${row.provider}::${row.model}`;
        const reportCostUsd = computeTokenCostUsd({
          storedCostUsd: row.estimatedCostUsd,
          promptTokens: prompt,
          completionTokens: completion,
          totalTokens: total,
          pricing: pricingMap.get(pmKey)
        });

        opBuckets.evaluation.runs += 1;
        opBuckets.evaluation.promptTokens += prompt;
        opBuckets.evaluation.completionTokens += completion;
        opBuckets.evaluation.totalTokens += total;
        opBuckets.evaluation.estimatedCostUsd += reportCostUsd;

        totalPromptTokens += prompt;
        totalCompletionTokens += completion;
        totalTokens += total;
        totalEstimatedCostUsd += reportCostUsd;

        if (typeof row.latencyMs === 'number' && Number.isFinite(row.latencyMs)) {
          latencySum += row.latencyMs;
          latencyCount += 1;
        }

        const pm = getOrCreatePm(row.provider, row.model);
        pm.evaluations += 1;
        pm.promptTokens += prompt;
        pm.completionTokens += completion;
        pm.totalTokens += total;
        pm.estimatedCostUsd += reportCostUsd;
        if (typeof row.latencyMs === 'number' && Number.isFinite(row.latencyMs)) {
          pm.latencySum += row.latencyMs;
          pm.latencyCount += 1;
        }

        const ex = getOrCreateExercise(
          row.submission.exercise.code,
          row.submission.exercise.title
        );
        ex.evaluations += 1;
        ex.totalTokens += total;
        ex.estimatedCostUsd += reportCostUsd;

        const dateKey = row.createdAt.toISOString().slice(0, 10);
        const dayBucket = getOrCreateDaily(dateKey);
        dayBucket.evaluations += 1;
        dayBucket.promptTokens += prompt;
        dayBucket.completionTokens += completion;
        dayBucket.totalTokens += total;
        dayBucket.estimatedCostUsd += reportCostUsd;

        const matchingEvalTx = evalTxBySubmission.get(row.submissionId);
        if (matchingEvalTx?.user) {
          const u = getOrCreateUser(matchingEvalTx.user);
          u.totalRuns += 1;
          u.evaluationRuns += 1;
          u.promptTokens += prompt;
          u.completionTokens += completion;
          u.totalTokens += total;
          u.estimatedCostUsd += reportCostUsd;
        }
      }

      // Pass B: Credit Deduction Transactions (Evaluation credits + OCR + Instructor-billed AI Detection)
      for (const tx of deductions) {
        const txModel =
          tx.provider && tx.model
            ? { provider: tx.provider, model: tx.model }
            : tx.submissionId
              ? (submissionModelMap.get(tx.submissionId) ?? null)
              : null;

        if (normalizedFilter) {
          if (
            !txModel ||
            !matchesModelFilter(txModel.provider, txModel.model, normalizedFilter)
          ) {
            continue;
          }
        }

        const deducted = Math.abs(tx.amount);
        totalCreditsDeducted += deducted;
        if (tx.user?.role === 'STUDENT') {
          totalStudentCreditsDeducted += deducted;
        } else if (tx.user?.role === 'INSTRUCTOR') {
          totalInstructorCreditsDeducted += deducted;
        }

        const dateKey = tx.createdAt.toISOString().slice(0, 10);
        const dayBucket = getOrCreateDaily(dateKey);
        dayBucket.creditsDeducted += deducted;

        const pm = txModel ? getOrCreatePm(txModel.provider, txModel.model) : null;
        if (pm) {
          pm.creditsDeducted += deducted;
        }

        const pricing = txModel
          ? pricingMap.get(`${txModel.provider}::${txModel.model}`)
          : undefined;
        const txPrompt = tx.promptTokens ?? 0;
        const txCompletion = tx.completionTokens ?? 0;
        const txTotal = tx.tokensUsed ?? txPrompt + txCompletion;
        const txCostUsd = computeTokenCostUsd({
          storedCostUsd: tx.estimatedCostUsd,
          promptTokens: txPrompt,
          completionTokens: txCompletion,
          totalTokens: txTotal,
          pricing
        });

        const userBucket = tx.user ? getOrCreateUser(tx.user) : null;
        const family = classifyDeductionOperation(tx.operation);

        if (family === 'other') {
          // Assistant / Co-Teacher / preflight: tracked in global, daily, model & per-user totals
          // but never counted as Examiner Evaluation, OCR, or Integrity runs.
          totalPromptTokens += txPrompt;
          totalCompletionTokens += txCompletion;
          totalTokens += txTotal;
          totalEstimatedCostUsd += txCostUsd;

          dayBucket.promptTokens += txPrompt;
          dayBucket.completionTokens += txCompletion;
          dayBucket.totalTokens += txTotal;
          dayBucket.estimatedCostUsd += txCostUsd;

          if (pm) {
            pm.promptTokens += txPrompt;
            pm.completionTokens += txCompletion;
            pm.totalTokens += txTotal;
            pm.estimatedCostUsd += txCostUsd;
          }

          if (userBucket) {
            userBucket.totalRuns += 1;
            userBucket.promptTokens += txPrompt;
            userBucket.completionTokens += txCompletion;
            userBucket.totalTokens += txTotal;
            userBucket.totalCreditsDeducted += deducted;
            userBucket.estimatedCostUsd += txCostUsd;
          }
        } else if (family === 'ocr') {
          opBuckets.ocr.runs += 1;
          opBuckets.ocr.promptTokens += txPrompt;
          opBuckets.ocr.completionTokens += txCompletion;
          opBuckets.ocr.totalTokens += txTotal;
          opBuckets.ocr.estimatedCostUsd += txCostUsd;
          opBuckets.ocr.creditsDeducted += deducted;

          totalPromptTokens += txPrompt;
          totalCompletionTokens += txCompletion;
          totalTokens += txTotal;
          totalEstimatedCostUsd += txCostUsd;

          dayBucket.evaluations += 1;
          dayBucket.promptTokens += txPrompt;
          dayBucket.completionTokens += txCompletion;
          dayBucket.totalTokens += txTotal;
          dayBucket.estimatedCostUsd += txCostUsd;

          if (pm) {
            pm.evaluations += 1;
            pm.promptTokens += txPrompt;
            pm.completionTokens += txCompletion;
            pm.totalTokens += txTotal;
            pm.estimatedCostUsd += txCostUsd;
          }

          if (userBucket) {
            userBucket.totalRuns += 1;
            userBucket.ocrRuns += 1;
            userBucket.promptTokens += txPrompt;
            userBucket.completionTokens += txCompletion;
            userBucket.totalTokens += txTotal;
            userBucket.ocrCredits += deducted;
            userBucket.totalCreditsDeducted += deducted;
            userBucket.estimatedCostUsd += txCostUsd;
          }
        } else if (family === 'ai_detection') {
          opBuckets.ai_detection.runs += 1;
          opBuckets.ai_detection.promptTokens += txPrompt;
          opBuckets.ai_detection.completionTokens += txCompletion;
          opBuckets.ai_detection.totalTokens += txTotal;
          opBuckets.ai_detection.estimatedCostUsd += txCostUsd;
          opBuckets.ai_detection.creditsDeducted += deducted;

          totalPromptTokens += txPrompt;
          totalCompletionTokens += txCompletion;
          totalTokens += txTotal;
          totalEstimatedCostUsd += txCostUsd;

          dayBucket.evaluations += 1;
          dayBucket.promptTokens += txPrompt;
          dayBucket.completionTokens += txCompletion;
          dayBucket.totalTokens += txTotal;
          dayBucket.estimatedCostUsd += txCostUsd;

          if (pm) {
            pm.evaluations += 1;
            pm.promptTokens += txPrompt;
            pm.completionTokens += txCompletion;
            pm.totalTokens += txTotal;
            pm.estimatedCostUsd += txCostUsd;
          }

          if (userBucket) {
            userBucket.totalRuns += 1;
            userBucket.integrityRuns += 1;
            userBucket.promptTokens += txPrompt;
            userBucket.completionTokens += txCompletion;
            userBucket.totalTokens += txTotal;
            userBucket.integrityCredits += deducted;
            userBucket.totalCreditsDeducted += deducted;
            userBucket.estimatedCostUsd += txCostUsd;
          }
        } else {
          // 'evaluation', partner grading, or legacy null operation
          opBuckets.evaluation.creditsDeducted += deducted;

          const missingReport = !tx.submissionId || !accountedEvalReportSubmissions.has(tx.submissionId);
          if (missingReport && (txTotal > 0 || txCostUsd > 0)) {
            opBuckets.evaluation.runs += 1;
            opBuckets.evaluation.promptTokens += txPrompt;
            opBuckets.evaluation.completionTokens += txCompletion;
            opBuckets.evaluation.totalTokens += txTotal;
            opBuckets.evaluation.estimatedCostUsd += txCostUsd;

            totalPromptTokens += txPrompt;
            totalCompletionTokens += txCompletion;
            totalTokens += txTotal;
            totalEstimatedCostUsd += txCostUsd;

            dayBucket.evaluations += 1;
            dayBucket.promptTokens += txPrompt;
            dayBucket.completionTokens += txCompletion;
            dayBucket.totalTokens += txTotal;
            dayBucket.estimatedCostUsd += txCostUsd;

            if (pm) {
              pm.evaluations += 1;
              pm.promptTokens += txPrompt;
              pm.completionTokens += txCompletion;
              pm.totalTokens += txTotal;
              pm.estimatedCostUsd += txCostUsd;
            }
          }

          if (userBucket) {
            userBucket.evaluationCredits += deducted;
            userBucket.totalCreditsDeducted += deducted;
            if (missingReport && (txTotal > 0 || txCostUsd > 0)) {
              userBucket.totalRuns += 1;
              userBucket.evaluationRuns += 1;
              userBucket.promptTokens += txPrompt;
              userBucket.completionTokens += txCompletion;
              userBucket.totalTokens += txTotal;
              userBucket.estimatedCostUsd += txCostUsd;
            }
          }
        }
      }

      // Pass C: Self-Study / Platform-Absorbed AI Detection runs (0 credits billed to user)
      for (const row of reports) {
        if (
          row.aiDetectionStatus !== 'COMPLETED' ||
          !row.aiDetectionProvider ||
          !row.aiDetectionModel
        ) {
          continue;
        }
        if (
          normalizedFilter &&
          !matchesModelFilter(row.aiDetectionProvider, row.aiDetectionModel, normalizedFilter)
        ) {
          continue;
        }

        const isPlatformAbsorbed =
          row.aiDetectionBillingScope === 'SELF_STUDY_PLATFORM' ||
          row.aiDetectionBillingScope === 'ADMIN_PLATFORM' ||
          (!row.aiDetectionBillingScope && !billedIntegritySubmissions.has(row.submissionId));

        if (!isPlatformAbsorbed) {
          continue;
        }

        const prompt = row.aiDetectionPromptTokens ?? 0;
        const completion = row.aiDetectionCompletionTokens ?? 0;
        const total = row.aiDetectionTokens ?? prompt + completion;
        const pmKey = `${row.aiDetectionProvider}::${row.aiDetectionModel}`;
        const costUsd = computeTokenCostUsd({
          storedCostUsd: row.aiDetectionCostUsd,
          promptTokens: prompt,
          completionTokens: completion,
          totalTokens: total,
          pricing: pricingMap.get(pmKey)
        });

        opBuckets.self_study_integrity.runs += 1;
        opBuckets.self_study_integrity.promptTokens += prompt;
        opBuckets.self_study_integrity.completionTokens += completion;
        opBuckets.self_study_integrity.totalTokens += total;
        opBuckets.self_study_integrity.estimatedCostUsd += costUsd;

        totalPromptTokens += prompt;
        totalCompletionTokens += completion;
        totalTokens += total;
        totalEstimatedCostUsd += costUsd;

        const pm = getOrCreatePm(row.aiDetectionProvider, row.aiDetectionModel);
        pm.evaluations += 1;
        pm.promptTokens += prompt;
        pm.completionTokens += completion;
        pm.totalTokens += total;
        pm.estimatedCostUsd += costUsd;
        if (
          typeof row.aiDetectionLatencyMs === 'number' &&
          Number.isFinite(row.aiDetectionLatencyMs)
        ) {
          pm.latencySum += row.aiDetectionLatencyMs;
          pm.latencyCount += 1;
        }

        const ex = getOrCreateExercise(
          row.submission.exercise.code,
          row.submission.exercise.title
        );
        ex.totalTokens += total;
        ex.estimatedCostUsd += costUsd;

        const dateKey = (row.aiDetectedAt ?? row.createdAt).toISOString().slice(0, 10);
        const dayBucket = getOrCreateDaily(dateKey);
        dayBucket.evaluations += 1;
        dayBucket.promptTokens += prompt;
        dayBucket.completionTokens += completion;
        dayBucket.totalTokens += total;
        dayBucket.estimatedCostUsd += costUsd;
      }

      const creditUsdValue = billing.creditUsdValue;
      const totalEstimatedCostRounded = roundUsd(totalEstimatedCostUsd);
      const totalBilledValueUsd = roundUsd(totalCreditsDeducted * creditUsdValue);
      const estimatedNetProfitUsd = roundUsd(
        totalBilledValueUsd - totalEstimatedCostRounded
      );
      const estimatedMarginPercent = calcMarginPercent(
        totalBilledValueUsd,
        totalEstimatedCostRounded
      );

      const operationOrder: MetricsOperationKey[] = [
        'evaluation',
        'ocr',
        'ai_detection',
        'self_study_integrity'
      ];
      const byOperation: OperationMetricsRow[] = operationOrder.map((opKey) => {
        const b = opBuckets[opKey];
        const costUsd = roundUsd(b.estimatedCostUsd);
        const billedUsd = roundUsd(b.creditsDeducted * creditUsdValue);
        const netProfit = roundUsd(billedUsd - costUsd);
        return {
          operation: b.operation,
          label: b.label,
          billingLabel: b.billingLabel,
          runs: b.runs,
          promptTokens: b.promptTokens,
          completionTokens: b.completionTokens,
          totalTokens: b.totalTokens,
          estimatedCostUsd: costUsd,
          creditsDeducted: b.creditsDeducted,
          billedValueUsd: billedUsd,
          netProfitUsd: netProfit,
          marginPercent: calcMarginPercent(billedUsd, costUsd)
        };
      });

      const byUser: UserConsumptionMetricsRow[] = Array.from(userMap.values())
        .map((u) => {
          const costUsd = roundUsd(u.estimatedCostUsd);
          const billedUsd = roundUsd(u.totalCreditsDeducted * creditUsdValue);
          const netProfit = roundUsd(billedUsd - costUsd);
          return {
            userId: u.userId,
            name: u.name,
            email: u.email,
            role: u.role,
            creditBalance: u.creditBalance,
            totalRuns: u.totalRuns,
            evaluationRuns: u.evaluationRuns,
            ocrRuns: u.ocrRuns,
            integrityRuns: u.integrityRuns,
            promptTokens: u.promptTokens,
            completionTokens: u.completionTokens,
            totalTokens: u.totalTokens,
            evaluationCredits: u.evaluationCredits,
            ocrCredits: u.ocrCredits,
            integrityCredits: u.integrityCredits,
            totalCreditsDeducted: u.totalCreditsDeducted,
            estimatedCostUsd: costUsd,
            billedValueUsd: billedUsd,
            netProfitUsd: netProfit,
            marginPercent: calcMarginPercent(billedUsd, costUsd)
          };
        })
        .sort(
          (a, b) =>
            b.totalCreditsDeducted - a.totalCreditsDeducted ||
            b.estimatedCostUsd - a.estimatedCostUsd ||
            b.totalTokens - a.totalTokens
        );

      const summarizeRole = (targetRole: 'STUDENT' | 'INSTRUCTOR'): RoleFinancialSummary => {
        const subset = byUser.filter((u) => u.role === targetRole);
        const runs = subset.reduce((s, u) => s + u.totalRuns, 0);
        const tokens = subset.reduce((s, u) => s + u.totalTokens, 0);
        const costUsd = roundUsd(subset.reduce((s, u) => s + u.estimatedCostUsd, 0));
        const credits = subset.reduce((s, u) => s + u.totalCreditsDeducted, 0);
        const billedUsd = roundUsd(credits * creditUsdValue);
        const netProfit = roundUsd(billedUsd - costUsd);
        return {
          activeUsers: subset.length,
          totalRuns: runs,
          totalTokens: tokens,
          estimatedCostUsd: costUsd,
          creditsDeducted: credits,
          billedValueUsd: billedUsd,
          netProfitUsd: netProfit,
          marginPercent: calcMarginPercent(billedUsd, costUsd)
        };
      };

      const byProviderModel = Array.from(providerModelMap.values())
        .map((entry) => {
          const pricing = pricingMap.get(`${entry.provider}::${entry.model}`);
          const costUsd = roundUsd(entry.estimatedCostUsd);
          const billedUsd = roundUsd(entry.creditsDeducted * creditUsdValue);
          return {
            provider: entry.provider,
            model: entry.model,
            evaluations: entry.evaluations,
            totalTokens: entry.totalTokens,
            promptTokens: entry.promptTokens,
            completionTokens: entry.completionTokens,
            avgLatencyMs:
              entry.latencyCount > 0
                ? Math.round(entry.latencySum / entry.latencyCount)
                : 0,
            estimatedCostUsd: costUsd,
            creditsDeducted: entry.creditsDeducted,
            billedValueUsd: billedUsd,
            netProfitUsd: roundUsd(billedUsd - costUsd),
            inputPricePerMillion: pricing?.inputPricePerMillion ?? null,
            outputPricePerMillion: pricing?.outputPricePerMillion ?? null
          };
        })
        .sort((a, b) => b.totalTokens - a.totalTokens);

      const byExercise = Array.from(exerciseMap.values())
        .map((entry) => ({
          ...entry,
          estimatedCostUsd: roundUsd(entry.estimatedCostUsd)
        }))
        .sort((a, b) => b.totalTokens - a.totalTokens)
        .slice(0, 15);

      const daily = Array.from(dailyMap.values())
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((entry) => {
          const costUsd = roundUsd(entry.estimatedCostUsd);
          const billedUsd = roundUsd(entry.creditsDeducted * creditUsdValue);
          return {
            date: entry.date,
            evaluations: entry.evaluations,
            promptTokens: entry.promptTokens,
            completionTokens: entry.completionTokens,
            totalTokens: entry.totalTokens,
            creditsDeducted: entry.creditsDeducted,
            estimatedCostUsd: costUsd,
            billedValueUsd: billedUsd,
            netProfitUsd: roundUsd(billedUsd - costUsd)
          };
        });

      return {
        periodDays,
        modelFilter: normalizedFilter,
        metricsResetAt: billing.metricsResetAt ?? null,
        availableModels,
        summary: {
          totalEvaluations: opBuckets.evaluation.runs,
          totalOperations:
            opBuckets.evaluation.runs +
            opBuckets.ocr.runs +
            opBuckets.ai_detection.runs +
            opBuckets.self_study_integrity.runs,
          totalOcrRuns: opBuckets.ocr.runs,
          totalIntegrityRuns: opBuckets.ai_detection.runs,
          totalSelfStudyIntegrityRuns: opBuckets.self_study_integrity.runs,
          totalPromptTokens,
          totalCompletionTokens,
          totalTokens,
          avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0,
          totalCreditsDeducted,
          totalStudentCreditsDeducted,
          totalInstructorCreditsDeducted,
          totalEstimatedCostUsd: totalEstimatedCostRounded,
          selfStudyAbsorbedCostUsd: roundUsd(opBuckets.self_study_integrity.estimatedCostUsd),
          selfStudyAbsorbedTokens: opBuckets.self_study_integrity.totalTokens,
          totalBilledValueUsd,
          estimatedNetProfitUsd,
          estimatedMarginPercent,
          creditUsdValue,
          markupPercent: billing.markupPercent,
          vatReferencePercent: 14
        },
        byOperation,
        byRole: {
          student: summarizeRole('STUDENT'),
          instructor: summarizeRole('INSTRUCTOR')
        },
        byUser,
        byProviderModel,
        byExercise,
        daily
      };
    }
  );
}

async function getOperationalResetCounts(): Promise<FinanceResetCounts> {
  const [
    creditTransactions,
    submissions,
    evaluationReports,
    paperAssets,
    interactiveStates,
    coTeacherSessions,
    coTeacherMessages,
    notifications,
    usersWithNonZeroBalance
  ] = await Promise.all([
    prisma.creditTransaction.count(),
    prisma.submission.count(),
    prisma.evaluationReport.count(),
    prisma.paperSubmissionAsset.count(),
    prisma.interactiveAttemptState.count(),
    prisma.coTeacherSession.count(),
    prisma.coTeacherMessage.count(),
    prisma.notification.count(),
    prisma.user.count({ where: { creditBalance: { not: 0 } } })
  ]);

  return {
    creditTransactions,
    submissions,
    evaluationReports,
    paperAssets,
    interactiveStates,
    coTeacherSessions,
    coTeacherMessages,
    notifications,
    usersWithNonZeroBalance
  };
}

function zeroResetCounts(): FinanceResetCounts {
  return {
    creditTransactions: 0,
    submissions: 0,
    evaluationReports: 0,
    paperAssets: 0,
    interactiveStates: 0,
    coTeacherSessions: 0,
    coTeacherMessages: 0,
    notifications: 0,
    usersWithNonZeroBalance: 0
  };
}

export async function resetFinanceCountersAdmin(
  rawInput: unknown,
  actorUserId?: string | null
): Promise<FinanceResetResponse> {
  const input = ResetFinanceCountersSchema.parse(rawInput ?? {});
  const [counts, billing] = await Promise.all([getOperationalResetCounts(), getBillingConfig()]);

  if (input.dryRun) {
    return {
      dryRun: true,
      mode: input.mode,
      metricsResetAt: billing.metricsResetAt ?? null,
      counts,
      balancesResetCount: input.resetUserBalances ? counts.usersWithNonZeroBalance : 0
    };
  }

  if (input.mode === 'counters_only') {
    const now = new Date();
    await prisma.platformBillingConfig.upsert({
      where: { key: 'default' },
      create: { key: 'default', metricsResetAt: now },
      update: { metricsResetAt: now }
    });
    appCache.del('billing:config');
    appCache.delPrefix('metrics:tokens:');

    logger.info(
      { actorUserId: actorUserId ?? null, metricsResetAt: now.toISOString() },
      '[Finance] Reset analytics counters baseline (non-destructive)'
    );

    return {
      dryRun: false,
      mode: 'counters_only',
      metricsResetAt: now.toISOString(),
      counts: zeroResetCounts(),
      balancesResetCount: 0
    };
  }

  if (input.mode === 'restore_history') {
    await prisma.platformBillingConfig.upsert({
      where: { key: 'default' },
      create: { key: 'default', metricsResetAt: null },
      update: { metricsResetAt: null }
    });
    appCache.del('billing:config');
    appCache.delPrefix('metrics:tokens:');

    logger.info(
      { actorUserId: actorUserId ?? null },
      '[Finance] Restored full historical analytics baseline'
    );

    return {
      dryRun: false,
      mode: 'restore_history',
      metricsResetAt: null,
      counts: zeroResetCounts(),
      balancesResetCount: 0
    };
  }

  if (input.confirmText?.trim().toUpperCase() !== 'RESET') {
    throw new HttpError(
      400,
      'Type RESET to confirm purging test operational data.',
      'CONFIRMATION_REQUIRED'
    );
  }

  const now = new Date();
  let balancesResetCount = 0;

  const deletedCounts = await prisma.$transaction(async (tx) => {
    const creditTransactions = (await tx.creditTransaction.deleteMany({})).count;
    const paperAssets = (await tx.paperSubmissionAsset.deleteMany({})).count;
    const interactiveStates = (await tx.interactiveAttemptState.deleteMany({})).count;
    const evaluationReports = (await tx.evaluationReport.deleteMany({})).count;
    const submissions = (await tx.submission.deleteMany({})).count;
    const coTeacherMessages = (await tx.coTeacherMessage.deleteMany({})).count;
    const coTeacherSessions = (await tx.coTeacherSession.deleteMany({})).count;
    const notifications = (await tx.notification.deleteMany({})).count;

    let resetBalances = 0;
    if (input.resetUserBalances) {
      const updatedUsers = await tx.user.updateMany({
        where: { creditBalance: { not: 0 } },
        data: { creditBalance: 0 }
      });
      resetBalances = updatedUsers.count;
    }

    await tx.platformBillingConfig.upsert({
      where: { key: 'default' },
      create: { key: 'default', metricsResetAt: now },
      update: { metricsResetAt: now }
    });

    return {
      resetBalances,
      counts: {
        creditTransactions,
        submissions,
        evaluationReports,
        paperAssets,
        interactiveStates,
        coTeacherSessions,
        coTeacherMessages,
        notifications,
        usersWithNonZeroBalance: resetBalances
      } satisfies FinanceResetCounts
    };
  }, TX_OPTIONS);

  balancesResetCount = deletedCounts.resetBalances;
  const actualCounts = deletedCounts.counts;

  appCache.del('billing:config');
  appCache.delPrefix('metrics:tokens:');

  logger.warn(
    {
      actorUserId: actorUserId ?? null,
      metricsResetAt: now.toISOString(),
      deleted: actualCounts,
      balancesResetCount
    },
    '[Finance] Purged test operational records and reset analytics counters'
  );

  return {
    dryRun: false,
    mode: 'purge_test_data',
    metricsResetAt: now.toISOString(),
    counts: actualCounts,
    balancesResetCount
  };
}
