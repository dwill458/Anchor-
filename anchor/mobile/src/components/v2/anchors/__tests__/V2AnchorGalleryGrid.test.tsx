import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { FlatList } from 'react-native';
import { Reveal } from '@/components/v2/motion';
import { V2AnchorGalleryGrid } from '../V2AnchorGalleryGrid';
import { V2AnchorGalleryItem } from '../V2AnchorGalleryItem';
import { makeAnchor } from '@/adapters/v2/home/__tests__/fixtures';
import type { AnchorLibraryEntry } from '@/hooks/v2/anchors';

describe('Anchor library rows', () => {
  const createEntries = (count: number, titles?: string[]): AnchorLibraryEntry[] =>
    Array.from({ length: count }, (_, i) => ({
      anchor: makeAnchor({
        id: `anchor-${i}`,
        intentionText: titles?.[i] ?? `Intention ${i + 1}`,
        category: (['career', 'health', 'abundance', 'mindset'][i % 4]) as any,
      }),
      released: i === 3,
      isSelected: i === 0,
    }));

  describe('Item counts and layout stability', () => {
    it('shows one item per row', () => {
      const view = render(<V2AnchorGalleryGrid entries={createEntries(4)} onSelectAnchor={jest.fn()} />);
      expect(view.UNSAFE_getByType(FlatList).props.numColumns ?? 1).toBe(1);
    });

    it('renders both Anchors in a row', () => {
      render(<V2AnchorGalleryGrid entries={createEntries(2)} onSelectAnchor={jest.fn()} />);
      expect(screen.getByText('Intention 1')).toBeTruthy();
      expect(screen.getByText('Intention 2')).toBeTruthy();
    });

    it('preserves mixed intention lengths and release/current metadata', () => {
      render(<V2AnchorGalleryGrid entries={createEntries(4, [
        'Short', 'A moderately long intention that wraps to two full lines',
        'Single line again', 'Another intention text with multiple words for testing',
      ])} onSelectAnchor={jest.fn()} />);
      expect(screen.getByText('Short')).toBeTruthy();
      expect(screen.getByText('A moderately long intention that wraps to two full lines')).toBeTruthy();
      expect(screen.getByText('Single line again')).toBeTruthy();
      expect(screen.getByText('Another intention text with multiple words for testing')).toBeTruthy();
      expect(screen.getByText('Career · Current')).toBeTruthy();
      expect(screen.getByText('Mindset · Released')).toBeTruthy();
    });

    it('renders an offscreen entry when its row enters the window and selects its local id', () => {
      const entries = createEntries(60);
      entries[59].anchor.localId = 'local-last';
      const onSelect = jest.fn();
      const view = render(<V2AnchorGalleryGrid entries={entries} animateArrival onSelectAnchor={onSelect} />);
      expect(view.UNSAFE_getAllByType(V2AnchorGalleryItem)).toHaveLength(8);
      expect(screen.queryByText('Intention 60')).toBeNull();
      const list = view.UNSAFE_getByType(FlatList);
      // Exercise the same renderer FlatList uses when scrolling exposes a later row.
      const last = render(list.props.renderItem({ item: entries[59], index: 59 }));
      expect(last.UNSAFE_getByType(Reveal).props.enabled).toBe(false);
      fireEvent.press(last.getByLabelText(/Intention 60/));
      expect(onSelect).toHaveBeenCalledWith('local-last');
    });
  });
  describe('Text wrapping and alignment stability', () => {
    it('ellipsizes very long intention beyond 2 lines gracefully', () => {
      const anchor = makeAnchor({
        intentionText: 'This is an exceptionally long intention designed to test what happens when text far exceeds two displayable lines on mobile screens and must truncate cleanly',
      });
      render(<V2AnchorGalleryItem anchor={anchor} released={false} artworkSize={128} />);
      const textElement = screen.getByText(/This is an exceptionally long intention/);
      expect(textElement.props.numberOfLines).toBe(2);
      expect(textElement.props.ellipsizeMode).toBe('tail');
    });
  });
});
