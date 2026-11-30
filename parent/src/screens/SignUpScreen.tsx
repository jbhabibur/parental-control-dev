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
const EyeToggleIcon: React.FC<{ visible: boolean; size?: number }> = ({
  visible,
  size = 24,
}) => (
  <View style={[styles.eyeGraphicBox, { width: size, height: size }]}>
    {/* Outer Eye Shape */}
    <View
      style={[
        styles.eyeOuter,
        {
          width: size * 0.84,
          height: size * 0.5,
          borderRadius: size * 0.42,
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
          },
        ]}
      />
    </View>
    {/* Diagonal Slash when password is hidden */}
    {!visible && <View style={[styles.eyeSlash, { width: size * 0.92 }]} />}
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
      Alert.alert('Missing Fields', 'Please fill in all fields.');
      return;
    }

    if (!validatePasswordRule(password)) {
      Alert.alert(
        'Weak Password',
        'Password must be at least 8 characters and contain at least two of: Letters, Numbers, and Symbols.',
      );
      return;
    }

    if (password !== confirmPassword) {
      Alert.alert('Password Mismatch', 'Passwords do not match.');
      return;
    }

    try {
      setLoading(true);
      const data = await signUpService(email, password, confirmPassword);

      if (data.success) {
        // Navigate to 6-digit Email OTP verification screen
        navigation.navigate('VerifyOtp', {
          email: data.email || email.trim().toLowerCase(),
        });
      }
    } catch (error: any) {
      const serverMsg = error?.response?.data?.message;
      const message = serverMsg
        ? serverMsg
        : error?.code === 'ECONNABORTED'
        ? 'Request timed out. The server may be waking up—please try again.'
        : !error?.response
        ? `Network error: ${error?.message || 'Cannot reach server.'}`
        : `Server error (HTTP ${error.response.status}). Please try again.`;
      Alert.alert('Sign Up Failed', message);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignUp = (): void => {
    Alert.alert(
      'Coming Soon',
      'Google Sign-Up will be enabled in the next update.',
    );
  };

  const inputPadV = rScale(isSmallScreen ? 12 : 14, screenWidth);
  const inputPadH = rScale(16, screenWidth);

  return (
    <SafeAreaView style={styles.container}>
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
                style={[styles.backIcon, { fontSize: rFont(24, screenWidth) }]}
              >
                ←
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.iconButton}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text
                style={[styles.dotsIcon, { fontSize: rFont(18, screenWidth) }]}
              >
                •••
              </Text>
            </TouchableOpacity>
          </View>

          {/* Title & Subtext */}
          <Text
            style={[
              styles.title,
              { fontSize: rFont(isSmallScreen ? 25 : 28, screenWidth) },
            ]}
          >
            Create an Account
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
                { fontSize: rFont(15, screenWidth) },
              ]}
            >
              Already have an account?{' '}
            </Text>
            <TouchableOpacity onPress={() => navigation.navigate('SignIn')}>
              <Text
                style={[styles.linkText, { fontSize: rFont(15, screenWidth) }]}
              >
                Sign in
              </Text>
            </TouchableOpacity>
          </View>

          {/* Email */}
          <Text style={[styles.label, { fontSize: rFont(15, screenWidth) }]}>
            Email
          </Text>
          <TextInput
            style={[
              styles.input,
              {
                paddingHorizontal: inputPadH,
                paddingVertical: inputPadV,
                fontSize: rFont(15, screenWidth),
                marginBottom: rScale(16, screenWidth),
              },
            ]}
            placeholder="Please enter email"
            placeholderTextColor="#9CA3AF"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            value={email}
            onChangeText={setEmail}
            onFocus={() => handleInputFocus(80)}
          />

          {/* Password with Eye On/Off Icon */}
          <Text style={[styles.label, { fontSize: rFont(15, screenWidth) }]}>
            Password
          </Text>
          <View
            style={[
              styles.passwordWrapper,
              {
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
                  paddingVertical: inputPadV,
                  fontSize: rFont(15, screenWidth),
                },
              ]}
              placeholder="Please enter password"
              placeholderTextColor="#9CA3AF"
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
              />
            </TouchableOpacity>
          </View>
          <Text
            style={[
              styles.helperText,
              {
                fontSize: rFont(13, screenWidth),
                lineHeight: rFont(18, screenWidth),
                marginBottom: rScale(16, screenWidth),
              },
            ]}
          >
            Must be at least 8 characters and contain at least two of: Letters,
            Numbers, and Symbols
          </Text>

          {/* Confirm Password with Eye On/Off Icon */}
          <Text style={[styles.label, { fontSize: rFont(15, screenWidth) }]}>
            Confirm
          </Text>
          <View
            style={[
              styles.confirmWrapper,
              {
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
                  paddingVertical: inputPadV,
                  fontSize: rFont(15, screenWidth),
                },
              ]}
              placeholder="Please enter password again"
              placeholderTextColor="#9CA3AF"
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
              />
            </TouchableOpacity>
          </View>

          {/* Sign Up Button */}
          <TouchableOpacity
            style={[
              styles.primaryButton,
              { paddingVertical: rScale(15, screenWidth) },
              loading && styles.disabledButton,
            ]}
            onPress={handleSignUp}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text
                style={[
                  styles.primaryButtonText,
                  { fontSize: rFont(16, screenWidth) },
                ]}
              >
                Sign up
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
                  { fontSize: rFont(16, screenWidth) },
                ]}
              >
                Google
              </Text>
            </TouchableOpacity>

            <Text
              style={[
                styles.termsText,
                {
                  fontSize: rFont(13, screenWidth),
                  lineHeight: rFont(19, screenWidth),
                },
              ]}
            >
              By signing up, you agree to the{' '}
              <Text
                style={[styles.termsLink, { fontSize: rFont(13, screenWidth) }]}
              >
                Terms of Service
              </Text>{' '}
              and{' '}
              <Text
                style={[styles.termsLink, { fontSize: rFont(13, screenWidth) }]}
              >
                Privacy Policy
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
    backgroundColor: '#FFFFFF',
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
  iconButton: {
    padding: 4,
  },
  backIcon: {
    color: '#1F2937',
  },
  dotsIcon: {
    color: '#1F2937',
    letterSpacing: 2,
  },
  title: {
    fontWeight: '700',
    color: '#1F2937',
    marginBottom: 8,
  },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  subtitleText: {
    color: '#6B7280',
  },
  linkText: {
    color: '#3B66F5',
    fontWeight: '500',
  },
  label: {
    fontWeight: '600',
    color: '#374151',
    marginBottom: 8,
  },
  input: {
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    color: '#111827',
  },
  passwordWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
  },
  confirmWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
  },
  passwordField: {
    flex: 1,
    color: '#111827',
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
    borderColor: '#6B7280',
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyePupil: {
    backgroundColor: '#6B7280',
  },
  eyeSlash: {
    position: 'absolute',
    height: 1.8,
    backgroundColor: '#6B7280',
    transform: [{ rotate: '-45deg' }],
  },
  helperText: {
    color: '#6B7280',
  },
  primaryButton: {
    backgroundColor: '#3B66F5',
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledButton: {
    opacity: 0.7,
  },
  primaryButtonText: {
    color: '#FFFFFF',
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
    borderColor: '#E5E7EB',
    borderRadius: 28,
    backgroundColor: '#FFFFFF',
  },
  googleIcon: {
    fontWeight: '700',
    color: '#EA4335',
    marginRight: 10,
  },
  googleButtonText: {
    fontWeight: '600',
    color: '#374151',
  },
  termsText: {
    color: '#6B7280',
  },
  termsLink: {
    color: '#3B66F5',
    fontWeight: '500',
  },
});

export default SignUpScreen;
