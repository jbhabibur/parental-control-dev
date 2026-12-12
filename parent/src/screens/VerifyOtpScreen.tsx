import React, { useState, useRef, useEffect } from 'react';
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
  TextInputKeyPressEvent,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Keychain from 'react-native-keychain';
import apiClient from '../api/client';
import { connectParentSocket } from '../services/socketService';
import { RootStackParamList } from '../navigation/AppNavigator';

// ==========================================
// 1. TYPES
// ==========================================
interface VerifyOtpResponse {
  success: boolean;
  message: string;
  token: string;
  parent: any;
}

type Props = NativeStackScreenProps<RootStackParamList, 'VerifyOtp'>;
type TextInputInstance = React.ComponentRef<typeof TextInput>;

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

// ==========================================
// 2. SERVICE
// ==========================================
const verifyOtpService = async (
  email: string,
  otp: string,
): Promise<VerifyOtpResponse> => {
  const response = await apiClient.post<VerifyOtpResponse>(
    '/parent-auth/verify-otp',
    { email, otp },
  );
  return response.data;
};

const resendOtpService = async (
  email: string,
): Promise<{ message?: string; devOtp?: string }> => {
  const response = await apiClient.post('/parent-auth/resend-otp', { email });
  return response.data;
};

// ==========================================
// 3. UI COMPONENT
// ==========================================
const VerifyOtpScreen: React.FC<Props> = ({ route, navigation }) => {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const isSmallScreen = screenWidth < 360 || screenHeight < 680;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 480 : undefined;
  const hPad = rScale(isSmallScreen ? 18 : 24, screenWidth);

  const { email, devOtp } = route.params;
  const [digits, setDigits] = useState<string[]>(
    Array.from({ length: 6 }, (_, index) => devOtp?.[index] ?? ''),
  );
  const [shownDevOtp, setShownDevOtp] = useState(devOtp);
  const [loading, setLoading] = useState<boolean>(false);
  const [resendTimer, setResendTimer] = useState<number>(60);
  const inputRefs = useRef<Array<TextInputInstance | null>>([]);

  useEffect(() => {
    if (resendTimer <= 0) return;
    const interval = setInterval(() => {
      setResendTimer(prev => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [resendTimer]);

  const handleChangeText = (text: string, index: number): void => {
    const cleaned = text.replace(/[^0-9]/g, '');

    if (cleaned.length > 1) {
      const pasted = cleaned.slice(0, 6).split('');
      const updated = [...digits];
      pasted.forEach((char, idx) => {
        if (index + idx < 6) updated[index + idx] = char;
      });
      setDigits(updated);
      const nextIndex = Math.min(index + pasted.length, 5);
      inputRefs.current[nextIndex]?.focus();
      return;
    }

    const updated = [...digits];
    updated[index] = cleaned;
    setDigits(updated);

    if (cleaned && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyPress = (e: TextInputKeyPressEvent, index: number): void => {
    if (e.nativeEvent.key === 'Backspace' && !digits[index] && index > 0) {
      const updated = [...digits];
      updated[index - 1] = '';
      setDigits(updated);
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handleVerify = async (): Promise<void> => {
    const otp = digits.join('');
    if (otp.length !== 6) {
      Alert.alert(
        'Incomplete Code',
        'Please enter the 6-digit code sent to your email.',
      );
      return;
    }

    try {
      setLoading(true);
      const data = await verifyOtpService(email, otp);

      if (data.success) {
        if (data.token) {
          await Keychain.setGenericPassword('parent_token', data.token);
        }
        try {
          await connectParentSocket();
        } catch {
          // Non-fatal: HomeScreen also retries socket connection
        }
        navigation.reset({
          index: 0,
          routes: [{ name: 'Home', params: { parent: data.parent } }],
        });
      }
    } catch (error: any) {
      const message =
        error.response?.data?.message ||
        'Verification failed. Please try again.';
      Alert.alert('Verification Failed', message);
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async (): Promise<void> => {
    if (resendTimer > 0) return;
    try {
      const response = await resendOtpService(email);
      setShownDevOtp(response.devOtp);
      setDigits(
        Array.from({ length: 6 }, (_, index) => response.devOtp?.[index] ?? ''),
      );
      setResendTimer(60);
      Alert.alert(
        'Code Sent',
        response.message || 'A new 6-digit verification code has been sent.',
      );
    } catch (error: any) {
      const message =
        error.response?.data?.message || 'Could not resend verification code.';
      Alert.alert('Error', message);
    }
  };

  const isComplete = digits.join('').length === 6;

  // Keep 6 OTP boxes nicely proportioned across narrow and wide screens
  const availableOtpWidth =
    Math.min(screenWidth, contentMaxWidth ?? screenWidth) - hPad * 2;
  const otpGap = rScale(isSmallScreen ? 6 : 8, screenWidth);
  const otpBoxWidth = Math.max(
    36,
    Math.min(54, Math.floor((availableOtpWidth - otpGap * 5) / 6)),
  );
  const otpBoxHeight = Math.round(otpBoxWidth * 1.18);

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flexOne}
      >
        <ScrollView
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
          {/* Back Button */}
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
          </View>

          <Text
            style={[
              styles.title,
              { fontSize: rFont(isSmallScreen ? 25 : 28, screenWidth) },
            ]}
          >
            Verify Your Email
          </Text>
          <Text
            style={[
              styles.subtitle,
              {
                fontSize: rFont(15, screenWidth),
                lineHeight: rFont(22, screenWidth),
                marginBottom: rScale(isSmallScreen ? 24 : 32, screenWidth),
              },
            ]}
          >
            {shownDevOtp
              ? 'Enter the development code for'
              : 'We sent a 6-digit verification code to'}
            {'\n'}
            <Text style={styles.emailHighlight}>{email}</Text>
          </Text>

          {shownDevOtp ? (
            <View style={styles.devOtpNotice}>
              <Text style={styles.devOtpLabel}>Development OTP</Text>
              <Text style={styles.devOtpValue}>{shownDevOtp}</Text>
            </View>
          ) : null}

          {/* 6-Digit OTP Boxes */}
          <View
            style={[
              styles.otpRow,
              {
                gap: otpGap,
                marginBottom: rScale(24, screenWidth),
              },
            ]}
          >
            {[0, 1, 2, 3, 4, 5].map(idx => (
              <TextInput
                key={idx}
                ref={ref => {
                  inputRefs.current[idx] = ref;
                }}
                style={[
                  styles.otpBox,
                  {
                    width: otpBoxWidth,
                    height: otpBoxHeight,
                    fontSize: rFont(isSmallScreen ? 19 : 22, screenWidth),
                  },
                  digits[idx] ? styles.otpBoxFilled : null,
                ]}
                value={digits[idx]}
                onChangeText={text => handleChangeText(text, idx)}
                onKeyPress={e => handleKeyPress(e, idx)}
                keyboardType="number-pad"
                maxLength={6}
                selectTextOnFocus
                textAlign="center"
              />
            ))}
          </View>

          {/* Resend Timer */}
          <View
            style={[
              styles.resendRow,
              { marginBottom: rScale(isSmallScreen ? 24 : 32, screenWidth) },
            ]}
          >
            <Text
              style={[styles.resendText, { fontSize: rFont(14, screenWidth) }]}
            >
              Didn't receive the code?{' '}
            </Text>
            <TouchableOpacity onPress={handleResend} disabled={resendTimer > 0}>
              <Text
                style={[
                  styles.resendLink,
                  { fontSize: rFont(14, screenWidth) },
                  resendTimer > 0 && styles.resendDisabled,
                ]}
              >
                {resendTimer > 0 ? `Resend in ${resendTimer}s` : 'Resend Code'}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Verify Button */}
          <TouchableOpacity
            style={[
              styles.verifyButton,
              { paddingVertical: rScale(15, screenWidth) },
              (!isComplete || loading) && styles.disabledButton,
            ]}
            onPress={handleVerify}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text
                style={[
                  styles.verifyButtonText,
                  { fontSize: rFont(16, screenWidth) },
                ]}
              >
                Verify & Create Account
              </Text>
            )}
          </TouchableOpacity>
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
    alignItems: 'center',
  },
  iconButton: {
    padding: 4,
  },
  backIcon: {
    color: '#1F2937',
  },
  title: {
    fontWeight: '700',
    color: '#1F2937',
    marginBottom: 10,
  },
  subtitle: {
    color: '#6B7280',
  },
  emailHighlight: {
    color: '#111827',
    fontWeight: '600',
  },
  devOtpNotice: {
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    borderRadius: 12,
    marginBottom: 20,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  devOtpLabel: {
    color: '#92400E',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 4,
  },
  devOtpValue: {
    color: '#78350F',
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: 6,
  },
  otpRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  otpBox: {
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    fontWeight: '700',
    color: '#111827',
    padding: 0,
  },
  otpBoxFilled: {
    borderColor: '#3B66F5',
    backgroundColor: '#EEF2FF',
  },
  resendRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  resendText: {
    color: '#6B7280',
  },
  resendLink: {
    color: '#3B66F5',
    fontWeight: '600',
  },
  resendDisabled: {
    color: '#9CA3AF',
  },
  verifyButton: {
    backgroundColor: '#3B66F5',
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledButton: {
    opacity: 0.7,
  },
  verifyButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
});

export default VerifyOtpScreen;
