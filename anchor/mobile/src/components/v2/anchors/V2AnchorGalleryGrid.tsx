import React, { memo, useCallback } from 'react';
import { FlatList, StyleSheet, type ListRenderItem } from 'react-native';
import { Reveal } from '@/components/v2/motion';
import { spacing } from '@/theme/v2';
import type { AnchorLibraryEntry } from '@/hooks/v2/anchors';
import { V2AnchorGalleryItem } from './V2AnchorGalleryItem';

type Props = {
  entries: AnchorLibraryEntry[];
  onSelectAnchor: (anchorId: string) => void;
  selectionMode?: boolean;
  selectedAnchorIds?: ReadonlySet<string>;
  /** Stage the first viewport on arrival; later rows appear without a delayed entrance. */
  animateArrival?: boolean;
  emptyState?: React.ReactElement;
};

export function V2AnchorGalleryGrid({ entries, onSelectAnchor, selectionMode = false, selectedAnchorIds, animateArrival = false, emptyState }: Props) {
  const renderItem = useCallback<ListRenderItem<AnchorLibraryEntry>>(
    ({ item: { anchor, released, isSelected }, index }) => (
      <GalleryCell
        anchor={anchor}
        released={released}
        selected={isSelected}
        selectionMode={selectionMode}
        bulkSelected={selectedAnchorIds?.has(anchor.localId ?? anchor.id) ?? false}
        // Only the first viewport stages its entrance. Scrolled-in cells are
        // already present, rather than starting delayed animations on a fling.
        animate={animateArrival && index < 8}
        index={index}
        onSelectAnchor={onSelectAnchor}
      />
    ),
    [animateArrival, onSelectAnchor, selectedAnchorIds, selectionMode],
  );

  return (
    <FlatList
      style={styles.list}
      accessibilityRole="list"
      data={entries}
      keyExtractor={anchorKey}
      renderItem={renderItem}
      ListEmptyComponent={emptyState}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      initialNumToRender={8}
      maxToRenderPerBatch={6}
      windowSize={5}
      removeClippedSubviews={false}
    />
  );
}

const anchorKey = ({ anchor }: AnchorLibraryEntry) => anchor.localId ?? anchor.id;

const GalleryCell = memo(function GalleryCell({ anchor, released, selected, selectionMode, bulkSelected, animate, index, onSelectAnchor }: {
  anchor: AnchorLibraryEntry['anchor'];
  released: boolean;
  selected: boolean;
  animate: boolean;
  selectionMode?: boolean;
  bulkSelected?: boolean;
  index: number;
  onSelectAnchor: Props['onSelectAnchor'];
}) {
  const onPress = useCallback(() => onSelectAnchor(anchor.localId ?? anchor.id), [anchor.id, anchor.localId, onSelectAnchor]);
  return (
    <Reveal order={index + 2} enabled={animate}>
      <V2AnchorGalleryItem
        anchor={anchor}
        released={released}
        selected={selected}
        selectionMode={selectionMode}
        bulkSelected={bulkSelected}
        onPress={onPress}
      />
    </Reveal>
  );
});

const styles = StyleSheet.create({
  list: { flex: 1 },
  content: { paddingBottom: spacing[9] },
});
