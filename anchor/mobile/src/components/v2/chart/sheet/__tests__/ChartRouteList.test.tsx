import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { chartSegmentFractions } from '../ChartRouteSegments';
import { ChartRouteList } from '../ChartRouteList';
import { course, move, viewOf } from '../../panel/__tests__/chartPanelFixtures';

it('shows dates and truthful current progress; upcoming titles can be inspected from the route', () => {
  const viewWaypoint = jest.fn();
  const screen = render(<ChartRouteList view={viewOf()} color="#D9A441" viewWaypoint={viewWaypoint} />);
  expect(screen.getByText('Your route')).toBeTruthy();
  const date = new Date(viewOf().waypoints[0].reachedAt!).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  expect(screen.getByText(`Reached ${date}`)).toBeTruthy();
  expect(screen.getByText(`${Math.round(chartSegmentFractions(viewOf())[1] * 100)}%`)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Waypoint 3: Reach 10,000 active users'));
  expect(viewWaypoint).toHaveBeenCalledWith(2);
});

it('renders exactly one row per waypoint, and never a second row for a repeated id', () => {
  const view = viewOf();
  expect(render(<ChartRouteList view={view} color="#D9A441" viewWaypoint={jest.fn()} />).queryAllByTestId(/^chart-route-row-/)).toHaveLength(3);
  const repeated = { ...view, waypoints: [...view.waypoints, { ...view.waypoints[2], number: 4 }] };
  const screen = render(<ChartRouteList view={repeated} color="#D9A441" viewWaypoint={jest.fn()} />);
  expect(screen.queryAllByTestId(/^chart-route-row-/)).toHaveLength(3);
  expect(screen.getAllByText('Reach 10,000 active users')).toHaveLength(1);
});

it('defaults all waypoint accordions to collapsed, opens one row at a time, and toggles closed when tapped again', () => {
  const raw = course();
  raw.waypoints[1].completionCriteria = 'Growth is visible.';
  raw.waypoints[2].completionCriteria = 'Ten thousand people use it.';
  const screen = render(<ChartRouteList view={viewOf(raw)} color="#D9A441" viewWaypoint={jest.fn()} />);
  expect(screen.queryByTestId('chart-route-body-0')).toBeNull();
  expect(screen.queryByTestId('chart-route-body-1')).toBeNull();
  expect(screen.queryByTestId('chart-route-body-2')).toBeNull();

  fireEvent.press(screen.getByTestId('chart-route-row-2'));
  expect(screen.getByTestId('chart-route-body-2')).toBeTruthy();
  expect(screen.queryByTestId('chart-route-body-1')).toBeNull();
  expect(screen.getByText(/ten thousand people use it./)).toBeTruthy();

  fireEvent.press(screen.getByTestId('chart-route-row-1'));
  expect(screen.getByTestId('chart-route-body-1')).toBeTruthy();
  expect(screen.queryByTestId('chart-route-body-2')).toBeNull();

  // Tapping the open row again collapses it.
  fireEvent.press(screen.getByTestId('chart-route-row-1'));
  expect(screen.queryByTestId('chart-route-body-1')).toBeNull();
});

it('separates Required and Optional moves strictly inside an expanded waypoint and omits redundant reach CTA', () => {
  const raw = course({
    moves: [
      move({ id: 'm1', title: 'Finish onboarding redesign', isPrimary: true }),
      move({ id: 'm2', title: 'Launch creator campaign', isPrimary: false }),
    ],
  });
  const screen = render(<ChartRouteList view={viewOf(raw)} color="#D9A441" viewWaypoint={jest.fn()} />);
  fireEvent.press(screen.getByTestId('chart-route-row-1'));
  expect(screen.getByText('Required to reach waypoint (1)')).toBeTruthy();
  expect(screen.getByText('Optional moves (1)')).toBeTruthy();
  expect(screen.getByText('Finish onboarding redesign')).toBeTruthy();
  expect(screen.getByText('Launch creator campaign')).toBeTruthy();
  expect(screen.queryByTestId('chart-route-reach')).toBeNull();
});
