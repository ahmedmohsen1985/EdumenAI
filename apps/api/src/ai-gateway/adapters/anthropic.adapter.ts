import { logger } from '../../lib/logger.js';
import {
  postJsonRequest,
  type AiAdapterParams,
  type AiAdapterResult
} from '../errors/ai-gateway.error.js';

const ANTHROPIC_MIN_CACHE_CHARS = 2500;

interface AnthropicBlock {
  type?: string;
  text?: string;
  input?: Record<string, unknown>;
}

interface AnthropicResponse {
  content?: AnthropicBlock[];
  stop_reason?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
  };
}

export async function callAnthropicAdapter({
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
  timeoutMs
}: AiAdapterParams): Promise<AiAdapterResult> {
  const cleanBaseUrl = baseUrl.replace(/\/+$/, '');
  const url = `${cleanBaseUrl}/messages`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01'
  };

  const resolvedFiles =
    Array.isArray(files) && files.length > 0 ? files : file ? [file] : [];
  const contentBlocks: Array<Record<string, unknown>> = [];
  for (const f of resolvedFiles) {
    if (f.mimeType === 'application/pdf') {
      contentBlocks.push({
        type: 'document',
        source: {
          type: 'base64',
          media_type: 'application/pdf',
          data: f.base64
        }
      });
    } else {
      contentBlocks.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: f.mimeType,
          data: f.base64
        }
      });
    }
  }
  contentBlocks.push({ type: 'text', text: userPrompt });

  const anthropicMessages =
    Array.isArray(chatMessages) && chatMessages.length > 0 && resolvedFiles.length === 0
      ? chatMessages.map((turn) => ({ role: turn.role, content: turn.content }))
      : [{ role: 'user', content: contentBlocks }];

  const body: Record<string, unknown> = {
    model,
    max_tokens: maxOutputTokens || 8192,
    temperature,
    messages: anthropicMessages
  };

  const dynamicText = dynamicSystemContext?.trim() || '';
  if (systemPrompt && systemPrompt.length >= ANTHROPIC_MIN_CACHE_CHARS) {
    const systemBlocks: Array<Record<string, unknown>> = [
      { type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }
    ];
    if (dynamicText) {
      systemBlocks.push({ type: 'text', text: dynamicText });
    }
    body.system = systemBlocks;
  } else {
    const combinedSystem = [systemPrompt, dynamicText].filter(Boolean).join('\n\n');
    if (combinedSystem) {
      body.system = combinedSystem;
    }
  }

  // Forced tool use guarantees schema-compliant JSON output on Anthropic models
  if (jsonSchema) {
    const toolName = schemaName || 'submit_marking_report';
    body.tools = [
      {
        name: toolName,
        description: 'Submit the complete assessment marking report matching the schema.',
        input_schema: jsonSchema
      }
    ];
    body.tool_choice = { type: 'tool', name: toolName };
  }

  const raw = await postJsonRequest(url, headers, body, timeoutMs);
  const data = raw as unknown as AnthropicResponse;
  const blocks = Array.isArray(data.content) ? data.content : [];
  const finishReason = data.stop_reason || 'end_turn';

  const rawInput = typeof data.usage?.input_tokens === 'number' ? data.usage.input_tokens : null;
  const cacheCreate =
    typeof data.usage?.cache_creation_input_tokens === 'number'
      ? data.usage.cache_creation_input_tokens
      : 0;
  const cacheRead =
    typeof data.usage?.cache_read_input_tokens === 'number' ? data.usage.cache_read_input_tokens : 0;

  const promptTokens =
    rawInput !== null ? rawInput + cacheCreate + Math.round(cacheRead * 0.1) : null;
  const completionTokens =
    typeof data.usage?.output_tokens === 'number' ? data.usage.output_tokens : null;
  const totalTokens =
    promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null;

  if (cacheCreate > 0 || cacheRead > 0) {
    logger.info(
      { model, rawInput, cacheCreate, cacheRead, completionTokens, billablePromptTokens: promptTokens },
      `[Anthropic Adapter] Cache usage for '${model}'`
    );
  }

  if (jsonSchema) {
    const toolBlock = blocks.find((b) => b.type === 'tool_use' && b.input);
    if (toolBlock?.input) {
      return {
        text: JSON.stringify(toolBlock.input),
        finishReason,
        promptTokens,
        completionTokens,
        totalTokens
      };
    }
  }

  return {
    text: blocks
      .filter((b): b is AnthropicBlock & { text: string } => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('\n')
      .trim(),
    finishReason,
    promptTokens,
    completionTokens,
    totalTokens
  };
}
