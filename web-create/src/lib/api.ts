import type { Attribution } from './attribution';
import type { AnchorDraft } from './draft';
import { env } from './env';
import { buildSigilSvg } from './geometry';

/**
 * Client for backend/src/api/routes/web.ts (POST /api/web/anchors/create, GET /api/web/me).
 * Every response is `{ success, data }` or `{ success: false, error: { code, message, details?, retryAfterSeconds? } }`.
 */

/** Backend WebAnchorDto (fields the web uses). */
interface WebAnchorDto {
  id: string;
  intentionText: string;
  styleChoice?: string | null;
  enhancedImageUrl: string | null;
  baseSigilSvg?: string | null;
  distilledLetters?: string[];
}

export interface WebAnchor {
  id: string;
  intentionText: string;
  styleId: string;
  /** Dressed image (signed URL, ~7 days). */
  imageUrl: string | null;
  baseSigilSvg: string | null;
}

export interface CreateAnchorResponse {
  /** Null only if the free limit was hit and the backend couldn't find the earlier Anchor. */
  anchor: WebAnchor | null;
  /** Backend user.id: the ONLY id RevenueCat may be configured with. */
  revenueCatAppUserId: string;
  limitReached: boolean;
  isPro: boolean;
  replayed: boolean;
}

interface ApiErrorBody {
  code?: string;
  message?: string;
  details?: Record<string, unknown>;
  retryAfterSeconds?: number;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

/** One request; dressing runs an image model. */
const REQUEST_TIMEOUT_MS = 150_000;
/** Total time we keep retrying retryable outcomes before giving up. */
const OVERALL_DEADLINE_MS = 300_000;
/** The server dedupes identical requests, so re-sending the same body after these is safe and free. */
const RETRYABLE = new Set([
  'WEB_CREATE_IN_PROGRESS',
  'CREATION_IN_PROGRESS',
  'GENERATION_BUSY',
  'GENERATION_TIMEOUT',
  'timeout',
]);

/** Backend accepts lowercase [a-z0-9._:/-], ≤64 chars; anything else is ignored server-side. */
export function toSourceSlug(attribution: Attribution): string | undefined {
  const raw = attribution.src ?? attribution.utm_source;
  if (!raw) return undefined;
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9._:/-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug || undefined;
}

function mapAnchor(dto: WebAnchorDto, fallbackStyle: string): WebAnchor {
  return {
    id: dto.id,
    intentionText: dto.intentionText,
    styleId: dto.styleChoice ?? fallbackStyle,
    imageUrl: dto.enhancedImageUrl ?? null,
    baseSigilSvg: dto.baseSigilSvg ?? null,
  };
}

async function request(
  path: string,
  idToken: string,
  init: RequestInit = {},
): Promise<{ status: number; data?: Record<string, unknown>; error?: ApiErrorBody }> {
  if (!env.apiUrl) throw new ApiError('NEXT_PUBLIC_API_URL is not set.', 0, 'config');
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${env.apiUrl}/api${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}`, ...init.headers },
      signal: controller.signal,
    });
    const body = (await res.json().catch(() => null)) as
      | { success?: boolean; data?: Record<string, unknown>; error?: ApiErrorBody | string }
      | null;
    const error =
      typeof body?.error === 'string' ? { message: body.error } : (body?.error ?? undefined);
    const retryHeader = Number(res.headers.get('Retry-After'));
    if (error && !error.retryAfterSeconds && retryHeader > 0) error.retryAfterSeconds = retryHeader;
    return { status: res.status, data: body?.data, error: res.ok ? undefined : (error ?? {}) };
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new ApiError('Forging took too long.', 0, 'timeout');
    throw new ApiError('Could not reach Anchor.', 0, 'network');
  } finally {
    window.clearTimeout(timer);
  }
}

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

export async function createWebAnchor(
  getIdToken: () => Promise<string>,
  draft: AnchorDraft,
  attribution: Attribution,
): Promise<CreateAnchorResponse> {
  // Same body on every attempt → the server's derived idempotency key replays instead of re-generating.
  const body = JSON.stringify({
    intentionText: draft.intentionText,
    distilledLetters: draft.distilledLetters,
    baseSigilSvg: buildSigilSvg(draft.geometryData),
    styleChoice: draft.styleId,
    structureVariant: 'balanced',
    category: 'custom',
    source: toSourceSlug(attribution),
  });

  const deadline = Date.now() + OVERALL_DEADLINE_MS;
  for (let attempt = 0; ; attempt += 1) {
    let outcome: Awaited<ReturnType<typeof request>>;
    try {
      // Fresh token each attempt: a long wait can outlive a token near expiry.
      outcome = await request('/web/anchors/create', await getIdToken(), { method: 'POST', body });
    } catch (e) {
      if (e instanceof ApiError && RETRYABLE.has(e.code ?? '') && Date.now() < deadline) continue;
      throw e;
    }

    const { status, data, error } = outcome;
    if (data?.anchor && typeof data.revenueCatAppUserId === 'string') {
      return {
        anchor: mapAnchor(data.anchor as WebAnchorDto, draft.styleId),
        revenueCatAppUserId: data.revenueCatAppUserId,
        limitReached: false,
        isPro: Boolean(data.hasActivePro),
        replayed: Boolean(data.replayed),
      };
    }

    if (status === 403 && error?.code === 'LIMIT_REACHED') {
      const d = error.details ?? {};
      if (typeof d.revenueCatAppUserId !== 'string') throw new ApiError(error.message ?? 'Limit reached', status, error.code);
      return {
        anchor: d.existingAnchor ? mapAnchor(d.existingAnchor as WebAnchorDto, draft.styleId) : null,
        revenueCatAppUserId: d.revenueCatAppUserId,
        limitReached: true,
        isPro: Boolean(d.hasActivePro),
        replayed: false,
      };
    }

    const code = error?.code;
    if (code && RETRYABLE.has(code) && Date.now() < deadline) {
      const wait = Math.min((error?.retryAfterSeconds ?? 0) * 1000 || 4000 + attempt * 2000, 15_000);
      await sleep(wait);
      continue;
    }
    throw new ApiError(error?.message ?? `Request failed (${status})`, status, code, error?.retryAfterSeconds);
  }
}

/** Busts the backend's 60s entitlement cache right after a web purchase. Best effort. */
export async function refreshEntitlement(idToken: string): Promise<void> {
  try {
    await request('/web/me?refresh=1', idToken, { method: 'GET' });
  } catch {
    // Non-blocking: the cache expires on its own within a minute.
  }
}
