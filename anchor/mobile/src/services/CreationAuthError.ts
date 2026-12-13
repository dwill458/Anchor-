import { ErrorTrackingService } from '@/services/ErrorTrackingService';

export const AUTH_RECOVERY = 'Your choices are still here. Switch between Wi-Fi and mobile data, then retry. If it keeps happening, close and reopen Anchor.';

export class CreationAuthError extends Error {
  readonly failure = 'auth';
  constructor() {
    super('Firebase authentication failed during Anchor creation');
    this.name = 'CreationAuthError';
  }
}

// Only inspect errors from the identity step. Backend sync and generation have their own errors.
export function rethrowCreationAuthError(error: unknown): never {
  const message = error instanceof Error ? error.message : '';
  const code = (error as { code?: unknown } | null)?.code;
  const firebaseCode = typeof code === 'string' && /^auth\/[a-z-]+$/.test(code)
    ? code : message.match(/^\[(auth\/[a-z-]+)\]/)?.[1];
  if (!firebaseCode) throw error;

  const sanitized = new CreationAuthError();
  const html = /<!doctype html|<html[ >]/i.test(message);
  ErrorTrackingService.captureException(sanitized, {
    action: 'firebase_guest_auth',
    auth_code: ['auth/-', 'auth/network-request-failed', 'auth/too-many-requests',
      'auth/operation-not-allowed', 'auth/invalid-api-key', 'auth/app-not-authorized',
      'auth/internal-error'].includes(firebaseCode) ? firebaseCode : 'auth/other',
    response_format: html ? 'html' : 'unknown',
    http_status: html && /<title>Error 403\b/i.test(message) ? 403 : undefined,
    auth_operation: message.includes('/signupNewUser') ? 'anonymous_signup' : 'session',
  });
  throw sanitized;
}
