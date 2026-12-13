import React, { useEffect, useRef } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { TeachingRect } from './scrollToTarget';
import { TEACHING_COPY, type BeatId } from '@/constants/v2/teachingCopy';
import type { useTeachingQueue } from '@/hooks/v2/teaching/useTeachingQueue';
import { typography } from '@/theme/v2';

type Props = {
  beat: BeatId;
  queue: ReturnType<typeof useTeachingQueue>;
  reveal: () => Promise<TeachingRect | null>;
  light?: boolean;
  action?: { label: string; onPress: () => void };
};

/** Lives in the same scroll layout as the control it describes. */
export function InlineTeaching(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const { beat, light, queue } = props;
  const { width, height, fontScale } = useWindowDimensions();
  const copy = TEACHING_COPY.beats[beat].body;
  useEffect(() => {
    let active = true;
    const frame = requestAnimationFrame(() => {
      void latest.current.reveal().then(rect => {
        if (!active) return;
        if (!rect || rect.y >= height || rect.y + rect.height <= 0) {
          latest.current.queue.dismiss([], 'unmeasurable');
          return;
        }
        latest.current.queue.markShown();
        AccessibilityInfo.announceForAccessibility(copy);
      }).catch(() => { if (active) latest.current.queue.dismiss([], 'unmeasurable'); });
    });
    return () => { active = false; cancelAnimationFrame(frame); };
  }, [beat, copy, width, height, fontScale]);
  return <View style={styles.hint} testID={`inline-tip-${beat}`}>
    <View style={styles.content}>
      <Text style={[styles.body, light && styles.ink]}>{copy}</Text>
      {props.action && <Pressable accessibilityRole="button" style={styles.action} onPress={props.action.onPress}>
        <Text style={[styles.body, light && styles.ink]}>{props.action.label}　›</Text>
      </Pressable>}
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel="Dismiss tip" hitSlop={4}
      style={styles.dismiss} onPress={() => queue.dismiss([beat], 'complete')}>
      <Text style={[styles.close, light && styles.ink]}>×</Text>
    </Pressable>
  </View>;
}
const styles = StyleSheet.create({
  hint: { marginVertical: 4, borderLeftWidth: 2, borderColor: '#AE8C51', paddingLeft: 10, flexDirection: 'row', alignItems: 'center' },
  content: { flex: 1 },
  action: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  body: { color: '#E7DECE', fontFamily: typography.body, fontSize: 14, lineHeight: 19 },
  ink: { color: '#413B30' },
  dismiss: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  close: { color: '#E7DECE', fontSize: 22 },
});
