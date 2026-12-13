import React from 'react';
import { Image } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

const mockNavigate = jest.fn();
const mockCanGoBack = jest.fn(() => false);
const mockParentGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ navigate: mockNavigate, canGoBack: mockCanGoBack, goBack: jest.fn(), getParent: () => ({ goBack: mockParentGoBack }) }),
}));

import { useAuthStore } from '@/stores/authStore';
import { useProfileStore } from '@/stores/profileStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { ProfileScreen } from '../ProfileScreen';

describe('ProfileScreen', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
    useAuthStore.setState({ user: { id: 'user-1', displayName: 'Deontrez' } as never });
    useProfileStore.setState({ ownerUserId: 'user-1', name: 'Deontrez', photo: null });
  });

  it('provides a Settings row that opens the existing Settings route', () => {
    render(<ProfileScreen />);
    fireEvent.press(screen.getByTestId('profile-settings-row'));
    expect(mockNavigate).toHaveBeenCalledWith('Settings');
  });

  it('updates the avatar when the saved photo changes and hides it under the mock identity', () => {
    const view = render(<ProfileScreen />);
    try {
      act(() => useProfileStore.getState().updateProfile({ photo: 'file:///new.jpg' }));
      expect(view.UNSAFE_getByType(Image).props.source).toEqual({ uri: 'file:///new.jpg' });

      act(() => useSettingsStore.getState().setDevMockIdentity(true));
      expect(view.UNSAFE_queryByType(Image)).toBeNull();
    } finally {
      view.unmount();
      useSettingsStore.getState().setDevMockIdentity(false);
      useProfileStore.getState().resetProfile();
    }
  });
});
