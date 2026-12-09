import { useCallback, useEffect, useMemo, useState } from 'react';
import { Image } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImageManipulator from 'expo-image-manipulator';
import { apiClient, ApiClientError } from '@/services/ApiClient';
import { useProfilePhoto } from '@/hooks/useProfilePhoto';
import { useAuthStore } from '@/stores/authStore';
import type { UserSettings } from '@/types';
import { visionApiData } from './visionApi';

export type VisionAppearanceReference = {
  id: string;
  source: 'PROFILE' | 'CUSTOM';
  previewUrl: string | null;
  expiresAt: string | null;
};

const REFERENCE_MAX_EDGE = 1280;

/** Counts and outcomes only: never the image, a URI, or a signed URL. */
const traceReference = (event: string, detail?: unknown) => {
  if (__DEV__ && !process.env.JEST_WORKER_ID) console.log(`[VisionReference] ${event}`, detail ?? '');
};

/** The type the bytes really are, preferring what the picker reported over the file extension. */
export function referenceMimeType(uri: string, picked?: string | null): 'image/png' | 'image/webp' | 'image/jpeg' {
  const declared = picked?.toLowerCase();
  if (declared === 'image/png' || declared === 'image/webp' || declared === 'image/jpeg') return declared;
  const path = uri.split('?')[0].toLowerCase();
  return path.endsWith('.png') ? 'image/png' : path.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
}

/** Says what actually went wrong; "choose a clear photo of one person" is only true for one of the causes. */
export function referenceFailureMessage(cause: unknown): string {
  if (cause instanceof ApiClientError) {
    if (cause.code === 'UNSUITABLE_VISION_REFERENCE') return cause.message || 'Choose a clear, close photo of one person.';
    if (cause.status === 413) return 'That photo is too large to use. Try a smaller one.';
    if (cause.code === 'INVALID_VISION_REFERENCE' || cause.status === 400) return 'That photo format could not be used. Choose a JPEG, PNG or WebP photo.';
    if (cause.status === 429) return 'Too many photos in a short time. Try again in a moment.';
    if (cause.status === 401 || cause.status === 403) return 'Sign in again to add a reference photo.';
  }
  return 'The photo could not be uploaded. Check your connection and try again.';
}

function updateStoredProfileVisionPreference(value: boolean): void {
  const auth = useAuthStore.getState();
  if (auth.profileData?.user) {
    useAuthStore.setState({
      profileData: {
        ...auth.profileData,
        user: {
          ...auth.profileData.user,
          settings: {
            ...auth.profileData.user.settings,
            useProfilePhotoForVision: value,
          } as UserSettings,
        },
      },
    });
  }
  if (auth.user) {
    useAuthStore.setState({
      user: {
        ...auth.user,
        settings: {
          ...auth.user.settings,
          useProfilePhotoForVision: value,
        } as UserSettings,
      },
    });
  }
}

/**
 * The server is the authority on profile-photo consent. When it refuses a profile reference,
 * the locally persisted "use my profile photo" setting is stale, so drop it (and the cached
 * reference) and let the toggle show the truth instead of failing the same way again.
 */
export function dropStaleProfileConsent(): void {
  cachedReference = null;
  lastFetchTime = 0;
  updateStoredProfileVisionPreference(false);
}

function fingerprint(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return `profile-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function readReferenceImageDimensions(uri: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: { width: number; height: number } | null) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    try {
      const maybePromise = Image.getSize(
        uri,
        (width, height) => finish({ width, height }),
        () => finish(null),
      ) as unknown as Promise<{ width: number; height: number }> | undefined;
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise
          .then((size) =>
            finish(size && typeof size.width === 'number' && typeof size.height === 'number' ? size : null),
          )
          .catch(() => finish(null));
      }
    } catch {
      finish(null);
    }
  });
}

async function prepareReferencePayload(
  localUri: string,
  pickedMimeType?: string | null,
): Promise<{ base64: string; mimeType: 'image/png' | 'image/webp' | 'image/jpeg' }> {
  try {
    let actions: ImageManipulator.Action[] = [];
    const size = await readReferenceImageDimensions(localUri);
    if (size && Math.max(size.width, size.height) > REFERENCE_MAX_EDGE) {
      actions = [
        {
          resize:
            size.width >= size.height
              ? { width: REFERENCE_MAX_EDGE }
              : { height: REFERENCE_MAX_EDGE },
        },
      ];
    }
    const manipulated = await ImageManipulator.manipulateAsync(localUri, actions, {
      format: ImageManipulator.SaveFormat.JPEG,
      compress: 0.85,
      base64: true,
    });
    if (manipulated.uri && manipulated.uri !== localUri) {
      await FileSystem.deleteAsync(manipulated.uri, { idempotent: true }).catch(() => undefined);
    }
    if (manipulated.base64) {
      return { base64: manipulated.base64.replace(/\s+/g, ''), mimeType: 'image/jpeg' };
    }
  } catch {
    // Fall back to reading the file directly if ImageManipulator is unavailable.
  }

  const base64 = await FileSystem.readAsStringAsync(localUri, { encoding: FileSystem.EncodingType.Base64 });
  return {
    base64: base64.replace(/\s+/g, ''),
    mimeType: referenceMimeType(localUri, pickedMimeType),
  };
}

let cachedAccountId: string | null = null;
let cachedReference: VisionAppearanceReference | null = null;
let lastFetchTime = 0;

/** Explicit, private appearance-reference state for the Vision creation flow. */
export function useVisionAppearanceReference() {
  const accountId = useAuthStore(state => state.user?.id ?? null);
  const { photo: profilePhoto } = useProfilePhoto();
  const storedPreference = useAuthStore(state =>
    Boolean(
      state.user?.settings?.useProfilePhotoForVision ??
      state.profileData?.user.settings?.useProfilePhotoForVision ??
      false
    )
  );
  if (cachedAccountId !== accountId) {
    cachedAccountId = accountId;
    cachedReference = null;
    lastFetchTime = 0;
  }
  const [reference, setReference] = useState<VisionAppearanceReference | null>(cachedReference);
  const [loading, setLoading] = useState(cachedReference === null);
  const [saving, setSaving] = useState(false);
  const [enabledByPreference, setEnabledByPreference] = useState(storedPreference);

  useEffect(() => { setEnabledByPreference(storedPreference); }, [storedPreference]);

  const refresh = useCallback(async () => {
    if (!accountId) {
      cachedReference = null;
      lastFetchTime = 0;
      setReference(null);
      setLoading(false);
      return;
    }
    if (Date.now() - lastFetchTime < 60000 && cachedReference && cachedAccountId === accountId) {
      setReference(cachedReference);
      setLoading(false);
      return;
    }
    try {
      const response = await apiClient.get<VisionAppearanceReference | null>('/api/v2/vision/appearance-reference');
      const data = visionApiData<VisionAppearanceReference | null>(response);
      cachedAccountId = accountId;
      cachedReference = data;
      lastFetchTime = Date.now();
      setReference(data);
    } catch {
      setReference(null);
    } finally { setLoading(false); }
  }, [accountId]);

  useEffect(() => { void refresh(); }, [refresh]);

  const [lastError, setLastError] = useState<string | null>(null);

  const upload = useCallback(async (uri: string, source: 'PROFILE' | 'CUSTOM', pickedMimeType?: string | null, onError?: (message: string) => void): Promise<VisionAppearanceReference | null> => {
    setSaving(true);
    setLastError(null);
    let localUri = uri;
    let tempDownloadUri: string | null = null;
    try {
      if (uri.startsWith('http://') || uri.startsWith('https://')) {
        const tempPath = `${FileSystem.cacheDirectory ?? ''}profile-ref-${Date.now()}.jpg`;
        const downloadRes = await FileSystem.downloadAsync(uri, tempPath);
        if (typeof downloadRes.status === 'number' && (downloadRes.status < 200 || downloadRes.status >= 300)) {
          await FileSystem.deleteAsync(downloadRes.uri, { idempotent: true }).catch(() => {});
          throw new Error(`Profile photo download failed with status ${downloadRes.status}`);
        }
        localUri = downloadRes.uri;
        tempDownloadUri = downloadRes.uri;
      }
      const { base64: cleanBase64, mimeType } = await prepareReferencePayload(localUri, pickedMimeType);
      traceReference('selected', { source, approxKb: Math.round(cleanBase64.length * 0.75 / 1024), mimeType });
      const response = await apiClient.post<VisionAppearanceReference>('/api/v2/vision/appearance-reference', {
        base64Image: `data:${mimeType};base64,${cleanBase64}`, mimeType, source,
        ...(source === 'PROFILE' ? { profileFingerprint: fingerprint(uri) } : {}),
      });
      const next = visionApiData<VisionAppearanceReference>(response);
      traceReference('uploaded', { referenceId: next.id });
      cachedAccountId = useAuthStore.getState().user?.id ?? null;
      cachedReference = next;
      lastFetchTime = Date.now();
      setReference(next);
      return next;
    } catch (cause) {
      const message = referenceFailureMessage(cause);
      traceReference('failed', { message, status: cause instanceof ApiClientError ? cause.status : undefined, code: cause instanceof ApiClientError ? cause.code : undefined });
      setLastError(message);
      onError?.(message);
      return null;
    } finally {
      if (tempDownloadUri) {
        await FileSystem.deleteAsync(tempDownloadUri, { idempotent: true }).catch(() => {});
      }
      setSaving(false);
    }
  }, []);

  const remove = useCallback(async () => {
    if (!reference) return true;
    try {
      await apiClient.delete(`/api/v2/vision/appearance-reference/${encodeURIComponent(reference.id)}`);
      cachedReference = null;
      lastFetchTime = 0;
      setReference(null);
      return true;
    } catch { return false; }
  }, [reference]);

  const setProfilePreference = useCallback(async (value: boolean, customPhotoUri?: string | null, onError?: (message: string) => void) => {
    const targetPhoto = customPhotoUri ?? profilePhoto;
    if (!targetPhoto && value) {
      const message = 'Add a profile photo first to turn this on.';
      setLastError(message);
      onError?.(message);
      return false;
    }
    try {
      // Upload the private profile reference before turning consent on so a
      // failed upload never leaves useProfilePhotoForVision=true without a reference.
      if (value && targetPhoto) {
        let uploadError: string | null = null;
        const uploaded = await upload(targetPhoto, 'PROFILE', null, msg => { uploadError = msg; });
        if (!uploaded) {
          setEnabledByPreference(false);
          if (uploadError) onError?.(uploadError);
          return false;
        }
      }

      await apiClient.put('/api/auth/settings', { useProfilePhotoForVision: value });
      updateStoredProfileVisionPreference(value);

      if (!value) {
        const profileRef = reference?.source === 'PROFILE'
          ? reference
          : cachedReference?.source === 'PROFILE'
            ? cachedReference
            : null;
        if (profileRef) {
          cachedReference = null;
          lastFetchTime = 0;
          setReference(null);
          void apiClient
            .delete(`/api/v2/vision/appearance-reference/${encodeURIComponent(profileRef.id)}`)
            .catch(() => undefined);
        }
      }

      setEnabledByPreference(value);
      return true;
    } catch (cause) {
      const message = referenceFailureMessage(cause);
      setLastError(message);
      onError?.(message);
      return false;
    }
  }, [profilePhoto, reference, upload]);

  return useMemo(() => ({ profilePhoto, enabledByPreference, reference, loading, saving, lastError, upload, remove, setProfilePreference }),
    [enabledByPreference, lastError, loading, profilePhoto, reference, remove, saving, setProfilePreference, upload]);
}
