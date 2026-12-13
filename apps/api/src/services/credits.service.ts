import { Prisma, type PlatformBillingConfig, type User } from '@prisma/client';
import {
  AdminAdjustCreditsSchema,
  UpdateBillingConfigSchema,
  type CreditTransactionView,
  type MyCreditsPayload,
  type PlatformBillingConfigView
} from '@edumenai/shared';
import { appCache } from '../lib/cache.js';
import { logger } from '../lib/logger.js';
import { prisma, TX_OPTIONS } from '../lib/prisma.js';
import { HttpError } from './exercise.service.js';
import { resolveModelPricing } from './openrouter-catalog.service.js';
import { sendLowCreditTelegramAlert } from './telegram.service.js';

const DEFAULT_BILLING_CONFIG: PlatformBillingConfigView = {
  tokensPerCredit: 1000,
  welcomeBonusCredits: 50,
  lowCreditThreshold: 10,
  enforceCredits: false,
  creditUsdValue: 0.002,
  markupPercent: 30,
  instructorModelMode: 'OPEN_CATALOG',
  instructorMaxPricePerMillion: null,
  metricsResetAt: null,
  updatedAt: null
};

const INFLIGHT_RESERVATION_TTL_MS = 60_000;
const MAX_CONCURRENT_USER_AI_CALLS = 3;
const MAX_CONCURRENT_SPONSOR_AI_CALLS = 40;
const pendingCreditReservations = new Map<string, number[]>();

const reservationSweepTimer = setInterval(() => {
  const now = Date.now();
  for (const [userId, expiries] of pendingCreditReservations.entries()) {
    const active = expiries.filter((ts) => ts > now);
    if (active.length === 0) {
      pendingCreditReservations.delete(userId);
    } else if (active.length !== expiries.length) {
      pendingCreditReservations.set(userId, active);
    }
  }
}, 30_000);
reservationSweepTimer.unref();

export function releaseCreditReservation(billableUserId: string): void {
  const existing = pendingCreditReservations.get(billableUserId);
  if (!existing || existing.length === 0) return;
  const now = Date.now();
  const active = existing.filter((ts) => ts > now);
  if (active.length <= 1) {
    pendingCreditReservations.delete(billableUserId);
    return;
  }
  active.shift();
  pendingCreditReservations.set(billableUserId, active);
}

function toBillingConfigView(row: PlatformBillingConfig | null): PlatformBillingConfigView {
  if (!row) {
    return { ...DEFAULT_BILLING_CONFIG };
  }
  return {
    tokensPerCredit: row.tokensPerCredit,
    welcomeBonusCredits: row.welcomeBonusCredits,
    lowCreditThreshold: row.lowCreditThreshold,
    enforceCredits: row.enforceCredits,
    creditUsdValue: row.creditUsdValue,
    markupPercent: row.markupPercent,
    instructorModelMode:
      row.instructorModelMode === 'CURATED_ONLY' ? 'CURATED_ONLY' : 'OPEN_CATALOG',
    instructorMaxPricePerMillion: row.instructorMaxPricePerMillion ?? null,
    metricsResetAt: row.metricsResetAt ? row.metricsResetAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString()
  };
}

function toTransactionView(row: {
  id: string;
  userId: string;
  actorUserId: string | null;
  submissionId: string | null;
  type: CreditTransactionView['type'];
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
  createdAt: Date;
}): CreditTransactionView {
  return {
    id: row.id,
    userId: row.userId,
    actorUserId: row.actorUserId,
    submissionId: row.submissionId,
    type: row.type,
    amount: row.amount,
    balanceAfter: row.balanceAfter,
    tokensUsed: row.tokensUsed,
    provider: row.provider ?? null,
    model: row.model ?? null,
    promptTokens: row.promptTokens ?? null,
    completionTokens: row.completionTokens ?? null,
    estimatedCostUsd: row.estimatedCostUsd ?? null,
    operation: row.operation,
    note: row.note,
    createdAt: row.createdAt.toISOString()
  };
}

export async function getBillingConfig(): Promise<PlatformBillingConfigView> {
  return appCache.getOrSet('billing:config', async () => {
    const row = await prisma.platformBillingConfig.findUnique({
      where: { key: 'default' }
    });
    return toBillingConfigView(row);
  });
}

export async function updateBillingConfig(
  rawInput: unknown
): Promise<PlatformBillingConfigView> {
  const input = UpdateBillingConfigSchema.parse(rawInput);

  const row = await prisma.platformBillingConfig.upsert({
    where: { key: 'default' },
    create: {
      key: 'default',
      tokensPerCredit: input.tokensPerCredit ?? DEFAULT_BILLING_CONFIG.tokensPerCredit,
      welcomeBonusCredits: input.welcomeBonusCredits ?? DEFAULT_BILLING_CONFIG.welcomeBonusCredits,
      lowCreditThreshold: input.lowCreditThreshold ?? DEFAULT_BILLING_CONFIG.lowCreditThreshold,
      enforceCredits: input.enforceCredits ?? DEFAULT_BILLING_CONFIG.enforceCredits,
      creditUsdValue: input.creditUsdValue ?? DEFAULT_BILLING_CONFIG.creditUsdValue,
      markupPercent: input.markupPercent ?? DEFAULT_BILLING_CONFIG.markupPercent,
      instructorModelMode:
        input.instructorModelMode ?? DEFAULT_BILLING_CONFIG.instructorModelMode,
      instructorMaxPricePerMillion:
        input.instructorMaxPricePerMillion ?? DEFAULT_BILLING_CONFIG.instructorMaxPricePerMillion
    },
    update: {
      ...(input.tokensPerCredit !== undefined ? { tokensPerCredit: input.tokensPerCredit } : {}),
      ...(input.welcomeBonusCredits !== undefined
        ? { welcomeBonusCredits: input.welcomeBonusCredits }
        : {}),
      ...(input.lowCreditThreshold !== undefined
        ? { lowCreditThreshold: input.lowCreditThreshold }
        : {}),
      ...(input.enforceCredits !== undefined ? { enforceCredits: input.enforceCredits } : {}),
      ...(input.creditUsdValue !== undefined ? { creditUsdValue: input.creditUsdValue } : {}),
      ...(input.markupPercent !== undefined ? { markupPercent: input.markupPercent } : {}),
      ...(input.instructorModelMode !== undefined
        ? { instructorModelMode: input.instructorModelMode }
        : {}),
      ...(input.instructorMaxPricePerMillion !== undefined
        ? { instructorMaxPricePerMillion: input.instructorMaxPricePerMillion }
        : {})
    }
  });

  appCache.delPrefix('billing:');
  appCache.delPrefix('openrouter:');
  appCache.delPrefix('metrics:');
  return toBillingConfigView(row);
}

export async function resolveBillableUser(
  studentUser: User,
  instructorId?: string | null,
  instructorIds?: string[]
): Promise<User> {
  const candidates = Array.from(
    new Set(
      [...(instructorIds ?? []), ...(instructorId ? [instructorId] : [])]
        .map((id) => (id ?? '').trim())
        .filter(Boolean)
    )
  );

  if (candidates.length > 0) {
    const sponsoredEnrollments = await prisma.studentInstructor.findMany({
      where: {
        studentId: studentUser.id,
        instructorId: { in: candidates },
        status: 'APPROVED',
        instructor: {
          role: 'INSTRUCTOR',
          accountStatus: 'ACTIVE',
          sponsorStudentCredits: true
        }
      },
      include: {
        instructor: true
      }
    });

    if (sponsoredEnrollments.length > 0) {
      const instructorById = new Map(
        sponsoredEnrollments.map((enrollment) => [enrollment.instructorId, enrollment.instructor])
      );
      for (const candidateId of candidates) {
        const matchedInstructor = instructorById.get(candidateId);
        if (matchedInstructor) {
          return matchedInstructor;
        }
      }
    }
  }

  const freshStudent = await prisma.user.findUnique({
    where: { id: studentUser.id }
  });
  return freshStudent ?? studentUser;
}

export async function checkCreditEligibility(
  studentUser: User,
  instructorId?: string | null,
  instructorIds?: string[]
): Promise<void> {
  if (studentUser.role === 'ADMIN') {
    return;
  }

  const [config, billableUser] = await Promise.all([
    getBillingConfig(),
    resolveBillableUser(studentUser, instructorId, instructorIds)
  ]);

  if (billableUser.role === 'ADMIN') {
    return;
  }

  if (config.enforceCredits) {
    if (billableUser.creditBalance <= 0) {
      throw new HttpError(
        402,
        'Insufficient credits remaining to run this AI assessment. Please top up your credits.',
        'INSUFFICIENT_CREDITS'
      );
    }

    const now = Date.now();
    const active = (pendingCreditReservations.get(billableUser.id) ?? []).filter(
      (ts) => ts > now
    );
    const maxConcurrent = billableUser.sponsorStudentCredits
      ? MAX_CONCURRENT_SPONSOR_AI_CALLS
      : MAX_CONCURRENT_USER_AI_CALLS;

    if (active.length >= billableUser.creditBalance) {
      pendingCreditReservations.set(billableUser.id, active);
      throw new HttpError(
        402,
        'Insufficient credits remaining for additional concurrent AI requests. Please wait for your in-progress request to complete or top up your credits.',
        'INSUFFICIENT_CREDITS'
      );
    }

    if (active.length >= maxConcurrent) {
      pendingCreditReservations.set(billableUser.id, active);
      throw new HttpError(
        429,
        'Too many AI requests are already in progress. Please wait a moment for them to finish.',
        'TOO_MANY_INFLIGHT_AI_REQUESTS'
      );
    }

    active.push(now + INFLIGHT_RESERVATION_TTL_MS);
    pendingCreditReservations.set(billableUser.id, active);
  }
}

export async function getUserCreditStatus(
  userId: string
): Promise<{ enforceCredits: boolean; creditBalance: number; role: User['role'] } | null> {
  const [config, userRow] = await Promise.all([
    getBillingConfig(),
    prisma.user.findUnique({
      where: { id: userId },
      select: { creditBalance: true, role: true }
    })
  ]);
  if (!userRow) return null;
  return {
    enforceCredits: config.enforceCredits,
    creditBalance: userRow.creditBalance,
    role: userRow.role
  };
}

export async function calculateAiCreditCost(params: {
  provider?: string | null;
  model?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
  config: PlatformBillingConfigView;
}): Promise<{
  credits: number;
  estimatedCostUsd: number | null;
  pricingSource: 'override' | 'openrouter' | 'unpriced';
}> {
  const safeTotalTokens = Math.max(0, params.totalTokens ?? 0);
  const rawPrompt =
    typeof params.promptTokens === 'number' && Number.isFinite(params.promptTokens)
      ? Math.max(0, params.promptTokens)
      : null;
  const rawCompletion =
    typeof params.completionTokens === 'number' && Number.isFinite(params.completionTokens)
      ? Math.max(0, params.completionTokens)
      : null;

  let inTokens = 0;
  let outTokens = 0;
  if (rawPrompt !== null || rawCompletion !== null) {
    if ((rawPrompt ?? 0) === 0 && (rawCompletion ?? 0) === 0 && safeTotalTokens > 0) {
      inTokens = safeTotalTokens * 0.7;
      outTokens = safeTotalTokens * 0.3;
    } else {
      inTokens = rawPrompt ?? Math.max(0, safeTotalTokens - (rawCompletion ?? 0));
      outTokens = rawCompletion ?? Math.max(0, safeTotalTokens - (rawPrompt ?? 0));
    }
  } else if (safeTotalTokens > 0) {
    inTokens = safeTotalTokens * 0.7;
    outTokens = safeTotalTokens * 0.3;
  }

  const provider = params.provider?.trim();
  const model = params.model?.trim();
  if (provider && model) {
    const pricing = await resolveModelPricing(provider, model);
    if (pricing.inputPricePerMillion !== null && pricing.outputPricePerMillion !== null) {
      const costUsd =
        (inTokens / 1_000_000) * pricing.inputPricePerMillion +
        (outTokens / 1_000_000) * pricing.outputPricePerMillion;
      const safeCreditUsd =
        params.config.creditUsdValue > 0
          ? params.config.creditUsdValue
          : DEFAULT_BILLING_CONFIG.creditUsdValue;
      const markupMultiplier = 1 + Math.max(0, params.config.markupPercent) / 100;
      const billedUsd = costUsd * markupMultiplier;
      const credits = Math.max(1, Math.ceil(billedUsd / safeCreditUsd));

      return {
        credits,
        estimatedCostUsd: Number(costUsd.toFixed(8)),
        pricingSource: pricing.source
      };
    }
  }

  const fallbackTokens = safeTotalTokens > 0 ? safeTotalTokens : inTokens + outTokens;
  const credits = Math.max(
    1,
    Math.ceil(fallbackTokens / Math.max(1, params.config.tokensPerCredit))
  );
  return {
    credits,
    estimatedCostUsd: null,
    pricingSource: 'unpriced'
  };
}

export type CreditDeductionOperation =
  | 'ocr'
  | 'evaluation'
  | 'ai_detection'
  | 'paper_preflight'
  | 'mark_scheme_extract'
  | 'assistant_chat'
  | 'co_teacher_turn'
  | 'co_teacher_ocr'
  | 'co_teacher_audio'
  | 'co_teacher_summary'
  | 'partner_api:ocr'
  | 'partner_api:grade_single'
  | 'partner_api:grade_paper'
  | 'partner_api:paper_preflight'
  | 'partner_api:ai_detection';

function getCreditTransactionNote(operation: CreditDeductionOperation): string {
  switch (operation) {
    case 'ocr':
      return 'AI Handwriting OCR';
    case 'ai_detection':
      return 'Academic Integrity AI Screening';
    case 'paper_preflight':
      return 'Full-Paper PDF Verification';
    case 'mark_scheme_extract':
      return 'Mark Scheme PDF Extraction';
    case 'assistant_chat':
      return 'Ask EdumenAI Writing Assistant';
    case 'co_teacher_turn':
      return 'EdumenAI Co-Teacher Coaching Turn';
    case 'co_teacher_ocr':
      return 'EdumenAI Co-Teacher Handwriting OCR';
    case 'co_teacher_audio':
      return 'EdumenAI Co-Teacher Audio Transcription';
    case 'co_teacher_summary':
      return 'EdumenAI Co-Teacher Session Summary';
    case 'partner_api:ocr':
      return 'Partner API OCR';
    case 'partner_api:grade_single':
      return 'Partner API Single Evaluation';
    case 'partner_api:grade_paper':
      return 'Partner API Full-Paper Grading';
    case 'partner_api:paper_preflight':
      return 'Partner API Full-Paper Verification';
    case 'partner_api:ai_detection':
      return 'Partner API Integrity Screening';
    case 'evaluation':
    default:
      return 'AI Assessment Evaluation';
  }
}

export async function deductCreditsForAiUsage(params: {
  studentUser: User;
  instructorId?: string | null;
  instructorIds?: string[];
  directBilledUserId?: string | null;
  submissionId?: string | null;
  provider?: string | null;
  model?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  tokensUsed?: number | null;
  operation: CreditDeductionOperation;
}): Promise<{
  creditsDeducted: number;
  balanceAfter: number;
  isLowCredit: boolean;
  billedUserId: string;
  estimatedCostUsd: number | null;
}> {
  const config = await getBillingConfig();
  let billableUser: User;

  if (params.directBilledUserId?.trim()) {
    const directUser = await prisma.user.findUnique({
      where: { id: params.directBilledUserId.trim() }
    });
    billableUser = directUser ?? params.studentUser;
  } else {
    billableUser = await resolveBillableUser(
      params.studentUser,
      params.instructorId,
      params.instructorIds
    );
  }

  const costResult = await calculateAiCreditCost({
    provider: params.provider,
    model: params.model,
    promptTokens: params.promptTokens,
    completionTokens: params.completionTokens,
    totalTokens: params.tokensUsed,
    config
  });
  const cost = costResult.credits;
  const txNote = getCreditTransactionNote(params.operation);

  const result = await prisma.$transaction(async (tx) => {
    const lockedRows = await tx.$queryRaw<Array<{ creditBalance: number }>>`
      SELECT "creditBalance" FROM "User" WHERE id = ${billableUser.id} FOR UPDATE
    `;
    if (lockedRows.length === 0) {
      throw new HttpError(404, 'User not found.', 'USER_NOT_FOUND');
    }

    const freshUser = await tx.user.findUniqueOrThrow({
      where: { id: billableUser.id },
      select: {
        id: true,
        name: true,
        role: true,
        telegramId: true,
        sponsorStudentCredits: true
      }
    });

    const current = Number(lockedRows[0]!.creditBalance);
    const nextBalance = Math.max(0, current - cost);

    await tx.user.update({
      where: { id: billableUser.id },
      data: { creditBalance: nextBalance }
    });

    await tx.creditTransaction.create({
      data: {
        userId: billableUser.id,
        submissionId: params.submissionId ?? null,
        type: 'DEDUCTION',
        amount: -cost,
        balanceAfter: nextBalance,
        tokensUsed: params.tokensUsed ?? null,
        provider: params.provider?.trim() || null,
        model: params.model?.trim() || null,
        promptTokens: params.promptTokens ?? null,
        completionTokens: params.completionTokens ?? null,
        estimatedCostUsd: costResult.estimatedCostUsd,
        operation: params.operation,
        note: txNote
      }
    });

    const crossedThreshold =
      config.lowCreditThreshold > 0 &&
      current > config.lowCreditThreshold &&
      nextBalance <= config.lowCreditThreshold;
    const hitZero = current > 0 && nextBalance === 0;
    const shouldAlertLowCredit = freshUser.role !== 'ADMIN' && (crossedThreshold || hitZero);

    if (shouldAlertLowCredit) {
      const isDepleted = nextBalance === 0;
      await tx.notification.create({
        data: {
          userId: billableUser.id,
          type: 'SYSTEM',
          title: isDepleted ? 'Credit Balance Depleted' : 'Low Credit Balance Warning',
          body: isDepleted
            ? 'Your credit balance has reached 0 credits. Please top up to avoid interruptions.'
            : `Your credit balance has dropped to ${nextBalance} credit${
                nextBalance === 1 ? '' : 's'
              } (threshold: ${config.lowCreditThreshold}). Please top up to avoid interruptions.`,
          link: '/profile',
          metadata: {
            balanceAfter: nextBalance,
            lowCreditThreshold: config.lowCreditThreshold
          }
        }
      });
    }

    return {
      creditsDeducted: cost,
      balanceAfter: nextBalance,
      isLowCredit: nextBalance <= config.lowCreditThreshold,
      billedUserId: billableUser.id,
      estimatedCostUsd: costResult.estimatedCostUsd,
      shouldAlertLowCredit,
      alertTarget: freshUser
    };
  }, TX_OPTIONS);

  if (result.shouldAlertLowCredit && result.alertTarget.telegramId?.trim()) {
    void sendLowCreditTelegramAlert({
      telegramId: result.alertTarget.telegramId,
      userName: result.alertTarget.name || 'User',
      role: result.alertTarget.role,
      balanceAfter: result.balanceAfter,
      lowCreditThreshold: config.lowCreditThreshold,
      sponsorStudentCredits: result.alertTarget.sponsorStudentCredits
    }).catch((err: unknown) => {
      logger.warn(
        { err, userId: result.billedUserId },
        'Failed sending low-credit Telegram alert after deduction'
      );
    });
  }

  releaseCreditReservation(result.billedUserId);
  appCache.delPrefix('metrics:');
  return {
    creditsDeducted: result.creditsDeducted,
    balanceAfter: result.balanceAfter,
    isLowCredit: result.isLowCredit,
    billedUserId: result.billedUserId,
    estimatedCostUsd: result.estimatedCostUsd
  };
}

export async function grantWelcomeBonusTx(
  tx: Prisma.TransactionClient,
  userId: string
): Promise<void> {
  const lockedRows = await tx.$queryRaw<Array<{ creditBalance: number }>>`
    SELECT "creditBalance" FROM "User" WHERE id = ${userId} FOR UPDATE
  `;
  if (lockedRows.length === 0) {
    return;
  }

  const existingBonus = await tx.creditTransaction.findFirst({
    where: {
      userId,
      type: 'WELCOME_BONUS'
    },
    select: { id: true }
  });
  if (existingBonus) {
    return;
  }

  const cfg = await tx.platformBillingConfig.findUnique({
    where: { key: 'default' }
  });
  const welcomeBonus = cfg?.welcomeBonusCredits ?? DEFAULT_BILLING_CONFIG.welcomeBonusCredits;
  if (welcomeBonus <= 0) {
    return;
  }

  const nextBalance = Number(lockedRows[0]!.creditBalance) + welcomeBonus;
  await tx.user.update({
    where: { id: userId },
    data: {
      creditBalance: nextBalance
    }
  });

  await tx.creditTransaction.create({
    data: {
      userId,
      type: 'WELCOME_BONUS',
      amount: welcomeBonus,
      balanceAfter: nextBalance,
      note: 'Welcome bonus credits'
    }
  });
}

export async function adjustUserCreditsAdmin(
  targetUserId: string,
  actorUserId: string | null,
  rawInput: unknown
): Promise<{
  userId: string;
  creditBalance: number;
  transaction: CreditTransactionView;
}> {
  const parsed = AdminAdjustCreditsSchema.parse(rawInput);
  const config = await getBillingConfig();

  const result = await prisma.$transaction(async (tx) => {
    const lockedRows = await tx.$queryRaw<Array<{ creditBalance: number }>>`
      SELECT "creditBalance" FROM "User" WHERE id = ${targetUserId} FOR UPDATE
    `;
    if (lockedRows.length === 0) {
      throw new HttpError(404, 'User not found.', 'USER_NOT_FOUND');
    }

    const targetUser = await tx.user.findUniqueOrThrow({
      where: { id: targetUserId },
      select: {
        id: true,
        name: true,
        role: true,
        telegramId: true,
        sponsorStudentCredits: true
      }
    });

    const current = Number(lockedRows[0]!.creditBalance);
    const nextBalance = current + parsed.amount;
    if (nextBalance < 0) {
      throw new HttpError(
        400,
        'Credit balance cannot become negative.',
        'INSUFFICIENT_BALANCE'
      );
    }

    await tx.user.update({
      where: { id: targetUserId },
      data: { creditBalance: nextBalance }
    });

    const txRow = await tx.creditTransaction.create({
      data: {
        userId: targetUserId,
        actorUserId,
        type: parsed.type,
        amount: parsed.amount,
        balanceAfter: nextBalance,
        note: parsed.note
      }
    });

    const crossedThreshold =
      parsed.amount < 0 &&
      config.lowCreditThreshold > 0 &&
      current > config.lowCreditThreshold &&
      nextBalance <= config.lowCreditThreshold;
    const hitZero = parsed.amount < 0 && current > 0 && nextBalance === 0;
    const shouldAlertLowCredit = targetUser.role !== 'ADMIN' && (crossedThreshold || hitZero);

    if (shouldAlertLowCredit) {
      const isDepleted = nextBalance === 0;
      await tx.notification.create({
        data: {
          userId: targetUserId,
          type: 'SYSTEM',
          title: isDepleted ? 'Credit Balance Depleted' : 'Low Credit Balance Warning',
          body: isDepleted
            ? 'Your credit balance has reached 0 credits. Please top up to avoid interruptions.'
            : `Your credit balance has dropped to ${nextBalance} credit${
                nextBalance === 1 ? '' : 's'
              } (threshold: ${config.lowCreditThreshold}). Please top up to avoid interruptions.`,
          link: '/profile',
          metadata: {
            balanceAfter: nextBalance,
            lowCreditThreshold: config.lowCreditThreshold
          }
        }
      });
    }

    return {
      userId: targetUserId,
      creditBalance: nextBalance,
      transaction: toTransactionView(txRow),
      shouldAlertLowCredit,
      alertTarget: targetUser
    };
  }, TX_OPTIONS);

  if (result.shouldAlertLowCredit && result.alertTarget.telegramId?.trim()) {
    void sendLowCreditTelegramAlert({
      telegramId: result.alertTarget.telegramId,
      userName: result.alertTarget.name || 'User',
      role: result.alertTarget.role,
      balanceAfter: result.creditBalance,
      lowCreditThreshold: config.lowCreditThreshold,
      sponsorStudentCredits: result.alertTarget.sponsorStudentCredits
    }).catch((err: unknown) => {
      logger.warn(
        { err, userId: result.userId },
        'Failed sending low-credit Telegram alert after admin credit adjustment'
      );
    });
  }

  appCache.delPrefix('metrics:');
  return {
    userId: result.userId,
    creditBalance: result.creditBalance,
    transaction: result.transaction
  };
}

export async function getMyCreditsPayload(
  userId: string,
  limit = 30
): Promise<MyCreditsPayload> {
  const take = Math.min(Math.max(Math.trunc(limit), 1), 100);

  const [user, config, rows] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        creditBalance: true,
        sponsorStudentCredits: true
      }
    }),
    getBillingConfig(),
    prisma.creditTransaction.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take
    })
  ]);

  if (!user) {
    throw new HttpError(404, 'User not found.', 'USER_NOT_FOUND');
  }

  return {
    creditBalance: user.creditBalance,
    lowCreditThreshold: config.lowCreditThreshold,
    isLowCredit: user.role !== 'ADMIN' && user.creditBalance <= config.lowCreditThreshold,
    enforceCredits: config.enforceCredits,
    sponsorStudentCredits: user.sponsorStudentCredits,
    transactions: rows.map(toTransactionView)
  };
}
