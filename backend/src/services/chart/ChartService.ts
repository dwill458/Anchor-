import type { MoveGuidance } from '../../types/chart';
import { randomUUID } from 'crypto';
import { CourseAnchorRole, CourseEventType, CourseStatus, Prisma } from '@prisma/client';
import { AppError } from '../../api/middleware/errorHandler';
import { prisma } from '../../lib/prisma';
import { logger } from '../../utils/logger';
import { courseEventService } from '../CourseEventService';
import {
  MAX_COURSE_WAYPOINTS,
  appendChartLedgerEvent,
  assertCourseActive,
  assertCourseWritable,
  assertExpectedVersion,
  assertWaypointBelongs,
  buildAnchorSnapshot,
  courseService,
  ensureNoCorruption,
  eventKey,
  findCourse,
  isUniqueViolation,
  projection,
  runSerializable,
  selectNextActiveMove,
  toSummary,
  waypointMetricCreateData,
  waypointMetricData,
  type CourseRow,
} from '../CourseService';
import { isTerminal } from '../WaypointStateService';
import type { CourseDetail, CourseSummary } from '../../types/chart';
import {
  EMPTY_PLAN_COLUMNS,
  isCalendarDate,
  isPlanTime,
  normalizeCueText,
  PLAN_CUE_MAX,
  resolvePlanWrite,
  type MovePlanInput,
} from './movePlan';

type StoredPlan = { cue?: unknown; date?: unknown; time?: unknown };

/** A planner cue saved on a new Move: cleaned, at most 60 characters, otherwise none. */
function plannerCue(value: string | null | undefined): string | null {
  const cue = normalizeCueText(value);
  return cue && cue.length <= PLAN_CUE_MAX ? cue : null;
}

/**
 * A plan stored on a proposal, re-checked at apply time without a date window: the window was applied when the
 * proposal was made (against the person's today), and a day passing since then must not drop it.
 */
function storedPlanColumns(plan: StoredPlan | null | undefined): {
  planCue: string | null;
  planDate: string | null;
  planTime: string | null;
} {
  const cue = typeof plan?.cue === 'string' ? normalizeCueText(plan.cue) : null;
  const date = typeof plan?.date === 'string' && isCalendarDate(plan.date) ? plan.date : null;
  const time = date && typeof plan?.time === 'string' && isPlanTime(plan.time) ? plan.time : null;
  return {
    planCue: cue && cue.length <= PLAN_CUE_MAX ? cue : null,
    planDate: date,
    planTime: time,
  };
}

type PlanMovesAction = {
  type: 'PLAN_MOVES';
  status: string;
  waypointId: string | null;
  plans?: Array<{ moveId: string } & StoredPlan>;
  previous?: Array<{
    moveId: string;
    planCue: string | null;
    planDate: string | null;
    planTime: string | null;
    planRemind: boolean;
  }>;
};

type Tx = Prisma.TransactionClient;

export type RouteWaypointInput = {
  /** Present when the waypoint already exists on the Chart. */
  id?: string | null;
  title: string;
  rationale?: string | null;
  kind?: 'MILESTONE' | 'METRIC' | 'CAPABILITY';
  metricLabel?: string | null;
  metricBaseline?: number | null;
  metricTarget?: number | null;
  progressMode?: 'numeric' | 'checklist' | 'completion' | 'moves' | 'none';
  requirements?: Array<{ id: string; title: string; completed: boolean }>;
  completionCriteria?: string | null;
  /** AI-proposed concrete actions, kept as suggestions until accepted by the person. */
  suggestedMoves?: Array<
    MoveGuidance & { title: string; rationale?: string | null; cue?: string | null }
  >;
};

export type ChartAnchorSummary = {
  id: string;
  intentionText: string;
  category: string;
  enhancedImageUrl: string | null;
  released: boolean;
};

export type ChartForAnchor = {
  anchor: ChartAnchorSummary;
  /** The live route (ACTIVE), or the most recent reached one (COMPLETED). */
  chart: CourseDetail | null;
  /** Earlier routes for this Anchor, newest first. Read-only history. */
  history: CourseSummary[];
  stats: {
    completedMoveCount: number;
    practiceCount: number;
  } | null;
};

export type MoveCompletionResult = {
  chart: CourseDetail;
  completedMoveId: string;
  nextMoveId: string | null;
  replayed: boolean;
};

function cleanTitle(value: string, max: number): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanOptional(value: string | null | undefined, max: number): string | null {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : null;
}

function validateRoute(waypoints: RouteWaypointInput[], min: number): void {
  if (waypoints.length < min) {
    throw new AppError('A route needs at least one waypoint', 422, 'VALIDATION_ERROR');
  }
  if (waypoints.length > MAX_COURSE_WAYPOINTS) {
    throw new AppError(
      `A route may contain at most ${MAX_COURSE_WAYPOINTS} waypoints`,
      400,
      'VALIDATION_ERROR'
    );
  }
  for (const waypoint of waypoints) {
    if (!cleanTitle(waypoint.title, 60)) {
      throw new AppError('Every waypoint needs a title', 422, 'VALIDATION_ERROR');
    }
    if (
      waypoint.metricTarget !== undefined &&
      waypoint.metricTarget !== null &&
      !(Number.isFinite(waypoint.metricTarget) && Math.abs(waypoint.metricTarget) <= 1e12)
    ) {
      throw new AppError('Metric targets must be finite numbers', 422, 'VALIDATION_ERROR');
    }
  }
}

function metricInput(waypoint: RouteWaypointInput) {
  return {
    kind: waypoint.kind,
    metricLabel: waypoint.metricLabel,
    metricBaseline: waypoint.metricBaseline,
    metricTarget: waypoint.metricTarget,
    progressMode: waypoint.progressMode,
    requirements: waypoint.requirements,
    completionCriteria: waypoint.completionCriteria,
  };
}

async function loadOwnedAnchor(client: Tx | typeof prisma, userId: string, anchorId: string) {
  const anchor = await client.anchor.findFirst({
    where: { id: anchorId, userId },
    select: {
      id: true,
      intentionText: true,
      category: true,
      planetaryTier: true,
      enhancedImageUrl: true,
      releasedAt: true,
      isArchived: true,
    },
  });
  if (!anchor) throw new AppError('Anchor not found', 404, 'ANCHOR_NOT_FOUND');
  return anchor;
}

async function nextMovePosition(tx: Tx, waypointId: string): Promise<number> {
  const last = await tx.move.findFirst({
    where: { waypointId },
    orderBy: { position: 'desc' },
    select: { position: true },
  });
  return (last?.position ?? 0) + 100;
}

function moveColumns(move?: (MoveGuidance & { rationale?: string | null }) | null) {
  return {
    rationale: cleanOptional(move?.whyItMatters ?? move?.rationale, 280),
    doneWhen: move?.doneWhen,
    isPrimary: move?.isPrimary,
    estimatedMinutes: move?.estimatedMinutes,
    assistMode: move?.assistMode,
    assistStarterPrompt: move?.assistStarterPrompt,
  };
}

export class ChartService {
  async getChartForAnchor(userId: string, anchorId: string): Promise<ChartForAnchor> {
    const anchor = await loadOwnedAnchor(prisma, userId, anchorId);
    const courses = await prisma.course.findMany({
      where: {
        userId,
        deletedAt: null,
        status: { in: [CourseStatus.ACTIVE, CourseStatus.COMPLETED, CourseStatus.ARCHIVED] },
        OR: [
          { anchorId },
          // Pre-2.0 Courses reached their Anchor only through a DESTINATION link.
          {
            anchorId: null,
            anchorLinks: { some: { anchorId, role: CourseAnchorRole.DESTINATION } },
          },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, status: true, completedAt: true, archivedAt: true, updatedAt: true },
    });
    const live =
      courses.find(course => course.status === CourseStatus.ACTIVE) ??
      courses
        .filter(course => course.status === CourseStatus.COMPLETED)
        .sort(
          (left, right) => (right.completedAt?.getTime() ?? 0) - (left.completedAt?.getTime() ?? 0)
        )[0] ??
      null;

    let chart: CourseDetail | null = null;
    let stats: ChartForAnchor['stats'] = null;
    if (live) {
      chart = projection(await findCourse(prisma, userId, live.id));
      const [completedMoveCount, practiceCount] = await Promise.all([
        prisma.move.count({ where: { courseId: live.id, status: 'COMPLETED' } }),
        prisma.practiceSession.count({
          where: { userId, anchorId, completedAt: { gte: new Date(chart.plottedAt) } },
        }),
      ]);
      stats = { completedMoveCount, practiceCount };
    }
    const historyIds = courses.filter(course => course.id !== live?.id).map(course => course.id);
    const history = historyIds.length
      ? await Promise.all(
          historyIds.slice(0, 10).map(async id => toSummary(await findCourse(prisma, userId, id)))
        )
      : [];
    return {
      anchor: {
        id: anchor.id,
        intentionText: anchor.intentionText,
        category: anchor.category,
        enhancedImageUrl: anchor.enhancedImageUrl,
        released: Boolean(anchor.releasedAt || anchor.isArchived),
      },
      chart,
      history,
      stats,
    };
  }

  /**
   * Saves a reviewed route as the Anchor's live Chart in one transaction:
   * Course (ACTIVE) + waypoints + DESTINATION link + optional One Move.
   * Replaying the same idempotency key returns the original Chart.
   */
  async createChart(
    userId: string,
    input: {
      anchorId: string;
      idempotencyKey: string;
      destinationText: string;
      startingContext?: string | null;
      actualStartingPoint?: string | null;
      routeScope?: 'DESTINATION' | 'NEXT_STRETCH';
      proposalId?: string | null;
      complexity?: string | null;
      waypoints: RouteWaypointInput[];
      oneMove?:
        | (MoveGuidance & { title: string; rationale?: string | null; cue?: string | null })
        | null;
    }
  ): Promise<CourseDetail> {
    const destinationText = cleanTitle(input.destinationText, 140);
    if (!destinationText) throw new AppError('A destination is required', 422, 'VALIDATION_ERROR');
    validateRoute(input.waypoints, 1);

    const existing = await prisma.course.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      select: { id: true, userId: true },
    });
    if (existing) {
      if (existing.userId !== userId) {
        throw new AppError('Idempotency key has already been used', 409, 'IDEMPOTENCY_CONFLICT');
      }
      return projection(await findCourse(prisma, userId, existing.id));
    }

    try {
      return await runSerializable(async tx => {
        const anchor = await loadOwnedAnchor(tx, userId, input.anchorId);
        if (anchor.releasedAt || anchor.isArchived) {
          throw new AppError('This Anchor has been released', 409, 'ANCHOR_UNAVAILABLE');
        }
        const active = await tx.course.findFirst({
          where: { userId, anchorId: anchor.id, status: CourseStatus.ACTIVE, deletedAt: null },
          select: { id: true },
        });
        if (active) {
          throw new AppError('This Anchor already has a Chart', 409, 'ACTIVE_COURSE_EXISTS', {
            courseId: active.id,
          });
        }
        const vision = await tx.vision.findFirst({
          where: { anchorId: anchor.id, userId, status: 'ACTIVE' },
          select: { id: true },
          orderBy: { updatedAt: 'desc' },
        });

        const courseId = randomUUID();
        await tx.course.create({
          data: {
            id: courseId,
            userId,
            anchorId: anchor.id,
            visionId: vision?.id ?? null,
            destinationText,
            startingContext: cleanOptional(input.startingContext, 500),
            actualStartingPoint: cleanOptional(input.actualStartingPoint, 500),
            routeScope: input.routeScope ?? 'DESTINATION',
            complexity: cleanOptional(input.complexity, 16),
            idempotencyKey: input.idempotencyKey,
            createdFromProposalId: input.proposalId ?? null,
            schemaVersion: 1,
          },
        });

        const waypointIds: string[] = [];
        for (const [index, waypoint] of input.waypoints.entries()) {
          const id = randomUUID();
          waypointIds.push(id);
          await tx.waypoint.create({
            data: {
              id,
              userId,
              courseId,
              position: (index + 1) * 100,
              title: cleanTitle(waypoint.title, 60),
              description: cleanOptional(waypoint.rationale, 400),
              ...waypointMetricCreateData(metricInput(waypoint)),
            },
          });
          const firstMoveTitle =
            index === 0 ? cleanTitle(input.oneMove?.title ?? '', 120).toLowerCase() : '';
          let movePosition = index === 0 && firstMoveTitle ? 200 : 100;
          const seenTitles = new Set<string>(firstMoveTitle ? [firstMoveTitle] : []);
          for (const move of waypoint.suggestedMoves ?? []) {
            if (index === 0 && firstMoveTitle && move.isPrimary) continue;
            const title = cleanTitle(move.title, 120);
            if (!title || seenTitles.has(title.toLowerCase())) continue;
            seenTitles.add(title.toLowerCase());
            await tx.move.create({
              data: {
                userId,
                courseId,
                waypointId: id,
                title,
                ...moveColumns(move),
                source: 'AI',
                status: move.isPrimary ? 'ACTIVE' : 'SUGGESTED',
                position: movePosition,
                planCue: plannerCue(move.cue),
              },
            });
            movePosition += 100;
          }
        }

        let oneMoveId: string | null = null;
        const oneMoveTitle = input.oneMove ? cleanTitle(input.oneMove.title, 120) : '';
        if (oneMoveTitle) {
          oneMoveId = randomUUID();
          await tx.move.create({
            data: {
              id: oneMoveId,
              userId,
              courseId,
              waypointId: waypointIds[0],
              title: oneMoveTitle,
              ...moveColumns(input.oneMove),
              source: input.proposalId ? 'AI' : 'USER',
              status: 'ACTIVE',
              position: 100,
              planCue: plannerCue(input.oneMove?.cue),
            },
          });
        }

        await tx.course.update({
          where: { id: courseId },
          data: {
            status: CourseStatus.ACTIVE,
            currentWaypointId: waypointIds[0],
            currentMoveId: oneMoveId,
          },
        });
        await tx.courseAnchorLink.create({
          data: {
            userId,
            courseId,
            anchorId: anchor.id,
            role: CourseAnchorRole.DESTINATION,
            anchorSnapshot: buildAnchorSnapshot(anchor, false) as unknown as Prisma.InputJsonValue,
          },
        });
        await courseEventService.append(tx, {
          userId,
          courseId,
          eventType: CourseEventType.COURSE_CREATED,
          sourceEntityType: 'Course',
          sourceEntityId: courseId,
          snapshot: { waypointCount: waypointIds.length },
          idempotencyKey: eventKey('chart-created', input.idempotencyKey),
        });
        for (const [index, id] of waypointIds.entries()) {
          await courseEventService.append(tx, {
            userId,
            courseId,
            waypointId: id,
            eventType: CourseEventType.WAYPOINT_ADDED,
            sourceEntityType: 'Waypoint',
            sourceEntityId: id,
            snapshot: { waypointTitle: cleanTitle(input.waypoints[index].title, 60) },
            idempotencyKey: eventKey(`chart-waypoint:${id}`, input.idempotencyKey),
          });
        }
        if (input.proposalId) {
          await tx.aIPlanProposal.updateMany({
            where: { id: input.proposalId, userId, status: 'PENDING' },
            data: { status: 'ACCEPTED', acceptedAt: new Date(), courseId },
          });
        }
        const saved = projection(await findCourse(tx, userId, courseId));
        logger.info('chart_saved_waypoint_counts', {
          courseId,
          reviewedCount: input.waypoints.length,
          savedCount: saved.waypoints.length,
          responseCount: saved.waypointCount,
        });
        return saved;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        // Either the idempotency key raced (replay) or another request created
        // the Anchor's Chart first. Both resolve to the persisted Chart.
        const replay = await prisma.course.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
          select: { id: true, userId: true },
        });
        if (replay?.userId === userId)
          return projection(await findCourse(prisma, userId, replay.id));
        throw new AppError('This Anchor already has a Chart', 409, 'ACTIVE_COURSE_EXISTS');
      }
      throw error;
    }
  }

  // ─── Moves ────────────────────────────────────────────────────────────────

  async addMove(
    userId: string,
    courseId: string,
    input: {
      waypointId: string;
      title: string;
      rationale?: string | null;
      source?: 'AI' | 'USER';
      /** SUGGESTED keeps an AI idea out of the user's commitments until accepted. */
      status?: 'SUGGESTED' | 'ACTIVE';
      makeCurrent?: boolean;
      idempotencyKey: string;
      /** Optional plan (cue, local date, local time, reminder). Validated before any write. */
      plan?: MovePlanInput | null;
    }
  ): Promise<CourseDetail> {
    const title = cleanTitle(input.title, 120);
    if (!title) throw new AppError('A Move needs a title', 422, 'VALIDATION_ERROR');
    const planColumns =
      input.plan === undefined ? null : resolvePlanWrite(input.plan, EMPTY_PLAN_COLUMNS);
    return runSerializable(async tx => {
      const replay = await tx.move.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (replay) {
        if (replay.userId !== userId) {
          throw new AppError('Idempotency key has already been used', 409, 'IDEMPOTENCY_CONFLICT');
        }
        return projection(await findCourse(tx, userId, courseId));
      }
      const row = await findCourse(tx, userId, courseId);
      assertCourseActive(row);
      const waypoint = assertWaypointBelongs(row, input.waypointId);
      if (isTerminal(waypoint)) {
        throw new AppError(
          'This waypoint is already behind you',
          409,
          'WAYPOINT_TRANSITION_INVALID'
        );
      }
      const status = input.status ?? 'ACTIVE';
      const moveId = randomUUID();
      await tx.move.create({
        data: {
          id: moveId,
          userId,
          courseId,
          waypointId: waypoint.id,
          title,
          rationale: cleanOptional(input.rationale, 280),
          source: input.source ?? 'USER',
          status,
          position: await nextMovePosition(tx, waypoint.id),
          idempotencyKey: input.idempotencyKey,
          ...(planColumns ?? {}),
        },
      });
      const becomesCurrent =
        status === 'ACTIVE' &&
        waypoint.id === row.currentWaypointId &&
        (input.makeCurrent || !row.currentMoveId);
      await tx.course.update({
        where: { id: courseId },
        data: { version: { increment: 1 }, ...(becomesCurrent ? { currentMoveId: moveId } : {}) },
      });
      return projection(await findCourse(tx, userId, courseId));
    });
  }

  /** Atomically apply the server-stored proposal. The message id is its durable batch identity. */
  async applyAskProposal(
    userId: string,
    courseId: string,
    messageId: string
  ): Promise<{ chart: CourseDetail; added: number; batchId: string }> {
    return runSerializable(async tx => {
      const message = await tx.chartMessage.findFirst({
        where: { id: messageId, userId, role: 'ASSISTANT', conversation: { userId, courseId } },
        select: { id: true, structured: true },
      });
      const structured = message?.structured as {
        action?: {
          type: string;
          status: string;
          waypointId: string | null;
          moves: Array<
            { title: string; rationale?: string | null; detail?: string | null } & StoredPlan
          >;
        };
      } | null;
      const action = structured?.action;
      if (!message || !action) throw new AppError('Proposal not found', 404, 'PROPOSAL_NOT_FOUND');
      if (action.type === 'PLAN_MOVES') {
        return this.applyPlanMoves(
          tx,
          userId,
          courseId,
          message.id,
          structured as { action: PlanMovesAction }
        );
      }
      if (action.type !== 'ADD_MOVES' || !action.waypointId)
        throw new AppError('Proposal unavailable', 409, 'PROPOSAL_UNAVAILABLE');
      if (action.status === 'DISMISSED')
        throw new AppError('Proposal was already dismissed', 409, 'SYNC_CONFLICT');
      const row = await findCourse(tx, userId, courseId);
      if (action.status === 'APPLIED')
        return { chart: projection(row), added: action.moves.length, batchId: message.id };
      assertCourseActive(row);
      const waypoint = assertWaypointBelongs(row, action.waypointId);
      if (isTerminal(waypoint) || waypoint.id !== row.currentWaypointId)
        throw new AppError('That waypoint is already behind you', 409, 'PROPOSAL_STALE');
      if (
        !Array.isArray(action.moves) ||
        action.moves.length < 1 ||
        action.moves.length > 5 ||
        action.moves.some(move => !cleanTitle(move.title, 120))
      )
        throw new AppError('Nothing to apply', 409, 'PROPOSAL_UNAVAILABLE');
      const existing = row.moves.filter(
        move => move.waypointId === waypoint.id && move.status === 'ACTIVE'
      );
      // Older single-move proposals retain their original append and current-move behavior.
      const legacySingle = action.moves.length === 1 && action.moves[0].detail === undefined;
      const start = legacySingle
        ? await nextMovePosition(tx, waypoint.id)
        : Math.min(0, ...existing.map(move => move.position)) - action.moves.length * 100;
      const ids = action.moves.map(() => randomUUID());
      for (const [index, move] of action.moves.entries()) {
        await tx.move.create({
          data: {
            id: ids[index],
            userId,
            courseId,
            waypointId: waypoint.id,
            title: cleanTitle(move.title, 120),
            rationale: cleanOptional(move.detail ?? move.rationale, 280),
            source: 'AI',
            status: 'ACTIVE',
            position: start + index * 100,
            batchId: message.id,
            idempotencyKey: `ask-move:${message.id}:${index}`,
            // The reminder is device-local and the person turns it on: Ask never sets planRemind.
            ...storedPlanColumns(move),
            planRemind: false,
          },
        });
      }
      await tx.course.update({
        where: { id: courseId },
        data: {
          ...(!legacySingle || !row.currentMoveId ? { currentMoveId: ids[0] } : {}),
          version: { increment: 1 },
        },
      });
      await tx.chartMessage.update({
        where: { id: message.id },
        data: {
          structured: {
            ...structured,
            action: { ...action, status: 'APPLIED' },
          } as unknown as Prisma.InputJsonValue,
        },
      });
      return {
        chart: projection(await findCourse(tx, userId, courseId)),
        added: ids.length,
        batchId: message.id,
      };
    });
  }

  /**
   * PLAN_MOVES: writes the proposed plans onto existing moves in the caller's serializable transaction. Every move
   * must still be ACTIVE on the current waypoint, otherwise the whole proposal is stale. Each move's previous plan
   * is stored on the message so undo restores it exactly. A move keeps its reminder setting unless the new plan
   * has no time.
   */
  private async applyPlanMoves(
    tx: Tx,
    userId: string,
    courseId: string,
    messageId: string,
    structured: { action: PlanMovesAction }
  ): Promise<{ chart: CourseDetail; added: number; batchId: string }> {
    const action = structured.action;
    if (action.status === 'DISMISSED')
      throw new AppError('Proposal was already dismissed', 409, 'SYNC_CONFLICT');
    const row = await findCourse(tx, userId, courseId);
    if (action.status === 'APPLIED')
      return { chart: projection(row), added: 0, batchId: messageId };
    assertCourseActive(row);
    const plans = Array.isArray(action.plans) ? action.plans.slice(0, 3) : [];
    if (!plans.length) throw new AppError('Nothing to apply', 409, 'PROPOSAL_UNAVAILABLE');
    const previous: NonNullable<PlanMovesAction['previous']> = [];
    const writes: Array<{
      id: string;
      data: ReturnType<typeof storedPlanColumns> & { planRemind: boolean };
    }> = [];
    for (const plan of plans) {
      const move = row.moves.find(item => item.id === plan.moveId);
      if (!move || move.status !== 'ACTIVE' || move.waypointId !== row.currentWaypointId)
        throw new AppError('That move has changed since this was suggested', 409, 'PROPOSAL_STALE');
      previous.push({
        moveId: move.id,
        planCue: move.planCue,
        planDate: move.planDate,
        planTime: move.planTime,
        planRemind: move.planRemind,
      });
      const columns = storedPlanColumns(plan);
      writes.push({
        id: move.id,
        data: { ...columns, planRemind: columns.planTime ? move.planRemind : false },
      });
    }
    for (const write of writes) await tx.move.update({ where: { id: write.id }, data: write.data });
    await tx.course.update({ where: { id: courseId }, data: { version: { increment: 1 } } });
    await tx.chartMessage.update({
      where: { id: messageId },
      data: {
        structured: {
          ...structured,
          action: { ...action, status: 'APPLIED', previous },
        } as unknown as Prisma.InputJsonValue,
      },
    });
    return {
      chart: projection(await findCourse(tx, userId, courseId)),
      added: 0,
      batchId: messageId,
    };
  }

  /** Remove only incomplete moves from an owned proposal batch; a PLAN_MOVES undo restores the plans it replaced. */
  async undoAskProposal(userId: string, courseId: string, batchId: string): Promise<CourseDetail> {
    return runSerializable(async tx => {
      const message = await tx.chartMessage.findFirst({
        where: { id: batchId, userId, role: 'ASSISTANT', conversation: { userId, courseId } },
        select: { structured: true },
      });
      const action = (message?.structured as { action?: { type: string; status: string } } | null)
        ?.action;
      if (message && action?.type === 'PLAN_MOVES' && action.status === 'APPLIED') {
        const structured = message.structured as unknown as { action: PlanMovesAction };
        const row = await findCourse(tx, userId, courseId);
        assertCourseActive(row);
        for (const before of structured.action.previous ?? []) {
          const move = row.moves.find(item => item.id === before.moveId);
          if (!move) continue;
          await tx.move.update({
            where: { id: move.id },
            data: {
              planCue: before.planCue,
              planDate: before.planDate,
              planTime: before.planTime,
              planRemind: before.planRemind,
            },
          });
        }
        // Status stays APPLIED, as an ADD_MOVES undo does; restoring `previous` again is a no-op.
        await tx.course.update({ where: { id: courseId }, data: { version: { increment: 1 } } });
        return projection(await findCourse(tx, userId, courseId));
      }
      if (!message || action?.type !== 'ADD_MOVES' || action.status !== 'APPLIED')
        throw new AppError('Proposal not found', 404, 'PROPOSAL_NOT_FOUND');
      const row = await findCourse(tx, userId, courseId);
      assertCourseActive(row);
      const removed = row.moves.filter(
        move => move.batchId === batchId && move.status !== 'COMPLETED'
      );
      if (!removed.length) return projection(row);
      const removedIds = new Set(removed.map(move => move.id));
      const next = removedIds.has(row.currentMoveId ?? '')
        ? selectNextActiveMove(
            row.moves.filter(move => !removedIds.has(move.id)),
            row.currentWaypointId
          )
        : undefined;
      if (next !== undefined)
        await tx.course.update({
          where: { id: courseId },
          data: { currentMoveId: next?.id ?? null, version: { increment: 1 } },
        });
      else await tx.course.update({ where: { id: courseId }, data: { version: { increment: 1 } } });
      await tx.move.deleteMany({
        where: { userId, courseId, batchId, status: { not: 'COMPLETED' } },
      });
      return projection(await findCourse(tx, userId, courseId));
    });
  }

  /** Persists AI suggestions for a waypoint, replacing earlier unaccepted ones. */
  async replaceSuggestedMoves(
    userId: string,
    courseId: string,
    waypointId: string,
    moves: Array<{ title: string; rationale: string | null }>
  ): Promise<CourseDetail> {
    return runSerializable(async tx => {
      const row = await findCourse(tx, userId, courseId);
      assertCourseActive(row);
      const waypoint = assertWaypointBelongs(row, waypointId);
      if (isTerminal(waypoint)) {
        throw new AppError(
          'This waypoint is already behind you',
          409,
          'WAYPOINT_TRANSITION_INVALID'
        );
      }
      const now = new Date();
      await tx.move.updateMany({
        where: { courseId, waypointId, status: 'SUGGESTED' },
        data: { status: 'DISMISSED', dismissedAt: now },
      });
      let position = await nextMovePosition(tx, waypointId);
      for (const move of moves) {
        await tx.move.create({
          data: {
            userId,
            courseId,
            waypointId,
            title: cleanTitle(move.title, 120),
            rationale: cleanOptional(move.rationale, 280),
            source: 'AI',
            status: 'SUGGESTED',
            position,
          },
        });
        position += 100;
      }
      await tx.course.update({ where: { id: courseId }, data: { version: { increment: 1 } } });
      return projection(await findCourse(tx, userId, courseId));
    });
  }

  async updateMove(
    userId: string,
    courseId: string,
    moveId: string,
    input: {
      title?: string;
      rationale?: string | null;
      accept?: boolean;
      makeCurrent?: boolean;
      /** `null` clears the plan; omitted fields inside it keep their current value. */
      plan?: MovePlanInput | null;
    }
  ): Promise<CourseDetail> {
    return runSerializable(async tx => {
      const row = await findCourse(tx, userId, courseId);
      assertCourseActive(row);
      const move = row.moves.find(item => item.id === moveId);
      if (!move) throw new AppError('Move not found', 404, 'MOVE_NOT_FOUND');
      if (input.plan !== undefined && move.status !== 'SUGGESTED' && move.status !== 'ACTIVE') {
        throw new AppError('Only open Moves can be planned', 409, 'MOVE_NOT_PLANNABLE');
      }
      const planColumns =
        input.plan === undefined
          ? null
          : resolvePlanWrite(input.plan, {
              planCue: move.planCue,
              planDate: move.planDate,
              planTime: move.planTime,
              planRemind: move.planRemind,
            });
      // A plan-only write never moves the One Move, its position or its status.
      const planOnly =
        planColumns !== null &&
        input.title === undefined &&
        input.rationale === undefined &&
        !input.accept &&
        !input.makeCurrent;
      if (move.status === 'COMPLETED' || move.status === 'DISMISSED') {
        throw new AppError('This Move can no longer be changed', 409, 'MOVE_TRANSITION_INVALID');
      }
      const title = input.title !== undefined ? cleanTitle(input.title, 120) : undefined;
      if (title === '') throw new AppError('A Move needs a title', 422, 'VALIDATION_ERROR');
      const status = input.accept ? 'ACTIVE' : move.status;
      await tx.move.update({
        where: { id: moveId },
        data: {
          ...(title !== undefined ? { title } : {}),
          ...(input.rationale !== undefined
            ? { rationale: cleanOptional(input.rationale, 280) }
            : {}),
          ...(planColumns ?? {}),
          status,
        },
      });
      const onCurrentWaypoint = move.waypointId === row.currentWaypointId;
      const becomesCurrent =
        !planOnly &&
        status === 'ACTIVE' &&
        onCurrentWaypoint &&
        (input.makeCurrent || !row.currentMoveId);
      await tx.course.update({
        where: { id: courseId },
        data: { version: { increment: 1 }, ...(becomesCurrent ? { currentMoveId: moveId } : {}) },
      });
      return projection(await findCourse(tx, userId, courseId));
    });
  }

  async dismissMove(userId: string, courseId: string, moveId: string): Promise<CourseDetail> {
    return runSerializable(async tx => {
      const row = await findCourse(tx, userId, courseId);
      assertCourseActive(row);
      const move = row.moves.find(item => item.id === moveId);
      if (!move) throw new AppError('Move not found', 404, 'MOVE_NOT_FOUND');
      if (move.status === 'COMPLETED') {
        throw new AppError(
          'Completed Moves are part of your history',
          409,
          'MOVE_TRANSITION_INVALID'
        );
      }
      if (move.status !== 'DISMISSED') {
        await tx.move.update({
          where: { id: moveId },
          data: { status: 'DISMISSED', dismissedAt: new Date() },
        });
      }
      const replacement =
        row.currentMoveId === moveId
          ? selectNextActiveMove(row.moves, row.currentWaypointId, moveId)
          : undefined;
      await tx.course.update({
        where: { id: courseId },
        data: {
          version: { increment: 1 },
          ...(replacement !== undefined ? { currentMoveId: replacement?.id ?? null } : {}),
        },
      });
      return projection(await findCourse(tx, userId, courseId));
    });
  }

  /**
   * Completes a Move. Idempotent: completing an already-completed Move returns
   * the current Chart without new events, so double taps cannot duplicate
   * Progress evidence. Never completes the waypoint.
   */
  async completeMove(
    userId: string,
    courseId: string,
    moveId: string
  ): Promise<MoveCompletionResult> {
    return runSerializable(async tx => {
      const row = await findCourse(tx, userId, courseId);
      const move = row.moves.find(item => item.id === moveId);
      if (!move) throw new AppError('Move not found', 404, 'MOVE_NOT_FOUND');
      if (move.status === 'COMPLETED') {
        return {
          chart: projection(row),
          completedMoveId: moveId,
          nextMoveId: row.currentMoveId,
          replayed: true,
        };
      }
      assertCourseActive(row);
      if (move.status === 'DISMISSED') {
        throw new AppError('This Move was removed', 409, 'MOVE_TRANSITION_INVALID');
      }
      const now = new Date();
      await tx.move.update({
        where: { id: moveId },
        data: { status: 'COMPLETED', completedAt: now },
      });
      const wasCurrent = row.currentMoveId === moveId;
      const nextMove = wasCurrent
        ? selectNextActiveMove(row.moves, row.currentWaypointId, moveId)
        : null;
      await tx.course.update({
        where: { id: courseId },
        data: {
          version: { increment: 1 },
          ...(wasCurrent ? { currentMoveId: nextMove?.id ?? null } : {}),
        },
      });
      const event = await courseEventService.append(tx, {
        userId,
        courseId,
        waypointId: move.waypointId,
        eventType: CourseEventType.MOVE_COMPLETED,
        sourceEntityType: 'Move',
        sourceEntityId: moveId,
        snapshot: { moveTitle: move.title.slice(0, 120) },
        occurredAt: now,
        idempotencyKey: eventKey('move-completed', moveId),
      });
      await appendChartLedgerEvent(tx, {
        userId,
        anchorId: row.anchorId,
        eventType: 'ONE_MOVE_COMPLETED',
        significance: 'LOW',
        courseEventId: event.id,
        courseId,
        occurredAt: now,
        metadata: {
          courseId,
          moveId,
          moveTitle: move.title.slice(0, 120),
          waypointId: move.waypointId,
        },
      });
      return {
        chart: projection(await findCourse(tx, userId, courseId)),
        completedMoveId: moveId,
        nextMoveId: wasCurrent ? (nextMove?.id ?? null) : row.currentMoveId,
        replayed: false,
      };
    });
  }

  // ─── Waypoints ─────────────────────────────────────────────────────────────

  async updateWaypointProgress(
    userId: string,
    courseId: string,
    waypointId: string,
    input: {
      expectedCourseVersion: number;
      metricCurrent?: number | null;
      requirementId?: string;
      completed?: boolean;
    }
  ): Promise<CourseDetail> {
    if (
      input.metricCurrent !== undefined &&
      input.metricCurrent !== null &&
      !(Number.isFinite(input.metricCurrent) && Math.abs(input.metricCurrent) <= 1e12)
    ) {
      throw new AppError('Progress must be a finite number', 422, 'VALIDATION_ERROR');
    }
    return runSerializable(async tx => {
      const row = await findCourse(tx, userId, courseId);
      assertExpectedVersion(row, input.expectedCourseVersion);
      assertCourseActive(row);
      const waypoint = assertWaypointBelongs(row, waypointId);
      if (isTerminal(waypoint)) {
        throw new AppError(
          'This waypoint is already behind you',
          409,
          'WAYPOINT_TRANSITION_INVALID'
        );
      }
      if (input.requirementId !== undefined) {
        const requirements = Array.isArray(waypoint.requirements)
          ? (waypoint.requirements as unknown as Array<{
              id: string;
              title: string;
              completed: boolean;
            }>)
          : [];
        if (
          waypoint.progressMode !== 'checklist' ||
          !requirements.some(r => r.id === input.requirementId) ||
          input.completed === undefined
        )
          throw new AppError('Checklist item not found', 422, 'VALIDATION_ERROR');
        await tx.waypoint.update({
          where: { id: waypointId },
          data: {
            requirements: requirements.map(r =>
              r.id === input.requirementId ? { ...r, completed: input.completed! } : r
            ),
          },
        });
        await tx.course.update({ where: { id: courseId }, data: { version: { increment: 1 } } });
        return projection(await findCourse(tx, userId, courseId));
      }
      if (input.metricCurrent === undefined)
        throw new AppError('Progress value required', 422, 'VALIDATION_ERROR');
      if (waypoint.metricTarget === null) {
        throw new AppError('This waypoint has no measure', 422, 'VALIDATION_ERROR');
      }
      await tx.waypoint.update({
        where: { id: waypointId },
        data: { metricCurrent: input.metricCurrent },
      });
      await tx.course.update({ where: { id: courseId }, data: { version: { increment: 1 } } });
      return projection(await findCourse(tx, userId, courseId));
    });
  }

  /**
   * Replaces the route AHEAD of the user. Reached waypoints are history and
   * are never touched. Removing the current waypoint, or a waypoint with
   * completed Moves, rewrites history the user has lived through, so it
   * requires explicit confirmation.
   */
  async applyRoute(
    userId: string,
    courseId: string,
    input: {
      expectedCourseVersion: number;
      idempotencyKey: string;
      destinationText?: string | null;
      waypoints: RouteWaypointInput[];
      proposalId?: string | null;
      adjustmentReason?: string | null;
      confirmRewrite?: boolean;
      routeScope?: 'DESTINATION' | 'NEXT_STRETCH';
      oneMove?: (MoveGuidance & { title: string; rationale?: string | null }) | null;
    }
  ): Promise<CourseDetail> {
    const adjustedKey = eventKey('route-adjusted', input.idempotencyKey);
    return runSerializable(async tx => {
      const replay = await tx.courseEvent.findUnique({ where: { idempotencyKey: adjustedKey } });
      if (replay) {
        if (replay.userId !== userId || replay.courseId !== courseId) {
          throw new AppError('Idempotency key has already been used', 409, 'IDEMPOTENCY_CONFLICT');
        }
        return projection(await findCourse(tx, userId, courseId));
      }
      const row = await findCourse(tx, userId, courseId);
      assertExpectedVersion(row, input.expectedCourseVersion);
      const extendingStretch =
        !row.deletedAt && row.status === 'COMPLETED' && row.routeScope === 'NEXT_STRETCH';
      if (!extendingStretch) {
        assertCourseWritable(row);
        assertCourseActive(row);
      }
      ensureNoCorruption(row);
      if (input.proposalId) {
        const proposal = await tx.aIPlanProposal.findFirst({
          where: { id: input.proposalId, userId, courseId, status: 'PENDING' },
        });
        if (!proposal || proposal.expiresAt <= new Date())
          throw new AppError('Proposal is unavailable', 409, 'PROPOSAL_UNAVAILABLE');
        if (proposal.baseCourseVersion !== row.version)
          throw new AppError('Route changed since review', 409, 'COURSE_VERSION_CONFLICT');
      }

      const reached = row.waypoints.filter(waypoint => waypoint.reachedAt);
      const ahead = row.waypoints.filter(waypoint => !isTerminal(waypoint));
      validateRoute(input.waypoints, 1);
      if (
        !extendingStretch &&
        reached.filter(w => w.position >= (row.routeStartPosition ?? 0)).length +
          input.waypoints.length >
          MAX_COURSE_WAYPOINTS
      ) {
        throw new AppError(
          `A route may contain at most ${MAX_COURSE_WAYPOINTS} waypoints`,
          400,
          'VALIDATION_ERROR'
        );
      }
      const keptIds = new Set(
        input.waypoints.map(waypoint => waypoint.id).filter(Boolean) as string[]
      );
      for (const id of keptIds) {
        const existing = row.waypoints.find(waypoint => waypoint.id === id);
        if (!existing) throw new AppError('Waypoint not found', 404, 'WAYPOINT_NOT_FOUND');
        const candidate = input.waypoints.find(w => w.id === id)!;
        const recorded = existing.metricCurrent !== null && existing.metricCurrent !== undefined;
        const checked =
          Array.isArray(existing.requirements) &&
          existing.requirements.some(
            r => typeof r === 'object' && r && 'completed' in r && r.completed === true
          );
        if (
          (recorded &&
            ((candidate.metricTarget !== undefined &&
              candidate.metricTarget !== existing.metricTarget) ||
              (candidate.metricBaseline !== undefined &&
                candidate.metricBaseline !== existing.metricBaseline) ||
              (candidate.metricLabel !== undefined &&
                candidate.metricLabel !== existing.metricLabel) ||
              (candidate.progressMode !== undefined &&
                candidate.progressMode !== existing.progressMode))) ||
          (checked &&
            candidate.requirements !== undefined &&
            JSON.stringify(candidate.requirements) !== JSON.stringify(existing.requirements))
        ) {
          throw new AppError(
            'Recorded progress must stay attached to its original measure. Replace this waypoint to keep it in history.',
            409,
            'ROUTE_PROGRESS_CONFLICT'
          );
        }
        if (isTerminal(existing)) {
          throw new AppError(
            'Reached waypoints are part of your history',
            409,
            'WAYPOINT_TRANSITION_INVALID'
          );
        }
      }
      const removed = ahead.filter(waypoint => !keptIds.has(waypoint.id));
      const removesCurrent = removed.some(waypoint => waypoint.id === row.currentWaypointId);
      const removesWorkedWaypoint = removed.some(
        waypoint =>
          (waypoint.metricCurrent !== null && waypoint.metricCurrent !== undefined) ||
          (Array.isArray(waypoint.requirements) &&
            waypoint.requirements.some(
              r => typeof r === 'object' && r && 'completed' in r && r.completed === true
            )) ||
          row.moves.some(move => move.waypointId === waypoint.id && move.status === 'COMPLETED')
      );
      if ((removesCurrent || removesWorkedWaypoint) && !input.confirmRewrite) {
        const hasProgress = (waypoint: (typeof removed)[number]) =>
          waypoint.id === row.currentWaypointId ||
          (waypoint.metricCurrent !== null && waypoint.metricCurrent !== undefined) ||
          (Array.isArray(waypoint.requirements) &&
            waypoint.requirements.some(
              r => typeof r === 'object' && r && 'completed' in r && r.completed === true
            )) ||
          row.moves.some(move => move.waypointId === waypoint.id && move.status === 'COMPLETED');
        throw new AppError(
          'This change removes a waypoint you have already worked on',
          409,
          'ROUTE_REWRITE_CONFIRMATION_REQUIRED',
          {
            removesCurrent,
            removesWorkedWaypoint,
            affectedTitles: removed.filter(hasProgress).map(waypoint => waypoint.title),
          }
        );
      }

      const now = new Date();
      for (const waypoint of removed) {
        await tx.waypoint.update({ where: { id: waypoint.id }, data: { cancelledAt: now } });
        await tx.move.updateMany({
          where: { waypointId: waypoint.id, status: { in: ['SUGGESTED', 'ACTIVE'] } },
          data: { status: 'DISMISSED', dismissedAt: now },
        });
        await courseEventService.append(tx, {
          userId,
          courseId,
          waypointId: waypoint.id,
          eventType: CourseEventType.WAYPOINT_CANCELLED,
          sourceEntityType: 'Waypoint',
          sourceEntityId: waypoint.id,
          snapshot: { waypointTitle: waypoint.title },
          occurredAt: now,
          idempotencyKey: eventKey(`route-cancel:${waypoint.id}`, input.idempotencyKey),
        });
      }

      // Two-phase positions keep (courseId, position) unique while reordering.
      const terminalMax = Math.max(
        0,
        ...row.waypoints
          .filter(waypoint => isTerminal(waypoint))
          .map(waypoint => waypoint.position),
        ...removed.map(waypoint => waypoint.position)
      );
      const orderedIds: string[] = [];
      for (const [index, waypoint] of input.waypoints.entries()) {
        if (waypoint.id) {
          await tx.waypoint.update({
            where: { id: waypoint.id },
            data: {
              position: -(index + 1),
              title: cleanTitle(waypoint.title, 60),
              description: cleanOptional(waypoint.rationale, 400),
              ...waypointMetricData(metricInput(waypoint)),
            },
          });
          const generatedMoves = waypoint.suggestedMoves ?? [];
          if (generatedMoves.length > 0) {
            await tx.move.updateMany({
              where: { waypointId: waypoint.id, status: 'SUGGESTED' },
              data: { status: 'DISMISSED', dismissedAt: now },
            });
            let movePosition = await nextMovePosition(tx, waypoint.id);
            const seenTitles = new Set<string>(
              row.moves
                .filter(
                  move =>
                    move.waypointId === waypoint.id &&
                    (move.status === 'ACTIVE' || move.status === 'COMPLETED')
                )
                .map(move => move.title.toLowerCase())
            );
            const retainedPrimary = row.moves.find(
              item =>
                item.waypointId === waypoint.id &&
                item.isPrimary &&
                (item.status === 'ACTIVE' || item.status === 'COMPLETED')
            );
            for (const move of generatedMoves) {
              const title = cleanTitle(move.title, 120);
              if (!title || seenTitles.has(title.toLowerCase())) continue;
              // Keep work already committed on a retained waypoint. Never create two required moves.
              const primary = move.isPrimary && !retainedPrimary;
              seenTitles.add(title.toLowerCase());
              await tx.move.create({
                data: {
                  userId,
                  courseId,
                  waypointId: waypoint.id,
                  title,
                  ...moveColumns(move),
                  isPrimary: primary,
                  source: 'AI',
                  status: primary ? 'ACTIVE' : 'SUGGESTED',
                  position: movePosition,
                  planCue: plannerCue(move.cue),
                },
              });
              movePosition += 100;
            }
          }
          orderedIds.push(waypoint.id);
        } else {
          const id = randomUUID();
          await tx.waypoint.create({
            data: {
              id,
              userId,
              courseId,
              position: -(index + 1),
              title: cleanTitle(waypoint.title, 60),
              description: cleanOptional(waypoint.rationale, 400),
              ...waypointMetricCreateData(metricInput(waypoint)),
            },
          });
          orderedIds.push(id);
          let movePosition = 100;
          const seenTitles = new Set<string>();
          for (const move of waypoint.suggestedMoves ?? []) {
            const title = cleanTitle(move.title, 120);
            if (!title || seenTitles.has(title.toLowerCase())) continue;
            seenTitles.add(title.toLowerCase());
            await tx.move.create({
              data: {
                userId,
                courseId,
                waypointId: id,
                title,
                ...moveColumns(move),
                source: 'AI',
                status: move.isPrimary ? 'ACTIVE' : 'SUGGESTED',
                position: movePosition,
                planCue: plannerCue(move.cue),
              },
            });
            movePosition += 100;
          }
          await courseEventService.append(tx, {
            userId,
            courseId,
            waypointId: id,
            eventType: CourseEventType.WAYPOINT_ADDED,
            sourceEntityType: 'Waypoint',
            sourceEntityId: id,
            snapshot: { waypointTitle: cleanTitle(waypoint.title, 60) },
            occurredAt: now,
            idempotencyKey: eventKey(`route-add:${id}`, input.idempotencyKey),
          });
        }
      }
      for (const [index, id] of orderedIds.entries()) {
        await tx.waypoint.update({
          where: { id },
          data: { position: terminalMax + (index + 1) * 100 },
        });
      }

      // The first waypoint ahead is current. If it changed, the One Move follows it.
      const nextCurrentId = orderedIds[0];
      const currentMoveStillValid = row.moves.some(
        move =>
          move.id === row.currentMoveId &&
          move.waypointId === nextCurrentId &&
          move.status === 'ACTIVE'
      );
      const refreshedMoves = await tx.move.findMany({ where: { courseId } });
      const nextMove = currentMoveStillValid
        ? { id: row.currentMoveId! }
        : selectNextActiveMove(refreshedMoves, nextCurrentId);
      let revisedMoveId: string | null = null;
      if (input.oneMove && !nextMove) {
        revisedMoveId = randomUUID();
        await tx.move.create({
          data: {
            id: revisedMoveId,
            userId,
            courseId,
            waypointId: nextCurrentId,
            title: cleanTitle(input.oneMove.title, 120),
            ...moveColumns(input.oneMove),
            source: 'AI',
            status: 'ACTIVE',
            position: await nextMovePosition(tx, nextCurrentId),
          },
        });
      }
      const destinationText = input.destinationText ? cleanTitle(input.destinationText, 140) : null;
      await tx.course.update({
        where: { id: courseId },
        data: {
          currentWaypointId: nextCurrentId,
          currentMoveId: nextMove?.id ?? revisedMoveId,
          ...(extendingStretch
            ? {
                status: CourseStatus.ACTIVE,
                completedAt: null,
                routeStartPosition: terminalMax + 100,
              }
            : {}),
          ...(input.routeScope ? { routeScope: input.routeScope } : {}),
          ...(destinationText && destinationText !== row.destinationText
            ? { destinationText }
            : {}),
          version: { increment: 1 },
        },
      });
      if (destinationText && destinationText !== row.destinationText) {
        await courseEventService.append(tx, {
          userId,
          courseId,
          eventType: CourseEventType.DESTINATION_CHANGED,
          sourceEntityType: 'Course',
          sourceEntityId: courseId,
          occurredAt: now,
          idempotencyKey: eventKey('route-destination', input.idempotencyKey),
        });
      }
      await courseEventService.append(tx, {
        userId,
        courseId,
        eventType: CourseEventType.ROUTE_ADJUSTED,
        sourceEntityType: 'Course',
        sourceEntityId: courseId,
        snapshot: {
          waypointCount: reached.length + orderedIds.length,
          ...(input.adjustmentReason
            ? { adjustmentReason: input.adjustmentReason.slice(0, 32) }
            : {}),
        },
        occurredAt: now,
        idempotencyKey: adjustedKey,
      });
      if (input.proposalId) {
        await tx.aIPlanProposal.updateMany({
          where: { id: input.proposalId, userId, status: 'PENDING' },
          data: { status: 'ACCEPTED', acceptedAt: now, courseId },
        });
      }
      return projection(await findCourse(tx, userId, courseId));
    });
  }

  async archiveChart(
    userId: string,
    target: { courseId?: string; anchorId?: string },
    expectedCourseVersion?: number
  ): Promise<CourseDetail> {
    const courseId =
      target.courseId ?? (await this.resolveActiveCourseId(userId, target.anchorId!));
    return courseService.archiveCourse(userId, courseId, expectedCourseVersion);
  }

  async deleteChart(
    userId: string,
    target: { courseId?: string; anchorId?: string },
    expectedCourseVersion?: number
  ): Promise<{ deleted: true }> {
    const courseId =
      target.courseId ?? (await this.resolveActiveCourseId(userId, target.anchorId!));
    await courseService.softDeleteCourse(userId, courseId, expectedCourseVersion);
    return { deleted: true };
  }

  private async resolveActiveCourseId(userId: string, anchorId: string): Promise<string> {
    await loadOwnedAnchor(prisma, userId, anchorId);
    const course = await prisma.course.findFirst({
      where: {
        userId,
        deletedAt: null,
        status: { in: [CourseStatus.ACTIVE, CourseStatus.COMPLETED, CourseStatus.DRAFT] },
        OR: [
          { anchorId },
          {
            anchorId: null,
            anchorLinks: { some: { anchorId, role: CourseAnchorRole.DESTINATION } },
          },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      select: { id: true },
    });
    if (!course) throw new AppError('Chart not found', 404, 'COURSE_NOT_FOUND');
    return course.id;
  }
}

export const chartService = new ChartService();

// Re-exported for route handlers that need the raw row type in tests.
export type { CourseRow };
