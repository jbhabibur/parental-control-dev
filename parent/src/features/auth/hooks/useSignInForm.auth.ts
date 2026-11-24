import { useState } from 'react';
import { Alert, Platform, ToastAndroid } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../../navigation/types';
import { saveAuthSession } from '../storage/authStorage.auth';
import { useLogin, extractFieldErrors } from '../hooks/useAuth.auth';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'Login'>;

const showComingSoonToast = (message: string) => {
    if (Platform.OS === 'android') {
        ToastAndroid.show(message, ToastAndroid.SHORT);
    } else {
        Alert.alert('Notice', message);
    }
};

export function useSignInForm(navigation: NavigationProp) {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');

    const { mutateAsync: loginUser, isPending } = useLogin();

    const handleSignIn = async () => {
        const trimmedEmail = email.trim().toLowerCase();
        if (!trimmedEmail || !password) {
            Alert.alert('Missing Info', 'Please enter both email and password.');
            return;
        }

        try {
            const res = await loginUser({
                email: trimmedEmail,
                password,
            });
            const data = (res as any)?.data ?? res;

            if (data?.mfaRequired) {
                Alert.alert('MFA Required', 'Please complete MFA verification.');
                return;
            }

            const accessToken = data?.accessToken ?? data?.token;
            const rawUser = data?.user;

            if (accessToken && rawUser?.email) {
                await saveAuthSession(accessToken, {
                    ...rawUser,
                    email: rawUser.email,
                });
            }

            navigation.reset({
                index: 0,
                routes: [{ name: 'Home' }],
            });
        } catch (err: any) {
            const fieldErrs = extractFieldErrors(err);
            const firstFieldErr = Object.values(fieldErrs)[0];
            Alert.alert(
                'Sign In Failed',
                firstFieldErr || err?.message || 'Invalid credentials.',
            );
        }
    };

    // আপাতত Google Sign-In অফ ও disable রাখা হয়েছে — শুধু Toast দেখাবে
    const googleDisabled = true;
    const handleGoogleSignIn = () => {
        showComingSoonToast('Google sign-in is currently disabled');
    };

    const handleForgotPassword = () => {
        Alert.alert('Forgot Password', 'Password reset flow will go here.');
    };

    return {
        email,
        setEmail,
        password,
        setPassword,
        isPending,
        googleDisabled,
        handleSignIn,
        handleGoogleSignIn,
        handleForgotPassword,
    };
}