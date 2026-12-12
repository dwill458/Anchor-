import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react-native';
import { CircularAnchorRenderer } from '@/components/v2/anchor/CircularAnchorRenderer';
import { categoryLabel } from '@/components/v2/anchors/anchorPresentation';
import { CHART_COPY } from '@/constants/v2/chartCopy';
import { useAskChart } from '@/hooks/v2/chart/useAskChart';
import { draftPlanInput } from '@/hooks/v2/chart/askChartState';
import type { AskChartApi, AskPlanInput } from '@/services/v2/askChartApi';
import { colors, getCategoryColor, radii, spacing, typography as v2Typography } from '@/theme/v2';
import type { ChartAnchorArt } from '../ChartLandscape';
import type { ChartIdentity } from '../ChartChrome';
import type { ChartCreationVision } from '../ChartCreationFlow';
import { chartArtFor } from '../chartRouteGeometry';
import { CHART_MAP_TOKENS } from '../map/chartMapTokens';
import { chartTypography as typography } from '../chartTypography';
import { useAskAccent } from './askChartTheme';

const COPY = CHART_COPY.ask;
const CREAM = '#F6F2EB';
const BERRY = '#C83E74';
const BERRY_TEXT = '#AC285B';
const COIN_SIZE = 152;
const THINKING_STATUS = 'Tailoring your next question...';

export type AskPlanSource = 'assistant_ready' | 'draft_early';

/** Normalize chip casing to sentence case while preserving intentional inner capitalization. */
export function toSentenceCase(value: string): string {
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

type Props = {
  anchorId: string;
  identity: ChartIdentity;
  anchorArt: ChartAnchorArt | null;
  /** Real server/preview Thread Strength driving the Home-identical Skia aura. */
  threadStrength?: number | null;
  /** Existing Vision for this Anchor, shown as grounding context when present. */
  vision?: ChartCreationVision | null;
  reducedMotion: boolean;
  onBack: () => void;
  /** The person asked for a route (the assistant said it was ready, or they asked for a draft early). */
  onPlan: (input: AskPlanInput, source: AskPlanSource) => void;
  api?: AskChartApi;
  testID?: string;
  handoffThinking?: boolean;
};

type StepDraft = {
  chips: string[];
  text: string;
};

/**
 * Ask Anchor intake: reuses the real Home Anchor medallion and Skia Thread Strength glow,
 * grounded with the Anchor's category, Intention, and optional Vision reference.
 */
export function ChartCreationAsk({
  anchorId,
  identity,
  anchorArt,
  threadStrength = null,
  vision = null,
  reducedMotion,
  onBack,
  onPlan,
  api,
  testID,
  handoffThinking = false,
}: Props) {
  const insets = useSafeAreaInsets();
  const accent = useAskAccent(identity.category);
  const categoryColor = getCategoryColor(anchorArt?.category ?? identity.category);
  const resolvedCategoryLabel = categoryLabel(anchorArt?.category ?? identity.category).toUpperCase();
  const ask = useAskChart({ anchorId, api, reducedMotion: true });

  const assistantMessages = useMemo(
    () => ask.state.messages.filter((message) => message.role === 'ASSISTANT'),
    [ask.state.messages],
  );

  // Track which assistant question index we are currently viewing so Back can step backward.
  const [stepIndex, setStepIndex] = useState(0);
  const prevAssistantCount = useRef(0);
  const [drafts, setDrafts] = useState<Record<number, StepDraft>>({});
  const [leaving, setLeaving] = useState(false);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Question panel fade + slide animation (no character-by-character typing).
  const questionOpacity = useSharedValue(1);
  const questionTranslateY = useSharedValue(0);

  useEffect(() => {
    return () => {
      if (leaveTimer.current) clearTimeout(leaveTimer.current);
      cancelAnimation(questionOpacity);
      cancelAnimation(questionTranslateY);
    };
  }, [questionOpacity, questionTranslateY]);

  // Whenever a new assistant message arrives, jump to it and animate the whole question in at once.
  useEffect(() => {
    if (assistantMessages.length > prevAssistantCount.current) {
      const nextIndex = assistantMessages.length - 1;
      prevAssistantCount.current = assistantMessages.length;
      setStepIndex(nextIndex);
      setLeaving(false);
      if (reducedMotion) {
        questionOpacity.value = 1;
        questionTranslateY.value = 0;
      } else {
        questionOpacity.value = 0;
        questionTranslateY.value = 10;
        questionOpacity.value = withTiming(1, { duration: 250, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never });
        questionTranslateY.value = withTiming(0, { duration: 250, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never });
      }
    } else if (assistantMessages.length === 0) {
      prevAssistantCount.current = 0;
      setStepIndex(0);
    }
  }, [assistantMessages.length, questionOpacity, questionTranslateY, reducedMotion]);

  const currentMessage = assistantMessages[stepIndex] ?? null;
  const isLatestStep = stepIndex >= assistantMessages.length - 1;
  const isFetching = ask.state.status === 'loading' || ask.busy || leaving || handoffThinking;
  const isReady = Boolean(
    currentMessage &&
      (currentMessage.readyToBuild || currentMessage.readyToPlan || (isLatestStep && ask.planInput)),
  );

  // Fade the question card out smoothly while fetching the next turn so the real glow + status carry the beat.
  useEffect(() => {
    if (!isFetching) return;
    if (reducedMotion) {
      questionOpacity.value = 0;
      return;
    }
    questionOpacity.value = withTiming(0, { duration: 180, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.Never });
  }, [isFetching, questionOpacity, reducedMotion]);

  const currentDraft: StepDraft = drafts[stepIndex] ?? { chips: [], text: '' };
  const questionChips = useMemo(() => {
    const raw = currentMessage?.chips?.length ? currentMessage.chips : currentMessage?.suggestions ?? [];
    return raw.map(toSentenceCase).filter(Boolean);
  }, [currentMessage]);
  const multiSelect = Boolean(currentMessage?.multiSelect);
  const headlineText = (currentMessage?.question ?? currentMessage?.text ?? '').trim();
  const visionSnippet = useMemo(() => {
    const desc = vision?.description?.replace(/\s+/g, ' ').trim();
    if (desc) return desc;
    const title = vision?.title?.replace(/\s+/g, ' ').trim();
    return title || null;
  }, [vision?.description, vision?.title]);

  const canContinue =
    !isFetching &&
    !isReady &&
    Boolean(currentMessage) &&
    (currentDraft.chips.length > 0 || currentDraft.text.trim().length > 0);

  const handleToggleChip = useCallback(
    (chip: string) => {
      if (isFetching) return;
      setDrafts((prev) => {
        const existing = prev[stepIndex] ?? { chips: [], text: '' };
        const selected = existing.chips.includes(chip);
        if (multiSelect) {
          const nextChips = selected
            ? existing.chips.filter((item) => item !== chip)
            : [...existing.chips, chip];
          return { ...prev, [stepIndex]: { ...existing, chips: nextChips } };
        }
        return {
          ...prev,
          [stepIndex]: {
            chips: selected ? [] : [chip],
            text: selected ? existing.text : '',
          },
        };
      });
    },
    [isFetching, multiSelect, stepIndex],
  );

  const handleChangeText = useCallback(
    (value: string) => {
      setDrafts((prev) => {
        const existing = prev[stepIndex] ?? { chips: [], text: '' };
        return {
          ...prev,
          [stepIndex]: {
            chips: !multiSelect && value.trim().length > 0 ? [] : existing.chips,
            text: value,
          },
        };
      });
    },
    [multiSelect, stepIndex],
  );

  const animateArrive = useCallback(() => {
    if (reducedMotion) {
      questionOpacity.value = 1;
      questionTranslateY.value = 0;
      return;
    }
    questionOpacity.value = 0;
    questionTranslateY.value = 10;
    questionOpacity.value = withTiming(1, { duration: 250, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never });
    questionTranslateY.value = withTiming(0, { duration: 250, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never });
  }, [questionOpacity, questionTranslateY, reducedMotion]);

  const handleBack = useCallback(() => {
    if (leaveTimer.current) {
      clearTimeout(leaveTimer.current);
      leaveTimer.current = null;
    }
    setLeaving(false);
    if (stepIndex > 0) {
      setStepIndex((prev) => Math.max(0, prev - 1));
      animateArrive();
      return;
    }
    onBack();
  }, [animateArrive, onBack, stepIndex]);

  const handleContinue = useCallback(() => {
    if (!canContinue) return;
    const parts = [...currentDraft.chips, currentDraft.text.trim()].filter(Boolean);
    const answer = parts.join('; ');
    if (!answer) return;

    const proceed = () => {
      // If user stepped back and didn't change their answer, simply step forward again.
      if (!isLatestStep && stepIndex + 1 < assistantMessages.length) {
        setLeaving(false);
        setStepIndex((prev) => prev + 1);
        animateArrive();
        return;
      }
      ask.send(answer);
    };

    if (reducedMotion) {
      setLeaving(true);
      proceed();
      return;
    }

    setLeaving(true);
    questionOpacity.value = withTiming(0, { duration: 180, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.Never });
    leaveTimer.current = setTimeout(() => {
      leaveTimer.current = null;
      proceed();
    }, 180);
  }, [animateArrive, ask, assistantMessages.length, canContinue, currentDraft.chips, currentDraft.text, isLatestStep, questionOpacity, reducedMotion, stepIndex]);

  const handleMapRoute = useCallback(() => {
    const input = ask.planInput ?? currentMessage?.planInput ?? draftPlanInput(ask.state.messages, identity.intention);
    onPlan(input, ask.planInput || currentMessage?.planInput ? 'assistant_ready' : 'draft_early');
  }, [ask.planInput, ask.state.messages, currentMessage?.planInput, identity.intention, onPlan]);

  const questionAnimStyle = useAnimatedStyle(() => ({
    opacity: questionOpacity.value,
    transform: [{ translateY: questionTranslateY.value }],
  }));

  const landscapeSource = useMemo(() => chartArtFor(identity.category), [identity.category]);
  const dotCount = Math.max(3, assistantMessages.length);
  const showError = ask.state.status === 'load_failed' || Boolean(ask.state.error);

  return (
    <View style={styles.root} testID={testID ?? 'chart-ask'}>
      {/* Balanced Header: left back button + true-centered serif title + equal-width right spacer */}
      <View style={[styles.header, { paddingTop: insets.top + spacing[2] }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={handleBack}
          hitSlop={10}
          style={styles.backButton}
          testID="ask-back"
        >
          <ArrowLeft size={22} color={colors.text.primary} />
        </Pressable>
        <Text accessibilityRole="header" style={styles.headerTitle} numberOfLines={1}>
          {COPY.title}
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Mountain Landscape + Real Home Anchor Medallion (152px) & Skia Thread Strength Glow */}
          <View style={styles.landscapeWrap}>
            <Image source={landscapeSource} style={styles.landscapeImage} resizeMode="cover" />
            <LinearGradient
              colors={[CREAM, 'rgba(246,242,235,0)', 'rgba(246,242,235,0)', CREAM]}
              locations={[0, 0.24, 0.72, 1]}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
            <View style={styles.coinAnchor}>
              <View style={styles.anchorMount} testID="ask-intake-coin">
                {anchorArt?.svg ? (
                  <CircularAnchorRenderer
                    svg={anchorArt.svg}
                    imageUrl={anchorArt.imageUrl}
                    category={anchorArt.category ?? identity.category}
                    expression={anchorArt.expression ?? undefined}
                    size={COIN_SIZE}
                    appearance="paper"
                    aura={{
                      anchorId,
                      threadStrength,
                      variant: 'details',
                      active: true,
                      isThinking: isFetching,
                      reducedMotion,
                    }}
                    accessibilityLabel={`${resolvedCategoryLabel} Anchor artwork`}
                  />
                ) : (
                  <View style={[styles.coinFallback, { backgroundColor: accent.wash, borderColor: accent.border }]} />
                )}
              </View>
            </View>
          </View>

          {/* Grounding Context: Category + Intention + Optional Vision Reference */}
          <View style={styles.contextLockup} testID="ask-intake-context">
            <View style={styles.categoryPill}>
              <View style={[styles.categoryDot, { backgroundColor: categoryColor }]} />
              <Text style={[styles.categoryText, { color: categoryColor }]} testID="ask-intake-category">
                {resolvedCategoryLabel}
              </Text>
            </View>
            {identity.intention ? (
              <Text style={styles.intentionText} numberOfLines={2} textBreakStrategy="balanced" testID="ask-intake-intention">
                {identity.intention}
              </Text>
            ) : null}
            {visionSnippet ? (
              <View style={styles.visionCard} testID="ask-intake-vision">
                <Text style={styles.visionText} numberOfLines={2}>
                  <Text style={styles.visionLabel}>Vision · </Text>
                  {`"${visionSnippet}"`}
                </Text>
              </View>
            ) : null}
          </View>

          {/* Calm Thinking Status Line while fetching between turns */}
          {isFetching && !showError ? (
            <Animated.View
              entering={reducedMotion ? undefined : FadeIn.duration(200).reduceMotion(ReduceMotion.Never)}
              exiting={reducedMotion ? undefined : FadeOut.duration(160).reduceMotion(ReduceMotion.Never)}
              style={styles.thinkingRow}
              accessibilityLiveRegion="polite"
              testID="ask-intake-thinking-status"
            >
              <Text style={styles.thinkingText}>{THINKING_STATUS}</Text>
            </Animated.View>
          ) : null}

          {/* Question Body */}
          <View style={styles.body}>
            {showError ? (
              <View style={styles.errorState} testID="ask-error">
                <Text style={styles.errorTitle}>
                  {ask.state.status === 'load_failed' ? COPY.historyFailed : COPY.unavailable}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={ask.state.status === 'load_failed' ? ask.reload : ask.retry}
                  style={styles.retryPill}
                  testID="ask-error-retry"
                >
                  <Text style={styles.retryText}>{COPY.retry}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={handleMapRoute}
                  style={styles.primaryCta}
                  testID="ask-build-route"
                >
                  <Text style={styles.primaryCtaText}>Map my route</Text>
                  <ArrowRight size={18} color="#FFFFFF" />
                </Pressable>
              </View>
            ) : currentMessage && !isFetching ? (
              <Animated.View
                style={[styles.questionCard, questionAnimStyle]}
                pointerEvents={isFetching ? 'none' : 'auto'}
                accessibilityLiveRegion="polite"
              >
                {isReady ? (
                  <View style={styles.handoffBlock} testID="ask-intake-handoff">
                    <Text style={styles.handoffLine} testID="ask-intake-handoff-text">
                      {headlineText || 'Got it — I have enough to map your route.'}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Map my route"
                      onPress={handleMapRoute}
                      style={({ pressed }) => [styles.primaryCta, pressed && styles.pressed]}
                      testID="ask-build-route"
                    >
                      <Text style={styles.primaryCtaText}>Map my route</Text>
                      <ArrowRight size={18} color="#FFFFFF" />
                    </Pressable>
                  </View>
                ) : (
                  <>
                    <View style={styles.progressRow} testID="ask-intake-progress">
                      <View style={styles.progressDots}>
                        {Array.from({ length: dotCount }).map((_, idx) => {
                          const isActive = idx === stepIndex;
                          const isCompleted = idx < stepIndex;
                          return (
                            <View
                              key={`dot-${idx}`}
                              style={[
                                styles.progressDot,
                                isCompleted && { backgroundColor: categoryColor, opacity: 0.45 },
                                isActive && [styles.progressDotActive, { backgroundColor: categoryColor }],
                              ]}
                            />
                          );
                        })}
                      </View>
                      <Text style={[styles.stepLabel, { color: categoryColor }]} testID="ask-intake-step">
                        {`Question ${stepIndex + 1}`}
                      </Text>
                    </View>
                    <Text style={styles.headline} testID="ask-intake-question">
                      {headlineText}
                    </Text>
                    <Text style={styles.subLabel}>
                      {multiSelect ? 'Select all that apply.' : 'Choose one.'}
                    </Text>

                    {questionChips.length > 0 ? (
                      <View style={styles.chipsGrid} testID="ask-intake-chips">
                        {questionChips.map((chip, index) => {
                          const selected = currentDraft.chips.includes(chip);
                          const isOddLast =
                            questionChips.length % 2 === 1 && index === questionChips.length - 1;
                          return (
                            <Animated.View
                              key={`${currentMessage.id}-${chip}`}
                              entering={
                                reducedMotion
                                  ? undefined
                                  : FadeInDown.duration(250)
                                      .delay(60 + index * 40)
                                      .reduceMotion(ReduceMotion.Never)
                              }
                              style={[styles.chipSlot, isOddLast && styles.chipSlotFull]}
                            >
                              <Pressable
                                accessibilityRole="button"
                                accessibilityState={{ selected }}
                                accessibilityLabel={chip}
                                onPress={() => handleToggleChip(chip)}
                                style={({ pressed }) => [
                                  styles.chip,
                                  selected && styles.chipSelected,
                                  pressed && styles.pressed,
                                ]}
                                testID={`ask-chip-${index}`}
                              >
                                {selected ? <Check size={14} color={BERRY_TEXT} strokeWidth={2.5} /> : null}
                                <Text
                                  style={[styles.chipText, selected && styles.chipTextSelected]}
                                  numberOfLines={2}
                                >
                                  {chip}
                                </Text>
                              </Pressable>
                            </Animated.View>
                          );
                        })}
                      </View>
                    ) : null}

                    <TextInput
                      value={currentDraft.text}
                      onChangeText={handleChangeText}
                      placeholder="Or type your own..."
                      placeholderTextColor={colors.text.tertiary}
                      maxLength={200}
                      returnKeyType="done"
                      onSubmitEditing={handleContinue}
                      accessibilityLabel="Or type your own"
                      style={styles.customInput}
                      testID="ask-intake-custom-input"
                    />
                  </>
                )}
              </Animated.View>
            ) : (
              <View style={styles.loadingSpacer} testID="ask-intake-loading" />
            )}
          </View>
        </ScrollView>

        {/* Sticky Bottom Continue CTA (hidden during final handoff where Map my route is shown) */}
        {!isReady && !showError ? (
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, spacing[4]) }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Continue"
              accessibilityState={{ disabled: !canContinue }}
              disabled={!canContinue}
              onPress={handleContinue}
              style={({ pressed }) => [
                styles.primaryCta,
                !canContinue && styles.primaryCtaDisabled,
                pressed && canContinue && styles.pressed,
              ]}
              testID="ask-intake-continue"
            >
              <Text style={styles.primaryCtaText}>Continue</Text>
            </Pressable>
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: CREAM,
  },
  flex: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[1],
    backgroundColor: CREAM,
  },
  backButton: {
    width: 44,
    height: 44,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    ...typography.headingMD,
    fontFamily: CHART_MAP_TOKENS.serif,
    fontSize: 22,
    lineHeight: 28,
    color: colors.text.primary,
  },
  headerSpacer: {
    width: 44,
    height: 44,
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: spacing[6],
  },
  landscapeWrap: {
    height: 220,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
    overflow: 'visible',
  },
  landscapeImage: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
  coinAnchor: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
  anchorMount: {
    padding: 6,
    borderRadius: (COIN_SIZE + 14) / 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(20, 22, 43, 0.06)',
    backgroundColor: colors.frame,
    shadowColor: '#14162B',
    shadowOpacity: 0.06,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
    overflow: 'visible',
  },
  coinFallback: {
    width: COIN_SIZE,
    height: COIN_SIZE,
    borderRadius: COIN_SIZE / 2,
    borderWidth: StyleSheet.hairlineWidth,
  },
  contextLockup: {
    alignItems: 'center',
    paddingHorizontal: spacing[5],
    paddingTop: spacing[1],
    paddingBottom: spacing[3],
    gap: 6,
  },
  categoryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  categoryDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  categoryText: {
    fontFamily: v2Typography.bodyBold,
    fontSize: 10.5,
    letterSpacing: 2.1,
  },
  intentionText: {
    fontFamily: CHART_MAP_TOKENS.serif,
    fontSize: 22,
    lineHeight: 27,
    letterSpacing: -0.3,
    color: colors.text.primary,
    textAlign: 'center',
  },
  visionCard: {
    marginTop: 4,
    maxWidth: '100%',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#DDD5C7',
    backgroundColor: 'rgba(255, 252, 248, 0.72)',
  },
  visionLabel: {
    fontFamily: CHART_MAP_TOKENS.sansStrong,
    fontSize: 12,
    color: colors.text.secondary,
  },
  visionText: {
    fontFamily: CHART_MAP_TOKENS.sans,
    fontSize: 12.5,
    lineHeight: 17,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  thinkingRow: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: spacing[3],
    paddingBottom: spacing[1],
  },
  thinkingText: {
    fontFamily: CHART_MAP_TOKENS.sans,
    fontSize: 13.5,
    lineHeight: 18,
    color: colors.text.secondary,
    letterSpacing: 0.2,
  },
  body: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[1],
  },
  questionCard: {
    alignItems: 'center',
    borderRadius: radii.xl,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#E4DDD1',
    backgroundColor: 'rgba(255, 252, 247, 0.86)',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[4],
    paddingBottom: spacing[5],
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: spacing[2],
  },
  progressDots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  progressDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#D5CDC0',
  },
  progressDotActive: {
    width: 16,
    borderRadius: 3,
  },
  stepLabel: {
    fontFamily: CHART_MAP_TOKENS.sansStrong,
    fontSize: 10.5,
    lineHeight: 16,
    letterSpacing: 1.35,
    textTransform: 'uppercase',
  },
  headline: {
    fontFamily: CHART_MAP_TOKENS.serif,
    fontSize: 25,
    lineHeight: 31,
    color: colors.text.primary,
    textAlign: 'center',
    marginBottom: spacing[1],
  },
  subLabel: {
    ...typography.bodyMD,
    fontSize: 13.5,
    color: colors.text.secondary,
    textAlign: 'center',
    marginBottom: spacing[4],
  },
  chipsGrid: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
  },
  chipSlot: {
    width: '48.5%',
  },
  chipSlotFull: {
    width: '100%',
  },
  chip: {
    minHeight: 48,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#D9D2C7',
    backgroundColor: '#FFFCF8',
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  chipSelected: {
    borderColor: BERRY,
    backgroundColor: 'rgba(200, 62, 116, 0.08)',
  },
  chipText: {
    fontFamily: CHART_MAP_TOKENS.sansStrong,
    fontSize: 13.5,
    lineHeight: 17,
    color: colors.text.primary,
    textAlign: 'center',
    flexShrink: 1,
  },
  chipTextSelected: {
    color: BERRY_TEXT,
  },
  customInput: {
    width: '100%',
    marginTop: spacing[4],
    paddingVertical: 12,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#E2DCD1',
    fontFamily: CHART_MAP_TOKENS.sans,
    fontSize: 15,
    color: colors.text.primary,
  },
  handoffBlock: {
    width: '100%',
    alignItems: 'center',
    paddingTop: spacing[2],
    gap: spacing[5],
  },
  handoffLine: {
    ...typography.bodyLG,
    fontSize: 17,
    lineHeight: 24,
    color: colors.text.primary,
    textAlign: 'center',
  },
  errorState: {
    alignItems: 'center',
    paddingTop: spacing[4],
    gap: spacing[3],
  },
  errorTitle: {
    ...typography.bodyMD,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  retryPill: {
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#D9D2C7',
  },
  retryText: {
    ...typography.labelMD,
    color: colors.text.primary,
  },
  loadingSpacer: {
    height: 120,
  },
  footer: {
    paddingHorizontal: spacing[5],
    paddingTop: spacing[3],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#E2DCD1',
    backgroundColor: CREAM,
  },
  primaryCta: {
    width: '100%',
    minHeight: 50,
    borderRadius: 25,
    backgroundColor: BERRY,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: spacing[5],
  },
  primaryCtaDisabled: {
    opacity: 0.4,
  },
  primaryCtaText: {
    fontFamily: CHART_MAP_TOKENS.sansStrong,
    fontSize: 15.5,
    lineHeight: 20,
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.85,
  },
});
