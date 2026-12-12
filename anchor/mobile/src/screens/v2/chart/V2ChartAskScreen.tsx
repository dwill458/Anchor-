import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, StatusBar, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { Check } from 'lucide-react-native';
import { AskChartView } from '@/components/v2/chart/ask/AskChartView';
import { AskActionUnavailable, AskProposalCard, type ProposalRemind } from '@/components/v2/chart/ask/AskProposalCard';
import { AskAnchorAvatar } from '@/components/v2/chart/ask/AskAnchorAvatar';
import { CHART_MAP_TOKENS } from '@/components/v2/chart/map/chartMapTokens';
import { colors, radii, spacing } from '@/theme/v2';
import NotificationService from '@/services/NotificationService';
import { askAccent } from '@/components/v2/chart/ask/askChartTheme';
import { useAskMedia } from '@/components/v2/chart/ask/useAskMedia';
import type { AskStarter } from '@/components/v2/chart/ask/AskStarters';
import { CHART_COPY } from '@/constants/v2/chartCopy';
import type { AskUiMessage } from '@/hooks/v2/chart/askChartState';
import { trackChart, useAnchorChart } from '@/hooks/v2/chart/useAnchorChart';
import { useAskChart } from '@/hooks/v2/chart/useAskChart';
import { useAskProposals } from '@/hooks/v2/chart/useAskProposals';
import { useV2ReduceMotion } from '@/hooks/v2/useV2ReduceMotion';
import type { AskSkill } from '@/services/v2/askChartApi';
import { useChartContext } from './chartScreenSupport';

export type V2ChartAskRouteParams = {
  anchorId: string;
  /** Start the conversation with this message instead of the greeting (e.g. "Break this move down"). */
  prompt?: { text: string; skill?: AskSkill; targetMoveId?: string | null };
  source?: string;
};

/**
 * Ongoing Ask Chart: the same cream conversation as creation, for an Anchor that already has a Chart. Suggestions
 * appear as cards; approving one saves it on the server, publishes the saved Chart to the shared cache, and only then
 * shows the Route Updated confirmation.
 */
export function V2ChartAskScreen() {
  const route = useRoute<RouteProp<Record<string, V2ChartAskRouteParams>, string>>();
  const navigation = useNavigation<any>();
  const { anchorId, prompt, source } = route.params;
  const reducedMotion = useV2ReduceMotion();
  const chart = useAnchorChart(anchorId);
  const context = useChartContext(anchorId, chart.data);
  const ask = useAskChart({ anchorId, reducedMotion, greet: !prompt });
  const courseId = chart.data?.chart?.id ?? null;

  useEffect(() => {
    trackChart('ask_chart_opened', { source: source ?? 'direct', seeded: Boolean(prompt) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A move session can start in an existing conversation.
  const seeded = useRef(false);
  useEffect(() => {
    if (!prompt || seeded.current || ask.state.status !== 'ready' || (!prompt.targetMoveId && ask.state.messages.length > 0)) return;
    seeded.current = true;
    ask.send(prompt.text, { skill: prompt.skill, targetMoveId: prompt.targetMoveId ?? null });
  }, [ask, prompt]);

  // Coming back from the route review (or Route Updated): pick up a revision that was applied there.
  const firstFocus = useRef(true);
  const syncActions = ask.syncActions;
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) firstFocus.current = false;
      else void syncActions();
    }, [syncActions])
  );

  const goBack = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
  }, [navigation]);

  const identity = context.identity ?? { intention: chart.data?.anchor.intentionText ?? '', category: chart.data?.anchor.category ?? null };
  const accent = askAccent(identity.category);
  const media = useAskMedia({ ask, anchorId, category: identity.category, reducedMotion });

  const shown = useRef(new Set<string>());
  useEffect(() => {
    for (const message of ask.state.messages) {
      if (message.action?.type === 'ADD_MOVES' && message.action.status === 'PENDING' && !shown.current.has(message.id)) {
        shown.current.add(message.id);
        trackChart('chat_proposal_shown', { moves: message.action.moves.length });
      }
    }
  }, [ask.state.messages]);

  // After an applied plan with a day and a time, the person can turn its reminders on in one tap, so the screen
  // stays here instead of returning to the Chart. Without a timed move, it returns as before.
  const [remindOffers, setRemindOffers] = useState<Record<string, ProposalRemind & { moveIds: string[] }>>({});
  const setMovePlan = chart.setMovePlan;
  const remindFor = useCallback(
    async (messageId: string) => {
      const offer = remindOffers[messageId];
      if (!offer || offer.state === 'busy' || offer.state === 'on') return;
      setRemindOffers(current => ({ ...current, [messageId]: { ...offer, state: 'busy' } }));
      let granted = false;
      try {
        granted = await NotificationService.requestPermissions();
      } catch {
        granted = false;
      }
      if (!granted) {
        setRemindOffers(current => ({ ...current, [messageId]: { ...offer, state: 'denied' } }));
        return;
      }
      let ok = true;
      for (const moveId of offer.moveIds) ok = (await setMovePlan(moveId, { remind: true })) && ok;
      setRemindOffers(current => ({ ...current, [messageId]: { ...offer, state: ok ? 'on' : 'offer' } }));
    },
    [remindOffers, setMovePlan]
  );

  const proposals = useAskProposals({
    anchorId,
    onConflict: () => { Alert.alert('', 'This changed elsewhere. Reopening your chart.'); goBack(); },
    courseId,
    commitChart: chart.commitChart,
    markAction: ask.markAction,
    onMovesApplied: result => {
      if (result.timedMoveIds.length && result.remindTime) {
        setRemindOffers(current => ({ ...current, [result.messageId]: { time: result.remindTime!, state: 'offer', moveIds: result.timedMoveIds } }));
        return;
      }
      goBack();
    },
    onReviewRoute: message =>
      navigation.navigate('V2ChartAdjust', { anchorId, proposalId: message.action.routeProposalId, askMessageId: message.id }),
  });

  // Where the person is on the Chart: the move they are on, and the waypoint it belongs to.
  const course = chart.data?.chart ?? null;
  const latest = ask.state.messages[ask.state.messages.length - 1];
  const savedMove = latest?.noteSaved ? course?.moves?.find(move => move.id === latest.assistMoveId && (move.status === 'ACTIVE' || move.status === 'SUGGESTED')) : null;
  const [doneToast, setDoneToast] = useState(false);
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (doneTimer.current) clearTimeout(doneTimer.current); }, []);
  const refresh = chart.refresh;
  useEffect(() => {
    if (latest?.noteSaved) void refresh();
  }, [latest?.id, latest?.noteSaved, refresh]);
  const currentMove = course?.moves?.find(move => move.id === course.currentMoveId && move.status === 'ACTIVE') ?? null;
  const targetMove = prompt?.targetMoveId
    ? course?.moves?.find(move => move.id === prompt.targetMoveId) ?? currentMove
    : currentMove;
  const currentWaypoint = course?.waypoints?.find(waypoint => waypoint.id === (targetMove?.waypointId ?? course.currentWaypointId)) ?? null;
  const contextLine = currentWaypoint ? CHART_COPY.ask.contextLine(currentWaypoint.title, targetMove?.title ?? null) : null;
  const starterCopy = CHART_COPY.ask.starters;
  const starters = React.useMemo<AskStarter[]>(() => {
    if (!course) return [];
    const list: AskStarter[] = [];
    if (currentMove) list.push({ key: 'break', label: starterCopy.breakDown, onPress: () => ask.send(starterCopy.breakDown, { skill: 'BREAK_DOWN', targetMoveId: currentMove.id }) });
    list.push({ key: 'week', label: starterCopy.planWeek, onPress: () => ask.send(starterCopy.planWeek, { skill: 'PLAN_WEEK' }) });
    if (currentMove) list.push({ key: 'another', label: starterCopy.anotherWay, onPress: () => ask.send(starterCopy.anotherWay, { skill: 'ANOTHER_APPROACH', targetMoveId: currentMove.id }) });
    return list;
  }, [ask, course, currentMove, starterCopy]);

  const handleMarkMoveDone = useCallback(async () => {
    if (!savedMove) return;
    const ok = await chart.completeMove(savedMove.id);
    if (ok) {
      setDoneToast(true);
      doneTimer.current = setTimeout(() => {
        setDoneToast(false);
        goBack();
      }, 900);
    }
  }, [chart, goBack, savedMove]);

  const moveHeaderCard = targetMove && prompt?.targetMoveId ? (
    <View style={styles.moveContextCard} testID="ask-move-context-header">
      <View style={styles.moveContextTop}>
        <AskAnchorAvatar art={context.anchorArt} category={identity.category} accent={accent} size={32} />
        <Text style={styles.moveContextEyebrow}>YOUR MOVE</Text>
      </View>
      <Text style={styles.moveContextTitle}>{targetMove.title}</Text>
    </View>
  ) : null;

  const mediaExtra = media.renderExtra;
  const renderExtra = useCallback(
    (message: AskUiMessage) => {
      const noteText = message.noteSaved
        ? course?.moves?.find(move => move.id === message.assistMoveId)?.savedNote?.trim() || message.text
        : null;
      return (
        <>
          {message.noteSaved && noteText ? (
            <View style={styles.savedCard} testID="ask-saved-to-move-card">
              <View style={styles.savedCardHeader}>
                <Check size={14} color="#C83E74" strokeWidth={2.6} />
                <Text style={styles.savedCardEyebrow}>SAVED TO MOVE</Text>
              </View>
              <Text style={styles.savedCardText}>{noteText}</Text>
            </View>
          ) : null}
          {message.action ? (
            <AskProposalCard
              message={message}
              accent={accent}
              busy={proposals.busy[message.id] ?? null}
              error={proposals.failures[message.id] ?? null}
              reducedMotion={reducedMotion}
              onApprove={() => void proposals.approve(message)}
              onDismiss={() => void proposals.dismiss(message)}
              onReview={() => proposals.review(message)}
              remind={remindOffers[message.id] ?? null}
              onRemind={() => void remindFor(message.id)}
            />
          ) : null}
          {message.actionUnavailable && !message.action ? <AskActionUnavailable /> : null}
          {mediaExtra(message)}
        </>
      );
    },
    [accent, course?.moves, mediaExtra, proposals, reducedMotion, remindOffers, remindFor]
  );

  return (
    <>
      <StatusBar barStyle="dark-content" animated />
      <AskChartView
        ask={ask}
        intention={identity.intention}
        category={identity.category}
        anchorArt={context.anchorArt}
        reducedMotion={reducedMotion}
        onBack={goBack}
        {...media}
        headerCard={moveHeaderCard}
        renderExtra={renderExtra}
        primaryAction={savedMove ? {
          label: 'Mark move done ✓',
          loading: chart.busy === `move:${savedMove.id}`,
          onPress: () => void handleMarkMoveDone(),
          testID: 'ask-mark-move-done',
        } : null}
        footerExtra={doneToast ? (
          <View style={styles.doneToast} testID="ask-move-done-toast">
            <Text style={styles.doneToastText}>Move completed · Returning to Chart</Text>
          </View>
        ) : media.footerExtra}
        contextLine={contextLine}
        starters={prompt ? undefined : starters}
        testID="v2-chart-ask"
      />
    </>
  );
}

const styles = StyleSheet.create({
  moveContextCard: {
    borderRadius: radii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#E2DCD1',
    backgroundColor: '#EFEAE1',
    padding: spacing[4],
    gap: spacing[2],
  },
  moveContextTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  moveContextEyebrow: {
    fontFamily: CHART_MAP_TOKENS.sansStrong,
    fontSize: 10.5,
    lineHeight: 15,
    letterSpacing: 1.5,
    color: '#C83E74',
  },
  moveContextTitle: {
    fontFamily: CHART_MAP_TOKENS.serif,
    fontSize: 20,
    lineHeight: 25,
    color: colors.text.primary,
  },
  savedCard: {
    marginTop: spacing[2],
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: 'rgba(200, 62, 116, 0.35)',
    backgroundColor: 'rgba(200, 62, 116, 0.08)',
    padding: spacing[3],
    gap: 6,
  },
  savedCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  savedCardEyebrow: {
    fontFamily: CHART_MAP_TOKENS.sansStrong,
    fontSize: 10.5,
    lineHeight: 14,
    letterSpacing: 1.4,
    color: '#C83E74',
  },
  savedCardText: {
    fontFamily: CHART_MAP_TOKENS.serif,
    fontSize: 18,
    lineHeight: 23,
    color: colors.text.primary,
  },
  doneToast: {
    alignSelf: 'center',
    backgroundColor: '#363D4A',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  doneToastText: {
    fontFamily: CHART_MAP_TOKENS.sansStrong,
    fontSize: 13,
    color: '#FFFFFF',
  },
});
