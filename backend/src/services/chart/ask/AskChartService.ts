import {
  assistSchema,
  assistSystem,
  computeIntakeSlots,
  intakeSchema,
  intakeInstructions,
  normalizeGuided,
  type Guided,
  type GuidedTurn,
} from './guidedTurns';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { AppError } from '../../../api/middleware/errorHandler';
import { prisma } from '../../../lib/prisma';
import { getChartFeatureFlags } from '../../../config/chartFlags';
import { logger } from '../../../utils/logger';
import { readPrivateImageAsset } from '../../StorageService';
import type { CourseDetail } from '../../../types/chart';
import { chartService } from '../ChartService';
import { runSerializable } from '../../CourseService';
import { chartPlannerService } from '../ChartPlannerService';
import {
  ChartProviderError,
  resolveAskChartConfig,
  type AskChartConfig,
  type ChartModelImage,
  type ChartModelProvider,
  type ChartModelTurn,
} from '../chartModelProviders';
import {
  ASK_SKILLS,
  buildAgentSystem,
  loadChartAgent,
  type AskSkill,
  type ChartAgent,
} from './chartAgent';
import {
  ASK_TURN_JSON_SCHEMA,
  AskTurnInvalidError,
  cleanClientToday,
  extractStreamingReply,
  normalizeAskTurn,
  type AskTurn,
  type AskTurnAction,
  type AskTurnNormalizeOptions,
} from './askChartSchema';
import { routeTitlesMatch } from './askChartScope';
import { loadAskContext, type AskContext } from './askChartContext';
import { buildAskUserMessage } from './askChartPrompt';
import {
  askChartStore,
  scopedMessageKey,
  toMessageDTO,
  type AskActionDTO,
  type AskMessageDTO,
} from './askChartStore';

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const HISTORY_TURNS = 16;
const HISTORY_CHARS = 1200;
const MAX_ATTACHMENTS = 3;
const RETRY_WINDOW_MS = 4_000;
const DEADLINE_MS = 50_000;

export type AskTurnInput = {
  anchorId: string;
  idempotencyKey: string;
  text: string;
  /** The caller's own uploaded Asset ids (POST /api/v2/assets/upload). */
  attachments: string[];
  skill: AskSkill;
  /** Focus the turn on one move (e.g. "break this down"). Must belong to the Chart; otherwise ignored. */
  targetMoveId?: string | null;
  conversationId?: string | null;
  /**
   * The person has just opened Ask Chart and said nothing yet: Ask Chart greets them from what the app already
   * knows. No user message is saved. Only valid for an empty conversation.
   */
  opening?: boolean;
  requestId?: string;
  /** The device's local date (YYYY-MM-DD) and weekday (Mon to Sun). Bad values are dropped, not errors. */
  clientToday?: string | null;
  clientWeekday?: string | null;
};

export type AskTurnResult = {
  conversationId: string;
  mode: 'CREATE' | 'ONGOING';
  /** Null for an opening turn. */
  userMessage: AskMessageDTO | null;
  assistantMessage: AskMessageDTO;
  remembered: { key: string; value: string } | null;
  generation: { source: 'ai'; fallbackUsed: boolean };
  replayed: boolean;
};

export type AskTurnHooks = {
  /** The reply written so far (replaces, not appends). Only called when a provider streams. */
  onReply?: (text: string) => void;
  /** A real processing stage beyond the model call (e.g. preparing a route change). */
  onStage?: (stage: 'preparing_change') => void;
};

type RunOutcome = {
  turn: GuidedTurn;
  provider: ChartModelProvider;
  fallbackUsed: boolean;
  latencyMs: number;
};

function describeFailure(error: unknown): string {
  if (error instanceof ChartProviderError) return error.failure;
  if (error instanceof AskTurnInvalidError) return `invalid_${error.reason}`;
  return 'unknown';
}

/** What the model is told when there is no user message. The agent file explains it. */
const OPENING_MESSAGE =
  '(opening: the person has just opened Ask Chart for the first time and has not said anything yet. Begin with a short greeting and introduce yourself as their Anchor, speaking as the outcome they are building toward, then say your purpose is to help them build a route they can follow, then ask one discovery question as its own final paragraph.)';

const normalizeTitle = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export class AskChartService {
  private agentCache: ChartAgent | null = null;

  constructor(
    private readonly configFactory: () => AskChartConfig = () => resolveAskChartConfig()
  ) {}

  private get agent(): ChartAgent {
    return (this.agentCache ??= loadChartAgent());
  }

  /** PRIMARY → (retry once if fast + transient) → FALLBACK. Never a template: an unavailable coach says so. */
  private async run(
    request: {
      system: string;
      user: string;
      history: ChartModelTurn[];
      guided?: Guided;
      images: ChartModelImage[];
    },
    onReply?: (text: string) => void,
    normalizeOptions: AskTurnNormalizeOptions = {}
  ): Promise<RunOutcome> {
    const config = this.configFactory();
    if (config.providers.length === 0)
      throw new AppError('Ask Chart is not available right now', 503, 'ASK_UNAVAILABLE');
    const deadline = Date.now() + DEADLINE_MS;
    let lastReason = 'unknown';
    for (const [index, provider] of config.providers.slice(0, 2).entries()) {
      const timeoutMs = index === 0 ? config.primaryTimeoutMs : config.fallbackTimeoutMs;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const started = Date.now();
        if (started >= deadline) throw new AppError('Ask Chart took too long', 504, 'ASK_TIMEOUT');
        try {
          let lastSent = '';
          const modelRequest = {
            schemaName: request.guided?.kind ?? 'ask_chart_turn',
            jsonSchema: (request.guided?.kind === 'intake'
              ? intakeSchema
              : request.guided
                ? assistSchema
                : ASK_TURN_JSON_SCHEMA) as unknown as Record<string, unknown>,
            system:
              request.system +
              (attempt && request.guided
                ? request.guided.kind === 'intake'
                  ? '\nThe previous response was invalid or repeated a prior question. NEVER repeat or rephrase any prior question. Ask ONE fresh question ending in ? (maximum 15 words) about a remaining slot with 3-4 distinct chips, or set readyToBuild: true if enough is known.'
                  : '\nThe previous response was invalid. Ask exactly one question ending in ? (maximum 15 words), or return the required final action. Check the question limit, chips and move ID.'
                : ''),
            user: request.user,
            history: request.history,
            ...(request.images.length ? { images: request.images } : {}),
            timeoutMs: Math.min(timeoutMs, deadline - started),
            temperature: 0.6,
          };
          const raw =
            onReply && provider.streamJson
              ? await provider.streamJson(modelRequest, accumulated => {
                  const { text } = extractStreamingReply(accumulated);
                  if (text && text !== lastSent) {
                    lastSent = text;
                    onReply(text);
                  }
                })
              : await provider.generateJson(modelRequest);
          const turn = request.guided
            ? normalizeGuided(raw, request.guided)
            : normalizeAskTurn(raw, normalizeOptions);
          const latencyMs = Date.now() - started;
          logger.info('ask_chart_attempt', {
            provider: provider.name,
            model: provider.model,
            agentVersion: this.agent.version,
            outcome: 'success',
            fallback: index > 0,
            streamed: Boolean(onReply),
            latencyMs,
          });
          return { turn, provider, fallbackUsed: index > 0, latencyMs };
        } catch (error) {
          lastReason = describeFailure(error);
          const elapsed = Date.now() - started;
          logger.warn('ask_chart_attempt', {
            provider: provider.name,
            model: provider.model,
            agentVersion: this.agent.version,
            outcome: lastReason,
            fallback: index > 0,
            latencyMs: elapsed,
          });
          const retry =
            attempt === 0 &&
            ((error instanceof ChartProviderError &&
              error.retryable &&
              elapsed < RETRY_WINDOW_MS) ||
              (Boolean(request.guided) && error instanceof AskTurnInvalidError));
          if (!retry) break;
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }
    }
    throw new AppError('Ask Chart could not answer right now', 503, 'ASK_UNAVAILABLE', {
      reason: lastReason,
    });
  }

  /** The caller's own photos, read once for this request. Bytes are never stored or logged. */
  private async loadImages(userId: string, assetIds: string[]): Promise<ChartModelImage[]> {
    const images: ChartModelImage[] = [];
    for (const assetId of assetIds.slice(0, MAX_ATTACHMENTS)) {
      const asset = await prisma.asset.findFirst({
        where: { id: assetId, userId },
        select: { storageKey: true, mimeType: true },
      });
      if (!asset) throw new AppError('Photo not found', 404, 'ASSET_NOT_FOUND');
      if (!IMAGE_TYPES.includes(asset.mimeType))
        throw new AppError('Unsupported photo type', 400, 'VALIDATION_ERROR');
      try {
        images.push({
          mimeType: asset.mimeType,
          base64: (await readPrivateImageAsset(asset.storageKey)).toString('base64'),
        });
      } catch {
        throw new AppError(
          'That photo could not be read. Try attaching it again.',
          422,
          'ASSET_UNREADABLE'
        );
      }
    }
    return images;
  }

  /** Validates moves against the real waypoint: unknown or reached waypoints and moves already there are dropped. */
  private resolveMoveAction(
    chart: NonNullable<AskContext['chart']>,
    waypointId: string | null,
    moves: AskTurnAction['moves'],
    summary: string
  ): { action: AskActionDTO | null; unavailable: boolean } {
    const waypoint =
      chart.waypoints.find(item => item.id === (waypointId ?? chart.currentWaypointId)) ?? null;
    if (!waypoint || waypoint.state === 'REACHED') return { action: null, unavailable: true };
    const existing = new Set(waypoint.moves.map(move => normalizeTitle(move.title)));
    const fresh = moves.filter(move => {
      const key = normalizeTitle(move.title);
      if (!key || existing.has(key)) return false;
      existing.add(key);
      return true;
    });
    if (fresh.length === 0) return { action: null, unavailable: false };
    return {
      action: {
        type: 'ADD_MOVES',
        scope: 'MOVE',
        routeReason: null,
        status: 'PENDING',
        summary:
          summary ||
          `Add ${fresh.length === 1 ? 'a move' : `${fresh.length} moves`} to ${waypoint.title}`,
        waypointId: waypoint.id,
        waypointTitle: waypoint.title,
        moves: fresh,
        reason: null,
        detail: null,
        routeProposalId: null,
        routeTitles: null,
        baseCourseVersion: chart.version,
      },
      unavailable: false,
    };
  }

  /**
   * Checks a proposed action against the real Chart. Returns null for anything the Chart cannot support;
   * ids the model made up, finished waypoints and moves the person already has are all dropped here.
   */
  private async resolveAction(
    userId: string,
    anchorId: string,
    context: AskContext,
    turn: AskTurn,
    assistantMessageId: string,
    hooks: AskTurnHooks
  ): Promise<{ action: AskActionDTO | null; unavailable: boolean }> {
    const proposed = turn.action;
    const chart = context.chart;
    if (!proposed || !chart) return { action: null, unavailable: false };

    if (proposed.type === 'ADD_MOVES') {
      return this.resolveMoveAction(chart, proposed.waypointId, proposed.moves, proposed.summary);
    }

    if (proposed.type === 'PLAN_MOVES') {
      // The normaliser already kept only ACTIVE moves on the current waypoint; titles come from the real Chart.
      const current = chart.waypoints.find(item => item.id === chart.currentWaypointId);
      const byId = new Map(
        (current?.moves ?? []).filter(move => move.status === 'ACTIVE').map(move => [move.id, move])
      );
      const plans = proposed.plans
        .filter(plan => byId.has(plan.moveId))
        .map(plan => ({
          moveId: plan.moveId,
          title: byId.get(plan.moveId)!.title,
          cue: plan.cue,
          date: plan.date,
          time: plan.time,
        }));
      if (!current || plans.length === 0) return { action: null, unavailable: false };
      return {
        action: {
          type: 'PLAN_MOVES',
          scope: 'MOVE',
          routeReason: null,
          status: 'PENDING',
          summary: proposed.summary || 'Plan when your moves happen',
          waypointId: current.id,
          waypointTitle: current.title,
          moves: [],
          plans,
          reason: null,
          detail: null,
          routeProposalId: null,
          routeTitles: null,
          baseCourseVersion: chart.version,
        },
        unavailable: false,
      };
    }

    // A route change is only worth a card when it really changes the route and says why. Otherwise the move-level
    // edit that came back in the same response is offered, so no second model call is needed.
    const moveFallback = () =>
      proposed.moveEdit
        ? this.resolveMoveAction(
            chart,
            null,
            [
              {
                title: proposed.moveEdit.title,
                rationale: proposed.moveEdit.detail,
                detail: proposed.moveEdit.detail,
                cue: proposed.moveEdit.cue,
                date: proposed.moveEdit.date,
                time: proposed.moveEdit.time,
              },
            ],
            proposed.summary
          )
        : null;

    // REVISE_ROUTE: build a real revision with the existing planner. A template result is not a personalised
    // revision, so it is never offered as one.
    hooks.onStage?.('preparing_change');
    try {
      const response = await chartPlannerService.adjust(userId, {
        anchorId,
        idempotencyKey: `ask-revise:${assistantMessageId}`,
        reason: proposed.reason ?? 'OTHER',
        detail: proposed.detail,
        courseId: chart.courseId,
      });
      if (response.status !== 'proposal' || response.proposal.generation.source !== 'ai') {
        return { action: null, unavailable: true };
      }
      const { proposal } = response;
      // Waypoints already reached are history and never part of a proposal. A proposal that matches what
      // the route already has (same titles, same order) is not a change, so no card is offered for it.
      const reachedTitles = new Set(
        chart.waypoints
          .filter(item => item.state === 'REACHED')
          .map(item => normalizeTitle(item.title))
      );
      const proposedTitles = proposal.waypoints
        .map(waypoint => waypoint.title)
        .filter(title => !reachedTitles.has(normalizeTitle(title)));
      const currentTitles = chart.waypoints
        .filter(item => item.state !== 'REACHED')
        .map(item => item.title);
      if (routeTitlesMatch(currentTitles, proposedTitles))
        return moveFallback() ?? { action: null, unavailable: false };
      // Every route change card states why. Without a reason it is not shown.
      const routeReason = proposed.routeReason || proposed.detail;
      if (!routeReason) return moveFallback() ?? { action: null, unavailable: true };
      return {
        action: {
          type: 'REVISE_ROUTE',
          scope: proposed.scope,
          routeReason,
          status: 'PENDING',
          summary: proposed.summary || 'Adjust your route',
          waypointId: null,
          waypointTitle: null,
          moves: [],
          reason: proposed.reason ?? 'OTHER',
          detail: proposed.detail,
          routeProposalId: proposal.proposalId,
          routeTitles: proposedTitles,
          baseCourseVersion: proposal.baseCourseVersion,
        },
        unavailable: false,
      };
    } catch (error) {
      logger.warn('ask_chart_revision_unavailable', { reason: describeFailure(error) });
      return { action: null, unavailable: true };
    }
  }

  async turn(
    userId: string,
    input: AskTurnInput,
    hooks: AskTurnHooks = {}
  ): Promise<AskTurnResult> {
    if (!getChartFeatureFlags().chart_ai_planner_enabled) {
      throw new AppError('Ask Chart is not available right now', 503, 'ASK_DISABLED');
    }
    const opening = Boolean(input.opening) && input.attachments.length === 0;
    const text = opening ? OPENING_MESSAGE : input.text.trim();
    if (!text && input.attachments.length === 0)
      throw new AppError('Say something or attach a photo', 400, 'VALIDATION_ERROR');

    const today = cleanClientToday(input.clientToday, input.clientWeekday);
    const context = await loadAskContext(userId, input.anchorId, {
      today,
      targetMoveId: input.skill === 'FREE' ? input.targetMoveId : null,
    });
    const mode: 'CREATE' | 'ONGOING' = context.chart ? 'ONGOING' : 'CREATE';
    const courseId = context.chart?.courseId ?? null;
    const skill: AskSkill = !ASK_SKILLS.includes(input.skill)
      ? 'FREE'
      : mode === 'CREATE'
        ? 'CREATION'
        : input.skill === 'CREATION'
          ? 'FREE'
          : input.skill;
    const messageKey = scopedMessageKey(userId, input.idempotencyKey);

    // A retried send returns the answer already given, or (if the model never answered) answers the stored message.
    const existing = await prisma.chartMessage.findUnique({
      where: { idempotencyKey: messageKey },
      select: { ...askChartStore.MESSAGE_SELECT, userId: true, conversationId: true, meta: true },
    });
    if (existing && existing.userId !== userId) {
      throw new AppError('Idempotency key has already been used', 409, 'IDEMPOTENCY_CONFLICT');
    }
    if (existing?.role === 'ASSISTANT') {
      // A replayed opening: the greeting is the message that carries the key.
      const meta = (existing.meta ?? {}) as { fallbackUsed?: boolean };
      return {
        conversationId: existing.conversationId,
        mode,
        userMessage: null,
        assistantMessage: toMessageDTO(existing),
        remembered: null,
        generation: { source: 'ai', fallbackUsed: Boolean(meta.fallbackUsed) },
        replayed: true,
      };
    }
    if (existing) {
      const reply = await prisma.chartMessage.findFirst({
        where: {
          conversationId: existing.conversationId,
          role: 'ASSISTANT',
          createdAt: { gt: existing.createdAt },
        },
        orderBy: { createdAt: 'asc' },
        select: { ...askChartStore.MESSAGE_SELECT, meta: true },
      });
      if (reply) {
        const meta = (reply.meta ?? {}) as { fallbackUsed?: boolean };
        return {
          conversationId: existing.conversationId,
          mode,
          userMessage: toMessageDTO(existing),
          assistantMessage: toMessageDTO(reply),
          remembered: null,
          generation: { source: 'ai', fallbackUsed: Boolean(meta.fallbackUsed) },
          replayed: true,
        };
      }
    }

    // Find (or adopt/create) the conversation for this Anchor's Chart.
    let conversation = input.conversationId
      ? await prisma.chartConversation.findFirst({
          where: { id: input.conversationId, userId, anchorId: input.anchorId },
          select: { id: true },
        })
      : await prisma.chartConversation.findFirst({
          where: { userId, anchorId: input.anchorId, courseId },
          orderBy: { lastMessageAt: 'desc' },
          select: { id: true },
        });
    if (input.conversationId && !conversation)
      throw new AppError('Conversation not found', 404, 'CONVERSATION_NOT_FOUND');
    if (!conversation && courseId) {
      // The conversation that planned this Chart continues once the Chart exists.
      const planning = await prisma.chartConversation.findFirst({
        where: { userId, anchorId: input.anchorId, courseId: null },
        orderBy: { lastMessageAt: 'desc' },
        select: { id: true },
      });
      if (planning) {
        await prisma.chartConversation.update({ where: { id: planning.id }, data: { courseId } });
        conversation = planning;
      }
    }
    if (!conversation) {
      conversation = await prisma.chartConversation.create({
        data: { userId, anchorId: input.anchorId, courseId, mode },
        select: { id: true },
      });
    }
    const conversationId = conversation.id;

    if (
      opening &&
      (await prisma.chartMessage.findFirst({ where: { conversationId }, select: { id: true } }))
    ) {
      throw new AppError('This conversation has already started', 409, 'ASK_ALREADY_OPEN');
    }

    const images = await this.loadImages(userId, input.attachments);

    const userRow = opening
      ? null
      : (existing ??
        (await prisma.chartMessage.create({
          data: {
            conversationId,
            userId,
            role: 'USER',
            text: text.slice(0, 4000),
            attachments: input.attachments.length
              ? (input.attachments.map(assetId => ({ assetId })) as Prisma.InputJsonValue)
              : Prisma.DbNull,
            skill: skill === 'FREE' ? null : skill,
            idempotencyKey: messageKey,
          },
          select: { ...askChartStore.MESSAGE_SELECT, userId: true, conversationId: true },
        })));

    const earlier = !userRow
      ? []
      : await prisma.chartMessage.findMany({
          where: { conversationId, userId, createdAt: { lt: userRow.createdAt } },
          orderBy: { createdAt: 'desc' },
          take: HISTORY_TURNS,
          select: { role: true, text: true, structured: true },
        });
    const history: ChartModelTurn[] = earlier
      .reverse()
      .filter(row => row.text.trim())
      .map(row => ({
        role: row.role === 'ASSISTANT' ? 'assistant' : 'user',
        text: row.text.slice(0, HISTORY_CHARS),
      }));

    const focusMove =
      input.targetMoveId &&
      context.chart?.waypoints.some(w => w.moves.some(m => m.id === input.targetMoveId))
        ? input.targetMoveId
        : null;

    const move =
      skill === 'FREE' && focusMove
        ? context.chart?.waypoints
            .flatMap(w => w.moves)
            .find(m => m.id === focusMove && m.status !== 'COMPLETED')
        : undefined;
    const answers = earlier
      .filter(r => r.role === 'ASSISTANT')
      .map(r => r.structured as AskMessageDTO | null);
    const priorQuestions = earlier
      .filter(r => r.role === 'ASSISTANT')
      .map(r => r.text.trim())
      .filter(Boolean);
    const mergedPrior: NonNullable<AskMessageDTO['extractedContext']> = {};
    for (const answer of answers) {
      if (!answer?.extractedContext) continue;
      for (const [key, value] of Object.entries(answer.extractedContext)) {
        if (value != null && (!Array.isArray(value) || value.length > 0)) {
          (mergedPrior as Record<string, unknown>)[key] = value;
        }
      }
    }
    const hasDetailedVision = Boolean(
      context.vision &&
        ((context.vision.description?.trim().length ?? 0) >= 24 ||
          (context.vision.notes?.length ?? 0) > 0)
    );
    const intakeSlots = computeIntakeSlots(mergedPrior, { hasDetailedVision });
    let count = 0;
    if (move) {
      for (const answer of [...answers].reverse()) {
        if (answer?.assistMoveId !== move.id || answer.noteSaved) break;
        count++;
      }
    }
    const guided: Guided | undefined =
      mode === 'CREATE'
        ? {
            kind: 'intake',
            prior: mergedPrior,
            count: answers.length,
            priorQuestions,
            alreadyAskedSlots: intakeSlots.alreadyAskedSlots,
            remainingSlots: intakeSlots.remainingSlots,
            hasDetailedVision,
          }
        : move
          ? { kind: 'assist', moveId: move.id, count }
          : undefined;
    const outcome = await this.run(
      {
        guided,
        system:
          mode === 'CREATE'
            ? intakeInstructions(answers.length, {
                intention: context.anchor.intention,
                category: context.anchor.category,
                vision: context.vision,
                alreadyAskedSlots: intakeSlots.alreadyAskedSlots,
                remainingSlots: intakeSlots.remainingSlots,
                priorQuestions,
              })
            : move
              ? assistSystem
              : buildAgentSystem(this.agent, context.style, skill),
        user: guided
          ? JSON.stringify({
              intention: context.anchor.intention,
              category: context.anchor.category,
              ...(move
                ? {
                    move: {
                      ...move,
                      assistMode: move.assistMode ?? 'quick_qa',
                      doneWhen: move.doneWhen ?? move.title,
                      assistStarterPrompt:
                        move.assistStarterPrompt ??
                        'Help finish this action and save its concrete result.',
                    },
                    extractedContext: context.chart?.startingContext,
                    questionsAsked: count,
                  }
                : { vision: context.vision, memories: context.memories, ...guided }),
              message: opening ? null : text,
            })
          : buildAskUserMessage({
              context,
              mode,
              skill,
              message: text || '(no text, photo only)',
              imageCount: images.length,
              targetMoveId: focusMove,
              now: new Date(),
            }),
        history: move ? (count ? history.slice(-count * 2) : []) : history,
        images,
      },
      guided ? undefined : hooks.onReply,
      {
        clientToday: today?.date ?? null,
        plannableMoveIds: new Set(
          context.chart?.waypoints
            .find(waypoint => waypoint.id === context.chart?.currentWaypointId)
            ?.moves.filter(move => move.status === 'ACTIVE')
            .map(move => move.id) ?? []
        ),
      }
    );
    const { turn } = outcome;

    // Two attempts at one message (a dropped stream retried while the first was still running) must leave one answer.
    const raced = opening
      ? await prisma.chartMessage.findUnique({
          where: { idempotencyKey: messageKey },
          select: { ...askChartStore.MESSAGE_SELECT, meta: true },
        })
      : userRow
        ? await prisma.chartMessage.findFirst({
            where: { conversationId, role: 'ASSISTANT', createdAt: { gt: userRow.createdAt } },
            orderBy: { createdAt: 'asc' },
            select: { ...askChartStore.MESSAGE_SELECT, meta: true },
          })
        : null;
    if (raced) {
      return {
        conversationId,
        mode,
        userMessage: userRow ? toMessageDTO(userRow) : null,
        assistantMessage: toMessageDTO(raced),
        remembered: null,
        generation: {
          source: 'ai',
          fallbackUsed: Boolean(((raced.meta ?? {}) as { fallbackUsed?: boolean }).fallbackUsed),
        },
        replayed: true,
      };
    }

    const assistantId = randomUUID();
    const resolved = await this.resolveAction(
      userId,
      input.anchorId,
      context,
      turn,
      assistantId,
      hooks
    );

    // Creation: hand the client exactly what POST /chart/plan needs. Where the model left it blank, fall back
    // to what the person actually wrote, never to anything invented.
    let planInput: AskMessageDTO['planInput'] = null;
    if (mode === 'CREATE' && turn.readyToPlan) {
      const written = await prisma.chartMessage.findMany({
        where: { conversationId, userId, role: 'USER' },
        orderBy: { createdAt: 'asc' },
        select: { text: true, attachments: true },
      });
      const said = written
        .map(row => row.text.trim())
        .filter(Boolean)
        .join(' ')
        .slice(0, 500);
      const photoAssetIds = written
        .flatMap(row =>
          Array.isArray(row.attachments) ? (row.attachments as Array<{ assetId?: string }>) : []
        )
        .map(item => item.assetId)
        .filter((id): id is string => typeof id === 'string')
        .slice(-MAX_ATTACHMENTS);
      planInput = {
        actualStartingPoint: turn.startingPoint ?? (said || context.anchor.intention.slice(0, 500)),
        startingContext: turn.context ?? (said || null),
        photoAssetIds,
      };
    }

    const structured = {
      ...turn.intake,
      ...(move ? { assistMoveId: move.id, noteSaved: Boolean(turn.saveMoveNote) } : {}),
      suggestions: turn.suggestions,
      requestPhoto: images.length ? null : turn.requestPhoto,
      readyToPlan: Boolean(planInput),
      planInput,
      action: resolved.action,
      actionUnavailable: resolved.unavailable,
    };
    // The reply carries a key derived from the message, so two attempts at one message can only ever save one answer.
    const replyKey = opening ? messageKey : `${messageKey}:reply`;
    const saveReply = async (tx: Prisma.TransactionClient) => {
      const row = await tx.chartMessage.create({
        data: {
          id: assistantId,
          conversationId,
          userId,
          role: 'ASSISTANT',
          text: turn.reply,
          idempotencyKey: replyKey,
          structured: structured as unknown as Prisma.InputJsonValue,
          skill: skill === 'FREE' ? null : skill,
          meta: {
            source: 'ai',
            agentVersion: this.agent.version,
            agentHash: this.agent.hash,
            provider: outcome.provider.name,
            model: outcome.provider.model,
            fallbackUsed: outcome.fallbackUsed,
            latencyMs: outcome.latencyMs,
          },
        },
        select: { ...askChartStore.MESSAGE_SELECT, meta: true },
      });
      if (turn.saveMoveNote && move && courseId) {
        await tx.move.update({
          where: {
            id: move.id,
            userId,
            courseId,
            status: { in: ['ACTIVE', 'SUGGESTED'] },
            course: { status: 'ACTIVE', deletedAt: null, anchorId: input.anchorId },
          },
          data: { savedNote: turn.saveMoveNote.summaryText },
        });
      }
      return row;
    };
    const created = await (
      turn.saveMoveNote ? prisma.$transaction(saveReply) : saveReply(prisma)
    ).then(
      row => ({ row, lost: false as const }),
      async (error: { code?: string }) => {
        if (error?.code !== 'P2002') throw error;
        const winner = await prisma.chartMessage.findUnique({
          where: { idempotencyKey: replyKey },
          select: { ...askChartStore.MESSAGE_SELECT, meta: true },
        });
        if (!winner) throw error;
        return { row: winner, lost: true as const };
      }
    );
    if (created.lost) {
      return {
        conversationId,
        mode,
        userMessage: userRow ? toMessageDTO(userRow) : null,
        assistantMessage: toMessageDTO(created.row),
        remembered: null,
        generation: {
          source: 'ai',
          fallbackUsed: Boolean(
            ((created.row.meta ?? {}) as { fallbackUsed?: boolean }).fallbackUsed
          ),
        },
        replayed: true,
      };
    }
    const assistantRow = created.row;
    await prisma.chartConversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: new Date() },
    });

    let remembered: AskTurnResult['remembered'] = null;
    if (turn.remember) {
      try {
        remembered = await askChartStore.upsertMemory(
          userId,
          input.anchorId,
          turn.remember.key,
          turn.remember.value,
          'CONVERSATION'
        );
      } catch (error) {
        logger.warn('ask_chart_memory_failed', { reason: describeFailure(error) });
      }
    }

    return {
      conversationId,
      mode,
      userMessage: userRow ? toMessageDTO(userRow) : null,
      assistantMessage: toMessageDTO(assistantRow),
      remembered,
      generation: { source: 'ai', fallbackUsed: outcome.fallbackUsed },
      replayed: false,
    };
  }

  /**
   * Applies an approved ADD_MOVES proposal through the same validated, idempotent path as the Add move button.
   * Moves are created exactly as stored on the message: the client sends no content, only its approval.
   */
  async approveMoves(
    userId: string,
    courseId: string,
    messageId: string
  ): Promise<{ chart: CourseDetail; added: number; batchId: string }> {
    return chartService.applyAskProposal(userId, courseId, messageId);
  }

  async undoProposal(
    userId: string,
    courseId: string,
    batchId: string
  ): Promise<{ chart: CourseDetail }> {
    return { chart: await chartService.undoAskProposal(userId, courseId, batchId) };
  }

  async dismiss(userId: string, courseId: string, messageId: string): Promise<void> {
    await runSerializable(async tx => {
      const row = await tx.chartMessage.findFirst({
        where: { id: messageId, userId, role: 'ASSISTANT', conversation: { userId, courseId } },
        select: { id: true, structured: true },
      });
      const structured = row?.structured as { action?: { status: string } } | null;
      if (!row || !structured?.action)
        throw new AppError('Proposal not found', 404, 'PROPOSAL_NOT_FOUND');
      if (structured.action.status === 'APPLIED')
        throw new AppError('Proposal was already applied', 409, 'SYNC_CONFLICT');
      if (structured.action.status === 'DISMISSED') return;
      await tx.chartMessage.update({
        where: { id: row.id },
        data: {
          structured: {
            ...structured,
            action: { ...structured.action, status: 'DISMISSED' },
          } as Prisma.InputJsonValue,
        },
      });
    });
  }

  /**
   * REVISE_ROUTE is applied through the existing route flow (it references the proposal id). The message only
   * becomes APPLIED once the server has recorded that proposal as accepted; the client's word is not enough.
   */
  async confirmRouteApplied(userId: string, courseId: string, messageId: string): Promise<void> {
    const { id, structured, action } = await askChartStore.loadActionMessage(
      userId,
      courseId,
      messageId
    );
    if (action.type !== 'REVISE_ROUTE' || !action.routeProposalId) {
      throw new AppError('This proposal is not a route revision', 409, 'PROPOSAL_UNAVAILABLE');
    }
    const proposal = await prisma.aIPlanProposal.findFirst({
      where: { id: action.routeProposalId, userId, courseId },
      select: { acceptedAt: true },
    });
    if (!proposal?.acceptedAt)
      throw new AppError('That route change has not been applied', 409, 'PROPOSAL_NOT_APPLIED');
    await askChartStore.setActionStatus(id, structured, 'APPLIED');
  }
}

export const askChartService = new AskChartService();
