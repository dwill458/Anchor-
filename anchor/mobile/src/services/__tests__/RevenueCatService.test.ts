import RevenueCatService from '../RevenueCatService';
import { useSubscriptionStore } from '@/stores/subscriptionStore';

jest.mock('@/config', () => ({
  REVENUECAT_API_KEY: 'test_api_key',
  REVENUECAT_ANNUAL_PACKAGE_ID: '$rc_annual',
  REVENUECAT_DEFAULT_PACKAGE_ID: 'test_package',
  REVENUECAT_ENTITLEMENT_ID: 'pro',
  REVENUECAT_MONTHLY_PACKAGE_ID: '$rc_monthly',
  REVENUECAT_WEEKLY_PACKAGE_ID: '$rc_weekly',
}));

jest.mock('@/utils/logger', () => ({
  logger: {
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

jest.mock('@/stores/subscriptionStore', () => ({
  isLocalTrialActive: (trialStartDate: string | null) => {
    if (!trialStartDate) return false;
    return Date.now() - new Date(trialStartDate).getTime() < 7 * 86_400_000;
  },
  useSubscriptionStore: {
    getState: jest.fn(),
  },
}));

const mockPurchases = {
  configure: jest.fn(),
  logIn: jest.fn(),
  logOut: jest.fn(),
  getCustomerInfo: jest.fn(),
  getOfferings: jest.fn(),
  purchasePackage: jest.fn(),
  restorePurchases: jest.fn(),
  addCustomerInfoUpdateListener: jest.fn(),
};

jest.mock('react-native-purchases', () => {
  return {
    __esModule: true,
    default: mockPurchases,
  };
});

describe('RevenueCatService', () => {
  const mockSetRcTier = jest.fn();
  const mockSetTrialState = jest.fn();
  const mockSetSubscriptionStatus = jest.fn();
  const mockSetRcSynced = jest.fn();
  const mockSetEntitlementReady = jest.fn();
  let mockSubscriptionState: Record<string, unknown>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSubscriptionState = {
      setRcTier: mockSetRcTier,
      setTrialState: mockSetTrialState,
      setSubscriptionStatus: mockSetSubscriptionStatus,
      setRcSynced: mockSetRcSynced,
      setEntitlementReady: mockSetEntitlementReady,
      subscriptionStatus: 'expired',
      trialStartDate: null,
      // Fields read by getCurrentStatus() (fallback path on caught errors)
      isInTrial: false,
      isSubscribed: false,
      hasActiveEntitlement: false,
      daysRemaining: null,
      trialExpired: false,
    };
    (useSubscriptionStore.getState as jest.Mock).mockImplementation(() => mockSubscriptionState);
  });

  const activeCustomerInfo = {
    entitlements: {
      active: {
        pro: {
          isActive: true,
          periodType: 'normal',
          expirationDate: new Date(Date.now() + 86400000).toISOString(),
        },
      },
    },
  };

  it('configures purchases module', () => {
    RevenueCatService.configure('test_user_id');
    expect(mockPurchases.configure).toHaveBeenCalledWith({
      apiKey: 'test_api_key',
      appUserID: 'test_user_id',
    });
  });

  it('configures billing before requesting prices on a fresh guest paywall', async () => {
    let freshService!: typeof RevenueCatService;
    jest.isolateModules(() => { freshService = require('../RevenueCatService').default; });
    mockPurchases.getOfferings.mockResolvedValueOnce({ current: { identifier: 'default', availablePackages: [] } });
    await freshService.getOfferingDisplayMetadata();
    expect(mockPurchases.configure).toHaveBeenCalledWith({ apiKey: 'test_api_key' });
    expect(mockPurchases.configure.mock.invocationCallOrder[0]).toBeLessThan(mockPurchases.getOfferings.mock.invocationCallOrder[0]);
  });

  it('logs in and returns trial status snapshot', async () => {
    mockPurchases.logIn.mockResolvedValueOnce({ customerInfo: activeCustomerInfo });
    const status = await RevenueCatService.logIn('user_123');

    expect(mockPurchases.logIn).toHaveBeenCalledWith('user_123');
    expect(status.hasActiveEntitlement).toBe(true);
    expect(status.isSubscribed).toBe(true);
    expect(status.isInTrial).toBe(false);
    expect(mockSetRcTier).toHaveBeenCalledWith('pro');
  });

  it('refreshes trial status and applies state', async () => {
    mockPurchases.getCustomerInfo.mockResolvedValueOnce(activeCustomerInfo);
    const status = await RevenueCatService.refreshTrialStatus();

    expect(mockPurchases.getCustomerInfo).toHaveBeenCalled();
    expect(status.hasActiveEntitlement).toBe(true);
    expect(mockSetRcTier).toHaveBeenCalledWith('pro');
  });

  it('does not grant access when the canonical Pro entitlement is not active', async () => {
    mockPurchases.getCustomerInfo.mockResolvedValueOnce({
      entitlements: {
        active: {},
        all: {},
      },
      activeSubscriptions: ['anchor_annual'],
      allPurchasedProductIdentifiers: ['anchor_annual'],
    });

    const status = await RevenueCatService.refreshTrialStatus();

    expect(status.hasActiveEntitlement).toBe(false);
    expect(status.isSubscribed).toBe(false);
    expect(status.isInTrial).toBe(false);
    expect(mockSetRcTier).toHaveBeenCalledWith('free');
    expect(mockSetSubscriptionStatus).toHaveBeenCalledWith('expired');
  });

  it('recognizes uppercase RevenueCat trial period values', async () => {
    mockPurchases.getCustomerInfo.mockResolvedValueOnce({
      entitlements: {
        active: {
          pro: {
            isActive: true,
            periodType: 'TRIAL',
            expirationDate: new Date(Date.now() + 86400000).toISOString(),
          },
        },
      },
    });

    const status = await RevenueCatService.refreshTrialStatus();

    expect(status.hasActiveEntitlement).toBe(true);
    expect(status.isInTrial).toBe(true);
    expect(status.isSubscribed).toBe(false);
    expect(mockSetSubscriptionStatus).toHaveBeenCalledWith('trial');
  });

  it('does not restore the retired local account trial when RevenueCat has no entitlement', async () => {
    mockSubscriptionState.subscriptionStatus = 'trial';
    mockSubscriptionState.trialStartDate = new Date().toISOString();
    mockPurchases.getCustomerInfo.mockResolvedValueOnce({});

    const status = await RevenueCatService.refreshTrialStatus();

    expect(status.hasActiveEntitlement).toBe(false);
    expect(mockSetSubscriptionStatus).toHaveBeenCalledWith('expired');
  });

  it('purchases package by identifier successfully', async () => {
    const pkg = { identifier: 'test_product' };
    mockPurchases.getOfferings.mockResolvedValueOnce({
      current: { availablePackages: [pkg] },
    });
    mockPurchases.purchasePackage.mockResolvedValueOnce({ customerInfo: activeCustomerInfo });

    const result = await RevenueCatService.purchasePackageByIdentifier('test_product');

    expect(mockPurchases.purchasePackage).toHaveBeenCalledWith(pkg);
    expect(result.dismissed).toBe(false);
    expect(result.status.hasActiveEntitlement).toBe(true);
  });

  it('applies the completed store entitlement immediately even when server sync is deferred', async () => {
    const pkg = { identifier: 'test_product' };
    mockPurchases.getOfferings.mockResolvedValueOnce({
      current: { availablePackages: [pkg] },
    });
    mockPurchases.purchasePackage.mockResolvedValueOnce({ customerInfo: activeCustomerInfo });

    const result = await RevenueCatService.purchasePackageByIdentifier('test_product', {
      syncStatus: false,
    });

    expect(result.status.hasActiveEntitlement).toBe(true);
    expect(mockSetRcTier).toHaveBeenCalledWith('pro');
    expect(mockSetTrialState).toHaveBeenCalled();
    expect(mockSetSubscriptionStatus).toHaveBeenCalledWith('active');
  });

  it('handles user cancellation during purchase', async () => {
    const pkg = { identifier: 'test_product' };
    mockPurchases.getOfferings.mockResolvedValueOnce({
      current: { availablePackages: [pkg] },
    });
    mockPurchases.purchasePackage.mockRejectedValueOnce({ userCancelled: true });
    mockPurchases.getCustomerInfo.mockResolvedValueOnce({}); // For refreshTrialStatus

    const result = await RevenueCatService.purchasePackageByIdentifier('test_product');

    expect(result.dismissed).toBe(true);
    expect(result.status.hasActiveEntitlement).toBe(false);
  });

  it('treats the RevenueCat cancel code as a dismissal', async () => {
    const pkg = { identifier: 'test_product' };
    mockPurchases.getOfferings.mockResolvedValueOnce({
      current: { availablePackages: [pkg] },
    });
    mockPurchases.purchasePackage.mockRejectedValueOnce({ code: '1', message: 'Purchase was cancelled.' });
    mockPurchases.getCustomerInfo.mockResolvedValueOnce({});

    const result = await RevenueCatService.purchasePackageByIdentifier('test_product');

    expect(result.dismissed).toBe(true);
  });

  it('surfaces a store failure whose message mentions cancel instead of treating it as a dismissal', async () => {
    const pkg = { identifier: 'test_product' };
    mockPurchases.getOfferings.mockResolvedValueOnce({
      current: { availablePackages: [pkg] },
    });
    mockPurchases.purchasePackage.mockRejectedValueOnce({
      code: '2',
      message: 'The store cancelled the request because of a network error',
    });

    await expect(RevenueCatService.purchasePackageByIdentifier('test_product')).rejects.toBeTruthy();
  });

  it('logs out of RevenueCat and resets entitlements after a signed-in user signs out', async () => {
    mockPurchases.logIn.mockResolvedValueOnce({ customerInfo: activeCustomerInfo, created: false });
    await RevenueCatService.logIn('user-signing-out');
    mockSetRcTier.mockClear();
    mockPurchases.logOut.mockResolvedValueOnce({});

    await RevenueCatService.logOut();

    expect(mockPurchases.logOut).toHaveBeenCalledTimes(1);
    expect(mockSetRcTier).toHaveBeenCalledWith('free');

    mockPurchases.logOut.mockClear();
    await RevenueCatService.logOut();
    expect(mockPurchases.logOut).not.toHaveBeenCalled();
  });

  it('restores purchases', async () => {
    mockPurchases.restorePurchases.mockResolvedValueOnce(activeCustomerInfo);
    const status = await RevenueCatService.restorePurchases();

    expect(mockPurchases.restorePurchases).toHaveBeenCalled();
    expect(status.hasActiveEntitlement).toBe(true);
    expect(status.isSubscribed).toBe(true);
  });

  it('returns monthly, annual, and weekly display metadata from current offerings', async () => {
    mockPurchases.getOfferings.mockResolvedValueOnce({
      current: {
        availablePackages: [
          {
            identifier: '$rc_monthly',
            product: {
              identifier: 'anchor_monthly',
              price: 7.99,
              priceString: '$7.99',
              pricePerMonth: 7.99,
              pricePerMonthString: '$7.99',
              pricePerYear: 95.88,
              pricePerYearString: '$95.88',
              currencyCode: 'USD',
            },
          },
          {
            identifier: '$rc_annual',
            product: {
              identifier: 'anchor_annual',
              price: 59.99,
              priceString: '$59.99',
              pricePerMonth: 5,
              pricePerMonthString: '$5.00',
              pricePerYear: 59.99,
              pricePerYearString: '$59.99',
              currencyCode: 'USD',
            },
          },
          {
            identifier: '$rc_weekly',
            product: {
              identifier: 'anchor_pro_weekly',
              price: 1.99,
              priceString: '$1.99',
              currencyCode: 'USD',
            },
          },
        ],
      },
    });

    const metadata = await RevenueCatService.getOfferingDisplayMetadata();

    expect(metadata.monthly).toEqual({
      planId: 'monthly',
      packageId: '$rc_monthly',
      price: 7.99,
      priceString: '$7.99',
      pricePerMonth: 7.99,
      pricePerMonthString: '$7.99',
      pricePerYear: 95.88,
      pricePerYearString: '$95.88',
      currencyCode: 'USD',
    });
    expect(metadata.annual).toMatchObject({
      planId: 'annual',
      packageId: '$rc_annual',
      price: 59.99,
      priceString: '$59.99',
      pricePerMonthString: '$5.00',
      currencyCode: 'USD',
    });
    expect(metadata.weekly).toMatchObject({
      planId: 'weekly',
      packageId: '$rc_weekly',
      price: 1.99,
      priceString: '$1.99',
      currencyCode: 'USD',
    });
  });

  it('returns empty display metadata when offerings are missing', async () => {
    mockPurchases.getOfferings.mockResolvedValueOnce({
      current: null,
    });

    await expect(RevenueCatService.getOfferingDisplayMetadata()).resolves.toEqual({});
  });

  it('throws an error if no current offering is found', async () => {
    mockPurchases.getOfferings.mockResolvedValueOnce({
      current: null,
    });

    await expect(
      RevenueCatService.purchasePackageByIdentifier('test_product')
    ).rejects.toThrow('[RevenueCat] No active offerings found.');
  });

  it('falls back to an offering from offerings.all when current is empty', async () => {
    const pkg = { identifier: '$rc_monthly' };
    mockPurchases.getOfferings.mockResolvedValueOnce({
      current: null,
      all: {
        current_offering: { availablePackages: [pkg] },
      },
    });
    mockPurchases.purchasePackage.mockResolvedValueOnce({ customerInfo: activeCustomerInfo });

    const result = await RevenueCatService.purchasePackageByIdentifier('$rc_monthly');

    expect(mockPurchases.purchasePackage).toHaveBeenCalledWith(pkg);
    expect(result.status.hasActiveEntitlement).toBe(true);
  });

  it('uses offerings.all for display metadata when current is empty', async () => {
    mockPurchases.getOfferings.mockResolvedValueOnce({
      current: null,
      all: {
        current_offering: {
          availablePackages: [
            {
              identifier: '$rc_monthly',
              product: {
                price: 7.99,
                priceString: '$7.99',
                pricePerMonth: 7.99,
                pricePerMonthString: '$7.99',
                pricePerYear: 95.88,
                pricePerYearString: '$95.88',
                currencyCode: 'USD',
              },
            },
            {
              identifier: '$rc_annual',
              product: {
                price: 59.99,
                priceString: '$59.99',
                pricePerMonth: 5,
                pricePerMonthString: '$5.00',
                pricePerYear: 59.99,
                pricePerYearString: '$59.99',
                currencyCode: 'USD',
              },
            },
          ],
        },
      },
    });

    const metadata = await RevenueCatService.getOfferingDisplayMetadata();

    expect(metadata.monthly?.priceString).toBe('$7.99');
    expect(metadata.annual?.priceString).toBe('$59.99');
  });

  it('does not substitute another package when the selected package is missing', async () => {
    const unrelatedPackage = { identifier: '$rc_annual' };
    mockPurchases.getOfferings.mockResolvedValueOnce({
      current: { availablePackages: [unrelatedPackage] },
    });

    await expect(
      RevenueCatService.purchasePackageByIdentifier('test_product')
    ).rejects.toThrow('[RevenueCat] Package "test_product" was not found in the current offering.');
    expect(mockPurchases.purchasePackage).not.toHaveBeenCalled();
  });

  it('detects Android 7-day free trial eligibility from defaultOption.freePhase (P1W) and introPrice', async () => {
    const { Platform } = require('react-native');
    const originalOS = Platform.OS;
    Platform.OS = 'android';
    try {
      mockPurchases.getOfferings.mockResolvedValueOnce({
        current: {
          identifier: 'default',
          availablePackages: [
            {
              identifier: '$rc_annual',
              product: {
                identifier: 'anchor_pro_annual:annual-base',
                price: 59.99,
                priceString: '$59.99',
                currencyCode: 'USD',
                defaultOption: {
                  freePhase: {
                    price: { amountMicros: 0, formatted: 'Free' },
                    billingPeriod: { iso8601: 'P1W', unit: 'WEEK', value: 1 },
                  },
                },
              },
            },
            {
              identifier: '$rc_monthly',
              product: {
                identifier: 'anchor_pro_monthly:monthly-base',
                price: 7.99,
                priceString: '$7.99',
                currencyCode: 'USD',
                introPrice: {
                  price: 0,
                  priceString: 'Free',
                  period: 'P7D',
                  periodUnit: 'DAY',
                  periodNumberOfUnits: 7,
                },
              },
            },
          ],
        },
      });

      const metadata = await RevenueCatService.getOfferingDisplayMetadata();

      expect(metadata.annual?.trialEligible).toBe(true);
      expect(metadata.monthly?.trialEligible).toBe(true);
    } finally {
      Platform.OS = originalOS;
    }
  });

  it('only marks an iOS plan trial-eligible when its intro offer is a free 7-day trial', async () => {
    const { Platform } = require('react-native');
    const originalOS = Platform.OS;
    Platform.OS = 'ios';
    const eligibility = jest.fn().mockResolvedValue({
      anchor_pro_annual: { status: 2 },
      anchor_pro_monthly: { status: 2 },
    });
    (mockPurchases as Record<string, unknown>).checkTrialOrIntroductoryPriceEligibility = eligibility;
    try {
      mockPurchases.getOfferings.mockResolvedValueOnce({
        current: {
          identifier: 'default',
          availablePackages: [
            {
              identifier: '$rc_annual',
              product: {
                identifier: 'anchor_pro_annual',
                price: 59.99,
                priceString: '$59.99',
                introPrice: { price: 0, priceString: 'Free', period: 'P1W', periodUnit: 'WEEK', periodNumberOfUnits: 1 },
              },
            },
            {
              identifier: '$rc_monthly',
              product: {
                identifier: 'anchor_pro_monthly',
                price: 7.99,
                priceString: '$7.99',
                // A paid intro price is eligible but is not a free trial.
                introPrice: { price: 0.99, priceString: '$0.99', period: 'P1M', periodUnit: 'MONTH', periodNumberOfUnits: 1 },
              },
            },
          ],
        },
      });

      const metadata = await RevenueCatService.getOfferingDisplayMetadata();

      expect(metadata.annual?.trialEligible).toBe(true);
      expect(metadata.monthly?.trialEligible).toBe(false);
    } finally {
      Platform.OS = originalOS;
      delete (mockPurchases as Record<string, unknown>).checkTrialOrIntroductoryPriceEligibility;
    }
  });
});
