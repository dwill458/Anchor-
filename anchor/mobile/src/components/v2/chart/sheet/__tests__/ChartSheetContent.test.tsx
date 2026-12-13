jest.mock('react-native-reanimated', () => {
  const actual = require('@/__tests__/mocks/reactNativeReanimated').default;
  return { __esModule: true, ...actual, runOnJS: (fn: unknown) => fn, withTiming: (value: number, _config: unknown, done?: (finished: boolean) => void) => { done?.(true); return value; } };
});
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { type SharedValue } from 'react-native-reanimated';
import { ChartSheetContent } from '../ChartSheetContent';
import { ChartSheet, type ChartSheetHandle } from '../ChartSheet';
import * as sheet from '../ChartSheet';
import { chartActions, course, dayClosedCourse, NOW, viewOf } from '../../panel/__tests__/chartPanelFixtures';

type Props = React.ComponentProps<typeof ChartSheetContent>;
function setup(overrides: Partial<Props> = {}) {
  const ref = React.createRef<ChartSheetHandle>();
  const props: Props = { view: viewOf(), waypointId: 'w2', chart: chartActions(), category: 'desire', reducedMotion: true, actionError: null, bottomInset: 34, onBack: jest.fn(), onReached: jest.fn(), now: NOW, practiced: false, viewWaypoint: jest.fn(), swapRevision: 0, isContentLocked: () => false, ...overrides };
  const tree = (next: Props) => <ChartSheet ref={ref} busy={{ value: false } as SharedValue<boolean>} reducedMotion><ChartSheetContent {...next} /></ChartSheet>;
  const screen = render(tree(props));
  act(() => ref.current!.snapTo('peek'));
  return { ...screen, props, ref, update: (next: Props) => screen.rerender(tree(next)) };
}
beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

// The stacked day-closed card was removed from the sheet; a closed day keeps today's completed move,
// checked, in the scroll content (never in the peek header), and it survives a content refresh.
it('keeps the completed Move checked in the scroll content on a closed day, with no day-closed card', () => {
  const screen = setup({ view: viewOf(dayClosedCourse()) });
  expect(screen.queryByTestId('chart-day-closed')).toBeNull();
  expect(screen.getByTestId('chart-sheet-peek').findAllByProps({ testID: 'chart-one-move-check' })).toHaveLength(0);
  expect(screen.getByTestId('chart-sheet-scroll').findAllByProps({ testID: 'chart-one-move-check' }).length).toBeGreaterThan(0);
  expect(screen.getByTestId('chart-one-move-check').props.accessibilityState.checked).toBe(true);
  expect(screen.getByText('Finish onboarding redesign')).toBeTruthy();
  screen.update({ ...screen.props, view: { ...screen.props.view, version: 99 } });
  act(() => jest.advanceTimersByTime(120));
  expect(screen.queryByTestId('chart-day-closed')).toBeNull();
  expect(screen.getByTestId('chart-one-move-check').props.accessibilityState.checked).toBe(true);
});

it('prioritises commit over the closed-day row over One Move and keeps the header intrinsic', () => {
  const commit = setup({ view: viewOf(dayClosedCourse()), commit: { number: 1 } });
  expect(commit.getByTestId('chart-commit')).toBeTruthy();
  expect(commit.queryByTestId('chart-day-closed')).toBeNull();
  expect(commit.queryByTestId('chart-one-move')).toBeNull();
  commit.unmount();
  const closed = setup({ view: viewOf(dayClosedCourse()) });
  // No day-closed card any more: today's completed move stays, checked, instead of the next one.
  expect(closed.queryByTestId('chart-day-closed')).toBeNull();
  expect(closed.queryByTestId('chart-one-move')).toBeNull();
  expect(closed.getByTestId('chart-one-move-check').props.accessibilityState.checked).toBe(true);
  expect(closed.queryByText('Launch creator campaign')).toBeNull();
  closed.unmount();
  const current = setup();
  expect(current.getByTestId('chart-one-move-check')).toBeTruthy();
  expect(current.getByTestId('chart-sheet-peek').props.style.height).toBeUndefined();
  expect(current.getAllByTestId('chart-one-move-row')).toHaveLength(1);
});

it('replays teaching from the eyebrow and shows no invented per-move count', () => {
  const replay = jest.fn();
  const screen = setup({ onReplayTeaching: replay });
  fireEvent.press(screen.getByLabelText('Replay move teaching'));
  expect(replay).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('0 of 1 done')).toBeNull();
});
it('keeps the expanded One Move instance and its detail mounted while the sheet changes detent', () => {
  let sheetRef: React.RefObject<ChartSheetHandle | null> | null = null;
  const raw = course(); raw.waypoints[1].completionCriteria = 'Growth is visible to everyone.';
  const screen = setup({ view: viewOf(raw), onExpandSheet: () => sheetRef?.current?.snapTo('full') });
  sheetRef = screen.ref;

  fireEvent.press(screen.getByTestId('chart-one-move-body'));
  expect(screen.getByTestId('chart-one-move-details')).toBeTruthy();
  expect(screen.getByTestId('chart-one-move-body').props.accessibilityState.expanded).toBe(true);

  act(() => screen.ref.current!.snapTo('half'));
  expect(screen.getByTestId('chart-one-move-details')).toBeTruthy();
  expect(screen.getByTestId('chart-one-move-body').props.accessibilityState.expanded).toBe(true);
  expect(screen.getAllByTestId('chart-one-move-row')).toHaveLength(1);
});
it('keeps half mounted and inaccessible at peek, then makes the existing controls reachable', () => {
  const screen = setup();
  expect(screen.getByTestId('chart-sheet-half', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByTestId('chart-practice-row')).toBeNull();
  act(() => screen.ref.current!.snapTo('half'));
  for (const id of ['chart-practice-row', 'chart-waypoint-bar', 'chart-waypoint-progress', 'chart-update-progress-button', 'chart-edit-waypoint-button']) expect(screen.getByTestId(id)).toBeTruthy();
  fireEvent.press(screen.getByTestId('chart-update-progress-button'));
  for (const id of ['chart-progress-sheet', 'chart-progress-input', 'chart-save-progress']) expect(screen.getByTestId(id)).toBeTruthy();
});
it('shows an upcoming waypoint rationale and the numbered back button at peek', () => {
  const raw = course(); raw.waypoints[2].description = 'This is why the next step matters.';
  const screen = setup({ view: viewOf(raw), waypointId: 'w3' });
  expect(screen.getByText('This is why the next step matters.').props.numberOfLines).toBe(2);
  expect(screen.getByLabelText('Back to waypoint 2')).toBeTruthy();
  fireEvent.press(screen.getByTestId('chart-back-to-current'));
  expect(screen.props.onBack).toHaveBeenCalled();
  expect(screen.queryByTestId('chart-one-move-check')).toBeNull();
});
it('holds the content and tier render counts during a sequence; swaps only at its allowed commit step', () => {
  let locked = true;
  const screen = setup({ isContentLocked: () => locked });
  const tiers = jest.spyOn(sheet, 'ChartSheetTier');
  const next = { ...screen.props, view: { ...screen.props.view, version: 6 }, waypointId: 'w3' };
  screen.update(next);
  act(() => jest.advanceTimersByTime(500));
  expect(screen.getByText('Waypoint 2 of 3 · Current')).toBeTruthy();
  expect(tiers).not.toHaveBeenCalled();
  screen.update({ ...next, swapRevision: 1 });
  act(() => jest.advanceTimersByTime(120));
  expect(screen.getByText('Waypoint 3 of 3 · Upcoming')).toBeTruthy();
  expect(tiers).toHaveBeenCalledTimes(2);
  locked = false;
});
it('refreshes route progress when stored high water hydrates without a new server view', () => {
  const screen = setup();
  act(() => screen.ref.current!.snapTo('half'));
  screen.update({ ...screen.props, hw: { w2: .8 } });
  expect(screen.getByTestId('chart-route-segment-1').props.accessibilityValue.now).toBe(80);
});

it('retains a permitted dismissal across renders before the crossfade applies', () => {
  const screen = setup({ commit: { number: 1 }, isContentLocked: () => true });
  const dismissed = { ...screen.props, commit: null, swapRevision: 1 };
  screen.update(dismissed);
  act(() => jest.advanceTimersByTime(60));
  // A server/high-water update replaces the pending timer during the same semantic boundary.
  screen.update({ ...dismissed, view: { ...dismissed.view, version: 6 } });
  act(() => jest.advanceTimersByTime(120));
  expect(screen.queryByTestId('chart-commit')).toBeNull();
  expect(screen.getByTestId('chart-one-move-check')).toBeTruthy();
});
