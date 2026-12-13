import React from 'react';
import { render } from '@testing-library/react-native';
import { ScreenTeaching } from '@/components/v2/teaching/ScreenTeaching';
import { SpotlightCoach } from '@/components/v2/teaching/SpotlightCoach';
import { TEACHING_COPY } from '@/constants/v2/teachingCopy';
import { HOME_TODAY_DEFAULT_BODY, homeTodayTeachingBody, homeTodayTeachingTarget } from '../homeTodayTeaching';

jest.mock('@/components/v2/teaching/SpotlightCoach', () => ({ SpotlightCoach: jest.fn(() => null) }));

const ready = (mode: 'focus' | 'deep_prime' | 'visualize' | 'release', durationSeconds?: number) => ({ state: 'ready', mode, durationSeconds });
const suffix = 'one meaningful action to help you move forward with your Anchor.';

describe('homeTodayTeachingBody', () => {
  it.each([
    ['focus', 120, 'Today suggests a 2 min Focus session: ' + suffix],
    ['focus', 30, 'Today suggests a 30 sec Focus session: ' + suffix],
    ['deep_prime', 600, 'Today suggests a 10 min Deep Focus session: ' + suffix],
    ['visualize', 180, 'Today suggests a 3 min Visualize session: ' + suffix],
  ] as const)('names the %s mode and its %is length', (mode, seconds, expected) => {
    expect(homeTodayTeachingBody(ready(mode, seconds))).toBe(expected);
  });

  it('never exposes the internal Deep Prime name', () => {
    expect(homeTodayTeachingBody(ready('deep_prime', 300))).not.toMatch(/prime/i);
  });

  it.each([
    ['still loading', { state: 'loading' }],
    ['Release', ready('release', 60)],
    ['no saved duration', ready('focus', undefined)],
    ['a zero duration', ready('focus', 0)],
    ['a non-finite duration', ready('focus', Number.NaN)],
    ['no mode', { state: 'ready', durationSeconds: 60 }],
    ['no data', undefined],
  ])('falls back to the default copy when %s', (_label, today) => {
    expect(homeTodayTeachingBody(today as never)).toBeUndefined();
    expect(homeTodayTeachingTarget(today as never, jest.fn())).not.toHaveProperty('body');
  });
});

describe('home.today spotlight on Home', () => {
  const renderToday = (today: Parameters<typeof homeTodayTeachingTarget>[0]) => {
    const getRect = jest.fn();
    render(<ScreenTeaching screen="home" reducedMotion
      queue={{ steps: ['home.today'], ready: true, markShown: jest.fn(), dismiss: jest.fn() }}
      targets={{ 'home.today': homeTodayTeachingTarget(today, getRect) }} />);
    return { step: jest.mocked(SpotlightCoach).mock.calls.at(-1)![0].steps[0], getRect };
  };

  it('renders the suggested mode and duration with the approved title', () => {
    const { step, getRect } = renderToday(ready('deep_prime', 600));
    expect(step.title).toBe(TEACHING_COPY.beats['home.today'].title);
    expect(step.body).toBe('Today suggests a 10 min Deep Focus session: ' + suffix);
    expect(step.getRect).toBe(getRect);
  });

  it('falls back to the static approved body when duration data is missing', () => {
    const { step } = renderToday(ready('focus', undefined));
    expect(step.body).toBe(HOME_TODAY_DEFAULT_BODY);
    expect(step.body).toBe('Today suggests one meaningful action to help you move forward with your Anchor.');
  });
});
