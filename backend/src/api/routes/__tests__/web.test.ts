/**
 * Route + service tests for the web creator (create.anchorintentions.com):
 *   GET  /api/web/me
 *   POST /api/web/anchors/create
 *
 * Providers, storage, the creation ledger and entitlement lookups are mocked. These
 * tests pin the behaviours the web app relies on: RevenueCat id convention, free-tier
 * guardrail (no provider spend), idempotent replay, validation, and error shapes.
 */

import express, { Application } from 'express';
import request from 'supertest';
import { errorHandler } from '../../middleware/errorHandler';

// ── Mocks ────────────────────────────────────────────────────────────────────

jest.mock('../../middleware/auth');
// Limiters are covered by web.ratelimit.test.ts; here they are pass-through.
jest.mock('../../middleware/aiRateLimit', () => {
  const passthrough = (_req: unknown, _res: unknown, next: () => void) => next();
  return {
    createAiRateLimiter: () => passthrough,
    createConcurrencyGuard: () => passthrough,
    globalAiCeilingLimiter: passthrough,
  };
});

const mockPrisma = {
  user: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findUniqueOrThrow: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  userSettings: { upsert: jest.fn() },
  anchor: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn() },
  anchorCreationSession: { findUniqueOrThrow: jest.fn(), update: jest.fn() },
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
};
jest.mock('../../../lib/prisma', () => ({ prisma: mockPrisma }));

const mockCreationOwner = jest.fn();
const mockReserveCreation = jest.fn();
const mockClaimCreation = jest.fn();
const mockPersistCreationOptions = jest.fn();
const mockReleaseCreation = jest.fn();
const mockConsumeGuestBudget = jest.fn();
jest.mock('../../../services/AnchorCreationService', () => ({
  creationOwner: (...a: unknown[]) => mockCreationOwner(...a),
  reserveCreation: (...a: unknown[]) => mockReserveCreation(...a),
  claimCreation: (...a: unknown[]) => mockClaimCreation(...a),
  persistCreationOptions: (...a: unknown[]) => mockPersistCreationOptions(...a),
  releaseCreation: (...a: unknown[]) => mockReleaseCreation(...a),
  consumeGuestCreationBudget: (...a: unknown[]) => mockConsumeGuestBudget(...a),
  creationHash: () => 'hash-1',
}));

const mockHasSavedAnchorHistory = jest.fn();
jest.mock('../../../services/AnchorCreationQuotaPolicy', () => ({
  hasSavedAnchorHistory: (...a: unknown[]) => mockHasSavedAnchorHistory(...a),
}));

const mockResolveAccess = jest.fn();
jest.mock('../../../services/MonetizationAccessService', () => ({
  resolveMonetizationAccess: (...a: unknown[]) => mockResolveAccess(...a),
}));

const mockEnhance = jest.fn();
jest.mock('../../../services/AIEnhancer', () => ({
  enhanceSigilWithAI: (...a: unknown[]) => mockEnhance(...a),
}));

jest.mock('../../../services/StorageService', () => ({
  isServerStoredAssetUrl: () => true,
  uploadImageFromUrl: jest.fn(),
  resolveStoredAssetUrl: async (url: string) => `${url}?signed=1`,
}));

jest.mock('../../../services/AnalyticsService', () => ({
  BackendAnalyticsService: { track: jest.fn() },
}));

import { authMiddleware } from '../../middleware/auth';
import webRouter from '../web';

const mockedAuth = authMiddleware as jest.Mock;

// ── Fixtures ─────────────────────────────────────────────────────────────────

const FIREBASE_UID = 'firebase-uid-1';
const PG_USER_ID = 'pg-user-uuid-1';

const DB_USER = {
  id: PG_USER_ID,
  authUid: FIREBASE_UID,
  email: 'person@example.com',
  authProvider: 'google',
  isComped: false,
  subscriptionStatus: 'free',
  subscriptionId: null,
  totalAnchorsCreated: 0,
  acquisitionSource: null,
  acquisitionAt: null,
};

const SVG = '<svg viewBox="0 0 10 10"><path d="M0 0L10 10"/></svg>';

const VALID_BODY = {
  intentionText: 'I move with calm focus',
  distilledLetters: ['M', 'W', 'C', 'F'],
  baseSigilSvg: SVG,
  styleChoice: 'watercolor',
};

const FREE_ACCESS = { hasProAccess: false, source: 'free', productIdentifier: null };
const PRO_ACCESS = { hasProAccess: true, source: 'revenuecat', productIdentifier: 'pro_monthly' };

function savedAnchorRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'anchor-1',
    userId: PG_USER_ID,
    intentionText: VALID_BODY.intentionText,
    category: 'custom',
    distilledLetters: VALID_BODY.distilledLetters,
    baseSigilSvg: SVG,
    structureVariant: 'balanced',
    planetaryTier: 'saturn',
    aiStyle: 'watercolor',
    enhancementMetadata: { styleApplied: 'watercolor' },
    enhancedImageUrl: 'https://cdn.example.com/a.png',
    isCharged: false,
    createdAt: new Date('2026-12-11T10:00:00.000Z'),
    ...overrides,
  };
}

function dressedResult(structurePreserved = true) {
  return {
    variations: [
      {
        imageUrl: 'https://bucket.r2.cloudflarestorage.com/a.png',
        structureMatch: {
          combinedScore: 0.92,
          iouScore: 0.9,
          edgeOverlapScore: 0.91,
          structurePreserved,
          classification: 'Structure Preserved',
        },
        seed: 7,
        wasComposited: false,
      },
    ],
    styleApplied: 'watercolor',
    model: 'gemini-3-pro-image-preview',
    controlMethod: 'lineart',
    generationTime: 12,
    prompt: 'p',
    negativePrompt: 'n',
  };
}

function buildApp(): Application {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/web', webRouter);
  app.use(errorHandler);
  return app;
}

function setAuth(user: Record<string, unknown> | null) {
  mockedAuth.mockImplementation(async (req: any, res: any, next: any) => {
    if (!user) {
      res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED' } });
      return;
    }
    req.user = user;
    next();
  });
}

const AUTH_USER = {
  uid: FIREBASE_UID,
  email: 'person@example.com',
  emailVerified: true,
  signInProvider: 'google.com',
};

beforeEach(() => {
  jest.resetAllMocks();
  setAuth(AUTH_USER);

  mockPrisma.user.findUnique.mockResolvedValue(DB_USER);
  mockPrisma.user.update.mockResolvedValue(DB_USER);
  mockPrisma.user.updateMany.mockResolvedValue({ count: 1 });
  mockCreationOwner.mockResolvedValue({ user: DB_USER, owner: { id: 'owner-1' } });
  mockResolveAccess.mockResolvedValue(PRO_ACCESS);
  mockHasSavedAnchorHistory.mockResolvedValue(false);
  mockPrisma.anchor.findUnique.mockResolvedValue(null);
  mockReserveCreation.mockResolvedValue({ id: 'sess-1', status: 'reserved' });
  mockPrisma.anchorCreationSession.findUniqueOrThrow.mockResolvedValue({
    id: 'sess-1',
    savedAnchorId: null,
    options: [],
  });
  mockClaimCreation.mockResolvedValue({
    session: { id: 'sess-1', options: [], quotaScope: 'pro:2026-12-11' },
    token: 'lease-token',
  });
  mockEnhance.mockResolvedValue(dressedResult());
  mockPersistCreationOptions.mockImplementation(
    async (_id: string, _token: string, payloads: unknown[]) => [
      { id: 'opt-1', payload: payloads[0] },
    ]
  );
  mockReleaseCreation.mockResolvedValue(undefined);
  mockConsumeGuestBudget.mockResolvedValue(undefined);

  const tx = {
    $queryRaw: jest.fn(),
    anchor: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
    anchorCreationSession: { update: jest.fn() },
    user: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ totalAnchorsCreated: 0 }),
      update: jest.fn(),
    },
  };
  tx.anchor.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) =>
    savedAnchorRow({
      aiStyle: data.aiStyle,
      enhancementMetadata: data.enhancementMetadata,
      enhancedImageUrl: data.enhancedImageUrl,
    })
  );
  mockPrisma.$transaction.mockImplementation(async (cb: (t: typeof tx) => unknown) => cb(tx));
  (mockPrisma as any).__tx = tx;
});

// ── GET /api/web/me ──────────────────────────────────────────────────────────

describe('GET /api/web/me', () => {
  it('returns the RevenueCat app user id as the Postgres user id, never the Firebase uid', async () => {
    mockPrisma.anchor.findMany.mockResolvedValue([savedAnchorRow()]);

    const res = await request(buildApp()).get('/api/web/me');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.userId).toBe(PG_USER_ID);
    expect(res.body.data.revenueCatAppUserId).toBe(PG_USER_ID);
    expect(res.body.data.revenueCatAppUserId).not.toBe(FIREBASE_UID);
    expect(res.body.data.hasActivePro).toBe(true);
    expect(res.body.data.existingAnchors).toHaveLength(1);
    expect(res.body.data.existingAnchors[0]).toMatchObject({
      id: 'anchor-1',
      styleChoice: 'watercolor',
      enhancedImageUrl: 'https://cdn.example.com/a.png?signed=1',
    });
  });

  it('provisions a brand-new user on first sign-in and links settings', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockPrisma.user.findFirst.mockResolvedValue(null);
    const created = { ...DB_USER };
    const tx = {
      user: { create: jest.fn().mockResolvedValue(created) },
      userSettings: { upsert: jest.fn() },
    };
    mockPrisma.$transaction.mockImplementation(async (cb: (t: typeof tx) => unknown) => cb(tx));
    mockPrisma.anchor.findMany.mockResolvedValue([]);

    const res = await request(buildApp()).get('/api/web/me');

    expect(res.status).toBe(200);
    expect(tx.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        authUid: FIREBASE_UID,
        email: 'person@example.com',
        authProvider: 'google',
      }),
    });
    expect(tx.userSettings.upsert).toHaveBeenCalled();
    expect(res.body.data.existingAnchors).toEqual([]);
  });

  it('records first-touch acquisition source once and ignores junk tags', async () => {
    mockPrisma.anchor.findMany.mockResolvedValue([]);

    await request(buildApp()).get('/api/web/me?source=Journal-Morning-Pages');
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: PG_USER_ID, acquisitionSource: null },
      data: expect.objectContaining({ acquisitionSource: 'journal-morning-pages' }),
    });

    mockPrisma.user.updateMany.mockClear();
    await request(buildApp()).get('/api/web/me?source=%3Cscript%3E');
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('bypasses the entitlement cache with ?refresh=1', async () => {
    mockPrisma.anchor.findMany.mockResolvedValue([]);
    await request(buildApp()).get('/api/web/me?refresh=1');
    expect(mockResolveAccess).toHaveBeenCalledWith(DB_USER, expect.any(Date), {
      forceRefresh: true,
    });
  });

  it('rejects anonymous guests', async () => {
    setAuth({ ...AUTH_USER, signInProvider: 'anonymous' });
    const res = await request(buildApp()).get('/api/web/me');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('REGISTERED_ACCOUNT_REQUIRED');
  });

  it('requires authentication', async () => {
    setAuth(null);
    const res = await request(buildApp()).get('/api/web/me');
    expect(res.status).toBe(401);
  });

  it('refuses to adopt an existing email account without a verified email', async () => {
    setAuth({ ...AUTH_USER, emailVerified: false });
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockPrisma.user.findFirst.mockResolvedValue({ ...DB_USER, authUid: 'someone-else' });
    const res = await request(buildApp()).get('/api/web/me');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('EMAIL_VERIFICATION_REQUIRED');
  });
});

// ── POST /api/web/anchors/create ─────────────────────────────────────────────

describe('POST /api/web/anchors/create', () => {
  it('dresses one image, saves the Anchor, and returns the RevenueCat id + pro flag', async () => {
    const res = await request(buildApp()).post('/api/web/anchors/create').send(VALID_BODY);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.replayed).toBe(false);
    expect(res.body.data.revenueCatAppUserId).toBe(PG_USER_ID);
    expect(res.body.data.hasActivePro).toBe(true);
    expect(res.body.data.anchor).toMatchObject({
      id: 'anchor-1',
      baseSigilSvg: SVG,
      styleChoice: 'watercolor',
      enhancedImageUrl: 'https://bucket.r2.cloudflarestorage.com/a.png?signed=1',
    });

    // Exactly one paid image generation, and the ledger lease is always released.
    expect(mockEnhance).toHaveBeenCalledTimes(1);
    expect(mockEnhance).toHaveBeenCalledWith(
      expect.objectContaining({ numberOfVariations: 1, styleChoice: 'watercolor' })
    );
    expect(mockReleaseCreation).toHaveBeenCalledWith('sess-1', 'lease-token');

    const tx = (mockPrisma as any).__tx;
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: PG_USER_ID },
      data: { totalAnchorsCreated: { increment: 1 } },
    });
    expect(tx.anchorCreationSession.update).toHaveBeenCalledWith({
      where: { id: 'sess-1' },
      data: { savedAnchorId: 'anchor-1' },
    });
  });

  it('returns LIMIT_REACHED with the existing Anchor and spends nothing for a free user who already has one', async () => {
    mockResolveAccess.mockResolvedValue(FREE_ACCESS);
    mockHasSavedAnchorHistory.mockResolvedValue(true);
    mockPrisma.anchor.findFirst.mockResolvedValueOnce(savedAnchorRow());

    const res = await request(buildApp()).post('/api/web/anchors/create').send(VALID_BODY);

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('LIMIT_REACHED');
    expect(res.body.error.details).toMatchObject({
      revenueCatAppUserId: PG_USER_ID,
      hasActivePro: false,
      existingAnchor: { id: 'anchor-1' },
    });
    expect(mockReserveCreation).not.toHaveBeenCalled();
    expect(mockEnhance).not.toHaveBeenCalled();
  });

  it('maps the ledger free-lifetime lock to LIMIT_REACHED as well', async () => {
    mockResolveAccess.mockResolvedValue(FREE_ACCESS);
    const { AppError } = jest.requireActual('../../middleware/errorHandler');
    mockReserveCreation.mockRejectedValue(
      new AppError('Create more Anchors with Pro.', 403, 'CREATE_ANCHOR_FREE_LOCKED')
    );
    mockPrisma.anchor.findFirst.mockResolvedValue(null);

    const res = await request(buildApp()).post('/api/web/anchors/create').send(VALID_BODY);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('LIMIT_REACHED');
    expect(res.body.error.details.existingAnchor).toBeNull();
    expect(mockEnhance).not.toHaveBeenCalled();
  });

  it('lets a free user with no Anchor create their first one', async () => {
    mockResolveAccess.mockResolvedValue(FREE_ACCESS);
    mockClaimCreation.mockResolvedValue({
      session: { id: 'sess-1', options: [], quotaScope: 'free:lifetime' },
      token: 'lease-token',
    });

    const res = await request(buildApp()).post('/api/web/anchors/create').send(VALID_BODY);

    expect(res.status).toBe(201);
    expect(res.body.data.hasActivePro).toBe(false);
    expect(mockConsumeGuestBudget).toHaveBeenCalledTimes(1);
    expect(mockEnhance).toHaveBeenCalledTimes(1);
  });

  it('replays an already-saved Anchor on retry without any provider call', async () => {
    mockPrisma.anchor.findUnique.mockResolvedValue(savedAnchorRow());

    const res = await request(buildApp()).post('/api/web/anchors/create').send(VALID_BODY);

    expect(res.status).toBe(200);
    expect(res.body.data.replayed).toBe(true);
    expect(res.body.data.anchor.id).toBe('anchor-1');
    expect(mockReserveCreation).not.toHaveBeenCalled();
    expect(mockEnhance).not.toHaveBeenCalled();
  });

  it('reuses an already-generated option instead of paying for a second generation', async () => {
    mockPrisma.anchorCreationSession.findUniqueOrThrow.mockResolvedValue({
      id: 'sess-1',
      savedAnchorId: null,
      options: [
        {
          id: 'opt-1',
          payload: { imageUrl: 'https://bucket.r2.cloudflarestorage.com/prev.png' },
        },
      ],
    });

    const res = await request(buildApp()).post('/api/web/anchors/create').send(VALID_BODY);

    expect(res.status).toBe(201);
    expect(mockClaimCreation).not.toHaveBeenCalled();
    expect(mockEnhance).not.toHaveBeenCalled();
    expect((mockPrisma as any).__tx.anchor.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        enhancedImageUrl: 'https://bucket.r2.cloudflarestorage.com/prev.png',
      }),
    });
  });

  it('derives the same idempotency key for identical inputs and a different one for a new client key', async () => {
    await request(buildApp()).post('/api/web/anchors/create').send(VALID_BODY);
    await request(buildApp()).post('/api/web/anchors/create').send(VALID_BODY);
    await request(buildApp())
      .post('/api/web/anchors/create')
      .send({ ...VALID_BODY, idempotencyKey: 'client-key-12345' });

    const keys = mockReserveCreation.mock.calls.map(call => call[1] as string);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(keys[0]).toMatch(/^web:[0-9a-f]{48}$/);
  });

  it('fails the request, releases the lease, and saves nothing when structure is not preserved', async () => {
    mockEnhance.mockResolvedValue(dressedResult(false));

    const res = await request(buildApp()).post('/api/web/anchors/create').send(VALID_BODY);

    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('DRESSING_FAILED');
    expect(mockPersistCreationOptions).not.toHaveBeenCalled();
    expect(mockReleaseCreation).toHaveBeenCalledWith('sess-1', 'lease-token');
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('maps an upstream timeout to 504 GENERATION_TIMEOUT', async () => {
    mockEnhance.mockRejectedValue(Object.assign(new Error('x'), { code: 'UPSTREAM_TIMEOUT' }));
    const res = await request(buildApp()).post('/api/web/anchors/create').send(VALID_BODY);
    expect(res.status).toBe(504);
    expect(res.body.error.code).toBe('GENERATION_TIMEOUT');
    expect(mockReleaseCreation).toHaveBeenCalled();
  });

  describe('validation (rejected before any account or provider work)', () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['unknown style', { styleChoice: 'not_a_real_style' }],
      ['"original" (no dressing) style', { styleChoice: 'original' }],
      ['anchor2 style while the flag is off', { styleChoice: 'clay_v2' }],
      ['empty intention', { intentionText: '   ' }],
      ['intention over 500 chars', { intentionText: 'x'.repeat(501) }],
      ['no letters', { distilledLetters: [] }],
      ['non-svg geometry', { baseSigilSvg: 'just some text' }],
      ['script in svg', { baseSigilSvg: '<svg><script>alert(1)</script></svg>' }],
      ['external href in svg', { baseSigilSvg: '<svg><image href="https://evil.test/x.png"/></svg>' }],
      ['bad structureVariant', { structureVariant: 'huge' }],
      ['too-short idempotency key', { idempotencyKey: 'abc' }],
    ];

    it.each(cases)('rejects %s with 400 VALIDATION_ERROR', async (_label, override) => {
      const res = await request(buildApp())
        .post('/api/web/anchors/create')
        .send({ ...VALID_BODY, ...override });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
      expect(mockEnhance).not.toHaveBeenCalled();
    });
  });

  it('accepts Anchor 2.0 styles only when ENABLE_ANCHOR2_STYLES=true', async () => {
    process.env.ENABLE_ANCHOR2_STYLES = 'true';
    try {
      const res = await request(buildApp())
        .post('/api/web/anchors/create')
        .send({ ...VALID_BODY, styleChoice: 'clay_v2' });
      expect(res.status).toBe(201);
    } finally {
      delete process.env.ENABLE_ANCHOR2_STYLES;
    }
  });

  it('requires authentication and never reaches the provider', async () => {
    setAuth(null);
    const res = await request(buildApp()).post('/api/web/anchors/create').send(VALID_BODY);
    expect(res.status).toBe(401);
    expect(mockEnhance).not.toHaveBeenCalled();
  });

  it('rejects anonymous guests', async () => {
    setAuth({ ...AUTH_USER, signInProvider: 'anonymous' });
    const res = await request(buildApp()).post('/api/web/anchors/create').send(VALID_BODY);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('REGISTERED_ACCOUNT_REQUIRED');
    expect(mockEnhance).not.toHaveBeenCalled();
  });
});
