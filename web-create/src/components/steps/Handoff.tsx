'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import Image from 'next/image';
import { track } from '@/lib/analytics';
import { detectPlatform, type DevicePlatform } from '@/lib/device';
import { env } from '@/lib/env';
import { BrandMark, TornEdge } from '../ui/Chrome';

interface Props {
  email: string | null;
  purchased: boolean;
  imageUrl: string | null;
}

export function Handoff({ email, purchased, imageUrl }: Props) {
  const platform = useSyncExternalStore<DevicePlatform | null>(noopSubscribe, detectPlatform, () => null);
  const viewed = useRef(false);

  useEffect(() => {
    if (!viewed.current && platform) {
      viewed.current = true;
      track('handoff_viewed', { platform, purchased });
    }
  }, [platform, purchased]);

  return (
    <div className="flex flex-1 flex-col">
      {/* Cream: the app's "Your Anchor is ready." */}
      <section className="relative overflow-hidden bg-cream text-text">
        <div className="anim-rise relative z-10 mx-auto flex max-w-[560px] flex-col items-center px-6 pt-10 text-center sm:px-8">
          <div className="relative">
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imageUrl} alt="" className="h-28 w-28 rounded-full object-cover shadow-[0_18px_40px_-22px_rgb(40_30_20/0.5)] ring-1 ring-mark-ink/10" />
            ) : (
              <BrandMark tone="cream" stacked />
            )}
            {imageUrl && (
              <span className="absolute -right-1 -bottom-1 grid h-9 w-9 place-items-center rounded-full bg-ink text-bone ring-4 ring-cream" aria-hidden>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
            )}
          </div>
          <p className="eyebrow mt-8 text-bronze">{purchased ? 'Welcome to Pro' : 'Take it with you'}</p>
          <h1 className="mt-3 font-serif text-[clamp(32px,8vw,42px)] leading-tight text-mark-ink">Your Anchor is ready.</h1>
          <p className="mx-auto mt-4 max-w-[28em] text-[16px] leading-relaxed text-text-2">
            Your Anchor is waiting. Sign in on mobile with{' '}
            {email ? <span className="font-medium break-all text-text">{email}</span> : 'the same account you just used'}.
          </p>
        </div>
        <Hills />
      </section>

      {/* Ink: get the app. */}
      <section className="relative flex flex-1 flex-col bg-ink text-bone">
        <TornEdge />
        <div className="mx-auto w-full max-w-[560px] px-6 pt-12 pb-14 text-center sm:px-8">
          {platform === null ? null : platform === 'desktop' ? (
            <div className="flex flex-col items-center gap-8 sm:flex-row sm:text-left">
              <div className="shrink-0 rounded-2xl bg-paper p-3">
                <Image src="/get-anchor-qr.svg" alt="QR code to download Anchor" width={148} height={148} unoptimized />
              </div>
              <div>
                <p className="font-serif text-[24px] leading-tight">Scan with your phone’s camera.</p>
                <p className="mt-2 text-[14px] text-bone-3">Or download directly:</p>
                <div className="mt-5 flex flex-col gap-3 sm:flex-row">
                  <StoreButton store="ios" />
                  <StoreButton store="android" />
                </div>
              </div>
            </div>
          ) : (
            <div className="grid gap-4">
              <StoreButton store={platform} primary />
              <a
                href={platform === 'ios' ? env.stores.android : env.stores.ios}
                className="text-[13.5px] text-bone-3 underline-offset-4 hover:text-bone hover:underline"
              >
                {platform === 'ios' ? 'On Android? Get it on Google Play' : 'On iPhone? Get it on the App Store'}
              </a>
            </div>
          )}

          <ol className="mx-auto mt-12 grid max-w-[24rem] gap-3.5 text-left text-[15px] text-bone-2">
            {['Install Anchor', `Sign in${email ? ` with ${email}` : ''}`, 'Your Anchor is already in your Vault'].map((s, i) => (
              <li key={s} className="flex items-start gap-3">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-gold/50 font-serif text-[14px] text-gold-soft">
                  {i + 1}
                </span>
                <span className="pt-0.5 break-words">{s}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </div>
  );
}

/** Soft hills and a low sun, like the app's ready screen. */
function Hills() {
  return (
    <svg aria-hidden viewBox="0 0 400 120" preserveAspectRatio="xMidYMax slice" className="mt-6 block h-[110px] w-full">
      <circle cx="292" cy="62" r="16" fill="#e9c98f" opacity="0.75" />
      <path d="M0 78 C 70 50, 140 58, 210 76 S 340 60, 400 70 V120 H0 Z" fill="#e3dccd" />
      <path d="M0 96 C 90 72, 170 84, 250 94 S 360 84, 400 90 V120 H0 Z" fill="#d6cdb9" />
    </svg>
  );
}

const noopSubscribe = () => () => undefined;

function StoreButton({ store, primary }: { store: 'ios' | 'android'; primary?: boolean }) {
  const ios = store === 'ios';
  return (
    <a
      href={ios ? env.stores.ios : env.stores.android}
      target="_blank"
      rel="noreferrer"
      className={`${primary ? 'btn-gold w-full' : 'inline-flex min-h-[52px] items-center rounded-xl border border-bone/25 px-4 text-bone transition hover:border-bone/50'} justify-start gap-3`}
    >
      {ios ? (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <path d="M16.37 12.6c-.02-2.2 1.8-3.26 1.88-3.31-1.03-1.5-2.62-1.7-3.18-1.73-1.35-.14-2.64.8-3.33.8-.69 0-1.74-.78-2.87-.76-1.47.02-2.83.86-3.59 2.18-1.54 2.66-.39 6.6 1.1 8.76.73 1.06 1.6 2.24 2.73 2.2 1.1-.04 1.51-.71 2.84-.71 1.32 0 1.7.71 2.86.69 1.18-.02 1.93-1.07 2.65-2.13.84-1.22 1.18-2.41 1.2-2.47-.03-.01-2.3-.88-2.29-3.52zM14.2 6.13c.6-.73 1.01-1.75.9-2.76-.87.04-1.92.58-2.54 1.31-.56.65-1.05 1.69-.92 2.68.97.08 1.96-.49 2.56-1.23z" />
        </svg>
      ) : (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <path d="M3.6 1.8c-.3.3-.5.8-.5 1.4v17.6c0 .6.2 1.1.5 1.4l.1.1 9.9-9.9v-.2L3.7 1.7l-.1.1zm13.3 13.3-3.3-3.3v-.2l3.3-3.3.1.1 3.9 2.2c1.1.6 1.1 1.7 0 2.3l-3.9 2.2h-.1zm-.1.1L13.4 12 3.6 21.8c.4.4.9.4 1.6.1l11.6-6.7M16.8 8.8 5.2 2.1c-.7-.4-1.2-.3-1.6.1l9.8 9.8 3.4-3.2z" />
        </svg>
      )}
      <span className="text-left leading-tight">
        <span className="block text-[10.5px] font-medium tracking-[0.08em] opacity-70 uppercase">
          {ios ? 'Download on the' : 'Get it on'}
        </span>
        <span className="block text-[15px]">{ios ? 'App Store' : 'Google Play'}</span>
      </span>
    </a>
  );
}
