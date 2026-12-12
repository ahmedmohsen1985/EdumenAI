'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AudioExtractCue,
  ComprehensionPart,
  TemplateBlock
} from '@edumenai/shared';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Download,
  FileAudio,
  Headphones,
  ListPlus,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  UploadCloud,
  X
} from 'lucide-react';
import {
  transcribeExerciseAudioAdmin,
  uploadExerciseAudioAdmin,
  type UploadedAudioAsset
} from '../../../lib/admin-exercises-api';
import { getApiUrl } from '../../../lib/api';
import {
  transcribeExerciseAudioInstructor,
  uploadExerciseAudioInstructor
} from '../../../lib/instructor-api';

interface ListeningAudioInspectorProps {
  block: TemplateBlock;
  allBlocks: TemplateBlock[];
  mode: 'admin' | 'instructor';
  onChangeBlock: (updated: TemplateBlock) => void;
  onUpdateOtherBlock?: (updated: TemplateBlock) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function normalizeCues(raw: unknown): AudioExtractCue[] {
  if (!Array.isArray(raw)) return [];
  const list: AudioExtractCue[] = [];
  for (let idx = 0; idx < raw.length; idx += 1) {
    const item = raw[idx];
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    list.push({
      id: typeof record.id === 'string' && record.id ? record.id : `cue_${idx + 1}`,
      taskLabel:
        typeof record.taskLabel === 'string' && record.taskLabel.trim()
          ? record.taskLabel
          : 'Task 1',
      label:
        typeof record.label === 'string' && record.label.trim()
          ? record.label
          : String(idx + 1).padStart(2, '0'),
      startSeconds:
        typeof record.startSeconds === 'number' && Number.isFinite(record.startSeconds)
          ? Math.max(0, record.startSeconds)
          : 0,
      ...(typeof record.endSeconds === 'number' && Number.isFinite(record.endSeconds)
        ? { endSeconds: Math.max(0, record.endSeconds) }
        : {})
    });
  }
  return list;
}

function splitTranscriptParagraphs(transcript: string): string[] {
  const normalized = transcript.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const byBlankLine = normalized
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (byBlankLine.length > 1) return byBlankLine;
  return normalized
    .split('\n')
    .map((p) => p.trim())
    .filter(Boolean);
}

export function ListeningAudioInspector({
  block,
  allBlocks,
  mode,
  onChangeBlock,
  onUpdateOtherBlock
}: ListeningAudioInspectorProps): React.ReactElement {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const props = (block.props ?? {}) as Record<string, unknown>;
  const title = typeof props.title === 'string' ? props.title : 'Listening Recording';
  const note =
    typeof props.note === 'string'
      ? props.note
      : 'Press an extract number to jump directly to that recording section.';
  const audioAssetId =
    typeof props.audioAssetId === 'string' && props.audioAssetId.trim()
      ? props.audioAssetId.trim()
      : null;
  const audioUrl = typeof props.audioUrl === 'string' ? props.audioUrl : '';
  const cues = useMemo(() => normalizeCues(props.cues), [props.cues]);

  const comprehensionBlocks = useMemo(
    () =>
      allBlocks
        .filter((b) => b.type === 'comprehension_section')
        .sort((a, b) => a.order - b.order),
    [allBlocks]
  );

  const [uploadedMeta, setUploadedMeta] = useState<UploadedAudioAsset | null>(null);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [isTranscribing, setIsTranscribing] = useState<boolean>(false);
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [targetSectionId, setTargetSectionId] = useState<string>('');
  const [appendFeedback, setAppendFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (
      comprehensionBlocks.length > 0 &&
      !comprehensionBlocks.some((b) => b.id === targetSectionId)
    ) {
      setTargetSectionId(comprehensionBlocks[0]!.id);
    } else if (comprehensionBlocks.length === 0 && targetSectionId) {
      setTargetSectionId('');
    }
  }, [comprehensionBlocks, targetSectionId]);

  const updateProps = (patch: Record<string, unknown>): void => {
    onChangeBlock({
      ...block,
      props: {
        ...block.props,
        ...patch
      }
    });
  };

  const handleAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadError(null);
    setTranscribeError(null);
    setIsUploading(true);
    try {
      const uploaded =
        mode === 'admin'
          ? await uploadExerciseAudioAdmin(file)
          : await uploadExerciseAudioInstructor(file);
      setUploadedMeta(uploaded);
      updateProps({
        audioAssetId: uploaded.assetId
      });
    } catch (err: unknown) {
      setUploadError(err instanceof Error ? err.message : 'Audio upload failed.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleTranscribe = async (): Promise<void> => {
    if (!audioAssetId || isTranscribing) return;
    setTranscribeError(null);
    setAppendFeedback(null);
    setIsTranscribing(true);
    try {
      const res =
        mode === 'admin'
          ? await transcribeExerciseAudioAdmin(audioAssetId)
          : await transcribeExerciseAudioInstructor(audioAssetId);
      setTranscript(res.transcript || '');
    } catch (err: unknown) {
      setTranscribeError(err instanceof Error ? err.message : 'AI transcription failed.');
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleCopyTranscript = async (): Promise<void> => {
    if (!transcript.trim()) return;
    try {
      await navigator.clipboard.writeText(transcript);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setTranscribeError('Clipboard permission denied. Select and copy text manually.');
    }
  };

  const handleDownloadTranscript = (): void => {
    if (!transcript.trim()) return;
    const blob = new Blob([transcript], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeTitle = (title || 'listening-transcript')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    link.href = url;
    link.download = `${safeTitle || 'listening'}-transcript.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleAppendToComprehension = (): void => {
    const paragraphs = splitTranscriptParagraphs(transcript);
    if (paragraphs.length === 0) return;

    const target = comprehensionBlocks.find((b) => b.id === targetSectionId);
    if (!target) return;

    const targetProps = (target.props ?? {}) as Record<string, unknown>;
    const existingParts: ComprehensionPart[] = Array.isArray(targetProps.parts)
      ? (targetProps.parts as ComprehensionPart[])
      : [];

    const firstPart: ComprehensionPart = existingParts[0] ?? {
      id: `part_${Date.now().toString(36)}`,
      paras: [],
      questions: []
    };

    const existingParas = Array.isArray(firstPart.paras) ? firstPart.paras : [];
    const maxNum = existingParas.reduce((max, p) => {
      const parsed = p.number ? Number.parseInt(p.number, 10) : 0;
      return Number.isFinite(parsed) && parsed > max ? parsed : max;
    }, existingParas.length);

    const newParas = paragraphs.map((text, idx) => ({
      number: String(maxNum + idx + 1).padStart(2, '0'),
      html: text
    }));

    const updatedFirstPart: ComprehensionPart = {
      ...firstPart,
      paras: [...existingParas, ...newParas]
    };

    const nextParts =
      existingParts.length > 0
        ? [updatedFirstPart, ...existingParts.slice(1)]
        : [updatedFirstPart];

    const updater = onUpdateOtherBlock ?? onChangeBlock;
    updater({
      ...target,
      props: {
        ...targetProps,
        parts: nextParts
      }
    });

    const sectionTitle =
      typeof targetProps.title === 'string' && targetProps.title.trim()
        ? targetProps.title
        : target.label || 'Comprehension Section';
    setAppendFeedback(`Appended ${newParas.length} paragraphs to ${sectionTitle}.`);
  };

  const handleAddCue = (): void => {
    const lastCue = cues[cues.length - 1];
    const nextNum = String(cues.length + 1).padStart(2, '0');
    const nextCue: AudioExtractCue = {
      id: `cue_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      taskLabel: lastCue?.taskLabel || 'Task 1',
      label: nextNum,
      startSeconds: lastCue ? lastCue.startSeconds + 30 : 0
    };
    updateProps({ cues: [...cues, nextCue] });
  };

  const handleUpdateCue = (index: number, patch: Partial<AudioExtractCue>): void => {
    const next = cues.map((cue, idx) => (idx === index ? { ...cue, ...patch } : cue));
    updateProps({ cues: next });
  };

  const handleMoveCue = (index: number, dir: -1 | 1): void => {
    const target = index + dir;
    if (target < 0 || target >= cues.length) return;
    const next = [...cues];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item!);
    updateProps({ cues: next });
  };

  const handleDeleteCue = (index: number): void => {
    updateProps({ cues: cues.filter((_, idx) => idx !== index) });
  };

  const handleSortCues = (): void => {
    const next = [...cues].sort((a, b) => a.startSeconds - b.startSeconds);
    updateProps({ cues: next });
  };

  const resolvedAudioSrc = audioAssetId
    ? getApiUrl(`/api/exercises/audio/${encodeURIComponent(audioAssetId)}`)
    : audioUrl.trim() || null;

  return (
    <div className="space-y-4 border-t border-zinc-200/70 pt-3">
      <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-400">
        <Headphones className="h-3.5 w-3.5" />
        Listening Audio Player
      </h3>

      {/* Title & Note */}
      <div className="space-y-2.5">
        <div className="space-y-1">
          <label className="block text-xs font-semibold text-zinc-700">Player Title</label>
          <input
            type="text"
            value={title}
            onChange={(e) => updateProps({ title: e.target.value })}
            placeholder="Listening Recording"
            className="glass-input w-full !px-3 !py-1.5 !text-xs"
          />
        </div>

        <div className="space-y-1">
          <label className="block text-xs font-semibold text-zinc-700">Student Note</label>
          <textarea
            rows={2}
            value={note}
            onChange={(e) => updateProps({ note: e.target.value })}
            placeholder="Press an extract number to jump directly to that recording section."
            className="glass-input w-full !px-3 !py-1.5 !text-xs"
          />
        </div>
      </div>

      {/* Audio File Upload & URL */}
      <div className="space-y-2.5 rounded-xl border border-zinc-200/80 bg-white/60 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-zinc-800">Audio Recording</span>
          <span className="text-[10px] font-medium text-zinc-400">MP3 · WAV · M4A · OGG</span>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".mp3,.wav,.m4a,.ogg,.webm,audio/*"
          onChange={(e) => void handleAudioUpload(e)}
          className="hidden"
        />

        {audioAssetId ? (
          <div className="space-y-2 rounded-lg border border-zinc-200/90 bg-white/90 p-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-navy text-white">
                  <FileAudio className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-zinc-900">
                    {uploadedMeta?.assetId === audioAssetId
                      ? uploadedMeta.fileName
                      : 'Uploaded Audio Asset'}
                  </p>
                  <p className="truncate font-mono text-[10px] text-zinc-500">
                    ID: {audioAssetId}
                    {uploadedMeta?.assetId === audioAssetId
                      ? ` · ${formatBytes(uploadedMeta.sizeBytes)}`
                      : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => updateProps({ audioAssetId: null })}
                title="Remove uploaded audio asset"
                className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {resolvedAudioSrc && (
              <audio
                controls
                preload="metadata"
                src={resolvedAudioSrc}
                className="h-8 w-full"
              />
            )}

            <button
              type="button"
              disabled={isUploading}
              onClick={() => fileInputRef.current?.click()}
              className="glass-btn-secondary w-full !py-1.5 !text-[11px]"
            >
              {isUploading ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <UploadCloud className="h-3 w-3" />
              )}
              {isUploading ? 'Uploading audio...' : 'Replace Audio File'}
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={isUploading}
            onClick={() => fileInputRef.current?.click()}
            className="glass-btn-secondary w-full !py-2 !text-xs"
          >
            {isUploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <UploadCloud className="h-3.5 w-3.5" />
            )}
            {isUploading ? 'Uploading audio...' : 'Upload MP3 / WAV / M4A'}
          </button>
        )}

        {uploadError && (
          <div className="flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] font-medium text-rose-700">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{uploadError}</span>
          </div>
        )}

        <div className="space-y-1 pt-1">
          <label className="block text-[11px] font-semibold text-zinc-600">
            External Audio URL (optional fallback)
          </label>
          <input
            type="url"
            value={audioUrl}
            onChange={(e) => updateProps({ audioUrl: e.target.value || null })}
            placeholder="https://..."
            className="glass-input w-full !px-2.5 !py-1.5 !text-xs"
          />
        </div>
      </div>

      {/* AI Transcript Extraction */}
      <div className="space-y-2.5 rounded-xl border border-zinc-200/80 bg-white/60 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-zinc-800">AI Transcript Extraction</span>
          {!audioAssetId && (
            <span className="text-[10px] font-medium text-zinc-400">Upload audio first</span>
          )}
        </div>

        <button
          type="button"
          disabled={!audioAssetId || isTranscribing}
          onClick={() => void handleTranscribe()}
          className="glass-btn-primary w-full !py-2 !text-xs"
        >
          {isTranscribing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Extracting Transcript with AI...</span>
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5" />
              <span>Extract Transcript with AI</span>
            </>
          )}
        </button>

        {transcribeError && (
          <div className="flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] font-medium text-rose-700">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{transcribeError}</span>
          </div>
        )}

        {transcript && (
          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-zinc-700">Transcript Preview</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyTranscript()}
                  className="glass-btn-secondary !px-2 !py-1 !text-[11px]"
                >
                  {copied ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadTranscript}
                  className="glass-btn-secondary !px-2 !py-1 !text-[11px]"
                  title="Download transcript as .txt"
                >
                  <Download className="h-3 w-3" />
                  <span>.txt</span>
                </button>
              </div>
            </div>

            <textarea
              rows={6}
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              className="glass-input w-full !px-2.5 !py-2 !text-xs leading-relaxed"
            />

            {comprehensionBlocks.length > 0 ? (
              <div className="space-y-1.5 rounded-lg border border-zinc-200/80 bg-white/80 p-2">
                {comprehensionBlocks.length > 1 && (
                  <select
                    value={targetSectionId}
                    onChange={(e) => setTargetSectionId(e.target.value)}
                    className="glass-input w-full !px-2 !py-1 !text-[11px]"
                  >
                    {comprehensionBlocks.map((sec) => {
                      const secProps = (sec.props ?? {}) as Record<string, unknown>;
                      const secTitle =
                        typeof secProps.title === 'string' && secProps.title
                          ? secProps.title
                          : sec.label || sec.id;
                      const secName =
                        typeof secProps.name === 'string' && secProps.name
                          ? ` — ${secProps.name}`
                          : '';
                      return (
                        <option key={sec.id} value={sec.id}>
                          {secTitle}
                          {secName}
                        </option>
                      );
                    })}
                  </select>
                )}
                <button
                  type="button"
                  onClick={handleAppendToComprehension}
                  className="glass-btn-secondary w-full !whitespace-normal !py-1.5 text-center !text-[11px]"
                >
                  <ListPlus className="h-3.5 w-3.5" />
                  <span>
                    Append Paragraphs to{' '}
                    {(() => {
                      const sec = comprehensionBlocks.find((b) => b.id === targetSectionId);
                      const secTitle =
                        sec && typeof sec.props?.title === 'string' && sec.props.title
                          ? sec.props.title
                          : 'Comprehension Section';
                      return secTitle;
                    })()}
                  </span>
                </button>
                {appendFeedback && (
                  <p className="text-[11px] font-medium text-emerald-700">{appendFeedback}</p>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-zinc-500">
                Add a Comprehension Section block on the canvas to append transcript paragraphs
                directly.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Extract Jump Cues CRUD */}
      <div className="space-y-2.5 rounded-xl border border-zinc-200/80 bg-white/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-xs font-semibold text-zinc-800">
              Extract Jump Cues ({cues.length})
            </span>
            <p className="text-[10px] text-zinc-500">
              Quick-jump timestamps grouped by Task Label.
            </p>
          </div>
          <div className="flex items-center gap-1">
            {cues.length > 1 && (
              <button
                type="button"
                onClick={handleSortCues}
                className="glass-btn-secondary !px-2 !py-1 !text-[10px]"
                title="Sort cues chronologically"
              >
                Sort
              </button>
            )}
            <button
              type="button"
              onClick={handleAddCue}
              className="glass-btn-secondary !px-2 !py-1 !text-[11px]"
            >
              <Plus className="h-3 w-3" />
              Add Cue
            </button>
          </div>
        </div>

        {cues.length === 0 ? (
          <div className="rounded-lg border border-dashed border-zinc-300/80 bg-white/50 px-3 py-4 text-center text-[11px] text-zinc-500">
            No extract jump cues yet. Click &ldquo;Add Cue&rdquo; to create buttons like Task 1 →
            01 (0:12).
          </div>
        ) : (
          <div className="max-h-72 space-y-2 overflow-y-auto pr-0.5">
            {cues.map((cue, idx) => (
              <div
                key={cue.id}
                className="space-y-2 rounded-lg border border-zinc-200/85 bg-white/90 p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-semibold text-zinc-500">
                    Cue #{idx + 1} · {formatSeconds(cue.startSeconds)}
                  </span>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleMoveCue(idx, -1)}
                      className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-30"
                      title="Move up"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === cues.length - 1}
                      onClick={() => handleMoveCue(idx, 1)}
                      className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-30"
                      title="Move down"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCue(idx)}
                      className="rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                      title="Delete cue"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-1.5 min-[400px]:grid-cols-12">
                  <div className="space-y-0.5 min-[400px]:col-span-5">
                    <label className="block text-[10px] font-semibold text-zinc-600">
                      Task Label
                    </label>
                    <input
                      type="text"
                      value={cue.taskLabel}
                      onChange={(e) => handleUpdateCue(idx, { taskLabel: e.target.value })}
                      placeholder="Task 1"
                      className="glass-input w-full !rounded-lg !px-2 !py-1 !text-[11px]"
                    />
                  </div>
                  <div className="space-y-0.5 min-[400px]:col-span-3">
                    <label className="block text-[10px] font-semibold text-zinc-600">
                      Extract
                    </label>
                    <input
                      type="text"
                      value={cue.label}
                      onChange={(e) => handleUpdateCue(idx, { label: e.target.value })}
                      placeholder="01"
                      className="glass-input w-full !rounded-lg !px-2 !py-1 font-mono !text-[11px]"
                    />
                  </div>
                  <div className="space-y-0.5 min-[400px]:col-span-4">
                    <label className="block text-[10px] font-semibold text-zinc-600">
                      Start (sec)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={cue.startSeconds}
                      onChange={(e) =>
                        handleUpdateCue(idx, {
                          startSeconds: Math.max(0, Number(e.target.value) || 0)
                        })
                      }
                      className="glass-input w-full !rounded-lg !px-2 !py-1 font-mono !text-[11px]"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
