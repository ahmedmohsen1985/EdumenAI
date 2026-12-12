'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type {
  ComprehensionOption,
  ComprehensionParagraph,
  ComprehensionPart,
  ComprehensionQuestion,
  ComprehensionQuestionType,
  TemplateBlock
} from '@edumenai/shared';
import {
  ArrowDown,
  ArrowUp,
  BookOpenCheck,
  ChevronDown,
  ChevronRight,
  EyeOff,
  HelpCircle,
  Layers,
  Plus,
  Sliders,
  Trash2
} from 'lucide-react';

interface ComprehensionSectionInspectorProps {
  block: TemplateBlock;
  onChangeBlock: (updated: TemplateBlock) => void;
}

type InspectorTab = 'general' | 'parts' | 'questions';

const QUESTION_TYPE_BADGE: Record<ComprehensionQuestionType, string> = {
  mcq: 'MCQ',
  pick: 'PICK',
  written: 'WRITTEN',
  explain: 'EXPLAIN'
};

function LinesArrayTextarea({
  idKey,
  value,
  onChange,
  placeholder,
  rows = 3
}: {
  idKey: string;
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  rows?: number;
}): React.ReactElement {
  const serialized = value.join('\n');
  const [text, setText] = useState<string>(serialized);

  useEffect(() => {
    setText(serialized);
    // Reset local text when switching question/item idKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idKey]);

  return (
    <textarea
      rows={rows}
      value={text}
      onChange={(e) => {
        const raw = e.target.value;
        setText(raw);
        onChange(
          raw
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
        );
      }}
      onBlur={() => setText(serialized)}
      placeholder={placeholder}
      className="glass-input w-full !px-2.5 !py-1.5 !text-xs leading-relaxed"
    />
  );
}

function normalizeParts(raw: unknown): ComprehensionPart[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item, idx) => ({
      id: typeof item.id === 'string' && item.id ? item.id : `part_${idx + 1}`,
      ...(typeof item.intro === 'string' ? { intro: item.intro } : {}),
      ...(typeof item.header === 'string' ? { header: item.header } : {}),
      ...(typeof item.footer === 'string' ? { footer: item.footer } : {}),
      ...(typeof item.instruction === 'string' ? { instruction: item.instruction } : {}),
      paras: Array.isArray(item.paras) ? (item.paras as ComprehensionParagraph[]) : [],
      questions: Array.isArray(item.questions) ? (item.questions as ComprehensionQuestion[]) : []
    }));
}

function makeUniqueSuffix(): string {
  return `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 5)}`;
}

function createStarterQuestion(
  type: ComprehensionQuestionType,
  existingCount: number,
  sectionNumber: number
): ComprehensionQuestion {
  const qNumber = existingCount + 1;
  const num = String(qNumber).padStart(2, '0');
  const id = `s${sectionNumber}_q${num}_${makeUniqueSuffix()}`;

  if (type === 'mcq') {
    return {
      id,
      num,
      type: 'mcq',
      marks: 1,
      stem: 'Choose the correct statement.',
      options: [
        { label: 'A', text: 'Option A' },
        { label: 'B', text: 'Option B' },
        { label: 'C', text: 'Option C' },
        { label: 'D', text: 'Option D' }
      ],
      answer: 'A',
      why: {},
      reveal: ''
    };
  }

  if (type === 'pick') {
    return {
      id,
      num,
      type: 'pick',
      marks: 2,
      need: 2,
      stem: 'Choose the TWO correct statements.',
      options: [
        { label: 'A', text: 'Option A' },
        { label: 'B', text: 'Option B' },
        { label: 'C', text: 'Option C' },
        { label: 'D', text: 'Option D' }
      ],
      answer: ['A', 'B'],
      why: {},
      reveal: ''
    };
  }

  if (type === 'explain') {
    return {
      id,
      num,
      type: 'explain',
      marks: 2,
      stem: 'What does the writer mean by this phrase?',
      hl: '',
      ideas: ['Key idea 1', 'Key idea 2'],
      leakBan: '',
      model: '',
      msText: '',
      guide: ''
    };
  }

  return {
    id,
    num,
    type: 'written',
    marks: 1,
    stem: 'Write your answer below.',
    boxes: [id],
    boxLabels: [''],
    boxPre: [''],
    perLine: false,
    ms: ['Expected answer'],
    msText: '',
    guide: ''
  };
}

export function ComprehensionSectionInspector({
  block,
  onChangeBlock
}: ComprehensionSectionInspectorProps): React.ReactElement {
  const props = (block.props ?? {}) as Record<string, unknown>;
  const sectionNumber =
    typeof props.sectionNumber === 'number' && props.sectionNumber >= 1
      ? props.sectionNumber
      : 1;
  const title = typeof props.title === 'string' ? props.title : `Text ${sectionNumber}`;
  const name = typeof props.name === 'string' ? props.name : 'Reading Passage';
  const lead = typeof props.lead === 'string' ? props.lead : '';
  const hideTranscriptUntilMarked = Boolean(props.hideTranscriptUntilMarked);
  const parts = useMemo(() => normalizeParts(props.parts), [props.parts]);

  const [activeTab, setActiveTab] = useState<InspectorTab>('general');
  const [selectedPartIndex, setSelectedPartIndex] = useState<number>(0);
  const [expandedQuestionId, setExpandedQuestionId] = useState<string | null>(null);
  const [showPartAdvanced, setShowPartAdvanced] = useState<boolean>(false);

  const safePartIdx = Math.min(selectedPartIndex, Math.max(0, parts.length - 1));
  const activePart = parts[safePartIdx] ?? null;

  useEffect(() => {
    setSelectedPartIndex(0);
    setExpandedQuestionId(null);
  }, [block.id]);

  const updateProps = (patch: Record<string, unknown>): void => {
    onChangeBlock({
      ...block,
      props: {
        ...block.props,
        ...patch
      }
    });
  };

  const updateParts = (nextParts: ComprehensionPart[]): void => {
    updateProps({ parts: nextParts });
  };

  const updateActivePart = (patch: Partial<ComprehensionPart>): void => {
    if (!activePart) return;
    const next = parts.map((p, idx) => (idx === safePartIdx ? { ...p, ...patch } : p));
    updateParts(next);
  };

  const handleAddPart = (): void => {
    const newPart: ComprehensionPart = {
      id: `s${sectionNumber}_part_${parts.length + 1}_${makeUniqueSuffix()}`,
      intro: '',
      instruction: '',
      paras: [{ number: '01', html: 'New passage paragraph...' }],
      questions: []
    };
    const next = [...parts, newPart];
    updateParts(next);
    setSelectedPartIndex(next.length - 1);
  };

  const handleDeletePart = (idx: number): void => {
    if (parts.length <= 1) return;
    const next = parts.filter((_, i) => i !== idx);
    updateParts(next);
    setSelectedPartIndex(Math.max(0, idx - 1));
  };

  // Paragraphs CRUD
  const handleAddParagraph = (): void => {
    if (!activePart) return;
    const existing = activePart.paras;
    const nextNum = String(existing.length + 1).padStart(2, '0');
    updateActivePart({
      paras: [...existing, { number: nextNum, html: '' }]
    });
  };

  const handleUpdateParagraph = (
    pIdx: number,
    patch: Partial<ComprehensionParagraph>
  ): void => {
    if (!activePart) return;
    const nextParas = activePart.paras.map((para, idx) =>
      idx === pIdx ? { ...para, ...patch } : para
    );
    updateActivePart({ paras: nextParas });
  };

  const handleMoveParagraph = (pIdx: number, dir: -1 | 1): void => {
    if (!activePart) return;
    const target = pIdx + dir;
    if (target < 0 || target >= activePart.paras.length) return;
    const next = [...activePart.paras];
    const [moved] = next.splice(pIdx, 1);
    next.splice(target, 0, moved!);
    updateActivePart({ paras: next });
  };

  const handleDeleteParagraph = (pIdx: number): void => {
    if (!activePart) return;
    updateActivePart({
      paras: activePart.paras.filter((_, idx) => idx !== pIdx)
    });
  };

  // Questions CRUD
  const totalSectionMarks = useMemo(
    () =>
      parts.reduce(
        (sum, part) =>
          sum + part.questions.reduce((qSum, q) => qSum + (q.marks || 0), 0),
        0
      ),
    [parts]
  );

  const totalQuestionCount = useMemo(
    () => parts.reduce((sum, part) => sum + part.questions.length, 0),
    [parts]
  );

  const handleAddQuestion = (type: ComprehensionQuestionType): void => {
    const targetPart = activePart ?? {
      id: `s${sectionNumber}_part_1_${makeUniqueSuffix()}`,
      paras: [],
      questions: []
    };
    const newQ = createStarterQuestion(type, totalQuestionCount, sectionNumber);
    if (!activePart) {
      updateParts([{ ...targetPart, questions: [newQ] }]);
      setSelectedPartIndex(0);
    } else {
      updateActivePart({
        questions: [...targetPart.questions, newQ]
      });
    }
    setExpandedQuestionId(newQ.id);
  };

  const handleUpdateQuestion = (
    qIdx: number,
    patch: Partial<ComprehensionQuestion>
  ): void => {
    if (!activePart) return;
    const nextQuestions = activePart.questions.map((q, idx) =>
      idx === qIdx ? { ...q, ...patch } : q
    );
    updateActivePart({ questions: nextQuestions });
  };

  const handleChangeQuestionType = (
    qIdx: number,
    newType: ComprehensionQuestionType
  ): void => {
    if (!activePart) return;
    const existing = activePart.questions[qIdx];
    if (!existing || existing.type === newType) return;

    const base: ComprehensionQuestion = {
      id: existing.id,
      num: existing.num,
      type: newType,
      marks: existing.marks,
      stem: existing.stem
    };

    if (newType === 'mcq') {
      base.options =
        existing.options && existing.options.length > 0
          ? existing.options
          : [
              { label: 'A', text: 'Option A' },
              { label: 'B', text: 'Option B' },
              { label: 'C', text: 'Option C' },
              { label: 'D', text: 'Option D' }
            ];
      base.answer =
        typeof existing.answer === 'string'
          ? existing.answer
          : Array.isArray(existing.answer) && existing.answer[0]
            ? existing.answer[0]
            : 'A';
      base.why = existing.why ?? {};
      base.reveal = existing.reveal ?? '';
    } else if (newType === 'pick') {
      base.options =
        existing.options && existing.options.length > 0
          ? existing.options
          : [
              { label: 'A', text: 'Option A' },
              { label: 'B', text: 'Option B' },
              { label: 'C', text: 'Option C' },
              { label: 'D', text: 'Option D' }
            ];
      base.need = existing.need ?? 2;
      base.answer = Array.isArray(existing.answer)
        ? existing.answer
        : typeof existing.answer === 'string' && existing.answer
          ? [existing.answer]
          : ['A', 'B'];
      base.why = existing.why ?? {};
      base.reveal = existing.reveal ?? '';
    } else if (newType === 'explain') {
      base.hl = existing.hl ?? '';
      base.ideas =
        existing.ideas && existing.ideas.length > 0
          ? existing.ideas
          : existing.ms && existing.ms.length > 0
            ? existing.ms
            : ['Key idea 1'];
      base.leakBan = existing.leakBan ?? '';
      base.model = existing.model ?? '';
      base.msText = existing.msText ?? '';
      base.guide = existing.guide ?? '';
    } else {
      base.boxes =
        existing.boxes && existing.boxes.length > 0 ? existing.boxes : [existing.id];
      base.boxLabels = existing.boxLabels ?? [''];
      base.boxPre = existing.boxPre ?? [''];
      base.perLine = Boolean(existing.perLine);
      base.ms = existing.ms ?? ['Expected answer'];
      base.msText = existing.msText ?? '';
      base.guide = existing.guide ?? '';
    }

    const nextQuestions = activePart.questions.map((q, idx) => (idx === qIdx ? base : q));
    updateActivePart({ questions: nextQuestions });
  };

  const handleMoveQuestion = (qIdx: number, dir: -1 | 1): void => {
    if (!activePart) return;
    const target = qIdx + dir;
    if (target < 0 || target >= activePart.questions.length) return;
    const next = [...activePart.questions];
    const [moved] = next.splice(qIdx, 1);
    next.splice(target, 0, moved!);
    updateActivePart({ questions: next });
  };

  const handleDeleteQuestion = (qIdx: number): void => {
    if (!activePart) return;
    const removed = activePart.questions[qIdx];
    updateActivePart({
      questions: activePart.questions.filter((_, idx) => idx !== qIdx)
    });
    if (removed && expandedQuestionId === removed.id) {
      setExpandedQuestionId(null);
    }
  };

  return (
    <div className="space-y-4 border-t border-zinc-200/70 pt-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-400">
          <BookOpenCheck className="h-3.5 w-3.5" />
          Comprehension Section
        </h3>
        <span className="rounded-full border border-zinc-200/80 bg-white/80 px-2 py-0.5 text-[10px] font-semibold text-zinc-600">
          {totalQuestionCount} Qs · {totalSectionMarks}m
        </span>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="grid grid-cols-1 gap-1 rounded-xl border border-zinc-200/80 bg-zinc-100/80 p-1 min-[420px]:grid-cols-3">
        <button
          type="button"
          onClick={() => setActiveTab('general')}
          className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition-all ${
            activeTab === 'general'
              ? 'bg-white text-zinc-900 shadow-sm'
              : 'text-zinc-500 hover:text-zinc-800'
          }`}
        >
          <Sliders className="h-3 w-3" />
          <span>General</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('parts')}
          className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition-all ${
            activeTab === 'parts'
              ? 'bg-white text-zinc-900 shadow-sm'
              : 'text-zinc-500 hover:text-zinc-800'
          }`}
        >
          <Layers className="h-3 w-3" />
          <span>Passage ({parts.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('questions')}
          className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition-all ${
            activeTab === 'questions'
              ? 'bg-white text-zinc-900 shadow-sm'
              : 'text-zinc-500 hover:text-zinc-800'
          }`}
        >
          <HelpCircle className="h-3 w-3" />
          <span>Questions ({totalQuestionCount})</span>
        </button>
      </div>

      {/* TAB 1: GENERAL */}
      {activeTab === 'general' && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-zinc-700">Section #</label>
              <input
                type="number"
                min={1}
                value={sectionNumber}
                onChange={(e) =>
                  updateProps({
                    sectionNumber: Math.max(1, Number(e.target.value) || 1)
                  })
                }
                className="glass-input w-full !px-2.5 !py-1.5 !text-xs"
              />
            </div>
            <div className="col-span-2 space-y-1">
              <label className="block text-xs font-semibold text-zinc-700">
                Badge Title (e.g. Text 1 / Task 1)
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => updateProps({ title: e.target.value })}
                placeholder="Text 1"
                className="glass-input w-full !px-2.5 !py-1.5 !text-xs"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-zinc-700">
              Passage / Task Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => updateProps({ name: e.target.value })}
              placeholder="Reading Passage"
              className="glass-input w-full !px-3 !py-1.5 !text-xs"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-zinc-700">
              Lead / Context Banner (optional)
            </label>
            <textarea
              rows={2}
              value={lead}
              onChange={(e) => updateProps({ lead: e.target.value })}
              placeholder="Brief italic intro shown under the section header..."
              className="glass-input w-full !px-3 !py-1.5 !text-xs"
            />
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-zinc-200/80 bg-white/65 p-3 text-xs text-zinc-700">
            <input
              type="checkbox"
              checked={hideTranscriptUntilMarked}
              onChange={(e) =>
                updateProps({ hideTranscriptUntilMarked: e.target.checked })
              }
              className="mt-0.5 h-4 w-4 rounded border-zinc-300 text-zinc-900"
            />
            <div>
              <div className="flex items-center gap-1.5 font-semibold text-zinc-900">
                <EyeOff className="h-3.5 w-3.5 text-zinc-500" />
                <span>Hide Transcript Until Marked</span>
              </div>
              <p className="mt-0.5 text-[11px] leading-snug text-zinc-500">
                Enable for Listening tasks so passage paragraphs stay hidden until the student
                submits their first answers.
              </p>
            </div>
          </label>
        </div>
      )}

      {/* PART PICKER (shared for Passage & Questions tabs) */}
      {(activeTab === 'parts' || activeTab === 'questions') && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {parts.map((part, idx) => (
                <button
                  key={part.id}
                  type="button"
                  onClick={() => setSelectedPartIndex(idx)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    idx === safePartIdx
                      ? 'border-brand-navy bg-brand-navy text-white'
                      : 'border-zinc-200/90 bg-white/80 text-zinc-700 hover:bg-white'
                  }`}
                >
                  Part {idx + 1}
                </button>
              ))}
            </div>

            {activeTab === 'parts' && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleAddPart}
                  className="glass-btn-secondary !px-2 !py-1 !text-[11px]"
                >
                  <Plus className="h-3 w-3" />
                  Part
                </button>
                {parts.length > 1 && activePart && (
                  <button
                    type="button"
                    onClick={() => handleDeletePart(safePartIdx)}
                    className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                    title="Delete current part"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PARTS & PARAGRAPHS */}
      {activeTab === 'parts' && (
        <div className="space-y-3">
          {!activePart ? (
            <div className="rounded-xl border border-dashed border-zinc-300 bg-white/50 p-4 text-center">
              <p className="text-xs text-zinc-500">No parts in this section yet.</p>
              <button
                type="button"
                onClick={handleAddPart}
                className="glass-btn-secondary mt-2 !px-3 !py-1.5 !text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Part 1
              </button>
            </div>
          ) : (
            <>
              <div className="space-y-2 rounded-xl border border-zinc-200/80 bg-white/60 p-2.5">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-zinc-700">
                    Part Intro (left column top)
                  </label>
                  <input
                    type="text"
                    value={activePart.intro ?? ''}
                    onChange={(e) => updateActivePart({ intro: e.target.value })}
                    placeholder="Optional passage intro..."
                    className="glass-input w-full !px-2.5 !py-1 !text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-zinc-700">
                    Question Instruction (right column top)
                  </label>
                  <input
                    type="text"
                    value={activePart.instruction ?? ''}
                    onChange={(e) => updateActivePart({ instruction: e.target.value })}
                    placeholder="e.g. Answer the following questions."
                    className="glass-input w-full !px-2.5 !py-1 !text-xs"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setShowPartAdvanced((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-zinc-500 hover:text-zinc-800"
                >
                  {showPartAdvanced ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronRight className="h-3 w-3" />
                  )}
                  Optional Header / Footer HTML
                </button>

                {showPartAdvanced && (
                  <div className="space-y-2 pt-1">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-zinc-600">
                        Header
                      </label>
                      <input
                        type="text"
                        value={activePart.header ?? ''}
                        onChange={(e) => updateActivePart({ header: e.target.value })}
                        className="glass-input w-full !px-2.5 !py-1 !text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-zinc-600">
                        Footer
                      </label>
                      <input
                        type="text"
                        value={activePart.footer ?? ''}
                        onChange={(e) => updateActivePart({ footer: e.target.value })}
                        className="glass-input w-full !px-2.5 !py-1 !text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Paragraphs Manager */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-800">
                    Paragraphs ({activePart.paras.length})
                  </span>
                  <button
                    type="button"
                    onClick={handleAddParagraph}
                    className="glass-btn-secondary !px-2.5 !py-1 !text-[11px]"
                  >
                    <Plus className="h-3 w-3" />
                    Add Paragraph
                  </button>
                </div>

                {activePart.paras.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-zinc-300/80 bg-white/50 p-4 text-center text-[11px] text-zinc-500">
                    No paragraphs yet. Click &ldquo;Add Paragraph&rdquo; above.
                  </div>
                ) : (
                  <div className="max-h-96 space-y-2 overflow-y-auto pr-0.5">
                    {activePart.paras.map((para, pIdx) => (
                      <div
                        key={pIdx}
                        className="space-y-1.5 rounded-xl border border-zinc-200/85 bg-white/90 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-semibold uppercase text-zinc-400">
                              Para #
                            </span>
                            <input
                              type="text"
                              value={para.number ?? ''}
                              onChange={(e) =>
                                handleUpdateParagraph(pIdx, {
                                  number: e.target.value ? e.target.value : null
                                })
                              }
                              placeholder="—"
                              className="glass-input !w-14 !rounded-lg !px-2 !py-0.5 text-center font-mono !text-[11px]"
                            />
                          </div>
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              disabled={pIdx === 0}
                              onClick={() => handleMoveParagraph(pIdx, -1)}
                              className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-30"
                              title="Move up"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={pIdx === activePart.paras.length - 1}
                              onClick={() => handleMoveParagraph(pIdx, 1)}
                              className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-30"
                              title="Move down"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteParagraph(pIdx)}
                              className="rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                              title="Delete paragraph"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        <textarea
                          rows={3}
                          value={para.html}
                          onChange={(e) =>
                            handleUpdateParagraph(pIdx, { html: e.target.value })
                          }
                          placeholder="Enter paragraph text..."
                          className="glass-input w-full !px-2.5 !py-1.5 !text-xs leading-relaxed"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: QUESTIONS MANAGER */}
      {activeTab === 'questions' && (
        <div className="space-y-3">
          {/* Quick-add buttons by question type */}
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {(['mcq', 'pick', 'written', 'explain'] as const).map((qType) => (
              <button
                key={qType}
                type="button"
                onClick={() => handleAddQuestion(qType)}
                className="glass-btn-secondary !px-1.5 !py-1.5 !text-[10px]"
              >
                <Plus className="h-3 w-3" />
                <span>{QUESTION_TYPE_BADGE[qType]}</span>
              </button>
            ))}
          </div>

          {!activePart || activePart.questions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-300/80 bg-white/50 p-4 text-center text-[11px] text-zinc-500">
              No questions in Part {safePartIdx + 1} yet. Add an MCQ, Pick, Written, or Explain
              question above.
            </div>
          ) : (
            <div className="max-h-[540px] space-y-2 overflow-y-auto pr-0.5">
              {activePart.questions.map((q, qIdx) => {
                const isExpanded = expandedQuestionId === q.id;
                const options: ComprehensionOption[] = q.options ?? [];
                const boxes: string[] = q.boxes && q.boxes.length > 0 ? q.boxes : [q.id];
                const boxLabels: string[] = q.boxLabels ?? [];
                const boxPre: string[] = q.boxPre ?? [];
                const pickedAnswers: string[] = Array.isArray(q.answer)
                  ? q.answer
                  : typeof q.answer === 'string' && q.answer
                    ? [q.answer]
                    : [];

                return (
                  <div
                    key={q.id}
                    className={`rounded-xl border transition-colors ${
                      isExpanded
                        ? 'border-zinc-900/35 bg-white shadow-sm'
                        : 'border-zinc-200/85 bg-white/80 hover:bg-white'
                    }`}
                  >
                    {/* Accordion Header */}
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        setExpandedQuestionId((prev) => (prev === q.id ? null : q.id))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setExpandedQuestionId((prev) => (prev === q.id ? null : q.id));
                        }
                      }}
                      className="flex cursor-pointer items-center justify-between gap-2 p-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                        )}
                        <span className="font-mono text-xs font-bold text-zinc-900">
                          Q{q.num}
                        </span>
                        <span className="rounded bg-brand-navy px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">
                          {QUESTION_TYPE_BADGE[q.type]}
                        </span>
                        <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-600">
                          {q.marks}m
                        </span>
                        <span className="truncate text-[11px] text-zinc-600">{q.stem}</span>
                      </div>

                      <div
                        className="flex shrink-0 items-center gap-0.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={qIdx === 0}
                          onClick={() => handleMoveQuestion(qIdx, -1)}
                          className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-30"
                          title="Move up"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={qIdx === activePart.questions.length - 1}
                          onClick={() => handleMoveQuestion(qIdx, 1)}
                          className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-30"
                          title="Move down"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteQuestion(qIdx)}
                          className="rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Delete question"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {/* Accordion Body */}
                    {isExpanded && (
                      <div className="space-y-3 border-t border-zinc-200/75 p-3">
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-12">
                          <div className="col-span-1 space-y-1 sm:col-span-3">
                            <label className="block text-[10px] font-semibold text-zinc-600">
                              Q #
                            </label>
                            <input
                              type="text"
                              value={q.num}
                              onChange={(e) =>
                                handleUpdateQuestion(qIdx, { num: e.target.value })
                              }
                              className="glass-input w-full !rounded-lg !px-2 !py-1 font-mono !text-xs"
                            />
                          </div>

                          <div className="col-span-1 space-y-1 sm:order-3 sm:col-span-3">
                            <label className="block text-[10px] font-semibold text-zinc-600">
                              Marks
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={30}
                              value={q.marks}
                              onChange={(e) =>
                                handleUpdateQuestion(qIdx, {
                                  marks: Math.min(30, Math.max(1, Number(e.target.value) || 1))
                                })
                              }
                              className="glass-input w-full !rounded-lg !px-2 !py-1 !text-xs"
                            />
                          </div>

                          <div className="col-span-2 space-y-1 sm:order-2 sm:col-span-6">
                            <label className="block text-[10px] font-semibold text-zinc-600">
                              Type
                            </label>
                            <select
                              value={q.type}
                              onChange={(e) =>
                                handleChangeQuestionType(
                                  qIdx,
                                  e.target.value as ComprehensionQuestionType
                                )
                              }
                              className="glass-input w-full !rounded-lg !px-2 !py-1 !text-xs"
                            >
                              <option value="mcq">MCQ (Single Choice)</option>
                              <option value="pick">Pick Multiple</option>
                              <option value="written">Written (Short Boxes)</option>
                              <option value="explain">Explain (2-Try Inference)</option>
                            </select>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="block text-[10px] font-semibold text-zinc-600">
                            Question Stem
                          </label>
                          <textarea
                            rows={2}
                            value={q.stem}
                            onChange={(e) =>
                              handleUpdateQuestion(qIdx, { stem: e.target.value })
                            }
                            className="glass-input w-full !px-2.5 !py-1.5 !text-xs"
                          />
                        </div>

                        {/* MCQ & PICK FIELDS */}
                        {(q.type === 'mcq' || q.type === 'pick') && (
                          <div className="space-y-2.5 rounded-xl border border-zinc-200/80 bg-zinc-50/75 p-2.5">
                            {q.type === 'pick' && (
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[11px] font-semibold text-zinc-700">
                                  Required Selections (`need`)
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={10}
                                  value={q.need ?? 2}
                                  onChange={(e) =>
                                    handleUpdateQuestion(qIdx, {
                                      need: Math.min(
                                        10,
                                        Math.max(1, Number(e.target.value) || 1)
                                      )
                                    })
                                  }
                                  className="glass-input !w-16 !rounded-lg !px-2 !py-1 text-center !text-xs"
                                />
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-zinc-700">
                                Options &amp; Correct Answer
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const nextChar = String.fromCharCode(65 + options.length);
                                  handleUpdateQuestion(qIdx, {
                                    options: [
                                      ...options,
                                      { label: nextChar, text: `Option ${nextChar}` }
                                    ]
                                  });
                                }}
                                className="glass-btn-secondary !px-2 !py-0.5 !text-[10px]"
                              >
                                <Plus className="h-3 w-3" />
                                Option
                              </button>
                            </div>

                            <div className="space-y-2">
                              {options.map((opt, oIdx) => {
                                const isCorrect =
                                  q.type === 'mcq'
                                    ? q.answer === opt.label
                                    : pickedAnswers.includes(opt.label);
                                const whyMap = q.why ?? {};

                                return (
                                  <div
                                    key={oIdx}
                                    className={`space-y-1.5 rounded-lg border p-2 ${
                                      isCorrect
                                        ? 'border-emerald-300 bg-emerald-50/60'
                                        : 'border-zinc-200 bg-white'
                                    }`}
                                  >
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type={q.type === 'mcq' ? 'radio' : 'checkbox'}
                                        name={`correct_${q.id}`}
                                        checked={isCorrect}
                                        onChange={(e) => {
                                          if (q.type === 'mcq') {
                                            handleUpdateQuestion(qIdx, { answer: opt.label });
                                          } else {
                                            const nextAns = e.target.checked
                                              ? Array.from(
                                                  new Set([...pickedAnswers, opt.label])
                                                )
                                              : pickedAnswers.filter((a) => a !== opt.label);
                                            handleUpdateQuestion(qIdx, { answer: nextAns });
                                          }
                                        }}
                                        title="Mark as correct answer"
                                        className="h-3.5 w-3.5 shrink-0 text-zinc-900"
                                      />
                                      <input
                                        type="text"
                                        value={opt.label}
                                        onChange={(e) => {
                                          const prevLabel = opt.label;
                                          const newLabel = e.target.value.toUpperCase().slice(0, 8);
                                          const nextOpts = options.map((o, i) =>
                                            i === oIdx ? { ...o, label: newLabel } : o
                                          );
                                          const nextWhy = { ...whyMap };
                                          if (prevLabel !== newLabel && prevLabel in nextWhy) {
                                            nextWhy[newLabel] = nextWhy[prevLabel]!;
                                            delete nextWhy[prevLabel];
                                          }
                                          let nextAnswer = q.answer;
                                          if (q.type === 'mcq' && q.answer === prevLabel) {
                                            nextAnswer = newLabel;
                                          } else if (
                                            q.type === 'pick' &&
                                            Array.isArray(q.answer)
                                          ) {
                                            nextAnswer = q.answer.map((a) =>
                                              a === prevLabel ? newLabel : a
                                            );
                                          }
                                          handleUpdateQuestion(qIdx, {
                                            options: nextOpts,
                                            why: nextWhy,
                                            answer: nextAnswer
                                          });
                                        }}
                                        className="glass-input !w-11 !rounded-md !px-1.5 !py-0.5 text-center font-mono !text-[11px] font-bold"
                                      />
                                      <input
                                        type="text"
                                        value={opt.text}
                                        onChange={(e) => {
                                          const nextOpts = options.map((o, i) =>
                                            i === oIdx ? { ...o, text: e.target.value } : o
                                          );
                                          handleUpdateQuestion(qIdx, { options: nextOpts });
                                        }}
                                        placeholder="Option text..."
                                        className="glass-input min-w-0 flex-1 !rounded-md !px-2 !py-0.5 !text-xs"
                                      />
                                      {options.length > 2 && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const nextOpts = options.filter((_, i) => i !== oIdx);
                                            const nextWhy = { ...whyMap };
                                            delete nextWhy[opt.label];
                                            handleUpdateQuestion(qIdx, {
                                              options: nextOpts,
                                              why: nextWhy
                                            });
                                          }}
                                          className="rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                                          title="Remove option"
                                        >
                                          <Trash2 className="h-3 w-3" />
                                        </button>
                                      )}
                                    </div>

                                    <input
                                      type="text"
                                      value={whyMap[opt.label] ?? ''}
                                      onChange={(e) => {
                                        const nextWhy = { ...whyMap };
                                        if (e.target.value) {
                                          nextWhy[opt.label] = e.target.value;
                                        } else {
                                          delete nextWhy[opt.label];
                                        }
                                        handleUpdateQuestion(qIdx, { why: nextWhy });
                                      }}
                                      placeholder={`Why ${opt.label} is right/wrong (optional)`}
                                      className="glass-input w-full !rounded-md !px-2 !py-0.5 !text-[11px]"
                                    />
                                  </div>
                                );
                              })}
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[10px] font-semibold text-zinc-600">
                                Reveal Note (shown after marking)
                              </label>
                              <input
                                type="text"
                                value={q.reveal ?? ''}
                                onChange={(e) =>
                                  handleUpdateQuestion(qIdx, { reveal: e.target.value })
                                }
                                placeholder="Optional explanation shown after marking..."
                                className="glass-input w-full !rounded-lg !px-2.5 !py-1 !text-xs"
                              />
                            </div>
                          </div>
                        )}

                        {/* WRITTEN FIELDS */}
                        {q.type === 'written' && (
                          <div className="space-y-2.5 rounded-xl border border-zinc-200/80 bg-zinc-50/75 p-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-zinc-700">
                                Answer Boxes ({boxes.length})
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const nextBoxId = `${q.id}_b${boxes.length + 1}`;
                                  handleUpdateQuestion(qIdx, {
                                    boxes: [...boxes, nextBoxId],
                                    boxLabels: [...boxLabels, ''],
                                    boxPre: [...boxPre, '']
                                  });
                                }}
                                className="glass-btn-secondary !px-2 !py-0.5 !text-[10px]"
                              >
                                <Plus className="h-3 w-3" />
                                Box
                              </button>
                            </div>

                            <div className="space-y-1.5">
                              {boxes.map((boxId, bIdx) => (
                                <div
                                  key={bIdx}
                                  className="grid grid-cols-2 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white p-1.5 sm:grid-cols-12"
                                >
                                  <input
                                    type="text"
                                    value={boxPre[bIdx] ?? ''}
                                    onChange={(e) => {
                                      const nextPre = [...boxes].map(
                                        (_, i) => boxPre[i] ?? ''
                                      );
                                      nextPre[bIdx] = e.target.value;
                                      handleUpdateQuestion(qIdx, { boxPre: nextPre });
                                    }}
                                    placeholder="Prefix"
                                    title="Prefix shown before box (boxPre)"
                                    className="glass-input col-span-1 !rounded-md !px-2 !py-1 !text-[11px] sm:col-span-4"
                                  />
                                  <input
                                    type="text"
                                    value={boxLabels[bIdx] ?? ''}
                                    onChange={(e) => {
                                      const nextLabels = [...boxes].map(
                                        (_, i) => boxLabels[i] ?? ''
                                      );
                                      nextLabels[bIdx] = e.target.value;
                                      handleUpdateQuestion(qIdx, { boxLabels: nextLabels });
                                    }}
                                    placeholder="Box label"
                                    title="Label for this box (boxLabels)"
                                    className="glass-input col-span-1 !rounded-md !px-2 !py-1 !text-[11px] sm:col-span-4"
                                  />
                                  <input
                                    type="text"
                                    value={boxId}
                                    onChange={(e) => {
                                      const nextBoxes = [...boxes];
                                      nextBoxes[bIdx] = e.target.value || `${q.id}_b${bIdx + 1}`;
                                      handleUpdateQuestion(qIdx, { boxes: nextBoxes });
                                    }}
                                    placeholder="boxId"
                                    title="Unique Box ID"
                                    className="glass-input col-span-1 !rounded-md !px-1.5 !py-1 font-mono !text-[10px] sm:col-span-3"
                                  />
                                  {boxes.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        handleUpdateQuestion(qIdx, {
                                          boxes: boxes.filter((_, i) => i !== bIdx),
                                          boxLabels: boxLabels.filter((_, i) => i !== bIdx),
                                          boxPre: boxPre.filter((_, i) => i !== bIdx)
                                        });
                                      }}
                                      className="col-span-1 flex justify-center rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                                      title="Remove box"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>

                            <label className="flex cursor-pointer items-center gap-2 text-[11px] font-medium text-zinc-700">
                              <input
                                type="checkbox"
                                checked={Boolean(q.perLine)}
                                onChange={(e) =>
                                  handleUpdateQuestion(qIdx, { perLine: e.target.checked })
                                }
                                className="h-3.5 w-3.5 rounded border-zinc-300 text-zinc-900"
                              />
                              <span>
                                Deduplicate independent points across boxes (<code>perLine</code>)
                              </span>
                            </label>

                            <div className="space-y-1">
                              <label className="block text-[10px] font-semibold text-zinc-600">
                                Mark Scheme Accepted Points (one per line)
                              </label>
                              <LinesArrayTextarea
                                idKey={`${q.id}_ms`}
                                value={q.ms ?? []}
                                onChange={(nextMs) => handleUpdateQuestion(qIdx, { ms: nextMs })}
                                placeholder={'Accepted answer 1\nAccepted answer 2'}
                                rows={3}
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[10px] font-semibold text-zinc-600">
                                Mark Scheme Display Text (msText)
                              </label>
                              <textarea
                                rows={2}
                                value={q.msText ?? ''}
                                onChange={(e) =>
                                  handleUpdateQuestion(qIdx, { msText: e.target.value })
                                }
                                placeholder="Concise mark scheme summary shown to students..."
                                className="glass-input w-full !px-2.5 !py-1.5 !text-xs"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[10px] font-semibold text-zinc-600">
                                AI Examiner Guide (optional)
                              </label>
                              <textarea
                                rows={2}
                                value={q.guide ?? ''}
                                onChange={(e) =>
                                  handleUpdateQuestion(qIdx, { guide: e.target.value })
                                }
                                placeholder="Additional examiner instructions or tolerances..."
                                className="glass-input w-full !px-2.5 !py-1.5 !text-xs"
                              />
                            </div>
                          </div>
                        )}

                        {/* EXPLAIN FIELDS */}
                        {q.type === 'explain' && (
                          <div className="space-y-2.5 rounded-xl border border-zinc-200/80 bg-zinc-50/75 p-2.5">
                            <div className="space-y-1">
                              <label className="block text-[10px] font-semibold text-zinc-600">
                                Passage Highlight Quote (hl)
                              </label>
                              <input
                                type="text"
                                value={q.hl ?? ''}
                                onChange={(e) =>
                                  handleUpdateQuestion(qIdx, { hl: e.target.value })
                                }
                                placeholder="Exact substring in passage to highlight..."
                                className="glass-input w-full !rounded-lg !px-2.5 !py-1 !text-xs"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[10px] font-semibold text-zinc-600">
                                Acceptable Ideas / Points (one per line)
                              </label>
                              <LinesArrayTextarea
                                idKey={`${q.id}_ideas`}
                                value={q.ideas ?? []}
                                onChange={(nextIdeas) =>
                                  handleUpdateQuestion(qIdx, { ideas: nextIdeas })
                                }
                                placeholder={'Idea 1\nIdea 2'}
                                rows={3}
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[10px] font-semibold text-zinc-600">
                                Leak-Ban Terms / Regex (leakBan)
                              </label>
                              <input
                                type="text"
                                value={q.leakBan ?? ''}
                                onChange={(e) =>
                                  handleUpdateQuestion(qIdx, { leakBan: e.target.value })
                                }
                                placeholder="e.g. exhausted|relieved|disappointed"
                                className="glass-input w-full !rounded-lg !px-2.5 !py-1 font-mono !text-[11px]"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[10px] font-semibold text-zinc-600">
                                Model Answer
                              </label>
                              <textarea
                                rows={2}
                                value={q.model ?? ''}
                                onChange={(e) =>
                                  handleUpdateQuestion(qIdx, { model: e.target.value })
                                }
                                placeholder="Full-mark model response revealed after retries..."
                                className="glass-input w-full !px-2.5 !py-1.5 !text-xs"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[10px] font-semibold text-zinc-600">
                                Mark Scheme Summary (msText)
                              </label>
                              <textarea
                                rows={2}
                                value={q.msText ?? ''}
                                onChange={(e) =>
                                  handleUpdateQuestion(qIdx, { msText: e.target.value })
                                }
                                className="glass-input w-full !px-2.5 !py-1.5 !text-xs"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[10px] font-semibold text-zinc-600">
                                AI Examiner Guide (optional)
                              </label>
                              <textarea
                                rows={2}
                                value={q.guide ?? ''}
                                onChange={(e) =>
                                  handleUpdateQuestion(qIdx, { guide: e.target.value })
                                }
                                className="glass-input w-full !px-2.5 !py-1.5 !text-xs"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
