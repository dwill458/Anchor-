import React from 'react';
import { StyleSheet } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import {
  WelcomeShowcase,
  WELCOME_SHOWCASE,
  WELCOME_TRANSITION_MS,
  welcomeSlideFrame,
} from '../WelcomeShowcase';

const mockAura = jest.fn();
jest.mock('@/components/v2/anchor/ThreadAura', () => ({
  ThreadAura: (props: unknown) => {
    mockAura(props);
    return null;
  },
}));

const count = WELCOME_SHOWCASE.length;

describe('welcomeSlideFrame', () => {
  it('shows only the current slide while holding', () => {
    for (let step = 0; step < count * 2; step += 1) {
      const visible = WELCOME_SHOWCASE.map((_, i) => welcomeSlideFrame(i, step, count).opacity);
      expect(visible.filter((o) => o === 1)).toHaveLength(1);
      expect(visible.filter((o) => o === 0)).toHaveLength(count - 1);
      expect(visible[step % count]).toBe(1);
    }
  });

  it('never leaves the ring empty at any point of any transition', () => {
    for (let ms = 0; ms <= WELCOME_TRANSITION_MS * count; ms += 4) {
      const position = ms / WELCOME_TRANSITION_MS;
      const strongest = Math.max(
        ...WELCOME_SHOWCASE.map((_, i) => welcomeSlideFrame(i, position, count).opacity),
      );
      expect(strongest).toBeGreaterThan(0.25);
    }
  });

  it('moves the outgoing slide out and brings the incoming one in over one shared clock', () => {
    const at = (ms: number, index: number) =>
      welcomeSlideFrame(index, ms / WELCOME_TRANSITION_MS, count);

    // Outgoing is gone by 300ms; incoming starts at 200ms (100ms overlap).
    expect(at(300, 0).opacity).toBe(0);
    expect(at(200, 1).opacity).toBe(0);
    expect(at(250, 0).opacity).toBeGreaterThan(0);
    expect(at(250, 1).opacity).toBeGreaterThan(0);
    // Incoming enters from below (+1) and rests at 0; outgoing leaves upward (-1).
    expect(at(1, 1).shift).toBe(1);
    expect(at(WELCOME_TRANSITION_MS - 1, 1).shift).toBeCloseTo(0, 2);
    expect(at(299, 0).shift).toBeLessThan(-0.9);
  });
});

describe('WelcomeShowcase', () => {
  it('keeps every emblem and quote mounted so a swap never waits on a decode', () => {
    render(<WelcomeShowcase compact={false} reduceMotion={false} />);

    expect(screen.getAllByTestId(/^welcome-emblem-/, { includeHiddenElements: true })).toHaveLength(count);
    for (const item of WELCOME_SHOWCASE) {
      expect(screen.getByText(`“${item.quote}”`, { includeHiddenElements: true })).toBeTruthy();
    }
  });

  it('renders each quote as one uniform soft-cream italic line of text', () => {
    render(<WelcomeShowcase compact={false} reduceMotion={false} />);

    const text = screen.getByText(`“${WELCOME_SHOWCASE[0].quote}”`);
    expect(StyleSheet.flatten(text.props.style)).toMatchObject({
      color: '#EAE6DF',
      fontFamily: 'EBGaramond-Italic',
    });
  });

  it('exposes only the current quote to screen readers', () => {
    render(<WelcomeShowcase compact={false} reduceMotion />);

    expect(screen.getByLabelText(WELCOME_SHOWCASE[0].quote)).toBeTruthy();
    expect(screen.queryByLabelText(WELCOME_SHOWCASE[1].quote)).toBeNull();
  });
});

describe('WelcomeShowcase thread strength glow', () => {
  const latest = () => mockAura.mock.calls.slice(-count).map(([props]) => props);

  beforeEach(() => mockAura.mockClear());
  afterEach(() => jest.useRealTimers());

  it('gives each emblem its own category-coloured glow at the test strength', () => {
    render(<WelcomeShowcase compact={false} reduceMotion={false} />);

    expect(latest().map((p: any) => p.threadStrength)).toEqual([75, 75, 75]);
    expect(new Set(latest().map((p: any) => p.categoryColor)).size).toBe(count);
  });

  it('animates only the showing glow and the one fading out', () => {
    jest.useFakeTimers();
    render(<WelcomeShowcase compact={false} reduceMotion={false} />);

    act(() => { jest.advanceTimersByTime(5900); });

    expect(latest().map((p: any) => p.active)).toEqual([true, true, false]);
  });
});
