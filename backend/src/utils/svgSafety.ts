/**
 * Lightweight SVG safety check — rejects content containing common XSS vectors:
 * <script> tags, inline event handlers (on*=), javascript: URIs, and external
 * resource references (http/https hrefs/src attributes).
 *
 * This is defence-in-depth. The SVG is still rendered on the client so the
 * client-side renderer should also sanitise, but we reject obviously malicious
 * payloads at the API boundary.
 */
export function isSafeSvg(svg: string): boolean {
  const normalized = svg.toLowerCase();

  return !(
    /<script\b/.test(normalized) ||
    /\son[a-z]+\s*=/.test(normalized) ||
    /javascript:/.test(normalized) ||
    /\b(?:href|xlink:href|src)\s*=\s*['"]?\s*https?:\/\//.test(normalized)
  );
}
