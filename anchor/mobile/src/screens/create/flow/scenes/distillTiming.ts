import { INK_BOUNDARY } from '../creationFlowConfig';
import { clamp, ease, lerp } from '../motion';

/**
 * Distill choreography, as fractions of the Distill segment (0..1). Shared by the JS painter
 * (`DistillScene.drawIntentText`) and the UI-thread renderer (`distillLayer.ts`) so the two can
 * never drift.
 *
 * Ordering is what keeps the torn ink edge clean: every letter that is not kept has faded before
 * the band leaves its parking line under the sentence, and the survivors have lifted into their
 * row(s) before it sweeps up past them, so the edge never slices through a half-faded word.
 */
export const DISTILL = {
  vowel: { start: 0.05, stagger: 0.008, dur: 0.22, rise: 8 },
  dup: { start: 0.24, stagger: 0.01, dur: 0.24 },
  lift: { start: 0.46, stagger: 0.008, dur: 0.3 },
  /** The band rises from where the handoff left it to its parking line over this fraction. */
  park: 0.25,
  /** Latest the final sweep may start, so it always gets at least ~14% of the segment. */
  sweepLatest: 0.86,
  /** Slow push-in over the first part of Distill. */
  camera: { span: 0.55, amount: 0.035 },
  captions: {
    removing: { out: [0.22, 0.28] },
    combining: { in: [0.28, 0.34], out: [0.4, 0.46] },
    keeping: { in: [0.46, 0.52] },
  },
} as const;

/** Where the ink band parks during Style (style-first flow): the chips sit on ink below it. */
export const STYLE_BAND_Y = 430;

/** Gap kept between the lowest line of the sentence and the parked torn edge (edge noise is ±13.5). */
const PARK_CLEARANCE = 30;

export interface DistillBand {
  /** Boundary at the end of the handoff (and through the style hold, when style comes first). */
  handoffTo: number;
  /** Parking line under the sentence while letters are removed and lifted. */
  parkY: number;
  /** Fraction of Distill at which the band sweeps up past the lifted row. */
  sweepStart: number;
}

/** When the last survivor has finished lifting, as a fraction of Distill. */
export function liftEnd(survivorCount: number): number {
  'worklet';
  return DISTILL.lift.start + Math.max(0, survivorCount - 1) * DISTILL.lift.stagger + DISTILL.lift.dur;
}

export function buildDistillBand(opts: { styleFirst: boolean; textBottom: number; survivorCount: number }): DistillBand {
  const handoffTo = opts.styleFirst ? STYLE_BAND_Y : INK_BOUNDARY.afterHandoff;
  const parkY = Math.min(handoffTo, Math.max(INK_BOUNDARY.afterDistill + 160, opts.textBottom + PARK_CLEARANCE));
  const sweepStart = Math.min(DISTILL.sweepLatest, liftEnd(opts.survivorCount) + 0.01);
  return { handoffTo, parkY, sweepStart };
}

/** Boundary at fraction `u` of Distill. */
export function distillBoundary(band: DistillBand, u: number, reduceMotion: boolean): number {
  'worklet';
  if (reduceMotion) return u < 0.5 ? band.parkY : INK_BOUNDARY.afterDistill;
  if (u < DISTILL.park) return lerp(band.handoffTo, band.parkY, ease(clamp(u / DISTILL.park)));
  if (u < band.sweepStart) return band.parkY;
  return lerp(band.parkY, INK_BOUNDARY.afterDistill, ease(clamp((u - band.sweepStart) / (1 - band.sweepStart))));
}
