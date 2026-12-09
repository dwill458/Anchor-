import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Dimensions,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import Animated, {
  Easing,
  Extrapolation,
  ReduceMotion,
  cancelAnimation,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Circle, Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { ArrowRight } from "lucide-react-native";
import { distillIntention } from "@/utils/sigil/distillation";
import { useFirstRunStore } from "@/stores/v2/firstRunStore";
import {
  ONBOARDING_STEPS,
  type OnboardingStep,
} from "@/constants/v2/onboarding";
import { colors } from "@/theme/v2";
import { useCreationReduceMotion, v2Haptics } from "@/hooks/v2";
import type { AnchorCategory } from "@/types";
import { V2OnboardingExplain } from "./V2OnboardingExplain";
import { V2OnboardingFocusArea } from "./V2OnboardingFocusArea";
import { OpeningProgressHeader } from "./OpeningProgressHeader";
import { easeInOutCubic, handoffTimeline, seg } from "./openingHandoff";
import { categoryHandoffTimeline } from "./categoryHandoff";
import { OnboardingAnalytics } from "@/services/v2/onboardingAnalytics";

/** Screen 3 mounts beneath Screen 2 this long after Screen 2 starts, so it is decoded before Continue. */
const FOCUS_PRELOAD_DELAY_MS = 600;
/** If the runner plate never reports ready (e.g. decode failure), don't hold Screen 2's CTA forever. */
const FOCUS_READY_FALLBACK_MS = 3000;
/** Steps from the earlier eight-step onboarding; a draft saved on one resumes at the question. */
const RETIRED_STEPS = new Set<string>(["outcome", "meaning", "friction", "system", "handoff", "life", "need", "summary"]);

const WELCOME_SHOWCASE = [
  {
    quote: "I stay focused on what matters most",
    art: require("@/assets/onboarding/welcome-anchor-1.png"),
  },
  {
    quote: "I give my family my time not just my work",
    art: require("@/assets/onboarding/welcome-anchor-2.png"),
  },
  {
    quote: "I am building a life I'm excited to wake up to",
    art: require("@/assets/onboarding/welcome-anchor-3.png"),
  },
] as const;

type QuoteGlyph = { ch: string; highlight: boolean; index: number };

/** Tokenize quote into non-breaking words while marking only the first occurrence of each real unique consonant. */
function tokenizeQuoteWords(quote: string): { words: QuoteGlyph[][]; total: number } {
  const uniqueSet = new Set(distillIntention(quote).finalLetters.map((l) => l.toUpperCase()));
  const seen = new Set<string>();
  const full = `“${quote}”`;
  const words: QuoteGlyph[][] = [];
  let current: QuoteGlyph[] = [];
  let index = 0;

  for (const ch of [...full]) {
    if (ch === " ") {
      if (current.length > 0) {
        words.push(current);
        current = [];
      }
      index += 1;
      continue;
    }
    const upper = ch.toUpperCase();
    let highlight = false;
    if (uniqueSet.has(upper) && !seen.has(upper)) {
      seen.add(upper);
      highlight = true;
    }
    current.push({ ch, highlight, index });
    index += 1;
  }
  if (current.length > 0) {
    words.push(current);
  }
  return { words, total: Math.max(index, 1) };
}

function DistillGlyph({
  glyph,
  total,
  progress,
  compact,
}: {
  glyph: QuoteGlyph;
  total: number;
  progress: SharedValue<number>;
  compact: boolean;
}) {
  const start = (glyph.index / Math.max(total - 1, 1)) * 0.65;
  const end = Math.min(1, start + 0.35);

  const animStyle = useAnimatedStyle(() => {
    const p = interpolate(progress.value, [start, end], [0, 1], Extrapolation.CLAMP);
    if (glyph.highlight) {
      return {
        color: interpolateColor(p, [0, 1], ["#F7F4EE", "#C9A978"]),
        opacity: 1,
      };
    }
    return {
      color: "#F7F4EE",
      opacity: interpolate(p, [0, 1], [1, 0.4], Extrapolation.CLAMP),
    };
  });

  return (
    <Animated.Text style={[styles.quoteText, compact && styles.quoteTextCompact, animStyle]}>
      {glyph.ch}
    </Animated.Text>
  );
}

function WelcomeAnchorLogo() {
  return (
    <Svg width={25} height={39} viewBox="0 0 32 50" fill="none" accessibilityLabel="Anchor brand mark">
      <Circle cx={16} cy={4} r={2.8} stroke="#E7DCC8" strokeWidth={2.2} />
      <Path
        d="M16 7V47M2 14H30L4 38H28L2 14ZM4 38L16 48L28 38"
        stroke="#E7DCC8"
        strokeWidth={2.2}
        strokeLinejoin="round"
      />
      <Path d="M16 20V32M10 26H22" stroke="#C9A978" strokeWidth={2.2} strokeLinecap="round" />
    </Svg>
  );
}

type Props = {
  onSignIn: () => void;
  onCreate: () => void;
  onRestore?: () => void;
  onDevSkip?: () => void;
  onDevSeed?: () => void;
};

function Welcome({
  onStart,
  onSignIn,
  onCreate,
  onDevSkip,
  onDevSeed,
  reduceMotion,
}: {
  onStart: () => void;
  onSignIn: () => void;
  onCreate?: () => void;
  onRestore?: () => void;
  onDevSkip?: () => void;
  onDevSeed?: () => void;
  reduceMotion: boolean;
}) {
  const windowDim = useWindowDimensions();
  const screenDim = Dimensions.get("window");
  const height = windowDim.height || screenDim.height || 844;
  const insets = useSafeAreaInsets();
  const compact = height < 760;
  const orbitSize = compact ? 196 : 230;
  const bridgeHeight = compact ? 22 : 32;

  const [activeIndex, setActiveIndex] = useState(0);
  const tokenizedQuotes = useMemo(
    () => WELCOME_SHOWCASE.map((item) => tokenizeQuoteWords(item.quote)),
    [],
  );

  // 3-beat Reanimated loop (never blocks CTA):
  // Beat 1 (0.0s–0.4s): Full quote fades in cleanly in uniform #F7F4EE
  // Beat 2 (0.4s–1.2s): Left-to-right distillation — unique consonants transition to #C9A978 while vowels/dups dim to 0.40
  // Beat 3 (1.2s–2.0s): Crisp 1px #C9A978 (60%) hairline draws downward to emblem as emblem reveals (0.96 -> 1.00)
  // Hold ~3.5s, then crossfade smoothly to the next Anchor and loop.
  const quoteOpacity = useSharedValue(reduceMotion ? 1 : 0);
  const distillProgress = useSharedValue(reduceMotion ? 1 : 0);
  const hairlineProgress = useSharedValue(reduceMotion ? 1 : 0);
  const emblemOpacity = useSharedValue(reduceMotion ? 1 : 0);
  const emblemScale = useSharedValue(reduceMotion ? 1 : 0.96);
  const breatheScale = useSharedValue(1);
  const orbitAngle = useSharedValue(reduceMotion ? 38 : 2);

  const playThreeBeatCycle = useCallback(() => {
    quoteOpacity.value = 0;
    distillProgress.value = 0;
    hairlineProgress.value = 0;
    emblemOpacity.value = 0;
    emblemScale.value = 0.96;

    // Beat 1: 0.0s–0.4s uniform #F7F4EE quote fade-in
    quoteOpacity.value = withTiming(1, { duration: 400, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never });

    // Beat 2: 0.4s–1.2s left-to-right staggered unique-consonant distillation
    distillProgress.value = withDelay(
      400,
      withTiming(1, { duration: 800, easing: Easing.inOut(Easing.cubic), reduceMotion: ReduceMotion.Never }),
    );

    // Beat 3: 1.2s–2.0s vertical hairline draws downward + circular emblem reveals (0.96 -> 1.00)
    hairlineProgress.value = withDelay(
      1200,
      withTiming(1, { duration: 800, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never }),
    );
    emblemOpacity.value = withDelay(
      1200,
      withTiming(1, { duration: 800, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never }),
    );
    emblemScale.value = withDelay(
      1200,
      withTiming(1, { duration: 800, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never }),
    );
  }, [distillProgress, emblemOpacity, emblemScale, hairlineProgress, quoteOpacity]);

  useEffect(() => {
    if (reduceMotion) {
      quoteOpacity.value = 1;
      distillProgress.value = 1;
      hairlineProgress.value = 1;
      emblemOpacity.value = 1;
      emblemScale.value = 1;
      breatheScale.value = 1;
      orbitAngle.value = 38;
      return;
    }

    playThreeBeatCycle();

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
      cancelAnimation(quoteOpacity);
      cancelAnimation(distillProgress);
      cancelAnimation(hairlineProgress);
      cancelAnimation(emblemOpacity);
      cancelAnimation(emblemScale);
      cancelAnimation(breatheScale);
      cancelAnimation(orbitAngle);
    };
  }, [breatheScale, distillProgress, emblemOpacity, emblemScale, hairlineProgress, orbitAngle, playThreeBeatCycle, quoteOpacity, reduceMotion]);

  // Hold ~3.5s after 2.0s reveal (5.5s total), then crossfade out and play the 3 beats for the next Anchor
  useEffect(() => {
    if (reduceMotion) return;
    let swapTimer: ReturnType<typeof setTimeout> | null = null;
    let cycleTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = () => {
      cycleTimer = setTimeout(() => {
        quoteOpacity.value = withTiming(0, { duration: 360, easing: Easing.inOut(Easing.cubic), reduceMotion: ReduceMotion.Never });
        hairlineProgress.value = withTiming(0, { duration: 320, easing: Easing.inOut(Easing.cubic), reduceMotion: ReduceMotion.Never });
        emblemOpacity.value = withTiming(0, { duration: 380, easing: Easing.inOut(Easing.cubic), reduceMotion: ReduceMotion.Never });
        emblemScale.value = withTiming(0.96, { duration: 380, easing: Easing.inOut(Easing.cubic), reduceMotion: ReduceMotion.Never });
        swapTimer = setTimeout(() => {
          setActiveIndex((prev) => (prev + 1) % WELCOME_SHOWCASE.length);
          playThreeBeatCycle();
          scheduleNext();
        }, 400);
      }, 5500);
    };

    scheduleNext();

    return () => {
      if (cycleTimer) clearTimeout(cycleTimer);
      if (swapTimer) clearTimeout(swapTimer);
    };
  }, [emblemOpacity, emblemScale, hairlineProgress, playThreeBeatCycle, quoteOpacity, reduceMotion]);

  const quoteAnimStyle = useAnimatedStyle(() => ({
    opacity: quoteOpacity.value,
  }));

  const hairlineAnimStyle = useAnimatedStyle(() => ({
    height: hairlineProgress.value * bridgeHeight,
  }));

  const orbitContainerAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: breatheScale.value }],
  }));

  const emblemAnimStyle = useAnimatedStyle(() => ({
    opacity: emblemOpacity.value,
    transform: [{ scale: emblemScale.value }],
  }));

  const orbitDotAnimStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${orbitAngle.value}deg` }],
  }));

  const activeQuote = tokenizedQuotes[activeIndex];
  const activeArt = WELCOME_SHOWCASE[activeIndex].art;

  return (
    <View style={styles.fullBleed} testID="v2-onboarding-welcome">
      <StatusBar style="light" />
      <View
        style={[
          styles.welcomeContentContainer,
          {
            paddingTop: Math.max(insets.top, 16) + (compact ? 10 : 18),
            paddingBottom: Math.max(insets.bottom, 16) + 10,
          },
        ]}
      >
        {/* Top brand lockup */}
        <View style={styles.welcomeCenter}>
          <WelcomeAnchorLogo />
          <Text style={styles.wordmark}>ANCHOR</Text>
        </View>

        {/* Center 3-beat hero showcase (non-blocking) */}
        <View style={styles.showcaseWrap} pointerEvents="none">
          <Animated.View style={[styles.quoteBox, quoteAnimStyle]}>
            <View
              key={activeIndex}
              style={styles.quoteWordsWrap}
              accessibilityLabel={WELCOME_SHOWCASE[activeIndex].quote}
            >
              {activeQuote.words.map((word, wIdx) => (
                <View key={wIdx} style={styles.quoteWord}>
                  {word.map((glyph) => (
                    <DistillGlyph
                      key={glyph.index}
                      glyph={glyph}
                      total={activeQuote.total}
                      progress={distillProgress}
                      compact={compact}
                    />
                  ))}
                  {wIdx < activeQuote.words.length - 1 ? (
                    <Text style={[styles.quoteText, compact && styles.quoteTextCompact]}>{" "}</Text>
                  ) : null}
                </View>
              ))}
            </View>
          </Animated.View>

          <View style={[styles.bridgeSlot, { height: bridgeHeight }]}>
            <Animated.View style={[styles.bridgeLine, hairlineAnimStyle]} />
          </View>

          <Animated.View
            style={[
              styles.orbitOuter,
              { width: orbitSize, height: orbitSize, borderRadius: orbitSize / 2 },
              orbitContainerAnimStyle,
            ]}
          >
            {/* Rotating container for the orbiting gold dot */}
            <Animated.View style={[StyleSheet.absoluteFill, orbitDotAnimStyle]}>
              <View style={styles.orbitDot} />
            </Animated.View>

            <Animated.View style={[styles.emblemWrap, emblemAnimStyle]}>
              <Image
                source={activeArt}
                resizeMode="contain"
                style={styles.emblemImage}
                accessibilityLabel="Example Anchor emblem"
              />
            </Animated.View>
          </Animated.View>
        </View>

        {/* Editorial Copy & Immediately-Tappable Primary CTA */}
        <View style={styles.welcomeBottom}>
          <Text style={[styles.welcomeTitle, compact && styles.welcomeTitleCompact]}>
            Turn one intention{"\n"}into a symbol.
          </Text>
          <Text style={styles.welcomeBody}>
            Write one clear goal. Anchor distills it into a geometric emblem you can focus on in 30 seconds a day.
          </Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Create my first Anchor"
            onPress={onStart}
            style={({ pressed }) => [styles.welcomeCta, pressed && { opacity: 0.9 }]}
          >
            <Text style={styles.welcomeCtaText}>Create my first Anchor</Text>
            <ArrowRight size={19} color="#0F141D" strokeWidth={2.2} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Already have an Anchor? Sign in"
            onPress={() => { OnboardingAnalytics.cta("welcome", "sign_in"); onSignIn(); }}
            style={styles.signIn}
          >
            <Text style={styles.signInText}>
              Already have an Anchor?{" "}
              <Text style={styles.signInUnderline}>Sign in</Text>
            </Text>
          </Pressable>

          {__DEV__ ? (
            <View style={{ flexDirection: "row", gap: 10, justifyContent: "center", marginTop: 10 }}>
              {onCreate ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Dev open creation flow"
                  onPress={() => { OnboardingAnalytics.cta("welcome", "create"); onCreate(); }}
                  style={styles.devWelcomePill}
                >
                  <Text style={styles.devWelcomePillText}>Dev: Creation Flow</Text>
                </Pressable>
              ) : null}
              {onDevSeed ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Dev seed demo anchor"
                  onPress={onDevSeed}
                  style={styles.devWelcomePill}
                >
                  <Text style={styles.devWelcomePillText}>Dev: Seed Demo</Text>
                </Pressable>
              ) : null}
              {onDevSkip ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Dev skip onboarding"
                  onPress={onDevSkip}
                  style={styles.devWelcomePill}
                >
                  <Text style={styles.devWelcomePillText}>Dev: Skip</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

export function V2OnboardingJourney({ onSignIn, onCreate, onRestore, onDevSkip, onDevSeed }: Props) {
  const insets = useSafeAreaInsets();
  const reduceMotion = useCreationReduceMotion();
  const { draft, setStep, setFocusCategory } = useFirstRunStore();
  // A draft saved on a retired step resumes at the question: the cinema has been seen.
  const savedStep = draft.currentStep;
  const step: OnboardingStep = ONBOARDING_STEPS.includes(savedStep as OnboardingStep)
    ? (savedStep as OnboardingStep)
    : RETIRED_STEPS.has(savedStep)
      ? "motivation"
      : "welcome";
  const stepNumber = ONBOARDING_STEPS.indexOf(step) + 1;
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
  }, []);

  // --- Screen 2 → Screen 3 handoff ---------------------------------------------------------
  // One clock (ms from Continue) drives Screen 2 leaving, Screen 3 arriving and the progress
  // roll, all on the UI thread. Screen 3 is mounted beneath Screen 2 ahead of time.
  const handoff = useSharedValue(0);
  const handoffStarted = useRef(false);
  const [focusEntry, setFocusEntry] = useState<"handoff" | "direct">("direct");
  const [focusMounted, setFocusMounted] = useState(step === "motivation");
  const [focusReady, setFocusReady] = useState(false);
  const [handingOff, setHandingOff] = useState(false);
  const timeline = handoffTimeline(reduceMotion);

  // --- Question → creation handoff ---------------------------------------------------------
  // Answering is a single tap. The same clock fades the question away, rolls the header to
  // 04, holds one line ("Health. Good — let's give it a shape.") and then opens creation.
  const leaveClock = useSharedValue(0);
  const [leaving, setLeaving] = useState(false);
  const leaveTimeline = categoryHandoffTimeline(reduceMotion);

  // Header tone: light over Screen 2's photography, ink on the question's cream. During the
  // 2 → 3 handoff it turns with Screen 2's dark ground as that thins away.
  const paper = useDerivedValue(
    () => (step === "bridge" ? easeInOutCubic(seg(handoff.value, timeline.s2Ground)) : 1),
    [step, timeline],
  );

  const resetHandoff = () => {
    cancelAnimation(handoff);
    handoff.value = 0;
    handoffStarted.current = false;
  };

  useEffect(() => {
    if (step !== "bridge" || focusMounted) return;
    const timer = setTimeout(() => setFocusMounted(true), FOCUS_PRELOAD_DELAY_MS);
    return () => clearTimeout(timer);
  }, [focusMounted, step]);

  useEffect(() => {
    if (!focusMounted || focusReady) return;
    const timer = setTimeout(() => setFocusReady(true), FOCUS_READY_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [focusMounted, focusReady]);

  // Arriving on Screen 3 any other way (restore, back from creation) plays its own entrance.
  useEffect(() => {
    if (step !== "motivation" || handoffStarted.current) return;
    setFocusEntry("direct");
    handoff.value = 0;
    handoff.value = withTiming(timeline.end, { duration: timeline.end, easing: Easing.linear, reduceMotion: ReduceMotion.Never });
    handoffStarted.current = true;
  }, [handoff, step, timeline.end]);

  const startHandoff = () => {
    if (handingOff) return;
    v2Haptics.selection();
    handoffStarted.current = true;
    setFocusMounted(true);
    setFocusEntry("handoff");
    setHandingOff(true);
    handoff.value = 0;
    handoff.value = withTiming(timeline.end, { duration: timeline.end, easing: Easing.linear, reduceMotion: ReduceMotion.Never });
    // Screen 2 unmounts only once every one of its layers is transparent.
    advanceTimer.current = setTimeout(() => {
      setStep("motivation");
      setHandingOff(false);
    }, timeline.commitStep);
  };

  const choose = useCallback(
    (category: AnchorCategory) => {
      if (leaving) return;
      OnboardingAnalytics.categorySelected(category);
      setFocusCategory(category);
      setLeaving(true);
      leaveClock.value = 0;
      leaveClock.value = withTiming(leaveTimeline.end, { duration: leaveTimeline.end, easing: Easing.linear, reduceMotion: ReduceMotion.Never });
      // Creation mounts only once every layer of the question is transparent.
      advanceTimer.current = setTimeout(() => {
        setStep("creation");
        setLeaving(false);
        leaveClock.value = 0;
      }, leaveTimeline.commitStep);
    },
    [leaveClock, leaveTimeline, leaving, setFocusCategory, setStep],
  );

  const back = () => {
    if (leaving) return;
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    if (stepNumber <= 1) return;
    const previous = ONBOARDING_STEPS[stepNumber - 2];
    // Screen 3's entrance must be hidden again before its screen reappears.
    if (previous === "bridge") resetHandoff();
    v2Haptics.selection();
    setStep(previous);
  };

  const onFocusReady = useCallback(() => setFocusReady(true), []);

  if (step === "welcome")
    return (
      <View style={styles.screen}>
        <StatusBar style="light" />
        <Welcome
          onStart={() => { OnboardingAnalytics.cta("welcome", "start"); onCreate(); }}
          onSignIn={onSignIn}
          onCreate={onCreate}
          onRestore={onRestore}
          onDevSkip={onDevSkip}
          onDevSeed={onDevSeed}
          reduceMotion={reduceMotion}
        />
      </View>
    );

  return (
    <View style={[styles.screen, styles.openingScreen]} testID={step === "motivation" ? "v2-onboarding-motivation" : undefined}>
      <StatusBar style={step === "motivation" ? "dark" : "light"} />
      {/* Screen 3 stays mounted while it is the current step, so back navigation from a
          restored later step always has a screen to land on. */}
      {focusMounted || step === "motivation" ? (
        <V2OnboardingFocusArea
          key="focus-area"
          clock={handoff}
          active={step === "motivation" || handingOff}
          reduceMotion={reduceMotion}
          selected={draft.focusCategory}
          onChoose={choose}
          leaveClock={leaveClock}
          leaveTimeline={leaveTimeline}
          onReady={onFocusReady}
        />
      ) : null}
      {step === "bridge" ? (
        <View key="prepared-bridge" style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <V2OnboardingExplain
            active
            reduceMotion={reduceMotion}
            handoff={handoff}
            nextReady={focusMounted && focusReady}
            onContinue={startHandoff}
            onSkipAnimation={(ms) => OnboardingAnalytics.bridgeSkipped(ms)}
          />
        </View>
      ) : null}
      <OpeningProgressHeader
        key="progress"
        topInset={insets.top}
        onBack={back}
        onSkip={onDevSkip}
        interactive={!handingOff && !leaving}
        paper={paper}
        exit={leaving ? { clock: leaveClock, window: leaveTimeline.uiOut } : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  openingScreen: { backgroundColor: colors.ink.deep, overflow: "hidden" },
  paperScreen: { backgroundColor: colors.background },
  darkScreen: { backgroundColor: colors.ink.base },
  fullBleed: { flex: 1, backgroundColor: "#0F141D", overflow: "hidden" },
  welcomeContentContainer: {
    flex: 1,
    justifyContent: "space-between",
    paddingHorizontal: 25,
  },
  welcomeCenter: {
    alignItems: "center",
    alignSelf: "center",
  },
  wordmark: {
    color: "#DCC398",
    fontSize: 11,
    letterSpacing: 4.5,
    fontFamily: "Inter-SemiBold",
    marginTop: 7,
    paddingLeft: 4,
  },
  showcaseWrap: {
    alignItems: "center",
    justifyContent: "center",
    marginVertical: 4,
  },
  quoteBox: {
    minHeight: 58,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 10,
  },
  quoteText: {
    color: "#F7F4EE",
    fontFamily: "EBGaramond-Regular",
    fontSize: 25,
    lineHeight: 29,
    textAlign: "center",
    maxWidth: 312,
  },
  quoteWordsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    maxWidth: 320,
  },
  quoteWord: {
    flexDirection: "row",
  },
  quoteTextCompact: {
    fontSize: 22,
    lineHeight: 26,
  },
  bridgeSlot: {
    alignItems: "center",
    justifyContent: "flex-start",
    marginTop: 8,
    marginBottom: 4,
  },
  bridgeLine: {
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
  welcomeBottom: {
    alignSelf: "stretch",
    alignItems: "center",
  },
  welcomeTitle: {
    color: "#F7F4EE",
    fontSize: 42,
    lineHeight: 44,
    fontFamily: "EBGaramond-Regular",
    textAlign: "center",
  },
  welcomeTitleCompact: {
    fontSize: 36,
    lineHeight: 38,
  },
  welcomeBody: {
    color: "#CCCFD4",
    fontSize: 15,
    lineHeight: 22,
    fontFamily: "Inter-Regular",
    textAlign: "center",
    marginTop: 12,
    marginBottom: 24,
    maxWidth: 332,
  },
  welcomeCta: {
    height: 56,
    borderRadius: 40,
    backgroundColor: "#E7CDA5",
    paddingHorizontal: 24,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    alignSelf: "stretch",
  },
  welcomeCtaText: {
    color: "#0F141D",
    fontFamily: "Inter-SemiBold",
    fontSize: 15.5,
  },
  signIn: {
    alignSelf: "center",
    paddingTop: 18,
    paddingBottom: 4,
  },
  signInText: {
    color: "#CCCFD4",
    fontSize: 13.5,
    fontFamily: "Inter-Regular",
    textAlign: "center",
  },
  signInUnderline: {
    color: "#E7CDA5",
    fontFamily: "Inter-SemiBold",
  },
  header: {
    height: 54,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 22,
    gap: 22,
  },
  back: { width: 36, height: 44, justifyContent: "center" },
  progressTrack: {
    height: 5,
    flex: 1,
    backgroundColor: "#C9C8C2",
    borderRadius: 8,
    overflow: "hidden",
  },
  progressTrackDark: { backgroundColor: "#3A4248" },
  progressFill: {
    height: 5,
    backgroundColor: colors.ink.base,
    borderRadius: 8,
  },
  progressFillDark: { backgroundColor: "#E9D5AB" },
  counter: {
    width: 38,
    textAlign: "right",
    color: colors.text.primary,
    fontSize: 13,
  },
  lightText: { color: colors.surface },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: 27,
    paddingTop: 18,
    paddingBottom: 22,
  },
  headingBlock: { alignItems: "center", marginBottom: 21 },
  title: {
    color: colors.text.primary,
    fontFamily: "EBGaramond-Regular",
    fontSize: 31,
    lineHeight: 33,
    textAlign: "center",
  },
  titleLight: { color: colors.surface },
  support: {
    color: "#4F4C48",
    fontSize: 14,
    lineHeight: 19,
    textAlign: "center",
    marginTop: 10,
  },
  supportLight: { color: "#E0DDD5" },
  list: { gap: 3 },
  row: {
    minHeight: 49,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderColor: "#DCD6CC",
    flexDirection: "row",
    alignItems: "center",
    gap: 15,
  },
  rowDark: { borderColor: "#39434B" },
  rowSelected: {
    backgroundColor: "rgba(211,171,105,0.14)",
    borderRadius: 8,
    borderColor: "#B99661",
  },
  rowIndex: { width: 26, fontSize: 13, fontFamily: "Inter-SemiBold" },
  rowLabel: {
    flex: 1,
    color: colors.text.primary,
    fontSize: 14,
    lineHeight: 19,
  },
  rowLabelDark: { color: colors.surface },
  check: {
    width: 22,
    height: 22,
    borderRadius: 5,
    backgroundColor: colors.ink.base,
    alignItems: "center",
    justifyContent: "center",
  },
  checkDark: { backgroundColor: "#E9D5AB" },
  emptyCheck: {
    width: 22,
    height: 22,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: "#87847E",
  },
  footer: { paddingHorizontal: 27, paddingTop: 9, paddingBottom: 12 },
  cta: {
    height: 52,
    borderRadius: 28,
    backgroundColor: "#F4DDB8",
    paddingHorizontal: 23,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  ctaDark: { backgroundColor: colors.ink.base },
  ctaText: {
    color: colors.text.primary,
    fontFamily: "Inter-SemiBold",
    fontSize: 15,
    textAlign: "center",
    flex: 1,
  },
  ctaTextLight: { color: colors.surface },
  summary: { borderTopWidth: 1, borderColor: "#CFC6B8", marginTop: 4 },
  summaryLine: {
    borderBottomWidth: 1,
    borderColor: "#D8D0C3",
    paddingVertical: 12,
  },
  summaryLabel: { color: "#756E65", fontSize: 12 },
  summaryLabelDark: { color: "#E9D5AB" },
  summaryValue: {
    color: colors.text.primary,
    fontSize: 17,
    lineHeight: 23,
    marginTop: 3,
  },
  summaryValueDark: { color: colors.surface },
  reflection: {
    color: colors.text.primary,
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: 8,
    textAlign: "center",
    marginBottom: 2,
  },
  statement: {
    color: colors.text.primary,
    fontFamily: "EBGaramond-Italic",
    fontSize: 22,
    lineHeight: 27,
    textAlign: "center",
    marginTop: 30,
    paddingHorizontal: 10,
  },
  diagram: { marginHorizontal: -27, paddingHorizontal: 27, marginTop: 9, minHeight: 215, justifyContent: "center", overflow: "hidden" },
  diagramWash: { ...StyleSheet.absoluteFill, top: -18 },
  stages: { flexDirection: "row", gap: 8 },
  stage: { flex: 1, alignItems: "center" },
  stageArt: {
    width: 68,
    height: 64,
    borderBottomWidth: 1,
    borderColor: "#BB9D67",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 9,
  },
  stageVerb: { color: "#E9D5AB", fontSize: 10, letterSpacing: 1.4 },
  stageName: {
    color: colors.surface,
    fontFamily: "EBGaramond-Regular",
    fontSize: 20,
    marginTop: 3,
  },
  stageText: {
    color: "#E0DDD5",
    fontSize: 11,
    lineHeight: 16,
    textAlign: "center",
    marginTop: 7,
  },
  lineTrack: { height: 2, marginTop: 18, backgroundColor: "#303B44" },
  lineFill: { height: 2, backgroundColor: "#D1B27D" },
  progressLayer: {
    alignSelf: "center",
    flexDirection: "row",
    gap: 13,
    alignItems: "center",
    marginTop: 14,
  },
  progressName: { color: "#E9D5AB", fontSize: 11, letterSpacing: 1 },
  progressCopy: { color: "#DADAD6", fontSize: 12, marginTop: 3 },
  handoffShade: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(9,14,19,0.19)",
  },
  handoffScroll: { justifyContent: "space-between" },
  handoffBrand: { alignItems: "center", marginTop: 28 },
  handoffWordmark: { color: "#FAF3E8", fontSize: 27, letterSpacing: 8 },
  handoffBrandSub: { color: "#FAF3E8", fontSize: 9, letterSpacing: 3 },
  handoffMessage: { alignItems: "center", marginTop: 35 },
  handoffTitle: {
    color: "#FFF7E9",
    fontFamily: "EBGaramond-Regular",
    fontSize: 34,
    textAlign: "center",
  },
  handoffSupport: {
    color: "#FFF7E9",
    fontSize: 15,
    lineHeight: 22,
    textAlign: "center",
    maxWidth: 290,
  },
  handwriting: {
    color: "#1D2020",
    fontFamily: "EBGaramond-Italic",
    fontSize: 30,
    textAlign: "center",
    marginTop: "auto",
    marginBottom: "25%",
  },
  headingBlockCompact: { marginBottom: 10 },
  titleCompact: { fontSize: 25, lineHeight: 26 },
  supportCompact: { fontSize: 12, lineHeight: 16, marginTop: 7 },
  rowCompact: { minHeight: 44 },
  connectorTrack: {
    position: "absolute",
    left: "13%",
    right: "13%",
    top: 33,
    height: 2,
    backgroundColor: "#334049",
  },
  connectorNode: {
    position: "absolute",
    top: -4,
    width: 10,
    height: 10,
    marginLeft: -5,
    borderRadius: 5,
    backgroundColor: "#E9D5AB",
  },
  stageArtMasked: { backgroundColor: colors.ink.base, zIndex: 1 },
  stageImage: { width: 78, height: 66, borderWidth: 1, borderColor: '#8B7756' },
  practiceMiniature: { width: 68, height: 66, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#8B7756', backgroundColor: '#19232B' },
  practiceMark: { width: 36, height: 50 },
  devWelcomePill: {
    backgroundColor: "rgba(20, 22, 43, 0.75)",
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.2)",
  },
  devWelcomePillText: {
    color: "#E9D5AB",
    fontSize: 12,
    fontWeight: "600",
  },
});
