import Image from 'next/image';

type Tone = 'cream' | 'ink';

/** Mark + wordmark, as on anchorintentions.com and the app's welcome screen. */
export function BrandMark({ tone, stacked = false, tagline = false }: { tone: Tone; stacked?: boolean; tagline?: boolean }) {
  const onInk = tone === 'ink';
  return (
    <a
      href="https://anchorintentions.com"
      className={`inline-flex items-center no-underline ${stacked ? 'flex-col gap-2.5' : 'gap-3'}`}
      aria-label="Anchor home"
    >
      <Image
        src={onInk ? '/mark-bone-360.webp' : '/mark-ink-360.webp'}
        alt=""
        width={1127}
        height={1396}
        priority
        className={stacked ? 'h-10 w-auto' : 'h-[26px] w-auto'}
      />
      <span className={`flex flex-col ${stacked ? 'items-center' : ''}`}>
        <span
          className={`font-serif text-[15px] leading-none tracking-[0.34em] uppercase ${onInk ? 'text-bone' : 'text-mark-ink'} ${stacked ? 'mr-[-0.34em]' : ''}`}
        >
          Anchor
        </span>
        {tagline && (
          <span className="mt-1.5 text-[8.5px] leading-none font-medium tracking-[0.32em] text-gold uppercase">
            Visual goal setting
          </span>
        )}
      </span>
    </a>
  );
}

/** The app's screen header: back arrow left, tracked title centred. */
export function TopBar({ title, tone, onBack }: { title: string; tone: Tone; onBack?: () => void }) {
  const color = tone === 'ink' ? 'text-bone-2' : 'text-text-2';
  return (
    <div className="grid grid-cols-[44px_1fr_44px] items-center pt-5 pb-2">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className={`-ml-2 grid h-11 w-11 place-items-center rounded-full ${tone === 'ink' ? 'text-bone hover:bg-bone/5' : 'text-mark-ink hover:bg-mark-ink/5'}`}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M19 12H5M11 18l-6-6 6-6" />
          </svg>
        </button>
      ) : (
        <span />
      )}
      <h2 className={`eyebrow text-center ${color}`}>{title}</h2>
      <span />
    </div>
  );
}

/** Deterministic jagged tear so SSR and client agree. `vertical` tears along the left edge. */
function tearPath(length: number, depth: number, seed: number, vertical = false): string {
  let s = seed;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  const at = (along: number, bite: number) =>
    vertical ? `${(depth - bite).toFixed(1)} ${along.toFixed(1)}` : `${along.toFixed(1)} ${(depth - bite).toFixed(1)}`;
  const pts: string[] = [`M${vertical ? `${depth} 0` : `0 ${depth}`}`];
  for (let a = 0; a <= length; a += 6 + rand() * 10) {
    const bite = rand() < 0.16 ? depth * (0.55 + rand() * 0.45) : depth * (0.12 + rand() * 0.35);
    pts.push(`L${at(a, bite)}`);
  }
  pts.push(`L${vertical ? `${depth} ${length}` : `${length} ${depth}`} Z`);
  return pts.join(' ');
}

const TEAR_H = tearPath(1200, 28, 7);
const TEAR_V = tearPath(1600, 28, 19, true);

/**
 * The app's torn-paper seam. Place it at the top of an ink section (horizontal) or at the
 * left edge of an ink column (vertical); it paints ink into the cream above/left of it.
 */
export function TornEdge({ orientation = 'horizontal', className = '' }: { orientation?: 'horizontal' | 'vertical'; className?: string }) {
  if (orientation === 'vertical') {
    return (
      <svg
        aria-hidden
        viewBox="0 0 28 1600"
        preserveAspectRatio="none"
        className={`pointer-events-none absolute top-0 -left-[22px] h-full w-[24px] text-ink ${className}`}
      >
        <path d={TEAR_V} fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden
      viewBox="0 0 1200 28"
      preserveAspectRatio="none"
      className={`pointer-events-none absolute -top-[21px] left-0 h-[22px] w-full text-ink ${className}`}
    >
      <path d={TEAR_H} fill="currentColor" />
    </svg>
  );
}

/** The Home screen's seam: ink rising to a soft point at centre, with the mark below it. */
export function NotchDivider() {
  return (
    <div className="relative" aria-hidden>
      <svg viewBox="0 0 1000 60" preserveAspectRatio="none" className="block h-[46px] w-full text-ink">
        <path d="M0 0 C 330 0 430 6 500 44 C 570 6 670 0 1000 0 V60 H0 Z" fill="currentColor" />
      </svg>
      <div className="flex justify-center bg-ink pt-1">
        <Image src="/mark-bone-360.webp" alt="" width={1127} height={1396} className="h-8 w-auto opacity-90" />
      </div>
    </div>
  );
}
