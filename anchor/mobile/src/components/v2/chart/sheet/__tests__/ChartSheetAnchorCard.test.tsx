jest.mock('@/components/v2/anchor/CircularAnchorRenderer', () => {
  const { View } = require('react-native');
  return { CircularAnchorRenderer: (props: { svg: string; category?: string }) => <View testID="sheet-anchor" accessibilityLabel={`avatar:${props.svg}:${props.category}`} /> };
});

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ChartSheetAnchorCard } from '../ChartSheetAnchorCard';

const art = { svg: '<svg id="mine"/>', imageUrl: null, category: 'career', expression: null };

describe('ChartSheetAnchorCard', () => {
  it('renders the Anchor coin, "Keep your intention strong", and routes the single practice CTA', () => {
    const onOpenAnchor = jest.fn();
    const onOpenPractice = jest.fn();
    const screen = render(<ChartSheetAnchorCard category="career" anchorArt={art} practiced={false} onOpenAnchor={onOpenAnchor} onOpenPractice={onOpenPractice} />);
    expect(screen.getByLabelText('avatar:<svg id="mine"/>:career')).toBeTruthy();
    expect(screen.getByText('Keep your intention strong')).toBeTruthy();
    expect(screen.getByText('Focus')).toBeTruthy();
    fireEvent.press(screen.getByTestId('chart-open-anchor'));
    fireEvent.press(screen.getByTestId('chart-practice-row'));
    expect(onOpenAnchor).toHaveBeenCalledTimes(1);
    expect(onOpenPractice).toHaveBeenCalledWith('focus');
  });

  it('dynamically binds label and destination to Today practice mode (Visualize / Deep Focus / Focus)', () => {
    const onOpenPractice = jest.fn();
    const vis = render(<ChartSheetAnchorCard category="career" anchorArt={art} practiced={false} practiceMode="visualize" practiceLabel="Visualize" onOpenPractice={onOpenPractice} />);
    expect(vis.getByText('Visualize')).toBeTruthy();
    fireEvent.press(vis.getByTestId('chart-practice-row'));
    expect(onOpenPractice).toHaveBeenCalledWith('visualize');

    const dp = render(<ChartSheetAnchorCard category="career" anchorArt={art} practiced practiceMode="deep_prime" practiceLabel="Deep Focus" onOpenPractice={onOpenPractice} />);
    expect(dp.getByText('Deep Focus')).toBeTruthy();
    fireEvent.press(dp.getByTestId('chart-practice-row'));
    expect(onOpenPractice).toHaveBeenCalledWith('deep_prime');
    // Without an explicit label the fallback is still the user-facing name, never the server id.
    const fallback = render(<ChartSheetAnchorCard category="career" anchorArt={art} practiced practiceMode="deep_prime" onOpenPractice={onOpenPractice} />);
    expect(fallback.getByText('Deep Focus')).toBeTruthy();
    expect(fallback.queryByText('Deep Prime')).toBeNull();
  });

  it('is not interactive where there is nothing to open', () => {
    const screen = render(<ChartSheetAnchorCard category="career" anchorArt={art} practiced={false} />);
    expect(screen.queryByTestId('chart-open-anchor')).toBeNull();
    expect(screen.queryByTestId('chart-practice-row')).toBeNull();
  });
});
