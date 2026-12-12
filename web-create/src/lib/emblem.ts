import type { GeometryData } from './geometry';
import type { WebStyle } from './styles';

/**
 * The app's circular emblem (the "Form" on the Choose/Seal screens and the Home hero):
 * paper disc, soft colour pools at the rim, a faint inner ring, the mark in ink.
 * Returned as SVG markup so the same drawing serves the <Emblem> component and mock images.
 */
export function emblemSvg(geometry: GeometryData, style: WebStyle, options: { lineColor?: string } = {}): string {
  const [a, b, c] = style.ring;
  const line = options.lineColor ?? '#2a1f2d';
  // Centre the line on its own bounding box (not the 7×7 grid) and fit it inside the inner ring.
  const xs = geometry.points.map((p) => p.x);
  const ys = geometry.points.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const span = Math.max(maxX - minX, maxY - minY, 1);
  const scale = Math.min(44 / span, 1.2);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const body =
    geometry.points.length > 1
      ? `<path d="${geometry.path}" fill="none" stroke="${line}" stroke-width="${(2.4 / scale).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" transform="translate(50 50) scale(${scale.toFixed(3)}) translate(${(-cx).toFixed(2)} ${(-cy).toFixed(2)})"/>`
      : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><clipPath id="c"><circle cx="50" cy="50" r="50"/></clipPath><filter id="b" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.2"/></filter></defs><g clip-path="url(#c)"><rect width="100" height="100" fill="#f7f3ea"/><g filter="url(#b)" opacity="0.85"><ellipse cx="10" cy="22" rx="26" ry="18" fill="${a}" transform="rotate(-30 10 22)"/><ellipse cx="96" cy="56" rx="14" ry="34" fill="${b}"/><ellipse cx="22" cy="90" rx="28" ry="14" fill="${c}" transform="rotate(25 22 90)"/><ellipse cx="80" cy="6" rx="18" ry="9" fill="${c}" opacity="0.7"/></g><circle cx="50" cy="50" r="35" fill="none" stroke="#16202a" stroke-opacity="0.16" stroke-width="0.35"/>${body}</g></svg>`;
}

export function emblemDataUrl(geometry: GeometryData, style: WebStyle, options?: { lineColor?: string }): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(emblemSvg(geometry, style, options))}`;
}
