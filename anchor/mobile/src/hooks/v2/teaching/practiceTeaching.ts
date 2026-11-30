import type { BeatId } from '@/constants/v2/teachingCopy';
export function practiceTeachingBeats(anchorCount: number, switcherRendered: boolean, secondAnchorCreated: boolean): BeatId[] {
  return secondAnchorCreated && anchorCount === 2 && switcherRendered ? ['practice.switch'] : [];
}
