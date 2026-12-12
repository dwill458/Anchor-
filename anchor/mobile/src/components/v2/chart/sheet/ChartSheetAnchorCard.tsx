import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Play } from 'lucide-react-native';
import { CircularAnchorRenderer } from '@/components/v2/anchor/CircularAnchorRenderer';
import { CHART_COPY } from '@/constants/v2/chartCopy';
import { CHART_MAP_TOKENS as T } from '../map/chartMapTokens';
import type { ChartAnchorArt } from '../ChartLandscape';

export type ChartPracticeMode = 'focus' | 'deep_prime' | 'visualize';

const BERRY = '#C83E74';

function defaultLabelForMode(mode: ChartPracticeMode): string {
  if (mode === 'visualize') return 'Visualize';
  if (mode === 'deep_prime') return 'Deep Focus';
  return 'Focus';
}

type Props = {
  category: string | null | undefined;
  /** The person's own generated Anchor. */
  anchorArt: ChartAnchorArt;
  /** Kept for compatibility with callers; bar now stays clean and compact. */
  threadStrength?: number | null;
  /** Fallback flag when practiceMode is not provided. */
  practiced: boolean;
  /** Dynamically bound to the user's current Today card practice mode (Focus, Deep Prime, or Visualize). */
  practiceMode?: ChartPracticeMode;
  /** Explicit label override from Today card action. */
  practiceLabel?: string;
  /** Opens the existing Anchor Details screen. */
  onOpenAnchor?: () => void;
  /** Launches the existing Practice flow with the bound Today practice mode. */
  onOpenPractice?: (mode: ChartPracticeMode) => void;
};

/**
 * Single compact practice bar: Anchor coin + "Keep your intention strong" + ONE primary berry button
 * dynamically bound to the user's current Today card practice mode (Focus, Deep Prime, or Visualize).
 */
export const ChartSheetAnchorCard = memo(function ChartSheetAnchorCard({
  category,
  anchorArt,
  practiced,
  practiceMode,
  practiceLabel,
  onOpenAnchor,
  onOpenPractice,
}: Props) {
  const mode: ChartPracticeMode = practiceMode ?? (practiced ? 'deep_prime' : 'focus');
  const label = practiceLabel ?? defaultLabelForMode(mode);

  const mark = (
    <CircularAnchorRenderer
      svg={anchorArt.svg}
      imageUrl={anchorArt.imageUrl}
      category={anchorArt.category ?? category}
      expression={anchorArt.expression ?? undefined}
      size={40}
      appearance="dark"
      accessibilityLabel="Your Anchor"
    />
  );

  return (
    <View style={styles.card} testID="chart-anchor-card">
      {onOpenAnchor ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={CHART_COPY.sheet.openAnchor}
          onPress={onOpenAnchor}
          hitSlop={6}
          style={styles.mark}
          testID="chart-open-anchor"
        >
          {mark}
        </Pressable>
      ) : (
        <View style={styles.mark}>{mark}</View>
      )}
      <Text style={styles.line} numberOfLines={2}>
        {CHART_COPY.sheet.keepStrong}
      </Text>
      {onOpenPractice ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={() => onOpenPractice(mode)}
          style={({ pressed }) => [styles.focus, pressed && styles.pressed]}
          testID="chart-practice-row"
        >
          <Play size={13} color="#FFFFFF" fill="#FFFFFF" />
          <Text style={styles.focusText} numberOfLines={1}>
            {label}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: T.line,
    backgroundColor: T.panel,
  },
  mark: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  line: {
    flex: 1,
    minWidth: 0,
    fontFamily: T.sansStrong,
    fontSize: 13.5,
    lineHeight: 18,
    color: T.light,
  },
  focus: {
    minHeight: 38,
    borderRadius: 19,
    backgroundColor: BERRY,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 16,
    flexShrink: 0,
  },
  pressed: { opacity: 0.85 },
  focusText: {
    fontFamily: T.sansStrong,
    fontSize: 13.5,
    lineHeight: 18,
    color: '#FFFFFF',
  },
});
