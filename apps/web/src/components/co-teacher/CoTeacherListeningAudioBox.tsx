'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { CoTeacherAudioCueGroup } from '@edumenai/shared';
import { AlertCircle, Headphones, RefreshCw } from 'lucide-react';
import { getRLPaperAudioUrl } from '../../lib/co-teacher-api';

interface Props {
  paperId: string;
  audioCues: CoTeacherAudioCueGroup[];
  audioNote?: string | null;
  activeQuestionNum?: string | null;
}

const DEFAULT_NOTE =
  'Press a number to play that extract (the numbers match the questions). In the exam you hear each extract twice: here, press the number again to hear it again. Reading time and long pauses have been removed.';

function matchesQuestionNum(cueLabel: string, activeQNum?: string | null): boolean {
  if (!activeQNum) return false;
  const cleanCue = cueLabel.trim().replace(/^0+/, '');
  const cleanQ = activeQNum.trim().split('.')[0].replace(/^0+/, '');
  return Boolean(cleanCue && cleanCue === cleanQ);
}

export function CoTeacherListeningAudioBox({
  paperId,
  audioCues,
  audioNote,
  activeQuestionNum
}: Props): React.ReactElement {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingCue, setPlayingCue] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const audioUrl = useMemo(() => getRLPaperAudioUrl(paperId), [paperId]);

  // Flat sorted list of cues so we can highlight whichever extract is currently playing
  const flatCues = useMemo(() => {
    const list: Array<{ label: string; seconds: number }> = [];
    for (const grp of audioCues) {
      for (const item of grp.items) {
        list.push(item);
      }
    }
    return list.sort((a, b) => a.seconds - b.seconds);
  }, [audioCues]);

  useEffect(() => {
    setPlayingCue(null);
    setAudioError(null);
    const el = audioRef.current;
    if (el) {
      el.load();
    }
  }, [audioUrl]);

  const handleTimeUpdate = () => {
    const el = audioRef.current;
    if (!el || el.paused || flatCues.length === 0) return;
    const t = el.currentTime;
    let current: string | null = null;
    for (let i = 0; i < flatCues.length; i++) {
      if (t >= flatCues[i].seconds - 0.25) {
        current = flatCues[i].label;
      } else {
        break;
      }
    }
    setPlayingCue(current);
  };

  const handlePlayCue = (label: string, seconds: number) => {
    const el = audioRef.current;
    if (!el) return;
    setPlayingCue(label);

    const seekAndPlay = () => {
      try {
        el.currentTime = seconds;
      } catch {
        // ignore if browser buffers before seeking
      }
      const playPromise = el.play();
      if (playPromise) {
        playPromise
          .then(() => {
            if (Math.abs(el.currentTime - seconds) > 1.5) {
              try {
                el.currentTime = seconds;
              } catch {
                // ignore
              }
            }
          })
          .catch(() => undefined);
      }
    };

    if (el.readyState >= 1) {
      seekAndPlay();
    } else {
      el.addEventListener('loadedmetadata', seekAndPlay, { once: true });
      el.load();
    }
  };

  return (
    <div className="rounded-xl bg-[#0d2b45] px-4 py-3.5 text-white shadow-md">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-bold tracking-wide text-white">
        <Headphones className="h-4 w-4 text-sky-300" />
        Listening recording
      </h3>

      <audio
        key={`${paperId}-${reloadNonce}`}
        ref={audioRef}
        controls
        crossOrigin="use-credentials"
        preload="metadata"
        controlsList="nodownload"
        src={audioUrl}
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={() => setAudioError(null)}
        onCanPlay={() => setAudioError(null)}
        onPlay={() => setAudioError(null)}
        onPause={() => setPlayingCue(null)}
        onError={() => {
          setPlayingCue(null);
          setAudioError(
            'Unable to load the listening recording. Please check your connection and try again.'
          );
        }}
        className="w-full rounded-md"
      />

      {audioError && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-400/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-100">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
            <span>{audioError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setAudioError(null);
              setPlayingCue(null);
              setReloadNonce((n) => n + 1);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-rose-300/40 bg-white/10 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-white/20"
          >
            <RefreshCw className="h-3 w-3" />
            Retry Audio
          </button>
        </div>
      )}

      {audioCues.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
          {audioCues.map((grp) => (
            <span key={grp.group} className="inline-flex flex-wrap items-center gap-1.5">
              <b className="mr-0.5 text-xs font-bold text-sky-100">{grp.group}</b>
              {grp.items.map((item) => {
                const isTargetQ = matchesQuestionNum(item.label, activeQuestionNum);
                const isPlaying = playingCue === item.label;
                return (
                  <button
                    key={`${grp.group}-${item.label}`}
                    type="button"
                    title={`Play extract ${item.label}`}
                    onClick={() => handlePlayCue(item.label, item.seconds)}
                    className={`cursor-pointer rounded border px-2.5 py-0.5 text-xs font-semibold transition ${
                      isPlaying
                        ? 'border-sky-300 bg-sky-500 text-white shadow-xs'
                        : isTargetQ
                          ? 'border-amber-300 bg-[#27669c] text-amber-100 ring-1 ring-amber-300/60 hover:bg-[#3178b5]'
                          : 'border-[#3b6e99] bg-[#1e4f7a] text-white hover:bg-[#286496]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </span>
          ))}
        </div>
      )}

      <p className="mt-2 text-[11.5px] leading-snug text-sky-100/85">
        {audioNote?.trim() || DEFAULT_NOTE}
      </p>
    </div>
  );
}
