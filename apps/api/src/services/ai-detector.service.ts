import { type AiDetectionStatus, type PlatformIntegrityConfig, type User } from '@prisma/client';
import {
  AI_DETECTION_JSON_SCHEMA,
  AiDetectionResultSchema,
  SOW_AI_DETECTION_DISCLAIMER,
  UpdateIntegrityConfigSchema,
  type AiDetectionFlaggedSection,
  type AiDetectionLocalMetrics,
  type AiDetectionReportView,
  type AiDetectionResult,
  type AiDetectionSignalType,
  type AiDetectionVerdict,
  type PlatformIntegrityConfigView
} from '@edumenai/shared';
import { extractAndParseJson } from '../ai-gateway/evaluation.pipeline.js';
import { invokeAiModel } from '../ai-gateway/index.js';
import { appCache } from '../lib/cache.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import {
  calculateAiCreditCost,
  deductCreditsForAiUsage,
  getBillingConfig
} from './credits.service.js';
import { HttpError } from './exercise.service.js';
import { sendTeacherAiIntegrityAlert } from './telegram.service.js';

const DEFAULT_INTEGRITY_CONFIG: PlatformIntegrityConfigView = {
  aiDetectorEnabled: true,
  sensitivityThreshold: 65,
  minWordCount: 50,
  includeInInstructorPdf: true,
  alertTeacherOnTelegram: false,
  updatedAt: null
};

const CLICHE_PHRASES: readonly string[] = [
  'in conclusion',
  'furthermore',
  'moreover',
  "in today's world",
  "in today's society",
  'delve',
  'tapestry',
  'testament',
  'it is worth noting',
  'plays a vital role',
  'plays a crucial role',
  'multifaceted',
  'undoubtedly',
  'additionally',
  'consequently',
  'on the other hand',
  'in summary',
  'to sum up',
  'needless to say',
  'pivotal',
  'foster'
] as const;

const PROCESSING_STALE_MS = 2 * 60 * 1000;
const SWEEP_STALE_MS = 5 * 60 * 1000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;
const MAX_BACKGROUND_SCREENINGS = 2;

/** Report IDs that are queued or running in THIS process (dedupes double triggers). */
const queuedScreeningReportIds = new Set<string>();
const backgroundScreeningQueue: string[] = [];
let activeBackgroundScreenings = 0;
let sweeperTimer: ReturnType<typeof setInterval> | null = null;

function pumpBackgroundScreeningQueue(): void {
  while (
    activeBackgroundScreenings < MAX_BACKGROUND_SCREENINGS &&
    backgroundScreeningQueue.length > 0
  ) {
    const reportId = backgroundScreeningQueue.shift()!;
    activeBackgroundScreenings += 1;
    void runAiContentScreeningForReport(reportId)
      .catch((err: unknown) => {
        logger.warn({ err, reportId }, 'Background AI content screening execution rejected');
      })
      .finally(() => {
        activeBackgroundScreenings = Math.max(0, activeBackgroundScreenings - 1);
        queuedScreeningReportIds.delete(reportId);
        pumpBackgroundScreeningQueue();
      });
  }
}

function enqueueBackgroundScreening(reportId: string): void {
  if (queuedScreeningReportIds.has(reportId)) return;
  queuedScreeningReportIds.add(reportId);
  backgroundScreeningQueue.push(reportId);
  pumpBackgroundScreeningQueue();
}

/**
 * Resets reports stuck in PENDING/PROCESSING for more than 5 minutes (e.g. after a restart/deploy)
 * to FAILED so instructors can Re-Scan them. Reports still tracked by this process are left alone.
 */
export async function sweepStaleAiScreenings(): Promise<number> {
  const cutoff = new Date(Date.now() - SWEEP_STALE_MS);
  try {
    const stale = await prisma.evaluationReport.findMany({
      where: {
        OR: [
          { aiDetectionStatus: 'PROCESSING', aiDetectedAt: { lt: cutoff } },
          { aiDetectionStatus: 'PROCESSING', aiDetectedAt: null, createdAt: { lt: cutoff } },
          { aiDetectionStatus: 'PENDING', aiDetectedAt: { lt: cutoff } },
          { aiDetectionStatus: 'PENDING', aiDetectedAt: null, createdAt: { lt: cutoff } }
        ]
      },
      select: { id: true },
      take: 200
    });
    const staleIds = stale.map((r) => r.id).filter((id) => !queuedScreeningReportIds.has(id));
    if (staleIds.length === 0) return 0;
    const res = await prisma.evaluationReport.updateMany({
      where: {
        id: { in: staleIds },
        aiDetectionStatus: { in: ['PENDING', 'PROCESSING'] }
      },
      data: { aiDetectionStatus: 'FAILED', aiDetectedAt: new Date() }
    });
    if (res.count > 0) {
      logger.warn({ count: res.count }, '[AiDetector] Reset stale PENDING/PROCESSING screenings to FAILED');
    }
    return res.count;
  } catch (err) {
    logger.warn({ err }, '[AiDetector] Stale screening sweep failed');
    return 0;
  }
}

/** Starts the periodic stale-screening sweeper (idempotent). Safe to call from server startup. */
export function startAiDetectorSweeper(): void {
  if (sweeperTimer) return;
  void sweepStaleAiScreenings();
  sweeperTimer = setInterval(() => {
    void sweepStaleAiScreenings();
  }, SWEEP_INTERVAL_MS);
  sweeperTimer.unref?.();
}

function toIntegrityConfigView(row: PlatformIntegrityConfig | null): PlatformIntegrityConfigView {
  if (!row) {
    return { ...DEFAULT_INTEGRITY_CONFIG };
  }
  return {
    aiDetectorEnabled: row.aiDetectorEnabled,
    sensitivityThreshold: row.sensitivityThreshold,
    minWordCount: row.minWordCount,
    includeInInstructorPdf: row.includeInInstructorPdf,
    alertTeacherOnTelegram: row.alertTeacherOnTelegram,
    updatedAt: row.updatedAt.toISOString()
  };
}

export async function getIntegrityConfig(): Promise<PlatformIntegrityConfigView> {
  return appCache.getOrSet('integrity:config', async () => {
    const row = await prisma.platformIntegrityConfig.findUnique({
      where: { key: 'default' }
    });
    return toIntegrityConfigView(row);
  });
}

export async function updateIntegrityConfig(
  rawInput: unknown
): Promise<PlatformIntegrityConfigView> {
  const input = UpdateIntegrityConfigSchema.parse(rawInput);

  const row = await prisma.platformIntegrityConfig.upsert({
    where: { key: 'default' },
    create: {
      key: 'default',
      aiDetectorEnabled: input.aiDetectorEnabled ?? DEFAULT_INTEGRITY_CONFIG.aiDetectorEnabled,
      sensitivityThreshold:
        input.sensitivityThreshold ?? DEFAULT_INTEGRITY_CONFIG.sensitivityThreshold,
      minWordCount: input.minWordCount ?? DEFAULT_INTEGRITY_CONFIG.minWordCount,
      includeInInstructorPdf:
        input.includeInInstructorPdf ?? DEFAULT_INTEGRITY_CONFIG.includeInInstructorPdf,
      alertTeacherOnTelegram:
        input.alertTeacherOnTelegram ?? DEFAULT_INTEGRITY_CONFIG.alertTeacherOnTelegram
    },
    update: {
      ...(input.aiDetectorEnabled !== undefined
        ? { aiDetectorEnabled: input.aiDetectorEnabled }
        : {}),
      ...(input.sensitivityThreshold !== undefined
        ? { sensitivityThreshold: input.sensitivityThreshold }
        : {}),
      ...(input.minWordCount !== undefined ? { minWordCount: input.minWordCount } : {}),
      ...(input.includeInInstructorPdf !== undefined
        ? { includeInInstructorPdf: input.includeInInstructorPdf }
        : {}),
      ...(input.alertTeacherOnTelegram !== undefined
        ? { alertTeacherOnTelegram: input.alertTeacherOnTelegram }
        : {})
    }
  });

  appCache.del('integrity:config');
  return toIntegrityConfigView(row);
}

export function computeLocalStylometrics(text: string): AiDetectionLocalMetrics {
  const trimmed = String(text || '').trim();
  if (!trimmed) {
    return {
      wordCount: 0,
      sentenceCount: 0,
      paragraphCount: 0,
      avgSentenceLength: 0,
      sentenceLengthStdDev: 0,
      burstinessIndex: 0,
      lexicalDiversity: 0,
      avgWordLength: 0,
      transitionPhraseHits: 0
    };
  }

  const paragraphs = trimmed
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const paragraphCount = Math.max(1, paragraphs.length);

  const words = trimmed.match(/\b[A-Za-z0-9']+\b/g) ?? [];
  const wordCount = words.length;

  const rawSentences = trimmed
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => /\w/.test(s));
  const sentenceWordCounts =
    rawSentences.length > 0
      ? rawSentences.map((s) => (s.match(/\b[A-Za-z0-9']+\b/g) ?? []).length).filter((n) => n > 0)
      : wordCount > 0
        ? [wordCount]
        : [];
  const sentenceCount = sentenceWordCounts.length;

  const avgSentenceLength =
    sentenceCount > 0
      ? Number((sentenceWordCounts.reduce((sum, n) => sum + n, 0) / sentenceCount).toFixed(2))
      : 0;

  let sentenceLengthStdDev = 0;
  if (sentenceCount > 1) {
    const variance =
      sentenceWordCounts.reduce((acc, n) => acc + (n - avgSentenceLength) ** 2, 0) / sentenceCount;
    sentenceLengthStdDev = Number(Math.sqrt(variance).toFixed(2));
  }

  const burstinessIndex =
    avgSentenceLength > 0 ? Number((sentenceLengthStdDev / avgSentenceLength).toFixed(3)) : 0;

  const uniqueWords = new Set(words.map((w) => w.toLowerCase()));
  const lexicalDiversity =
    wordCount > 0 ? Number(Math.min(1, uniqueWords.size / wordCount).toFixed(3)) : 0;

  const totalChars = words.reduce((acc, w) => acc + w.length, 0);
  const avgWordLength = wordCount > 0 ? Number((totalChars / wordCount).toFixed(2)) : 0;

  const lowerText = trimmed.toLowerCase();
  let transitionPhraseHits = 0;
  for (const phrase of CLICHE_PHRASES) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'g');
    const matches = lowerText.match(regex);
    if (matches) {
      transitionPhraseHits += matches.length;
    }
  }

  return {
    wordCount,
    sentenceCount,
    paragraphCount,
    avgSentenceLength,
    sentenceLengthStdDev,
    burstinessIndex,
    lexicalDiversity,
    avgWordLength,
    transitionPhraseHits
  };
}

function clampScore(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 0;
  return Math.min(100, Math.max(0, Math.round(num)));
}

function normalizeConfidence(raw: unknown): 'LOW' | 'MEDIUM' | 'HIGH' {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'LOW' || upper === 'MEDIUM' || upper === 'HIGH') {
    return upper;
  }
  return 'MEDIUM';
}

function normalizeSignalType(raw: unknown): AiDetectionSignalType {
  const lower = String(raw || '').trim().toLowerCase();
  if (
    lower === 'stylometric' ||
    lower === 'burstiness' ||
    lower === 'perplexity' ||
    lower === 'mixed'
  ) {
    return lower;
  }
  return 'mixed';
}

function toReportView(
  row: {
    aiDetectionStatus: AiDetectionStatus | null;
    aiDetectionScore: number | null;
    aiDetectionFlagged: boolean;
    aiDetectionThreshold: number | null;
    aiDetectionProvider: string | null;
    aiDetectionModel: string | null;
    aiDetectionTokens: number | null;
    aiDetectionLatencyMs: number | null;
    aiDetectedAt: Date | null;
    aiDetectionResult: unknown;
  },
  includeInInstructorPdf = true
): AiDetectionReportView {
  const parsed = row.aiDetectionResult
    ? AiDetectionResultSchema.safeParse(row.aiDetectionResult)
    : null;
  return {
    status: row.aiDetectionStatus ?? 'PENDING',
    score: row.aiDetectionScore ?? null,
    flagged: row.aiDetectionFlagged,
    threshold: row.aiDetectionThreshold ?? null,
    includeInInstructorPdf,
    provider: row.aiDetectionProvider ?? null,
    model: row.aiDetectionModel ?? null,
    tokens: row.aiDetectionTokens ?? null,
    latencyMs: row.aiDetectionLatencyMs ?? null,
    detectedAt: row.aiDetectedAt ? row.aiDetectedAt.toISOString() : null,
    result: parsed?.success ? parsed.data : null
  };
}

type IntegrityBillingScope = 'INSTRUCTOR' | 'SELF_STUDY_PLATFORM' | 'ADMIN_PLATFORM';

interface IntegrityPolicySubject {
  instructorId: string | null;
  instructors: Array<{ instructorId: string }>;
  student: { id: string; role: User['role'] } | null;
  exercise: {
    code: string;
    ownerId: string | null;
    isSystemPaperTool: boolean;
    integrityEnabled: boolean;
    owner: { id: string; role: User['role'] } | null;
  };
}

type ReportIntegrityPolicyResult =
  | { allow: true; forcedBilledInstructorId: string | null }
  | { allow: false; throw403: boolean; reason: string };

function collectAttachedInstructorIds(submission: {
  instructorId: string | null;
  instructors: Array<{ instructorId: string }>;
  student: { id: string; role: User['role'] } | null;
}): string[] {
  const ordered: string[] = [];
  const push = (id: string | null | undefined) => {
    const trimmed = id?.trim();
    if (trimmed && !ordered.includes(trimmed)) {
      ordered.push(trimmed);
    }
  };
  for (const row of submission.instructors) {
    push(row.instructorId);
  }
  push(submission.instructorId);
  if (ordered.length === 0 && submission.student?.role === 'INSTRUCTOR') {
    push(submission.student.id);
  }
  return ordered;
}

async function evaluateReportIntegrityPolicy(params: {
  submission: IntegrityPolicySubject;
  config: PlatformIntegrityConfigView;
  manual?: boolean;
  requestedByUser?: User | null;
  isAdminOverride?: boolean;
}): Promise<ReportIntegrityPolicyResult> {
  const { submission, config, manual, requestedByUser, isAdminOverride } = params;
  const { exercise } = submission;

  const isInstructorManual = Boolean(manual && requestedByUser?.role === 'INSTRUCTOR');
  const isAdminManual = Boolean(
    manual && (isAdminOverride || requestedByUser?.role === 'ADMIN')
  );
  const isWritingPaperGrader =
    exercise.isSystemPaperTool && exercise.code === 'universal-paper-writing';
  const isInstructorOwnedExercise =
    !exercise.isSystemPaperTool &&
    exercise.ownerId !== null &&
    exercise.owner?.role === 'INSTRUCTOR';

  if (isInstructorManual) {
    return { allow: true, forcedBilledInstructorId: null };
  }

  if (isAdminManual) {
    if (!config.aiDetectorEnabled) {
      return {
        allow: false,
        throw403: true,
        reason: 'AI Content Detector is currently disabled in Platform Integrity settings.'
      };
    }
    return { allow: true, forcedBilledInstructorId: null };
  }

  if (isWritingPaperGrader) {
    const attachedInstructorIds = collectAttachedInstructorIds(submission);
    if (attachedInstructorIds.length > 0) {
      const optedInRows = await prisma.paperGraderInstructorSetting.findMany({
        where: {
          instructorId: { in: attachedInstructorIds },
          skill: 'WRITING',
          integrityEnabled: true
        },
        select: { instructorId: true }
      });
      const optedInSet = new Set(optedInRows.map((row) => row.instructorId));
      const optedInId = attachedInstructorIds.find((id) => optedInSet.has(id)) ?? null;
      if (optedInId) {
        return { allow: true, forcedBilledInstructorId: optedInId };
      }
      return {
        allow: false,
        throw403: false,
        reason:
          'Academic Integrity AI screening is disabled by the selected instructor(s) for Writing Full-Paper Grader.'
      };
    }

    if (!config.aiDetectorEnabled) {
      return {
        allow: false,
        throw403: false,
        reason: 'AI content screening is disabled in Platform Integrity settings.'
      };
    }
    if (exercise.integrityEnabled === false) {
      return {
        allow: false,
        throw403: false,
        reason: 'Academic Integrity AI screening is disabled for Writing Full-Paper Grader.'
      };
    }
    return { allow: true, forcedBilledInstructorId: null };
  }

  if (isInstructorOwnedExercise) {
    if (exercise.integrityEnabled === false) {
      return {
        allow: false,
        throw403: false,
        reason: 'Academic Integrity AI screening is disabled for this exercise.'
      };
    }
    return { allow: true, forcedBilledInstructorId: null };
  }

  if (!config.aiDetectorEnabled) {
    return {
      allow: false,
      throw403: false,
      reason: 'AI content screening is disabled in Platform Integrity settings.'
    };
  }
  if (exercise.integrityEnabled === false) {
    return {
      allow: false,
      throw403: false,
      reason: 'Academic Integrity AI screening is disabled for this exercise.'
    };
  }
  return { allow: true, forcedBilledInstructorId: null };
}

async function resolveIntegrityBillingTarget(params: {
  manual?: boolean;
  requestedByUser?: User | null;
  isAdminOverride?: boolean;
  forcedBilledInstructorId?: string | null;
  submissionInstructorId?: string | null;
  submissionInstructorIds?: string[];
  exerciseOwnerId?: string | null;
}): Promise<{ scope: IntegrityBillingScope; billedInstructor: User | null }> {
  if (params.manual && (params.isAdminOverride || params.requestedByUser?.role === 'ADMIN')) {
    return { scope: 'ADMIN_PLATFORM', billedInstructor: null };
  }

  if (params.manual && params.requestedByUser?.role === 'INSTRUCTOR') {
    return { scope: 'INSTRUCTOR', billedInstructor: params.requestedByUser };
  }

  if (params.forcedBilledInstructorId) {
    const forcedUser = await prisma.user.findUnique({
      where: { id: params.forcedBilledInstructorId }
    });
    if (forcedUser && forcedUser.role === 'INSTRUCTOR') {
      return { scope: 'INSTRUCTOR', billedInstructor: forcedUser };
    }
  }

  const candidateIds: string[] = [];
  const pushCandidate = (id: string | null | undefined) => {
    const trimmed = id?.trim();
    if (trimmed && !candidateIds.includes(trimmed)) {
      candidateIds.push(trimmed);
    }
  };
  pushCandidate(params.submissionInstructorId);
  pushCandidate(params.exerciseOwnerId);
  for (const id of params.submissionInstructorIds ?? []) {
    pushCandidate(id);
  }

  for (const candidateId of candidateIds) {
    const ownerUser = await prisma.user.findUnique({
      where: { id: candidateId }
    });
    if (ownerUser && ownerUser.role === 'INSTRUCTOR') {
      return { scope: 'INSTRUCTOR', billedInstructor: ownerUser };
    }
  }

  return { scope: 'SELF_STUDY_PLATFORM', billedInstructor: null };
}

export async function runAiContentScreeningForReport(
  reportId: string,
  options?: {
    manual?: boolean;
    suppressTelegram?: boolean;
    requestedByUser?: User | null;
    isAdminOverride?: boolean;
  }
): Promise<AiDetectionReportView> {
  const record = await prisma.evaluationReport.findUnique({
    where: { id: reportId },
    include: {
      submission: {
        include: {
          exercise: {
            include: {
              owner: {
                select: { id: true, role: true }
              }
            }
          },
          student: {
            select: {
              id: true,
              role: true,
              phone: true,
              telegramId: true,
              parentPhone: true,
              parentTelegramId: true
            }
          },
          instructors: {
            orderBy: { createdAt: 'asc' },
            select: { instructorId: true }
          }
        }
      }
    }
  });

  if (!record) {
    throw new HttpError(404, `Evaluation report "${reportId}" not found.`, 'REPORT_NOT_FOUND');
  }

  const config = await getIntegrityConfig();
  const policy = await evaluateReportIntegrityPolicy({
    submission: record.submission,
    config,
    manual: options?.manual,
    requestedByUser: options?.requestedByUser ?? null,
    isAdminOverride: options?.isAdminOverride ?? false
  });

  if (!policy.allow) {
    if (policy.throw403) {
      throw new HttpError(403, policy.reason, 'AI_DETECTOR_DISABLED');
    }

    const skippedMetrics = computeLocalStylometrics(record.submission.finalText);
    const skippedResult: AiDetectionResult = {
      verdict: 'INSUFFICIENT_TEXT',
      confidence: 'LOW',
      overallProbability: 0,
      stylometricScore: 0,
      burstinessScore: 0,
      perplexityScore: 0,
      localMetrics: skippedMetrics,
      summary: policy.reason,
      flaggedSections: [],
      disclaimer: SOW_AI_DETECTION_DISCLAIMER
    };

    const saved = await prisma.evaluationReport.update({
      where: { id: record.id },
      data: {
        aiDetectionStatus: 'SKIPPED',
        aiDetectionScore: null,
        aiDetectionFlagged: false,
        aiDetectionThreshold: config.sensitivityThreshold,
        aiDetectionResult: skippedResult as never,
        aiDetectionProvider: null,
        aiDetectionModel: null,
        aiDetectionTokens: null,
        aiDetectionPromptTokens: null,
        aiDetectionCompletionTokens: null,
        aiDetectionCostUsd: 0,
        aiDetectionCreditsCharged: 0,
        aiDetectionBillingScope: null,
        aiDetectionBilledUserId: null,
        aiDetectionLatencyMs: null,
        aiDetectedAt: new Date()
      }
    });

    return toReportView(saved, config.includeInInstructorPdf);
  }

  if (
    record.aiDetectionStatus === 'PROCESSING' &&
    record.aiDetectedAt &&
    Date.now() - record.aiDetectedAt.getTime() < PROCESSING_STALE_MS
  ) {
    return toReportView(record, config.includeInInstructorPdf);
  }

  const localMetrics = computeLocalStylometrics(record.submission.finalText);

  if (localMetrics.wordCount < config.minWordCount) {
    const skippedResult: AiDetectionResult = {
      verdict: 'INSUFFICIENT_TEXT',
      confidence: 'LOW',
      overallProbability: 0,
      stylometricScore: 0,
      burstinessScore: 0,
      perplexityScore: 0,
      localMetrics,
      summary: `Submission contains ${localMetrics.wordCount} words, which is below the ${config.minWordCount}-word threshold required for statistical AI screening.`,
      flaggedSections: [],
      disclaimer: SOW_AI_DETECTION_DISCLAIMER
    };

    const saved = await prisma.evaluationReport.update({
      where: { id: record.id },
      data: {
        aiDetectionStatus: 'SKIPPED',
        aiDetectionScore: null,
        aiDetectionFlagged: false,
        aiDetectionThreshold: config.sensitivityThreshold,
        aiDetectionResult: skippedResult as never,
        aiDetectionProvider: null,
        aiDetectionModel: null,
        aiDetectionTokens: null,
        aiDetectionPromptTokens: null,
        aiDetectionCompletionTokens: null,
        aiDetectionCostUsd: 0,
        aiDetectionCreditsCharged: 0,
        aiDetectionBillingScope: null,
        aiDetectionBilledUserId: null,
        aiDetectionLatencyMs: null,
        aiDetectedAt: new Date()
      }
    });

    return toReportView(saved, config.includeInInstructorPdf);
  }

  const [{ scope: billingScope, billedInstructor }, billingConfig] = await Promise.all([
    resolveIntegrityBillingTarget({
      manual: options?.manual,
      requestedByUser: options?.requestedByUser ?? null,
      isAdminOverride: options?.isAdminOverride ?? false,
      forcedBilledInstructorId: policy.forcedBilledInstructorId,
      submissionInstructorId: record.submission.instructorId,
      submissionInstructorIds: record.submission.instructors.map((i) => i.instructorId),
      exerciseOwnerId: record.submission.exercise.ownerId
    }),
    getBillingConfig()
  ]);

  if (billingScope === 'INSTRUCTOR' && billedInstructor) {
    const freshInstructor = await prisma.user.findUnique({
      where: { id: billedInstructor.id },
      select: { creditBalance: true }
    });
    const freshBalance = freshInstructor?.creditBalance ?? billedInstructor.creditBalance;

    if (billingConfig.enforceCredits && freshBalance <= 0) {
      if (options?.manual) {
        throw new HttpError(
          402,
          'Insufficient instructor credits remaining to run Academic Integrity AI screening. Please top up your credit balance.',
          'INSUFFICIENT_CREDITS'
        );
      }

      const insufficientResult: AiDetectionResult = {
        verdict: 'INSUFFICIENT_TEXT',
        confidence: 'LOW',
        overallProbability: 0,
        stylometricScore: 0,
        burstinessScore: 0,
        perplexityScore: 0,
        localMetrics,
        summary:
          'Academic Integrity AI screening was skipped because the instructor credit balance is 0. Top up credits and click Re-Scan to analyze this submission.',
        flaggedSections: [],
        disclaimer: SOW_AI_DETECTION_DISCLAIMER
      };

      const saved = await prisma.evaluationReport.update({
        where: { id: record.id },
        data: {
          aiDetectionStatus: 'SKIPPED',
          aiDetectionScore: null,
          aiDetectionFlagged: false,
          aiDetectionThreshold: config.sensitivityThreshold,
          aiDetectionResult: insufficientResult as never,
          aiDetectionProvider: null,
          aiDetectionModel: null,
          aiDetectionTokens: null,
          aiDetectionPromptTokens: null,
          aiDetectionCompletionTokens: null,
          aiDetectionCostUsd: 0,
          aiDetectionCreditsCharged: 0,
          aiDetectionBillingScope: 'INSTRUCTOR',
          aiDetectionBilledUserId: billedInstructor.id,
          aiDetectionLatencyMs: null,
          aiDetectedAt: new Date()
        }
      });

      return toReportView(saved, config.includeInInstructorPdf);
    }
  }

  // Atomic status lock: only one concurrent scan may move this report into PROCESSING (prevents Re-Scan double billing).
  const lockCutoff = new Date(Date.now() - PROCESSING_STALE_MS);
  const lock = await prisma.evaluationReport.updateMany({
    where: {
      id: record.id,
      OR: [
        { aiDetectionStatus: null },
        { aiDetectionStatus: { not: 'PROCESSING' } },
        { aiDetectionStatus: 'PROCESSING', aiDetectedAt: null },
        { aiDetectionStatus: 'PROCESSING', aiDetectedAt: { lt: lockCutoff } }
      ]
    },
    data: {
      aiDetectionStatus: 'PROCESSING',
      aiDetectedAt: new Date()
    }
  });
  if (lock.count === 0) {
    const current = await prisma.evaluationReport.findUnique({ where: { id: record.id } });
    return toReportView(current ?? record, config.includeInInstructorPdf);
  }

  const systemPrompt = `You are an ESL-aware academic integrity screening assistant.
Analyze the student response objectively for statistical signals of AI generation or heavy AI rewriting across three dimensions:
1. stylometric_score (0-100): formulaic LLM transition density, generic phrasing, uniform register.
2. burstiness_score (0-100): unnatural sentence-length uniformity vs. natural human structural rhythm.
3. perplexity_score (0-100): overly predictable token transitions and polished syntactic perfection vs. authentic human variation.

CRITICAL ESL CALIBRATION RULES:
- ESL learners (A2-B2) often use taught sentence starters ("In conclusion", "Firstly", "Moreover") and short simple sentences. Do NOT flag ordinary ESL student writing as AI without strong multi-signal evidence of sudden native-level polish, unprompted academic clichés, or hyper-uniform syntax.
- Authentic spelling slips, slightly awkward prepositions, and uneven sentence rhythm are strong human indicators.
- Return a balanced probabilistic estimate (0-100), not certainty. Output strict JSON matching the schema.`;

  const userPrompt = [
    `Exercise: ${record.submission.exercise.title}`,
    `Task Prompt: ${record.submission.taskPrompt.slice(0, 800)}`,
    '',
    'Deterministic Local Stylometrics:',
    `- Word count: ${localMetrics.wordCount}`,
    `- Sentence count: ${localMetrics.sentenceCount}`,
    `- Paragraph count: ${localMetrics.paragraphCount}`,
    `- Avg sentence length: ${localMetrics.avgSentenceLength} words (stdDev: ${localMetrics.sentenceLengthStdDev}, burstiness CV: ${localMetrics.burstinessIndex})`,
    `- Lexical diversity: ${localMetrics.lexicalDiversity}`,
    `- Transition phrase hits: ${localMetrics.transitionPhraseHits}`,
    '',
    'Student Response:',
    record.submission.finalText
  ].join('\n');

  try {
    const aiRes = await invokeAiModel({
      taskType: 'ai_detection',
      operationName: 'AiContentScreening',
      systemPrompt,
      userPrompt,
      jsonSchema: AI_DETECTION_JSON_SCHEMA as unknown as Record<string, unknown>,
      schemaName: 'ai_content_screening',
      temperature: 0.0,
      maxOutputTokens: 2048
    });

    const rawJson = extractAndParseJson(aiRes.text, aiRes.provider, aiRes.model);
    const overallProbability = clampScore(rawJson.overall_probability);
    const stylometricScore = clampScore(rawJson.stylometric_score);
    const burstinessScore = clampScore(rawJson.burstiness_score);
    const perplexityScore = clampScore(rawJson.perplexity_score);
    const confidence = normalizeConfidence(rawJson.confidence);

    const flagged = overallProbability >= config.sensitivityThreshold;
    const mixedFloor = Math.max(40, config.sensitivityThreshold - 15);
    const verdict: AiDetectionVerdict = flagged
      ? 'FLAGGED_AI_ASSISTED'
      : overallProbability >= mixedFloor
        ? 'MIXED_SIGNALS'
        : 'LIKELY_HUMAN';

    const rawSections = Array.isArray(rawJson.flagged_sections) ? rawJson.flagged_sections : [];
    const flaggedSections: AiDetectionFlaggedSection[] = [];
    for (const item of rawSections.slice(0, 5)) {
      if (!item || typeof item !== 'object') continue;
      const sec = item as Record<string, unknown>;
      const excerpt = String(sec.excerpt || '').trim().slice(0, 600);
      const reason = String(sec.reason || '').trim().slice(0, 400);
      if (!excerpt || !reason) continue;
      flaggedSections.push({
        excerpt,
        probability: clampScore(sec.probability),
        signalType: normalizeSignalType(sec.signal_type),
        reason
      });
    }

    const summary =
      typeof rawJson.summary === 'string' && rawJson.summary.trim()
        ? rawJson.summary.trim()
        : `Estimated ${overallProbability}% probabilistic AI-assistance signal.`;

    const result: AiDetectionResult = {
      verdict,
      confidence,
      overallProbability,
      stylometricScore,
      burstinessScore,
      perplexityScore,
      localMetrics,
      summary,
      flaggedSections,
      disclaimer: SOW_AI_DETECTION_DISCLAIMER
    };

    const promptTokens = aiRes.usage.promptTokens ?? null;
    const completionTokens = aiRes.usage.completionTokens ?? null;
    const totalTokens = aiRes.usage.totalTokens ?? null;

    let creditsCharged = 0;
    let estimatedCostUsd: number | null = null;
    let billedUserId: string | null = null;

    if (billingScope === 'INSTRUCTOR' && billedInstructor) {
      billedUserId = billedInstructor.id;
      try {
        const deduction = await deductCreditsForAiUsage({
          studentUser: billedInstructor,
          directBilledUserId: billedInstructor.id,
          submissionId: record.submissionId,
          provider: aiRes.provider,
          model: aiRes.model,
          promptTokens,
          completionTokens,
          tokensUsed: totalTokens ?? 0,
          operation: 'ai_detection'
        });
        creditsCharged = deduction.creditsDeducted;
        estimatedCostUsd = deduction.estimatedCostUsd;
      } catch (billingErr: unknown) {
        logger.warn(
          { err: billingErr, reportId: record.id, instructorId: billedInstructor.id },
          'Failed to deduct Academic Integrity credits from instructor'
        );
        const fallbackCost = await calculateAiCreditCost({
          provider: aiRes.provider,
          model: aiRes.model,
          promptTokens,
          completionTokens,
          totalTokens,
          config: billingConfig
        });
        estimatedCostUsd = fallbackCost.estimatedCostUsd;
      }
    } else {
      const platformCost = await calculateAiCreditCost({
        provider: aiRes.provider,
        model: aiRes.model,
        promptTokens,
        completionTokens,
        totalTokens,
        config: billingConfig
      });
      estimatedCostUsd = platformCost.estimatedCostUsd;
      creditsCharged = 0;
    }

    const saved = await prisma.evaluationReport.update({
      where: { id: record.id },
      data: {
        aiDetectionStatus: 'COMPLETED',
        aiDetectionScore: overallProbability,
        aiDetectionFlagged: flagged,
        aiDetectionThreshold: config.sensitivityThreshold,
        aiDetectionResult: result as never,
        aiDetectionProvider: aiRes.provider,
        aiDetectionModel: aiRes.model,
        aiDetectionTokens: totalTokens,
        aiDetectionPromptTokens: promptTokens,
        aiDetectionCompletionTokens: completionTokens,
        aiDetectionCostUsd: estimatedCostUsd,
        aiDetectionCreditsCharged: creditsCharged,
        aiDetectionBillingScope: billingScope,
        aiDetectionBilledUserId: billedUserId,
        aiDetectionLatencyMs: aiRes.latencyMs,
        aiDetectedAt: new Date()
      }
    });

    appCache.delPrefix('metrics:');

    if (
      flagged &&
      config.alertTeacherOnTelegram &&
      !record.submission.isPreview &&
      !options?.suppressTelegram
    ) {
      const ownerId =
        policy.forcedBilledInstructorId ??
        record.submission.instructorId ??
        record.submission.exercise.ownerId ??
        record.submission.instructors[0]?.instructorId ??
        null;
      await sendTeacherAiIntegrityAlert({
        studentName: record.submission.studentName,
        studentTelegramId: record.submission.student?.telegramId ?? null,
        studentPhone: record.submission.student?.phone ?? null,
        parentTelegramId: record.submission.student?.parentTelegramId ?? null,
        parentPhone: record.submission.student?.parentPhone ?? null,
        exerciseTitle: record.submission.exercise.title,
        score: overallProbability,
        threshold: config.sensitivityThreshold,
        summary,
        reportId: record.id,
        ownerId
      }).catch((tgErr: unknown) => {
        logger.warn({ err: tgErr, reportId: record.id }, 'Failed sending teacher AI integrity alert');
      });
    }

    return toReportView(saved, config.includeInInstructorPdf);
  } catch (err: unknown) {
    const errorMessage =
      err instanceof Error ? err.message.slice(0, 300) : 'Background AI screening failed.';
    logger.warn({ err, reportId: record.id }, 'AI content screening failed');

    const failedResult: AiDetectionResult = {
      verdict: 'INSUFFICIENT_TEXT',
      confidence: 'LOW',
      overallProbability: 0,
      stylometricScore: 0,
      burstinessScore: 0,
      perplexityScore: 0,
      localMetrics,
      summary: 'Automated AI content screening encountered a temporary error.',
      flaggedSections: [],
      disclaimer: SOW_AI_DETECTION_DISCLAIMER,
      errorMessage
    };

    const saved = await prisma.evaluationReport.update({
      where: { id: record.id },
      data: {
        aiDetectionStatus: 'FAILED',
        aiDetectionScore: null,
        aiDetectionFlagged: false,
        aiDetectionThreshold: config.sensitivityThreshold,
        aiDetectionResult: failedResult as never,
        aiDetectedAt: new Date()
      }
    });

    return toReportView(saved, config.includeInInstructorPdf);
  }
}

export async function triggerBackgroundAiScreening(reportId: string): Promise<void> {
  const [config, report] = await Promise.all([
    getIntegrityConfig(),
    prisma.evaluationReport.findUnique({
      where: { id: reportId },
      select: {
        id: true,
        submission: {
          select: {
            instructorId: true,
            instructors: {
              orderBy: { createdAt: 'asc' },
              select: { instructorId: true }
            },
            student: {
              select: { id: true, role: true }
            },
            exercise: {
              select: {
                code: true,
                ownerId: true,
                isSystemPaperTool: true,
                integrityEnabled: true,
                owner: {
                  select: { id: true, role: true }
                }
              }
            }
          }
        }
      }
    })
  ]);

  if (!report) {
    return;
  }

  const policy = await evaluateReportIntegrityPolicy({
    submission: report.submission,
    config
  });
  if (!policy.allow) {
    return;
  }

  await prisma.evaluationReport.update({
    where: { id: reportId },
    data: {
      aiDetectionStatus: 'PENDING'
    }
  });

  startAiDetectorSweeper();
  enqueueBackgroundScreening(reportId);
}

export async function buildSkippedStatelessAiDetection(params: {
  studentText: string;
  summary: string;
  config?: PlatformIntegrityConfigView;
}): Promise<AiDetectionReportView> {
  const config = params.config ?? (await getIntegrityConfig());
  const localMetrics = computeLocalStylometrics(params.studentText);
  return {
    status: 'SKIPPED',
    score: null,
    flagged: false,
    threshold: config.sensitivityThreshold,
    includeInInstructorPdf: config.includeInInstructorPdf,
    provider: null,
    model: null,
    tokens: null,
    latencyMs: null,
    detectedAt: new Date().toISOString(),
    result: {
      verdict: 'INSUFFICIENT_TEXT',
      confidence: 'LOW',
      overallProbability: 0,
      stylometricScore: 0,
      burstinessScore: 0,
      perplexityScore: 0,
      localMetrics,
      summary: params.summary,
      flaggedSections: [],
      disclaimer: SOW_AI_DETECTION_DISCLAIMER
    }
  };
}

export async function runStatelessAiDetection(params: {
  studentText: string;
  taskPrompt?: string;
  exerciseTitle: string;
  billableUser: User;
  bypassGlobalDisable?: boolean;
}): Promise<{
  aiDetection: AiDetectionReportView;
  creditsDeducted: number;
  balanceAfter: number;
  isLowCredit: boolean;
}> {
  const config = await getIntegrityConfig();
  const localMetrics = computeLocalStylometrics(params.studentText);

  const freshUser = await prisma.user.findUnique({
    where: { id: params.billableUser.id },
    select: { creditBalance: true }
  });
  const currentBalance = freshUser?.creditBalance ?? params.billableUser.creditBalance;

  if (!config.aiDetectorEnabled && !params.bypassGlobalDisable) {
    return {
      aiDetection: await buildSkippedStatelessAiDetection({
        studentText: params.studentText,
        summary: 'AI content screening is disabled in Platform Integrity settings.',
        config
      }),
      creditsDeducted: 0,
      balanceAfter: currentBalance,
      isLowCredit: false
    };
  }

  const billingConfig = await getBillingConfig();

  if (
    billingConfig.enforceCredits &&
    params.billableUser.role !== 'ADMIN' &&
    currentBalance <= 0
  ) {
    const noCreditsResult: AiDetectionResult = {
      verdict: 'INSUFFICIENT_TEXT',
      confidence: 'LOW',
      overallProbability: 0,
      stylometricScore: 0,
      burstinessScore: 0,
      perplexityScore: 0,
      localMetrics,
      summary:
        'AI content screening was skipped because the credit balance is 0. Top up credits to run this check.',
      flaggedSections: [],
      disclaimer: SOW_AI_DETECTION_DISCLAIMER
    };
    return {
      aiDetection: {
        status: 'SKIPPED',
        score: null,
        flagged: false,
        threshold: config.sensitivityThreshold,
        includeInInstructorPdf: config.includeInInstructorPdf,
        provider: null,
        model: null,
        tokens: null,
        latencyMs: null,
        detectedAt: new Date().toISOString(),
        result: noCreditsResult
      },
      creditsDeducted: 0,
      balanceAfter: currentBalance,
      isLowCredit: true
    };
  }

  if (localMetrics.wordCount < config.minWordCount) {
    const skippedResult: AiDetectionResult = {
      verdict: 'INSUFFICIENT_TEXT',
      confidence: 'LOW',
      overallProbability: 0,
      stylometricScore: 0,
      burstinessScore: 0,
      perplexityScore: 0,
      localMetrics,
      summary: `Submission contains ${localMetrics.wordCount} words, which is below the ${config.minWordCount}-word threshold required for statistical AI screening.`,
      flaggedSections: [],
      disclaimer: SOW_AI_DETECTION_DISCLAIMER
    };

    return {
      aiDetection: {
        status: 'SKIPPED',
        score: null,
        flagged: false,
        threshold: config.sensitivityThreshold,
        includeInInstructorPdf: config.includeInInstructorPdf,
        provider: null,
        model: null,
        tokens: null,
        latencyMs: null,
        detectedAt: new Date().toISOString(),
        result: skippedResult
      },
      creditsDeducted: 0,
      balanceAfter: currentBalance,
      isLowCredit: currentBalance <= billingConfig.lowCreditThreshold
    };
  }

  const systemPrompt = `You are an ESL-aware academic integrity screening assistant.
Analyze the student response objectively for statistical signals of AI generation or heavy AI rewriting across three dimensions:
1. stylometric_score (0-100): formulaic LLM transition density, generic phrasing, uniform register.
2. burstiness_score (0-100): unnatural sentence-length uniformity vs. natural human structural rhythm.
3. perplexity_score (0-100): overly predictable token transitions and polished syntactic perfection vs. authentic human variation.

CRITICAL ESL CALIBRATION RULES:
- ESL learners (A2-B2) often use taught sentence starters ("In conclusion", "Firstly", "Moreover") and short simple sentences. Do NOT flag ordinary ESL student writing as AI without strong multi-signal evidence of sudden native-level polish, unprompted academic clichés, or hyper-uniform syntax.
- Authentic spelling slips, slightly awkward prepositions, and uneven sentence rhythm are strong human indicators.
- Return a balanced probabilistic estimate (0-100), not certainty. Output strict JSON matching the schema.`;

  const userPrompt = [
    `Exercise: ${params.exerciseTitle}`,
    `Task Prompt: ${String(params.taskPrompt || '').slice(0, 800)}`,
    '',
    'Deterministic Local Stylometrics:',
    `- Word count: ${localMetrics.wordCount}`,
    `- Sentence count: ${localMetrics.sentenceCount}`,
    `- Paragraph count: ${localMetrics.paragraphCount}`,
    `- Avg sentence length: ${localMetrics.avgSentenceLength} words (stdDev: ${localMetrics.sentenceLengthStdDev}, burstiness CV: ${localMetrics.burstinessIndex})`,
    `- Lexical diversity: ${localMetrics.lexicalDiversity}`,
    `- Transition phrase hits: ${localMetrics.transitionPhraseHits}`,
    '',
    'Student Response:',
    params.studentText
  ].join('\n');

  try {
    const aiRes = await invokeAiModel({
      taskType: 'ai_detection',
      operationName: 'StatelessAiContentScreening',
      systemPrompt,
      userPrompt,
      jsonSchema: AI_DETECTION_JSON_SCHEMA as unknown as Record<string, unknown>,
      schemaName: 'ai_content_screening',
      temperature: 0.0,
      maxOutputTokens: 2048
    });

    const rawJson = extractAndParseJson(aiRes.text, aiRes.provider, aiRes.model);
    const overallProbability = clampScore(rawJson.overall_probability);
    const stylometricScore = clampScore(rawJson.stylometric_score);
    const burstinessScore = clampScore(rawJson.burstiness_score);
    const perplexityScore = clampScore(rawJson.perplexity_score);
    const confidence = normalizeConfidence(rawJson.confidence);

    const flagged = overallProbability >= config.sensitivityThreshold;
    const mixedFloor = Math.max(40, config.sensitivityThreshold - 15);
    const verdict: AiDetectionVerdict = flagged
      ? 'FLAGGED_AI_ASSISTED'
      : overallProbability >= mixedFloor
        ? 'MIXED_SIGNALS'
        : 'LIKELY_HUMAN';

    const rawSections = Array.isArray(rawJson.flagged_sections) ? rawJson.flagged_sections : [];
    const flaggedSections: AiDetectionFlaggedSection[] = [];
    for (const item of rawSections.slice(0, 5)) {
      if (!item || typeof item !== 'object') continue;
      const sec = item as Record<string, unknown>;
      const excerpt = String(sec.excerpt || '').trim().slice(0, 600);
      const reason = String(sec.reason || '').trim().slice(0, 400);
      if (!excerpt || !reason) continue;
      flaggedSections.push({
        excerpt,
        probability: clampScore(sec.probability),
        signalType: normalizeSignalType(sec.signal_type),
        reason
      });
    }

    const summary =
      typeof rawJson.summary === 'string' && rawJson.summary.trim()
        ? rawJson.summary.trim()
        : `Estimated ${overallProbability}% probabilistic AI-assistance signal.`;

    const result: AiDetectionResult = {
      verdict,
      confidence,
      overallProbability,
      stylometricScore,
      burstinessScore,
      perplexityScore,
      localMetrics,
      summary,
      flaggedSections,
      disclaimer: SOW_AI_DETECTION_DISCLAIMER
    };

    const promptTokens = aiRes.usage.promptTokens ?? null;
    const completionTokens = aiRes.usage.completionTokens ?? null;
    const totalTokens = aiRes.usage.totalTokens ?? null;

    let creditsDeducted = 0;
    let balanceAfter = currentBalance;
    let isLowCredit = currentBalance <= billingConfig.lowCreditThreshold;

    try {
      const deduction = await deductCreditsForAiUsage({
        studentUser: params.billableUser,
        directBilledUserId: params.billableUser.id,
        submissionId: null,
        provider: aiRes.provider,
        model: aiRes.model,
        promptTokens,
        completionTokens,
        tokensUsed: totalTokens ?? 0,
        operation: 'partner_api:ai_detection'
      });
      creditsDeducted = deduction.creditsDeducted;
      balanceAfter = deduction.balanceAfter;
      isLowCredit = deduction.isLowCredit;
    } catch (billingErr: unknown) {
      logger.warn(
        { err: billingErr, userId: params.billableUser.id },
        'Failed deducting credits for stateless Partner AI detection'
      );
    }

    return {
      aiDetection: {
        status: 'COMPLETED',
        score: overallProbability,
        flagged,
        threshold: config.sensitivityThreshold,
        includeInInstructorPdf: config.includeInInstructorPdf,
        provider: aiRes.provider,
        model: aiRes.model,
        tokens: totalTokens,
        latencyMs: aiRes.latencyMs,
        detectedAt: new Date().toISOString(),
        result
      },
      creditsDeducted,
      balanceAfter,
      isLowCredit
    };
  } catch (err: unknown) {
    const errorMessage =
      err instanceof Error ? err.message.slice(0, 300) : 'Stateless AI screening failed.';
    logger.warn({ err, userId: params.billableUser.id }, 'Stateless AI content screening failed');

    return {
      aiDetection: {
        status: 'FAILED',
        score: null,
        flagged: false,
        threshold: config.sensitivityThreshold,
        includeInInstructorPdf: config.includeInInstructorPdf,
        provider: null,
        model: null,
        tokens: null,
        latencyMs: null,
        detectedAt: new Date().toISOString(),
        result: {
          verdict: 'INSUFFICIENT_TEXT',
          confidence: 'LOW',
          overallProbability: 0,
          stylometricScore: 0,
          burstinessScore: 0,
          perplexityScore: 0,
          localMetrics,
          summary: 'Automated AI content screening encountered a temporary error.',
          flaggedSections: [],
          disclaimer: SOW_AI_DETECTION_DISCLAIMER,
          errorMessage
        }
      },
      creditsDeducted: 0,
      balanceAfter: currentBalance,
      isLowCredit: currentBalance <= billingConfig.lowCreditThreshold
    };
  }
}
