import type { ScrollViewInstance, TextInputInstance } from 'react-native';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronDown, Eye, EyeOff, Mail } from 'lucide-react-native';
import { CircularAnchorRenderer } from '@/components/v2/anchor/CircularAnchorRenderer';
import { anchorRenderProps } from '@/components/v2/anchors/anchorPresentation';
import { GoogleIcon } from '@/screens/v2/auth/components/AuthSocialIcons';
import { AuthService } from '@/services/AuthService';
import PostAuthFlowService from '@/services/PostAuthFlowService';
import { AnalyticsService } from '@/services/AnalyticsService';
import { useAnchorStore } from '@/stores/anchorStore';
import { useAuthStore } from '@/stores/authStore';
import { useV2ReduceMotion } from '@/hooks/v2';
import { colors, typography } from '@/theme/v2';

type Mode = 'create' | 'signin';

export interface V2ProBackupScreenProps {
  /** Called after the guest either links an account or chooses "Do this later". */
  onDone: () => void;
}

const INK = '#141923';
const GOLD = '#9E7B47';
const SERIF = 'EBGaramond-Regular';

function validationMessage(email: string, password: string, mode: Mode): string | null {
  if (!email.trim()) return 'Enter your email address.';
  if (!/^\S+@\S+\.\S+$/.test(email.trim())) return 'Enter a valid email address.';
  if (!password) return mode === 'signin' ? 'Enter your password.' : 'Create a password.';
  if (mode === 'create' && password.length < 8) return 'Password must be at least 8 characters.';
  return null;
}

function readableAuthError(error: unknown, mode: Mode): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const normalized = message.toLowerCase();
  if (normalized.includes('already') && normalized.includes('email')) return 'An account already exists with this email.';
  if (normalized.includes('wrong-password') || normalized.includes('incorrect') || normalized.includes('credential')) return "That email and password don't match.";
  if (normalized.includes('user-not-found') || normalized.includes('no user')) return 'No account found with this email.';
  if (normalized.includes('invalid-email')) return 'Enter a valid email address.';
  if (normalized.includes('weak') || normalized.includes('at least 8')) return 'Password must be at least 8 characters.';
  if (normalized.includes('network')) return 'Check your connection and try again.';
  if (normalized.includes('cancel')) return '';
  if (message && !normalized.includes('firebase')) return message;
  return mode === 'signin' ? 'We could not sign you in. Try again.' : 'We could not create your account. Try again.';
}

/**
 * Post-purchase account backup prompt shown ONLY to guest/anonymous users
 * immediately after RevenueCat confirms an active Pro entitlement.
 * Purchasing is never gated behind sign-in; linking merges the anonymous
 * RevenueCat entitlement onto their account via `PostAuthFlowService.run`
 * (`RevenueCatService.logIn(uid)`).
 */
export function V2ProBackupScreen({ onDone }: V2ProBackupScreenProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduceMotion = useV2ReduceMotion();
  const anchor = useAnchorStore((state) => state.anchors[0]);

  const [emailOpen, setEmailOpen] = useState(false);
  const [mode, setMode] = useState<Mode>('create');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [appleAvailable, setAppleAvailable] = useState(Platform.OS === 'ios');
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const passwordRef = useRef<TextInputInstance>(null);
  const scrollViewRef = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    try {
      AnalyticsService.track('pro_backup_viewed', { entry_point: 'post_purchase' });
    } catch {
      /* analytics must never block backup flow */
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    AppleAuthentication.isAvailableAsync()
      .then((available) => mounted && setAppleAvailable(available))
      .catch(() => mounted && setAppleAvailable(false));
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    const onShow = (event?: { endCoordinates?: { height?: number } }) => {
      setKeyboardHeight(event?.endCoordinates?.height ?? 0);
      if (emailOpen) {
        setTimeout(() => scrollViewRef.current?.scrollToEnd({ animated: !reduceMotion }), 80);
      }
    };
    const onHide = () => setKeyboardHeight(0);
    const s1 = Keyboard.addListener('keyboardDidShow', onShow);
    const s2 = Platform.OS === 'ios' ? Keyboard.addListener('keyboardWillShow', onShow) : null;
    const s3 = Keyboard.addListener('keyboardDidHide', onHide);
    const s4 = Platform.OS === 'ios' ? Keyboard.addListener('keyboardWillHide', onHide) : null;
    return () => {
      s1.remove();
      s2?.remove();
      s3.remove();
      s4?.remove();
    };
  }, [emailOpen, reduceMotion]);

  const linkAccount = useCallback(
    async (run: () => ReturnType<typeof AuthService.signInWithEmail>, method: 'google' | 'apple' | 'email') => {
      setError(null);
      setLoading(true);
      try {
        const result = await run();
        // PostAuthFlowService.run calls RevenueCatService.logIn(uid) to merge the anonymous entitlement.
        await PostAuthFlowService.run({
          user: result.user,
          token: result.token,
          preserveCompletedOnboarding: true,
        });
        useAuthStore.getState().setIsGuest(false);
        try {
          AnalyticsService.track('pro_backup_completed', { method, mode });
        } catch {
          /* no-op */
        }
        Keyboard.dismiss();
        onDone();
      } catch (cause) {
        const msg = readableAuthError(cause, mode);
        if (msg) setError(msg);
      } finally {
        setLoading(false);
      }
    },
    [mode, onDone],
  );

  const handleSocial = (provider: 'google' | 'apple') => {
    void linkAccount(
      () =>
        provider === 'google'
          ? AuthService.signInWithGoogle({ allowBackendCreate: true })
          : AuthService.signInWithApple({ allowBackendCreate: true }),
      provider,
    );
  };

  const handleEmailSubmit = () => {
    const problem = validationMessage(email, password, mode);
    if (problem) {
      setError(problem);
      return;
    }
    void linkAccount(
      () =>
        mode === 'signin'
          ? AuthService.signInWithEmail(email, password)
          : AuthService.signUpWithEmail(email, password),
      'email',
    );
  };

  const handleSkip = () => {
    Keyboard.dismiss();
    try {
      AnalyticsService.track('pro_backup_skipped', { entry_point: 'post_purchase' });
    } catch {
      /* no-op */
    }
    onDone();
  };

  const coinSize = Math.min(176, width * 0.45);

  return (
    <View style={styles.root} testID="v2-pro-backup-screen">
      <StatusBar style="dark" />
      <View style={styles.landscape} pointerEvents="none">
        <Image
          source={require('@/assets/images/auth-landscape-valley.png')}
          resizeMode="cover"
          style={{ width: '100%', height: Math.round(height * 0.34) }}
          accessible={false}
        />
      </View>
      <LinearGradient
        colors={['rgba(245,240,230,0)', 'rgba(245,240,230,0.94)', '#F5F0E6']}
        locations={[0, 0.38, 1]}
        style={[styles.landscapeScrim, { height: Math.round(height * 0.42) }]}
        pointerEvents="none"
      />

      <ScrollView
        ref={scrollViewRef}
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top, 20) + 46,
            paddingBottom: Math.max(insets.bottom, 20) + 28 + keyboardHeight,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <View style={[styles.coinWrap, { width: coinSize, height: coinSize }]}>
          {anchor ? (
            <CircularAnchorRenderer
              {...anchorRenderProps(anchor)}
              size={coinSize}
              appearance="paper"
              accessibilityLabel="Your Anchor emblem"
            />
          ) : (
            <View style={[styles.coinPlaceholder, { width: coinSize, height: coinSize, borderRadius: coinSize / 2 }]} />
          )}
          <View style={styles.proBadge}>
            <Text style={styles.proBadgeText}>PRO</Text>
          </View>
        </View>

        <Text style={styles.title} accessibilityRole="header">
          Anchor Pro is active.
        </Text>
        <View style={styles.rule} />
        <Text style={styles.heading}>Back up your subscription</Text>
        <Text style={styles.body}>
          Link a free account so your Anchor, Vision Board, and Pro access stay safe if you switch devices.
        </Text>

        <View style={styles.stack}>
          <Pressable
            testID="v2-pro-backup-google"
            accessibilityRole="button"
            accessibilityLabel="Continue with Google"
            disabled={loading}
            onPress={() => handleSocial('google')}
            style={({ pressed }) => [styles.button, styles.light, pressed && styles.pressed]}
          >
            <GoogleIcon size={20} />
            <Text style={styles.lightText}>Continue with Google</Text>
          </Pressable>

          {appleAvailable ? (
            <AppleAuthentication.AppleAuthenticationButton
              testID="v2-pro-backup-apple"
              accessibilityLabel="Continue with Apple"
              buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
              buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
              cornerRadius={14}
              pointerEvents={loading ? 'none' : 'auto'}
              onPress={() => handleSocial('apple')}
              style={styles.appleButton}
            />
          ) : null}

          <View style={styles.or}>
            <View style={styles.orLine} />
            <Text style={styles.orText}>or</Text>
            <View style={styles.orLine} />
          </View>

          {emailOpen ? (
            <Animated.View entering={FadeIn.duration(180)} style={styles.panel} testID="v2-pro-backup-email-panel">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Collapse email form"
                onPress={() => {
                  setError(null);
                  setEmailOpen(false);
                }}
                style={styles.panelHeader}
              >
                <Mail size={19} color={INK} strokeWidth={1.6} />
                <Text style={styles.panelTitle}>Continue with email</Text>
                <ChevronDown size={18} color={INK} strokeWidth={1.8} style={styles.chevronOpen} />
              </Pressable>
              <Text style={styles.label}>Email</Text>
              <TextInput
                testID="v2-pro-backup-email"
                accessibilityLabel="Email"
                value={email}
                onChangeText={(value) => { setEmail(value); setError(null); }}
                placeholder="you@example.com"
                placeholderTextColor="#9A958C"
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                textContentType="emailAddress"
                returnKeyType="next"
                onSubmitEditing={() => passwordRef.current?.focus()}
                style={styles.input}
              />
              <Text style={styles.label}>Password</Text>
              <View style={styles.inputRow}>
                <TextInput
                  ref={passwordRef}
                  testID="v2-pro-backup-password"
                  accessibilityLabel="Password"
                  value={password}
                  onChangeText={(value) => { setPassword(value); setError(null); }}
                  placeholder={mode === 'create' ? 'Create a password' : 'Your password'}
                  placeholderTextColor="#9A958C"
                  secureTextEntry={!passwordVisible}
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                  textContentType={mode === 'signin' ? 'password' : 'newPassword'}
                  returnKeyType="go"
                  onSubmitEditing={handleEmailSubmit}
                  style={[styles.input, styles.inputBare]}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={passwordVisible ? 'Hide password' : 'Show password'}
                  hitSlop={10}
                  onPress={() => setPasswordVisible((v) => !v)}
                  style={styles.eye}
                >
                  {passwordVisible ? <EyeOff size={19} color="#6C6861" strokeWidth={1.6} /> : <Eye size={19} color="#6C6861" strokeWidth={1.6} />}
                </Pressable>
              </View>
              {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
              <Pressable
                testID="v2-pro-backup-submit"
                accessibilityRole="button"
                accessibilityLabel={mode === 'signin' ? 'Sign in' : 'Create account'}
                disabled={loading}
                onPress={handleEmailSubmit}
                style={({ pressed }) => [styles.primary, styles.submit, pressed && styles.pressed]}
              >
                {loading ? <ActivityIndicator color="#FBF9F4" /> : <Text style={styles.primaryText}>{mode === 'signin' ? 'Sign in' : 'Create account'}</Text>}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => { setError(null); setMode((m) => (m === 'create' ? 'signin' : 'create')); }}
                style={styles.modeSwitch}
              >
                <Text style={styles.modeSwitchText}>
                  {mode === 'create' ? 'Already have an account? Sign in' : 'Need a new account? Create account'}
                </Text>
              </Pressable>
            </Animated.View>
          ) : (
            <Pressable
              testID="v2-pro-backup-email-toggle"
              accessibilityRole="button"
              accessibilityLabel="Continue with email"
              disabled={loading}
              onPress={() => { setError(null); setEmailOpen(true); }}
              style={({ pressed }) => [styles.button, styles.outline, pressed && styles.pressed]}
            >
              <Mail size={19} color={INK} strokeWidth={1.6} />
              <Text style={styles.outlineText}>Continue with email</Text>
            </Pressable>
          )}

          {error && !emailOpen ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}

          <Pressable
            testID="v2-pro-backup-later"
            accessibilityRole="button"
            accessibilityLabel="Do this later"
            disabled={loading}
            onPress={handleSkip}
            hitSlop={10}
            style={styles.laterButton}
          >
            <Text style={styles.laterText}>Do this later</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F5F0E6' },
  flex: { flex: 1 },
  landscape: { position: 'absolute', left: 0, right: 0, bottom: 0, opacity: 0.85 },
  landscapeScrim: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  content: { flexGrow: 1, paddingHorizontal: 25, alignItems: 'center' },
  coinWrap: { alignItems: 'center', justifyContent: 'center', marginBottom: 34, position: 'relative' },
  coinPlaceholder: { backgroundColor: '#E9E2D4', borderWidth: 1, borderColor: 'rgba(201, 169, 120, 0.5)' },
  proBadge: {
    position: 'absolute',
    right: -2,
    bottom: 6,
    height: 36,
    minWidth: 52,
    paddingHorizontal: 10,
    borderRadius: 24,
    backgroundColor: GOLD,
    borderWidth: 3.5,
    borderColor: '#F5F0E6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  proBadgeText: {
    fontFamily: 'Inter-SemiBold',
    fontSize: 11,
    letterSpacing: 1,
    color: '#FFFFFF',
  },
  title: {
    fontFamily: SERIF,
    fontSize: 38,
    lineHeight: 42,
    color: INK,
    textAlign: 'center',
  },
  rule: { width: 38, height: 1, backgroundColor: '#C9A978', marginVertical: 18 },
  heading: {
    fontFamily: SERIF,
    fontSize: 26,
    lineHeight: 30,
    color: INK,
    textAlign: 'center',
    marginBottom: 10,
  },
  body: {
    fontFamily: 'Inter-Regular',
    fontSize: 14.5,
    lineHeight: 21,
    color: '#525A68',
    textAlign: 'center',
    maxWidth: 320,
  },
  stack: { width: '100%', marginTop: 28, gap: 12 },
  appleButton: { height: 52, width: '100%' },
  button: {
    height: 52,
    borderRadius: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  light: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#DED8CE' },
  lightText: { fontFamily: 'Inter-SemiBold', fontSize: 15, color: INK },
  outline: { backgroundColor: '#F9F6EF', borderWidth: 1, borderColor: '#CFC6B9' },
  outlineText: { fontFamily: 'Inter-SemiBold', fontSize: 15, color: INK },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  or: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  orLine: { flex: 1, height: 1, backgroundColor: '#D4CCC0' },
  orText: { fontFamily: 'Inter-Regular', fontSize: 13, color: '#525A68' },
  panel: {
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.78)',
    borderWidth: 1,
    borderColor: '#DED8CE',
    padding: 14,
  },
  panelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 40 },
  panelTitle: { fontFamily: 'Inter-SemiBold', fontSize: 15, color: INK },
  chevronOpen: { position: 'absolute', right: 2 },
  label: { fontFamily: 'Inter-SemiBold', fontSize: 13, color: INK, marginTop: 10, marginBottom: 6 },
  input: {
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DED8CE',
    backgroundColor: '#FBF9F4',
    paddingHorizontal: 14,
    fontSize: 15,
    color: INK,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DED8CE',
    backgroundColor: '#FBF9F4',
  },
  inputBare: { flex: 1, borderWidth: 0, backgroundColor: 'transparent' },
  eye: { paddingHorizontal: 14, height: 48, justifyContent: 'center' },
  primary: {
    height: 52,
    borderRadius: 14,
    backgroundColor: INK,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { fontFamily: 'Inter-SemiBold', fontSize: 15, color: '#F7F4EE' },
  submit: { marginTop: 14 },
  modeSwitch: { alignItems: 'center', paddingTop: 12, paddingBottom: 4 },
  modeSwitchText: { fontFamily: 'Inter-Regular', fontSize: 13, color: '#525A68', textDecorationLine: 'underline' },
  error: { fontFamily: 'Inter-Regular', fontSize: 13, lineHeight: 18, color: colors.semantic.error, textAlign: 'center', marginTop: 8 },
  laterButton: { alignItems: 'center', paddingVertical: 14, marginTop: 10 },
  laterText: { fontFamily: 'Inter-Regular', fontSize: 14, color: '#525A68' },
});
