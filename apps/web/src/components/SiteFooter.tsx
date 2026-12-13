'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { getSiteContainerMaxWidth } from '../lib/layout-width';

export function SiteFooter(): React.ReactElement {
  const pathname = usePathname();
  const containerMaxWidth = getSiteContainerMaxWidth(pathname);

  return (
    <footer className="px-4 pt-2 pb-6 text-xs text-center text-zinc-500 sm:px-6 print:hidden">
      <div
        className={`mx-auto ${containerMaxWidth} rounded-2xl border border-brand-gold/20 bg-white/55 px-4 py-2.5 text-[11px] backdrop-blur-xl ring-1 ring-brand-navy/[0.04] transition-[max-width] duration-200 sm:rounded-full sm:text-xs`}
      >
        <span className="font-bold text-brand-navy">
          Edumen<span className="text-brand-gold">AI</span>
        </span>{' '}
        powered by EDUMENIA · The Future of Smart Assessment · Anytime. Anywhere.
      </div>
    </footer>
  );
}
