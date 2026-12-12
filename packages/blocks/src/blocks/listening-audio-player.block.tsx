'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Headphones, Play, RefreshCw, Volume2 } from 'lucide-react';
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
  const pendingSeekHandlerRef = useRef<(() => void) | null>(null);
  const [activeCueId, setActiveCueId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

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

  useEffect(() => {
    setAudioError(null);
    setIsPlaying(false);
    const el = audioRef.current;
    if (el && pendingSeekHandlerRef.current) {
      el.removeEventListener('loadedmetadata', pendingSeekHandlerRef.current);
      pendingSeekHandlerRef.current = null;
    }
  }, [audioSrc]);

  const cueGroups = useMemo(() => groupCuesByTask(props.cues), [props.cues]);

  const sortedCues = useMemo(
    () => [...props.cues].sort((a, b) => a.startSeconds - b.startSeconds),
    [props.cues]
  );

  const handleJumpToCue = useCallback((cue: AudioExtractCue) => {
    setActiveCueId(cue.id);
    setAudioError(null);
    const el = audioRef.current;
    if (!el) return;

    if (pendingSeekHandlerRef.current) {
      el.removeEventListener('loadedmetadata', pendingSeekHandlerRef.current);
      pendingSeekHandlerRef.current = null;
    }

    const seekAndPlay = (): void => {
      pendingSeekHandlerRef.current = null;
      try {
        el.currentTime = cue.startSeconds;
      } catch {
        // Ignore browser seek error if still buffering
      }
      const playPromise = el.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (Math.abs(el.currentTime - cue.startSeconds) > 1.5) {
              try {
                el.currentTime = cue.startSeconds;
              } catch {
                // Ignore
              }
            }
          })
          .catch(() => {
            // Ignore browser autoplay rejection if user gesture context was interrupted
          });
      }
    };

    if (el.readyState >= 1) {
      seekAndPlay();
    } else {
      pendingSeekHandlerRef.current = seekAndPlay;
      el.addEventListener('loadedmetadata', seekAndPlay, { once: true });
      el.load();
    }
  }, []);

  const handleRetryAudio = useCallback(() => {
    setAudioError(null);
    setIsPlaying(false);
    setReloadNonce((n) => n + 1);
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
          <Volume2
            className={`h-3.5 w-3.5 ${
              audioError ? 'text-rose-400' : isPlaying ? 'text-emerald-400' : 'text-zinc-400'
            }`}
          />
          {audioError ? 'Error' : isPlaying ? 'Playing' : audioSrc ? 'Ready' : 'No Audio'}
        </span>
      </div>

      {audioSrc ? (
        <>
          <audio
            key={`${audioSrc}-${reloadNonce}`}
            ref={audioRef}
            controls
            crossOrigin="use-credentials"
            controlsList="nodownload"
            preload="metadata"
            src={audioSrc}
            onTimeUpdate={handleTimeUpdate}
            onSeeked={handleTimeUpdate}
            onLoadedMetadata={() => setAudioError(null)}
            onCanPlay={() => setAudioError(null)}
            onPlay={() => {
              setAudioError(null);
              setIsPlaying(true);
            }}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onError={() => {
              setIsPlaying(false);
              setAudioError(
                'Unable to load the audio recording. Check your connection or session and try again.'
              );
            }}
            className="mt-3 h-10 w-full max-w-full rounded-lg accent-zinc-100"
          />
          {audioError && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-100">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
                <span>{audioError}</span>
              </div>
              <button
                type="button"
                onClick={handleRetryAudio}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300/40 bg-white/10 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-white/20"
              >
                <RefreshCw className="h-3 w-3" />
                Retry Audio
              </button>
            </div>
          )}
        </>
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
