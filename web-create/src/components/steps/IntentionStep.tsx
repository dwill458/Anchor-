'use client';

import { useEffect, useState } from 'react';
import { distillMarks, MIN_LETTERS, type DistillationSteps, type GeometryData } from '@/lib/geometry';
import { BrandMark, TopBar, TornEdge } from '../ui/Chrome';
import { FormationGrid } from '../ui/FormationGrid';

const MAX_LENGTH = 100;
const STARTERS = [
  'I stay focused on what matters most',
  'I give my family my time, not just my work',
  'I am building a life I’m excited to wake up to',
];

interface Props {
  intention: string;
  onChange: (value: string) => void;
  steps: DistillationSteps;
  geometry: GeometryData;
  onContinue: () => void;
}

export function IntentionStep({ intention, onChange, steps, geometry, onContinue }: Props) {
  const ready = steps.distilled.length >= MIN_LETTERS;
  // On phones the writing and the mark are two pages, like the app. On desktop they sit side by side.
  const [pane, setPane] = useState<'write' | 'mark'>('write');

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pane]);

  // Let the phone's back gesture return from the mark page to the writing page.
  useEffect(() => {
    if (pane !== 'mark') return;
    history.pushState({ anchorPane: 'mark' }, '');
    const onPop = () => setPane('write');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [pane]);

  const showMark = () => {
    if (!ready) return;
    if (window.matchMedia('(min-width: 768px)').matches) onContinue();
    else setPane('mark');
  };
  const backToWrite = () => {
    if (history.state?.anchorPane === 'mark') history.back();
    else setPane('write');
  };
  const continueFromMark = () => {
    // Drop the pushed entry so the browser's back button doesn't land on a stale pane.
    if (history.state?.anchorPane === 'mark') history.replaceState(null, '');
    onContinue();
  };

  return (
    <div className="flex flex-1 flex-col md:grid md:grid-cols-2">
      {/* Cream: the app's "Every Anchor starts here." */}
      <section className={`flex-1 flex-col bg-cream text-text md:flex ${pane === 'write' ? 'flex' : 'hidden'}`}>
        <div className="mx-auto flex w-full max-w-[520px] flex-1 flex-col px-6 pb-8 sm:px-8 md:pb-16">
          <header className="pt-6 pb-8 md:pb-14">
            <BrandMark tone="cream" />
          </header>

          <form
            className="anim-rise flex flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              showMark();
            }}
          >
            <p className="eyebrow text-bronze">Intention</p>
            <h1 className="mt-4 font-serif text-[clamp(36px,9vw,46px)] leading-[1.08] font-normal tracking-[-0.012em] text-mark-ink">
              Every Anchor starts{' '}
              <span className="relative inline-block">
                here.
                <svg aria-hidden viewBox="0 0 120 12" className="absolute -bottom-2 left-0 h-[10px] w-full text-bronze" preserveAspectRatio="none">
                  <path d="M2 8 C 30 2, 70 2, 118 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                </svg>
              </span>
            </h1>
            <p className="mt-5 text-[16px] leading-relaxed text-text-2">Write one clear intention, or tap a starting point below.</p>

            <div className="mt-9 flex items-baseline justify-between">
              <label htmlFor="intention" className="eyebrow text-text-2">
                Your intention
              </label>
              <span className="text-[13px] text-text-2 tabular-nums" aria-live="polite">
                {intention.length}/{MAX_LENGTH}
              </span>
            </div>
            <textarea
              id="intention"
              value={intention}
              onChange={(e) => onChange(e.target.value.slice(0, MAX_LENGTH))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  showMark();
                }
              }}
              rows={2}
              maxLength={MAX_LENGTH}
              placeholder="I am becoming who I’m meant to be"
              autoComplete="off"
              spellCheck
              className="mt-3 w-full resize-none border-0 border-b border-bronze/40 bg-transparent pb-4 font-serif text-[30px] leading-[1.22] text-mark-ink outline-none placeholder:text-text-2/45 focus:border-bronze focus-visible:rounded-none focus-visible:outline-none"
            />
            <p className="mt-5 font-serif text-[19px] text-mark-ink">Write it as if it’s already true.</p>

            <p className="eyebrow mt-8 text-text-2">Or start with one</p>
            <div className="mt-3 flex flex-col items-start gap-2.5">
              {STARTERS.map((s) => (
                <button key={s} type="button" className="chip" aria-pressed={intention === s} onClick={() => onChange(s)}>
                  {s}
                </button>
              ))}
            </div>

            <p className="eyebrow mt-9 text-text-2">
              Short <span className="mx-1.5">·</span> Present <span className="mx-1.5">·</span> Felt
            </p>
            <p className="mt-2 text-[15px] text-text-2">Three rules for a stronger intention.</p>

            <div className="sticky bottom-0 -mx-6 mt-auto bg-gradient-to-t from-cream from-70% to-cream/0 px-6 pt-8 pb-[max(1rem,env(safe-area-inset-bottom))] sm:-mx-8 sm:px-8 md:static md:mx-0 md:mt-9 md:bg-none md:p-0">
              <button type="submit" className="btn-ink w-full" disabled={!ready}>
                <span className="md:hidden">See my mark</span>
                <span className="hidden md:inline">Continue</span> <span aria-hidden>→</span>
              </button>
              {!ready && intention.trim().length > 0 && (
                <p className="mt-2 text-center text-[13px] text-text-2 md:hidden">Add a few more words to form your mark.</p>
              )}
            </div>
          </form>
        </div>
      </section>

      {/* Ink: the app's "Your personal mark", drawn live. */}
      <section className={`relative flex-1 flex-col bg-ink text-bone md:flex ${pane === 'mark' ? 'flex anim-rise md:animate-none' : 'hidden'}`}>
        <TornEdge orientation="vertical" className="hidden md:block" />
        <div className="px-6 sm:px-8 md:hidden">
          <TopBar title="Your personal mark" tone="ink" onBack={backToWrite} />
        </div>
        <div className="mx-auto flex w-full max-w-[520px] flex-1 flex-col items-center px-6 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-center sm:px-8 md:justify-center md:pt-16 md:pb-12">
          <p className="eyebrow hidden text-bone-2 md:block">Your personal mark</p>

          <Distilled intention={intention} distilled={steps.distilled} />

          <div className="mt-4 aspect-square w-full max-w-[min(420px,44dvh)] md:mt-6 md:max-w-[420px]">
            <FormationGrid geometry={geometry} tone="ink" mode="live" className="h-full w-full" />
          </div>

          <p className="mt-4 font-serif text-[22px] text-bone md:mt-6">
            {steps.distilled.length ? 'Your words become coordinates.' : 'Your mark appears here.'}
          </p>
          <p className="mt-2 mb-8 max-w-[22rem] text-[14.5px] leading-relaxed text-bone-2 md:mb-0">
            Vowels and repeated letters fall away. Each remaining letter plots the next point on your path.
          </p>

          <button type="button" className="btn-gold mt-auto w-full md:hidden" disabled={!ready} onClick={continueFromMark}>
            Choose a style <span aria-hidden>→</span>
          </button>
        </div>
      </section>
    </div>
  );
}

function Distilled({ intention, distilled }: { intention: string; distilled: string[] }) {
  const marks = distillMarks(intention);
  return (
    <div className="mt-4 min-h-[72px] md:mt-6 md:min-h-[92px]" aria-live="polite">
      {marks.length > 0 && (
        <p className="mx-auto max-w-[24rem] font-mono text-[12px] leading-relaxed tracking-[0.28em] break-all" aria-hidden>
          {marks.map((m, i) => (
            <span key={i} className={m.kept ? 'text-bone-2' : 'text-bone/20 line-through decoration-bone/20'}>
              {m.ch}
            </span>
          ))}
        </p>
      )}
      <p className="sr-only">Distilled letters: {distilled.join(' ') || 'none yet'}</p>
      <p className="mt-4 mr-[-0.42em] text-[26px] leading-snug font-medium tracking-[0.42em] text-bone" aria-hidden>
        {distilled.length ? distilled.join('') : <span className="text-bone/25">· · ·</span>}
      </p>
    </div>
  );
}
