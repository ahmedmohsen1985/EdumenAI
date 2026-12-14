import type {
  CustomMarkSchemeSummary,
  PaperGraderIntegrityConfig,
  PaperGraderIntegrityItem,
  PaperGraderSkillVisibility,
  PaperGraderVisibilitySummary,
  PersistedReport,
  ReadingMarkSchemeView,
  UniversalPaperSkill,
  UniversalPromptExerciseView,
  UpdateInstructorPaperGraderSettings,
  UpsertReadingMarkScheme,
  UpsertUniversalPromptExercise
} from '@edumenai/shared';
import { adminFetch, getAdminAuthHeaders } from './admin-auth';
import { ApiError, apiFetch, getApiUrl, notifySessionExpired } from './api';

interface ApiEnvelope<T> {
  success?: boolean;
  data?: T;
  error?: string;
  code?: string;
}

function unwrap<T>(payload: unknown): T {
  if (
    payload &&
    typeof payload === 'object' &&
    'data' in payload &&
    (payload as ApiEnvelope<T>).data !== undefined
  ) {
    return (payload as ApiEnvelope<T>).data as T;
  }
  return payload as T;
}

export interface PaperGraderConfigPayload {
  skill: UniversalPaperSkill;
  exercises: UniversalPromptExerciseView[];
  markSchemes: ReadingMarkSchemeView[];
  visibility?: PaperGraderSkillVisibility;
  integrityEnabled?: boolean;
}

export interface InstructorAssignedStudentView {
  studentId: string;
  studentName: string | null;
  email: string;
  className: string | null;
  school: string | null;
  note: string | null;
  assignedAt: string;
}

export interface InstructorApprovedStudentView {
  id: string;
  name: string | null;
  email: string;
  className: string | null;
  school: string | null;
}

export interface InstructorPaperGraderSkillSetting {
  skill: UniversalPaperSkill;
  globalVisible: boolean;
  isVisible: boolean;
  integrityEnabled?: boolean;
  assignedStudents: InstructorAssignedStudentView[];
}

export interface InstructorPaperGraderSettingsPayload {
  skills: InstructorPaperGraderSkillSetting[];
  approvedStudents: InstructorApprovedStudentView[];
}

export interface PaperGraderSubmitResponse {
  reportId: string;
  submissionId: string;
  report: PersistedReport;
  credits?: {
    chargedCredits: number;
    remainingBalance: number;
  } | null;
}

export type PaperPreflightStatus =
  | 'matched'
  | 'auto_switched'
  | 'mismatch_no_scheme'
  | 'wrong_skill'
  | 'no_mark_schemes'
  | 'unreadable';

export interface PaperPreflightResult {
  status: PaperPreflightStatus;
  skill: UniversalPaperSkill;
  detectedPaperCode: string | null;
  detectedSkill: UniversalPaperSkill | 'UNKNOWN';
  pageCount: number;
  matchedMarkSchemeId: string | null;
  matchedMarkSchemeTitle: string | null;
  matchedMarkSchemePaperCode: string | null;
  requiresConfirmation: boolean;
  message: string;
  fromCache?: boolean;
  credits?: {
    creditsDeducted: number;
    balanceAfter: number;
    isLowCredit: boolean;
  };
}

export type MarkSchemeScope = 'admin' | 'instructor';

function scopedFetch<T>(
  scope: MarkSchemeScope,
  path: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  if (scope === 'admin') {
    return adminFetch<T>(path, options);
  }
  return apiFetch<T>(path, options);
}

function normalizeInstructorIdsInput(
  instructorIds?: string[] | string | null,
  singleInstructorId?: string | null
): string[] {
  const raw: string[] = [];
  if (Array.isArray(instructorIds)) {
    raw.push(...instructorIds);
  } else if (typeof instructorIds === 'string') {
    raw.push(...instructorIds.split(','));
  }
  if (typeof singleInstructorId === 'string') {
    raw.push(singleInstructorId);
  }
  return Array.from(new Set(raw.map((id) => id.trim()).filter(Boolean)));
}

export async function fetchPaperGraderVisibility(): Promise<PaperGraderVisibilitySummary> {
  const res = await apiFetch<unknown>('/api/paper-grader/visibility', {
    headers: getAdminAuthHeaders()
  });
  return unwrap<PaperGraderVisibilitySummary>(res);
}

export async function updateAdminPaperGraderVisibility(
  skill: UniversalPaperSkill,
  isVisible: boolean
): Promise<PaperGraderSkillVisibility> {
  const res = await adminFetch<unknown>(
    `/api/paper-grader/admin/visibility/${encodeURIComponent(skill.toLowerCase())}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ isVisible })
    }
  );
  return unwrap<PaperGraderSkillVisibility>(res);
}

export async function fetchAdminPaperGraderIntegrity(): Promise<PaperGraderIntegrityConfig> {
  const res = await adminFetch<unknown>('/api/paper-grader/admin/integrity');
  return unwrap<PaperGraderIntegrityConfig>(res);
}

export async function updateAdminPaperGraderIntegrity(
  skill: UniversalPaperSkill,
  integrityEnabled: boolean
): Promise<PaperGraderIntegrityItem> {
  const res = await adminFetch<unknown>(
    `/api/paper-grader/admin/integrity/${encodeURIComponent(skill.toLowerCase())}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ integrityEnabled })
    }
  );
  return unwrap<PaperGraderIntegrityItem>(res);
}

export async function fetchInstructorPaperGraderSettings(): Promise<InstructorPaperGraderSettingsPayload> {
  const res = await apiFetch<unknown>('/api/paper-grader/instructor/settings');
  return unwrap<InstructorPaperGraderSettingsPayload>(res);
}

export async function updateInstructorPaperGraderSettings(
  skill: UniversalPaperSkill,
  input: UpdateInstructorPaperGraderSettings
): Promise<InstructorPaperGraderSettingsPayload | InstructorPaperGraderSkillSetting> {
  const res = await apiFetch<unknown>(
    `/api/paper-grader/instructor/settings/${encodeURIComponent(skill.toLowerCase())}`,
    {
      method: 'PUT',
      body: JSON.stringify(input)
    }
  );
  return unwrap<InstructorPaperGraderSettingsPayload | InstructorPaperGraderSkillSetting>(res);
}

export async function extractCustomMarkSchemePdf(
  skill: 'READING' | 'LISTENING',
  pdfFile: File
): Promise<CustomMarkSchemeSummary> {
  const form = new FormData();
  form.append('pdf', pdfFile);
  form.append('skill', skill);

  const res = await apiFetch<unknown>('/api/paper-grader/custom-mark-scheme/extract', {
    method: 'POST',
    headers: getAdminAuthHeaders(),
    body: form,
    timeoutMs: 240_000
  });
  return unwrap<CustomMarkSchemeSummary>(res);
}

export async function fetchPaperGraderConfig(
  skill: UniversalPaperSkill,
  instructorIds?: string[] | string | null
): Promise<PaperGraderConfigPayload> {
  const normalizedIds = normalizeInstructorIdsInput(instructorIds);
  const search = new URLSearchParams();
  if (normalizedIds.length > 0) {
    search.set('instructorIds', normalizedIds.join(','));
    search.set('instructorId', normalizedIds[0]!);
  } else if (Array.isArray(instructorIds)) {
    search.set('instructorIds', '');
  }
  const query = search.toString();
  const qs = query ? `?${query}` : '';
  const res = await apiFetch<unknown>(
    `/api/paper-grader/config/${encodeURIComponent(skill.toLowerCase())}${qs}`,
    {
      headers: getAdminAuthHeaders()
    }
  );
  return unwrap<PaperGraderConfigPayload>(res);
}

export async function preflightUniversalPaper(input: {
  skill: UniversalPaperSkill;
  pdfFile: File;
  instructorId?: string | null;
  instructorIds?: string[];
  markSchemeId?: string | null;
  customMarkSchemeToken?: string | null;
  customMarkSchemePdf?: File | null;
}): Promise<PaperPreflightResult> {
  const form = new FormData();
  form.append('pdf', input.pdfFile);
  form.append('skill', input.skill);
  const normalizedIds = normalizeInstructorIdsInput(input.instructorIds, input.instructorId);
  if (normalizedIds.length > 0) {
    form.append('instructorIds', JSON.stringify(normalizedIds));
    form.append('instructorId', normalizedIds[0]!);
  }
  if (input.markSchemeId && input.markSchemeId.trim()) {
    form.append('markSchemeId', input.markSchemeId.trim());
  }
  if (input.customMarkSchemeToken && input.customMarkSchemeToken.trim()) {
    form.append('customMarkSchemeToken', input.customMarkSchemeToken.trim());
  }
  if (input.customMarkSchemePdf) {
    form.append('customMarkSchemePdf', input.customMarkSchemePdf);
  }

  const res = await apiFetch<unknown>('/api/paper-grader/preflight', {
    method: 'POST',
    headers: getAdminAuthHeaders(),
    body: form,
    timeoutMs: 180_000
  });
  return unwrap<PaperPreflightResult>(res);
}

export async function submitUniversalPaper(input: {
  skill: UniversalPaperSkill;
  selectedExerciseCodes: string[];
  pdfFile: File;
  instructorId?: string | null;
  instructorIds?: string[];
  markSchemeId?: string | null;
  customMarkSchemeToken?: string | null;
  customMarkSchemePdf?: File | null;
  confirmUnreadablePaperCode?: boolean;
}): Promise<PaperGraderSubmitResponse> {
  const form = new FormData();
  form.append('pdf', input.pdfFile);
  form.append('skill', input.skill);
  form.append('selectedExerciseCodes', JSON.stringify(input.selectedExerciseCodes));
  const normalizedIds = normalizeInstructorIdsInput(input.instructorIds, input.instructorId);
  if (normalizedIds.length > 0) {
    form.append('instructorIds', JSON.stringify(normalizedIds));
    form.append('instructorId', normalizedIds[0]!);
  }
  if (input.markSchemeId && input.markSchemeId.trim()) {
    form.append('markSchemeId', input.markSchemeId.trim());
  }
  if (input.customMarkSchemeToken && input.customMarkSchemeToken.trim()) {
    form.append('customMarkSchemeToken', input.customMarkSchemeToken.trim());
  }
  if (input.customMarkSchemePdf) {
    form.append('customMarkSchemePdf', input.customMarkSchemePdf);
  }
  if (input.confirmUnreadablePaperCode) {
    form.append('confirmUnreadablePaperCode', 'true');
  }

  const res = await apiFetch<unknown>('/api/paper-grader/submit', {
    method: 'POST',
    headers: getAdminAuthHeaders(),
    body: form,
    timeoutMs: 300_000
  });
  return unwrap<PaperGraderSubmitResponse>(res);
}

export async function fetchAdminUniversalPrompts(
  skill?: UniversalPaperSkill
): Promise<UniversalPromptExerciseView[]> {
  const qs = skill ? `?skill=${encodeURIComponent(skill)}` : '';
  const res = await adminFetch<unknown>(`/api/paper-grader/admin/prompts${qs}`);
  return unwrap<UniversalPromptExerciseView[]>(res);
}

export async function createAdminUniversalPrompt(
  payload: UpsertUniversalPromptExercise
): Promise<UniversalPromptExerciseView> {
  const res = await adminFetch<unknown>('/api/paper-grader/admin/prompts', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  return unwrap<UniversalPromptExerciseView>(res);
}

export async function updateAdminUniversalPrompt(
  id: string,
  payload: UpsertUniversalPromptExercise
): Promise<UniversalPromptExerciseView> {
  const res = await adminFetch<unknown>(
    `/api/paper-grader/admin/prompts/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload)
    }
  );
  return unwrap<UniversalPromptExerciseView>(res);
}

export async function deleteAdminUniversalPrompt(
  id: string
): Promise<{ deleted: boolean; id: string }> {
  const res = await adminFetch<unknown>(
    `/api/paper-grader/admin/prompts/${encodeURIComponent(id)}`,
    {
      method: 'DELETE'
    }
  );
  return unwrap<{ deleted: boolean; id: string }>(res);
}

export async function fetchMarkSchemes(
  scope: MarkSchemeScope
): Promise<ReadingMarkSchemeView[]> {
  const res = await scopedFetch<unknown>(scope, `/api/paper-grader/${scope}/mark-schemes`);
  return unwrap<ReadingMarkSchemeView[]>(res);
}

export async function createMarkScheme(
  scope: MarkSchemeScope,
  payload: UpsertReadingMarkScheme
): Promise<ReadingMarkSchemeView> {
  const res = await scopedFetch<unknown>(scope, `/api/paper-grader/${scope}/mark-schemes`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  return unwrap<ReadingMarkSchemeView>(res);
}

export async function updateMarkScheme(
  scope: MarkSchemeScope,
  id: string,
  payload: UpsertReadingMarkScheme
): Promise<ReadingMarkSchemeView> {
  const res = await scopedFetch<unknown>(
    scope,
    `/api/paper-grader/${scope}/mark-schemes/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload)
    }
  );
  return unwrap<ReadingMarkSchemeView>(res);
}

export async function deleteMarkScheme(
  scope: MarkSchemeScope,
  id: string
): Promise<{ deleted: boolean; id: string }> {
  const res = await scopedFetch<unknown>(
    scope,
    `/api/paper-grader/${scope}/mark-schemes/${encodeURIComponent(id)}`,
    {
      method: 'DELETE'
    }
  );
  return unwrap<{ deleted: boolean; id: string }>(res);
}

export async function reorderMarkSchemes(
  scope: MarkSchemeScope,
  orderedIds: string[]
): Promise<ReadingMarkSchemeView[]> {
  const res = await scopedFetch<unknown>(
    scope,
    `/api/paper-grader/${scope}/mark-schemes/reorder`,
    {
      method: 'PUT',
      body: JSON.stringify({ orderedIds })
    }
  );
  return unwrap<ReadingMarkSchemeView[]>(res);
}

export async function extractMarkSchemeFromPdf(
  scope: MarkSchemeScope,
  pdfFile: File
): Promise<UpsertReadingMarkScheme> {
  const form = new FormData();
  form.append('pdf', pdfFile);
  const res = await scopedFetch<unknown>(
    scope,
    `/api/paper-grader/${scope}/mark-schemes/extract`,
    {
      method: 'POST',
      body: form,
      timeoutMs: 240_000
    }
  );
  return unwrap<UpsertReadingMarkScheme>(res);
}

export async function fetchMarkedPdfBlob(
  reportId: string,
  inline = false
): Promise<{ blob: Blob; fileName: string }> {
  const qs = inline ? '?inline=1' : '';
  const path = `/api/reports/${encodeURIComponent(reportId)}/marked-pdf${qs}`;
  const controller = new AbortController();
  let timedOut = false;
  const timerId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 60_000);

  let res: Response;
  try {
    res = await fetch(getApiUrl(path), {
      method: 'GET',
      credentials: 'include',
      headers: getAdminAuthHeaders(),
      signal: controller.signal
    });
  } catch (err: unknown) {
    if (timedOut) {
      throw new ApiError('Marked PDF download timed out. Please try again.', 408, 'TIMEOUT');
    }
    throw err;
  } finally {
    clearTimeout(timerId);
  }

  if (!res.ok) {
    if (res.status === 401) {
      notifySessionExpired(path);
    }
    let errMsg = `Failed to load Marked PDF (${res.status})`;
    let errCode: string | undefined;
    try {
      const json = (await res.json()) as { error?: string; code?: string };
      if (json?.error) errMsg = json.error;
      if (json?.code) errCode = json.code;
    } catch {
      // Ignore non-JSON error body
    }
    throw new ApiError(errMsg, res.status, errCode);
  }

  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') || '';
  const match = /filename="?([^"]+)"?/i.exec(disposition);
  const fileName = match?.[1] || `Marked_Paper_${reportId.slice(0, 8)}.pdf`;
  return { blob, fileName };
}
