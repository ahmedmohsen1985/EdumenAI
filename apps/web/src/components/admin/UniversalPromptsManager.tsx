'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type {
  PaperGraderIntegrityConfig,
  PaperGraderSkillVisibility,
  UniversalPaperSkill,
  UniversalPromptExerciseView,
  UniversalPromptSlot,
  UpsertUniversalPromptExercise
} from '@edumenai/shared';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Headphones,
  Loader2,
  Paperclip,
  PenTool,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import {
  createAdminUniversalPrompt,
  deleteAdminUniversalPrompt,
  fetchAdminPaperGraderIntegrity,
  fetchAdminUniversalPrompts,
  fetchPaperGraderVisibility,
  updateAdminPaperGraderIntegrity,
  updateAdminPaperGraderVisibility,
  updateAdminUniversalPrompt
} from '../../lib/paper-grader-api';
import { MarkSchemesManager } from '../paper-grader/MarkSchemesManager';

type TopTab = 'prompts' | 'mark-schemes';
type SkillFilterTab = 'ALL' | UniversalPaperSkill;

interface EditingCardState {
  exerciseId: string | 'NEW';
  draft: UpsertUniversalPromptExercise;
  activeSlotIndex: number;
  showSettings: boolean;
}

function defaultSlots(): UniversalPromptSlot[] {
  return [
    {
      key: 'rubric_and_anchors',
      label: 'Rubric and Anchors',
      role: 'rubric',
      content: ''
    },
    {
      key: 'marker_protocol',
      label: 'Marker Protocol',
      role: 'protocol',
      content: ''
    },
    {
      key: 'ocr_handwritten',
      label: 'OCR Handwritten',
      role: 'ocr',
      content: ''
    }
  ];
}

function toUpsertDraft(item: UniversalPromptExerciseView): UpsertUniversalPromptExercise {
  return {
    skill: item.skill,
    code: item.code,
    title: item.title,
    subtitle: item.subtitle ?? '',
    sortOrder: item.sortOrder,
    isActive: item.isActive,
    totalMarks: item.totalMarks,
    contentMax: item.contentMax ?? null,
    languageMax: item.languageMax ?? null,
    questionRange: item.questionRange ?? '',
    attachPdfToEvaluator: item.attachPdfToEvaluator,
    prompts: item.prompts.map((p) => ({ ...p }))
  };
}

function roleBadgeClass(role: UniversalPromptSlot['role'], isSelected: boolean): string {
  if (isSelected) {
    return 'border-brand-navy bg-brand-navy text-white shadow-sm';
  }
  switch (role) {
    case 'rubric':
      return 'border-emerald-200 bg-emerald-50/80 text-emerald-900 hover:border-emerald-400';
    case 'protocol':
      return 'border-sky-200 bg-sky-50/80 text-sky-900 hover:border-sky-400';
    case 'ocr':
      return 'border-amber-200 bg-amber-50/80 text-amber-900 hover:border-amber-400';
    default:
      return 'border-zinc-300 bg-white text-zinc-800 hover:border-zinc-500';
  }
}

export function UniversalPromptsManager(): React.ReactElement {
  const [activeTab, setActiveTab] = useState<TopTab>('prompts');
  const [skillTab, setSkillTab] = useState<SkillFilterTab>('ALL');
  const [items, setItems] = useState<UniversalPromptExerciseView[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditingCardState | null>(null);
  const [newSkillDraft, setNewSkillDraft] = useState<UniversalPaperSkill | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [visibilityBySkill, setVisibilityBySkill] = useState<
    Partial<Record<UniversalPaperSkill, PaperGraderSkillVisibility>>
  >({});
  const [isLoadingVisibility, setIsLoadingVisibility] = useState<boolean>(true);
  const [togglingSkill, setTogglingSkill] = useState<UniversalPaperSkill | null>(null);
  const [integrityConfig, setIntegrityConfig] = useState<PaperGraderIntegrityConfig | null>(null);
  const [togglingWritingIntegrity, setTogglingWritingIntegrity] = useState<boolean>(false);

  const loadVisibility = useCallback(async () => {
    setIsLoadingVisibility(true);
    try {
      const summary = await fetchPaperGraderVisibility();
      const map: Partial<Record<UniversalPaperSkill, PaperGraderSkillVisibility>> = {};
      for (const item of summary.skills) {
        map[item.skill] = item;
      }
      setVisibilityBySkill(map);
    } catch {
      // Visibility defaults remain usable if endpoint is temporarily unavailable
    } finally {
      setIsLoadingVisibility(false);
    }
  }, []);

  const loadIntegrity = useCallback(async () => {
    try {
      const cfg = await fetchAdminPaperGraderIntegrity();
      setIntegrityConfig(cfg);
    } catch {
      // Integrity defaults remain usable if endpoint is temporarily unavailable
    }
  }, []);

  const loadPrompts = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const list = await fetchAdminUniversalPrompts();
      setItems(list);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load universal prompts.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPrompts();
    void loadVisibility();
    void loadIntegrity();
  }, [loadPrompts, loadVisibility, loadIntegrity]);

  const handleToggleWritingIntegrity = async (): Promise<void> => {
    const writingItem = integrityConfig?.items.find((i) => i.skill === 'WRITING');
    const currentEnabled = writingItem?.integrityEnabled ?? false;
    const nextEnabled = !currentEnabled;
    setTogglingWritingIntegrity(true);
    setError(null);
    setStatusMessage(null);
    try {
      const updated = await updateAdminPaperGraderIntegrity('WRITING', nextEnabled);
      setIntegrityConfig((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.some((i) => i.skill === 'WRITING')
                ? prev.items.map((i) => (i.skill === 'WRITING' ? updated : i))
                : [...prev.items, updated]
            }
          : {
              globalAiDetectorEnabled: true,
              items: [updated]
            }
      );
      setStatusMessage(
        `Academic Integrity (Writing Paper Grader) is now ${
          updated.integrityEnabled ? 'Active' : 'Off'
        }.`
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Failed to update Writing Paper Grader integrity.'
      );
    } finally {
      setTogglingWritingIntegrity(false);
    }
  };

  const handleToggleSkillVisibility = async (skill: UniversalPaperSkill): Promise<void> => {
    const currentVisible = visibilityBySkill[skill]?.globalVisible ?? true;
    const nextVisible = !currentVisible;
    setTogglingSkill(skill);
    setError(null);
    setStatusMessage(null);
    try {
      const updated = await updateAdminPaperGraderVisibility(skill, nextVisible);
      setVisibilityBySkill((prev) => ({ ...prev, [skill]: updated }));
      const label =
        skill === 'WRITING' ? 'Writing' : skill === 'READING' ? 'Reading' : 'Listening';
      setStatusMessage(
        `${label} Full-Paper Grader is now ${
          updated.globalVisible ? 'visible to students' : 'hidden from students (Staff preview remains active)'
        }.`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update Full-Paper visibility.');
    } finally {
      setTogglingSkill(null);
    }
  };

  const openSlotEditor = (item: UniversalPromptExerciseView, slotIdx: number): void => {
    setNewSkillDraft(null);
    setError(null);
    setStatusMessage(null);
    if (
      editing &&
      editing.exerciseId === item.id &&
      !editing.showSettings &&
      editing.activeSlotIndex === slotIdx
    ) {
      setEditing(null);
      return;
    }

    if (editing && editing.exerciseId === item.id) {
      setEditing({
        ...editing,
        activeSlotIndex: slotIdx,
        showSettings: false
      });
      return;
    }

    setEditing({
      exerciseId: item.id,
      draft: toUpsertDraft(item),
      activeSlotIndex: slotIdx,
      showSettings: false
    });
  };

  const openSettingsEditor = (item: UniversalPromptExerciseView): void => {
    setNewSkillDraft(null);
    setError(null);
    setStatusMessage(null);
    if (editing && editing.exerciseId === item.id && editing.showSettings) {
      setEditing(null);
      return;
    }

    if (editing && editing.exerciseId === item.id) {
      setEditing({
        ...editing,
        showSettings: true
      });
      return;
    }

    setEditing({
      exerciseId: item.id,
      draft: toUpsertDraft(item),
      activeSlotIndex: 0,
      showSettings: true
    });
  };

  const addCustomSlot = (item: UniversalPromptExerciseView): void => {
    const baseDraft =
      editing && editing.exerciseId === item.id ? editing.draft : toUpsertDraft(item);
    const customIndex = baseDraft.prompts.filter((p) => p.role === 'custom').length + 1;
    const nextSlot: UniversalPromptSlot = {
      key: `custom_prompt_${Date.now().toString(36)}`,
      label: `Custom Rule ${customIndex}`,
      role: 'custom',
      content: ''
    };
    const nextPrompts = [...baseDraft.prompts, nextSlot];
    setNewSkillDraft(null);
    setEditing({
      exerciseId: item.id,
      draft: {
        ...baseDraft,
        prompts: nextPrompts
      },
      activeSlotIndex: nextPrompts.length - 1,
      showSettings: false
    });
  };

  const startCreateExercise = (skill: UniversalPaperSkill): void => {
    const skillCount = items.filter((i) => i.skill === skill).length;
    const nextNum = skillCount + 1;
    const isListening = skill === 'LISTENING';
    setNewSkillDraft(skill);
    setError(null);
    setStatusMessage(null);
    setEditing({
      exerciseId: 'NEW',
      draft: {
        skill,
        code: isListening ? `task${nextNum}` : `ex${nextNum}`,
        title: isListening ? `Task ${nextNum}` : `Exercise ${nextNum}`,
        subtitle: '',
        sortOrder: nextNum,
        isActive: true,
        totalMarks: skill === 'WRITING' ? 16 : isListening ? 8 : 15,
        contentMax: skill === 'WRITING' ? 8 : null,
        languageMax: skill === 'WRITING' ? 8 : null,
        questionRange: '',
        attachPdfToEvaluator: false,
        prompts: defaultSlots()
      },
      activeSlotIndex: 0,
      showSettings: true
    });
  };

  const saveEditingDraft = async (): Promise<void> => {
    if (!editing) return;
    setIsSaving(true);
    setError(null);
    setStatusMessage(null);
    try {
      const payload: UpsertUniversalPromptExercise = {
        ...editing.draft,
        code: editing.draft.code.trim().toLowerCase(),
        title: editing.draft.title.trim(),
        subtitle: editing.draft.subtitle?.trim() || null,
        questionRange: editing.draft.questionRange?.trim() || null,
        totalMarks: Math.max(1, Number(editing.draft.totalMarks) || 1),
        sortOrder: Math.max(0, Number(editing.draft.sortOrder) || 0),
        contentMax:
          editing.draft.contentMax === null || editing.draft.contentMax === undefined
            ? null
            : Math.max(0, Number(editing.draft.contentMax)),
        languageMax:
          editing.draft.languageMax === null || editing.draft.languageMax === undefined
            ? null
            : Math.max(0, Number(editing.draft.languageMax)),
        prompts: editing.draft.prompts.map((p, idx) => ({
          ...p,
          key: p.key.trim() || `slot_${idx + 1}`,
          label: p.label.trim() || `Prompt ${idx + 1}`,
          content: p.content
        }))
      };

      if (editing.exerciseId === 'NEW') {
        const created = await createAdminUniversalPrompt(payload);
        setItems((prev) => [...prev, created].sort((a, b) => a.sortOrder - b.sortOrder));
        setNewSkillDraft(null);
        setEditing({
          exerciseId: created.id,
          draft: toUpsertDraft(created),
          activeSlotIndex: 0,
          showSettings: false
        });
        setStatusMessage(`Added ${created.skill} · ${created.title} (${created.code}).`);
      } else {
        const updated = await updateAdminUniversalPrompt(editing.exerciseId, payload);
        setItems((prev) =>
          prev
            .map((item) => (item.id === updated.id ? updated : item))
            .sort((a, b) => a.sortOrder - b.sortOrder)
        );
        setEditing({
          ...editing,
          draft: toUpsertDraft(updated)
        });
        setStatusMessage(`Saved changes to ${updated.skill} · ${updated.title}.`);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save exercise prompt configuration.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteExercise = async (item: UniversalPromptExerciseView): Promise<void> => {
    if (!window.confirm(`Delete ${item.skill} · ${item.title} (${item.code})?`)) return;
    setDeletingId(item.id);
    setError(null);
    setStatusMessage(null);
    try {
      await deleteAdminUniversalPrompt(item.id);
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      if (editing?.exerciseId === item.id) {
        setEditing(null);
      }
      setStatusMessage(`Deleted ${item.skill} · ${item.title}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete universal exercise.');
    } finally {
      setDeletingId(null);
    }
  };

  const renderInlineEditor = (
    draft: UpsertUniversalPromptExercise,
    exerciseId: string | 'NEW',
    existingItem?: UniversalPromptExerciseView
  ): React.ReactElement => {
    if (!editing) return <></>;
    const currentSlot = draft.prompts[editing.activeSlotIndex] ?? draft.prompts[0];

    return (
      <div className="mt-4 space-y-4 rounded-2xl border border-zinc-900/10 bg-zinc-50/90 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setEditing((prev) => (prev ? { ...prev, showSettings: false } : null))
              }
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                !editing.showSettings
                  ? 'bg-brand-navy text-white'
                  : 'bg-white text-zinc-700 hover:bg-zinc-100'
              }`}
            >
              Prompt Slot Editor
            </button>
            <button
              type="button"
              onClick={() =>
                setEditing((prev) => (prev ? { ...prev, showSettings: true } : null))
              }
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold transition ${
                editing.showSettings
                  ? 'bg-brand-navy text-white'
                  : 'bg-white text-zinc-700 hover:bg-zinc-100'
              }`}
            >
              <SlidersHorizontal className="h-3 w-3" />
              Exercise Settings
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {existingItem && (
              <button
                type="button"
                disabled={deletingId === existingItem.id}
                onClick={() => void handleDeleteExercise(existingItem)}
                className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-white px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
              >
                {deletingId === existingItem.id ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Trash2 className="h-3 w-3" />
                )}
                Delete Exercise
              </button>
            )}
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void saveEditingDraft()}
              className="glass-btn-primary inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              {isSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {exerciseId === 'NEW' ? 'Create Exercise' : 'Save Changes'}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setNewSkillDraft(null);
              }}
              className="rounded-full p-1.5 text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900"
              title="Close editor"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {editing.showSettings ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700">
                  Exercise Code (e.g. ex1)
                </label>
                <input
                  type="text"
                  value={draft.code}
                  onChange={(e) =>
                    setEditing((prev) =>
                      prev ? { ...prev, draft: { ...prev.draft, code: e.target.value } } : null
                    )
                  }
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 font-mono text-xs font-bold outline-none focus:border-brand-gold"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-zinc-700">Title</label>
                <input
                  type="text"
                  value={draft.title}
                  onChange={(e) =>
                    setEditing((prev) =>
                      prev ? { ...prev, draft: { ...prev.draft, title: e.target.value } } : null
                    )
                  }
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold outline-none focus:border-brand-gold"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700">Sort Order</label>
                <input
                  type="number"
                  min={0}
                  value={draft.sortOrder}
                  onChange={(e) =>
                    setEditing((prev) =>
                      prev
                        ? {
                            ...prev,
                            draft: { ...prev.draft, sortOrder: Number(e.target.value) || 0 }
                          }
                        : null
                    )
                  }
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs outline-none focus:border-brand-gold"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-zinc-700">Subtitle</label>
                <input
                  type="text"
                  value={draft.subtitle ?? ''}
                  onChange={(e) =>
                    setEditing((prev) =>
                      prev ? { ...prev, draft: { ...prev.draft, subtitle: e.target.value } } : null
                    )
                  }
                  placeholder="Photo Description (~30–50 words)"
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs outline-none focus:border-brand-gold"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700">
                  Total Marks
                </label>
                <input
                  type="number"
                  min={1}
                  value={draft.totalMarks}
                  onChange={(e) =>
                    setEditing((prev) =>
                      prev
                        ? {
                            ...prev,
                            draft: { ...prev.draft, totalMarks: Number(e.target.value) || 1 }
                          }
                        : null
                    )
                  }
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-bold outline-none focus:border-brand-gold"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700">
                  Content / Lang Max
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={0}
                    placeholder="C"
                    value={draft.contentMax ?? ''}
                    onChange={(e) =>
                      setEditing((prev) =>
                        prev
                          ? {
                              ...prev,
                              draft: {
                                ...prev.draft,
                                contentMax:
                                  e.target.value === '' ? null : Number(e.target.value)
                              }
                            }
                          : null
                      )
                    }
                    className="w-1/2 rounded-xl border border-zinc-200 bg-white px-2 py-2 text-center text-xs outline-none"
                  />
                  <input
                    type="number"
                    min={0}
                    placeholder="L"
                    value={draft.languageMax ?? ''}
                    onChange={(e) =>
                      setEditing((prev) =>
                        prev
                          ? {
                              ...prev,
                              draft: {
                                ...prev.draft,
                                languageMax:
                                  e.target.value === '' ? null : Number(e.target.value)
                              }
                            }
                          : null
                      )
                    }
                    className="w-1/2 rounded-xl border border-zinc-200 bg-white px-2 py-2 text-center text-xs outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-700">
                  Question Range
                </label>
                <input
                  type="text"
                  placeholder="Q1–9"
                  value={draft.questionRange ?? ''}
                  onChange={(e) =>
                    setEditing((prev) =>
                      prev
                        ? { ...prev, draft: { ...prev.draft, questionRange: e.target.value } }
                        : null
                    )
                  }
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs outline-none focus:border-brand-gold"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-6 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-zinc-800">
                <input
                  type="checkbox"
                  checked={draft.attachPdfToEvaluator}
                  onChange={(e) =>
                    setEditing((prev) =>
                      prev
                        ? {
                            ...prev,
                            draft: { ...prev.draft, attachPdfToEvaluator: e.target.checked }
                          }
                        : null
                    )
                  }
                  className="h-4 w-4 rounded border-zinc-300 text-zinc-950"
                />
                Attach sliced PDF pages to Evaluator LLM (enable only when visual stimulus like EX1 Photo is needed)
              </label>

              <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-zinc-800">
                <input
                  type="checkbox"
                  checked={draft.isActive}
                  onChange={(e) =>
                    setEditing((prev) =>
                      prev ? { ...prev, draft: { ...prev.draft, isActive: e.target.checked } } : null
                    )
                  }
                  className="h-4 w-4 rounded border-zinc-300 text-zinc-950"
                />
                Active for Students
              </label>
            </div>
          </div>
        ) : (
          currentSlot && (
            <div className="space-y-3">
              {/* Sub-bar to quickly switch slots inside editor */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {draft.prompts.map((slot, idx) => (
                    <button
                      key={`${slot.key}-${idx}`}
                      type="button"
                      onClick={() =>
                        setEditing((prev) => (prev ? { ...prev, activeSlotIndex: idx } : null))
                      }
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${roleBadgeClass(
                        slot.role,
                        idx === editing.activeSlotIndex
                      )}`}
                    >
                      {slot.label}
                    </button>
                  ))}
                </div>

                {draft.prompts.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const removeIdx = editing.activeSlotIndex;
                      setEditing((prev) => {
                        if (!prev) return null;
                        const nextPrompts = prev.draft.prompts.filter((_, i) => i !== removeIdx);
                        return {
                          ...prev,
                          draft: { ...prev.draft, prompts: nextPrompts },
                          activeSlotIndex: Math.max(0, removeIdx - 1)
                        };
                      });
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 hover:underline"
                  >
                    <Trash2 className="h-3 w-3" /> Remove this prompt slot
                  </button>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-zinc-700">
                    Slot Label
                  </label>
                  <input
                    type="text"
                    value={currentSlot.label}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditing((prev) => {
                        if (!prev) return null;
                        return {
                          ...prev,
                          draft: {
                            ...prev.draft,
                            prompts: prev.draft.prompts.map((s, idx) =>
                              idx === prev.activeSlotIndex ? { ...s, label: val } : s
                            )
                          }
                        };
                      });
                    }}
                    className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold outline-none focus:border-brand-gold"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-zinc-700">
                    Pipeline Role
                  </label>
                  <select
                    value={currentSlot.role}
                    onChange={(e) => {
                      const role = e.target.value as UniversalPromptSlot['role'];
                      setEditing((prev) => {
                        if (!prev) return null;
                        return {
                          ...prev,
                          draft: {
                            ...prev.draft,
                            prompts: prev.draft.prompts.map((s, idx) =>
                              idx === prev.activeSlotIndex ? { ...s, role } : s
                            )
                          }
                        };
                      });
                    }}
                    className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-brand-gold"
                  >
                    <option value="rubric">Rubric and Anchors (Evaluator)</option>
                    <option value="protocol">Marker Protocol (Evaluator)</option>
                    <option value="ocr">OCR Handwritten (Stage 1 Vision)</option>
                    <option value="custom">Custom Prompt (Evaluator)</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-zinc-700">Slot Key</label>
                  <input
                    type="text"
                    value={currentSlot.key}
                    onChange={(e) => {
                      const key = e.target.value;
                      setEditing((prev) => {
                        if (!prev) return null;
                        return {
                          ...prev,
                          draft: {
                            ...prev.draft,
                            prompts: prev.draft.prompts.map((s, idx) =>
                              idx === prev.activeSlotIndex ? { ...s, key } : s
                            )
                          }
                        };
                      });
                    }}
                    className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-1.5 font-mono text-xs outline-none focus:border-brand-gold"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 flex flex-wrap items-center justify-between gap-1 text-xs font-semibold text-zinc-700">
                  <span>Prompt Instructions ({currentSlot.role.toUpperCase()})</span>
                  <span className="font-normal text-zinc-500">
                    Loaded ONLY when students select {draft.code.toUpperCase()}
                  </span>
                </label>
                <textarea
                  rows={10}
                  value={currentSlot.content}
                  onChange={(e) => {
                    const content = e.target.value;
                    setEditing((prev) => {
                      if (!prev) return null;
                      return {
                        ...prev,
                        draft: {
                          ...prev.draft,
                          prompts: prev.draft.prompts.map((s, idx) =>
                            idx === prev.activeSlotIndex ? { ...s, content } : s
                          )
                        }
                      };
                    });
                  }}
                  placeholder="Write detailed instructions for this stage..."
                  className="w-full rounded-2xl border border-zinc-200 bg-white p-3.5 font-mono text-xs leading-relaxed text-zinc-900 outline-none focus:border-brand-gold"
                />
              </div>
            </div>
          )
        )}
      </div>
    );
  };

  const renderSkillSection = (
    skill: UniversalPaperSkill,
    heading: string,
    subtitle: string,
    Icon: React.ComponentType<{ className?: string }>
  ): React.ReactElement => {
    const skillItems = items.filter((i) => i.skill === skill);

    return (
      <section className="glass-card rounded-3xl p-4 sm:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-navy text-white">
              <Icon className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-bold tracking-tight text-zinc-950">{heading}</h2>
              <p className="text-xs text-zinc-600">{subtitle}</p>
            </div>
          </div>

          <span className="glass-pill text-xs font-semibold">
            {skillItems.length} {skillItems.length === 1 ? 'Exercise' : 'Exercises'}
          </span>
        </div>

        <div className="space-y-3">
          {skillItems.map((item) => {
            const isEditingThis = editing?.exerciseId === item.id;
            const visiblePrompts = isEditingThis ? editing.draft.prompts : item.prompts;

            return (
              <div
                key={item.id}
                className={`rounded-2xl border p-4 transition ${
                  isEditingThis
                    ? 'border-zinc-950/30 bg-white shadow-sm'
                    : 'border-zinc-900/[0.08] bg-white/75 hover:bg-white'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {/* Left: Exercise Identity */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => openSettingsEditor(item)}
                      className="inline-flex items-center gap-2 rounded-xl border border-zinc-900/10 bg-brand-navy px-3 py-1.5 text-xs font-bold text-white transition hover:bg-brand-navyHover"
                    >
                      <span>{item.title}</span>
                      <span className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] uppercase">
                        {item.code}
                      </span>
                    </button>

                    <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-[11px] font-semibold text-zinc-700">
                      {item.totalMarks} marks
                      {item.questionRange ? ` · ${item.questionRange}` : ''}
                    </span>

                    {item.attachPdfToEvaluator && (
                      <span
                        title="Attaches sliced PDF pages to evaluator"
                        className="inline-flex items-center gap-1 rounded-full border border-brand-gold/40 bg-brand-gold/15 px-2 py-0.5 text-[11px] font-semibold text-brand-navy"
                      >
                        <Paperclip className="h-3 w-3" /> Visual PDF
                      </span>
                    )}

                    {!item.isActive && (
                      <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-[11px] font-semibold text-zinc-600">
                        Hidden
                      </span>
                    )}
                  </div>

                  {/* Right: Inline Prompt Pills + '+' Custom Slot Button */}
                  <div className="flex flex-wrap items-center gap-2">
                    {visiblePrompts.map((slot, idx) => (
                      <button
                        key={`${item.id}-${slot.key}-${idx}`}
                        type="button"
                        onClick={() => openSlotEditor(item, idx)}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${roleBadgeClass(
                          slot.role,
                          isEditingThis && !editing?.showSettings && editing?.activeSlotIndex === idx
                        )}`}
                      >
                        {slot.label}
                      </button>
                    ))}

                    <button
                      type="button"
                      onClick={() => addCustomSlot(item)}
                      title="Add custom prompt slot to this exercise"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-zinc-900/15 bg-white text-zinc-800 shadow-sm transition hover:border-brand-navy hover:bg-brand-navy hover:text-white"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {item.subtitle && (
                  <p className="mt-2 text-xs text-zinc-500">{item.subtitle}</p>
                )}

                {isEditingThis && editing && renderInlineEditor(editing.draft, item.id, item)}
              </div>
            );
          })}

          {newSkillDraft === skill && editing?.exerciseId === 'NEW' && (
            <div className="rounded-2xl border-2 border-dashed border-zinc-900/20 bg-white p-4">
              <div className="mb-2 flex items-center gap-2 text-xs font-bold text-zinc-900">
                <Sparkles className="h-4 w-4 text-emerald-600" /> New {skill} Universal Exercise
              </div>
              {renderInlineEditor(editing.draft, 'NEW')}
            </div>
          )}

          {/* Bottom Full-Width Add Button matching Wireframe */}
          <button
            type="button"
            onClick={() => startCreateExercise(skill)}
            className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-zinc-900/20 bg-white/60 py-3 text-xs font-bold text-zinc-800 transition hover:border-brand-navy hover:bg-white"
          >
            <Plus className="h-4 w-4" />
            Add {skill === 'WRITING' ? 'Writing' : skill === 'LISTENING' ? 'Listening' : 'Reading'}{' '}
            {skill === 'LISTENING' ? 'Task' : 'Exercise'} Universal Prompts
          </button>
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-6">
      {/* Page Header & Top Tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-950">
            Universal Prompts & Mark Schemes
          </h1>
          <p className="mt-1 text-sm text-zinc-600">
            Manage per-exercise OCR, Marker Protocol, and Rubric prompts so Full-Paper grading
            only pays tokens for exercises the student selects.
          </p>
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-2">
          <div className="flex max-w-full flex-wrap gap-1 rounded-2xl border border-zinc-900/10 bg-white/80 p-1 shadow-sm sm:inline-flex sm:rounded-full">
            <button
              type="button"
              onClick={() => setActiveTab('prompts')}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                activeTab === 'prompts'
                  ? 'bg-brand-navy text-white'
                  : 'text-zinc-600 hover:text-zinc-950'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              Universal Prompts
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('mark-schemes')}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                activeTab === 'mark-schemes'
                  ? 'bg-brand-navy text-white'
                  : 'text-zinc-600 hover:text-zinc-950'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              Reading & Listening Mark Schemes
            </button>
          </div>

          {activeTab === 'prompts' && (
            <button
              type="button"
              onClick={() => {
                void loadPrompts();
                void loadVisibility();
                void loadIntegrity();
              }}
              disabled={isLoading}
              title="Refresh prompts"
              className="glass-btn-secondary !rounded-full !px-3.5 !py-2 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}
        </div>
      </div>

      {/* Global Student Visibility Controls */}
      <section className="glass-card rounded-3xl p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold tracking-tight text-brand-navy">
              Student Visibility Controls
            </h2>
            <p className="text-xs text-zinc-600">
              Show or hide each Full-Paper Grader skill on the Student Portal. Admins and Instructors can always preview hidden skills.
            </p>
          </div>
          {isLoadingVisibility && (
            <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Syncing visibility...
            </span>
          )}
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          {(
            [
              { skill: 'WRITING' as const, label: 'Writing', code: '9280/W', Icon: PenTool },
              { skill: 'READING' as const, label: 'Reading', code: '9280/R', Icon: BookOpen },
              { skill: 'LISTENING' as const, label: 'Listening', code: '9280/L', Icon: Headphones }
            ] as const
          ).map(({ skill, label, code, Icon }) => {
            const vis = visibilityBySkill[skill];
            const isVisible = vis ? vis.globalVisible : true;
            const isBusy = togglingSkill === skill;

            return (
              <div
                key={skill}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-900/[0.08] bg-white/80 px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white">
                    <Icon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-bold text-zinc-950">{label}</span>
                      <span className="font-mono text-[10px] font-semibold text-zinc-500">
                        {code}
                      </span>
                    </div>
                    <span
                      className={`mt-0.5 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                        isVisible
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border-amber-300 bg-amber-50 text-amber-900'
                      }`}
                    >
                      {isVisible ? (
                        <Eye className="h-3 w-3" />
                      ) : (
                        <EyeOff className="h-3 w-3" />
                      )}
                      {isVisible ? 'Visible to Students' : 'Hidden from Students'}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isBusy || isLoadingVisibility}
                  onClick={() => void handleToggleSkillVisibility(skill)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                    isVisible
                      ? 'border-zinc-300 bg-white text-zinc-800 hover:border-amber-400 hover:bg-amber-50 hover:text-amber-950'
                      : 'border-brand-navy bg-brand-navy text-white hover:bg-brand-navyHover'
                  }`}
                >
                  {isBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isVisible ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                  {isVisible ? 'Hide' : 'Show'}
                </button>
              </div>
            );
          })}
        </div>

        {/* Academic Integrity (Writing Paper Grader) Toggle */}
        {(() => {
          const writingIntegrity = integrityConfig?.items.find((i) => i.skill === 'WRITING');
          const integrityActive = writingIntegrity?.integrityEnabled ?? false;
          const globalDetectorOff = integrityConfig
            ? !integrityConfig.globalAiDetectorEnabled
            : false;

          return (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-900/[0.08] bg-white/80 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white">
                  <ShieldCheck className="h-4 w-4 text-brand-goldLight" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-zinc-950">
                      Academic Integrity (Writing Paper Grader)
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                        integrityActive
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border-zinc-200 bg-zinc-100 text-zinc-600'
                      }`}
                    >
                      {integrityActive ? 'Active' : 'Off'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-600">
                    Controls background AI content screening for Self-Study &amp; Admin Partner
                    API Writing Full-Paper submissions. Instructors manage their own Writing
                    Full-Paper AI Detection opt-in independently under Instructor → Full-Paper
                    Grader.
                  </p>
                  {globalDetectorOff && (
                    <p className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-900">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                      Global AI Detector is currently turned off in Platform Integrity settings — Self-Study &amp; Admin Partner Writing screening will be skipped until Global AI Detector is enabled.
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                disabled={togglingWritingIntegrity || !integrityConfig}
                onClick={() => void handleToggleWritingIntegrity()}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                  integrityActive
                    ? 'border-zinc-300 bg-white text-zinc-800 hover:border-amber-400 hover:bg-amber-50 hover:text-amber-950'
                    : 'border-brand-navy bg-brand-navy text-white hover:bg-brand-navyHover'
                }`}
              >
                {togglingWritingIntegrity ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                {integrityActive ? 'Turn Off' : 'Turn On'}
              </button>
            </div>
          );
        })()}
      </section>

      {activeTab === 'mark-schemes' ? (
        <MarkSchemesManager scope="admin" />
      ) : (
        <div className="space-y-6">
          {error && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50/90 px-4 py-3 text-sm text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {statusMessage && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 text-sm text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>{statusMessage}</span>
            </div>
          )}

          {isLoading ? (
            <div className="glass-card flex items-center justify-center rounded-3xl py-20 text-sm text-zinc-600">
              <Loader2 className="mr-2.5 h-5 w-5 animate-spin" /> Loading Universal Paper
              Prompts...
            </div>
          ) : (
            <div className="space-y-6">
              {/* Skill Tab Bar */}
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: 'ALL', label: 'All Papers' },
                    { id: 'WRITING', label: 'Writing (9280/W)' },
                    { id: 'READING', label: 'Reading (9280/R)' },
                    { id: 'LISTENING', label: 'Listening (9280/L)' }
                  ] as const
                ).map((tab) => {
                  const count =
                    tab.id === 'ALL'
                      ? items.length
                      : items.filter((i) => i.skill === tab.id).length;
                  const active = skillTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setSkillTab(tab.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'border-brand-navy bg-brand-navy text-white shadow-sm'
                          : 'border-zinc-900/10 bg-white/80 text-zinc-700 hover:border-zinc-900/25 hover:bg-white'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                          active ? 'bg-white/20 text-white' : 'bg-zinc-100 text-zinc-600'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {(skillTab === 'ALL' || skillTab === 'WRITING') &&
                renderSkillSection(
                  'WRITING',
                  'Writing',
                  'Oxford AQA 9280/W — Click any prompt pill to edit Rubric & Anchors, Marker Protocol, or OCR Handwritten rules.',
                  PenTool
                )}
              {(skillTab === 'ALL' || skillTab === 'READING') &&
                renderSkillSection(
                  'READING',
                  'Reading',
                  'Oxford AQA 9280/R — Per-section OCR & evaluation prompts paired dynamically with Reading Mark Schemes.',
                  BookOpen
                )}
              {(skillTab === 'ALL' || skillTab === 'LISTENING') &&
                renderSkillSection(
                  'LISTENING',
                  'Listening',
                  'Oxford AQA 9280/L — Tasks 1–5 (40 marks): sound-based spelling, right-speaker/right-time distractor rules & OCR extraction.',
                  Headphones
                )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
