import React from 'react';
import Link from 'next/link';

export default function NotFound(): React.ReactElement {
  return (
    <div className="flex min-h-[70vh] items-center justify-center bg-[#F4F5F7] px-4 py-12">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#b79043]/30 bg-[#b79043]/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-[#10243d]">
          404 · Page Not Found
        </div>
        <h1 className="text-2xl font-bold text-[#10243d]">We couldn&apos;t find that page</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          The link may be outdated, or the exercise or report you requested is no longer available.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Link
            href="/"
            className="rounded-xl bg-[#10243d] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#193558]"
          >
            Back to Home
          </Link>
          <Link
            href="/reports"
            className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-[#10243d] transition hover:bg-[#EBEEF2]"
          >
            View Reports
          </Link>
        </div>
      </div>
    </div>
  );
}
