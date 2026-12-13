import { create } from 'zustand';
import { persist, createJSONStorage, StateStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { sqlCipherEnabled } from '@/storage/sqlcipher/persistence';
import * as SecureStore from 'expo-secure-store';
import {
  encryptedPersistStorage,
  readSecureValue,
  writeSecureValue,
} from './encryptedPersistStorage';
import { perfLog } from '@/utils/perfDiagnostics';
import type {
  Anchor,
  ApiResponse,
  PendingFirstAnchorDraft,
  PendingFirstAnchorMutation,
  ProfileData,
  User,
} from '@/types';
import { apiClient, fetchCompleteProfile, ApiClientError, type AccountBoundRequestConfig } from '@/services/ApiClient';
import { AnalyticsService } from '@/services/AnalyticsService';
import { AuthService } from '@/services/AuthService';
import { clearNotificationSession } from '@/services/NotificationSessionService';
import {
  saveAnchorSnapshot,
  saveProfileSnapshot,
  saveSessionSnapshot,
} from '@/services/UserLocalStateService';
import { useAnchorStore } from '@/stores/anchorStore';
import { useProfileStore } from '@/stores/profileStore';
import { useSessionStore } from '@/stores/sessionStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useSubscriptionStore } from '@/stores/subscriptionStore';
import { useTeachingStore } from '@/stores/teachingStore';
import { useVisualizationSceneStore } from '@/stores/visualizationSceneStore';
import { purgeChartCacheForAccount, useCourseStore } from '@/stores/courseStore';
import { useNavigationResumeStore } from '@/stores/navigationResumeStore';
import { useFirstRunStore } from '@/stores/v2/firstRunStore';
import { calculateStreak } from '@/utils/streakHelpers';
import {
  createDeveloperMasterUser,
  DEVELOPER_MASTER_ACCOUNT_TOKEN,
} from '@/utils/developerMasterAccount';
import { logger } from '@/utils/logger';
import { buildRecoveredChargeState } from '@/utils/anchorPriming';

type StabilizeStats = {
  stabilizesTotal: number;
  stabilizeStreakDays: number;
  lastStabilizeAt: Date | null;
};

type StabilizeCompletionFlags = {
  sameDay: boolean;
  reset: boolean;
  incremented: boolean;
};

const toDateOrNull = (value: Date | string | null | undefined): Date | null => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const getDayDiffLocal = (now: Date, last: Date | string | null | undefined): number | null => {
  const lastDate = toDateOrNull(last);
  if (!lastDate) return null;

  const nowDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const lastDay = new Date(
    lastDate.getFullYear(),
    lastDate.getMonth(),
    lastDate.getDate()
  ).getTime();
  const diff = Math.round((nowDay - lastDay) / 86400000);
  return diff < 0 ? 0 : diff;
};

const applyStabilizeCompletion = (
  prev: StabilizeStats,
  now: Date = new Date()
): { next: StabilizeStats; flags: StabilizeCompletionFlags } => {
  const diff = getDayDiffLocal(now, prev.lastStabilizeAt);
  const sameDay = diff === 0;
  const reset = diff !== null && diff > 1;

  let nextStreakDays = prev.stabilizeStreakDays;
  if (diff === null) {
    nextStreakDays = 1;
  } else if (sameDay) {
    nextStreakDays = Math.max(1, prev.stabilizeStreakDays);
  } else if (diff === 1) {
    nextStreakDays = prev.stabilizeStreakDays + 1;
  } else {
    nextStreakDays = 1;
  }

  return {
    next: {
      stabilizesTotal: prev.stabilizesTotal + 1,
      stabilizeStreakDays: nextStreakDays,
      lastStabilizeAt: now,
    },
    flags: {
      sameDay,
      reset,
      incremented: true,
    },
  };
};

/**
 * Legacy auth persistence stored the JSON payload in AsyncStorage and only the
 * token in SecureStore. Migrate that split format into the encrypted chunked
 * SecureStore payload on first read, then keep auth persistence off plaintext
 * storage entirely.
 */
const LEGACY_SECURE_KEYS = ['token'] as const;
const ANCHOR_VAULT_STORAGE_KEY = 'anchor-vault-storage';
const ANCHOR_SESSION_STORAGE_KEY = 'anchor-session-storage';
const CACHED_USER_KEY = 'anchor:cached_user';
const RECOVERY_DUMP_MARKER_KEY = '@anchor_recovery_dump_complete';
const RECOVERY_DUMP_VAULT_KEY = '@anchor_recovery_dump_vault';

let inFlightFinalizePendingFirstAnchor: {
  userId: string;
  draftId: string;
  accountRevision: number;
  token: string | null;
  promise: Promise<boolean> | null;
} | null = null;

const createClearedPendingFirstAnchorState = () => {
  inFlightFinalizePendingFirstAnchor = null;
  return {
    shouldRedirectToCreation: false,
    pendingForgeIntent: null,
    pendingForgeResumeTarget: null,
    pendingFirstAnchorDraft: null,
    pendingFirstAnchorMutations: [] as PendingFirstAnchorMutation[],
    isFinalizingPendingFirstAnchor: false,
    pendingFirstAnchorError: null,
  };
};

function pendingAccountHandoff(state: AuthState, nextUserId: string | null): Partial<AuthState> {
  const previousUserId = state.user?.id ?? null;
  if (previousUserId === nextUserId) return {};
  const saved = { ...state.pendingFirstAnchorAccounts };
  if (state.pendingFirstAnchorDraft) saved[previousUserId ?? 'guest'] = {
    draft: state.pendingFirstAnchorDraft, mutations: state.pendingFirstAnchorMutations,
  };
  else if (previousUserId) delete saved[previousUserId];
  let incoming = nextUserId ? saved[nextUserId] : undefined;
  const boundGuestOwner = saved.guest && (saved.guest.draft.ownerUserId ??
    useAnchorStore.getState().guestTransfers[saved.guest.draft.tempAnchorId]);
  if (!previousUserId && nextUserId && saved.guest &&
    (!boundGuestOwner || boundGuestOwner === nextUserId)) {
    incoming = { ...saved.guest, draft: { ...saved.guest.draft, ownerUserId: nextUserId } };
    saved[nextUserId] = incoming;
    delete saved.guest;
  }
  return { ...createClearedPendingFirstAnchorState(), pendingFirstAnchorAccounts: saved,
    pendingFirstAnchorDraft: incoming?.draft ?? null, pendingFirstAnchorMutations: incoming?.mutations ?? [] };
}

let lastAppliedAnalyticsUserId: string | null = null;

function applyUserToSubscriptionStore(
  user: User | null,
  options?: { reason?: 'logout' | 'account_switch' | 'rehydrate' }
): void {
  const subscription = useSubscriptionStore.getState();
  if (!user) {
    subscription.resetForAccount();
  }
  subscription.setRemoteCompedAccess(user?.isComped === true);
  subscription.setLegacyMigrationAccess?.(user?.legacyMigrationAccess === true);

  // RevenueCat owns billing access. Profile updates only bind comped access and
  // report the server projection; legacy trial dates never grant client access.
  if (!user) {
    const isExplicitReset =
      options?.reason === 'logout' || options?.reason === 'account_switch';
    if (lastAppliedAnalyticsUserId !== null || isExplicitReset) {
      lastAppliedAnalyticsUserId = null;
      AnalyticsService.reset({
        forceReset: isExplicitReset,
        reason: options?.reason ?? 'logout',
      });
    }
    return;
  }

  lastAppliedAnalyticsUserId = user.id;
  AnalyticsService.identify(user.id, {
    subscriptionStatus: user.subscriptionStatus,
    is_comped: user.isComped === true,
    converted: false,
    totalAnchorsCreated: user.totalAnchorsCreated,
    currentStreak: user.currentStreak,
  });
}

async function readLegacyAuthStorage(name: string): Promise<string | null> {
  const baseData = await AsyncStorage.getItem(name);
  const legacyToken = await SecureStore.getItemAsync(`${name}_token`);

  if (!baseData) {
    if (legacyToken) {
      await SecureStore.deleteItemAsync(`${name}_token`);
    }
    return null;
  }

  try {
    const parsed = JSON.parse(baseData);
    if (legacyToken) {
      parsed.state = {
        ...parsed.state,
        token: legacyToken,
      };
    }

    const migratedValue = JSON.stringify(parsed);
    await writeSecureValue(name, migratedValue);
    await AsyncStorage.removeItem(name);
    await Promise.all(
      LEGACY_SECURE_KEYS.map((key) => SecureStore.deleteItemAsync(`${name}_${key}`))
    );
    return migratedValue;
  } catch (error) {
    logger.error('Failed to migrate legacy auth storage data:', error);
    return null;
  }
}

const authWriteCounts = new Map<string, number>();
const encryptedAuthStorage: StateStorage = {
  getItem: async (name: string): Promise<string | null> => {
    const startedAt = Date.now();
    try {
      const secureValue = await readSecureValue(name);
      if (secureValue != null) {
        perfLog('persist-getItem', { key: name, ms: Date.now() - startedAt, payloadChars: secureValue.length });
        return secureValue;
      }

      const legacyValue = await readLegacyAuthStorage(name);
      perfLog('persist-getItem', { key: name, ms: Date.now() - startedAt, payloadChars: legacyValue?.length ?? 0, source: legacyValue ? 'legacy-migration' : 'empty' });
      return legacyValue;
    } catch (error) {
      logger.error('Failed to read auth storage data:', error);
      const legacyValue = await readLegacyAuthStorage(name);
      perfLog('persist-getItem', { key: name, ms: Date.now() - startedAt, payloadChars: legacyValue?.length ?? 0, source: 'legacy-fallback' });
      return legacyValue;
    }
  },
  setItem: async (name: string, value: string): Promise<void> => {
    const count = (authWriteCounts.get(name) ?? 0) + 1;
    authWriteCounts.set(name, count);
    const startedAt = Date.now();
    perfLog('persist-setItem', { key: name, count, payloadChars: value.length, chunks: Math.max(1, Math.ceil(value.length / 1800)) });
    try {
      await writeSecureValue(name, value);
      await AsyncStorage.removeItem(name);
      await Promise.all(
        LEGACY_SECURE_KEYS.map((key) => SecureStore.deleteItemAsync(`${name}_${key}`))
      );
      perfLog('persist-setItem-settled', { key: name, count, ms: Date.now() - startedAt, payloadChars: value.length });
    } catch (error) {
      logger.error('Failed to save auth storage data:', error);
      throw error;
    }
  },
  removeItem: async (name: string): Promise<void> => {
    const startedAt = Date.now();
    await encryptedPersistStorage.removeItem(name);
    await Promise.all(
      LEGACY_SECURE_KEYS.map((key) => SecureStore.deleteItemAsync(`${name}_${key}`))
    );
    perfLog('persist-removeItem', { key: name, ms: Date.now() - startedAt });
  },
};

/**
 * Onboarding segment type
 */
export type OnboardingSegment = 'athlete' | 'entrepreneur' | 'wellness';

function normalizeAnchorDate(value?: Date | string | null): Date | undefined {
  if (!value) return undefined;
  return value instanceof Date ? value : new Date(value);
}

function normalizeAnchor(anchor: Anchor): Anchor {
  return {
    ...anchor,
    createdAt: normalizeAnchorDate(anchor.createdAt) ?? new Date(),
    updatedAt: normalizeAnchorDate(anchor.updatedAt) ?? new Date(),
    chargedAt: normalizeAnchorDate(anchor.chargedAt),
    firstChargedAt: normalizeAnchorDate(anchor.firstChargedAt),
    ignitedAt: normalizeAnchorDate(anchor.ignitedAt),
    lastActivatedAt: normalizeAnchorDate(anchor.lastActivatedAt),
    releasedAt: normalizeAnchorDate(anchor.releasedAt),
    archivedAt: normalizeAnchorDate(anchor.archivedAt),
  };
}

function mergeServerAnchor(existing: Anchor, incoming: Partial<Anchor>): Anchor {
  return normalizeAnchor({
    ...existing,
    ...incoming,
    isCharged: incoming.isCharged ?? existing.isCharged,
    chargeCount: incoming.chargeCount ?? existing.chargeCount,
    activationCount: incoming.activationCount ?? existing.activationCount,
    chargedAt: normalizeAnchorDate(incoming.chargedAt) ?? existing.chargedAt,
    firstChargedAt: normalizeAnchorDate(incoming.firstChargedAt) ?? existing.firstChargedAt,
    ignitedAt: normalizeAnchorDate(incoming.ignitedAt) ?? existing.ignitedAt,
    lastActivatedAt: normalizeAnchorDate(incoming.lastActivatedAt) ?? existing.lastActivatedAt,
  } as Anchor);
}

function matchesPendingDraftAnchor(
  anchor: Anchor,
  tempAnchorId: string,
  backendAnchorId?: string
): boolean {
  return (
    anchor.id === tempAnchorId ||
    anchor.localId === tempAnchorId ||
    (backendAnchorId != null && (anchor.id === backendAnchorId || anchor.localId === backendAnchorId))
  );
}

function buildAnchorCreatePayload(anchor: Anchor) {
  return {
    intentionText: anchor.intentionText,
    category: anchor.category,
    distilledLetters: anchor.distilledLetters,
    baseSigilSvg: anchor.baseSigilSvg,
    structureVariant: anchor.structureVariant,
    reinforcedSigilSvg: anchor.reinforcedSigilSvg,
    reinforcementMetadata: anchor.reinforcementMetadata,
    enhancedImageUrl: anchor.enhancedImageUrl,
    enhancementMetadata: anchor.enhancementMetadata,
    ...(anchor.enhancementMetadata?.creationSessionId && (!anchor.enhancedImageUrl || anchor.enhancementMetadata.selectedOptionId) ? {
      creationSessionId: anchor.enhancementMetadata.creationSessionId,
      ...(!anchor.enhancedImageUrl ? { keepOriginal: true } : { selectedOptionId: anchor.enhancementMetadata.selectedOptionId }),
    } : {}),
    mantraText: anchor.mantraText,
    mantraPronunciation: anchor.mantraPronunciation,
    mantraAudioUrl: anchor.mantraAudioUrl,
  };
}

function getNextPendingMutationIndex(
  mutations: PendingFirstAnchorMutation[],
  startIndex: number
): number {
  let nextIndex = startIndex;

  while (nextIndex < mutations.length && mutations[nextIndex]?.type === 'create_anchor') {
    nextIndex += 1;
  }

  return nextIndex;
}

function isMockAuthToken(token: string | null | undefined): boolean {
  return typeof token === 'string' && (token === 'mock-jwt-token' || token.startsWith('mock-'));
}

/**
 * Authentication state interface
 */
interface AuthState {
  /** Process-local fence for async work; never persisted. */
  accountRevision: number;
  // State
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  hasCompletedOnboarding: boolean;
  onboardingSegment: OnboardingSegment | null;
  shouldRedirectToCreation: boolean;
  anchorCount: number;
  pendingForgeIntent: string | null;
  pendingForgeResumeTarget: string | null;
  pendingFirstAnchorDraft: PendingFirstAnchorDraft | null;
  pendingFirstAnchorMutations: PendingFirstAnchorMutation[];
  pendingFirstAnchorAccounts: Record<string, { draft: PendingFirstAnchorDraft; mutations: PendingFirstAnchorMutation[] }>;
  isFinalizingPendingFirstAnchor: boolean;
  pendingFirstAnchorError: string | null;

  // NEW: Profile caching fields
  profileData: ProfileData | null;
  profileLastFetched: number | null;

  // Offline mode
  isOfflineMode: boolean;

  // Guest mode
  isGuest: boolean;

  // Actions
  setUser: (user: User | null) => void;
  setToken: (token: string | null) => void;
  setLoading: (loading: boolean) => void;
  setSession: (user: User, token: string) => void;
  completeOnboarding: () => void;
  setAuthenticated: (isAuthenticated: boolean) => void;
  setHasCompletedOnboarding: (completed: boolean) => void;
  setOnboardingSegment: (segment: OnboardingSegment) => void;
  setShouldRedirectToCreation: (should: boolean) => void;
  incrementAnchorCount: () => void;
  enableDeveloperMasterAccount: () => void;
  setPendingForgeIntent: (intent: string | null) => void;
  clearPendingForgeIntent: () => void;
  setPendingForgeResumeTarget: (target: string | null) => void;
  clearPendingForgeResumeTarget: () => void;
  setPendingFirstAnchorDraft: (draft: PendingFirstAnchorDraft | null) => void;
  enqueuePendingFirstAnchorMutation: (mutation: PendingFirstAnchorMutation) => void;
  clearPendingFirstAnchorState: () => void;
  clearPendingFirstAnchorError: () => void;
  finalizePendingFirstAnchorDraft: () => Promise<boolean>;
  setOfflineMode: (offline: boolean) => void;
  setIsGuest: (value: boolean) => void;
  signOut: (shouldContinue?: () => boolean) => Promise<void>;

  // NEW: Profile actions
  fetchProfile: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  clearProfile: () => void;

  // Streak
  computeStreak: () => void;

  // Wallpaper prompt
  wallpaperPromptSeen: boolean;
  setWallpaperPromptSeen: (seen: boolean) => void;

  // Stabilize (Practice)
  recordStabilize: (anchorId: string) => Promise<{
    sameDay: boolean;
    reset: boolean;
    incremented: boolean;
  }>;
}

/**
 * Authentication store with encrypted persistence
 */
export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      // Initial state
      accountRevision: 0,
      user: null,
      token: null,
      isAuthenticated: false,
      isLoading: false,
      hasCompletedOnboarding: false,
      onboardingSegment: null,
      shouldRedirectToCreation: false,
      anchorCount: 0,
      pendingForgeIntent: null,
      pendingForgeResumeTarget: null,
      pendingFirstAnchorDraft: null,
      pendingFirstAnchorMutations: [],
      pendingFirstAnchorAccounts: {},
      isFinalizingPendingFirstAnchor: false,
      pendingFirstAnchorError: null,

      // NEW: Profile caching initial state
      profileData: null,
      profileLastFetched: null,
      wallpaperPromptSeen: false,
      isOfflineMode: false,
      isGuest: false,

      // Actions
      setUser: (user) => {
        const previousUserId = get().user?.id ?? null;
        const nextUserId = user?.id ?? null;
        const pendingHandoff = pendingAccountHandoff(get(), nextUserId);
        const isSwitchingAuthenticatedAccounts = Boolean(
          previousUserId && nextUserId && previousUserId !== nextUserId,
        );
        if (isSwitchingAuthenticatedAccounts || (!user && previousUserId)) {
          useTeachingStore.getState().reset();
        }
        if (previousUserId !== nextUserId) {
          if (previousUserId) {
            // Move reminders belong to the account that planned them: sign-out or a switch cancels them.
            void import('@/services/notifications/chartMoveReminders')
              .then((module) => module.cancelAllMoveReminders(previousUserId))
              .catch(() => undefined);
          }
          if (sqlCipherEnabled()) useSessionStore.getState().reset();
          inFlightFinalizePendingFirstAnchor = null;
          useCourseStore.getState().bindAccount(nextUserId);
          useSubscriptionStore.getState().resetForAccount();
          if (isSwitchingAuthenticatedAccounts || (previousUserId && !nextUserId)) {
            useTeachingStore.getState().reset();
          }
        }
        useAnchorStore.getState().bindAccount(nextUserId,
          nextUserId ? (previousUserId === nextUserId ? get().pendingFirstAnchorDraft : pendingHandoff.pendingFirstAnchorDraft)?.tempAnchorId : undefined);
        applyUserToSubscriptionStore(user, {
          reason: isSwitchingAuthenticatedAccounts
            ? 'account_switch'
            : previousUserId && !nextUserId
              ? 'logout'
              : undefined,
        });
        useProfileStore.getState().syncFromUser(user);
        set((state) => {
          const isSameAccount = state.user?.id === user?.id;
          const hasCompletedOnboarding = user
            ? Boolean(user.hasCompletedOnboarding)
            : false;

          const nextUser = user
            ? {
              ...user,
              hasCompletedOnboarding,
              isComped: user.isComped === true,
            }
            : null;
          const nextProfileData = isSameAccount && state.profileData && nextUser
            ? {
              ...state.profileData,
              user: {
                ...state.profileData.user,
                displayName: nextUser.displayName,
                profilePictureUrl: nextUser.profilePictureUrl ?? null,
                ...(nextUser.settings ? { settings: nextUser.settings } : {}),
              },
            }
            : isSameAccount
              ? state.profileData
              : null;

          return {
            user: nextUser,
            profileData: nextProfileData,
            isAuthenticated: !!user,
            accountRevision: state.accountRevision + (previousUserId !== nextUserId ? 1 : 0),
            hasCompletedOnboarding,
            // This prompt belongs to the account's first Anchor, not the device.
            // A new account must never inherit another account's "seen" state.
            wallpaperPromptSeen: isSameAccount ? state.wallpaperPromptSeen : false,
            ...pendingHandoff,
          };
        });
      },

      setToken: (token) =>
        set({
          token,
        }),

      setSession: (user, token) => {
        const previousUserId = get().user?.id ?? null;
        const pendingHandoff = pendingAccountHandoff(get(), user.id);
        const isSwitchingAuthenticatedAccounts = Boolean(
          previousUserId && previousUserId !== user.id,
        );
        if (isSwitchingAuthenticatedAccounts) {
          useTeachingStore.getState().reset();
        }
        if (previousUserId !== user.id) {
          if (sqlCipherEnabled()) useSessionStore.getState().reset();
          inFlightFinalizePendingFirstAnchor = null;
          useCourseStore.getState().bindAccount(user.id);
          useSubscriptionStore.getState().resetForAccount();
          if (isSwitchingAuthenticatedAccounts) {
            useTeachingStore.getState().reset();
          }
        }
        useAnchorStore.getState().bindAccount(user.id,
          (pendingHandoff.pendingFirstAnchorDraft ?? (previousUserId === user.id ? get().pendingFirstAnchorDraft : null))?.tempAnchorId);
        applyUserToSubscriptionStore(user, {
          reason: isSwitchingAuthenticatedAccounts ? 'account_switch' : undefined,
        });
        useProfileStore.getState().syncFromUser(user);
        set((state) => {
          const isSameAccount = state.user?.id === user.id;
          const hasCompletedOnboarding = Boolean(user.hasCompletedOnboarding);

          return {
            user: {
              ...user,
              hasCompletedOnboarding,
              isComped: user.isComped === true,
            },
            token,
            // A token refresh for the same account is not an account change; in-flight work that
            // cares about the token compares it explicitly.
            accountRevision: state.accountRevision + (previousUserId !== user.id ? 1 : 0),
            isAuthenticated: true,
            hasCompletedOnboarding,
            isLoading: false,
            // Keep the prompt state for a returning account, but reset it when
            // authentication establishes a different account on this device.
            wallpaperPromptSeen: isSameAccount ? state.wallpaperPromptSeen : false,
            ...pendingHandoff,
          };
        });
      },

      setLoading: (loading) =>
        set({
          isLoading: loading,
        }),

      completeOnboarding: () =>
        set({
          hasCompletedOnboarding: true,
        }),

      setAuthenticated: (isAuthenticated) =>
        set({
          isAuthenticated,
        }),

      setHasCompletedOnboarding: (hasCompletedOnboarding) =>
        set({
          hasCompletedOnboarding,
        }),

      setOnboardingSegment: (onboardingSegment) =>
        set({
          onboardingSegment,
        }),

      setShouldRedirectToCreation: (shouldRedirectToCreation) =>
        set({
          shouldRedirectToCreation,
        }),

      incrementAnchorCount: () =>
        set((state) => ({
          anchorCount: state.anchorCount + 1,
        })),

      enableDeveloperMasterAccount: () =>
        set((state) => {
          const developerUser = createDeveloperMasterUser({
            hasCompletedOnboarding: state.hasCompletedOnboarding,
            totalAnchorsCreated: Math.max(
              state.anchorCount,
              state.user?.totalAnchorsCreated ?? 0
            ),
            totalActivations: state.user?.totalActivations ?? 0,
            currentStreak: state.user?.currentStreak ?? 0,
            longestStreak: state.user?.longestStreak ?? 0,
            stabilizesTotal: state.user?.stabilizesTotal ?? 0,
            stabilizeStreakDays: state.user?.stabilizeStreakDays ?? 0,
            lastStabilizeAt: state.user?.lastStabilizeAt,
            createdAt: state.user?.createdAt ?? new Date(),
          });

          applyUserToSubscriptionStore(developerUser);

          return {
            user: developerUser,
            token: DEVELOPER_MASTER_ACCOUNT_TOKEN,
            isAuthenticated: true,
            isLoading: false,
            profileData: null,
            profileLastFetched: null,
          };
        }),

      setPendingForgeIntent: (pendingForgeIntent) =>
        set({
          pendingForgeIntent,
        }),

      clearPendingForgeIntent: () =>
        set({
          pendingForgeIntent: null,
        }),

      setPendingForgeResumeTarget: (pendingForgeResumeTarget) =>
        set({
          pendingForgeResumeTarget,
        }),

      clearPendingForgeResumeTarget: () =>
        set({
          pendingForgeResumeTarget: null,
        }),

      setPendingFirstAnchorDraft: (pendingFirstAnchorDraft) => {
        if (get().pendingFirstAnchorDraft?.tempAnchorId !== pendingFirstAnchorDraft?.tempAnchorId) {
          inFlightFinalizePendingFirstAnchor = null;
          set({ isFinalizingPendingFirstAnchor: false });
        }
        set({ pendingFirstAnchorDraft, pendingFirstAnchorError: null });
      },

      enqueuePendingFirstAnchorMutation: (mutation) =>
        set((state) => ({
          pendingFirstAnchorMutations: [...state.pendingFirstAnchorMutations, mutation],
        })),

      clearPendingFirstAnchorState: () =>
        set({
          ...createClearedPendingFirstAnchorState(),
        }),

      clearPendingFirstAnchorError: () =>
        set({
          pendingFirstAnchorError: null,
        }),

      setOfflineMode: (isOfflineMode) =>
        set({ isOfflineMode }),

      setIsGuest: (isGuest) =>
        set({ isGuest }),

      setWallpaperPromptSeen: (wallpaperPromptSeen) =>
        set({ wallpaperPromptSeen }),

      // NEW: Fetch profile with 5-minute cache TTL
      fetchProfile: async () => {
        try {
          const requestedUserId = get().user?.id ?? null;
          const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes
          const { profileLastFetched } = get();
          const now = Date.now();

          // Return cached data if still fresh
          if (profileLastFetched && (now - profileLastFetched) < CACHE_DURATION) {
            return;
          }

          const profileData = await fetchCompleteProfile();
          // A slow response from account A must not overwrite the active
          // account B after a switch or sign-out.
          if ((get().user?.id ?? null) !== requestedUserId) return;
          applyUserToSubscriptionStore(profileData.user);
          const hasCompletedOnboarding = Boolean(profileData.user.hasCompletedOnboarding);
          useProfileStore.getState().syncFromUser(profileData.user);
          set({
            profileData,
            profileLastFetched: now,
            user: {
              ...profileData.user,
              hasCompletedOnboarding,
              isComped: profileData.user.isComped === true,
            },
            hasCompletedOnboarding,
          });
        } catch (error) {
          logger.error('Failed to fetch profile:', error);
          throw error;
        }
      },

      // NEW: Force refresh profile (bypasses cache)
      refreshProfile: async () => {
        set({ profileLastFetched: null }); // Invalidate cache
        await get().fetchProfile();
      },

      // NEW: Clear profile data (on logout)
      clearProfile: () => {
        set({ profileData: null, profileLastFetched: null });
      },

      finalizePendingFirstAnchorDraft: async () => {
        const {
          pendingFirstAnchorDraft,
          pendingFirstAnchorMutations,
          user,
        } = get();

        if (!pendingFirstAnchorDraft) {
          return true;
        }

        if (!user?.id) return false;
        const initiatingUserId = user.id;
        const existingOperation = inFlightFinalizePendingFirstAnchor;
        if (existingOperation?.userId === initiatingUserId &&
            existingOperation.accountRevision === get().accountRevision &&
            existingOperation.token === get().token &&
            existingOperation.draftId === pendingFirstAnchorDraft.tempAnchorId) {
          return existingOperation.promise ?? false;
        }
        const operation = { userId: initiatingUserId, draftId: pendingFirstAnchorDraft.tempAnchorId,
          accountRevision: get().accountRevision,
          token: get().token,
          promise: null as Promise<boolean> | null };
        inFlightFinalizePendingFirstAnchor = operation;
        const initiatingToken = get().token;
        const isCurrentOperation = () =>
          inFlightFinalizePendingFirstAnchor === operation &&
          get().accountRevision === operation.accountRevision &&
          get().user?.id === initiatingUserId && get().token === initiatingToken &&
          get().pendingFirstAnchorDraft?.tempAnchorId === operation.draftId;
        const requestConfig: AccountBoundRequestConfig = {
          anchorAuthGuard: isCurrentOperation, anchorAuthToken: initiatingToken ?? undefined,
        };
        // Stable across retries/restarts; the real backend scopes replay by owner.
        const createIdempotencyKey = `${initiatingUserId}:first-anchor:${operation.draftId}`;

        const runFinalize = async (): Promise<boolean> => {
          if (!isCurrentOperation()) return false;
          set({
            isFinalizingPendingFirstAnchor: true,
            pendingFirstAnchorError: null,
          });

          try {
            AnalyticsService.markFirstAnchorAlreadyCreated?.();
            const anchorStore = useAnchorStore.getState();
            let localAnchor =
              anchorStore.getAnchorById(pendingFirstAnchorDraft.tempAnchorId) ??
              (pendingFirstAnchorDraft.backendAnchorId
                ? anchorStore.getAnchorById(pendingFirstAnchorDraft.backendAnchorId)
                : undefined);
            const relevantMutations = pendingFirstAnchorMutations.filter(
              (mutation) => mutation.tempAnchorId === pendingFirstAnchorDraft.tempAnchorId
            );

            if ((!localAnchor || localAnchor.userId !== initiatingUserId) && pendingFirstAnchorDraft.backendAnchorId) {
              const token = initiatingToken ?? await AuthService.getIdToken();
              if (!isCurrentOperation()) return false;
              if (!token) throw new Error('Sign in again to restore your first Anchor.');
              const ownershipConfig: AccountBoundRequestConfig = { ...requestConfig, anchorAuthToken: token };
              const confirmed = await apiClient.get<ApiResponse<Anchor>>(
                `/api/anchors/${encodeURIComponent(pendingFirstAnchorDraft.backendAnchorId)}`,
                ownershipConfig
              );
              if (!isCurrentOperation()) return false;
              const canonical = confirmed.data?.data;
              if (confirmed.data?.success && canonical?.id === pendingFirstAnchorDraft.backendAnchorId && canonical.userId === initiatingUserId) {
                localAnchor = localAnchor ? mergeServerAnchor(localAnchor, canonical) : normalizeAnchor({ ...canonical, localId: pendingFirstAnchorDraft.tempAnchorId });
              }
            }
            if (!localAnchor) throw new Error('Your first anchor draft could not be found.');
            if (localAnchor.userId !== initiatingUserId &&
                !['guest', 'guest-user', 'user-local', 'local-user'].includes(localAnchor.userId)) {
              throw new Error('Your first anchor draft belongs to another account.');
            }

            const subscriptionState = useSubscriptionStore.getState();
            const hasEntitlementAccess =
              subscriptionState.hasActiveEntitlement ||
              subscriptionState.remoteCompedAccess ||
              subscriptionState.legacyMigrationAccess ||
              user?.isComped === true ||
              user?.legacyMigrationAccess === true ||
              Boolean(user?.subscriptionStatus && user.subscriptionStatus !== 'free');
            const isLockedFreeUser =
              !hasEntitlementAccess &&
              Boolean(user?.freeAnchorConsumed || (user?.totalAnchorsCreated ?? 0) >= 1);
            if (isLockedFreeUser && !pendingFirstAnchorDraft.createAttempted && !pendingFirstAnchorDraft.backendAnchorId) {
              set({
                isFinalizingPendingFirstAnchor: false,
                pendingFirstAnchorError: 'CREATE_ANCHOR_FREE_LOCKED',
              });
              return false;
            }

            const idToken = await AuthService.getIdToken();
            if (!isCurrentOperation()) return false;
            if (!idToken) throw new Error('Sign in again to save your first anchor.');
            requestConfig.anchorAuthToken = initiatingToken ?? idToken;
            if (createIdempotencyKey.length > 200) throw new Error('First anchor reference is too long.');

            // Mock auth cannot reach the real backend. Clear the gate and keep the
            // locally created anchor so development and tests remain usable.
            if (isMockAuthToken(idToken)) {
              if (user?.id && localAnchor.userId !== user.id) {
                useAnchorStore.getState().updateAnchor(localAnchor.id, { userId: user.id });
              }
              await useAnchorStore.getState().flushPersistence();
              if (!isCurrentOperation()) return false;

              set((state) => ({
                pendingFirstAnchorDraft: null,
                pendingFirstAnchorMutations: [],
                isFinalizingPendingFirstAnchor: false,
                pendingFirstAnchorError: null,
                user: state.user
                  ? {
                    ...state.user,
                    totalAnchorsCreated: state.user.totalAnchorsCreated + 1,
                  }
                  : state.user,
                profileData: state.profileData
                  ? {
                    ...state.profileData,
                    user: {
                      ...state.profileData.user,
                      totalAnchorsCreated: state.profileData.user.totalAnchorsCreated + 1,
                    },
                  }
                  : state.profileData,
              }));

              return true;
            }

            const persistPendingDraftProgress = (updates: Partial<PendingFirstAnchorDraft>) => {
              set((state) => ({
                pendingFirstAnchorDraft:
                  state.pendingFirstAnchorDraft?.tempAnchorId === pendingFirstAnchorDraft.tempAnchorId
                    ? {
                      ...state.pendingFirstAnchorDraft,
                      ...updates,
                    }
                    : state.pendingFirstAnchorDraft,
              }));
            };

            let backendAnchorId = pendingFirstAnchorDraft.backendAnchorId;
            const createdInThisFinalization = !backendAnchorId;
            let serverAnchorCount: number | undefined;
            let nextPendingMutationIndex = pendingFirstAnchorDraft.nextPendingMutationIndex ?? 0;
            let finalizedAnchor = normalizeAnchor(
              backendAnchorId
                ? ({
                  ...localAnchor,
                  id: backendAnchorId,
                  localId: localAnchor.localId ?? pendingFirstAnchorDraft.tempAnchorId,
                  userId: user?.id ?? localAnchor.userId,
                } as Anchor)
                : localAnchor
            );

            if (!backendAnchorId) {
              persistPendingDraftProgress({ createAttempted: true });
              const createResponse = await apiClient.post<ApiResponse<Anchor>>(
                '/api/anchors',
                { ...buildAnchorCreatePayload(localAnchor), idempotencyKey: createIdempotencyKey },
                requestConfig
              );
              if (!isCurrentOperation()) return false;

              if (!createResponse.data?.success || !createResponse.data.data?.id) {
                throw new Error('We could not save your first anchor yet.');
              }

              backendAnchorId = createResponse.data.data.id;
              nextPendingMutationIndex = getNextPendingMutationIndex(relevantMutations, 0);
              finalizedAnchor = mergeServerAnchor(localAnchor, {
                ...createResponse.data.data,
                id: backendAnchorId,
                localId:
                  createResponse.data.data.localId ??
                  localAnchor.localId ??
                  pendingFirstAnchorDraft.tempAnchorId,
                userId: createResponse.data.data.userId ?? user?.id ?? localAnchor.userId,
              } as Partial<Anchor>);
              useAnchorStore.getState().applySyncedAnchor(pendingFirstAnchorDraft.tempAnchorId, finalizedAnchor);
              await useAnchorStore.getState().flushPersistence();
              if (!isCurrentOperation()) return false;

              persistPendingDraftProgress({
                backendAnchorId,
                nextPendingMutationIndex,
              });
            }

            for (let index = nextPendingMutationIndex; index < relevantMutations.length; index += 1) {
              if (!isCurrentOperation()) return false;
              const mutation = relevantMutations[index];

              if (mutation.type === 'create_anchor') {
                nextPendingMutationIndex = index + 1;
                persistPendingDraftProgress({ nextPendingMutationIndex });
                continue;
              }

              if (mutation.type === 'charge_anchor') {
                const chargeResponse = await apiClient.post<ApiResponse<Anchor>>(
                  `/api/anchors/${finalizedAnchor.id}/charge`,
                  {
                    chargeType: mutation.chargeType,
                    durationSeconds: mutation.durationSeconds,
                    idempotencyKey: mutation.idempotencyKey ?? `${createIdempotencyKey}:${index}` ,
                  },
                  requestConfig
                );
                if (!isCurrentOperation()) return false;

                if (!chargeResponse.data?.success || !chargeResponse.data.data) {
                  throw new Error('Your first anchor was created, but priming did not sync.');
                }

                finalizedAnchor = mergeServerAnchor(finalizedAnchor, chargeResponse.data.data as Partial<Anchor>);
                finalizedAnchor = mergeServerAnchor(
                  finalizedAnchor,
                  buildRecoveredChargeState(finalizedAnchor, new Date())
                );
                useAnchorStore.getState().applySyncedAnchor(pendingFirstAnchorDraft.tempAnchorId, finalizedAnchor);
                await useAnchorStore.getState().flushPersistence();
                if (!isCurrentOperation()) return false;
                nextPendingMutationIndex = index + 1;
                persistPendingDraftProgress({ nextPendingMutationIndex });
                continue;
              }

              if (mutation.type === 'activate_anchor') {
                const activationResponse = await apiClient.post<ApiResponse<Anchor>>(
                  `/api/anchors/${finalizedAnchor.id}/activate`,
                  {
                    activationType: mutation.activationType,
                    durationSeconds: mutation.durationSeconds,
                    idempotencyKey: mutation.idempotencyKey ?? `${createIdempotencyKey}:${index}` ,
                  },
                  requestConfig
                );
                if (!isCurrentOperation()) return false;

                if (!activationResponse.data?.success || !activationResponse.data.data) {
                  throw new Error('Your first anchor was created, but the prime session did not sync.');
                }

                finalizedAnchor = mergeServerAnchor(
                  finalizedAnchor,
                  activationResponse.data.data as Partial<Anchor>
                );
                useAnchorStore.getState().applySyncedAnchor(pendingFirstAnchorDraft.tempAnchorId, finalizedAnchor);
                await useAnchorStore.getState().flushPersistence();
                if (!isCurrentOperation()) return false;
                nextPendingMutationIndex = index + 1;
                persistPendingDraftProgress({ nextPendingMutationIndex });
              }
            }

            if (!isCurrentOperation()) return false;

            try {
              const profile = await apiClient.get<ApiResponse<User>>('/api/auth/me', requestConfig);
              if (!isCurrentOperation()) return false;
              const confirmed = profile.data?.data;
              if (profile.data?.success && confirmed?.id === initiatingUserId && Number.isInteger(confirmed.totalAnchorsCreated)) {
                serverAnchorCount = confirmed.totalAnchorsCreated;
              }
            } catch (error) {
              if (!isCurrentOperation()) return false;
              logger.warn('Could not refresh the confirmed Anchor count after saving.', error);
            }

            const latestAnchorStore = useAnchorStore.getState();
            const existingMatch = latestAnchorStore.anchors.some((anchor) =>
              matchesPendingDraftAnchor(anchor, pendingFirstAnchorDraft.tempAnchorId, finalizedAnchor.id)
            );
            let insertedFinalized = false;
            const nextAnchors = existingMatch
              ? latestAnchorStore.anchors.flatMap((anchor) => {
                if (!matchesPendingDraftAnchor(anchor, pendingFirstAnchorDraft.tempAnchorId, finalizedAnchor.id)) {
                  return [anchor];
                }
                if (insertedFinalized) {
                  return [];
                }
                insertedFinalized = true;
                return [finalizedAnchor];
              })
              : [finalizedAnchor, ...latestAnchorStore.anchors];
            latestAnchorStore.setAnchors(nextAnchors);

            if (
              latestAnchorStore.currentAnchorId === pendingFirstAnchorDraft.tempAnchorId ||
              latestAnchorStore.currentAnchorId === finalizedAnchor.id
            ) {
              latestAnchorStore.setCurrentAnchor(finalizedAnchor.id);
            }
            await useAnchorStore.getState().flushPersistence();
            if (!isCurrentOperation()) return false;

            set((state) => ({
              pendingFirstAnchorDraft: null,
              pendingFirstAnchorMutations: [],
              isFinalizingPendingFirstAnchor: false,
              pendingFirstAnchorError: null,
              user: state.user
                ? {
                  ...state.user,
                  totalAnchorsCreated: serverAnchorCount ?? (state.user.totalAnchorsCreated + (createdInThisFinalization ? 1 : 0)),
                }
                : state.user,
              profileData: state.profileData
                ? {
                  ...state.profileData,
                  user: {
                    ...state.profileData.user,
                    totalAnchorsCreated: serverAnchorCount ?? (state.profileData.user.totalAnchorsCreated + (createdInThisFinalization ? 1 : 0)),
                  },
                }
                : state.profileData,
            }));

            return true;
          } catch (error) {
            if (!isCurrentOperation()) return false;
            const isFreeLocked =
              (error instanceof ApiClientError && (error.code === 'CREATE_ANCHOR_FREE_LOCKED' || error.status === 403)) ||
              (error instanceof Error && (error.message.includes('CREATE_ANCHOR_FREE_LOCKED') || error.message.includes('Create more anchors with Pro')));
            const message = isFreeLocked
              ? 'CREATE_ANCHOR_FREE_LOCKED'
              : error instanceof Error
                ? error.message
                : 'We could not finish saving your first anchor.';

            logger.warn('Failed to finalize first anchor draft', error);
            set({
              isFinalizingPendingFirstAnchor: false,
              pendingFirstAnchorError: message,
            });
            return false;
          } finally {
            if (inFlightFinalizePendingFirstAnchor === operation) {
              inFlightFinalizePendingFirstAnchor = null;
              set({ isFinalizingPendingFirstAnchor: false });
            }
          }
        };

        // Install the promise before publishing finalizing state (subscribers may re-enter).
        operation.promise = Promise.resolve().then(runFinalize);
        return operation.promise;
      },

      computeStreak: () => {
        const { user } = get();
        if (!user) return;

        const anchors = useAnchorStore.getState().anchors;

        // If anchors haven't hydrated yet (empty store) but the user already
        // has a persisted streak, skip — computing against [] would reset the
        // streak to 0 incorrectly. computeStreak will run again after the next
        // session when anchors are fully loaded.
        if (anchors.length === 0 && (user.currentStreak ?? 0) > 0) return;

        // Use lastActivatedAt per anchor as the activation proxy (no full
        // activation history is stored client-side).
        const activationProxies = anchors
          .filter((a) => a.lastActivatedAt != null)
          .map((a) => ({ createdAt: a.lastActivatedAt as Date }));

        const { currentStreak, longestStreak } = calculateStreak(activationProxies);

        set((state) => ({
          user: state.user
            ? { ...state.user, currentStreak, longestStreak }
            : null,
        }));
      },

      recordStabilize: async (anchorId: string) => {
        const { user } = get();
        if (!user) {
          return { sameDay: false, reset: false, incremented: false };
        }

        const now = new Date();
        const lastStabilizeAt = toDateOrNull(user.lastStabilizeAt);

        const prev = {
          stabilizesTotal: user.stabilizesTotal ?? 0,
          stabilizeStreakDays: user.stabilizeStreakDays ?? 0,
          lastStabilizeAt,
        };

        const { next, flags } = applyStabilizeCompletion(prev, now);

        // Optimistic local update
        set((state) => ({
          user: state.user
            ? {
              ...state.user,
              stabilizesTotal: next.stabilizesTotal,
              stabilizeStreakDays: next.stabilizeStreakDays,
              lastStabilizeAt: next.lastStabilizeAt ?? undefined,
            }
            : null,
          profileData: state.profileData
            ? {
              ...state.profileData,
              user: {
                ...state.profileData.user,
                stabilizesTotal: next.stabilizesTotal,
                stabilizeStreakDays: next.stabilizeStreakDays,
                lastStabilizeAt: next.lastStabilizeAt ?? undefined,
              },
            }
            : null,
        }));

        try {
          const token = await AuthService.getIdToken();
          const isMockToken = isMockAuthToken(token);

          if (isMockToken) {
            return flags;
          }

          const response = await apiClient.post<ApiResponse<User>>('/api/practice/stabilize', {
            anchorId,
            completedAt: now.toISOString(),
            timezoneOffsetMinutes: now.getTimezoneOffset(),
            lastStabilizeTimezoneOffsetMinutes: lastStabilizeAt
              ? lastStabilizeAt.getTimezoneOffset()
              : null,
            stabilizeStreakDaysClient: next.stabilizeStreakDays,
          });

          const updatedUser = response.data?.data;
          if (response.data?.success && updatedUser) {
            const normalizedUpdatedUser: User = {
              ...updatedUser,
              isComped: updatedUser.isComped === true,
              createdAt: toDateOrNull(updatedUser.createdAt) ?? user.createdAt,
              stabilizesTotal: updatedUser.stabilizesTotal ?? next.stabilizesTotal,
              stabilizeStreakDays: updatedUser.stabilizeStreakDays ?? next.stabilizeStreakDays,
              lastStabilizeAt: toDateOrNull(updatedUser.lastStabilizeAt) ?? undefined,
            };

            applyUserToSubscriptionStore(normalizedUpdatedUser);

            set((state) => ({
              user: state.user ? { ...state.user, ...normalizedUpdatedUser } : normalizedUpdatedUser,
              profileData: state.profileData
                ? { ...state.profileData, user: { ...state.profileData.user, ...normalizedUpdatedUser } }
                : state.profileData,
            }));
          }
        } catch (error) {
          logger.warn('Failed to sync stabilize stats, saved locally only:', error);
        }

        return flags;
      },

      signOut: async (shouldContinue) => {
        if (shouldContinue && !shouldContinue()) return;
        const userId = get().user?.id;
        if (userId) {
          const profileState = useProfileStore.getState();
          const sessionState = useSessionStore.getState();
          const anchorState = useAnchorStore.getState();
          try {
            await Promise.all([
              saveAnchorSnapshot(userId, {
                anchors: anchorState.anchors,
                currentAnchorId: anchorState.currentAnchorId,
              }),
              saveProfileSnapshot(userId, {
                ownerUserId: profileState.ownerUserId,
                name: profileState.name,
                axiom: profileState.axiom,
                timezone: profileState.timezone,
                mono: profileState.mono,
                photo: profileState.photo,
                memberSince: profileState.memberSince,
              }),
              saveSessionSnapshot(userId, {
                lastSession: sessionState.lastSession,
                todayPractice: sessionState.todayPractice,
                weeklyPractice: sessionState.weeklyPractice,
                lastGraceDayUsedAt: sessionState.lastGraceDayUsedAt,
                sessionLog: sessionState.sessionLog,
                threadStrength: sessionState.threadStrength,
                totalSessionsCount: sessionState.totalSessionsCount,
                lastPrimedAt: sessionState.lastPrimedAt,
                weekHistory: sessionState.weekHistory,
                weekHistoryKey: sessionState.weekHistoryKey,
                primingHistory: sessionState.primingHistory,
                practiceHistory: sessionState.practiceHistory,
                journeyWeekStart: sessionState.journeyWeekStart,
                lastDecayDate: sessionState.lastDecayDate,
              }),
            ]);
          } catch (error) {
            logger.warn('Failed to preserve local user state before sign out', error);
            throw error;
          }
        }

        // Auth callbacks can overlap. If a different account was established
        // while the previous account's snapshots were being saved, the stale
        // sign-out must not clear the new account's stores or presenter.
        const currentUserId = get().user?.id;
        if (
          (currentUserId && currentUserId !== userId) ||
          (shouldContinue && !shouldContinue())
        ) {
          return;
        }

        applyUserToSubscriptionStore(null, { reason: 'logout' });
        useAnchorStore.getState().bindAccount(null);
        useAnchorStore.getState().hideActiveAnchors();
        useSessionStore.getState().reset();
        useTeachingStore.getState().reset();
        useVisualizationSceneStore.getState().clearActiveAccount();
        useProfileStore.getState().resetProfile();
        useSettingsStore.getState().bindSessionAudioDefaultsOwner(null);
        useCourseStore.getState().clearAccount(userId);
        useNavigationResumeStore.getState().setTarget(null);
        useNavigationResumeStore.getState().setChartDeepLink(null);
        try {
          useFirstRunStore.getState().reset();
        } catch {
          // Ignore if store not yet initialized
        }
        set({
          user: null,
          token: null,
          accountRevision: get().accountRevision + 1,
          isAuthenticated: false,
          hasCompletedOnboarding: false,
          isOfflineMode: false,
          anchorCount: 0,
          profileData: null,
          profileLastFetched: null,
          wallpaperPromptSeen: false,
          ...createClearedPendingFirstAnchorState(),
          ...pendingAccountHandoff(get(), null),
        });
        // Intentionally preserved: local trial cache is device-level/offline UX state.
        // Do not clear anchor-subscription-override-storage on account sign-out.
        void Promise.all([
          clearNotificationSession(),
          ...(userId ? [purgeChartCacheForAccount(userId)] : []),
          encryptedPersistStorage.removeItem(ANCHOR_SESSION_STORAGE_KEY),
          encryptedPersistStorage.removeItem(CACHED_USER_KEY),
          encryptedPersistStorage.removeItem('anchor:v2:first-run'),
          AsyncStorage.removeItem(RECOVERY_DUMP_MARKER_KEY),
          AsyncStorage.removeItem(RECOVERY_DUMP_VAULT_KEY),
        ]).catch((error) => {
          logger.warn('Failed to fully clear persisted local auth data on sign out', error);
        });
      },
    }),
    {
      name: 'anchor-auth-storage',
      storage: createJSONStorage(() => encryptedAuthStorage),
      onRehydrateStorage: () => (state, error) => {
        perfLog('store-hydration-finished', { store: 'auth', ok: !error, hasState: Boolean(state) });
        if (state) {
          useAnchorStore.getState().bindAccount(state.user?.id ?? null, state.pendingFirstAnchorDraft?.tempAnchorId);
          applyUserToSubscriptionStore(state.user, { reason: 'rehydrate' });
          // One-shot navigation flags should never survive an app restart.
          state.setShouldRedirectToCreation(false);
          // Not logged in: restart onboarding, unless the person chose to keep their Anchor on this
          // device at the save step. They finished onboarding as a guest and must not replay it.
          if (!state.user?.id && !(state.isGuest && state.hasCompletedOnboarding)) {
            state.hasCompletedOnboarding = false;
          }
          // Recompute streak immediately after store hydrates from disk
          state.computeStreak();
        }
      },

      // Only persist certain fields
      partialize: (state) => ({
        user: state.user,
        token: state.token,
        isAuthenticated: state.isAuthenticated,
        hasCompletedOnboarding: state.hasCompletedOnboarding,
        onboardingSegment: state.onboardingSegment,
        anchorCount: state.anchorCount,
        pendingFirstAnchorDraft: state.pendingFirstAnchorDraft,
        pendingFirstAnchorMutations: state.pendingFirstAnchorMutations,
        pendingFirstAnchorAccounts: state.pendingFirstAnchorAccounts,
        profileData: state.profileData,
        profileLastFetched: state.profileLastFetched,
        wallpaperPromptSeen: state.wallpaperPromptSeen,
        isGuest: state.isGuest,
      }),
    }
  )
);
