import type {
  CreatePartnerApiKeyInput,
  PartnerApiKeySecretResponse,
  PartnerApiKeyView,
  UpdatePartnerApiKeyInput
} from '@edumenai/shared';
import { adminFetch } from './admin-auth';
import { apiFetch, getApiUrl } from './api';

export type PartnerKeyManagementScope = 'admin' | 'instructor';

function baseManagementPath(scope: PartnerKeyManagementScope): string {
  return scope === 'admin' ? '/api/partner-keys/admin' : '/api/partner-keys/my';
}

function scopedFetch<T>(
  scope: PartnerKeyManagementScope,
  path: string,
  options?: RequestInit
): Promise<T> {
  return scope === 'admin' ? adminFetch<T>(path, options) : apiFetch<T>(path, options);
}

export function getPartnerApiBaseUrl(): string {
  return getApiUrl('/api/v1/partner');
}

export function getPartnerOpenApiUrl(): string {
  return getApiUrl('/api/v1/partner/openapi.json');
}

export async function listPartnerApiKeys(
  scope: PartnerKeyManagementScope,
  options?: { ownerId?: string }
): Promise<PartnerApiKeyView[]> {
  const base = baseManagementPath(scope);
  const qs =
    scope === 'admin' && options?.ownerId?.trim()
      ? `?ownerId=${encodeURIComponent(options.ownerId.trim())}`
      : '';
  const res = await scopedFetch<{ success: true; data: PartnerApiKeyView[] }>(
    scope,
    `${base}${qs}`
  );
  return res.data;
}

export async function createPartnerApiKey(
  scope: PartnerKeyManagementScope,
  input: CreatePartnerApiKeyInput
): Promise<PartnerApiKeySecretResponse> {
  const res = await scopedFetch<{ success: true; data: PartnerApiKeySecretResponse }>(
    scope,
    baseManagementPath(scope),
    {
      method: 'POST',
      body: JSON.stringify(input)
    }
  );
  return res.data;
}

export async function updatePartnerApiKey(
  scope: PartnerKeyManagementScope,
  id: string,
  input: UpdatePartnerApiKeyInput
): Promise<PartnerApiKeyView> {
  const res = await scopedFetch<{ success: true; data: PartnerApiKeyView }>(
    scope,
    `${baseManagementPath(scope)}/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input)
    }
  );
  return res.data;
}

export async function rotatePartnerApiKey(
  scope: PartnerKeyManagementScope,
  id: string
): Promise<PartnerApiKeySecretResponse> {
  const res = await scopedFetch<{ success: true; data: PartnerApiKeySecretResponse }>(
    scope,
    `${baseManagementPath(scope)}/${encodeURIComponent(id)}/rotate`,
    {
      method: 'POST',
      body: JSON.stringify({})
    }
  );
  return res.data;
}

export async function deletePartnerApiKey(
  scope: PartnerKeyManagementScope,
  id: string
): Promise<{ deleted: boolean; id: string }> {
  const res = await scopedFetch<{ success: true; data: { deleted: boolean; id: string } }>(
    scope,
    `${baseManagementPath(scope)}/${encodeURIComponent(id)}`,
    {
      method: 'DELETE'
    }
  );
  return res.data;
}
