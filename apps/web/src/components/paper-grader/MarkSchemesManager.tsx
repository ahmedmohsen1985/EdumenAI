'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ReadingMarkSchemeQuestion,
  ReadingMarkSchemeSection,
  ReadingMarkSchemeView,
  UpsertReadingMarkScheme
} from '@edumenai/shared';
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  FileUp,
  GripVertical,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import {
  createMarkScheme,
  deleteMarkScheme,
  extractMarkSchemeFromPdf,
  fetchMarkSchemes,
  type MarkSchemeScope,
  reorderMarkSchemes,
  updateMarkScheme
} from '../../lib/paper-grader-api';

interface MarkSchemesManagerProps {
  scope: MarkSchemeScope;
}

type SchemeSkillFilter = 'ALL' | 'READING' | 'LISTENING';

const SKILL_FILTERS: ReadonlyArray<{ id: SchemeSkillFilter; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'READING', label: 'Reading' },
  { id: 'LISTENING', label: 'Listening' }
];

const QUESTION_TYPES: Array<{ value: ReadingMarkSchemeQuestion['questionType']; label: string }> = [
  { value: 'short_answer', label: 'Short Answer' },
  { value: 'mcq', label: 'Single MCQ' },
  { value: 'multi_mcq', label: 'Multi MCQ' },
  { value: 'vocabulary', label: 'Vocabulary / Meaning' },
  { value: 'inference', label: 'Inference / Explain' },
  { value: 'list', label: 'List / Identify' }
];

function isListeningMarkScheme(ms: ReadingMarkSchemeView): boolean {
  const code = ms.paperCode.toUpperCase();
  const title = ms.title.toUpperCase();
  if (code.includes('9280/L') || code.includes('9280L') || title.includes('LISTENING')) {
    return true;
  }
  return ms.sections.some((s) => /^task\d+/i.test(s.exerciseCode));
}

function matchesSchemeSkillFilter(
  ms: ReadingMarkSchemeView,
  filter: SchemeSkillFilter
): boolean {
  if (filter === 'ALL') return true;
  const listening = isListeningMarkScheme(ms);
  return filter === 'LISTENING' ? listening : !listening;
}

function canReorderScheme(scope: MarkSchemeScope, scheme: ReadingMarkSchemeView): boolean {
  return scope === 'admin' || Boolean(scheme.ownerId);
}

function mergeFilteredSchemeOrder(
  allSchemes: ReadingMarkSchemeView[],
  skillFilter: SchemeSkillFilter,
  scope: MarkSchemeScope,
  nextReorderableFiltered: ReadingMarkSchemeView[]
): ReadingMarkSchemeView[] {
  let idx = 0;
  return allSchemes.map((scheme) => {
    if (!canReorderScheme(scope, scheme) || !matchesSchemeSkillFilter(scheme, skillFilter)) {
      return scheme;
    }
    const replacement = nextReorderableFiltered[idx];
    idx += 1;
    return replacement ?? scheme;
  });
}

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

interface SchemeCardBodyProps {
  scheme: ReadingMarkSchemeView;
  isSelected: boolean;
  isOfficial: boolean;
  controls?: React.ReactNode;
}

function SchemeCardBody({
  scheme,
  isSelected,
  isOfficial,
  controls
}: SchemeCardBodyProps): React.ReactElement {
  const isListening = isListeningMarkScheme(scheme);

  return (
    <div className="min-w-0 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          {controls}
          <span className="min-w-0 flex-1 break-words text-sm font-bold leading-snug">
            {scheme.title}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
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
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span
          className={`max-w-full truncate rounded-full px-2 py-0.5 font-mono font-semibold ${
            isSelected ? 'bg-white/15 text-white' : 'bg-zinc-100 text-zinc-700'
          }`}
          title={scheme.paperCode}
        >
          {scheme.paperCode}
        </span>
        <span
          className={`rounded-full px-2 py-0.5 font-medium ${
            isSelected
              ? 'bg-brand-gold/25 text-amber-100'
              : 'bg-zinc-100 text-zinc-700'
          }`}
        >
          {isListening ? 'Listening' : 'Reading'}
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
    </div>
  );
}

interface SortableSchemeCardProps {
  scheme: ReadingMarkSchemeView;
  isSelected: boolean;
  reorderIndex: number;
  reorderTotal: number;
  isSavingOrder: boolean;
  onSelect: (scheme: ReadingMarkSchemeView) => void;
  onMoveStep: (id: string, direction: 'prev' | 'next') => void;
}

function SortableSchemeCard({
  scheme,
  isSelected,
  reorderIndex,
  reorderTotal,
  isSavingOrder,
  onSelect,
  onMoveStep
}: SortableSchemeCardProps): React.ReactElement {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: scheme.id,
    disabled: isSavingOrder
  });

  // Only dnd-kit owns transform/transition on this outer wrapper.
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition
  };

  const isOfficial = !scheme.ownerId;

  return (
    <div ref={setNodeRef} style={style}>
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelect(scheme)}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onSelect(scheme);
          }
        }}
        className={`w-full cursor-pointer rounded-2xl border p-3 text-left transition-colors sm:p-3.5 ${
          isDragging
            ? 'border-dashed border-zinc-400 bg-white/80 opacity-40 ring-2 ring-zinc-400/60'
            : isSelected
            ? 'border-brand-navy bg-brand-navy text-white shadow-sm'
            : 'border-zinc-900/[0.08] bg-white/75 text-zinc-900 hover:bg-white'
        }`}
      >
        <SchemeCardBody
          scheme={scheme}
          isSelected={isSelected}
          isOfficial={isOfficial}
          controls={
            <div className="flex shrink-0 items-center gap-1 pt-0.5">
              <button
                type="button"
                {...attributes}
                {...listeners}
                disabled={isSavingOrder}
                onClick={(e) => e.stopPropagation()}
                title="Drag to reorder"
                aria-label={`Drag to reorder ${scheme.title}`}
                className={`inline-flex h-6 w-6 cursor-grab items-center justify-center rounded-md border transition-colors active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-45 ${
                  isSelected
                    ? 'border-white/20 bg-white/10 text-white/80 hover:bg-white/20 hover:text-white'
                    : 'border-zinc-200/80 bg-white text-zinc-400 hover:border-zinc-300 hover:text-zinc-700'
                }`}
              >
                <GripVertical className="h-3.5 w-3.5" />
              </button>
              {reorderTotal > 1 && (
                <div
                  className={`inline-flex items-center rounded-md border p-0.5 ${
                    isSelected
                      ? 'border-white/20 bg-white/10'
                      : 'border-zinc-200/80 bg-white/80'
                  }`}
                >
                  <button
                    type="button"
                    disabled={reorderIndex === 0 || isSavingOrder}
                    onClick={(e) => {
                      e.stopPropagation();
                      onMoveStep(scheme.id, 'prev');
                    }}
                    title="Move up"
                    aria-label={`Move ${scheme.title} up`}
                    className={`rounded p-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
                      isSelected
                        ? 'text-white/85 hover:bg-white/15'
                        : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900'
                    }`}
                  >
                    <ChevronUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={reorderIndex === reorderTotal - 1 || isSavingOrder}
                    onClick={(e) => {
                      e.stopPropagation();
                      onMoveStep(scheme.id, 'next');
                    }}
                    title="Move down"
                    aria-label={`Move ${scheme.title} down`}
                    className={`rounded p-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
                      isSelected
                        ? 'text-white/85 hover:bg-white/15'
                        : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900'
                    }`}
                  >
                    <ChevronDown className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          }
        />
      </div>
    </div>
  );
}

interface StaticSchemeCardProps {
  scheme: ReadingMarkSchemeView;
  isSelected: boolean;
  onSelect: (scheme: ReadingMarkSchemeView) => void;
}

function StaticSchemeCard({
  scheme,
  isSelected,
  onSelect
}: StaticSchemeCardProps): React.ReactElement {
  return (
    <button
      type="button"
      onClick={() => onSelect(scheme)}
      className={`w-full rounded-2xl border p-3 text-left transition-colors sm:p-3.5 ${
        isSelected
          ? 'border-brand-navy bg-brand-navy text-white shadow-sm'
          : 'border-zinc-900/[0.08] bg-white/70 text-zinc-900 hover:bg-white'
      }`}
    >
      <SchemeCardBody
        scheme={scheme}
        isSelected={isSelected}
        isOfficial={!scheme.ownerId}
        controls={
          <span
            title="Official schemes cannot be reordered by instructors"
            className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
              isSelected
                ? 'border-white/20 bg-white/10 text-white/80'
                : 'border-zinc-200/80 bg-zinc-50 text-zinc-400'
            }`}
          >
            <Lock className="h-3 w-3" />
          </span>
        }
      />
    </button>
  );
}

export function MarkSchemesManager({ scope }: MarkSchemesManagerProps): React.ReactElement {
  const [schemes, setSchemes] = useState<ReadingMarkSchemeView[]>([]);
  const [skillFilter, setSkillFilter] = useState<SchemeSkillFilter>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [draft, setDraft] = useState<UpsertReadingMarkScheme>(createEmptyDraft());
  const [savedSnapshot, setSavedSnapshot] = useState<string>(() =>
    JSON.stringify(createEmptyDraft())
  );
  const [expandedSections, setExpandedSections] = useState<Record<number, boolean>>({ 0: true });

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [showCreateModal, setShowCreateModal] = useState<boolean>(false);
  const [isDraggingModalPdf, setIsDraggingModalPdf] = useState<boolean>(false);
  const [modalExtractError, setModalExtractError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Drag-and-drop & quick-move ordering state
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [isSavingOrder, setIsSavingOrder] = useState<boolean>(false);
  const [orderSavedTick, setOrderSavedTick] = useState<boolean>(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveInFlightRef = useRef<boolean>(false);

  const pdfInputRef = useRef<HTMLInputElement | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) {
        clearTimeout(savedTimerRef.current);
      }
    };
  }, []);

  const loadSchemes = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const list = await fetchMarkSchemes(scope);
      setSchemes(list);
      if (list.length > 0 && !selectedId && !isCreating) {
        const first = list[0];
        const firstDraft = toDraftFromView(first);
        setSelectedId(first.id);
        setDraft(firstDraft);
        setSavedSnapshot(JSON.stringify(firstDraft));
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

  const countsBySkill = useMemo(() => {
    let reading = 0;
    let listening = 0;
    for (const s of schemes) {
      if (isListeningMarkScheme(s)) {
        listening += 1;
      } else {
        reading += 1;
      }
    }
    return {
      ALL: schemes.length,
      READING: reading,
      LISTENING: listening
    };
  }, [schemes]);

  const filteredSchemes = useMemo(
    () => schemes.filter((s) => matchesSchemeSkillFilter(s, skillFilter)),
    [schemes, skillFilter]
  );

  const reorderableFilteredSchemes = useMemo(
    () => filteredSchemes.filter((s) => canReorderScheme(scope, s)),
    [filteredSchemes, scope]
  );

  const reorderIndexById = useMemo(() => {
    const map = new Map<string, number>();
    reorderableFilteredSchemes.forEach((s, idx) => {
      map.set(s.id, idx);
    });
    return map;
  }, [reorderableFilteredSchemes]);

  const activeDraggedScheme = useMemo(
    () =>
      activeDragId
        ? reorderableFilteredSchemes.find((s) => s.id === activeDragId) ?? null
        : null,
    [activeDragId, reorderableFilteredSchemes]
  );

  const selectedScheme = schemes.find((s) => s.id === selectedId) ?? null;
  const isOfficialLocked =
    !isCreating && scope === 'instructor' && selectedScheme !== null && !selectedScheme.ownerId;

  const isDirty = useMemo(
    () => !isOfficialLocked && JSON.stringify(draft) !== savedSnapshot,
    [draft, isOfficialLocked, savedSnapshot]
  );

  useEffect(() => {
    if (!isDirty) return undefined;
    const handleBeforeUnload = (e: BeforeUnloadEvent): void => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isDirty]);

  useEffect(() => {
    if (!showCreateModal) return undefined;
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !isExtracting) {
        setShowCreateModal(false);
        setModalExtractError(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isExtracting, showCreateModal]);

  const confirmDiscardIfDirty = (): boolean => {
    if (!isDirty) return true;
    return window.confirm(
      'You have unsaved changes to this Mark Scheme. Discard your unsaved edits and continue?'
    );
  };

  const selectScheme = (scheme: ReadingMarkSchemeView, skipConfirm = false): void => {
    if (!isCreating && selectedId === scheme.id) return;
    if (!skipConfirm && !confirmDiscardIfDirty()) return;
    const nextDraft = toDraftFromView(scheme);
    setIsCreating(false);
    setSelectedId(scheme.id);
    setDraft(nextDraft);
    setSavedSnapshot(JSON.stringify(nextDraft));
    setExpandedSections({ 0: true });
    setError(null);
    setStatusMessage(null);
  };

  const startNewScheme = (skipConfirm = false): void => {
    if (!skipConfirm && !confirmDiscardIfDirty()) return;
    const empty = createEmptyDraft();
    setIsCreating(true);
    setSelectedId(null);
    setDraft(empty);
    setSavedSnapshot(JSON.stringify(empty));
    setExpandedSections({ 0: true });
    setError(null);
    setStatusMessage(null);
  };

  const cloneOfficialScheme = (scheme: ReadingMarkSchemeView): void => {
    if (!confirmDiscardIfDirty()) return;
    const cloned = toDraftFromView(scheme);
    cloned.title = `${scheme.title} (Custom Copy)`;
    setIsCreating(true);
    setSelectedId(null);
    setDraft(cloned);
    setSavedSnapshot('');
    setExpandedSections({ 0: true });
    setError(null);
    setStatusMessage('Cloned official mark scheme as a new private draft. Edit and save below.');
  };

  const commitOrder = async (
    nextReorderableFiltered: ReadingMarkSchemeView[]
  ): Promise<void> => {
    if (isSavingOrder) return;
    const previous = schemes;
    const merged = mergeFilteredSchemeOrder(
      schemes,
      skillFilter,
      scope,
      nextReorderableFiltered
    );
    const orderedIds = merged
      .filter((item) => canReorderScheme(scope, item))
      .map((item) => item.id);

    if (orderedIds.length === 0) return;

    setSchemes(merged);
    setIsSavingOrder(true);
    setOrderError(null);
    setOrderSavedTick(false);
    if (savedTimerRef.current) {
      clearTimeout(savedTimerRef.current);
      savedTimerRef.current = null;
    }

    try {
      const updatedList = await reorderMarkSchemes(scope, orderedIds);
      setSchemes(updatedList);
      setOrderSavedTick(true);
      savedTimerRef.current = setTimeout(() => {
        setOrderSavedTick(false);
      }, 2200);
    } catch (err: unknown) {
      setSchemes(previous);
      setOrderError(err instanceof Error ? err.message : 'Failed to save mark scheme order.');
    } finally {
      setIsSavingOrder(false);
    }
  };

  const handleDragStart = (event: DragStartEvent): void => {
    setActiveDragId(String(event.active.id));
  };

  const handleDragCancel = (): void => {
    setActiveDragId(null);
  };

  const handleDragEnd = (event: DragEndEvent): void => {
    setActiveDragId(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = reorderableFilteredSchemes.findIndex((s) => s.id === String(active.id));
    const newIndex = reorderableFilteredSchemes.findIndex((s) => s.id === String(over.id));
    if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return;

    const reordered = arrayMove(reorderableFilteredSchemes, oldIndex, newIndex);
    void commitOrder(reordered);
  };

  const handleMoveStep = (id: string, direction: 'prev' | 'next'): void => {
    const idx = reorderableFilteredSchemes.findIndex((s) => s.id === id);
    if (idx === -1) return;
    const targetIdx = direction === 'prev' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= reorderableFilteredSchemes.length) return;
    const reordered = arrayMove(reorderableFilteredSchemes, idx, targetIdx);
    void commitOrder(reordered);
  };

  const handleExtractPdf = async (file: File): Promise<void> => {
    if (isExtracting) return;
    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setModalExtractError('Please select a valid PDF document (.pdf).');
      return;
    }
    setIsExtracting(true);
    setError(null);
    setModalExtractError(null);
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
      setSavedSnapshot('');
      const openMap: Record<number, boolean> = {};
      extracted.sections.forEach((_, idx) => {
        openMap[idx] = idx === 0;
      });
      setExpandedSections(openMap);
      setShowCreateModal(false);
      setStatusMessage(
        `Extracted "${extracted.title}" (${extracted.sections.length} sections, ${extracted.totalMarks} marks) from ${file.name}. Review & Save to publish.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'PDF extraction failed.';
      setModalExtractError(msg);
      setError(msg);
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
    if (isOfficialLocked || isSaving || saveInFlightRef.current) return;
    saveInFlightRef.current = true;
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
        const refreshed = await fetchMarkSchemes(scope).catch(() => [...schemes, saved]);
        setSchemes(refreshed);
        if (!matchesSchemeSkillFilter(saved, skillFilter)) {
          setSkillFilter('ALL');
        }
        const savedDraft = toDraftFromView(saved);
        setIsCreating(false);
        setSelectedId(saved.id);
        setDraft(savedDraft);
        setSavedSnapshot(JSON.stringify(savedDraft));
        setStatusMessage(`Created "${saved.title}" successfully.`);
      } else {
        saved = await updateMarkScheme(scope, selectedId, payload);
        setSchemes((prev) => prev.map((item) => (item.id === saved.id ? saved : item)));
        const savedDraft = toDraftFromView(saved);
        setDraft(savedDraft);
        setSavedSnapshot(JSON.stringify(savedDraft));
        setStatusMessage(`Saved changes to "${saved.title}".`);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save mark scheme.');
    } finally {
      saveInFlightRef.current = false;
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
          selectScheme(remaining[0], true);
        } else {
          startNewScheme(true);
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
    <div className="min-w-0 space-y-6">
      {/* Header & Top Actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold tracking-tight text-zinc-950">
            Reading &amp; Listening Mark Schemes Library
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
            onClick={() => {
              if (!confirmDiscardIfDirty()) return;
              setModalExtractError(null);
              setShowCreateModal(true);
            }}
            className="glass-btn-primary inline-flex flex-1 items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-semibold disabled:opacity-50 sm:flex-initial"
          >
            {isExtracting ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5 shrink-0" />
            )}
            New Mark Scheme
          </button>

          <button
            type="button"
            onClick={() => {
              if (!confirmDiscardIfDirty()) return;
              void loadSchemes();
            }}
            disabled={isLoading}
            title="Refresh mark schemes"
            className="glass-btn-secondary inline-flex items-center justify-center gap-1.5 !rounded-full !px-3.5 !py-2 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="flex min-w-0 items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50/90 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {statusMessage && (
        <div className="flex min-w-0 items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <span className="min-w-0 break-words">{statusMessage}</span>
        </div>
      )}

      {/* Main Split View: Left list + Right editor */}
      <div className="grid min-w-0 gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
        {/* Left List */}
        <div className="glass-card min-w-0 space-y-3 rounded-3xl p-3.5 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Saved Schemes ({filteredSchemes.length}
              {skillFilter !== 'ALL' ? ` of ${schemes.length}` : ''})
            </span>

            {isSavingOrder ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white/85 px-2 py-0.5 text-[11px] font-medium text-zinc-700">
                <Loader2 className="h-3 w-3 animate-spin" />
                Saving order...
              </span>
            ) : orderSavedTick ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50/90 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                <CheckCircle2 className="h-3 w-3" />
                Order saved
              </span>
            ) : null}
          </div>

          {/* All / Reading / Listening Filter Pills */}
          <div
            role="tablist"
            aria-label="Filter mark schemes by skill"
            className="flex flex-wrap items-center gap-1.5"
          >
            {SKILL_FILTERS.map((tab) => {
              const active = skillFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSkillFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? 'border-brand-navy bg-brand-navy text-white shadow-sm'
                      : 'border-zinc-200/90 bg-white/75 text-zinc-700 hover:bg-white'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                      active ? 'bg-white/20 text-white' : 'bg-zinc-100 text-zinc-600'
                    }`}
                  >
                    {countsBySkill[tab.id]}
                  </span>
                </button>
              );
            })}
          </div>

          {orderError && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50/90 px-3 py-2 text-xs text-rose-800"
            >
              <div className="flex min-w-0 items-start gap-1.5">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                <span className="min-w-0 break-words">{orderError}</span>
              </div>
              <button
                type="button"
                onClick={() => setOrderError(null)}
                aria-label="Dismiss order error"
                className="shrink-0 rounded p-0.5 hover:bg-rose-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {reorderableFilteredSchemes.length > 1 && (
            <p className="flex items-center gap-1.5 px-1 text-[11px] text-zinc-500">
              <GripVertical className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
              <span>
                {scope === 'instructor'
                  ? 'Drag or use arrows to reorder your private schemes.'
                  : 'Drag or use arrows to reorder schemes.'}
              </span>
            </p>
          )}

          {isLoading ? (
            <div className="flex items-center justify-center py-12 text-xs text-zinc-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading schemes...
            </div>
          ) : filteredSchemes.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-300 px-4 py-8 text-center text-xs text-zinc-500">
              {schemes.length === 0
                ? 'No Reading or Listening mark schemes yet. Upload an official MS PDF or create one manually.'
                : `No ${skillFilter.toLowerCase()} mark schemes match this filter.`}
            </div>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              onDragCancel={handleDragCancel}
            >
              <SortableContext
                items={reorderableFilteredSchemes.map((s) => s.id)}
                strategy={verticalListSortingStrategy}
              >
                <div className="space-y-2">
                  {filteredSchemes.map((scheme) => {
                    const isSelected = !isCreating && selectedId === scheme.id;
                    if (!canReorderScheme(scope, scheme)) {
                      return (
                        <StaticSchemeCard
                          key={scheme.id}
                          scheme={scheme}
                          isSelected={isSelected}
                          onSelect={selectScheme}
                        />
                      );
                    }
                    const reorderIdx = reorderIndexById.get(scheme.id) ?? 0;
                    return (
                      <SortableSchemeCard
                        key={scheme.id}
                        scheme={scheme}
                        isSelected={isSelected}
                        reorderIndex={reorderIdx}
                        reorderTotal={reorderableFilteredSchemes.length}
                        isSavingOrder={isSavingOrder}
                        onSelect={selectScheme}
                        onMoveStep={handleMoveStep}
                      />
                    );
                  })}
                </div>
              </SortableContext>

              <DragOverlay
                dropAnimation={{
                  duration: 180,
                  easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
                }}
              >
                {activeDraggedScheme ? (
                  <div className="scale-[1.02] rounded-2xl border border-brand-navy/25 bg-white/95 p-3.5 text-zinc-900 shadow-2xl ring-2 ring-brand-navy/15">
                    <SchemeCardBody
                      scheme={activeDraggedScheme}
                      isSelected={false}
                      isOfficial={!activeDraggedScheme.ownerId}
                      controls={
                        <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-zinc-50 text-zinc-500">
                          <GripVertical className="h-3.5 w-3.5" />
                        </span>
                      }
                    />
                  </div>
                ) : null}
              </DragOverlay>
            </DndContext>
          )}
        </div>

        {/* Right Editor */}
        <div className="glass-card min-w-0 space-y-5 rounded-3xl p-4 sm:p-6">
          <div className="flex flex-col gap-3 border-b border-zinc-900/[0.06] pb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white">
                <BookOpen className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="break-words text-base font-bold text-zinc-950">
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

            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              {isOfficialLocked && selectedScheme && (
                <button
                  type="button"
                  onClick={() => cloneOfficialScheme(selectedScheme)}
                  className="glass-btn-secondary inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold sm:flex-initial"
                >
                  <Copy className="h-3.5 w-3.5 shrink-0" />
                  Clone to Customize
                </button>
              )}

              {!isCreating && selectedScheme && !isOfficialLocked && (
                <button
                  type="button"
                  disabled={deletingId === selectedScheme.id}
                  onClick={() => void handleDelete(selectedScheme)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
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
                  className="glass-btn-primary inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold disabled:opacity-50 sm:flex-initial"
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
            <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-900 sm:items-center">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 sm:mt-0" />
              <span className="min-w-0 break-words">
                Official schemes are managed by Platform Admins. Click{' '}
                <strong>Clone to Customize</strong> if you want your own editable version.
              </span>
            </div>
          )}

          {/* Paper Metadata */}
          <div className="grid min-w-0 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
            <div className="min-w-0 sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-zinc-700">
                Scheme Title
              </label>
              <input
                type="text"
                disabled={isOfficialLocked}
                value={draft.title}
                onChange={(e) => setDraft((p) => ({ ...p, title: e.target.value }))}
                placeholder="Oxford AQA 9280/R or 9280/L — June 2026"
                className="w-full min-w-0 rounded-xl border border-zinc-900/10 bg-white/80 px-3 py-2 text-sm text-zinc-950 outline-none focus:border-brand-gold disabled:bg-zinc-100"
              />
            </div>

            <div className="min-w-0">
              <label className="mb-1 block text-xs font-semibold text-zinc-700">
                Paper Code
              </label>
              <input
                type="text"
                disabled={isOfficialLocked}
                value={draft.paperCode}
                onChange={(e) => setDraft((p) => ({ ...p, paperCode: e.target.value }))}
                placeholder="Jun26/9280/R or Jun26/9280/L"
                className="w-full min-w-0 rounded-xl border border-zinc-900/10 bg-white/80 px-3 py-2 font-mono text-sm text-zinc-950 outline-none focus:border-brand-gold disabled:bg-zinc-100"
              />
            </div>

            <div className="min-w-0">
              <label className="mb-1 block text-xs font-semibold text-zinc-700">
                Exam Session
              </label>
              <input
                type="text"
                disabled={isOfficialLocked}
                value={draft.examSession ?? ''}
                onChange={(e) => setDraft((p) => ({ ...p, examSession: e.target.value }))}
                placeholder="June 2026"
                className="w-full min-w-0 rounded-xl border border-zinc-900/10 bg-white/80 px-3 py-2 text-sm text-zinc-950 outline-none focus:border-brand-gold disabled:bg-zinc-100"
              />
            </div>
          </div>

          <div className="flex flex-col gap-3 rounded-2xl border border-zinc-900/[0.06] bg-white/60 px-3.5 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4">
            <div className="flex flex-wrap items-center gap-3 sm:gap-4">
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
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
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
                  className="min-w-0 rounded-2xl border border-zinc-900/[0.08] bg-white/75"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-4 sm:py-3">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSections((prev) => ({ ...prev, [secIdx]: !prev[secIdx] }))
                      }
                      className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-left"
                    >
                      {isOpen ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-zinc-500" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" />
                      )}
                      <span className="shrink-0 rounded-md bg-brand-navy px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-white">
                        {sec.exerciseCode}
                      </span>
                      <span className="min-w-0 break-words text-sm font-bold text-zinc-900">
                        {sec.title || sec.exerciseCode.toUpperCase()}
                      </span>
                      {sec.textTitle && (
                        <span className="min-w-0 break-words text-xs text-zinc-500">
                          — {sec.textTitle}
                        </span>
                      )}
                    </button>

                    <div className="flex shrink-0 items-center gap-2 text-xs text-zinc-600">
                      <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 font-semibold whitespace-nowrap">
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
                    <div className="space-y-4 border-t border-zinc-900/[0.06] p-3 sm:p-4">
                      <div className="grid min-w-0 gap-3 sm:grid-cols-4">
                        <div className="min-w-0">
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
                            className="w-full min-w-0 rounded-lg border border-zinc-900/10 bg-white px-2.5 py-1.5 font-mono text-xs outline-none disabled:bg-zinc-100"
                          />
                        </div>
                        <div className="min-w-0 sm:col-span-2">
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
                            className="w-full min-w-0 rounded-lg border border-zinc-900/10 bg-white px-2.5 py-1.5 text-xs outline-none disabled:bg-zinc-100"
                          />
                        </div>
                        <div className="min-w-0">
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
                            className="w-full min-w-0 rounded-lg border border-zinc-900/10 bg-white px-2.5 py-1.5 text-xs font-semibold outline-none disabled:bg-zinc-100"
                          />
                        </div>
                      </div>

                      {/* Questions Table/Cards */}
                      <div className="min-w-0 space-y-2.5">
                        {sec.questions.map((q, qIdx) => (
                          <div
                            key={`${secIdx}-q-${qIdx}`}
                            className="min-w-0 rounded-xl border border-zinc-900/[0.07] bg-zinc-50/70 p-2.5 sm:p-3"
                          >
                            <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-[72px_68px_minmax(0,1fr)_130px_32px]">
                              <div className="min-w-0">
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
                                  className="w-full min-w-0 rounded-lg border border-zinc-200 bg-white px-2 py-1 font-mono text-xs font-bold outline-none disabled:bg-zinc-100"
                                />
                              </div>

                              <div className="min-w-0">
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
                                  className="w-full min-w-0 rounded-lg border border-zinc-200 bg-white px-2 py-1 text-xs font-semibold outline-none disabled:bg-zinc-100"
                                />
                              </div>

                              <div className="col-span-2 min-w-0 sm:col-span-1">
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
                                  className="w-full min-w-0 rounded-lg border border-zinc-200 bg-white px-2 py-1 text-xs outline-none disabled:bg-zinc-100"
                                />
                              </div>

                              <div className="min-w-0">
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
                                  className="w-full min-w-0 rounded-lg border border-zinc-200 bg-white px-2 py-1 text-xs outline-none disabled:bg-zinc-100"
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

                            <div className="mt-2 grid min-w-0 gap-2 sm:grid-cols-2">
                              <div className="min-w-0">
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
                                  className="w-full min-w-0 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs outline-none disabled:bg-zinc-100"
                                />
                              </div>

                              <div className="min-w-0">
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
                                  className="w-full min-w-0 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs outline-none disabled:bg-zinc-100"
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

      {showCreateModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-mark-scheme-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-brand-navy/40 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isExtracting) {
              setShowCreateModal(false);
              setModalExtractError(null);
            }
          }}
        >
          <div className="glass-panel-strong w-full max-w-xl space-y-5 rounded-3xl p-5 shadow-2xl sm:p-6">
            <div className="flex items-start justify-between gap-3 border-b border-zinc-900/[0.06] pb-3.5">
              <div>
                <h3
                  id="new-mark-scheme-modal-title"
                  className="text-lg font-extrabold tracking-tight text-brand-navy"
                >
                  New Mark Scheme
                </h3>
                <p className="mt-0.5 text-xs text-zinc-600">
                  Auto-extract sections and accepted answers from an official PDF, or start from a
                  blank draft.
                </p>
              </div>
              <button
                type="button"
                disabled={isExtracting}
                onClick={() => {
                  setShowCreateModal(false);
                  setModalExtractError(null);
                }}
                aria-label="Close modal"
                className="rounded-full p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalExtractError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50/90 px-3.5 py-2.5 text-xs font-medium text-rose-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span>{modalExtractError}</span>
              </div>
            )}

            <div className="grid gap-3.5 sm:grid-cols-2">
              <button
                type="button"
                disabled={isExtracting}
                onClick={() => pdfInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isExtracting) setIsDraggingModalPdf(true);
                }}
                onDragLeave={() => setIsDraggingModalPdf(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingModalPdf(false);
                  if (isExtracting) return;
                  const file = e.dataTransfer.files?.[0];
                  if (file) void handleExtractPdf(file);
                }}
                className={`group flex flex-col justify-between rounded-2xl border-2 p-4 text-left transition ${
                  isDraggingModalPdf
                    ? 'border-brand-navy bg-amber-50/60'
                    : 'border-brand-gold/50 bg-gradient-to-br from-white via-amber-50/40 to-white hover:border-brand-navy hover:shadow-md'
                } disabled:cursor-wait disabled:opacity-80`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-navy text-white shadow-sm">
                      {isExtracting ? (
                        <Loader2 className="h-5 w-5 animate-spin text-brand-goldLight" />
                      ) : (
                        <FileUp className="h-5 w-5 text-brand-goldLight" />
                      )}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-brand-gold/40 bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-brand-navy">
                      <Sparkles className="h-3 w-3 text-brand-gold" />
                      Recommended
                    </span>
                  </div>

                  <div>
                    <div className="text-sm font-bold text-brand-navy">
                      {isExtracting ? 'Extracting Mark Scheme...' : 'Upload MS PDF (Auto-Extract)'}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-600">
                      {isExtracting
                        ? 'AI Vision is parsing sections, questions, and accepted answers from your PDF.'
                        : 'Click to browse or drop your Mark Scheme PDF here. AI pre-fills all questions for review.'}
                    </p>
                  </div>
                </div>

                <div className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-brand-navy group-hover:underline">
                  {isExtracting ? 'Please wait...' : 'Choose or drop PDF'}
                </div>
              </button>

              <button
                type="button"
                disabled={isExtracting}
                onClick={() => {
                  setShowCreateModal(false);
                  setModalExtractError(null);
                  startNewScheme(true);
                }}
                className="group flex flex-col justify-between rounded-2xl border border-zinc-200/90 bg-white/80 p-4 text-left transition hover:border-brand-navy/50 hover:bg-white hover:shadow-sm disabled:opacity-50"
              >
                <div className="space-y-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-brand-navy">
                    <BookOpen className="h-5 w-5" />
                  </span>

                  <div>
                    <div className="text-sm font-bold text-zinc-950">Create Manually</div>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-600">
                      Open a blank Mark Scheme draft and add sections, questions, and accepted
                      answers yourself.
                    </p>
                  </div>
                </div>

                <div className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-zinc-700 group-hover:text-brand-navy group-hover:underline">
                  Start blank draft
                </div>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
