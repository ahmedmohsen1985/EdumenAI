'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';

export default function AppError({
  error,
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}): React.ReactElement {
  useEffect(() => {
    console.error('[EdumenAI] Unhandled route error:', error);
  }, [error]);

  return (
    <div className="flex min-h-[70vh] items-center justify-center bg-[#F4F5F7] px-4 py-12">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#b79043]/30 bg-[#b79043]/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-[#10243d]">
          EdumenAI
        </div>
        <h1 className="text-2xl font-bold text-[#10243d]">Something went wrong</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          An unexpected error interrupted this page. Your work and reports remain safely stored.
          Try reloading the view or returning to the home page.
        </p>
        {error?.digest ? (
          <p className="mt-3 rounded-lg bg-[#EBEEF2] px-3 py-2 font-mono text-xs text-slate-600">
            Reference: {error.digest}
          </p>
        ) : null}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-xl bg-[#10243d] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#193558]"
          >
            Try Again
          </button>
          <Link
            href="/"
            className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-[#10243d] transition hover:bg-[#EBEEF2]"
          >
            Back to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
