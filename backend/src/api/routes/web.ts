/**
 * Anchor App - Web creator routes (create.anchorintentions.com)
 *
 *   GET  /api/web/me               session bootstrap
 *   POST /api/web/anchors/create   create + dress one Anchor
 *
 * Both require a Firebase ID token. The web app creates Anchors only (no Vision, no Chart).
 */

import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { AuthRequest, authMiddleware } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import {
  createAiRateLimiter,
  createConcurrencyGuard,
  globalAiCeilingLimiter,
} from '../middleware/aiRateLimit';
import {
  WEB_INTENTION_MAX_LENGTH,
  WEB_STRUCTURE_VARIANTS,
  WEB_SVG_MAX_LENGTH,
  createWebAnchor,
  getWebSession,
  getWebStyleIds,
  isSafeSvg,
  type WebIdentity,
} from '../../services/WebCreatorService';
import type { GenerationStyleId } from '../../types';

const router = Router();

// Per-user ceilings on the expensive endpoint. Redis-backed when REDIS_URL is set
// (shared across instances), in-memory otherwise, same as every other AI limiter.
const webCreateBurstLimiter = createAiRateLimiter({
  feature: 'anchor',
  windowMs: 10 * 60 * 1000,
  prodLimit: 5,
  devLimit: 60,
  keyPrefix: 'rl:web:anchor-create:',
  message: 'You are creating Anchors too quickly. Please wait a few minutes and try again.',
});

const webCreateDailyLimiter = createAiRateLimiter({
  feature: 'anchor',
  windowMs: 24 * 60 * 60 * 1000,
  prodLimit: 20,
  devLimit: 200,
  keyPrefix: 'rl:web:anchor-create-daily:',
  message: 'Daily Anchor creation limit reached. Please try again tomorrow.',
});

// One in-flight generation per user on this instance. The creation ledger lease
// enforces the same thing across instances.
const webCreateConcurrencyGuard = createConcurrencyGuard(
  'anchor',
  'WEB_CREATE_IN_PROGRESS',
  'Your Anchor is already being created. Please wait for it to finish.',
  req => {
    const uid = (req as AuthRequest).user?.uid;
    return uid ? `web-create:${uid}` : null;
  }
);

const CreateWebAnchorSchema = z.object({
  intentionText: z
    .string()
    .trim()
    .min(1, 'intentionText is required')
    .max(WEB_INTENTION_MAX_LENGTH),
  distilledLetters: z.array(z.string().trim().min(1).max(16)).min(1).max(64),
  // The existing Anchor schema stores the deterministic geometry as an SVG string.
  baseSigilSvg: z
    .string()
    .min(1)
    .max(WEB_SVG_MAX_LENGTH)
    .refine(value => /<svg[\s>]/i.test(value), { message: 'baseSigilSvg must be an SVG document' })
    .refine(isSafeSvg, {
      message: 'SVG contains disallowed content (scripts, event handlers, or external URLs)',
    }),
  styleChoice: z.string().refine(value => getWebStyleIds().includes(value), {
    message: 'Unknown styleChoice',
  }),
  structureVariant: z.enum(WEB_STRUCTURE_VARIANTS).optional(),
  category: z.string().trim().min(1).max(100).optional(),
  idempotencyKey: z.string().trim().min(8).max(200).optional(),
  // Free-form attribution slug; validated leniently in the service so a bad tag never blocks creation.
  source: z.unknown().optional(),
});

function identityOf(req: AuthRequest): WebIdentity {
  if (!req.user?.uid) throw new AppError('User not authenticated', 401, 'UNAUTHORIZED');
  return {
    uid: req.user.uid,
    email: req.user.email,
    emailVerified: req.user.emailVerified,
    signInProvider: req.user.signInProvider,
  };
}

router.use(authMiddleware);

/**
 * GET /api/web/me
 * Optional query: ?refresh=1 bypasses the 60s entitlement cache (call after a web purchase);
 *                 ?source=<slug> records first-touch acquisition attribution.
 */
router.get('/me', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const session = await getWebSession(identityOf(req), {
      forceRefresh: req.query.refresh === '1' || req.query.refresh === 'true',
      source: typeof req.query.source === 'string' ? req.query.source : undefined,
    });
    res.json({ success: true, data: session });
  } catch (error) {
    next(error);
  }
});

/** POST /api/web/anchors/create */
router.post(
  '/anchors/create',
  globalAiCeilingLimiter,
  webCreateDailyLimiter,
  webCreateBurstLimiter,
  webCreateConcurrencyGuard,
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = CreateWebAnchorSchema.safeParse(req.body);
      if (!parsed.success) {
        const message = parsed.error.errors
          .map(e => `${e.path.join('.')}: ${e.message}`)
          .join(', ');
        throw new AppError(`Validation error: ${message}`, 400, 'VALIDATION_ERROR');
      }
      const headerKey = req.get('Idempotency-Key')?.trim();
      const { source, styleChoice, ...rest } = parsed.data;

      const result = await createWebAnchor({
        identity: identityOf(req),
        input: {
          ...rest,
          styleChoice: styleChoice as GenerationStyleId,
          idempotencyKey:
            rest.idempotencyKey ?? (headerKey && headerKey.length >= 8 ? headerKey : undefined),
          source: typeof source === 'string' ? source : undefined,
        },
        ip: req.ip ?? '',
        baseUrl: `${req.protocol}://${req.get('host')}`,
      });

      res.status(result.replayed ? 200 : 201).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

export default router;
