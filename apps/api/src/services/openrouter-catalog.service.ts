import {
  UpsertModelPricingOverrideSchema,
  type InstructorModelMode,
  type ModelPricingOverrideView,
  type OpenRouterModelInfo,
  type PlatformBillingConfigView
} from '@edumenai/shared';
import { appCache } from '../lib/cache.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { resolveProviderCredentials } from './ai-settings.service.js';
import { HttpError } from './exercise.service.js';

const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';
const OPENROUTER_CATALOG_TTL_MS = 60 * 60 * 1000;
const OPENROUTER_CATALOG_FALLBACK_TTL_MS = 2 * 60 * 1000;
const PRICING_OVERRIDES_TTL_MS = 5 * 60 * 1000;

let pendingOpenRouterCatalogFetch: Promise<CatalogModelEntry[]> | null = null;

export interface CatalogModelEntry {
  id: string;
  name: string;
  contextLength: number | null;
  inputPricePerMillion: number;
  outputPricePerMillion: number;
  supportsVision: boolean;
  supportsPdf: boolean;
  supportsStructuredOutputs: boolean;
  isFree: boolean;
}

export interface ResolvedModelPricing {
  inputPricePerMillion: number | null;
  outputPricePerMillion: number | null;
  source: 'override' | 'openrouter' | 'unpriced';
  isBlocked: boolean;
  allowedForInstructors: boolean;
}

export interface SearchOpenRouterModelsParams {
  query?: string;
  capability?: 'vision' | 'evaluation' | 'all';
  refresh?: boolean;
  forInstructor?: boolean;
  selectedModel?: string;
  billingConfig?: Pick<
    PlatformBillingConfigView,
    'creditUsdValue' | 'markupPercent' | 'instructorModelMode' | 'instructorMaxPricePerMillion'
  >;
}

const STATIC_CURATED_CATALOG: readonly CatalogModelEntry[] = [
  {
    id: 'google/gemini-2.5-flash',
    name: 'Google: Gemini 2.5 Flash',
    contextLength: 1048576,
    inputPricePerMillion: 0.3,
    outputPricePerMillion: 2.5,
    supportsVision: true,
    supportsPdf: true,
    supportsStructuredOutputs: true,
    isFree: false
  },
  {
    id: 'google/gemini-2.5-pro',
    name: 'Google: Gemini 2.5 Pro',
    contextLength: 1048576,
    inputPricePerMillion: 1.25,
    outputPricePerMillion: 10,
    supportsVision: true,
    supportsPdf: true,
    supportsStructuredOutputs: true,
    isFree: false
  },
  {
    id: 'google/gemini-2.5-flash-lite',
    name: 'Google: Gemini 2.5 Flash-Lite',
    contextLength: 1048576,
    inputPricePerMillion: 0.1,
    outputPricePerMillion: 0.4,
    supportsVision: true,
    supportsPdf: true,
    supportsStructuredOutputs: true,
    isFree: false
  },
  {
    id: 'google/gemini-2.0-flash-001',
    name: 'Google: Gemini 2.0 Flash',
    contextLength: 1048576,
    inputPricePerMillion: 0.1,
    outputPricePerMillion: 0.4,
    supportsVision: true,
    supportsPdf: true,
    supportsStructuredOutputs: true,
    isFree: false
  },
  {
    id: 'openai/gpt-4o',
    name: 'OpenAI: GPT-4o',
    contextLength: 128000,
    inputPricePerMillion: 2.5,
    outputPricePerMillion: 10,
    supportsVision: true,
    supportsPdf: false,
    supportsStructuredOutputs: true,
    isFree: false
  },
  {
    id: 'openai/gpt-4o-mini',
    name: 'OpenAI: GPT-4o Mini',
    contextLength: 128000,
    inputPricePerMillion: 0.15,
    outputPricePerMillion: 0.6,
    supportsVision: true,
    supportsPdf: false,
    supportsStructuredOutputs: true,
    isFree: false
  },
  {
    id: 'openai/gpt-4.1',
    name: 'OpenAI: GPT-4.1',
    contextLength: 1047576,
    inputPricePerMillion: 2,
    outputPricePerMillion: 8,
    supportsVision: true,
    supportsPdf: false,
    supportsStructuredOutputs: true,
    isFree: false
  },
  {
    id: 'openai/gpt-4.1-mini',
    name: 'OpenAI: GPT-4.1 Mini',
    contextLength: 1047576,
    inputPricePerMillion: 0.4,
    outputPricePerMillion: 1.6,
    supportsVision: true,
    supportsPdf: false,
    supportsStructuredOutputs: true,
    isFree: false
  },
  {
    id: 'anthropic/claude-3.7-sonnet',
    name: 'Anthropic: Claude 3.7 Sonnet',
    contextLength: 200000,
    inputPricePerMillion: 3,
    outputPricePerMillion: 15,
    supportsVision: true,
    supportsPdf: true,
    supportsStructuredOutputs: true,
    isFree: false
  },
  {
    id: 'anthropic/claude-3.5-sonnet',
    name: 'Anthropic: Claude 3.5 Sonnet',
    contextLength: 200000,
    inputPricePerMillion: 3,
    outputPricePerMillion: 15,
    supportsVision: true,
    supportsPdf: true,
    supportsStructuredOutputs: true,
    isFree: false
  },
  {
    id: 'anthropic/claude-3.5-haiku',
    name: 'Anthropic: Claude 3.5 Haiku',
    contextLength: 200000,
    inputPricePerMillion: 0.8,
    outputPricePerMillion: 4,
    supportsVision: true,
    supportsPdf: false,
    supportsStructuredOutputs: true,
    isFree: false
  },
  {
    id: 'deepseek/deepseek-chat-v3-0324',
    name: 'DeepSeek: DeepSeek V3 0324',
    contextLength: 163840,
    inputPricePerMillion: 0.27,
    outputPricePerMillion: 1.1,
    supportsVision: false,
    supportsPdf: false,
    supportsStructuredOutputs: true,
    isFree: false
  },
  {
    id: 'meta-llama/llama-3.3-70b-instruct',
    name: 'Meta: Llama 3.3 70B Instruct',
    contextLength: 131072,
    inputPricePerMillion: 0.12,
    outputPricePerMillion: 0.3,
    supportsVision: false,
    supportsPdf: false,
    supportsStructuredOutputs: true,
    isFree: false
  },
  {
    id: 'qwen/qwen-2.5-72b-instruct',
    name: 'Qwen: Qwen 2.5 72B Instruct',
    contextLength: 131072,
    inputPricePerMillion: 0.12,
    outputPricePerMillion: 0.39,
    supportsVision: false,
    supportsPdf: false,
    supportsStructuredOutputs: true,
    isFree: false
  }
];

function parsePerMillionPrice(raw: unknown): number {
  const numeric = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return 0;
  }
  return Number((numeric * 1_000_000).toFixed(6));
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function normalizeCatalogModel(raw: unknown): CatalogModelEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  if (!id) return null;

  const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : id;
  const contextLength =
    typeof record.context_length === 'number' &&
    Number.isFinite(record.context_length) &&
    record.context_length > 0
      ? Math.trunc(record.context_length)
      : null;

  const pricing =
    record.pricing && typeof record.pricing === 'object' && !Array.isArray(record.pricing)
      ? (record.pricing as Record<string, unknown>)
      : {};
  const inputPricePerMillion = parsePerMillionPrice(pricing.prompt);
  const outputPricePerMillion = parsePerMillionPrice(pricing.completion);

  const architecture =
    record.architecture &&
    typeof record.architecture === 'object' &&
    !Array.isArray(record.architecture)
      ? (record.architecture as Record<string, unknown>)
      : {};
  const modality =
    typeof architecture.modality === 'string' ? architecture.modality.toLowerCase() : '';
  const inputModalities = asStringArray(architecture.input_modalities);
  const supportedParams = asStringArray(record.supported_parameters);

  const supportsVision =
    inputModalities.includes('image') || modality.includes('image');
  const supportsPdf =
    inputModalities.includes('file') ||
    inputModalities.includes('pdf') ||
    modality.includes('file') ||
    modality.includes('pdf');
  const supportsStructuredOutputs =
    supportedParams.includes('structured_outputs') ||
    supportedParams.includes('response_format');

  return {
    id,
    name,
    contextLength,
    inputPricePerMillion,
    outputPricePerMillion,
    supportsVision,
    supportsPdf,
    supportsStructuredOutputs,
    isFree: inputPricePerMillion === 0 && outputPricePerMillion === 0
  };
}

function toOverrideView(row: {
  id: string;
  provider: string;
  model: string;
  displayName: string | null;
  inputPricePerMillion: number;
  outputPricePerMillion: number;
  allowedForInstructors: boolean;
  isBlocked: boolean;
  notes: string | null;
  updatedAt: Date;
}): ModelPricingOverrideView {
  return {
    id: row.id,
    provider: row.provider,
    model: row.model,
    displayName: row.displayName ?? null,
    inputPricePerMillion: row.inputPricePerMillion,
    outputPricePerMillion: row.outputPricePerMillion,
    allowedForInstructors: row.allowedForInstructors,
    isBlocked: row.isBlocked,
    notes: row.notes ?? null,
    updatedAt: row.updatedAt.toISOString()
  };
}

function computeEstimatedEvalCredits(
  inputPricePerMillion: number,
  outputPricePerMillion: number,
  creditUsdValue: number,
  markupPercent: number
): number {
  const safeCreditUsd = creditUsdValue > 0 ? creditUsdValue : 0.002;
  const safeMarkup = Number.isFinite(markupPercent) && markupPercent >= 0 ? markupPercent : 30;
  const rawCostUsd =
    (1200 / 1_000_000) * inputPricePerMillion + (600 / 1_000_000) * outputPricePerMillion;
  const billedUsd = rawCostUsd * (1 + safeMarkup / 100);
  return Math.max(1, Math.ceil(billedUsd / safeCreditUsd));
}

async function readFallbackBillingSnapshot(): Promise<{
  creditUsdValue: number;
  markupPercent: number;
  instructorModelMode: InstructorModelMode;
  instructorMaxPricePerMillion: number | null;
}> {
  const row = await prisma.platformBillingConfig
    .findUnique({ where: { key: 'default' } })
    .catch(() => null);
  return {
    creditUsdValue: row?.creditUsdValue ?? 0.002,
    markupPercent: row?.markupPercent ?? 30,
    instructorModelMode:
      row?.instructorModelMode === 'CURATED_ONLY' ? 'CURATED_ONLY' : 'OPEN_CATALOG',
    instructorMaxPricePerMillion: row?.instructorMaxPricePerMillion ?? null
  };
}

function getProviderFamilyRank(id: string): number {
  if (id.startsWith('google/')) return 0;
  if (id.startsWith('openai/')) return 1;
  if (id.startsWith('anthropic/')) return 2;
  if (id.startsWith('deepseek/')) return 3;
  if (id.startsWith('meta-llama/')) return 4;
  if (id.startsWith('qwen/')) return 5;
  return 6;
}

export async function fetchOpenRouterCatalog(
  options: { forceRefresh?: boolean } = {}
): Promise<CatalogModelEntry[]> {
  if (options.forceRefresh) {
    appCache.del('openrouter:models');
  }

  const cached = appCache.get<CatalogModelEntry[]>('openrouter:models');
  if (cached) return cached;

  if (pendingOpenRouterCatalogFetch) {
    return pendingOpenRouterCatalogFetch;
  }

  pendingOpenRouterCatalogFetch = (async () => {
    try {
      const creds = await resolveProviderCredentials('openrouter').catch(() => null);
      const headers: Record<string, string> = {
        Accept: 'application/json'
      };
      if (creds?.apiKey) {
        headers.Authorization = `Bearer ${creds.apiKey}`;
      }

      const response = await fetch(OPENROUTER_MODELS_URL, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(10_000)
      });

      if (!response.ok) {
        logger.warn(
          { status: response.status },
          'OpenRouter catalog fetch returned non-OK status; using short-TTL static curated fallback'
        );
        const fallback = [...STATIC_CURATED_CATALOG];
        appCache.set('openrouter:models', fallback, OPENROUTER_CATALOG_FALLBACK_TTL_MS);
        return fallback;
      }

      const payload = (await response.json()) as { data?: unknown };
      const rawList = Array.isArray(payload?.data) ? payload.data : [];
      const normalized = rawList
        .map(normalizeCatalogModel)
        .filter((item): item is CatalogModelEntry => item !== null);

      if (normalized.length === 0) {
        logger.warn(
          'OpenRouter catalog returned empty list; using short-TTL static curated fallback'
        );
        const fallback = [...STATIC_CURATED_CATALOG];
        appCache.set('openrouter:models', fallback, OPENROUTER_CATALOG_FALLBACK_TTL_MS);
        return fallback;
      }

      appCache.set('openrouter:models', normalized, OPENROUTER_CATALOG_TTL_MS);
      return normalized;
    } catch (err) {
      logger.warn(
        { err },
        'OpenRouter catalog fetch failed; using short-TTL static curated fallback'
      );
      const fallback = [...STATIC_CURATED_CATALOG];
      appCache.set('openrouter:models', fallback, OPENROUTER_CATALOG_FALLBACK_TTL_MS);
      return fallback;
    } finally {
      pendingOpenRouterCatalogFetch = null;
    }
  })();

  return pendingOpenRouterCatalogFetch;
}

export async function listModelPricingOverrides(): Promise<ModelPricingOverrideView[]> {
  return appCache.getOrSet(
    'pricing:overrides',
    async () => {
      const rows = await prisma.modelPricingOverride.findMany({
        orderBy: [{ provider: 'asc' }, { model: 'asc' }]
      });
      return rows.map(toOverrideView);
    },
    PRICING_OVERRIDES_TTL_MS
  );
}

export async function upsertModelPricingOverride(
  rawInput: unknown
): Promise<ModelPricingOverrideView> {
  const parsed = UpsertModelPricingOverrideSchema.parse(rawInput);
  const provider = parsed.provider.trim().toLowerCase();
  const model = parsed.model.trim();
  const displayName = parsed.displayName?.trim() || null;
  const notes = parsed.notes?.trim() || null;

  const saved = await prisma.modelPricingOverride.upsert({
    where: {
      provider_model: { provider, model }
    },
    create: {
      provider,
      model,
      displayName,
      inputPricePerMillion: parsed.inputPricePerMillion,
      outputPricePerMillion: parsed.outputPricePerMillion,
      allowedForInstructors: parsed.allowedForInstructors ?? true,
      isBlocked: parsed.isBlocked ?? false,
      notes
    },
    update: {
      ...(parsed.displayName !== undefined ? { displayName } : {}),
      inputPricePerMillion: parsed.inputPricePerMillion,
      outputPricePerMillion: parsed.outputPricePerMillion,
      ...(parsed.allowedForInstructors !== undefined
        ? { allowedForInstructors: parsed.allowedForInstructors }
        : {}),
      ...(parsed.isBlocked !== undefined ? { isBlocked: parsed.isBlocked } : {}),
      ...(parsed.notes !== undefined ? { notes } : {})
    }
  });

  appCache.delPrefix('pricing:');
  appCache.delPrefix('openrouter:');
  appCache.delPrefix('metrics:');
  return toOverrideView(saved);
}

export async function deleteModelPricingOverride(
  id: string
): Promise<{ deleted: true; id: string }> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new HttpError(400, 'Override ID is required.', 'VALIDATION_ERROR');
  }

  const existing = await prisma.modelPricingOverride.findUnique({
    where: { id: trimmedId },
    select: { id: true }
  });
  if (!existing) {
    throw new HttpError(404, `Model pricing override "${trimmedId}" not found.`, 'NOT_FOUND');
  }

  await prisma.modelPricingOverride.delete({
    where: { id: trimmedId }
  });

  appCache.delPrefix('pricing:');
  appCache.delPrefix('openrouter:');
  appCache.delPrefix('metrics:');
  return { deleted: true, id: trimmedId };
}

function buildDirectModelCandidates(provider: string, model: string): string[] {
  const normProvider = provider.trim().toLowerCase();
  const normModel = model.trim().toLowerCase();
  const candidates = [normModel];

  if (normProvider && normProvider !== 'openrouter' && !normModel.includes('/')) {
    candidates.push(`${normProvider}/${normModel}`);
    if (normProvider === 'anthropic') {
      const dotted = normModel
        .replace(/-latest$/, '')
        .replace(/-(3|4)-(\d)/g, '-$1.$2');
      candidates.push(`anthropic/${dotted}`);
    }
  }

  return [...new Set(candidates)];
}

export async function resolveModelPricing(
  provider: string,
  model: string
): Promise<ResolvedModelPricing> {
  const normProvider = provider.trim().toLowerCase();
  const normModel = model.trim().toLowerCase();

  if (!normModel) {
    return {
      inputPricePerMillion: null,
      outputPricePerMillion: null,
      source: 'unpriced',
      isBlocked: false,
      allowedForInstructors: true
    };
  }

  const [overrides, catalog] = await Promise.all([
    listModelPricingOverrides(),
    fetchOpenRouterCatalog()
  ]);

  const exactOverride = overrides.find(
    (item) =>
      item.provider.toLowerCase() === normProvider && item.model.toLowerCase() === normModel
  );
  if (exactOverride) {
    return {
      inputPricePerMillion: exactOverride.inputPricePerMillion,
      outputPricePerMillion: exactOverride.outputPricePerMillion,
      source: 'override',
      isBlocked: exactOverride.isBlocked,
      allowedForInstructors: exactOverride.allowedForInstructors
    };
  }

  const candidateIds = buildDirectModelCandidates(normProvider, normModel);

  if (normProvider !== 'openrouter') {
    const openRouterOverride = overrides.find(
      (item) =>
        item.provider.toLowerCase() === 'openrouter' &&
        candidateIds.includes(item.model.toLowerCase())
    );
    if (openRouterOverride) {
      return {
        inputPricePerMillion: openRouterOverride.inputPricePerMillion,
        outputPricePerMillion: openRouterOverride.outputPricePerMillion,
        source: 'override',
        isBlocked: openRouterOverride.isBlocked,
        allowedForInstructors: openRouterOverride.allowedForInstructors
      };
    }
  }

  const byId = new Map<string, CatalogModelEntry>(
    catalog.map((entry) => [entry.id.toLowerCase(), entry])
  );
  for (const candidateId of candidateIds) {
    const match = byId.get(candidateId);
    if (match) {
      return {
        inputPricePerMillion: match.inputPricePerMillion,
        outputPricePerMillion: match.outputPricePerMillion,
        source: 'openrouter',
        isBlocked: false,
        allowedForInstructors: true
      };
    }
  }

  return {
    inputPricePerMillion: null,
    outputPricePerMillion: null,
    source: 'unpriced',
    isBlocked: false,
    allowedForInstructors: true
  };
}

export async function searchOpenRouterModels(
  params: SearchOpenRouterModelsParams = {}
): Promise<OpenRouterModelInfo[]> {
  const [catalog, overrides, resolvedBilling] = await Promise.all([
    fetchOpenRouterCatalog({ forceRefresh: Boolean(params.refresh) }),
    listModelPricingOverrides(),
    params.billingConfig ? Promise.resolve(params.billingConfig) : readFallbackBillingSnapshot()
  ]);

  const overrideMap = new Map<string, ModelPricingOverrideView>();
  for (const ov of overrides) {
    if (ov.provider.toLowerCase() === 'openrouter') {
      overrideMap.set(ov.model.toLowerCase(), ov);
    }
  }

  const merged: OpenRouterModelInfo[] = [];
  const seenIds = new Set<string>();

  for (const entry of catalog) {
    const lowerId = entry.id.toLowerCase();
    seenIds.add(lowerId);
    const ov = overrideMap.get(lowerId);

    const inputPricePerMillion = ov ? ov.inputPricePerMillion : entry.inputPricePerMillion;
    const outputPricePerMillion = ov ? ov.outputPricePerMillion : entry.outputPricePerMillion;
    const isBlocked = ov ? ov.isBlocked : false;
    const allowedForInstructors = isBlocked
      ? false
      : ov
        ? ov.allowedForInstructors
        : resolvedBilling.instructorModelMode === 'OPEN_CATALOG';

    merged.push({
      id: entry.id,
      name: ov?.displayName || entry.name,
      contextLength: entry.contextLength,
      inputPricePerMillion,
      outputPricePerMillion,
      supportsVision: entry.supportsVision,
      supportsPdf: entry.supportsPdf,
      supportsStructuredOutputs: entry.supportsStructuredOutputs,
      isFree: inputPricePerMillion === 0 && outputPricePerMillion === 0,
      pricingSource: ov ? 'override' : 'openrouter',
      allowedForInstructors,
      isBlocked,
      estimatedCreditsPerEval: computeEstimatedEvalCredits(
        inputPricePerMillion,
        outputPricePerMillion,
        resolvedBilling.creditUsdValue,
        resolvedBilling.markupPercent
      )
    });
  }

  // Include custom OpenRouter overrides that are not currently in the fetched catalog
  for (const ov of overrides) {
    if (ov.provider.toLowerCase() !== 'openrouter') continue;
    const lowerId = ov.model.toLowerCase();
    if (seenIds.has(lowerId)) continue;
    seenIds.add(lowerId);

    merged.push({
      id: ov.model,
      name: ov.displayName || ov.model,
      contextLength: null,
      inputPricePerMillion: ov.inputPricePerMillion,
      outputPricePerMillion: ov.outputPricePerMillion,
      supportsVision: false,
      supportsPdf: false,
      supportsStructuredOutputs: true,
      isFree: ov.inputPricePerMillion === 0 && ov.outputPricePerMillion === 0,
      pricingSource: 'override',
      allowedForInstructors: !ov.isBlocked && ov.allowedForInstructors,
      isBlocked: ov.isBlocked,
      estimatedCreditsPerEval: computeEstimatedEvalCredits(
        ov.inputPricePerMillion,
        ov.outputPricePerMillion,
        resolvedBilling.creditUsdValue,
        resolvedBilling.markupPercent
      )
    });
  }

  const trimmedQuery = (params.query ?? '').trim().toLowerCase();
  const capability = params.capability ?? 'all';
  const maxPrice = resolvedBilling.instructorMaxPricePerMillion;

  const filtered = merged.filter((model) => {
    if (capability === 'vision' && !model.supportsVision) {
      return false;
    }
    if (capability === 'evaluation' && !model.supportsStructuredOutputs) {
      return false;
    }

    if (params.forInstructor) {
      if (model.isBlocked) return false;
      const hasExplicitOverride = overrideMap.has(model.id.toLowerCase());
      if (resolvedBilling.instructorModelMode === 'CURATED_ONLY') {
        const ov = overrideMap.get(model.id.toLowerCase());
        if (!ov || !ov.allowedForInstructors) return false;
      } else if (hasExplicitOverride && !model.allowedForInstructors) {
        return false;
      }
      if (maxPrice !== null && model.outputPricePerMillion > maxPrice) {
        return false;
      }
    }

    if (trimmedQuery) {
      return (
        model.id.toLowerCase().includes(trimmedQuery) ||
        model.name.toLowerCase().includes(trimmedQuery)
      );
    }

    return true;
  });

  filtered.sort((a, b) => {
    if (trimmedQuery) {
      const aId = a.id.toLowerCase();
      const bId = b.id.toLowerCase();
      const aExact = aId === trimmedQuery ? 0 : aId.startsWith(trimmedQuery) ? 1 : 2;
      const bExact = bId === trimmedQuery ? 0 : bId.startsWith(trimmedQuery) ? 1 : 2;
      if (aExact !== bExact) return aExact - bExact;
    }
    const rankDiff = getProviderFamilyRank(a.id) - getProviderFamilyRank(b.id);
    if (rankDiff !== 0) return rankDiff;
    return a.id.localeCompare(b.id);
  });

  const baseSlice = filtered.slice(0, 300);
  const selectedRaw = (params.selectedModel ?? '').trim().toLowerCase();
  if (!selectedRaw) {
    return baseSlice;
  }

  const slashIdx = selectedRaw.indexOf('/');
  const selectedFamily = slashIdx > 0 ? selectedRaw.slice(0, slashIdx + 1) : '';
  const alreadyHasExact = baseSlice.some((m) => m.id.toLowerCase() === selectedRaw);
  const alreadyHasFamily = selectedFamily
    ? baseSlice.some((m) => m.id.toLowerCase().startsWith(selectedFamily))
    : true;

  if (alreadyHasExact && alreadyHasFamily) {
    return baseSlice;
  }

  const extraIds = new Set(baseSlice.map((m) => m.id.toLowerCase()));
  const extras = filtered.filter((m) => {
    const id = m.id.toLowerCase();
    if (extraIds.has(id)) return false;
    return id === selectedRaw || (selectedFamily ? id.startsWith(selectedFamily) : false);
  });

  if (extras.length === 0) {
    return baseSlice;
  }

  const combined = [...baseSlice, ...extras.slice(0, 30)];
  combined.sort((a, b) => {
    const rankDiff = getProviderFamilyRank(a.id) - getProviderFamilyRank(b.id);
    if (rankDiff !== 0) return rankDiff;
    return a.id.localeCompare(b.id);
  });
  return combined;
}
