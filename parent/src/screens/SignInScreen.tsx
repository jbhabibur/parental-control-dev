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

// Clean Eye On / Off Icon Component (Zero external dependency)
const EyeToggleIcon: React.FC<{ visible: boolean }> = ({ visible }) => (
  <View style={styles.eyeGraphicBox}>
    {/* Outer Eye Shape */}
    <View style={styles.eyeOuter}>
      {/* Inner Pupil */}
      <View style={styles.eyePupil} />
    </View>
    {/* Diagonal Slash when password is hidden */}
    {!visible && <View style={styles.eyeSlash} />}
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
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);

  const scrollViewRef = useRef<React.ElementRef<typeof ScrollView>>(null);

  // Smoothly scroll focused input above the keyboard
  const handleInputFocus = (scrollYOffset: number) => {
    setTimeout(() => {
      scrollViewRef.current?.scrollTo({
        y: scrollYOffset,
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

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 20}
        style={styles.flexOne}
      >
        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Top Header Bar (Back button removed as SignIn is the initial screen) */}
          <View style={styles.topBar}>
            <TouchableOpacity style={styles.iconButton}>
              <Text style={styles.dotsIcon}>•••</Text>
            </TouchableOpacity>
          </View>

          {/* Title & Subtext */}
          <Text style={styles.title}>Sign in</Text>
          <View style={styles.subtitleRow}>
            <Text style={styles.subtitleText}>No account? </Text>
            <TouchableOpacity onPress={() => navigation.navigate('SignUp')}>
              <Text style={styles.linkText}>Create one!</Text>
            </TouchableOpacity>
          </View>

          {/* Email Input */}
          <Text style={styles.label}>Email</Text>
          <TextInput
            style={styles.input}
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
          <Text style={styles.label}>Password</Text>
          <View style={styles.passwordWrapper}>
            <TextInput
              style={styles.passwordField}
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
              <EyeToggleIcon visible={showPassword} />
            </TouchableOpacity>
          </View>

          {/* Forgot Password */}
          <TouchableOpacity
            style={styles.forgotButton}
            onPress={() =>
              Alert.alert(
                'Reset Password',
                'Password reset feature coming soon.',
              )
            }
          >
            <Text style={styles.linkText}>Forgot password?</Text>
          </TouchableOpacity>

          {/* Primary Sign In Button */}
          <TouchableOpacity
            style={[styles.primaryButton, loading && styles.disabledButton]}
            onPress={handleSignIn}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.primaryButtonText}>Sign in</Text>
            )}
          </TouchableOpacity>

          {/* Bottom Divider & Google Sign-In */}
          <View style={styles.bottomSection}>
            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>or</Text>
              <View style={styles.dividerLine} />
            </View>

            <TouchableOpacity
              style={styles.googleButton}
              onPress={handleGoogleSignIn}
            >
              <Text style={styles.googleIcon}>G</Text>
              <Text style={styles.googleButtonText}>Google</Text>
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
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 32,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    marginBottom: 24,
  },
  iconButton: {
    padding: 4,
  },
  dotsIcon: {
    fontSize: 18,
    color: '#1F2937',
    letterSpacing: 2,
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
    color: '#1F2937',
    marginBottom: 8,
  },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 28,
  },
  subtitleText: {
    fontSize: 15,
    color: '#6B7280',
  },
  linkText: {
    fontSize: 15,
    color: '#3B66F5',
    fontWeight: '500',
  },
  label: {
    fontSize: 15,
    fontWeight: '600',
    color: '#374151',
    marginBottom: 8,
  },
  input: {
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 15,
    color: '#111827',
    marginBottom: 18,
  },
  passwordWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    paddingLeft: 16,
    paddingRight: 12,
    marginBottom: 18,
  },
  passwordField: {
    flex: 1,
    paddingVertical: 14,
    fontSize: 15,
    color: '#111827',
  },
  eyeButton: {
    padding: 6,
    justifyContent: 'center',
    alignItems: 'center',
  },
  eyeGraphicBox: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyeOuter: {
    width: 20,
    height: 12,
    borderRadius: 10,
    borderWidth: 1.8,
    borderColor: '#6B7280',
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyePupil: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#6B7280',
  },
  eyeSlash: {
    position: 'absolute',
    width: 22,
    height: 1.8,
    backgroundColor: '#6B7280',
    transform: [{ rotate: '-45deg' }],
  },
  forgotButton: {
    alignSelf: 'flex-end',
    marginBottom: 28,
  },
  primaryButton: {
    backgroundColor: '#3B66F5',
    borderRadius: 28,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledButton: {
    opacity: 0.7,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  bottomSection: {
    marginTop: 'auto',
    paddingTop: 40,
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
    fontSize: 14,
  },
  googleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 28,
    paddingVertical: 13,
    backgroundColor: '#FFFFFF',
  },
  googleIcon: {
    fontSize: 18,
    fontWeight: '700',
    color: '#EA4335',
    marginRight: 10,
  },
  googleButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#374151',
  },
});

export default SignInScreen;
