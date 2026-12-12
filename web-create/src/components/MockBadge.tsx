'use client';

import { useSyncExternalStore } from 'react';
import { mockScenario, type MockScenario } from '@/lib/mock';

const noopSubscribe = () => () => undefined;

/** Full reload on purpose: resets in-memory flow state so each scenario starts clean. */
function reloadWith(mock: string) {
  window.location.assign(new URL(`/?mock=${mock}`, window.location.origin).toString());
}
const SCENARIOS: { id: MockScenario; label: string; param: string }[] = [
  { id: 'free', label: 'Free', param: '1' },
  { id: 'limit', label: 'Limit hit', param: 'limit' },
  { id: 'pro', label: 'Pro', param: 'pro' },
  { id: 'error', label: 'Error', param: 'error' },
];

/** Visible only in mock mode, so a mocked screen can never be mistaken for the real thing. */
export function MockBadge() {
  const scenario = useSyncExternalStore(noopSubscribe, mockScenario, () => null);
  if (!scenario) return null;

  function restart(param: string) {
    // Fresh run: drop the draft and pending-forge flag, keep attribution.
    window.localStorage.removeItem('anchor_web_draft_v1');
    window.localStorage.removeItem('anchor_web_pending_forge');
    reloadWith(param);
  }

  return (
    <div className="fixed top-16 right-3 z-50 flex max-w-[calc(100vw-24px)] flex-wrap items-center gap-1.5 rounded-full border border-gold/40 bg-ink/90 px-3 py-1.5 text-[11.5px] shadow-lg backdrop-blur">
      <span className="font-semibold tracking-[0.14em] text-gold uppercase">Mock</span>
      {SCENARIOS.map((s) => (
        <button
          key={s.id}
          type="button"
          onClick={() => restart(s.param)}
          className={`rounded-full px-2 py-0.5 ${s.id === scenario ? 'bg-gold text-ink' : 'text-bone-2 hover:text-bone'}`}
        >
          {s.label}
        </button>
      ))}
      <button type="button" onClick={() => reloadWith('off')} className="px-1.5 text-bone-3 hover:text-bone" aria-label="Exit mock mode">
        ✕
      </button>
    </div>
  );
}
