import { type AiProviderId, type AiTaskType } from '@edumenai/shared';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import {
  resolveProviderCredentials,
  resolveTaskAiConfig
} from '../services/ai-settings.service.js';
import { callAnthropicAdapter } from './adapters/anthropic.adapter.js';
import { callGoogleAdapter, getGoogleClient } from './adapters/google.adapter.js';
import { callOpenAiAdapter } from './adapters/openai.adapter.js';
import { callOpenRouterAdapter } from './adapters/openrouter.adapter.js';
import {
  AiServiceError,
  classifyAiProviderError,
  PROVIDER_DISPLAY_NAMES,
  type AiAdapterParams,
  type AiAdapterResult,
  type AiChatTurn,
  type AiFilePayload,
  type AiUsageMetrics
} from './errors/ai-gateway.error.js';

export {
  AiServiceError,
  classifyAiProviderError,
  PROVIDER_DISPLAY_NAMES,
  type AiAdapterParams,
  type AiAdapterResult,
  type AiChatTurn,
  type AiFilePayload,
  type AiUsageMetrics
};

const PROVIDER_ADAPTERS: Record<
  AiProviderId,
  (params: AiAdapterParams) => Promise<AiAdapterResult>
> = {
  google: callGoogleAdapter,
  openai: callOpenAiAdapter,
  openrouter: callOpenRouterAdapter,
  anthropic: callAnthropicAdapter
};

function resolveMaxOutputTokens(
  provider: AiProviderId,
  taskType: AiTaskType,
  explicitMax?: number | null,
  routeMax?: number | null
): number {
  if (typeof explicitMax === 'number' && explicitMax > 0) return explicitMax;
  if (typeof routeMax === 'number' && routeMax > 0) return routeMax;

  if (taskType === 'evaluation') {
    const envMax = Number(process.env.AI_EVAL_MAX_TOKENS || 0);
    if (envMax > 0) return envMax;
    return provider === 'anthropic' ? 8192 : 16384;
  }
  if (taskType === 'vision') {
    const envVisionMax = Number(process.env.AI_VISION_MAX_TOKENS || 0);
    if (envVisionMax > 0) return envVisionMax;
    return provider === 'anthropic' ? 8192 : 16384;
  }
  if (taskType === 'ai_detection') {
    return 2048;
  }
  if (taskType === 'chat' || taskType === 'co_teacher') {
    return 1200;
  }
  return 4096;
}

export function isFallbackEligibleError(err: AiServiceError): boolean {
  return (
    err.code === 'AI_TIMEOUT' ||
    err.code === 'PROVIDER_OVERLOADED' ||
    err.code === 'QUOTA_EXCEEDED' ||
    err.code === 'MISSING_API_KEY' ||
    err.code === 'EMPTY_AI_RESPONSE' ||
    err.code === 'MODEL_NOT_FOUND' ||
    err.code === 'INVALID_API_KEY' ||
    (err.code === 'AI_PROVIDER_ERROR' && err.statusCode >= 500)
  );
}

export interface FallbackOriginInfo {
  provider: AiProviderId;
  model: string;
  code: string;
  message: string;
}

export interface InvokeAiModelParams {
  taskType?: AiTaskType;
  operationName?: string;
  systemPrompt?: string;
  dynamicSystemContext?: string | null;
  userPrompt?: string;
  messages?: AiChatTurn[] | null;
  file?: AiFilePayload | null;
  files?: AiFilePayload[] | null;
  jsonSchema?: Record<string, unknown> | null;
  schemaName?: string;
  temperature?: number;
  maxOutputTokens?: number | null;
  routeOverride?: { provider: AiProviderId; model: string } | null;
  usePromptCache?: boolean;
}

export interface InvokeAiModelResult {
  text: string;
  finishReason: string;
  provider: AiProviderId;
  model: string;
  usage: AiUsageMetrics;
  latencyMs: number;
  usedFallback?: boolean;
  fallbackFrom?: FallbackOriginInfo | null;
}

export function isLengthTruncated(finishReason: string | null | undefined): boolean {
  const norm = String(finishReason || '').trim().toLowerCase();
  return norm === 'length' || norm === 'max_tokens';
}

export async function invokeAiModel({
  taskType = 'evaluation',
  operationName = 'AiOperation',
  systemPrompt = '',
  dynamicSystemContext = null,
  userPrompt = '',
  messages = null,
  file = null,
  files = null,
  jsonSchema = null,
  schemaName = 'marking_report',
  temperature = 0.0,
  maxOutputTokens = null,
  routeOverride = null,
  usePromptCache = true
}: InvokeAiModelParams): Promise<InvokeAiModelResult> {
  const resolved = await resolveTaskAiConfig(taskType);
  const hasOverride = Boolean(routeOverride && routeOverride.provider && routeOverride.model?.trim());
  const overrideCreds =
    hasOverride && routeOverride
      ? await resolveProviderCredentials(routeOverride.provider)
      : null;

  const provider =
    hasOverride && routeOverride ? routeOverride.provider : resolved.provider;
  const model =
    hasOverride && routeOverride ? routeOverride.model.trim() : resolved.model;
  const apiKey = overrideCreds ? overrideCreds.apiKey : resolved.apiKey;
  const envVarName = overrideCreds ? overrideCreds.envVarName : resolved.envVarName;
  const baseUrl = overrideCreds ? overrideCreds.baseUrl : resolved.baseUrl;
  const extraConfig = overrideCreds ? overrideCreds.extraConfig : resolved.extraConfig;
  const keySource = overrideCreds ? overrideCreds.keySource : resolved.keySource;
  const reasoningConfig =
    hasOverride && routeOverride && routeOverride.provider !== resolved.provider
      ? null
      : resolved.reasoningConfig;

  const providerLabel = PROVIDER_DISPLAY_NAMES[provider] || provider;

  const fallback = resolved.fallback;
  const canUseFallback = Boolean(
    fallback &&
      fallback.apiKey &&
      PROVIDER_ADAPTERS[fallback.provider] &&
      (fallback.provider !== provider || fallback.model !== model)
  );

  const effectiveTemperature = resolved.temperature ?? temperature;
  const resolvedFiles =
    Array.isArray(files) && files.length > 0 ? files : file ? [file] : [];

  let primaryError: AiServiceError | null = null;

  if (!apiKey) {
    primaryError = new AiServiceError({
      message: `${providerLabel} API key (${envVarName}) is not configured in settings or .env for ${taskType} tasks.`,
      statusCode: 500,
      code: 'MISSING_API_KEY',
      provider,
      model,
      taskType
    });
  } else {
    const adapter = PROVIDER_ADAPTERS[provider];
    if (!adapter) {
      throw new AiServiceError({
        message: `No adapter implemented for AI provider '${provider}'.`,
        statusCode: 500,
        code: 'UNSUPPORTED_PROVIDER',
        provider,
        model,
        taskType
      });
    }

    const effectiveMaxTokens = resolveMaxOutputTokens(
      provider,
      taskType,
      maxOutputTokens,
      hasOverride && routeOverride?.provider !== resolved.provider ? null : resolved.maxTokens
    );
    const keyTail = apiKey.length > 6 ? apiKey.slice(-6) : 'KEY';

    logger.info(
      {
        taskType,
        operationName,
        provider,
        model,
        routeSource: hasOverride ? 'instructor_override' : resolved.routeSource,
        keySource,
        keyTail,
        maxTokens: effectiveMaxTokens
      },
      `[AI Gateway] [${taskType.toUpperCase()}] ${operationName}: invoking '${model}' on ${providerLabel}`
    );

    const startedAt = Date.now();
    try {
      const rawOutput = await adapter({
        provider,
        taskType,
        apiKey,
        baseUrl,
        model,
        systemPrompt,
        dynamicSystemContext,
        userPrompt,
        messages,
        file: resolvedFiles[0] ?? null,
        files: resolvedFiles,
        jsonSchema,
        schemaName,
        temperature: effectiveTemperature,
        maxOutputTokens: effectiveMaxTokens,
        timeoutMs: env.aiTimeoutMs,
        reasoningConfig,
        extraConfig,
        usePromptCache
      });

      const latencyMs = Date.now() - startedAt;
      const text = String(rawOutput.text || '').trim();
      const finishReason = rawOutput.finishReason || 'stop';

      if (!text) {
        throw new AiServiceError({
          message: `Received empty response from ${providerLabel} (${model}) (finishReason=${finishReason}).`,
          statusCode: 502,
          code: 'EMPTY_AI_RESPONSE',
          provider,
          model,
          taskType
        });
      }

      logger.info(
        { taskType, operationName, provider, model, finishReason, latencyMs },
        `[AI Gateway] [${taskType.toUpperCase()}] ${operationName} succeeded`
      );

      return {
        text,
        finishReason,
        provider,
        model,
        latencyMs,
        usedFallback: false,
        fallbackFrom: null,
        usage: {
          promptTokens: rawOutput.promptTokens,
          completionTokens: rawOutput.completionTokens,
          totalTokens: rawOutput.totalTokens,
          cacheReadTokens: rawOutput.cacheReadTokens ?? null,
          cacheWriteTokens: rawOutput.cacheWriteTokens ?? null,
          latencyMs
        }
      };
    } catch (err) {
      const classified = classifyAiProviderError(provider, model, taskType, err);
      logger.error(
        {
          taskType,
          operationName,
          provider,
          model,
          code: classified.code,
          statusCode: classified.statusCode,
          message: classified.message
        },
        `[AI Gateway] [${taskType.toUpperCase()}] ${operationName} failed`
      );
      primaryError = classified;
    }
  }

  if (!primaryError || !isFallbackEligibleError(primaryError) || !canUseFallback || !fallback) {
    throw primaryError;
  }

  const fbProvider = fallback.provider;
  const fbModel = fallback.model;
  const fbLabel = PROVIDER_DISPLAY_NAMES[fbProvider] || fbProvider;
  const fbAdapter = PROVIDER_ADAPTERS[fbProvider];
  const fbMaxTokens = resolveMaxOutputTokens(
    fbProvider,
    taskType,
    maxOutputTokens,
    resolved.maxTokens
  );

  logger.warn(
    {
      taskType,
      operationName,
      primaryProvider: provider,
      primaryModel: model,
      primaryCode: primaryError.code,
      primaryMessage: primaryError.message,
      fallbackProvider: fbProvider,
      fallbackModel: fbModel
    },
    `[AI Gateway] [${taskType.toUpperCase()}] ${operationName}: primary failed (${primaryError.code}); executing automatic fallback '${fbModel}' on ${fbLabel}`
  );

  const fbStartedAt = Date.now();
  try {
    const fbRaw = await fbAdapter({
      provider: fbProvider,
      taskType,
      apiKey: fallback.apiKey,
      baseUrl: fallback.baseUrl,
      model: fbModel,
      systemPrompt,
      dynamicSystemContext,
      userPrompt,
      messages,
      file: resolvedFiles[0] ?? null,
      files: resolvedFiles,
      jsonSchema,
      schemaName,
      temperature: effectiveTemperature,
      maxOutputTokens: fbMaxTokens,
      timeoutMs: env.aiTimeoutMs,
      reasoningConfig: null,
      extraConfig: fallback.extraConfig,
      usePromptCache
    });

    const latencyMs = Date.now() - fbStartedAt;
    const text = String(fbRaw.text || '').trim();
    const finishReason = fbRaw.finishReason || 'stop';

    if (!text) {
      throw new AiServiceError({
        message: `Received empty response from ${fbLabel} (${fbModel}) (finishReason=${finishReason}).`,
        statusCode: 502,
        code: 'EMPTY_AI_RESPONSE',
        provider: fbProvider,
        model: fbModel,
        taskType
      });
    }

    logger.info(
      {
        taskType,
        operationName,
        provider: fbProvider,
        model: fbModel,
        finishReason,
        latencyMs,
        usedFallback: true
      },
      `[AI Gateway] [${taskType.toUpperCase()}] ${operationName} succeeded via fallback`
    );

    return {
      text,
      finishReason,
      provider: fbProvider,
      model: fbModel,
      latencyMs,
      usedFallback: true,
      fallbackFrom: {
        provider,
        model,
        code: primaryError.code,
        message: primaryError.message
      },
      usage: {
        promptTokens: fbRaw.promptTokens,
        completionTokens: fbRaw.completionTokens,
        totalTokens: fbRaw.totalTokens,
        cacheReadTokens: fbRaw.cacheReadTokens ?? null,
        cacheWriteTokens: fbRaw.cacheWriteTokens ?? null,
        latencyMs
      }
    };
  } catch (fbErr) {
    const fbClassified = classifyAiProviderError(fbProvider, fbModel, taskType, fbErr);
    logger.error(
      {
        taskType,
        operationName,
        primaryProvider: provider,
        primaryModel: model,
        fallbackProvider: fbProvider,
        fallbackModel: fbModel,
        fallbackCode: fbClassified.code,
        fallbackMessage: fbClassified.message
      },
      `[AI Gateway] [${taskType.toUpperCase()}] ${operationName} fallback also failed`
    );

    throw new AiServiceError({
      message: `Primary (${providerLabel} ${model}: ${primaryError.message}) and fallback (${fbLabel} ${fbModel}: ${fbClassified.message}) both failed.`,
      statusCode: fbClassified.statusCode,
      code: fbClassified.code,
      provider: fbProvider,
      model: fbModel,
      taskType,
      isQuotaError: primaryError.isQuotaError && fbClassified.isQuotaError
    });
  }
}

export interface TranscribeAudioParams {
  fileBuffer: Buffer;
  mimeType: string;
  filename?: string;
  language?: string;
  prompt?: string;
}

export interface TranscribeAudioResult {
  text: string;
  provider: AiProviderId;
  model: string;
  usage: AiUsageMetrics;
  latencyMs: number;
  usedFallback?: boolean;
  fallbackFrom?: FallbackOriginInfo | null;
}

async function executeSingleTranscribeAttempt(params: {
  provider: AiProviderId;
  model: string;
  apiKey: string;
  baseUrl: string;
  fileBuffer: Buffer;
  mimeType: string;
  filename: string;
  language?: string;
  prompt?: string;
}): Promise<{
  text: string;
  provider: AiProviderId;
  model: string;
  usage: AiUsageMetrics;
  latencyMs: number;
}> {
  const { provider, model, apiKey, baseUrl, fileBuffer, mimeType, filename, language, prompt } =
    params;
  const providerLabel = PROVIDER_DISPLAY_NAMES[provider] || provider;
  const startedAt = Date.now();

  if (provider === 'google') {
    const ai = getGoogleClient(apiKey);
    const response = await ai.models.generateContent({
      model,
      contents: [
        { inlineData: { data: fileBuffer.toString('base64'), mimeType } },
        {
          text:
            prompt?.trim() ||
            'Transcribe the audio verbatim as clean plain text without adding commentary.'
        }
      ],
      config: {
        temperature: 0,
        abortSignal: AbortSignal.timeout(env.aiTimeoutMs)
      }
    });

    const latencyMs = Date.now() - startedAt;
    const usageMeta = response.usageMetadata;
    const usage: AiUsageMetrics = {
      promptTokens:
        typeof usageMeta?.promptTokenCount === 'number' ? usageMeta.promptTokenCount : null,
      completionTokens:
        typeof usageMeta?.candidatesTokenCount === 'number'
          ? usageMeta.candidatesTokenCount
          : null,
      totalTokens:
        typeof usageMeta?.totalTokenCount === 'number' ? usageMeta.totalTokenCount : null,
      latencyMs
    };

    return {
      text: (response.text || '').trim(),
      provider,
      model,
      usage,
      latencyMs
    };
  }

  if (provider === 'openai' || provider === 'openrouter') {
    const cleanBaseUrl = baseUrl.replace(/\/+$/, '');
    const url = `${cleanBaseUrl}/audio/transcriptions`;
    const formData = new FormData();
    formData.append('file', new Blob([new Uint8Array(fileBuffer)], { type: mimeType }), filename);
    formData.append('model', model);
    if (language) formData.append('language', language);
    if (prompt) formData.append('prompt', prompt);

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`
      },
      body: formData,
      signal: AbortSignal.timeout(env.aiTimeoutMs)
    });

    const rawText = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      parsed = { text: rawText };
    }

    if (!response.ok) {
      const err = new Error(
        typeof (parsed.error as Record<string, unknown> | undefined)?.message === 'string'
          ? String((parsed.error as Record<string, unknown>).message)
          : rawText || `HTTP ${response.status}`
      ) as Error & { statusCode?: number; error?: unknown };
      err.statusCode = response.status;
      err.error = parsed.error ?? parsed;
      throw err;
    }

    const latencyMs = Date.now() - startedAt;
    const text = typeof parsed.text === 'string' ? parsed.text.trim() : '';
    return {
      text,
      provider,
      model,
      latencyMs,
      usage: {
        promptTokens: null,
        completionTokens: null,
        totalTokens: null,
        latencyMs
      }
    };
  }

  throw new AiServiceError({
    message: `Audio transcription is not supported on ${providerLabel}. Use OpenAI (whisper-1) or Google Gemini.`,
    statusCode: 400,
    code: 'UNSUPPORTED_AUDIO_PROVIDER',
    provider,
    model,
    taskType: 'audio'
  });
}

export async function transcribeAudio({
  fileBuffer,
  mimeType,
  filename = 'audio.mp3',
  language,
  prompt
}: TranscribeAudioParams): Promise<TranscribeAudioResult> {
  const resolved = await resolveTaskAiConfig('audio');
  const { provider, model, apiKey, envVarName, baseUrl } = resolved;
  const providerLabel = PROVIDER_DISPLAY_NAMES[provider] || provider;

  const fallback = resolved.fallback;
  const canUseFallback = Boolean(
    fallback &&
      fallback.apiKey &&
      (fallback.provider !== provider || fallback.model !== model)
  );

  let primaryError: AiServiceError | null = null;

  if (!apiKey) {
    primaryError = new AiServiceError({
      message: `${providerLabel} API key (${envVarName}) is not configured in settings or .env for audio tasks.`,
      statusCode: 500,
      code: 'MISSING_API_KEY',
      provider,
      model,
      taskType: 'audio'
    });
  } else {
    try {
      const res = await executeSingleTranscribeAttempt({
        provider,
        model,
        apiKey,
        baseUrl,
        fileBuffer,
        mimeType,
        filename,
        language,
        prompt
      });
      return {
        ...res,
        usedFallback: false,
        fallbackFrom: null
      };
    } catch (err) {
      primaryError = classifyAiProviderError(provider, model, 'audio', err);
    }
  }

  if (!primaryError || !isFallbackEligibleError(primaryError) || !canUseFallback || !fallback) {
    throw primaryError;
  }

  const fbLabel = PROVIDER_DISPLAY_NAMES[fallback.provider] || fallback.provider;
  logger.warn(
    {
      taskType: 'audio',
      primaryProvider: provider,
      primaryModel: model,
      primaryCode: primaryError.code,
      fallbackProvider: fallback.provider,
      fallbackModel: fallback.model
    },
    `[AI Gateway] [AUDIO] Primary failed (${primaryError.code}); executing automatic fallback '${fallback.model}' on ${fbLabel}`
  );

  try {
    const fbRes = await executeSingleTranscribeAttempt({
      provider: fallback.provider,
      model: fallback.model,
      apiKey: fallback.apiKey,
      baseUrl: fallback.baseUrl,
      fileBuffer,
      mimeType,
      filename,
      language,
      prompt
    });

    return {
      ...fbRes,
      usedFallback: true,
      fallbackFrom: {
        provider,
        model,
        code: primaryError.code,
        message: primaryError.message
      }
    };
  } catch (fbErr) {
    const fbClassified = classifyAiProviderError(fallback.provider, fallback.model, 'audio', fbErr);
    throw new AiServiceError({
      message: `Primary (${providerLabel} ${model}: ${primaryError.message}) and fallback (${fbLabel} ${fallback.model}: ${fbClassified.message}) both failed.`,
      statusCode: fbClassified.statusCode,
      code: fbClassified.code,
      provider: fallback.provider,
      model: fallback.model,
      taskType: 'audio',
      isQuotaError: primaryError.isQuotaError && fbClassified.isQuotaError
    });
  }
}
