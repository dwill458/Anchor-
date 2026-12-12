/**
 * Per-user rate limiting on POST /api/web/anchors/create, using the real limiters
 * (in-memory store under NODE_ENV=test; Redis-backed whenever REDIS_URL is set).
 */

import express from 'express';
import request from 'supertest';
import { errorHandler } from '../../middleware/errorHandler';

jest.mock('../../middleware/auth');
jest.mock('../../../lib/prisma', () => ({ prisma: {} }));
jest.mock('../../../lib/redis', () => ({ redisClient: {} }));
jest.mock('../../../services/WebCreatorService', () => ({
  ...jest.requireActual('../../../services/WebCreatorService'),
  createWebAnchor: jest.fn().mockResolvedValue({
    anchor: { id: 'a' },
    revenueCatAppUserId: 'u',
    hasActivePro: true,
    replayed: false,
  }),
}));

import { authMiddleware } from '../../middleware/auth';
import webRouter from '../web';

const SVG = '<svg viewBox="0 0 10 10"><path d="M0 0L10 10"/></svg>';
const BODY = {
  intentionText: 'Calm focus',
  distilledLetters: ['C', 'F'],
  baseSigilSvg: SVG,
  styleChoice: 'watercolor',
};

function appFor(uid: string) {
  (authMiddleware as jest.Mock).mockImplementation(async (req: any, _res: any, next: any) => {
    req.user = { uid, email: `${uid}@example.com`, emailVerified: true, signInProvider: 'password' };
    next();
  });
  const app = express();
  app.use(express.json());
  app.use('/api/web', webRouter);
  app.use(errorHandler);
  return app;
}

describe('POST /api/web/anchors/create rate limiting', () => {
  it('limits each user to 5 creates per 10 minutes and answers 429 AI_RATE_LIMITED with Retry-After', async () => {
    const app = appFor('rate-user-a');
    for (let i = 0; i < 5; i++) {
      const ok = await request(app).post('/api/web/anchors/create').send(BODY);
      expect(ok.status).toBe(201);
    }
    const blocked = await request(app).post('/api/web/anchors/create').send(BODY);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('AI_RATE_LIMITED');
    expect(blocked.headers['retry-after']).toBeDefined();
  });

  it('keys the limit per user, so one user cannot exhaust another', async () => {
    const blocked = await request(appFor('rate-user-a')).post('/api/web/anchors/create').send(BODY);
    expect(blocked.status).toBe(429);

    const other = await request(appFor('rate-user-b')).post('/api/web/anchors/create').send(BODY);
    expect(other.status).toBe(201);
  });
});
