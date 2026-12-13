import { act, renderHook } from '@testing-library/react-native';
import { useV2HomeModel } from '../useV2HomeModel';
import { useAnchorStore } from '@/stores/anchorStore';
import { useAuthStore } from '@/stores/authStore';
import { useCourseStore } from '@/stores/courseStore';
import { useProfileStore } from '@/stores/profileStore';
import { makeAnchor } from './fixtures';

jest.mock('@/hooks/v2/vision', () => ({
  useV2Vision: () => ({ state: { state: 'none' }, refresh: jest.fn() }),
}));
jest.mock('@/adapters/v2/practice', () => ({
  fetchV2RecommendationContext: jest.fn(() => new Promise(() => undefined)),
}));
jest.mock('@/services/AuthHydrationService', () => ({
  __esModule: true,
  default: { hydrateAuthenticatedData: jest.fn() },
}));

/**
 * `localId` is optional on `Anchor`, so most server-synced Anchors have none.
 * Resolving the selected Anchor by comparing `localId === localId` therefore
 * matched every such Anchor, pinning the hero carousel to index 0 while the
 * shared store's selection moved underneath it.
 */
describe('useV2HomeModel selection identity', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { id: 'user-1', email: 'e', displayName: 'D' } as never, isGuest: false });
    useCourseStore.setState({ accountId: 'user-1', activeCourse: null, courses: [], initializationStatus: 'ready' });
    useAnchorStore.setState({
      anchors: [
        makeAnchor({ id: 'a', localId: undefined, intentionText: 'First' }),
        makeAnchor({ id: 'b', localId: undefined, intentionText: 'Second' }),
        makeAnchor({ id: 'c', localId: undefined, intentionText: 'Third' }),
      ],
      currentAnchorId: 'a',
      isLoading: false,
      persistedHydrated: true,
      remoteAnchorState: 'loading',
    });
  });

  it('marks exactly one Anchor as selected when none of them carry a localId', () => {
    const { result } = renderHook(() => useV2HomeModel());
    expect(result.current.anchorList.filter((item) => item.isSelected)).toHaveLength(1);
    expect(result.current.selectedIndex).toBe(0);
  });

  it('shows the current account’s locally saved avatar and ignores it after an account switch', () => {
    const localPhoto = 'file:///documents/profile-media/user-1.jpg';
    const remotePhoto = 'https://example.test/avatar.jpg';
    useProfileStore.setState({ ownerUserId: 'user-1', photo: localPhoto });
    try {
      const { result } = renderHook(() => useV2HomeModel());
      expect(result.current.profilePictureUrl).toBe(localPhoto);

      act(() => useAuthStore.setState({ user: { id: 'user-2', profilePictureUrl: remotePhoto } as never }));
      expect(result.current.profilePictureUrl).toBe(remotePhoto);
    } finally {
      act(() => useProfileStore.getState().resetProfile());
    }
  });

  it('tracks the shared store selection instead of freezing on the first Anchor', () => {
    useAnchorStore.setState({ currentAnchorId: 'c' });
    const { result } = renderHook(() => useV2HomeModel());
    expect(result.current.selectedIndex).toBe(2);
    expect(result.current.selectedAnchor?.id).toBe('c');
    expect(result.current.anchorList[2].isSelected).toBe(true);
    expect(result.current.anchorList[0].isSelected).toBe(false);
  });

  it('updates the mounted Home avatar when a guest replaces or removes their photo', () => {
    useAuthStore.setState({ user: null, isGuest: true });
    useProfileStore.setState({ ownerUserId: null, photo: 'file:///old.jpg' });
    try {
      const { result } = renderHook(() => useV2HomeModel());
      expect(result.current.profilePictureUrl).toBe('file:///old.jpg');

      act(() => useProfileStore.getState().updateProfile({ photo: 'file:///new.jpg' }));
      expect(result.current.profilePictureUrl).toBe('file:///new.jpg');

      act(() => useProfileStore.getState().updateProfile({ photo: null }));
      expect(result.current.profilePictureUrl).toBeNull();
    } finally {
      act(() => useProfileStore.getState().resetProfile());
    }
  });

  it('keeps the hero Anchor and the dependent context on the same Anchor', () => {
    useAnchorStore.setState({ currentAnchorId: 'b' });
    const { result } = renderHook(() => useV2HomeModel());
    // The Anchor the carousel renders as active and the Anchor every dependent
    // module reads from must be the same object, or Home would show one
    // Anchor's artwork beside another Anchor's Today/Vision/Chart.
    expect(result.current.anchorList[result.current.selectedIndex].anchor).toBe(result.current.selectedAnchor);
  });

  it('reports no selection when the account has no Anchors', () => {
    useAnchorStore.setState({ anchors: [], currentAnchorId: undefined });
    const { result } = renderHook(() => useV2HomeModel());
    expect(result.current.selectedIndex).toBe(-1);
    expect(result.current.selectedAnchor).toBeNull();
    expect(result.current.anchorState).toBe('loading');
  });

  it('keeps a confirmed-empty account distinct from unknown or in-flight anchors', () => {
    useAnchorStore.setState({
      anchors: [],
      currentAnchorId: undefined,
      persistedHydrated: true,
      isLoading: false,
      remoteAnchorState: 'confirmed',
    });
    const { result } = renderHook(() => useV2HomeModel());
    expect(result.current.anchorState).toBe('empty');
    expect(result.current.selectedAnchor).toBeNull();
  });

  it('keeps a failed authoritative refresh distinct from a confirmed-empty account', () => {
    useAnchorStore.setState({
      anchors: [],
      currentAnchorId: undefined,
      persistedHydrated: true,
      isLoading: false,
      remoteAnchorState: 'error',
      error: 'Unable to load your Anchors.',
    });
    const { result } = renderHook(() => useV2HomeModel());
    expect(result.current.anchorState).toBe('error');
    expect(result.current.anchorState).not.toBe('empty');
  });

  it('renders a persisted selected Anchor while server revalidation remains in flight', () => {
    useAnchorStore.setState({
      anchors: [makeAnchor({ id: 'cached-anchor', intentionText: 'Cached intention', category: 'career' })],
      currentAnchorId: 'cached-anchor',
      persistedHydrated: true,
      isLoading: true,
      remoteAnchorState: 'loading',
    });
    const { result } = renderHook(() => useV2HomeModel());
    expect(result.current.anchorState).toBe('ready');
    expect(result.current.selectedAnchor?.intentionText).toBe('Cached intention');
  });
});
