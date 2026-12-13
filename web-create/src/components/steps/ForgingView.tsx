'use client';

import { useEffect, useState } from 'react';
import type { GeometryData } from '@/lib/geometry';
import { TopBar } from '../ui/Chrome';
import { FormationGrid } from '../ui/FormationGrid';

/** The app's "Forming your Anchor" steps. Timed to the usual dressing duration; the last step holds until the server answers. */
const STEPS = ['Geometry mapped', 'Rendering texture', 'Finishing emblem'];
const STEP_MS = [2500, 16000];
const TIPS = [
  'Returning to your Anchor for 30 seconds a day strengthens recall.',
  'Your line stays exactly as you drew it. Only its material changes.',
  'Keep it where you’ll see it: your Home screen is a good start.',
];

interface Props {
  geometry: GeometryData;
  intention: string;
  error?: string | null;
  onRetry?: () => void;
  onBack?: () => void;
}

export function ForgingView({ geometry, intention, error, onRetry, onBack }: Props) {
  const [step, setStep] = useState(0);
  const [tip, setTip] = useState(0);

  useEffect(() => {
    if (error) return;
    const timers = STEP_MS.map((ms, i) => window.setTimeout(() => setStep(i + 1), ms));
    const tipId = window.setInterval(() => setTip((t) => (t + 1) % TIPS.length), 7000);
    return () => {
      timers.forEach(window.clearTimeout);
      window.clearInterval(tipId);
    };
  }, [error]);

  const progress = ((step + 1) / STEPS.length) * 100;

  return (
    <section className="flex flex-1 flex-col bg-ink text-bone" aria-busy={!error}>
      <div className="mx-auto flex w-full max-w-[520px] flex-1 flex-col items-center px-6 pb-14 text-center sm:px-8">
        <TopBar title="Forming your Anchor" tone="ink" />

        <div className="mt-6 aspect-square w-full max-w-[340px]">
          <FormationGrid
            geometry={geometry}
            tone="ink"
            mode={error ? 'still' : 'forging'}
            showGrid={false}
            showLetters={false}
            strokeWidth={1.6}
            className="h-full w-full"
            label="Your Anchor is being formed"
          />
        </div>
        <p className="mt-4 max-w-[22em] font-serif text-[20px] leading-snug text-bone-2 italic">“{intention.trim()}”</p>

        {error ? (
          <div className="mt-10 grid w-full max-w-[360px] gap-3" role="alert">
            <p className="text-[14.5px] text-danger-soft">{error}</p>
            <button type="button" className="btn-paper" onClick={onRetry}>
              Try again
            </button>
            {onBack && (
              <button type="button" className="mt-1 text-[13.5px] text-bone-3 hover:text-bone" onClick={onBack}>
                Back to styles
              </button>
            )}
          </div>
        ) : (
          <div className="mt-10 w-full max-w-[340px] text-left">
            <div className="flex items-baseline justify-between">
              <span className="eyebrow text-gold-soft">
                {step + 1}/{STEPS.length}
              </span>
              <span key={step} className="anim-rise text-[15px] text-bone" aria-live="polite">
                {STEPS[step]}
              </span>
            </div>
            <div className="mt-3 h-[3px] overflow-hidden rounded-full bg-bone/10">
              <div className="h-full rounded-full bg-gold transition-[width] duration-[1600ms] ease-out" style={{ width: `${progress}%` }} />
            </div>
            <p key={tip} className="anim-rise mt-8 text-center text-[14px] leading-relaxed text-bone-3">
              {TIPS[tip]}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
