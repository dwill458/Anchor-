import axios from 'axios';
import { redisClient } from '../lib/redis';
import { logger } from '../utils/logger';

const REVENUECAT_API_BASE_URL = 'https://api.revenuecat.com/v1';
const REVENUECAT_CACHE_TTL_MS = 60_000;
const REVENUECAT_TIMEOUT_MS = 5_000;

interface RevenueCatEntitlement {
  expires_date?: string | null;
  product_identifier?: string | null;
  period_type?: string | null;
}

interface RevenueCatSubscriberResponse {
  subscriber?: {
    entitlements?: Record<string, RevenueCatEntitlement>;
    subscriptions?: Record<string, { period_type?: string | null; purchase_date?: string | null }>;
  };
}

export interface RevenueCatAccessSnapshot {
  isActive: boolean;
  productIdentifier: string | null;
  isTrialPeriod?: boolean;
  trialStartedAt?: string | null;
  expiresAt?: string | null;
  isStale?: boolean;
}

export interface RevenueCatAccessOptions {
  /** Bypass the short-lived cache after a store-confirmed purchase or restore. */
  forceRefresh?: boolean;
}

interface CachedSnapshot {
  value: RevenueCatAccessSnapshot;
  cachedAt: number;
  cachedUntil: number;
  staleUntil: number;
}

const REVENUECAT_STALE_ACCESS_GRACE_MS = 24 * 60 * 60 * 1000;

const cache = new Map<string, CachedSnapshot>();

/**
 * The last verified active entitlement is mirrored to Redis so a paying user
 * keeps access through a RevenueCat outage that coincides with a restart or
 * deploy (which empties the in-process cache). Bounded by the same grace.
 */
const PERSISTED_KEY_PREFIX = 'rc:verified-pro:';

function persistedStoreAvailable(): boolean {
  return Boolean(process.env.REDIS_URL) && (redisClient as { isReady?: boolean }).isReady !== false;
}

function persistVerifiedAccess(appUserId: string, snapshot: CachedSnapshot): void {
  if (!persistedStoreAvailable()) return;
  const key = `${PERSISTED_KEY_PREFIX}${appUserId}`;
  const command = snapshot.value.isActive
    ? ['SET', key, JSON.stringify(snapshot), 'PX', String(REVENUECAT_STALE_ACCESS_GRACE_MS)]
    : ['DEL', key];
  void Promise.resolve(redisClient.sendCommand(command)).catch((error: unknown) => {
    logger.warn('[RevenueCat] Failed to persist verified entitlement', { error: String(error) });
  });
}

async function readPersistedAccess(appUserId: string): Promise<CachedSnapshot | null> {
  if (!persistedStoreAvailable()) return null;
  try {
    const raw = await redisClient.sendCommand<string | null>([
      'GET',
      `${PERSISTED_KEY_PREFIX}${appUserId}`,
    ]);
    if (typeof raw !== 'string' || !raw) return null;
    const parsed = JSON.parse(raw) as CachedSnapshot;
    return parsed?.value && typeof parsed.staleUntil === 'number' ? parsed : null;
  } catch (error) {
    logger.warn('[RevenueCat] Failed to read persisted entitlement', { error: String(error) });
    return null;
  }
}

function remember(appUserId: string, snapshot: CachedSnapshot): void {
  cache.set(appUserId, snapshot);
  persistVerifiedAccess(appUserId, snapshot);
}

function isEntitlementActive(entitlement: RevenueCatEntitlement | undefined, now: Date): boolean {
  if (!entitlement) return false;
  if (!entitlement.expires_date) return true;

  const expiresAt = new Date(entitlement.expires_date);
  return !Number.isNaN(expiresAt.getTime()) && expiresAt.getTime() > now.getTime();
}

/**
 * Returns null when RevenueCat is not configured or temporarily unavailable.
 * Callers can then fall back to the last server-persisted subscription state.
 */
export async function getRevenueCatAccess(
  appUserId: string,
  now: Date = new Date(),
  options: RevenueCatAccessOptions = {}
): Promise<RevenueCatAccessSnapshot | null> {
  const apiKey = process.env.REVENUECAT_API_KEY?.trim();
  if (!apiKey) return null;

  const cached = cache.get(appUserId);
  if (!options.forceRefresh && cached && cached.cachedUntil > now.getTime()) {
    return cached.value;
  }

  const entitlementId = process.env.REVENUECAT_ENTITLEMENT_ID?.trim() || 'pro';

  try {
    const response = await axios.get<RevenueCatSubscriberResponse>(
      `${REVENUECAT_API_BASE_URL}/subscribers/${encodeURIComponent(appUserId)}`,
      {
        headers: { Authorization: `Bearer ${apiKey}` },
        timeout: REVENUECAT_TIMEOUT_MS,
      }
    );
    const entitlement = response.data.subscriber?.entitlements?.[entitlementId];
    const subscription = entitlement?.product_identifier
      ? response.data.subscriber?.subscriptions?.[entitlement.product_identifier]
      : undefined;
    const value = {
      isActive: isEntitlementActive(entitlement, now),
      productIdentifier: entitlement?.product_identifier ?? null,
      isTrialPeriod:
        (subscription?.period_type ?? entitlement?.period_type)?.toLowerCase() === 'trial',
      ...(subscription?.purchase_date && Number.isFinite(Date.parse(subscription.purchase_date))
        ? { trialStartedAt: new Date(subscription.purchase_date).toISOString() }
        : {}),
      expiresAt: entitlement?.expires_date ?? null,
    };

    remember(appUserId, {
      value,
      cachedAt: now.getTime(),
      cachedUntil: now.getTime() + REVENUECAT_CACHE_TTL_MS,
      staleUntil: now.getTime() + REVENUECAT_STALE_ACCESS_GRACE_MS,
    });
    return value;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) {
      const value = { isActive: false, productIdentifier: null };
      remember(appUserId, {
        value,
        cachedAt: now.getTime(),
        cachedUntil: now.getTime() + REVENUECAT_CACHE_TTL_MS,
        staleUntil: now.getTime() + REVENUECAT_STALE_ACCESS_GRACE_MS,
      });
      return value;
    }

    const fallback = cached ?? (await readPersistedAccess(appUserId));
    if (fallback && fallback.value.isActive && fallback.staleUntil > now.getTime()) {
      logger.warn(
        '[RevenueCat] Using bounded stale verified Pro entitlement after lookup failure',
        {
          appUserId,
          cachedAt: new Date(fallback.cachedAt).toISOString(),
          source: cached ? 'memory' : 'redis',
        }
      );
      return { ...fallback.value, isStale: true };
    }

    logger.warn('[RevenueCat] Failed to resolve server entitlement; no verified access available', {
      appUserId,
      status: axios.isAxiosError(error) ? error.response?.status : undefined,
    });
    return null;
  }
}

export function clearRevenueCatAccessCache(): void {
  cache.clear();
}
