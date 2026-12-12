import { useEffect, useState } from 'react';
import { Image } from 'react-native';
import { FontSlant, FontWeight, FontWidth, Skia, type SkTypeface } from '@shopify/react-native-skia';

import { trace } from '@/utils/dev/creationTrace';

import { FlowFontCache } from './skiaPainter';

/**
 * DECISION D8: the spec called Figtree "not installed", but this tree already depends on
 * @expo-google-fonts/figtree and loads it in App.tsx, and the prototype is set in it. The flow
 * therefore uses Figtree for sans and EB Garamond for serif. No font package was added.
 * Skia reads the .ttf files directly, so no extra registration is needed.
 *
 * The faces are loaded ONCE per app session into a module-level cache, and the Intention screen
 * starts that load when it mounts. The creation flow therefore has its fonts on its very first
 * render: before this, `useTypeface` re-read the .ttf files on every mount, and the flow showed a
 * blank cream page (then the Intention chrome popping back in) for the ~0.5 s that took.
 */
/* eslint-disable @typescript-eslint/no-var-requires */
const SERIF_REGULAR = require('@expo-google-fonts/eb-garamond/400Regular/EBGaramond_400Regular.ttf');
const SERIF_ITALIC = require('@expo-google-fonts/eb-garamond/400Regular_Italic/EBGaramond_400Regular_Italic.ttf');
const SANS_REGULAR = require('@expo-google-fonts/figtree/400Regular/Figtree_400Regular.ttf');
const SANS_MEDIUM = require('@expo-google-fonts/figtree/500Medium/Figtree_500Medium.ttf');
const SANS_SEMIBOLD = require('@expo-google-fonts/figtree/600SemiBold/Figtree_600SemiBold.ttf');
/* eslint-enable @typescript-eslint/no-var-requires */

const TYPEFACE_TIMEOUT_MS = 1500;

function makeSystemFallback(): FlowFontCache {
  const manager = Skia.FontMgr.System();
  const face = (family: string, weight: FontWeight, slant = FontSlant.Upright) =>
    manager.matchFamilyStyle(family, { weight, width: FontWidth.Normal, slant });

  return new FlowFontCache({
    serif: face('serif', FontWeight.Normal),
    serifItalic: face('serif', FontWeight.Normal, FontSlant.Italic),
    sans400: face('sans-serif', FontWeight.Normal),
    sans500: face('sans-serif', FontWeight.Medium),
    sans600: face('sans-serif', FontWeight.SemiBold),
  });
}

async function loadFace(asset: number): Promise<SkTypeface | null> {
  try {
    const uri = Image.resolveAssetSource(asset)?.uri;
    if (!uri) {
      trace('flow font unresolved', { asset });
      return null;
    }
    const data = await Skia.Data.fromURI(uri);
    return Skia.Typeface.MakeFreeTypeFaceFromData(data);
  } catch (error) {
    trace('flow font failed', { uri: Image.resolveAssetSource(asset)?.uri, error: String(error) });
    return null;
  }
}

let cached: FlowFontCache | null = null;
let pending: Promise<FlowFontCache | null> | null = null;

/** The art-directed faces, if they have finished loading. Synchronous. */
export function cachedFlowFonts(): FlowFontCache | null {
  return cached;
}

/**
 * Start (or join) the one-time load of the flow's faces. Safe to call from any screen that leads
 * into creation; resolves to null only if a face could not be read (the hook then falls back).
 */
export function preloadFlowFonts(): Promise<FlowFontCache | null> {
  if (cached) return Promise.resolve(cached);
  if (pending) return pending;
  const startedAt = Date.now();
  pending = Promise.all([
    loadFace(SERIF_REGULAR),
    loadFace(SERIF_ITALIC),
    loadFace(SANS_REGULAR),
    loadFace(SANS_MEDIUM),
    loadFace(SANS_SEMIBOLD),
  ]).then(([serif, serifItalic, sans400, sans500, sans600]) => {
    // Keep the canvas renderable if Skia cannot resolve the Medium asset.
    const medium = sans500 ?? sans400;
    trace('flow fonts loaded', { ms: Date.now() - startedAt, ok: Boolean(serif && serifItalic && sans400 && medium && sans600) });
    if (!serif || !serifItalic || !sans400 || !medium || !sans600) {
      pending = null;
      return null;
    }
    cached = new FlowFontCache({ serif, serifItalic, sans400, sans500: medium, sans600 });
    return cached;
  });
  return pending;
}

/** Load the art-directed faces, but don't leave the creation canvas blank if an OTA font stalls. */
export function useFlowFonts(): FlowFontCache | null {
  const [fonts, setFonts] = useState<FlowFontCache | null>(cached);

  useEffect(() => {
    if (fonts) return undefined;
    let alive = true;
    void preloadFlowFonts().then((loaded) => {
      if (alive && loaded) setFonts(loaded);
    });
    const timer = setTimeout(() => {
      if (alive && !cached) {
        trace('flow fonts timed out: system fallback');
        setFonts((current) => current ?? makeSystemFallback());
      }
    }, TYPEFACE_TIMEOUT_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [fonts]);

  return fonts;
}
