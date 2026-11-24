import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiRequest, TOKEN_KEYS } from '../../../services/api';
import { saveAuthSession, type AuthUser } from '../storage/authStorage.auth';

export type VerificationChannel = 'email' | 'whatsapp';

export interface RegisterPayload {
    name?: string;
    email: string;
    phone?: string; // WhatsApp OTP ব্যবহার করলে ফোন নম্বর লাগতে পারে
    password: string;
    channel?: VerificationChannel;
    [key: string]: any;
}

export interface SendVerificationPayload {
    email?: string;
    phone?: string;
    channel: VerificationChannel;
}

export interface VerifyCodePayload {
    email?: string;
    phone?: string;
    code: string;
    channel?: VerificationChannel;
}

export interface LoginPayload {
    email: string;
    password: string;
}

export interface AuthResponse {
    success: boolean;
    message?: string;
    data?: {
        user?: Partial<AuthUser> & {
            email?: string;
            id?: string;
            name?: string;
            role?: string;
        };
        accessToken?: string;
        refreshToken?: string;
        mfaRequired?: boolean;
        tempToken?: string;
        verificationSent?: boolean;
    };
    user?: Partial<AuthUser> & {
        email?: string;
        id?: string;
        name?: string;
        role?: string;
    };
    accessToken?: string;
    refreshToken?: string;
    mfaRequired?: boolean;
    errors?: Array<{ field: string; message: string }>;
}

const persistSessionFromResponse = async (
    res: AuthResponse,
    fallbackEmail?: string,
) => {
    const payload = res.data ?? res;
    const token = payload.accessToken;

    const rawUser = payload.user;
    const resolvedProvider: AuthUser['provider'] =
        rawUser?.provider === 'google' ? 'google' : 'email';

    const userObj: AuthUser = {
        ...(rawUser ?? {}),
        email: rawUser?.email ?? fallbackEmail ?? '',
        provider: resolvedProvider,
    };

    if (token) {
        await saveAuthSession(token, userObj);
    }
    if (payload.refreshToken) {
        await AsyncStorage.setItem(TOKEN_KEYS.REFRESH_TOKEN, payload.refreshToken);
    }
};

export const authService = {
    // ========== Parent Registration (সেশন সেভ না করে ভেরিফিকেশন ধাপে নেওয়া হবে) ==========
    async register(payload: RegisterPayload): Promise<AuthResponse> {
        return apiRequest<AuthResponse>('/auth/register', {
            method: 'POST',
            body: JSON.stringify(payload),
        });
    },

    // ========== Send / Resend Verification Code (Email or WhatsApp) ==========
    async sendVerificationCode(
        payload: SendVerificationPayload,
    ): Promise<AuthResponse> {
        return apiRequest<AuthResponse>('/auth/send-verification', {
            method: 'POST',
            body: JSON.stringify(payload),
        });
    },

    // ========== Verify OTP Code ==========
    async verifyCode(payload: VerifyCodePayload): Promise<AuthResponse> {
        return apiRequest<AuthResponse>('/auth/verify-code', {
            method: 'POST',
            body: JSON.stringify(payload),
        });
    },

    // ========== User Login (সফল হলে Auth Session সংরক্ষণ হবে) ==========
    async login(payload: LoginPayload): Promise<AuthResponse> {
        const response = await apiRequest<AuthResponse>('/auth/login', {
            method: 'POST',
            body: JSON.stringify(payload),
        });

        const data = response.data ?? response;
        if (!data.mfaRequired) {
            await persistSessionFromResponse(response, payload.email);
        }

        return response;
    },

    // ========== Get Current Profile ==========
    async getMe(): Promise<AuthResponse> {
        return apiRequest<AuthResponse>('/auth/me', {
            method: 'GET',
            requiresAuth: true,
        });
    },

    // ========== Logout ==========
    async logout(): Promise<void> {
        try {
            const refreshToken = await AsyncStorage.getItem(TOKEN_KEYS.REFRESH_TOKEN);
            if (refreshToken) {
                await apiRequest('/auth/logout', {
                    method: 'POST',
                    body: JSON.stringify({ refreshToken }),
                });
            }
        } catch {
            // সার্ভার এরর দিলেও লোকাল সেশন ক্লিয়ার করব
        } finally {
            await Promise.all([
                AsyncStorage.removeItem(TOKEN_KEYS.ACCESS_TOKEN),
                AsyncStorage.removeItem(TOKEN_KEYS.REFRESH_TOKEN),
                AsyncStorage.removeItem(TOKEN_KEYS.USER),
            ]);
        }
    },
};