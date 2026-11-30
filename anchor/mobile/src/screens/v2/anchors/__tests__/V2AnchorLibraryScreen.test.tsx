import React from 'react';
import { render, fireEvent, screen } from '@testing-library/react-native';
import { FlatList, ScrollView } from 'react-native';

jest.mock('@/services/ApiClient', () => ({
  del: jest.fn().mockResolvedValue(undefined),
}));

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack, addListener: jest.fn(() => jest.fn()) }),
  useRoute: () => ({ params: {}, name: 'V2AnchorLibrary', key: 'k' }),
}));

import { useAnchorStore } from '@/stores/anchorStore';
import { del } from '@/services/ApiClient';
import { V2AnchorLibraryScreen } from '../V2AnchorLibraryScreen';
import { makeAnchor } from '@/adapters/v2/home/__tests__/fixtures';

beforeEach(() => {
  mockNavigate.mockClear();
  mockGoBack.mockClear();
  jest.mocked(del).mockClear();
  useAnchorStore.setState({ anchors: [], currentAnchorId: undefined });
});

describe('V2AnchorLibraryScreen', () => {
  it('renders active Anchors as a standalone gallery', () => {
    useAnchorStore.setState({
      anchors: [
        makeAnchor({ id: 'a', intentionText: 'I own the morning', category: 'health' }),
        makeAnchor({ id: 'b', intentionText: 'I am wealthy', category: 'abundance' }),
      ],
      currentAnchorId: 'a',
    });
    render(<V2AnchorLibraryScreen />);
    expect(screen.getByText('I own the morning')).toBeTruthy();
    expect(screen.getByText('I am wealthy')).toBeTruthy();
    expect(screen.getByText('Health · Current')).toBeTruthy();
  });

  it('keeps a 60-Anchor collection available without mounting all its artwork at once', () => {
    useAnchorStore.setState({
      anchors: Array.from({ length: 60 }, (_, i) => makeAnchor({ id: `x${i}`, intentionText: `Intention ${i}` })),
    });
    const view = render(<V2AnchorLibraryScreen />);
    expect(screen.getByText('Intention 0')).toBeTruthy();
    expect(screen.queryByText('Intention 59')).toBeNull();
    const list = view.UNSAFE_getByType(FlatList);
    expect(list.props.data).toHaveLength(60);
    expect(view.UNSAFE_getAllByType(ScrollView)).toHaveLength(1);
  });

  it('searches the collection by intention or category within the current filter', () => {
    useAnchorStore.setState({ anchors: [
      makeAnchor({ id: 'a', intentionText: 'Focus deeply', category: 'family' }),
      makeAnchor({ id: 'r', intentionText: 'Family time', category: 'health', isReleased: true }),
    ] });
    render(<V2AnchorLibraryScreen />);
    const input = screen.getByLabelText('Search Anchors by intention or category');
    fireEvent.changeText(input, '  FaMiLy ');
    expect(screen.getByText('Focus deeply')).toBeTruthy();
    expect(screen.getByText('Family time')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Active'));
    expect(screen.queryByText('Family time')).toBeNull();
    fireEvent.press(screen.getByLabelText('Select multiple Anchors'));
    fireEvent.press(screen.getByLabelText('Select all Anchors'));
    expect(screen.getByText('1 selected')).toBeTruthy();
    fireEvent.changeText(input, 'nothing matches');
    expect(screen.getByText('No matching Anchors')).toBeTruthy();
    expect(screen.getByText('0 selected')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Clear search'));
    expect(screen.getByText('Focus deeply')).toBeTruthy();
    expect(screen.queryByText('Family time')).toBeNull();
  });

  it('opens Anchor Details on gallery selection', () => {
    useAnchorStore.setState({ anchors: [makeAnchor({ id: 'a', intentionText: 'Focus deeply' })] });
    render(<V2AnchorLibraryScreen />);
    fireEvent.press(screen.getByLabelText(/Focus deeply/));
    expect(mockNavigate).toHaveBeenCalledWith('V2AnchorDetails', { anchorId: 'a' });
  });

  it('bulk deletes a selected Anchor when Delete is pressed', () => {
    useAnchorStore.setState({ anchors: [makeAnchor({ id: 'a', intentionText: 'Focus deeply' })] });
    render(<V2AnchorLibraryScreen />);

    fireEvent.press(screen.getByLabelText('Select multiple Anchors'));
    fireEvent.press(screen.getByLabelText(/Focus deeply/));
    expect(screen.getByText('1 selected')).toBeTruthy();
    fireEvent.press(screen.getByTestId('v2-anchor-bulk-delete-button'));

    expect(useAnchorStore.getState().anchors).toHaveLength(0);
    expect(del).toHaveBeenCalledWith('/api/anchors/a');
  });

  it('only shows the Released filter when released Anchors actually exist', () => {
    useAnchorStore.setState({ anchors: [makeAnchor({ id: 'a' })] });
    const first = render(<V2AnchorLibraryScreen />);
    expect(first.queryByText('Released')).toBeNull();
    first.unmount();

    useAnchorStore.setState({
      anchors: [makeAnchor({ id: 'a' }), makeAnchor({ id: 'r', isReleased: true, releasedAt: new Date() })],
    });
    render(<V2AnchorLibraryScreen />);
    expect(screen.getByText('Released')).toBeTruthy();
  });
});
