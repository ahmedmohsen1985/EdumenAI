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
        className={`mx-auto ${containerMaxWidth} rounded-full border border-white/70 bg-white/50 px-4 py-2.5 backdrop-blur-xl ring-1 ring-zinc-900/[0.04] transition-[max-width] duration-200`}
      >
        <span className="font-semibold text-zinc-800">EdumenAI</span> powered by EDUMENIA · Oxford
        AQA Writing &amp; Assessment Platform
      </div>
    </footer>
  );
}
