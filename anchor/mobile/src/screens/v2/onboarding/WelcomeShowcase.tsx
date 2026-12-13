import React, { useEffect, useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { ThreadAura } from "@/components/v2/anchor/ThreadAura";
import { getCategoryColor } from "@/theme/v2/categories";

export const WELCOME_SHOWCASE = [
  {
    quote: "I stay focused on what matters most",
    art: require("@/assets/onboarding/welcome-anchor-1.png"),
    // Glow colour picked to suit the artwork.
    glow: "relationships",
  },
  {
    quote: "I give my family my time not just my work",
    art: require("@/assets/onboarding/welcome-anchor-2.png"),
    glow: "abundance",
  },
  {
    quote: "I am building a life I'm excited to wake up to",
    art: require("@/assets/onboarding/welcome-anchor-3.png"),
    glow: "health",
  },
] as const;

/**
 * Trial of the thread strength glow, as a 0–100 strength. Dev builds only until it is
 * approved; 0 turns it off.
 */
export const WELCOME_GLOW_STRENGTH = __DEV__ ? 75 : 0;

/** Length of one swap: outgoing leaves over 0–300ms, incoming arrives over 200–600ms. */
export const WELCOME_TRANSITION_MS = 600;
const OUT_MS = 300;
const IN_DELAY_MS = 200;
const IN_MS = 400;
const HOLD_MS = 5300;
const INTRO_MS = 400;
const QUOTE_SHIFT = 5;
const EMBLEM_SCALE_FROM = 0.96;

/**
 * Where one slide sits for a given clock position. Whole numbers are rests (slide
 * `position % count` is showing); the fraction in between is a swap to the next one.
 * `shift` is 1 while waiting to arrive, 0 at rest and -1 once it has left.
 *
 * Quote and emblem both read from this, so they cannot drift apart.
 */
export function welcomeSlideFrame(index: number, position: number, count: number) {
  "worklet";
  const step = Math.floor(position);
  const ms = (position - step) * WELCOME_TRANSITION_MS;
  const from = step % count;

  if (ms === 0) return { opacity: index === from ? 1 : 0, shift: 0 };

  if (index === from) {
    const p = Math.min(ms / OUT_MS, 1);
    // Ease-in keeps the outgoing slide solid while the incoming one gets going.
    return { opacity: 1 - p * p, shift: -p * p };
  }

  if (index === (step + 1) % count) {
    const p = Math.min(Math.max((ms - IN_DELAY_MS) / IN_MS, 0), 1);
    const eased = 1 - (1 - p) * (1 - p) * (1 - p);
    return { opacity: eased, shift: 1 - eased };
  }

  return { opacity: 0, shift: 0 };
}

type LayerProps = {
  index: number;
  active: boolean;
  position: SharedValue<number>;
  intro: SharedValue<number>;
};

function QuoteLayer({ index, active, position, intro, compact }: LayerProps & { compact: boolean }) {
  const animStyle = useAnimatedStyle(() => {
    const frame = welcomeSlideFrame(index, position.value, WELCOME_SHOWCASE.length);
    return {
      opacity: frame.opacity * intro.value,
      transform: [{ translateY: frame.shift * QUOTE_SHIFT }],
    };
  });

  return (
    <Animated.View
      style={[styles.quoteLayer, animStyle]}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? "auto" : "no-hide-descendants"}
    >
      <Text
        style={[styles.quoteText, compact && styles.quoteTextCompact]}
        numberOfLines={2}
        adjustsFontSizeToFit
      >
        {`“${WELCOME_SHOWCASE[index].quote}”`}
      </Text>
    </Animated.View>
  );
}

function GlowLayer({
  index,
  active,
  position,
  intro,
  size,
  reduceMotion,
}: LayerProps & { size: number; reduceMotion: boolean }) {
  const animStyle = useAnimatedStyle(() => ({
    opacity: welcomeSlideFrame(index, position.value, WELCOME_SHOWCASE.length).opacity * intro.value,
  }));

  return (
    <Animated.View style={[styles.glowWrap, { width: size, height: size }, animStyle]}>
      <ThreadAura
        svg=""
        threadStrength={WELCOME_GLOW_STRENGTH}
        categoryColor={getCategoryColor(WELCOME_SHOWCASE[index].glow)}
        size={size}
        artworkSize={size}
        variant="details"
        active={active}
        reducedMotion={reduceMotion}
      />
    </Animated.View>
  );
}

function EmblemLayer({ index, active, position, intro }: LayerProps) {
  const animStyle = useAnimatedStyle(() => {
    const frame = welcomeSlideFrame(index, position.value, WELCOME_SHOWCASE.length);
    return {
      opacity: frame.opacity * intro.value,
      transform: [{ scale: 1 - (1 - EMBLEM_SCALE_FROM) * Math.max(frame.shift, 0) }],
    };
  });

  return (
    <Animated.View
      style={[styles.emblemWrap, animStyle]}
      testID={`welcome-emblem-${index}`}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? "auto" : "no-hide-descendants"}
    >
      <Image
        source={WELCOME_SHOWCASE[index].art}
        resizeMode="contain"
        // Android fades images in by default, which would fight the crossfade.
        fadeDuration={0}
        style={styles.emblemImage}
        accessibilityLabel={active ? "Example Anchor emblem" : undefined}
      />
    </Animated.View>
  );
}

/** Looping quote + emblem examples on the Welcome screen. Never blocks the CTA. */
export function WelcomeShowcase({ compact, reduceMotion }: { compact: boolean; reduceMotion: boolean }) {
  const orbitSize = compact ? 196 : 230;
  const bridgeHeight = compact ? 22 : 32;
  // The emblem disc: inside the ring's 1px border and the 7px inset.
  const emblemSize = orbitSize - 16;

  const [activeIndex, setActiveIndex] = useState(0);
  const position = useSharedValue(0);
  const intro = useSharedValue(reduceMotion ? 1 : 0);
  const breatheScale = useSharedValue(1);
  const orbitAngle = useSharedValue(reduceMotion ? 38 : 2);

  // Ring and dot run on their own loop, untouched by slide swaps.
  useEffect(() => {
    if (reduceMotion) {
      breatheScale.value = 1;
      orbitAngle.value = 38;
      return;
    }

    orbitAngle.value = withRepeat(
      withTiming(362, { duration: 28000, easing: Easing.linear, reduceMotion: ReduceMotion.Never }),
      -1,
      false,
      undefined,
      ReduceMotion.Never,
    );
    breatheScale.value = withDelay(
      2000,
      withRepeat(
        withSequence(
          withTiming(1.015, { duration: 3000, easing: Easing.inOut(Easing.sin), reduceMotion: ReduceMotion.Never }),
          withTiming(1, { duration: 3000, easing: Easing.inOut(Easing.sin), reduceMotion: ReduceMotion.Never }),
        ),
        -1,
        false,
        undefined,
        ReduceMotion.Never,
      ),
    );

    return () => {
      cancelAnimation(breatheScale);
      cancelAnimation(orbitAngle);
    };
  }, [breatheScale, orbitAngle, reduceMotion]);

  useEffect(() => {
    position.value = 0;
    setActiveIndex(0);
    if (reduceMotion) {
      intro.value = 1;
      return;
    }

    intro.value = withTiming(1, { duration: INTRO_MS, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never });

    let step = 0;
    const timer = setInterval(() => {
      step += 1;
      position.value = withTiming(step, {
        duration: WELCOME_TRANSITION_MS,
        easing: Easing.linear,
        reduceMotion: ReduceMotion.Never,
      });
      setActiveIndex(step % WELCOME_SHOWCASE.length);
    }, HOLD_MS + WELCOME_TRANSITION_MS);

    return () => {
      clearInterval(timer);
      cancelAnimation(position);
      cancelAnimation(intro);
    };
  }, [intro, position, reduceMotion]);

  const orbitContainerAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: breatheScale.value }],
  }));

  const orbitDotAnimStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${orbitAngle.value}deg` }],
  }));

  return (
    <View style={styles.showcaseWrap} pointerEvents="none">
      <View style={styles.quoteBox} accessible accessibilityLabel={WELCOME_SHOWCASE[activeIndex].quote}>
        {WELCOME_SHOWCASE.map((item, index) => (
          <QuoteLayer
            key={item.quote}
            index={index}
            active={index === activeIndex}
            position={position}
            intro={intro}
            compact={compact}
          />
        ))}
      </View>

      {/* Static on purpose: animating its height left a stray tick behind during swaps. */}
      <View style={[styles.bridgeSlot, { height: bridgeHeight }]}>
        <View style={styles.bridgeLine} />
      </View>

      <Animated.View
        style={[
          styles.orbitOuter,
          { width: orbitSize, height: orbitSize, borderRadius: orbitSize / 2 },
          orbitContainerAnimStyle,
        ]}
      >
        {WELCOME_GLOW_STRENGTH > 0
          ? WELCOME_SHOWCASE.map((item, index) => (
              <GlowLayer
                key={item.quote}
                index={index}
                // The previous slide stays lit while it fades; the third one rests.
                active={index === activeIndex || index === (activeIndex + WELCOME_SHOWCASE.length - 1) % WELCOME_SHOWCASE.length}
                position={position}
                intro={intro}
                size={emblemSize}
                reduceMotion={reduceMotion}
              />
            ))
          : null}

        {/* Rotating container for the orbiting gold dot */}
        <Animated.View style={[StyleSheet.absoluteFill, orbitDotAnimStyle]}>
          <View style={styles.orbitDot} />
        </Animated.View>

        {WELCOME_SHOWCASE.map((item, index) => (
          <EmblemLayer
            key={item.quote}
            index={index}
            active={index === activeIndex}
            position={position}
            intro={intro}
          />
        ))}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  showcaseWrap: {
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
    marginVertical: 4,
  },
  quoteBox: {
    alignSelf: "stretch",
    height: 60,
    // Keeps the glow behind the words.
    zIndex: 1,
  },
  quoteLayer: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  quoteText: {
    color: "#EAE6DF",
    fontFamily: "EBGaramond-Italic",
    fontSize: 25,
    lineHeight: 29,
    textAlign: "center",
    maxWidth: 320,
  },
  quoteTextCompact: {
    fontSize: 22,
    lineHeight: 26,
  },
  bridgeSlot: {
    alignItems: "center",
    marginTop: 8,
    marginBottom: 4,
  },
  bridgeLine: {
    flex: 1,
    width: 1,
    backgroundColor: "rgba(201, 169, 120, 0.6)",
  },
  orbitOuter: {
    borderWidth: 1,
    borderColor: "rgba(201, 169, 120, 0.25)",
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  orbitDot: {
    position: "absolute",
    top: -2.5,
    alignSelf: "center",
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: "#C9A978",
  },
  glowWrap: {
    position: "absolute",
    top: 7,
    left: 7,
  },
  emblemWrap: {
    position: "absolute",
    top: 7,
    right: 7,
    bottom: 7,
    left: 7,
    borderRadius: 999,
    overflow: "hidden",
  },
  emblemImage: {
    width: "100%",
    height: "100%",
  },
});
