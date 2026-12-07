import type {
  CoTeacherAdminConfigView,
  CoTeacherAllPromptDefaultsView,
  CoTeacherExtractView,
  CoTeacherPaperQuestionAdminView,
  CoTeacherPaperSummaryView,
  CoTeacherPresetAdminView,
  CoTeacherPresetPublicView,
  CoTeacherPublicConfigView,
  CoTeacherRLImportResult,
  CoTeacherRLPaperDetailPublicView,
  CoTeacherRLSkill,
  CoTeacherSessionDetailView,
  CoTeacherSessionSummaryView,
  CoTeacherTaskView,
  CoTeacherTranscribeResult,
  CreateCoTeacherExtractInput,
  CreateCoTeacherPaperInput,
  CreateCoTeacherPresetInput,
  CreateCoTeacherTaskInput,
  SendCoTeacherMessageInput,
  StartCoTeacherRLSessionInput,
  StartCoTeacherSessionInput,
  UpdateCoTeacherConfigInput,
  UpdateCoTeacherPaperInput,
  UpdateCoTeacherPresetInput,
  UpsertCoTeacherPaperQuestionInput
} from '@edumenai/shared';
import { adminFetch } from './admin-auth';
import { apiFetch, getApiUrl } from './api';

function unwrapData<T>(payload: unknown): T {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

export async function fetchCoTeacherPublicConfig(): Promise<CoTeacherPublicConfigView> {
  const res = await apiFetch<CoTeacherPublicConfigView>('/api/co-teacher/config', {
    method: 'GET'
  });
  return unwrapData<CoTeacherPublicConfigView>(res);
}

export async function fetchCoTeacherPresets(): Promise<CoTeacherPresetPublicView[]> {
  const res = await apiFetch<CoTeacherPresetPublicView[]>('/api/co-teacher/presets', {
    method: 'GET'
  });
  return unwrapData<CoTeacherPresetPublicView[]>(res);
}

export function getCoTeacherAudioUrl(shareCode: string): string {
  return getApiUrl(`/api/co-teacher/tasks/${encodeURIComponent(shareCode)}/audio`);
}

export async function createCoTeacherTaskApi(
  input: CreateCoTeacherTaskInput
): Promise<CoTeacherTaskView> {
  const res = await apiFetch<CoTeacherTaskView>('/api/co-teacher/tasks', {
    method: 'POST',
    body: JSON.stringify(input),
    timeoutMs: 30_000
  });
  return unwrapData<CoTeacherTaskView>(res);
}

export async function fetchAvailableCoTeacherTasks(): Promise<CoTeacherTaskView[]> {
  const res = await apiFetch<CoTeacherTaskView[]>('/api/co-teacher/tasks/available', {
    method: 'GET'
  });
  return unwrapData<CoTeacherTaskView[]>(res);
}

export async function fetchCoTeacherTaskByCode(shareCode: string): Promise<CoTeacherTaskView> {
  const res = await apiFetch<CoTeacherTaskView>(
    `/api/co-teacher/tasks/${encodeURIComponent(shareCode)}`,
    { method: 'GET' }
  );
  return unwrapData<CoTeacherTaskView>(res);
}

export async function deleteCoTeacherTaskApi(taskId: string): Promise<void> {
  await apiFetch(`/api/co-teacher/tasks/${encodeURIComponent(taskId)}`, {
    method: 'DELETE'
  });
}

export async function listMyCoTeacherSessions(): Promise<CoTeacherSessionSummaryView[]> {
  const res = await apiFetch<CoTeacherSessionSummaryView[]>('/api/co-teacher/sessions', {
    method: 'GET'
  });
  return unwrapData<CoTeacherSessionSummaryView[]>(res);
}

export async function startCoTeacherSessionApi(
  input: StartCoTeacherSessionInput
): Promise<CoTeacherSessionDetailView> {
  const res = await apiFetch<CoTeacherSessionDetailView>('/api/co-teacher/sessions/start', {
    method: 'POST',
    body: JSON.stringify(input),
    timeoutMs: 120_000
  });
  return unwrapData<CoTeacherSessionDetailView>(res);
}

export async function fetchCoTeacherSession(
  sessionId: string
): Promise<CoTeacherSessionDetailView> {
  const res = await apiFetch<CoTeacherSessionDetailView>(
    `/api/co-teacher/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'GET' }
  );
  return unwrapData<CoTeacherSessionDetailView>(res);
}

export async function sendCoTeacherMessageApi(
  sessionId: string,
  input: SendCoTeacherMessageInput
): Promise<{ session: CoTeacherSessionDetailView; autoFinished: boolean }> {
  const res = await apiFetch<{ session: CoTeacherSessionDetailView; autoFinished: boolean }>(
    `/api/co-teacher/sessions/${encodeURIComponent(sessionId)}/messages`,
    {
      method: 'POST',
      body: JSON.stringify(input),
      timeoutMs: 120_000
    }
  );
  return unwrapData<{ session: CoTeacherSessionDetailView; autoFinished: boolean }>(res);
}

export async function transcribeCoTeacherPagesApi(
  sessionId: string,
  files: File[]
): Promise<CoTeacherTranscribeResult> {
  const form = new FormData();
  for (const f of files) {
    form.append('files', f, f.name);
  }
  const res = await apiFetch<CoTeacherTranscribeResult>(
    `/api/co-teacher/sessions/${encodeURIComponent(sessionId)}/transcribe`,
    {
      method: 'POST',
      body: form,
      timeoutMs: 120_000
    }
  );
  return unwrapData<CoTeacherTranscribeResult>(res);
}

export async function finishCoTeacherSessionApi(
  sessionId: string
): Promise<CoTeacherSessionDetailView> {
  const res = await apiFetch<CoTeacherSessionDetailView>(
    `/api/co-teacher/sessions/${encodeURIComponent(sessionId)}/finish`,
    {
      method: 'POST',
      timeoutMs: 120_000
    }
  );
  return unwrapData<CoTeacherSessionDetailView>(res);
}

export function getCoTeacherPdfUrl(
  sessionId: string,
  audience: 'student' | 'teacher' = 'student'
): string {
  return getApiUrl(`/api/co-teacher/sessions/${encodeURIComponent(sessionId)}/pdf?audience=${audience}`);
}

// Instructor Studio APIs
export async function fetchInstructorCoTeacherTasks(): Promise<CoTeacherTaskView[]> {
  const res = await apiFetch<CoTeacherTaskView[]>('/api/co-teacher/instructor/tasks', {
    method: 'GET'
  });
  return unwrapData<CoTeacherTaskView[]>(res);
}

export async function fetchInstructorCoTeacherSessions(filters?: {
  classification?: string;
  flaggedOnly?: boolean;
}): Promise<CoTeacherSessionSummaryView[]> {
  const qs = new URLSearchParams();
  if (filters?.classification) qs.set('classification', filters.classification);
  if (filters?.flaggedOnly) qs.set('flaggedOnly', 'true');
  const query = qs.toString() ? `?${qs.toString()}` : '';
  const res = await apiFetch<CoTeacherSessionSummaryView[]>(
    `/api/co-teacher/instructor/sessions${query}`,
    { method: 'GET' }
  );
  return unwrapData<CoTeacherSessionSummaryView[]>(res);
}

// Admin Studio APIs
export async function fetchAdminPlatformTasks(): Promise<CoTeacherTaskView[]> {
  const res = await adminFetch<CoTeacherTaskView[]>('/api/co-teacher/admin/tasks', {
    method: 'GET'
  });
  return unwrapData<CoTeacherTaskView[]>(res);
}

export async function createAdminPlatformTaskApi(
  input: CreateCoTeacherTaskInput
): Promise<CoTeacherTaskView> {
  const res = await adminFetch<CoTeacherTaskView>('/api/co-teacher/admin/tasks', {
    method: 'POST',
    body: JSON.stringify(input),
    timeoutMs: 30_000
  });
  return unwrapData<CoTeacherTaskView>(res);
}

export async function deleteAdminPlatformTaskApi(taskId: string): Promise<void> {
  await adminFetch(`/api/co-teacher/admin/tasks/${encodeURIComponent(taskId)}`, {
    method: 'DELETE'
  });
}

export async function fetchAdminAllPromptDefaults(): Promise<CoTeacherAllPromptDefaultsView> {
  const res = await adminFetch<CoTeacherAllPromptDefaultsView>(
    '/api/co-teacher/admin/prompts/defaults',
    { method: 'GET' }
  );
  return unwrapData<CoTeacherAllPromptDefaultsView>(res);
}

export async function fetchCoTeacherAdminConfig(): Promise<CoTeacherAdminConfigView> {
  const res = await adminFetch<CoTeacherAdminConfigView>('/api/co-teacher/admin/config', {
    method: 'GET'
  });
  return unwrapData<CoTeacherAdminConfigView>(res);
}

export async function updateCoTeacherAdminConfig(
  input: UpdateCoTeacherConfigInput
): Promise<CoTeacherAdminConfigView> {
  const res = await adminFetch<CoTeacherAdminConfigView>('/api/co-teacher/admin/config', {
    method: 'PUT',
    body: JSON.stringify(input)
  });
  return unwrapData<CoTeacherAdminConfigView>(res);
}

export async function fetchCoTeacherExtractsAdmin(): Promise<CoTeacherExtractView[]> {
  const res = await adminFetch<CoTeacherExtractView[]>('/api/co-teacher/admin/extracts', {
    method: 'GET'
  });
  return unwrapData<CoTeacherExtractView[]>(res);
}

export async function createCoTeacherExtractAdmin(
  input: CreateCoTeacherExtractInput
): Promise<CoTeacherExtractView> {
  const res = await adminFetch<CoTeacherExtractView>('/api/co-teacher/admin/extracts', {
    method: 'POST',
    body: JSON.stringify(input)
  });
  return unwrapData<CoTeacherExtractView>(res);
}

export async function deleteCoTeacherExtractAdmin(id: string): Promise<void> {
  await adminFetch(`/api/co-teacher/admin/extracts/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
}

export async function fetchAdminCoTeacherPresets(): Promise<CoTeacherPresetAdminView[]> {
  const res = await adminFetch<CoTeacherPresetAdminView[]>('/api/co-teacher/admin/presets', {
    method: 'GET'
  });
  return unwrapData<CoTeacherPresetAdminView[]>(res);
}

export async function createCoTeacherPresetAdmin(
  input: CreateCoTeacherPresetInput
): Promise<CoTeacherPresetAdminView> {
  const res = await adminFetch<CoTeacherPresetAdminView>('/api/co-teacher/admin/presets', {
    method: 'POST',
    body: JSON.stringify(input)
  });
  return unwrapData<CoTeacherPresetAdminView>(res);
}

export async function updateCoTeacherPresetAdmin(
  id: string,
  input: UpdateCoTeacherPresetInput
): Promise<CoTeacherPresetAdminView> {
  const res = await adminFetch<CoTeacherPresetAdminView>(
    `/api/co-teacher/admin/presets/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(input)
    }
  );
  return unwrapData<CoTeacherPresetAdminView>(res);
}

export async function deleteCoTeacherPresetAdmin(id: string): Promise<void> {
  await adminFetch(`/api/co-teacher/admin/presets/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
}

// ============================================================================
// Reading & Listening Co-Teacher APIs (Public & Admin)
// ============================================================================

export function getRLPaperAudioUrl(paperId: string): string {
  return getApiUrl(`/api/co-teacher/rl/papers/${encodeURIComponent(paperId)}/audio`);
}

export async function uploadAdminRLPaperAudioApi(
  paperId: string,
  file: File
): Promise<CoTeacherPaperSummaryView> {
  const form = new FormData();
  form.append('file', file, file.name);
  const res = await adminFetch<CoTeacherPaperSummaryView>(
    `/api/co-teacher/admin/rl/papers/${encodeURIComponent(paperId)}/audio`,
    {
      method: 'POST',
      body: form,
      timeoutMs: 180_000
    }
  );
  return unwrapData<CoTeacherPaperSummaryView>(res);
}

export async function fetchPublicRLPapers(
  skill?: CoTeacherRLSkill
): Promise<CoTeacherPaperSummaryView[]> {
  const q = skill ? `?skill=${encodeURIComponent(skill)}` : '';
  const res = await apiFetch<CoTeacherPaperSummaryView[]>(`/api/co-teacher/rl/papers${q}`, {
    method: 'GET'
  });
  return unwrapData<CoTeacherPaperSummaryView[]>(res);
}

export async function fetchPublicRLPaperDetail(
  paperId: string
): Promise<CoTeacherRLPaperDetailPublicView> {
  const res = await apiFetch<CoTeacherRLPaperDetailPublicView>(
    `/api/co-teacher/rl/papers/${encodeURIComponent(paperId)}`,
    { method: 'GET' }
  );
  return unwrapData<CoTeacherRLPaperDetailPublicView>(res);
}

export async function startCoTeacherRLSessionApi(
  input: StartCoTeacherRLSessionInput
): Promise<CoTeacherSessionDetailView> {
  const res = await apiFetch<CoTeacherSessionDetailView>('/api/co-teacher/rl/sessions/start', {
    method: 'POST',
    body: JSON.stringify(input),
    timeoutMs: 120_000
  });
  return unwrapData<CoTeacherSessionDetailView>(res);
}

export async function fetchAdminRLDefaults(): Promise<{
  systemPrompt: string;
  summaryPrompt: string;
}> {
  const res = await adminFetch<{ systemPrompt: string; summaryPrompt: string }>(
    '/api/co-teacher/admin/rl/defaults',
    { method: 'GET' }
  );
  return unwrapData<{ systemPrompt: string; summaryPrompt: string }>(res);
}

export async function fetchAdminRLPapers(
  skill?: CoTeacherRLSkill
): Promise<CoTeacherPaperSummaryView[]> {
  const q = skill ? `?skill=${encodeURIComponent(skill)}` : '';
  const res = await adminFetch<CoTeacherPaperSummaryView[]>(
    `/api/co-teacher/admin/rl/papers${q}`,
    { method: 'GET' }
  );
  return unwrapData<CoTeacherPaperSummaryView[]>(res);
}

export async function createAdminRLPaperApi(
  input: CreateCoTeacherPaperInput
): Promise<CoTeacherPaperSummaryView> {
  const res = await adminFetch<CoTeacherPaperSummaryView>('/api/co-teacher/admin/rl/papers', {
    method: 'POST',
    body: JSON.stringify(input)
  });
  return unwrapData<CoTeacherPaperSummaryView>(res);
}

export async function updateAdminRLPaperApi(
  id: string,
  input: UpdateCoTeacherPaperInput
): Promise<CoTeacherPaperSummaryView> {
  const res = await adminFetch<CoTeacherPaperSummaryView>(
    `/api/co-teacher/admin/rl/papers/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(input)
    }
  );
  return unwrapData<CoTeacherPaperSummaryView>(res);
}

export async function deleteAdminRLPaperApi(id: string): Promise<void> {
  await adminFetch(`/api/co-teacher/admin/rl/papers/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
}

export async function fetchAdminRLPaperQuestions(
  paperId: string
): Promise<CoTeacherPaperQuestionAdminView[]> {
  const res = await adminFetch<CoTeacherPaperQuestionAdminView[]>(
    `/api/co-teacher/admin/rl/papers/${encodeURIComponent(paperId)}/questions`,
    { method: 'GET' }
  );
  return unwrapData<CoTeacherPaperQuestionAdminView[]>(res);
}

export async function upsertAdminRLPaperQuestionApi(
  paperId: string,
  input: UpsertCoTeacherPaperQuestionInput
): Promise<CoTeacherPaperQuestionAdminView> {
  const res = await adminFetch<CoTeacherPaperQuestionAdminView>(
    `/api/co-teacher/admin/rl/papers/${encodeURIComponent(paperId)}/questions`,
    {
      method: 'POST',
      body: JSON.stringify(input)
    }
  );
  return unwrapData<CoTeacherPaperQuestionAdminView>(res);
}

export async function deleteAdminRLPaperQuestionApi(questionId: string): Promise<void> {
  await adminFetch(`/api/co-teacher/admin/rl/questions/${encodeURIComponent(questionId)}`, {
    method: 'DELETE'
  });
}

export async function importAdminRLBankFileApi(params: {
  file: File;
  skillFilter: 'ALL' | 'READING' | 'LISTENING';
  overwriteExisting: boolean;
}): Promise<CoTeacherRLImportResult> {
  const form = new FormData();
  form.append('file', params.file, params.file.name);
  form.append('skillFilter', params.skillFilter);
  form.append('overwriteExisting', String(params.overwriteExisting));
  const res = await adminFetch<CoTeacherRLImportResult>('/api/co-teacher/admin/rl/import', {
    method: 'POST',
    body: form,
    timeoutMs: 180_000
  });
  return unwrapData<CoTeacherRLImportResult>(res);
}
