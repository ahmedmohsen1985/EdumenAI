'use client';

import React, { useEffect, useId, useRef } from 'react';
import { AlertTriangle, Loader2, Sparkles, X } from 'lucide-react';

export interface CoTeacherConfirmModalProps {
  open: boolean;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'indigo' | 'danger' | 'amber';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

const TONE_STYLES: Record<
  NonNullable<CoTeacherConfirmModalProps['tone']>,
  {
    iconWrap: string;
    confirmBtn: string;
    Icon: typeof Sparkles;
  }
> = {
  indigo: {
    iconWrap: 'bg-zinc-100 text-zinc-700 border-zinc-200',
    confirmBtn: 'bg-brand-navy text-white hover:bg-brand-navyHover focus-visible:ring-brand-gold/40',
    Icon: Sparkles
  },
  danger: {
    iconWrap: 'bg-red-50 text-red-600 border-red-200',
    confirmBtn: 'bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-600',
    Icon: AlertTriangle
  },
  amber: {
    iconWrap: 'bg-amber-50 text-amber-700 border-amber-200',
    confirmBtn: 'bg-amber-600 text-white hover:bg-amber-700 focus-visible:ring-amber-600',
    Icon: AlertTriangle
  }
};

export function CoTeacherConfirmModal({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'indigo',
  busy = false,
  onConfirm,
  onCancel
}: CoTeacherConfirmModalProps): React.ReactElement | null {
  const titleId = useId();
  const descId = useId();
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    cancelBtnRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, busy, onCancel]);

  if (!open) return null;

  const { iconWrap, confirmBtn, Icon } = TONE_STYLES[tone];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-[2px]"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl"
      >
        <div className="flex items-start gap-3.5">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${iconWrap}`}
          >
            <Icon className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <h2 id={titleId} className="text-base font-bold text-zinc-950">
                {title}
              </h2>
              <button
                type="button"
                disabled={busy}
                onClick={onCancel}
                aria-label="Close modal"
                className="rounded-lg p-1 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div id={descId} className="mt-1.5 text-sm leading-relaxed text-zinc-600">
              {description}
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap justify-end gap-2.5">
          <button
            ref={cancelBtnRef}
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-xl border border-zinc-200 bg-white px-4 py-2 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-xs transition focus-visible:outline-none focus-visible:ring-2 disabled:opacity-50 ${confirmBtn}`}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
