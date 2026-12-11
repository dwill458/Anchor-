import { CreationAuthError } from './CreationAuthError';
import { Image } from 'react-native';
import { warmUpBackend } from '@/services/backendWarmup';
import { AnalyticsEvents, AnalyticsService } from '@/services/AnalyticsService';
import { ErrorTrackingService } from '@/services/ErrorTrackingService';
import { FrictionAnalytics } from '@/services/FrictionAnalytics';
import { PerformanceMonitoring } from '@/services/PerformanceMonitoring';
import type { AIStyle, AnchorCategory, GeneratedVariation } from '@/types';
import { logger } from '@/utils/logger';
import { DEVELOPER_MASTER_ACCOUNT_ID } from '@/utils/developerMasterAccount';
import { selectedDevImageModel } from '@/stores/devImageModelStore';
import { generateAuthorizedAnchor } from '@/services/AnchorCreationSession';
import { useFirstAnchorFlowStore, flushFirstAnchorFlowDraft } from '@/stores/firstAnchorFlowStore';
import { captureCreationAuthContext } from '@/services/CreationAuthContext';

/**
 * The styling request, extracted from AIGeneratingScreen so the one-screen creation flow can
 * issue exactly the same call. AIGeneratingScreen itself is untouched and keeps its own copy.
 *
 * Request body shape, 180 s client timeout, error mapping and analytics names are the same.
 * Screen-level guards (account / entitlement) stay with the caller — they need hooks and
 * navigation.
 */

export const GENERATION_TIMEOUT_MS = 180_000;
export const ESTIMATED_PROGRESS_CAP = 94;

export type GenerationFailureKind = 'auth' | 'connection' | 'generic';

export class AnchorGenerationError extends Error {
  readonly kind: GenerationFailureKind;
  readonly code: 'firebase_auth_failed' | 'network_error' | 'ai_generation_timeout' | 'ai_generation_failed';

  constructor(
    message: string,
    kind: GenerationFailureKind,
    code: 'firebase_auth_failed' | 'network_error' | 'ai_generation_timeout' | 'ai_generation_failed'
  ) {
    super(message);
    this.name = 'AnchorGenerationError';
    this.kind = kind;
    this.code = code;
  }
}

export interface AnchorGenerationRequest {
  creationRequestKey?: string;
  /** `reinforcedSigilSvg || baseSigilSvg` — sent as-is; geometry is baked into the result. */
  sigilSvg: string;
  styleChoice: AIStyle;
  intentionText: string;
  category: AnchorCategory;
  generationAttempt: number;
  userId?: string;
  hasReinforcedSvg?: boolean;
  /** Aborts the request when the caller unmounts or leaves the Form phase. */
  signal?: AbortSignal;
}

export interface AnchorGenerationResult {
  variations: Array<string | GeneratedVariation>;
  prompt: string;
  negativePrompt: string;
  modelUsed: string;
  provider: string;
  controlMethod: string;
  generationTimeMs: number;
  reuseRequestId: string;
  passingCount: number;
}

export const isConnectionError = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false;
  return /network|fetch|connection|internet|offline|socket|timed?\s*out/i.test(error.message);
};

export { warmUpBackend };

/**
 * Same easing the generating screen uses: creeps toward the cap, never reaching it, until the
 * request resolves. Pure so the flow can drive its hairline from a timer.
 */
export function nextEstimatedProgress(previous: number): number {
  if (previous >= ESTIMATED_PROGRESS_CAP) return previous;
  return Math.min(
    ESTIMATED_PROGRESS_CAP,
    previous + Math.max(0.15, (ESTIMATED_PROGRESS_CAP - previous) * 0.035)
  );
}

export const AnchorGenerationService = {
  async generate(request: AnchorGenerationRequest): Promise<AnchorGenerationResult> {
    const context = captureCreationAuthContext();
    const devImageModel = selectedDevImageModel('anchor');
    const {
      sigilSvg,
      styleChoice,
      intentionText,
      category,
      generationAttempt,
      userId = `dev-user-${Date.now()}`,
      hasReinforcedSvg = false,
      signal,
    } = request;

    const trace = PerformanceMonitoring.startTrace('ai_enhance', {
      style_choice: styleChoice,
      user_id: userId,
      has_reinforced_svg: hasReinforcedSvg,
    });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), GENERATION_TIMEOUT_MS);
    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onExternalAbort);
    }

    const startedAt = Date.now();
    const retryCount = Math.max(0, (generationAttempt ?? 1) - 1);
    AnalyticsService.track?.(AnalyticsEvents?.ANCHOR_GENERATION_STARTED ?? 'anchor_generation_started', {
      style_id: styleChoice,
      category,
      attempt: generationAttempt,
      retry_count: retryCount,
      has_reinforced_svg: hasReinforcedSvg,
    });
    FrictionAnalytics.stepCompleted('anchor_creation', 'ai_generation_started', {
      style_id: styleChoice,
      category,
      attempt: generationAttempt,
      has_reinforced_svg: hasReinforcedSvg,
    });
    ErrorTrackingService.addBreadcrumb('AI enhancement started', 'ai.enhance', {
      style_choice: styleChoice,
      user_id: userId,
    });

    try {
      let requestKey = request.creationRequestKey ?? useFirstAnchorFlowStore.getState().draft?.generationRequestKey;
      if (!requestKey) {
        requestKey = `generation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        useFirstAnchorFlowStore.getState().updateDraft({ generationRequestKey: requestKey });
      }
      await flushFirstAnchorFlowDraft();
      context.assertCurrent();
      if (!request.creationRequestKey && useFirstAnchorFlowStore.getState().draft?.generationRequestKey !== requestKey) {
        throw new Error('Creation draft changed. Retry your current draft.');
      }
      const result = await generateAuthorizedAnchor({
          sigilSvg,
          styleChoice,
          intentionText,
          generationAttempt,
          ...(devImageModel ? { devImageModel } : {}),
        }, requestKey, controller.signal);
      const variations: Array<string | GeneratedVariation> = Array.isArray(result.variations)
        ? result.variations
        : [];

      const durationMs =
        typeof result.generationTime === 'number'
          ? Math.round(result.generationTime * 1000)
          : Math.max(0, Date.now() - startedAt);
      trace.putAttribute('variation_count', variations.length);
      trace.stop({ success: true });
      AnalyticsService.track?.(AnalyticsEvents?.ANCHOR_GENERATION_COMPLETED ?? 'anchor_generation_completed', {
        style_id: styleChoice,
        category,
        variation_count: variations.length,
        received_two_variations: variations.length >= 2,
        duration_ms: durationMs,
        retry_count: retryCount,
        provider: result.provider || 'gemini',
      });
      FrictionAnalytics.stepCompleted('anchor_creation', 'ai_generating', {
        style_id: styleChoice,
        category,
        variation_count: variations.length,
        generation_time_ms: typeof result.generationTime === 'number' ? result.generationTime * 1000 : undefined,
      });
      ErrorTrackingService.addBreadcrumb('AI enhancement completed', 'ai.enhance', {
        style_choice: styleChoice,
        variation_count: variations.length,
      });

      return {
        variations,
        prompt: result.prompt || '',
        negativePrompt: result.negativePrompt || '',
        modelUsed: result.model || '',
        provider: result.provider || '',
        controlMethod: result.controlMethod || '',
        generationTimeMs: typeof result.generationTime === 'number' ? result.generationTime * 1000 : 0,
        reuseRequestId: result.reuseRequestId || '',
        passingCount: typeof result.passingCount === 'number' ? result.passingCount : variations.length,
      };
    } catch (error) {
      trace.stop({ success: false });

      const authFailure = error instanceof CreationAuthError;
      if (!authFailure && __DEV__ && !devImageModel && (userId === DEVELOPER_MASTER_ACCOUNT_ID || isConnectionError(error))) {
        logger.warn('[AnchorGeneration] Dev fallback with bundled fixtures');
        const FIXTURES = [
          require('@/assets/vision/vision-future-desk.jpg'),
          require('@/assets/vision/vision-future-window.jpg'),
        ];
        return {
          variations: FIXTURES.map((source) => {
            const resolved = Image.resolveAssetSource(source);
            if (!resolved) throw new Error('Unable to resolve the bundled development fixture image.');
            return resolved.uri;
          }),
          prompt: 'dev-fixture',
          negativePrompt: '',
          modelUsed: 'dev-model',
          provider: 'local-dev',
          controlMethod: 'lineart',
          generationTimeMs: 1200,
          reuseRequestId: '',
          passingCount: 2,
        };
      }

      const aborted = error instanceof Error && error.name === 'AbortError';
      const connection = isConnectionError(error) && !aborted;
      const code = authFailure ? 'firebase_auth_failed' : connection ? 'network_error' : aborted ? 'ai_generation_timeout' : 'ai_generation_failed';

      FrictionAnalytics.flowError('anchor_creation', 'ai_generating', code, {
        style_id: styleChoice,
        category,
        attempt: generationAttempt,
      });
      AnalyticsService.track(AnalyticsEvents.ANCHOR_GENERATION_FAILED, {
        style_choice: styleChoice,
        category,
        attempt: generationAttempt,
        failure_category: code,
        error_code: code,
      });
      if (!authFailure) {
        ErrorTrackingService.captureException(error, {
          screen: 'AnchorCreationFlow',
          action: 'generate_ai_variations',
          style_choice: styleChoice,
        });
        logger.error('[AnchorGeneration] AI generation error', error);
      }

      throw new AnchorGenerationError(
        error instanceof Error ? error.message : 'AI enhancement failed',
        authFailure ? 'auth' : connection ? 'connection' : 'generic',
        code
      );
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onExternalAbort);
    }
  },
};
