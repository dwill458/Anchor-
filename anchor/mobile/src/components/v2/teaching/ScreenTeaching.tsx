import React, { useCallback, useRef } from 'react';
import { TEACHING_COPY, type BeatId } from '@/constants/v2/teachingCopy';
import { SpotlightCoach, type TeachingStep } from './SpotlightCoach';
import { TeachingWhisper } from './TeachingWhisper';

const noop = () => {};
export type TeachingTarget = Pick<TeachingStep, 'targetRef' | 'getRect' | 'ring'> & { title?: string; body?: string; accessibilityLabel?: string };
export function ScreenTeaching({ queue, targets, reducedMotion }: {
  screen: string;
  queue: { steps: BeatId[]; ready: boolean; markShown: (beat?: BeatId) => void; markHidden?: () => void; dismiss: (beatsToCommit?: BeatId[], reason?: string) => void };
  targets: Partial<Record<BeatId, TeachingTarget>>;
  reducedMotion: boolean;
}) {
  // Analytics belong to the guidance coordinator (1s dwell: teaching_shown / _dismissed / _action_taken).
  // This component only reports which beats were really presented so the queue commits exactly those.
  const shown = useRef(new Set<BeatId>());
  const previousBatch = useRef(queue.steps);
  if (previousBatch.current !== queue.steps) {
    previousBatch.current = queue.steps;
    shown.current.clear();
  }
  const onReady = useCallback((beat: BeatId) => {
    queue.markShown(beat);
    shown.current.add(beat);
  }, [queue.markShown]);
  const onDismiss = useCallback((reason: string) => {
    queue.dismiss(Array.from(shown.current), reason);
  }, [queue.dismiss]);
  if (!queue.ready || !queue.steps.length) return null;
  if (queue.steps[0] === 'vision.first') return <WhisperBeat onReady={onReady} onDismiss={onDismiss} reducedMotion={reducedMotion} />;
  return <SpotlightCoach visible steps={queue.steps.map(id => ({ id, ...TEACHING_COPY.beats[id], ...targets[id] }))} reducedMotion={reducedMotion}
    onReady={onReady} onHidden={queue.markHidden} onDismiss={onDismiss} onAdvance={noop} />;
}
function WhisperBeat({ onReady, onDismiss, reducedMotion }: { onReady: (beat: BeatId) => void; onDismiss: (reason: string) => void; reducedMotion: boolean }) {
  React.useEffect(() => {
    const timer = setTimeout(() => onReady('vision.first'), reducedMotion ? 0 : 180);
    return () => clearTimeout(timer);
  }, [onReady, reducedMotion]);
  return <TeachingWhisper body={TEACHING_COPY.beats['vision.first'].body} reducedMotion={reducedMotion} onDismiss={onDismiss} />;
}
