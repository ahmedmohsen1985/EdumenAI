import React from 'react';

export type BrandLogoSize = 'sm' | 'md' | 'lg';

export interface BrandLogoProps {
  size?: BrandLogoSize;
  className?: string;
}

const SIZE_CLASSES: Record<BrandLogoSize, string> = {
  sm: 'h-3',
  md: 'h-4 sm:h-5',
  lg: 'h-7 sm:h-9'
};

export function BrandLogo({
  size = 'md',
  className = ''
}: BrandLogoProps): React.ReactElement {
  return (
    <img
      src="/edumenai-logo.png"
      alt="EdumenAI – The Future of Smart Assessment"
      decoding="async"
      draggable={false}
      className={`w-auto select-none object-contain ${SIZE_CLASSES[size]} ${className}`.trim()}
    />
  );
}
