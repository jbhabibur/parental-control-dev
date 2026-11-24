import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../../../types/navigation';
import {
  useSendOtpMutation,
  useVerifyOtpMutation,
} from '../../../hooks/useAuthMutations';

type Props = NativeStackScreenProps<RootStackParamList, 'OtpVerification'>;

export default function OtpVerificationScreen({ navigation, route }: Props) {
  const { target, channel: initialChannel, email, phone } = route.params;

  const [selectedChannel, setSelectedChannel] = useState<'email' | 'whatsapp'>(
    initialChannel,
  );
  const [activeTarget, setActiveTarget] = useState(target);
  const [code, setCode] = useState('');

  const sendOtpMutation = useSendOtpMutation();
  const verifyOtpMutation = useVerifyOtpMutation();

  const handleSwitchChannel = (newChannel: 'email' | 'whatsapp') => {
    const newTarget = newChannel === 'whatsapp' ? phone : email;
    if (!newTarget) {
      Alert.alert(
        'Unavailable',
        `No ${
          newChannel === 'whatsapp' ? 'phone number' : 'email'
        } was provided during registration.`,
      );
      return;
    }

    setSelectedChannel(newChannel);
    setActiveTarget(newTarget);

    sendOtpMutation.mutate(
      { target: newTarget, channel: newChannel },
      {
        onSuccess: () => {
          Alert.alert(
            'OTP Sent',
            `Verification code sent via ${newChannel.toUpperCase()}.`,
          );
        },
        onError: (err: any) => {
          Alert.alert('Error', err.message || 'Failed to send OTP.');
        },
      },
    );
  };

  const handleResendOtp = () => {
    sendOtpMutation.mutate(
      { target: activeTarget, channel: selectedChannel },
      {
        onSuccess: () => {
          Alert.alert(
            'Code Resent',
            `A new 6-digit code was sent via ${selectedChannel.toUpperCase()}.`,
          );
        },
        onError: (err: any) => {
          Alert.alert('Error', err.message || 'Failed to resend OTP.');
        },
      },
    );
  };

  const handleVerify = () => {
    if (code.trim().length !== 6) {
      Alert.alert('Invalid Code', 'Please enter the 6-digit OTP code.');
      return;
    }

    verifyOtpMutation.mutate(
      { target: activeTarget, code: code.trim() },
      {
        onSuccess: () => {
          Alert.alert(
            'Account Verified',
            'Your account has been verified. Please log in to continue.',
            [
              {
                text: 'Go to Login',
                onPress: () =>
                  navigation.reset({
                    index: 0,
                    routes: [{ name: 'Login' }],
                  }),
              },
            ],
          );
        },
        onError: (err: any) => {
          Alert.alert('Verification Failed', err.message || 'Invalid OTP.');
        },
      },
    );
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <Text style={styles.title}>Verify Your Account</Text>
        <Text style={styles.subtitle}>
          Enter the 6-digit OTP sent to{'\n'}
          <Text style={styles.bold}>{activeTarget}</Text> via{' '}
          <Text style={styles.bold}>{selectedChannel.toUpperCase()}</Text>
        </Text>

        {/* Channel Switcher (Email / WhatsApp) */}
        <View style={styles.channelRow}>
          <TouchableOpacity
            disabled={!email || sendOtpMutation.isPending}
            onPress={() => handleSwitchChannel('email')}
            style={[
              styles.channelBtn,
              selectedChannel === 'email' && styles.channelBtnActive,
              !email && { opacity: 0.4 },
            ]}
          >
            <Text
              style={[
                styles.channelBtnText,
                selectedChannel === 'email' && styles.channelBtnTextActive,
              ]}
            >
              Email OTP
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            disabled={!phone || sendOtpMutation.isPending}
            onPress={() => handleSwitchChannel('whatsapp')}
            style={[
              styles.channelBtn,
              selectedChannel === 'whatsapp' && styles.channelBtnActive,
              !phone && { opacity: 0.4 },
            ]}
          >
            <Text
              style={[
                styles.channelBtnText,
                selectedChannel === 'whatsapp' && styles.channelBtnTextActive,
              ]}
            >
              WhatsApp OTP
            </Text>
          </TouchableOpacity>
        </View>

        <TextInput
          value={code}
          onChangeText={text =>
            setCode(text.replace(/[^0-9]/g, '').slice(0, 6))
          }
          placeholder="000000"
          placeholderTextColor="#9CA3AF"
          keyboardType="number-pad"
          maxLength={6}
          style={styles.otpInput}
        />

        <TouchableOpacity
          activeOpacity={0.85}
          disabled={verifyOtpMutation.isPending}
          onPress={handleVerify}
          style={styles.verifyButton}
        >
          {verifyOtpMutation.isPending ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.verifyButtonText}>Verify &amp; Continue</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          disabled={sendOtpMutation.isPending}
          onPress={handleResendOtp}
          style={styles.resendWrap}
        >
          <Text style={styles.resendText}>
            {sendOtpMutation.isPending
              ? 'Sending code...'
              : "Didn't receive code? Resend OTP"}
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFFFFF' },
  container: { flex: 1, padding: 24, justifyContent: 'center' },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#1F2937',
    textAlign: 'center',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 14.5,
    lineHeight: 21,
    color: '#6B7280',
    textAlign: 'center',
    marginBottom: 24,
  },
  bold: { fontWeight: '700', color: '#1F2937' },
  channelRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 22,
  },
  channelBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
  },
  channelBtnActive: {
    backgroundColor: '#EEF2FF',
    borderWidth: 1.5,
    borderColor: '#4675F5',
  },
  channelBtnText: { fontSize: 13.5, fontWeight: '600', color: '#6B7280' },
  channelBtnTextActive: { color: '#4675F5' },
  otpInput: {
    height: 58,
    backgroundColor: '#F3F4F6',
    borderRadius: 14,
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: 10,
    textAlign: 'center',
    color: '#111827',
    marginBottom: 22,
  },
  verifyButton: {
    height: 52,
    borderRadius: 26,
    backgroundColor: '#4675F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  verifyButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
  resendWrap: { marginTop: 18, alignItems: 'center' },
  resendText: { fontSize: 14, color: '#4675F5', fontWeight: '600' },
});
