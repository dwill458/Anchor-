'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { identify, initAnalytics, track } from '@/lib/analytics';
import { ApiError, createWebAnchor, refreshEntitlement, type CreateAnchorResponse } from '@/lib/api';
import { captureAttribution, readAttribution } from '@/lib/attribution';
import { clearDraft, loadDraft, makeDraft, saveDraft, type AnchorDraft } from '@/lib/draft';
import {
  completeEmailLink,
  consumeRedirectResult,
  friendlyAuthError,
  isReturningFromEmailLink,
  signOutUser,
  storedEmailForLink,
  watchAuth,
  type AuthMethod,
} from '@/lib/firebase';
import { buildGeometry, distill } from '@/lib/geometry';
import { isMockMode, mockCreateAnchor } from '@/lib/mock';
import { MockBadge } from './MockBadge';
import { DEFAULT_STYLE_ID } from '@/lib/styles';
import { AuthGate } from './steps/AuthGate';
import { ForgingView } from './steps/ForgingView';
import { Handoff } from './steps/Handoff';
import { IntentionStep } from './steps/IntentionStep';
import { RevealPaywall } from './steps/RevealPaywall';
import { StyleStep } from './steps/StyleStep';

type Stage = 'intention' | 'style' | 'auth' | 'forging' | 'reveal' | 'handoff';

/** Set when the user taps Forge; survives the OAuth / email-link round trip. */
const PENDING_FORGE_KEY = 'anchor_web_pending_forge';
const STARTED_KEY = 'anchor_web_started';

function storage(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

function forgeErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const wait = error.retryAfterSeconds ? ` in about ${Math.ceil(error.retryAfterSeconds / 60)} min` : ' in a moment';
    switch (error.code) {
      case 'UNAUTHORIZED':
      case 'TOKEN_EXPIRED':
      case 'INVALID_TOKEN':
        return 'Your sign-in expired. Please try again.';
      case 'REGISTERED_ACCOUNT_REQUIRED':
        return 'Please sign in with Google, Apple or email to save your Anchor.';
      case 'EMAIL_VERIFICATION_REQUIRED':
        return 'This email already has an Anchor account. Sign in the same way you do in the app.';
      case 'AI_RATE_LIMITED':
      case 'GUEST_CREATION_LIMIT':
        return `You’ve forged a lot today. Try again${wait}.`;
      case 'ANCHOR_CREATION_QUOTA_EXCEEDED':
        return 'You’ve reached today’s Anchor limit. Come back tomorrow.';
      case 'DRESSING_FAILED':
        return 'The finish didn’t hold your line cleanly. Try again, it’s free.';
      case 'VALIDATION_ERROR':
        return 'Something about this intention couldn’t be saved. Try editing it or choosing another style.';
      case 'WEB_CREATE_IN_PROGRESS':
      case 'CREATION_IN_PROGRESS':
      case 'GENERATION_BUSY':
      case 'GENERATION_TIMEOUT':
      case 'timeout':
        return 'Forging is taking longer than usual. Your draft is safe. Try again.';
      case 'network':
        return 'We couldn’t reach Anchor. Check your connection and try again.';
      case 'config':
        return 'The app isn’t connected to the Anchor API yet.';
    }
  }
  return 'Something went wrong while forging. Your draft is safe. Try again.';
}

export function CreatorFlow() {
  const [stage, setStage] = useState<Stage>('intention');
  const [intention, setIntention] = useState('');
  const [styleId, setStyleId] = useState(DEFAULT_STYLE_ID);
  const [user, setUser] = useState<User | null>(null);
  const [needsEmailForLink, setNeedsEmailForLink] = useState(false);
  const [result, setResult] = useState<CreateAnchorResponse | null>(null);
  const [forgeError, setForgeError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [purchased, setPurchased] = useState(false);

  const forging = useRef(false);
  /** Once an Anchor is saved, late auth callbacks (redirect, email link, auth listener) must not re-run the flow. */
  const forged = useRef(false);
  const authTracked = useRef(false);
  const memoryDraft = useRef<AnchorDraft | null>(null);

  const steps = useMemo(() => distill(intention), [intention]);
  const geometry = useMemo(() => buildGeometry(steps.distilled), [steps.distilled]);

  const forge = useCallback(async (u: User) => {
    if (forging.current || forged.current) return;
    const draft = loadDraft() ?? memoryDraft.current;
    if (!draft) {
      storage('local')?.removeItem(PENDING_FORGE_KEY);
      setStage('intention');
      return;
    }
    forging.current = true;
    setIntention(draft.intentionText);
    setStyleId(draft.styleId);
    setForgeError(null);
    setStage('forging');
    try {
      const response = isMockMode()
        ? await mockCreateAnchor(draft)
        : await createWebAnchor(() => u.getIdToken(), draft, readAttribution());
      // On LIMIT_REACHED nothing new was saved: keep the draft so the intention isn't lost.
      if (!response.limitReached) {
        clearDraft();
        memoryDraft.current = null;
      }
      storage('local')?.removeItem(PENDING_FORGE_KEY);
      forged.current = true;
      // Same distinct id the mobile app uses (backend user.id), so web and app events merge.
      identify(response.revenueCatAppUserId);
      setResult(response);
      track('anchor_dressed', {
        style_id: response.anchor?.styleId ?? draft.styleId,
        replayed: response.replayed,
        limit_reached: Boolean(response.limitReached),
        is_pro: Boolean(response.isPro),
        letter_count: draft.distilledLetters.length,
      });
      setStage(response.isPro ? 'handoff' : 'reveal');
    } catch (error) {
      setForgeError(forgeErrorMessage(error));
    } finally {
      forging.current = false;
    }
  }, []);

  const onAuthenticated = useCallback(
    (u: User, method: AuthMethod | 'redirect') => {
      setUser(u);
      if (!authTracked.current) {
        authTracked.current = true;
        track('auth_completed', { method, is_new_user: u.metadata.creationTime === u.metadata.lastSignInTime });
      }
      void forge(u);
    },
    [forge],
  );

  // Boot: attribution, analytics, draft restore, and the return leg of OAuth / email-link sign-in.
  useEffect(() => {
    captureAttribution();
    initAnalytics();
    const session = storage('session');
    if (!session?.getItem(STARTED_KEY)) {
      session?.setItem(STARTED_KEY, '1');
      track('web_create_started');
    }

    const draft = loadDraft();
    const pending = storage('local')?.getItem(PENDING_FORGE_KEY) === '1';
    // Restoring a localStorage draft must happen after hydration (the page is prerendered),
    // so these setState calls are a deliberate one-time sync from external storage.
    /* eslint-disable react-hooks/set-state-in-effect */
    if (draft) {
      memoryDraft.current = draft;
      setIntention(draft.intentionText);
      setStyleId(draft.styleId);
      setStage(pending ? 'auth' : 'style');
    }

    if (isReturningFromEmailLink()) {
      setStage('auth');
      const email = storedEmailForLink();
      if (email) {
        completeEmailLink(email)
          .then((u) => onAuthenticated(u, 'email_link'))
          .catch((e) => setAuthError(friendlyAuthError(e)));
      } else {
        setNeedsEmailForLink(true);
      }
    }
    /* eslint-enable react-hooks/set-state-in-effect */

    consumeRedirectResult()
      .then((u) => {
        if (u) onAuthenticated(u, 'redirect');
      })
      .catch((e) => {
        setAuthError(friendlyAuthError(e));
        if (draft) setStage('auth');
      });

    return watchAuth((u) => {
      setUser(u);
      // Already-signed-in visitor who tapped Forge before a reload: finish the job.
      if (u && storage('local')?.getItem(PENDING_FORGE_KEY) === '1' && (loadDraft() ?? memoryDraft.current)) {
        void forge(u);
      }
    });
  }, [forge, onAuthenticated]);

  function persist(nextStyle: string = styleId): AnchorDraft {
    const draft = makeDraft(intention, nextStyle);
    memoryDraft.current = draft;
    saveDraft(draft);
    return draft;
  }

  function goToStyle() {
    track('geometry_generated', { letter_count: steps.distilled.length, point_count: geometry.points.length });
    persist();
    setStage('style');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function selectStyle(id: string) {
    setStyleId(id);
    persist(id);
    track('style_selected', { style_id: id });
  }

  function onForgeClick() {
    persist();
    storage('local')?.setItem(PENDING_FORGE_KEY, '1');
    if (user) {
      void forge(user);
    } else {
      setStage('auth');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function backToStyle() {
    storage('local')?.removeItem(PENDING_FORGE_KEY);
    setNeedsEmailForLink(false);
    setAuthError(null);
    setForgeError(null);
    setStage('style');
  }

  const email = user?.email ?? null;
  const stepIndex = { intention: 0, style: 1, auth: 2, forging: 2, reveal: 3, handoff: 4 }[stage];

  return (
    <div className="flex min-h-svh flex-col">
      {/* Thin progress line instead of a header: each screen carries its own app-style title. */}
      <div className="fixed inset-x-0 top-0 z-40 h-[3px] bg-transparent" role="progressbar" aria-label="Progress" aria-valuemin={1} aria-valuemax={5} aria-valuenow={stepIndex + 1}>
        <div className="h-full bg-gold transition-[width] duration-700 ease-out" style={{ width: `${((stepIndex + 1) / 5) * 100}%` }} />
      </div>

      <main className="flex flex-1 flex-col">
        {stage === 'intention' && (
          <IntentionStep intention={intention} onChange={setIntention} steps={steps} geometry={geometry} onContinue={goToStyle} />
        )}

        {stage === 'style' && (
          <StyleStep
            intention={intention}
            geometry={geometry}
            styleId={styleId}
            onSelect={selectStyle}
            onBack={() => setStage('intention')}
            onForge={onForgeClick}
            signedInEmail={user ? (user.email ?? 'your account') : null}
            onSignOut={() => void signOutUser().then(() => setUser(null))}
          />
        )}

        {stage === 'auth' && (
          <div className="flex flex-1 flex-col bg-cream">
            <AuthGate geometry={geometry} styleId={styleId} needsEmailForLink={needsEmailForLink} onAuthenticated={onAuthenticated} onBack={backToStyle} />
            {authError && (
              <p role="alert" className="-mt-8 pb-10 text-center text-[13.5px] text-danger">
                {authError}
              </p>
            )}
          </div>
        )}

        {stage === 'forging' && (
          <ForgingView
            geometry={geometry}
            intention={intention}
            error={forgeError}
            onRetry={() => (user ? void forge(user) : setStage('auth'))}
            onBack={backToStyle}
          />
        )}

        {stage === 'reveal' && result && (
          <RevealPaywall
            result={result}
            geometry={geometry}
            email={email}
            onPurchased={() => {
              setPurchased(true);
              if (user && !isMockMode()) void user.getIdToken().then(refreshEntitlement);
              setStage('handoff');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onSoftExit={() => {
              setStage('handoff');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        {stage === 'handoff' && (
          <Handoff email={email} purchased={purchased || Boolean(result?.isPro)} imageUrl={result?.anchor?.imageUrl ?? null} />
        )}
      </main>

      <MockBadge />

      <footer className="bg-ink-deep px-6 py-7 text-center text-[12px] tracking-[0.06em] text-bone-3">
        <a href="https://anchorintentions.com/privacy-policy/" className="hover:text-bone">Privacy</a>
        <span className="mx-2">·</span>
        <a href="https://anchorintentions.com/terms/" className="hover:text-bone">Terms</a>
        <span className="mx-2">·</span>
        <a href="https://anchorintentions.com/support/" className="hover:text-bone">Support</a>
      </footer>
    </div>
  );
}
