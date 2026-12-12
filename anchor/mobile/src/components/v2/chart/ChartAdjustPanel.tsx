import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowRight, Check, Info } from 'lucide-react-native';
import { V2Button } from '@/components/v2/primitives/V2Button';
import { CHART_COPY } from '@/constants/v2/chartCopy';
import type { ChartAdjustmentReason } from '@/services/v2/chartV2Api';
import { colors, radii, spacing, typography } from '@/theme/v2';
import { ChartTextArea } from './ChartChrome';

export type ChartAdjustRequest = { reason: ChartAdjustmentReason; detail: string | null };

const BERRY = '#C83E74';
const BERRY_TEXT = '#AC285B';

/**
 * "What should we change?" — interactive multi-select quick-adjustment chips + optional detail.
 * Enables "Update my route ->" immediately when >=1 chip is selected OR text is entered.
 */
export function ChartAdjustPanel({
  onSubmit,
  loading,
  error,
  protectedNote,
  categoryColor,
  testID,
}: {
  onSubmit: (request: ChartAdjustRequest) => void;
  loading?: boolean;
  error?: string | null;
  /** Shown on an active Chart: reached waypoints are never rewritten. */
  protectedNote?: boolean;
  categoryColor?: string;
  testID?: string;
}) {
  const [selectedReasons, setSelectedReasons] = useState<ChartAdjustmentReason[]>([]);
  const [detail, setDetail] = useState('');

  const toggleReason = (key: ChartAdjustmentReason) => {
    setSelectedReasons((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  // Enable CTA immediately when >=1 chip is selected OR text is entered.
  const canSubmit = selectedReasons.length > 0 || detail.trim().length > 0;

  const handleSubmit = () => {
    if (!canSubmit || loading) return;
    const primaryReason: ChartAdjustmentReason = selectedReasons[0] ?? 'OTHER';
    const extraLabels = selectedReasons
      .slice(1)
      .map((key) => CHART_COPY.reasons.find((r) => r.key === key)?.label ?? '')
      .filter(Boolean);
    const combinedDetail = [...extraLabels, detail.trim()].filter(Boolean).join('. ') || null;
    onSubmit({ reason: primaryReason, detail: combinedDetail });
  };

  const accent = categoryColor ?? BERRY;

  return (
    <View testID={testID} style={styles.panel}>
      <View style={styles.chips}>
        {CHART_COPY.reasons.map((option) => {
          const selected = selectedReasons.includes(option.key);
          return (
            <Pressable
              key={option.key}
              onPress={() => toggleReason(option.key)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected, selected }}
              accessibilityLabel={option.label}
              style={({ pressed }) => [
                styles.chip,
                selected && styles.chipSelected,
                pressed && styles.pressed,
              ]}
              testID={`chart-adjust-${option.key}`}
            >
              {selected ? <Check size={14} color={BERRY_TEXT} strokeWidth={2.5} /> : null}
              <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <ChartTextArea
        tone="cream"
        value={detail}
        onChangeText={setDetail}
        placeholder="Add details (optional)"
        maxLength={500}
        accessibilityLabel="Tell us more about what should change"
        testID="chart-adjust-detail"
      />

      {protectedNote ? (
        <View style={styles.infoNoteRow}>
          <Info size={16} color={colors.text.secondary} style={styles.infoIcon} />
          <Text style={styles.note}>{CHART_COPY.adjust.protected}</Text>
        </View>
      ) : null}

      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}

      <V2Button
        size="large"
        onPress={handleSubmit}
        disabled={!canSubmit || loading}
        loading={loading}
        style={canSubmit ? { backgroundColor: accent } : undefined}
        iconRight={<ArrowRight size={18} color={canSubmit ? colors.text.inverse : colors.text.disabled} />}
        accessibilityLabel={CHART_COPY.adjust.cta}
        testID="chart-adjust-submit"
      >
        {CHART_COPY.adjust.cta}
      </V2Button>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: spacing[4] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  chip: {
    minHeight: 42,
    paddingHorizontal: spacing[3],
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: '#D9D2C7',
    backgroundColor: 'rgba(255, 252, 248, 0.72)',
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chipSelected: {
    borderColor: BERRY,
    backgroundColor: 'rgba(200, 62, 116, 0.08)',
  },
  chipText: {
    ...typography.labelMD,
    color: colors.text.primary,
  },
  chipTextSelected: {
    color: BERRY_TEXT,
    fontWeight: '600',
  },
  infoNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  infoIcon: {
    marginTop: 1,
  },
  note: {
    flex: 1,
    ...typography.bodySM,
    color: colors.text.secondary,
  },
  error: {
    ...typography.bodySM,
    color: colors.semantic.error,
  },
  pressed: {
    opacity: 0.8,
  },
});
