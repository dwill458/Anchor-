jest.mock('react-native-reanimated', () => {
  const actual = require('@/__tests__/mocks/reactNativeReanimated').default;
  return { __esModule: true, ...actual };
});

const mockCircularAnchorProps = jest.fn();
jest.mock('@/components/v2/anchor/CircularAnchorRenderer', () => {
  const { View } = require('react-native');
  return {
    CircularAnchorRenderer: (props: Record<string, unknown>) => {
      mockCircularAnchorProps(props);
      return <View testID="intake-anchor-svg" />;
    },
  };
});

const mockSend = jest.fn(() => true);
const mockAsk = {
  state: {
    status: 'ready' as const,
    conversationId: 'conv-1',
    mode: 'CREATE' as const,
    messages: [] as any[],
    draft: null,
    turn: 'idle' as const,
    stage: null,
    error: null,
    openingFailed: false,
  },
  send: mockSend,
  retry: jest.fn(),
  cancel: jest.fn(),
  reload: jest.fn(),
  markAction: jest.fn(),
  syncActions: jest.fn(),
  suggestions: [] as string[],
  requestPhoto: null,
  planInput: null as any,
  busy: false,
};

jest.mock('@/hooks/v2/chart/useAskChart', () => ({
  useAskChart: () => mockAsk,
}));

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ChartCreationAsk, toSentenceCase } from '../ChartCreationAsk';

const makeMsg = (overrides: Record<string, unknown>) => ({
  id: 'm1',
  key: 'm1',
  role: 'ASSISTANT',
  text: 'Where are you starting from?',
  question: 'Where are you starting from?',
  chips: ['Renting', 'Own a home', 'Living with family', 'Other'],
  multiSelect: false,
  readyToBuild: false,
  readyToPlan: false,
  planInput: null,
  createdAt: '2026-12-09T00:00:00Z',
  attachments: [],
  suggestions: [],
  requestPhoto: null,
  action: null,
  actionUnavailable: false,
  skill: null,
  status: 'sent',
  animate: false,
  ...overrides,
});

describe('ChartCreationAsk (one-question intake)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAsk.state = { ...mockAsk.state, status: 'ready', messages: [], error: null };
    mockAsk.planInput = null;
    mockAsk.busy = false;
  });

  it('renders 152px real Anchor medallion with Thread Strength aura, Intention + Vision context, sentence-case chips, and enables Continue', () => {
    mockAsk.state.messages = [
      makeMsg({
        id: 'm1',
        question: 'What do you already have working for you?',
        chips: ['some savings', 'stable income', 'good credit', 'starting fresh'],
        multiSelect: true,
      }),
    ];
    const onBack = jest.fn();
    const screen = render(
      <ChartCreationAsk
        anchorId="a1"
        identity={{ intention: 'I am present with the people I love', category: 'relationships' }}
        anchorArt={{ svg: '<svg/>', imageUrl: null, category: 'relationships', expression: null }}
        threadStrength={64}
        vision={{ imageUrl: null, title: 'Warm evenings', description: 'Dinner every night with phones away.' }}
        reducedMotion
        onBack={onBack}
        onPlan={jest.fn()}
      />
    );

    expect(screen.getByTestId('ask-intake-coin')).toBeTruthy();
    expect(mockCircularAnchorProps).toHaveBeenCalledWith(
      expect.objectContaining({
        size: 152,
        appearance: 'paper',
        category: 'relationships',
        aura: expect.objectContaining({
          anchorId: 'a1',
          threadStrength: 64,
          isThinking: false,
        }),
      })
    );
    expect(screen.getByTestId('ask-intake-category').props.children).toBe('RELATIONSHIPS');
    expect(screen.getByText('I am present with the people I love')).toBeTruthy();
    expect(screen.getByTestId('ask-intake-vision')).toBeTruthy();
    expect(screen.getByText('Question 1')).toBeTruthy();
    expect(screen.getByText('Some savings')).toBeTruthy();
    expect(screen.getByText('Good credit')).toBeTruthy();
    expect(screen.getByText('Select all that apply.')).toBeTruthy();
    expect(screen.getByTestId('ask-intake-continue').props.accessibilityState.disabled).toBe(true);

    // Multi-select two chips (normalized to sentence case)
    fireEvent.press(screen.getByTestId('ask-chip-0'));
    fireEvent.press(screen.getByTestId('ask-chip-2'));
    expect(screen.getByTestId('ask-intake-continue').props.accessibilityState.disabled).toBe(false);

    fireEvent.press(screen.getByTestId('ask-intake-continue'));
    expect(mockSend).toHaveBeenCalledWith('Some savings; Good credit');

    // On Question 1, back exits the intake flow
    fireEvent.press(screen.getByTestId('ask-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('normalizes chip casing and shows calm thinking status while fetching between turns', () => {
    expect(toSentenceCase('easily distracted')).toBe('Easily distracted');
    mockAsk.busy = true;
    mockAsk.state.messages = [makeMsg({ id: 'm1' })];
    const screen = render(
      <ChartCreationAsk
        anchorId="a1"
        identity={{ intention: 'Buy a home', category: 'desire' }}
        anchorArt={{ svg: '<svg/>', imageUrl: null, category: 'desire', expression: null }}
        threadStrength={40}
        reducedMotion
        onBack={jest.fn()}
        onPlan={jest.fn()}
      />
    );

    expect(screen.getByTestId('ask-intake-thinking-status')).toBeTruthy();
    expect(screen.getByText('Tailoring your next question...')).toBeTruthy();
    expect(mockCircularAnchorProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        aura: expect.objectContaining({
          threadStrength: 40,
          isThinking: true,
        }),
      })
    );
  });

  it('allows custom text escape hatch to enable Continue even with no chips selected', () => {
    mockAsk.state.messages = [makeMsg({ id: 'm1' })];
    const screen = render(
      <ChartCreationAsk
        anchorId="a1"
        identity={{ intention: 'Buy a home', category: 'desire' }}
        anchorArt={null}
        reducedMotion
        onBack={jest.fn()}
        onPlan={jest.fn()}
      />
    );

    fireEvent.changeText(screen.getByTestId('ask-intake-custom-input'), 'Relocating next month');
    expect(screen.getByTestId('ask-intake-continue').props.accessibilityState.disabled).toBe(false);
    fireEvent.press(screen.getByTestId('ask-intake-continue'));
    expect(mockSend).toHaveBeenCalledWith('Relocating next month');
  });

  it('steps back to previous question on Question 2 instead of exiting, and renders clean 1-line handoff on readyToBuild', () => {
    const onBack = jest.fn();
    const onPlan = jest.fn();
    mockAsk.state.messages = [
      makeMsg({ id: 'm1', question: 'First question?' }),
      makeMsg({ id: 'm2', question: 'Second question?' }),
    ];
    const screen = render(
      <ChartCreationAsk
        anchorId="a1"
        identity={{ intention: 'Buy a home', category: 'desire' }}
        anchorArt={null}
        reducedMotion
        onBack={onBack}
        onPlan={onPlan}
      />
    );

    expect(screen.getByText('Question 2')).toBeTruthy();
    expect(screen.getByText('Second question?')).toBeTruthy();

    fireEvent.press(screen.getByTestId('ask-back'));
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByText('Question 1')).toBeTruthy();
    expect(screen.getByText('First question?')).toBeTruthy();

    // Now test clean 1-line handoff
    mockAsk.state.messages = [
      ...mockAsk.state.messages,
      makeMsg({
        id: 'm3',
        question: 'Got it — I have enough to map your route.',
        chips: [],
        readyToBuild: true,
        planInput: { actualStartingPoint: 'Renting', startingContext: null, photoAssetIds: [] },
      }),
    ];
    mockAsk.planInput = { actualStartingPoint: 'Renting', startingContext: null, photoAssetIds: [] };
    screen.rerender(
      <ChartCreationAsk
        anchorId="a1"
        identity={{ intention: 'Buy a home', category: 'desire' }}
        anchorArt={null}
        reducedMotion
        onBack={onBack}
        onPlan={onPlan}
      />
    );

    expect(screen.getByTestId('ask-intake-handoff')).toBeTruthy();
    expect(screen.getByText('Got it — I have enough to map your route.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('ask-build-route'));
    expect(onPlan).toHaveBeenCalledWith(
      { actualStartingPoint: 'Renting', startingContext: null, photoAssetIds: [] },
      'assistant_ready',
    );
  });
});
