/**
 * Web style picker. Each id is sent as `styleChoice` and must be in the backend's
 * getWebStyleIds() (backend/src/services/WebCreatorService.ts). That means the legacy
 * AI_STYLE_IDS: *_v2 Anchor 2.0 ids are rejected unless ENABLE_ANCHOR2_STYLES=true.
 * Names match displayName in backend/src/services/stylePromptLibrary.ts.
 * Swatches are generated marbled thumbnails; the real dressing happens server-side.
 */

export interface WebStyle {
  id: string;
  name: string;
  blurb: string;
  /** Swatch: base gradient, then accent pools that get marbled together. */
  base: [string, string];
  accents: [string, string, string];
  /** Line colour for previews in this style. */
  line: string;
  /** Soft blobs around the circular emblem (the app's "Form" ring). */
  ring: [string, string, string];
}

export const WEB_STYLES: WebStyle[] = [
  {
    id: 'velvet_ember',
    name: 'Velvet Ember',
    blurb: 'Warm, low light',
    base: ['#3a0d06', '#140403'],
    accents: ['#c2410c', '#f08a3c', '#6b1407'],
    line: '#f6c9a0',
    ring: ['#f3c7a6', '#e8a07f', '#c96d4f'],
  },
  {
    id: 'porcelain',
    name: 'Porcelain',
    blurb: 'Glazed and calm',
    base: ['#f4f1ea', '#e3e6e6'],
    accents: ['#264466', '#8aa3bd', '#c8d3dc'],
    line: '#2b4a6b',
    ring: ['#c9d7e3', '#e8dfd2', '#9fb4c8'],
  },
  {
    id: 'cosmic',
    name: 'Cosmic',
    blurb: 'Quiet, vast depth',
    base: ['#160f3a', '#07051a'],
    accents: ['#7b4bd6', '#e07ad9', '#2d1b6e'],
    line: '#efe6ff',
    ring: ['#d9cdf5', '#efc9e8', '#b7a7e6'],
  },
  {
    id: 'gold_leaf',
    name: 'Gold Leaf',
    blurb: 'Hand-laid gold',
    base: ['#1c1710', '#0c0a07'],
    accents: ['#c9a14a', '#ecd189', '#7a5a22'],
    line: '#ecd189',
    ring: ['#f0dfae', '#e3c98d', '#f6ead0'],
  },
  {
    id: 'botanical_etching',
    name: 'Botanical Etching',
    blurb: 'Pressed and living',
    base: ['#ede7d5', '#d9d2b9'],
    accents: ['#5f7a52', '#a7b98f', '#344530'],
    line: '#344530',
    ring: ['#c9d6bb', '#e9dcc4', '#a9bd98'],
  },
  {
    id: 'ink_brush',
    name: 'Ink Brush',
    blurb: 'One sure stroke',
    base: ['#f2ede1', '#e3dbc9'],
    accents: ['#16130f', '#6b6358', '#bdb3a0'],
    line: '#16130f',
    ring: ['#e2d9c8', '#cfc4b0', '#efe8db'],
  },
];

export const DEFAULT_STYLE_ID = WEB_STYLES[0].id;

export function getStyle(id: string | null | undefined): WebStyle {
  return WEB_STYLES.find((s) => s.id === id) ?? WEB_STYLES[0];
}

export function isWebStyleId(id: unknown): id is string {
  return typeof id === 'string' && WEB_STYLES.some((s) => s.id === id);
}
