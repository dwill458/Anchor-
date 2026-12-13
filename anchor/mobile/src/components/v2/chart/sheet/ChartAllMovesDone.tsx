import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowRight } from 'lucide-react-native';
import { CHART_COPY } from '@/constants/v2/chartCopy';
import type { PanelAccent } from '../panel/chartPanelColors';
import { CHART_MAP_TOKENS as T } from '../map/chartMapTokens';

type Props = { accent: PanelAccent; label: string; busy: boolean; onReach: () => void };

/** Replaces the One Move card once every required move on the waypoint is done. Displays ONE primary berry CTA. */
export function ChartAllMovesDone({ label, busy, onReach }: Props) {
  return (
    <View style={styles.card} testID="chart-all-moves-done">
      <Text style={styles.text}>{CHART_COPY.sheet.allDone}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ busy, disabled: busy }}
        disabled={busy}
        onPress={onReach}
        style={({ pressed }) => [styles.cta, pressed && { opacity: 0.85 }]}
        testID="chart-all-done-reach"
      >
        <Text style={styles.ctaText}>{label}</Text>
        <ArrowRight size={17} color="#FFFFFF" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 12, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: 'rgba(239,234,223,.12)', backgroundColor: T.panel },
  text: { fontFamily: T.serif, fontSize: 18, lineHeight: 23, color: T.light },
  cta: { minHeight: 48, borderRadius: 24, backgroundColor: '#C83E74', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 18 },
  ctaText: { fontFamily: T.sansStrong, fontSize: 15, lineHeight: 20, color: '#FFFFFF' },
});
