'use client';

import React, { useEffect, useState } from 'react';
import type {
  AiProviderId,
  CoTeacherAdminConfigView,
  CoTeacherExtractView,
  CoTeacherInputMode,
  CoTeacherPresetAdminView
} from '@edumenai/shared';
import {
  BookMarked,
  BookOpen,
  Check,
  Copy,
  Edit3,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  ScanText,
  Settings,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import { AdminCoTeacherRLBankPanel } from '../../../components/admin/AdminCoTeacherRLBankPanel';
import {
  createCoTeacherExtractAdmin,
  createCoTeacherPresetAdmin,
  deleteCoTeacherExtractAdmin,
  deleteCoTeacherPresetAdmin,
  fetchAdminCoTeacherPresets,
  fetchAdminRLDefaults,
  fetchCoTeacherAdminConfig,
  fetchCoTeacherExtractsAdmin,
  updateCoTeacherAdminConfig,
  updateCoTeacherPresetAdmin
} from '../../../lib/co-teacher-api';

type AdminTab = 'general' | 'presets' | 'prompts' | 'extracts' | 'rl-bank';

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
  providerOverride: '' | AiProviderId;
  modelOverride: string;
  ocrProviderOverride: '' | AiProviderId;
  ocrModelOverride: string;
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
  inputMode: 'OPEN_STUDY',
  forbidDescribingImage: false,
  enableHandwritingOcr: true,
  defaultRubric: '',
  defaultIntroLine: '',
  defaultWordTarget: '',
  defaultBulletsText: '',
  providerOverride: '',
  modelOverride: '',
  ocrProviderOverride: '',
  ocrModelOverride: '',
  systemPromptOverride: '',
  openingPromptOverride: '',
  closingPromptOverride: '',
  ocrPromptOverride: '',
  isActive: true,
  sortOrder: '20'
};

export default function AdminCoTeacherPage(): React.ReactElement {
  const [tab, setTab] = useState<AdminTab>('presets');
  const [config, setConfig] = useState<CoTeacherAdminConfigView | null>(null);
  const [presets, setPresets] = useState<CoTeacherPresetAdminView[]>([]);
  const [extracts, setExtracts] = useState<CoTeacherExtractView[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Config state
  const [isEnabled, setIsEnabled] = useState(true);
  const [enableWriting, setEnableWriting] = useState(true);
  const [enableReading, setEnableReading] = useState(true);
  const [enableListening, setEnableListening] = useState(true);
  const [allowSelfSetup, setAllowSelfSetup] = useState(true);
  const [dailyLimitText, setDailyLimitText] = useState('10');
  const [rlMaxPerQText, setRlMaxPerQText] = useState('12');
  const [rlMaxPerDayText, setRlMaxPerDayText] = useState('40');
  const [rlProviderOverride, setRlProviderOverride] = useState<'' | AiProviderId>('');
  const [rlModelOverride, setRlModelOverride] = useState('');
  const [rlSystemPromptCore, setRlSystemPromptCore] = useState('');
  const [rlSummaryPrompt, setRlSummaryPrompt] = useState('');
  const [copiedSkillLink, setCopiedSkillLink] = useState<string | null>(null);
  const [usePromptCache, setUsePromptCache] = useState(true);
  const [sendLeaveNotice, setSendLeaveNotice] = useState(true);
  const [subjectLabel, setSubjectLabel] = useState('');
  const [ocrProviderOverride, setOcrProviderOverride] = useState<'' | AiProviderId>('');
  const [ocrModelOverride, setOcrModelOverride] = useState('');
  const [systemPromptCore, setSystemPromptCore] = useState('');
  const [transcriptionPrompt, setTranscriptionPrompt] = useState('');
  const [audioTranscriptionPrompt, setAudioTranscriptionPrompt] = useState('');
  const [closingPromptTemplate, setClosingPromptTemplate] = useState('');

  // Preset editor state
  const [editingPreset, setEditingPreset] = useState<PresetFormState | null>(null);
  const [savingPreset, setSavingPreset] = useState(false);

  // Extract form state
  const [extKey, setExtKey] = useState('');
  const [extSource, setExtSource] = useState('');
  const [extTopics, setExtTopics] = useState('');
  const [extText, setExtText] = useState('');
  const [addingExtract, setAddingExtract] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [cfg, pList, exts] = await Promise.all([
          fetchCoTeacherAdminConfig(),
          fetchAdminCoTeacherPresets(),
          fetchCoTeacherExtractsAdmin()
        ]);
        if (cancelled) return;
        setConfig(cfg);
        setPresets(pList);
        setExtracts(exts);
        setIsEnabled(cfg.isEnabled);
        setEnableWriting(cfg.enableWriting);
        setEnableReading(cfg.enableReading);
        setEnableListening(cfg.enableListening);
        setAllowSelfSetup(cfg.allowStudentSelfSetup);
        setDailyLimitText(
          cfg.defaultDailyMessageLimit !== null ? String(cfg.defaultDailyMessageLimit) : ''
        );
        setRlMaxPerQText(String(cfg.rlMaxMessagesPerQuestion ?? 12));
        setRlMaxPerDayText(String(cfg.rlMaxMessagesPerDay ?? 40));
        setRlProviderOverride(cfg.rlProviderOverride || '');
        setRlModelOverride(cfg.rlModelOverride || '');
        setRlSystemPromptCore(cfg.rlSystemPromptCore ?? '');
        setRlSummaryPrompt(cfg.rlSummaryPrompt ?? '');
        setUsePromptCache(cfg.usePromptCache);
        setSendLeaveNotice(cfg.sendLeaveNoticeToTelegram);
        setSubjectLabel(cfg.subjectLabel);
        setOcrProviderOverride(cfg.ocrProviderOverride || '');
        setOcrModelOverride(cfg.ocrModelOverride || '');
        setSystemPromptCore(cfg.systemPromptCore ?? '');
        setTranscriptionPrompt(cfg.transcriptionPrompt ?? '');
        setAudioTranscriptionPrompt(cfg.audioTranscriptionPrompt ?? '');
        setClosingPromptTemplate(cfg.closingPromptTemplate ?? '');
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
      const parsedLimit = dailyLimitText.trim()
        ? Number.parseInt(dailyLimitText.trim(), 10)
        : null;
      const parsedRlQ = Number.parseInt(rlMaxPerQText.trim(), 10);
      const parsedRlDay = Number.parseInt(rlMaxPerDayText.trim(), 10);
      const updated = await updateCoTeacherAdminConfig({
        isEnabled,
        enableWriting,
        enableReading,
        enableListening,
        allowStudentSelfSetup: allowSelfSetup,
        defaultDailyMessageLimit:
          parsedLimit && Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : null,
        rlMaxMessagesPerQuestion:
          Number.isFinite(parsedRlQ) && parsedRlQ > 0 ? parsedRlQ : 12,
        rlMaxMessagesPerDay:
          Number.isFinite(parsedRlDay) && parsedRlDay > 0 ? parsedRlDay : 40,
        rlProviderOverride: rlProviderOverride || null,
        rlModelOverride: rlModelOverride.trim() || null,
        rlSystemPromptCore: rlSystemPromptCore.trim() || null,
        rlSummaryPrompt: rlSummaryPrompt.trim() || null,
        usePromptCache,
        sendLeaveNoticeToTelegram: sendLeaveNotice,
        subjectLabel: subjectLabel.trim() || undefined,
        ocrProviderOverride: ocrProviderOverride || null,
        ocrModelOverride: ocrModelOverride.trim() || null,
        systemPromptCore: systemPromptCore.trim() || null,
        transcriptionPrompt: transcriptionPrompt.trim() || null,
        audioTranscriptionPrompt: audioTranscriptionPrompt.trim() || null,
        closingPromptTemplate: closingPromptTemplate.trim() || null
      });
      setConfig(updated);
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
      providerOverride: p.providerOverride || '',
      modelOverride: p.modelOverride || '',
      ocrProviderOverride: p.ocrProviderOverride || '',
      ocrModelOverride: p.ocrModelOverride || '',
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
        providerOverride: editingPreset.providerOverride || null,
        modelOverride: editingPreset.modelOverride.trim() || null,
        ocrProviderOverride: editingPreset.ocrProviderOverride || null,
        ocrModelOverride: editingPreset.ocrModelOverride.trim() || null,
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

  const handleDeletePreset = async (id: string, label: string) => {
    if (!window.confirm(`Delete preset "${label}" from the dropdown?`)) return;
    try {
      await deleteCoTeacherPresetAdmin(id);
      setPresets((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete preset.');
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add extract.');
    } finally {
      setAddingExtract(false);
    }
  };

  const handleDeleteExtract = async (id: string) => {
    if (!window.confirm('Delete this past-paper extract?')) return;
    try {
      await deleteCoTeacherExtractAdmin(id);
      setExtracts((prev) => prev.filter((x) => x.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete extract.');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2.5 rounded-2xl border border-zinc-200 bg-white p-6 text-sm text-zinc-600">
        <Loader2 className="h-4 w-4 animate-spin text-indigo-700" />
        Loading Co-Teacher Admin Studio...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-zinc-950">
          <Sparkles className="h-6 w-6 text-indigo-700" />
          EdumenAI Co-Teacher Control Center
        </h1>
        <p className="mt-1 text-sm text-zinc-600">
          Manage dynamic dropdown presets for any skill or subject (Writing, Reading, Listening MP3,
          Speaking), per-preset AI &amp; OCR API routing, prompts, daily limits, and past-paper
          extracts.
        </p>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-zinc-200 pb-2">
        {[
          { id: 'presets' as const, label: `Writing Presets (${presets.length})`, icon: Layers },
          { id: 'rl-bank' as const, label: 'Reading & Listening Bank', icon: BookOpen },
          { id: 'prompts' as const, label: 'Prompts & OCR', icon: ScanText },
          { id: 'general' as const, label: 'General, Visibility & Limits', icon: Settings },
          { id: 'extracts' as const, label: `Writing Extracts (${extracts.length})`, icon: BookMarked }
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                tab === t.id
                  ? 'bg-indigo-950 text-white'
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

      {/* TAB 1: DYNAMIC PRESETS (DROPDOWN ITEMS) */}
      {tab === 'presets' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-zinc-600">
              Every active preset below appears automatically in the Student &amp; Teacher dropdown.
            </p>
            <button
              type="button"
              onClick={() => setEditingPreset({ ...EMPTY_PRESET_FORM })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-950 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-900"
            >
              <Plus className="h-4 w-4" /> Add New Preset / Skill
            </button>
          </div>

          {editingPreset && (
            <form
              onSubmit={handleSavePreset}
              className="space-y-4 rounded-2xl border-2 border-indigo-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-indigo-950">
                  {editingPreset.id ? `Edit Preset: ${editingPreset.label}` : 'Create New Dynamic Preset'}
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
                  <label className="mb-1 block text-xs font-bold text-zinc-700">Dropdown Label *</label>
                  <input
                    required
                    value={editingPreset.label}
                    onChange={(e) => setEditingPreset({ ...editingPreset, label: e.target.value })}
                    placeholder="e.g. Listening - Part 2 MP3"
                    className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-zinc-700">Slug (unique ID) *</label>
                  <input
                    required
                    value={editingPreset.slug}
                    onChange={(e) => setEditingPreset({ ...editingPreset, slug: e.target.value })}
                    placeholder="e.g. listening-part2"
                    className="w-full rounded-xl border border-zinc-200 px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-zinc-700">Subject *</label>
                  <input
                    required
                    value={editingPreset.subject}
                    onChange={(e) => setEditingPreset({ ...editingPreset, subject: e.target.value })}
                    placeholder="Oxford AQA IGCSE ESL"
                    className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-bold text-zinc-700">Skill Group</label>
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
                  <label className="mb-1 block text-xs font-bold text-zinc-700">Input Mode</label>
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
                    <option value="TEXT_AND_BULLETS">Text + Bullets + Screenshot</option>
                    <option value="PHOTO_STIMULUS">Photo Stimulus (Ex1)</option>
                    <option value="OPEN_STUDY">Open Study (Passage / Image / PDF)</option>
                    <option value="AUDIO_LISTENING">Audio Listening (MP3 + Questions)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-zinc-700">Marks (optional)</label>
                  <input
                    type="number"
                    value={editingPreset.marks}
                    onChange={(e) => setEditingPreset({ ...editingPreset, marks: e.target.value })}
                    placeholder="e.g. 23"
                    className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-zinc-700">Sort Order</label>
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
                      setEditingPreset({ ...editingPreset, enableHandwritingOcr: e.target.checked })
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

              {/* Per-Preset Dynamic AI & OCR Routing */}
              <div className="grid gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-700">
                    Chat AI Provider Override
                  </label>
                  <select
                    value={editingPreset.providerOverride}
                    onChange={(e) =>
                      setEditingPreset({
                        ...editingPreset,
                        providerOverride: e.target.value as '' | AiProviderId
                      })
                    }
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">Use default co_teacher route</option>
                    <option value="anthropic">Anthropic</option>
                    <option value="google">Google Gemini</option>
                    <option value="openai">OpenAI</option>
                    <option value="openrouter">OpenRouter</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-700">
                    Chat Model Override
                  </label>
                  <input
                    value={editingPreset.modelOverride}
                    onChange={(e) =>
                      setEditingPreset({ ...editingPreset, modelOverride: e.target.value })
                    }
                    placeholder="e.g. claude-sonnet-4-6"
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-700">
                    OCR Provider Override
                  </label>
                  <select
                    value={editingPreset.ocrProviderOverride}
                    onChange={(e) =>
                      setEditingPreset({
                        ...editingPreset,
                        ocrProviderOverride: e.target.value as '' | AiProviderId
                      })
                    }
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">Use global OCR / default</option>
                    <option value="anthropic">Anthropic</option>
                    <option value="google">Google Gemini</option>
                    <option value="openai">OpenAI</option>
                    <option value="openrouter">OpenRouter</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-zinc-700">
                    OCR Model Override
                  </label>
                  <input
                    value={editingPreset.ocrModelOverride}
                    onChange={(e) =>
                      setEditingPreset({ ...editingPreset, ocrModelOverride: e.target.value })
                    }
                    placeholder="e.g. gemini-2.5-flash"
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              {/* Per-Preset Prompts */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-zinc-700">
                    System Prompt Override (leave blank to use default Writing v9.13 protocol)
                  </label>
                  <textarea
                    rows={4}
                    value={editingPreset.systemPromptOverride}
                    onChange={(e) =>
                      setEditingPreset({ ...editingPreset, systemPromptOverride: e.target.value })
                    }
                    placeholder="Custom coaching rules for this skill/subject..."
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
                      setEditingPreset({ ...editingPreset, ocrPromptOverride: e.target.value })
                    }
                    placeholder="Leave blank to use global verbatim OCR prompt..."
                    className="w-full rounded-xl border border-zinc-200 px-3 py-2 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={savingPreset}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-950 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-900 disabled:opacity-50"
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
                    <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-900">
                      {p.skill || 'GENERAL'} · {p.inputMode}
                    </span>
                    {!p.isActive && (
                      <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-[10px] font-bold text-zinc-600">
                        Hidden
                      </span>
                    )}
                    {p.providerOverride && (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                        AI: {p.providerOverride}/{p.modelOverride}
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
                    onClick={() => handleDeletePreset(p.id, p.label)}
                    className="rounded-lg p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: DEFAULT PROMPTS & OCR ROUTING */}
      {tab === 'prompts' && (
        <form
          onSubmit={handleSaveConfig}
          className="space-y-5 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs"
        >
          <div className="grid gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-700">
                Global OCR Provider Override (optional)
              </label>
              <select
                value={ocrProviderOverride}
                onChange={(e) => setOcrProviderOverride(e.target.value as '' | AiProviderId)}
                className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm"
              >
                <option value="">Use default co_teacher AI route</option>
                <option value="anthropic">Anthropic</option>
                <option value="google">Google Gemini</option>
                <option value="openai">OpenAI</option>
                <option value="openrouter">OpenRouter</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-700">
                Global OCR Model Override (optional)
              </label>
              <input
                type="text"
                value={ocrModelOverride}
                onChange={(e) => setOcrModelOverride(e.target.value)}
                placeholder="e.g. claude-sonnet-4-6 or gemini-2.5-flash"
                className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-bold text-zinc-700">
                Default Core Coaching Protocol{' '}
                {config?.usingDefaultSystemPrompt && (
                  <span className="font-normal text-emerald-700">(Using built-in v9.13)</span>
                )}
              </label>
              {systemPromptCore && (
                <button
                  type="button"
                  onClick={() => setSystemPromptCore('')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-500 hover:text-zinc-800"
                >
                  <RotateCcw className="h-3 w-3" /> Reset to v9.13
                </button>
              )}
            </div>
            <textarea
              rows={5}
              value={systemPromptCore}
              onChange={(e) => setSystemPromptCore(e.target.value)}
              placeholder="Leave blank to use built-in EdumenAI Co-Teacher v9.13 protocol..."
              className="w-full rounded-xl border border-zinc-200 px-3.5 py-2 font-mono text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-zinc-700">
              Handwriting OCR / Verbatim Transcription Prompt{' '}
              {config?.usingDefaultTranscriptionPrompt && (
                <span className="font-normal text-emerald-700">(Using built-in v9.13)</span>
              )}
            </label>
            <textarea
              rows={4}
              value={transcriptionPrompt}
              onChange={(e) => setTranscriptionPrompt(e.target.value)}
              placeholder="Leave blank to use built-in v9.13 verbatim handwriting transcriber..."
              className="w-full rounded-xl border border-zinc-200 px-3.5 py-2 font-mono text-xs"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-700">
                Audio Listening Transcription Prompt (MP3){' '}
                {config?.usingDefaultAudioPrompt && (
                  <span className="font-normal text-emerald-700">(Using built-in default)</span>
                )}
              </label>
              <textarea
                rows={4}
                value={audioTranscriptionPrompt}
                onChange={(e) => setAudioTranscriptionPrompt(e.target.value)}
                placeholder="Leave blank to use built-in verbatim audio transcriber..."
                className="w-full rounded-xl border border-zinc-200 px-3.5 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-700">
                Closing Summary &amp; Teacher Report Prompt{' '}
                {config?.usingDefaultClosingPrompt && (
                  <span className="font-normal text-emerald-700">(Using built-in default)</span>
                )}
              </label>
              <textarea
                rows={4}
                value={closingPromptTemplate}
                onChange={(e) => setClosingPromptTemplate(e.target.value)}
                placeholder="Leave blank to use built-in dual-report closing prompt..."
                className="w-full rounded-xl border border-zinc-200 px-3.5 py-2 font-mono text-xs"
              />
            </div>

            {/* Separated Reading & Listening Prompts */}
            <div className="space-y-4 border-t border-zinc-200 pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-indigo-950">
                    Reading &amp; Listening Co-Teacher Prompts
                  </h3>
                  <p className="text-xs text-zinc-500">
                    Separate Socratic tutor rules and JSON end-of-session summary prompt for Reading
                    &amp; Listening past papers.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const defs = await fetchAdminRLDefaults();
                      setRlSystemPromptCore(defs.systemPrompt);
                      setRlSummaryPrompt(defs.summaryPrompt);
                    } catch {
                      setError('Could not load default Reading & Listening prompts.');
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Load Built-in Defaults
                </button>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-zinc-700">
                  Reading &amp; Listening Socratic System Prompt{' '}
                  {config?.usingDefaultRlSystemPrompt && (
                    <span className="font-normal text-emerald-700">(Using built-in default)</span>
                  )}
                </label>
                <textarea
                  rows={8}
                  value={rlSystemPromptCore}
                  onChange={(e) => setRlSystemPromptCore(e.target.value)}
                  placeholder="Leave blank to use built-in Reading & Listening Socratic tutor rules..."
                  className="w-full rounded-xl border border-zinc-200 px-3.5 py-2 font-mono text-xs"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-zinc-700">
                  Reading &amp; Listening End-of-Session Summary Prompt{' '}
                  {config?.usingDefaultRlSummaryPrompt && (
                    <span className="font-normal text-emerald-700">(Using built-in default)</span>
                  )}
                </label>
                <textarea
                  rows={3}
                  value={rlSummaryPrompt}
                  onChange={(e) => setRlSummaryPrompt(e.target.value)}
                  placeholder="Leave blank to use built-in JSON outcome/summary/reteach prompt..."
                  className="w-full rounded-xl border border-zinc-200 px-3.5 py-2 font-mono text-xs"
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-950 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-900 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save Prompts &amp; OCR Config
          </button>
        </form>
      )}

      {/* TAB 3: GENERAL SETTINGS & LIMITS */}
      {tab === 'general' && (
        <form
          onSubmit={handleSaveConfig}
          className="space-y-5 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs"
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
            <label className="flex items-center gap-3 rounded-xl border border-zinc-200 p-3.5 text-sm font-semibold text-zinc-800">
              <input
                type="checkbox"
                checked={usePromptCache}
                onChange={(e) => setUsePromptCache(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              Enable Prompt Caching (Anthropic ephemeral)
            </label>
            <label className="flex items-center gap-3 rounded-xl border border-zinc-200 p-3.5 text-sm font-semibold text-zinc-800">
              <input
                type="checkbox"
                checked={sendLeaveNotice}
                onChange={(e) => setSendLeaveNotice(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              Send Telegram Notice When Student Leaves Unfinished
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-700">
                Default Daily Message Limit (leave empty for Open / Unlimited)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={dailyLimitText}
                onChange={(e) => setDailyLimitText(e.target.value)}
                placeholder="10 (blank = Unlimited)"
                className="w-full rounded-xl border border-zinc-200 px-3.5 py-2 text-sm"
              />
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
          </div>

          {/* Skill Visibility Toggles & Direct Links */}
          <div className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-indigo-950">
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
                  className="flex items-center justify-between rounded-xl border border-zinc-200 bg-white px-3 py-2.5"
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

          {/* Reading & Listening Limits & Model Override */}
          <div className="grid gap-4 rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-700">
                R&amp;L Max Messages / Question
              </label>
              <input
                type="number"
                min={1}
                max={50}
                value={rlMaxPerQText}
                onChange={(e) => setRlMaxPerQText(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-700">
                R&amp;L Max Messages / Day
              </label>
              <input
                type="number"
                min={1}
                max={200}
                value={rlMaxPerDayText}
                onChange={(e) => setRlMaxPerDayText(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-700">
                R&amp;L AI Provider Override
              </label>
              <select
                value={rlProviderOverride}
                onChange={(e) => setRlProviderOverride(e.target.value as '' | AiProviderId)}
                className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm"
              >
                <option value="">Use Default Co-Teacher Route</option>
                <option value="anthropic">Anthropic</option>
                <option value="google">Google Gemini</option>
                <option value="openai">OpenAI</option>
                <option value="openrouter">OpenRouter</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-700">
                R&amp;L Model Override
              </label>
              <input
                type="text"
                value={rlModelOverride}
                onChange={(e) => setRlModelOverride(e.target.value)}
                placeholder="e.g. claude-sonnet-4-6"
                className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-950 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-900 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save General Settings
          </button>
        </form>
      )}

      {/* TAB: READING & LISTENING BANK */}
      {tab === 'rl-bank' && <AdminCoTeacherRLBankPanel />}

      {/* TAB 4: PAST-PAPER EXTRACTS BANK */}
      {tab === 'extracts' && (
        <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs">
          <p className="text-xs text-zinc-500">
            Replaces <code>coteacher_bank.json</code>. The Co-Teacher retrieves matching extracts by
            topic &amp; keyword overlap and never fabricates past papers.
          </p>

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
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-950 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-900 disabled:opacity-50"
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

          {extracts.length > 0 && (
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
                          className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800"
                        >
                          {tp}
                        </span>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteExtract(ext.id)}
                    className="rounded-lg p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
