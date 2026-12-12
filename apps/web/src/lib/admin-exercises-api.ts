import type {
  AiProviderConfigView,
  AiTaskRouteView,
  ClonedPromptSlotView,
  ExerciseSkill,
  PromptEntry,
  TelegramConfigView,
  TelegramTargetView,
  TemplateConfig,
  VersionStatus
} from '@edumenai/shared';
import { adminFetch, getAdminAuthHeaders } from './admin-auth';
import { apiFetch } from './api';
import { fetchWithCache, invalidateCache, setCached } from './client-cache';

export const ADMIN_EXERCISES_CACHE_KEYS = {
  exercises: 'admin:exercises',
  exercise: (code: string) => `admin:exercise:${code}`,
  telegramTargets: 'admin:telegram:targets',
  stats: 'admin:stats'
} as const;

export interface SourceExerciseRef {
  id: string;
  code: string;
  title: string;
  skill: ExerciseSkill;
}

export interface AdminExerciseSummary {
  id: string;
  code: string;
  sourceExerciseId?: string | null;
  sourceExercise?: SourceExerciseRef | null;
  skill: ExerciseSkill;
  title: string;
  description: string | null;
  totalMarks: number;
  integrityEnabled?: boolean;
  isVisible?: boolean;
  sortOrder?: number;
  versionCount: number;
  activeVersion: {
    id: string;
    version: number;
    publishedAt: string | null;
  } | null;
  latestDraft: {
    id: string;
    version: number;
    updatedAt: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPromptVersionView {
  id: string;
  version: number;
  status: VersionStatus;
  isActive: boolean;
  templateSchema: TemplateConfig;
  promptEntries: PromptEntry[];
  markingSchema: Record<string, unknown>;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminExerciseDetail {
  id: string;
  code: string;
  sourceExerciseId?: string | null;
  sourceExercise?: SourceExerciseRef | null;
  skill: ExerciseSkill;
  title: string;
  description: string | null;
  totalMarks: number;
  integrityEnabled?: boolean;
  isVisible?: boolean;
  sortOrder?: number;
  createdAt: string;
  updatedAt: string;
  versions: AdminPromptVersionView[];
  clonePromptSlots?: ClonedPromptSlotView[];
  cloneTelegramTargetIds?: string[];
  cloneMarksSplit?: {
    contentMax?: number;
    languageMax?: number;
  };
}

export interface CreateExerciseAdminInput {
  code: string;
  skill: ExerciseSkill;
  title: string;
  description?: string | null;
  totalMarks?: number;
  isVisible?: boolean;
}

export interface SaveExerciseDraftAdminInput {
  title?: string;
  description?: string | null;
  skill?: ExerciseSkill;
  totalMarks?: number;
  integrityEnabled?: boolean;
  isVisible?: boolean;
  templateSchema?: TemplateConfig;
  promptEntries?: PromptEntry[];
  markingSchema?: Record<string, unknown>;
}

export interface AdminPlatformStats {
  aiProviders: AiProviderConfigView[];
  aiRoutes: AiTaskRouteView[];
  telegramConfig: TelegramConfigView;
  telegramTargets: TelegramTargetView[];
}

export interface UploadedAudioAsset {
  assetId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface TranscribedAudioResult {
  assetId?: string;
  transcript: string;
  provider?: string;
  model?: string;
}

export interface LegacyHtmlImportResult {
  exercise: AdminExerciseDetail;
  draftVersion?: AdminPromptVersionView;
  stats?: Record<string, unknown>;
}

export async function fetchAdminExercises(options?: {
  force?: boolean;
}): Promise<AdminExerciseSummary[]> {
  return fetchWithCache(
    ADMIN_EXERCISES_CACHE_KEYS.exercises,
    async () => {
      const res = await adminFetch<{ success: true; data: AdminExerciseSummary[] }>(
        '/api/admin/exercises'
      );
      return res.data;
    },
    { ttlMs: 30_000, force: options?.force }
  );
}

export async function createAdminExercise(
  input: CreateExerciseAdminInput
): Promise<AdminExerciseDetail> {
  const res = await adminFetch<{ success: true; data: AdminExerciseDetail }>(
    '/api/admin/exercises',
    {
      method: 'POST',
      body: JSON.stringify(input)
    }
  );
  invalidateCache('admin:exercises');
  invalidateCache('admin:exercise:');
  invalidateCache('admin:stats');
  invalidateCache('pub:');
  setCached(ADMIN_EXERCISES_CACHE_KEYS.exercise(res.data.code), res.data);
  return res.data;
}

export async function fetchAdminExercise(
  code: string,
  options?: { force?: boolean }
): Promise<AdminExerciseDetail> {
  return fetchWithCache(
    ADMIN_EXERCISES_CACHE_KEYS.exercise(code),
    async () => {
      const res = await adminFetch<{ success: true; data: AdminExerciseDetail }>(
        `/api/admin/exercises/${encodeURIComponent(code)}`
      );
      return res.data;
    },
    { ttlMs: 30_000, force: options?.force }
  );
}

export async function saveAdminExerciseDraft(
  code: string,
  input: SaveExerciseDraftAdminInput
): Promise<{ exercise: AdminExerciseDetail; draftVersion: AdminPromptVersionView }> {
  const res = await adminFetch<{
    success: true;
    data: { exercise: AdminExerciseDetail; draftVersion: AdminPromptVersionView };
  }>(`/api/admin/exercises/${encodeURIComponent(code)}/draft`, {
    method: 'PUT',
    body: JSON.stringify(input)
  });
  invalidateCache('admin:exercises');
  invalidateCache('admin:exercise:');
  invalidateCache('admin:stats');
  invalidateCache('pub:');
  setCached(ADMIN_EXERCISES_CACHE_KEYS.exercise(res.data.exercise.code), res.data.exercise);
  return res.data;
}

export async function publishAdminExercise(
  code: string,
  versionId?: string
): Promise<{ exercise: AdminExerciseDetail; publishedVersion: AdminPromptVersionView }> {
  const res = await adminFetch<{
    success: true;
    data: { exercise: AdminExerciseDetail; publishedVersion: AdminPromptVersionView };
  }>(`/api/admin/exercises/${encodeURIComponent(code)}/publish`, {
    method: 'POST',
    body: JSON.stringify(versionId ? { versionId } : {})
  });
  invalidateCache('admin:exercises');
  invalidateCache('admin:exercise:');
  invalidateCache('admin:stats');
  invalidateCache('pub:');
  setCached(ADMIN_EXERCISES_CACHE_KEYS.exercise(res.data.exercise.code), res.data.exercise);
  return res.data;
}

export async function deleteAdminExercise(
  code: string
): Promise<{ deleted: boolean; code: string }> {
  const res = await adminFetch<{
    success: true;
    data: { deleted: boolean; code: string };
  }>(`/api/admin/exercises/${encodeURIComponent(code)}`, {
    method: 'DELETE'
  });
  invalidateCache('admin:exercises');
  invalidateCache('admin:exercise:');
  invalidateCache('admin:stats');
  invalidateCache('pub:');
  return res.data;
}

export async function setAdminExerciseVisibility(
  code: string,
  isVisible: boolean
): Promise<AdminExerciseDetail> {
  const res = await adminFetch<{ success: true; data: AdminExerciseDetail }>(
    `/api/admin/exercises/${encodeURIComponent(code)}/visibility`,
    {
      method: 'PATCH',
      body: JSON.stringify({ isVisible })
    }
  );
  invalidateCache('admin:exercises');
  invalidateCache('admin:exercise:');
  invalidateCache('admin:stats');
  invalidateCache('pub:');
  setCached(ADMIN_EXERCISES_CACHE_KEYS.exercise(res.data.code), res.data);
  return res.data;
}

export async function duplicateAdminExercise(
  code: string,
  input: { code: string; title: string }
): Promise<AdminExerciseDetail> {
  const res = await adminFetch<{ success: true; data: AdminExerciseDetail }>(
    `/api/admin/exercises/${encodeURIComponent(code)}/duplicate`,
    {
      method: 'POST',
      body: JSON.stringify(input)
    }
  );
  invalidateCache('admin:exercises');
  invalidateCache('admin:exercise:');
  invalidateCache('admin:stats');
  invalidateCache('pub:');
  setCached(ADMIN_EXERCISES_CACHE_KEYS.exercise(res.data.code), res.data);
  return res.data;
}

export async function reorderAdminExercises(
  orderedIds: string[]
): Promise<AdminExerciseSummary[]> {
  const res = await adminFetch<{ success: true; data: AdminExerciseSummary[] }>(
    '/api/admin/exercises/reorder',
    {
      method: 'PUT',
      body: JSON.stringify({ orderedIds })
    }
  );
  invalidateCache('admin:exercises');
  invalidateCache('admin:exercise:');
  invalidateCache('pub:');
  setCached(ADMIN_EXERCISES_CACHE_KEYS.exercises, res.data);
  return res.data;
}

export async function fetchTelegramTargetsSummary(options?: {
  force?: boolean;
}): Promise<TelegramTargetView[]> {
  return fetchWithCache(
    ADMIN_EXERCISES_CACHE_KEYS.telegramTargets,
    async () => {
      const res = await adminFetch<{
        success: true;
        data: { config: TelegramConfigView; targets: TelegramTargetView[] };
      }>('/api/admin/settings/telegram');
      return res.data.targets;
    },
    { ttlMs: 30_000, force: options?.force }
  );
}

export async function fetchAdminPlatformStats(options?: {
  force?: boolean;
}): Promise<AdminPlatformStats> {
  return fetchWithCache(
    ADMIN_EXERCISES_CACHE_KEYS.stats,
    async () => {
      const [aiRes, tgRes] = await Promise.all([
        adminFetch<{
          success: true;
          data: { providers: AiProviderConfigView[]; routes: AiTaskRouteView[] };
        }>('/api/admin/settings/ai'),
        adminFetch<{
          success: true;
          data: { config: TelegramConfigView; targets: TelegramTargetView[] };
        }>('/api/admin/settings/telegram')
      ]);

      return {
        aiProviders: aiRes.data.providers,
        aiRoutes: aiRes.data.routes,
        telegramConfig: tgRes.data.config,
        telegramTargets: tgRes.data.targets
      };
    },
    { ttlMs: 30_000, force: options?.force }
  );
}

export async function uploadExerciseAudioAdmin(file: File): Promise<UploadedAudioAsset> {
  const formData = new FormData();
  formData.append('audio', file);
  const res = await apiFetch<{ success: true; data: UploadedAudioAsset }>(
    '/api/admin/audio/upload',
    {
      method: 'POST',
      body: formData,
      headers: getAdminAuthHeaders(),
      timeoutMs: 60_000
    }
  );
  return res.data;
}

export async function transcribeExerciseAudioAdmin(
  assetId: string
): Promise<TranscribedAudioResult> {
  const res = await apiFetch<{ success: true; data: TranscribedAudioResult }>(
    `/api/admin/audio/${encodeURIComponent(assetId)}/transcribe`,
    {
      method: 'POST',
      headers: getAdminAuthHeaders(),
      timeoutMs: 240_000
    }
  );
  return res.data;
}

export async function importLegacyHtmlExerciseAdmin(
  code: string,
  fileOrHtml: File | string
): Promise<LegacyHtmlImportResult> {
  const isFile = typeof File !== 'undefined' && fileOrHtml instanceof File;
  let body: BodyInit;
  if (isFile) {
    const formData = new FormData();
    formData.append('file', fileOrHtml);
    body = formData;
  } else {
    body = JSON.stringify({ html: fileOrHtml });
  }

  const res = await apiFetch<{
    success: true;
    data:
      | AdminExerciseDetail
      | {
          exercise: AdminExerciseDetail;
          draftVersion?: AdminPromptVersionView;
          stats?: Record<string, unknown>;
        };
  }>(`/api/admin/exercises/${encodeURIComponent(code)}/import-legacy-html`, {
    method: 'POST',
    body,
    headers: getAdminAuthHeaders(),
    timeoutMs: 180_000
  });

  const result: LegacyHtmlImportResult =
    res.data && typeof res.data === 'object' && 'exercise' in res.data
      ? res.data
      : { exercise: res.data as AdminExerciseDetail };

  invalidateCache('admin:exercises');
  invalidateCache('admin:exercise:');
  invalidateCache('admin:stats');
  invalidateCache('pub:');
  setCached(ADMIN_EXERCISES_CACHE_KEYS.exercise(result.exercise.code), result.exercise);
  return result;
}

export interface LegacyPromptOptimizationItem {
  key: string;
  label: string;
  changed: boolean;
  charsBefore: number;
  charsAfter: number;
  estTokensBefore: number;
  estTokensAfter: number;
}

export interface LegacyExerciseOptimizationItem {
  code: string;
  title: string;
  skill: string;
  versionId: string;
  versionNumber: number;
  publishedVersionNumber: number | null;
  changed: boolean;
  charsBefore: number;
  charsAfter: number;
  estTokensBefore: number;
  estTokensAfter: number;
  prompts: LegacyPromptOptimizationItem[];
}

export interface LegacyPromptOptimizationReport {
  dryRun: boolean;
  scannedCount: number;
  optimizedCount: number;
  skippedCount: number;
  totalCharsBefore: number;
  totalCharsAfter: number;
  savedChars: number;
  savedPct: number;
  estTokensBefore: number;
  estTokensAfter: number;
  results: LegacyExerciseOptimizationItem[];
}

export async function optimizeLegacyPromptsAdmin(options?: {
  dryRun?: boolean;
  code?: string;
  publish?: boolean;
}): Promise<LegacyPromptOptimizationReport> {
  const res = await adminFetch<{ success: true; data: LegacyPromptOptimizationReport }>(
    '/api/admin/exercises/optimize-legacy-prompts',
    {
      method: 'POST',
      body: JSON.stringify({
        dryRun: options?.dryRun ?? false,
        ...(options?.code ? { code: options.code } : {}),
        publish: options?.publish ?? true
      }),
      timeoutMs: 120_000
    }
  );

  if (!options?.dryRun) {
    invalidateCache(ADMIN_EXERCISES_CACHE_KEYS.exercises);
    if (options?.code) {
      invalidateCache(ADMIN_EXERCISES_CACHE_KEYS.exercise(options.code));
    } else {
      invalidateCache('admin:exercise:');
    }
    invalidateCache('pub:');
  }

  return res.data;
}
