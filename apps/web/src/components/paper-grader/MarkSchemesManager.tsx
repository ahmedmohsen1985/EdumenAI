'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ReadingMarkSchemeQuestion,
  ReadingMarkSchemeSection,
  ReadingMarkSchemeView,
  UpsertReadingMarkScheme
} from '@edumenai/shared';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileUp,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2
} from 'lucide-react';
import {
  createMarkScheme,
  deleteMarkScheme,
  extractMarkSchemeFromPdf,
  fetchMarkSchemes,
  type MarkSchemeScope,
  updateMarkScheme
} from '../../lib/paper-grader-api';

interface MarkSchemesManagerProps {
  scope: MarkSchemeScope;
}

const QUESTION_TYPES: Array<{ value: ReadingMarkSchemeQuestion['questionType']; label: string }> = [
  { value: 'short_answer', label: 'Short Answer' },
  { value: 'mcq', label: 'Single MCQ' },
  { value: 'multi_mcq', label: 'Multi MCQ' },
  { value: 'vocabulary', label: 'Vocabulary / Meaning' },
  { value: 'inference', label: 'Inference / Explain' },
  { value: 'list', label: 'List / Identify' }
];

function createEmptyDraft(): UpsertReadingMarkScheme {
  return {
    title: '',
    paperCode: '',
    examSession: '',
    totalMarks: 60,
    isActive: true,
    sections: [
      {
        exerciseCode: 'ex1',
        title: 'Exercise 1 — Comprehension',
        textTitle: '',
        maxMarks: 15,
        questions: [
          {
            qNum: '1',
            marks: 1,
            topic: 'Detail Retrieval',
            questionType: 'short_answer',
            acceptedAnswers: [],
            markingGuidance: ''
          }
        ]
      }
    ]
  };
}

function toDraftFromView(view: ReadingMarkSchemeView): UpsertReadingMarkScheme {
  return {
    title: view.title,
    paperCode: view.paperCode,
    examSession: view.examSession ?? '',
    totalMarks: view.totalMarks,
    isActive: view.isActive,
    sections: view.sections.map((sec) => ({
      exerciseCode: sec.exerciseCode,
      title: sec.title,
      textTitle: sec.textTitle,
      maxMarks: sec.maxMarks,
      questions: sec.questions.map((q) => ({
        qNum: q.qNum,
        marks: q.marks,
        topic: q.topic,
        questionType: q.questionType,
        acceptedAnswers: [...q.acceptedAnswers],
        markingGuidance: q.markingGuidance
      }))
    }))
  };
}

export function MarkSchemesManager({ scope }: MarkSchemesManagerProps): React.ReactElement {
  const [schemes, setSchemes] = useState<ReadingMarkSchemeView[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [draft, setDraft] = useState<UpsertReadingMarkScheme>(createEmptyDraft());
  const [expandedSections, setExpandedSections] = useState<Record<number, boolean>>({ 0: true });

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const pdfInputRef = useRef<HTMLInputElement | null>(null);

  const loadSchemes = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const list = await fetchMarkSchemes(scope);
      setSchemes(list);
      if (list.length > 0 && !selectedId && !isCreating) {
        const first = list[0];
        setSelectedId(first.id);
        setDraft(toDraftFromView(first));
        setExpandedSections({ 0: true });
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load Reading & Listening mark schemes.');
    } finally {
      setIsLoading(false);
    }
  }, [scope, selectedId, isCreating]);

  useEffect(() => {
    void loadSchemes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  const selectedScheme = schemes.find((s) => s.id === selectedId) ?? null;
  const isOfficialLocked =
    !isCreating && scope === 'instructor' && selectedScheme !== null && !selectedScheme.ownerId;

  const selectScheme = (scheme: ReadingMarkSchemeView): void => {
    setIsCreating(false);
    setSelectedId(scheme.id);
    setDraft(toDraftFromView(scheme));
    setExpandedSections({ 0: true });
    setError(null);
    setStatusMessage(null);
  };

  const startNewScheme = (): void => {
    setIsCreating(true);
    setSelectedId(null);
    setDraft(createEmptyDraft());
    setExpandedSections({ 0: true });
    setError(null);
    setStatusMessage(null);
  };

  const cloneOfficialScheme = (scheme: ReadingMarkSchemeView): void => {
    const cloned = toDraftFromView(scheme);
    cloned.title = `${scheme.title} (Custom Copy)`;
    setIsCreating(true);
    setSelectedId(null);
    setDraft(cloned);
    setExpandedSections({ 0: true });
    setError(null);
    setStatusMessage('Cloned official mark scheme as a new private draft. Edit and save below.');
  };

  const handleExtractPdf = async (file: File): Promise<void> => {
    setIsExtracting(true);
    setError(null);
    setStatusMessage(null);
    try {
      const extracted = await extractMarkSchemeFromPdf(scope, file);
      setIsCreating(true);
      setSelectedId(null);
      setDraft({
        ...extracted,
        examSession: extracted.examSession ?? '',
        isActive: true
      });
      const openMap: Record<number, boolean> = {};
      extracted.sections.forEach((_, idx) => {
        openMap[idx] = idx === 0;
      });
      setExpandedSections(openMap);
      setStatusMessage(
        `Extracted "${extracted.title}" (${extracted.sections.length} sections, ${extracted.totalMarks} marks) from ${file.name}. Review & Save to publish.`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'PDF extraction failed.');
    } finally {
      setIsExtracting(false);
      if (pdfInputRef.current) {
        pdfInputRef.current.value = '';
      }
    }
  };

  const recalculateTotals = (nextSections: ReadingMarkSchemeSection[]): number => {
    return nextSections.reduce((sum, sec) => sum + Math.max(0, Number(sec.maxMarks) || 0), 0);
  };

  const updateSection = (
    secIdx: number,
    updater: (prev: ReadingMarkSchemeSection) => ReadingMarkSchemeSection
  ): void => {
    setDraft((prev) => {
      const sections = prev.sections.map((sec, idx) => (idx === secIdx ? updater(sec) : sec));
      return {
        ...prev,
        sections
      };
    });
  };

  const addSection = (): void => {
    setDraft((prev) => {
      const nextNum = prev.sections.length + 1;
      const sections = [
        ...prev.sections,
        {
          exerciseCode: `ex${nextNum}`,
          title: `Exercise ${nextNum}`,
          textTitle: '',
          maxMarks: 15,
          questions: []
        }
      ];
      return {
        ...prev,
        sections,
        totalMarks: recalculateTotals(sections)
      };
    });
    setExpandedSections((prev) => ({ ...prev, [draft.sections.length]: true }));
  };

  const removeSection = (secIdx: number): void => {
    if (draft.sections.length <= 1) return;
    setDraft((prev) => {
      const sections = prev.sections.filter((_, idx) => idx !== secIdx);
      return {
        ...prev,
        sections,
        totalMarks: recalculateTotals(sections)
      };
    });
  };

  const addQuestion = (secIdx: number): void => {
    updateSection(secIdx, (sec) => {
      const nextQNum = String(sec.questions.length + 1);
      return {
        ...sec,
        questions: [
          ...sec.questions,
          {
            qNum: nextQNum,
            marks: 1,
            topic: 'Comprehension',
            questionType: 'short_answer',
            acceptedAnswers: [],
            markingGuidance: ''
          }
        ]
      };
    });
  };

  const handleSave = async (): Promise<void> => {
    if (isOfficialLocked) return;
    setIsSaving(true);
    setError(null);
    setStatusMessage(null);
    try {
      const payload: UpsertReadingMarkScheme = {
        ...draft,
        title: draft.title.trim(),
        paperCode: draft.paperCode.trim(),
        examSession: draft.examSession?.trim() || null,
        totalMarks: Math.max(1, Number(draft.totalMarks) || 60),
        sections: draft.sections.map((sec) => ({
          ...sec,
          exerciseCode: sec.exerciseCode.trim().toLowerCase(),
          maxMarks: Math.max(1, Number(sec.maxMarks) || 1),
          questions: sec.questions.map((q) => ({
            ...q,
            qNum: q.qNum.trim(),
            marks: Math.max(1, Number(q.marks) || 1),
            acceptedAnswers: q.acceptedAnswers.map((a) => a.trim()).filter(Boolean)
          }))
        }))
      };

      let saved: ReadingMarkSchemeView;
      if (isCreating || !selectedId) {
        saved = await createMarkScheme(scope, payload);
        setSchemes((prev) => [saved, ...prev]);
        setIsCreating(false);
        setSelectedId(saved.id);
        setDraft(toDraftFromView(saved));
        setStatusMessage(`Created "${saved.title}" successfully.`);
      } else {
        saved = await updateMarkScheme(scope, selectedId, payload);
        setSchemes((prev) => prev.map((item) => (item.id === saved.id ? saved : item)));
        setDraft(toDraftFromView(saved));
        setStatusMessage(`Saved changes to "${saved.title}".`);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save mark scheme.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (scheme: ReadingMarkSchemeView): Promise<void> => {
    if (!window.confirm(`Delete Mark Scheme "${scheme.title}"?`)) return;
    setDeletingId(scheme.id);
    setError(null);
    setStatusMessage(null);
    try {
      await deleteMarkScheme(scope, scheme.id);
      const remaining = schemes.filter((s) => s.id !== scheme.id);
      setSchemes(remaining);
      if (selectedId === scheme.id) {
        if (remaining.length > 0) {
          selectScheme(remaining[0]);
        } else {
          startNewScheme();
        }
      }
      setStatusMessage(`Deleted "${scheme.title}".`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete mark scheme.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Top Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-zinc-950">
            Reading & Listening Mark Schemes Library
          </h2>
          <p className="mt-0.5 text-sm text-zinc-600">
            {scope === 'admin'
              ? 'Manage official platform Reading & Listening mark schemes visible to all students and instructors, or auto-extract from an Oxford AQA Reading (9280/R) or Listening (9280/L) MS PDF.'
              : 'View official Reading & Listening mark schemes and create private mark schemes for your enrolled students.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={pdfInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleExtractPdf(file);
            }}
          />
          <button
            type="button"
            disabled={isExtracting}
            onClick={() => pdfInputRef.current?.click()}
            className="glass-btn-secondary inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold"
          >
            {isExtracting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Extracting MS PDF...
              </>
            ) : (
              <>
                <FileUp className="h-3.5 w-3.5 text-emerald-700" />
                Upload MS PDF (Auto-Extract)
              </>
            )}
          </button>

          <button
            type="button"
            onClick={startNewScheme}
            className="glass-btn-primary inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5" />
            New Mark Scheme
          </button>

          <button
            type="button"
            onClick={() => void loadSchemes()}
            disabled={isLoading}
            title="Refresh mark schemes"
            className="glass-btn-secondary !rounded-full !px-3.5 !py-2 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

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

      {/* Main Split View: Left list + Right editor */}
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        {/* Left List */}
        <div className="glass-card space-y-2.5 rounded-3xl p-4">
          <div className="flex items-center justify-between px-1 pb-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Saved Schemes ({schemes.length})
            </span>
          </div>

          {isLoading ? (
            <div className="flex items-center justify-center py-12 text-xs text-zinc-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading schemes...
            </div>
          ) : schemes.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-300 px-4 py-8 text-center text-xs text-zinc-500">
              No Reading or Listening mark schemes yet. Upload an official MS PDF or create one manually.
            </div>
          ) : (
            <div className="space-y-2">
              {schemes.map((scheme) => {
                const isSelected = !isCreating && selectedId === scheme.id;
                const isOfficial = !scheme.ownerId;
                return (
                  <button
                    key={scheme.id}
                    type="button"
                    onClick={() => selectScheme(scheme)}
                    className={`w-full rounded-2xl border p-3.5 text-left transition ${
                      isSelected
                        ? 'border-brand-navy bg-brand-navy text-white shadow-sm'
                        : 'border-zinc-900/[0.08] bg-white/70 text-zinc-900 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-bold leading-snug">{scheme.title}</span>
                      {!scheme.isActive && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            isSelected ? 'bg-white/20 text-white' : 'bg-zinc-200 text-zinc-700'
                          }`}
                        >
                          Inactive
                        </span>
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono font-semibold ${
                          isSelected ? 'bg-white/15 text-white' : 'bg-zinc-100 text-zinc-700'
                        }`}
                      >
                        {scheme.paperCode}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-medium ${
                          isOfficial
                            ? isSelected
                              ? 'bg-emerald-500/25 text-emerald-200'
                              : 'bg-emerald-50 text-emerald-800'
                            : isSelected
                            ? 'bg-sky-500/25 text-sky-200'
                            : 'bg-sky-50 text-sky-800'
                        }`}
                      >
                        {isOfficial ? 'Official' : scheme.ownerName || 'Private'}
                      </span>
                      <span className={isSelected ? 'text-zinc-300' : 'text-zinc-500'}>
                        · {scheme.totalMarks} marks
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Editor */}
        <div className="glass-card space-y-5 rounded-3xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-900/[0.06] pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-navy text-white">
                <BookOpen className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-base font-bold text-zinc-950">
                  {isCreating
                    ? 'New Mark Scheme Draft'
                    : selectedScheme?.title || 'Edit Mark Scheme'}
                </h3>
                <p className="text-xs text-zinc-500">
                  {isOfficialLocked
                    ? 'Official platform mark scheme (read-only for instructors). Clone it to customize.'
                    : 'Configure paper metadata, exercises, and question-level accepted answers.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isOfficialLocked && selectedScheme && (
                <button
                  type="button"
                  onClick={() => cloneOfficialScheme(selectedScheme)}
                  className="glass-btn-secondary inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Clone to Customize
                </button>
              )}

              {!isCreating && selectedScheme && !isOfficialLocked && (
                <button
                  type="button"
                  disabled={deletingId === selectedScheme.id}
                  onClick={() => void handleDelete(selectedScheme)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                >
                  {deletingId === selectedScheme.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Delete
                </button>
              )}

              {!isOfficialLocked && (
                <button
                  type="button"
                  disabled={isSaving || !draft.title.trim() || !draft.paperCode.trim()}
                  onClick={() => void handleSave()}
                  className="glass-btn-primary inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {isSaving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  {isCreating ? 'Create Scheme' : 'Save Changes'}
                </button>
              )}
            </div>
          </div>

          {isOfficialLocked && (
            <div className="flex items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-900">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>
                Official schemes are managed by Platform Admins. Click{' '}
                <strong>Clone to Customize</strong> if you want your own editable version.
              </span>
            </div>
          )}

          {/* Paper Metadata */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-zinc-700">
                Scheme Title
              </label>
              <input
                type="text"
                disabled={isOfficialLocked}
                value={draft.title}
                onChange={(e) => setDraft((p) => ({ ...p, title: e.target.value }))}
                placeholder="Oxford AQA 9280/R or 9280/L — June 2026"
                className="w-full rounded-xl border border-zinc-900/10 bg-white/80 px-3 py-2 text-sm text-zinc-950 outline-none focus:border-brand-gold disabled:bg-zinc-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-700">
                Paper Code
              </label>
              <input
                type="text"
                disabled={isOfficialLocked}
                value={draft.paperCode}
                onChange={(e) => setDraft((p) => ({ ...p, paperCode: e.target.value }))}
                placeholder="Jun26/9280/R or Jun26/9280/L"
                className="w-full rounded-xl border border-zinc-900/10 bg-white/80 px-3 py-2 font-mono text-sm text-zinc-950 outline-none focus:border-brand-gold disabled:bg-zinc-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-700">
                Exam Session
              </label>
              <input
                type="text"
                disabled={isOfficialLocked}
                value={draft.examSession ?? ''}
                onChange={(e) => setDraft((p) => ({ ...p, examSession: e.target.value }))}
                placeholder="June 2026"
                className="w-full rounded-xl border border-zinc-900/10 bg-white/80 px-3 py-2 text-sm text-zinc-950 outline-none focus:border-brand-gold disabled:bg-zinc-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-900/[0.06] bg-white/60 px-4 py-3">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <label className="text-xs font-semibold text-zinc-700">Total Marks:</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  disabled={isOfficialLocked}
                  value={draft.totalMarks}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, totalMarks: Number(e.target.value) || 1 }))
                  }
                  className="w-20 rounded-lg border border-zinc-900/10 bg-white px-2.5 py-1 text-center text-sm font-bold text-zinc-950 outline-none disabled:bg-zinc-100"
                />
              </div>

              {!isOfficialLocked && (
                <button
                  type="button"
                  onClick={() =>
                    setDraft((p) => ({ ...p, totalMarks: Math.max(1, recalculateTotals(p.sections)) }))
                  }
                  className="inline-flex items-center gap-1 rounded-full border border-zinc-900/10 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  <Sparkles className="h-3 w-3 text-emerald-600" /> Sum Section Marks
                </button>
              )}
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-zinc-700">
              <input
                type="checkbox"
                disabled={isOfficialLocked}
                checked={draft.isActive}
                onChange={(e) => setDraft((p) => ({ ...p, isActive: e.target.checked }))}
                className="h-4 w-4 rounded border-zinc-300 text-zinc-950 focus:ring-zinc-950"
              />
              Active for Students
            </label>
          </div>

          {/* Sections & Questions */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-zinc-900">
                Paper Sections ({draft.sections.length})
              </h4>
              {!isOfficialLocked && (
                <button
                  type="button"
                  onClick={addSection}
                  className="glass-btn-secondary inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Section
                </button>
              )}
            </div>

            {draft.sections.map((sec, secIdx) => {
              const isOpen = !!expandedSections[secIdx];
              return (
                <div
                  key={`${sec.exerciseCode}-${secIdx}`}
                  className="rounded-2xl border border-zinc-900/[0.08] bg-white/75"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSections((prev) => ({ ...prev, [secIdx]: !prev[secIdx] }))
                      }
                      className="flex items-center gap-2 text-left"
                    >
                      {isOpen ? (
                        <ChevronDown className="h-4 w-4 text-zinc-500" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-zinc-500" />
                      )}
                      <span className="rounded-md bg-brand-navy px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-white">
                        {sec.exerciseCode}
                      </span>
                      <span className="text-sm font-bold text-zinc-900">
                        {sec.title || sec.exerciseCode.toUpperCase()}
                      </span>
                      {sec.textTitle && (
                        <span className="text-xs text-zinc-500">— {sec.textTitle}</span>
                      )}
                    </button>

                    <div className="flex items-center gap-2 text-xs text-zinc-600">
                      <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 font-semibold">
                        {sec.questions.length} Qs · {sec.maxMarks} marks
                      </span>
                      {!isOfficialLocked && draft.sections.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeSection(secIdx)}
                          className="rounded-lg p-1 text-rose-600 hover:bg-rose-50"
                          title="Remove section"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isOpen && (
                    <div className="space-y-4 border-t border-zinc-900/[0.06] p-4">
                      <div className="grid gap-3 sm:grid-cols-4">
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-zinc-600">
                            Exercise Code
                          </label>
                          <input
                            type="text"
                            disabled={isOfficialLocked}
                            value={sec.exerciseCode}
                            onChange={(e) =>
                              updateSection(secIdx, (s) => ({ ...s, exerciseCode: e.target.value }))
                            }
                            className="w-full rounded-lg border border-zinc-900/10 bg-white px-2.5 py-1.5 font-mono text-xs outline-none disabled:bg-zinc-100"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-[11px] font-semibold text-zinc-600">
                            Section Title / Passage
                          </label>
                          <input
                            type="text"
                            disabled={isOfficialLocked}
                            value={sec.textTitle || sec.title}
                            onChange={(e) =>
                              updateSection(secIdx, (s) => ({
                                ...s,
                                title: e.target.value,
                                textTitle: e.target.value
                              }))
                            }
                            className="w-full rounded-lg border border-zinc-900/10 bg-white px-2.5 py-1.5 text-xs outline-none disabled:bg-zinc-100"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-zinc-600">
                            Max Marks
                          </label>
                          <input
                            type="number"
                            min={1}
                            disabled={isOfficialLocked}
                            value={sec.maxMarks}
                            onChange={(e) =>
                              updateSection(secIdx, (s) => ({
                                ...s,
                                maxMarks: Number(e.target.value) || 1
                              }))
                            }
                            className="w-full rounded-lg border border-zinc-900/10 bg-white px-2.5 py-1.5 text-xs font-semibold outline-none disabled:bg-zinc-100"
                          />
                        </div>
                      </div>

                      {/* Questions Table/Cards */}
                      <div className="space-y-2.5">
                        {sec.questions.map((q, qIdx) => (
                          <div
                            key={`${secIdx}-q-${qIdx}`}
                            className="rounded-xl border border-zinc-900/[0.07] bg-zinc-50/70 p-3"
                          >
                            <div className="grid gap-2 sm:grid-cols-[72px_68px_1fr_130px_32px]">
                              <div>
                                <label className="mb-0.5 block text-[10px] font-semibold text-zinc-500">
                                  Q#
                                </label>
                                <input
                                  type="text"
                                  disabled={isOfficialLocked}
                                  value={q.qNum}
                                  onChange={(e) =>
                                    updateSection(secIdx, (s) => ({
                                      ...s,
                                      questions: s.questions.map((item, i) =>
                                        i === qIdx ? { ...item, qNum: e.target.value } : item
                                      )
                                    }))
                                  }
                                  className="w-full rounded-lg border border-zinc-200 bg-white px-2 py-1 font-mono text-xs font-bold outline-none disabled:bg-zinc-100"
                                />
                              </div>

                              <div>
                                <label className="mb-0.5 block text-[10px] font-semibold text-zinc-500">
                                  Marks
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  disabled={isOfficialLocked}
                                  value={q.marks}
                                  onChange={(e) =>
                                    updateSection(secIdx, (s) => ({
                                      ...s,
                                      questions: s.questions.map((item, i) =>
                                        i === qIdx
                                          ? { ...item, marks: Number(e.target.value) || 1 }
                                          : item
                                      )
                                    }))
                                  }
                                  className="w-full rounded-lg border border-zinc-200 bg-white px-2 py-1 text-xs font-semibold outline-none disabled:bg-zinc-100"
                                />
                              </div>

                              <div>
                                <label className="mb-0.5 block text-[10px] font-semibold text-zinc-500">
                                  Topic / Skill Focus
                                </label>
                                <input
                                  type="text"
                                  disabled={isOfficialLocked}
                                  value={q.topic}
                                  onChange={(e) =>
                                    updateSection(secIdx, (s) => ({
                                      ...s,
                                      questions: s.questions.map((item, i) =>
                                        i === qIdx ? { ...item, topic: e.target.value } : item
                                      )
                                    }))
                                  }
                                  className="w-full rounded-lg border border-zinc-200 bg-white px-2 py-1 text-xs outline-none disabled:bg-zinc-100"
                                />
                              </div>

                              <div>
                                <label className="mb-0.5 block text-[10px] font-semibold text-zinc-500">
                                  Type
                                </label>
                                <select
                                  disabled={isOfficialLocked}
                                  value={q.questionType}
                                  onChange={(e) =>
                                    updateSection(secIdx, (s) => ({
                                      ...s,
                                      questions: s.questions.map((item, i) =>
                                        i === qIdx
                                          ? {
                                              ...item,
                                              questionType: e.target
                                                .value as ReadingMarkSchemeQuestion['questionType']
                                            }
                                          : item
                                      )
                                    }))
                                  }
                                  className="w-full rounded-lg border border-zinc-200 bg-white px-2 py-1 text-xs outline-none disabled:bg-zinc-100"
                                >
                                  {QUESTION_TYPES.map((t) => (
                                    <option key={t.value} value={t.value}>
                                      {t.label}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="flex items-end justify-end">
                                {!isOfficialLocked && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateSection(secIdx, (s) => ({
                                        ...s,
                                        questions: s.questions.filter((_, i) => i !== qIdx)
                                      }))
                                    }
                                    className="rounded-lg p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                                    title="Delete question"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="mt-2 grid gap-2 sm:grid-cols-2">
                              <div>
                                <label className="mb-0.5 block text-[10px] font-semibold text-zinc-500">
                                  Accepted Answers (one per line)
                                </label>
                                <textarea
                                  rows={2}
                                  disabled={isOfficialLocked}
                                  value={q.acceptedAnswers.join('\n')}
                                  onChange={(e) =>
                                    updateSection(secIdx, (s) => ({
                                      ...s,
                                      questions: s.questions.map((item, i) =>
                                        i === qIdx
                                          ? {
                                              ...item,
                                              acceptedAnswers: e.target.value.split('\n')
                                            }
                                          : item
                                      )
                                    }))
                                  }
                                  placeholder="A&#10;exact answer point"
                                  className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs outline-none disabled:bg-zinc-100"
                                />
                              </div>

                              <div>
                                <label className="mb-0.5 block text-[10px] font-semibold text-zinc-500">
                                  Marking Guidance / Do-Not-Accept Notes
                                </label>
                                <textarea
                                  rows={2}
                                  disabled={isOfficialLocked}
                                  value={q.markingGuidance}
                                  onChange={(e) =>
                                    updateSection(secIdx, (s) => ({
                                      ...s,
                                      questions: s.questions.map((item, i) =>
                                        i === qIdx
                                          ? { ...item, markingGuidance: e.target.value }
                                          : item
                                      )
                                    }))
                                  }
                                  placeholder="e.g. Award 1 mark for each valid point; accept own words."
                                  className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs outline-none disabled:bg-zinc-100"
                                />
                              </div>
                            </div>
                          </div>
                        ))}

                        {!isOfficialLocked && (
                          <button
                            type="button"
                            onClick={() => addQuestion(secIdx)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:border-zinc-500"
                          >
                            <Plus className="h-3.5 w-3.5" /> Add Question to{' '}
                            {sec.exerciseCode.toUpperCase()}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
