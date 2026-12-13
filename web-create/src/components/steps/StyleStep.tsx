'use client';

import type { GeometryData } from '@/lib/geometry';
import { getStyle, WEB_STYLES } from '@/lib/styles';
import { TopBar, TornEdge } from '../ui/Chrome';
import { Emblem, StyleSwatch } from '../ui/Visuals';

interface Props {
  intention: string;
  geometry: GeometryData;
  styleId: string;
  onSelect: (id: string) => void;
  onBack: () => void;
  onForge: () => void;
  signedInEmail?: string | null;
  onSignOut?: () => void;
}

export function StyleStep({ intention, geometry, styleId, onSelect, onBack, onForge, signedInEmail, onSignOut }: Props) {
  const style = getStyle(styleId);
  return (
    <div className="flex flex-1 flex-col">
      <section className="bg-cream">
        <div className="mx-auto max-w-[620px] px-6 sm:px-8">
          <TopBar title="Choose a style" tone="cream" onBack={onBack} />
          <div className="anim-rise flex flex-col items-center pt-2 pb-10 text-center sm:pt-10 sm:pb-20">
            <Emblem key={style.id} geometry={geometry} style={style} className="anim-reveal h-24 w-24 shadow-[0_18px_40px_-22px_rgb(40_30_20/0.45)] sm:h-32 sm:w-32 md:h-28 md:w-28" />
            <p className="mt-5 max-w-[15em] font-serif text-[clamp(24px,6.4vw,38px)] sm:mt-8 leading-[1.18] text-mark-ink">{intention.trim()}</p>
          </div>
        </div>
      </section>

      <section className="relative flex flex-1 flex-col bg-ink text-bone">
        <TornEdge />
        <div className="mx-auto flex w-full max-w-[620px] flex-1 flex-col items-center px-6 pt-7 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-8 sm:pt-12 sm:pb-14">
          <h1 className="font-serif text-[24px] text-bone sm:text-[26px]">Choose a style.</h1>

          <div role="radiogroup" aria-label="Anchor style" className="mt-5 grid w-full grid-cols-3 gap-x-3 gap-y-3 sm:mt-7 sm:grid-cols-6 sm:gap-y-5">
            {WEB_STYLES.map((s) => {
              const selected = s.id === styleId;
              return (
                <button key={s.id} type="button" role="radio" aria-checked={selected} onClick={() => onSelect(s.id)} className="group flex flex-col items-center text-center">
                  <span
                    className={`block aspect-square w-full sm:aspect-[10/13] overflow-hidden rounded-[14px] border-2 transition duration-300 ${
                      selected ? 'border-gold shadow-[0_14px_30px_-14px_rgb(223_194_138/0.6)]' : 'border-transparent opacity-80 group-hover:opacity-100'
                    }`}
                  >
                    <StyleSwatch style={s} />
                  </span>
                  <span className={`mt-2 text-[13px] leading-tight ${selected ? 'text-bone' : 'text-bone-3'}`}>{s.name}</span>
                </button>
              );
            })}
          </div>

          <p className="mt-4 text-center text-[13px] text-bone-3 sm:mt-6">{style.blurb}. Your line stays exactly as drawn; the style is its material.</p>

          <button type="button" className="btn-paper mt-6 w-full sm:mt-8 sm:w-auto" onClick={onForge}>
            Forge &amp; Save My Anchor <span aria-hidden>→</span>
          </button>

          {signedInEmail && onSignOut && (
            <p className="mt-5 text-[12.5px] text-bone-3">
              Saving as {signedInEmail} ·{' '}
              <button type="button" className="underline-offset-2 hover:text-bone hover:underline" onClick={onSignOut}>
                Not you?
              </button>
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
