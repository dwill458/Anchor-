import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { colors } from '@/theme/v2';
import { PAYWALL_EASE_OUT, PAYWALL_TIMING } from './paywallMotion';
import { paywallType } from './paywallType';

type Props = {
  W: number;
  title: string;
  /** Left subtitle line under the plan title (e.g. "7-day free trial, then $59.99/year"). */
  subtitle?: string | null;
  /** Prominent right-side price amount (e.g. "$1.15"). */
  priceAmount?: string | null;
  /** Suffix beside priceAmount (e.g. "/ week"). */
  priceSuffix?: string | null;
  /** Optional muted-gold savings text under right-side price (e.g. "Save 42%"). */
  savingsLabel?: string | null;
  /** Legacy fallback priceLine if priceAmount is not provided. */
  priceLine: string;
  /** Gold trial line ("7 days free"); omitted when not used. */
  trialLine?: string | null;
  detailLines?: string[];
  badge?: string | null;
  /** The pill dims to ~55% while another plan is selected. */
  badgeDimmed?: boolean;
  selected: boolean;
  disabled?: boolean;
  /** Full spoken plan text, including price and billing. */
  accessibilityLabel: string;
  onPress: () => void;
  reduceMotion: boolean;
  testID?: string;
};

const BADGE_GOLD = [colors.paywall.gold, colors.paywall.goldDeep] as const;

/**
 * A plan radio. Selection animates by cross-fading a gold border + tint layer
 * over the resting one and scaling the radio dot up from zero — opacity and
 * transform only.
 */
export function PlanCard({
  W,
  title,
  subtitle,
  priceAmount,
  priceSuffix,
  savingsLabel,
  priceLine,
  trialLine,
  detailLines = [],
  badge,
  badgeDimmed = false,
  selected,
  disabled = false,
  accessibilityLabel,
  onPress,
  reduceMotion,
  testID,
}: Props) {
  const on = useSharedValue(selected ? 1 : 0);
  const dim = useSharedValue(badgeDimmed ? 1 : 0);

  useEffect(() => {
    const config = { duration: reduceMotion ? 0 : PAYWALL_TIMING.planSelectMs, easing: PAYWALL_EASE_OUT };
    on.value = withTiming(selected ? 1 : 0, config);
    dim.value = withTiming(badgeDimmed ? 1 : 0, config);
  }, [badgeDimmed, dim, on, reduceMotion, selected]);

  const selectedLayer = useAnimatedStyle(() => ({ opacity: on.value }));
  const restingLayer = useAnimatedStyle(() => ({ opacity: 1 - on.value }));
  const dotStyle = useAnimatedStyle(() => ({ opacity: on.value, transform: [{ scale: on.value }] }));
  const badgeStyle = useAnimatedStyle(() => ({ opacity: 1 - dim.value * 0.45 }));

  const radio = W * 0.044;
  const radius = W * 0.046;

  return (
    <View style={badge ? styles.cardOuterWithBadge : styles.cardOuter}>
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ checked: selected, selected, disabled }}
        accessibilityLabel={accessibilityLabel}
        disabled={disabled}
        onPress={onPress}
        testID={testID}
        style={[
          styles.card,
          { borderRadius: radius, paddingHorizontal: 14, paddingVertical: 18, gap: 11 },
          disabled && styles.disabled,
        ]}
      >
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.resting, { borderRadius: radius }, restingLayer]} />
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.chosen, { borderRadius: radius }, selectedLayer]} />

        <View style={[styles.radio, { width: radio, height: radio, borderRadius: radio / 2 }]}>
          <Animated.View style={[StyleSheet.absoluteFill, styles.radioRingOff, { borderRadius: radio / 2 }, restingLayer]} />
          <Animated.View style={[StyleSheet.absoluteFill, styles.radioRingOn, { borderRadius: radio / 2 }, selectedLayer]} />
          <Animated.View style={[styles.dot, { width: radio * 0.56, height: radio * 0.56, borderRadius: radio * 0.28 }, dotStyle]} />
        </View>

        <View style={styles.copy}>
          <Text style={[paywallType.planTitle(W), styles.title]}>{title}</Text>
          {subtitle ? (
            <Text style={styles.subtitleText}>{subtitle}</Text>
          ) : (
            <>
              {trialLine ? <Text style={[paywallType.planTrial(W), { marginTop: W * 0.008 }]}>{trialLine}</Text> : null}
              {detailLines.map((line) => (
                <Text key={line} style={[paywallType.planDetail(W), { marginTop: W * 0.006 }]}>{line}</Text>
              ))}
            </>
          )}
        </View>

        <View style={styles.priceCol}>
          {priceAmount ? (
            <Text style={styles.priceRight} numberOfLines={1}>
              <Text style={styles.priceAmountBold}>{priceAmount}</Text>
              {priceSuffix ? <Text style={styles.priceSuffixText}>{` ${priceSuffix}`}</Text> : null}
            </Text>
          ) : (
            <Text style={styles.priceRight} numberOfLines={1}>{priceLine}</Text>
          )}
          {savingsLabel ? <Text style={styles.savingsText}>{savingsLabel}</Text> : null}
        </View>
      </Pressable>

      {badge ? (
        <Animated.View pointerEvents="none" style={[styles.perchedBadgeWrap, badgeStyle]}>
          <LinearGradient
            colors={BADGE_GOLD}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.perchedBadge}
          >
            <Text style={styles.perchedBadgeText}>{badge}</Text>
          </LinearGradient>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  cardOuter: { position: 'relative' },
  cardOuterWithBadge: { position: 'relative', marginTop: 10 },
  card: { flexDirection: 'row', alignItems: 'center', minHeight: 96 },
  disabled: { opacity: 0.5 },
  resting: { borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.23)', backgroundColor: 'rgba(255, 255, 255, 0.02)' },
  chosen: { borderWidth: 1.5, borderColor: '#C9A978', backgroundColor: 'rgba(201, 169, 120, 0.08)' },
  radio: { alignItems: 'center', justifyContent: 'center' },
  radioRingOff: { borderWidth: 1.25, borderColor: '#91959C' },
  radioRingOn: { borderWidth: 1.5, borderColor: '#C9A978' },
  dot: { backgroundColor: '#C9A978' },
  copy: { flex: 1, minWidth: 0, paddingRight: 8 },
  title: { flexShrink: 1, fontSize: 25, lineHeight: 28 },
  subtitleText: {
    fontFamily: 'Inter-Regular',
    fontSize: 11.5,
    lineHeight: 16,
    color: '#D1D3D9',
    marginTop: 5,
  },
  priceCol: { alignItems: 'flex-end', justifyContent: 'center', flexShrink: 0 },
  priceRight: {
    fontFamily: 'Inter-Regular',
    fontSize: 11.5,
    color: '#F7F4EE',
  },
  priceAmountBold: {
    fontFamily: 'Inter-SemiBold',
    fontSize: 17.5,
    color: '#F7F4EE',
  },
  priceSuffixText: {
    fontFamily: 'Inter-Regular',
    fontSize: 11.5,
    color: '#D1D3D9',
  },
  savingsText: {
    fontFamily: 'Inter-SemiBold',
    fontSize: 11.5,
    color: '#C9A978',
    marginTop: 4,
  },
  perchedBadgeWrap: {
    position: 'absolute',
    top: -11,
    left: 36,
  },
  perchedBadge: {
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: 20,
  },
  perchedBadgeText: {
    fontFamily: 'Inter-SemiBold',
    fontSize: 9,
    letterSpacing: 1,
    color: '#141923',
    textTransform: 'uppercase',
  },
});
