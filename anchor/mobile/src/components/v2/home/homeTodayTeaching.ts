import { TEACHING_COPY } from '@/constants/v2/teachingCopy';
import { v2PracticeDurationLabel, v2PracticeModeTitle, type V2PracticeMode } from '@/constants/v2/practice';
import type { TeachingTarget } from '@/components/v2/teaching/ScreenTeaching';

type TodayLike = { state: string; mode?: V2PracticeMode; durationSeconds?: number } | null | undefined;

/**
 * Today's spotlight names the exact suggested practice: its mode and the user's saved length for it.
 * Undefined when either is unknown (loading, Release, no saved length), so the static approved copy stays.
 */
export function homeTodayTeachingBody(today: TodayLike): string | undefined {
  if (!today || today.state !== 'ready' || !today.mode || today.mode === 'release') return undefined;
  const seconds = today.durationSeconds;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  return `Today suggests a ${v2PracticeDurationLabel(seconds)} ${v2PracticeModeTitle(today.mode)} session: one meaningful action to help you move forward with your Anchor.`;
}

/** The `home.today` spotlight target. The body override is omitted (never `undefined`) so the default copy survives. */
export function homeTodayTeachingTarget(today: TodayLike, getRect: TeachingTarget['getRect']): TeachingTarget {
  const body = homeTodayTeachingBody(today);
  return { getRect, ...(body ? { body } : {}) };
}

export const HOME_TODAY_DEFAULT_BODY = TEACHING_COPY.beats['home.today'].body;
