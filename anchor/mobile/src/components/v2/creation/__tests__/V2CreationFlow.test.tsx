import React from 'react';
import { CreationAuthError } from '@/services/CreationAuthError';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import { V2CreationFlow, sanitizeIntention, type V2CreationFlowProps } from '../V2CreationFlow';
import { useCreationStore, type CreationDraft } from '@/stores/v2/creationStore';
import { distillIntention } from '@/utils/sigil/distillation';
import { generateTrueSigil } from '@/utils/sigil/traditional-generator';
import { CATEGORY_TO_TIER } from '@/types';
import { CREATION_MAX_INTENTION_LENGTH } from '@/constants/v2/creation';
import { useCreationReduceMotion, useV2ReduceMotion } from '@/hooks/v2';

jest.mock('@/services/AnalyticsService', () => ({ AnalyticsService: { track: jest.fn() } }));
jest.mock('@/hooks/v2', () => ({
  ...jest.requireActual('@/hooks/v2'),
  useV2ReduceMotion: jest.fn(() => true),
  useCreationReduceMotion: jest.fn(() => true),
}));

const reduceMotion = useCreationReduceMotion as jest.MockedFunction<typeof useCreationReduceMotion>;

const INTENTION = 'I finish the project';
const LETTERS = distillIntention(INTENTION).finalLetters;
const STRUCTURE = generateTrueSigil(LETTERS, CATEGORY_TO_TIER.career, 'balanced').svg;
const CANDIDATES = [
  { imageUrl: 'https://assets.test/anchor-a.png', variationId: 'a', structurePreserved: true },
  { imageUrl: 'https://assets.test/anchor-b.png', variationId: 'b', structurePreserved: true },
];

const draftAt = (overrides: Partial<CreationDraft>): CreationDraft => ({
  draftId: 'creation-1', clientRequestId: 'create-request-1', intention: INTENTION, normalizedIntention: INTENTION,
  category: 'career', distilledLetters: LETTERS, structureType: 'focused', structureSvg: STRUCTURE, expression: 'original',
  generatedCandidates: [], selectedCandidateIndex: 0, generationState: 'idle', saveState: 'draft', saveAttempted: false,
  anchorPersisted: false, currentStep: 'reveal', updatedAt: new Date().toISOString(), ...overrides,
});

const seed = (draft: CreationDraft | null) => act(() => useCreationStore.setState({ draft }));
const current = () => useCreationStore.getState().draft!;

function setup(overrides: Partial<V2CreationFlowProps> = {}) {
  const props: V2CreationFlowProps = {
    saveAnchor: jest.fn(async () => ({ anchorId: 'server-anchor-1' })),
    generateExpression: jest.fn(async () => ({ candidates: CANDIDATES })),
    onComplete: jest.fn(), onExit: jest.fn(), onPaywall: jest.fn(), onSignIn: jest.fn(), ...overrides,
  };
  const screen = render(<V2CreationFlow {...props} />);
  const layoutStage = () => fireEvent(screen.getByTestId('creation-stage'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 420 } } });
  return { screen, props, layoutStage };
}

jest.setTimeout(20000);

beforeEach(() => {
  reduceMotion.mockReturnValue(true);
  act(() => useCreationStore.setState({ draft: null }));
});

describe('V2CreationFlow', () => {
  it('holds the stillness beat then advances without the old button', () => {
    jest.useFakeTimers(); seed(draftAt({ currentStep: 'reveal' }));
    const { screen } = setup();
    expect(screen.queryByTestId('reveal-continue')).toBeNull();
    act(() => jest.advanceTimersByTime(1499)); expect(current().currentStep).toBe('reveal');
    act(() => jest.advanceTimersByTime(1)); expect(current().currentStep).toBe('expression');
    jest.useRealTimers();
  });
  it('cancels automatic advance when the formation link is opened', () => {
    jest.useFakeTimers(); seed(draftAt({ currentStep: 'reveal' }));
    const { screen } = setup(); fireEvent.press(screen.getByTestId('reveal-how-formed'));
    act(() => jest.advanceTimersByTime(3000)); expect(current().currentStep).toBe('reveal');
    jest.useRealTimers();
  });
  it('starts at intention and preserves the established guidance', () => {
    const { screen } = setup();
    expect(screen.getByTestId('v2-creation-intention')).toBeTruthy();
    expect(screen.getByText('Every Anchor starts')).toBeTruthy();
    expect(screen.getByText('SHORT')).toBeTruthy();
    expect(screen.getByTestId('intention-input').props.placeholder).toBe('I am fully present with my work.');
    expect(screen.getByLabelText('Go back')).toBeTruthy();
  });

  it('offers editable intention suggestions from first-run discovery context', () => {
    const { screen } = setup({ suggestionContext: {
      category: 'career', desiredOutcome: 'More opportunity', desiredWhy: 'I want more freedom', desiredFriction: 'I overthink my next move',
    } });
    expect(screen.getByTestId('intention-suggestion-0').props.accessibilityLabel).toBe('Use suggestion: I am open to more opportunity in my career.');
    expect(screen.getByTestId('intention-suggestion-1').props.accessibilityLabel).toBe('Use suggestion: I am making room for more freedom in my career.');
    expect(screen.getByTestId('intention-suggestion-2').props.accessibilityLabel).toBe('Use suggestion: I trust myself to choose my next move.');
    fireEvent.press(screen.getByTestId('intention-suggestion-0'));
    expect(screen.getByTestId('intention-input').props.value).toBe('I am open to more opportunity in my career.');
    fireEvent.changeText(screen.getByTestId('intention-input'), 'I build a career with freedom');
    expect(screen.getByTestId('intention-input').props.value).toBe('I build a career with freedom');
    expect(screen.queryByText('I want to stop getting distracted.')).toBeNull();
  });

  it('sanitizes pasted intentions', () => {
    expect(sanitizeIntention('I lead\nwith calm')).toBe('I lead with calm');
    expect(sanitizeIntention('x'.repeat(CREATION_MAX_INTENTION_LENGTH + 20))).toHaveLength(CREATION_MAX_INTENTION_LENGTH);
  });

  it('distils the real intention and forms the real deterministic structure', async () => {
    const { screen, layoutStage } = setup();
    fireEvent.changeText(screen.getByTestId('intention-input'), INTENTION);
    fireEvent.press(screen.getByTestId('intention-continue'));
    expect(current().distilledLetters).toEqual(LETTERS);
    layoutStage();
    await waitFor(() => expect(current().currentStep).toBe('formation'), { timeout: 3000 });
    expect(current().structureSvg).toBe(generateTrueSigil(current().distilledLetters, CATEGORY_TO_TIER[current().category!], 'balanced').svg);
    await waitFor(() => expect(current().currentStep).toBe('reveal'), { timeout: 8000 });
    await waitFor(() => expect(screen.getByText('This is your Anchor.')).toBeTruthy());
    expect(screen.getByTestId('reveal-intention').props.children.join('')).toContain(INTENTION);
  });

  it('defaults to the first suggested style on entering expression screen', () => {
    seed(draftAt({ currentStep: 'expression' }));
    const { screen } = setup();
    expect(screen.getByTestId('expression-generate')).toBeTruthy();
    expect(current().styleChoice).toBeDefined();
    expect(current().expression).not.toBe('original');
  });

  it('keeps the original structure without calling generation when user selects it', async () => {
    seed(draftAt({ currentStep: 'expression' }));
    const { screen, props } = setup();
    await act(async () => fireEvent.press(screen.getByTestId('expression-keep-original')));
    await act(async () => fireEvent.press(screen.getByTestId('expression-keep')));
    expect(props.generateExpression).not.toHaveBeenCalled();
    expect(props.saveAnchor).toHaveBeenCalledWith(expect.objectContaining({ draft: expect.objectContaining({ expression: 'original', enhancedImageUrl: undefined }) }));
    await waitFor(() => expect(props.onComplete).toHaveBeenCalledTimes(1), { timeout: 3000 });
  });
  it('retains the charged session when choosing the original structure after generation', async () => {
    seed(draftAt({ currentStep: 'choose', expression: 'architectural', generatedCandidates: CANDIDATES,
      generationState: 'complete', enhancementMetadata: { creationSessionId: 'already-charged-session' } }));
    const { screen, props } = setup();
    fireEvent.press(screen.getByTestId('creation-back'));
    await act(async () => fireEvent.press(screen.getByTestId('expression-keep-original')));
    await act(async () => fireEvent.press(screen.getByTestId('expression-keep')));
    expect(props.generateExpression).not.toHaveBeenCalled();
    expect(props.saveAnchor).toHaveBeenCalledWith(expect.objectContaining({ draft: expect.objectContaining({
      expression: 'original', enhancedImageUrl: undefined,
      enhancementMetadata: expect.objectContaining({ creationSessionId: 'already-charged-session' }),
    }) }));
  });

  it('offers the full expression library with the structure itself in every choice', () => {
    seed(draftAt({ currentStep: 'expression' }));
    const { screen } = setup();
    // Library styles beyond the six the old screen showed.
    expect(screen.getByTestId('expression-style-deep_cosmos_v2')).toBeTruthy();
    expect(screen.getByTestId('expression-style-alloy_v2')).toBeTruthy();
    expect(screen.getByText('YOUR STRUCTURE')).toBeTruthy();
    expect(screen.getByText('The structure stays the same. Its expression changes.')).toBeTruthy();
  });

  it('starts generation only after an expression is explicitly selected', async () => {
    seed(draftAt({ currentStep: 'expression' }));
    const generateExpression = jest.fn(async () => ({ candidates: CANDIDATES, metadata: { styleApplied: 'porcelain_v2' } }));
    const { screen, props, layoutStage } = setup({ generateExpression });
    expect(generateExpression).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('expression-style-porcelain_v2'));
    expect(current().expression).toBe('architectural');
    expect(current().styleChoice).toBe('porcelain_v2');
    fireEvent.press(screen.getByTestId('expression-generate'));
    expect(current().currentStep).toBe('generating');
    expect(generateExpression).toHaveBeenCalledWith(expect.objectContaining({ count: 2, generationAttempt: 1 }));
    await waitFor(() => expect(current().currentStep).toBe('choose'), { timeout: 10000 });
    layoutStage();
    expect(generateExpression).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Choose your Anchor.')).toBeTruthy();
    expect(screen.queryByTestId('choose-retry')).toBeNull();
    expect(screen.getByTestId('candidate-0')).toBeTruthy();
    expect(screen.getByTestId('candidate-1')).toBeTruthy();
    expect(screen.getByTestId('candidate-pair')).toBeTruthy();
    expect(screen.queryByTestId('candidate-pager')).toBeNull();
    expect(screen.getByText('Form I')).toBeTruthy();
    expect(screen.getByText('Form II')).toBeTruthy();
    expect(screen.queryByTestId('seal-trace')).toBeNull();
    // Form I is selected on arrival; saving still requires commitment.
    expect(current().selectedCandidateIndex).toBe(0);
    fireEvent.press(screen.getByTestId('candidate-1'));
    expect(current().selectedCandidateIndex).toBe(1);
    jest.useFakeTimers();
    await act(async () => fireEvent(screen.getByTestId('seal-hold'), 'pressIn'));
    await act(async () => jest.advanceTimersByTime(4000));
    jest.useRealTimers();
    expect(props.saveAnchor).toHaveBeenCalledWith(expect.objectContaining({ draft: expect.objectContaining({ enhancedImageUrl: CANDIDATES[1].imageUrl, structureSvg: STRUCTURE }) }));
  });

  it('keeps a finished interpretation and asks only for the missing one', async () => {
    seed(draftAt({ currentStep: 'expression', expression: 'architectural', styleChoice: 'architectural_trace' }));
    const generateExpression = jest.fn()
      .mockResolvedValueOnce({ candidates: [CANDIDATES[0]] })
      .mockResolvedValueOnce({ candidates: [CANDIDATES[1]] });
    const { screen } = setup({ generateExpression });
    fireEvent.press(screen.getByTestId('expression-generate'));
    await waitFor(() => expect(current().generationState).toBe('error'), { timeout: 10000 });
    expect(current().generatedCandidates).toEqual([CANDIDATES[0]]);
    expect(screen.getByText('One interpretation is ready. The second did not finish. Try again for the second.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('generation-retry'));
    expect(generateExpression).toHaveBeenLastCalledWith(expect.objectContaining({ count: 1 }));
    await waitFor(() => expect(current().currentStep).toBe('choose'), { timeout: 10000 });
    expect(current().generatedCandidates).toEqual(CANDIDATES);
  });
  it('accepts the full server option list during missing-option recovery', async () => {
    seed(draftAt({ currentStep: 'expression', expression: 'architectural', styleChoice: 'architectural_trace' }));
    const generateExpression = jest.fn().mockResolvedValueOnce({ candidates: [CANDIDATES[0]] })
      .mockResolvedValueOnce({ candidates: CANDIDATES });
    const { screen } = setup({ generateExpression });
    fireEvent.press(screen.getByTestId('expression-generate'));
    await waitFor(() => expect(current().generationState).toBe('error'), { timeout: 10000 });
    fireEvent.press(screen.getByTestId('generation-retry'));
    await waitFor(() => expect(current().currentStep).toBe('choose'), { timeout: 10000 });
    expect(current().generatedCandidates).toEqual(CANDIDATES);
  });
  it('lets the user choose and save a durable ready interpretation when recovery cannot finish the pair', async () => {
    const ready = { ...CANDIDATES[0], optionId: 'durable-option', creationSessionId: 'durable-session' };
    seed(draftAt({ currentStep: 'generating', expression: 'architectural', styleChoice: 'architectural_trace',
      generatedCandidates: [ready], generationState: 'error', generationError: 'The second interpretation did not finish.' }));
    const { screen, props, layoutStage } = setup();
    fireEvent.press(screen.getByTestId('generation-keep-ready'));
    expect(current().currentStep).toBe('choose');
    expect(current().selectedCandidateIndex).toBe(0);
    layoutStage();
    expect(screen.getByTestId('candidate-0')).toBeTruthy();
    jest.useFakeTimers();
    await act(async () => fireEvent(screen.getByTestId('seal-hold'), 'pressIn'));
    await act(async () => jest.advanceTimersByTime(4000));
    jest.useRealTimers();
    expect(props.saveAnchor).toHaveBeenCalledWith(expect.objectContaining({ draft: expect.objectContaining({
      generatedCandidates: [ready], enhancedImageUrl: ready.imageUrl,
    }) }));
  });

  it.each([new Error('Network error'), new CreationAuthError()])(
    'preserves the canonical structure and retries after %s', async (failure) => {
    seed(draftAt({ currentStep: 'expression', expression: 'architectural' }));
    const generateExpression = jest.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce({ candidates: CANDIDATES });
    const { screen } = setup({ generateExpression });
    fireEvent.press(screen.getByTestId('expression-generate'));
    await waitFor(() => expect(current().generationState).toBe('error'), { timeout: 10000 });
    expect(current().structureSvg).toBe(STRUCTURE);
    if (failure instanceof CreationAuthError) {
      expect(current().generationError).toContain('Switch between Wi-Fi');
    }
    fireEvent.press(screen.getByTestId('generation-retry'));
    await waitFor(() => expect(current().currentStep).toBe('choose'), { timeout: 10000 });
    expect(generateExpression).toHaveBeenCalledTimes(2);
  });

  it('never locks Keep after a sign-in failure on the choice', async () => {
    seed(draftAt({ currentStep: 'choose', expression: 'architectural', styleChoice: 'architectural_trace', generatedCandidates: CANDIDATES, generationState: 'complete', selectedCandidateIndex: 1, enhancedImageUrl: CANDIDATES[1].imageUrl }));
    const saveAnchor = jest.fn()
      .mockRejectedValueOnce(Object.assign(new Error('auth'), { failure: 'auth' }))
      .mockResolvedValueOnce({ anchorId: 'server-anchor-1' });
    const { screen, props, layoutStage } = setup({ saveAnchor });
    layoutStage();
    jest.useFakeTimers();
    await act(async () => fireEvent(screen.getByTestId('seal-hold'), 'pressIn'));
    await act(async () => jest.advanceTimersByTime(4000));
    jest.useRealTimers();
    expect(current().saveFailure).toBe('auth');
    expect(screen.getByTestId('choose-sign-in')).toBeTruthy();
    // Back from signing in, Keep still works and saves the chosen interpretation.
    expect(screen.getByTestId('seal-save-retry').props.accessibilityState).toMatchObject({ disabled: false });
    await act(async () => fireEvent.press(screen.getByTestId('seal-save-retry')));
    expect(saveAnchor).toHaveBeenCalledTimes(2);
    expect(current().anchorPersisted).toBe(true);
    await waitFor(() => expect(props.onComplete).toHaveBeenCalledTimes(1), { timeout: 3000 });
  });

  it('walks back from choose to expression without discarding candidates', () => {
    seed(draftAt({ currentStep: 'choose', expression: 'architectural', generatedCandidates: CANDIDATES, generationState: 'complete' }));
    const { screen } = setup();
    fireEvent.press(screen.getByTestId('creation-back'));
    expect(current().currentStep).toBe('expression');
    expect(current().generatedCandidates).toEqual(CANDIDATES);
  });

  it('routes Android back through the same state machine', () => {
    const listeners: Array<() => boolean> = [];
    const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      listeners.push(handler as () => boolean);
      return { remove: jest.fn() } as never;
    });
    seed(draftAt({ currentStep: 'reveal' }));
    const { props } = setup();
    act(() => { listeners[listeners.length - 1](); });
    expect(current().currentStep).toBe('intention');
    act(() => { listeners[listeners.length - 1](); });
    expect(props.onExit).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
