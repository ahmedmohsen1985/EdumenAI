import type {
  AiProviderConfigView,
  AiProviderId,
  AiTaskRouteView,
  AiTaskType,
  CreateTelegramTarget,
  FinanceResetResponse,
  ModelPricingOverrideView,
  OpenRouterModelInfo,
  PlatformBillingConfigView,
  PlatformIntegrityConfigView,
  ResetFinanceCountersInput,
  TelegramConfigView,
  TelegramTargetView,
  TokenMetricsResponse,
  UpdateBillingConfig,
  UpdateIntegrityConfig,
  UpdateTelegramTarget,
  UpsertAiProviderConfig,
  UpsertAiTaskRoute,
  UpsertModelPricingOverride,
  UpsertTelegramConfig
} from '@edumenai/shared';
import { adminFetch, getAdminAuthHeaders } from './admin-auth';
import { ApiError, getApiUrl, notifySessionExpired } from './api';
import { fetchWithCache, invalidateCache } from './client-cache';

export const ADMIN_SETTINGS_CACHE_KEYS = {
  ai: 'admin:ai',
  telegram: 'admin:telegram',
  billing: 'admin:billing',
  modelPricingOverrides: 'admin:billing:models',
  integrity: 'admin:integrity',
  tokenMetrics: (days: number, model?: string | null) =>
    `admin:metrics:tokens:${days}:${model?.trim() || 'all'}`
} as const;

export interface AiSettingsData {
  providers: AiProviderConfigView[];
  routes: AiTaskRouteView[];
}

export interface AiProviderTestResult {
  ok: boolean;
  provider: AiProviderId;
  model: string;
  latencyMs: number;
  message: string;
}

export interface TelegramSettingsData {
  config: TelegramConfigView;
  targets: TelegramTargetView[];
}

export interface TelegramTestMessageResult {
  ok: boolean;
  chatId: string;
  messageId?: number;
  error?: string;
}

export async function fetchAiSettings(options?: { force?: boolean }): Promise<AiSettingsData> {
  return fetchWithCache(
    ADMIN_SETTINGS_CACHE_KEYS.ai,
    async () => {
      const res = await adminFetch<{ success: true; data: AiSettingsData }>(
        '/api/admin/settings/ai'
      );
      return res.data;
    },
    { ttlMs: 30_000, force: options?.force }
  );
}

export async function saveAiProviderConfig(
  provider: AiProviderId,
  input: Omit<UpsertAiProviderConfig, 'provider'>
): Promise<AiProviderConfigView> {
  const res = await adminFetch<{ success: true; data: AiProviderConfigView }>(
    `/api/admin/settings/ai/providers/${encodeURIComponent(provider)}`,
    {
      method: 'PUT',
      body: JSON.stringify(input)
    }
  );
  invalidateCache('admin:ai');
  invalidateCache('admin:stats');
  return res.data;
}

export async function clearAiProviderApiKey(
  provider: AiProviderId
): Promise<AiProviderConfigView> {
  const res = await adminFetch<{ success: true; data: AiProviderConfigView }>(
    `/api/admin/settings/ai/providers/${encodeURIComponent(provider)}/key`,
    {
      method: 'DELETE'
    }
  );
  invalidateCache('admin:ai');
  invalidateCache('admin:stats');
  return res.data;
}

export async function testAiProvider(
  provider: AiProviderId,
  apiKey?: string
): Promise<AiProviderTestResult> {
  const trimmedKey = apiKey?.trim();
  const res = await adminFetch<{ success: true; data: AiProviderTestResult }>(
    `/api/admin/settings/ai/providers/${encodeURIComponent(provider)}/test`,
    {
      method: 'POST',
      body: JSON.stringify(trimmedKey ? { apiKey: trimmedKey } : {}),
      timeoutMs: 120_000
    }
  );
  return res.data;
}

export async function saveAiTaskRoute(
  taskType: AiTaskType,
  input: Omit<UpsertAiTaskRoute, 'taskType'>
): Promise<AiTaskRouteView> {
  const res = await adminFetch<{ success: true; data: AiTaskRouteView }>(
    `/api/admin/settings/ai/routes/${encodeURIComponent(taskType)}`,
    {
      method: 'PUT',
      body: JSON.stringify(input)
    }
  );
  invalidateCache('admin:ai');
  invalidateCache('admin:stats');
  return res.data;
}

export async function resetAiTaskRoute(
  taskType: AiTaskType
): Promise<{ deleted: boolean; taskType: AiTaskType }> {
  const res = await adminFetch<{
    success: true;
    data: { deleted: boolean; taskType: AiTaskType };
  }>(`/api/admin/settings/ai/routes/${encodeURIComponent(taskType)}`, {
    method: 'DELETE'
  });
  invalidateCache('admin:ai');
  invalidateCache('admin:stats');
  return res.data;
}

export async function fetchTelegramSettings(options?: {
  force?: boolean;
}): Promise<TelegramSettingsData> {
  return fetchWithCache(
    ADMIN_SETTINGS_CACHE_KEYS.telegram,
    async () => {
      const res = await adminFetch<{ success: true; data: TelegramSettingsData }>(
        '/api/admin/settings/telegram'
      );
      return res.data;
    },
    { ttlMs: 30_000, force: options?.force }
  );
}

export async function saveTelegramConfig(
  input: UpsertTelegramConfig
): Promise<TelegramConfigView> {
  const res = await adminFetch<{ success: true; data: TelegramConfigView }>(
    '/api/admin/settings/telegram',
    {
      method: 'PUT',
      body: JSON.stringify(input)
    }
  );
  invalidateCache('admin:telegram');
  invalidateCache('admin:stats');
  return res.data;
}

export async function createTelegramTarget(
  input: CreateTelegramTarget
): Promise<TelegramTargetView> {
  const res = await adminFetch<{ success: true; data: TelegramTargetView }>(
    '/api/admin/settings/telegram/targets',
    {
      method: 'POST',
      body: JSON.stringify(input)
    }
  );
  invalidateCache('admin:telegram');
  invalidateCache('admin:stats');
  return res.data;
}

export async function updateTelegramTarget(
  id: string,
  input: UpdateTelegramTarget
): Promise<TelegramTargetView> {
  const res = await adminFetch<{ success: true; data: TelegramTargetView }>(
    `/api/admin/settings/telegram/targets/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(input)
    }
  );
  invalidateCache('admin:telegram');
  invalidateCache('admin:stats');
  return res.data;
}

export async function deleteTelegramTarget(
  id: string
): Promise<{ deleted: boolean; id: string }> {
  const res = await adminFetch<{
    success: true;
    data: { deleted: boolean; id: string };
  }>(`/api/admin/settings/telegram/targets/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
  invalidateCache('admin:telegram');
  invalidateCache('admin:stats');
  return res.data;
}

export async function sendTelegramTest(input: {
  chatId: string;
  message?: string;
}): Promise<TelegramTestMessageResult> {
  const res = await adminFetch<{ success: true; data: TelegramTestMessageResult }>(
    '/api/admin/settings/telegram/test',
    {
      method: 'POST',
      body: JSON.stringify(input)
    }
  );
  return res.data;
}


export async function fetchBillingConfig(options?: {
  force?: boolean;
}): Promise<PlatformBillingConfigView> {
  return fetchWithCache(
    ADMIN_SETTINGS_CACHE_KEYS.billing,
    async () => {
      const res = await adminFetch<{ success: true; data: PlatformBillingConfigView }>(
        '/api/admin/settings/billing'
      );
      return res.data;
    },
    { ttlMs: 30_000, force: options?.force }
  );
}

export async function updateBillingConfig(
  input: UpdateBillingConfig
): Promise<PlatformBillingConfigView> {
  const res = await adminFetch<{ success: true; data: PlatformBillingConfigView }>(
    '/api/admin/settings/billing',
    {
      method: 'PUT',
      body: JSON.stringify(input)
    }
  );
  invalidateCache('admin:billing');
  invalidateCache('admin:metrics:');
  return res.data;
}

export async function searchAdminAiModels(params?: {
  query?: string;
  capability?: 'vision' | 'evaluation' | 'all';
  refresh?: boolean;
}): Promise<OpenRouterModelInfo[]> {
  const search = new URLSearchParams();
  if (params?.query?.trim()) search.set('q', params.query.trim());
  if (params?.capability) search.set('capability', params.capability);
  if (params?.refresh) search.set('refresh', 'true');
  const qs = search.toString();
  const res = await adminFetch<{ success: true; data: OpenRouterModelInfo[] }>(
    qs ? `/api/admin/settings/ai/models?${qs}` : '/api/admin/settings/ai/models'
  );
  return res.data;
}

export async function fetchModelPricingOverrides(options?: {
  force?: boolean;
}): Promise<ModelPricingOverrideView[]> {
  return fetchWithCache(
    ADMIN_SETTINGS_CACHE_KEYS.modelPricingOverrides,
    async () => {
      const res = await adminFetch<{ success: true; data: ModelPricingOverrideView[] }>(
        '/api/admin/settings/billing/models'
      );
      return res.data;
    },
    { ttlMs: 30_000, force: options?.force }
  );
}

export async function saveModelPricingOverride(
  input: UpsertModelPricingOverride
): Promise<ModelPricingOverrideView> {
  const res = await adminFetch<{ success: true; data: ModelPricingOverrideView }>(
    '/api/admin/settings/billing/models',
    {
      method: 'PUT',
      body: JSON.stringify(input)
    }
  );
  invalidateCache('admin:billing');
  invalidateCache('admin:metrics:');
  return res.data;
}

export async function deleteModelPricingOverride(
  id: string
): Promise<{ deleted: boolean; id: string }> {
  const res = await adminFetch<{ success: true; data: { deleted: boolean; id: string } }>(
    `/api/admin/settings/billing/models/${encodeURIComponent(id)}`,
    {
      method: 'DELETE'
    }
  );
  invalidateCache('admin:billing');
  invalidateCache('admin:metrics:');
  return res.data;
}

export async function fetchTokenMetrics(
  days = 30,
  options?: { force?: boolean; model?: string | null }
): Promise<TokenMetricsResponse> {
  const normalizedModel = options?.model?.trim() || null;
  return fetchWithCache(
    ADMIN_SETTINGS_CACHE_KEYS.tokenMetrics(days, normalizedModel),
    async () => {
      const search = new URLSearchParams();
      search.set('days', String(days));
      if (normalizedModel) search.set('model', normalizedModel);
      const res = await adminFetch<{ success: true; data: TokenMetricsResponse }>(
        `/api/admin/metrics/tokens?${search.toString()}`
      );
      return res.data;
    },
    { ttlMs: 30_000, force: options?.force }
  );
}

export async function downloadTokenMetricsExport(
  days: number,
  format: 'csv' | 'xlsx',
  model?: string | null
): Promise<void> {
  const search = new URLSearchParams();
  search.set('days', String(days));
  search.set('format', format);
  if (model?.trim()) {
    search.set('model', model.trim());
  }

  const path = `/api/admin/metrics/tokens/export?${search.toString()}`;
  const url = getApiUrl(path);
  const controller = new AbortController();
  let timedOut = false;
  const timerId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 60_000);

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: getAdminAuthHeaders(),
      signal: controller.signal
    });
  } catch (err: unknown) {
    if (timedOut) {
      throw new ApiError('Metrics export timed out. Please try again.', 408, 'TIMEOUT');
    }
    throw err;
  } finally {
    clearTimeout(timerId);
  }

  if (!response.ok) {
    if (response.status === 401) {
      notifySessionExpired(path);
    }
    let message = `Export failed (${response.status}).`;
    try {
      const errBody = (await response.json()) as { error?: { message?: string }; message?: string };
      message = errBody?.error?.message || errBody?.message || message;
    } catch {
      // Ignore non-JSON error body
    }
    throw new ApiError(message, response.status);
  }

  const disposition = response.headers.get('Content-Disposition') || '';
  const filenameMatch = /filename="?([^";\r\n]+)"?/i.exec(disposition);
  const fallbackName = `edumenai-ai-metrics-${days}d.${format}`;
  const filename = filenameMatch?.[1]?.trim() || fallbackName;

  const blob = await response.blob();
  const objectUrl = window.URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    window.URL.revokeObjectURL(objectUrl);
  }
}


export async function fetchIntegrityConfig(options?: {
  force?: boolean;
}): Promise<PlatformIntegrityConfigView> {
  return fetchWithCache(
    ADMIN_SETTINGS_CACHE_KEYS.integrity,
    async () => {
      const res = await adminFetch<{ success: true; data: PlatformIntegrityConfigView }>(
        '/api/admin/settings/integrity'
      );
      return res.data;
    },
    { ttlMs: 30_000, force: options?.force }
  );
}

export async function updateIntegrityConfig(
  input: UpdateIntegrityConfig
): Promise<PlatformIntegrityConfigView> {
  const res = await adminFetch<{ success: true; data: PlatformIntegrityConfigView }>(
    '/api/admin/settings/integrity',
    {
      method: 'PUT',
      body: JSON.stringify(input)
    }
  );
  invalidateCache('admin:integrity');
  return res.data;
}

export async function resetFinanceCountersAdmin(
  input: Partial<ResetFinanceCountersInput>
): Promise<FinanceResetResponse> {
  const res = await adminFetch<{ success: true; data: FinanceResetResponse }>(
    '/api/admin/metrics/reset',
    {
      method: 'POST',
      body: JSON.stringify(input),
      timeoutMs: 120_000
    }
  );
  if (!input.dryRun) {
    invalidateCache('admin:metrics:');
    invalidateCache('admin:billing');
    invalidateCache('admin:stats');
  }
  return res.data;
}
