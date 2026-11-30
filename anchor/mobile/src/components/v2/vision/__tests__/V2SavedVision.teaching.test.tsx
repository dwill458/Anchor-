import React from 'react';
import { ScrollView } from 'react-native';
import * as measurements from '@/components/v2/teaching/scrollToTarget';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { useMilestoneCelebrationStore } from '@/stores/v2/milestoneCelebrationStore';
import { V2SavedVision } from '../V2SavedVision';
import { bindGuidanceAccount, guidanceCoordinator } from '@/hooks/v2/guidance/guidanceRuntime';
jest.mock('@/stores/encryptedPersistStorage', () => ({ encryptedPersistStorage: { getItem: jest.fn(async () => null), setItem: jest.fn(), removeItem: jest.fn() } }));
jest.mock('@/stores/authStore', () => ({ useAuthStore: (select: Function) => select({ user: null }) }));
jest.mock('@/hooks/v2/teaching/useTeachingFocus', () => ({ useTeachingFocus: () => ({ isFocused: true, transitioning: false }) }));
jest.mock('@/components/v2/teaching/ScreenTeaching', () => {
  const React = require('react');
  const { Pressable } = require('react-native');
  return { ScreenTeaching: ({ queue }: any) => queue.steps.map((beat: string) => <React.Fragment key={beat}><Pressable testID={`shown-${beat}`} onPress={() => queue.markShown(beat)} /><Pressable testID={beat} onPress={() => queue.dismiss()} /></React.Fragment>) };
});
jest.mock('@/components/v2/teaching/InlineTeaching', () => {
  const { View } = require('react-native');
  return { InlineTeaching: ({ beat }: { beat: string }) => <View testID={beat} /> };
});
const mockPhotoRect = jest.fn();
jest.mock('../board/VisionBoard', () => {
  const { Pressable } = require('react-native');
  return { VisionBoard: ({ onTeachingIdleChange, onDragActive, onReorder, onMakeLead, teachingTarget }: any) => {
    teachingTarget.current = mockPhotoRect;
    return <>
  <Pressable testID="make-second-lead" onPress={() => onMakeLead('s2')} />
  <Pressable testID="rest" onPress={() => onTeachingIdleChange(true)} />
  <Pressable testID="focus" onPress={() => onTeachingIdleChange(false)} />
  <Pressable testID="drag" onPress={() => { onTeachingIdleChange(false); onDragActive(true); }} />
  <Pressable testID="reorder" onPress={() => { onDragActive(false); onReorder(['s2', 's1']); onTeachingIdleChange(true); }} />
</>; } };
});
jest.mock('@/utils/scheduleAfterInteractions', () => ({ scheduleAfterInteractions: (action: () => void) => { action(); return { cancel: jest.fn() }; } }));
const base = {
  anchorIntention: 'An actual intention', description: 'A future with room to create.', teachingEnabled: true,
  onBack: jest.fn(), onVisualize: jest.fn(), onChart: jest.fn(), onUpdateDescription: jest.fn(async () => true),
  onReorder: jest.fn(async () => true), onRemove: jest.fn(async () => true), onAddPhoto: jest.fn(), onAddGenerate: jest.fn(),
  onReplace: jest.fn(async () => {}), onRegenerate: jest.fn(), canGenerateMore: true, onArchive: jest.fn(async () => true),
};
const tiles = [1, 2].map(i => ({ id: `s${i}`, sceneId: `s${i}`, imageUrl: `https://example.com/${i}`, prompt: null, sortOrder: i - 1, isHero: i === 1 }));
beforeEach(async () => { await bindGuidanceAccount('guest'); guidanceCoordinator.bind('test-reset', null); guidanceCoordinator.bind('guest', { records: {}, discovery: {} }); useMilestoneCelebrationStore.setState({ queue: [], holds: [] }); jest.clearAllMocks(); });
it('moves a chosen lead into the first board slot and saves the displaced photo in its place', async () => {
  const onSaveSlots = jest.fn(async () => true);
  const view = render(<V2SavedVision {...base} tiles={tiles} visionId="lead-test" onSaveSlots={onSaveSlots} />);
  await act(async () => fireEvent.press(view.getByTestId('make-second-lead')));
  expect(onSaveSlots).toHaveBeenCalledWith([{ sceneId: 's2', slotIndex: 0 }, { sceneId: 's1', slotIndex: 1 }]);
});

it('waits for board rest, whispers at one, and counts dismissal as seen', async () => {
  const view = render(<V2SavedVision {...base} tiles={tiles.slice(0, 1)} />);
  expect(view.queryByTestId('vision.first')).toBeNull();
  fireEvent.press(view.getByTestId('rest'));
  await waitFor(() => expect(view.getByTestId('vision.first')).toBeTruthy());
  fireEvent.press(view.getByTestId('shown-vision.first'));
  fireEvent.press(view.getByTestId('vision.first'));
  expect(guidanceCoordinator.data().records['vision.first_photo']?.outcome).toBeDefined();
});
it('skips first at two, blocks focus and drag, and retains the reorder contract', async () => {
  const view = render(<V2SavedVision {...base} tiles={tiles} />);
  fireEvent.press(view.getByTestId('rest'));
  await waitFor(() => expect(view.getByTestId('vision.second')).toBeTruthy());
  expect(guidanceCoordinator.data().records['vision.first_photo']?.outcome).toBeDefined();
  fireEvent.press(view.getByTestId('focus'));
  expect(view.queryByTestId('vision.second')).toBeNull();
  expect(guidanceCoordinator.data().records['vision.lead_image']?.outcome).toBeUndefined();
  fireEvent.press(view.getByTestId('drag'));
  expect(view.queryByTestId('vision.second')).toBeNull();
  await act(async () => fireEvent.press(view.getByTestId('reorder')));
  expect(base.onReorder).toHaveBeenCalledWith([{ id: 's2', sortOrder: 0 }, { id: 's1', sortOrder: 1 }]);
});
it('blocks arrival and external ceremony/picker activity', async () => {
  const view = render(<V2SavedVision {...base} tiles={tiles} teachingBlocked />);
  fireEvent.press(view.getByTestId('rest'));
  await act(async () => { await Promise.resolve(); });
  expect(view.queryByTestId('vision.second')).toBeNull();
  view.rerender(<V2SavedVision {...base} tiles={tiles} teachingBlocked={false} />);
  await waitFor(() => expect(view.getByTestId('vision.second')).toBeTruthy());
});

it('waits for a queued milestone and yields if one starts during teaching', async () => {
  useMilestoneCelebrationStore.setState({ queue: [{ key: 'before' } as never] });
  const view = render(<V2SavedVision {...base} tiles={tiles.slice(0, 1)} />);
  fireEvent.press(view.getByTestId('rest'));
  await act(async () => { await Promise.resolve(); });
  expect(view.queryByTestId('vision.first')).toBeNull();
  act(() => useMilestoneCelebrationStore.getState().shift('before'));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(view.queryByTestId('vision.first')).toBeNull();
  view.unmount();
  const nextVisit = render(<V2SavedVision {...base} tiles={tiles.slice(0, 1)} />);
  fireEvent.press(nextVisit.getByTestId('rest'));
  await waitFor(() => expect(nextVisit.getByTestId('vision.first')).toBeTruthy());
  act(() => useMilestoneCelebrationStore.setState({ queue: [{ key: 'during' } as never] }));
  expect(nextVisit.queryByTestId('vision.first')).toBeNull();
  nextVisit.unmount();
  useMilestoneCelebrationStore.setState({ queue: [] });
});

it('scrolls to the saved scene once the board is ready, including a partially hidden print', async () => {
  const scroll = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
  const viewport = jest.spyOn(measurements, 'measureTeachingTarget').mockResolvedValue({ x: 0, y: 20, width: 400, height: 700 });
  mockPhotoRect.mockResolvedValue({ x: 10, y: 600, width: 150, height: 220 });
  try {
    const view = render(<V2SavedVision {...base} teachingEnabled={false} tiles={tiles} arrivingSceneId="s2" arrivedFrom={['s1']} />);
    const scroller = view.UNSAFE_getByType(ScrollView);
    fireEvent(scroller, 'layout', { nativeEvent: { layout: { height: 700 } } });
    fireEvent(scroller, 'contentSizeChange', 400, 1500);
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.press(view.getByTestId('rest'));
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect(mockPhotoRect).toHaveBeenCalledWith('s2');
    const offset = scroll.mock.calls[0][0] as { y: number };
    expect(offset.y).toBeGreaterThan(0);
    expect(offset.y).toBeLessThanOrEqual(800);
    fireEvent.press(view.getByTestId('focus'));
    fireEvent.press(view.getByTestId('rest'));
    expect(scroll).toHaveBeenCalledTimes(1);
  } finally {
    scroll.mockRestore();
    viewport.mockRestore();
  }
});
