export type GettingStartedStepId = 'practice' | 'progress' | 'anchor' | 'vision' | 'chart' | 'another';

export function formatGettingStartedPracticeDesc(durationSeconds?: number): string {
  const seconds = typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0
    ? durationSeconds
    : 60;
  const label = seconds < 60
    ? `${Math.max(1, Math.round(seconds))} sec`
    : `${Math.max(1, Math.round(seconds / 60))} min`;
  return `Today’s recommendation · ${label}`;
}

export function formatGettingStartedProgressDesc(hasVision: boolean): string {
  return hasVision
    ? 'Tap Thread Strength under your anchor'
    : 'Your Thread Strength, your week and your history';
}

export const GETTING_STARTED_COPY = {
  header: {
    eyebrow: 'Getting started',
    title: 'Get to know Anchor',
    doneTitle: 'Every part of Anchor is in play.',
    doneSub: 'Bring this card back any time from Settings → Replay app tips.',
  },
  actions: {
    step: { practice: 'Begin', progress: 'View', anchor: 'Open', vision: 'Add', chart: 'Build', another: 'Create' },
    afterPractice: 'After practice',
    hide: 'Hide',
    close: 'Close',
  },
  toast: 'Bring it back in Settings → Replay app tips',
  chip: {
    tapAnchor: 'Tap your anchor',
  },
  steps: {
    practice: {
      title: 'Finish your first practice',
      defaultDesc: 'Today’s recommendation · 1 min',
    },
    progress: {
      title: 'See your progress',
      beforeVisionDesc: 'Your Thread Strength, your week and your history',
      afterVisionDesc: 'Tap Thread Strength under your anchor',
    },
    anchor: {
      title: 'Open your anchor',
      desc: 'See this anchor’s details',
    },
    vision: {
      title: 'Add a Vision',
      desc: "Give this anchor a picture of the future.",
    },
    chart: {
      title: 'Build a Chart',
      desc: "Plan this anchor’s waypoints and next move.",
    },
    another: {
      title: 'Make another anchor',
      desc: 'Start with another intention.',
    },
  },
} as const;
