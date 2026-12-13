import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronDown } from 'lucide-react-native';
import { colors, spacing, typography } from '@/theme/v2';
import { safeHaptics } from '@/utils/haptics';

function TactileSwitch({
  checked,
  onPress,
  accessibilityLabel,
  testID,
}: {
  checked: boolean;
  onPress: () => void;
  accessibilityLabel: string;
  testID: string;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked }}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      hitSlop={8}
      onPress={() => {
        void safeHaptics.selection();
        onPress();
      }}
      style={[styles.switchTrack, checked && styles.switchTrackOn]}
    >
      <View style={[styles.switchThumb, checked && styles.switchThumbOn]} />
    </Pressable>
  );
}

export interface V2PracticeSettingsCardProps {
  soundOn: boolean;
  /** e.g. "Grounded · Ambient"; shown while Sound is on. */
  summary: string;
  hapticsOn: boolean;
  onToggleSound: () => void;
  onToggleHaptics: () => void;
  onOpenSettings: () => void;
  /** Prefix for test ids: `${prefix}-sound-toggle` and friends. */
  testIDPrefix: string;
}

/**
 * Sound + Haptics setup card shared by Focus, Deep Focus and Visualize. The
 * Sound status toggles immediately; the sliders icon opens the configuration
 * sheet. Sound and Haptics are independent.
 */
export function V2PracticeSettingsCard({
  soundOn,
  summary,
  hapticsOn,
  onToggleSound,
  onToggleHaptics,
  onOpenSettings,
  testIDPrefix,
}: V2PracticeSettingsCardProps) {
  return (
    <View style={styles.block}>
      <View style={[styles.row, styles.soundRow]}>
        <View style={styles.info}>
          <Text style={styles.label}>Sound</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Sound track: ${summary}. Tap to customize sound settings`}
            testID={`${testIDPrefix}-audio-customize-button`}
            onPress={() => {
              void safeHaptics.selection();
              onOpenSettings();
            }}
            hitSlop={6}
            style={({ pressed }) => [styles.trackPicker, pressed && { opacity: 0.7 }]}
          >
            <Text style={[styles.subtext, !soundOn && styles.subtextMuted]} numberOfLines={1}>
              {summary}
            </Text>
            <ChevronDown size={13} color={soundOn ? '#525A68' : '#9A958C'} strokeWidth={2} />
          </Pressable>
        </View>
        <TactileSwitch
          checked={soundOn}
          onPress={onToggleSound}
          accessibilityLabel={`Sound: ${soundOn ? 'On' : 'Off'}. Tap to toggle.`}
          testID={`${testIDPrefix}-sound-toggle`}
        />
      </View>

      <View style={styles.divider} />

      <View style={[styles.row, styles.hapticsRow]}>
        <Text style={styles.label}>Haptics</Text>
        <TactileSwitch
          checked={hapticsOn}
          onPress={onToggleHaptics}
          accessibilityLabel={`Haptics: ${hapticsOn ? 'On' : 'Off'}. Tap to toggle.`}
          testID={`${testIDPrefix}-haptics-toggle`}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    backgroundColor: '#FFFDF8',
    borderWidth: 1,
    borderColor: '#DFD9CD',
    borderRadius: 16,
    paddingHorizontal: 17,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  soundRow: {
    minHeight: 72,
    paddingVertical: 12,
  },
  hapticsRow: {
    minHeight: 56,
    paddingVertical: 12,
  },
  info: {
    flex: 1,
    justifyContent: 'center',
    marginRight: spacing[3],
  },
  label: {
    ...typography.bodyMD,
    color: '#141923',
    fontSize: 15,
    fontFamily: 'Inter-Regular',
  },
  trackPicker: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    marginTop: 4,
    paddingVertical: 2,
  },
  subtext: {
    fontFamily: 'Inter-Regular',
    color: '#525A68',
    fontSize: 12.5,
  },
  subtextMuted: {
    color: '#9A958C',
  },
  switchTrack: {
    width: 42,
    height: 24,
    borderRadius: 24,
    padding: 3,
    backgroundColor: '#CCC7BD',
    justifyContent: 'center',
  },
  switchTrackOn: {
    backgroundColor: '#111822',
  },
  switchThumb: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
    transform: [{ translateX: 0 }],
  },
  switchThumbOn: {
    transform: [{ translateX: 18 }],
  },
  divider: {
    height: 1,
    backgroundColor: '#E4DFD5',
  },
});
