/**
 * Client-side Anchor geometry. Pure functions, no network.
 *
 * Mirrors the mobile app's Venus (7×7, 1–49) Kamea path:
 *   1. Keep A–Z only, uppercase.
 *   2. Remove vowels (A E I O U).
 *   3. Remove duplicate letters, keeping the first occurrence in order.
 *   4. Map each letter to its alphabet index (A=1 … Z=26) on the 49-point square.
 *   5. Join the points with a single continuous line.
 *
 * Keep in sync with anchor/mobile/src/utils/sigil/traditional-generator.ts (letterToNumber, maxValue ≥ 26).
 */

export const GRID_SIZE = 7;
export const GRID_POINTS = GRID_SIZE * GRID_SIZE; // 49
export const VIEWBOX = 100;
const GRID_MIN = 20;
const GRID_STEP = 10; // 20, 30 … 80

const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);

export interface DistillationSteps {
  /** Letters only, uppercase, in order. */
  letters: string;
  /** After vowels are removed. */
  consonants: string;
  /** After duplicates are removed (first occurrence kept). */
  distilled: string[];
}

export interface GeometryPoint {
  letter: string;
  /** Cell number on the 49-point square, 1–49. */
  cell: number;
  x: number;
  y: number;
}

export interface GeometryData {
  grid: typeof GRID_SIZE;
  points: GeometryPoint[];
  /** SVG path in a 0–100 viewBox. Empty when there are no points. */
  path: string;
}

export function distill(input: string): DistillationSteps {
  const letters = input.toUpperCase().replace(/[^A-Z]/g, '');
  const consonants = [...letters].filter((ch) => !VOWELS.has(ch)).join('');
  const seen = new Set<string>();
  const distilled: string[] = [];
  for (const ch of consonants) {
    if (!seen.has(ch)) {
      seen.add(ch);
      distilled.push(ch);
    }
  }
  return { letters, consonants, distilled };
}

export function letterToCell(letter: string): number {
  const code = letter.toUpperCase().charCodeAt(0) - 64;
  if (code < 1 || code > 26) return 1;
  return code;
}

export function cellToPoint(cell: number): { x: number; y: number } {
  const index = Math.min(Math.max(cell, 1), GRID_POINTS) - 1;
  return {
    x: GRID_MIN + (index % GRID_SIZE) * GRID_STEP,
    y: GRID_MIN + Math.floor(index / GRID_SIZE) * GRID_STEP,
  };
}

export function buildGeometry(distilled: string[]): GeometryData {
  const points = distilled.map((letter) => {
    const cell = letterToCell(letter);
    return { letter, cell, ...cellToPoint(cell) };
  });
  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join(' ');
  return { grid: GRID_SIZE, points, path };
}

/** All 49 cells, for drawing the faint square behind the line. */
export const ALL_CELLS: { cell: number; x: number; y: number }[] = Array.from(
  { length: GRID_POINTS },
  (_, i) => ({ cell: i + 1, ...cellToPoint(i + 1) }),
);

/** Minimum distilled letters before an Anchor can be forged. */
export const MIN_LETTERS = 2;

/**
 * The geometry as the SVG the backend stores in `baseSigilSvg`. Same shape as mobile's
 * generateTrueSigil output (white via currentColor, no <filter>/<marker>, which react-native-svg
 * can't render) so web Anchors draw the same way in the app's Vault. Stroke 1.1 = 7×7 'balanced'.
 */
export function buildSigilSvg(geometry: GeometryData): string {
  const body =
    geometry.points.length > 1
      ? `<path d="${geometry.path}" stroke="currentColor" stroke-width="1.1" fill="none" stroke-linecap="round" stroke-linejoin="round" />`
      : geometry.points.length === 1
        ? `<circle cx="${geometry.points[0].x}" cy="${geometry.points[0].y}" r="2" stroke="currentColor" stroke-width="1.1" fill="none" />`
        : '';
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" color="#FFFFFF"><g>${body}</g></svg>`;
}

/** Each letter of the intention with whether distillation keeps it (for showing the process). */
export function distillMarks(input: string): { ch: string; kept: boolean; reason?: 'vowel' | 'repeat' }[] {
  const seen = new Set<string>();
  return [...input.toUpperCase().replace(/[^A-Z]/g, '')].map((ch) => {
    if (VOWELS.has(ch)) return { ch, kept: false, reason: 'vowel' as const };
    if (seen.has(ch)) return { ch, kept: false, reason: 'repeat' as const };
    seen.add(ch);
    return { ch, kept: true };
  });
}
