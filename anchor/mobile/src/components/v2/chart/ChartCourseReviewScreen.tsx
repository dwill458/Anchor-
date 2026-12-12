import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Clock, Pencil } from 'lucide-react-native';
import { Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import Svg, { Circle, Path } from 'react-native-svg';
import { ChartKeyboardFrame } from './ChartKeyboardFrame';
import { ChartEyebrow } from './ChartChrome';
import { ChartRouteEditor, type DraftWaypoint } from './ChartRouteEditor';
import { CHART_COPY } from '@/constants/v2/chartCopy';
import { V2Button } from '@/components/v2/primitives/V2Button';
import { colors, radii, spacing } from '@/theme/v2';
import { chartTypography as typography } from './chartTypography';
import { CHART_MAP_TOKENS } from './map/chartMapTokens';
import { useV2ReduceMotion } from '@/hooks/v2/useV2ReduceMotion';
import { CHART_TRANSITION_TIMING as TT } from './chartMotion';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';

type Props = {
  /**
   * `view` is the first route ("Here's the course I'd start with"). `edit` is the same screen while a route is being
   * changed: revised copy, highlighted and struck-through waypoints, locked reached waypoints, Keep route / Use this route.
   */
  mode?: 'view' | 'edit';
  /** Drag handles, renaming and Add waypoint. Defaults to on in edit mode only. */
  canEditRoute?: boolean;
  destination: string;
  waypoints: DraftWaypoint[];
  oneMove: string;
  onOneMoveChange: (value: string) => void;
  onWaypointsChange: (waypoints: DraftWaypoint[]) => void;
  onEdit?: (kind: 'reorder' | 'rename' | 'remove' | 'add') => void;
  guidance?: string | null;
  needsNaming?: boolean;
  saveError?: string | null;
  saving: boolean;
  canConfirm: boolean;
  onBack?: () => void;
  onAdjust: () => void;
  onConfirm: () => void;
  topInset: number;
  testID?: string;
  reducedMotion?: boolean;
  enteredWaypointKeys?: React.MutableRefObject<Set<string>>;
  proposalKey?: string | number;
  enteredProposals?: React.MutableRefObject<Set<string | number>>;
};

const ROUTE_GOLD = '#B99855';
const BERRY = '#C83E74';
const CREAM_FROST = 'rgba(246, 242, 235, 0.96)';

/** A direction cue only. The real etched landscape belongs to the reveal. */
export function ChartDestinationCard({ destination, compact = false }: { destination: string; compact?: boolean }) {
  return (
    <View style={[styles.destinationCard, compact && styles.destinationCompact]} testID="chart-review-destination">
      <View style={styles.destinationHeader}>
        <ChartEyebrow tone="cream">YOUR DESTINATION</ChartEyebrow>
        {!compact ? <Svg width={64} height={18} viewBox="0 0 64 18" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Path d="M4 13 C20 16 24 3 38 7 S50 13 60 4" fill="none" stroke={colors.border.strong} strokeWidth={1} strokeDasharray="2 3" />
          <Circle cx={4} cy={13} r={2} fill={colors.canvas} stroke={colors.text.tertiary} strokeWidth={1} />
          <Circle cx={60} cy={4} r={2.5} fill={ROUTE_GOLD} />
        </Svg> : null}
      </View>
      <Text style={[styles.destinationText, compact && styles.destinationTextCompact]}>{destination}</Text>
    </View>
  );
}

function splitWaypointMoves(waypoint: DraftWaypoint) {
  const moves = waypoint.suggestedMoves ?? [];
  if (moves.length === 0) return { requiredMove: null, optionalMoves: [] as typeof moves };
  const primary = moves.find((m) => m.isPrimary) ?? moves.find((m) => m.isPrimary == null) ?? moves[0];
  const optional = moves.filter((m) => m !== primary);
  return { requiredMove: primary, optionalMoves: optional };
}

export function ChartCourseReviewScreen({
  mode = 'view',
  canEditRoute,
  destination,
  waypoints,
  oneMove,
  onOneMoveChange,
  onWaypointsChange,
  onEdit,
  guidance,
  needsNaming = false,
  saveError,
  saving,
  canConfirm,
  onBack,
  onAdjust,
  onConfirm,
  topInset,
  testID = 'chart-review-screen',
  reducedMotion: motionOverride,
  enteredWaypointKeys,
  proposalKey = 0,
  enteredProposals,
}: Props) {
  const insets = useSafeAreaInsets();
  const systemReducedMotion = useV2ReduceMotion();
  const reducedMotion = motionOverride ?? systemReducedMotion;
  const { fontScale } = useWindowDimensions();
  const largeType = fontScale >= 1.3;
  const isEdit = mode === 'edit';
  const editable = canEditRoute ?? isEdit;
  const effectiveTopInset = isEdit ? topInset : Math.max(topInset, insets.top);
  // The next-move card sits on the active waypoint: the first one that is neither reached nor being removed.
  const firstNamedIndex = waypoints.findIndex((waypoint) => waypoint.title.trim() && !waypoint.locked && waypoint.change !== 'removed');
  const liveCount = waypoints.filter((waypoint) => waypoint.change !== 'removed').length;
  const arrival = TT.panelIn + 80;
  const localProposals = useRef(new Set<string | number>());
  const proposals = enteredProposals ?? localProposals;
  const playArrival = useMemo(() => !proposals.current.has(proposalKey), [proposalKey, proposals]);
  useEffect(() => { proposals.current.add(proposalKey); }, [proposalKey, proposals]);
  const introArrival = useMemo(() => reducedMotion || !playArrival ? undefined : FadeIn.duration(220).delay(arrival).reduceMotion(ReduceMotion.Never), [arrival, playArrival, reducedMotion, proposalKey]);

  return (
    <View style={styles.screen} testID={testID}>
      {/* Sticky safe-area frosted cream header so destination never collides with status bar on scroll */}
      {!isEdit ? (
        <View
          style={[styles.stickyHeader, { paddingTop: effectiveTopInset + spacing[2] }]}
          testID="chart-review-sticky-header"
        >
          {Platform.OS === 'ios' ? (
            <BlurView intensity={24} tint="light" style={StyleSheet.absoluteFill} pointerEvents="none" />
          ) : null}
          <View style={styles.stickyHeaderRow}>
            <View style={styles.stickyHeaderSide}>
              {onBack ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Back"
                  onPress={onBack}
                  hitSlop={10}
                  style={styles.backButton}
                  testID="chart-review-back"
                >
                  <ArrowLeft size={21} color={colors.text.primary} />
                </Pressable>
              ) : null}
            </View>
            <Text
              accessibilityRole="header"
              style={styles.stickyTitle}
              numberOfLines={2}
              testID="chart-review-destination"
            >
              {destination}
            </Text>
            <View style={styles.stickyHeaderSide} />
          </View>
        </View>
      ) : null}

      <ChartKeyboardFrame
        resetKey={proposalKey}
        nativeKeyboardFallback
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: isEdit ? effectiveTopInset + spacing[2] : spacing[4] },
        ]}
        restingBottom={spacing[3]}
        footer={(
          <View style={[styles.actions, largeType && styles.actionsWrap]}>
            <V2Button variant="secondary" size="large" onPress={onAdjust} style={[styles.actionAdjust, largeType && styles.actionWrap]} numberOfLines={largeType ? undefined : 1} testID="chart-review-adjust" accessibilityLabel={isEdit ? CHART_COPY.adjust.keep : CHART_COPY.review.adjust} disabled={saving}>
              {isEdit ? CHART_COPY.adjust.keep : CHART_COPY.review.adjust}
            </V2Button>
            <V2Button size="large" onPress={onConfirm} loading={saving} disabled={!canConfirm} iconRight={<Text style={styles.arrow}>→</Text>} style={[styles.actionConfirm, largeType && styles.actionWrap]} numberOfLines={largeType ? undefined : 1} testID="chart-review-confirm" accessibilityLabel={isEdit ? CHART_COPY.adjust.apply : 'Reveal my Chart'}>
              {isEdit ? CHART_COPY.adjust.apply : 'Reveal my Chart'}
            </V2Button>
          </View>
        )}
        footerStyle={styles.footer}
      >
        {isEdit ? (
          <>
            <Text accessibilityRole="header" style={styles.headline}>{CHART_COPY.adjust.review.replace(/[’]/g, "'")}</Text>
            <Animated.View key={`intro-${proposalKey}`} entering={introArrival}>
              <Text style={styles.intro}>{CHART_COPY.adjust.reviewSupport}</Text>
            </Animated.View>
            <ChartDestinationCard destination={destination} compact />
          </>
        ) : needsNaming ? (
          <Animated.View key={`intro-${proposalKey}`} entering={introArrival}>
            <Text style={styles.intro}>{CHART_COPY.review.outline}</Text>
          </Animated.View>
        ) : null}

        <View style={[styles.routeSection, !isEdit && styles.routeSectionTop]}>
          <View style={styles.routeHeader}>
            <ChartEyebrow tone="cream">YOUR ROUTE</ChartEyebrow>
            <View style={styles.routeCount} testID="chart-review-count"><Text style={styles.routeCountText}>{`${liveCount} waypoint${liveCount === 1 ? '' : 's'}`}</Text></View>
          </View>
          {guidance ? <Text style={styles.guidance}>{guidance}</Text> : null}
          <ChartRouteEditor
            key={proposalKey}
            waypoints={waypoints}
            onChange={onWaypointsChange}
            onEdit={onEdit}
            showRail
            editable={editable}
            testID="chart-route-editor"
            reducedMotion={reducedMotion}
            entranceDelayMs={arrival + 440}
            enteredKeys={enteredWaypointKeys}
            renderRowExtra={(waypoint, index) => {
              const { requiredMove, optionalMoves } = splitWaypointMoves(waypoint);
              if (index === firstNamedIndex) {
                return (
                  <OneMoveBlock
                    oneMove={oneMove}
                    onOneMoveChange={onOneMoveChange}
                    waypointNumber={index + 1}
                    waypointTitle={waypoint.title}
                    estimatedMinutes={requiredMove?.estimatedMinutes}
                    optionalMoves={optionalMoves}
                  />
                );
              }
              if (requiredMove || optionalMoves.length > 0) {
                return (
                  <WaypointMovesPreview
                    requiredMove={requiredMove}
                    optionalMoves={optionalMoves}
                    index={index}
                  />
                );
              }
              return null;
            }}
          />
          {isEdit ? <Text style={styles.protectedNote} testID="chart-review-protected">{CHART_COPY.adjust.protected}</Text> : null}
          {saveError ? <Text style={styles.saveError} accessibilityLiveRegion="polite">{saveError}</Text> : null}
        </View>
      </ChartKeyboardFrame>
    </View>
  );
}

function MinutesPill({ minutes }: { minutes?: number }) {
  if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return null;
  return (
    <View style={styles.minutesPill}>
      <Clock size={12} color={colors.text.secondary} />
      <Text style={styles.minutesText}>{`${Math.round(minutes)} min`}</Text>
    </View>
  );
}

function OptionalMovesSection({ optionalMoves }: { optionalMoves: NonNullable<DraftWaypoint['suggestedMoves']> }) {
  if (optionalMoves.length === 0) return null;
  return (
    <View style={styles.optionalWrap}>
      <View style={styles.moveDivider} />
      <Text style={styles.optionalLabel}>OPTIONAL MOVES</Text>
      {optionalMoves.map((move, idx) => (
        <View key={`${move.title}-${idx}`} style={styles.optionalRow}>
          <Text style={styles.optionalSpark}>✦</Text>
          <Text style={styles.optionalTitle}>{move.title}</Text>
          <MinutesPill minutes={move.estimatedMinutes} />
        </View>
      ))}
    </View>
  );
}

function WaypointMovesPreview({
  requiredMove,
  optionalMoves,
  index,
}: {
  requiredMove: NonNullable<DraftWaypoint['suggestedMoves']>[number] | null;
  optionalMoves: NonNullable<DraftWaypoint['suggestedMoves']>;
  index: number;
}) {
  return (
    <View style={styles.previewCard} testID={`chart-review-waypoint-moves-${index}`}>
      {requiredMove ? (
        <>
          <View style={styles.previewHeader}>
            <Text style={styles.requiredEyebrow}>REQUIRED MOVE</Text>
            <MinutesPill minutes={requiredMove.estimatedMinutes} />
          </View>
          <Text style={styles.requiredMoveTitle}>{requiredMove.title}</Text>
        </>
      ) : null}
      <OptionalMovesSection optionalMoves={optionalMoves} />
    </View>
  );
}

function OneMoveBlock({
  oneMove,
  onOneMoveChange,
  estimatedMinutes,
  optionalMoves,
}: Pick<Props, 'oneMove' | 'onOneMoveChange'> & {
  waypointNumber: number;
  waypointTitle: string;
  estimatedMinutes?: number;
  optionalMoves: NonNullable<DraftWaypoint['suggestedMoves']>;
}) {
  const [moveHeight, setMoveHeight] = useState(44);
  return (
    <View style={styles.oneMoveCard} testID="chart-review-one-move-card">
      <View style={styles.previewHeader}>
        <Text style={styles.requiredEyebrow}>REQUIRED MOVE</Text>
        <MinutesPill minutes={estimatedMinutes} />
      </View>
      <View style={styles.oneMoveRow}>
        <TextInput
          value={oneMove}
          onChangeText={onOneMoveChange}
          placeholder={CHART_COPY.active.noMove}
          placeholderTextColor={colors.text.tertiary}
          maxLength={120}
          multiline
          scrollEnabled={false}
          blurOnSubmit={false}
          textAlignVertical="top"
          onContentSizeChange={(event) => {
            const nextHeight = Math.ceil(event.nativeEvent.contentSize.height);
            if (Number.isFinite(nextHeight) && nextHeight > 0) setMoveHeight(Math.max(44, nextHeight));
          }}
          accessibilityLabel="Your first move"
          style={[styles.oneMoveInput, Platform.OS === 'android' && styles.androidOneMoveInput, { height: moveHeight }]}
          testID="chart-review-one-move"
        />
        <Pencil size={16} color={colors.text.secondary} style={styles.pencil} />
      </View>
      <OptionalMovesSection optionalMoves={optionalMoves} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  stickyHeader: {
    backgroundColor: CREAM_FROST,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E2DCD1',
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[3],
    zIndex: 10,
    overflow: 'hidden',
  },
  stickyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  stickyHeaderSide: {
    width: 40,
    minHeight: 40,
    justifyContent: 'center',
  },
  backButton: {
    width: 40,
    height: 40,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  stickyTitle: {
    flex: 1,
    fontFamily: CHART_MAP_TOKENS.serif,
    fontSize: 20,
    lineHeight: 24,
    color: colors.text.primary,
    textAlign: 'center',
  },
  scrollContent: { paddingHorizontal: spacing[5], paddingBottom: spacing[4], gap: spacing[3] },
  headline: { ...typography.displayMedium, fontFamily: CHART_MAP_TOKENS.serif, fontSize: 34, lineHeight: 39, color: colors.text.primary },
  intro: { ...typography.bodyLG, lineHeight: 25, color: colors.text.secondary },
  destinationCard: { padding: spacing[3], gap: spacing[2], borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border.default, backgroundColor: colors.surface },
  destinationHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2] },
  destinationText: { ...typography.headingSM, fontFamily: CHART_MAP_TOKENS.serif, fontSize: 21, lineHeight: 27, color: colors.text.primary, flexShrink: 1 },
  destinationCompact: { padding: 0, borderWidth: 0, borderRadius: 0, backgroundColor: 'transparent' },
  destinationTextCompact: { fontSize: 19, lineHeight: 25 },
  previewCard: {
    padding: spacing[3],
    gap: spacing[2],
    borderRadius: radii.lg,
    backgroundColor: '#FFFCF7',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
  },
  oneMoveCard: {
    padding: spacing[3],
    gap: spacing[2],
    borderRadius: radii.xl,
    backgroundColor: '#FFFCF7',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.default,
  },
  previewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  requiredEyebrow: {
    fontFamily: CHART_MAP_TOKENS.sansStrong,
    fontSize: 10.5,
    lineHeight: 15,
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    color: BERRY,
  },
  requiredMoveTitle: {
    ...typography.bodyMD,
    fontWeight: '600',
    lineHeight: 21,
    color: colors.text.primary,
  },
  minutesPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.grouped,
  },
  minutesText: {
    fontFamily: CHART_MAP_TOKENS.sansStrong,
    fontSize: 11.5,
    lineHeight: 15,
    color: colors.text.secondary,
  },
  moveDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border.default,
    marginVertical: spacing[1],
  },
  optionalWrap: {
    gap: 6,
  },
  optionalLabel: {
    fontFamily: CHART_MAP_TOKENS.sansStrong,
    fontSize: 10,
    lineHeight: 14,
    letterSpacing: 1.3,
    textTransform: 'uppercase',
    color: colors.text.secondary,
  },
  optionalRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  optionalSpark: {
    fontSize: 13,
    lineHeight: 19,
    color: BERRY,
  },
  optionalTitle: {
    flex: 1,
    ...typography.bodySM,
    lineHeight: 19,
    color: colors.text.primary,
  },
  oneMoveRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing[2], borderWidth: 1, borderColor: colors.border.default, borderRadius: radii.md, paddingHorizontal: spacing[3], paddingVertical: spacing[2], backgroundColor: colors.canvas },
  oneMoveInput: { flex: 1, ...typography.bodyMD, fontWeight: '600', lineHeight: 22, color: colors.text.primary, minHeight: 44, padding: 0, margin: 0 },
  androidOneMoveInput: { includeFontPadding: false },
  pencil: { marginBottom: 4 },
  routeSection: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border.default, paddingTop: spacing[3] },
  routeSectionTop: { borderTopWidth: 0, paddingTop: 0 },
  routeHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing[2] },
  routeCount: { paddingHorizontal: spacing[3], paddingVertical: 5, borderRadius: radii.pill, backgroundColor: colors.grouped },
  routeCountText: { ...typography.labelMD, color: colors.text.secondary },
  guidance: { ...typography.bodyMD, lineHeight: 23, color: colors.text.secondary, marginBottom: spacing[2] },
  protectedNote: { ...typography.bodySM, color: colors.text.secondary, marginTop: spacing[3] },
  saveError: { ...typography.bodySM, color: colors.semantic.error, marginTop: spacing[2] },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border.subtle, backgroundColor: colors.canvas },
  actions: { flexDirection: 'row', flexWrap: 'nowrap', gap: spacing[3], paddingHorizontal: spacing[5], paddingTop: spacing[3] },
  actionsWrap: { flexWrap: 'wrap' },
  actionAdjust: { flex: 0.8, paddingHorizontal: spacing[2] },
  actionConfirm: { flex: 1.2, paddingHorizontal: spacing[2] },
  actionWrap: { flexGrow: 1, flexBasis: 150 },
  arrow: { fontSize: 20, lineHeight: 20, color: colors.text.inverse },
});
