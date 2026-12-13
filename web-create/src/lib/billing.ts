import type { Package, Purchases } from '@revenuecat/purchases-js';
import { env } from './env';
import { isMockMode, MOCK_PURCHASES, mockCheckout, mockOffer } from './mock';

let instance: Purchases | null = null;
let configuredFor: string | null = null;

/**
 * Configure RevenueCat Web Billing with the backend-issued app user id.
 * Never call with an anonymous id: purchases must land on the same customer the mobile app restores.
 */
export async function getPurchases(revenueCatAppUserId: string): Promise<Purchases> {
  if (isMockMode()) return MOCK_PURCHASES;
  if (!env.revenueCatWebKey) throw new Error('NEXT_PUBLIC_REVENUECAT_WEB_KEY is not set.');
  if (!revenueCatAppUserId || revenueCatAppUserId.startsWith('$RCAnonymousID')) {
    throw new Error('Refusing to configure RevenueCat without a backend app user id.');
  }
  const { Purchases } = await import('@revenuecat/purchases-js');
  if (instance && configuredFor === revenueCatAppUserId) return instance;
  if (instance) {
    await instance.changeUser(revenueCatAppUserId);
  } else {
    instance = Purchases.configure({ apiKey: env.revenueCatWebKey, appUserId: revenueCatAppUserId });
  }
  configuredFor = revenueCatAppUserId;
  return instance;
}

export interface OfferPackage {
  id: string;
  kind: 'annual' | 'monthly' | 'other';
  title: string;
  price: string;
  periodLabel: string;
  trialLabel: string | null;
  /** e.g. "$4.17/mo" for annual. */
  perMonth: string | null;
  rcPackage: Package;
}

function trialLabel(duration: string | null | undefined): string | null {
  if (!duration) return null;
  const m = /^P(\d+)([DWMY])$/.exec(duration);
  if (!m) return 'Free trial';
  const n = Number(m[1]);
  const unit = { D: 'day', W: 'week', M: 'month', Y: 'year' }[m[2] as 'D' | 'W' | 'M' | 'Y'];
  return `${n}-${unit} free trial`;
}

export async function loadOffer(purchases: Purchases): Promise<OfferPackage[]> {
  if (isMockMode()) return mockOffer();
  const offerings = await purchases.getOfferings();
  const offering =
    (env.revenueCatOfferingId && offerings.all[env.revenueCatOfferingId]) || offerings.current;
  if (!offering) return [];

  const order = (p: Package) =>
    p.packageType === '$rc_annual' ? 0 : p.packageType === '$rc_monthly' ? 1 : 2;

  return [...offering.availablePackages].sort((a, b) => order(a) - order(b)).map((p) => {
    const product = p.webBillingProduct;
    const kind = p.packageType === '$rc_annual' ? 'annual' : p.packageType === '$rc_monthly' ? 'monthly' : 'other';
    const amountMicros = product.currentPrice.amountMicros;
    const perMonth =
      kind === 'annual'
        ? new Intl.NumberFormat(undefined, { style: 'currency', currency: product.currentPrice.currency }).format(
            amountMicros / 1_000_000 / 12,
          )
        : null;
    return {
      id: p.identifier,
      kind,
      title: kind === 'annual' ? 'Annual' : kind === 'monthly' ? 'Monthly' : product.title,
      price: product.currentPrice.formattedPrice,
      periodLabel: kind === 'annual' ? '/ year' : kind === 'monthly' ? '/ month' : '',
      trialLabel: trialLabel(product.freeTrialPhase?.periodDuration),
      perMonth,
      rcPackage: p,
    };
  });
}

export type CheckoutOutcome = 'purchased' | 'cancelled';

export async function checkout(
  purchases: Purchases,
  pkg: OfferPackage,
  customerEmail?: string | null,
): Promise<CheckoutOutcome> {
  if (isMockMode()) return mockCheckout();
  try {
    await purchases.purchase({ rcPackage: pkg.rcPackage, customerEmail: customerEmail ?? undefined });
    return 'purchased';
  } catch (error) {
    const { ErrorCode, PurchasesError } = await import('@revenuecat/purchases-js');
    if (error instanceof PurchasesError && error.errorCode === ErrorCode.UserCancelledError) {
      return 'cancelled';
    }
    throw error;
  }
}
