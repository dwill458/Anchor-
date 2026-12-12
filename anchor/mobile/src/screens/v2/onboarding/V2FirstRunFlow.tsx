import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { StatusBar } from 'expo-status-bar';
import { useCreationReduceMotion } from '@/hooks/useReduceMotionEnabled';
import { colors as paperColors } from '@/theme/colors';
import { useNavigation } from '@react-navigation/native';
import IntentionInputScreen from '@/screens/create/IntentionInputScreen';
import { V2SealedSaveScreen, type SaveKind } from './V2SealedSaveScreen';
import { V2OnboardingJourney } from './V2OnboardingJourney';
import { useFirstRunStore } from '@/stores/v2/firstRunStore';
import { useAnchorStore } from '@/stores/anchorStore';
import { useAuthStore } from '@/stores/authStore';
import { saveOnboardingContext } from '@/services/v2/onboardingContext';
import { logger } from '@/utils/logger';
import { colors } from '@/theme/v2';
import { isSpecificFocus } from '@/constants/v2/focusAreas';
import { useSettingsStore } from '@/stores/settingsStore';
import { useFirstAnchorFlowStore } from '@/stores/firstAnchorFlowStore';
import { seedV2DemoAnchor } from '@/utils/v2DevSeeder';
import { OnboardingAnalytics } from '@/services/v2/onboardingAnalytics';
import { BackupRecoverySubscreen } from '@/screens/settings/BackupRecoverySubscreen';
import { markHeroEntrancePlayed } from '@/components/v2/home/homeHeroPresence';

/** Welcome recedes (scale 1 → 0.97, opacity 1 → 0) over this long while Intention's paper shows through. */
export const WELCOME_EXIT_MS = 400;

const CREATION_STEPS = ['creation', 'intention', 'formation', 'anchor', 'expression'];

export function V2FirstRunFlow() {
  const navigation = useNavigation<any>();
  const user = useAuthStore((state) => state.user);
  const { draft, hydrated, setStep, bindAccount, markAnchorPersisted, markAuthCompleted, complete, reset } = useFirstRunStore();
  const prevStepRef = useRef<typeof draft.currentStep | undefined>(undefined);
  const [showRecovery, setShowRecovery] = useState(false);
  const reduceMotion = useCreationReduceMotion();

  // Welcome → Intention: Welcome stays mounted ON TOP (same element, same key) and recedes while
  // the Intention screen, already mounted beneath it, shows its warm paper; Intention's header,
  // field and starters then rise in (see IntentionInputScreen `entrance`). No hard cut.
  const [welcomeLeaving, setWelcomeLeaving] = useState(false);
  const [statusLight, setStatusLight] = useState(true);
  const intentionEntranceRef = useRef(false);
  const welcomeOut = useSharedValue(0);
  const welcomeStyle = useAnimatedStyle(() => ({
    opacity: 1 - welcomeOut.value,
    transform: [{ scale: reduceMotion ? 1 : 1 - 0.03 * welcomeOut.value }],
  }));
  const leaveWelcome = useCallback(() => {
    if (welcomeLeaving) return;
    intentionEntranceRef.current = true;
    setWelcomeLeaving(true);
    setStep('creation');
    welcomeOut.value = 0;
    welcomeOut.value = withTiming(1, { duration: reduceMotion ? 220 : WELCOME_EXIT_MS, easing: Easing.inOut(Easing.cubic) }, (finished) => {
      if (finished) runOnJS(setWelcomeLeaving)(false);
    });
  }, [reduceMotion, setStep, welcomeLeaving, welcomeOut]);
  // The status bar flips once, at the dissolve's midpoint, instead of popping with either screen.
  useEffect(() => {
    if (!welcomeLeaving) return;
    const timer = setTimeout(() => setStatusLight(false), (reduceMotion ? 220 : WELCOME_EXIT_MS) / 2);
    return () => clearTimeout(timer);
  }, [reduceMotion, welcomeLeaving]);

  useEffect(() => {
    if (!hydrated) return;
    if (draft.accountId && draft.accountId !== user?.id) { reset(); return; }
    if (user?.id && user.hasCompletedOnboarding) {
      // Entitlement gates creation/finalization; bypassing onboarding never deletes saved drafts.
      OnboardingAnalytics.bypassed('returning_user');
      navigation.reset({ index: 0, routes: [{ name: 'V2DevelopmentHome' }] });
      return;
    }
    if (draft.currentStep === 'complete') {
      if (!user && !useAuthStore.getState().isGuest) reset();
      else {
        OnboardingAnalytics.bypassed('already_complete');
        navigation.reset({ index: 0, routes: [{ name: 'V2DevelopmentHome' }] });
      }
      return;
    }
    // A relaunch on the save step needs the Anchor it is saving; without it, make one.
    if (draft.currentStep === 'auth' && !user && !useAuthStore.getState().pendingFirstAnchorDraft) setStep('creation');
  }, [setStep, draft.accountId, draft.currentStep, hydrated, navigation, reset, user]);

  useEffect(() => {
    if (!hydrated) return;
    const isBeingBypassed = Boolean(user?.id && user.hasCompletedOnboarding)
      || (draft.currentStep === 'complete' && (user || useAuthStore.getState().isGuest));
    if (isBeingBypassed) return;
    const step = draft.currentStep;
    if (prevStepRef.current === undefined) {
      OnboardingAnalytics.started(step);
      OnboardingAnalytics.stepChanged(undefined, step);
    } else {
      OnboardingAnalytics.stepChanged(prevStepRef.current, step);
    }
    prevStepRef.current = step;
  }, [hydrated, draft.currentStep]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background' && hydrated && draft.currentStep !== 'complete') {
        OnboardingAnalytics.backgrounded(draft.currentStep);
      }
    });
    return () => subscription?.remove();
  }, [draft.currentStep, hydrated]);

  if (!hydrated) return <View style={styles.loading}><Text style={styles.loadingText}>Restoring your progress…</Text></View>;
  if (showRecovery) return <BackupRecoverySubscreen onBack={() => setShowRecovery(false)} />;
  if (draft.currentStep === 'complete') return <View style={styles.loading} />;

  if (draft.currentStep === 'auth' || draft.currentStep === 'vision' || draft.currentStep === 'focus') {
    // The Anchor is already safe on this device. An account is an upgrade, never a gate.
    return <V2SealedSaveScreen
      initialSaved={user && draft.anchorPersisted && !useAuthStore.getState().pendingFirstAnchorDraft ? 'account' : null}
      onBack={() => setStep('creation')}
      onAccountReady={async (signedIn) => {
        if (useAuthStore.getState().pendingFirstAnchorDraft) {
          const finalized = await useAuthStore.getState().finalizePendingFirstAnchorDraft();
          if (!finalized) throw new Error(useAuthStore.getState().pendingFirstAnchorError ?? 'Your first Anchor has not finished saving. Try again.');
        }
        useAuthStore.getState().setIsGuest(false);
        bindAccount(signedIn.id);
        try {
          await saveOnboardingContext(useFirstRunStore.getState().draft);
        } catch (contextError) {
          logger.warn('[V2FirstRunFlow] Could not save onboarding context', contextError);
        }
        markAnchorPersisted();
        markAuthCompleted();
      }}
      // Guest: the Anchor stays in the local vault with its pending draft; signing in later from
      // Settings uploads it. isGuest is what keeps the next launch from replaying onboarding.
      onContinueWithout={() => {
        const auth = useAuthStore.getState();
        auth.setIsGuest(true);
        if (auth.pendingFirstAnchorDraft) auth.setPendingFirstAnchorDraft({ ...auth.pendingFirstAnchorDraft, requiresAccountGate: false });
      }}
      onContinue={(kind: SaveKind) => {
        OnboardingAnalytics.completed(kind === 'account' ? 'account' : 'guest');
        useFirstAnchorFlowStore.getState().clearDraft();
        useAuthStore.getState().completeOnboarding();
        complete();
        // The person has just watched this Anchor being sealed: Home shows it finished on its first
        // frame instead of replaying the cold-start entrance (an empty paper disc, then a fade-in).
        markHeroEntrancePlayed();
        navigation.reset({ index: 0, routes: [{ name: 'V2DevelopmentHome' }] });
      }}
    />;
  }

  const creationStep = CREATION_STEPS.includes(draft.currentStep);
  const showJourney = !creationStep || welcomeLeaving;
  return (
    <View style={creationStep ? styles.paper : styles.fill}>
      {creationStep ? (
        <IntentionInputScreen
          key="intention"
          fromOnboarding
          entrance={intentionEntranceRef.current}
          onBack={() => setStep(draft.focusCategory ? 'motivation' : 'welcome')}
          // The one onboarding answer names the Anchor's category. "Something else" maps to
          // Custom (user declined to pick), so the words decide and fall back to Desire if unmatched.
          chosenCategory={isSpecificFocus(draft.focusCategory) ? draft.focusCategory : undefined}
        />
      ) : null}
      {showJourney ? (
        <Animated.View key="journey" style={[StyleSheet.absoluteFill, welcomeLeaving ? welcomeStyle : null]} pointerEvents={welcomeLeaving ? 'none' : 'auto'}>
          <V2OnboardingJourney
            onSignIn={() => navigation.navigate('V2Auth', { initialMode: 'signin' })}
            onCreate={leaveWelcome}
            onRestore={() => setShowRecovery(true)}
            onDevSkip={() => {
              useFirstAnchorFlowStore.getState().clearDraft();
              useAuthStore.getState().setHasCompletedOnboarding(true);
              useSettingsStore.getState().setDeveloperSkipOnboardingEnabled(true);
              navigation.reset({ index: 0, routes: [{ name: 'V2DevelopmentHome' }] });
            }}
            onDevSeed={() => {
              useFirstAnchorFlowStore.getState().clearDraft();
              seedV2DemoAnchor();
              navigation.reset({ index: 0, routes: [{ name: 'V2DevelopmentHome' }] });
            }}
          />
        </Animated.View>
      ) : null}
      {welcomeLeaving ? <StatusBar style={statusLight ? 'light' : 'dark'} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, paper: { flex: 1, backgroundColor: paperColors.creation.cream }, loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }, loadingText: { color: colors.text.primary, fontSize: 16 } });
