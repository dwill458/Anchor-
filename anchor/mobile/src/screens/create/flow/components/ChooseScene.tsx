import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { OptimizedImage } from '@/components/common/OptimizedImage';
import { colors } from '@/theme/colors';
import { CARD, HOLD, PAGE_PITCH } from '../choosePager';
import { DESIGN_HEIGHT, DESIGN_WIDTH } from '../creationFlowConfig';
import { FORM_LABELS, type GeneratedForm } from '../generatedForms';
import {
  MEDALLION,
  sealCard,
  sealFlash,
  sealHalo,
  sealPress,
  sealPulse,
  sealSentenceAlpha,
} from '../sealMath';
import { TOUCH_SURFACE, type ChooseController } from '../useChooseController';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** Idle ring palette: a cream stroke with a faint ink outline reads on cream and on dark denim. */
const RING_CREAM = '#F4EDE0';
const RING_STROKE = 2;
const RING_FILL_STROKE = 3;
/** The ink outline sits just outside the cream stroke. */
const RING_OUTLINE_R = HOLD.radius + RING_STROKE / 2 + 1;
/** One-time pulse on arrival to Choose, so the zone is found before it is touched. */
const ARRIVAL_PULSE_MS = 400;

const RING_SIZE = HOLD.radius * 2 + 20;
const RING_CIRCUMFERENCE = 2 * Math.PI * HOLD.radius;
/** The anchor sits on the image centre, 36 px above the card's own centre. */
const ANCHOR_IN_CARD = { x: HOLD.centerX - CARD.x, y: HOLD.centerY - CARD.y };

interface ChooseSceneProps {
  controller: ChooseController;
  forms: GeneratedForm[];
  styleName: string;
  /** The person's own sentence: it appears beneath the sealed anchor. */
  intentionText: string;
  reduceMotion: boolean;
  /** Plays once on arrival: a soft highlight crossing the images. */
  showSheen: boolean;
  holdHint: 'idle' | 'holding';
}

/**
 * Beat 7–8 — Form I and Form II as two full-canvas images, swipeable, with the hold zone on the
 * anchor itself. The anchor is baked into each image, so nothing is drawn over it: one flat layer.
 */
export function ChooseScene({
  controller,
  forms,
  styleName,
  intentionText,
  reduceMotion,
  showSheen,
  holdHint,
}: ChooseSceneProps) {
  const { page, hold, sealU, flash, phase, activePage, panHandlers } = controller;
  const sealing = phase !== 'choosing';

  const breathe = useSharedValue(0);
  const sheen = useSharedValue(0);
  const arrivalPulse = useSharedValue(0);
  // Page dots and labels read the same pager state.

  useEffect(() => {
    if (reduceMotion) return;
    // One UI-thread clock: 0 -> 1 -> 0 -> ... every 1.5 s each way, no JS timer.
    breathe.value = withRepeat(withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.sin) }), -1, true);
    return () => cancelAnimation(breathe);
  }, [breathe, reduceMotion]);

  useEffect(() => {
    if (!showSheen || reduceMotion) return;
    sheen.value = withDelay(120, withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.cubic) }));
  }, [reduceMotion, sheen, showSheen]);

  // One 400 ms ring pulse when Choose arrives (the sheen's cue: phase has settled on 'choose').
  useEffect(() => {
    if (!showSheen || reduceMotion) return;
    arrivalPulse.value = withDelay(
      60,
      withTiming(1, { duration: ARRIVAL_PULSE_MS, easing: Easing.out(Easing.cubic) })
    );
  }, [arrivalPulse, reduceMotion, showSheen]);

  const pageDots = useMemo(() => forms.map((_, i) => i), [forms]);

  return (
    <View style={styles.root} pointerEvents="box-none">
      {forms.map((form, index) => (
        <FormCard
          key={form.id}
          index={index}
          form={form}
          page={page}
          hold={hold}
          sealU={sealU}
          sealing={sealing}
          isActive={index === activePage}
          sheen={sheen}
          holdHint={holdHint}
        />
      ))}

      {/* Hold ring: breathes while idle, fills clockwise in gold as the hold fills. */}
      <HoldRing
        hold={hold}
        page={page}
        breathe={breathe}
        arrivalPulse={arrivalPulse}
        flash={flash}
        sealing={sealing}
        sealU={sealU}
      />

      <PageDots page={page} dots={pageDots} sealU={sealU} />

      {sealing ? <SealPayoff sealU={sealU} text={intentionText} /> : null}

      {/* The touch surface: one target above the images so touches are in one coordinate space. */}
      {!sealing ? (
        <View
          style={styles.touchSurface}
          {...panHandlers}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={`${FORM_LABELS[activePage] ?? 'Form'}${styleName ? `, ${styleName}` : ''}. Swipe to change. Hold to seal.`}
          accessibilityActions={[
            { name: 'increment', label: 'Next Form' },
            { name: 'decrement', label: 'Previous Form' },
            { name: 'activate', label: 'Seal this Form' },
          ]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'increment') controller.goToPage(activePage + 1);
            else if (event.nativeEvent.actionName === 'decrement') controller.goToPage(activePage - 1);
            else if (event.nativeEvent.actionName === 'activate') controller.sealNow();
          }}
        />
      ) : null}

      {!sealing ? (
        <HoldToSealPill
          hold={hold}
          sealU={sealU}
          onPressIn={controller.beginExternalHold}
          onPressOut={controller.endExternalHold}
        />
      ) : null}
    </View>
  );
}

interface FormCardProps {
  index: number;
  form: GeneratedForm;
  page: ChooseController['page'];
  hold: ChooseController['hold'];
  sealU: ChooseController['sealU'];
  sealing: boolean;
  isActive: boolean;
  sheen: SharedValue<number>;
  holdHint: 'idle' | 'holding';
}

function FormCard({ index, form, page, hold, sealU, sealing, isActive, sheen }: FormCardProps) {
  // DEFERRED: transform-only sealing card (polish brief F1). The contraction animates layout props
  // (left/top/width/height/borderRadius), but entirely on the UI thread: no JS work per frame now
  // that the seal clock runs there too. A transform-only version needs a non-uniform clip (a Skia
  // RoundedRect clip, or a scaled square mask with counter-scaled content, which distorts the
  // corner radius), and which of those profiles best is a device measurement. Revisit if the FPS
  // probe still shows frames over budget during the contraction.
  // Position: pages sit side by side; the sealed card leaves the pager and contracts to a medallion.
  const frame = useAnimatedStyle(() => {
    const offset = (index - page.value) * PAGE_PITCH;
    if (!sealing) {
      return {
        left: CARD.x + offset,
        top: CARD.y,
        width: CARD.width,
        height: CARD.height,
        // The same circle the sealed medallion shows: what is visible here is exactly what is kept.
        borderRadius: CARD.width / 2,
        opacity: 1,
        transform: [{ scale: 1 + 0.025 * hold.value }],
      };
    }

    if (!isActive) {
      return {
        left: CARD.x + offset,
        top: CARD.y,
        width: CARD.width,
        height: CARD.height,
        borderRadius: CARD.width / 2,
        opacity: 1 - Math.min(1, sealU.value * 4),
        transform: [{ scale: 1 }],
      };
    }

    const shape = sealCard(sealU.value);
    return {
      left: DESIGN_WIDTH / 2 - shape.width / 2,
      top: shape.centerY - shape.height / 2,
      width: shape.width,
      height: shape.height,
      // Card and medallion are both squares, so a half-width radius keeps one unbroken circle.
      borderRadius: shape.width / 2,
      opacity: 1,
      transform: [{ scale: sealPress(sealU.value) * sealPulse(sealU.value) }],
    };
  });

  // The image keeps the anchor at the clip's centre while the clip contracts around it.
  const content = useAnimatedStyle(() => {
    if (!(sealing && isActive)) {
      return { left: 0, top: 0, transform: [{ scale: 1 }] };
    }
    const shape = sealCard(sealU.value);
    const e = interpolate(shape.contentScale, [1, 0.5], [0, 1]);
    const pivotY = CARD.height / 2 + (ANCHOR_IN_CARD.y - CARD.height / 2) * e;
    return {
      left: shape.width / 2 - ANCHOR_IN_CARD.x,
      top: shape.height / 2 - pivotY,
      transformOrigin: `${ANCHOR_IN_CARD.x}px ${pivotY}px`,
      transform: [{ scale: shape.contentScale }],
    };
  });

  // The labels sit under the card on the page, travelling with it and leaving first on seal.
  const labels = useAnimatedStyle(() => {
    const offset = (index - page.value) * PAGE_PITCH;
    let opacity = 1;
    if (sealing) opacity = isActive ? sealCard(sealU.value).chromeAlpha : 1 - Math.min(1, sealU.value * 4);
    return { left: CARD.x + offset, opacity };
  });

  const sheenStyle = useAnimatedStyle(() => ({
    opacity: interpolate(sheen.value, [0, 0.15, 0.85, 1], [0, 0.55, 0.55, 0]),
    transform: [{ translateX: interpolate(sheen.value, [0, 1], [-CARD.width, CARD.width]) }, { rotate: '-20deg' }],
  }));

  return (
    <>
    <Animated.View style={[styles.card, frame]} pointerEvents="none">
      <Animated.View style={[styles.content, content]}>
        {form.uri ? (
          <OptimizedImage uri={form.uri} style={styles.image} resizeMode="cover" />
        ) : (
          <View style={[styles.image, styles.missing]} />
        )}
        <Animated.View style={[styles.sheen, sheenStyle]}>
          <LinearGradient
            colors={['transparent', 'rgba(255, 255, 255, 0.5)', 'transparent']}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      </Animated.View>
    </Animated.View>
    <Animated.View style={[styles.labels, labels]} pointerEvents="none">
      {/* One label per card, centred on the card's own axis and travelling with it. The style was
          already chosen on the previous beat, so it is not repeated under both Forms. */}
      <Text style={styles.formLabel}>{FORM_LABELS[index].toUpperCase()}</Text>
    </Animated.View>
    </>
  );
}

interface HoldRingProps {
  hold: ChooseController['hold'];
  page: ChooseController['page'];
  breathe: SharedValue<number>;
  arrivalPulse: SharedValue<number>;
  flash: ChooseController['flash'];
  sealing: boolean;
  sealU: ChooseController['sealU'];
}

function HoldRing({ hold, breathe, arrivalPulse, flash, sealing, sealU, page }: HoldRingProps) {
  // The ring belongs to a settled card: it fades while the pager is mid-swipe.
  const style = useAnimatedStyle(() => {
    // The arrival pulse swells the ring 6% and settles back (a half-sine over its 400 ms).
    const pulse = 1 + 0.06 * Math.sin(Math.PI * arrivalPulse.value);
    return {
      opacity: sealing
        ? 1 - Math.min(1, sealU.value * 6)
        : 1 - Math.min(1, Math.abs(page.value - Math.round(page.value)) * 8),
      transform: [{ scale: pulse }],
    };
  });

  // Cream stroke breathes 0.55 <-> 0.95; the ink outline holds steady. Both leave as the hold fills.
  const idle = useAnimatedProps(() => ({
    strokeOpacity: (0.55 + 0.4 * breathe.value) * (1 - hold.value),
  }));
  const outline = useAnimatedProps(() => ({
    strokeOpacity: 0.35 * (1 - hold.value),
  }));

  // The gold centre dot pulses on the breathe clock and fades as the hold rises.
  const dot = useAnimatedStyle(() => ({
    opacity:
      (1 - Math.min(1, hold.value * 3)) *
      (sealing
        ? 1 - Math.min(1, sealU.value * 6)
        : 1 - Math.min(1, Math.abs(page.value - Math.round(page.value)) * 8)),
    transform: [{ scale: 1 + 0.25 * breathe.value }],
  }));

  const fill = useAnimatedProps(() => ({
    strokeDashoffset: RING_CIRCUMFERENCE * (1 - hold.value),
    strokeWidth: RING_FILL_STROKE + RING_FILL_STROKE * 0.2 * hold.value,
    strokeOpacity: hold.value > 0.005 ? 1 : 0,
  }));

  const flashStyle = useAnimatedStyle(() => {
    const f = sealFlash(flash.value);
    return { opacity: f.alpha, transform: [{ scale: f.scale }] };
  });

  const c = RING_SIZE / 2;
  return (
    <>
      <Animated.View style={[styles.ring, style]} pointerEvents="none">
        <Svg width={RING_SIZE} height={RING_SIZE}>
          <AnimatedCircle
            cx={c}
            cy={c}
            r={RING_OUTLINE_R}
            stroke={colors.creation.ink}
            strokeWidth={1}
            fill="none"
            animatedProps={outline}
          />
          <AnimatedCircle
            cx={c}
            cy={c}
            r={HOLD.radius}
            stroke={RING_CREAM}
            strokeWidth={RING_STROKE}
            fill="none"
            animatedProps={idle}
          />
          <AnimatedCircle
            cx={c}
            cy={c}
            r={HOLD.radius}
            stroke={colors.creation.gold}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`}
            rotation={-90}
            origin={`${c}, ${c}`}
            animatedProps={fill}
          />
        </Svg>
      </Animated.View>
      <Animated.View style={[styles.centerDot, dot]} pointerEvents="none" />
      <Animated.View style={[styles.ring, flashStyle]} pointerEvents="none">
        <Svg width={RING_SIZE} height={RING_SIZE}>
          <Circle
            cx={c}
            cy={c}
            r={HOLD.radius}
            stroke={colors.creation.gold}
            strokeWidth={RING_FILL_STROKE * 1.2}
            fill="none"
          />
        </Svg>
      </Animated.View>
    </>
  );
}

/**
 * The emotional peak: as the medallion pulses once, a ring of light leaves it and the person's
 * sentence settles beneath it. Symbol and sentence, married.
 */
function SealPayoff({ sealU, text }: { sealU: ChooseController['sealU']; text: string }) {
  const halo = useAnimatedStyle(() => {
    const h = sealHalo(sealU.value);
    return { opacity: h.alpha, transform: [{ scale: h.scale }] };
  });
  const sentence = useAnimatedStyle(() => {
    const a = sealSentenceAlpha(sealU.value);
    return { opacity: a, transform: [{ translateY: (1 - a) * 8 }] };
  });

  return (
    <>
      <Animated.View style={[styles.halo, halo]} pointerEvents="none" />
      <Animated.View style={[styles.sentenceWrap, sentence]} pointerEvents="none">
        <Text style={styles.sentence} numberOfLines={4} accessibilityLiveRegion="polite">
          {text}
        </Text>
      </Animated.View>
    </>
  );
}

function PageDots({
  page,
  dots,
  sealU,
}: {
  page: ChooseController['page'];
  dots: number[];
  sealU: ChooseController['sealU'];
}) {
  return (
    <View style={styles.dots} pointerEvents="none">
      {dots.map((i) => (
        <Dot key={i} index={i} page={page} sealU={sealU} />
      ))}
    </View>
  );
}

function Dot({ index, page, sealU }: { index: number; page: ChooseController['page']; sealU: ChooseController['sealU'] }) {
  const style = useAnimatedStyle(() => ({
    opacity: (Math.abs(page.value - index) < 0.5 ? 0.9 : 0.25) * (1 - Math.min(1, sealU.value * 5)),
  }));
  return <Animated.View style={[styles.dot, style]} />;
}

function HoldToSealPill({
  hold,
  sealU,
  onPressIn,
  onPressOut,
}: {
  hold: ChooseController['hold'];
  sealU: ChooseController['sealU'];
  onPressIn: () => void;
  onPressOut: () => void;
}) {
  const wrapStyle = useAnimatedStyle(() => ({
    opacity: 1 - Math.min(1, sealU.value * 5),
  }));
  const [pillWidth, setPillWidth] = useState(0);
  const fillStyle = useAnimatedStyle(() => ({
    width: `${Math.max(0, Math.min(1, hold.value)) * 100}%`,
  }));

  return (
    <Animated.View style={[styles.holdPillWrap, wrapStyle]}>
      <Pressable
        testID="choose-hold-to-seal-button"
        accessibilityRole="button"
        accessibilityLabel="Hold to seal Anchor"
        accessibilityHint="Press and hold to seal this Anchor"
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        style={styles.holdPill}
        onLayout={(event) => setPillWidth(event.nativeEvent.layout.width)}
      >
        <View style={styles.holdPillContent} pointerEvents="none">
          <HoldPillLabel tone="light" />
        </View>
        {/* The gold fill carries its own navy copy of the label, clipped to the fill, so every
            letter flips from cream to navy exactly as the gold passes under it. */}
        <Animated.View style={[styles.holdPillFill, fillStyle]} pointerEvents="none">
          {pillWidth > 0 ? (
            <View style={[styles.holdPillContent, styles.holdPillContentOnFill, { width: pillWidth }]}>
              <HoldPillLabel tone="dark" />
            </View>
          ) : null}
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

/** Hold-pill navy: matches the app's ink, so the label reads crisply on the warm-gold fill. */
const HOLD_PILL_INK = '#0F1419';

function HoldPillLabel({ tone }: { tone: 'light' | 'dark' }) {
  const ink = tone === 'dark' ? HOLD_PILL_INK : 'rgba(247, 244, 238, 0.85)';
  return (
    <View
      style={styles.holdPillLabelRow}
      accessibilityElementsHidden={tone === 'dark'}
      importantForAccessibility={tone === 'dark' ? 'no-hide-descendants' : 'auto'}
    >
      <View style={[styles.holdPillIconOuter, { borderColor: ink }]}>
        <View style={[styles.holdPillIconInner, { borderColor: ink }]} />
      </View>
      <Text style={[styles.holdPillText, tone === 'dark' && { color: HOLD_PILL_INK }]}>Hold to seal Anchor</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { position: 'absolute', left: 0, top: 0, width: DESIGN_WIDTH, height: DESIGN_HEIGHT },
  card: { position: 'absolute', overflow: 'hidden', backgroundColor: colors.creation.cream },
  content: { position: 'absolute', width: CARD.width, height: CARD.height },
  image: { width: CARD.width, height: CARD.height },
  missing: { backgroundColor: colors.creation.hairline },
  sheen: { position: 'absolute', top: -40, bottom: -40, left: CARD.width * 0.3, width: 80 },
  labels: { position: 'absolute', top: CARD.y + CARD.height + 26, width: CARD.width, alignItems: 'center' },
  formLabel: {
    textAlign: 'center',
    fontFamily: 'Figtree-SemiBold',
    fontSize: 12,
    letterSpacing: 3,
    color: colors.creation.ink,
    opacity: 0.9,
  },
  hint: {
    marginTop: 22,
    textAlign: 'center',
    fontFamily: 'Figtree-Regular',
    fontSize: 13,
    color: colors.creation.ink,
    opacity: 0.8,
  },
  ring: {
    position: 'absolute',
    left: HOLD.centerX - RING_SIZE / 2,
    top: HOLD.centerY - RING_SIZE / 2,
    width: RING_SIZE,
    height: RING_SIZE,
  },
  centerDot: {
    position: 'absolute',
    left: HOLD.centerX - 4,
    top: HOLD.centerY - 4,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.creation.gold,
  },
  halo: {
    position: 'absolute',
    left: MEDALLION.centerX - MEDALLION.size / 2,
    top: MEDALLION.centerY - MEDALLION.size / 2,
    width: MEDALLION.size,
    height: MEDALLION.size,
    borderRadius: MEDALLION.size / 2,
    borderWidth: 2,
    borderColor: colors.creation.gold,
  },
  sentenceWrap: {
    position: 'absolute',
    left: (DESIGN_WIDTH - 306) / 2,
    width: 306,
    top: MEDALLION.centerY + MEDALLION.size / 2 + 40,
    alignItems: 'center',
  },
  sentence: {
    textAlign: 'center',
    fontFamily: 'EBGaramond-Regular',
    fontSize: 24,
    lineHeight: 31,
    color: colors.creation.ink,
  },
  dots: {
    position: 'absolute',
    left: 0,
    width: DESIGN_WIDTH,
    bottom: 108,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 12,
  },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.creation.ink },
  touchSurface: {
    position: 'absolute',
    left: 0,
    width: DESIGN_WIDTH,
    top: TOUCH_SURFACE.top,
    height: 615,
  },
  holdPillWrap: {
    position: 'absolute',
    left: 25,
    right: 25,
    bottom: 38,
  },
  holdPill: {
    height: 56,
    borderRadius: 40,
    backgroundColor: '#0F141D',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  holdPillFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: '#C9A978',
    overflow: 'hidden',
  },
  holdPillContent: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  holdPillContentOnFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
  },
  holdPillLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  holdPillIconOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: 'rgba(247, 244, 238, 0.85)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  holdPillIconInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: 'rgba(247, 244, 238, 0.85)',
  },
  holdPillText: {
    fontFamily: 'Inter-SemiBold',
    fontSize: 15,
    color: '#F7F4EE',
  },
});
