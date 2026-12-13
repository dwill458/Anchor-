'use client';

import { useEffect, useRef, useState } from 'react';
import type { Purchases } from '@revenuecat/purchases-js';
import { track } from '@/lib/analytics';
import type { CreateAnchorResponse } from '@/lib/api';
import { checkout, getPurchases, loadOffer, type OfferPackage } from '@/lib/billing';
import { env } from '@/lib/env';
import { isMockMode } from '@/lib/mock';
import type { GeometryData } from '@/lib/geometry';
import { getStyle } from '@/lib/styles';
import { PrintOrderSlot } from '../PrintOrderSlot';
import { NotchDivider } from '../ui/Chrome';
import { Emblem } from '../ui/Visuals';

interface Props {
  result: CreateAnchorResponse;
  geometry: GeometryData;
  email: string | null;
  onPurchased: () => void;
  onSoftExit: () => void;
}

type OfferState =
  | { status: 'loading' }
  | { status: 'ready'; purchases: Purchases; packages: OfferPackage[] }
  | { status: 'unavailable'; reason: string };

export function RevealPaywall({ result, geometry, email, onPurchased, onSoftExit }: Props) {
  const { anchor, limitReached } = result;
  const style = getStyle(anchor?.styleId);
  const [offer, setOffer] = useState<OfferState>(() =>
    env.revenueCatWebKey || isMockMode() ? { status: 'loading' } : { status: 'unavailable', reason: 'Web checkout isn’t configured yet.' },
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [checkingOut, setCheckingOut] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const viewed = useRef(false);

  useEffect(() => {
    if (!viewed.current) {
      viewed.current = true;
      track('paywall_viewed', { limit_reached: Boolean(limitReached), style_id: anchor?.styleId ?? null });
    }
  }, [limitReached, anchor?.styleId]);

  useEffect(() => {
    let cancelled = false;
    if (!env.revenueCatWebKey && !isMockMode()) return;
    getPurchases(result.revenueCatAppUserId)
      .then(async (purchases) => {
        const packages = await loadOffer(purchases);
        if (cancelled) return;
        if (packages.length === 0) {
          setOffer({ status: 'unavailable', reason: 'No plans are available right now.' });
          return;
        }
        setOffer({ status: 'ready', purchases, packages });
        setSelected(packages[0].id);
      })
      .catch(() => {
        if (!cancelled) setOffer({ status: 'unavailable', reason: 'Plans couldn’t load. You can subscribe in the app.' });
      });
    return () => {
      cancelled = true;
    };
  }, [result.revenueCatAppUserId]);

  async function startCheckout() {
    if (offer.status !== 'ready') return;
    const pkg = offer.packages.find((p) => p.id === selected);
    if (!pkg) return;
    setCheckoutError(null);
    setCheckingOut(true);
    track('checkout_started', { package: pkg.id, kind: pkg.kind, has_trial: Boolean(pkg.trialLabel) });
    try {
      const outcome = await checkout(offer.purchases, pkg, email);
      if (outcome === 'purchased') {
        track('checkout_completed', { package: pkg.id, kind: pkg.kind });
        onPurchased();
      }
    } catch {
      setCheckoutError('Checkout didn’t complete. You haven’t been charged. Please try again.');
    } finally {
      setCheckingOut(false);
    }
  }

  const chosen = offer.status === 'ready' ? offer.packages.find((p) => p.id === selected) : undefined;

  return (
    <div className="flex flex-1 flex-col">
      {/* Cream: the app's "Your Anchor is sealed." */}
      <section className="bg-cream text-text">
        <div className="mx-auto flex max-w-[560px] flex-col items-center px-6 pt-10 pb-12 text-center sm:px-8">
          {limitReached && (
            <p className="anim-rise mb-8 rounded-2xl border border-line bg-paper px-5 py-4 text-[14px] leading-relaxed text-text-2">
              {anchor ? 'You’ve already forged your free Anchor. Here it is.' : 'You’ve already used your free Anchor.'} Pro unlocks unlimited Anchors.
            </p>
          )}

          <figure className="anim-reveal w-full max-w-[300px]">
            <div className="relative aspect-square overflow-hidden rounded-full shadow-[0_30px_60px_-30px_rgb(40_30_20/0.5)] ring-1 ring-mark-ink/10">
              {anchor?.imageUrl ? (
                // Remote dressed image from R2; next/image would need a remotePatterns entry per bucket.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={anchor.imageUrl} alt={`Your Anchor for “${anchor.intentionText}” in ${style.name}`} className="h-full w-full object-cover" />
              ) : (
                <Emblem geometry={geometry} style={style} className="h-full w-full" />
              )}
            </div>
            <figcaption className="eyebrow mt-4 text-text-2">{style.name}</figcaption>
          </figure>

          <h1 className="mt-7 font-serif text-[clamp(32px,8vw,40px)] leading-tight text-mark-ink">
            {limitReached ? 'Your Anchor.' : 'Your Anchor is sealed.'}
          </h1>
          {anchor && <p className="mt-3 max-w-[22em] font-serif text-[19px] leading-snug text-text-2 italic">“{anchor.intentionText}”</p>}
          <span className="mt-6 block h-px w-10 bg-gold" aria-hidden />
        </div>
      </section>

      <NotchDivider />

      {/* Ink: the paywall. */}
      <section className="flex flex-1 flex-col bg-ink text-bone">
        <div className="anim-rise mx-auto w-full max-w-[480px] px-6 pt-6 pb-14 sm:px-8" style={{ animationDelay: '0.5s' }}>
          <p className="eyebrow text-center text-gold-soft">Anchor Pro</p>
          <h2 className="mt-3 text-center font-serif text-[30px] leading-tight">Carry it every day.</h2>
          <ul className="mx-auto mt-6 grid max-w-[22rem] gap-3 text-[15px] text-bone-2">
            {['Unlimited Anchors in every style', 'Guided daily practice and focus sessions', 'Your Anchor on your Home screen, always'].map((line) => (
              <li key={line} className="flex gap-3">
                <span className="mt-[8px] h-1.5 w-1.5 shrink-0 rotate-45 bg-gold" aria-hidden />
                {line}
              </li>
            ))}
          </ul>

          <div className="mt-8">
            {offer.status === 'loading' && (
              <div className="grid gap-3" aria-busy>
                {[0, 1].map((i) => (
                  <div key={i} className="h-[72px] animate-pulse rounded-2xl bg-bone/5" />
                ))}
              </div>
            )}

            {offer.status === 'ready' && (
              <div role="radiogroup" aria-label="Choose a plan" className="grid gap-3">
                {offer.packages.map((p) => {
                  const isSel = p.id === selected;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="radio"
                      aria-checked={isSel}
                      onClick={() => setSelected(p.id)}
                      className={`flex items-center justify-between gap-4 rounded-2xl border px-5 py-4 text-left transition ${
                        isSel ? 'border-gold bg-gold/[0.07]' : 'border-bone/15 hover:border-bone/35'
                      }`}
                    >
                      <span>
                        <span className="flex items-center gap-2 text-[16px] font-medium">
                          {p.title}
                          {p.kind === 'annual' && (
                            <span className="rounded-full bg-gold/15 px-2 py-0.5 text-[10.5px] font-semibold tracking-[0.12em] text-gold-soft uppercase">
                              Best value
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block text-[13px] text-bone-3">
                          {p.trialLabel ?? (p.perMonth ? `${p.perMonth} / month` : 'Cancel anytime')}
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="font-medium">{p.price}</span>
                        <span className="block text-[12.5px] text-bone-3">{p.periodLabel}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {offer.status === 'unavailable' && <p className="text-center text-[14px] text-bone-3">{offer.reason}</p>}

            {offer.status !== 'unavailable' && (
              <button
                type="button"
                className="btn-gold mt-6 w-full"
                disabled={offer.status !== 'ready' || checkingOut || !chosen}
                onClick={() => void startCheckout()}
              >
                {checkingOut ? 'Opening secure checkout…' : chosen?.trialLabel ? 'Start my free trial' : 'Continue to checkout'}
              </button>
            )}
            {checkoutError && (
              <p role="alert" className="mt-3 text-center text-[13.5px] text-danger-soft">
                {checkoutError}
              </p>
            )}
            {chosen && (
              <p className="mt-3 text-center text-[12px] leading-relaxed text-bone-3">
                {chosen.trialLabel
                  ? `Free for the trial period, then ${chosen.price} ${chosen.periodLabel}. `
                  : `${chosen.price} ${chosen.periodLabel}. `}
                Renews automatically. Cancel anytime. Secure payment by Stripe.
              </p>
            )}

            {anchor && <PrintOrderSlot anchorId={anchor.id} />}
          </div>

          <div className="mt-9 text-center">
            <button type="button" onClick={onSoftExit} className="text-[14.5px] text-bone-2 underline-offset-4 transition hover:text-gold-soft hover:underline">
              Continue with 1 free Anchor in the app →
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
