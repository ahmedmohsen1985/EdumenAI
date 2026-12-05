'use client';

import React, { useEffect, useState } from 'react';
import type {
  AiProviderId,
  AssistantAdminConfig,
  AssistantProfileAdmin,
  ExerciseSkill
} from '@edumenai/shared';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  MessageSquare,
  Plus,
  Save,
  Sparkles,
  Trash2
} from 'lucide-react';
import {
  createAssistantProfileAdmin,
  deleteAssistantProfileAdmin,
  fetchAssistantAdminConfig,
  fetchAssistantProfilesAdmin,
  saveAssistantAdminConfig,
  updateAssistantProfileAdmin
} from '../../lib/assistant-api';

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
  highlightTagsText: string;
  providerOverride: AiProviderId | '';
  modelOverride: string;
  isEnabled: boolean;
  isDefault: boolean;
  sortOrder: string;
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
  highlightTagsText: '',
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
    highlightTagsText: profile.highlightTags.join(', '),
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

  const handleSelectProfile = (profile: AssistantProfileAdmin): void => {
    setError(null);
    setSuccessMsg(null);
    setSelectedId(profile.id);
    setForm(profileToForm(profile));
    setSlugTouched(true);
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

      const highlightTags = form.highlightTagsText
        .split(/[,\n]+/)
        .map((t) => t.trim().toUpperCase())
        .filter(Boolean)
        .slice(0, 30);

      const sortNum = Number(form.sortOrder);
      const safeSortOrder = Number.isFinite(sortNum) && sortNum >= 0 ? Math.round(sortNum) : 0;

      const payload = {
        slug: form.slug.trim().toLowerCase(),
        name: form.name.trim(),
        skill: (form.skill || null) as ExerciseSkill | null,
        title: form.title.trim(),
        subtitle: form.subtitle.trim(),
        scopeNotice: form.scopeNotice.trim(),
        welcomeMessage: form.welcomeMessage.trim(),
        systemPrompt: form.systemPrompt.trim(),
        quickQuestions,
        highlightTags,
        providerOverride: (form.providerOverride || null) as AiProviderId | null,
        modelOverride: form.providerOverride ? form.modelOverride.trim() || null : null,
        isEnabled: form.isEnabled,
        isDefault: form.isDefault,
        sortOrder: safeSortOrder
      };

      let saved: AssistantProfileAdmin;
      if (selectedId === 'NEW') {
        saved = await createAssistantProfileAdmin(payload);
      } else {
        saved = await updateAssistantProfileAdmin(selectedId, payload);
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
    <section className="mx-auto mt-8 max-w-6xl px-4 pb-12 sm:px-6">
      <div className="glass-panel p-6">
        {/* Header & Global Controls */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-200/70 pb-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-white shadow-sm">
              <MessageSquare className="h-5 w-5" />
            </div>
            <div>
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
                        ? 'bg-zinc-900 text-white shadow-sm'
                        : 'border border-zinc-200/90 bg-white/80 text-zinc-700 hover:border-zinc-400 hover:bg-white'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        profile.isEnabled ? 'bg-emerald-400' : 'bg-zinc-300'
                      }`}
                    />
                    <span>{profile.name}</span>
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
                    ? 'border-zinc-900 bg-zinc-900 text-white'
                    : 'border-zinc-300 bg-white/60 text-zinc-700 hover:border-zinc-900 hover:bg-white'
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

                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-zinc-700">
                      Highlight Tags (comma-separated, optional)
                    </label>
                    <input
                      type="text"
                      value={form.highlightTagsText}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, highlightTagsText: e.target.value }))
                      }
                      placeholder="ECHO, MIRROR, OPPOSITE, LOGIC"
                      className="glass-input font-mono text-xs"
                    />
                    <p className="text-[11px] text-zinc-500">
                      Bracketed tags like <code>[ECHO]</code>, <code>[MIRROR]</code>,{' '}
                      <code>[LAYERING]</code> render as styled badges in replies.
                    </p>
                  </div>

                  {/* Optional Per-Profile AI Model Override */}
                  <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 space-y-2.5">
                    <p className="text-xs font-semibold text-zinc-800">
                      Optional AI Model Override (leave blank to inherit global Chat route)
                    </p>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <select
                        value={form.providerOverride}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            providerOverride: e.target.value as AiProviderId | ''
                          }))
                        }
                        className="glass-input !py-2 !text-xs"
                      >
                        <option value="">Inherit Global Chat Route</option>
                        <option value="openrouter">OpenRouter</option>
                        <option value="google">Google Gemini</option>
                        <option value="openai">OpenAI</option>
                        <option value="anthropic">Anthropic Claude</option>
                      </select>

                      <input
                        type="text"
                        disabled={!form.providerOverride}
                        value={form.modelOverride}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, modelOverride: e.target.value }))
                        }
                        placeholder="e.g. google/gemini-2.5-pro"
                        className="glass-input !py-2 font-mono !text-xs"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-700">
                  System Prompt (Tutor Instructions &amp; Guardrails)
                </label>
                <textarea
                  rows={10}
                  value={form.systemPrompt}
                  onChange={(e) => setForm((prev) => ({ ...prev, systemPrompt: e.target.value }))}
                  placeholder="Write the full tutor persona, mark scheme rules, and Socratic guardrails..."
                  className="glass-input resize-y font-mono text-xs leading-relaxed"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200/70 pt-4">
                <div className="flex items-center gap-3">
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
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
