import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  isSignInWithEmailLink,
  OAuthProvider,
  onAuthStateChanged,
  sendSignInLinkToEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithEmailLink,
  signInWithPopup,
  signInWithRedirect,
  type Auth,
  type AuthProvider,
  type User,
} from 'firebase/auth';
import { env, isFirebaseConfigured } from './env';
import { detectPlatform } from './device';
import { isMockMode, mockSignIn } from './mock';

const EMAIL_FOR_LINK_KEY = 'anchor_web_email_for_link';

let app: FirebaseApp | null = null;
let auth: Auth | null = null;

export function getFirebaseAuth(): Auth {
  if (!isFirebaseConfigured) {
    throw new Error('Firebase is not configured. Set NEXT_PUBLIC_FIREBASE_* in .env.local.');
  }
  if (!auth) {
    app = getApps().length ? getApp() : initializeApp(env.firebase);
    auth = getAuth(app);
    void setPersistence(auth, browserLocalPersistence);
  }
  return auth;
}

export type AuthMethod = 'google' | 'apple' | 'email_password' | 'email_link';

function providerFor(method: 'google' | 'apple'): AuthProvider {
  if (method === 'google') {
    const p = new GoogleAuthProvider();
    p.setCustomParameters({ prompt: 'select_account' });
    return p;
  }
  const p = new OAuthProvider('apple.com');
  p.addScope('email');
  p.addScope('name');
  return p;
}

/**
 * Popup on desktop; full-page redirect on mobile browsers, where popups are unreliable.
 * The draft is already in localStorage, so a redirect loses nothing.
 * Returns the user for popups, or null when the page is navigating away.
 */
export async function signInWithProvider(method: 'google' | 'apple'): Promise<User | null> {
  if (isMockMode()) return mockSignIn();
  const a = getFirebaseAuth();
  const provider = providerFor(method);
  if (detectPlatform() !== 'desktop') {
    await signInWithRedirect(a, provider);
    return null;
  }
  try {
    const result = await signInWithPopup(a, provider);
    return result.user;
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      await signInWithRedirect(a, provider);
      return null;
    }
    throw error;
  }
}

export async function signInWithPassword(email: string, password: string, mode: 'sign_in' | 'sign_up'): Promise<User> {
  if (isMockMode()) return mockSignIn(email);
  const a = getFirebaseAuth();
  const result =
    mode === 'sign_up'
      ? await createUserWithEmailAndPassword(a, email, password)
      : await signInWithEmailAndPassword(a, email, password);
  return result.user;
}

export async function sendEmailLink(email: string): Promise<void> {
  const a = getFirebaseAuth();
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('auth', 'email_link');
  await sendSignInLinkToEmail(a, email, { url: url.toString(), handleCodeInApp: true });
  window.localStorage.setItem(EMAIL_FOR_LINK_KEY, email);
}

export function isReturningFromEmailLink(): boolean {
  if (!isFirebaseConfigured || typeof window === 'undefined' || isMockMode()) return false;
  return isSignInWithEmailLink(getFirebaseAuth(), window.location.href);
}

export function storedEmailForLink(): string | null {
  try {
    return window.localStorage.getItem(EMAIL_FOR_LINK_KEY);
  } catch {
    return null;
  }
}

export async function completeEmailLink(email: string): Promise<User> {
  const a = getFirebaseAuth();
  const result = await signInWithEmailLink(a, email, window.location.href);
  window.localStorage.removeItem(EMAIL_FOR_LINK_KEY);
  // Strip the one-time code from the address bar.
  window.history.replaceState(null, '', window.location.pathname);
  return result.user;
}

/** Resolves a pending Google/Apple redirect, if this load is the return leg. */
export async function consumeRedirectResult(): Promise<User | null> {
  if (!isFirebaseConfigured || isMockMode()) return null;
  const result = await getRedirectResult(getFirebaseAuth());
  return result?.user ?? null;
}

export async function signOutUser(): Promise<void> {
  if (!isFirebaseConfigured || isMockMode()) return;
  await getFirebaseAuth().signOut();
}

export function watchAuth(callback: (user: User | null) => void): () => void {
  if (!isFirebaseConfigured || isMockMode()) {
    callback(null);
    return () => undefined;
  }
  return onAuthStateChanged(getFirebaseAuth(), callback);
}

export function friendlyAuthError(error: unknown): string {
  const code = (error as { code?: string }).code ?? '';
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Sign-in was closed before it finished.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'That email and password don’t match.';
    case 'auth/email-already-in-use':
      return 'That email already has an account. Sign in instead.';
    case 'auth/weak-password':
      return 'Use at least 6 characters for your password.';
    case 'auth/invalid-email':
      return 'That email doesn’t look right.';
    case 'auth/account-exists-with-different-credential':
      return 'This email is linked to another sign-in method. Try that one.';
    case 'auth/invalid-action-code':
    case 'auth/expired-action-code':
      return 'That sign-in link has expired. Request a new one.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a moment and try again.';
    case 'auth/network-request-failed':
      return 'Network trouble. Check your connection and try again.';
    default:
      return 'Sign-in didn’t work. Please try again.';
  }
}
