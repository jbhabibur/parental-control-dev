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
import apiClient from '../api/client';
import { RootStackParamList } from '../navigation/AppNavigator';
import { useLanguage } from '../i18n/LanguageContext';
import { useTheme } from '../theme/theme';

// ==========================================
// 1. TYPES (Screen-Specific)
// ==========================================
interface SignUpPayload {
  email: string;
  password: string;
  confirmPassword: string;
  hardwareId: string;
  deviceModel: string;
}

interface SignUpOtpResponse {
  success: boolean;
  message: string;
  email: string;
  devOtp?: string;
}

type Props = NativeStackScreenProps<RootStackParamList, 'SignUp'>;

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
// 2. SERVICE & VALIDATION
// ==========================================
const validatePasswordRule = (pwd: string): boolean => {
  if (pwd.length < 8) return false;
  const hasLetter = /[a-zA-Z]/.test(pwd);
  const hasNumber = /[0-9]/.test(pwd);
  const hasSymbol = /[^a-zA-Z0-9]/.test(pwd);
  return [hasLetter, hasNumber, hasSymbol].filter(Boolean).length >= 2;
};

const signUpService = async (
  email: string,
  password: string,
  confirmPassword: string,
): Promise<SignUpOtpResponse> => {
  const hardwareId = await DeviceInfo.getUniqueId();
  const deviceModel = DeviceInfo.getModel();

  const payload: SignUpPayload = {
    email: email.trim().toLowerCase(),
    password,
    confirmPassword,
    hardwareId,
    deviceModel,
  };

  const response = await apiClient.post<SignUpOtpResponse>(
    '/parent-auth/signup',
    payload,
  );
  return response.data;
};

// ==========================================
// 3. UI COMPONENT
// ==========================================
const SignUpScreen: React.FC<Props> = ({ navigation }) => {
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
    iconTint: theme.textSecondary,
  };

  const isSmallScreen = screenWidth < 360 || screenHeight < 680;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 480 : undefined;
  const hPad = rScale(isSmallScreen ? 18 : 24, screenWidth);

  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [showConfirmPassword, setShowConfirmPassword] =
    useState<boolean>(false);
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

  const handleSignUp = async (): Promise<void> => {
    if (!email.trim() || !password || !confirmPassword) {
      Alert.alert(t('missingFieldsTitle'), t('missingFieldsMsg'));
      return;
    }

    if (!validatePasswordRule(password)) {
      Alert.alert(t('weakPasswordTitle'), t('weakPasswordMsg'));
      return;
    }

    if (password !== confirmPassword) {
      Alert.alert(t('passwordMismatchTitle'), t('passwordMismatchMsg'));
      return;
    }

    try {
      setLoading(true);
      const data = await signUpService(email, password, confirmPassword);

      if (data.success) {
        // Navigate to 6-digit Email OTP verification screen
        navigation.navigate('VerifyOtp', {
          email: data.email || email.trim().toLowerCase(),
          devOtp: data.devOtp,
        });
      }
    } catch (error: any) {
      const serverMsg = error?.response?.data?.message;
      const message = serverMsg
        ? serverMsg
        : error?.code === 'ECONNABORTED'
          ? t('requestTimeoutMsg')
          : !error?.response
            ? error?.message
              ? `${error.message}`
              : t('networkErrorMsg')
            : `${t('serverErrorPrefix')} ${error.response.status}${t('serverErrorSuffix')}`;
      Alert.alert(t('signUpFailedTitle'), message);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignUp = (): void => {
    Alert.alert(t('comingSoonTitle'), t('googleComingSoonMsg'));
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
              paddingBottom: rScale(isSmallScreen ? 22 : 28, screenWidth),
              maxWidth: contentMaxWidth,
              width: '100%',
              alignSelf: 'center',
            },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Top Header Bar */}
          <View
            style={[
              styles.topBar,
              { marginBottom: rScale(isSmallScreen ? 16 : 24, screenWidth) },
            ]}
          >
            <TouchableOpacity
              onPress={() => navigation.goBack()}
              style={styles.iconButton}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text
                style={[
                  styles.backIcon,
                  {
                    fontSize: rFont(24, screenWidth),
                    color: colors.textPrimary,
                  },
                ]}
              >
                ←
              </Text>
            </TouchableOpacity>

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
            {t('signUpTitle')}
          </Text>
          <View
            style={[
              styles.subtitleRow,
              { marginBottom: rScale(isSmallScreen ? 18 : 26, screenWidth) },
            ]}
          >
            <Text
              style={[
                styles.subtitleText,
                { fontSize: rFont(15, screenWidth), color: colors.muted },
              ]}
            >
              {t('alreadyHaveAccount')}{' '}
            </Text>
            <TouchableOpacity onPress={() => navigation.navigate('SignIn')}>
              <Text
                style={[
                  styles.linkText,
                  { fontSize: rFont(15, screenWidth), color: colors.primary },
                ]}
              >
                {t('signInLink')}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Email */}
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
                marginBottom: rScale(16, screenWidth),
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

          {/* Password with Eye On/Off Icon */}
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
                marginBottom: rScale(8, screenWidth),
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
          <Text
            style={[
              styles.helperText,
              {
                color: colors.muted,
                fontSize: rFont(13, screenWidth),
                lineHeight: rFont(18, screenWidth),
                marginBottom: rScale(16, screenWidth),
              },
            ]}
          >
            {t('passwordHint')}
          </Text>

          {/* Confirm Password with Eye On/Off Icon */}
          <Text
            style={[
              styles.label,
              { fontSize: rFont(15, screenWidth), color: colors.label },
            ]}
          >
            {t('confirmPasswordLabel')}
          </Text>
          <View
            style={[
              styles.confirmWrapper,
              {
                backgroundColor: colors.inputBg,
                paddingLeft: inputPadH,
                paddingRight: rScale(12, screenWidth),
                marginBottom: rScale(isSmallScreen ? 20 : 28, screenWidth),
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
              placeholder={t('confirmPasswordPlaceholder')}
              placeholderTextColor={colors.placeholder}
              secureTextEntry={!showConfirmPassword}
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              onFocus={() => handleInputFocus(260)}
            />
            <TouchableOpacity
              style={styles.eyeButton}
              onPress={() => setShowConfirmPassword(prev => !prev)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <EyeToggleIcon
                visible={showConfirmPassword}
                size={rScale(24, screenWidth)}
                color={colors.iconTint}
              />
            </TouchableOpacity>
          </View>

          {/* Sign Up Button */}
          <TouchableOpacity
            style={[
              styles.primaryButton,
              {
                backgroundColor: colors.primary,
                paddingVertical: rScale(15, screenWidth),
              },
              loading && styles.disabledButton,
            ]}
            onPress={handleSignUp}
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
                {t('signUpButton')}
              </Text>
            )}
          </TouchableOpacity>

          {/* Bottom Section */}
          <View
            style={[
              styles.bottomSection,
              { paddingTop: rScale(isSmallScreen ? 22 : 32, screenWidth) },
            ]}
          >
            <TouchableOpacity
              style={[
                styles.googleButton,
                {
                  backgroundColor: colors.cardBg,
                  borderColor: colors.border,
                  paddingVertical: rScale(13, screenWidth),
                  marginBottom: rScale(16, screenWidth),
                },
              ]}
              onPress={handleGoogleSignUp}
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
                  {
                    fontSize: rFont(16, screenWidth),
                    color: colors.label,
                  },
                ]}
              >
                {t('googleButton')}
              </Text>
            </TouchableOpacity>

            <Text
              style={[
                styles.termsText,
                {
                  color: colors.muted,
                  fontSize: rFont(13, screenWidth),
                  lineHeight: rFont(19, screenWidth),
                },
              ]}
            >
              {t('termsPrefix')}{' '}
              <Text
                style={[
                  styles.termsLink,
                  { fontSize: rFont(13, screenWidth), color: colors.primary },
                ]}
              >
                {t('termsOfService')}
              </Text>{' '}
              {t('andText')}{' '}
              <Text
                style={[
                  styles.termsLink,
                  { fontSize: rFont(13, screenWidth), color: colors.primary },
                ]}
              >
                {t('privacyPolicy')}
              </Text>
            </Text>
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
    justifyContent: 'space-between',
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
  iconButton: {
    padding: 4,
  },
  backIcon: {},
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
  confirmWrapper: {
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
  helperText: {},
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
  termsText: {},
  termsLink: {
    fontWeight: '500',
  },
});

export default SignUpScreen;