import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { colors } from '@/theme/colors';
import { DESIGN_WIDTH } from '../creationFlowConfig';

export const FLOW_BEAT_COUNT = 8;

/** Header labels, one per beat. Beat 1 is the Intention screen itself and has none. */
export const FLOW_LABELS = {
  distill: 'DISTILLING YOUR INTENTION',
  map: 'MAPPING YOUR INTENTION',
  forget: 'YOUR PERSONAL MARK',
  style: 'CHOOSE A STYLE',
  form: 'FORMING YOUR ANCHOR',
  choose: 'CHOOSE YOUR ANCHOR',
  seal: 'SEAL YOUR ANCHOR',
  draw: 'DRAW YOUR ANCHOR',
} as const;

interface FlowHeaderProps {
  /**
   * 1..8: which beat is current, and 0..1 progress through it. Kept for the callers' timeline;
   * no segmented bar is drawn (it read as a one-off on Choose and vanished on the next screen).
   */
  beat?: SharedValue<number>;
  progress?: SharedValue<number>;
  /** 0..1 for the whole header's visibility (the label has its own fade). */
  labelAlpha: SharedValue<number>;
  label: string;
  onBack: () => void;
  backDisabled?: boolean;
  /** Not rendered at all (a live render must not be one stray tap from being abandoned). */
  backHidden?: boolean;
}

/** Back arrow and the beat's label. Always sits on cream paper. */
export function FlowHeader({ labelAlpha, label, onBack, backDisabled = false, backHidden = false }: FlowHeaderProps) {
  const labelStyle = useAnimatedStyle(() => ({ opacity: 0.85 * labelAlpha.value }));

  return (
    <View style={styles.root} pointerEvents="box-none">
      {backHidden ? null : <Pressable
        onPress={onBack}
        disabled={backDisabled}
        hitSlop={{ top: 12, bottom: 12, left: 12, right: 24 }}
        accessibilityRole="button"
        accessibilityLabel="Back"
        accessibilityState={{ disabled: backDisabled }}
        style={styles.back}
      >
        <Svg width={20} height={20} viewBox="0 0 20 20" style={backDisabled ? styles.backDisabled : undefined}>
          <Path
            d="M 13 3 L 6 10 L 13 17 M 6 10 L 19 10"
            stroke={colors.creation.ink}
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
            opacity={0.75}
          />
        </Svg>
      </Pressable>}

      <Animated.Text style={[styles.label, labelStyle]} accessibilityRole="header">
        {label}
      </Animated.Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { position: 'absolute', left: 0, top: 0, width: DESIGN_WIDTH, height: 96 },
  back: { position: 'absolute', left: 12, top: 30, width: 28, height: 20, justifyContent: 'center' },
  backDisabled: { opacity: 0.3 },
  label: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 66,
    textAlign: 'center',
    fontFamily: 'Figtree-SemiBold',
    fontSize: 11,
    letterSpacing: 2.6,
    color: colors.creation.ink,
  },
});
