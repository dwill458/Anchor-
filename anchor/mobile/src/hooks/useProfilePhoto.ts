import { useAuthStore } from '@/stores/authStore';
import { useProfileStore } from '@/stores/profileStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { DEV_MOCK_IDENTITY } from '@/utils/devMockIdentity';

export function useProfilePhoto() {
  const accountId = useAuthStore((state) => state.user?.id ?? null);
  const isGuest = useAuthStore((state) => state.isGuest);
  const accountPhoto = useAuthStore((state) => state.user?.profilePictureUrl ?? null);
  const localPhoto = useProfileStore((state) =>
    (accountId !== null || isGuest) && state.ownerUserId === accountId ? state.photo : null,
  );
  const devMockIdentity = useSettingsStore((state) => state.devMockIdentity);
  const mockIdentity = __DEV__ && devMockIdentity;
  const photo = localPhoto || accountPhoto;

  return { photo, avatar: mockIdentity ? DEV_MOCK_IDENTITY.profilePictureUrl : photo, mockIdentity };
}
