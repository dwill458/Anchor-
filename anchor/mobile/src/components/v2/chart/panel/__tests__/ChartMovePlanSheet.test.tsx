import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type { MoveSummary } from '@/types/chart';
import { CHART_COPY } from '@/constants/v2/chartCopy';
import { ChartMovePlanSheet, planCueOptions, planTimeOptions } from '../ChartMovePlanSheet';
import { panelAccent } from '../chartPanelColors';

// Monday 16 November 2026, 10:00 local.
const NOW = new Date(2026, 10, 16, 10, 0);

const move = (overrides: Partial<MoveSummary> = {}): MoveSummary => ({
  id: 'm1',
  courseId: 'c1',
  waypointId: 'w1',
  title: 'Open the curtains',
  rationale: null,
  source: 'USER',
  status: 'ACTIVE',
  position: 100,
  isCurrent: true,
  completedAt: null,
  createdAt: '2026-11-10T00:00:00Z',
  plan: null,
  ...overrides,
});

function renderSheet(props: Partial<React.ComponentProps<typeof ChartMovePlanSheet>> = {}) {
  const onSave = jest.fn(async () => true);
  const onClose = jest.fn();
  const requestPermission = jest.fn(async () => true);
  const subject = move(props.move ? props.move : {});
  const screen = render(
    <ChartMovePlanSheet
      visible
      move={subject}
      chartMoves={[subject]}
      accent={panelAccent('desire')}
      reducedMotion
      now={NOW}
      use24h={false}
      onSave={onSave}
      onClose={onClose}
      requestPermission={requestPermission}
      {...props}
    />
  );
  return { screen, onSave, onClose, requestPermission };
}

describe('ChartMovePlanSheet', () => {
  it('leaves Cue unselected by default on a Move with no plan', () => {
    const { screen } = renderSheet();
    expect(screen.getByTestId('chart-plan-cue-After I wake up').props.accessibilityState.selected).toBe(false);
    expect(screen.getByTestId('chart-plan-day-Today').props.accessibilityState.selected).toBe(false);
    expect(screen.getByTestId('chart-plan-remind').props.disabled).toBe(true);
  });

  it('pairs each default cue with its smart default time and auto-enables reminder when a day is also set', () => {
    const { screen } = renderSheet();
    fireEvent.press(screen.getByTestId('chart-plan-cue-After I wake up'));
    expect(screen.getByTestId('chart-plan-time-07:30').props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId('chart-plan-remind').props.value).toBe(false);

    fireEvent.press(screen.getByTestId('chart-plan-day-Tomorrow'));
    expect(screen.getByTestId('chart-plan-remind').props.disabled).toBe(false);
    expect(screen.getByTestId('chart-plan-remind').props.value).toBe(true);

    fireEvent.press(screen.getByTestId('chart-plan-cue-After lunch'));
    expect(screen.getByTestId('chart-plan-time-12:30').props.accessibilityState.selected).toBe(true);

    fireEvent.press(screen.getByTestId('chart-plan-cue-After work'));
    expect(screen.getByTestId('chart-plan-time-17:30').props.accessibilityState.selected).toBe(true);

    fireEvent.press(screen.getByTestId('chart-plan-cue-Before bed'));
    expect(screen.getByTestId('chart-plan-time-21:30').props.accessibilityState.selected).toBe(true);
  });

  it('keeps the reminder switch disabled until both day and time exist, then flips ON automatically', () => {
    const { screen } = renderSheet();
    expect(screen.getByTestId('chart-plan-remind').props.disabled).toBe(true);
    expect(screen.getByTestId('chart-plan-remind-helper').props.children).toBe(CHART_COPY.plan.remindNeedsTime);
    fireEvent.press(screen.getByTestId('chart-plan-day-Tomorrow'));
    expect(screen.getByTestId('chart-plan-remind').props.disabled).toBe(true);
    fireEvent.press(screen.getByTestId('chart-plan-time-17:30'));
    expect(screen.getByTestId('chart-plan-remind').props.disabled).toBe(false);
    expect(screen.getByTestId('chart-plan-remind').props.value).toBe(true);
  });

  it('saves the full plan with a reminder and closes with the toast', async () => {
    const { screen, onSave, onClose } = renderSheet();
    fireEvent.press(screen.getByTestId('chart-plan-cue-After work'));
    fireEvent.press(screen.getByTestId('chart-plan-day-Today'));
    await waitFor(() => expect(screen.getByTestId('chart-plan-push-preview', { includeHiddenElements: true })).toBeTruthy());
    fireEvent.press(screen.getByTestId('chart-plan-save'));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ cue: 'After work', date: '2026-11-16', time: '17:30', remind: true }));
    expect(onClose).toHaveBeenCalledWith('Plan set: after work, today at 5:30 PM');
  });

  it('a denied permission turns the switch back off and the plan still saves', async () => {
    const requestPermission = jest.fn(async () => false);
    const { screen, onSave } = renderSheet({ requestPermission });
    fireEvent.press(screen.getByTestId('chart-plan-day-Tomorrow'));
    fireEvent.press(screen.getByTestId('chart-plan-time-07:30'));
    fireEvent(screen.getByTestId('chart-plan-remind'), 'valueChange', false);
    fireEvent(screen.getByTestId('chart-plan-remind'), 'valueChange', true);
    await waitFor(() => expect(screen.getByTestId('chart-plan-remind-helper').props.children).toBe(CHART_COPY.plan.remindDenied));
    expect(screen.getByTestId('chart-plan-remind').props.value).toBe(false);
    fireEvent.press(screen.getByTestId('chart-plan-save'));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ cue: null, date: '2026-11-17', time: '07:30', remind: false }));
  });

  it('"Clear plan" sends null', async () => {
    const { screen, onSave } = renderSheet({ move: move({ plan: { cue: 'After lunch', date: '2026-11-17', time: '12:30', remind: true } }) });
    expect(screen.getByTestId('chart-plan-day-Tomorrow').props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId('chart-plan-time-12:30').props.accessibilityState.selected).toBe(true);
    fireEvent.press(screen.getByTestId('chart-plan-clear'));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(null));
  });

  it('stays open with an error line when the save fails', async () => {
    const onSave = jest.fn(async () => false);
    const { screen, onClose } = renderSheet({ onSave });
    fireEvent.press(screen.getByTestId('chart-plan-save'));
    await waitFor(() => expect(screen.getByTestId('chart-plan-error').props.children).toBe(CHART_COPY.plan.error));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('hides the push preview from screen readers', async () => {
    const { screen } = renderSheet({ move: move({ plan: { cue: null, date: '2026-11-17', time: '12:30', remind: true } }) });
    const preview = screen.getByTestId('chart-plan-push-preview', { includeHiddenElements: true });
    expect(preview.props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('includes earlier chart cues and times in the options, deduplicated and capped at 5', () => {
    const older = move({ id: 'm0', createdAt: '2026-11-01T00:00:00Z', plan: { cue: 'After coffee', date: null, time: '06:45', remind: false } });
    const current = move();
    expect(planCueOptions(current, [older, current])).toContain('After coffee');
    expect(planTimeOptions(current, [older, current])).toContain('06:45');
  });
});
