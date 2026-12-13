/**
 * Dev-only mock mode: click through every screen with no Firebase, backend or RevenueCat.
 *
 *   /?mock=1      free user, Anchor dressed, paywall, sandbox-style checkout
 *   /?mock=limit  free limit already hit (403 LIMIT_REACHED path)
 *   /?mock=pro    already Pro (skips the paywall)
 *   /?mock=error  first forge fails with DRESSING_FAILED; "Try again" succeeds
 *   /?mock=off    leave mock mode
 *
 * Disabled in production builds unless NEXT_PUBLIC_ALLOW_MOCK=true (e.g. a preview deploy).
 */
import type { User } from 'firebase/auth';
import type { Package, Purchases } from '@revenuecat/purchases-js';
import type { CreateAnchorResponse } from './api';
import { ApiError } from './api';
import type { OfferPackage } from './billing';
import type { AnchorDraft } from './draft';
import { emblemDataUrl } from './emblem';
import { getStyle } from './styles';

export type MockScenario = 'free' | 'limit' | 'pro' | 'error';

const KEY = 'anchor_web_mock';
const ALLOWED = process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_ALLOW_MOCK === 'true';

function parse(value: string | null): MockScenario | null {
  if (!value) return null;
  if (value === 'limit' || value === 'pro' || value === 'error') return value;
  return 'free';
}

/** Reads ?mock= (and remembers it for the tab) so it survives in-app navigation. */
export function mockScenario(): MockScenario | null {
  if (!ALLOWED || typeof window === 'undefined') return null;
  try {
    const param = new URLSearchParams(window.location.search).get('mock');
    if (param === 'off' || param === '0') {
      window.sessionStorage.removeItem(KEY);
      return null;
    }
    if (param) window.sessionStorage.setItem(KEY, param);
    return parse(param ?? window.sessionStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export function isMockMode(): boolean {
  return mockScenario() !== null;
}

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

export async function mockSignIn(email = 'you@example.com'): Promise<User> {
  await sleep(700);
  const now = new Date().toUTCString();
  return {
    uid: 'mock-firebase-uid',
    email,
    emailVerified: true,
    isAnonymous: false,
    metadata: { creationTime: now, lastSignInTime: now },
    getIdToken: async () => 'mock-id-token',
  } as unknown as User;
}

/** A stand-in "dressed" image: the user's line on the style's emblem, as a data URL. */
function mockDressedImage(draft: AnchorDraft): string {
  return emblemDataUrl(draft.geometryData, getStyle(draft.styleId));
}

let errorShown = false;

export async function mockCreateAnchor(draft: AnchorDraft): Promise<CreateAnchorResponse> {
  const scenario = mockScenario() ?? 'free';
  await sleep(scenario === 'limit' ? 1500 : 6000);
  if (scenario === 'error' && !errorShown) {
    errorShown = true;
    throw new ApiError('Mock dressing failure', 502, 'DRESSING_FAILED');
  }
  const anchor = {
    id: 'mock-anchor-id',
    intentionText: scenario === 'limit' ? 'I finish what I start' : draft.intentionText,
    styleId: scenario === 'limit' ? 'gold_leaf' : draft.styleId,
    imageUrl: mockDressedImage(
      scenario === 'limit' ? { ...draft, styleId: 'gold_leaf' } : draft,
    ),
    baseSigilSvg: null,
  };
  return {
    anchor,
    revenueCatAppUserId: 'mock-backend-user-id',
    limitReached: scenario === 'limit',
    isPro: scenario === 'pro',
    replayed: false,
  };
}

export const MOCK_PURCHASES = {} as Purchases;

export function mockOffer(): OfferPackage[] {
  const fake = {} as Package;
  return [
    { id: '$rc_annual', kind: 'annual', title: 'Annual', price: '$49.99', periodLabel: '/ year', trialLabel: '7-day free trial', perMonth: '$4.17', rcPackage: fake },
    { id: '$rc_monthly', kind: 'monthly', title: 'Monthly', price: '$7.99', periodLabel: '/ month', trialLabel: null, perMonth: null, rcPackage: fake },
  ];
}

export async function mockCheckout(): Promise<'purchased'> {
  await sleep(1800);
  return 'purchased';
}
