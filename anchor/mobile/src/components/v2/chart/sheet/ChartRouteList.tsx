import { primaryMove } from '@/adapters/v2/chart/chartV2Model';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Check, ChevronDown, ChevronUp } from 'lucide-react-native';
import type { ChartViewModel, ChartWaypointView } from '@/adapters/v2/chart/chartV2Model';
import type { UseAnchorChartResult } from '@/hooks/v2/chart/useAnchorChart';
import { CHART_COPY } from '@/constants/v2/chartCopy';
import type { MoveSummary } from '@/types/chart';
import type { HighWaterMap, WaypointProgressInput } from '../map/chartMapContracts';
import { CHART_MAP_TOKENS as T } from '../map/chartMapTokens';
import { ChartMovesManager } from '../panel/ChartMovesManager';
import type { PanelAccent } from '../panel/chartPanelColors';
import { chartSegmentFractions } from './ChartRouteSegments';

type ChartRouteActions = Pick<
  UseAnchorChartResult,
  'busy' | 'addMove' | 'acceptMove' | 'dismissMove' | 'suggestMoves'
>;

type Props = {
  view: ChartViewModel;
  inputs?: WaypointProgressInput[];
  hw?: HighWaterMap;
  color: string;
  accent?: PanelAccent;
  /** Selects a waypoint on the map (the sheet's existing waypoint focus). Never raises or lowers the sheet. */
  viewWaypoint: (index: number) => void;
  /** Optional move completion handler so moves inside expanded waypoints can be checked off. */
  onCompleteMove?: (moveId: string) => Promise<boolean>;
  /** Chart actions for Suggest moves / + Add a move strictly inside each expanded waypoint. */
  chart?: ChartRouteActions;
  /** Kept for backwards compatibility with callers/tests. */
  onReach?: () => void;
  reachBusy?: boolean;
  reachError?: string | null;
  reachLabel?: string;
};

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/** One row per waypoint id; the first of any repeated id wins. Index stays the position in `view.waypoints`. */
function uniqueRows(waypoints: ChartWaypointView[]) {
  const seen = new Set<string>();
  const rows: Array<{ waypoint: ChartWaypointView; index: number }> = [];
  waypoints.forEach((waypoint, index) => {
    if (seen.has(waypoint.id)) return;
    seen.add(waypoint.id);
    rows.push({ waypoint, index });
  });
  return rows;
}

/** Splits a waypoint's moves cleanly into Required vs. Optional. */
function splitMoves(moves: readonly MoveSummary[]) {
  const explicitRequired = moves.filter((move) => move.isPrimary === true);
  if (explicitRequired.length > 0) {
    return {
      required: explicitRequired,
      optional: moves.filter((move) => move.isPrimary !== true),
    };
  }
  const fallback = primaryMove(moves);
  if (!fallback) return { required: [] as MoveSummary[], optional: [...moves] };
  return {
    required: [fallback],
    optional: moves.filter((move) => move.id !== fallback.id),
  };
}

export function ChartRouteList({
  view,
  inputs,
  hw,
  color,
  accent,
  viewWaypoint,
  onCompleteMove,
  chart,
  reachError = null,
}: Props) {
  const fractions = chartSegmentFractions(view, inputs, hw);
  const rows = useMemo(() => uniqueRows(view.waypoints), [view.waypoints]);
  const currentIndex = view.waypoints.findIndex((waypoint) => waypoint.state === 'current');
  // All waypoint accordions default to collapsed so the active primary move isn't duplicated under the hero card.
  const [open, setOpen] = useState(-1);
  // Collapses again whenever the active waypoint advances or the course changes.
  useEffect(() => {
    setOpen(-1);
  }, [currentIndex, view.courseId]);

  const press = (index: number) => {
    setOpen((previous) => (previous === index ? -1 : index));
    viewWaypoint(index);
  };

  const oneMoveId = view.oneMove?.id ?? null;

  const renderMoveList = (moves: MoveSummary[], canComplete: boolean) =>
    moves.map((move) => {
      const done = move.status === 'COMPLETED';
      const interactive = canComplete && !done && Boolean(onCompleteMove);
      return (
        <Pressable
          key={move.id}
          accessibilityRole={interactive ? 'checkbox' : 'text'}
          accessibilityState={interactive ? { checked: done } : undefined}
          disabled={!interactive}
          onPress={() => {
            if (interactive) void onCompleteMove?.(move.id);
          }}
          style={styles.move}
          testID={`chart-route-move-${move.id}`}
        >
          <View style={[styles.moveDot, done && styles.moveDotDone, !done && canComplete && { borderColor: color }]}>
            {done ? <Check size={11} color="#FFFFFF" strokeWidth={3} /> : null}
          </View>
          <Text style={[styles.moveTitle, done && styles.moveDone]}>{move.title}</Text>
        </Pressable>
      );
    });

  return (
    <View testID="chart-route-list">
      <View style={styles.headingRow}>
        <Text accessibilityRole="header" style={styles.heading}>
          {CHART_COPY.sheet.routeHeading}
        </Text>
        <Text style={styles.headingCount}>{`${rows.length} waypoint${rows.length === 1 ? '' : 's'}`}</Text>
      </View>

      {rows.map(({ waypoint, index }, position) => {
        const reached = waypoint.state === 'completed';
        const current = waypoint.state === 'current';
        const isOpen = open === index;
        const last = position === rows.length - 1;
        const date = waypoint.reachedAt
          ? new Date(waypoint.reachedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
          : '';
        const pct = Math.round((fractions[index] ?? 0) * 100);
        const meta = reached && date ? CHART_COPY.sheet.reachedOn.replace('{date}', date) : `${pct}%`;
        const criteria = waypoint.completionCriteria?.trim() || null;
        const { required, optional } = splitMoves(waypoint.moves);
        const hasRequirements = waypoint.progress === 'checklist' && (waypoint.requirements?.length ?? 0) > 0;

        return (
          <View key={waypoint.id} style={styles.item} testID={`chart-route-item-${index}`}>
            {!last ? <View style={[styles.connector, current && { backgroundColor: color }]} /> : null}
            <View
              style={[
                styles.dot,
                {
                  borderColor: reached || current ? color : T.muted,
                  backgroundColor: reached || current ? color : T.ink,
                  borderStyle: reached || current ? 'solid' : 'dashed',
                },
              ]}
            >
              {reached ? (
                <Check size={14} color="#FFFFFF" strokeWidth={3} />
              ) : (
                <Text style={[styles.number, current && styles.numberCurrent]}>{waypoint.number}</Text>
              )}
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Waypoint ${waypoint.number}: ${waypoint.title}`}
              accessibilityState={{ expanded: isOpen }}
              onPress={() => press(index)}
              style={styles.head}
              testID={`chart-route-row-${index}`}
            >
              <Text style={[styles.title, current && styles.titleCurrent, !reached && !current && { color: T.muted }]}>
                {waypoint.title}
              </Text>
              <Text style={styles.meta}>{meta}</Text>
              {isOpen ? <ChevronUp size={16} color={T.muted} /> : <ChevronDown size={16} color={T.muted} />}
            </Pressable>

            {isOpen ? (
              <View style={styles.body} testID={`chart-route-body-${index}`}>
                {criteria ? (
                  <Text style={styles.reach} testID={`chart-route-reached-when-${index}`}>
                    <Text style={styles.reachLabel}>{CHART_COPY.sheet.reachedWhenLabel}</Text> · {lowerFirst(criteria)}
                  </Text>
                ) : null}

                {hasRequirements ? (
                  <View style={styles.section} testID={`chart-route-requirements-${index}`}>
                    <Text style={styles.sectionLabel}>
                      {`Required to reach waypoint (${waypoint.requirements!.length})`}
                    </Text>
                    {waypoint.requirements!.map((req) => (
                      <View key={req.id} style={styles.move}>
                        <View style={[styles.moveDot, req.completed && styles.moveDotDone]}>
                          {req.completed ? <Check size={11} color="#FFFFFF" strokeWidth={3} /> : null}
                        </View>
                        <Text style={[styles.moveTitle, req.completed && styles.moveDone]}>{req.title}</Text>
                      </View>
                    ))}
                  </View>
                ) : (
                  <View style={styles.section} testID="chart-route-moves">
                    <Text style={styles.sectionLabel}>{`Required to reach waypoint (${required.length})`}</Text>
                    {required.length > 0 ? (
                      renderMoveList(required, current)
                    ) : (
                      <Text style={styles.emptyText}>No required moves yet.</Text>
                    )}
                  </View>
                )}

                <View style={styles.divider} />

                <View style={styles.section} testID={`chart-route-optional-${index}`}>
                  <Text style={styles.sectionLabel}>{`Optional moves (${optional.length})`}</Text>
                  {optional.length > 0 ? renderMoveList(optional, current) : null}
                </View>

                {!reached && chart && accent ? (
                  <ChartMovesManager
                    waypoint={waypoint}
                    isCurrent={current}
                    oneMoveId={oneMoveId}
                    accent={accent}
                    chart={chart}
                    variant="pills"
                  />
                ) : null}

                {current && reachError ? (
                  <Text accessibilityLiveRegion="polite" style={styles.error} testID="chart-reach-error">
                    {reachError}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  headingRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 12 },
  heading: { fontFamily: T.serif, fontSize: 24, color: T.light },
  headingCount: { fontFamily: T.sans, fontSize: 12, color: T.muted },
  item: { position: 'relative', paddingLeft: 44 },
  connector: { position: 'absolute', left: 15, top: 36, bottom: -4, width: 2, backgroundColor: '#2A3440' },
  dot: { position: 'absolute', left: 0, top: 7, width: 32, height: 32, borderRadius: 16, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  number: { fontFamily: T.sansStrong, fontSize: 13, color: T.light },
  numberCurrent: { color: '#FFFFFF' },
  head: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  title: { flex: 1, minWidth: 0, fontFamily: T.sans, fontSize: 15, lineHeight: 20, color: T.light },
  titleCurrent: { fontFamily: T.sansStrong },
  meta: { fontFamily: T.sans, fontSize: 12, color: T.muted },
  body: { paddingBottom: 18, gap: 10 },
  reach: { fontFamily: T.sans, fontSize: 13.5, lineHeight: 20, color: T.muted },
  reachLabel: { fontFamily: T.sansStrong, color: T.light },
  section: { gap: 4 },
  sectionLabel: { fontFamily: T.sansStrong, fontSize: 12, lineHeight: 16, color: T.light, marginBottom: 2 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: T.line, marginVertical: 2 },
  move: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 4 },
  moveDot: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: '#5A6380', alignItems: 'center', justifyContent: 'center' },
  moveDotDone: { backgroundColor: '#C83E74', borderColor: '#C83E74' },
  moveTitle: { flex: 1, minWidth: 0, fontFamily: T.sans, fontSize: 14, lineHeight: 19, color: T.light },
  moveDone: { color: T.muted, textDecorationLine: 'line-through' },
  emptyText: { fontFamily: T.sans, fontSize: 13, color: T.muted },
  error: { fontFamily: T.sans, fontSize: 13, lineHeight: 18, color: '#E7A19C' },
});
