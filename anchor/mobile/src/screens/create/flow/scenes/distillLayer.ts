import {
  ClipOp,
  Skia,
  type SkCanvas,
  type SkFont,
  type SkPaint,
  type SkPath,
  type SkPicture,
  type SkRect,
} from '@shopify/react-native-skia';

import { SANS, SERIF, type IntentLayout } from '../geometry';
import { clamp, ease, easeOut, lerp, smooth } from '../motion';
import type { FlowFontCache } from '../skiaPainter';
import { CAPTION_Y, DISTILL_CAPTIONS } from './DistillScene';
import { DISTILL, distillBoundary, type DistillBand } from './distillTiming';
import { INK_HIDDEN } from './InkBoundary';
import type { SceneContext } from './sceneTypes';

/**
 * The handoff glide and Distill (letter removal, lift-off and line-up), rendered entirely on the
 * UI thread.
 *
 * Everything that can be known up front is computed ONCE on the JS thread (`buildDistillPlan`):
 * each glyph's start and centred positions, its row target, its kind and stagger index, and its
 * advance width in the two fixed fonts it is ever drawn in. The per-frame worklet
 * (`recordDistillPicture`) then only evaluates easing curves and issues translate / scale / alpha
 * + drawText calls against those two fonts. No font is created, no text is measured, no React
 * state changes and no layout runs while the letters move; the lowercase serif and the uppercase
 * sans of a survivor are both pre-measured and simply cross-faded.
 *
 * It mirrors `DistillScene.drawIntentText` and `InkBoundary.autoBoundary` exactly (they share
 * `distillTiming.ts`); the JS versions remain the reference for tests and the draw path.
 */

const CAMERA_X = 195;
const CAMERA_Y = 300;
const ROW_SIZE = 26;
const KIND_KEEP = 0;
const KIND_FADE = 1;
const KIND_DUP = 2;

export interface DistillGlyph {
  ch: string;
  up: string;
  kind: number;
  ax: number;
  ay: number;
  cx: number;
  by: number;
  j: number;
  /** Duplicates: index (in `glyphs`) of the first occurrence they merge into; -1 otherwise. */
  first: number;
  /** Survivors: index into the row. */
  ki: number;
  /** Advance width at the base serif size, and of the uppercase sans at the row size. */
  w: number;
  wu: number;
  rx: number;
  ry: number;
}

export interface DistillPlan {
  glyphs: DistillGlyph[];
  /** The row as the reduce-motion crossfade draws it. */
  row: Array<{ L: string; rx: number; ry: number; w: number }>;
  fontSize: number;
  glide: boolean;
  reduceMotion: boolean;
  handoff: number;
  distillStart: number;
  distill: number;
  band: DistillBand;
  captionWidths: number[];
}

export function buildDistillPlan(ctx: SceneContext, fonts: FlowFontCache): DistillPlan {
  const layout: IntentLayout = ctx.layout;
  const serif = SERIF(layout.fontSize);
  const sans = SANS(ROW_SIZE, 500);
  const caption = SANS(15, 500);
  const glyphIndex = new Map<number, number>();
  const glyphs: DistillGlyph[] = [];
  layout.chars.forEach((c, i) => {
    if (c.ch === ' ') return;
    glyphIndex.set(i, glyphs.length);
    const row = c.type === 'keep' ? layout.uniq[c.ki ?? 0] : undefined;
    glyphs.push({
      ch: c.ch,
      up: c.ch.toUpperCase(),
      kind: c.type === 'keep' ? KIND_KEEP : c.type === 'dup' ? KIND_DUP : KIND_FADE,
      ax: c.ax,
      ay: c.ay,
      cx: c.cx,
      by: c.by,
      j: c.j,
      first: -1,
      ki: c.ki ?? 0,
      w: fonts.measure(c.ch, serif),
      wu: c.type === 'keep' ? fonts.measure(c.ch.toUpperCase(), sans) : 0,
      rx: row?.rx ?? c.cx,
      ry: row?.ry ?? c.by,
    });
  });
  layout.chars.forEach((c, i) => {
    if (c.type !== 'dup') return;
    const own = glyphIndex.get(i);
    const first = glyphIndex.get(c.first ?? 0);
    if (own !== undefined) glyphs[own].first = first ?? own;
  });

  const tl = ctx.timeline;
  return {
    glyphs,
    row: layout.uniq.map((u) => ({ L: u.L, rx: u.rx, ry: u.ry, w: fonts.measure(u.L, sans) })),
    fontSize: layout.fontSize,
    glide: ctx.entry === 'glide',
    reduceMotion: ctx.reduceMotion,
    handoff: tl.handoff,
    distillStart: tl.start.distill,
    distill: tl.distill,
    band: ctx.band,
    captionWidths: DISTILL_CAPTIONS.map((text) => fonts.measure(text, caption)),
  };
}

export interface DistillResources {
  serif: SkFont;
  sans: SkFont;
  caption: SkFont;
  /** One text paint per palette, colour set once; only alpha changes per glyph. */
  inkText: SkPaint;
  creamText: SkPaint;
  paper: SkPaint;
  inkFill: SkPaint;
  shadow: SkPaint;
  grain: SkPaint | null;
  /** The torn edge at boundary 0; translated to the boundary each frame (the noise is x-only). */
  edge: SkPath;
  bounds: SkRect;
  extent: SkRect;
  offsetX: number;
  offsetY: number;
  scale: number;
  visibleBelow: number;
}

function drawGlyph(canvas: SkCanvas, text: string, x: number, y: number, s: number, w: number, font: SkFont, paint: SkPaint, alpha: number) {
  'worklet';
  if (alpha <= 0.003) return;
  paint.setAlphaf(Math.min(1, alpha));
  canvas.save();
  canvas.translate(x, y);
  if (s !== 1) canvas.scale(s, s);
  canvas.drawText(text, -w / 2, 0, paint, font);
  canvas.restore();
}

function drawDistillContent(canvas: SkCanvas, t: number, plan: DistillPlan, r: DistillResources, paint: SkPaint) {
  'worklet';
  const handoffU = plan.handoff > 0 ? clamp(t / plan.handoff) : 1;
  const distillU = plan.distill > 0 ? clamp((t - plan.distillStart) / plan.distill) : t >= plan.distillStart ? 1 : 0;
  const rm = plan.reduceMotion;
  const glide = plan.glide && !rm ? ease(clamp((handoffU - 0.15) / 0.7)) : 1;
  const entryAlpha = plan.glide ? 1 : smooth(0.1, 0.9, handoffU);
  const camU = plan.distill > 0 ? clamp((t - plan.distillStart) / (plan.distill * DISTILL.camera.span)) : 0;
  const camera = rm ? 1 : 1 + DISTILL.camera.amount * easeOut(camU);
  const glyphs = plan.glyphs;

  if (rm) {
    const out = 1 - smooth(0, 0.5, distillU);
    for (let i = 0; i < glyphs.length; i += 1) {
      const g = glyphs[i];
      drawGlyph(canvas, g.ch, lerp(g.ax, g.cx, glide), lerp(g.ay, g.by, glide), 1, g.w, r.serif, paint, out * entryAlpha);
    }
    const inA = smooth(0.5, 1, distillU);
    for (let i = 0; i < plan.row.length; i += 1) {
      const u = plan.row[i];
      drawGlyph(canvas, u.L, u.rx, u.ry + 9, 1, u.w, r.sans, paint, inA);
    }
    return;
  }

  const rowScale = ROW_SIZE / plan.fontSize;
  for (let i = 0; i < glyphs.length; i += 1) {
    const g = glyphs[i];
    let x = CAMERA_X + (lerp(g.ax, g.cx, glide) - CAMERA_X) * camera;
    let y = CAMERA_Y + (lerp(g.ay, g.by, glide) - CAMERA_Y) * camera;
    let alpha = entryAlpha;
    let s = camera;

    if (g.kind === KIND_FADE) {
      const k = easeOut(clamp((distillU - DISTILL.vowel.start - g.j * DISTILL.vowel.stagger) / DISTILL.vowel.dur));
      alpha *= 1 - k;
      y -= DISTILL.vowel.rise * k;
    } else if (g.kind === KIND_DUP) {
      const f = glyphs[g.first >= 0 ? g.first : i];
      const tx = CAMERA_X + (lerp(f.ax, f.cx, glide) - CAMERA_X) * camera;
      const ty = CAMERA_Y + (lerp(f.ay, f.by, glide) - CAMERA_Y) * camera;
      const m = ease(clamp((distillU - DISTILL.dup.start - g.j * DISTILL.dup.stagger) / DISTILL.dup.dur));
      x = lerp(x, tx, m);
      y = lerp(y, ty, m);
      alpha *= 1 - smooth(0.5, 1, m);
    } else {
      const lift = ease(clamp((distillU - DISTILL.lift.start - g.ki * DISTILL.lift.stagger) / DISTILL.lift.dur));
      x = lerp(x, g.rx, lift);
      y = lerp(y, g.ry + 9, lift);
      s = lerp(camera, rowScale, lift);
      alpha *= 1 - smooth(0, 0.55, lift);
      drawGlyph(canvas, g.up, x, y, 1, g.wu, r.sans, paint, smooth(0.25, 0.95, lift));
    }
    drawGlyph(canvas, g.ch, x, y, s, g.w, r.serif, paint, alpha);
  }

  if (distillU > 0 && distillU < 1) {
    const C = DISTILL.captions;
    const breath = 0.5 + 0.5 * Math.sin((t * Math.PI * 2) / 2.8);
    const cy = CAPTION_Y - 1.5 * breath;
    const k = 0.92 + 0.08 * breath;
    const a0 = 1 - smooth(C.removing.out[0], C.removing.out[1], distillU);
    const a1 = smooth(C.combining.in[0], C.combining.in[1], distillU) * (1 - smooth(C.combining.out[0], C.combining.out[1], distillU));
    const a2 = smooth(C.keeping.in[0], C.keeping.in[1], distillU);
    drawGlyph(canvas, DISTILL_CAPTIONS[0], 195, cy, 1, plan.captionWidths[0], r.caption, paint, k * a0);
    drawGlyph(canvas, DISTILL_CAPTIONS[1], 195, cy, 1, plan.captionWidths[1], r.caption, paint, k * a1);
    drawGlyph(canvas, DISTILL_CAPTIONS[2], 195, cy, 1, plan.captionWidths[2], r.caption, paint, k * a2);
  }
}

/** Ink boundary for the handoff, the style hold and Distill. Mirrors `autoBoundary`. */
export function distillPlanBoundary(t: number, plan: DistillPlan): number {
  'worklet';
  if (t < plan.handoff) {
    if (plan.reduceMotion) return plan.band.handoffTo;
    const u = clamp(t / plan.handoff);
    return lerp(INK_HIDDEN, plan.band.handoffTo, ease(clamp((u - 0.15) / 0.85)));
  }
  const u = plan.distill > 0 ? clamp((t - plan.distillStart) / plan.distill) : 1;
  return distillBoundary(plan.band, u, plan.reduceMotion);
}

/** One whole frame (paper, both palettes, torn band, grain) at time `t`, on the UI thread. */
export function recordDistillPicture(t: number, plan: DistillPlan, r: DistillResources): SkPicture {
  'worklet';
  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(r.bounds);
  canvas.drawPaint(r.paper);
  canvas.translate(r.offsetX, r.offsetY);
  canvas.scale(r.scale, r.scale);

  drawDistillContent(canvas, t, plan, r, r.inkText);

  const boundary = distillPlanBoundary(t, plan);
  if (boundary < r.visibleBelow) {
    canvas.save();
    canvas.translate(0, boundary - 3.5);
    canvas.drawPath(r.edge, r.shadow);
    canvas.restore();

    canvas.save();
    canvas.translate(0, boundary);
    canvas.clipPath(r.edge, ClipOp.Intersect, true);
    canvas.translate(0, -boundary);
    canvas.drawRect(r.extent, r.inkFill);
    drawDistillContent(canvas, t, plan, r, r.creamText);
    canvas.restore();
  }

  if (r.grain) canvas.drawRect(r.extent, r.grain);
  return recorder.finishRecordingAsPicture();
}
