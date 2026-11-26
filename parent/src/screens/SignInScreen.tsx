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
import apiClient from '../api/client';
import { RootStackParamList } from '../navigation/AppNavigator';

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
// 2. SERVICE (API & Device Logic)
// ==========================================
const signInService = async (
  email: string,
  password: string,
): Promise<SignInResponse> => {
  const hardwareId = await DeviceInfo.getUniqueId();
  const deviceModel = DeviceInfo.getModel();

  const payload: SignInPayload = {
    email: email.trim(),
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

  const isSmallScreen = screenWidth < 360 || screenHeight < 680;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 480 : undefined;
  const hPad = rScale(isSmallScreen ? 18 : 24, screenWidth);

  const [email, setEmail] = useState<string>('circlesoftai@gmail.com');
  const [password, setPassword] = useState<string>('circlesoftai123');
  const [showPassword, setShowPassword] = useState<boolean>(false);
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

  const handleSignIn = async (): Promise<void> => {
    if (!email.trim() || !password) {
      Alert.alert('Missing Fields', 'Please enter both email and password.');
      return;
    }

    try {
      setLoading(true);
      const data = await signInService(email, password);

      if (data.success) {
        await Keychain.setGenericPassword('parent_token', data.token);
        navigation.replace('Home', { parent: data.parent });
      }
    } catch (error: any) {
      const message =
        error.response?.data?.message || 'Unable to sign in. Please try again.';
      Alert.alert('Sign In Failed', message);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = (): void => {
    Alert.alert(
      'Coming Soon',
      'Google Sign-In will be enabled in the next update.',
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
            <TouchableOpacity style={styles.iconButton}>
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
            Sign in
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
                { fontSize: rFont(15, screenWidth) },
              ]}
            >
              No account?{' '}
            </Text>
            <TouchableOpacity onPress={() => navigation.navigate('SignUp')}>
              <Text
                style={[styles.linkText, { fontSize: rFont(15, screenWidth) }]}
              >
                Create one!
              </Text>
            </TouchableOpacity>
          </View>

          {/* Email Input */}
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
                marginBottom: rScale(18, screenWidth),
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

          {/* Password Input with Eye On/Off Icon */}
          <Text style={[styles.label, { fontSize: rFont(15, screenWidth) }]}>
            Password
          </Text>
          <View
            style={[
              styles.passwordWrapper,
              {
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

          {/* Forgot Password */}
          <TouchableOpacity
            style={[
              styles.forgotButton,
              { marginBottom: rScale(isSmallScreen ? 20 : 28, screenWidth) },
            ]}
            onPress={() =>
              Alert.alert(
                'Reset Password',
                'Password reset feature coming soon.',
              )
            }
          >
            <Text
              style={[styles.linkText, { fontSize: rFont(15, screenWidth) }]}
            >
              Forgot password?
            </Text>
          </TouchableOpacity>

          {/* Primary Sign In Button */}
          <TouchableOpacity
            style={[
              styles.primaryButton,
              { paddingVertical: rScale(15, screenWidth) },
              loading && styles.disabledButton,
            ]}
            onPress={handleSignIn}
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
                Sign in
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
              <View style={styles.dividerLine} />
              <Text
                style={[
                  styles.dividerText,
                  { fontSize: rFont(14, screenWidth) },
                ]}
              >
                or
              </Text>
              <View style={styles.dividerLine} />
            </View>

            <TouchableOpacity
              style={[
                styles.googleButton,
                { paddingVertical: rScale(13, screenWidth) },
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
                  { fontSize: rFont(16, screenWidth) },
                ]}
              >
                Google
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
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  iconButton: {
    padding: 4,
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
  forgotButton: {
    alignSelf: 'flex-end',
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
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 20,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#E5E7EB',
  },
  dividerText: {
    marginHorizontal: 12,
    color: '#9CA3AF',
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
});

export default SignInScreen;
