import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { ChooseScene } from '../components/ChooseScene';
import { normalizeGeneratedForms } from '../generatedForms';
import { CARD } from '../choosePager';
import type { ChooseController } from '../useChooseController';

jest.mock('react-native-reanimated', () => require('@/__tests__/mocks/reactNativeReanimated').default);
jest.mock('@/components/common/OptimizedImage', () => ({ OptimizedImage: () => null }));

it('labels each Form once, on its own card, without repeating the chosen style', () => {
  const controller = {
    page: { value: 0 }, hold: { value: 0 }, sealU: { value: 0 }, flash: { value: 0 },
    phase: 'choosing', activePage: 0, panHandlers: {}, goToPage: jest.fn(), sealNow: jest.fn(),
    holdActive: false, reset: jest.fn(),
  } as unknown as ChooseController;
  render(<ChooseScene controller={controller} forms={normalizeGeneratedForms(['a', 'b'])} styleName="Alloy"
    intentionText="Stay calm" reduceMotion showSheen={false} holdHint="idle" />);
  expect(screen.queryByText('Alloy')).toBeNull();
  for (const label of ['FORM I', 'FORM II']) {
    const text = screen.getByText(label);
    let column = text.parent;
    while (column && StyleSheet.flatten(column.props.style)?.position !== 'absolute') column = column.parent;
    // The label column is the card's own width, so its centre is the card's centre on every page.
    expect(StyleSheet.flatten(column!.props.style)).toMatchObject({ width: CARD.width, alignItems: 'center' });
  }
  // Hold label: one visible copy; the navy copy on the gold fill mounts once the pill is measured.
  expect(screen.getAllByText('Hold to seal Anchor')).toHaveLength(1);
  expect(screen.getByLabelText(/Form I, Alloy\. Swipe to change/)).toBeTruthy();
});
