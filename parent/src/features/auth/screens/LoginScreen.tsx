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
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { RootStackParamList } from '../../../types/navigation';
import {
  useLoginMutation,
  useGoogleAuthMutation,
} from '../../../hooks/useAuthMutations';

type Props = NativeStackScreenProps<RootStackParamList, 'Login'>;

export default function LoginScreen({ navigation }: Props) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const loginMutation = useLoginMutation();
  const googleAuthMutation = useGoogleAuthMutation();

  const handleLogin = () => {
    if (!identifier.trim() || !password) {
      Alert.alert(
        'Missing Fields',
        'Please enter your email/phone and password.',
      );
      return;
    }

    // On success, setSession updates auth state & RootNavigator automatically goes to Home
    loginMutation.mutate(
      {
        identifier: identifier.trim(),
        password,
      },
      {
        onError: (err: any) => {
          Alert.alert('Login Failed', err.message || 'Invalid credentials.');
        },
      },
    );
  };

  const handleGoogleLogin = async () => {
    try {
      await GoogleSignin.hasPlayServices();
      const userInfo = await GoogleSignin.signIn();
      const idToken = userInfo.data?.idToken;

      if (!idToken) {
        Alert.alert('Google Sign-In Error', 'Unable to retrieve Google token.');
        return;
      }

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

  const isLoading = loginMutation.isPending || googleAuthMutation.isPending;

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <Text style={styles.title}>Welcome Back</Text>
        <Text style={styles.subtitle}>
          Log in with your email or phone number
        </Text>

        <Text style={styles.label}>Email or Phone Number</Text>
        <TextInput
          value={identifier}
          onChangeText={setIdentifier}
          placeholder="parent@example.com or +8801..."
          placeholderTextColor="#9CA3AF"
          autoCapitalize="none"
          style={styles.input}
        />

        <Text style={styles.label}>Password</Text>
        <View style={styles.passwordWrapper}>
          <TextInput
            value={password}
            onChangeText={setPassword}
            placeholder="Enter password"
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

        <TouchableOpacity
          activeOpacity={0.85}
          disabled={isLoading}
          onPress={handleLogin}
          style={[styles.primaryButton, isLoading && { opacity: 0.65 }]}
        >
          {loginMutation.isPending ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.primaryButtonText}>Login</Text>
          )}
        </TouchableOpacity>

        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerText}>OR</Text>
          <View style={styles.dividerLine} />
        </View>

        <TouchableOpacity
          activeOpacity={0.85}
          disabled={isLoading}
          onPress={handleGoogleLogin}
          style={styles.googleButton}
        >
          {googleAuthMutation.isPending ? (
            <ActivityIndicator color="#1F2937" />
          ) : (
            <Text style={styles.googleButtonText}>G Continue with Google</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => navigation.navigate('Register')}
          style={styles.footerLink}
        >
          <Text style={styles.footerText}>
            Don&apos;t have an account?{' '}
            <Text style={styles.footerLinkBold}>Register</Text>
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFFFFF' },
  container: { flex: 1, padding: 24, justifyContent: 'center' },
  title: { fontSize: 24, fontWeight: '700', color: '#1F2937', marginBottom: 6 },
  subtitle: { fontSize: 14, color: '#6B7280', marginBottom: 24 },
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
  passwordWrapper: {
    height: 50,
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 20,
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
