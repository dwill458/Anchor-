/**
 * Public runtime config. NEXT_PUBLIC_* values are inlined at build time, so each must be
 * referenced literally (no dynamic process.env[key] lookups).
 */
export const env = {
  apiUrl: (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/+$/, ''),
  firebase: {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? '',
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? '',
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? '',
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? '',
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? '',
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ?? '',
  },
  auth: {
    google: process.env.NEXT_PUBLIC_AUTH_GOOGLE !== 'false',
    apple: process.env.NEXT_PUBLIC_AUTH_APPLE !== 'false',
    emailPassword: process.env.NEXT_PUBLIC_AUTH_EMAIL_PASSWORD !== 'false',
    emailLink: process.env.NEXT_PUBLIC_AUTH_EMAIL_LINK !== 'false',
  },
  revenueCatWebKey: process.env.NEXT_PUBLIC_REVENUECAT_WEB_KEY ?? '',
  revenueCatOfferingId: process.env.NEXT_PUBLIC_REVENUECAT_OFFERING_ID ?? '',
  posthogKey: process.env.NEXT_PUBLIC_POSTHOG_KEY ?? '',
  posthogHost: process.env.NEXT_PUBLIC_POSTHOG_HOST ?? 'https://us.i.posthog.com',
  features: {
    /** Future "Order a Framed Print" slot. Off until POD is wired. */
    printOrders: process.env.NEXT_PUBLIC_FEATURE_PRINT_ORDERS === 'true',
  },
  stores: {
    ios:
      process.env.NEXT_PUBLIC_APP_STORE_URL ??
      'https://apps.apple.com/us/app/anchor-visual-goal-setting/id6767420385',
    android:
      process.env.NEXT_PUBLIC_PLAY_STORE_URL ??
      'https://play.google.com/store/apps/details?id=com.anchorintentions.app',
  },
} as const;

export const isFirebaseConfigured = Boolean(env.firebase.apiKey && env.firebase.authDomain);
