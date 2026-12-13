import axios from 'axios';

const mockStore = new Map<string, string>();
jest.mock('../../lib/redis', () => ({
  redisClient: {
    isReady: true,
    sendCommand: jest.fn(async (args: string[]) => {
      const [command, key, value] = args;
      if (command === 'SET') mockStore.set(key, value);
      if (command === 'DEL') mockStore.delete(key);
      if (command === 'GET') return mockStore.get(key) ?? null;
      return 'OK';
    }),
  },
}));

import { clearRevenueCatAccessCache, getRevenueCatAccess } from '../RevenueCatEntitlementService';

const activeResponse = {
  data: {
    subscriber: {
      entitlements: {
        pro: { expires_date: '2026-08-31T00:00:00.000Z', product_identifier: 'anchor_pro_monthly' },
      },
    },
  },
};

describe('RevenueCatEntitlementService persisted fallback', () => {
  const originalApiKey = process.env.REVENUECAT_API_KEY;
  const originalRedisUrl = process.env.REDIS_URL;

  beforeEach(() => {
    mockStore.clear();
    clearRevenueCatAccessCache();
    process.env.REVENUECAT_API_KEY = 'test-server-key';
    process.env.REDIS_URL = 'redis://test';
    jest.restoreAllMocks();
  });

  afterAll(() => {
    if (originalApiKey === undefined) delete process.env.REVENUECAT_API_KEY;
    else process.env.REVENUECAT_API_KEY = originalApiKey;
    if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalRedisUrl;
  });

  it('keeps a verified Pro user entitled through an outage after a restart empties memory', async () => {
    jest.spyOn(axios, 'get')
      .mockResolvedValueOnce(activeResponse)
      .mockRejectedValueOnce(new Error('timeout'));

    await getRevenueCatAccess('paying-user', new Date('2026-08-29T12:00:00.000Z'));
    await new Promise((resolve) => setImmediate(resolve));
    clearRevenueCatAccessCache(); // simulate a restart or deploy

    await expect(
      getRevenueCatAccess('paying-user', new Date('2026-08-29T13:00:00.000Z'))
    ).resolves.toMatchObject({ isActive: true, isStale: true });
  });

  it('does not fail open once the persisted grace has passed', async () => {
    jest.spyOn(axios, 'get')
      .mockResolvedValueOnce(activeResponse)
      .mockRejectedValueOnce(new Error('timeout'));

    await getRevenueCatAccess('paying-user', new Date('2026-08-29T12:00:00.000Z'));
    await new Promise((resolve) => setImmediate(resolve));
    clearRevenueCatAccessCache();

    await expect(
      getRevenueCatAccess('paying-user', new Date('2026-09-01T12:00:00.000Z'))
    ).resolves.toBeNull();
  });

  it('forgets persisted access once RevenueCat reports the entitlement inactive', async () => {
    jest.spyOn(axios, 'get')
      .mockResolvedValueOnce(activeResponse)
      .mockResolvedValueOnce({ data: { subscriber: { entitlements: {} } } })
      .mockRejectedValueOnce(new Error('timeout'));

    await getRevenueCatAccess('lapsed-user', new Date('2026-08-29T12:00:00.000Z'));
    await getRevenueCatAccess('lapsed-user', new Date('2026-08-29T12:05:00.000Z'), { forceRefresh: true });
    await new Promise((resolve) => setImmediate(resolve));
    clearRevenueCatAccessCache();

    await expect(
      getRevenueCatAccess('lapsed-user', new Date('2026-08-29T12:10:00.000Z'))
    ).resolves.toBeNull();
  });
});
