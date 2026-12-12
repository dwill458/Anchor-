import type { ViewInstance } from 'react-native';
// DEFERRED: StructureForge (Focused/Contained/Raw/Drawn) and ManualReinforcement (trace) no longer
// sit between distillation and style — see DECISION D1 below. Their screens stay registered.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, BackHandler, Image, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Haptics from 'expo-haptics';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { DailyReminderPrompt } from '@/components/notifications';
import { isAnchorV2Enabled } from '@/config/v2FeatureFlag';
import { PAPER_ART_SHARE } from '@/components/v2/creation/creationMotion';
import { handOffToHome, prepareHomeArrival } from '@/navigation/v2/creationHandoff';
import { returnToReleaseWithSuccessor } from '@/navigation/v2/evolveReturn';
import { useAudio } from '@/hooks/useAudio';
import { NodeToneService } from '@/services/NodeToneService';
import { playCreationSound, type CreationSoundHandle } from '@/services/CreationSounds';
import { SoundPool } from '@/services/audio/SoundPool';
import { sfxLog } from '@/services/audio/sfxLog';
import { useHighRefreshRate } from '@/hooks/useHighRefreshRate';
import { useCreationReduceMotion } from '@/hooks/useReduceMotionEnabled';
import { useSaveAnchor } from '@/hooks/useSaveAnchor';
import { useTrialStatus } from '@/hooks/useTrialStatus';
import {
  AnchorGenerationService,
  type AnchorGenerationResult,
  type GenerationFailureKind,
} from '@/services/AnchorGenerationService';
import { ErrorTrackingService } from '@/services/ErrorTrackingService';
import { AnalyticsEvents, AnalyticsService } from '@/services/AnalyticsService';
import { FrictionAnalytics } from '@/services/FrictionAnalytics';
import { useAnchorStore, useTempStore } from '@/stores/anchorStore';
import { useAuthStore } from '@/stores/authStore';
import { useCreationPrefsStore } from '@/stores/creationPrefsStore';
import { useFirstAnchorFlowStore } from '@/stores/firstAnchorFlowStore';
import { useFirstRunStore } from '@/stores/v2/firstRunStore';
import { colors } from '@/theme/colors';
import type { RootStackParamList } from '@/types';
import type { DrawnPoint } from '@/utils/sigil/drawnGeometry';
import { totalStrokeLength } from '@/utils/sigil/drawnGeometry';
import { safeHaptics } from '@/utils/haptics';
import type { RefineStyleOption } from '../constants/refineStyles';
import { ChooseScene } from './components/ChooseScene';
import { DrawControls, DrawPad, MIN_DRAWN_LENGTH } from './components/DrawControls';
import { FLOW_LABELS, FlowHeader } from './components/FlowHeader';
import { FormFailure, FormProgressOverlay, SlowRetry } from './components/FormStatus';
import { IntentionGhost } from './components/IntentionGhost';
import { focusAreaById } from '@/constants/v2/focusAreas';
import { StyleScene } from './components/StyleScene';
import {
  DRAW_RISE_SECONDS,
  FORM_RETRY_AFTER,
  FORM_PROGRESS_P80_SECONDS,
  FORM_SLOW_CAPTION_AFTER,
  INK_BOUNDARY,
  MIN_HAPTIC_GAP_MS,
  type CreationMode,
} from './creationFlowConfig';
import {
  getChipStyleIds,
  getDefaultStyleId,
  getStyleById,
} from './creationStyles';
import { FlowCanvas, type FlowFrameSource } from './FlowCanvas';
import { useFlowFonts } from './flowFonts';
import { useFlowLayout } from './flowLayout';
import { normalizeGeneratedForms, type GeneratedForm } from './generatedForms';
import { clamp, smooth } from './motion';
import { FpsProbe, fpsSegment } from './components/FpsProbe';
import { estimatedFormProgress } from './formProgress';
import { formCraftCues } from './formCraft';
import { useIntentionHandoffStore } from './intentionHandoff';
import { trace, traceReset } from '@/utils/dev/creationTrace';
import { DISSOLVE_SECONDS } from './scenes/FormScene';
import { buildSceneContext } from './sceneContext';
import { MEDALLION } from './sealMath';
import {
  INK_HIDDEN,
  autoBoundary,
  drawBoundary,
  sweepBoundary,
} from './scenes/InkBoundary';
import { mapLetterEventTimes } from './useCreationTimeline';
import { useChooseController } from './useChooseController';
import { useStyleStep } from './useStyleStep';

type FlowNavigation = StackNavigationProp<RootStackParamList, 'AnchorCreationFlow'>;
type FlowRoute = RouteProp<RootStackParamList, 'AnchorCreationFlow'>;

/**
 * 'pickStyle' is the style step of a typed anchor, held right after the handoff (before Distill);
 * 'dissolve' is the warm-gold hand-off into Choose when the Forms finished during the ritual.
 */
type Phase = 'auto' | 'pickStyle' | 'draw' | 'style' | 'form' | 'sweep' | 'dissolve' | 'choose';

/** Longest the Choose reveal waits for both Forms to decode once the request has resolved. */
const FORMS_DECODE_WAIT_MS = 4000;

/** After the hand-off, Home's arrival (~1.7 s) plays first; deferred bookkeeping runs after it. */
const DEFERRED_WORK_DELAY_MS = 2200;
/** The Style screen's chips and "Form it" have finished revealing (~0.7 s) before the ritual's players are made. */
const RITUAL_SOUND_PREWARM_DELAY_MS = 900;

/** Design-space styling for the overlay container. */
const DESIGN = { width: 390, height: 844 } as const;

type BeatId = 'intention_handoff' | 'distill' | 'map' | 'forget' | 'style' | 'form' | 'choose' | 'seal';

/**
 * The one-screen creation flow, as a single continuous transformation on a cream page with a
 * rising ink band:
 *   typed:  intention -> style -> distill -> map -> forget -> [form, only if still rendering] -> choose -> seal
 *   drawn:  intention -> draw -> forget -> style -> form -> choose -> seal
 *
 * Typed anchors choose their style first so "Form it" can start generation (Form I and Form II,
 * rendered concurrently by the server) while the ~12 s ritual plays. When both Forms are ready as
 * the ritual ends, the Form beat is skipped for a short warm-gold dissolve into Choose.
 *
 * The handoff glide, the style hold and Distill (the letter lift-off) are rendered on the UI thread
 * (`scenes/distillLayer.ts`); Map onward is recorded on the JS thread.
 *
 * Structure: a Skia canvas paints beats 2-6 (and the draw pad's strokes); React views paint the
 * header, the style chips, the images and the seal. A small phase machine, advanced by the
 * canvas's own animation frame, decides which is in charge.
 *
 * DECISION D1: structure is fixed to 'balanced' ("Focused"); there is no trace step during
 * creation, and `reinforcementMetadata` stays undefined. Post-practice tracing is untouched.
 * DECISION D2: after the seal animation the post-save routing is exactly AnchorReveal's.
 * DECISION D4: nothing is generated until a style is committed (see creationFlowConfig); for
 * typed anchors that commit now happens before the ritual instead of after it.
 */
export default function AnchorCreationFlowScreen() {
  const navigation = useNavigation<FlowNavigation>();
  const route = useRoute<FlowRoute>();
  const params = route.params;
  const insets = useSafeAreaInsets();
  const layout = useFlowLayout();
  const fonts = useFlowFonts();
  const mountTracedRef = useRef(false);
  if (!mountTracedRef.current) {
    mountTracedRef.current = true;
    trace('flow first render', { fontsReady: Boolean(fonts) });
  }
  const reduceMotion = useCreationReduceMotion();
  // The seal and the hand-off to Home are the flow's most animated moments: ask for the panel's top rate.
  useHighRefreshRate(true, 2600);
  // Sets the audio session (plays in silent mode); the flow's sounds themselves are one-shots from
  // `CreationSounds` and the generative `NodeToneService`.
  useAudio();

  const anchorCount = useAuthStore((s) => s.anchorCount);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const user = useAuthStore((s) => s.user);
  const { hasActiveEntitlement, entitlementReady } = useTrialStatus();
  const lastStyleId = useCreationPrefsStore((s) => s.lastStyleId);
  const rotationCounter = useCreationPrefsStore((s) => s.rotationCounter);
  const setTempEnhancedImage = useTempStore((s) => s.setTempEnhancedImage);

  const mode: CreationMode = anchorCount > 0 ? 'repeat' : 'first';
  const isDrawn = params.source === 'drawn';

  // ---- scene context ------------------------------------------------------------------------

  const [drawnStrokes, setDrawnStrokes] = useState<DrawnPoint[][] | undefined>(undefined);

  // `measureInWindow` origins differ between screens on Android edge-to-edge (the window starts
  // below the status bar), so the field's frame is made relative to THIS screen's own root.
  const rootRef = useRef<ViewInstance>(null);
  const [rootOrigin, setRootOrigin] = useState<{ x: number; y: number } | null>(null);
  const rootOriginRef = useRef(rootOrigin);
  rootOriginRef.current = rootOrigin;
  const wantsGlide = Boolean(params.fieldFrame) && params.entry === 'glide';
  const measureRoot = useCallback(() => {
    const root = rootRef.current;
    if (!root || typeof root.measureInWindow !== 'function') {
      setRootOrigin({ x: 0, y: 0 });
      return;
    }
    root.measureInWindow((x, y) => setRootOrigin({ x: x || 0, y: y || 0 }));
  }, []);

  /**
   * The Intention field's glyph origin in design px. The Intention screen measures the field
   * relative to its own full-screen root, which sits exactly where this root does, so the frame
   * needs no measurement here and the very first render is already aligned (no blank mount).
   */
  const field = useMemo(() => {
    const frame = params.fieldFrame;
    if (!frame || !wantsGlide) return undefined;
    const lineHeight = frame.lineHeight / layout.scale;
    return {
      x: (frame.x - layout.offsetX) / layout.scale,
      // Baseline of the first line, from the field's top.
      y: (frame.y - layout.offsetY) / layout.scale + lineHeight * 0.78,
      width: frame.width / layout.scale,
      lineHeight,
    };
  }, [layout.offsetX, layout.offsetY, layout.scale, params.fieldFrame, wantsGlide]);

  const built = useMemo(() => {
    if (!fonts) return null;
    return buildSceneContext({
      intentionText: params.intentionText,
      category: params.category,
      source: params.source,
      entry: field ? 'glide' : 'fade',
      mode,
      reduceMotion,
      measure: fonts.measure,
      field,
      drawnStrokes,
    });
  }, [drawnStrokes, field, fonts, mode, params.category, params.intentionText, params.source, reduceMotion]);

  const builtRef = useRef(built);
  builtRef.current = built;

  // ---- phase machine ------------------------------------------------------------------------

  const [phase, setPhaseState] = useState<Phase>('auto');
  const phaseRef = useRef<Phase>('auto');
  const setPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  const tRef = useRef(0);
  const lastNowRef = useRef(0);
  /**
   * The UI-thread clock for the handoff, style hold and Distill (seconds on the timeline), and the
   * JS mirror of its current linear segment, so events and the header stay on the same clock.
   */
  const uiClock = useSharedValue(0);
  const uiSegRef = useRef<{ from: number; to: number; startMs: number } | null>(null);
  const uiArmedRef = useRef(false);
  const styleCommittedRef = useRef(false);
  const formsReadyRef = useRef(false);
  const dissolveURef = useRef(0);
  const styleURef = useRef(0);
  const drawRiseRef = useRef(0);
  const formTfRef = useRef(0);
  const formCuesFiredRef = useRef<Set<string>>(new Set());
  const formFailedRef = useRef(false);
  const foregroundRef = useRef(AppState.currentState === 'active');
  const sweepURef = useRef(0);
  const displayProgressRef = useRef(0);
  const drawDoneRef = useRef(false);
  const padRef = useRef<{ strokes: DrawnPoint[][]; current: DrawnPoint[] | null }>({ strokes: [], current: null });
  const [padVersion, setPadVersion] = useState(0);
  const firedEventsRef = useRef<Set<string>>(new Set());
  const lastHapticRef = useRef(0);
  const ghostVisibleRef = useRef(true);
  const [ghostVisible, setGhostVisible] = useState(true);
  const mountedRef = useRef(true);

  // The canvas owns the typed words from its first drawn frame: the Intention field underneath
  // stops drawing them on that same frame, so they are never on screen twice.
  const claimIntentionGlyphs = useCallback(() => {
    trace('canvas first frame');
    if (field) useIntentionHandoffStore.getState().claim();
  }, [field]);
  useEffect(() => () => useIntentionHandoffStore.getState().release(), []);
  // Creating an audio player is a blocking native call. Prewarming the ritual's ~16 players at
  // mount kept the Style screen blank for ~2 s after Continue on Android, so a typed intention
  // prewarms them once the Style screen has settled. A cue played before that creates its player
  // on demand.
  const ritualSoundsPrewarmedRef = useRef(false);
  const prewarmRitualSounds = useCallback(() => {
    if (ritualSoundsPrewarmedRef.current) return;
    ritualSoundsPrewarmedRef.current = true;
    SoundPool.prewarm(['creation:uiTap', 'creation:distillTick']);
    void NodeToneService.prepare();
  }, []);
  useEffect(() => {
    // A drawn anchor has no Style step to wait for.
    if (isDrawn) prewarmRitualSounds();
    return () => {
      NodeToneService.release();
      // Only this flow's own cues: the next screen (Vision ceremony, Home) prewarms its own keys
      // before this unmounts, and a blanket release would dispose them.
      SoundPool.releaseIdle(['creation:bloom', 'creation:formSettle']);
    };
  }, []);

  const previousPhaseRef = useRef<Phase>(phase);
  useEffect(() => {
    const previous = previousPhaseRef.current;
    previousPhaseRef.current = phase;
    if (phase === 'pickStyle') {
      const timer = setTimeout(prewarmRitualSounds, RITUAL_SOUND_PREWARM_DELAY_MS);
      return () => clearTimeout(timer);
    }
    // Leaving Style before the timer fired (an early "Form it"): the ritual starts now.
    if (previous === 'pickStyle') prewarmRitualSounds();
    if (phase === 'style' || phase === 'form') {
      NodeToneService.release();
      SoundPool.releaseIdle(['creation:distillTick']);
      SoundPool.prewarm(['creation:bloom', 'creation:formTick', 'creation:formSettle']);
    } else if (phase === 'choose') {
      SoundPool.releaseIdle(['creation:bloom', 'creation:formTick', 'creation:formSettle']);
      SoundPool.prewarm(['creation:revealSettle', 'creation:sealRise', 'creation:seal']);
      if (!firedEventsRef.current.has('revealSettle')) {
        firedEventsRef.current.add('revealSettle');
        playCreationSound('revealSettle');
        AnalyticsService.track(AnalyticsEvents.ANCHOR_VARIATIONS_PRESENTED, {
          category: params.category,
          variation_count: forms.length,
          received_two_variations: forms.length >= 2,
          style_choice: generationRef.current.style?.generationStyle ?? 'default',
          from_onboarding: Boolean(params.fromOnboarding),
        });
      }
    }
  }, [phase, prewarmRitualSounds]);

  /**
   * Work that must not run while the seal plays (analytics, persisted counters). It is flushed once
   * Home has had time to arrive; the screen unmounting at the hand-off starts that clock.
   */
  const deferredRef = useRef<Array<() => void>>([]);
  const deferUntilArrived = useCallback((work: () => void) => {
    deferredRef.current.push(work);
  }, []);
  const flushDeferred = useCallback(() => {
    const queue = deferredRef.current;
    deferredRef.current = [];
    queue.forEach((work) => {
      try {
        work();
      } catch {
        // Bookkeeping must never surface as a creation error.
      }
    });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      setTimeout(flushDeferred, DEFERRED_WORK_DELAY_MS);
    };
  }, [flushDeferred]);

  // Header shared values — updated every frame without re-rendering.
  const headerFade = useSharedValue(1);
  const headerFadeStyle = useAnimatedStyle(() => ({ opacity: headerFade.value }));
  const headerBeat = useSharedValue(1);
  const headerProgress = useSharedValue(0);
  const headerLabelAlpha = useSharedValue(0);
  const [headerLabel, setHeaderLabel] = useState<string>(isDrawn ? FLOW_LABELS.draw : FLOW_LABELS.distill);
  const headerLabelRef = useRef(headerLabel);

  const showLabel = useCallback((label: string) => {
    if (headerLabelRef.current === label) return;
    headerLabelRef.current = label;
    setHeaderLabel(label);
  }, []);

  // ---- analytics per beat -------------------------------------------------------------------

  const currentBeatRef = useRef<BeatId | null>(null);
  const enterBeat = useCallback((beat: BeatId) => {
    if (currentBeatRef.current === beat) return;
    // The pre-ritual style beat keeps the Mapping tones: Map has not played yet.
    if (beat === 'forget' || (beat === 'style' && phaseRef.current !== 'pickStyle')) {
      NodeToneService.release();
    }
    if (currentBeatRef.current) {
      FrictionAnalytics.stepCompleted('anchor_creation', currentBeatRef.current, { source: 'creation_flow' });
    }
    currentBeatRef.current = beat;
    FrictionAnalytics.stepViewed('anchor_creation', beat, { source: 'creation_flow', mode, creation_source: params.source });
  }, [mode, params.source]);

  // ---- haptics / sound ----------------------------------------------------------------------

  const tick = useCallback((style: Haptics.ImpactFeedbackStyle) => {
    const now = Date.now();
    if (now - lastHapticRef.current < MIN_HAPTIC_GAP_MS) return;
    lastHapticRef.current = now;
    void safeHaptics.impact(style);
  }, []);

  const styleStepRef = useRef<ReturnType<typeof useStyleStep> | null>(null);
  /** Set at commit: a non-default style takes longer, and the Form beat says so (never the picker). */
  const longerWaitRef = useRef(false);
  /** The bloom under the Form beat: one voice at a time, never over the Mapping tones. */
  const bloomSoundRef = useRef<CreationSoundHandle | null>(null);
  const formSoundRef = useRef<CreationSoundHandle | null>(null);
  const formBedSoundRef = useRef<CreationSoundHandle | null>(null);
  const stopFormBedSound = useCallback(() => {
    if (formBedSoundRef.current) sfxLog('formBed stop');
    formBedSoundRef.current?.stop(300);
    formBedSoundRef.current = null;
  }, []);
  const startFormBedSound = useCallback(() => {
    stopFormBedSound();
    sfxLog(`formBed start foreground=${foregroundRef.current}`);
    formBedSoundRef.current = foregroundRef.current
      ? playCreationSound('formBed', undefined, { loop: true })
      : null;
  }, [stopFormBedSound]);
  const stopFormSounds = useCallback(() => {
    bloomSoundRef.current?.stop();
    bloomSoundRef.current = null;
    formSoundRef.current?.stop();
    formSoundRef.current = null;
  }, []);
  const startBloomSound = useCallback(() => {
    // DEFERRED: stopping only bloom left a previous attempt's craft tick sounding on retry.
    stopFormSounds();
    sfxLog(`creationEvent bloom foreground=${foregroundRef.current}`);
    bloomSoundRef.current = foregroundRef.current ? playCreationSound('bloom') : null;
  }, [stopFormSounds]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      foregroundRef.current = state === 'active';
      // Resume from a fresh frame clock; never replay background time as craft events.
      lastNowRef.current = 0;
      if (!foregroundRef.current) {
        stopFormSounds();
        stopFormBedSound();
      } else {
        if (phaseRef.current === 'form' && generationRef.current.status === 'running') {
          startFormBedSound();
        }
      }
    });
    return () => {
      subscription.remove();
      stopFormSounds();
      stopFormBedSound();
    };
  }, [startFormBedSound, stopFormBedSound, stopFormSounds]);
  useEffect(
    () => () => {
      bloomSoundRef.current?.stop();
    },
    []
  );

  const mapEventTimes = useMemo(
    () => (built ? mapLetterEventTimes(built.context.timeline, built.context.map?.points.length ?? 0) : []),
    [built]
  );

  const distillEventTimes = useMemo(() => {
    if (!built) return [];
    const tl = built.context.timeline;
    const uniqCount = built.context.layout.uniq.length;
    if (uniqCount <= 0 || tl.distill <= 0) return [];
    return Array.from({ length: uniqCount }, (_, i) => {
      const fraction = 0.58 + (i / Math.max(1, uniqCount)) * 0.32;
      return Math.round((tl.start.distill + fraction * tl.distill) * 1000) / 1000;
    });
  }, [built]);

  // ---- generation ---------------------------------------------------------------------------

  type Generation =
    | { status: 'idle' }
    | { status: 'running' }
    | { status: 'failed'; kind: GenerationFailureKind }
    | { status: 'done' };
  const [generation, setGeneration] = useState<Generation>({ status: 'idle' });
  const [formBackLocked, setFormBackLocked] = useState(false);
  const [formRetryReady, setFormRetryReady] = useState(false);
  useEffect(() => {
    if (phase !== 'form' || generation.status !== 'running') {
      setFormBackLocked(false);
      setFormRetryReady(false);
      return;
    }
    const unlock = setTimeout(() => setFormBackLocked(false), FORM_SLOW_CAPTION_AFTER * 1000);
    const retry = setTimeout(() => setFormRetryReady(true), FORM_RETRY_AFTER * 1000);
    return () => { clearTimeout(unlock); clearTimeout(retry); };
  }, [generation, phase]);
  useEffect(() => {
    if (phase !== 'form') return;
    return () => stopFormBedSound();
  }, [phase, stopFormBedSound]);
  const generationRef = useRef<{
    result: AnchorGenerationResult | null;
    attempt: number;
    abort: AbortController | null;
    style: RefineStyleOption | null;
    status: Generation['status'];
  }>({
    result: null,
    attempt: 1,
    abort: null,
    style: null,
    status: 'idle',
  });
  /** 100 once the request resolved, 0 otherwise; the hairline between is time-based. */
  const targetProgressRef = useRef(0);
  const [forms, setForms] = useState<GeneratedForm[]>([]);
  const [styleName, setStyleName] = useState('');

  useEffect(
    () => () => {
      generationRef.current.abort?.abort();
      setTempEnhancedImage(null);
    },
    [setTempEnhancedImage]
  );

  const runGeneration = useCallback(async () => {
    const flow = builtRef.current;
    const style = generationRef.current.style;
    if (!flow || !style) return;

    generationRef.current.abort?.abort();
    const controller = new AbortController();
    generationRef.current.abort = controller;
    generationRef.current.result = null;
    targetProgressRef.current = 0;
    displayProgressRef.current = 0;
    formFailedRef.current = false;
    formsReadyRef.current = false;
    // Under the ritual (style chosen first) the Form beat has not started: no bed, no lock yet.
    const inForm = phaseRef.current === 'form';
    if (inForm) {
      formTfRef.current = 0;
      setFormBackLocked(true);
      startFormBedSound();
    }
    setFormRetryReady(false);
    generationRef.current.status = 'running';
    setGeneration({ status: 'running' });
    const requestedAt = Date.now();
    trace('generation request start', { forms: 'Form I + Form II', style: style.generationStyle, phase: phaseRef.current, attempt: generationRef.current.attempt });

    try {
      const result = await AnchorGenerationService.generate({
        sigilSvg: flow.baseSigilSvg,
        styleChoice: style.generationStyle,
        intentionText: params.intentionText,
        category: params.category,
        generationAttempt: generationRef.current.attempt,
        userId: user?.id,
        hasReinforcedSvg: false,
        signal: controller.signal,
      });
      if (!mountedRef.current || controller.signal.aborted) return;
      generationRef.current.result = result;
      generationRef.current.status = 'done';
      targetProgressRef.current = 100;
      const nextForms = normalizeGeneratedForms(result.variations);
      trace('generation resolved', { ms: Date.now() - requestedAt, forms: nextForms.length, phase: phaseRef.current });
      // Warm both Forms into the image cache while the ritual (or the Form beat) still plays, so
      // nothing downloads once Choose is up. Choose is revealed only once they have decoded (or the
      // short cap passes: a slow image then fills in place rather than holding the whole flow).
      const warming = nextForms
        .filter((form) => form.uri && /^https?:/i.test(form.uri))
        .map((form) => Image.prefetch(form.uri).catch(() => false));
      void Promise.race([
        Promise.all(warming),
        new Promise((resolve) => setTimeout(resolve, FORMS_DECODE_WAIT_MS)),
      ]).then(() => {
        if (generationRef.current.result !== result) return;
        formsReadyRef.current = true;
        trace('forms cached', { ms: Date.now() - requestedAt });
      });
      setForms(nextForms);
      setStyleName(style.displayName);
      useFirstAnchorFlowStore.getState().updateDraft({ generationStatus: 'complete' });
      setGeneration({ status: 'done' });
      setFormBackLocked(false);
    } catch (error) {
      if (!mountedRef.current || controller.signal.aborted) return;
      generationRef.current.status = 'failed';
      formFailedRef.current = true;
      stopFormBedSound();
      stopFormSounds();
      setFormBackLocked(false);
      targetProgressRef.current = 0;
      displayProgressRef.current = 0;
      useFirstAnchorFlowStore.getState().updateDraft({ generationStatus: 'error' });
      setGeneration({
        status: 'failed',
        kind: (error as { kind?: GenerationFailureKind }).kind ?? 'generic',
      });
    }
  }, [params.category, params.intentionText, startFormBedSound, stopFormBedSound, stopFormSounds, user?.id]);

  /** Run the UI-thread clock linearly from `from` to `to` (timeline seconds), mirrored on JS. */
  const armUiSegment = useCallback(
    (from: number, to: number) => {
      uiArmedRef.current = true;
      uiSegRef.current = { from, to, startMs: typeof performance !== 'undefined' ? performance.now() : Date.now() };
      uiClock.value = from;
      uiClock.value = withTiming(to, {
        duration: Math.max(0, (to - from) * 1000),
        easing: Easing.linear,
        // The scenes do their own reduced-motion choreography; the clock itself always runs.
        reduceMotion: ReduceMotion.Never,
      });
    },
    [uiClock]
  );

  /** Returns false when a gate (sign-in, entitlement) stopped the request. */
  const commitStyle = useCallback(
    (styleId: string): boolean => {
      const style = getStyleById(styleId);
      const flow = builtRef.current;
      if (!style || !flow) return false;

      // Guards carried over from the generating screen.
      const isFirstAnchor = anchorCount === 0;
      if (!isFirstAnchor && !isAuthenticated) {
        Alert.alert('Account Required', 'Sign in before generating AI artwork.', [
          { text: 'Sign In', onPress: () => navigation.replace('Login', {}) },
          { text: 'Go Back', style: 'cancel', onPress: () => navigation.goBack() },
        ]);
        return false;
      }
      if (!isFirstAnchor && !entitlementReady) return false;
      if (!isFirstAnchor && !hasActiveEntitlement) {
        navigation.navigate('Paywall', { source: 'gated_feature', preferredPlanId: 'annual' });
        return false;
      }

      useFirstAnchorFlowStore.getState().updateDraft({
        selectedStyleId: style.id,
        generationRequestKey: !generationRef.current.result
          && useFirstAnchorFlowStore.getState().draft?.selectedStyleId === style.id
          && useFirstAnchorFlowStore.getState().draft?.generationRequestKey
          ? useFirstAnchorFlowStore.getState().draft?.generationRequestKey
          : `generation-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        generationStatus: 'generating',
        structure: isDrawn ? 'drawn' : 'balanced',
        drawingSvg: isDrawn ? flow.baseSigilSvg : undefined,
      });
      useCreationPrefsStore.getState().setLastStyleId(style.id);
      FrictionAnalytics.stepCompleted('anchor_creation', 'style_selection', {
        style_id: style.id,
        category: params.category,
        creation_source: params.source,
      });
      tick(Haptics.ImpactFeedbackStyle.Light);
      playCreationSound('uiTap');

      generationRef.current.style = style;
      longerWaitRef.current = styleStepRef.current?.showsLongerWait ?? false;
      generationRef.current.attempt = 1;
      formTfRef.current = 0;
      formCuesFiredRef.current.clear();

      if (phaseRef.current === 'pickStyle') {
        // Style first: the request starts NOW and renders while the ritual plays on screen.
        traceReset('Form it tapped');
        fpsSegment('style-hold');
        styleCommittedRef.current = true;
        const tl = flow.context.timeline;
        armUiSegment(tl.handoff, tl.start.map);
        showLabel(FLOW_LABELS.distill);
        headerBeat.value = 3;
        headerProgress.value = 0;
        headerLabelAlpha.value = 1;
        setPhase('auto');
        void runGeneration();
        return true;
      }

      startBloomSound();
      // Sync top header immediately on Form it press so it never lags behind the 3-step tracker.
      showLabel(FLOW_LABELS.form);
      headerBeat.value = 6;
      headerProgress.value = 0;
      headerLabelAlpha.value = 1;
      setPhase('form');
      void runGeneration();
      return true;
    },
    [
      anchorCount,
      armUiSegment,
      entitlementReady,
      hasActiveEntitlement,
      headerBeat,
      headerLabelAlpha,
      headerProgress,
      isAuthenticated,
      isDrawn,
      navigation,
      params.category,
      params.source,
      runGeneration,
      setPhase,
      showLabel,
      startBloomSound,
      tick,
    ]
  );

  const retryGeneration = useCallback(() => {
    formTfRef.current = 0;
    formCuesFiredRef.current.clear();
    generationRef.current.attempt += 1;
    startBloomSound();
    FrictionAnalytics.flowRetry('anchor_creation', 'ai_generating', {
      style_id: generationRef.current.style?.generationStyle,
      category: params.category,
    });
    void runGeneration();
  }, [params.category, runGeneration, startBloomSound]);

  const backToStyle = useCallback(() => {
    generationRef.current.abort?.abort();
    // DEFERRED: bloom-only cleanup; craft voices now share the same stop path.
    stopFormSounds();
    formTfRef.current = 0;
    formCuesFiredRef.current.clear();
    setFormBackLocked(false);
    setFormRetryReady(false);
    styleStepRef.current?.reset();
    generationRef.current.status = 'idle';
    setGeneration({ status: 'idle' });
    styleURef.current = 0;
    setPhase('style');
  }, [setPhase, stopFormSounds]);

  // ---- the style step -----------------------------------------------------------------------

  const defaultStyleId = useMemo(
    () => getDefaultStyleId(params.category, params.intentionText, lastStyleId),
    [lastStyleId, params.category, params.intentionText]
  );
  // The chips are fixed for this visit: computed once from the counter as it stood on entry.
  const initialChips = useRef(getChipStyleIds(defaultStyleId, rotationCounter)).current;

  const styleStep = useStyleStep({
    defaultStyleId,
    initialChipIds: initialChips,
    onCommit: commitStyle,
    onSelect: () => {
      tick(Haptics.ImpactFeedbackStyle.Light);
      playCreationSound('uiTap');
    },
  });
  styleStepRef.current = styleStep;

  // ---- draw path ----------------------------------------------------------------------------

  const drawnLength = useMemo(() => {
    const all = padRef.current.current ? [...padRef.current.strokes, padRef.current.current] : padRef.current.strokes;
    return totalStrokeLength(all);
    // padVersion bumps whenever the strokes change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [padVersion]);

  const finishDrawing = useCallback(() => {
    if (drawDoneRef.current) return;
    const strokes = padRef.current.strokes.filter((s) => s.length >= 2);
    if (strokes.length === 0 || totalStrokeLength(strokes) < MIN_DRAWN_LENGTH) return;
    drawDoneRef.current = true;
    tick(Haptics.ImpactFeedbackStyle.Light);
    setDrawnStrokes(strokes);
    setPhase('auto');
  }, [setPhase, tick]);

  // ---- seal & save --------------------------------------------------------------------------

  // The V2 navigator has none of the legacy post-save routes (SaveProgress, PrimeYourAnchor,
  // WallpaperPrompt, ChargeSetup): there, a saved anchor flies into Home like any other.
  const isV2 = isAnchorV2Enabled(
    process.env.EXPO_PUBLIC_ANCHOR_V2_ENABLED,
    __DEV__,
    process.env.EXPO_PUBLIC_APP_ENV
  );
  /** The chosen Form's image, captured at the instant the seal lands. */
  const sealedImageRef = useRef<string | undefined>(undefined);
  /**
   * Where the sealed medallion sits in window coordinates, so Home can fly the mark out of it.
   * Home's rects describe the mark inside its paper disc, so the medallion (the disc) is scaled by
   * the same artwork share. Null (no flight, a soft fade instead) until the root has been measured.
   */
  const medallionMarkRect = useCallback(() => {
    const origin = rootOriginRef.current;
    if (!origin) return null;
    const disc = MEDALLION.size * layout.scale;
    const side = disc * PAPER_ART_SHARE;
    const centerX = origin.x + layout.offsetX + MEDALLION.centerX * layout.scale;
    const centerY = origin.y + layout.offsetY + MEDALLION.centerY * layout.scale;
    return { x: centerX - side / 2, y: centerY - side / 2, width: side, height: side };
  }, [layout.offsetX, layout.offsetY, layout.scale]);

  /** What Home needs to receive the sealed Anchor. */
  const buildHandoff = useCallback(
    (anchorId: string, svg: string, category: string, fallbackImageUrl?: string | null) => ({
      anchorId,
      svg,
      category,
      // The chosen Form is a finished image; the line itself is the "original" mark.
      expression: 'original' as const,
      // The Form captured at the seal is the source of truth; the saved input is a backstop.
      imageUrl: sealedImageRef.current || fallbackImageUrl || undefined,
    }),
    []
  );

  const { saveAnchor, reminderCardVisible, handleReminderDismiss } = useSaveAnchor(
    {
      intentionText: params.intentionText,
      category: params.category,
      distilledLetters: built?.distilledLetters ?? params.distilledLetters,
      baseSigilSvg: built?.baseSigilSvg ?? '',
      structureVariant: 'balanced',
    },
    isV2
      ? {
          onSaved: ({ anchorId, input }) => {
            useFirstAnchorFlowStore.getState().clearDraft();
            if (params.evolve) {
              // Evolve: the sealed Anchor goes back to the Release it was started from. No Home arrival
              // is staged or played; the old Anchor is released (and linked) only by that screen's hold.
              const saved = useAnchorStore.getState().anchors.find((a) => a.id === anchorId || a.localId === anchorId);
              returnToReleaseWithSuccessor(
                navigation as unknown as Parameters<typeof returnToReleaseWithSuccessor>[0],
                params.evolve.fromAnchorId,
                { anchorId, intentionText: saved?.intentionText || input.intentionText },
              );
              return;
            }
            if (params.fromOnboarding) {
              const auth = useAuthStore.getState();
              if (auth.pendingFirstAnchorDraft) {
                auth.setPendingFirstAnchorDraft({ ...auth.pendingFirstAnchorDraft, requiresAccountGate: true });
              }
              useFirstRunStore.getState().setStep('auth');
              navigation.popToTop();
              return;
            }
            trace('saveAnchor resolve (onSaved)', { imageUrlLength: input.enhancedImageUrl?.length ?? 0 });
            const handoff = buildHandoff(anchorId, input.baseSigilSvg, input.category, input.enhancedImageUrl);
            // The header and its progress line dissolve with the hand-off, not after it.
            headerFade.value = withTiming(0, { duration: 320, easing: Easing.out(Easing.quad) });
            // Home was already staged when the save resolved (see onHoldComplete); handOffToHome
            // reuses that arrival and only stages one if there is none.
            void handOffToHome(
              navigation as unknown as Parameters<typeof handOffToHome>[0],
              { ...handoff, markRect: medallionMarkRect() },
              { reduceMotion }
            );
          },
        }
      : {}
  );

  const savePromiseRef = useRef<ReturnType<typeof saveAnchor> | null>(null);
  const [saveWaiting, setSaveWaiting] = useState(false);

  const onHoldComplete = useCallback(
    (pageIndex: number) => {
      const flow = builtRef.current;
      const form = forms[pageIndex];
      const generated = generationRef.current.result;
      const style = generationRef.current.style;
      if (!flow || !form || !generated || !style) {
        // Nothing sealable on this page: hand the medallion back instead of leaving it held and dead.
        savePromiseRef.current = null;
        chooseRef.current?.reset();
        return;
      }

      sealedImageRef.current = form.uri || undefined;
      if (__DEV__ && form.uri && !form.uri.startsWith('data:')) {
        Image.getSize(
          form.uri,
          (width, height) => trace('chosen image size', { width, height }),
          () => undefined
        );
      }

      // Heavy inline images travel through the temp store, never through navigation params.
      if (form.isHeavyInline) setTempEnhancedImage(form.uri);

      // Same metadata the variation picker records for the chosen Form.
      const enhancementMetadata = {
        styleApplied: style.generationStyle,
        modelUsed: generated.modelUsed || 'unknown-model',
        provider: generated.provider || 'unknown',
        controlMethod: generated.controlMethod || 'lineart',
        generationTimeMs: generated.generationTimeMs || 0,
        promptUsed: generated.prompt || '',
        negativePrompt: generated.negativePrompt || '',
        appliedAt: new Date(),
        variationId: form.variationId || undefined,
        creationSessionId: form.creationSessionId,
        selectedOptionId: form.optionId,
        reuseRequestId: generated.reuseRequestId || undefined,
        reusedFromPool: form.reusedFromPool || false,
      };

      useFirstAnchorFlowStore.getState().updateDraft({
        selectedExpressionId: form.variationId || `form-${pageIndex + 1}`,
      });
      // Nothing heavy while the seal plays: the analytics wait for Home to arrive.
      const variationCount = forms.length;
      const heavyInline = form.isHeavyInline;
      deferUntilArrived(() => {
        AnalyticsService.track(AnalyticsEvents.ANCHOR_SELECTED, {
          category: params.category,
          selected_index: pageIndex,
          variation_count: variationCount,
          style_choice: style.generationStyle,
          from_onboarding: Boolean(params.fromOnboarding),
        });
        FrictionAnalytics.stepCompleted('anchor_creation', 'variation_picker', {
          selected_index: pageIndex,
          variation_count: variationCount,
          heavy_inline: heavyInline,
        });
        ErrorTrackingService.addBreadcrumb('Variation selected', 'ai.variation_picker', {
          selected_index: pageIndex,
          heavy_inline: heavyInline,
        });
        enterBeat('seal');
      });

      // Saving runs while the seal plays; the screen waits for both before leaving.
      const pendingSave = saveAnchor({
        enhancedImageUrl: form.uri,
        enhancementMetadata,
        distilledLetters: flow.distilledLetters,
        baseSigilSvg: flow.baseSigilSvg,
      });
      savePromiseRef.current = pendingSave;
      // Home poses and measures while the seal is still playing, so the hand-off finds it ready
      // instead of the medallion waiting on cream for it.
      void pendingSave.then((outcome) => {
        if (outcome.status !== 'saved' || !mountedRef.current || params.fromOnboarding || params.evolve) return;
        prepareHomeArrival(buildHandoff(outcome.anchorId, flow.baseSigilSvg, params.category, form.uri));
      });
    },
    [buildHandoff, deferUntilArrived, enterBeat, forms, params.category, params.evolve, params.fromOnboarding, saveAnchor, setTempEnhancedImage]
  );

  const chooseRef = useRef<ReturnType<typeof useChooseController> | null>(null);

  const onSealAnimationDone = useCallback(() => {
    const pending = savePromiseRef.current;
    if (!pending) {
      chooseRef.current?.reset();
      return;
    }
    // The medallion holds still; only a slow save earns a hairline.
    const waitTimer = setTimeout(() => {
      if (mountedRef.current) setSaveWaiting(true);
    }, 1500);

    void pending.then((outcome) => {
      clearTimeout(waitTimer);
      if (!mountedRef.current) return;
      setSaveWaiting(false);
      if (outcome.status === 'saved') {
        useFirstAnchorFlowStore.getState().clearDraft();
        // The persisted counter is written after Home has arrived, not under the flight.
        deferUntilArrived(() => useCreationPrefsStore.getState().incrementRotation());
        outcome.proceed();
      } else {
        // A gate (paywall, daily cap) took over: let the person choose again.
        savePromiseRef.current = null;
        flushDeferred();
        chooseRef.current?.reset();
      }
    });
  }, [deferUntilArrived, flushDeferred]);

  const onSealLanded = useCallback(() => {
    sfxLog('seal onSealLanded');
    playCreationSound('seal');
  }, []);
  const choose = useChooseController({
    onSealLanded,
    onHoldComplete,
    onSealAnimationDone,
    reduceMotion,
  });
  chooseRef.current = choose;

  // ---- end of the ritual (style-first) ------------------------------------------------------

  const chooseOpacity = useSharedValue(0);
  const chooseFade = useAnimatedStyle(() => ({ opacity: chooseOpacity.value }));

  /**
   * "N letters. One line. Only yours." has had its moment. If the Forms are ready, skip the Form
   * beat for a warm-gold dissolve into Choose; otherwise the Form beat plays as the fallback wait
   * (and shows the failure, if the background request failed).
   */
  const finishRitual = useCallback(() => {
    const gen = generationRef.current;
    fpsSegment('map-forget');
    trace('ritual end', { generation: gen.status, formsReady: formsReadyRef.current });
    if (gen.status === 'done' && formsReadyRef.current) {
      dissolveURef.current = 0;
      chooseOpacity.value = 0;
      stopFormSounds();
      if (foregroundRef.current) {
        formSoundRef.current = playCreationSound('formSettle', 0.35);
        tick(Haptics.ImpactFeedbackStyle.Medium);
      }
      setPhase('dissolve');
      return;
    }
    formTfRef.current = 0;
    formCuesFiredRef.current.clear();
    sweepURef.current = 0;
    if (gen.status !== 'failed') {
      startBloomSound();
      // The bed only plays while something is still rendering (a resolved request is just decoding).
      if (gen.status === 'running') {
        setFormBackLocked(true);
        startFormBedSound();
      }
    }
    showLabel(FLOW_LABELS.form);
    headerBeat.value = 6;
    headerProgress.value = 0;
    setPhase('form');
  }, [chooseOpacity, headerBeat, headerProgress, setPhase, showLabel, startBloomSound, startFormBedSound, stopFormSounds, tick]);

  // ---- the frame source ---------------------------------------------------------------------


  const getFrame = useCallback((): FlowFrameSource => {
    const flow = builtRef.current;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dt = lastNowRef.current ? clamp((now - lastNowRef.current) / 1000, 0, 0.05) : 0;
    lastNowRef.current = now;

    if (!flow) return { frame: { kind: 'none' }, boundary: INK_HIDDEN, key: 'empty' };
    const ctx = flow.context;
    const tl = ctx.timeline;
    const rm = ctx.reduceMotion;

    switch (phaseRef.current) {
      case 'auto': {
        // Typed anchors open on the UI-thread clock: arm the handoff segment on the first frame.
        if (ctx.styleFirst && !uiArmedRef.current) armUiSegment(0, tl.handoff);
        const prev = tRef.current;
        const seg = uiSegRef.current;
        // On a UI segment the JS clock is wall time on the same linear segment, so haptics, sounds
        // and the header land exactly with what the UI thread is drawing.
        const next = seg ? Math.min(seg.to, seg.from + Math.max(0, now - seg.startMs) / 1000) : prev + dt;
        tRef.current = next;

        // Events on the timeline.
        if (prev < 0.03 && next >= 0.03) tick(Haptics.ImpactFeedbackStyle.Light);
        distillEventTimes.forEach((time, i) => {
          if (prev < time && next >= time && !firedEventsRef.current.has(`distill-${i}`)) {
            firedEventsRef.current.add(`distill-${i}`);
            playCreationSound('distillTick', 0.5);
            tick(Haptics.ImpactFeedbackStyle.Light);
          }
        });
        mapEventTimes.forEach((time, i) => {
          if (prev < time && next >= time && !firedEventsRef.current.has(`map-${i}`)) {
            firedEventsRef.current.add(`map-${i}`);
            // One generative droplet per traced node: its pitch is the grid cell it lands in.
            const cell = flow.context.map?.points[i]?.cell;
            if (cell) NodeToneService.play(cell);
            tick(Haptics.ImpactFeedbackStyle.Light);
          }
        });

        // Header. Style-first puts the style beat second, so the ritual's beats shift by one.
        const shift = ctx.styleFirst ? 1 : 0;
        let beat = 1;
        let u = 0;
        // Until a style is committed, a typed intention stays on the handoff beat: on the tick that
        // reaches the handoff, the Distill branch would flash its label before 'pickStyle' takes over.
        if (next < tl.handoff || (ctx.styleFirst && !styleCommittedRef.current)) {
          beat = 1;
          u = Math.min(1, next / tl.handoff);
          headerLabelAlpha.value = rm ? 1 : smooth(0.45, 0.9, u);
          showLabel(isDrawn ? FLOW_LABELS.draw : ctx.styleFirst ? FLOW_LABELS.style : FLOW_LABELS.distill);
          enterBeat('intention_handoff');
        } else if (!isDrawn && next < tl.start.map) {
          beat = 2 + shift;
          u = (next - tl.start.distill) / tl.distill;
          headerLabelAlpha.value = 1;
          showLabel(FLOW_LABELS.distill);
          enterBeat('distill');
        } else if (!isDrawn && next < tl.start.forget) {
          beat = 3 + shift;
          u = (next - tl.start.map) / tl.map;
          showLabel(FLOW_LABELS.map);
          enterBeat('map');
        } else {
          beat = 4 + shift;
          u = clamp((next - tl.start.forget) / tl.forget);
          showLabel(FLOW_LABELS.forget);
          enterBeat('forget');
        }
        headerBeat.value = beat;
        headerProgress.value = clamp(u);

        if (ghostVisibleRef.current && next > 0.7) {
          ghostVisibleRef.current = false;
          setGhostVisible(false);
        }

        // Hand-offs.
        if (isDrawn && !drawDoneRef.current && next >= tl.handoff) {
          tRef.current = tl.handoff;
          drawRiseRef.current = 0;
          setPhase('draw');
          return { frame: { kind: 'auto', t: tl.handoff }, boundary: autoBoundary(ctx, tl.handoff) };
        }
        if (ctx.styleFirst && !styleCommittedRef.current && next >= tl.handoff) {
          // Hold right after the handoff: the words are centred, the band has risen to the style
          // line, and the style is chosen before anything is distilled.
          tRef.current = tl.handoff;
          uiSegRef.current = null;
          styleURef.current = 0;
          fpsSegment('handoff');
          setPhase('pickStyle');
          return { frame: { kind: 'none' }, boundary: INK_HIDDEN, ui: true };
        }
        if (seg && next >= seg.to) {
          // Distill is complete on the UI thread; Map onward is recorded here, on the normal clock.
          uiSegRef.current = null;
          fpsSegment('distill');
        }
        if (next >= tl.styleAt) {
          tRef.current = tl.styleAt;
          if (ctx.styleFirst && styleCommittedRef.current) {
            finishRitual();
            return { frame: { kind: 'auto', t: tRef.current }, boundary: autoBoundary(ctx, tRef.current) };
          }
          styleURef.current = 0;
          setPhase('style');
        }

        if (ctx.styleFirst && tRef.current < tl.start.map) {
          return { frame: { kind: 'none' }, boundary: INK_HIDDEN, ui: true };
        }
        return { frame: { kind: 'auto', t: tRef.current }, boundary: autoBoundary(ctx, tRef.current) };
      }

      case 'pickStyle': {
        styleURef.current = Math.min(1, styleURef.current + dt / 0.6);
        headerBeat.value = 2;
        headerProgress.value = styleURef.current;
        headerLabelAlpha.value = 1;
        showLabel(FLOW_LABELS.style);
        enterBeat('style');
        return { frame: { kind: 'none' }, boundary: INK_HIDDEN, ui: true };
      }

      case 'dissolve': {
        dissolveURef.current = Math.min(1, dissolveURef.current + dt / DISSOLVE_SECONDS);
        const u = dissolveURef.current;
        headerBeat.value = 7;
        headerProgress.value = u;
        headerLabelAlpha.value = 1;
        showLabel(FLOW_LABELS.choose);
        enterBeat('choose');
        chooseOpacity.value = rm ? (u >= 1 ? 1 : 0) : smooth(0.45, 1, u);
        if (u >= 1) {
          chooseOpacity.value = 1;
          trace('choose visible (dissolve)');
          fpsSegment('dissolve');
          setPhase('choose');
        }
        return { frame: { kind: 'dissolve', u }, boundary: sweepBoundary(u, rm) };
      }

      case 'draw': {
        drawRiseRef.current = Math.min(1, drawRiseRef.current + dt / DRAW_RISE_SECONDS);
        const riseU = rm ? 1 : drawRiseRef.current;
        headerBeat.value = 2;
        headerProgress.value = riseU;
        headerLabelAlpha.value = 1;
        showLabel(FLOW_LABELS.draw);
        const pad = padRef.current;
        return {
          frame: { kind: 'draw', pad: { strokes: pad.strokes, current: pad.current, riseU } },
          boundary: drawBoundary(riseU, rm),
        };
      }

      case 'style': {
        styleURef.current = Math.min(1, styleURef.current + dt / 0.6);
        headerBeat.value = 5;
        headerProgress.value = styleURef.current;
        headerLabelAlpha.value = 1;
        showLabel(FLOW_LABELS.style);
        enterBeat('style');
        return {
          frame: { kind: 'style', styleU: rm ? 1 : styleURef.current },
          boundary: INK_BOUNDARY.held,
          key: styleURef.current >= 1 ? 'style-rest' : undefined,
        };
      }

      case 'form': {
        const prevTf = formTfRef.current;
        formTfRef.current += dt;
        const tf = formTfRef.current;
        if (!formFailedRef.current) {
          formCraftCues(prevTf, tf, { slow: tf >= FORM_SLOW_CAPTION_AFTER }).forEach((cue) => {
            if (formCuesFiredRef.current.has(cue.id)) return;
            formCuesFiredRef.current.add(cue.id);
            sfxLog(`formCue id=${cue.id} sound=${cue.sound ?? 'none'} foreground=${foregroundRef.current}`);
            if (!foregroundRef.current) return;
            if (cue.haptic) tick(cue.haptic === 'medium' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light);
            if (cue.sound) {
              formSoundRef.current?.stop();
              formSoundRef.current = playCreationSound(cue.sound, cue.volume);
            }
          });
        }
        const gen = generationRef.current;
        // Time-based, so the hairline always moves; it completes (quickly) on resolve.
        const resolved = targetProgressRef.current >= 100;
        const target = resolved ? 1 : estimatedFormProgress(tf, FORM_PROGRESS_P80_SECONDS);
        const shown = displayProgressRef.current;
        displayProgressRef.current = Math.max(shown, shown + (target - shown) * (1 - Math.exp(-dt * (resolved ? 8 : 4))));
        if (resolved) displayProgressRef.current = Math.max(displayProgressRef.current, 0.995);

        headerBeat.value = 6;
        headerProgress.value = displayProgressRef.current;
        headerLabelAlpha.value = 1;
        showLabel(FLOW_LABELS.form);
        enterBeat('form');

        if (gen.result && formsReadyRef.current && tf >= tl.formMin) {
          if (!formCuesFiredRef.current.has('settle')) {
            formCuesFiredRef.current.add('settle');
            stopFormBedSound();
            stopFormSounds();
            if (foregroundRef.current) {
              formSoundRef.current = playCreationSound('formSettle', 0.35);
              tick(Haptics.ImpactFeedbackStyle.Medium);
            }
          }
          sweepURef.current = 0;
          chooseOpacity.value = 0;
          setPhase('sweep');
        }

        return {
          frame: {
            kind: 'form',
            form: {
              tf,
              progress: displayProgressRef.current,
              slow: tf > FORM_SLOW_CAPTION_AFTER,
              fade: 1,
              styleId: gen.style?.id,
              styleName: gen.style?.displayName,
              longerWait: longerWaitRef.current,
            },
          },
          boundary: INK_BOUNDARY.held,
        };
      }

      case 'sweep': {
        // The forming line stays alive until its caption and field have faded out.
        formTfRef.current += dt;
        sweepURef.current = Math.min(1, sweepURef.current + dt / tl.sweep);
        const u = sweepURef.current;
        headerBeat.value = 7;
        headerProgress.value = u;
        showLabel(FLOW_LABELS.choose);
        enterBeat('choose');
        chooseOpacity.value = rm ? (u >= 1 ? 1 : 0) : smooth(0.5, 1, u);
        if (u >= 1) {
          chooseOpacity.value = 1;
          trace('choose visible (after Form beat)');
          setPhase('choose');
          if (!firedEventsRef.current.has('revealSettle')) {
            firedEventsRef.current.add('revealSettle');
            playCreationSound('revealSettle');
          }
        }
        return {
          frame: {
            kind: 'form',
            form: {
              tf: formTfRef.current,
              progress: 1,
              slow: false,
              fade: 1 - smooth(0, 0.35, u),
              styleId: generationRef.current.style?.id,
              styleName: generationRef.current.style?.displayName,
              longerWait: longerWaitRef.current,
            },
          },
          boundary: sweepBoundary(u, rm),
        };
      }

      case 'choose':
      default:
        return { frame: { kind: 'none' }, boundary: INK_HIDDEN, key: 'choose-rest' };
    }
  }, [
    armUiSegment,
    chooseOpacity,
    enterBeat,
    finishRitual,
    headerBeat,
    headerLabelAlpha,
    headerProgress,
    isDrawn,
    mapEventTimes,
    setPhase,
    showLabel,
    stopFormSounds,
    tick,
  ]);

  // ---- header while choosing/sealing --------------------------------------------------------

  useEffect(() => {
    if (phase !== 'choose') return;
    headerBeat.value = choose.holdActive || choose.phase !== 'choosing' ? 8 : 7;
    headerProgress.value = 1;
    showLabel(choose.holdActive || choose.phase !== 'choosing' ? FLOW_LABELS.seal : FLOW_LABELS.choose);
  }, [choose.holdActive, choose.phase, headerBeat, headerProgress, phase, showLabel]);

  // ---- back ---------------------------------------------------------------------------------

  const sealing = choose.phase !== 'choosing';
  const leaveConfirmOpenRef = useRef(false);
  const goBack = useCallback(() => {
    if (sealing || formBackLocked || leaveConfirmOpenRef.current) return;
    const leave = () => {
      generationRef.current.abort?.abort();
      stopFormSounds();
      navigation.goBack();
    };
    // A live render (started by "Form it", playing under the ritual or the Form beat) is never
    // one stray tap from being abandoned.
    if (generationRef.current.status === 'running') {
      leaveConfirmOpenRef.current = true;
      Alert.alert(
        'Leave while your Anchor forms?',
        'It is being rendered right now. Leaving stops it.',
        [
          { text: 'Stay', style: 'cancel', onPress: () => { leaveConfirmOpenRef.current = false; } },
          { text: 'Leave', style: 'destructive', onPress: () => { leaveConfirmOpenRef.current = false; leave(); } },
        ],
        { cancelable: true, onDismiss: () => { leaveConfirmOpenRef.current = false; } }
      );
      return;
    }
    leave();
  }, [formBackLocked, navigation, sealing, stopFormSounds]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (sealing || formBackLocked) return true;
      goBack();
      return true;
    });
    return () => subscription.remove();
  }, [formBackLocked, goBack, sealing]);

  // ---- draw handlers ------------------------------------------------------------------------

  const onStrokeStart = useCallback((point: DrawnPoint) => {
    padRef.current.current = [point];
    setPadVersion((v) => v + 1);
  }, []);
  const onStrokeMove = useCallback((point: DrawnPoint) => {
    padRef.current.current?.push(point);
  }, []);
  const onStrokeEnd = useCallback(() => {
    const stroke = padRef.current.current;
    padRef.current.current = null;
    if (stroke && stroke.length >= 2) padRef.current.strokes = [...padRef.current.strokes, stroke];
    setPadVersion((v) => v + 1);
  }, []);
  const undoStroke = useCallback(() => {
    padRef.current.strokes = padRef.current.strokes.slice(0, -1);
    setPadVersion((v) => v + 1);
  }, []);
  const clearStrokes = useCallback(() => {
    padRef.current.strokes = [];
    padRef.current.current = null;
    setPadVersion((v) => v + 1);
  }, []);

  // ---- render -------------------------------------------------------------------------------

  const heroStrokes = built?.context.hero.strokes ?? [];
  const showStyle = phase === 'style' || phase === 'pickStyle';
  const showDraw = phase === 'draw';
  const showChoose = phase === 'sweep' || phase === 'dissolve' || phase === 'choose';
  // In the Form beat a live render hides the back arrow until the slow caption (then it asks first).
  const backHidden = phase === 'form' && generation.status === 'running' && formBackLocked;
  const slowRetryVisible =
    // DEFERRED: ref-only threshold never scheduled a render at 45 seconds.
    phase === 'form' && generation.status === 'running' && formRetryReady;

  // Keep the header off the status bar on devices where the design's 34 px would collide.
  const headerShift = Math.max(0, (insets.top - (layout.offsetY + 30 * layout.scale)) / layout.scale);

  return (
    <View ref={rootRef} onLayout={measureRoot} style={styles.root} testID="anchor-creation-flow" collapsable={false}>
      <StatusBar style="dark" />

      {built && fonts ? (
        <FlowCanvas
          fonts={fonts}
          context={built.context}
          layout={layout}
          getFrame={getFrame}
          onFirstFrame={claimIntentionGlyphs}
          uiClock={uiClock}
        />
      ) : null}

      {/* The Intention screen's chrome, fading away as the words glide. */}
      {built && ghostVisible && field ? (
        <IntentionGhost
          fieldHeight={params.fieldFrame?.height ?? 80}
          count={params.intentionText.length}
          reduceMotion={reduceMotion}
          tip={params.focusAreaId ? focusAreaById(params.focusAreaId).tip : undefined}
        />
      ) : null}

      <View
        style={[
          styles.design,
          {
            left: layout.offsetX,
            top: layout.offsetY,
            transform: [{ scale: layout.scale }],
          },
        ]}
        pointerEvents="box-none"
      >
        <Animated.View style={[{ transform: [{ translateY: headerShift }] }, headerFadeStyle]} pointerEvents="box-none">
          <FlowHeader
            beat={headerBeat}
            progress={headerProgress}
            labelAlpha={headerLabelAlpha}
            label={headerLabel}
            onBack={goBack}
            backDisabled={sealing}
            backHidden={backHidden}
          />
        </Animated.View>

        {showStyle && built ? (
          <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
            <StyleScene
              step={styleStep}
              strokes={heroStrokes}
              reduceMotion={reduceMotion}
              showGlyph={phase !== 'pickStyle'}
              onOpenAll={() => {
                playCreationSound('uiTap');
                styleStep.openSheet();
              }}
              onPick={() => undefined}
            />
          </View>
        ) : null}

        {showDraw ? (
          <>
            <DrawPad
              enabled={drawRiseRef.current > 0.6 || reduceMotion}
              onStrokeStart={onStrokeStart}
              onStrokeMove={onStrokeMove}
              onStrokeEnd={onStrokeEnd}
            />
            <DrawControls
              hasStrokes={padRef.current.strokes.length > 0}
              canFinish={drawnLength >= MIN_DRAWN_LENGTH}
              onUndo={undoStroke}
              onClear={clearStrokes}
              onDone={finishDrawing}
            />
          </>
        ) : null}

        {phase === 'form' && generation.status === 'running' ? (
          <FormProgressOverlay progress={headerProgress} reduceMotion={reduceMotion} />
        ) : null}
        {phase === 'form' && generation.status === 'failed' ? (
          <FormFailure kind={generation.kind} onRetry={retryGeneration} onBackToStyle={backToStyle} />
        ) : null}
        {slowRetryVisible ? <SlowRetry onRetry={retryGeneration} /> : null}

        {showChoose && forms.length > 0 ? (
          <Animated.View style={[StyleSheet.absoluteFill, chooseFade]} pointerEvents="box-none">
            <ChooseScene
              controller={choose}
              forms={forms}
              styleName={styleName}
              intentionText={params.intentionText}
              reduceMotion={reduceMotion}
              showSheen={phase === 'choose'}
              holdHint={choose.holdActive ? 'holding' : 'idle'}
            />
          </Animated.View>
        ) : null}

        {saveWaiting ? <View style={styles.saveHairline} accessibilityLabel="Saving" /> : null}
      </View>

      <FpsProbe />
      <DailyReminderPrompt visible={reminderCardVisible} variant="first_anchor" onDismiss={handleReminderDismiss} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.creation.cream },
  design: {
    position: 'absolute',
    width: DESIGN.width,
    height: DESIGN.height,
    transformOrigin: 'top left',
  },
  saveHairline: {
    position: 'absolute',
    left: DESIGN.width / 2 - 60,
    width: 120,
    top: 410,
    height: 1,
    backgroundColor: colors.creation.ink,
    opacity: 0.5,
  },
});
