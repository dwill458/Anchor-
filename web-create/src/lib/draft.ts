import type { GeometryData } from './geometry';
import { buildGeometry, distill } from './geometry';
import { isWebStyleId } from './styles';

/** Survives OAuth redirects, email-link round trips and reloads. */
const KEY = 'anchor_web_draft_v1';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface AnchorDraft {
  intentionText: string;
  distilledLetters: string[];
  geometryData: GeometryData;
  styleId: string;
  savedAt: number;
}

export function makeDraft(intentionText: string, styleId: string): AnchorDraft {
  const { distilled } = distill(intentionText);
  return {
    intentionText: intentionText.trim(),
    distilledLetters: distilled,
    geometryData: buildGeometry(distilled),
    styleId,
    savedAt: Date.now(),
  };
}

export function saveDraft(draft: AnchorDraft): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(draft));
  } catch {
    // Private mode / quota: the in-memory flow still works without a redirect.
  }
}

export function loadDraft(): AnchorDraft | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AnchorDraft>;
    if (
      typeof parsed.intentionText !== 'string' ||
      !isWebStyleId(parsed.styleId) ||
      typeof parsed.savedAt !== 'number' ||
      Date.now() - parsed.savedAt > MAX_AGE_MS
    ) {
      clearDraft();
      return null;
    }
    // Recompute geometry rather than trusting stored shapes.
    return makeDraft(parsed.intentionText, parsed.styleId);
  } catch {
    return null;
  }
}

export function clearDraft(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
