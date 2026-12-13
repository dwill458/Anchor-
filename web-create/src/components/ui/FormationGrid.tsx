'use client';

import { useId } from 'react';
import { ALL_CELLS, type GeometryData } from '@/lib/geometry';

export type FormationMode = 'live' | 'forging' | 'still';

interface Props {
  geometry: GeometryData;
  tone: 'ink' | 'cream';
  mode?: FormationMode;
  /** Lined 7×7 square with cell numbers (the site's "formation", the app's "Your personal mark"). */
  showGrid?: boolean;
  /** Letter beside each vertex. */
  showLetters?: boolean;
  /** Override the line colour (e.g. a style tint). */
  stroke?: string;
  strokeWidth?: number;
  className?: string;
  label?: string;
}

const GRID_LINES = Array.from({ length: 8 }, (_, i) => 15 + i * 10)
  .map((v) => `M${v} 15V85M15 ${v}H85`)
  .join('');

export function FormationGrid({
  geometry,
  tone,
  mode = 'live',
  showGrid = true,
  showLetters = true,
  stroke,
  strokeWidth = 0.75,
  className,
  label,
}: Props) {
  const uid = useId().replace(/:/g, '');
  const onInk = tone === 'ink';
  const line = stroke ?? (onInk ? '#f2eee4' : '#16202a');
  const used = new Set(geometry.points.map((p) => p.cell));
  const multi = geometry.points.length > 1;

  return (
    <svg
      viewBox={showGrid ? '11 11 78 78' : '8 8 84 84'}
      overflow="visible"
      className={className}
      role="img"
      aria-label={
        label ??
        (geometry.points.length
          ? `Your mark: a line through ${geometry.points.map((p) => p.letter).join(', ')}`
          : 'The 49-point square')
      }
    >
      <defs>
        <filter id={`glow-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="1.6" />
        </filter>
      </defs>

      {showGrid && (
        <g>
          {ALL_CELLS.map((c) =>
            used.has(c.cell) ? (
              <rect
                key={`u${c.cell}`}
                x={c.x - 5}
                y={c.y - 5}
                width="10"
                height="10"
                fill={onInk ? 'rgb(242 238 228 / 0.06)' : 'rgb(22 32 42 / 0.05)'}
                style={{ transition: 'opacity 0.4s' }}
              />
            ) : null,
          )}
          <path d={GRID_LINES} fill="none" stroke={onInk ? 'rgb(242 238 228 / 0.16)' : '#d8d2c8'} strokeWidth="0.16" />
          {ALL_CELLS.map((c) => (
            <text
              key={c.cell}
              x={c.x - 4.1}
              y={c.y - 2.6}
              fontSize="1.9"
              fontFamily="var(--font-sans)"
              fontWeight={500}
              fill={
                used.has(c.cell)
                  ? onInk
                    ? 'rgb(242 238 228 / 0.7)'
                    : 'rgb(22 32 42 / 0.65)'
                  : onInk
                    ? 'rgb(242 238 228 / 0.2)'
                    : 'rgb(154 149 140 / 0.6)'
              }
            >
              {c.cell}
            </text>
          ))}
        </g>
      )}

      {multi && mode === 'forging' && (
        <path
          d={geometry.path}
          fill="none"
          stroke="#dfc28a"
          strokeWidth={strokeWidth * 3.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          filter={`url(#glow-${uid})`}
          className="anim-glow"
        />
      )}

      {multi && (
        <path
          key={mode === 'live' ? geometry.path : mode}
          d={geometry.path}
          pathLength={mode === 'live' ? 1 : undefined}
          fill="none"
          stroke={line}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={mode === 'live' ? 'anim-draw' : mode === 'forging' ? 'anim-forge' : undefined}
        />
      )}

      {mode === 'forging' && multi && (
        <circle r="1.3" fill="#fff6dc">
          <animateMotion dur="5.5s" repeatCount="indefinite" path={geometry.path} />
        </circle>
      )}

      {mode !== 'forging' &&
        geometry.points.map((p, i) => (
          <g key={`${p.letter}-${i}`}>
            <circle cx={p.x} cy={p.y} r={i === 0 ? 1.15 : 0.85} fill={line} />
            {showLetters && (
              <text
                x={p.x + 1.8}
                y={p.y - 1.6}
                fontSize="3"
                fontFamily="var(--font-sans)"
                fontWeight={500}
                fill={onInk ? 'rgb(242 238 228 / 0.85)' : '#16202a'}
              >
                {p.letter}
              </text>
            )}
          </g>
        ))}
    </svg>
  );
}
