import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { GOOGLE_WEB_CLIENT_ID } from '@env';
import { RootStackParamList } from '../../../types/navigation';
import {
  useRegisterMutation,
  useGoogleAuthMutation,
} from '../../../hooks/useAuthMutations';

GoogleSignin.configure({
  webClientId: GOOGLE_WEB_CLIENT_ID,
});

type Props = NativeStackScreenProps<RootStackParamList, 'Register'>;

export default function RegisterScreen({ navigation }: Props) {
  const [name, setName] = useState('');
  const [contactMode, setContactMode] = useState<'email' | 'phone'>('email');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const registerMutation = useRegisterMutation();
  const googleAuthMutation = useGoogleAuthMutation();

  const handleRegister = () => {
    const trimmedEmail = email.trim();
    const trimmedPhone = phone.trim();

    if (contactMode === 'email' && !trimmedEmail) {
      Alert.alert('Validation Error', 'Email address is required.');
      return;
    }

    if (contactMode === 'phone' && !trimmedPhone) {
      Alert.alert('Validation Error', 'Phone number is required.');
      return;
    }

    if (password.length < 8) {
      Alert.alert(
        'Validation Error',
        'Password must be at least 8 characters.',
      );
      return;
    }

    if (password !== confirmPassword) {
      Alert.alert('Validation Error', 'Passwords do not match.');
      return;
    }

    const defaultChannel = contactMode === 'phone' ? 'whatsapp' : 'email';

    registerMutation.mutate(
      {
        name: name.trim() || undefined,
        email: trimmedEmail || undefined,
        phone: trimmedPhone || undefined,
        password,
        confirmPassword,
        channel: defaultChannel,
      },
      {
        onSuccess: res => {
          navigation.navigate('OtpVerification', {
            target: res.target,
            channel: res.channel,
            email: trimmedEmail || undefined,
            phone: trimmedPhone || undefined,
            availableChannels: res.availableChannels,
          });
        },
        onError: (err: any) => {
          Alert.alert(
            'Registration Failed',
            err.message || 'Please try again.',
          );
        },
      },
    );
  };

  const handleGoogleSignIn = async () => {
    try {
      await GoogleSignin.hasPlayServices();
      const userInfo = await GoogleSignin.signIn();
      const idToken = userInfo.data?.idToken;

      if (!idToken) {
        Alert.alert('Google Sign-In Error', 'Unable to retrieve Google token.');
        return;
      }

      // On success, setSession updates auth state & RootNavigator automatically goes to Home
      googleAuthMutation.mutate(idToken, {
        onError: (err: any) => {
          Alert.alert(
            'Google Login Failed',
            err.message || 'Please try again.',
          );
        },
      });
    } catch (error: any) {
      Alert.alert('Google Sign-In Cancelled', error.message || 'Try again.');
    }
  };

  const isLoading = registerMutation.isPending || googleAuthMutation.isPending;

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.title}>Create Parent Account</Text>
        <Text style={styles.subtitle}>
          Register to protect and manage your child&apos;s device
        </Text>

        {/* Optional Name */}
        <Text style={styles.label}>Full Name (Optional)</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="e.g. Habibur Rahman"
          placeholderTextColor="#9CA3AF"
          style={styles.input}
        />

        {/* Email or Phone Toggle */}
        <View style={styles.toggleRow}>
          <TouchableOpacity
            onPress={() => setContactMode('email')}
            style={[
              styles.toggleTab,
              contactMode === 'email' && styles.toggleTabActive,
            ]}
          >
            <Text
              style={[
                styles.toggleText,
                contactMode === 'email' && styles.toggleTextActive,
              ]}
            >
              Use Email
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setContactMode('phone')}
            style={[
              styles.toggleTab,
              contactMode === 'phone' && styles.toggleTabActive,
            ]}
          >
            <Text
              style={[
                styles.toggleText,
                contactMode === 'phone' && styles.toggleTextActive,
              ]}
            >
              Use Phone
            </Text>
          </TouchableOpacity>
        </View>

        {contactMode === 'email' ? (
          <>
            <Text style={styles.label}>Email Address *</Text>
            <TextInput
              value={email}
              onChangeText={setEmail}
              placeholder="parent@example.com"
              placeholderTextColor="#9CA3AF"
              keyboardType="email-address"
              autoCapitalize="none"
              style={styles.input}
            />
          </>
        ) : (
          <>
            <Text style={styles.label}>Phone Number (WhatsApp) *</Text>
            <TextInput
              value={phone}
              onChangeText={setPhone}
              placeholder="+8801XXXXXXXXX"
              placeholderTextColor="#9CA3AF"
              keyboardType="phone-pad"
              style={styles.input}
            />
          </>
        )}

        {/* Password with Eye Icon */}
        <Text style={styles.label}>Password *</Text>
        <View style={styles.passwordWrapper}>
          <TextInput
            value={password}
            onChangeText={setPassword}
            placeholder="Minimum 8 characters"
            placeholderTextColor="#9CA3AF"
            secureTextEntry={!showPassword}
            style={styles.passwordInput}
          />
          <TouchableOpacity
            onPress={() => setShowPassword(prev => !prev)}
            style={styles.eyeButton}
          >
            <Text style={styles.eyeIcon}>{showPassword ? '🙈' : '👁️'}</Text>
          </TouchableOpacity>
        </View>

        {/* Confirm Password with Eye Icon */}
        <Text style={styles.label}>Confirm Password *</Text>
        <View style={styles.passwordWrapper}>
          <TextInput
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            placeholder="Re-enter password"
            placeholderTextColor="#9CA3AF"
            secureTextEntry={!showConfirmPassword}
            style={styles.passwordInput}
          />
          <TouchableOpacity
            onPress={() => setShowConfirmPassword(prev => !prev)}
            style={styles.eyeButton}
          >
            <Text style={styles.eyeIcon}>
              {showConfirmPassword ? '🙈' : '👁️'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Register Button */}
        <TouchableOpacity
          activeOpacity={0.85}
          disabled={isLoading}
          onPress={handleRegister}
          style={[styles.primaryButton, isLoading && { opacity: 0.65 }]}
        >
          {registerMutation.isPending ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.primaryButtonText}>Register</Text>
          )}
        </TouchableOpacity>

        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerText}>OR</Text>
          <View style={styles.dividerLine} />
        </View>

        {/* Google Sign-In / Sign-Up Button */}
        <TouchableOpacity
          activeOpacity={0.85}
          disabled={isLoading}
          onPress={handleGoogleSignIn}
          style={styles.googleButton}
        >
          {googleAuthMutation.isPending ? (
            <ActivityIndicator color="#222428" />
          ) : (
            <Text style={styles.googleButtonText}>G Continue with Google</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => navigation.navigate('Login')}
          style={styles.footerLink}
        >
          <Text style={styles.footerText}>
            Already have an account?{' '}
            <Text style={styles.footerLinkBold}>Login</Text>
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFFFFF' },
  container: { padding: 24, paddingBottom: 36 },
  title: { fontSize: 24, fontWeight: '700', color: '#1F2937', marginBottom: 6 },
  subtitle: { fontSize: 14, color: '#6B7280', marginBottom: 22 },
  label: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#374151',
    marginBottom: 6,
  },
  input: {
    height: 50,
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 15,
    color: '#111827',
    marginBottom: 16,
  },
  toggleRow: {
    flexDirection: 'row',
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    padding: 4,
    marginBottom: 16,
  },
  toggleTab: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 9,
    alignItems: 'center',
  },
  toggleTabActive: { backgroundColor: '#FFFFFF' },
  toggleText: { fontSize: 13.5, fontWeight: '600', color: '#6B7280' },
  toggleTextActive: { color: '#4675F5' },
  passwordWrapper: {
    height: 50,
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  passwordInput: { flex: 1, fontSize: 15, color: '#111827' },
  eyeButton: { padding: 6 },
  eyeIcon: { fontSize: 17 },
  primaryButton: {
    height: 52,
    borderRadius: 26,
    backgroundColor: '#4675F5',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 20,
    gap: 10,
  },
  dividerLine: { flex: 1, height: 1, backgroundColor: '#E5E7EB' },
  dividerText: { fontSize: 12.5, fontWeight: '600', color: '#9CA3AF' },
  googleButton: {
    height: 50,
    borderRadius: 25,
    borderWidth: 1.5,
    borderColor: '#D1D5DB',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleButtonText: { fontSize: 15, fontWeight: '600', color: '#1F2937' },
  footerLink: { marginTop: 22, alignItems: 'center' },
  footerText: { fontSize: 14, color: '#6B7280' },
  footerLinkBold: { color: '#4675F5', fontWeight: '700' },
});
