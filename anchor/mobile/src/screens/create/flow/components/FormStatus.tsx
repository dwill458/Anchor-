import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { runOnJS, useAnimatedReaction, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { colors } from '@/theme/colors';
import { AUTH_RECOVERY } from '@/services/CreationAuthError';
import type { GenerationFailureKind } from '@/services/AnchorGenerationService';
import { DESIGN_WIDTH } from '../creationFlowConfig';

interface FormFailureProps {
  kind: GenerationFailureKind;
  onRetry: () => void;
  onBackToStyle: () => void;
}

/**
 * The generation failed. Same semantics as the generating screen: a lost connection offers Retry;
 * any other failure offers Try again and a way back to the style step with the choice intact.
 */
export function FormFailure({ kind, onRetry, onBackToStyle }: FormFailureProps) {
  const connection = kind === 'connection';
  return (
    <View style={styles.root} accessibilityLiveRegion="polite">
      <Text style={styles.title}>{kind === 'auth' ? 'We couldn’t verify your session.' : connection ? 'Connection Lost' : 'Generation paused'}</Text>
      <Text style={styles.body}>{kind === 'auth' ? AUTH_RECOVERY : connection ? 'Your choices are saved.' : 'Your structure and style are still here.'}</Text>
      <View style={styles.actions}>
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel={connection ? 'Retry generation' : 'Try generating again'}
          style={styles.primary}
        >
          <Text style={styles.primaryLabel}>{connection ? 'Retry' : 'Try Again'}</Text>
        </Pressable>
        {!connection ? (
          <Pressable
            onPress={onBackToStyle}
            accessibilityRole="button"
            accessibilityLabel="Back to style"
            style={styles.secondary}
          >
            <Text style={styles.secondaryLabel}>Back to Style</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** After a long wait the person can retry without waiting out the full timeout. */
export function SlowRetry({ onRetry }: { onRetry: () => void }) {
  return (
    <Pressable
      onPress={onRetry}
      accessibilityRole="button"
      accessibilityLabel="Retry"
      hitSlop={14}
      style={styles.slowRetry}
    >
      <Text style={styles.slowRetryLabel}>Retry</Text>
    </Pressable>
  );
}

/**
 * 3-step forming progress tracker (04-forming):
 * Step 1 starts completed ("✓ 1/3 Geometry mapped"), Step 2 is active ("2/3 Rendering texture"),
 * Step 3 becomes active near completion ("3/3 Finishing emblem"), with a smooth muted-gold
 * progress bar and daily recall tip underneath.
 */
export function FormProgressOverlay({ progress }: { progress: SharedValue<number> }) {
  const [stage, setStage] = useState<2 | 3>(2);

  useAnimatedReaction(
    () => (progress.value >= 0.78 ? 3 : 2),
    (next, prev) => {
      if (next !== prev) runOnJS(setStage)(next as 2 | 3);
    },
    [],
  );

  const fillStyle = useAnimatedStyle(() => {
    const pct = Math.max(0.36, Math.min(0.96, 0.36 + progress.value * 0.6));
    return { width: `${pct * 100}%` };
  });

  return (
    <View style={styles.progressRoot} pointerEvents="none" accessibilityLiveRegion="polite">
      <View style={styles.stepsRow}>
        <View style={styles.stepCol}>
          <Text style={[styles.stepNum, styles.stepDoneNum]}>✓ 1/3</Text>
          <Text style={styles.stepLabel}>{'Geometry\nmapped'}</Text>
        </View>
        <View style={styles.stepCol}>
          <Text style={[styles.stepNum, stage === 2 ? styles.stepActiveNum : styles.stepDoneNum]}>
            {stage > 2 ? '✓ 2/3' : '2/3'}
          </Text>
          <Text style={[styles.stepLabel, stage === 2 && styles.stepActiveLabel]}>{'Rendering\ntexture'}</Text>
        </View>
        <View style={styles.stepCol}>
          <Text style={[styles.stepNum, stage === 3 && styles.stepActiveNum]}>3/3</Text>
          <Text style={[styles.stepLabel, stage === 3 && styles.stepActiveLabel]}>{'Finishing\nemblem'}</Text>
        </View>
      </View>

      <View style={styles.track}>
        <Animated.View style={[styles.trackFill, fillStyle]} />
      </View>

      <Text style={styles.tipText}>
        Tip: Returning to your Anchor for 30 seconds a day strengthens recall.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    left: 0,
    width: DESIGN_WIDTH,
    top: 340,
    paddingHorizontal: 35,
    alignItems: 'center',
  },
  title: { fontFamily: 'EBGaramond-Regular', fontSize: 24, color: colors.creation.cream, textAlign: 'center' },
  body: {
    fontFamily: 'EBGaramond-Italic',
    fontSize: 16,
    color: colors.creation.cream,
    opacity: 0.75,
    textAlign: 'center',
    marginTop: 12,
  },
  actions: { width: '100%', gap: 10, marginTop: 28 },
  primary: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    backgroundColor: colors.creation.cream,
  },
  primaryLabel: { fontFamily: 'Figtree-SemiBold', fontSize: 14, color: colors.creation.ink },
  secondary: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.creation.cream,
    opacity: 0.8,
  },
  secondaryLabel: { fontFamily: 'Figtree-SemiBold', fontSize: 14, color: colors.creation.cream },
  slowRetry: { position: 'absolute', left: 0, width: DESIGN_WIDTH, top: 804, alignItems: 'center' },
  slowRetryLabel: {
    fontFamily: 'Figtree-SemiBold',
    fontSize: 13,
    color: colors.creation.cream,
    opacity: 0.85,
    textDecorationLine: 'underline',
  },
  progressRoot: {
    position: 'absolute',
    left: 0,
    width: DESIGN_WIDTH,
    bottom: 54,
    paddingHorizontal: 25,
  },
  stepsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  stepCol: {
    width: '32%',
    alignItems: 'center',
  },
  stepNum: {
    fontFamily: 'Inter-SemiBold',
    fontSize: 12,
    letterSpacing: 1,
    color: '#AEB0BD',
    marginBottom: 5,
    textAlign: 'center',
  },
  stepDoneNum: {
    color: '#C9A978',
  },
  stepActiveNum: {
    color: '#E6C797',
  },
  stepLabel: {
    fontFamily: 'Inter-Regular',
    fontSize: 12.5,
    lineHeight: 17,
    color: '#AEB0BD',
    textAlign: 'center',
  },
  stepActiveLabel: {
    color: '#E6C797',
    fontFamily: 'Inter-SemiBold',
  },
  track: {
    marginTop: 18,
    marginBottom: 20,
    height: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 4,
    overflow: 'hidden',
  },
  trackFill: {
    height: '100%',
    backgroundColor: '#C9A978',
    borderRadius: 4,
  },
  tipText: {
    fontFamily: 'Inter-Regular',
    fontSize: 13.5,
    lineHeight: 20,
    color: '#C9CBD6',
    textAlign: 'center',
  },
});
