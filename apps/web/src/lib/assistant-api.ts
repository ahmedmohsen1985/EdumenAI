import type {
  AssistantAdminConfig,
  AssistantChatMessage,
  AssistantChatResponse,
  AssistantKnowledgeEntry,
  AssistantProfileAdmin,
  AssistantPublicConfig,
  CreateAssistantKnowledgeEntry,
  CreateAssistantProfile,
  UpdateAssistantConfig,
  UpdateAssistantKnowledgeEntry,
  UpdateAssistantProfile
} from '@edumenai/shared';
import { adminFetch } from './admin-auth';
import { apiFetch } from './api';
import { fetchWithCache, invalidateCache } from './client-cache';

function unwrapData<T>(payload: unknown): T {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

export const ASSISTANT_CACHE_KEYS = {
  publicConfig: 'pub:assistant:config',
  adminConfig: 'admin:assistant:config',
  adminProfiles: 'admin:assistant:profiles',
  profileKnowledge: (profileId: string) => `admin:assistant:kb:${profileId}`
} as const;

export async function fetchAssistantPublicConfig(
  options?: { force?: boolean }
): Promise<AssistantPublicConfig> {
  return fetchWithCache(
    ASSISTANT_CACHE_KEYS.publicConfig,
    async () => {
      const json = await apiFetch<AssistantPublicConfig>('/api/assistant/config', {
        method: 'GET'
      });
      return unwrapData<AssistantPublicConfig>(json);
    },
    { ttlMs: 60_000, force: options?.force }
  );
}

export async function sendAssistantChat(params: {
  profileSlug?: string;
  messages: AssistantChatMessage[];
}): Promise<AssistantChatResponse> {
  const json = await apiFetch<AssistantChatResponse>('/api/assistant/chat', {
    method: 'POST',
    body: JSON.stringify({
      ...(params.profileSlug ? { profileSlug: params.profileSlug } : {}),
      messages: params.messages
    }),
    timeoutMs: 180_000
  });
  return unwrapData<AssistantChatResponse>(json);
}

export async function fetchAssistantAdminConfig(
  options?: { force?: boolean }
): Promise<AssistantAdminConfig> {
  return fetchWithCache(
    ASSISTANT_CACHE_KEYS.adminConfig,
    async () => {
      const json = await adminFetch<AssistantAdminConfig>('/api/assistant/admin/config', {
        method: 'GET'
      });
      return unwrapData<AssistantAdminConfig>(json);
    },
    { ttlMs: 30_000, force: options?.force }
  );
}

export async function saveAssistantAdminConfig(
  input: UpdateAssistantConfig
): Promise<AssistantAdminConfig> {
  const json = await adminFetch<AssistantAdminConfig>('/api/assistant/admin/config', {
    method: 'PUT',
    body: JSON.stringify(input)
  });
  const updated = unwrapData<AssistantAdminConfig>(json);
  invalidateCache('pub:assistant:');
  invalidateCache('admin:assistant:');
  return updated;
}

export async function fetchAssistantProfilesAdmin(
  options?: { force?: boolean }
): Promise<AssistantProfileAdmin[]> {
  return fetchWithCache(
    ASSISTANT_CACHE_KEYS.adminProfiles,
    async () => {
      const json = await adminFetch<AssistantProfileAdmin[]>('/api/assistant/admin/profiles', {
        method: 'GET'
      });
      return unwrapData<AssistantProfileAdmin[]>(json);
    },
    { ttlMs: 30_000, force: options?.force }
  );
}

export async function createAssistantProfileAdmin(
  input: CreateAssistantProfile
): Promise<AssistantProfileAdmin> {
  const json = await adminFetch<AssistantProfileAdmin>('/api/assistant/admin/profiles', {
    method: 'POST',
    body: JSON.stringify(input)
  });
  const created = unwrapData<AssistantProfileAdmin>(json);
  invalidateCache('pub:assistant:');
  invalidateCache('admin:assistant:');
  return created;
}

export async function updateAssistantProfileAdmin(
  id: string,
  input: UpdateAssistantProfile
): Promise<AssistantProfileAdmin> {
  const json = await adminFetch<AssistantProfileAdmin>(`/api/assistant/admin/profiles/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input)
  });
  const updated = unwrapData<AssistantProfileAdmin>(json);
  invalidateCache('pub:assistant:');
  invalidateCache('admin:assistant:');
  return updated;
}

export async function deleteAssistantProfileAdmin(
  id: string
): Promise<{ deleted: true; id: string }> {
  const json = await adminFetch<{ deleted: true; id: string }>(
    `/api/assistant/admin/profiles/${encodeURIComponent(id)}`,
    { method: 'DELETE' }
  );
  const result = unwrapData<{ deleted: true; id: string }>(json);
  invalidateCache('pub:assistant:');
  invalidateCache('admin:assistant:');
  return result;
}

export async function fetchProfileKnowledgeEntries(
  profileId: string,
  options?: { force?: boolean }
): Promise<AssistantKnowledgeEntry[]> {
  return fetchWithCache(
    ASSISTANT_CACHE_KEYS.profileKnowledge(profileId),
    async () => {
      const json = await adminFetch<AssistantKnowledgeEntry[]>(
        `/api/assistant/admin/profiles/${encodeURIComponent(profileId)}/knowledge`,
        { method: 'GET' }
      );
      return unwrapData<AssistantKnowledgeEntry[]>(json);
    },
    { ttlMs: 30_000, force: options?.force }
  );
}

export async function createProfileKnowledgeEntry(
  profileId: string,
  input: CreateAssistantKnowledgeEntry
): Promise<AssistantKnowledgeEntry> {
  const json = await adminFetch<AssistantKnowledgeEntry>(
    `/api/assistant/admin/profiles/${encodeURIComponent(profileId)}/knowledge`,
    {
      method: 'POST',
      body: JSON.stringify(input)
    }
  );
  const created = unwrapData<AssistantKnowledgeEntry>(json);
  invalidateCache('admin:assistant:');
  return created;
}

export async function updateProfileKnowledgeEntry(
  profileId: string,
  entryId: string,
  input: UpdateAssistantKnowledgeEntry
): Promise<AssistantKnowledgeEntry> {
  const json = await adminFetch<AssistantKnowledgeEntry>(
    `/api/assistant/admin/profiles/${encodeURIComponent(profileId)}/knowledge/${encodeURIComponent(entryId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(input)
    }
  );
  const updated = unwrapData<AssistantKnowledgeEntry>(json);
  invalidateCache('admin:assistant:');
  return updated;
}

export async function deleteProfileKnowledgeEntry(
  profileId: string,
  entryId: string
): Promise<{ deleted: true; id: string }> {
  const json = await adminFetch<{ deleted: true; id: string }>(
    `/api/assistant/admin/profiles/${encodeURIComponent(profileId)}/knowledge/${encodeURIComponent(entryId)}`,
    { method: 'DELETE' }
  );
  const result = unwrapData<{ deleted: true; id: string }>(json);
  invalidateCache('admin:assistant:');
  return result;
}
