import type { ViewInstance } from 'react-native';
import { beginGuidanceAction } from '@/hooks/v2/guidance/guidanceActions';
import { useAuthStore } from '@/stores/authStore';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { Bell, Check, ChevronDown, ChevronUp, Clock, Repeat } from 'lucide-react-native';
import { askChartApi } from '@/services/v2/askChartApi';
import { trackChart } from '@/hooks/v2/chart/useAnchorChart';
import { setChatAppliedBatch, useChatAppliedBatch } from '@/hooks/v2/chart/chatAppliedBatch';
import type { MovePlanInput, MoveSummary } from '@/types/chart';
import { CHART_COPY } from '@/constants/v2/chartCopy';
import { formatPlanDay, formatPlanWhen, movePlanState } from '@/adapters/v2/chart/movePlan';
import { ChartMovePlanSheet } from './panel/ChartMovePlanSheet';
import { CHART_MAP_TOKENS as T } from './map/chartMapTokens';
import type { PanelAccent } from './panel/chartPanelColors';

type ChartOneMoveRowProps = {
  firstBatchMoveCompleted?: boolean;
  accent: PanelAccent;
  move: MoveSummary;
  waypointTitle: string;
  /** What reaching the whole waypoint means (its completion criteria). Shown under "Toward". */
  waypointCriteria?: string | null;
  /** The waypoint's own progress ("1 of 3 done"). The row never invents a count of its own. */
  progressText?: string | null;
  checked: boolean;
  busy: boolean;
  reducedMotion: boolean;
  onCheck: () => Promise<boolean>;
  onExpandSheet?: () => void;
  rowRef?: React.RefObject<ViewInstance | null>;
  circleRef?: React.RefObject<ViewInstance | null>;
  bodyRef?: React.RefObject<ViewInstance | null>;
  /** Saves the Move's plan (`null` clears it). Without it the row shows no plan row. */
  onSavePlan?: (plan: MovePlanInput | null) => Promise<boolean>;
  planBusy?: boolean;
  /** Every Move on the Chart, for the plan sheet's cue and time chips. */
  chartMoves?: readonly MoveSummary[];
  now?: Date;
  /** Single primary berry CTA rendered inside the hero card when all required moves are complete. */
  advanceCta?: { label: string; busy?: boolean; onPress: () => void } | null;
};

function optionalMoveDetail(move: MoveSummary, key: 'why' | 'doneWhen'): string | null {
  const value = key in move ? (move as unknown as Record<string, unknown>)[key] : null;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** The One Move has separate completion and reading targets. */
export function ChartOneMoveRow({
  accent, move, waypointTitle, waypointCriteria = null, progressText = null, checked, busy, reducedMotion, onCheck, onExpandSheet,
  rowRef, circleRef, bodyRef, firstBatchMoveCompleted = false, onSavePlan, planBusy = false, chartMoves, now: nowProp, advanceCta = null,
}: ChartOneMoveRowProps) {
  const [planOpen, setPlanOpen] = useState(false);
  const [toastText, setToastText] = useState<string>(CHART_COPY.sheet.moveDoneToast);
  const batch = useChatAppliedBatch();
  const accountId = useAuthStore(state => state.user?.id ?? null);
  const [undoing, setUndoing] = useState(false);
  const undoLock = useRef(false);
  const updated = batch && batch.accountId === accountId && batch.courseId === move.courseId && (batch.batchId === move.batchId || Boolean(batch.moveIds?.includes(move.id)));
  const undo = async () => {
    if (!batch || undoLock.current) return;
    undoLock.current = true;
    setUndoing(true);
    try {
      await askChartApi.undoProposal(batch.courseId, batch.batchId);
      setChatAppliedBatch(null);
      trackChart('chat_proposal_undone');
    } catch {
      // Keep the action available for retry.
    } finally { undoLock.current = false; setUndoing(false); }
  };
  const [expanded, setExpanded] = useState(false);
  const [showToast, setShowToast] = useState(false);
  const inFlight = useRef(false);
  const wasChecked = useRef(checked);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const checkScale = useSharedValue(1);
  const checkStyle = useAnimatedStyle(() => ({ transform: [{ scale: checkScale.value }] }));
  // The move's own reason (`rationale` is what the server stores) comes first; the waypoint is only the fallback.
  const why = optionalMoveDetail(move, 'why') ?? (move.rationale?.trim() || null) ?? waypointTitle;
  // DEFERRED: const doneMeans = optionalMoveDetail(move, 'doneWhen') ?? CHART_COPY.sheet.doneFallback;
  // The detail only shows a "done when" the move actually carries; there is no filler.
  const doneWhen = optionalMoveDetail(move, 'doneWhen');
  const criteria = waypointCriteria?.trim() || null;
  useEffect(() => {
    setExpanded(false);
    setShowToast(false);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, [move.id]);

  useEffect(() => {
    if (checked && !wasChecked.current && !reducedMotion) {
      checkScale.value = withSequence(
        withTiming(1.12, { duration: 240, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never }),
        withTiming(1, { duration: 360, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never }),
      );
    } else {
      checkScale.value = 1;
    }
    wasChecked.current = checked;
  }, [checked, reducedMotion, checkScale]);

  const complete = async () => {
    if (checked || busy || inFlight.current) return;
    inFlight.current = true;
    try {
      const succeeded = await onCheck();
      if (!succeeded) return;
      setToastText(CHART_COPY.sheet.moveDoneToast);
      setShowToast(true);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setShowToast(false), 1800);
    } catch {
      // The server action reports errors through the existing Chart action path.
    } finally {
      inFlight.current = false;
    }
  };

  const flashToast = (text: string) => {
    setToastText(text);
    setShowToast(true);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setShowToast(false), 2400);
  };

  const now = nowProp ?? new Date();
  const planState = movePlanState(move, now);
  const plan = move.plan ?? null;
  const showPlanRow = Boolean(onSavePlan) && !checked && planState !== 'done';
  const planWhen = plan?.date ? formatPlanWhen(plan, now) : '';
  const missedDay = planState === 'missed' && plan?.date ? COPY_PLAN.missed.replace('{day}', formatPlanDay(plan.date, now)) : '';
  // A cue with no day yet (a planner or Ask cue, or a cue set on its own) asks for the day.
  const cueOnly = planState === 'planned' && Boolean(plan?.cue) && !plan?.date;
  const planA11y = planState === 'none'
    ? COPY_PLAN.ask
    : cueOnly
    ? COPY_PLAN.pickDay.replace('{cue}', plan?.cue ?? '')
    : planState === 'missed'
    ? COPY_PLAN.missedA11y.replace('{day}', plan?.date ? formatPlanDay(plan.date, now) : '')
    : [plan?.cue, planWhen, plan?.remind && plan?.time ? COPY_PLAN.remindOn : null].filter(Boolean).join(', ');
  const planRow = showPlanRow ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={planA11y}
      onPress={() => setPlanOpen(true)}
      style={({ pressed }) => [styles.planRow, pressed && { opacity: 0.75 }]}
      testID="chart-one-move-plan"
    >
      {planState === 'none' || cueOnly ? (
        <View style={[styles.planChip, styles.planChipAsk]} testID="chart-one-move-plan-ask">
          <Clock size={13} color={T.light} strokeWidth={2.2} />
          <Text style={styles.planChipText}>{cueOnly ? COPY_PLAN.pickDay.replace('{cue}', plan!.cue!) : COPY_PLAN.ask}</Text>
        </View>
      ) : (
        <View style={[styles.planChips, planState === 'missed' && styles.planMissed]}>
          {plan?.cue ? (
            <View style={styles.planChip}>
              <Repeat size={13} color={accent.text} strokeWidth={2.2} />
              <Text style={styles.planChipText} testID="chart-one-move-plan-cue">{plan.cue}</Text>
            </View>
          ) : null}
          {plan?.date ? (
            <View style={styles.planChip}>
              <Clock size={13} color={accent.text} strokeWidth={2.2} />
              <Text style={styles.planChipText} testID="chart-one-move-plan-when">{missedDay || planWhen}</Text>
            </View>
          ) : null}
          {plan?.remind && plan?.time && planState !== 'missed' ? (
            <View style={styles.planChip}>
              <Bell size={13} color={accent.text} strokeWidth={2.2} />
              <Text style={styles.planChipText}>{COPY_PLAN.remindOn}</Text>
            </View>
          ) : null}
        </View>
      )}
    </Pressable>
  ) : null;

  const toggleExpanded = () => {
    const confirm = beginGuidanceAction(useAuthStore.getState().user?.id ?? 'guest', 'chart.next_move', 'target:words');
    const next = !expanded;
    setExpanded(next);
    if (next) { onExpandSheet?.(); confirm(true); }
  };

  return (
    <View ref={rowRef} collapsable={false} style={styles.wrap} testID="chart-one-move-row">
      <View style={styles.moveLabelRow}>
        <Text style={[styles.moveLabel, { color: accent.text }]}>{CHART_COPY.sheet.oneMove}</Text>
        <View style={styles.moveLabelRight}>
          {move.estimatedMinutes && move.estimatedMinutes > 0 ? (
            <Text style={styles.minutesText} testID="chart-one-move-minutes">{`${Math.round(move.estimatedMinutes)} min`}</Text>
          ) : null}
          {progressText ? <Text style={styles.count} testID="chart-one-move-progress">{progressText}</Text> : null}
        </View>
      </View>
      <View style={[styles.cardWrap, checked && styles.cardDone]}>
      <View style={styles.card}>
        <View ref={circleRef} collapsable={false} style={styles.checkTarget}>
          <Pressable
            testID="chart-one-move-check"
            accessibilityRole="checkbox"
            accessibilityLabel={checked ? CHART_COPY.sheet.markMoveUndone : CHART_COPY.sheet.completeMove}
            accessibilityState={{ checked, busy, disabled: busy || checked }}
            disabled={busy || checked}
            onPress={() => void complete()}
            style={styles.checkHit}
          >
            <Animated.View style={[styles.checkCircle, checked && styles.checkCircleDone, { borderColor: checked ? SAGE : T.muted }, checkStyle]}>
              {checked ? <Check size={17} color={T.light} strokeWidth={3} /> : null}
            </Animated.View>
          </Pressable>
        </View>

        <View style={styles.bodyCol}>
        <Pressable
          ref={bodyRef}
          collapsable={false}
          accessibilityRole="button"
          accessibilityLabel={expanded ? CHART_COPY.sheet.showLess : CHART_COPY.sheet.readAll}
          accessibilityState={{ expanded }}
          onPress={toggleExpanded}
          style={styles.body}
          testID="chart-one-move-body"
        >
          <Text numberOfLines={expanded || checked ? undefined : 2} style={[styles.title, checked && styles.titleDone]} testID="chart-one-move-title">
            {move.title}
          </Text>
          <Text numberOfLines={expanded ? undefined : 2} style={styles.why} testID="chart-one-move-why">{why}</Text>
          {move.savedNote?.trim() ? (
            <View style={styles.savedNoteBadge} testID="chart-one-move-saved-note">
              <Text style={styles.savedNoteText} numberOfLines={2}>{`Saved: ${move.savedNote.trim()}`}</Text>
            </View>
          ) : null}
          {expanded && (doneWhen || criteria) ? (
            <View style={styles.details} testID="chart-one-move-details">
              {doneWhen ? (
                <>
                  <Text style={styles.detailLabel}>{CHART_COPY.sheet.doneWhen}</Text>
                  <Text style={styles.detailText} testID="chart-one-move-done-when">{doneWhen}</Text>
                </>
              ) : null}
              {criteria ? (
                <>
                  <Text style={styles.detailLabel}>{CHART_COPY.sheet.waypointReachedWhen}</Text>
                  <Text style={styles.detailText} testID="chart-one-move-criteria">{criteria}</Text>
                </>
              ) : null}
            </View>
          ) : null}
          {/* DEFERRED: the "Tap to read it all" hint row; the chevron below carries the affordance.
          <View style={styles.hintRow}>
            <Text style={styles.hint}>{expanded ? CHART_COPY.sheet.showLess : CHART_COPY.sheet.readAll}</Text>
            {expanded ? <ChevronUp size={16} color={T.muted} /> : <ChevronDown size={16} color={T.muted} />}
          </View> */}
        </Pressable>
        {planRow}
        </View>
        <View pointerEvents="none" style={styles.chevron}>{expanded ? <ChevronUp size={18} color={T.muted} /> : <ChevronDown size={18} color={T.muted} />}</View>
      </View>
      {advanceCta ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={advanceCta.label}
          accessibilityState={{ busy: Boolean(advanceCta.busy), disabled: Boolean(advanceCta.busy) }}
          disabled={Boolean(advanceCta.busy)}
          onPress={advanceCta.onPress}
          style={({ pressed }) => [styles.advanceCta, pressed && { opacity: 0.85 }]}
          testID="chart-advance-waypoint-cta"
        >
          <Text style={styles.advanceCtaText}>{advanceCta.label}</Text>
        </Pressable>
      ) : null}
      </View>
      {updated ? <View style={styles.moveLabelRow}><Text style={styles.why}>Updated from chat</Text>{!firstBatchMoveCompleted && !checked ? <Pressable accessibilityRole="button" disabled={undoing} onPress={() => void undo()} testID="chat-proposal-undo"><Text style={styles.count}>Undo</Text></Pressable> : null}</View> : null}
      {/* DEFERRED: helper line "Tap the circle when it's done..."; the first-time teaching and the ? replay cover it. */}
      {showToast ? <Text accessibilityLiveRegion="polite" style={styles.toast} testID="chart-one-move-toast">{toastText}</Text> : null}
      {onSavePlan ? (
        <ChartMovePlanSheet
          visible={planOpen}
          move={move}
          chartMoves={chartMoves ?? [move]}
          accent={accent}
          reducedMotion={reducedMotion}
          busy={planBusy}
          onSave={onSavePlan}
          onClose={(saved) => {
            setPlanOpen(false);
            if (saved) flashToast(saved);
          }}
        />
      ) : null}
    </View>
  );
}

const SAGE = '#6F8F74';
const COPY_PLAN = CHART_COPY.plan;
const styles = StyleSheet.create({
  wrap: { gap: 4 },
  moveLabelRow: { minHeight: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 },
  moveLabelRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  minutesText: { fontFamily: T.sans, fontSize: 11, lineHeight: 14, color: T.muted },
  moveLabel: { fontFamily: T.sansStrong, fontSize: 10, lineHeight: 14, letterSpacing: 1.1, textTransform: 'uppercase', flexShrink: 1 },
  count: { flexShrink: 0, fontFamily: T.sansStrong, fontSize: 11, lineHeight: 14, color: T.light },
  cardWrap: { borderRadius: 14, borderWidth: 1, borderColor: 'rgba(239,234,223,.12)', backgroundColor: T.panel, overflow: 'hidden' },
  card: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 0, paddingLeft: 6, paddingRight: 10 },
  cardDone: { borderColor: 'rgba(111,143,116,.3)', backgroundColor: 'rgba(111,143,116,.12)' },
  savedNoteBadge: { marginTop: 8, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, backgroundColor: 'rgba(200, 62, 116, 0.12)', borderWidth: 1, borderColor: 'rgba(200, 62, 116, 0.32)' },
  savedNoteText: { fontFamily: T.sansStrong, fontSize: 12, lineHeight: 17, color: '#F5F3EE' },
  advanceCta: { marginHorizontal: 12, marginTop: 6, marginBottom: 12, minHeight: 46, borderRadius: 23, backgroundColor: '#C83E74', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  advanceCtaText: { fontFamily: T.sansStrong, fontSize: 15, lineHeight: 20, color: '#FFFFFF' },
  checkTarget: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  checkHit: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  checkCircle: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  checkCircleDone: { borderColor: SAGE, backgroundColor: SAGE },
  bodyCol: { flex: 1, minWidth: 0 },
  body: { minWidth: 0, paddingTop: 8, paddingBottom: 8 },
  planRow: { minHeight: 44, justifyContent: 'center', paddingBottom: 8, marginTop: -2 },
  planChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  planMissed: { opacity: 0.55 },
  planChip: { minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: '#222d3a', maxWidth: '100%' },
  planChipAsk: { alignSelf: 'flex-start', backgroundColor: 'transparent', borderWidth: 1, borderStyle: 'dashed', borderColor: '#5d6977' },
  planChipText: { flexShrink: 1, fontFamily: T.sansStrong, fontSize: 12.5, lineHeight: 17, color: T.light },
  title: { fontFamily: T.sans, fontSize: 14, lineHeight: 19, color: T.light },
  titleDone: { color: T.light },
  why: { marginTop: 2, fontFamily: T.sans, fontSize: 12, lineHeight: 17, color: T.muted },
  chevron: { width: 20, height: 44, alignItems: 'center', justifyContent: 'center' },
  hintRow: { minHeight: 20, flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 1 },
  hint: { fontFamily: T.sans, fontSize: 11, lineHeight: 16, color: T.muted },
  details: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(239,234,223,.18)', marginTop: 7, paddingTop: 8, paddingBottom: 3 },
  detailLabel: { marginTop: 7, fontFamily: T.sansStrong, fontSize: 9, lineHeight: 14, letterSpacing: 1, color: T.muted, textTransform: 'uppercase' },
  detailText: { fontFamily: T.sans, fontSize: 12, lineHeight: 17, color: T.light },
  helper: { fontFamily: T.sans, fontSize: 10, lineHeight: 14, color: T.muted },
  toast: { alignSelf: 'center', borderRadius: 16, backgroundColor: T.panel, paddingHorizontal: 12, paddingVertical: 7, fontFamily: T.sansStrong, fontSize: 11, lineHeight: 15, color: '#BBD2BE', overflow: 'hidden' },
});
