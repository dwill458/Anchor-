export type DevicePlatform = 'ios' | 'android' | 'desktop';

export function detectPlatform(userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): DevicePlatform {
  const ua = userAgent.toLowerCase();
  if (/android/.test(ua)) return 'android';
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  // iPadOS 13+ reports as Macintosh; touch points give it away.
  if (
    /macintosh/.test(ua) &&
    typeof navigator !== 'undefined' &&
    navigator.maxTouchPoints > 1
  ) {
    return 'ios';
  }
  return 'desktop';
}
