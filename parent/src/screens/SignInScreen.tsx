import React, { useState, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import DeviceInfo from 'react-native-device-info';
import * as Keychain from 'react-native-keychain';
import apiClient, { API_BASE_URL } from '../api/client';
import { connectParentSocket } from '../services/socketService';
import { RootStackParamList } from '../navigation/AppNavigator';
import { useLanguage } from '../i18n/LanguageContext';
import { useTheme } from '../theme/theme';

// ==========================================
// 1. TYPES (Screen-Specific)
// ==========================================
interface SignInPayload {
  email: string;
  password: string;
  hardwareId: string;
  deviceModel: string;
}

interface SignInResponse {
  success: boolean;
  message: string;
  token: string;
  sessionId?: string;
  sid?: string;
  parent: {
    id: string;
    email: string;
    authProvider: 'LOCAL' | 'GOOGLE';
    createdAt: string;
    devices: any[];
  };
}

type Props = NativeStackScreenProps<RootStackParamList, 'SignIn'>;

// Responsive helpers adapted to screen width
const BASE_WIDTH = 375;

const rScale = (size: number, screenWidth: number, factor = 0.5): number => {
  const scaled = (screenWidth / BASE_WIDTH) * size;
  return size + (scaled - size) * factor;
};

const rFont = (size: number, screenWidth: number): number => {
  return Math.round(
    PixelRatio.roundToNearestPixel(rScale(size, screenWidth, 0.45)),
  );
};

// Clean Eye On / Off Icon Component (Zero external dependency)
const EyeToggleIcon: React.FC<{
  visible: boolean;
  size?: number;
  color: string;
}> = ({ visible, size = 24, color }) => (
  <View style={[styles.eyeGraphicBox, { width: size, height: size }]}>
    {/* Outer Eye Shape */}
    <View
      style={[
        styles.eyeOuter,
        {
          width: size * 0.84,
          height: size * 0.5,
          borderRadius: size * 0.42,
          borderColor: color,
        },
      ]}
    >
      {/* Inner Pupil */}
      <View
        style={[
          styles.eyePupil,
          {
            width: size * 0.25,
            height: size * 0.25,
            borderRadius: size * 0.125,
            backgroundColor: color,
          },
        ]}
      />
    </View>
    {/* Diagonal Slash when password is hidden */}
    {!visible && (
      <View
        style={[
          styles.eyeSlash,
          { width: size * 0.92, backgroundColor: color },
        ]}
      />
    )}
  </View>
);

// ==========================================
// 2. SERVICE (API & Device Logic)
// ==========================================
const signInService = async (
  email: string,
  password: string,
): Promise<SignInResponse> => {
  const hardwareId = await DeviceInfo.getUniqueId();
  const deviceModel = DeviceInfo.getModel();

  const payload: SignInPayload = {
    email: email.trim().toLowerCase(),
    password,
    hardwareId,
    deviceModel,
  };

  const response = await apiClient.post<SignInResponse>(
    '/parent-auth/signin',
    payload,
  );
  return response.data;
};

// ==========================================
// 3. UI COMPONENT
// ==========================================
const SignInScreen: React.FC<Props> = ({ navigation }) => {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const { language, setLanguage, t } = useLanguage();
  const { themeMode, theme, setThemeMode } = useTheme();

  const isDark = themeMode === 'dark';

  const colors = {
    bg: theme.bg,
    inputBg: theme.surfaceMuted,
    textPrimary: theme.textPrimary,
    textInput: theme.textPrimary,
    label: theme.textSecondary,
    muted: theme.textSecondary,
    placeholder: theme.placeholder,
    primary: theme.primary,
    primaryText: theme.onPrimary,
    cardBg: theme.surface,
    border: theme.border,
    divider: theme.border,
    iconTint: theme.textSecondary,
  };

  const isSmallScreen = screenWidth < 360 || screenHeight < 680;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 480 : undefined;
  const hPad = rScale(isSmallScreen ? 18 : 24, screenWidth);

  const [email, setEmail] = useState<string>('circlesoftai@gmail.com');
  const [password, setPassword] = useState<string>('circlesoftai123');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);

  const scrollViewRef = useRef<React.ElementRef<typeof ScrollView>>(null);

  const toggleTheme = () => {
    setThemeMode(isDark ? 'light' : 'dark');
  };

  const toggleLanguage = () => {
    setLanguage(language === 'en' ? 'bn' : 'en');
  };

  // Smoothly scroll focused input above the keyboard
  const handleInputFocus = (scrollYOffset: number) => {
    setTimeout(() => {
      scrollViewRef.current?.scrollTo({
        y: rScale(scrollYOffset, screenWidth),
        animated: true,
      });
    }, 150);
  };

  const handleSignIn = async (): Promise<void> => {
    if (!email.trim() || !password) {
      Alert.alert(t('missingEmailPasswordTitle'), t('missingEmailPasswordMsg'));
      return;
    }

    try {
      setLoading(true);
      const data = await signInService(email, password);

      if (data.success) {
        if (data.token) {
          await Keychain.setGenericPassword('parent_token', data.token);
        }

        try {
          await connectParentSocket();
        } catch {
          // Non-fatal: HomeScreen also retries socket connection
        }

        navigation.replace('Home', { parent: data.parent });
      } else {
        Alert.alert(
          t('signInFailedTitle'),
          data.message || t('unableToSignInMsg'),
        );
      }
    } catch (error: any) {
      const serverMsg = error?.response?.data?.message;
      const message = serverMsg
        ? serverMsg
        : error?.code === 'ECONNABORTED'
          ? t('requestTimeoutMsg')
          : !error?.response
            ? `${t('networkErrorMsg')} (${API_BASE_URL})`
            : `${t('serverErrorPrefix')} ${error.response.status}${t('serverErrorSuffix')}`;
      Alert.alert(t('signInFailedTitle'), message);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = (): void => {
    Alert.alert(t('comingSoonTitle'), t('googleSignInComingSoonMsg'));
  };

  // Check whether the backend API is reachable
  const handleHealthCheck = async (): Promise<void> => {
    try {
      const response = await apiClient.get('/');
      Alert.alert('Server Status', JSON.stringify(response.data, null, 2));
    } catch (error: any) {
      const message = error?.response?.data?.message
        || error?.message
        || 'Unable to connect to server';
      Alert.alert('Health Check Failed', message);
    }
  };

  const inputPadV = rScale(isSmallScreen ? 12 : 14, screenWidth);
  const inputPadH = rScale(16, screenWidth);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.bg }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 20}
        style={styles.flexOne}
      >
        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingHorizontal: hPad,
              paddingTop: rScale(12, screenWidth),
              paddingBottom: rScale(isSmallScreen ? 24 : 32, screenWidth),
              maxWidth: contentMaxWidth,
              width: '100%',
              alignSelf: 'center',
            },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Top Header Bar (Back button removed as SignIn is the initial screen) */}
          <View
            style={[
              styles.topBar,
              { marginBottom: rScale(isSmallScreen ? 16 : 24, screenWidth) },
            ]}
          >
            <View style={styles.switchersRow}>
              <TouchableOpacity
                onPress={toggleTheme}
                style={[
                  styles.pillBtn,
                  {
                    backgroundColor: colors.inputBg,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.pillText,
                    {
                      fontSize: rFont(12, screenWidth),
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  {isDark ? `☀️ ${t('themeLight')}` : `🌙 ${t('themeDark')}`}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={toggleLanguage}
                style={[
                  styles.pillBtn,
                  {
                    backgroundColor: colors.inputBg,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.pillText,
                    {
                      fontSize: rFont(12, screenWidth),
                      color: colors.primary,
                    },
                  ]}
                >
                  {language === 'en' ? t('langBangla') : 'EN'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Title & Subtext */}
          <Text
            style={[
              styles.title,
              {
                fontSize: rFont(isSmallScreen ? 25 : 28, screenWidth),
                color: colors.textPrimary,
              },
            ]}
          >
            {t('signInTitle')}
          </Text>
          <View
            style={[
              styles.subtitleRow,
              { marginBottom: rScale(isSmallScreen ? 20 : 28, screenWidth) },
            ]}
          >
            <Text
              style={[
                styles.subtitleText,
                { fontSize: rFont(15, screenWidth), color: colors.muted },
              ]}
            >
              {t('noAccountText')}{' '}
            </Text>
            <TouchableOpacity onPress={() => navigation.navigate('SignUp')}>
              <Text
                style={[
                  styles.linkText,
                  { fontSize: rFont(15, screenWidth), color: colors.primary },
                ]}
              >
                {t('createOneLink')}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Email Input */}
          <Text
            style={[
              styles.label,
              { fontSize: rFont(15, screenWidth), color: colors.label },
            ]}
          >
            {t('emailLabel')}
          </Text>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: colors.inputBg,
                color: colors.textInput,
                paddingHorizontal: inputPadH,
                paddingVertical: inputPadV,
                fontSize: rFont(15, screenWidth),
                marginBottom: rScale(18, screenWidth),
              },
            ]}
            placeholder={t('emailPlaceholder')}
            placeholderTextColor={colors.placeholder}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            value={email}
            onChangeText={setEmail}
            onFocus={() => handleInputFocus(80)}
          />

          {/* Password Input with Eye On/Off Icon */}
          <Text
            style={[
              styles.label,
              { fontSize: rFont(15, screenWidth), color: colors.label },
            ]}
          >
            {t('passwordLabel')}
          </Text>
          <View
            style={[
              styles.passwordWrapper,
              {
                backgroundColor: colors.inputBg,
                paddingLeft: inputPadH,
                paddingRight: rScale(12, screenWidth),
                marginBottom: rScale(18, screenWidth),
              },
            ]}
          >
            <TextInput
              style={[
                styles.passwordField,
                {
                  color: colors.textInput,
                  paddingVertical: inputPadV,
                  fontSize: rFont(15, screenWidth),
                },
              ]}
              placeholder={t('passwordPlaceholder')}
              placeholderTextColor={colors.placeholder}
              secureTextEntry={!showPassword}
              value={password}
              onChangeText={setPassword}
              onFocus={() => handleInputFocus(160)}
            />
            <TouchableOpacity
              style={styles.eyeButton}
              onPress={() => setShowPassword(prev => !prev)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <EyeToggleIcon
                visible={showPassword}
                size={rScale(24, screenWidth)}
                color={colors.iconTint}
              />
            </TouchableOpacity>
          </View>

          {/* Forgot Password */}
          <TouchableOpacity
            style={[
              styles.forgotButton,
              { marginBottom: rScale(isSmallScreen ? 20 : 28, screenWidth) },
            ]}
            onPress={() =>
              Alert.alert(
                t('resetPasswordTitle'),
                t('resetPasswordComingSoonMsg'),
              )
            }
          >
            <Text
              style={[
                styles.linkText,
                { fontSize: rFont(15, screenWidth), color: colors.primary },
              ]}
            >
              {t('forgotPasswordLink')}
            </Text>
          </TouchableOpacity>

          {/* Primary Sign In Button */}
          <TouchableOpacity
            style={[
              styles.primaryButton,
              {
                backgroundColor: colors.primary,
                paddingVertical: rScale(15, screenWidth),
              },
              loading && styles.disabledButton,
            ]}
            onPress={handleSignIn}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color={colors.primaryText} />
            ) : (
              <Text
                style={[
                  styles.primaryButtonText,
                  {
                    fontSize: rFont(16, screenWidth),
                    color: colors.primaryText,
                  },
                ]}
              >
                {t('signInButton')}
              </Text>
            )}
          </TouchableOpacity>

          {/* Bottom Divider & Google Sign-In */}
          <View
            style={[
              styles.bottomSection,
              { paddingTop: rScale(isSmallScreen ? 24 : 40, screenWidth) },
            ]}
          >
            <View style={styles.dividerRow}>
              <View
                style={[
                  styles.dividerLine,
                  { backgroundColor: colors.divider },
                ]}
              />
              <Text
                style={[
                  styles.dividerText,
                  { fontSize: rFont(14, screenWidth), color: colors.placeholder },
                ]}
              >
                {t('orDivider')}
              </Text>
              <View
                style={[
                  styles.dividerLine,
                  { backgroundColor: colors.divider },
                ]}
              />
            </View>

            <TouchableOpacity
              style={[
                styles.googleButton,
                {
                  backgroundColor: colors.cardBg,
                  borderColor: colors.border,
                  paddingVertical: rScale(13, screenWidth),
                },
              ]}
              onPress={handleGoogleSignIn}
            >
              <Text
                style={[
                  styles.googleIcon,
                  { fontSize: rFont(18, screenWidth) },
                ]}
              >
                G
              </Text>
              <Text
                style={[
                  styles.googleButtonText,
                  { fontSize: rFont(16, screenWidth), color: colors.label },
                ]}
              >
                {t('googleButton')}
              </Text>
            </TouchableOpacity>

            {/* Backend Health Check */}
            <TouchableOpacity
              style={[
                styles.googleButton,
                {
                  backgroundColor: colors.cardBg,
                  borderColor: colors.border,
                  paddingVertical: rScale(13, screenWidth),
                  marginTop: 15,
                },
              ]}
              onPress={handleHealthCheck}
            >
              <Text
                style={[
                  styles.googleButtonText,
                  {
                    fontSize: rFont(15, screenWidth),
                    color: colors.primary,
                  },
                ]}
              >
                Check Server Health
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

// ==========================================
// 4. STYLES
// ==========================================
const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  switchersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pillBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  pillText: {
    fontWeight: '600',
  },
  title: {
    fontWeight: '700',
    marginBottom: 8,
  },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  subtitleText: {},
  linkText: {
    fontWeight: '500',
  },
  label: {
    fontWeight: '600',
    marginBottom: 8,
  },
  input: {
    borderRadius: 10,
  },
  passwordWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
  },
  passwordField: {
    flex: 1,
  },
  eyeButton: {
    padding: 6,
    justifyContent: 'center',
    alignItems: 'center',
  },
  eyeGraphicBox: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyeOuter: {
    borderWidth: 1.8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyePupil: {},
  eyeSlash: {
    position: 'absolute',
    height: 1.8,
    transform: [{ rotate: '-45deg' }],
  },
  forgotButton: {
    alignSelf: 'flex-end',
  },
  primaryButton: {
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledButton: {
    opacity: 0.7,
  },
  primaryButtonText: {
    fontWeight: '600',
  },
  bottomSection: {
    marginTop: 'auto',
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 20,
  },
  dividerLine: {
    flex: 1,
    height: 1,
  },
  dividerText: {
    marginHorizontal: 12,
  },
  googleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 28,
  },
  googleIcon: {
    fontWeight: '700',
    color: '#EA4335',
    marginRight: 10,
  },
  googleButtonText: {
    fontWeight: '600',
  },
});

export default SignInScreen;