import React from 'react';

export type BrandLogoSize = 'sm' | 'md' | 'lg';

export interface BrandLogoProps {
  size?: BrandLogoSize;
  className?: string;
}

const SIZE_CLASSES: Record<BrandLogoSize, string> = {
  sm: 'h-8',
  md: 'h-9 sm:h-10',
  lg: 'h-12 sm:h-14'
};

export function BrandLogo({
  size = 'md',
  className = ''
}: BrandLogoProps): React.ReactElement {
  return (
    <img
      src="/edumenai-logo.png"
      alt="EdumenAI — Your IGCSE AI Companion"
      decoding="async"
      draggable={false}
      className={`w-auto select-none object-contain ${SIZE_CLASSES[size]} ${className}`.trim()}
    />
  );
}
