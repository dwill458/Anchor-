import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AppState, BackHandler, type AppStateStatus } from 'react-native';
import AnchorCreationFlowScreen from '../AnchorCreationFlowScreen';
import type { FlowFrameSource } from '../FlowCanvas';

let mockGetFrame: () => FlowFrameSource;
let mockNow = 100;
let mockAppState: (state: AppStateStatus) => void;
let mockBack: () => boolean;
const mockGoBack = jest.fn();
const mockPopToTop = jest.fn();
let mockFromOnboarding = false;
let mockSaved: (result: unknown) => void;
const mockFirstRunStep = jest.fn();
const mockSetPending = jest.fn();
const mockPendingDraft = { tempAnchorId: 'first-anchor', requiresAccountGate: false };
jest.mock('@/config/v2FeatureFlag', () => ({ isAnchorV2Enabled: () => true }));
jest.mock('@/stores/v2/firstRunStore', () => ({ useFirstRunStore: { getState: () => ({ setStep: mockFirstRunStep }) } }));
const mockGenerate = jest.fn();
const mockPlay = jest.fn();
const mockStop = jest.fn();
const mockBedStop = jest.fn();
const mockImpact = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: mockGoBack, popToTop: mockPopToTop }),
  useRoute: () => ({ params: { intentionText: 'Stay calm under pressure', category: 'custom', source: 'typed', fromOnboarding: mockFromOnboarding } }),
}));
jest.mock('../FlowCanvas', () => ({ FlowCanvas: (props: { getFrame: () => FlowFrameSource }) => { mockGetFrame = props.getFrame; return null; } }));
jest.mock('../flowFonts', () => ({ useFlowFonts: () => ({ measure: require('./recordingPainter').fakeMeasure }) }));
jest.mock('../components/StyleScene', () => ({ StyleScene: ({ step }: { step: { commit: () => void } }) => {
  const { Pressable, Text } = require('react-native');
  return <Pressable onPress={step.commit}><Text>Commit Alloy</Text></Pressable>;
} }));
jest.mock('../useStyleStep', () => ({ useStyleStep: ({ onCommit }: { onCommit: (id: string) => boolean }) => ({ commit: () => onCommit('alloy'), reset: jest.fn() }) }));
jest.mock('../useChooseController', () => ({ useChooseController: () => ({ phase: 'choosing', holdActive: false }) }));
jest.mock('../components/ChooseScene', () => ({ ChooseScene: () => null }));
jest.mock('../components/FpsProbe', () => ({ FpsProbe: () => null, fpsSegment: jest.fn() }));
jest.mock('@/hooks/useHighRefreshRate', () => ({ useHighRefreshRate: jest.fn() }));
jest.mock('@/hooks/useAudio', () => ({ useAudio: jest.fn() }));
jest.mock('@/hooks/useReduceMotionEnabled', () => ({ useCreationReduceMotion: () => true }));
jest.mock('@/hooks/useTrialStatus', () => ({ useTrialStatus: () => ({ hasActiveEntitlement: true, entitlementReady: true }) }));
jest.mock('@/hooks/useSaveAnchor', () => ({ useSaveAnchor: (_input: unknown, routing: { onSaved: (result: unknown) => void }) => { mockSaved = routing.onSaved; return { saveAnchor: jest.fn() }; } }));
jest.mock('@/components/notifications', () => ({ DailyReminderPrompt: () => null }));
jest.mock('@/navigation/v2/creationHandoff', () => ({ handOffToHome: jest.fn(), prepareHomeArrival: jest.fn() }));
jest.mock('@/services/AnchorGenerationService', () => ({ AnchorGenerationService: { generate: (...args: unknown[]) => mockGenerate(...args) } }));
jest.mock('@/services/CreationSounds', () => ({ playCreationSound: (...args: unknown[]) => mockPlay(...args) }));
jest.mock('@/services/NodeToneService', () => ({ NodeToneService: { prepare: jest.fn(), play: jest.fn(), release: jest.fn() } }));
jest.mock('@/services/FrictionAnalytics', () => ({ FrictionAnalytics: { stepViewed: jest.fn(), stepCompleted: jest.fn(), flowRetry: jest.fn() } }));
jest.mock('@/utils/haptics', () => ({ safeHaptics: { impact: (...args: unknown[]) => mockImpact(...args) } }));
jest.mock('@/stores/authStore', () => ({ useAuthStore: Object.assign((select: (s: unknown) => unknown) => select({ anchorCount: 0, isAuthenticated: false, user: null }), { getState: () => ({ pendingFirstAnchorDraft: mockPendingDraft, setPendingFirstAnchorDraft: mockSetPending }) }) }));

function advanceFrames(seconds: number) {
  act(() => {
    for (let i = 0; i < Math.ceil(seconds / 0.05); i += 1) {
      mockNow += 50;
      jest.advanceTimersByTime(50);
      mockGetFrame();
    }
  });
}

/** Frames until `done` holds for a frame (or the cap passes); returns every frame seen. */
function advanceUntil(done: (source: FlowFrameSource) => boolean, maxSeconds = 40): FlowFrameSource[] {
  const seen: FlowFrameSource[] = [];
  act(() => {
    for (let i = 0; i < maxSeconds / 0.05; i += 1) {
      mockNow += 50;
      jest.advanceTimersByTime(50);
      const source = mockGetFrame();
      seen.push(source);
      if (done(source)) return;
    }
  });
  return seen;
}

/** Typed anchors choose their style right after the handoff: "Form it" starts generation there. */
function commit() {
  render(<AnchorCreationFlowScreen />);
  advanceFrames(2);
  fireEvent.press(screen.getByText('Commit Alloy'));
}

/** Commit, then let the ritual play out until the Form beat (the fallback wait) takes over. */
function commitAndPlayRitual() {
  commit();
  advanceUntil((source) => source.frame.kind === 'form');
}

describe('Form wait wiring', () => {
  beforeEach(() => {
    jest.useFakeTimers(); jest.setSystemTime(100_000); mockFromOnboarding = false;
    jest.clearAllMocks(); mockNow = 100;
    mockGenerate.mockImplementation(() => new Promise(() => {}));
    mockPlay.mockImplementation((key: string) => ({ stop: key === 'formBed' ? mockBedStop : mockStop }));
    AppState.currentState = 'active';
    jest.spyOn(performance, 'now').mockImplementation(() => mockNow);
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
      mockAppState = handler; return { remove: jest.fn() };
    });
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      mockBack = handler as () => boolean; return { remove: jest.fn() };
    });
  });
  afterEach(() => { cleanup(); jest.clearAllTimers(); jest.restoreAllMocks(); jest.useRealTimers(); });

  it('continues onboarding to account saving after the seal, preserving the pending Anchor', () => {
    mockFromOnboarding = true;
    render(<AnchorCreationFlowScreen />);
    act(() => mockSaved({ anchorId: 'first-anchor', input: {} }));
    expect(mockSetPending).toHaveBeenCalledWith({ ...mockPendingDraft, requiresAccountGate: true });
    expect(mockFirstRunStep).toHaveBeenCalledWith('auth');
    expect(mockPopToTop).toHaveBeenCalledTimes(1);
    expect(require('@/navigation/v2/creationHandoff').handOffToHome).not.toHaveBeenCalled();
  });

  it('fires generation the moment "Form it" is tapped, before Distill, with no Form-beat sound', () => {
    commit();
    expect(mockGenerate).toHaveBeenCalledTimes(1);
    expect(mockGenerate.mock.calls[0][0].styleChoice).toBeDefined();
    // The ritual is on screen (UI-thread renderer), not the Form beat.
    let source!: FlowFrameSource;
    act(() => { mockNow += 50; source = mockGetFrame(); });
    expect(source.ui).toBe(true);
    expect(mockPlay).not.toHaveBeenCalledWith('formBed', undefined, { loop: true });
    expect(mockPlay).not.toHaveBeenCalledWith('bloom');
  });

  it('skips the Form beat with a warm dissolve when both Forms are ready by the end of the ritual', async () => {
    mockGenerate.mockResolvedValue({ variations: ['data:image/png;base64,YQ==', 'data:image/png;base64,Yg=='] });
    commit();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const frames = advanceUntil((source) => source.key === 'choose-rest');
    const kinds = new Set(frames.map((source) => source.frame.kind));
    expect(kinds.has('dissolve')).toBe(true);
    expect(kinds.has('form')).toBe(false);
    expect(mockPlay).not.toHaveBeenCalledWith('formBed', undefined, { loop: true });
    expect(mockPlay).not.toHaveBeenCalledWith('bloom');
    expect(frames[frames.length - 1].key).toBe('choose-rest');
  });

  it('asks before abandoning a live render during the ritual', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    commit();
    advanceFrames(1);
    act(() => { expect(mockBack()).toBe(true); });
    expect(alert).toHaveBeenCalledTimes(1);
    expect(mockGoBack).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0][2] as Array<{ text: string; onPress?: () => void }>;
    act(() => buttons.find((b) => b.text === 'Leave')?.onPress?.());
    expect(mockGoBack).toHaveBeenCalledTimes(1);
    expect(mockGenerate.mock.calls[0][0].signal.aborted).toBe(true);
  });

  it('hides back through 12 seconds of the fallback Form beat, then asks before aborting', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    commitAndPlayRitual();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    act(() => { expect(mockBack()).toBe(true); jest.advanceTimersByTime(11_999); });
    expect(mockGoBack).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(1));
    expect(screen.getByRole('button', { name: 'Back' }).props.accessibilityState.disabled).toBe(false);
    act(() => { mockBack(); });
    expect(alert).toHaveBeenCalledTimes(1);
    const buttons = alert.mock.calls[0][2] as Array<{ text: string; onPress?: () => void }>;
    act(() => buttons.find((b) => b.text === 'Leave')?.onPress?.());
    expect(mockGoBack).toHaveBeenCalledTimes(1);
    expect(mockGenerate.mock.calls[0][0].signal.aborted).toBe(true);
  });

  it('renders Retry at 45 seconds without a canvas or unrelated render, and resets on retry', () => {
    commitAndPlayRitual();
    act(() => jest.advanceTimersByTime(44_999));
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    act(() => jest.advanceTimersByTime(1));
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(mockGenerate).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('shows a failure from under the ritual at its end, with no craft events, and preserves Back to Style', async () => {
    mockGenerate.mockRejectedValue({ kind: 'generic' });
    commit();
    await act(async () => { await Promise.resolve(); });
    advanceUntil((source) => source.frame.kind === 'form');
    // The Form bed never started: the request failed before the Form beat existed.
    expect(mockPlay).not.toHaveBeenCalledWith('formBed', undefined, { loop: true });
    expect(screen.getByText('Generation paused')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back' }).props.accessibilityState.disabled).toBe(false);
    mockPlay.mockClear(); mockImpact.mockClear();
    advanceFrames(8);
    expect(mockPlay).not.toHaveBeenCalled(); expect(mockImpact).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Back to style' }));
    expect(screen.getByText('Commit Alloy')).toBeTruthy();
  });

  it('keeps the forming clock moving while handing off to Choose', async () => {
    let resolve!: (value: unknown) => void;
    mockGenerate.mockImplementation(() => new Promise((done) => { resolve = done; }));
    commitAndPlayRitual();
    advanceFrames(6);
    await act(async () => { resolve({ variations: ['data:image/png;base64,YQ=='] }); });
    const frames: FlowFrameSource[] = [];
    act(() => {
      for (let i = 0; i < 5; i += 1) {
        mockNow += 50;
        frames.push(mockGetFrame());
      }
    });
    const times = frames.flatMap((source) => source.frame.kind === 'form' ? [source.frame.form.tf] : []);
    expect(times.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < times.length; i += 1) expect(times[i]).toBeGreaterThan(times[i - 1]);
  });

  it('runs craft cues with Reduce Motion, stops sound in background, and settles once', async () => {
    let resolve!: (value: unknown) => void;
    mockGenerate.mockImplementation(() => new Promise((done) => { resolve = done; }));
    commitAndPlayRitual();
    expect(mockPlay).toHaveBeenCalledWith('formBed', undefined, { loop: true });
    mockPlay.mockClear(); mockImpact.mockClear();
    advanceFrames(6);
    expect(mockImpact).toHaveBeenCalledWith('light'); expect(mockImpact).toHaveBeenCalledWith('medium');
    expect(mockPlay).toHaveBeenCalledWith('formTick', 0.30);
    act(() => mockAppState('background'));
    expect(mockStop).toHaveBeenCalled();
    expect(mockBedStop).toHaveBeenCalledWith(300);
    mockPlay.mockClear(); mockImpact.mockClear();
    advanceFrames(4);
    expect(mockPlay).not.toHaveBeenCalled(); expect(mockImpact).not.toHaveBeenCalled();
    act(() => mockAppState('active'));
    await act(async () => { resolve({ variations: ['data:image/png;base64,YQ=='] }); });
    expect(screen.getByRole('button', { name: 'Back' }).props.accessibilityState.disabled).toBe(false);
    advanceFrames(2);
    expect(mockPlay.mock.calls.filter(([key]) => key === 'formSettle')).toEqual([['formSettle', 0.35]]);
    expect(mockImpact).toHaveBeenCalledWith('medium');
    mockPlay.mockClear(); advanceFrames(4);
    expect(mockPlay).not.toHaveBeenCalled();
  });

  it('fades the Form bed when the wait settles', async () => {
    let resolve!: (value: unknown) => void;
    mockGenerate.mockImplementation(() => new Promise((done) => { resolve = done; }));
    commitAndPlayRitual();
    expect(mockPlay).toHaveBeenCalledWith('formBed', undefined, { loop: true });
    advanceFrames(6);
    await act(async () => { resolve({ variations: ['data:image/png;base64,YQ=='] }); });
    advanceFrames(2);
    expect(mockBedStop).toHaveBeenCalledWith(300);
  });

  it('fades the Form bed on unmount', () => {
    commitAndPlayRitual();
    expect(mockPlay).toHaveBeenCalledWith('formBed', undefined, { loop: true });
    cleanup();
    expect(mockBedStop).toHaveBeenCalledWith(300);
  });
});
