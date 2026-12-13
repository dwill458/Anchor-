/**
 * Web creator (create.anchorintentions.com) backend support.
 *
 * The web app creates exactly one thing: a dressed Anchor. It reuses the mobile
 * pipeline end to end rather than forking it:
 *
 *   provision user -> entitlement -> free-tier guard -> creation ledger reserve
 *   -> AI dressing (AIEnhancer) -> R2 storage -> persist option -> save Anchor
 *
 * The ledger (AnchorCreationService) is the same quota authority the app uses, so
 * web and mobile can never jointly exceed a plan's creation limit.
 */

import { createHash } from 'crypto';
import { Prisma, type Anchor, type User } from '@prisma/client';
import { AppError } from '../api/middleware/errorHandler';
import { prisma } from '../lib/prisma';
import { logger } from '../utils/logger';
import { isSafeSvg } from '../utils/svgSafety';
import { ANCHOR2_STYLE_IDS, type GenerationStyleId } from '../types';
import { VALID_AI_STYLES } from './stylePromptLibrary';
import { enhanceSigilWithAI } from './AIEnhancer';
import {
  claimCreation,
  consumeGuestCreationBudget,
  creationHash,
  creationOwner,
  persistCreationOptions,
  releaseCreation,
  reserveCreation,
} from './AnchorCreationService';
import { hasSavedAnchorHistory } from './AnchorCreationQuotaPolicy';
import { resolveMonetizationAccess, type MonetizationAccess } from './MonetizationAccessService';
import {
  isServerStoredAssetUrl,
  resolveStoredAssetUrl,
  uploadImageFromUrl,
} from './StorageService';
import { BackendAnalyticsService } from './AnalyticsService';

// ─── Public constants ────────────────────────────────────────────────────────

export const WEB_INTENTION_MAX_LENGTH = 500;
export const WEB_SVG_MAX_LENGTH = 500_000;
export const WEB_AI_GENERATION_TIMEOUT_MS = 3 * 60 * 1000;
const ARTWORK_URL_TTL_SECONDS = 7 * 24 * 60 * 60;
const EXISTING_ANCHORS_LIMIT = 20;

export const WEB_STRUCTURE_VARIANTS = ['dense', 'balanced', 'minimal'] as const;
export type WebStructureVariant = (typeof WEB_STRUCTURE_VARIANTS)[number];

/**
 * Styles the web creator may request. This is the real generation catalog, minus
 * `original` (which means "no dressing" and would defeat the endpoint's purpose).
 * Anchor 2.0 styles are only accepted while ENABLE_ANCHOR2_STYLES=true, exactly
 * like POST /api/ai/enhance.
 */
export function getWebStyleIds(): string[] {
  const legacy = VALID_AI_STYLES.filter(id => id !== 'original') as string[];
  return process.env.ENABLE_ANCHOR2_STYLES === 'true' ? [...legacy, ...ANCHOR2_STYLE_IDS] : legacy;
}

export function isWebStyleId(value: unknown): value is GenerationStyleId {
  return typeof value === 'string' && getWebStyleIds().includes(value);
}

export { isSafeSvg };

// ─── Types ───────────────────────────────────────────────────────────────────

export interface WebIdentity {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  signInProvider?: string;
}

export interface WebCreateInput {
  intentionText: string;
  distilledLetters: string[];
  baseSigilSvg: string;
  styleChoice: GenerationStyleId;
  structureVariant?: WebStructureVariant;
  category?: string;
  /** Optional client retry key. When absent one is derived from the exact inputs. */
  idempotencyKey?: string;
  source?: string;
}

export interface WebAnchorDto {
  id: string;
  intentionText: string;
  category: string;
  distilledLetters: string[];
  baseSigilSvg: string | null;
  structureVariant: string;
  planetaryTier: string | null;
  styleChoice: string | null;
  enhancedImageUrl: string | null;
  isCharged: boolean;
  createdAt: string;
}

export interface WebSession {
  userId: string;
  revenueCatAppUserId: string;
  hasActivePro: boolean;
  existingAnchors: WebAnchorDto[];
}

export interface WebCreateResult {
  anchor: WebAnchorDto;
  revenueCatAppUserId: string;
  hasActivePro: boolean;
  replayed: boolean;
}

// ─── Small helpers ───────────────────────────────────────────────────────────

/** Attribution is advisory: an unusable tag is dropped, never a reason to fail creation. */
export function sanitizeAcquisitionSource(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._:/-]{0,63}$/.test(value) ? value : undefined;
}

/**
 * The single identifier RevenueCat knows this person by. Mobile calls
 * `Purchases.logIn(user.id)` with the Postgres id returned by /api/auth/sync and the
 * server resolves entitlements with `getRevenueCatAccess(user.id)`. Web Billing MUST
 * use the same value so a purchase on the web unlocks Pro in the app (and vice versa).
 */
export function getRevenueCatAppUserId(user: { id: string }): string {
  return user.id;
}

function mapProvider(signInProvider?: string): 'email' | 'google' | 'apple' {
  if (signInProvider === 'google.com') return 'google';
  if (signInProvider === 'apple.com') return 'apple';
  return 'email';
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          Object.assign(new Error('AI image generation timed out'), { code: 'UPSTREAM_TIMEOUT' })
        ),
      ms
    );
    promise.then(
      value => {
        clearTimeout(timer);
        resolve(value);
      },
      error => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

// ─── Provisioning ────────────────────────────────────────────────────────────

/**
 * Finds or creates the Postgres user for a verified Firebase identity, matching the
 * rules of POST /api/auth/sync: lookup by authUid, then link by email (verified email
 * required to adopt an account first created under a different Firebase uid), else create.
 * Registered accounts only: anonymous guests cannot use the web creator.
 */
export async function provisionWebUser(identity: WebIdentity, source?: string): Promise<User> {
  if (identity.signInProvider === 'anonymous') {
    throw new AppError(
      'Sign in with an account to create on the web.',
      403,
      'REGISTERED_ACCOUNT_REQUIRED'
    );
  }
  const rawEmail = identity.email?.trim().toLowerCase();
  if (!rawEmail) {
    throw new AppError(
      'Authenticated user is missing an email address',
      400,
      'INVALID_AUTH_CONTEXT'
    );
  }
  if (rawEmail.endsWith('@guest.anchor.invalid')) {
    throw new AppError('This email domain is reserved.', 403, 'INVALID_AUTH_CONTEXT');
  }

  const lastSeenAt = new Date();
  const attribution = sanitizeAcquisitionSource(source);

  const resolve = async (): Promise<User> => {
    const byUid = await prisma.user.findUnique({ where: { authUid: identity.uid } });
    if (byUid) {
      if (byUid.authProvider.startsWith('merged_guest:')) {
        throw new AppError(
          'Sign in to the account linked to this guest.',
          409,
          'GUEST_ACCOUNT_ALREADY_LINKED'
        );
      }
      return prisma.user.update({ where: { id: byUid.id }, data: { lastSeenAt } });
    }

    const byEmail = await prisma.user.findFirst({
      where: { email: { equals: rawEmail, mode: 'insensitive' } },
    });
    if (byEmail) {
      if (identity.emailVerified !== true) {
        throw new AppError(
          'Verify your email before linking an existing Anchor account.',
          403,
          'EMAIL_VERIFICATION_REQUIRED'
        );
      }
      return prisma.user.update({
        where: { id: byEmail.id },
        data: { authUid: identity.uid, lastSeenAt },
      });
    }

    return prisma.$transaction(async tx => {
      const created = await tx.user.create({
        data: {
          authUid: identity.uid,
          email: rawEmail,
          authProvider: mapProvider(identity.signInProvider),
          lastSeenAt,
        },
      });
      await tx.userSettings.upsert({
        where: { userId: created.id },
        update: {},
        create: { userId: created.id },
      });
      return created;
    });
  };

  let user: User;
  try {
    user = await resolve();
  } catch (error) {
    // Lost a race with a concurrent first sign-in (web double-submit, or app + web together).
    if (!isUniqueViolation(error)) throw error;
    user = await resolve();
  }

  if (attribution && !user.acquisitionSource) {
    const claimed = await prisma.user.updateMany({
      where: { id: user.id, acquisitionSource: null },
      data: { acquisitionSource: attribution, acquisitionAt: new Date() },
    });
    if (claimed.count > 0) {
      user = { ...user, acquisitionSource: attribution, acquisitionAt: new Date() };
    }
  }
  return user;
}

/** Same lazy persistence the app performs on Anchor creation; RevenueCat stays the source of truth. */
async function persistSubscriptionState(user: User, access: MonetizationAccess): Promise<void> {
  if (user.isComped) return;
  if (access.source !== 'revenuecat' && access.source !== 'revenuecat_cache') return;
  const subscriptionStatus = access.hasProAccess ? 'pro' : 'free';
  const subscriptionId = access.hasProAccess ? access.productIdentifier : null;
  if (user.subscriptionStatus === subscriptionStatus && user.subscriptionId === subscriptionId)
    return;
  await prisma.user.update({
    where: { id: user.id },
    data: { subscriptionStatus, subscriptionId },
  });
}

/** Provision, refresh server-owned grants (comped allowlist), resolve entitlement. */
async function resolveWebAccount(
  identity: WebIdentity,
  source?: string,
  options: { forceRefresh?: boolean } = {}
): Promise<{ user: User; access: MonetizationAccess }> {
  await provisionWebUser(identity, source);
  const { user } = await creationOwner(identity.uid, {
    email: identity.email,
    emailVerified: identity.emailVerified,
  });
  const access = await resolveMonetizationAccess(user, new Date(), options);
  await persistSubscriptionState(user, access).catch(error =>
    logger.warn('[WebCreator] Could not persist subscription state', {
      error: error instanceof Error ? error.message : String(error),
    })
  );
  return { user, access };
}

// ─── Serialization ───────────────────────────────────────────────────────────

function readStyle(anchor: Anchor): string | null {
  const meta = anchor.enhancementMetadata as { styleApplied?: unknown } | null;
  if (meta && typeof meta.styleApplied === 'string') return meta.styleApplied;
  return anchor.aiStyle ?? null;
}

export async function serializeWebAnchor(anchor: Anchor): Promise<WebAnchorDto> {
  let enhancedImageUrl: string | null = null;
  if (anchor.enhancedImageUrl) {
    enhancedImageUrl =
      (await resolveStoredAssetUrl(anchor.enhancedImageUrl, ARTWORK_URL_TTL_SECONDS)) ?? null;
  }
  return {
    id: anchor.id,
    intentionText: anchor.intentionText,
    category: anchor.category,
    distilledLetters: anchor.distilledLetters,
    baseSigilSvg: anchor.baseSigilSvg,
    structureVariant: anchor.structureVariant,
    planetaryTier: anchor.planetaryTier,
    styleChoice: readStyle(anchor),
    enhancedImageUrl,
    isCharged: anchor.isCharged,
    createdAt: anchor.createdAt.toISOString(),
  };
}

// ─── GET /me ─────────────────────────────────────────────────────────────────

export async function getWebSession(
  identity: WebIdentity,
  options: { forceRefresh?: boolean; source?: string } = {}
): Promise<WebSession> {
  const { user, access } = await resolveWebAccount(identity, options.source, {
    forceRefresh: options.forceRefresh,
  });
  const anchors = await prisma.anchor.findMany({
    where: { userId: user.id, isArchived: false },
    orderBy: { createdAt: 'desc' },
    take: EXISTING_ANCHORS_LIMIT,
  });
  return {
    userId: user.id,
    revenueCatAppUserId: getRevenueCatAppUserId(user),
    hasActivePro: access.hasProAccess,
    existingAnchors: await Promise.all(anchors.map(serializeWebAnchor)),
  };
}

// ─── POST /anchors/create ────────────────────────────────────────────────────

async function limitReached(user: User, access: MonetizationAccess): Promise<AppError> {
  // Prefer a dressed Anchor so the web app can show the user what they already own.
  const existing =
    (await prisma.anchor.findFirst({
      where: { userId: user.id, isArchived: false, enhancedImageUrl: { not: null } },
      orderBy: { createdAt: 'asc' },
    })) ??
    (await prisma.anchor.findFirst({
      where: { userId: user.id, isArchived: false },
      orderBy: { createdAt: 'asc' },
    }));
  return new AppError(
    'Your free Anchor is already created. Upgrade to Pro to create more.',
    403,
    'LIMIT_REACHED',
    {
      existingAnchor: existing ? await serializeWebAnchor(existing) : null,
      revenueCatAppUserId: getRevenueCatAppUserId(user),
      hasActivePro: access.hasProAccess,
    }
  );
}

function deriveAnchorKey(userId: string, input: WebCreateInput): string {
  const client = input.idempotencyKey?.trim();
  const basis = client
    ? `client:${client}`
    : `derived:${createHash('sha256')
        .update(JSON.stringify([input.baseSigilSvg, input.styleChoice, input.intentionText]))
        .digest('hex')}`;
  return `web:${createHash('sha256').update(`${userId}|${basis}`).digest('hex').slice(0, 48)}`;
}

interface DressedOption {
  imageUrl: string;
  payload: Prisma.InputJsonValue;
}

async function dressSigil(
  input: WebCreateInput,
  userId: string,
  sessionId: string,
  anchorKey: string,
  baseUrl: string
): Promise<DressedOption> {
  let result: Awaited<ReturnType<typeof enhanceSigilWithAI>>;
  try {
    result = await withTimeout(
      enhanceSigilWithAI({
        sigilSvg: input.baseSigilSvg,
        styleChoice: input.styleChoice,
        userId,
        intentionText: input.intentionText,
        validateStructure: true,
        autoComposite: false,
        tier: 'premium',
        // One image per request: this endpoint pays for exactly one generation.
        numberOfVariations: 1,
        variationKey: anchorKey,
      }),
      WEB_AI_GENERATION_TIMEOUT_MS
    );
  } catch (error) {
    const err = error as Error & { code?: string; status?: number };
    if (err.code === 'UPSTREAM_TIMEOUT') {
      throw new AppError(
        'Image generation took too long. Please try again.',
        504,
        'GENERATION_TIMEOUT'
      );
    }
    if (err.status === 429 || /quota|rate limit/i.test(err.message ?? '')) {
      throw new AppError(
        'Image generation is busy. Please try again shortly.',
        503,
        'GENERATION_BUSY'
      );
    }
    logger.error('[WebCreator] AI generation failed', error);
    throw new AppError('Image generation failed. Please try again.', 502, 'GENERATION_FAILED');
  }

  const variation = result.variations[0];
  if (!variation || !variation.structureMatch.structurePreserved) {
    // Nothing is persisted, so the ledger releases the reservation and the user may retry free of charge.
    throw new AppError(
      'We could not dress your Anchor faithfully. Please try again or pick another style.',
      502,
      'DRESSING_FAILED'
    );
  }

  let imageUrl: string;
  try {
    imageUrl = isServerStoredAssetUrl(variation.imageUrl)
      ? variation.imageUrl
      : await uploadImageFromUrl(variation.imageUrl, userId, `web-${sessionId}`, 0, { baseUrl });
  } catch (error) {
    logger.error('[WebCreator] Failed to store dressed image', error);
    throw new AppError(
      'Your image was generated but could not be saved. Please try again.',
      502,
      'IMAGE_STORAGE_FAILED'
    );
  }

  return {
    imageUrl,
    payload: {
      variationId: '',
      imageUrl,
      structureMatchScore: variation.structureMatch.combinedScore,
      iouScore: variation.structureMatch.iouScore,
      edgeOverlapScore: variation.structureMatch.edgeOverlapScore,
      structurePreserved: variation.structureMatch.structurePreserved,
      classification: variation.structureMatch.classification,
      wasComposited: variation.wasComposited,
      seed: variation.seed,
      reusedFromPool: false,
      creationInput: {
        sigilSvg: input.baseSigilSvg,
        intentionText: input.intentionText,
        styleChoice: input.styleChoice,
      },
      generation: {
        styleApplied: result.styleApplied,
        modelUsed: result.model,
        controlMethod: result.controlMethod,
        generationTimeMs: Math.round(result.generationTime * 1000),
        promptUsed: result.prompt,
        negativePrompt: result.negativePrompt,
      },
    },
  };
}

function mapReserveError(
  error: unknown,
  user: User,
  access: MonetizationAccess
): Promise<AppError> | null {
  if (error instanceof AppError && error.code === 'CREATE_ANCHOR_FREE_LOCKED') {
    return limitReached(user, access);
  }
  return null;
}

export async function createWebAnchor(params: {
  identity: WebIdentity;
  input: WebCreateInput;
  ip: string;
  baseUrl: string;
}): Promise<WebCreateResult> {
  const { identity, input, ip, baseUrl } = params;
  const { user, access } = await resolveWebAccount(identity, input.source);
  const revenueCatAppUserId = getRevenueCatAppUserId(user);
  const anchorKey = deriveAnchorKey(user.id, input);

  const result = async (anchor: Anchor, replayed: boolean): Promise<WebCreateResult> => ({
    anchor: await serializeWebAnchor(anchor),
    revenueCatAppUserId,
    hasActivePro: access.hasProAccess,
    replayed,
  });

  // 1. Retry / page refresh of an Anchor that already exists: return it, spend nothing.
  const already = await prisma.anchor.findUnique({ where: { idempotencyKey: anchorKey } });
  if (already && already.userId === user.id) return result(already, true);

  // 2. Free-tier guardrail BEFORE any provider call.
  if (
    !access.hasProAccess &&
    (await hasSavedAnchorHistory(prisma, user.id, user.totalAnchorsCreated))
  ) {
    throw await limitReached(user, access);
  }

  // 3. Reserve quota in the shared creation ledger (idempotent on the same key + inputs).
  const hash = creationHash({
    sigilSvg: input.baseSigilSvg,
    styleChoice: input.styleChoice,
    anchorId: anchorKey,
    intentionText: input.intentionText,
  });
  const reserved = await reserveCreation(identity.uid, anchorKey, hash, {
    email: identity.email,
    emailVerified: identity.emailVerified,
  }).catch(async error => {
    throw (await mapReserveError(error, user, access)) ?? error;
  });

  const session = await prisma.anchorCreationSession.findUniqueOrThrow({
    where: { id: reserved.id },
    include: { options: { orderBy: { position: 'asc' } } },
  });

  if (session.savedAnchorId) {
    const saved = await prisma.anchor.findFirst({
      where: { id: session.savedAnchorId, userId: user.id },
    });
    if (saved) return result(saved, true);
  }

  // 4. Dress the sigil, unless a previous attempt already produced (and paid for) an option.
  let option = session.options[0];
  if (!option) {
    const execution = await claimCreation(identity.uid, session.id, hash);
    if (execution.session.options[0]) {
      option = execution.session.options[0];
    } else if (execution.token) {
      try {
        if (execution.session.quotaScope === 'free:lifetime') {
          await consumeGuestCreationBudget(ip);
        }
        const dressed = await dressSigil(input, user.id, session.id, anchorKey, baseUrl);
        [option] = await persistCreationOptions(session.id, execution.token, [dressed.payload]);
      } finally {
        await releaseCreation(session.id, execution.token).catch(error =>
          logger.error('[WebCreator] Lease release failed', error)
        );
      }
    }
  }
  if (!option) {
    throw new AppError(
      'Creation session unavailable. Please try again.',
      409,
      'CREATION_SESSION_UNAVAILABLE'
    );
  }

  const payload = option.payload as {
    imageUrl: string;
    generation?: {
      styleApplied?: string;
      modelUsed?: string;
      controlMethod?: string;
      generationTimeMs?: number;
      promptUsed?: string;
      negativePrompt?: string;
    };
  };

  // 5. Save the Anchor so it appears in the app on next login. Re-checks the free cap under lock.
  const saved = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id} FOR UPDATE`;
    const existing = await tx.anchor.findUnique({ where: { idempotencyKey: anchorKey } });
    if (existing) return { anchor: existing, replayed: true };

    if (!access.hasProAccess) {
      const fresh = await tx.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { totalAnchorsCreated: true },
      });
      if (await hasSavedAnchorHistory(tx, user.id, fresh.totalAnchorsCreated)) {
        return { anchor: null, replayed: false };
      }
    }

    const anchor = await tx.anchor.create({
      data: {
        userId: user.id,
        idempotencyKey: anchorKey,
        intentionText: input.intentionText,
        category: input.category ?? 'custom',
        distilledLetters: input.distilledLetters,
        planetaryTier: 'saturn',
        classifierVersion: 2,
        classifierMeta: { createdVia: 'web', acquisitionSource: user.acquisitionSource ?? null },
        baseSigilSvg: input.baseSigilSvg,
        enhancedImageUrl: payload.imageUrl,
        structureVariant: input.structureVariant ?? 'balanced',
        enhancementMetadata: {
          styleApplied: payload.generation?.styleApplied ?? input.styleChoice,
          modelUsed: payload.generation?.modelUsed ?? 'unknown',
          controlMethod: payload.generation?.controlMethod ?? 'unknown',
          generationTimeMs: payload.generation?.generationTimeMs ?? 0,
          promptUsed: payload.generation?.promptUsed ?? '',
          negativePrompt: payload.generation?.negativePrompt ?? '',
          appliedAt: new Date().toISOString(),
          createdVia: 'web',
        },
        aiStyle: input.styleChoice,
        enhancementStatus: 'complete',
        generationMethod: 'automated',
      },
    });
    await tx.anchorCreationSession.update({
      where: { id: session.id },
      data: { savedAnchorId: anchor.id },
    });
    await tx.user.update({
      where: { id: user.id },
      data: { totalAnchorsCreated: { increment: 1 } },
    });
    return { anchor, replayed: false };
  });

  if (!saved.anchor) throw await limitReached(user, access);

  if (!saved.replayed) {
    BackendAnalyticsService.track('anchor_creation_completed', user.id, {
      anchor_id: saved.anchor.id,
      category: saved.anchor.category,
      structure_variant: saved.anchor.structureVariant,
      has_enhanced_image: true,
      backend_confirmed: true,
      created_via: 'web',
      acquisition_source: user.acquisitionSource ?? undefined,
    });
  }
  return result(saved.anchor, saved.replayed);
}
