/**
 * Mobile Chart contract.
 *
 * These types intentionally mirror backend/src/types/chart.ts. The server's
 * derived `state` is display data; the client does not derive or persist its
 * own waypoint lifecycle.
 */

export type CourseStatus = 'DRAFT' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED';
export type CourseAnchorRole = 'DESTINATION' | 'WAYPOINT_PRIMARY';

export type ReflectionSource =
  | 'POST_PRACTICE'
  | 'MANUAL_COURSE'
  | 'WAYPOINT_COMPLETION'
  | 'COURSE_COMPLETION'
  | 'ANCHOR_RELEASE';

export type ReflectionPromptType =
  | 'HOW_DO_YOU_FEEL_NOW'
  | 'WHAT_CAME_UP'
  | 'WHAT_STOOD_OUT'
  | 'WHAT_FELT_STRONGEST'
  | 'COURSE_STATUS'
  | 'WAYPOINT_COMPLETION'
  | 'FINAL_REFLECTION';

export type ReflectionMood =
  | 'CALM'
  | 'FOCUSED'
  | 'ENERGIZED'
  | 'UNCHANGED'
  | 'DISTRACTED';

export type ReflectionStructuredContent = {
  whatHelped?: string;
  whatLearned?: string;
};

/** Canonical Reflection shape returned by the Workstream A API. */
export type ReflectionRecord = {
  id: string;
  source: ReflectionSource;
  promptType: ReflectionPromptType;
  promptVersion: number;
  body: string | null;
  structuredContent: ReflectionStructuredContent | null;
  moodBefore: ReflectionMood | null;
  moodAfter: ReflectionMood | null;
  practiceSessionId: string | null;
  anchorId: string | null;
  courseId: string | null;
  waypointId: string | null;
  aiConsentGrantedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  idempotencyKey: string;
  schemaVersion: number;
};

export type CreateReflectionRequest = {
  idempotencyKey: string;
  source: ReflectionSource;
  promptType: ReflectionPromptType;
  promptVersion: number;
  body?: string;
  structuredContent?: ReflectionStructuredContent;
  moodBefore?: ReflectionMood;
  moodAfter?: ReflectionMood;
  practiceSessionId?: string;
  anchorId?: string;
  courseId?: string;
  waypointId?: string;
};

export type UpdateReflectionRequest = Pick<
  Partial<CreateReflectionRequest>,
  'body' | 'structuredContent' | 'moodAfter'
> & { aiConsentGranted?: boolean };

export type WaypointState =
  | 'UPCOMING'
  | 'CURRENT'
  | 'REACHED'
  | 'BLOCKED'
  | 'SKIPPED'
  | 'CANCELLED';

export type BlockedReason = 'ANCHOR_RELEASED' | 'ANCHOR_UNLINKED' | 'ANCHOR_DELETED';

export type CourseEventType =
  | 'COURSE_CREATED'
  | 'DESTINATION_CHANGED'
  | 'WAYPOINT_ADDED'
  | 'WAYPOINT_REORDERED'
  | 'DESTINATION_ANCHOR_LINKED'
  | 'WAYPOINT_ANCHOR_LINKED'
  | 'PRACTICE_COMPLETED'
  | 'REFLECTION_ADDED'
  | 'WAYPOINT_REACHED'
  | 'WAYPOINT_SKIPPED'
  | 'WAYPOINT_CANCELLED'
  | 'WAYPOINT_BLOCKED'
  | 'WAYPOINT_UNBLOCKED'
  | 'COURSE_COMPLETED'
  | 'COURSE_ARCHIVED'
  | 'COURSE_RESTORED'
  | 'MOVE_COMPLETED'
  | 'ROUTE_ADJUSTED';

export type AnchorSnapshot = {
  snapshotVersion: 1;
  anchorId: string;
  intentionText: string;
  category: string;
  planetaryTier: string | null;
  enhancedImageUrl: string | null;
  releasedAtUnlink: boolean;
  capturedAt: string;
};

export type AnchorLinkSummary = {
  id: string;
  role: CourseAnchorRole;
  anchorId: string | null;
  anchorAvailable: boolean;
  snapshot: AnchorSnapshot;
  linkedAt: string;
};

export type WaypointKind = 'MILESTONE' | 'METRIC' | 'CAPABILITY';

/** numeric: a counter; moves: the checklist of its moves; none: no progress UI. */
export type WaypointProgressMode = 'numeric' | 'checklist' | 'completion' | 'moves' | 'none';

export type WaypointRequirement = { id: string; title: string; completed: boolean };

export type WaypointMetric = {
  label: string | null;
  baseline: number | null;
  target: number;
  current: number | null;
};

export type WaypointSummary = {
  id: string;
  courseId: string;
  position: number;
  title: string;
  /** Rationale: why this state change matters. */
  description: string | null;
  /** Absent on responses from servers older than Chart 2.0. */
  kind?: WaypointKind;
  /** Absent on responses from servers older than progress modes. */
  progressMode?: WaypointProgressMode;
  requirements?: WaypointRequirement[];
  completionCriteria?: string | null;
  metric?: WaypointMetric | null;
  state: WaypointState;
  blockedReason: BlockedReason | null;
  reachedAt: string | null;
  skippedAt: string | null;
  cancelledAt: string | null;
  anchorLink: AnchorLinkSummary | null;
};

export type CourseObservation = {
  type:
    | 'PRACTICE_COUNT_WEEK'
    | 'PRACTICE_STREAK'
    | 'THEME_REPEAT'
    | 'WAYPOINT_DURATION'
    | 'REFLECTION_GAP';
  text: string;
};

export type MoveStatus = 'SUGGESTED' | 'ACTIVE' | 'COMPLETED' | 'DISMISSED';

/** When a Move will happen. `date` is the person's local YYYY-MM-DD, `time` their local HH:MM (24h). */
export type MovePlan = {
  cue: string | null;
  date: string | null;
  time: string | null;
  remind: boolean;
};

/** A plan write: `null` clears the plan; omitted fields keep their current value. */
export type MovePlanInput = {
  cue?: string | null;
  date?: string | null;
  time?: string | null;
  remind?: boolean;
};

export type MoveGuidance = {
  isPrimary?: boolean;
  whyItMatters?: string;
  doneWhen?: string;
  estimatedMinutes?: number;
  assistMode?: 'guided_calc' | 'mini_checklist' | 'draft_builder' | 'quick_qa';
  assistStarterPrompt?: string;
};

export type MoveSummary = MoveGuidance & {
  savedNote?: string;
  completed?: boolean;
  batchId?: string | null;
  id: string;
  courseId: string;
  waypointId: string;
  title: string;
  rationale: string | null;
  source: 'AI' | 'USER';
  status: MoveStatus;
  position: number;
  isCurrent: boolean;
  completedAt: string | null;
  createdAt: string;
  /** Null when the Move has no cue, date or time. Older servers omit it. */
  plan?: MovePlan | null;
};

export type CourseSummary = {
  id: string;
  destinationText: string;
  startingContext?: string | null;
  actualStartingPoint?: string | null;
  routeScope?: 'DESTINATION' | 'NEXT_STRETCH';
  routeStartPosition?: number;
  anchorId?: string | null;
  visionId?: string | null;
  complexity?: string | null;
  currentMoveId?: string | null;
  status: CourseStatus;
  version: number;
  currentWaypointId: string | null;
  waypointCount: number;
  reachedCount: number;
  plottedAt: string;
  completedAt: string | null;
  archivedAt: string | null;
  destinationAnchorLink: AnchorLinkSummary | null;
  observations?: CourseObservation[];
  needsRepair?: true;
};

export type CourseDetail = CourseSummary & {
  waypoints: WaypointSummary[];
  moves?: MoveSummary[];
  migrationRequired?: boolean;
};

export type CourseLogEntry = {
  id: string;
  eventType: CourseEventType;
  message: string;
  waypointId: string | null;
  occurredAt: string;
  recordedAt: string;
  snapshot: Record<string, string | number> | null;
  reflection: Pick<ReflectionRecord, 'id' | 'promptType' | 'body' | 'structuredContent' | 'moodAfter'> | null;
  practiceSession: {
    id: string;
    practiceMode: string;
    completedDurationSeconds: number;
  } | null;
  anchorLink: AnchorLinkSummary | null;
};

export type CreateCourseRequest = {
  idempotencyKey: string;
  destinationText: string;
  waypoints?: Array<{ title: string; description?: string }>;
  fromProposalId?: string;
};

export type UpdateCourseRequest = {
  expectedCourseVersion: number;
  destinationText?: string;
  status?: 'ACTIVE';
};

export type AddWaypointRequest = {
  idempotencyKey: string;
  expectedCourseVersion: number;
  title: string;
  description?: string;
  afterWaypointId?: string | null;
} & WaypointMetricFields;

/** Optional measure on a waypoint. A null target clears it. */
export type WaypointMetricFields = {
  kind?: WaypointKind;
  progressMode?: WaypointProgressMode;
  requirements?: WaypointRequirement[];
  completionCriteria?: string | null;
  metricLabel?: string | null;
  metricBaseline?: number | null;
  metricTarget?: number | null;
};

export type EditWaypointRequest = {
  expectedCourseVersion: number;
  title?: string;
  description?: string | null;
} & WaypointMetricFields;

export type ReorderWaypointsRequest = {
  expectedCourseVersion: number;
  orderedWaypointIds: string[];
};

export type SkipWaypointRequest = {
  idempotencyKey: string;
  expectedCourseVersion: number;
  reason?: string;
};

export type CancelWaypointRequest = {
  idempotencyKey: string;
  expectedCourseVersion: number;
};

export type CompleteWaypointRequest = {
  idempotencyKey: string;
  expectedCourseVersion: number;
  reflection?: {
    body?: string;
    structuredContent?: { whatHelped?: string; whatLearned?: string };
    moodAfter?: ReflectionMood;
    promptType: 'WAYPOINT_COMPLETION';
    promptVersion: number;
    idempotencyKey: string;
  };
  supportingPracticeSessionId?: string;
};

export type CompleteWaypointResponse = {
  course: CourseSummary;
  completedWaypoint: WaypointSummary;
  nextWaypoint: WaypointSummary | null;
  courseCompleted: boolean;
  completionEventId: string;
  replayed: boolean;
  reflectionId?: string;
};

export type LinkAnchorRequest = {
  idempotencyKey: string;
  expectedCourseVersion: number;
  anchorId: string;
  role: CourseAnchorRole;
  waypointId?: string;
  replaceLinkId?: string;
  acknowledgedReuse?: boolean;
};

export type ChartFeatureFlags = {
  chart_enabled: boolean;
  chart_write_enabled: boolean;
  chart_ai_planner_enabled: boolean;
  chart_reflections_enabled: boolean;
  chart_notifications_enabled: boolean;
  chart_existing_user_intro_enabled: boolean;
};

export type ChartResponseEnvelope<T> = {
  success: boolean;
  data?: T;
  migrationRequired?: boolean;
  pagination?: { nextCursor: string | null; hasMore: boolean };
  error?: { code: string; message: string; details?: Record<string, unknown> };
};

export type ChartStackParamList = {
  ChartHome: undefined;
  CourseSetup: { fromProposalId?: string } | undefined;
  CourseEditor: { courseId: string };
  AIPlanReview: { courseId: string | null; proposalId: string };
  WaypointDetail: { courseId: string; waypointId: string };
  CourseLog: { courseId: string; waypointId?: string };
  ReflectionComposer: {
    source: ReflectionSource;
    promptType: ReflectionPromptType;
    courseId?: string;
    waypointId?: string;
    practiceSessionId?: string;
    anchorId?: string;
    promptVersion?: number;
    draftKey?: string;
    reflectionId?: string;
  };
  CourseDetails: { courseId: string };
  CourseCompletion: { courseId: string };
  CompletedJourney: { courseId: string };
};

export type ChartErrorCode =
  | 'COURSE_NOT_FOUND'
  | 'ACTIVE_COURSE_EXISTS'
  | 'COURSE_VERSION_CONFLICT'
  | 'WAYPOINT_NOT_FOUND'
  | 'ANCHOR_LINK_INVALID'
  | 'ANCHOR_UNAVAILABLE'
  | 'FEATURE_DISABLED'
  | 'MIGRATION_REQUIRED'
  | 'ENTITLEMENT_REQUIRED'
  | 'VALIDATION_ERROR'
  | 'NETWORK'
  | 'OFFLINE';

export const CHART_CACHE_KEY_PREFIX = 'anchor:chart:course:';
export const CHART_LOG_CACHE_KEY_PREFIX = 'anchor:chart:log:';
export const CHART_REFLECTION_DRAFTS_KEY_PREFIX = 'anchor:chart:reflection-drafts:';
export const CHART_STALE_AFTER_MS = 5 * 60 * 1000;

export const DEFAULT_CHART_FEATURE_FLAGS: ChartFeatureFlags = {
  chart_enabled: false,
  chart_write_enabled: false,
  chart_ai_planner_enabled: false,
  chart_reflections_enabled: false,
  chart_notifications_enabled: false,
  chart_existing_user_intro_enabled: false,
};

export function resolveChartFeatureFlags(
  serverFlags?: Partial<ChartFeatureFlags> | null,
  buildEnabled = process.env.EXPO_PUBLIC_ENABLE_CHART === 'true',
): ChartFeatureFlags {
  const server = serverFlags ?? DEFAULT_CHART_FEATURE_FLAGS;
  return {
    chart_enabled: buildEnabled && server.chart_enabled === true,
    chart_write_enabled: buildEnabled && server.chart_write_enabled === true,
    chart_ai_planner_enabled: buildEnabled && server.chart_ai_planner_enabled === true,
    chart_reflections_enabled: buildEnabled && server.chart_reflections_enabled === true,
    chart_notifications_enabled: buildEnabled && server.chart_notifications_enabled === true,
    chart_existing_user_intro_enabled:
      buildEnabled && server.chart_existing_user_intro_enabled === true,
  };
}
