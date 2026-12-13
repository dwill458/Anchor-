import type { PostHog } from 'posthog-js';
import { readAttribution } from './attribution';
import { env } from './env';

export type WebEvent =
  | 'web_create_started'
  | 'geometry_generated'
  | 'style_selected'
  | 'auth_started'
  | 'auth_completed'
  | 'anchor_dressed'
  | 'paywall_viewed'
  | 'checkout_started'
  | 'checkout_completed'
  | 'handoff_viewed';

let client: PostHog | null = null;
let loading: Promise<PostHog | null> | null = null;

/** No-op unless NEXT_PUBLIC_POSTHOG_KEY is set. Loaded lazily to keep it off the critical path. */
function getClient(): Promise<PostHog | null> {
  if (!env.posthogKey || typeof window === 'undefined') return Promise.resolve(null);
  if (client) return Promise.resolve(client);
  loading ??= import('posthog-js').then(({ default: posthog }) => {
    posthog.init(env.posthogKey, {
      api_host: env.posthogHost,
      person_profiles: 'identified_only',
      capture_pageview: true,
      autocapture: false,
      persistence: 'localStorage+cookie',
    });
    const attribution = readAttribution();
    posthog.register({ platform: 'web_create', ...prefix(attribution) });
    client = posthog;
    return posthog;
  });
  return loading;
}

function prefix(attribution: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(attribution)) {
    if (v) out[k.startsWith('utm_') ? k : `attr_${k}`] = v;
  }
  return out;
}

export function track(event: WebEvent, properties: Record<string, unknown> = {}): void {
  void getClient().then((ph) => ph?.capture(event, { ...prefix(readAttribution()), ...properties }));
}

/** Ties web events to the same person the backend / mobile app knows. */
export function identify(distinctId: string): void {
  void getClient().then((ph) => ph?.identify(distinctId));
}

export function initAnalytics(): void {
  void getClient();
}
