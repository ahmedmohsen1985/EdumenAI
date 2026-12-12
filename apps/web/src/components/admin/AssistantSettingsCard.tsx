'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type {
  AiProviderId,
  AssistantAdminConfig,
  AssistantKnowledgeCategory,
  AssistantKnowledgeEntry,
  AssistantProfileAdmin,
  ExerciseSkill
} from '@edumenai/shared';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Edit3,
  Loader2,
  MessageSquare,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  Zap
} from 'lucide-react';
import { searchAdminAiModels } from '../../lib/admin-settings-api';
import {
  createAssistantProfileAdmin,
  createProfileKnowledgeEntry,
  deleteAssistantProfileAdmin,
  deleteProfileKnowledgeEntry,
  fetchAssistantAdminConfig,
  fetchAssistantProfilesAdmin,
  fetchProfileKnowledgeEntries,
  saveAssistantAdminConfig,
  updateAssistantProfileAdmin,
  updateProfileKnowledgeEntry
} from '../../lib/assistant-api';
import { ModelSearchCombobox, type ModelSearchCapability } from '../ai/ModelSearchCombobox';

interface ProfileFormState {
  slug: string;
  name: string;
  skill: ExerciseSkill | '';
  title: string;
  subtitle: string;
  scopeNotice: string;
  welcomeMessage: string;
  systemPrompt: string;
  quickQuestionsText: string;
  providerOverride: AiProviderId | '';
  modelOverride: string;
  isEnabled: boolean;
  isDefault: boolean;
  sortOrder: string;
}

const MODEL_PRESETS_BY_PROVIDER: Record<AiProviderId, string[]> = {
  google: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  openai: ['gpt-4o', 'gpt-4o-mini'],
  anthropic: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-20250219'],
  openrouter: [
    'anthropic/claude-sonnet-4.6',
    'anthropic/claude-sonnet-4',
    'google/gemini-2.5-flash',
    'google/gemini-2.5-pro',
    'openai/gpt-4o'
  ]
};

interface KnowledgeFormState {
  category: AssistantKnowledgeCategory;
  code: string;
  title: string;
  keywordsText: string;
  content: string;
  isEnabled: boolean;
  sortOrder: string;
}

const EMPTY_KNOWLEDGE_FORM: KnowledgeFormState = {
  category: 'custom',
  code: '',
  title: '',
  keywordsText: '',
  content: '',
  isEnabled: true,
  sortOrder: '100'
};

const KB_CATEGORY_LABELS: Record<AssistantKnowledgeCategory, string> = {
  reading_session: 'Reading Session',
  listening_session: 'Listening Session',
  inference_bank: 'Inference Bank',
  writing_grammar: 'Grammar & Rules',
  writing_technique: 'Techniques & Structure',
  writing_exam_bank: 'Themes & Mark Scheme',
  writing_vocab: 'Vocab & Calibration',
  custom: 'Custom'
};

function getCategoriesForProfile(
  profile: AssistantProfileAdmin | undefined,
  entries: AssistantKnowledgeEntry[]
): AssistantKnowledgeCategory[] {
  let base: AssistantKnowledgeCategory[];
  if (profile?.skill === 'WRITING' || profile?.slug === 'writing') {
    base = [
      'writing_grammar',
      'writing_technique',
      'writing_exam_bank',
      'writing_vocab',
      'custom'
    ];
  } else if (
    profile?.skill === 'READING' ||
    profile?.skill === 'LISTENING' ||
    profile?.slug === 'reading-listening'
  ) {
    base = ['reading_session', 'listening_session', 'inference_bank', 'custom'];
  } else {
    base = ['custom'];
  }

  const extra = entries
    .map((e) => e.category)
    .filter((c, idx, arr) => !base.includes(c) && arr.indexOf(c) === idx);
  return [...base, ...extra];
}

const EMPTY_NEW_FORM: ProfileFormState = {
  slug: '',
  name: '',
  skill: '',
  title: '',
  subtitle: '',
  scopeNotice: '',
  welcomeMessage: '',
  systemPrompt: '',
  quickQuestionsText: '',
  providerOverride: '',
  modelOverride: '',
  isEnabled: true,
  isDefault: false,
  sortOrder: '10'
};

function profileToForm(profile: AssistantProfileAdmin): ProfileFormState {
  return {
    slug: profile.slug,
    name: profile.name,
    skill: profile.skill ?? '',
    title: profile.title,
    subtitle: profile.subtitle,
    scopeNotice: profile.scopeNotice,
    welcomeMessage: profile.welcomeMessage,
    systemPrompt: profile.systemPrompt,
    quickQuestionsText: profile.quickQuestions.join('\n'),
    providerOverride: profile.providerOverride ?? '',
    modelOverride: profile.modelOverride ?? '',
    isEnabled: profile.isEnabled,
    isDefault: profile.isDefault,
    sortOrder: String(profile.sortOrder)
  };
}

function slugifyName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function AssistantSettingsCard(): React.ReactElement {
  const [globalConfig, setGlobalConfig] = useState<AssistantAdminConfig | null>(null);
  const [profiles, setProfiles] = useState<AssistantProfileAdmin[]>([]);
  const [selectedId, setSelectedId] = useState<string | 'NEW'>('NEW');
  const [form, setForm] = useState<ProfileFormState>(EMPTY_NEW_FORM);
  const [slugTouched, setSlugTouched] = useState<boolean>(false);

  const [globalEnabled, setGlobalEnabled] = useState<boolean>(true);
  const [maxHistoryMessages, setMaxHistoryMessages] = useState<string>('16');

  const [loading, setLoading] = useState<boolean>(true);
  const [savingGlobal, setSavingGlobal] = useState<boolean>(false);
  const [savingProfile, setSavingProfile] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Knowledge Base state per selected profile
  const [kbExpanded, setKbExpanded] = useState<boolean>(false);
  const [kbLoading, setKbLoading] = useState<boolean>(false);
  const [kbEntries, setKbEntries] = useState<AssistantKnowledgeEntry[]>([]);
  const [kbSearch, setKbSearch] = useState<string>('');
  const [kbCategoryFilter, setKbCategoryFilter] = useState<'all' | AssistantKnowledgeCategory>('all');
  const [kbEditingId, setKbEditingId] = useState<string | 'NEW' | null>(null);
  const [kbForm, setKbForm] = useState<KnowledgeFormState>(EMPTY_KNOWLEDGE_FORM);
  const [kbSaving, setKbSaving] = useState<boolean>(false);
  const [kbDeletingId, setKbDeletingId] = useState<string | null>(null);
  const [kbError, setKbError] = useState<string | null>(null);
  const [kbSuccess, setKbSuccess] = useState<string | null>(null);

  const fetchAdminCatalog = useCallback(
    (params: { query: string; capability: ModelSearchCapability; refresh: boolean }) =>
      searchAdminAiModels(params),
    []
  );

  useEffect(() => {
    let active = true;
    Promise.all([fetchAssistantAdminConfig(), fetchAssistantProfilesAdmin()])
      .then(([cfg, list]) => {
        if (!active) return;
        setGlobalConfig(cfg);
        setGlobalEnabled(cfg.isEnabled);
        setMaxHistoryMessages(String(cfg.maxHistoryMessages));
        setProfiles(list);
        if (list.length > 0) {
          const initial = list.find((p) => p.isDefault) ?? list[0];
          setSelectedId(initial.id);
          setForm(profileToForm(initial));
          setSlugTouched(true);
        } else {
          setSelectedId('NEW');
          setForm(EMPTY_NEW_FORM);
          setSlugTouched(false);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load Ask EdumenAI settings.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (selectedId === 'NEW' || !kbExpanded) {
      return;
    }
    let active = true;
    setKbLoading(true);
    setKbError(null);
    fetchProfileKnowledgeEntries(selectedId)
      .then((items) => {
        if (active) setKbEntries(items);
      })
      .catch((err) => {
        if (active) {
          setKbError(err instanceof Error ? err.message : 'Failed to load Knowledge Base entries.');
        }
      })
      .finally(() => {
        if (active) setKbLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId, kbExpanded]);

  const handleSelectProfile = (profile: AssistantProfileAdmin): void => {
    setError(null);
    setSuccessMsg(null);
    setSelectedId(profile.id);
    setForm(profileToForm(profile));
    setSlugTouched(true);
    setKbEntries([]);
    setKbEditingId(null);
    setKbSearch('');
    setKbCategoryFilter('all');
    setKbError(null);
    setKbSuccess(null);
  };

  const handleStartNew = (): void => {
    setError(null);
    setSuccessMsg(null);
    setSelectedId('NEW');
    setForm({
      ...EMPTY_NEW_FORM,
      sortOrder: String(profiles.length)
    });
    setSlugTouched(false);
    setKbExpanded(false);
    setKbEntries([]);
    setKbEditingId(null);
  };

  const refreshProfileKbCount = async (): Promise<void> => {
    const refreshed = await fetchAssistantProfilesAdmin({ force: true });
    setProfiles(refreshed);
  };

  const activeProfile = profiles.find((p) => p.id === selectedId);
  const availableKbCategories = getCategoriesForProfile(activeProfile, kbEntries);

  const handleOpenKbNew = (): void => {
    setKbExpanded(true);
    setKbError(null);
    setKbSuccess(null);
    setKbEditingId('NEW');
    const defaultCat = availableKbCategories[0] ?? 'custom';
    setKbForm({
      ...EMPTY_KNOWLEDGE_FORM,
      category: defaultCat,
      sortOrder: String((kbEntries.length + 1) * 10)
    });
  };

  const handleOpenKbEdit = (entry: AssistantKnowledgeEntry): void => {
    setKbExpanded(true);
    setKbError(null);
    setKbSuccess(null);
    setKbEditingId(entry.id);
    setKbForm({
      category: entry.category,
      code: entry.code,
      title: entry.title,
      keywordsText: entry.keywords.join(', '),
      content: entry.content,
      isEnabled: entry.isEnabled,
      sortOrder: String(entry.sortOrder)
    });
  };

  const handleSaveKbEntry = async (): Promise<void> => {
    if (selectedId === 'NEW' || !kbEditingId) return;
    setKbSaving(true);
    setKbError(null);
    setKbSuccess(null);
    try {
      const keywords = kbForm.keywordsText
        .split(/[,\n]+/)
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 200);
      const sortNum = Number(kbForm.sortOrder);
      const payload = {
        category: kbForm.category,
        code: kbForm.code.trim(),
        title: kbForm.title.trim(),
        keywords,
        content: kbForm.content.trim(),
        isEnabled: kbForm.isEnabled,
        sortOrder: Number.isFinite(sortNum) && sortNum >= 0 ? Math.round(sortNum) : 100
      };

      if (kbEditingId === 'NEW') {
        await createProfileKnowledgeEntry(selectedId, payload);
        setKbSuccess(`Knowledge entry '${payload.code}' added.`);
      } else {
        await updateProfileKnowledgeEntry(selectedId, kbEditingId, payload);
        setKbSuccess(`Knowledge entry '${payload.code}' updated.`);
      }

      const [updatedEntries] = await Promise.all([
        fetchProfileKnowledgeEntries(selectedId, { force: true }),
        refreshProfileKbCount()
      ]);
      setKbEntries(updatedEntries);
      setKbEditingId(null);
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'Failed to save knowledge entry.');
    } finally {
      setKbSaving(false);
    }
  };

  const handleDeleteKbEntry = async (entry: AssistantKnowledgeEntry): Promise<void> => {
    if (selectedId === 'NEW') return;
    setKbDeletingId(entry.id);
    setKbError(null);
    setKbSuccess(null);
    try {
      await deleteProfileKnowledgeEntry(selectedId, entry.id);
      const [updatedEntries] = await Promise.all([
        fetchProfileKnowledgeEntries(selectedId, { force: true }),
        refreshProfileKbCount()
      ]);
      setKbEntries(updatedEntries);
      if (kbEditingId === entry.id) {
        setKbEditingId(null);
      }
      setKbSuccess(`Knowledge entry '${entry.code}' deleted.`);
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'Failed to delete knowledge entry.');
    } finally {
      setKbDeletingId(null);
    }
  };

  const handleSaveGlobal = async (): Promise<void> => {
    setSavingGlobal(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const parsedHistory = Number(maxHistoryMessages);
      const safeHistory =
        Number.isFinite(parsedHistory) && parsedHistory >= 4 && parsedHistory <= 30
          ? Math.round(parsedHistory)
          : 16;

      const updated = await saveAssistantAdminConfig({
        isEnabled: globalEnabled,
        maxHistoryMessages: safeHistory
      });
      setGlobalConfig(updated);
      setMaxHistoryMessages(String(updated.maxHistoryMessages));
      setSuccessMsg('Global Ask EdumenAI settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save global settings.');
    } finally {
      setSavingGlobal(false);
    }
  };

  const handleSaveProfile = async (): Promise<void> => {
    setSavingProfile(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const quickQuestions = form.quickQuestionsText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 8);

      const sortNum = Number(form.sortOrder);
      const safeSortOrder = Number.isFinite(sortNum) && sortNum >= 0 ? Math.round(sortNum) : 0;

      const basePayload = {
        slug: form.slug.trim().toLowerCase(),
        name: form.name.trim(),
        skill: (form.skill || null) as ExerciseSkill | null,
        title: form.title.trim(),
        subtitle: form.subtitle.trim(),
        scopeNotice: form.scopeNotice.trim(),
        welcomeMessage: form.welcomeMessage.trim(),
        systemPrompt: form.systemPrompt.trim(),
        quickQuestions,
        providerOverride: (form.providerOverride || null) as AiProviderId | null,
        modelOverride: form.providerOverride ? form.modelOverride.trim() || null : null,
        isEnabled: form.isEnabled,
        isDefault: form.isDefault,
        sortOrder: safeSortOrder
      };

      let saved: AssistantProfileAdmin;
      if (selectedId === 'NEW') {
        saved = await createAssistantProfileAdmin({ ...basePayload, highlightTags: [] });
      } else {
        saved = await updateAssistantProfileAdmin(selectedId, basePayload);
      }

      const refreshed = await fetchAssistantProfilesAdmin({ force: true });
      setProfiles(refreshed);
      const matched = refreshed.find((p) => p.id === saved.id) ?? saved;
      setSelectedId(matched.id);
      setForm(profileToForm(matched));
      setSlugTouched(true);
      setSuccessMsg(
        selectedId === 'NEW'
          ? `Assistant '${matched.name}' created and live in Ask EdumenAI.`
          : `Assistant '${matched.name}' updated.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save assistant profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDeleteProfile = async (id: string): Promise<void> => {
    setDeletingId(id);
    setError(null);
    setSuccessMsg(null);
    try {
      await deleteAssistantProfileAdmin(id);
      const refreshed = await fetchAssistantProfilesAdmin({ force: true });
      setProfiles(refreshed);
      if (refreshed.length > 0) {
        const next = refreshed.find((p) => p.isDefault) ?? refreshed[0];
        setSelectedId(next.id);
        setForm(profileToForm(next));
      } else {
        handleStartNew();
      }
      setSuccessMsg('Assistant profile deleted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete assistant profile.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="w-full pb-8">
      <div className="glass-panel p-4 sm:p-6">
        {/* Header & Global Controls */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-200/70 pb-5">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white shadow-sm">
              <MessageSquare className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold tracking-tight text-zinc-950">
                Ask EdumenAI — Dynamic Multi-Skill Assistants
              </h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                Add or edit any skill/subject assistant (Writing, Reading &amp; Listening, Speaking,
                or custom). Every enabled assistant appears immediately as a tab inside the floating
                widget.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-zinc-200/80 bg-white/80 px-3 py-1.5 text-xs font-semibold text-zinc-800">
              <input
                type="checkbox"
                checked={globalEnabled}
                onChange={(e) => setGlobalEnabled(e.target.checked)}
                disabled={loading || savingGlobal}
                className="h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900/20"
              />
              <span>{globalEnabled ? 'Widget Enabled' : 'Widget Disabled'}</span>
            </label>

            <div className="flex items-center gap-1.5 rounded-full border border-zinc-200/80 bg-white/80 px-3 py-1 text-xs text-zinc-700">
              <span className="font-medium text-zinc-500">Context:</span>
              <input
                type="number"
                min={4}
                max={30}
                value={maxHistoryMessages}
                onChange={(e) => setMaxHistoryMessages(e.target.value)}
                aria-label="Max context window messages"
                className="w-12 rounded border border-zinc-200 bg-white px-1.5 py-0.5 text-center text-xs font-semibold text-zinc-900 focus:border-zinc-400 focus:outline-none"
              />
              <span className="text-zinc-400">msgs</span>
            </div>

            <button
              type="button"
              onClick={() => void handleSaveGlobal()}
              disabled={loading || savingGlobal}
              className="glass-btn-secondary !px-3.5 !py-2 !text-xs"
            >
              {savingGlobal ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Save Global
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 py-8 text-sm text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Loading Ask EdumenAI assistants...</span>
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            {error && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50/90 px-4 py-3 text-xs font-medium text-rose-800">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                <span>{error}</span>
              </div>
            )}

            {successMsg && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 text-xs font-medium text-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>{successMsg}</span>
              </div>
            )}

            {/* Profile Selector Strip */}
            <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200/70 pb-4">
              {profiles.map((profile) => {
                const isActive = selectedId === profile.id;
                return (
                  <button
                    key={profile.id}
                    type="button"
                    onClick={() => handleSelectProfile(profile)}
                    className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-all ${
                      isActive
                        ? 'bg-brand-navy text-white shadow-sm'
                        : 'border border-zinc-200/90 bg-white/80 text-zinc-700 hover:border-zinc-400 hover:bg-white'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        profile.isEnabled ? 'bg-emerald-400' : 'bg-zinc-300'
                      }`}
                    />
                    <span>{profile.name}</span>
                    {(profile.knowledgeCount ?? 0) > 0 && (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          isActive ? 'bg-white/15 text-zinc-100' : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {profile.knowledgeCount} KB
                      </span>
                    )}
                    {profile.isDefault && (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          isActive ? 'bg-white/15 text-zinc-100' : 'bg-zinc-100 text-zinc-600'
                        }`}
                      >
                        Default
                      </span>
                    )}
                    {profile.providerOverride && profile.modelOverride && (
                      <Sparkles className="h-3 w-3 opacity-75" />
                    )}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={handleStartNew}
                className={`inline-flex items-center gap-1.5 rounded-xl border border-dashed px-3.5 py-2 text-xs font-semibold transition-all ${
                  selectedId === 'NEW'
                    ? 'border-brand-navy bg-brand-navy text-white'
                    : 'border-zinc-300 bg-white/60 text-zinc-700 hover:border-brand-navy hover:bg-white'
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
                Add Assistant
              </button>
            </div>

            {/* Selected / New Profile Editor (Full-Width Stacked) */}
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-700">
                    Tab Name (Short Label)
                  </label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        name: nextName,
                        slug: !slugTouched ? slugifyName(nextName) : prev.slug
                      }));
                    }}
                    placeholder="e.g. Speaking"
                    className="glass-input"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-700">
                    Slug (Unique Key)
                  </label>
                  <input
                    type="text"
                    value={form.slug}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setForm((prev) => ({ ...prev, slug: e.target.value.toLowerCase() }));
                    }}
                    placeholder="e.g. speaking"
                    className="glass-input font-mono text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-700">
                    Auto-Match Skill (Optional)
                  </label>
                  <select
                    value={form.skill}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, skill: e.target.value as ExerciseSkill | '' }))
                    }
                    className="glass-input"
                  >
                    <option value="">General / Custom</option>
                    <option value="WRITING">WRITING</option>
                    <option value="READING">READING</option>
                    <option value="LISTENING">LISTENING</option>
                    <option value="SPEAKING">SPEAKING</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-700">Sort Order</label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={form.sortOrder}
                    onChange={(e) => setForm((prev) => ({ ...prev, sortOrder: e.target.value }))}
                    className="glass-input"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-zinc-700">
                  <input
                    type="checkbox"
                    checked={form.isEnabled}
                    onChange={(e) => setForm((prev) => ({ ...prev, isEnabled: e.target.checked }))}
                    className="h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900/20"
                  />
                  Enabled (visible in widget)
                </label>

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-zinc-700">
                  <input
                    type="checkbox"
                    checked={form.isDefault}
                    onChange={(e) => setForm((prev) => ({ ...prev, isDefault: e.target.checked }))}
                    className="h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900/20"
                  />
                  Default Tab
                </label>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-700">Header Title</label>
                  <input
                    type="text"
                    value={form.title}
                    onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                    placeholder="Ask EdumenAI Speaking Assistant"
                    className="glass-input"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-700">
                    Header Subtitle
                  </label>
                  <input
                    type="text"
                    value={form.subtitle}
                    onChange={(e) => setForm((prev) => ({ ...prev, subtitle: e.target.value }))}
                    placeholder="Oxford AQA IGCSE ESL Speaking tutor"
                    className="glass-input"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-700">
                  Scope Notice Banner
                </label>
                <input
                  type="text"
                  value={form.scopeNotice}
                  onChange={(e) => setForm((prev) => ({ ...prev, scopeNotice: e.target.value }))}
                  placeholder="Describe what this assistant covers..."
                  className="glass-input"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-700">Welcome Message</label>
                <textarea
                  rows={3}
                  value={form.welcomeMessage}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, welcomeMessage: e.target.value }))
                  }
                  placeholder="Greeting shown when the student opens this assistant tab..."
                  className="glass-input resize-y"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-700">
                    Quick-Start Questions (one per line, max 8)
                  </label>
                  <textarea
                    rows={5}
                    value={form.quickQuestionsText}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, quickQuestionsText: e.target.value }))
                    }
                    placeholder={'How do I approach inference questions?\nHow is this paper structured?'}
                    className="glass-input resize-y text-xs"
                  />
                </div>

                {/* Optional Per-Profile AI Model Override */}
                <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-4 space-y-3">
                  <div>
                    <p className="text-xs font-semibold text-zinc-800">
                      Optional AI Model Override
                    </p>
                    <p className="text-[11px] text-zinc-500">
                      Leave as Inherit Global Chat Route, or choose a provider and search/select a
                      specific model for this assistant.
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-zinc-600">
                        Provider
                      </label>
                      <select
                        value={form.providerOverride}
                        onChange={(e) => {
                          const nextProvider = e.target.value as AiProviderId | '';
                          setForm((prev) => ({
                            ...prev,
                            providerOverride: nextProvider,
                            modelOverride: nextProvider ? prev.modelOverride : ''
                          }));
                        }}
                        className="glass-input !py-2 !text-xs"
                      >
                        <option value="">Inherit Global Chat Route</option>
                        <option value="openrouter">OpenRouter</option>
                        <option value="google">Google Gemini</option>
                        <option value="openai">OpenAI</option>
                        <option value="anthropic">Anthropic Claude</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-zinc-600">
                        Model ID
                      </label>
                      <ModelSearchCombobox
                        value={form.providerOverride ? form.modelOverride || null : null}
                        onChange={(modelId) =>
                          setForm((prev) => ({ ...prev, modelOverride: modelId ?? '' }))
                        }
                        fetchModels={fetchAdminCatalog}
                        capability="all"
                        allowCustomInput
                        compact
                        disabled={!form.providerOverride}
                        placeholder={
                          form.providerOverride
                            ? 'Search OpenRouter catalog or type model ID...'
                            : 'Select a provider first to override model'
                        }
                        ariaLabel="Assistant AI Model Override"
                      />

                      {form.providerOverride && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {MODEL_PRESETS_BY_PROVIDER[form.providerOverride].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() =>
                                setForm((prev) => ({ ...prev, modelOverride: preset }))
                              }
                              className={`rounded-lg border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                                form.modelOverride === preset
                                  ? 'border-brand-navy bg-brand-navy text-white'
                                  : 'border-zinc-200/80 bg-white/70 text-zinc-700 hover:border-zinc-400'
                              }`}
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-zinc-700">
                    System Prompt (Tutor Instructions &amp; Guardrails)
                  </label>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
                      <Zap className="h-3 w-3" />
                      Prompt Caching Active
                    </span>
                    <span className="font-mono text-zinc-500">
                      {form.systemPrompt.length.toLocaleString()} / 500,000 chars (~
                      {Math.round(form.systemPrompt.length / 4).toLocaleString()} tokens)
                    </span>
                  </div>
                </div>
                <textarea
                  rows={10}
                  value={form.systemPrompt}
                  onChange={(e) => setForm((prev) => ({ ...prev, systemPrompt: e.target.value }))}
                  placeholder="Write the full tutor persona, mark scheme rules, and Socratic guardrails..."
                  className="glass-input resize-y font-mono text-xs leading-relaxed"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200/70 pt-4">
                <div className="flex flex-wrap items-center gap-3">
                  {selectedId !== 'NEW' && (
                    <button
                      type="button"
                      disabled={profiles.length <= 1 || deletingId === selectedId || savingProfile}
                      onClick={() => void handleDeleteProfile(selectedId)}
                      className="glass-btn-secondary !px-3.5 !py-2 !text-xs text-rose-700 hover:border-rose-300 hover:bg-rose-50 disabled:opacity-40"
                    >
                      {deletingId === selectedId ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      Delete Assistant
                    </button>
                  )}
                  <span className="text-[11px] text-zinc-500">
                    {globalConfig?.updatedAt
                      ? `Global updated: ${new Date(globalConfig.updatedAt).toLocaleString()}`
                      : `${profiles.length} assistant profile${profiles.length === 1 ? '' : 's'} configured`}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => void handleSaveProfile()}
                  disabled={savingProfile}
                  className="glass-btn-primary"
                >
                  {savingProfile ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" />
                      {selectedId === 'NEW' ? 'Create Assistant' : 'Save Assistant'}
                    </>
                  )}
                </button>
              </div>

              {/* Knowledge Base (Zero-Token Retrieval) Management */}
              {selectedId !== 'NEW' && (
                <div className="mt-6 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setKbExpanded((prev) => !prev)}
                      className="flex min-w-0 flex-1 items-start gap-2.5 text-left sm:items-center"
                    >
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-navy text-white">
                        <Database className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-zinc-900">
                            Knowledge Base (Zero-Token Retrieval)
                          </span>
                          <span className="rounded-full bg-zinc-200/80 px-2 py-0.5 text-[10px] font-bold text-zinc-700">
                            {kbExpanded
                              ? kbEntries.length
                              : (profiles.find((p) => p.id === selectedId)?.knowledgeCount ?? 0)}{' '}
                            entries
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-500">
                          {activeProfile?.skill === 'WRITING' || activeProfile?.slug === 'writing'
                            ? 'Matching grammar rules, PILAR/TITCHY techniques, report templates, and vocab banks are injected only when relevant — cutting first-turn tokens ~70%.'
                            : activeProfile?.skill === 'READING' ||
                                activeProfile?.skill === 'LISTENING' ||
                                activeProfile?.slug === 'reading-listening'
                              ? 'Matching past-paper mark schemes, transcripts, and inference banks are injected only when relevant — cutting token usage up to 90%.'
                              : 'Matching reference modules and custom rules are injected dynamically only when relevant to the student question.'}
                        </p>
                      </div>
                      {kbExpanded ? (
                        <ChevronUp className="h-4 w-4 text-zinc-500" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-zinc-500" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleOpenKbNew}
                      className="glass-btn-secondary !px-3 !py-1.5 !text-xs"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Knowledge Entry
                    </button>
                  </div>

                  {kbExpanded && (
                    <div className="mt-4 space-y-4 border-t border-zinc-200/70 pt-4">
                      {kbError && (
                        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                          <span>{kbError}</span>
                        </div>
                      )}
                      {kbSuccess && (
                        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                          <span>{kbSuccess}</span>
                        </div>
                      )}

                      {/* Inline Add/Edit Form */}
                      {kbEditingId !== null && (
                        <div className="rounded-xl border border-zinc-300/80 bg-white p-4 shadow-sm space-y-3">
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-bold text-zinc-900">
                              {kbEditingId === 'NEW'
                                ? 'Add New Knowledge Entry'
                                : `Editing: ${kbForm.code}`}
                            </p>
                            <button
                              type="button"
                              onClick={() => setKbEditingId(null)}
                              className="text-xs font-semibold text-zinc-500 hover:text-zinc-900"
                            >
                              Cancel
                            </button>
                          </div>

                          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                            <div className="space-y-1">
                              <label className="block text-[11px] font-semibold text-zinc-700">
                                Code
                              </label>
                              <input
                                type="text"
                                value={kbForm.code}
                                onChange={(e) =>
                                  setKbForm((prev) => ({ ...prev, code: e.target.value }))
                                }
                                placeholder="e.g. R-Nov26"
                                className="glass-input !py-1.5 font-mono !text-xs"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[11px] font-semibold text-zinc-700">
                                Category
                              </label>
                              <select
                                value={kbForm.category}
                                onChange={(e) =>
                                  setKbForm((prev) => ({
                                    ...prev,
                                    category: e.target.value as AssistantKnowledgeCategory
                                  }))
                                }
                                className="glass-input !py-1.5 !text-xs"
                              >
                                {availableKbCategories.map((cat) => (
                                  <option key={cat} value={cat}>
                                    {KB_CATEGORY_LABELS[cat]}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[11px] font-semibold text-zinc-700">
                                Title
                              </label>
                              <input
                                type="text"
                                value={kbForm.title}
                                onChange={(e) =>
                                  setKbForm((prev) => ({ ...prev, title: e.target.value }))
                                }
                                placeholder="e.g. Reading November 2026 [R-Nov26]"
                                className="glass-input !py-1.5 !text-xs"
                              />
                            </div>

                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <label className="block text-[11px] font-semibold text-zinc-700">
                                  Sort
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={9999}
                                  value={kbForm.sortOrder}
                                  onChange={(e) =>
                                    setKbForm((prev) => ({ ...prev, sortOrder: e.target.value }))
                                  }
                                  className="glass-input !py-1.5 !text-xs"
                                />
                              </div>
                              <label className="flex cursor-pointer items-center gap-1.5 pt-5 text-xs font-semibold text-zinc-700">
                                <input
                                  type="checkbox"
                                  checked={kbForm.isEnabled}
                                  onChange={(e) =>
                                    setKbForm((prev) => ({
                                      ...prev,
                                      isEnabled: e.target.checked
                                    }))
                                  }
                                  className="h-4 w-4 rounded border-zinc-300 text-zinc-900"
                                />
                                Enabled
                              </label>
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label className="block text-[11px] font-semibold text-zinc-700">
                              Keywords (comma-separated session aliases, text titles, or tested
                              words)
                            </label>
                            <input
                              type="text"
                              value={kbForm.keywordsText}
                              onChange={(e) =>
                                setKbForm((prev) => ({ ...prev, keywordsText: e.target.value }))
                              }
                              placeholder="nov26, november 2026, reading, awash with spectacle"
                              className="glass-input !py-1.5 font-mono !text-xs"
                            />
                          </div>

                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <label className="block text-[11px] font-semibold text-zinc-700">
                                Content (Verbatim Reference Data)
                              </label>
                              <span className="font-mono text-[10px] text-zinc-500">
                                {kbForm.content.length.toLocaleString()} / 100,000 chars
                              </span>
                            </div>
                            <textarea
                              rows={8}
                              value={kbForm.content}
                              onChange={(e) =>
                                setKbForm((prev) => ({ ...prev, content: e.target.value }))
                              }
                              placeholder="Paste exact past paper mark scheme, transcript, or vocabulary rulings..."
                              className="glass-input resize-y font-mono text-xs leading-relaxed"
                            />
                          </div>

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setKbEditingId(null)}
                              className="glass-btn-secondary !px-3 !py-1.5 !text-xs"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={kbSaving}
                              onClick={() => void handleSaveKbEntry()}
                              className="glass-btn-primary !px-3.5 !py-1.5 !text-xs"
                            >
                              {kbSaving ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Save className="h-3.5 w-3.5" />
                              )}
                              Save Entry
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Search & Category Filter */}
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="relative w-full min-w-0 sm:min-w-[220px] sm:flex-1 sm:max-w-sm">
                          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                          <input
                            type="text"
                            value={kbSearch}
                            onChange={(e) => setKbSearch(e.target.value)}
                            placeholder="Filter by code, title, or keyword..."
                            className="glass-input !py-1.5 !pl-8 !text-xs"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setKbCategoryFilter('all')}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                              kbCategoryFilter === 'all'
                                ? 'bg-brand-navy text-white'
                                : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100'
                            }`}
                          >
                            All
                          </button>
                          {availableKbCategories.map((cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setKbCategoryFilter(cat)}
                              className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                kbCategoryFilter === cat
                                  ? 'bg-brand-navy text-white'
                                  : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100'
                              }`}
                            >
                              {KB_CATEGORY_LABELS[cat]}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Entries List */}
                      {kbLoading ? (
                        <div className="flex items-center gap-2 py-4 text-xs text-zinc-500">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>Loading Knowledge Base entries...</span>
                        </div>
                      ) : (
                        (() => {
                          const q = kbSearch.trim().toLowerCase();
                          const filtered = kbEntries.filter((e) => {
                            if (kbCategoryFilter !== 'all' && e.category !== kbCategoryFilter) {
                              return false;
                            }
                            if (!q) return true;
                            return (
                              e.code.toLowerCase().includes(q) ||
                              e.title.toLowerCase().includes(q) ||
                              e.keywords.some((kw) => kw.toLowerCase().includes(q))
                            );
                          });

                          if (filtered.length === 0) {
                            return (
                              <div className="flex items-center gap-2 rounded-xl border border-dashed border-zinc-300 bg-white/70 px-4 py-5 text-xs text-zinc-500">
                                <BookOpen className="h-4 w-4 text-zinc-400" />
                                <span>
                                  {kbEntries.length === 0
                                    ? 'No knowledge entries configured for this assistant yet. Add entries for past papers or custom reference material.'
                                    : 'No entries match your search/filter.'}
                                </span>
                              </div>
                            );
                          }

                          return (
                            <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                              {filtered.map((entry) => (
                                <div
                                  key={entry.id}
                                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-white px-3.5 py-2.5"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="rounded bg-brand-navy px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                                        {entry.code}
                                      </span>
                                      <span className="truncate text-xs font-semibold text-zinc-900">
                                        {entry.title}
                                      </span>
                                      <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
                                        {KB_CATEGORY_LABELS[entry.category]}
                                      </span>
                                      {!entry.isEnabled && (
                                        <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                                          Disabled
                                        </span>
                                      )}
                                    </div>
                                    <p className="mt-1 truncate font-mono text-[10px] text-zinc-400">
                                      {entry.content.length.toLocaleString()} chars ·{' '}
                                      {entry.keywords.length} keywords
                                    </p>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenKbEdit(entry)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-zinc-700 hover:border-zinc-400 hover:bg-zinc-50"
                                    >
                                      <Edit3 className="h-3 w-3" />
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      disabled={kbDeletingId === entry.id}
                                      onClick={() => void handleDeleteKbEntry(entry)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-40"
                                    >
                                      {kbDeletingId === entry.id ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : (
                                        <Trash2 className="h-3 w-3" />
                                      )}
                                      Delete
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          );
                        })()
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
