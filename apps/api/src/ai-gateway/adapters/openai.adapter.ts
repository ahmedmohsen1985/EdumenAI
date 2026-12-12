import { logger } from '../../lib/logger.js';
import {
  HttpJsonError,
  postJsonRequest,
  type AiAdapterParams,
  type AiAdapterResult
} from '../errors/ai-gateway.error.js';

function extractOpenAiMessageText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .filter(
        (part): part is { text: string } =>
          Boolean(part) && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string'
      )
      .map((part) => part.text)
      .join('\n')
      .trim();
  }
  return '';
}

const OPENROUTER_MIN_CACHE_CHARS = 2500;

interface OpenAiChatResponse {
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: unknown;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_tokens_details?: {
      cached_tokens?: number;
    };
  };
}

export async function callOpenAiCompatibleAdapter({
  provider,
  taskType,
  apiKey,
  baseUrl,
  model,
  systemPrompt,
  dynamicSystemContext,
  userPrompt,
  messages: chatMessages,
  file,
  files,
  jsonSchema,
  schemaName,
  temperature,
  maxOutputTokens,
  timeoutMs,
  reasoningConfig,
  extraConfig,
  usePromptCache: promptCacheEnabled = true
}: AiAdapterParams): Promise<AiAdapterResult> {
  const cleanBaseUrl = baseUrl.replace(/\/+$/, '');
  const url = `${cleanBaseUrl}/chat/completions`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`
  };

  if (provider === 'openrouter') {
    const siteUrl =
      typeof extraConfig?.siteUrl === 'string' && extraConfig.siteUrl.trim()
        ? extraConfig.siteUrl.trim()
        : process.env.OPENROUTER_SITE_URL || 'https://edumenai.the-amaj.com';
    const appName =
      typeof extraConfig?.appName === 'string' && extraConfig.appName.trim()
        ? extraConfig.appName.trim()
        : process.env.OPENROUTER_APP_NAME || 'EdumenAI';

    headers['HTTP-Referer'] = siteUrl;
    headers['X-Title'] = appName;
  }

  const mapFilesToBlocks = (
    list: Array<{ base64: string; mimeType: string; filename?: string }>
  ): Array<Record<string, unknown>> =>
    list.map((f) =>
      f.mimeType === 'application/pdf'
        ? {
            type: 'file',
            file: {
              filename: f.filename || 'document.pdf',
              file_data: `data:application/pdf;base64,${f.base64}`
            }
          }
        : {
            type: 'image_url',
            image_url: {
              url: `data:${f.mimeType};base64,${f.base64}`,
              detail: 'high'
            }
          }
    );

  const resolvedFiles =
    Array.isArray(files) && files.length > 0 ? files : file ? [file] : [];

  let userContent: string | Array<Record<string, unknown>> = userPrompt;
  if (resolvedFiles.length > 0) {
    userContent = [...mapFilesToBlocks(resolvedFiles), { type: 'text', text: userPrompt }];
  }

  const dynamicText = dynamicSystemContext?.trim() || '';
  const isOpenRouterCacheControlModel =
    provider === 'openrouter' && /^(anthropic\/|google\/gemini-)/i.test(model);

  const buildMessages = (useCacheControl: boolean): Array<Record<string, unknown>> => {
    const msgs: Array<Record<string, unknown>> = [];
    if (
      useCacheControl &&
      promptCacheEnabled !== false &&
      isOpenRouterCacheControlModel &&
      systemPrompt &&
      systemPrompt.length >= OPENROUTER_MIN_CACHE_CHARS
    ) {
      const systemBlocks: Array<Record<string, unknown>> = [
        { type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }
      ];
      if (dynamicText) {
        systemBlocks.push({ type: 'text', text: dynamicText });
      }
      msgs.push({ role: 'system', content: systemBlocks });
    } else {
      const combinedSystem = [systemPrompt, dynamicText].filter(Boolean).join('\n\n');
      if (combinedSystem) {
        msgs.push({ role: 'system', content: combinedSystem });
      }
    }

    if (Array.isArray(chatMessages) && chatMessages.length > 0) {
      let lastUserIdx = -1;
      for (let i = chatMessages.length - 1; i >= 0; i -= 1) {
        if (chatMessages[i]?.role === 'user') {
          lastUserIdx = i;
          break;
        }
      }
      for (let i = 0; i < chatMessages.length; i += 1) {
        const turn = chatMessages[i]!;
        const turnFiles = [
          ...(Array.isArray(turn.files) ? turn.files : []),
          ...(i === lastUserIdx ? resolvedFiles : [])
        ];
        if (turnFiles.length > 0) {
          msgs.push({
            role: turn.role,
            content: [...mapFilesToBlocks(turnFiles), { type: 'text', text: turn.content }]
          });
        } else {
          msgs.push({ role: turn.role, content: turn.content });
        }
      }
      if (lastUserIdx === -1 && resolvedFiles.length > 0) {
        msgs.push({ role: 'user', content: userContent });
      }
    } else {
      msgs.push({ role: 'user', content: userContent });
    }
    return msgs;
  };

  const isOpenAiReasoningModel = provider === 'openai' && /^(o[134]|gpt-5)/i.test(model);

  const buildPayload = (
    responseFormatMode: 'json_schema' | 'json_object' | 'none',
    useCacheControl = true,
    includeReasoning = true
  ): Record<string, unknown> => {
    const payload: Record<string, unknown> = {
      model,
      messages: buildMessages(useCacheControl)
    };

    if (!isOpenAiReasoningModel) {
      payload.temperature = temperature;
    }

    if (provider === 'openai') {
      payload.max_completion_tokens = maxOutputTokens;
    } else {
      payload.max_tokens = maxOutputTokens;
    }

    if (provider === 'openrouter' && includeReasoning) {
      const configuredEffort =
        typeof reasoningConfig?.effort === 'string'
          ? reasoningConfig.effort
          : typeof reasoningConfig?.thinkingLevel === 'string'
            ? reasoningConfig.thinkingLevel
            : taskType === 'chat'
              ? ''
              : (taskType === 'vision'
                  ? process.env.OPENROUTER_VISION_REASONING
                  : process.env.OPENROUTER_EVAL_REASONING) || '';
      const effort = configuredEffort.trim().toLowerCase();
      if (['minimal', 'low', 'medium', 'high'].includes(effort)) {
        payload.reasoning = { effort };
      }
    }

    if (provider === 'openai' && isOpenAiReasoningModel) {
      const configuredEffort =
        typeof reasoningConfig?.effort === 'string'
          ? reasoningConfig.effort
          : typeof reasoningConfig?.thinkingLevel === 'string'
            ? reasoningConfig.thinkingLevel
            : taskType === 'chat'
              ? ''
              : (taskType === 'vision'
                  ? process.env.OPENAI_VISION_REASONING
                  : process.env.OPENAI_EVAL_REASONING) || '';
      const effort = configuredEffort.trim().toLowerCase();
      if (['minimal', 'low', 'medium', 'high'].includes(effort)) {
        payload.reasoning_effort = effort;
      }
    }

    const hasPdfAttachment =
      resolvedFiles.some((f) => f.mimeType === 'application/pdf') ||
      (Array.isArray(chatMessages) &&
        chatMessages.some(
          (t) => Array.isArray(t.files) && t.files.some((f) => f.mimeType === 'application/pdf')
        ));
    if (provider === 'openrouter' && hasPdfAttachment) {
      const configuredPdfEngine =
        typeof extraConfig?.pdfEngine === 'string'
          ? extraConfig.pdfEngine
          : process.env.OPENROUTER_PDF_ENGINE || '';
      const pdfEngine = configuredPdfEngine.trim();
      if (pdfEngine) {
        payload.plugins = [{ id: 'file-parser', pdf: { engine: pdfEngine } }];
      }
    }

    if (jsonSchema && responseFormatMode === 'json_schema') {
      payload.response_format = {
        type: 'json_schema',
        json_schema: {
          name: schemaName || 'marking_report',
          strict: true,
          schema: jsonSchema
        }
      };
    } else if (jsonSchema && responseFormatMode === 'json_object') {
      payload.response_format = { type: 'json_object' };
    }

    return payload;
  };

  const logAndExtract = (raw: Record<string, unknown>): AiAdapterResult => {
    const data = raw as unknown as OpenAiChatResponse;
    const choice = data.choices?.[0];
    const finishReason = choice?.finish_reason || 'stop';
    const usage = data.usage;
    const promptTokens = typeof usage?.prompt_tokens === 'number' ? usage.prompt_tokens : null;
    const completionTokens =
      typeof usage?.completion_tokens === 'number' ? usage.completion_tokens : null;
    const totalTokens =
      typeof usage?.total_tokens === 'number'
        ? usage.total_tokens
        : promptTokens !== null && completionTokens !== null
          ? promptTokens + completionTokens
          : null;

    const cachedTokens =
      typeof usage?.prompt_tokens_details?.cached_tokens === 'number'
        ? usage.prompt_tokens_details.cached_tokens
        : null;

    if (usage || finishReason !== 'stop') {
      logger.info(
        { provider, model, finishReason, promptTokens, cachedTokens, completionTokens },
        `[${provider} Adapter] Model '${model}' finish=${finishReason}`
      );
    }

    return {
      text: extractOpenAiMessageText(choice?.message?.content),
      finishReason,
      promptTokens,
      completionTokens,
      totalTokens,
      cacheReadTokens: cachedTokens
    };
  };

  let responseFormatMode: 'json_schema' | 'json_object' | 'none' = jsonSchema
    ? 'json_schema'
    : 'none';
  let useCacheControl = true;
  let includeReasoning = true;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const payload = buildPayload(responseFormatMode, useCacheControl, includeReasoning);
    try {
      const data = await postJsonRequest(url, headers, payload, timeoutMs);
      return logAndExtract(data);
    } catch (err) {
      // Some OpenRouter third-party models reject strict json_schema, multipart cache_control,
      // or reasoning parameters (400). Retry cleanly on the same model with relaxed headers.
      const msgLower = String(err instanceof Error ? err.message : '').toLowerCase();
      const statusCode = err instanceof HttpJsonError ? err.statusCode : undefined;

      if (provider !== 'openrouter' || statusCode !== 400 || attempt === 3) {
        throw err;
      }

      let changed = false;

      if (
        includeReasoning &&
        'reasoning' in payload &&
        (msgLower.includes('reasoning') ||
          msgLower.includes('thinking') ||
          msgLower.includes('unsupported parameter'))
      ) {
        includeReasoning = false;
        changed = true;
      }

      if (
        useCacheControl &&
        isOpenRouterCacheControlModel &&
        (msgLower.includes('cache_control') || msgLower.includes('content'))
      ) {
        useCacheControl = false;
        changed = true;
      }

      if (
        jsonSchema &&
        responseFormatMode === 'json_schema' &&
        (msgLower.includes('response_format') ||
          msgLower.includes('json_schema') ||
          msgLower.includes('structured'))
      ) {
        responseFormatMode = 'json_object';
        changed = true;
      } else if (jsonSchema && responseFormatMode === 'json_object') {
        responseFormatMode = 'none';
        useCacheControl = false;
        changed = true;
      }

      if (!changed) {
        throw err;
      }
    }
  }

  throw new Error(`OpenRouter request to '${model}' failed after fallback retries.`);
}

export async function callOpenAiAdapter(params: AiAdapterParams): Promise<AiAdapterResult> {
  return callOpenAiCompatibleAdapter({ ...params, provider: 'openai' });
}
