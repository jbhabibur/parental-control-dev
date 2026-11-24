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
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Keychain from 'react-native-keychain';
import apiClient from '../api/client';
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

const resendOtpService = async (email: string): Promise<void> => {
  await apiClient.post('/parent-auth/resend-otp', { email });
};

// ==========================================
// 3. UI COMPONENT
// ==========================================
const VerifyOtpScreen: React.FC<Props> = ({ route, navigation }) => {
  const { email } = route.params;
  const [digits, setDigits] = useState<string[]>(Array(6).fill(''));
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
        await Keychain.setGenericPassword('parent_token', data.token);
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
      await resendOtpService(email);
      setResendTimer(60);
      Alert.alert(
        'Code Sent',
        'A new 6-digit verification code has been sent.',
      );
    } catch (error: any) {
      const message =
        error.response?.data?.message || 'Could not resend verification code.';
      Alert.alert('Error', message);
    }
  };

  const isComplete = digits.join('').length === 6;

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flexOne}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {/* Back Button */}
          <View style={styles.topBar}>
            <TouchableOpacity
              onPress={() => navigation.goBack()}
              style={styles.iconButton}
            >
              <Text style={styles.backIcon}>←</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.title}>Verify Your Email</Text>
          <Text style={styles.subtitle}>
            We sent a 6-digit verification code to{'\n'}
            <Text style={styles.emailHighlight}>{email}</Text>
          </Text>

          {/* 6-Digit OTP Boxes */}
          <View style={styles.otpRow}>
            {[0, 1, 2, 3, 4, 5].map(idx => (
              <TextInput
                key={idx}
                ref={ref => {
                  inputRefs.current[idx] = ref;
                }}
                style={[
                  styles.otpBox,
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
          <View style={styles.resendRow}>
            <Text style={styles.resendText}>Didn't receive the code? </Text>
            <TouchableOpacity onPress={handleResend} disabled={resendTimer > 0}>
              <Text
                style={[
                  styles.resendLink,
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
              (!isComplete || loading) && styles.disabledButton,
            ]}
            onPress={handleVerify}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.verifyButtonText}>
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
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 32,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 24,
  },
  iconButton: {
    padding: 4,
  },
  backIcon: {
    fontSize: 24,
    color: '#1F2937',
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
    color: '#1F2937',
    marginBottom: 10,
  },
  subtitle: {
    fontSize: 15,
    color: '#6B7280',
    lineHeight: 22,
    marginBottom: 32,
  },
  emailHighlight: {
    color: '#111827',
    fontWeight: '600',
  },
  otpRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  otpBox: {
    width: 46,
    height: 54,
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    fontSize: 22,
    fontWeight: '700',
    color: '#111827',
  },
  otpBoxFilled: {
    borderColor: '#3B66F5',
    backgroundColor: '#EEF2FF',
  },
  resendRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 32,
  },
  resendText: {
    fontSize: 14,
    color: '#6B7280',
  },
  resendLink: {
    fontSize: 14,
    color: '#3B66F5',
    fontWeight: '600',
  },
  resendDisabled: {
    color: '#9CA3AF',
  },
  verifyButton: {
    backgroundColor: '#3B66F5',
    borderRadius: 28,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledButton: {
    opacity: 0.7,
  },
  verifyButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
});

export default VerifyOtpScreen;
