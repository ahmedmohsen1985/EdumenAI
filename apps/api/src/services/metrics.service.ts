import type { TokenMetricsAvailableModel, TokenMetricsResponse } from '@edumenai/shared';
import { appCache } from '../lib/cache.js';
import { prisma } from '../lib/prisma.js';
import { getBillingConfig } from './credits.service.js';
import { resolveModelPricing } from './openrouter-catalog.service.js';

function roundUsd(value: number): number {
  return Number(value.toFixed(6));
}

function matchesModelFilter(
  provider: string,
  model: string,
  normalizedFilter: string
): boolean {
  return `${provider}::${model}` === normalizedFilter || model === normalizedFilter;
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
    `metrics:tokens:${periodDays}:${normalizedFilter || 'all'}`,
    async () => {
      const since = new Date(Date.now() - periodDays * 24 * 60 * 60 * 1000);

      const [reports, deductions, billing] = await Promise.all([
        prisma.evaluationReport.findMany({
          where: {
            createdAt: { gte: since },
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
            submission: {
              select: {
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
            createdAt: { gte: since }
          },
          select: {
            amount: true,
            tokensUsed: true,
            provider: true,
            model: true,
            estimatedCostUsd: true,
            submissionId: true,
            createdAt: true
          }
        }),
        getBillingConfig()
      ]);

      const availableMap = new Map<string, TokenMetricsAvailableModel>();
      const submissionModelMap = new Map<string, { provider: string; model: string }>();

      for (const row of reports) {
        const key = `${row.provider}::${row.model}`;
        submissionModelMap.set(row.submissionId, {
          provider: row.provider,
          model: row.model
        });

        const existing = availableMap.get(key);
        if (existing) {
          existing.evaluations += 1;
        } else {
          availableMap.set(key, {
            key,
            provider: row.provider,
            model: row.model,
            evaluations: 1
          });
        }
      }

      const availableModels = Array.from(availableMap.values()).sort(
        (a, b) => b.evaluations - a.evaluations || a.model.localeCompare(b.model)
      );

      const filteredReports = normalizedFilter
        ? reports.filter((row) =>
            matchesModelFilter(row.provider, row.model, normalizedFilter)
          )
        : reports;

      const uniquePairs = Array.from(
        new Set(filteredReports.map((row) => `${row.provider}::${row.model}`))
      ).map((key) => {
        const sepIdx = key.indexOf('::');
        return {
          key,
          provider: key.slice(0, sepIdx),
          model: key.slice(sepIdx + 2)
        };
      });

      const resolvedPricingEntries = await Promise.all(
        uniquePairs.map(async (pair) => ({
          key: pair.key,
          pricing: await resolveModelPricing(pair.provider, pair.model)
        }))
      );

      const pricingMap = new Map(
        resolvedPricingEntries.map((entry) => [entry.key, entry.pricing])
      );

      let totalPromptTokens = 0;
      let totalCompletionTokens = 0;
      let totalTokens = 0;
      let totalEstimatedCostUsd = 0;
      let latencySum = 0;
      let latencyCount = 0;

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

      for (const row of filteredReports) {
        const prompt = row.promptTokens ?? 0;
        const completion = row.completionTokens ?? 0;
        const total = row.totalTokens ?? prompt + completion;
        const pmKey = `${row.provider}::${row.model}`;
        const pricing = pricingMap.get(pmKey);

        let reportCostUsd = 0;
        if (row.estimatedCostUsd !== null && Number.isFinite(row.estimatedCostUsd)) {
          reportCostUsd = row.estimatedCostUsd;
        } else if (
          pricing &&
          (pricing.inputPricePerMillion !== null || pricing.outputPricePerMillion !== null)
        ) {
          const inPrice = pricing.inputPricePerMillion ?? 0;
          const outPrice = pricing.outputPricePerMillion ?? 0;
          if (prompt > 0 || completion > 0) {
            reportCostUsd =
              (prompt / 1_000_000) * inPrice + (completion / 1_000_000) * outPrice;
          } else if (total > 0) {
            reportCostUsd =
              ((total * 0.7) / 1_000_000) * inPrice +
              ((total * 0.3) / 1_000_000) * outPrice;
          }
        }

        totalPromptTokens += prompt;
        totalCompletionTokens += completion;
        totalTokens += total;
        totalEstimatedCostUsd += reportCostUsd;

        if (typeof row.latencyMs === 'number' && Number.isFinite(row.latencyMs)) {
          latencySum += row.latencyMs;
          latencyCount += 1;
        }

        let pm = providerModelMap.get(pmKey);
        if (!pm) {
          pm = {
            provider: row.provider,
            model: row.model,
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
        pm.evaluations += 1;
        pm.promptTokens += prompt;
        pm.completionTokens += completion;
        pm.totalTokens += total;
        pm.estimatedCostUsd += reportCostUsd;
        if (typeof row.latencyMs === 'number' && Number.isFinite(row.latencyMs)) {
          pm.latencySum += row.latencyMs;
          pm.latencyCount += 1;
        }

        const exCode = row.submission.exercise.code;
        const exTitle = row.submission.exercise.title;
        let ex = exerciseMap.get(exCode);
        if (!ex) {
          ex = {
            exerciseCode: exCode,
            exerciseTitle: exTitle,
            evaluations: 0,
            totalTokens: 0,
            estimatedCostUsd: 0
          };
          exerciseMap.set(exCode, ex);
        }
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
      }

      let totalCreditsDeducted = 0;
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

        const dateKey = tx.createdAt.toISOString().slice(0, 10);
        const dayBucket = getOrCreateDaily(dateKey);
        dayBucket.creditsDeducted += deducted;

        if (txModel) {
          const pm = providerModelMap.get(`${txModel.provider}::${txModel.model}`);
          if (pm) {
            pm.creditsDeducted += deducted;
          }
        }
      }

      const creditUsdValue = billing.creditUsdValue;
      const totalEstimatedCostRounded = roundUsd(totalEstimatedCostUsd);
      const totalBilledValueUsd = roundUsd(totalCreditsDeducted * creditUsdValue);
      const estimatedNetProfitUsd = roundUsd(
        totalBilledValueUsd - totalEstimatedCostRounded
      );
      const estimatedMarginPercent =
        totalBilledValueUsd > 0
          ? Number(((estimatedNetProfitUsd / totalBilledValueUsd) * 100).toFixed(2))
          : 0;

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
        availableModels,
        summary: {
          totalEvaluations: filteredReports.length,
          totalPromptTokens,
          totalCompletionTokens,
          totalTokens,
          avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0,
          totalCreditsDeducted,
          totalEstimatedCostUsd: totalEstimatedCostRounded,
          totalBilledValueUsd,
          estimatedNetProfitUsd,
          estimatedMarginPercent,
          creditUsdValue,
          markupPercent: billing.markupPercent,
          vatReferencePercent: 14
        },
        byProviderModel,
        byExercise,
        daily
      };
    }
  );
}
