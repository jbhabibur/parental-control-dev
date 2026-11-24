import { useState } from 'react';
import { Alert, Platform, ToastAndroid } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../../navigation/types';
import { isStrongPassword } from '../utils/passwordValidator.auth';
import {
    useRegister,
    useSendVerificationCode,
    useVerifyCode,
    extractFieldErrors,
} from './useAuth.auth';
import type { VerificationChannel } from '../services/authService.auth';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'Register'>;

const showComingSoonToast = (message: string) => {
    if (Platform.OS === 'android') {
        ToastAndroid.show(message, ToastAndroid.SHORT);
    } else {
        Alert.alert('Notice', message);
    }
};

export function useSignUpForm(navigation: NavigationProp) {
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [phone, setPhone] = useState('');
    const [channel, setChannel] = useState<VerificationChannel>('email');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');

    // OTP ভেরিফিকেশন ধাপের স্টেট
    const [verificationSent, setVerificationSent] = useState(false);
    const [verificationCode, setVerificationCode] = useState('');

    const { mutateAsync: registerUser, isPending: isRegistering } = useRegister();
    const { mutateAsync: sendCode, isPending: isSendingCode } =
        useSendVerificationCode();
    const { mutateAsync: verifyOtp, isPending: isVerifying } = useVerifyCode();

    const isPending = isRegistering || isSendingCode || isVerifying;

    const handleSignUp = async () => {
        const trimmedName =
            name.trim() || email.trim().split('@')[0] || 'Parent User';
        const trimmedEmail = email.trim().toLowerCase();
        const trimmedPhone = phone.replace(/[^\d+]/g, '').trim();

        if (!trimmedEmail || !trimmedEmail.includes('@')) {
            Alert.alert('Invalid Email', 'Please enter a valid email address.');
            return;
        }
        if (channel === 'whatsapp' && !trimmedPhone) {
            Alert.alert(
                'Phone Required',
                'Please enter a WhatsApp phone number to receive the verification code.',
            );
            return;
        }
        if (!isStrongPassword(password)) {
            Alert.alert(
                'Weak Password',
                'Must be at least 8 characters and contain at least two of: Letters, Numbers, and Symbols.',
            );
            return;
        }
        if (password !== confirmPassword) {
            Alert.alert(
                'Password Mismatch',
                'Password and Confirm password do not match.',
            );
            return;
        }

        try {
            await registerUser({
                name: trimmedName,
                email: trimmedEmail,
                phone: trimmedPhone || undefined,
                password,
                channel,
            });

            await sendCode({
                email: trimmedEmail,
                phone: trimmedPhone || undefined,
                channel,
            });

            setVerificationSent(true);
            Alert.alert(
                'Verification Code Sent',
                `A verification code has been sent via ${channel === 'whatsapp' ? 'WhatsApp' : 'Email'
                }.`,
            );
        } catch (err: any) {
            const fieldErrs = extractFieldErrors(err);
            const firstFieldErr = Object.values(fieldErrs)[0];
            Alert.alert(
                'Sign Up Failed',
                firstFieldErr || err?.message || 'Could not create account.',
            );
        }
    };

    const handleVerifyCode = async () => {
        const trimmedCode = verificationCode.trim();
        if (!trimmedCode) {
            Alert.alert('Code Required', 'Please enter the verification code.');
            return;
        }

        const trimmedEmail = email.trim().toLowerCase();
        const trimmedPhone = phone.replace(/[^\d+]/g, '').trim();

        try {
            await verifyOtp({
                email: trimmedEmail,
                phone: trimmedPhone || undefined,
                code: trimmedCode,
                channel,
            });

            Alert.alert('Verified', 'Account verified successfully. Please sign in.', [
                {
                    text: 'OK',
                    onPress: () => navigation.replace('Login'),
                },
            ]);
        } catch (err: any) {
            const fieldErrs = extractFieldErrors(err);
            const firstFieldErr = Object.values(fieldErrs)[0];
            Alert.alert(
                'Verification Failed',
                firstFieldErr || err?.message || 'Invalid verification code.',
            );
        }
    };

    const handleResendCode = async () => {
        const trimmedEmail = email.trim().toLowerCase();
        const trimmedPhone = phone.replace(/[^\d+]/g, '').trim();

        try {
            await sendCode({
                email: trimmedEmail,
                phone: trimmedPhone || undefined,
                channel,
            });
            Alert.alert(
                'Code Resent',
                `A new code has been sent via ${channel === 'whatsapp' ? 'WhatsApp' : 'Email'
                }.`,
            );
        } catch (err: any) {
            Alert.alert('Error', err?.message || 'Could not resend code.');
        }
    };

    // আপাতত Google Sign-Up অফ ও disable রাখা হয়েছে — শুধু Toast দেখাবে
    const googleDisabled = true;
    const handleGoogleSignUp = () => {
        showComingSoonToast('Google sign-up is currently disabled');
    };

    return {
        name,
        setName,
        email,
        setEmail,
        phone,
        setPhone,
        channel,
        setChannel,
        password,
        setPassword,
        confirmPassword,
        setConfirmPassword,
        verificationSent,
        verificationCode,
        setVerificationCode,
        isPending,
        googleDisabled,
        handleSignUp,
        handleVerifyCode,
        handleResendCode,
        handleGoogleSignUp,
    };
}