'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type {
  CoTeacherAdminConfigView,
  CoTeacherAllPromptDefaultsView,
  CoTeacherExerciseType,
  CoTeacherExtractView,
  CoTeacherInputMode,
  CoTeacherPresetAdminView,
  CoTeacherTaskView
} from '@edumenai/shared';
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FileCode2,
  Info,
  Layers,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Save,
  ScanText,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import { AdminCoTeacherRLBankPanel } from '../../../components/admin/AdminCoTeacherRLBankPanel';
import { CoTeacherConfirmModal } from '../../../components/co-teacher/CoTeacherConfirmModal';
import { CoTeacherTaskBuilderForm } from '../../../components/co-teacher/CoTeacherTaskBuilderForm';
import { adminFetch } from '../../../lib/admin-auth';
import {
  createCoTeacherExtractAdmin,
  createCoTeacherPresetAdmin,
  deleteAdminPlatformTaskApi,
  deleteCoTeacherExtractAdmin,
  deleteCoTeacherPresetAdmin,
  fetchAdminAllPromptDefaults,
  fetchAdminCoTeacherPresets,
  fetchAdminPlatformTasks,
  fetchCoTeacherAdminConfig,
  fetchCoTeacherExtractsAdmin,
  startCoTeacherSessionApi,
  updateCoTeacherAdminConfig,
  updateCoTeacherPresetAdmin
} from '../../../lib/co-teacher-api';

type AdminTab = 'writing-bank' | 'rl-bank' | 'prompts' | 'general';
type WritingSubTab = 'presets' | 'tasks' | 'extracts';

interface PresetFormState {
  id: string | null;
  slug: string;
  subject: string;
  skill: '' | 'WRITING' | 'READING' | 'LISTENING' | 'SPEAKING';
  label: string;
  description: string;
  marks: string;
  wordsRange: string;
  inputMode: CoTeacherInputMode;
  forbidDescribingImage: boolean;
  enableHandwritingOcr: boolean;
  defaultRubric: string;
  defaultIntroLine: string;
  defaultWordTarget: string;
  defaultBulletsText: string;
  systemPromptOverride: string;
  openingPromptOverride: string;
  closingPromptOverride: string;
  ocrPromptOverride: string;
  isActive: boolean;
  sortOrder: string;
}

const EMPTY_PRESET_FORM: PresetFormState = {
  id: null,
  slug: '',
  subject: 'Oxford AQA IGCSE ESL',
  skill: 'WRITING',
  label: '',
  description: '',
  marks: '',
  wordsRange: '',
  inputMode: 'TEXT_AND_BULLETS',
  forbidDescribingImage: false,
  enableHandwritingOcr: true,
  defaultRubric: '',
  defaultIntroLine: '',
  defaultWordTarget: '',
  defaultBulletsText: '',
  systemPromptOverride: '',
  openingPromptOverride: '',
  closingPromptOverride: '',
  ocrPromptOverride: '',
  isActive: true,
  sortOrder: '20'
};

const WRITING_MODULE_LABELS: Array<{ key: CoTeacherExerciseType; title: string }> = [
  { key: 'EX1_PHOTO', title: 'EX1_PHOTO — Exercise 1 Photo Description' },
  { key: 'EX2_EMAIL', title: 'EX2_EMAIL — Exercise 2 Email / Letter' },
  { key: 'EX3_BLOG', title: 'EX3_BLOG — Exercise 3 Blog / Informal' },
  { key: 'EX3_REPORT', title: 'EX3_REPORT — Exercise 3 Short Report' },
  { key: 'EX4_ARTICLE', title: 'EX4_ARTICLE — Exercise 4 Article' }
];

type ConfirmDialogState =
  | { kind: 'delete-preset'; id: string; label: string }
  | { kind: 'delete-extract'; id: string; source: string }
  | { kind: 'archive-task'; task: CoTeacherTaskView }
  | { kind: 'reset-all-prompts' }
  | null;

function isCustomPromptValue(value: string, defaultValue: string | undefined): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (!defaultValue) return true;
  return trimmed !== defaultValue.trim();
}

function normalizePromptForSave(value: string, defaultValue: string | undefined): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (defaultValue && trimmed === defaultValue.trim()) return null;
  return trimmed;
}

export default function AdminCoTeacherPage(): React.ReactElement {
  const router = useRouter();
  const [tab, setTab] = useState<AdminTab>('writing-bank');
  const [writingSubTab, setWritingSubTab] = useState<WritingSubTab>('presets');

  const [promptDefaults, setPromptDefaults] = useState<CoTeacherAllPromptDefaultsView | null>(null);
  const [presets, setPresets] = useState<CoTeacherPresetAdminView[]>([]);
  const [platformTasks, setPlatformTasks] = useState<CoTeacherTaskView[]>([]);
  const [extracts, setExtracts] = useState<CoTeacherExtractView[]>([]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Config & Prompt Manager state
  const [isEnabled, setIsEnabled] = useState(true);
  const [enableWriting, setEnableWriting] = useState(true);
  const [enableReading, setEnableReading] = useState(true);
  const [enableListening, setEnableListening] = useState(true);
  const [allowSelfSetup, setAllowSelfSetup] = useState(true);
  const [usePromptCache, setUsePromptCache] = useState(true);
  const [subjectLabel, setSubjectLabel] = useState('');
  const [copiedSkillLink, setCopiedSkillLink] = useState<string | null>(null);

  const [systemPromptCore, setSystemPromptCore] = useState('');
  const [transcriptionPrompt, setTranscriptionPrompt] = useState('');
  const [closingPromptTemplate, setClosingPromptTemplate] = useState('');
  const [writingModules, setWritingModules] = useState<Record<CoTeacherExerciseType, string>>({
    EX1_PHOTO: '',
    EX2_EMAIL: '',
    EX3_BLOG: '',
    EX3_REPORT: '',
    EX4_ARTICLE: ''
  });
  const [rlSystemPromptCore, setRlSystemPromptCore] = useState('');
  const [rlSummaryPrompt, setRlSummaryPrompt] = useState('');
  const [modulesOpen, setModulesOpen] = useState(false);

  // Preset editor state
  const [editingPreset, setEditingPreset] = useState<PresetFormState | null>(null);
  const [savingPreset, setSavingPreset] = useState(false);

  // Platform tasks state
  const [showPlatformBuilder, setShowPlatformBuilder] = useState(false);
  const [copiedShareCode, setCopiedShareCode] = useState<string | null>(null);
  const [previewingTaskId, setPreviewingTaskId] = useState<string | null>(null);

  // Extract form state
  const [extKey, setExtKey] = useState('');
  const [extSource, setExtSource] = useState('');
  const [extTopics, setExtTopics] = useState('');
  const [extText, setExtText] = useState('');
  const [addingExtract, setAddingExtract] = useState(false);
  const [togglingExtractId, setTogglingExtractId] = useState<string | null>(null);

  // Confirm modal state
  const [confirmState, setConfirmState] = useState<ConfirmDialogState>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const syncPromptFieldsFromConfig = (
    cfg: CoTeacherAdminConfigView,
    defs: CoTeacherAllPromptDefaultsView
  ) => {
    setSystemPromptCore(cfg.systemPromptCore?.trim() ? cfg.systemPromptCore : defs.writingCore);
    setTranscriptionPrompt(
      cfg.transcriptionPrompt?.trim() ? cfg.transcriptionPrompt : defs.writingTranscription
    );
    setClosingPromptTemplate(
      cfg.closingPromptTemplate?.trim() ? cfg.closingPromptTemplate : defs.writingClosing
    );
    setWritingModules({
      EX1_PHOTO:
        cfg.writingModuleOverrides?.EX1_PHOTO?.trim() || defs.writingModules.EX1_PHOTO || '',
      EX2_EMAIL:
        cfg.writingModuleOverrides?.EX2_EMAIL?.trim() || defs.writingModules.EX2_EMAIL || '',
      EX3_BLOG:
        cfg.writingModuleOverrides?.EX3_BLOG?.trim() || defs.writingModules.EX3_BLOG || '',
      EX3_REPORT:
        cfg.writingModuleOverrides?.EX3_REPORT?.trim() || defs.writingModules.EX3_REPORT || '',
      EX4_ARTICLE:
        cfg.writingModuleOverrides?.EX4_ARTICLE?.trim() || defs.writingModules.EX4_ARTICLE || ''
    });
    setRlSystemPromptCore(
      cfg.rlSystemPromptCore?.trim() ? cfg.rlSystemPromptCore : defs.rlSystemPrompt
    );
    setRlSummaryPrompt(cfg.rlSummaryPrompt?.trim() ? cfg.rlSummaryPrompt : defs.rlSummaryPrompt);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [cfg, defs, pList, pTasks, exts] = await Promise.all([
          fetchCoTeacherAdminConfig(),
          fetchAdminAllPromptDefaults(),
          fetchAdminCoTeacherPresets(),
          fetchAdminPlatformTasks(),
          fetchCoTeacherExtractsAdmin()
        ]);
        if (cancelled) return;
        setPromptDefaults(defs);
        setPresets(pList);
        setPlatformTasks(pTasks);
        setExtracts(exts);

        setIsEnabled(cfg.isEnabled);
        setEnableWriting(cfg.enableWriting);
        setEnableReading(cfg.enableReading);
        setEnableListening(cfg.enableListening);
        setAllowSelfSetup(cfg.allowStudentSelfSetup);
        setUsePromptCache(cfg.usePromptCache);
        setSubjectLabel(cfg.subjectLabel);

        syncPromptFieldsFromConfig(cfg, defs);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load Co-Teacher admin settings.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const moduleOverridesPayload: Partial<Record<CoTeacherExerciseType, string>> = {};
      for (const mod of WRITING_MODULE_LABELS) {
        const normalized = normalizePromptForSave(
          writingModules[mod.key],
          promptDefaults?.writingModules[mod.key]
        );
        if (normalized) {
          moduleOverridesPayload[mod.key] = normalized;
        }
      }

      const updated = await updateCoTeacherAdminConfig({
        isEnabled,
        enableWriting,
        enableReading,
        enableListening,
        allowStudentSelfSetup: allowSelfSetup,
        defaultDailyMessageLimit: null,
        rlMaxMessagesPerQuestion: null,
        rlMaxMessagesPerDay: null,
        rlProviderOverride: null,
        rlModelOverride: null,
        rlSystemPromptCore: normalizePromptForSave(
          rlSystemPromptCore,
          promptDefaults?.rlSystemPrompt
        ),
        rlSummaryPrompt: normalizePromptForSave(
          rlSummaryPrompt,
          promptDefaults?.rlSummaryPrompt
        ),
        usePromptCache,
        sendLeaveNoticeToTelegram: false,
        subjectLabel: subjectLabel.trim() || undefined,
        ocrProviderOverride: null,
        ocrModelOverride: null,
        systemPromptCore: normalizePromptForSave(systemPromptCore, promptDefaults?.writingCore),
        transcriptionPrompt: normalizePromptForSave(
          transcriptionPrompt,
          promptDefaults?.writingTranscription
        ),
        audioTranscriptionPrompt: null,
        closingPromptTemplate: normalizePromptForSave(
          closingPromptTemplate,
          promptDefaults?.writingClosing
        ),
        writingModuleOverrides:
          Object.keys(moduleOverridesPayload).length > 0 ? moduleOverridesPayload : null
      });
      if (promptDefaults) {
        syncPromptFieldsFromConfig(updated, promptDefaults);
      }
      setMessage('Co-Teacher settings saved successfully.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const openEditPreset = (p: CoTeacherPresetAdminView) => {
    setEditingPreset({
      id: p.id,
      slug: p.slug,
      subject: p.subject,
      skill: p.skill || '',
      label: p.label,
      description: p.description || '',
      marks: p.marks !== null ? String(p.marks) : '',
      wordsRange: p.wordsRange || '',
      inputMode: p.inputMode,
      forbidDescribingImage: p.forbidDescribingImage,
      enableHandwritingOcr: p.enableHandwritingOcr,
      defaultRubric: p.defaultRubric || '',
      defaultIntroLine: p.defaultIntroLine || '',
      defaultWordTarget: p.defaultWordTarget || '',
      defaultBulletsText: p.defaultBullets.join('\n'),
      systemPromptOverride: p.systemPromptOverride || '',
      openingPromptOverride: p.openingPromptOverride || '',
      closingPromptOverride: p.closingPromptOverride || '',
      ocrPromptOverride: p.ocrPromptOverride || '',
      isActive: p.isActive,
      sortOrder: String(p.sortOrder)
    });
  };

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPreset) return;
    setSavingPreset(true);
    setError(null);
    setMessage(null);
    try {
      const payload = {
        slug: editingPreset.slug.trim().toLowerCase(),
        subject: editingPreset.subject.trim() || 'Oxford AQA IGCSE ESL',
        skill: editingPreset.skill || null,
        label: editingPreset.label.trim(),
        description: editingPreset.description.trim() || null,
        marks: editingPreset.marks.trim() ? Number.parseInt(editingPreset.marks, 10) : null,
        wordsRange: editingPreset.wordsRange.trim() || null,
        inputMode: editingPreset.inputMode,
        forbidDescribingImage: editingPreset.forbidDescribingImage,
        enableHandwritingOcr: editingPreset.enableHandwritingOcr,
        defaultRubric: editingPreset.defaultRubric.trim() || null,
        defaultIntroLine: editingPreset.defaultIntroLine.trim() || null,
        defaultWordTarget: editingPreset.defaultWordTarget.trim() || null,
        defaultBullets: editingPreset.defaultBulletsText
          .split('\n')
          .map((x) => x.trim())
          .filter(Boolean),
        providerOverride: null,
        modelOverride: null,
        ocrProviderOverride: null,
        ocrModelOverride: null,
        systemPromptOverride: editingPreset.systemPromptOverride.trim() || null,
        openingPromptOverride: editingPreset.openingPromptOverride.trim() || null,
        closingPromptOverride: editingPreset.closingPromptOverride.trim() || null,
        ocrPromptOverride: editingPreset.ocrPromptOverride.trim() || null,
        isActive: editingPreset.isActive,
        sortOrder: Number.parseInt(editingPreset.sortOrder, 10) || 10
      };

      if (editingPreset.id) {
        const updated = await updateCoTeacherPresetAdmin(editingPreset.id, payload);
        setPresets((prev) =>
          prev
            .map((p) => (p.id === updated.id ? updated : p))
            .sort((a, b) => a.sortOrder - b.sortOrder)
        );
        setMessage(`Preset "${updated.label}" updated.`);
      } else {
        const created = await createCoTeacherPresetAdmin(payload);
        setPresets((prev) => [...prev, created].sort((a, b) => a.sortOrder - b.sortOrder));
        setMessage(`Preset "${created.label}" created and added to the dropdown.`);
      }
      setEditingPreset(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save preset.');
    } finally {
      setSavingPreset(false);
    }
  };

  const handleCopyTaskLink = (shareCode: string) => {
    const url = `${window.location.origin}/co-teacher/t/${shareCode}`;
    navigator.clipboard.writeText(url).catch(() => undefined);
    setCopiedShareCode(shareCode);
    setTimeout(() => setCopiedShareCode(null), 2500);
  };

  const handlePreviewPlatformTask = async (taskId: string) => {
    setPreviewingTaskId(taskId);
    setError(null);
    try {
      const session = await startCoTeacherSessionApi({ taskId, isPreview: true });
      router.push(`/co-teacher/session/${session.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start preview session.');
      setPreviewingTaskId(null);
    }
  };

  const handleAddExtract = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingExtract(true);
    setError(null);
    try {
      const topics = extTopics
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const created = await createCoTeacherExtractAdmin({
        externalKey: extKey.trim(),
        source: extSource.trim(),
        topics,
        text: extText.trim(),
        isActive: true
      });
      setExtracts((prev) => [created, ...prev]);
      setExtKey('');
      setExtSource('');
      setExtTopics('');
      setExtText('');
      setMessage('Past-paper extract added.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add extract.');
    } finally {
      setAddingExtract(false);
    }
  };

  const handleToggleExtract = async (ext: CoTeacherExtractView) => {
    setTogglingExtractId(ext.id);
    setError(null);
    setMessage(null);
    try {
      const nextActive = !ext.isActive;
      const res = await adminFetch<{ success?: boolean; data?: CoTeacherExtractView }>(
        `/api/co-teacher/admin/past-paper-extracts/${encodeURIComponent(ext.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive: nextActive })
        }
      );
      const updated = res?.data ?? { ...ext, isActive: nextActive };
      setExtracts((prev) => prev.map((x) => (x.id === ext.id ? updated : x)));
      setMessage(
        `Past-paper extract "${ext.source}" is now ${updated.isActive ? 'Active' : 'Hidden'}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle extract visibility.');
    } finally {
      setTogglingExtractId(null);
    }
  };

  const executeConfirmAction = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (confirmState.kind === 'delete-preset') {
        await deleteCoTeacherPresetAdmin(confirmState.id);
        setPresets((prev) => prev.filter((p) => p.id !== confirmState.id));
        setMessage(`Preset "${confirmState.label}" deleted.`);
      } else if (confirmState.kind === 'delete-extract') {
        await deleteCoTeacherExtractAdmin(confirmState.id);
        setExtracts((prev) => prev.filter((x) => x.id !== confirmState.id));
        setMessage('Past-paper extract deleted.');
      } else if (confirmState.kind === 'archive-task') {
        await deleteAdminPlatformTaskApi(confirmState.task.id);
        setPlatformTasks((prev) => prev.filter((t) => t.id !== confirmState.task.id));
        setMessage(`Archived platform task "${confirmState.task.title}".`);
      } else if (confirmState.kind === 'reset-all-prompts') {
        const updated = await updateCoTeacherAdminConfig({
          systemPromptCore: null,
          transcriptionPrompt: null,
          audioTranscriptionPrompt: null,
          closingPromptTemplate: null,
          writingModuleOverrides: null,
          rlSystemPromptCore: null,
          rlSummaryPrompt: null,
          ocrProviderOverride: null,
          ocrModelOverride: null,
          rlProviderOverride: null,
          rlModelOverride: null
        });
        if (promptDefaults) {
          syncPromptFieldsFromConfig(updated, promptDefaults);
        }
        setMessage('All prompts have been reset to their built-in defaults.');
      }
      setConfirmState(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setConfirmBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2.5 rounded-2xl border border-zinc-200 bg-white p-6 text-sm text-zinc-600">
        <Loader2 className="h-4 w-4 animate-spin text-zinc-700" />
        Loading Co-Teacher Admin Studio...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-zinc-950">
          <Sparkles className="h-6 w-6 text-zinc-700" />
          EdumenAI Co-Teacher Control Center
        </h1>
        <p className="mt-1 text-sm text-zinc-600">
          Manage the Writing Bank (presets, official platform tasks, and past-paper extracts), the
          Reading &amp; Listening question bank, coaching prompts, and skill visibility.
        </p>
      </div>

      {/* 4 Consolidated Top-Level Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-zinc-200 pb-2">
        {[
          { id: 'writing-bank' as const, label: 'Writing Bank', icon: Layers },
          { id: 'rl-bank' as const, label: 'Reading & Listening Bank', icon: BookOpen },
          { id: 'prompts' as const, label: 'Prompt Manager', icon: ScanText },
          { id: 'general' as const, label: 'General & Visibility', icon: Settings }
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                tab === t.id
                  ? 'bg-brand-navy text-white'
                  : 'text-zinc-600 hover:bg-zinc-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {error}
        </div>
      )}

      {/* TAB 1: WRITING BANK */}
      {tab === 'writing-bank' && (
        <div className="space-y-5">
          {/* Sub-navigation pills */}
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'presets', label: `Writing Presets (${presets.length})` },
                { id: 'tasks', label: `Platform Practice Tasks (${platformTasks.length})` },
                { id: 'extracts', label: `Past-Paper Extracts (${extracts.length})` }
              ] as const
            ).map((sub) => (
              <button
                key={sub.id}
                type="button"
                onClick={() => setWritingSubTab(sub.id)}
                className={`rounded-full px-4 py-1.5 text-xs font-bold transition ${
                  writingSubTab === sub.id
                    ? 'bg-zinc-200 text-zinc-950 ring-1 ring-zinc-300'
                    : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50'
                }`}
              >
                {sub.label}
              </button>
            ))}
          </div>

          {/* SUB-TAB 1A: WRITING PRESETS */}
          {writingSubTab === 'presets' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-zinc-600">
                  Every active preset below appears automatically in the Student &amp; Teacher
                  dropdown.
                </p>
                <button
                  type="button"
                  onClick={() => setEditingPreset({ ...EMPTY_PRESET_FORM })}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-navy px-4 py-2 text-xs font-semibold text-white hover:bg-brand-navyHover"
                >
                  <Plus className="h-4 w-4" /> Add New Preset / Skill
                </button>
              </div>

              {editingPreset && (
                <form
                  onSubmit={handleSavePreset}
                  className="space-y-4 rounded-2xl border-2 border-zinc-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-zinc-950">
                      {editingPreset.id
                        ? `Edit Preset: ${editingPreset.label}`
                        : 'Create New Dynamic Preset'}
                    </h2>
                    <button
                      type="button"
                      onClick={() => setEditingPreset(null)}
                      className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">
                        Dropdown Label *
                      </label>
                      <input
                        required
                        value={editingPreset.label}
                        onChange={(e) =>
                          setEditingPreset({ ...editingPreset, label: e.target.value })
                        }
                        placeholder="e.g. Exercise 4 - Article"
                        className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">
                        Slug (unique ID) *
                      </label>
                      <input
                        required
                        value={editingPreset.slug}
                        onChange={(e) =>
                          setEditingPreset({ ...editingPreset, slug: e.target.value })
                        }
                        placeholder="e.g. ex4-article"
                        className="w-full rounded-xl border border-zinc-200 px-3 py-2 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">Subject *</label>
                      <input
                        required
                        value={editingPreset.subject}
                        onChange={(e) =>
                          setEditingPreset({ ...editingPreset, subject: e.target.value })
                        }
                        placeholder="Oxford AQA IGCSE ESL"
                        className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">
                        Skill Group
                      </label>
                      <select
                        value={editingPreset.skill}
                        onChange={(e) =>
                          setEditingPreset({
                            ...editingPreset,
                            skill: e.target.value as PresetFormState['skill']
                          })
                        }
                        className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs"
                      >
                        <option value="">General / Other Subject</option>
                        <option value="WRITING">WRITING</option>
                        <option value="READING">READING</option>
                        <option value="LISTENING">LISTENING</option>
                        <option value="SPEAKING">SPEAKING</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">
                        Input Mode
                      </label>
                      <select
                        value={editingPreset.inputMode}
                        onChange={(e) =>
                          setEditingPreset({
                            ...editingPreset,
                            inputMode: e.target.value as CoTeacherInputMode
                          })
                        }
                        className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs"
                      >
                        <option value="TEXT_AND_BULLETS">
                          Text + Bullets + Screenshot (Writing Ex2–Ex4)
                        </option>
                        <option value="PHOTO_STIMULUS">Photo Stimulus (Writing Ex1)</option>
                        {editingPreset.inputMode === 'OPEN_STUDY' && (
                          <option value="OPEN_STUDY">Open Study (Legacy — Hidden)</option>
                        )}
                        {editingPreset.inputMode === 'AUDIO_LISTENING' && (
                          <option value="AUDIO_LISTENING">Audio Listening (Legacy — Hidden)</option>
                        )}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">
                        Marks (optional)
                      </label>
                      <input
                        type="number"
                        value={editingPreset.marks}
                        onChange={(e) =>
                          setEditingPreset({ ...editingPreset, marks: e.target.value })
                        }
                        placeholder="e.g. 23"
                        className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">
                        Sort Order
                      </label>
                      <input
                        type="number"
                        value={editingPreset.sortOrder}
                        onChange={(e) =>
                          setEditingPreset({ ...editingPreset, sortOrder: e.target.value })
                        }
                        className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-4">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-700">
                      <input
                        type="checkbox"
                        checked={editingPreset.isActive}
                        onChange={(e) =>
                          setEditingPreset({ ...editingPreset, isActive: e.target.checked })
                        }
                      />
                      Active (visible in dropdown)
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-700">
                      <input
                        type="checkbox"
                        checked={editingPreset.enableHandwritingOcr}
                        onChange={(e) =>
                          setEditingPreset({
                            ...editingPreset,
                            enableHandwritingOcr: e.target.checked
                          })
                        }
                      />
                      Enable Handwriting OCR Upload
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-700">
                      <input
                        type="checkbox"
                        checked={editingPreset.forbidDescribingImage}
                        onChange={(e) =>
                          setEditingPreset({
                            ...editingPreset,
                            forbidDescribingImage: e.target.checked
                          })
                        }
                      />
                      Forbid AI from describing photo (Ex1 rule)
                    </label>
                  </div>

                  {/* Per-Preset Prompts */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">
                        System Prompt Override (leave blank to use built-in modular Writing
                        protocol)
                      </label>
                      <textarea
                        rows={4}
                        value={editingPreset.systemPromptOverride}
                        onChange={(e) =>
                          setEditingPreset({
                            ...editingPreset,
                            systemPromptOverride: e.target.value
                          })
                        }
                        placeholder="Custom coaching rules for this preset..."
                        className="w-full rounded-xl border border-zinc-200 px-3 py-2 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">
                        OCR Prompt Override (optional)
                      </label>
                      <textarea
                        rows={4}
                        value={editingPreset.ocrPromptOverride}
                        onChange={(e) =>
                          setEditingPreset({
                            ...editingPreset,
                            ocrPromptOverride: e.target.value
                          })
                        }
                        placeholder="Leave blank to use global verbatim OCR prompt..."
                        className="w-full rounded-xl border border-zinc-200 px-3 py-2 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">
                        Opening Prompt Override (optional)
                      </label>
                      <textarea
                        rows={3}
                        value={editingPreset.openingPromptOverride}
                        onChange={(e) =>
                          setEditingPreset({
                            ...editingPreset,
                            openingPromptOverride: e.target.value
                          })
                        }
                        placeholder="Optional first-turn instruction sent when opening a session..."
                        className="w-full rounded-xl border border-zinc-200 px-3 py-2 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">
                        Closing Prompt Override (optional)
                      </label>
                      <textarea
                        rows={3}
                        value={editingPreset.closingPromptOverride}
                        onChange={(e) =>
                          setEditingPreset({
                            ...editingPreset,
                            closingPromptOverride: e.target.value
                          })
                        }
                        placeholder="Optional end-of-session summary & ===TEACHER=== prompt..."
                        className="w-full rounded-xl border border-zinc-200 px-3 py-2 font-mono text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={savingPreset}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-brand-navy px-4 py-2 text-xs font-semibold text-white hover:bg-brand-navyHover disabled:opacity-50"
                    >
                      {savingPreset ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      Save Preset
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingPreset(null)}
                      className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              <div className="divide-y divide-zinc-100 rounded-2xl border border-zinc-200 bg-white">
                {presets.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-4"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-zinc-950">{p.label}</span>
                        <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-bold text-zinc-900">
                          {p.skill || 'GENERAL'} · {p.inputMode}
                        </span>
                        {!p.isActive && (
                          <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-[10px] font-bold text-zinc-600">
                            Hidden
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-500">
                        {p.subject} · slug: <code>{p.slug}</code> · order: {p.sortOrder}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditPreset(p)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                      >
                        <Edit3 className="h-3.5 w-3.5" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({ kind: 'delete-preset', id: p.id, label: p.label })
                        }
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                        title="Delete preset"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SUB-TAB 1B: PLATFORM PRACTICE TASKS */}
          {writingSubTab === 'tasks' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-zinc-600">
                  Official writing tasks published here appear to all students under{' '}
                  <strong>Platform Writing Practice</strong> with an{' '}
                  <strong>EdumenAI Official</strong> badge.
                </p>
                <button
                  type="button"
                  onClick={() => setShowPlatformBuilder((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-navy px-4 py-2 text-xs font-semibold text-white hover:bg-brand-navyHover"
                >
                  <Plus className="h-4 w-4" />
                  {showPlatformBuilder ? 'Close Task Builder' : 'Publish Platform Task'}
                </button>
              </div>

              {showPlatformBuilder && (
                <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs sm:p-6">
                  <h2 className="mb-4 text-base font-bold text-zinc-950">
                    Create Official Platform Writing Task
                  </h2>
                  <CoTeacherTaskBuilderForm
                    mode="admin"
                    onTaskCreated={(created, action) => {
                      setPlatformTasks((prev) => [created, ...prev]);
                      setShowPlatformBuilder(false);
                      if (action === 'preview') {
                        void handlePreviewPlatformTask(created.id);
                      } else {
                        setMessage(`Published official platform task "${created.title}".`);
                      }
                    }}
                  />
                </div>
              )}

              {platformTasks.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-8 text-center text-sm text-zinc-500">
                  No official platform writing tasks published yet. Click{' '}
                  <strong>Publish Platform Task</strong> above to add one for all students.
                </div>
              ) : (
                <div className="space-y-3">
                  {platformTasks.map((task) => (
                    <div
                      key={task.id}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-bold text-zinc-900">
                            {task.exerciseLabel}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                            <ShieldCheck className="h-3 w-3" />
                            EdumenAI Official
                          </span>
                          <span className="text-xs text-zinc-400">
                            {task.sessionCount ?? 0} sessions
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-zinc-950">{task.title}</h3>
                        <p className="font-mono text-xs text-zinc-500">
                          /co-teacher/t/{task.shareCode}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopyTaskLink(task.shareCode)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                        >
                          {copiedShareCode === task.shareCode ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-600" /> Copied!
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" /> Copy Link
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={previewingTaskId === task.id}
                          onClick={() => void handlePreviewPlatformTask(task.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-100 px-3 py-2 text-xs font-semibold text-zinc-900 hover:bg-zinc-200 disabled:opacity-50"
                        >
                          {previewingTaskId === task.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Play className="h-3.5 w-3.5" />
                          )}
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmState({ kind: 'archive-task', task })}
                          className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50"
                          title="Archive platform task"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Archive
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* SUB-TAB 1C: PAST-PAPER EXTRACTS */}
          {writingSubTab === 'extracts' && (
            <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs sm:p-6">
              <div className="flex items-start gap-3 rounded-xl border border-zinc-200 bg-zinc-100/70 p-3.5 text-xs text-zinc-950">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-zinc-700" />
                <p>
                  Extracts from real Oxford AQA papers ground Ex2–Ex4 examples by topic and
                  keyword overlap so EdumenAI Co-Teacher cites authentic material and never
                  fabricates past papers.
                </p>
              </div>

              <form
                onSubmit={handleAddExtract}
                className="grid gap-3 rounded-xl bg-zinc-50 p-4 sm:grid-cols-3"
              >
                <input
                  required
                  type="text"
                  value={extKey}
                  onChange={(e) => setExtKey(e.target.value)}
                  placeholder="Key (e.g. jun2020_l_q4)"
                  className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs"
                />
                <input
                  required
                  type="text"
                  value={extSource}
                  onChange={(e) => setExtSource(e.target.value)}
                  placeholder="Source (e.g. June 2020 Listening)"
                  className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs"
                />
                <input
                  required
                  type="text"
                  value={extTopics}
                  onChange={(e) => setExtTopics(e.target.value)}
                  placeholder="Topics (comma-separated)"
                  className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs"
                />
                <textarea
                  required
                  rows={2}
                  value={extText}
                  onChange={(e) => setExtText(e.target.value)}
                  placeholder="Real past-paper extract text..."
                  className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs sm:col-span-3"
                />
                <div className="sm:col-span-3">
                  <button
                    type="submit"
                    disabled={addingExtract}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-brand-navy px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-navyHover disabled:opacity-50"
                  >
                    {addingExtract ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    Add Extract
                  </button>
                </div>
              </form>

              {extracts.length === 0 ? (
                <p className="rounded-xl border border-dashed border-zinc-200 bg-zinc-50 p-6 text-center text-xs text-zinc-500">
                  No past-paper extracts stored yet. Add one above to ground Writing Ex2–Ex4
                  coaching examples.
                </p>
              ) : (
                <div className="divide-y divide-zinc-100">
                  {extracts.map((ext) => (
                    <div key={ext.id} className="flex items-start justify-between gap-3 py-3">
                      <div>
                        <p className="text-xs font-bold text-zinc-900">
                          {ext.source}{' '}
                          <span className="font-mono font-normal text-zinc-400">
                            ({ext.externalKey})
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs text-zinc-600">{ext.text}</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {ext.topics.map((tp) => (
                            <span
                              key={tp}
                              className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-800"
                            >
                              {tp}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={togglingExtractId === ext.id}
                          onClick={() => void handleToggleExtract(ext)}
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition disabled:opacity-50 ${
                            ext.isActive
                              ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                              : 'bg-zinc-200 text-zinc-600 hover:bg-zinc-300'
                          }`}
                          title="Toggle extract visibility in Co-Teacher prompts"
                        >
                          {ext.isActive ? (
                            <Eye className="h-3 w-3" />
                          ) : (
                            <EyeOff className="h-3 w-3" />
                          )}
                          {ext.isActive ? 'Active' : 'Hidden'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmState({
                              kind: 'delete-extract',
                              id: ext.id,
                              source: ext.source
                            })
                          }
                          className="rounded-lg p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                          title="Delete extract"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: READING & LISTENING BANK */}
      {tab === 'rl-bank' && <AdminCoTeacherRLBankPanel />}

      {/* TAB 3: PROMPT MANAGER */}
      {tab === 'prompts' && (
        <form
          onSubmit={handleSaveConfig}
          className="space-y-6 rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 pb-4">
            <div>
              <h2 className="text-base font-extrabold text-zinc-950">Prompt Manager</h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                Built-in defaults are preloaded below. Saving an unchanged or blank field keeps the
                code-backed default active automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConfirmState({ kind: 'reset-all-prompts' })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset All to Built-in Defaults
            </button>
          </div>

          {/* Section A: Writing Prompts */}
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-zinc-950">
                Section A: Writing Prompts
              </h3>
            </div>

            {(
              [
                {
                  id: 'writing-core',
                  label: 'Core Coaching Protocol',
                  value: systemPromptCore,
                  defaultValue: promptDefaults?.writingCore,
                  setter: setSystemPromptCore,
                  rows: 8
                },
                {
                  id: 'writing-ocr',
                  label: 'Handwriting OCR Prompt',
                  value: transcriptionPrompt,
                  defaultValue: promptDefaults?.writingTranscription,
                  setter: setTranscriptionPrompt,
                  rows: 5
                },
                {
                  id: 'writing-closing',
                  label: 'Closing Summary & Teacher Report Prompt',
                  value: closingPromptTemplate,
                  defaultValue: promptDefaults?.writingClosing,
                  setter: setClosingPromptTemplate,
                  rows: 6
                }
              ] as const
            ).map((field) => {
              const isCustom = isCustomPromptValue(field.value, field.defaultValue);
              return (
                <div key={field.id} className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <label htmlFor={field.id} className="text-xs font-bold text-zinc-800">
                        {field.label}
                      </label>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          isCustom
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {isCustom ? 'Custom Override' : 'Built-in Default'}
                      </span>
                    </div>
                    {isCustom && field.defaultValue && (
                      <button
                        type="button"
                        onClick={() => field.setter(field.defaultValue!)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50"
                      >
                        <RotateCcw className="h-3 w-3" /> Reset to Default
                      </button>
                    )}
                  </div>
                  <textarea
                    id={field.id}
                    rows={field.rows}
                    value={field.value}
                    onChange={(e) => field.setter(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50/40 px-3.5 py-2.5 font-mono text-xs leading-relaxed focus:border-brand-gold focus:bg-white focus:outline-none"
                  />
                </div>
              );
            })}

            {/* Collapsible Editable Accordion for 5 Modular Exercise Files */}
            {promptDefaults && (() => {
              const customModuleCount = WRITING_MODULE_LABELS.filter((mod) =>
                isCustomPromptValue(writingModules[mod.key], promptDefaults.writingModules[mod.key])
              ).length;
              return (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50/70">
                  <button
                    type="button"
                    onClick={() => setModulesOpen((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-xs font-bold text-zinc-800 hover:bg-zinc-100/70"
                  >
                    <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
                      <FileCode2 className="h-4 w-4 text-zinc-700" />
                      <span>Exercise Protocol Modules (5 Modules — Editable)</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          customModuleCount > 0
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {customModuleCount > 0
                          ? `${customModuleCount} Custom`
                          : 'All Built-in Defaults'}
                      </span>
                    </span>
                    {modulesOpen ? (
                      <ChevronDown className="h-4 w-4 text-zinc-500" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-zinc-500" />
                    )}
                  </button>
                  {modulesOpen && (
                    <div className="space-y-4 border-t border-zinc-200 p-4">
                      <p className="text-xs text-zinc-500">
                        These per-exercise rules are automatically appended to the Core Coaching
                        Protocol depending on the student&apos;s selected Writing exercise. Edit any
                        module below and click Save Changes, or reset to its built-in default.
                      </p>
                      {WRITING_MODULE_LABELS.map((mod) => {
                        const modValue = writingModules[mod.key];
                        const modDefault = promptDefaults.writingModules[mod.key];
                        const modIsCustom = isCustomPromptValue(modValue, modDefault);
                        return (
                          <div
                            key={mod.key}
                            className="space-y-1.5 rounded-xl border border-zinc-200 bg-white p-3.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <label
                                  htmlFor={`writing-mod-${mod.key}`}
                                  className="text-xs font-bold text-zinc-950"
                                >
                                  {mod.title}
                                </label>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                    modIsCustom
                                      ? 'bg-amber-100 text-amber-900'
                                      : 'bg-emerald-100 text-emerald-800'
                                  }`}
                                >
                                  {modIsCustom ? 'Custom Override' : 'Built-in Default'}
                                </span>
                              </div>
                              {modIsCustom && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setWritingModules((prev) => ({
                                      ...prev,
                                      [mod.key]: modDefault
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50"
                                >
                                  <RotateCcw className="h-3 w-3" /> Reset to Default
                                </button>
                              )}
                            </div>
                            <textarea
                              id={`writing-mod-${mod.key}`}
                              rows={7}
                              value={modValue}
                              onChange={(e) =>
                                setWritingModules((prev) => ({
                                  ...prev,
                                  [mod.key]: e.target.value
                                }))
                              }
                              className="w-full rounded-xl border border-zinc-200 bg-zinc-50/40 px-3 py-2 font-mono text-[11px] leading-relaxed focus:border-brand-gold focus:bg-white focus:outline-none"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Section B: Reading & Listening Prompts */}
          <div className="space-y-5 border-t border-zinc-200 pt-5">
            <div>
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-zinc-950">
                Section B: Reading &amp; Listening Prompts
              </h3>
              <p className="mt-0.5 text-xs text-zinc-500">
                Socratic tutor rules and JSON end-of-session summary prompt for Reading &amp;
                Listening past papers.
              </p>
            </div>

            {(
              [
                {
                  id: 'rl-system',
                  label: 'R&L Socratic System Prompt',
                  value: rlSystemPromptCore,
                  defaultValue: promptDefaults?.rlSystemPrompt,
                  setter: setRlSystemPromptCore,
                  rows: 8
                },
                {
                  id: 'rl-summary',
                  label: 'R&L End-of-Session Summary Prompt',
                  value: rlSummaryPrompt,
                  defaultValue: promptDefaults?.rlSummaryPrompt,
                  setter: setRlSummaryPrompt,
                  rows: 4
                }
              ] as const
            ).map((field) => {
              const isCustom = isCustomPromptValue(field.value, field.defaultValue);
              return (
                <div key={field.id} className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <label htmlFor={field.id} className="text-xs font-bold text-zinc-800">
                        {field.label}
                      </label>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          isCustom
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {isCustom ? 'Custom Override' : 'Built-in Default'}
                      </span>
                    </div>
                    {isCustom && field.defaultValue && (
                      <button
                        type="button"
                        onClick={() => field.setter(field.defaultValue!)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50"
                      >
                        <RotateCcw className="h-3 w-3" /> Reset to Default
                      </button>
                    )}
                  </div>
                  <textarea
                    id={field.id}
                    rows={field.rows}
                    value={field.value}
                    onChange={(e) => field.setter(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50/40 px-3.5 py-2.5 font-mono text-xs leading-relaxed focus:border-brand-gold focus:bg-white focus:outline-none"
                  />
                </div>
              );
            })}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-brand-navy px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-navyHover disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save Prompt Manager
          </button>
        </form>
      )}

      {/* TAB 4: GENERAL & VISIBILITY */}
      {tab === 'general' && (
        <form
          onSubmit={handleSaveConfig}
          className="space-y-5 rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs sm:p-6"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex items-center gap-3 rounded-xl border border-zinc-200 p-3.5 text-sm font-semibold text-zinc-800">
              <input
                type="checkbox"
                checked={isEnabled}
                onChange={(e) => setIsEnabled(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              Enable Co-Teacher Module
            </label>
            <label className="flex items-center gap-3 rounded-xl border border-zinc-200 p-3.5 text-sm font-semibold text-zinc-800">
              <input
                type="checkbox"
                checked={allowSelfSetup}
                onChange={(e) => setAllowSelfSetup(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              Allow Student Self-Setup Mode
            </label>
            <label className="flex items-center gap-3 rounded-xl border border-zinc-200 p-3.5 text-sm font-semibold text-zinc-800 sm:col-span-2">
              <input
                type="checkbox"
                checked={usePromptCache}
                onChange={(e) => setUsePromptCache(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              Enable Prompt Caching (Anthropic / OpenRouter ephemeral cache)
            </label>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-zinc-700">Subject Label</label>
            <input
              type="text"
              value={subjectLabel}
              onChange={(e) => setSubjectLabel(e.target.value)}
              className="w-full rounded-xl border border-zinc-200 px-3.5 py-2 text-sm"
            />
          </div>

          {/* Skill Visibility Toggles & Direct Links */}
          <div className="space-y-3 rounded-xl border border-zinc-200 bg-zinc-50 p-4">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-950">
              Skill Tabs Visibility &amp; Direct Student Links
            </h3>
            <div className="grid gap-3 sm:grid-cols-3">
              {(
                [
                  {
                    key: 'writing',
                    label: 'Show Writing Tab',
                    checked: enableWriting,
                    set: setEnableWriting
                  },
                  {
                    key: 'reading',
                    label: 'Show Reading Tab',
                    checked: enableReading,
                    set: setEnableReading
                  },
                  {
                    key: 'listening',
                    label: 'Show Listening Tab',
                    checked: enableListening,
                    set: setEnableListening
                  }
                ] as const
              ).map((sk) => (
                <div
                  key={sk.key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-white px-3 py-2.5"
                >
                  <label className="flex items-center gap-2 text-xs font-bold text-zinc-800">
                    <input
                      type="checkbox"
                      checked={sk.checked}
                      onChange={(e) => sk.set(e.target.checked)}
                      className="h-4 w-4 rounded"
                    />
                    {sk.label}
                  </label>
                  <button
                    type="button"
                    onClick={async () => {
                      const url = `${window.location.origin}/co-teacher?skill=${sk.key}`;
                      await navigator.clipboard.writeText(url).catch(() => undefined);
                      setCopiedSkillLink(sk.key);
                      setTimeout(() => setCopiedSkillLink(null), 1500);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2 py-1 text-[11px] font-semibold text-zinc-600 hover:bg-zinc-50"
                    title={`Copy direct link to ${sk.key}`}
                  >
                    {copiedSkillLink === sk.key ? (
                      <Check className="h-3 w-3 text-emerald-600" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    Link
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Centralized AI Settings Callout */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-100/70 p-4">
            <div className="flex items-start gap-3">
              <Info className="mt-0.5 h-5 w-5 shrink-0 text-zinc-700" />
              <div className="text-xs text-zinc-950">
                <p className="font-bold">Centralized AI Model Routing</p>
                <p className="mt-0.5 text-zinc-700">
                  All Co-Teacher coaching (<code className="rounded bg-white/80 px-1 py-0.5">co_teacher</code>)
                  and handwriting OCR (<code className="rounded bg-white/80 px-1 py-0.5">vision</code>)
                  models are managed centrally in <strong>AI Settings</strong> so billing &amp;
                  usage metrics remain unified.
                </p>
              </div>
            </div>
            <Link
              href="/admin/settings/ai"
              className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-zinc-950 shadow-xs ring-1 ring-zinc-200 hover:bg-zinc-100"
            >
              Open AI Settings <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-brand-navy px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-navyHover disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save General Settings
          </button>
        </form>
      )}

      <CoTeacherConfirmModal
        open={confirmState !== null}
        title={
          confirmState?.kind === 'delete-preset'
            ? `Delete preset "${confirmState.label}"?`
            : confirmState?.kind === 'delete-extract'
              ? 'Delete past-paper extract?'
              : confirmState?.kind === 'archive-task'
                ? 'Archive platform writing task?'
                : confirmState?.kind === 'reset-all-prompts'
                  ? 'Reset all prompts to built-in defaults?'
                  : ''
        }
        description={
          confirmState?.kind === 'delete-preset' ? (
            <span>
              Remove <strong>{confirmState.label}</strong> from the Student &amp; Teacher dropdown?
            </span>
          ) : confirmState?.kind === 'delete-extract' ? (
            <span>
              Delete extract from <strong>{confirmState.source}</strong>?
            </span>
          ) : confirmState?.kind === 'archive-task' ? (
            <span>
              Archive <strong>{confirmState.task.title}</strong>? It will no longer appear under
              Platform Writing Practice, while existing student sessions remain preserved.
            </span>
          ) : (
            'This clears all custom prompt overrides for Writing and Reading & Listening and restores the code-backed built-in defaults.'
          )
        }
        confirmLabel={
          confirmState?.kind === 'delete-preset'
            ? 'Delete Preset'
            : confirmState?.kind === 'delete-extract'
              ? 'Delete Extract'
              : confirmState?.kind === 'archive-task'
                ? 'Archive Task'
                : 'Reset All Prompts'
        }
        tone={confirmState?.kind === 'reset-all-prompts' ? 'amber' : 'danger'}
        busy={confirmBusy}
        onCancel={() => {
          if (!confirmBusy) setConfirmState(null);
        }}
        onConfirm={() => {
          void executeConfirmAction();
        }}
      />
    </div>
  );
}
