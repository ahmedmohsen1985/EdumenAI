import {
  UpdateInstructorAiPreferencesSchema,
  type InstructorAiPreferencesView,
  type PlatformBillingConfigView
} from '@edumenai/shared';
import { appCache } from '../lib/cache.js';
import { prisma } from '../lib/prisma.js';
import {
  listAiProviderConfigs,
  resolveProviderCredentials,
  resolveTaskAiConfig
} from './ai-settings.service.js';
import { getBillingConfig } from './credits.service.js';
import { HttpError } from './exercise.service.js';
import {
  fetchOpenRouterCatalog,
  listModelPricingOverrides,
  resolveModelPricing
} from './openrouter-catalog.service.js';

async function validateInstructorModelChoice(
  modelId: string,
  taskType: 'vision' | 'evaluation',
  billing: PlatformBillingConfigView
): Promise<string> {
  const trimmed = modelId.trim();
  const [catalog, overrides] = await Promise.all([
    fetchOpenRouterCatalog(),
    listModelPricingOverrides()
  ]);

  const lower = trimmed.toLowerCase();
  const catalogEntry = catalog.find((item) => item.id.toLowerCase() === lower) ?? null;
  const overrideEntry =
    overrides.find(
      (item) =>
        item.provider.toLowerCase() === 'openrouter' && item.model.toLowerCase() === lower
    ) ?? null;

  if (!catalogEntry && !overrideEntry) {
    throw new HttpError(
      400,
      `Model "${trimmed}" is not present in the OpenRouter catalog.`,
      'INVALID_INSTRUCTOR_MODEL'
    );
  }

  if (overrideEntry?.isBlocked) {
    throw new HttpError(
      400,
      `Model "${trimmed}" is blocked by platform administrators.`,
      'MODEL_BLOCKED'
    );
  }

  if (billing.instructorModelMode === 'CURATED_ONLY') {
    if (!overrideEntry || !overrideEntry.allowedForInstructors) {
      throw new HttpError(
        403,
        `Model "${trimmed}" is not on the curated instructor allowlist.`,
        'MODEL_NOT_ALLOWED'
      );
    }
  } else if (overrideEntry && !overrideEntry.allowedForInstructors) {
    throw new HttpError(
      403,
      `Model "${trimmed}" is disabled for instructor selection.`,
      'MODEL_NOT_ALLOWED'
    );
  }

  const effectiveOutputPrice =
    overrideEntry?.outputPricePerMillion ?? catalogEntry?.outputPricePerMillion ?? 0;

  if (
    billing.instructorMaxPricePerMillion !== null &&
    effectiveOutputPrice > billing.instructorMaxPricePerMillion
  ) {
    throw new HttpError(
      400,
      `Model "${trimmed}" exceeds the instructor price limit ($${billing.instructorMaxPricePerMillion}/1M output tokens).`,
      'MODEL_PRICE_EXCEEDED'
    );
  }

  if (taskType === 'vision' && catalogEntry && !catalogEntry.supportsVision) {
    throw new HttpError(
      400,
      `Model "${trimmed}" does not support image/vision OCR inputs.`,
      'MODEL_VISION_UNSUPPORTED'
    );
  }

  return catalogEntry?.id ?? overrideEntry?.model ?? trimmed;
}

export interface InstructorAiPreferencesWithWarnings extends InstructorAiPreferencesView {
  evalModelWarning: string | null;
  visionModelWarning: string | null;
}

async function checkSavedInstructorModelPolicy(
  modelId: string | null | undefined,
  openRouterReady: boolean,
  billing: PlatformBillingConfigView
): Promise<string | null> {
  const trimmed = modelId?.trim();
  if (!trimmed) {
    return null;
  }

  if (!openRouterReady) {
    return `OpenRouter is currently disabled or missing an API key; saved model "${trimmed}" is inactive and platform defaults are used.`;
  }

  const pricing = await resolveModelPricing('openrouter', trimmed);
  if (pricing.isBlocked) {
    return `Model "${trimmed}" is blocked by platform administrators and is currently inactive (using platform default).`;
  }
  if (
    billing.instructorModelMode === 'CURATED_ONLY' &&
    (pricing.source !== 'override' || !pricing.allowedForInstructors)
  ) {
    return `Model "${trimmed}" is not on the curated instructor allowlist and is currently inactive (using platform default).`;
  }
  if (pricing.source === 'override' && !pricing.allowedForInstructors) {
    return `Model "${trimmed}" is disabled for instructor selection and is currently inactive (using platform default).`;
  }
  if (
    billing.instructorMaxPricePerMillion !== null &&
    pricing.outputPricePerMillion !== null &&
    pricing.outputPricePerMillion > billing.instructorMaxPricePerMillion
  ) {
    return `Model "${trimmed}" exceeds the instructor price limit ($${billing.instructorMaxPricePerMillion}/1M output tokens) and is currently inactive (using platform default).`;
  }

  return null;
}

export async function getInstructorAiPreferences(
  userId: string
): Promise<InstructorAiPreferencesWithWarnings> {
  const [user, providers, billing, evalRoute, visionRoute] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        preferredEvalModel: true,
        preferredVisionModel: true,
        sponsorStudentCredits: true,
        creditBalance: true
      }
    }),
    listAiProviderConfigs(),
    getBillingConfig(),
    resolveTaskAiConfig('evaluation'),
    resolveTaskAiConfig('vision')
  ]);

  if (!user) {
    throw new HttpError(404, 'User not found.', 'USER_NOT_FOUND');
  }

  const openRouterCfg = providers.find((p) => p.provider === 'openrouter');
  const openRouterReady = Boolean(openRouterCfg?.isEnabled && openRouterCfg?.hasApiKey);

  const [evalModelWarning, visionModelWarning] = await Promise.all([
    checkSavedInstructorModelPolicy(user.preferredEvalModel, openRouterReady, billing),
    checkSavedInstructorModelPolicy(user.preferredVisionModel, openRouterReady, billing)
  ]);

  return {
    preferredEvalModel: user.preferredEvalModel ?? null,
    preferredVisionModel: user.preferredVisionModel ?? null,
    evalModelWarning,
    visionModelWarning,
    sponsorStudentCredits: user.sponsorStudentCredits,
    creditBalance: user.creditBalance,
    openRouterReady,
    policy: {
      mode: billing.instructorModelMode,
      maxPricePerMillion: billing.instructorMaxPricePerMillion,
      creditUsdValue: billing.creditUsdValue,
      markupPercent: billing.markupPercent
    },
    platformDefaults: {
      evalProvider: evalRoute.provider,
      evalModel: evalRoute.model,
      visionProvider: visionRoute.provider,
      visionModel: visionRoute.model
    }
  };
}

export async function updateInstructorAiPreferences(
  userId: string,
  rawInput: unknown
): Promise<InstructorAiPreferencesWithWarnings> {
  const parsed = UpdateInstructorAiPreferencesSchema.parse(rawInput ?? {});
  const billing = await getBillingConfig();

  let nextEvalModel: string | null | undefined = undefined;
  let nextVisionModel: string | null | undefined = undefined;

  if (parsed.preferredEvalModel !== undefined) {
    nextEvalModel =
      parsed.preferredEvalModel === null
        ? null
        : await validateInstructorModelChoice(parsed.preferredEvalModel, 'evaluation', billing);
  }

  if (parsed.preferredVisionModel !== undefined) {
    nextVisionModel =
      parsed.preferredVisionModel === null
        ? null
        : await validateInstructorModelChoice(parsed.preferredVisionModel, 'vision', billing);
  }

  await prisma.user.update({
    where: { id: userId },
    data: {
      ...(nextEvalModel !== undefined ? { preferredEvalModel: nextEvalModel } : {}),
      ...(nextVisionModel !== undefined ? { preferredVisionModel: nextVisionModel } : {})
    }
  });

  appCache.del(`instructor:ai:${userId}`);
  return getInstructorAiPreferences(userId);
}

export async function resolveInstructorModelOverride(
  instructorId: string | null | undefined,
  taskType: 'vision' | 'evaluation'
): Promise<{ provider: 'openrouter'; model: string } | null> {
  const trimmedId = instructorId?.trim();
  if (!trimmedId) {
    return null;
  }

  const instructor = await prisma.user.findUnique({
    where: { id: trimmedId },
    select: {
      id: true,
      role: true,
      accountStatus: true,
      preferredEvalModel: true,
      preferredVisionModel: true
    }
  });

  if (
    !instructor ||
    (instructor.role !== 'INSTRUCTOR' && instructor.role !== 'ADMIN') ||
    instructor.accountStatus !== 'ACTIVE'
  ) {
    return null;
  }

  const chosenModel =
    taskType === 'vision' ? instructor.preferredVisionModel : instructor.preferredEvalModel;
  const trimmedModel = chosenModel?.trim();
  if (!trimmedModel) {
    return null;
  }

  const [creds, pricing, billing] = await Promise.all([
    resolveProviderCredentials('openrouter'),
    resolveModelPricing('openrouter', trimmedModel),
    getBillingConfig()
  ]);

  if (!creds.apiKey) {
    return null;
  }
  if (pricing.isBlocked) {
    return null;
  }
  if (
    billing.instructorModelMode === 'CURATED_ONLY' &&
    (pricing.source !== 'override' || !pricing.allowedForInstructors)
  ) {
    return null;
  }
  if (pricing.source === 'override' && !pricing.allowedForInstructors) {
    return null;
  }
  if (
    billing.instructorMaxPricePerMillion !== null &&
    pricing.outputPricePerMillion !== null &&
    pricing.outputPricePerMillion > billing.instructorMaxPricePerMillion
  ) {
    return null;
  }

  return {
    provider: 'openrouter',
    model: trimmedModel
  };
}
