'use client';

import { useState } from 'react';
import type { User } from 'firebase/auth';
import { track } from '@/lib/analytics';
import { env, isFirebaseConfigured } from '@/lib/env';
import {
  completeEmailLink,
  friendlyAuthError,
  sendEmailLink,
  signInWithPassword,
  signInWithProvider,
  type AuthMethod,
} from '@/lib/firebase';
import type { GeometryData } from '@/lib/geometry';
import { isMockMode, mockSignIn } from '@/lib/mock';
import { getStyle } from '@/lib/styles';
import { TopBar } from '../ui/Chrome';
import { Emblem } from '../ui/Visuals';

interface Props {
  geometry: GeometryData;
  styleId: string;
  /** Set when the page was opened from an email sign-in link on a device that lost the email. */
  needsEmailForLink?: boolean;
  onAuthenticated: (user: User, method: AuthMethod) => void;
  onBack: () => void;
}

type EmailMode = 'password' | 'link';

export function AuthGate({ geometry, styleId, needsEmailForLink, onAuthenticated, onBack }: Props) {
  const [busy, setBusy] = useState<AuthMethod | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordMode, setPasswordMode] = useState<'sign_in' | 'sign_up'>('sign_up');
  const [emailMode, setEmailMode] = useState<EmailMode>(env.auth.emailPassword ? 'password' : 'link');
  const [linkSent, setLinkSent] = useState(false);

  async function run(method: AuthMethod, fn: () => Promise<User | null>) {
    setError(null);
    setBusy(method);
    track('auth_started', { method });
    try {
      const user = await fn();
      if (user) onAuthenticated(user, method);
      // null → redirect in progress, or link sent; keep the busy state for redirects.
      if (!user && method === 'email_link') setBusy(null);
    } catch (e) {
      setError(friendlyAuthError(e));
      setBusy(null);
    }
  }

  if (!isFirebaseConfigured && !isMockMode()) {
    return (
      <Shell geometry={geometry} styleId={styleId} onBack={onBack}>
        <p className="text-[14px] text-danger">
          Sign-in isn’t configured. Add the NEXT_PUBLIC_FIREBASE_* values to <code>.env.local</code>.
        </p>
      </Shell>
    );
  }

  if (needsEmailForLink) {
    return (
      <Shell geometry={geometry} styleId={styleId} onBack={onBack} title="Confirm your email" body="For your security, enter the email this sign-in link was sent to.">
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run('email_link', () => completeEmailLink(email.trim()));
          }}
        >
          <input className="field" type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn-ink" disabled={busy !== null}>{busy ? 'Signing in…' : 'Continue'}</button>
          {error && <ErrorText>{error}</ErrorText>}
        </form>
      </Shell>
    );
  }

  return (
    <Shell geometry={geometry} styleId={styleId} onBack={onBack}>
      <div className="grid gap-3">
        {env.auth.google && (
          <button type="button" className="btn-outline w-full" disabled={busy !== null} onClick={() => void run('google', () => signInWithProvider('google'))}>
            <GoogleGlyph /> {busy === 'google' ? 'Opening Google…' : 'Continue with Google'}
          </button>
        )}
        {env.auth.apple && (
          <button type="button" className="btn-outline w-full" disabled={busy !== null} onClick={() => void run('apple', () => signInWithProvider('apple'))}>
            <AppleGlyph /> {busy === 'apple' ? 'Opening Apple…' : 'Continue with Apple'}
          </button>
        )}
      </div>

      {(env.auth.emailPassword || env.auth.emailLink) && (
        <>
          <div className="my-6 flex items-center gap-4 text-[11px] tracking-[0.24em] text-text-2 uppercase">
            <span className="h-px flex-1 bg-line" /> or email <span className="h-px flex-1 bg-line" />
          </div>

          {linkSent ? (
            <div className="rounded-2xl border border-line bg-paper p-5 text-[14px] leading-relaxed text-text-2">
              <p className="font-serif text-[19px] text-mark-ink">Check your inbox.</p>
              <p className="mt-2">
                We sent a sign-in link to <span className="text-text">{email}</span>. Open it on this device and your Anchor
                will be forged right away.
              </p>
              <button type="button" className="mt-3 text-[13px] text-bronze underline-offset-4 hover:underline" onClick={() => setLinkSent(false)}>
                Use a different email
              </button>
            </div>
          ) : (
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = email.trim();
                if (emailMode === 'link' && isMockMode()) {
                  // No inbox in mock mode: treat the link as already opened.
                  void run('email_link', () => mockSignIn(trimmed));
                } else if (emailMode === 'link') {
                  void run('email_link', async () => {
                    await sendEmailLink(trimmed);
                    setLinkSent(true);
                    return null;
                  });
                } else {
                  void run('email_password', () => signInWithPassword(trimmed, password, passwordMode));
                }
              }}
            >
              <label className="sr-only" htmlFor="auth-email">Email</label>
              <input id="auth-email" className="field" type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              {emailMode === 'password' && (
                <>
                  <label className="sr-only" htmlFor="auth-password">Password</label>
                  <input
                    id="auth-password"
                    className="field"
                    type="password"
                    required
                    minLength={6}
                    autoComplete={passwordMode === 'sign_up' ? 'new-password' : 'current-password'}
                    placeholder={passwordMode === 'sign_up' ? 'Create a password' : 'Password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </>
              )}
              <button className="btn-ink w-full" disabled={busy !== null}>
                {busy === 'email_password' || busy === 'email_link'
                  ? 'One moment…'
                  : emailMode === 'link'
                    ? 'Email me a sign-in link'
                    : passwordMode === 'sign_up'
                      ? 'Create account & forge'
                      : 'Sign in & forge'}
              </button>

              <div className="flex flex-wrap justify-between gap-2 text-[13px] text-text-2">
                {emailMode === 'password' ? (
                  <button type="button" className="hover:text-text" onClick={() => setPasswordMode(passwordMode === 'sign_up' ? 'sign_in' : 'sign_up')}>
                    {passwordMode === 'sign_up' ? 'Have an account? Sign in' : 'New here? Create an account'}
                  </button>
                ) : (
                  <span />
                )}
                {env.auth.emailLink && env.auth.emailPassword && (
                  <button type="button" className="hover:text-text" onClick={() => setEmailMode(emailMode === 'password' ? 'link' : 'password')}>
                    {emailMode === 'password' ? 'Use a sign-in link instead' : 'Use a password instead'}
                  </button>
                )}
              </div>
            </form>
          )}
        </>
      )}

      {error && <ErrorText>{error}</ErrorText>}
    </Shell>
  );
}

function Shell({
  geometry,
  styleId,
  onBack,
  title = 'Save your Anchor.',
  body = 'Create a free account so your Anchor is kept safe and waiting for you in the app.',
  children,
}: {
  geometry: GeometryData;
  styleId: string;
  onBack: () => void;
  title?: string;
  body?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-1 flex-col bg-cream text-text">
      <div className="mx-auto w-full max-w-[460px] px-6 pb-14 sm:px-8">
        <TopBar title="Keep your Anchor" tone="cream" onBack={onBack} />
        <div className="anim-rise flex flex-col items-center pt-8 text-center">
          <Emblem geometry={geometry} style={getStyle(styleId)} className="h-32 w-32 shadow-[0_18px_40px_-22px_rgb(40_30_20/0.45)]" />
          <h1 className="mt-8 font-serif text-[34px] leading-tight text-mark-ink">{title}</h1>
          <span className="mt-4 block h-px w-10 bg-gold" aria-hidden />
          <p className="mx-auto mt-4 mb-8 max-w-[26em] text-[15.5px] leading-relaxed text-text-2">{body}</p>
        </div>
        {children}
        <p className="mt-8 text-center text-[12.5px] leading-relaxed text-text-2">
          By continuing you agree to our{' '}
          <a className="underline underline-offset-2" href="https://anchorintentions.com/terms/" target="_blank" rel="noreferrer">Terms</a> and{' '}
          <a className="underline underline-offset-2" href="https://anchorintentions.com/privacy-policy/" target="_blank" rel="noreferrer">Privacy Policy</a>.
        </p>
      </div>
    </section>
  );
}

function ErrorText({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="mt-4 text-center text-[13.5px] text-danger">
      {children}
    </p>
  );
}

function GoogleGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

function AppleGlyph() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M16.37 12.6c-.02-2.2 1.8-3.26 1.88-3.31-1.03-1.5-2.62-1.7-3.18-1.73-1.35-.14-2.64.8-3.33.8-.69 0-1.74-.78-2.87-.76-1.47.02-2.83.86-3.59 2.18-1.54 2.66-.39 6.6 1.1 8.76.73 1.06 1.6 2.24 2.73 2.2 1.1-.04 1.51-.71 2.84-.71 1.32 0 1.7.71 2.86.69 1.18-.02 1.93-1.07 2.65-2.13.84-1.22 1.18-2.41 1.2-2.47-.03-.01-2.3-.88-2.29-3.52zM14.2 6.13c.6-.73 1.01-1.75.9-2.76-.87.04-1.92.58-2.54 1.31-.56.65-1.05 1.69-.92 2.68.97.08 1.96-.49 2.56-1.23z" />
    </svg>
  );
}
