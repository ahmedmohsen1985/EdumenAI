'use client';

import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Headphones, Play, Volume2 } from 'lucide-react';
import {
  ListeningAudioPlayerPropsSchema,
  type AudioExtractCue,
  type TemplateBlock
} from '@edumenai/shared';
import type { BlockDefinition, BlockRuntimeContext } from '../types.js';

function resolveAudioBaseUrl(ctxBaseUrl?: string): string {
  if (ctxBaseUrl && ctxBaseUrl.trim()) {
    return ctxBaseUrl.trim().replace(/\/$/, '');
  }
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const envUrl = proc?.env?.NEXT_PUBLIC_API_URL;
  if (envUrl && envUrl.trim()) {
    return envUrl.trim().replace(/\/$/, '');
  }
  if (
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
  ) {
    return `${window.location.protocol}//${window.location.hostname}:4000`;
  }
  return '';
}

function formatSeconds(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

interface CueGroup {
  taskLabel: string;
  cues: AudioExtractCue[];
}

function groupCuesByTask(cues: readonly AudioExtractCue[]): CueGroup[] {
  const groups: CueGroup[] = [];
  const byLabel = new Map<string, CueGroup>();

  for (const cue of cues) {
    const label = cue.taskLabel.trim() || 'Task 1';
    let existing = byLabel.get(label);
    if (!existing) {
      existing = { taskLabel: label, cues: [] };
      byLabel.set(label, existing);
      groups.push(existing);
    }
    existing.cues.push(cue);
  }

  return groups;
}

function ListeningAudioPlayerRuntime({
  block,
  ctx
}: {
  block: TemplateBlock;
  ctx: BlockRuntimeContext;
}): React.ReactElement {
  const parsed = ListeningAudioPlayerPropsSchema.safeParse(block.props ?? {});
  const props = parsed.success
    ? parsed.data
    : {
        title: 'Listening Recording',
        note: 'Press an extract number to jump directly to that recording section.',
        audioAssetId: null,
        audioUrl: null,
        cues: []
      };

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [activeCueId, setActiveCueId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  const audioSrc = useMemo(() => {
    const assetId = props.audioAssetId?.trim();
    if (assetId) {
      const base = resolveAudioBaseUrl(ctx.audioBaseUrl);
      const path = `/api/exercises/audio/${encodeURIComponent(assetId)}`;
      return base ? `${base}${path}` : path;
    }
    const directUrl = props.audioUrl?.trim();
    return directUrl || '';
  }, [ctx.audioBaseUrl, props.audioAssetId, props.audioUrl]);

  const cueGroups = useMemo(() => groupCuesByTask(props.cues), [props.cues]);

  const sortedCues = useMemo(
    () => [...props.cues].sort((a, b) => a.startSeconds - b.startSeconds),
    [props.cues]
  );

  const handleJumpToCue = useCallback((cue: AudioExtractCue) => {
    setActiveCueId(cue.id);
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = cue.startSeconds;
    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // Ignore browser autoplay rejection if user gesture context was interrupted
      });
    }
  }, []);

  const handleTimeUpdate = useCallback(() => {
    const el = audioRef.current;
    if (!el || sortedCues.length === 0) return;
    const t = el.currentTime;
    let matched: AudioExtractCue | null = null;
    for (const cue of sortedCues) {
      if (t >= cue.startSeconds - 0.25) {
        if (cue.endSeconds === undefined || t <= cue.endSeconds) {
          matched = cue;
        }
      }
    }
    if (matched && matched.id !== activeCueId) {
      setActiveCueId(matched.id);
    }
  }, [activeCueId, sortedCues]);

  const title = props.title || block.label || 'Listening Recording';

  return (
    <div
      className={`${
        ctx.isPreview ? '' : 'sticky top-[76px] z-20 '
      }rounded-2xl border border-zinc-800/90 bg-zinc-900/95 px-4 py-3.5 text-white shadow-glass-lg ring-1 ring-white/10 backdrop-blur-xl sm:px-5 sm:py-4`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/10 text-zinc-100 ring-1 ring-white/15">
            <Headphones className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-bold tracking-tight text-white">{title}</h3>
            {props.note && <p className="text-xs text-zinc-400">{props.note}</p>}
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-[11px] font-semibold text-zinc-200">
          <Volume2 className={`h-3.5 w-3.5 ${isPlaying ? 'text-emerald-400' : 'text-zinc-400'}`} />
          {isPlaying ? 'Playing' : audioSrc ? 'Ready' : 'No Audio'}
        </span>
      </div>

      {audioSrc ? (
        <audio
          ref={audioRef}
          controls
          controlsList="nodownload"
          preload="metadata"
          src={audioSrc}
          onTimeUpdate={handleTimeUpdate}
          onSeeked={handleTimeUpdate}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => setIsPlaying(false)}
          className="mt-3 h-10 w-full max-w-full rounded-lg accent-zinc-100"
        />
      ) : (
        <div className="mt-3 rounded-xl border border-dashed border-zinc-700 bg-zinc-800/60 px-4 py-3 text-xs italic text-zinc-400">
          {ctx.isPreview
            ? 'Upload an audio recording or configure an audio URL in the Block Inspector.'
            : 'Audio recording is currently unavailable for this task.'}
        </div>
      )}

      {cueGroups.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-zinc-800 pt-3">
          {cueGroups.map((group) => (
            <div key={group.taskLabel} className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                {group.taskLabel}:
              </span>
              {group.cues.map((cue) => {
                const isActive = activeCueId === cue.id;
                return (
                  <button
                    key={cue.id}
                    type="button"
                    disabled={!audioSrc}
                    onClick={() => handleJumpToCue(cue)}
                    title={`Jump to ${group.taskLabel} Extract ${cue.label} (${formatSeconds(cue.startSeconds)})`}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-45 ${
                      isActive
                        ? 'border-white bg-white text-zinc-950 shadow-sm'
                        : 'border-zinc-700 bg-zinc-800/90 text-zinc-200 hover:border-zinc-500 hover:bg-zinc-700 hover:text-white'
                    }`}
                  >
                    <Play className="h-2.5 w-2.5 fill-current" />
                    <span>{cue.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export const listeningAudioPlayerBlockDefinition: BlockDefinition = {
  type: 'listening_audio_player',
  name: 'Listening Audio Player',
  description: 'Sticky audio player with extract jump cues for Listening papers.',
  category: 'content',
  icon: 'Headphones',
  defaultWidth: 'full',
  defaultProps: {
    title: 'Listening Recording',
    note: 'Press an extract number to jump directly to that recording section.',
    audioAssetId: null,
    audioUrl: null,
    cues: []
  },
  propsSchema: ListeningAudioPlayerPropsSchema,
  RuntimeComponent: ListeningAudioPlayerRuntime
};
