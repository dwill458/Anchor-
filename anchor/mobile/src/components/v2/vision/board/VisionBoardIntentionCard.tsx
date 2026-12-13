import type { ViewInstance } from 'react-native';
import { memo, useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View, type LayoutRectangle } from 'react-native';
import Animated, { runOnJS, useAnimatedReaction, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { CircularAnchorRenderer } from '@/components/v2/anchor/CircularAnchorRenderer';
import { useVisionImageArrival } from '../VisionImageArrival';

import { categoryLabel } from '@/components/v2/anchors/anchorPresentation';
import type { AnchorExpression } from '@/constants/v2/creation';
import { VISION_BOARD_PAPER_MARK_SCALE, type SceneRect } from './visionBoardLayouts';
import { boardRecomposeEasing, boardTiming, VISION_BOARD_MOTION as MOTION } from './visionBoardMotion';

/**
 * `threadStrength` is the server-authoritative Thread Strength (0 to 100), passed through unchanged. The board
 * never derives it. Absent or null means the Anchor is shown without a glow.
 */
export type VisionBoardCardArt = {
  svg: string;
  imageUrl?: string | null;
  category?: string | null;
  expression?: AnchorExpression | null;
  threadStrength?: number | null;
};

type Props = {
  rect: SceneRect;
  intention: string;
  category?: string | null;
  art?: VisionBoardCardArt | null;
  reduceMotion: boolean;
  recomposeMs?: number;
  sceneScale?: number;
  onPress?: () => void;
  dimmed?: boolean;
  anchorTestID?: string;
  /** `paper` sets the mark on an ivory medallion; `bare` leaves the strokes free on the card. */
  markAppearance?: 'bare' | 'paper';
  /** A cinematic compositor can own the same mark without duplicating it. */
  hideMark?: boolean;
  /** Classic: ring the mark in the mount's paper. */
  ring?: 'mount';
  onMarkLayout?: (rect: LayoutRectangle) => void;
  /** Optional independent layers for the cinematic return; ordinary boards default to fully visible. */
  paperOpacity?: SharedValue<number>;
  pinOpacity?: SharedValue<number>;
  onTeachingMotionChange?: (sceneId: string, moving: boolean) => void;
};

/** The persisted Anchor SVG connects the photographs without repeating the intention. */
export const VisionBoardIntentionCard = memo(function VisionBoardIntentionCard({
  rect, intention, category, art, reduceMotion, onPress, dimmed = false, anchorTestID, markAppearance = 'bare', hideMark = false, ring, onMarkLayout,
  paperOpacity, pinOpacity, onTeachingMotionChange, recomposeMs = MOTION.recompose.moveMs, sceneScale,
}: Props) {
  const arrival = useVisionImageArrival();
  const markSlot = useRef<ViewInstance>(null);
  // When a chosen image arrives with the person's Anchor, tell it where the board holds the mark.
  const landAnchor = () => {
    if (!arrival?.anchorInFlight) return;
    markSlot.current?.measureInWindow?.((x, y, width, height) => arrival.landAnchor({ x, y, width, height }));
  };
  useEffect(landAnchor, [arrival?.anchorInFlight]); // eslint-disable-line react-hooks/exhaustive-deps
  const contentLayout = useRef<LayoutRectangle | null>(null);
  const markLayout = useRef<LayoutRectangle | null>(null);
  const reportMark = () => {
    const content = contentLayout.current;
    const mark = markLayout.current;
    if (content && mark) onMarkLayout?.({ x: content.x + mark.x, y: content.y + mark.y, width: mark.width, height: mark.height });
  };
  const x = useSharedValue(rect.x);
  const y = useSharedValue(rect.y);
  const width = useSharedValue(rect.width);
  const height = useSharedValue(rect.height);
  const rotation = useSharedValue(rect.rotation);
  // Laid-out rect (FLIP): jumps to the target once; the transform carries the card there, so no per-frame layout.
  const lx = useSharedValue(rect.x);
  const ly = useSharedValue(rect.y);
  const lw = useSharedValue(rect.width);
  const lh = useSharedValue(rect.height);
  const focusOpacity = useSharedValue(dimmed ? 0.24 : 1);
  useAnimatedReaction(() => Boolean(onTeachingMotionChange) && (
    Math.abs(x.value - rect.x) > 0.1 || Math.abs(y.value - rect.y) > 0.1 ||
    Math.abs(width.value - rect.width) > 0.1 || Math.abs(height.value - rect.height) > 0.1 || Math.abs(rotation.value - rect.rotation) > 0.05
  ), (moving, previous) => { if (onTeachingMotionChange && moving !== previous) runOnJS(onTeachingMotionChange)('anchor-card', moving); }, [rect, onTeachingMotionChange]);
  useEffect(() => () => onTeachingMotionChange?.('anchor-card', false), [onTeachingMotionChange]);
  const lastScaleRef = useRef<number | undefined>(sceneScale);
  const mountedRef = useRef(false);
  useEffect(() => {
    const scaleChanged = lastScaleRef.current !== sceneScale;
    lastScaleRef.current = sceneScale;
    if (!mountedRef.current || scaleChanged) {
      mountedRef.current = true;
      x.value = rect.x;
      y.value = rect.y;
      width.value = rect.width;
      height.value = rect.height;
      rotation.value = rect.rotation;
      lx.value = rect.x; ly.value = rect.y; lw.value = rect.width; lh.value = rect.height;
      return;
    }
    const config = reduceMotion
      ? { duration: MOTION.reduced.recomposeMs }
      : { duration: recomposeMs, easing: boardRecomposeEasing };
    x.value = boardTiming(rect.x, config);
    y.value = boardTiming(rect.y, config);
    width.value = boardTiming(rect.width, config);
    height.value = boardTiming(rect.height, config);
    rotation.value = boardTiming(rect.rotation, config);
    lx.value = rect.x; ly.value = rect.y; lw.value = rect.width; lh.value = rect.height;
  }, [height, rect, reduceMotion, rotation, width, x, y, recomposeMs, lx, ly, lw, lh, sceneScale]);
  useEffect(() => {
    focusOpacity.value = boardTiming(dimmed ? 0.24 : 1, { duration: reduceMotion ? 0 : 220 });
  }, [dimmed, focusOpacity, reduceMotion]);

  const layoutStyle = useAnimatedStyle(() => ({ left: lx.value, top: ly.value, width: lw.value, height: lh.value }));
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: x.value + width.value / 2 - (lx.value + lw.value / 2) },
      { translateY: y.value + height.value / 2 - (ly.value + lh.value / 2) },
      { rotate: `${rotation.value}deg` },
      { scale: lw.value > 0 ? width.value / lw.value : 1 },
    ],
  }));
  const focusStyle = useAnimatedStyle(() => ({ opacity: focusOpacity.value }));
  const paperStyle = useAnimatedStyle(() => ({ opacity: arrival?.setActive ? 0 : paperOpacity?.value ?? 1 }));

  // Type is laid out for the target size; the card's own motion is small.
  const paper = markAppearance === 'paper';
  const markSize = paper ? rect.width * VISION_BOARD_PAPER_MARK_SCALE : rect.width * 0.86;
  const label = `Your Anchor, ${categoryLabel(category)}. ${intention}`;
  const content = <Animated.View style={[styles.fill, paperStyle]}>
    <View testID="vision-board-card-content" style={styles.content} pointerEvents="none"
      onLayout={onMarkLayout ? event => { contentLayout.current = event.nativeEvent.layout; reportMark(); } : undefined}>
      <View ref={markSlot} collapsable={false} testID="vision-board-card-mark-slot" style={{ width: markSize, height: markSize }}
        onLayout={event => {
          if (onMarkLayout) { markLayout.current = event.nativeEvent.layout; reportMark(); }
          landAnchor();
        }}>
        {!hideMark && art?.svg ? <CircularAnchorRenderer testID={anchorTestID} svg={art.svg} imageUrl={art.imageUrl}
          expression={art.expression} category={art.category ?? category} appearance={paper ? 'paper' : 'bare'}
          size={markSize} style={paper ? (ring === 'mount' ? styles.mountRing : styles.medallion) : undefined} accessibilityLabel={`${categoryLabel(category)} Anchor`}
          aura={art.threadStrength === undefined || art.threadStrength === null ? undefined : {
            threadStrength: art.threadStrength, variant: 'details', active: true, reducedMotion: reduceMotion,
          }} /> : null}
      </View>
    </View>
  </Animated.View>;

  return (
    <Animated.View style={[styles.card, layoutStyle, style, focusStyle]}>
      {onPress ? (
        <Pressable style={styles.fill} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
          accessibilityHint="Double tap to bring your Anchor forward and edit your Vision.">
          {content}
        </Pressable>
      ) : (
        <View style={styles.fill} accessible accessibilityRole="image" accessibilityLabel={label}>{content}</View>
      )}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  card: { position: 'absolute', zIndex: 40 },
  fill: { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' },
  // Classic (D5): the Anchor is set into the print, a 3pt ring of the mount's paper with the mount's hairline outside it.
  mountRing: { borderWidth: 3, borderColor: '#F7F1E6', shadowColor: '#CFC5B0', shadowOpacity: 1, shadowRadius: 0.5, shadowOffset: { width: 0, height: 0 }, elevation: 4 },
  medallion: { borderWidth: 2, borderColor: 'rgba(23,23,23,0.22)', shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4 },
  content: { position: 'absolute', left: '7%', right: '7%', top: '7%', bottom: '7%', alignItems: 'center', justifyContent: 'center' },
});
