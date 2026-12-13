import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { detailsFonts, detailsPalette } from '@/components/v2/anchors/anchorDetailsTokens';
import { SHARE_LAYOUT_LABELS, type ShareLayoutId } from './shareTypes';

type Props = {
  layouts: ShareLayoutId[];
  selected: ShareLayoutId;
  onSelect: (layout: ShareLayoutId) => void;
};

export const ShareLayoutSelector = React.memo(function ShareLayoutSelector({ layouts, selected, onSelect }: Props) {
  return (
    <ScrollView
      horizontal
      style={styles.scroller}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      accessibilityRole="radiogroup"
      testID="share-layout-selector"
    >
      {layouts.map((layout) => {
        const active = layout === selected;
        return (
          <Pressable
            key={layout}
            testID={`share-layout-${layout}`}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${SHARE_LAYOUT_LABELS[layout]} layout`}
            onPress={() => onSelect(layout)}
            style={[styles.item, active && styles.active]}
          >
            <Text style={[styles.label, active && styles.labelActive]}>{SHARE_LAYOUT_LABELS[layout]}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  scroller: { flexGrow: 0, flexShrink: 0 },
  row: { paddingHorizontal: 20, paddingVertical: 4, gap: 12 },
  item: { minHeight: 44, paddingHorizontal: 12, borderRadius: 22, borderWidth: 1, borderColor: detailsPalette.creamHairline, alignItems: 'center', justifyContent: 'center' },
  active: { borderColor: detailsPalette.gold, backgroundColor: detailsPalette.creamFaint },
  label: { fontFamily: detailsFonts.ui, fontSize: 12, color: detailsPalette.creamMuted },
  labelActive: { fontFamily: detailsFonts.uiStrong, color: detailsPalette.cream },
});
