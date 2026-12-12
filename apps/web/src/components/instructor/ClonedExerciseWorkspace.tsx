'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type {
  ClonedPromptSlotView,
  PromptEntry,
  TelegramTargetView
} from '@edumenai/shared';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  CheckCircle2,
  Eye,
  EyeOff,
  FileCode2,
  Loader2,
  Lock,
  MessageSquare,
  Pencil,
  Rocket,
  RotateCcw,
  Save,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal
} from 'lucide-react';
import type {
  AdminExerciseDetail,
  AdminPromptVersionView
} from '../../lib/admin-exercises-api';
import {
  fetchInstructorTelegram,
  publishInstructorExercise,
  saveClonedExerciseConfig,
  setInstructorExerciseVisibility
} from '../../lib/instructor-api';
import { LivePreviewPane } from '../admin/builder/LivePreviewPane';
import { PageEntrance, SlidingTabButton } from '../ui/MotionPrimitives';

type CloneTab = 'config' | 'preview';

interface EditablePromptSlot extends ClonedPromptSlotView {
  isEditing: boolean;
}

function formatTaskBadge(taskType: ClonedPromptSlotView['taskType']): string {
  switch (taskType) {
    case 'vision':
      return 'Vision / OCR';
    case 'evaluation':
      return 'AI Evaluation';
    case 'audio':
      return 'Audio';
    case 'ai_detection':
      return 'Integrity';
    case 'chat':
      return 'Chat Assistant';
    case 'co_teacher':
      return 'Co-Teacher';
  }
}

export function ClonedExerciseWorkspace({
  code,
  initialDetail
}: {
  code: string;
  initialDetail: AdminExerciseDetail;
}): React.ReactElement {
  const [exercise, setExercise] = useState<AdminExerciseDetail>(initialDetail);
  const [telegramTargets, setTelegramTargets] = useState<TelegramTargetView[]>([]);
  const [telegramLoaded, setTelegramLoaded] = useState<boolean>(false);

  const pickActiveVersion = useCallback(
    (detail: AdminExerciseDetail): AdminPromptVersionView | null =>
      detail.versions.find((v) => v.status === 'DRAFT') ??
      detail.versions.find((v) => v.status === 'PUBLISHED' && v.isActive) ??
      detail.versions[0] ??
      null,
    []
  );

  const [activeVersion, setActiveVersion] = useState<AdminPromptVersionView | null>(() =>
    pickActiveVersion(initialDetail)
  );

  const [title, setTitle] = useState<string>(initialDetail.title);
  const [description, setDescription] = useState<string>(initialDetail.description ?? '');
  const [totalMarks, setTotalMarks] = useState<number>(initialDetail.totalMarks);
  const [contentMax, setContentMax] = useState<number | undefined>(
    initialDetail.cloneMarksSplit?.contentMax
  );
  const [languageMax, setLanguageMax] = useState<number | undefined>(
    initialDetail.cloneMarksSplit?.languageMax
  );
  const [integrityEnabled, setIntegrityEnabled] = useState<boolean>(
    initialDetail.integrityEnabled ?? true
  );
  const [isVisible, setIsVisible] = useState<boolean>(initialDetail.isVisible ?? true);
  const [isTogglingVisibility, setIsTogglingVisibility] = useState<boolean>(false);
  const [selectedTelegramIds, setSelectedTelegramIds] = useState<string[]>(
    initialDetail.cloneTelegramTargetIds ?? []
  );
  const [slots, setSlots] = useState<EditablePromptSlot[]>(() =>
    (initialDetail.clonePromptSlots ?? []).map((slot) => ({
      ...slot,
      isEditing: false
    }))
  );

  const [activeTab, setActiveTab] = useState<CloneTab>('config');
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isPublishing, setIsPublishing] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const hydrate = useCallback(
    (detail: AdminExerciseDetail, preferredVersion?: AdminPromptVersionView) => {
      setExercise(detail);
      setActiveVersion(preferredVersion ?? pickActiveVersion(detail));
      setTitle(detail.title);
      setDescription(detail.description ?? '');
      setTotalMarks(detail.totalMarks);
      setContentMax(detail.cloneMarksSplit?.contentMax);
      setLanguageMax(detail.cloneMarksSplit?.languageMax);
      setIntegrityEnabled(detail.integrityEnabled ?? true);
      setIsVisible(detail.isVisible ?? true);
      setSelectedTelegramIds(detail.cloneTelegramTargetIds ?? []);
      setSlots(
        (detail.clonePromptSlots ?? []).map((slot) => ({
          ...slot,
          isEditing: false
        }))
      );
      setIsDirty(false);
    },
    [pickActiveVersion]
  );

  useEffect(() => {
    hydrate(initialDetail);
  }, [initialDetail, hydrate]);

  useEffect(() => {
    let cancelled = false;
    void fetchInstructorTelegram()
      .then((res) => {
        if (!cancelled) {
          setTelegramTargets(res.targets ?? []);
          setTelegramLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) setTelegramLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const hasSplitMarks = contentMax !== undefined && languageMax !== undefined;

  const toggleTelegramTarget = (id: string): void => {
    setSelectedTelegramIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
    setIsDirty(true);
  };

  const handleCustomizeSlot = (key: string): void => {
    setSlots((prev) =>
      prev.map((slot) => (slot.key === key ? { ...slot, isEditing: true } : slot))
    );
  };

  const handleChangeSlotContent = (key: string, value: string): void => {
    setSlots((prev) =>
      prev.map((slot) =>
        slot.key === key
          ? {
              ...slot,
              customContent: value,
              isOverridden: value.trim().length > 0
            }
          : slot
      )
    );
    setIsDirty(true);
  };

  const handleResetSlot = (key: string): void => {
    setSlots((prev) =>
      prev.map((slot) =>
        slot.key === key
          ? {
              ...slot,
              isOverridden: false,
              customContent: '',
              isEditing: false
            }
          : slot
      )
    );
    setIsDirty(true);
  };

  const buildSavePayload = () => {
    const promptOverrides = slots
      .filter((slot) => slot.customContent.trim().length > 0)
      .map((slot) => ({
        key: slot.key,
        content: slot.customContent.trim()
      }));

    return {
      title: title.trim() || exercise.title,
      description: description.trim() || null,
      totalMarks,
      ...(hasSplitMarks ? { contentMax, languageMax } : {}),
      integrityEnabled,
      telegramTargetIds: selectedTelegramIds,
      promptOverrides
    };
  };

  const handleSaveDraft = async (silent = false): Promise<AdminPromptVersionView | null> => {
    if (!title.trim()) {
      setBanner({ type: 'error', message: 'Exercise title cannot be empty.' });
      return null;
    }

    setIsSaving(true);
    if (!silent) setBanner(null);
    try {
      const saved = await saveClonedExerciseConfig(code, buildSavePayload());
      hydrate(saved.exercise, saved.draftVersion);
      if (!silent) {
        setBanner({
          type: 'success',
          message: `Saved Draft v${saved.draftVersion.version} successfully.`
        });
      }
      return saved.draftVersion;
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to save configuration.'
      });
      return null;
    } finally {
      setIsSaving(false);
    }
  };

  const handlePublish = async (): Promise<void> => {
    setIsPublishing(true);
    setBanner(null);
    try {
      let draftId = activeVersion?.status === 'DRAFT' ? activeVersion.id : undefined;
      if (isDirty || !draftId) {
        const savedDraft = await handleSaveDraft(true);
        if (!savedDraft) {
          setIsPublishing(false);
          return;
        }
        draftId = savedDraft.id;
      }

      const published = await publishInstructorExercise(code, draftId);
      hydrate(published.exercise, published.publishedVersion);
      setBanner({
        type: 'success',
        message: `Published v${published.publishedVersion.version} — now live for your approved students.`
      });
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to publish exercise.'
      });
    } finally {
      setIsPublishing(false);
    }
  };

  const handleSwitchTab = async (nextTab: CloneTab): Promise<void> => {
    if (nextTab === 'preview' && isDirty) {
      await handleSaveDraft(true);
    }
    setActiveTab(nextTab);
  };

  const handleToggleVisibility = async (): Promise<void> => {
    if (isTogglingVisibility) return;
    const nextVisible = !isVisible;
    setIsTogglingVisibility(true);
    setBanner(null);
    try {
      const updated = await setInstructorExerciseVisibility(code, nextVisible);
      setIsVisible(updated.isVisible ?? nextVisible);
      setExercise((prev) =>
        prev ? { ...prev, isVisible: updated.isVisible ?? nextVisible } : updated
      );
      setBanner({
        type: 'success',
        message: (updated.isVisible ?? nextVisible)
          ? 'Exercise is now visible on the platform.'
          : 'Exercise hidden from the platform.'
      });
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to update exercise visibility.'
      });
    } finally {
      setIsTogglingVisibility(false);
    }
  };

  const overriddenCount = useMemo(
    () => slots.filter((slot) => slot.customContent.trim().length > 0).length,
    [slots]
  );

  // Placeholder entries passed to LivePreviewPane; real prompts always resolve live on the server.
  const previewPromptEntries = useMemo<PromptEntry[]>(
    () =>
      slots.map((slot) => ({
        key: slot.key,
        label: slot.label,
        ...(slot.description ? { description: slot.description } : {}),
        taskType: slot.taskType,
        content: slot.customContent.trim() || 'Platform Default (resolved on server)',
        outputSchema: null
      })),
    [slots]
  );

  const publishedVersion = exercise.versions.find((v) => v.status === 'PUBLISHED' && v.isActive);
  const activeTelegramTargets = telegramTargets.filter((t) => t.isActive);

  return (
    <div className="space-y-5">
      {/* Header Card */}
      <PageEntrance>
        <div className="glass-panel flex flex-col gap-3 rounded-2xl p-4 sm:p-5">
          {/* Row 1: Identity & Status */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <Link
                href="/instructor/exercises"
                className="glass-btn-secondary !inline-flex !items-center !gap-1.5 !px-3 !py-1.5 !text-xs"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Exercises
              </Link>

              <h1 className="min-w-0 max-w-full truncate text-lg font-extrabold tracking-tight text-zinc-950 sm:text-xl">
                {title || exercise.title}
              </h1>

              <span className="shrink-0 whitespace-nowrap rounded-full bg-brand-navy px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                {exercise.skill}
              </span>

              {exercise.sourceExercise && (
                <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-brand-navy/20 bg-brand-navy/[0.06] px-2.5 py-0.5 text-[11px] font-semibold text-brand-navy">
                  <Lock className="h-3 w-3 shrink-0" />
                  <span className="truncate">Cloned from {exercise.sourceExercise.title}</span>
                </span>
              )}

              {publishedVersion ? (
                <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50/90 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                  PUBLISHED v{publishedVersion.version}
                </span>
              ) : (
                <span className="shrink-0 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50/90 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                  DRAFT
                </span>
              )}

              {!isVisible && (
                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-zinc-300 bg-zinc-100/90 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-700">
                  <EyeOff className="h-3 w-3" />
                  HIDDEN
                </span>
              )}

              {isDirty && (
                <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-amber-200/90 bg-amber-50/90 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                  Unsaved
                </span>
              )}
            </div>

            {/* Row 2 / Right Action Cluster */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={integrityEnabled}
                title={
                  integrityEnabled
                    ? 'Academic Integrity & AI Detection ON (AI screening deducts from your instructor credit balance)'
                    : 'Academic Integrity & AI Detection OFF (click to enable; AI screening deducts from your instructor credits)'
                }
                onClick={() => {
                  setIntegrityEnabled((prev) => !prev);
                  setIsDirty(true);
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                  integrityEnabled
                    ? 'border-emerald-200/90 bg-emerald-50/90 text-emerald-800 hover:bg-emerald-100/85'
                    : 'glass-btn-secondary text-zinc-500 hover:text-zinc-800'
                }`}
              >
                {integrityEnabled ? (
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <ShieldOff className="h-3.5 w-3.5 text-zinc-400" />
                )}
                <span>Integrity {integrityEnabled ? 'ON' : 'OFF'}</span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={isVisible}
                disabled={isTogglingVisibility}
                title={
                  isVisible
                    ? 'Visible on platform (click to hide from students)'
                    : 'Hidden from platform (click to make visible to students)'
                }
                onClick={() => void handleToggleVisibility()}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-60 ${
                  isVisible
                    ? 'border-emerald-200/90 bg-emerald-50/90 text-emerald-800 hover:bg-emerald-100/85'
                    : 'border-zinc-300 bg-zinc-200/80 text-zinc-800 hover:bg-zinc-200'
                }`}
              >
                {isTogglingVisibility ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isVisible ? (
                  <Eye className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5 text-zinc-600" />
                )}
                <span>{isVisible ? 'Visible' : 'Hidden'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleSaveDraft(false)}
                disabled={isSaving || isPublishing}
                className="glass-btn-secondary !inline-flex !items-center !gap-1.5 !px-3.5 !py-2 !text-xs disabled:opacity-60"
              >
                {isSaving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                <span>Save Draft</span>
              </button>

              <button
                type="button"
                onClick={() => void handlePublish()}
                disabled={isSaving || isPublishing}
                className="glass-btn-primary !inline-flex !items-center !gap-1.5 !px-4 !py-2 !text-xs disabled:opacity-60"
              >
                {isPublishing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Rocket className="h-3.5 w-3.5" />
                )}
                <span>Publish</span>
              </button>
            </div>
          </div>

          {/* Sub-navigation Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200/70 pt-3">
            <div className="flex max-w-full flex-wrap rounded-xl border border-zinc-200/80 bg-white/60 p-1 sm:inline-flex">
              <SlidingTabButton
                layoutId="cloned-studio-tab"
                isActive={activeTab === 'config'}
                onClick={() => void handleSwitchTab('config')}
                className="!px-3.5 !py-1.5 !text-xs"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Prompts &amp; Settings ({slots.length})</span>
              </SlidingTabButton>

              <SlidingTabButton
                layoutId="cloned-studio-tab"
                isActive={activeTab === 'preview'}
                onClick={() => void handleSwitchTab('preview')}
                className="!px-3.5 !py-1.5 !text-xs"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>Live Interactive Preview</span>
              </SlidingTabButton>
            </div>

            <div className="flex items-center gap-2 text-xs text-zinc-500">
              <Lock className="h-3.5 w-3.5 text-zinc-400" />
              <span>
                Exam layout is locked to the official structure ·{' '}
                <strong className="text-zinc-800">{overriddenCount}</strong> of{' '}
                <strong className="text-zinc-800">{slots.length}</strong> prompts customized
              </span>
            </div>
          </div>
        </div>
      </PageEntrance>

      {banner && (
        <div
          role={banner.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center gap-2 rounded-2xl border px-4 py-3 text-sm font-medium backdrop-blur-md ${
            banner.type === 'error'
              ? 'border-rose-200/90 bg-rose-50/90 text-rose-900'
              : 'border-emerald-200/90 bg-emerald-50/90 text-emerald-900'
          }`}
        >
          {banner.type === 'error' ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          )}
          <span>{banner.message}</span>
        </div>
      )}

      {activeTab === 'preview' && activeVersion ? (
        <LivePreviewPane
          code={exercise.code}
          exerciseTitle={title || exercise.title}
          totalMarks={totalMarks}
          versionId={activeVersion.id}
          versionNumber={activeVersion.version}
          templateSchema={activeVersion.templateSchema}
          promptEntries={previewPromptEntries}
          mode="instructor"
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left Column: Details, Marks & Telegram Routing */}
          <div className="min-w-0 space-y-5 lg:col-span-5">
            {/* Details & Marks */}
            <section className="glass-panel space-y-4 rounded-2xl p-5">
              <div className="flex items-center gap-2 border-b border-zinc-200/70 pb-3">
                <Award className="h-4 w-4 text-zinc-700" />
                <div>
                  <h2 className="text-sm font-bold tracking-tight text-zinc-900">
                    Exercise Details &amp; Marks
                  </h2>
                  <p className="text-xs text-zinc-500">
                    Customize how this exercise appears to your students and set mark limits.
                  </p>
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="clone-title"
                  className="block text-xs font-semibold text-zinc-700"
                >
                  Exercise Title *
                </label>
                <input
                  id="clone-title"
                  type="text"
                  maxLength={200}
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setIsDirty(true);
                  }}
                  className="glass-input w-full !px-3 !py-2 !text-sm"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="clone-desc"
                  className="block text-xs font-semibold text-zinc-700"
                >
                  Description
                </label>
                <textarea
                  id="clone-desc"
                  rows={3}
                  maxLength={2000}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    setIsDirty(true);
                  }}
                  placeholder="Instructions or focus notes shown to your students..."
                  className="glass-input w-full resize-y !px-3 !py-2 !text-xs"
                />
              </div>

              {hasSplitMarks ? (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="clone-content-max"
                      className="block text-xs font-semibold text-zinc-700"
                    >
                      Content Max
                    </label>
                    <input
                      id="clone-content-max"
                      type="number"
                      min={1}
                      max={500}
                      value={contentMax}
                      onChange={(e) => {
                        const val = Math.max(1, Math.min(500, Math.floor(Number(e.target.value) || 1)));
                        setContentMax(val);
                        setTotalMarks(val + (languageMax ?? 0));
                        setIsDirty(true);
                      }}
                      className="glass-input w-full !px-3 !py-2 !text-xs tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="clone-language-max"
                      className="block text-xs font-semibold text-zinc-700"
                    >
                      Language Max
                    </label>
                    <input
                      id="clone-language-max"
                      type="number"
                      min={1}
                      max={500}
                      value={languageMax}
                      onChange={(e) => {
                        const val = Math.max(1, Math.min(500, Math.floor(Number(e.target.value) || 1)));
                        setLanguageMax(val);
                        setTotalMarks((contentMax ?? 0) + val);
                        setIsDirty(true);
                      }}
                      className="glass-input w-full !px-3 !py-2 !text-xs tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="clone-total-marks"
                      className="block text-xs font-semibold text-zinc-700"
                    >
                      Total Marks
                    </label>
                    <input
                      id="clone-total-marks"
                      type="number"
                      min={1}
                      max={500}
                      value={totalMarks}
                      onChange={(e) => {
                        const val = Math.max(1, Math.min(500, Math.floor(Number(e.target.value) || 1)));
                        setTotalMarks(val);
                        setIsDirty(true);
                      }}
                      className="glass-input w-full !px-3 !py-2 !text-xs font-bold tabular-nums"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <label
                    htmlFor="clone-total-marks-only"
                    className="block text-xs font-semibold text-zinc-700"
                  >
                    Total Marks *
                  </label>
                  <input
                    id="clone-total-marks-only"
                    type="number"
                    min={1}
                    max={500}
                    value={totalMarks}
                    onChange={(e) => {
                      const val = Math.max(1, Math.min(500, Math.floor(Number(e.target.value) || 1)));
                      setTotalMarks(val);
                      setIsDirty(true);
                    }}
                    className="glass-input w-full !px-3 !py-2 !text-xs font-bold tabular-nums"
                  />
                </div>
              )}

              <div className="flex items-center gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50/80 px-3 py-2 text-[11px] text-zinc-600">
                <Lock className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                <span>
                  Output JSON report schema automatically updates to match your mark totals.
                </span>
              </div>

              <div
                className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
                  integrityEnabled
                    ? 'border-amber-200/90 bg-amber-50/80 text-amber-950'
                    : 'border-zinc-200/80 bg-zinc-50/75 text-zinc-600'
                }`}
              >
                {integrityEnabled ? (
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                ) : (
                  <ShieldOff className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400" />
                )}
                <div>
                  <span className="font-semibold">
                    Academic Integrity is {integrityEnabled ? 'Enabled' : 'Disabled'}:
                  </span>{' '}
                  {integrityEnabled
                    ? 'Academic Integrity AI screening deducts credits from your instructor credit balance on eligible student submissions.'
                    : 'Turn Integrity ON above to enable exam anti-cheat protection and AI content screening (deducts from your instructor credit balance when enabled).'}
                </div>
              </div>
            </section>

            {/* Telegram Routing */}
            <section className="glass-panel space-y-3 rounded-2xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/70 pb-3">
                <div className="flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-zinc-700" />
                  <div>
                    <h2 className="text-sm font-bold tracking-tight text-zinc-900">
                      Telegram Groups &amp; Routing
                    </h2>
                    <p className="text-xs text-zinc-500">
                      Choose which of your Telegram groups receive marked reports for this exam.
                    </p>
                  </div>
                </div>
                <Link
                  href="/instructor/telegram"
                  className="text-xs font-semibold text-zinc-700 underline decoration-zinc-300 underline-offset-2 hover:text-zinc-950"
                >
                  Manage
                </Link>
              </div>

              {!telegramLoaded ? (
                <div className="flex items-center gap-2 py-3 text-xs text-zinc-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Loading your Telegram targets...</span>
                </div>
              ) : activeTelegramTargets.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-300/80 bg-white/50 p-4 text-xs text-zinc-600">
                  <p>No active Telegram groups configured yet.</p>
                  <Link
                    href="/instructor/telegram"
                    className="mt-2 inline-block font-semibold text-zinc-900 underline underline-offset-2"
                  >
                    Add a Telegram group in Instructor Studio →
                  </Link>
                </div>
              ) : (
                <ul className="space-y-2">
                  {activeTelegramTargets.map((target) => {
                    const checked = selectedTelegramIds.includes(target.id);
                    return (
                      <li key={target.id}>
                        <label
                          className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-xs transition-colors ${
                            checked
                              ? 'border-zinc-900/20 bg-white ring-1 ring-zinc-900/10'
                              : 'border-white/80 bg-white/55 hover:bg-white/85'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleTelegramTarget(target.id)}
                            className="h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900/20"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-semibold text-zinc-900">{target.name}</p>
                            <p className="truncate font-mono text-[11px] text-zinc-400">
                              {target.chatId}
                            </p>
                          </div>
                          {target.isDefault && (
                            <span className="glass-pill !text-[10px]">Default</span>
                          )}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          {/* Right Column: IP-Protected Prompt Overrides */}
          <div className="min-w-0 space-y-4 lg:col-span-7">
            <section className="glass-panel space-y-4 rounded-2xl p-5">
              <div className="border-b border-zinc-200/70 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FileCode2 className="h-4 w-4 text-zinc-700" />
                    <h2 className="text-sm font-bold tracking-tight text-zinc-900">
                      Prompt Overrides
                    </h2>
                  </div>
                  <span className="glass-pill !text-[11px]">
                    {overriddenCount === 0
                      ? 'All Platform Defaults'
                      : `${overriddenCount} Customized`}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-zinc-600">
                  Every prompt slot automatically runs EdumenAI&apos;s protected official prompt
                  and receives live updates—unless you override it with your own instructions.
                  You can reset any customized slot back to the platform default at any time.
                </p>
              </div>

              {slots.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-300/80 bg-white/50 p-6 text-center text-xs text-zinc-500">
                  No prompt slots were defined on the source template.
                </div>
              ) : (
                <div className="space-y-3.5">
                  {slots.map((slot) => {
                    const hasCustom = slot.customContent.trim().length > 0;
                    const showEditor = slot.isEditing || hasCustom;

                    return (
                      <article
                        key={slot.key}
                        className={`rounded-2xl border p-4 transition-colors ${
                          hasCustom
                            ? 'border-brand-gold/40 bg-brand-gold/10'
                            : 'border-white/80 bg-white/60'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2.5">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm font-bold text-zinc-900">{slot.label}</h3>
                              <code className="rounded-md bg-zinc-900/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-600">
                                {slot.key}
                              </code>
                              <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-700">
                                {formatTaskBadge(slot.taskType)}
                              </span>
                            </div>
                            {slot.description && (
                              <p className="mt-1 text-xs text-zinc-500">{slot.description}</p>
                            )}
                          </div>

                          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                            {hasCustom ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-brand-gold/50 bg-brand-gold/15 px-2.5 py-0.5 text-[11px] font-semibold text-brand-navy">
                                Custom Override Active
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                                <Lock className="h-3 w-3" />
                                Using Platform Default
                              </span>
                            )}
                          </div>
                        </div>

                        {!showEditor ? (
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200/70 bg-white/75 px-3.5 py-2.5">
                            <p className="text-xs text-zinc-600">
                              Runs EdumenAI&apos;s protected official instructions automatically.
                            </p>
                            <button
                              type="button"
                              onClick={() => handleCustomizeSlot(slot.key)}
                              className="glass-btn-secondary !inline-flex !items-center !gap-1.5 !px-3 !py-1.5 !text-xs"
                            >
                              <Pencil className="h-3 w-3" />
                              Customize Prompt
                            </button>
                          </div>
                        ) : (
                          <div className="mt-3 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label
                                htmlFor={`clone-prompt-${slot.key}`}
                                className="text-xs font-semibold text-zinc-700"
                              >
                                Your Custom Prompt Instructions
                              </label>
                              <button
                                type="button"
                                onClick={() => handleResetSlot(slot.key)}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-zinc-600 transition-colors hover:bg-rose-50 hover:text-rose-700"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Reset to Platform Default
                              </button>
                            </div>
                            <textarea
                              id={`clone-prompt-${slot.key}`}
                              rows={6}
                              value={slot.customContent}
                              onChange={(e) => handleChangeSlotContent(slot.key, e.target.value)}
                              placeholder={`Write your own instructions for "${slot.label}". Leave blank or click Reset to keep using the protected Platform Default...`}
                              className="glass-input w-full resize-y bg-white/90 !px-3 !py-2 font-mono !text-xs leading-relaxed"
                            />
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                              <span>
                                Output JSON schema is system-managed and automatically preserved.
                              </span>
                              <span>{slot.customContent.trim().length} chars</span>
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
