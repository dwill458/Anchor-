/**
 * Captures ?src= and UTM params on first load and keeps them for the tab's session.
 * First touch wins within a session: a later navigation without params does not erase them,
 * but a new ?src= does replace the stored set.
 */

const KEY = 'anchor_web_attribution';
const TRACKED = [
  'src',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'fbclid',
  'ttclid',
] as const;

export type Attribution = Partial<Record<(typeof TRACKED)[number], string>> & {
  landing_path?: string;
  referrer?: string;
  captured_at?: string;
};

function safeSession(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function captureAttribution(): Attribution {
  const store = safeSession();
  const existing = readAttribution();
  if (typeof window === 'undefined') return existing;

  const params = new URLSearchParams(window.location.search);
  const incoming: Attribution = {};
  for (const key of TRACKED) {
    const value = params.get(key);
    if (value) incoming[key] = value.slice(0, 200);
  }

  if (Object.keys(incoming).length === 0 && Object.keys(existing).length > 0) {
    return existing;
  }

  const next: Attribution = {
    ...incoming,
    landing_path: window.location.pathname,
    referrer: document.referrer ? document.referrer.slice(0, 300) : undefined,
    captured_at: new Date().toISOString(),
  };
  store?.setItem(KEY, JSON.stringify(next));
  return next;
}

export function readAttribution(): Attribution {
  const raw = safeSession()?.getItem(KEY);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Attribution) : {};
  } catch {
    return {};
  }
}
