import {
  type AiProviderConfigView,
  type AiProviderId,
  AiProviderIdSchema,
  type AiTaskRouteView,
  type AiTaskType,
  AiTaskTypeSchema,
  type UpsertAiProviderConfig,
  UpsertAiProviderConfigSchema,
  type UpsertAiTaskRoute,
  UpsertAiTaskRouteSchema
} from '@edumenai/shared';
import { decryptSecret, encryptSecret, maskSecret } from '../lib/crypto.js';
import { logger } from '../lib/logger.js';
import { prisma, TX_OPTIONS } from '../lib/prisma.js';
import { appCache } from '../lib/cache.js';

export const SUPPORTED_PROVIDERS: readonly AiProviderId[] = [
  'google',
  'openai',
  'anthropic',
  'openrouter'
] as const;

export const DEFAULT_PROVIDER_MODELS: Record<AiProviderId, string> = {
  google: 'gemini-2.5-flash',
  openai: 'gpt-4o',
  anthropic: 'claude-3-7-sonnet-latest',
  openrouter: 'google/gemini-2.5-flash'
};

export const DEFAULT_AI_DETECTION_MODELS: Record<AiProviderId, string> = {
  google: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-haiku-latest',
  openrouter: 'google/gemini-2.5-flash'
};

export const DEFAULT_CHAT_MODELS: Record<AiProviderId, string> = {
  google: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-7-sonnet-latest',
  openrouter: 'google/gemini-2.5-flash'
};

export interface ResolvedFallbackAiConfig {
  provider: AiProviderId;
  model: string;
  apiKey: string;
  envVarName: string;
  baseUrl: string;
  extraConfig: Record<string, unknown> | null;
  keySource: 'database' | 'env' | 'none';
}

export interface ResolvedTaskAiConfig {
  taskType: AiTaskType;
  provider: AiProviderId;
  model: string;
  apiKey: string;
  envVarName: string;
  baseUrl: string;
  maxTokens: number | null;
  temperature: number | null;
  reasoningConfig: Record<string, unknown> | null;
  extraConfig: Record<string, unknown> | null;
  routeSource: 'database' | 'env' | 'default';
  keySource: 'database' | 'env' | 'none';
  fallbackProvider: AiProviderId | null;
  fallbackModel: string | null;
  fallbackEnabled: boolean;
  fallback: ResolvedFallbackAiConfig | null;
}

export interface AiRuntimeTaskSummary {
  taskType: AiTaskType;
  provider: AiProviderId;
  model: string;
  routeSource: 'database' | 'env' | 'default';
  keySource: 'database' | 'env' | 'none';
  hasApiKey: boolean;
  fallbackProvider: AiProviderId | null;
  fallbackModel: string | null;
  fallbackEnabled: boolean;
  fallbackHasApiKey: boolean;
}

export interface AiRuntimeSummary {
  vision: AiRuntimeTaskSummary;
  evaluation: AiRuntimeTaskSummary;
  audio: AiRuntimeTaskSummary;
  ai_detection: AiRuntimeTaskSummary;
  chat: AiRuntimeTaskSummary;
  co_teacher: AiRuntimeTaskSummary;
}

const PROVIDER_ALIASES: Record<string, AiProviderId> = {
  google: 'google',
  gemini: 'google',
  openai: 'openai',
  anthropic: 'anthropic',
  claude: 'anthropic',
  openrouter: 'openrouter'
};

const PROVIDER_KEY_ENV_MAP: Record<AiProviderId, readonly string[]> = {
  google: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  openai: ['OPENAI_API_KEY'],
  anthropic: ['ANTHROPIC_API_KEY'],
  openrouter: ['OPENROUTER_API_KEY']
};

const PROVIDER_MODEL_ENV_MAP: Record<AiProviderId, string> = {
  google: 'GEMINI_MODEL',
  openai: 'OPENAI_MODEL',
  anthropic: 'ANTHROPIC_MODEL',
  openrouter: 'OPENROUTER_MODEL'
};

const FALLBACK_ENV_VAR_MAP: Record<
  AiTaskType,
  { providerEnv: string; modelEnv: string }
> = {
  vision: {
    providerEnv: 'AI_VISION_FALLBACK_PROVIDER',
    modelEnv: 'AI_VISION_FALLBACK_MODEL'
  },
  evaluation: {
    providerEnv: 'AI_EVAL_FALLBACK_PROVIDER',
    modelEnv: 'AI_EVAL_FALLBACK_MODEL'
  },
  audio: {
    providerEnv: 'AI_AUDIO_FALLBACK_PROVIDER',
    modelEnv: 'AI_AUDIO_FALLBACK_MODEL'
  },
  ai_detection: {
    providerEnv: 'AI_DETECTION_FALLBACK_PROVIDER',
    modelEnv: 'AI_DETECTION_FALLBACK_MODEL'
  },
  chat: {
    providerEnv: 'AI_CHAT_FALLBACK_PROVIDER',
    modelEnv: 'AI_CHAT_FALLBACK_MODEL'
  },
  co_teacher: {
    providerEnv: 'AI_COTEACHER_FALLBACK_PROVIDER',
    modelEnv: 'AI_COTEACHER_FALLBACK_MODEL'
  }
};

export function normalizeProvider(
  rawProvider: string | null | undefined,
  fallback: AiProviderId = 'google'
): AiProviderId {
  const cleaned = String(rawProvider || '').trim().toLowerCase();
  if (!cleaned) return fallback;
  const normalized = PROVIDER_ALIASES[cleaned];
  if (!normalized) {
    throw new Error(
      `Unsupported AI provider '${rawProvider}'. Supported providers: ${SUPPORTED_PROVIDERS.join(', ')}.`
    );
  }
  return normalized;
}

function getEnvDefaultModelForProvider(
  provider: AiProviderId,
  taskType?: AiTaskType
): string {
  if (taskType === 'ai_detection') {
    return DEFAULT_AI_DETECTION_MODELS[provider];
  }
  if (taskType === 'chat') {
    return DEFAULT_CHAT_MODELS[provider];
  }
  if (taskType === 'audio' && provider === 'openai') {
    return 'whisper-1';
  }
  const envVar = PROVIDER_MODEL_ENV_MAP[provider];
  const envModel = (process.env[envVar] || '').trim();
  return envModel || DEFAULT_PROVIDER_MODELS[provider];
}

export function getEnvProviderApiKey(provider: AiProviderId): { apiKey: string; envVarName: string } {
  const envVars = PROVIDER_KEY_ENV_MAP[provider];
  for (const envName of envVars) {
    const raw = (process.env[envName] || '').trim();
    if (raw) {
      const firstKey = raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)[0];
      if (firstKey) {
        return { apiKey: firstKey, envVarName: envName };
      }
    }
  }
  return { apiKey: '', envVarName: envVars[0] || 'AI_API_KEY' };
}

export function getEnvProviderBaseUrl(provider: AiProviderId): string {
  const stripTrailingSlash = (url: string): string => url.replace(/\/+$/, '');
  switch (provider) {
    case 'openai':
      return stripTrailingSlash(process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1');
    case 'anthropic':
      return stripTrailingSlash(process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1');
    case 'openrouter':
      return stripTrailingSlash(process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1');
    case 'google':
    default:
      return '';
  }
}

function resolveEnvTaskRoute(taskType: AiTaskType): {
  provider: AiProviderId;
  model: string;
  routeSource: 'env' | 'default';
} {
  if (taskType === 'audio') {
    const rawAudioProvider = (process.env.AI_AUDIO_PROVIDER || '').trim();
    const rawAudioModel = (process.env.AI_AUDIO_MODEL || '').trim();
    const provider = normalizeProvider(rawAudioProvider, 'openai');
    const model =
      rawAudioModel ||
      (provider === 'openai' ? 'whisper-1' : getEnvDefaultModelForProvider(provider));
    return {
      provider,
      model,
      routeSource: rawAudioProvider || rawAudioModel ? 'env' : 'default'
    };
  }

  if (taskType === 'ai_detection') {
    const rawDetectProvider = (process.env.AI_DETECTION_PROVIDER || '').trim();
    const rawDetectModel = (process.env.AI_DETECTION_MODEL || '').trim();
    const globalProviderRaw = (process.env.AI_PROVIDER || '').trim();
    const provider = normalizeProvider(
      rawDetectProvider || globalProviderRaw || 'google',
      'google'
    );
    const model = rawDetectModel || DEFAULT_AI_DETECTION_MODELS[provider];
    return {
      provider,
      model,
      routeSource: rawDetectProvider || rawDetectModel || globalProviderRaw ? 'env' : 'default'
    };
  }

  if (taskType === 'chat') {
    const rawChatProvider = (process.env.AI_CHAT_PROVIDER || '').trim();
    const rawChatModel = (process.env.AI_CHAT_MODEL || '').trim();
    const globalProviderRaw = (process.env.AI_PROVIDER || '').trim();
    const provider = normalizeProvider(
      rawChatProvider || globalProviderRaw || 'google',
      'google'
    );
    const providerEnvModel = (process.env[PROVIDER_MODEL_ENV_MAP[provider]] || '').trim();
    const model = rawChatModel || providerEnvModel || DEFAULT_CHAT_MODELS[provider];
    return {
      provider,
      model,
      routeSource:
        rawChatProvider || rawChatModel || providerEnvModel || globalProviderRaw ? 'env' : 'default'
    };
  }

  if (taskType === 'co_teacher') {
    const rawCtProvider = (process.env.AI_COTEACHER_PROVIDER || '').trim();
    const rawCtModel = (process.env.AI_COTEACHER_MODEL || '').trim();
    const globalProviderRaw = (process.env.AI_PROVIDER || '').trim();
    const provider = normalizeProvider(
      rawCtProvider || globalProviderRaw || 'anthropic',
      'anthropic'
    );
    const providerEnvModel = (process.env[PROVIDER_MODEL_ENV_MAP[provider]] || '').trim();
    const model =
      rawCtModel ||
      providerEnvModel ||
      (provider === 'anthropic' ? 'claude-sonnet-4-6' : DEFAULT_PROVIDER_MODELS[provider]);
    return {
      provider,
      model,
      routeSource:
        rawCtProvider || rawCtModel || providerEnvModel || globalProviderRaw ? 'env' : 'default'
    };
  }

  const isVision = taskType === 'vision';
  const explicitProviderRaw =
    (isVision ? process.env.AI_VISION_PROVIDER : process.env.AI_EVAL_PROVIDER) || '';
  const explicitModel =
    (isVision ? process.env.AI_VISION_MODEL : process.env.AI_EVAL_MODEL) || '';

  const hasExplicitProvider = Boolean(explicitProviderRaw.trim());
  const globalProviderRaw = (process.env.AI_PROVIDER || '').trim();
  const globalModel = (process.env.AI_MODEL || '').trim();

  const provider = normalizeProvider(
    hasExplicitProvider ? explicitProviderRaw : globalProviderRaw || 'google'
  );

  // Only inherit global AI_MODEL when the task did not switch to a different provider
  let model = explicitModel.trim();
  if (!model && !hasExplicitProvider && globalModel) {
    model = globalModel;
  }
  if (!model) {
    model = getEnvDefaultModelForProvider(provider);
  }

  const envConfigured = Boolean(
    explicitProviderRaw.trim() ||
      explicitModel.trim() ||
      globalProviderRaw ||
      globalModel ||
      (process.env[PROVIDER_MODEL_ENV_MAP[provider]] || '').trim()
  );

  return {
    provider,
    model,
    routeSource: envConfigured ? 'env' : 'default'
  };
}

function resolveEnvTaskFallback(taskType: AiTaskType): {
  provider: AiProviderId;
  model: string;
} | null {
  const mapping = FALLBACK_ENV_VAR_MAP[taskType];
  const rawProvider = (process.env[mapping.providerEnv] || '').trim();
  const rawModel = (process.env[mapping.modelEnv] || '').trim();

  if (!rawProvider || !rawModel) {
    return null;
  }

  return {
    provider: normalizeProvider(rawProvider),
    model: rawModel
  };
}

function toJsonRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

export function resolveEnvReasoningConfig(
  provider: AiProviderId,
  taskType: AiTaskType
): Record<string, unknown> | null {
  if (taskType === 'audio' || taskType === 'ai_detection' || taskType === 'chat') {
    return null;
  }

  let raw = '';
  if (provider === 'openrouter') {
    raw =
      (taskType === 'vision'
        ? process.env.OPENROUTER_VISION_REASONING
        : process.env.OPENROUTER_EVAL_REASONING) || '';
  } else if (provider === 'google') {
    raw =
      (taskType === 'vision'
        ? process.env.GEMINI_VISION_THINKING_LEVEL
        : process.env.GEMINI_EVAL_THINKING_LEVEL) || '';
  } else if (provider === 'openai') {
    raw =
      (taskType === 'vision'
        ? process.env.OPENAI_VISION_REASONING
        : process.env.OPENAI_EVAL_REASONING) || '';
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  return {
    effort: trimmed.toLowerCase(),
    thinkingLevel: trimmed.toUpperCase()
  };
}

export interface ProviderCredentials {
  apiKey: string;
  envVarName: string;
  baseUrl: string;
  extraConfig: Record<string, unknown> | null;
  keySource: 'database' | 'env' | 'none';
}

const SMART_PROVIDER_FALLBACK_ORDER: readonly AiProviderId[] = [
  'openrouter',
  'openai',
  'anthropic',
  'google'
] as const;

export async function resolveProviderCredentials(
  provider: AiProviderId
): Promise<ProviderCredentials> {
  const { apiKey: envKey, envVarName } = getEnvProviderApiKey(provider);
  const envBaseUrl = getEnvProviderBaseUrl(provider);

  try {
    const dbConfig = await prisma.aIProviderConfig.findFirst({
      where: { userId: null, provider },
      orderBy: { updatedAt: 'desc' }
    });

    if (dbConfig) {
      const baseUrl = (dbConfig.baseUrl || '').trim().replace(/\/+$/, '') || envBaseUrl;
      const extraConfig = toJsonRecord(dbConfig.extraConfig);

      if (dbConfig.isEnabled && dbConfig.apiKey.trim()) {
        const decrypted = decryptSecret(dbConfig.apiKey).trim();
        if (decrypted) {
          return {
            apiKey: decrypted,
            envVarName,
            baseUrl,
            extraConfig,
            keySource: 'database'
          };
        }
      }

      if (!dbConfig.isEnabled) {
        return {
          apiKey: '',
          envVarName,
          baseUrl,
          extraConfig,
          keySource: 'none'
        };
      }

      return {
        apiKey: envKey,
        envVarName,
        baseUrl,
        extraConfig,
        keySource: envKey ? 'env' : 'none'
      };
    }
  } catch (err) {
    logger.warn({ err, provider }, 'Failed reading AIProviderConfig from DB; falling back to .env');
  }

  return {
    apiKey: envKey,
    envVarName,
    baseUrl: envBaseUrl,
    extraConfig: null,
    keySource: envKey ? 'env' : 'none'
  };
}

async function resolveActiveDefaultForTask(
  taskType: AiTaskType,
  preloaded?: {
    credMap?: Map<AiProviderId, ProviderCredentials>;
    dbRows?: Array<{
      provider: string;
      model: string | null;
      isDefault: boolean;
      isEnabled: boolean;
    }>;
    onlyExplicitDefault?: boolean;
  }
): Promise<{
  provider: AiProviderId;
  model: string;
  creds: ProviderCredentials;
} | null> {
  const dbRows =
    preloaded?.dbRows ??
    (await prisma.aIProviderConfig
      .findMany({
        where: { userId: null },
        select: { provider: true, model: true, isDefault: true, isEnabled: true },
        orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }]
      })
      .catch(() => []));

  const rowByProvider = new Map<
    AiProviderId,
    { provider: string; model: string | null; isDefault: boolean; isEnabled: boolean }
  >();
  for (const row of dbRows) {
    try {
      const normalized = normalizeProvider(row.provider);
      if (!rowByProvider.has(normalized)) {
        rowByProvider.set(normalized, row);
      }
    } catch {
      // Ignore unrecognized provider strings
    }
  }

  const orderedCandidates: AiProviderId[] = [];
  for (const row of dbRows) {
    if (!row.isEnabled || !row.isDefault) continue;
    try {
      const normalized = normalizeProvider(row.provider);
      if (!orderedCandidates.includes(normalized)) {
        orderedCandidates.push(normalized);
      }
    } catch {
      // Ignore unrecognized provider strings
    }
  }
  if (!preloaded?.onlyExplicitDefault) {
    for (const p of SMART_PROVIDER_FALLBACK_ORDER) {
      const row = rowByProvider.get(p);
      if (row && row.isEnabled && !orderedCandidates.includes(p)) {
        orderedCandidates.push(p);
      }
    }
    for (const p of SMART_PROVIDER_FALLBACK_ORDER) {
      if (!orderedCandidates.includes(p)) {
        orderedCandidates.push(p);
      }
    }
  }

  for (const cand of orderedCandidates) {
    if (taskType === 'audio' && (cand === 'anthropic' || cand === 'openrouter')) {
      continue;
    }
    const row = rowByProvider.get(cand);
    if (row && !row.isEnabled) {
      continue;
    }

    const creds = preloaded?.credMap?.get(cand) ?? (await resolveProviderCredentials(cand));
    if (creds.keySource !== 'none' && creds.apiKey) {
      const model =
        taskType !== 'audio'
          ? row?.model?.trim() || getEnvDefaultModelForProvider(cand, taskType)
          : getEnvDefaultModelForProvider(cand, taskType);
      return {
        provider: cand,
        model,
        creds
      };
    }
  }

  return null;
}

export async function resolveTaskAiConfig(taskType: AiTaskType): Promise<ResolvedTaskAiConfig> {
  const validTask = AiTaskTypeSchema.parse(taskType);

  return appCache.getOrSet(`ai:task:${validTask}`, async () => {
    const envRoute = resolveEnvTaskRoute(validTask);
    const envFallback = resolveEnvTaskFallback(validTask);

    let provider = envRoute.provider;
    let model = envRoute.model;
    let routeSource: 'database' | 'env' | 'default' = envRoute.routeSource;
    let maxTokens: number | null = null;
    let temperature: number | null = null;
    let reasoningConfig: Record<string, unknown> | null = null;
    let fallbackProvider: AiProviderId | null = envFallback?.provider ?? null;
    let fallbackModel: string | null = envFallback?.model ?? null;
    let fallbackEnabled = Boolean(envFallback);

    try {
      const dbRoute = await prisma.aITaskRoute.findUnique({
        where: { taskType: validTask }
      });

      if (dbRoute && dbRoute.isActive) {
        provider = normalizeProvider(dbRoute.provider, envRoute.provider);
        model = dbRoute.model.trim() || envRoute.model;
        routeSource = 'database';
        maxTokens = dbRoute.maxTokens ?? null;
        temperature = dbRoute.temperature ?? null;
        reasoningConfig = toJsonRecord(dbRoute.reasoningConfig);
        fallbackProvider = dbRoute.fallbackProvider
          ? normalizeProvider(dbRoute.fallbackProvider)
          : null;
        fallbackModel = dbRoute.fallbackModel?.trim() || null;
        fallbackEnabled = Boolean(
          dbRoute.fallbackEnabled && fallbackProvider && fallbackModel
        );
      }
    } catch (err) {
      logger.warn(
        { err, taskType: validTask },
        'Failed reading AITaskRoute from DB; falling back to .env'
      );
    }

    let creds: ProviderCredentials;
    if (routeSource !== 'database') {
      const explicitDefault = await resolveActiveDefaultForTask(validTask, {
        onlyExplicitDefault: true
      });
      if (explicitDefault) {
        provider = explicitDefault.provider;
        model = explicitDefault.model;
        creds = explicitDefault.creds;
        routeSource = 'default';
      } else {
        creds = await resolveProviderCredentials(provider);
        if (creds.keySource === 'none') {
          const activeDefault = await resolveActiveDefaultForTask(validTask);
          if (activeDefault) {
            provider = activeDefault.provider;
            model = activeDefault.model;
            creds = activeDefault.creds;
            routeSource = 'default';
          }
        }
      }
    } else {
      creds = await resolveProviderCredentials(provider);
    }

    if (routeSource !== 'database') {
      reasoningConfig = resolveEnvReasoningConfig(provider, validTask);
    }

    let fallback: ResolvedFallbackAiConfig | null = null;
    if (fallbackEnabled && fallbackProvider && fallbackModel) {
      const fallbackCreds = await resolveProviderCredentials(fallbackProvider);
      fallback = {
        provider: fallbackProvider,
        model: fallbackModel,
        apiKey: fallbackCreds.apiKey,
        envVarName: fallbackCreds.envVarName,
        baseUrl: fallbackCreds.baseUrl,
        extraConfig: fallbackCreds.extraConfig,
        keySource: fallbackCreds.keySource
      };
    }

    return {
      taskType: validTask,
      provider,
      model,
      apiKey: creds.apiKey,
      envVarName: creds.envVarName,
      baseUrl: creds.baseUrl,
      maxTokens,
      temperature,
      reasoningConfig,
      extraConfig: creds.extraConfig,
      routeSource,
      keySource: creds.keySource,
      fallbackProvider,
      fallbackModel,
      fallbackEnabled,
      fallback
    };
  });
}

export async function getAiRuntimeSummary(): Promise<AiRuntimeSummary> {
  const [vision, evaluation, audio, aiDetection, chat, coTeacher] = await Promise.all([
    resolveTaskAiConfig('vision'),
    resolveTaskAiConfig('evaluation'),
    resolveTaskAiConfig('audio'),
    resolveTaskAiConfig('ai_detection'),
    resolveTaskAiConfig('chat'),
    resolveTaskAiConfig('co_teacher')
  ]);

  const toSummary = (cfg: ResolvedTaskAiConfig): AiRuntimeTaskSummary => ({
    taskType: cfg.taskType,
    provider: cfg.provider,
    model: cfg.model,
    routeSource: cfg.routeSource,
    keySource: cfg.keySource,
    hasApiKey: Boolean(cfg.apiKey),
    fallbackProvider: cfg.fallbackProvider,
    fallbackModel: cfg.fallbackModel,
    fallbackEnabled: cfg.fallbackEnabled,
    fallbackHasApiKey: Boolean(cfg.fallback?.apiKey)
  });

  return {
    vision: toSummary(vision),
    evaluation: toSummary(evaluation),
    audio: toSummary(audio),
    ai_detection: toSummary(aiDetection),
    chat: toSummary(chat),
    co_teacher: toSummary(coTeacher)
  };
}

function mapProviderView(
  provider: AiProviderId,
  dbRow: {
    id: string;
    apiKey: string;
    baseUrl: string | null;
    model: string | null;
    isDefault: boolean;
    isEnabled: boolean;
    extraConfig: unknown;
    updatedAt: Date;
  } | null
): AiProviderConfigView {
  const { apiKey: envKey } = getEnvProviderApiKey(provider);
  const envBaseUrl = getEnvProviderBaseUrl(provider);

  let dbKeyPlain = '';
  if (dbRow?.apiKey.trim()) {
    try {
      dbKeyPlain = decryptSecret(dbRow.apiKey).trim();
    } catch {
      dbKeyPlain = '';
    }
  }

  const hasDbKey = Boolean(dbKeyPlain);
  const hasEnvKey = Boolean(envKey);
  const source: 'database' | 'env' | 'none' = hasDbKey ? 'database' : hasEnvKey ? 'env' : 'none';
  const effectiveKey = hasDbKey ? dbKeyPlain : envKey;

  return {
    id: dbRow?.id,
    provider,
    hasApiKey: Boolean(effectiveKey),
    apiKeyMasked: maskSecret(effectiveKey),
    baseUrl: dbRow?.baseUrl ?? (envBaseUrl || null),
    model: dbRow?.model ?? null,
    isDefault: dbRow?.isDefault ?? false,
    isEnabled: dbRow?.isEnabled ?? true,
    extraConfig: toJsonRecord(dbRow?.extraConfig),
    source,
    updatedAt: dbRow ? dbRow.updatedAt.toISOString() : null
  };
}

export async function listAiProviderConfigs(): Promise<AiProviderConfigView[]> {
  return appCache.getOrSet('ai:providers', async () => {
    const rows = await prisma.aIProviderConfig.findMany({
      where: { userId: null },
      orderBy: { updatedAt: 'asc' }
    });
    const byProvider = new Map(rows.map((r) => [r.provider, r]));
    return SUPPORTED_PROVIDERS.map((p) => mapProviderView(p, byProvider.get(p) ?? null));
  });
}

export async function upsertAiProviderConfig(
  input: UpsertAiProviderConfig
): Promise<AiProviderConfigView> {
  const parsed = UpsertAiProviderConfigSchema.parse(input);

  const saved = await prisma.$transaction(async (tx) => {
    if (parsed.isDefault === true) {
      await tx.aIProviderConfig.updateMany({
        where: { userId: null, provider: { not: parsed.provider } },
        data: { isDefault: false }
      });
    }

    const matchingRows = await tx.aIProviderConfig.findMany({
      where: { userId: null, provider: parsed.provider },
      orderBy: { updatedAt: 'desc' }
    });
    const [existing, ...duplicates] = matchingRows;

    if (duplicates.length > 0) {
      await tx.aIProviderConfig.deleteMany({
        where: { id: { in: duplicates.map((d) => d.id) } }
      });
    }

    const trimmedNewKey = parsed.apiKey !== undefined ? parsed.apiKey.trim() : undefined;
    const encryptedKey =
      parsed.clearApiKey === true
        ? ''
        : trimmedNewKey && trimmedNewKey.length > 0
          ? encryptSecret(trimmedNewKey)
          : (existing?.apiKey ?? '');

    if (existing) {
      return tx.aIProviderConfig.update({
        where: { id: existing.id },
        data: {
          apiKey: encryptedKey,
          ...(parsed.baseUrl !== undefined ? { baseUrl: parsed.baseUrl } : {}),
          ...(parsed.model !== undefined ? { model: parsed.model } : {}),
          ...(parsed.isDefault !== undefined ? { isDefault: parsed.isDefault } : {}),
          ...(parsed.isEnabled !== undefined ? { isEnabled: parsed.isEnabled } : {}),
          ...(parsed.extraConfig !== undefined
            ? { extraConfig: parsed.extraConfig as never }
            : {})
        }
      });
    }

    return tx.aIProviderConfig.create({
      data: {
        userId: null,
        provider: parsed.provider,
        apiKey: encryptedKey,
        baseUrl: parsed.baseUrl ?? null,
        model: parsed.model ?? null,
        isDefault: parsed.isDefault ?? false,
        isEnabled: parsed.isEnabled ?? true,
        extraConfig: (parsed.extraConfig ?? undefined) as never
      }
    });
  }, TX_OPTIONS);

  appCache.delPrefix('ai:');
  appCache.delPrefix('openrouter:');
  return mapProviderView(parsed.provider, saved);
}

export async function clearAiProviderApiKey(
  providerInput: AiProviderId
): Promise<AiProviderConfigView> {
  const provider = AiProviderIdSchema.parse(providerInput);

  const updated = await prisma.$transaction(async (tx) => {
    const matchingRows = await tx.aIProviderConfig.findMany({
      where: { userId: null, provider },
      orderBy: { updatedAt: 'desc' }
    });
    const [primary, ...duplicates] = matchingRows;

    if (duplicates.length > 0) {
      await tx.aIProviderConfig.deleteMany({
        where: { id: { in: duplicates.map((d) => d.id) } }
      });
    }

    if (!primary) {
      return null;
    }

    return tx.aIProviderConfig.update({
      where: { id: primary.id },
      data: { apiKey: '' }
    });
  }, TX_OPTIONS);

  appCache.delPrefix('ai:');
  appCache.delPrefix('openrouter:');
  return mapProviderView(provider, updated);
}

export type AiTaskRouteViewWithOverride = AiTaskRouteView & {
  hasDbOverride: boolean;
};

export async function listAiTaskRoutes(): Promise<AiTaskRouteViewWithOverride[]> {
  return appCache.getOrSet('ai:routes', async () => {
    const tasks: readonly AiTaskType[] = [
      'vision',
      'evaluation',
      'audio',
      'ai_detection',
      'chat',
      'co_teacher'
    ];

    const [dbRoutes, dbProviderRows, ...providerCredEntries] = await Promise.all([
      prisma.aITaskRoute.findMany(),
      prisma.aIProviderConfig
        .findMany({
          where: { userId: null },
          select: { provider: true, model: true, isDefault: true, isEnabled: true },
          orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }]
        })
        .catch(() => []),
      ...SUPPORTED_PROVIDERS.map(
        async (p) => [p, await resolveProviderCredentials(p)] as const
      )
    ]);

    const byTask = new Map(dbRoutes.map((r) => [r.taskType, r]));
    const credMap = new Map<AiProviderId, ProviderCredentials>(providerCredEntries);
    const hasKeyByProvider = new Map<AiProviderId, boolean>(
      providerCredEntries.map(([p, c]) => [p, Boolean(c.apiKey)])
    );

    return Promise.all(
      tasks.map(async (taskType) => {
        const dbRow = byTask.get(taskType);
        if (dbRow && dbRow.isActive) {
          const fbProvider = dbRow.fallbackProvider
            ? normalizeProvider(dbRow.fallbackProvider)
            : null;
          const fbModel = dbRow.fallbackModel?.trim() || null;
          return {
            id: dbRow.id,
            taskType,
            provider: normalizeProvider(dbRow.provider),
            model: dbRow.model,
            fallbackProvider: fbProvider,
            fallbackModel: fbModel,
            fallbackEnabled: Boolean(dbRow.fallbackEnabled && fbProvider && fbModel),
            fallbackHasApiKey: fbProvider ? Boolean(hasKeyByProvider.get(fbProvider)) : false,
            maxTokens: dbRow.maxTokens,
            temperature: dbRow.temperature,
            reasoningConfig: toJsonRecord(dbRow.reasoningConfig),
            isActive: dbRow.isActive,
            source: 'database',
            hasDbOverride: true,
            updatedAt: dbRow.updatedAt.toISOString()
          };
        }

        const envRoute = resolveEnvTaskRoute(taskType);
        const envFallback = resolveEnvTaskFallback(taskType);
        let provider = envRoute.provider;
        let model = envRoute.model;
        let source: 'env' | 'default' = envRoute.routeSource;

        const explicitDefault = await resolveActiveDefaultForTask(taskType, {
          credMap,
          dbRows: dbProviderRows,
          onlyExplicitDefault: true
        });
        if (explicitDefault) {
          provider = explicitDefault.provider;
          model = explicitDefault.model;
          source = 'default';
        } else if (!hasKeyByProvider.get(provider)) {
          const activeDefault = await resolveActiveDefaultForTask(taskType, {
            credMap,
            dbRows: dbProviderRows
          });
          if (activeDefault) {
            provider = activeDefault.provider;
            model = activeDefault.model;
            source = 'default';
          }
        }

        return {
          id: dbRow?.id,
          taskType,
          provider,
          model,
          fallbackProvider: envFallback?.provider ?? null,
          fallbackModel: envFallback?.model ?? null,
          fallbackEnabled: Boolean(envFallback),
          fallbackHasApiKey: envFallback ? Boolean(hasKeyByProvider.get(envFallback.provider)) : false,
          maxTokens: null,
          temperature: null,
          reasoningConfig: resolveEnvReasoningConfig(provider, taskType),
          isActive: dbRow ? dbRow.isActive : true,
          source,
          hasDbOverride: Boolean(dbRow),
          updatedAt: dbRow ? dbRow.updatedAt.toISOString() : null
        };
      })
    );
  });
}

export async function upsertAiTaskRoute(
  input: UpsertAiTaskRoute
): Promise<AiTaskRouteViewWithOverride> {
  const parsed = UpsertAiTaskRouteSchema.parse(input);
  const existing = await prisma.aITaskRoute.findUnique({
    where: { taskType: parsed.taskType }
  });
  const fallbackProvider = parsed.fallbackProvider ?? null;
  const fallbackModel = parsed.fallbackModel?.trim() || null;
  const fallbackEnabled = Boolean(
    parsed.fallbackEnabled && fallbackProvider && fallbackModel
  );

  const nextFallbackProvider =
    parsed.fallbackProvider !== undefined
      ? fallbackProvider
      : existing?.fallbackProvider
        ? normalizeProvider(existing.fallbackProvider)
        : null;
  const nextFallbackModel =
    parsed.fallbackModel !== undefined
      ? fallbackModel
      : existing?.fallbackModel?.trim() || null;
  const requestedFallbackEnabled =
    parsed.fallbackEnabled !== undefined
      ? Boolean(parsed.fallbackEnabled)
      : Boolean(existing?.fallbackEnabled);
  const effectiveFallbackEnabled = Boolean(
    requestedFallbackEnabled && nextFallbackProvider && nextFallbackModel
  );

  const saved = await prisma.aITaskRoute.upsert({
    where: { taskType: parsed.taskType },
    create: {
      taskType: parsed.taskType,
      provider: parsed.provider,
      model: parsed.model.trim(),
      fallbackProvider,
      fallbackModel,
      fallbackEnabled,
      maxTokens: parsed.maxTokens ?? null,
      temperature: parsed.temperature ?? null,
      reasoningConfig: (parsed.reasoningConfig ?? undefined) as never,
      isActive: parsed.isActive ?? true
    },
    update: {
      provider: parsed.provider,
      model: parsed.model.trim(),
      ...(parsed.fallbackProvider !== undefined ? { fallbackProvider } : {}),
      ...(parsed.fallbackModel !== undefined ? { fallbackModel } : {}),
      ...(parsed.fallbackEnabled !== undefined ||
      parsed.fallbackProvider !== undefined ||
      parsed.fallbackModel !== undefined
        ? { fallbackEnabled: effectiveFallbackEnabled }
        : {}),
      ...(parsed.maxTokens !== undefined ? { maxTokens: parsed.maxTokens } : {}),
      ...(parsed.temperature !== undefined ? { temperature: parsed.temperature } : {}),
      ...(parsed.reasoningConfig !== undefined
        ? { reasoningConfig: (parsed.reasoningConfig ?? null) as never }
        : {}),
      isActive: parsed.isActive ?? existing?.isActive ?? true
    }
  });

  appCache.delPrefix('ai:');

  const savedFbProvider = saved.fallbackProvider
    ? AiProviderIdSchema.parse(saved.fallbackProvider)
    : null;
  const fbCreds = savedFbProvider ? await resolveProviderCredentials(savedFbProvider) : null;

  return {
    id: saved.id,
    taskType: AiTaskTypeSchema.parse(saved.taskType),
    provider: AiProviderIdSchema.parse(saved.provider),
    model: saved.model,
    fallbackProvider: savedFbProvider,
    fallbackModel: saved.fallbackModel ?? null,
    fallbackEnabled: Boolean(saved.fallbackEnabled && savedFbProvider && saved.fallbackModel),
    fallbackHasApiKey: Boolean(fbCreds?.apiKey),
    maxTokens: saved.maxTokens,
    temperature: saved.temperature,
    reasoningConfig: toJsonRecord(saved.reasoningConfig),
    isActive: saved.isActive,
    source: saved.isActive ? 'database' : 'env',
    hasDbOverride: true,
    updatedAt: saved.updatedAt.toISOString()
  };
}

export async function deleteAiTaskRoute(taskType: AiTaskType): Promise<{
  deleted: boolean;
  taskType: AiTaskType;
  activeRoute: AiTaskRouteViewWithOverride;
}> {
  const validTask = AiTaskTypeSchema.parse(taskType);
  const existing = await prisma.aITaskRoute.findUnique({ where: { taskType: validTask } });
  if (existing) {
    await prisma.aITaskRoute.delete({ where: { taskType: validTask } });
  }

  appCache.delPrefix('ai:');

  const resolved = await resolveTaskAiConfig(validTask);

  return {
    deleted: Boolean(existing),
    taskType: validTask,
    activeRoute: {
      taskType: validTask,
      provider: resolved.provider,
      model: resolved.model,
      fallbackProvider: resolved.fallbackProvider,
      fallbackModel: resolved.fallbackModel,
      fallbackEnabled: resolved.fallbackEnabled,
      fallbackHasApiKey: Boolean(resolved.fallback?.apiKey),
      maxTokens: resolved.maxTokens,
      temperature: resolved.temperature,
      reasoningConfig: resolved.reasoningConfig,
      isActive: true,
      source: resolved.routeSource,
      hasDbOverride: false,
      updatedAt: null
    }
  };
}

export async function testAiProviderConnection(
  providerInput: AiProviderId,
  overrideApiKey?: string
): Promise<{
  ok: boolean;
  provider: AiProviderId;
  model: string;
  latencyMs: number;
  message: string;
}> {
  const provider = AiProviderIdSchema.parse(providerInput);
  const dbRow = await prisma.aIProviderConfig
    .findFirst({
      where: { userId: null, provider },
      orderBy: { updatedAt: 'desc' },
      select: { model: true, isEnabled: true }
    })
    .catch(() => null);
  const model = dbRow?.model?.trim() || getEnvDefaultModelForProvider(provider);

  if (dbRow && !dbRow.isEnabled) {
    return {
      ok: false,
      provider,
      model,
      latencyMs: 0,
      message: 'Provider is currently disabled. Enable it before testing.'
    };
  }

  const creds = await resolveProviderCredentials(provider);
  const trimmedOverride = typeof overrideApiKey === 'string' ? overrideApiKey.trim() : '';
  const effectiveApiKey = trimmedOverride || creds.apiKey;
  const testingUnsavedKey = Boolean(trimmedOverride);

  if (!effectiveApiKey) {
    return {
      ok: false,
      provider,
      model,
      latencyMs: 0,
      message: `No API key configured for ${provider} (${creds.envVarName}).`
    };
  }

  const start = Date.now();
  const timeoutSignal = AbortSignal.timeout(15000);

  try {
    let url: string;
    const headers: Record<string, string> = {};

    switch (provider) {
      case 'google': {
        url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1';
        headers['x-goog-api-key'] = effectiveApiKey;
        break;
      }
      case 'openai': {
        url = `${creds.baseUrl}/models`;
        headers.Authorization = `Bearer ${effectiveApiKey}`;
        break;
      }
      case 'openrouter': {
        url = `${creds.baseUrl}/auth/key`;
        headers.Authorization = `Bearer ${effectiveApiKey}`;
        break;
      }
      case 'anthropic': {
        url = `${creds.baseUrl}/models`;
        headers['x-api-key'] = effectiveApiKey;
        headers['anthropic-version'] = '2023-06-01';
        break;
      }
    }

    const res = await fetch(url, { method: 'GET', headers, signal: timeoutSignal });
    const latencyMs = Date.now() - start;

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        ok: false,
        provider,
        model,
        latencyMs,
        message: `Provider returned HTTP ${res.status}: ${text.slice(0, 200) || res.statusText}`
      };
    }

    let openRouterLabelSuffix = '';
    if (provider === 'openrouter') {
      try {
        const body = (await res.json()) as { data?: { label?: unknown } };
        const label =
          typeof body?.data?.label === 'string' && body.data.label.trim()
            ? body.data.label.trim()
            : null;
        if (label) {
          openRouterLabelSuffix = ` (key: ${label})`;
        }
      } catch {
        // Non-fatal if JSON body is omitted
      }
    }

    const unsavedNote = testingUnsavedKey ? ' [unsaved draft key — click Save to persist]' : '';
    return {
      ok: true,
      provider,
      model,
      latencyMs,
      message: `Connected to ${provider} successfully${openRouterLabelSuffix} (${latencyMs}ms).${unsavedNote}`
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      provider,
      model,
      latencyMs,
      message: `Connection failed: ${msg}`
    };
  }
}
