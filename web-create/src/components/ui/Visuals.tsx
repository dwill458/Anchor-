'use client';

import { useId } from 'react';
import { emblemDataUrl } from '@/lib/emblem';
import type { GeometryData } from '@/lib/geometry';
import type { WebStyle } from '@/lib/styles';

/** Marbled texture tile, like the app's style thumbnails. Static; no AI involved. */
export function StyleSwatch({ style }: { style: WebStyle }) {
  const uid = useId().replace(/:/g, '');
  const [a1, a2, a3] = style.accents;
  return (
    <svg viewBox="0 0 100 130" preserveAspectRatio="xMidYMid slice" className="block h-full w-full" aria-hidden>
      <defs>
        <linearGradient id={`g-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={style.base[0]} />
          <stop offset="1" stopColor={style.base[1]} />
        </linearGradient>
        <filter id={`m-${uid}`} x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.018 0.028" numOctaves="3" seed={style.id.length * 7} result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="38" xChannelSelector="R" yChannelSelector="G" />
          <feGaussianBlur stdDeviation="0.6" />
        </filter>
        <filter id={`grain-${uid}`}>
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="5" />
          <feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.08 0" />
        </filter>
      </defs>
      <rect width="100" height="130" fill={`url(#g-${uid})`} />
      <g filter={`url(#m-${uid})`}>
        <ellipse cx="30" cy="38" rx="38" ry="22" fill={a1} opacity="0.85" />
        <ellipse cx="78" cy="74" rx="30" ry="40" fill={a2} opacity="0.7" />
        <ellipse cx="22" cy="104" rx="34" ry="18" fill={a3} opacity="0.8" />
        <path d="M-10 64 C 20 52, 50 86, 110 58" stroke={a2} strokeWidth="5" fill="none" opacity="0.6" />
        <path d="M-10 92 C 30 80, 60 112, 110 88" stroke={a1} strokeWidth="2.5" fill="none" opacity="0.55" />
      </g>
      <rect width="100" height="130" filter={`url(#grain-${uid})`} />
    </svg>
  );
}

/** Circular emblem of the user's own line in a style (the app's "Form" disc). */
export function Emblem({ geometry, style, className = '' }: { geometry: GeometryData; style: WebStyle; className?: string }) {
  return (
    // Inline SVG data URL keeps the drawing identical to the mock "dressed" image.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={emblemDataUrl(geometry, style)} alt="" className={`rounded-full ${className}`} draggable={false} />
  );
}
