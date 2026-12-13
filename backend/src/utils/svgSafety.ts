/**
 * SVG safety check for user- and AI-supplied sigils, applied at the API
 * boundary before an SVG is stored or forwarded.
 *
 * Sigils are self-contained drawings (shapes, gradients, filters, clip paths,
 * text) whose only references are to their own elements (`#id`, `url(#id)`).
 * So rather than trying to enumerate every attack, this rejects anything that
 * can run script or pull in another resource:
 *   - script-capable or embedding elements (<script>, <foreignObject>, <iframe>, …)
 *   - any inline event handler (`onload=`, including `<svg/onload=…>`)
 *   - DTDs and entity declarations (entity expansion / XXE)
 *   - any href/src that is not a same-document `#fragment`
 *   - any CSS `url(…)` or `@import` that is not a same-document `#fragment`
 * Character references are decoded first so `&#106;avascript:` and friends
 * cannot hide from these checks.
 */

const FORBIDDEN_ELEMENT =
  /<\s*(?:script|foreignobject|iframe|embed|object|meta|link|base|handler|listener|set|animate\w*)\b/;
const EVENT_HANDLER = /[\s/"'`]on[a-z]+\s*=/;
const DOCTYPE_OR_ENTITY = /<!\s*(?:doctype|entity)/;
const REFERENCE_ATTRIBUTE = /\b(?:xlink:href|href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
const CSS_URL = /url\(\s*(['"]?)([^'")]*)\1\s*\)/g;

function decodeCharacterReferences(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => safeFromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_m, dec: string) => safeFromCodePoint(parseInt(dec, 10)))
    .replace(/&colon;/gi, ':')
    .replace(/&tab;/gi, '\t')
    .replace(/&newline;/gi, '\n');
}

function safeFromCodePoint(codePoint: number): string {
  return Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
    ? String.fromCodePoint(codePoint)
    : '';
}

function isLocalFragment(value: string): boolean {
  // Strip whitespace/control characters browsers ignore inside URLs (e.g. "java\tscript:").
  const compact = value.replace(/[\s\u0000-\u001f]+/g, '');
  return compact.startsWith('#');
}

export function isSafeSvg(svg: string): boolean {
  if (typeof svg !== 'string') return false;
  const normalized = decodeCharacterReferences(svg).toLowerCase();

  if (FORBIDDEN_ELEMENT.test(normalized)) return false;
  if (EVENT_HANDLER.test(normalized)) return false;
  if (DOCTYPE_OR_ENTITY.test(normalized)) return false;
  if (/@import/.test(normalized)) return false;
  if (/javascript\s*:/.test(normalized.replace(/[\u0000-\u001f]+/g, ''))) return false;

  for (const match of normalized.matchAll(REFERENCE_ATTRIBUTE)) {
    const value = match[1] ?? match[2] ?? match[3] ?? '';
    if (!isLocalFragment(value)) return false;
  }
  for (const match of normalized.matchAll(CSS_URL)) {
    if (!isLocalFragment(match[2] ?? '')) return false;
  }
  return true;
}
