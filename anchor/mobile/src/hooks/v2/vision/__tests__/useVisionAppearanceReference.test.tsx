import { Image } from 'react-native';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { apiClient, ApiClientError } from '@/services/ApiClient';
import { useAuthStore } from '@/stores/authStore';
import { useProfileStore } from '@/stores/profileStore';
import { useVisionAppearanceReference } from '../useVisionAppearanceReference';

jest.mock('@/services/ApiClient', () => ({
  apiClient: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
  },
  ApiClientError: class ApiClientError extends Error {
    code?: string;
    status?: number;
    constructor(message: string, code?: string, status?: number) {
      super(message);
      this.code = code;
      this.status = status;
    }
  },
}));

jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  EncodingType: { Base64: 'base64' },
  downloadAsync: jest.fn(),
  readAsStringAsync: jest.fn(),
  deleteAsync: jest.fn(async () => undefined),
}));

jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  manipulateAsync: jest.fn(async () => ({ uri: 'file:///cache/norm.jpg', base64: 'AAAA' })),
}));

describe('useVisionAppearanceReference', () => {
  let getSizeSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    getSizeSpy = jest.spyOn(Image, 'getSize').mockImplementation(((_uri: string, success?: (w: number, h: number) => void) => {
      if (typeof success === 'function') {
        success(1024, 1024);
        return;
      }
      return Promise.resolve({ width: 1024, height: 1024 });
    }) as never);
    useProfileStore.getState().resetProfile();
    useAuthStore.setState({
      user: {
        id: 'user-1',
        email: 'member@anchor.test',
        displayName: 'Mara',
        profilePictureUrl: 'https://example.test/avatar.jpg',
        settings: { useProfilePhotoForVision: false },
      } as never,
      profileData: null,
      isAuthenticated: true,
      isGuest: false,
    });
    (apiClient.get as jest.Mock).mockResolvedValue({ data: { success: true, data: null } });
  });

  afterEach(() => {
    getSizeSpy.mockRestore();
  });

  it('reads enabledByPreference from user.settings even when profileData is not loaded', async () => {
    useAuthStore.setState({
      user: {
        id: 'user-2',
        email: 'member@anchor.test',
        displayName: 'Mara',
        profilePictureUrl: 'https://example.test/avatar.jpg',
        settings: { useProfilePhotoForVision: true },
      } as never,
      profileData: null,
    });

    const { result } = renderHook(() => useVisionAppearanceReference());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.enabledByPreference).toBe(true);
    expect(result.current.profilePhoto).toBe('https://example.test/avatar.jpg');
  });

  it('uploads the profile reference before enabling consent and leaves consent off if upload fails', async () => {
    (apiClient.post as jest.Mock).mockRejectedValueOnce(
      new ApiClientError('Choose a clear, close photo of one person.', 'UNSUITABLE_VISION_REFERENCE', 400),
    );
    const onError = jest.fn();

    const { result } = renderHook(() => useVisionAppearanceReference());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ok = true;
    await act(async () => {
      ok = await result.current.setProfilePreference(true, 'file:///local/photo.jpg', onError);
    });

    expect(ok).toBe(false);
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(apiClient.put).not.toHaveBeenCalled();
    expect(result.current.enabledByPreference).toBe(false);
    expect(useAuthStore.getState().user?.settings?.useProfilePhotoForVision).toBe(false);
    expect(onError).toHaveBeenCalledWith('Choose a clear, close photo of one person.');
  });

  it('uploads then enables consent, and clears the profile reference when turned off', async () => {
    const uploadedRef = {
      id: 'ref-profile-1',
      source: 'PROFILE' as const,
      previewUrl: 'https://example.test/signed-ref.jpg',
      expiresAt: null,
    };
    (apiClient.post as jest.Mock).mockResolvedValueOnce({ data: { success: true, data: uploadedRef } });
    (apiClient.put as jest.Mock).mockResolvedValue({ data: { success: true } });
    (apiClient.delete as jest.Mock).mockResolvedValue({ data: { success: true } });
    (FileSystem.downloadAsync as jest.Mock).mockResolvedValueOnce({
      uri: 'file:///cache/profile-ref.jpg',
      status: 200,
    });

    const { result } = renderHook(() => useVisionAppearanceReference());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ok = false;
    await act(async () => {
      ok = await result.current.setProfilePreference(true);
    });

    expect(ok).toBe(true);
    expect(result.current.enabledByPreference).toBe(true);
    expect(result.current.reference?.id).toBe('ref-profile-1');
    expect(apiClient.put).toHaveBeenCalledWith('/api/auth/settings', { useProfilePhotoForVision: true });
    expect(useAuthStore.getState().user?.settings?.useProfilePhotoForVision).toBe(true);

    await act(async () => {
      ok = await result.current.setProfilePreference(false);
    });

    expect(ok).toBe(true);
    expect(result.current.enabledByPreference).toBe(false);
    expect(result.current.reference).toBeNull();
    expect(apiClient.put).toHaveBeenLastCalledWith('/api/auth/settings', { useProfilePhotoForVision: false });
    expect(apiClient.delete).toHaveBeenCalledWith('/api/v2/vision/appearance-reference/ref-profile-1');
  });
});
