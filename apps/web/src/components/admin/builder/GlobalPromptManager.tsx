'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  buildMarkingJsonSchema,
  DEFAULT_TASK_EXTRACTION_PROMPT,
  TRANSCRIPTION_JSON_SCHEMA,
  type AiTaskType,
  type MarkingMarksLimits,
  type PromptEntry,
  type TemplateBlock
} from '@edumenai/shared';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCode2,
  Lock,
  Plus,
  Sparkles,
  Trash2
} from 'lucide-react';

interface GlobalPromptManagerProps {
  promptEntries: PromptEntry[];
  canvasBlocks: TemplateBlock[];
  marksLimits?: Partial<MarkingMarksLimits>;
  onValidationChange?: (error: string | null) => void;
  onChangePrompts: (next: PromptEntry[]) => void;
}

interface StarterPreset {
  key: string;
  label: string;
  taskType: AiTaskType;
  content: string;
  outputSchema: Record<string, unknown> | null;
}

function getStarterPresets(
  marksLimits?: Partial<MarkingMarksLimits>
): ReadonlyArray<StarterPreset> {
  return [
    {
      key: 'task_extraction_prompt',
      label: 'Task Question OCR Prompt',
      taskType: 'vision',
      content: DEFAULT_TASK_EXTRACTION_PROMPT,
      outputSchema: null
    },
    {
      key: 'transcription_prompt',
      label: 'Forensic Handwriting OCR Prompt',
      taskType: 'vision',
      content:
        'Transcribe the student handwriting verbatim character-by-character without autocorrecting spelling or grammar mistakes.',
      outputSchema: TRANSCRIPTION_JSON_SCHEMA as unknown as Record<string, unknown>
    },
    {
      key: 'marking_protocol',
      label: 'Core Marking Protocol',
      taskType: 'evaluation',
      content:
        'Evaluate the student response strictly against the rubric and return structured JSON marks, justifications, error items, content feedback, and corrected version.',
      outputSchema: buildMarkingJsonSchema(marksLimits) as unknown as Record<string, unknown>
    },
    {
      key: 'rubric_and_anchors',
      label: 'Rubric & Band Descriptors',
      taskType: 'evaluation',
      content:
        'Provide band descriptors, mark allocation boundaries, and anchor examples here.',
      outputSchema: null
    }
  ];
}

function getUniqueKey(base: string, existing: readonly PromptEntry[]): string {
  const existingKeys = new Set(existing.map((e) => e.key));
  if (!existingKeys.has(base)) return base;
  let i = 2;
  while (existingKeys.has(`${base}_${i}`)) {
    i += 1;
  }
  return `${base}_${i}`;
}

export function GlobalPromptManager({
  promptEntries,
  canvasBlocks,
  marksLimits,
  onValidationChange,
  onChangePrompts
}: GlobalPromptManagerProps): React.ReactElement {
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [showSchemaPreview, setShowSchemaPreview] = useState<boolean>(false);
  const [confirmDeleteIndex, setConfirmDeleteIndex] = useState<number | null>(null);

  const safeSelectedIndex =
    promptEntries.length === 0
      ? -1
      : Math.min(Math.max(selectedIndex, 0), promptEntries.length - 1);

  const selectedEntry =
    safeSelectedIndex >= 0 ? promptEntries[safeSelectedIndex] ?? null : null;

  const starterPresets = useMemo(() => getStarterPresets(marksLimits), [marksLimits]);

  const referencedBlocksByPromptKey = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const b of canvasBlocks) {
      const name = b.label || b.id;
      if (b.bindings?.promptKey) {
        const list = map.get(b.bindings.promptKey) ?? [];
        list.push(name);
        map.set(b.bindings.promptKey, list);
      }
      for (const pk of b.bindings?.promptKeys ?? []) {
        const list = map.get(pk) ?? [];
        list.push(name);
        map.set(pk, list);
      }
    }
    return map;
  }, [canvasBlocks]);

  const duplicateKeys = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of promptEntries) {
      counts.set(p.key, (counts.get(p.key) ?? 0) + 1);
    }
    return counts;
  }, [promptEntries]);

  const overallValidationError = useMemo((): string | null => {
    for (let idx = 0; idx < promptEntries.length; idx += 1) {
      const entry = promptEntries[idx]!;
      const trimmedKey = entry.key.trim();
      if (!trimmedKey || !/^[a-z0-9_]+$/.test(trimmedKey)) {
        return `Prompt "${entry.label || `#${idx + 1}`}" has an empty or invalid key.`;
      }
      if ((duplicateKeys.get(entry.key) ?? 0) > 1) {
        return `Duplicate prompt key "${entry.key}".`;
      }
    }
    return null;
  }, [duplicateKeys, promptEntries]);

  useEffect(() => {
    onValidationChange?.(overallValidationError);
  }, [onValidationChange, overallValidationError]);

  const handleSelect = (idx: number): void => {
    setSelectedIndex(idx);
    setConfirmDeleteIndex(null);
    setShowSchemaPreview(false);
  };

  const handleAddBlank = (): void => {
    const key = getUniqueKey('custom_prompt', promptEntries);
    const created: PromptEntry = {
      key,
      label: 'New Prompt Entry',
      taskType: 'evaluation',
      content: 'Write your system instructions here...',
      outputSchema: null
    };
    const next = [...promptEntries, created];
    onChangePrompts(next);
    setSelectedIndex(next.length - 1);
  };

  const handleAddPreset = (preset: StarterPreset): void => {
    const key = getUniqueKey(preset.key, promptEntries);
    const created: PromptEntry = {
      key,
      label: preset.label,
      taskType: preset.taskType,
      content: preset.content,
      outputSchema: preset.outputSchema
    };
    const next = [...promptEntries, created];
    onChangePrompts(next);
    setSelectedIndex(next.length - 1);
  };

  const handleClone = (entry: PromptEntry): void => {
    const key = getUniqueKey(`${entry.key}_copy`, promptEntries);
    const cloned: PromptEntry = {
      ...entry,
      key,
      label: `${entry.label} (Copy)`
    };
    const next = [...promptEntries, cloned];
    onChangePrompts(next);
    setSelectedIndex(next.length - 1);
  };

  const handleDelete = (idxToRemove: number): void => {
    const next = promptEntries.filter((_, idx) => idx !== idxToRemove);
    onChangePrompts(next);
    setConfirmDeleteIndex(null);
    if (safeSelectedIndex >= next.length) {
      setSelectedIndex(Math.max(0, next.length - 1));
    }
  };

  const updateSelected = (patch: Partial<PromptEntry>): void => {
    if (safeSelectedIndex < 0) return;
    const next = promptEntries.map((p, idx) =>
      idx === safeSelectedIndex ? { ...p, ...patch } : p
    );
    onChangePrompts(next);
  };

  const managedSchemaObject = useMemo(() => {
    if (!selectedEntry) return null;
    if (selectedEntry.taskType === 'evaluation') {
      return buildMarkingJsonSchema(marksLimits) as unknown as Record<string, unknown>;
    }
    if (selectedEntry.taskType === 'vision') {
      return selectedEntry.outputSchema && typeof selectedEntry.outputSchema === 'object'
        ? (TRANSCRIPTION_JSON_SCHEMA as unknown as Record<string, unknown>)
        : null;
    }
    return null;
  }, [marksLimits, selectedEntry]);

  const isVisionStructured =
    selectedEntry?.taskType === 'vision' &&
    Boolean(selectedEntry.outputSchema && typeof selectedEntry.outputSchema === 'object');

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Left Prompt List */}
      <div className="min-w-0 space-y-4 lg:col-span-4">
        <div className="glass-panel space-y-3 rounded-2xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/70 pb-3">
            <div>
              <h2 className="text-sm font-bold tracking-tight text-zinc-900">Global Prompts</h2>
              <p className="text-xs text-zinc-500">{promptEntries.length} entries</p>
            </div>
            <button
              type="button"
              onClick={handleAddBlank}
              className="glass-btn-primary !inline-flex !items-center !gap-1 !px-3 !py-1.5 !text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              New Prompt
            </button>
          </div>

          <div className="space-y-2">
            {promptEntries.map((entry, idx) => {
              const isSelected = idx === safeSelectedIndex;
              const refs = referencedBlocksByPromptKey.get(entry.key) ?? [];

              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleSelect(idx)}
                  className={`w-full rounded-xl border p-3 text-left transition-colors transition-shadow duration-150 ${
                    isSelected
                      ? 'border-zinc-900/80 bg-white/95 shadow-glass ring-2 ring-zinc-900/10'
                      : 'border-white/80 bg-white/65 backdrop-blur-sm hover:border-zinc-300/90 hover:bg-white/90'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-bold text-zinc-900">
                      {entry.label || '(Untitled Prompt)'}
                    </span>
                    <span className="rounded-md border border-zinc-200/70 bg-zinc-100/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-zinc-700">
                      {entry.taskType}
                    </span>
                  </div>
                  <div className="mt-1 truncate font-mono text-[11px] text-zinc-500">
                    {entry.key || '(missing key)'}
                  </div>
                  {refs.length > 0 && (
                    <div className="mt-1.5 text-[10px] font-medium text-emerald-700">
                      Bound to: {refs.join(', ')}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Starter Presets */}
          <div className="border-t border-zinc-200/70 pt-3">
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              Quick Starter Presets
            </div>
            <div className="flex flex-wrap gap-1.5">
              {starterPresets.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => handleAddPreset(preset)}
                  className="glass-pill inline-flex items-center gap-1 !px-2.5 !py-1 text-[11px] font-medium text-zinc-700 transition-colors hover:border-zinc-400 hover:bg-white/90 hover:text-zinc-900"
                >
                  <Sparkles className="h-3 w-3 text-zinc-600" />
                  {preset.key}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Right Prompt Editor */}
      <div className="min-w-0 lg:col-span-8">
        {!selectedEntry ? (
          <div className="glass-panel rounded-2xl border border-dashed border-zinc-300/80 p-8 text-center sm:p-10">
            <FileCode2 className="mx-auto h-10 w-10 text-zinc-300" />
            <p className="mt-2 text-sm font-semibold text-zinc-800">No prompt selected</p>
            <p className="mt-1 text-xs text-zinc-500">
              Add a new prompt or select one from the list to edit its instructions and schema.
            </p>
          </div>
        ) : (
          <div className="glass-panel space-y-4 rounded-2xl p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/70 pb-4">
              <div className="min-w-0">
                <h3 className="truncate text-base font-bold tracking-tight text-zinc-900">
                  {selectedEntry.label || '(Untitled Prompt)'}
                </h3>
                <p className="truncate font-mono text-xs text-zinc-500">
                  {selectedEntry.key || '(missing key)'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleClone(selectedEntry)}
                  className="glass-btn-secondary !inline-flex !items-center !gap-1.5 !px-3 !py-1.5 !text-xs"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Clone
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteIndex(safeSelectedIndex)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200/90 bg-rose-50/90 px-3 py-1.5 text-xs font-semibold text-rose-700 backdrop-blur-sm transition-colors hover:bg-rose-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </div>
            </div>

            {confirmDeleteIndex === safeSelectedIndex && (
              <div className="space-y-2 rounded-xl border border-rose-300/90 bg-rose-50/90 p-4 text-xs text-rose-900 backdrop-blur-sm">
                <div className="flex items-start gap-2 font-semibold">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <div>
                    <p>Delete prompt &quot;{selectedEntry.key || selectedEntry.label}&quot;?</p>
                    {(referencedBlocksByPromptKey.get(selectedEntry.key)?.length ?? 0) > 0 && (
                      <p className="mt-1 font-normal text-rose-800">
                        Warning: This prompt is currently referenced by canvas blocks:{' '}
                        <strong>
                          {referencedBlocksByPromptKey.get(selectedEntry.key)?.join(', ')}
                        </strong>
                        .
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleDelete(safeSelectedIndex)}
                    className="rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white transition-colors hover:bg-rose-700"
                  >
                    Confirm Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteIndex(null)}
                    className="glass-btn-secondary !rounded-lg !px-3 !py-1.5 !text-xs"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-zinc-700">Key *</label>
                <input
                  type="text"
                  value={selectedEntry.key}
                  onChange={(e) =>
                    updateSelected({ key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })
                  }
                  className="glass-input w-full !px-3 !py-2 font-mono !text-xs"
                />
                {!selectedEntry.key.trim() ? (
                  <p className="text-[11px] font-medium text-rose-600">
                    Key is required (a-z, 0-9, _).
                  </p>
                ) : (duplicateKeys.get(selectedEntry.key) ?? 0) > 1 ? (
                  <p className="text-[11px] font-medium text-rose-600">
                    Key must be unique across prompts.
                  </p>
                ) : null}
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-zinc-700">Label *</label>
                <input
                  type="text"
                  value={selectedEntry.label}
                  onChange={(e) => updateSelected({ label: e.target.value })}
                  className="glass-input w-full !px-3 !py-2 !text-xs"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-zinc-700">AI Task Type</label>
                <select
                  value={selectedEntry.taskType}
                  onChange={(e) => updateSelected({ taskType: e.target.value as AiTaskType })}
                  className="glass-input w-full !px-3 !py-2 !text-xs font-medium"
                >
                  <option value="vision">vision (OCR / Image / PDF)</option>
                  <option value="evaluation">evaluation (Marking / Rubric)</option>
                  <option value="audio">audio (Whisper / Speech)</option>
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-zinc-700">
                Description (optional)
              </label>
              <input
                type="text"
                value={selectedEntry.description ?? ''}
                onChange={(e) =>
                  updateSelected({ description: e.target.value || undefined })
                }
                placeholder="Brief note about when this prompt runs..."
                className="glass-input w-full !px-3 !py-2 !text-xs"
              />
            </div>

            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-zinc-700">
                  Prompt Content (Verbatim System Instructions) *
                </label>
                <span className="text-[11px] text-zinc-400">
                  {selectedEntry.content.length} chars
                </span>
              </div>
              <textarea
                rows={11}
                value={selectedEntry.content}
                onChange={(e) => updateSelected({ content: e.target.value })}
                className="glass-input w-full !px-3 !py-2 font-mono !text-xs leading-relaxed"
              />
            </div>

            <div className="space-y-3 border-t border-zinc-200/70 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Lock className="h-3.5 w-3.5 text-zinc-500" />
                  <span className="text-xs font-semibold text-zinc-800">
                    System-Managed Output Format
                  </span>
                  <span className="rounded-full border border-emerald-200 bg-emerald-50/85 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                    Locked &amp; Auto-Synced
                  </span>
                </div>

                {managedSchemaObject && (
                  <button
                    type="button"
                    onClick={() => setShowSchemaPreview((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900"
                  >
                    {showSchemaPreview ? (
                      <>
                        <ChevronUp className="h-3.5 w-3.5" />
                        Hide Read-Only Schema
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-3.5 w-3.5" />
                        Inspect Read-Only Schema
                      </>
                    )}
                  </button>
                )}
              </div>

              {selectedEntry.taskType === 'evaluation' ? (
                <p className="rounded-xl border border-zinc-200/80 bg-zinc-50/80 px-3.5 py-2.5 text-xs leading-relaxed text-zinc-600">
                  Evaluation outputs use EdumenAI&apos;s fixed structured marking report format (
                  <code className="font-mono text-[11px]">marks</code>,{' '}
                  <code className="font-mono text-[11px]">justification</code>,{' '}
                  <code className="font-mono text-[11px]">errors</code>,{' '}
                  <code className="font-mono text-[11px]">content_feedback</code>,{' '}
                  <code className="font-mono text-[11px]">corrected_version</code>) automatically
                  synced to your exercise&apos;s mark limits.
                </p>
              ) : selectedEntry.taskType === 'vision' ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/80 px-3.5 py-2.5">
                  <p className="text-xs text-zinc-600">
                    Choose the system-managed vision output format:
                  </p>
                  <div className="flex max-w-full flex-wrap rounded-xl border border-zinc-200/90 bg-white p-0.5 sm:inline-flex">
                    <button
                      type="button"
                      onClick={() =>
                        updateSelected({
                          outputSchema:
                            TRANSCRIPTION_JSON_SCHEMA as unknown as Record<string, unknown>
                        })
                      }
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        isVisionStructured
                          ? 'bg-brand-navy text-white'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Structured Handwriting OCR
                    </button>
                    <button
                      type="button"
                      onClick={() => updateSelected({ outputSchema: null })}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        !isVisionStructured
                          ? 'bg-brand-navy text-white'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Plain Text Extraction
                    </button>
                  </div>
                </div>
              ) : (
                <p className="rounded-xl border border-zinc-200/80 bg-zinc-50/80 px-3.5 py-2.5 text-xs text-zinc-600">
                  Plain text / system-managed output format for this AI task type.
                </p>
              )}

              {showSchemaPreview && managedSchemaObject && (
                <pre className="max-h-56 overflow-auto rounded-xl border border-zinc-200/80 bg-zinc-950/[0.03] p-3 font-mono text-[11px] leading-relaxed text-zinc-700 select-all">
                  {JSON.stringify(managedSchemaObject, null, 2)}
                </pre>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
