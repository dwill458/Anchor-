import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { VisionBoardPhoto } from '../VisionBoardPhoto';
import { planCaption } from '../visionCaptionLayout';
import { composeVisionBoard } from '../visionBoardComposition';
import type { V2VisionTile } from '@/adapters/v2/vision';

const mockGestures: Record<string, any> = {};
jest.mock('react-native-gesture-handler', () => {
  const make = (kind: string) => {
    const callbacks: Record<string, any> = {};
    const gesture: any = new Proxy(callbacks, { get: (target, key: string) => {
      if (key === 'callbacks') return target;
      return (value: any) => { target[key] = value; return gesture; };
    } });
    mockGestures[kind] = gesture;
    return gesture;
  };
  return { GestureDetector: ({ children }: any) => children, Gesture: {
    Pan: () => make('pan'), Tap: () => make('tap'), LongPress: () => make('hold'),
    Race: (...items: any[]) => items, Simultaneous: (...items: any[]) => items,
  } };
});
jest.mock('react-native-reanimated', () => ({
  ...require('@/__tests__/mocks/reactNativeReanimated').default, runOnJS: (fn: any) => fn,
}));
let mockFocalFrame: any = null;
jest.mock('../../VisionPhotograph', () => ({ VisionPhotograph: (props: any) => {
  const { Image } = require('react-native');
  mockFocalFrame = props.focalFrame;
  return <Image {...props} testID="board-image" />;
} }));
jest.mock('../../VisionImageEdge', () => ({ VisionImageEdge: () => null }));

const REST = 1 / 1.7;
/** A print as the board lays it out: scene px, at renderScale 1.7. */
const rectFor = (displayWidth: number, aspect: number) => ({ x: 0, y: 0, width: displayWidth / REST, height: displayWidth / REST / aspect, rotation: 0, zIndex: 1, frame: 0 });
const sharedFor = (rect: any): any => ({ order: { value: ['p1'] }, slots: { value: [rect] }, dragging: { value: '' }, cameraScale: { value: REST }, layoutVersion: { value: 0 } });

function mount(caption: string | undefined, rect: any, extra: Record<string, unknown> = {}) {
  return render(<VisionBoardPhoto sceneId="p1" testID="photo" imageUrl="https://x.test/a.jpg" caption={caption} accessibilityLabel="Photo" initialRect={rect}
    entering={false} exiting={false} shared={sharedFor(rect)} reduceMotion interactive dragEnabled={false} materialMode="photographic" displayScale={REST}
    onCaptionEdit={jest.fn()} {...extra} />);
}
const captionStyle = (view: ReturnType<typeof render>) => StyleSheet.flatten(view.getByTestId('photo-caption').props.style);

describe('caption readability on the Vision board', () => {
  it('draws a shared Scrapbook caption above the elevated paper in Android captures', () => {
    const composition = composeVisionBoard({ tiles: [{ id:'p1',sceneId:'p1',imageUrl:'https://x.test/a.jpg',caption:'A future worth seeing',prompt:null,sortOrder:0,isHero:true }], boardLayout:'SCRAPBOOK',width:366 });
    const slot = composition.layout.photos[0];
    const view = mount('A future worth seeing', rectFor(slot.width*366,slot.aspectRatio), { treatment:slot.treatment,captionLayout:slot.caption,compositionWidth:366/REST,interactive:false });
    expect(StyleSheet.flatten(view.getByTestId('photo-shared-caption').props.style).elevation).toBeGreaterThan(5);
  });
  // DEFERRED: Classic slot 3 is a pinned print now (D1), so it has no polaroid aperture to keep.
  it.skip('keeps Classic slot 3 original .64 aperture without a caption and uses .72 when captioned', () => {
    const photographs: V2VisionTile[] = Array.from({ length: 4 }, (_, i) => ({
      id: `p${i}`, sceneId: `p${i}`, imageUrl: `https://cdn.test/${i}.jpg`, prompt: null,
      caption: null, slotIndex: i, sortOrder: i, isHero: i === 0,
    }));
    for (const [caption, expectedHeight, expectedBottom] of [[undefined, .64, .7], ['My saved caption', .72, .78]] as const) {
      const input = photographs.map((tile, i) => ({ ...tile, caption: i === 3 ? caption : null }));
      const composition = composeVisionBoard({ tiles: input, boardLayout: 'CLASSIC', width: 366 });
      const slot = composition.layout.photos[3];
      expect(slot.apertureBottom).toBe(expectedBottom);
      const rect = rectFor(slot.width * 366, slot.aspectRatio);
      const view = mount(caption, rect, { sceneId: 'p3', frameVariant: 'wide-bottom', treatment: slot.treatment,
        apertureBottom: slot.apertureBottom, captionLayout: slot.caption, compositionWidth: 366 / REST });
      expect(mockFocalFrame.windowHeight.value / rect.height).toBeCloseTo(expectedHeight, 8);
      view.unmount();
    }
  });
  it.each([['hero', 0.64 * 374, 1.18], ['flank', 0.34 * 374, 1.05], ['320pt phone flank', 0.34 * 296, 1.05]])('shows a short caption at 14-16 displayed points on the %s print', (_name, displayWidth, aspect) => {
    const view = mount('I did it.', rectFor(displayWidth as number, aspect as number));
    const style = captionStyle(view);
    const displayed = style.fontSize * REST;
    expect(displayed).toBeGreaterThanOrEqual(14 - 1e-6); expect(displayed).toBeLessThanOrEqual(16 + 1e-6);
  });
  it('uses the sturdier handwriting, not the hairline script', () => {
    const view = mount('I did it.', rectFor(0.64 * 374, 1.18));
    expect(captionStyle(view).fontFamily).toBe('Caveat-SemiBold');
  });
  it('accounts for the camera scale: the scene font is the displayed size divided by it', () => {
    const rect = rectFor(0.64 * 374, 1.18), plan = planCaption('I did it.', 0.64 * 374, (0.64 * 374 / 1.18) * 0.22)!;
    expect(captionStyle(mount('I did it.', rect)).fontSize).toBeCloseTo(plan.fontSize / REST, 5);
  });
  it('wraps a long caption onto as many lines as it needs and never truncates it', () => {
    const long = 'We built the house with the big garden and the long table for everyone we love.';
    const view = mount(long, rectFor(0.34 * 374, 1.05));
    const text = view.getByTestId('photo-caption');
    expect(text.props.numberOfLines).toBeUndefined(); expect(text.props.ellipsizeMode).toBeUndefined();
    expect(text.props.children).toBe(long);
  });
  it('grows the paper under the print when the margin cannot hold the text, instead of clipping or covering the photograph', () => {
    const rect = rectFor(0.34 * 374, 1.05);
    const long = mount('We built the house with the big garden and the long table.', rect);
    const paper = long.getByTestId('photo-caption-paper');
    const plan = planCaption('We built the house with the big garden and the long table.', 0.34 * 374, (0.34 * 374 / 1.05) * 0.22)!;
    expect(plan.extra).toBeGreaterThan(0);
    expect(StyleSheet.flatten(paper.props.style).height).toBeCloseTo(rect.height * 0.22 + plan.extra / REST + 0.5, 3);
    // It is the frame's own bottom margin, stretched, starting where the photograph window ends.
    expect(StyleSheet.flatten(paper.props.style).top).toBeCloseTo(rect.height * 0.78 - 0.5, 3);
  });
  it('adds no paper when the caption fits the margin', () => {
    const view = mount('Home.', rectFor(0.64 * 374, 1.18));
    expect(view.queryByTestId('photo-caption-paper')).toBeNull();
  });
  it('stays legible and inside its box on a rotated print', () => {
    const view = mount('Sunday mornings.', { ...rectFor(0.34 * 374, 1.05), rotation: 4 });
    expect(captionStyle(view).fontSize * REST).toBeGreaterThanOrEqual(14 - 1e-6);
  });
  it('invites a caption on an empty one, and an empty caption adds no paper', () => {
    const view = mount(undefined, rectFor(0.34 * 374, 1.05));
    expect(view.getByText('Add caption')).toBeTruthy(); expect(view.queryByTestId('photo-caption-paper')).toBeNull();
  });
  it('leaves Visualize and the share image exactly as they were: the thin script on one line, at the old size', () => {
    const rect = rectFor(0.34 * 374, 1.05);
    const view = render(<VisionBoardPhoto sceneId="p1" testID="photo" imageUrl="https://x.test/a.jpg" caption="A long caption that stays on one line" accessibilityLabel="Photo"
      initialRect={rect} entering={false} exiting={false} shared={sharedFor(rect)} reduceMotion interactive dragEnabled={false} materialMode="photographic" onCaptionEdit={jest.fn()} />);
    const text = view.getByTestId('photo-caption');
    expect(text.props.numberOfLines).toBe(1);
    expect(StyleSheet.flatten(text.props.style)).toMatchObject({ fontFamily: 'Allison-Regular', fontSize: 15 });
    expect(view.queryByTestId('photo-caption-paper')).toBeNull();
  });
});

describe('torn and thin editorial prints', () => {
  const rect = rectFor(0.43 * 374, 0.76);
  it('carry a caption on a paper label in the same readable handwriting, and stay clean without one', () => {
    const withCaption = mount('My baby at the gym', rect, { treatment: 'torn' });
    expect(withCaption.getByTestId('photo-caption-label')).toBeTruthy();
    expect(captionStyle(withCaption).fontFamily).toBe('Caveat-SemiBold');
    expect(captionStyle(withCaption).fontSize * REST).toBeGreaterThanOrEqual(14 - 1e-6);
    expect(withCaption.queryByTestId('photo-caption-paper')).toBeNull();
    const bare = mount(undefined, rect, { treatment: 'print' });
    expect(bare.queryByText('Add caption')).toBeNull(); expect(bare.queryByTestId('photo-caption-label')).toBeNull();
  });
  it('keeps the label editable', () => {
    const onCaptionEdit = jest.fn();
    const view = mount('Cole concert', rect, { treatment: 'print', onCaptionEdit });
    fireEvent.press(view.getByTestId('vision-board-photo-p1-caption-edit'));
    expect(onCaptionEdit).toHaveBeenCalledWith('p1');
  });
  it('keeps the whole photograph until the person sets a position, then covers the window from their focal point', () => {
    mount('x', rect, { treatment: 'torn' });
    expect(mockFocalFrame).toBeUndefined();
    mount('x', rect, { treatment: 'torn', focal: { x: 0.4, y: 0.2 } });
    expect(mockFocalFrame).toBeTruthy();
  });
});

describe('repositioning', () => {
  const FRAME_WINDOW = { width: 100, height: 100 };
  function mountForPan(onFocalCommit: jest.Mock, onDragActive = jest.fn(), focal: any = null) {
    const rect = { x: 0, y: 0, width: FRAME_WINDOW.width / 0.88, height: FRAME_WINDOW.height / 0.72, rotation: 0, zIndex: 1, frame: 0 };
    const view = render(<VisionBoardPhoto sceneId="p1" testID="photo" imageUrl="https://x.test/a.jpg" accessibilityLabel="Photo" initialRect={rect}
      entering={false} exiting={false} shared={sharedFor(rect)} reduceMotion interactive dragEnabled={false} materialMode="photographic" displayScale={REST}
      repositioning focal={focal} onFocalCommit={onFocalCommit} onDragActive={onDragActive} />);
    // The picture has loaded: a 2:3 portrait in a square window overflows vertically by half a window.
    act(() => { mockFocalFrame.aspect.value = 2 / 3; });
    return { view, rect };
  }
  it('dragging the picture down shows more of its top, within the window, and saves where it ends', () => {
    const onFocalCommit = jest.fn(), onDragActive = jest.fn();
    mountForPan(onFocalCommit, onDragActive, { x: 0.5, y: 0.5 });
    act(() => {
      mockGestures.pan.callbacks.onBegin();
      mockGestures.pan.callbacks.onStart();
      // The scene is drawn at 1 / REST times the screen, so 20 screen points is 20 / REST scene px... the finger value is in screen points.
      mockGestures.pan.callbacks.onUpdate({ translationX: 40, translationY: 20 * REST });
      mockGestures.pan.callbacks.onFinalize({}, true);
    });
    expect(onDragActive).toHaveBeenCalledWith(true); expect(onDragActive).toHaveBeenLastCalledWith(false);
    expect(onFocalCommit).toHaveBeenCalledTimes(1);
    const [, focal] = onFocalCommit.mock.calls[0];
    expect(focal.y).toBeLessThan(0.5); expect(focal.y).toBeGreaterThanOrEqual(0);
    expect(focal.x).toBe(0.5);                      // a portrait in a square window has no horizontal overflow to move along
  });
  it('clamps at the edges so a long drag can never reveal blank paper', () => {
    const onFocalCommit = jest.fn();
    mountForPan(onFocalCommit, jest.fn(), { x: 0.5, y: 0.5 });
    act(() => {
      mockGestures.pan.callbacks.onBegin(); mockGestures.pan.callbacks.onStart();
      mockGestures.pan.callbacks.onUpdate({ translationX: 0, translationY: 5000 });
      mockGestures.pan.callbacks.onFinalize({}, true);
    });
    expect(onFocalCommit.mock.calls[0][1].y).toBe(0);
    act(() => {
      mockGestures.pan.callbacks.onBegin(); mockGestures.pan.callbacks.onStart();
      mockGestures.pan.callbacks.onUpdate({ translationX: 0, translationY: -5000 });
      mockGestures.pan.callbacks.onFinalize({}, true);
    });
    expect(onFocalCommit.mock.calls[1][1].y).toBe(1);
  });
  it('a touch that never moves saves nothing, so the automatic position is not frozen by accident', () => {
    const onFocalCommit = jest.fn();
    mountForPan(onFocalCommit);
    act(() => { mockGestures.pan.callbacks.onBegin(); mockGestures.pan.callbacks.onFinalize({}, true); });
    expect(onFocalCommit).not.toHaveBeenCalled();
  });
  it('starts from the automatic position when nothing has been saved', () => {
    const onFocalCommit = jest.fn();
    mountForPan(onFocalCommit);
    act(() => {
      mockGestures.pan.callbacks.onBegin(); mockGestures.pan.callbacks.onStart();
      mockGestures.pan.callbacks.onUpdate({ translationX: 0, translationY: -1 });
      mockGestures.pan.callbacks.onFinalize({}, true);
    });
    // Automatic for a 2:3 photograph is near the top; a one-point upward drag moves just below that, not to a stray value.
    expect(onFocalCommit.mock.calls[0][1].y).toBeGreaterThan(0.05); expect(onFocalCommit.mock.calls[0][1].y).toBeLessThan(0.2);
  });
  it('lays the photograph out through the focal frame, upper-biased by default', () => {
    mountForPan(jest.fn());
    expect(mockFocalFrame.focalY.value).toBe(-1);   // "automatic": resolved to the upper-biased position at draw time
  });
});

describe('pinned print geometry and caption-band sync', () => {
  it('snaps frame and pinned caption band to the latest shared slot when scale changes before mount reaction settles', () => {
    const composition = composeVisionBoard({
      tiles: [{ id: 'p1', sceneId: 'p1', imageUrl: 'https://x.test/a.jpg', caption: 'My income grows because I create real value.', prompt: null, sortOrder: 0, slotIndex: 0, isHero: true }],
      boardLayout: 'CLASSIC',
      width: 360,
    });
    const slot = composition.layout.photos[0];
    const staleMountRect = { x: 10, y: 20, width: slot.width * 360 * 1.7, height: (slot.width * 360 * 1.7) / slot.aspectRatio, rotation: slot.rotation, zIndex: slot.zIndex, frame: 0 };
    const settledRect = { x: 8, y: 15, width: slot.width * 360 * 1.3, height: (slot.width * 360 * 1.3) / slot.aspectRatio, rotation: slot.rotation, zIndex: slot.zIndex, frame: 0 };
    const shared: any = {
      order: { value: ['p1'] },
      slots: { value: [settledRect] },
      dragging: { value: '' },
      cameraScale: { value: 1 / 1.3 },
      layoutVersion: { value: 1 },
      sceneScale: { value: 1.3 },
    };
    const view = render(
      <VisionBoardPhoto
        sceneId="p1"
        testID="photo"
        imageUrl="https://x.test/a.jpg"
        caption="My income grows because I create real value."
        accessibilityLabel="Photo"
        initialRect={staleMountRect}
        entering={false}
        exiting={false}
        shared={shared}
        reduceMotion
        interactive
        dragEnabled
        materialMode="photographic"
        treatment={slot.treatment}
        captionLayout={slot.caption}
        compositionWidth={360 * 1.3}
        displayScale={1 / 1.3}
        onCaptionEdit={jest.fn()}
      />,
    );
    const frameStyle = StyleSheet.flatten(view.getByTestId('photo').props.style);
    const bandStyle = StyleSheet.flatten(view.getByTestId('photo-caption-band').props.style);
    expect(frameStyle.width).toBeCloseTo(settledRect.width, 3);
    expect(frameStyle.height).toBeCloseTo(settledRect.height, 3);
    expect(bandStyle.width).toBeCloseTo(settledRect.width, 3);
    expect(bandStyle.top).toBeCloseTo(settledRect.height - 0.5, 3);
  });

  it('snaps frame and pinned caption band immediately when sceneScale changes after mount', () => {
    const Reanimated = require('react-native-reanimated');
    const composition = composeVisionBoard({
      tiles: [{ id: 'p1', sceneId: 'p1', imageUrl: 'https://x.test/a.jpg', caption: 'My income grows because I create real value.', prompt: null, sortOrder: 0, slotIndex: 0, isHero: true }],
      boardLayout: 'CLASSIC',
      width: 360,
    });
    const slot = composition.layout.photos[0];
    const highRect = { x: 10, y: 20, width: slot.width * 360 * 1.7, height: (slot.width * 360 * 1.7) / slot.aspectRatio, rotation: slot.rotation, zIndex: slot.zIndex, frame: 0 };
    const lowRect = { x: 8, y: 15, width: slot.width * 360 * 1.3, height: (slot.width * 360 * 1.3) / slot.aspectRatio, rotation: slot.rotation, zIndex: slot.zIndex, frame: 0 };
    const shared: any = {
      order: Reanimated.makeMutable(['p1']),
      slots: Reanimated.makeMutable([highRect]),
      dragging: Reanimated.makeMutable(''),
      cameraScale: Reanimated.makeMutable(1 / 1.7),
      layoutVersion: Reanimated.makeMutable(0),
      sceneScale: Reanimated.makeMutable(1.7),
    };
    const view = render(
      <VisionBoardPhoto
        sceneId="p1"
        testID="photo"
        imageUrl="https://x.test/a.jpg"
        caption="My income grows because I create real value."
        accessibilityLabel="Photo"
        initialRect={highRect}
        entering={false}
        exiting={false}
        shared={shared}
        reduceMotion={false}
        interactive
        dragEnabled
        materialMode="photographic"
        treatment={slot.treatment}
        captionLayout={slot.caption}
        compositionWidth={360 * 1.7}
        displayScale={1 / 1.7}
        onCaptionEdit={jest.fn()}
      />,
    );
    Reanimated.withTiming.mockClear();
    act(() => {
      shared.slots.value = [lowRect];
      shared.sceneScale.value = 1.3;
      shared.layoutVersion.value = 1;
    });
    const frameStyle = StyleSheet.flatten(view.getByTestId('photo').props.style);
    const bandStyle = StyleSheet.flatten(view.getByTestId('photo-caption-band').props.style);
    expect(frameStyle.width).toBeCloseTo(lowRect.width, 3);
    expect(frameStyle.height).toBeCloseTo(lowRect.height, 3);
    expect(bandStyle.width).toBeCloseTo(lowRect.width, 3);
    expect(bandStyle.top).toBeCloseTo(lowRect.height - 0.5, 3);
  });
});
