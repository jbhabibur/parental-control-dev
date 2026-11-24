import { api } from './api';

export interface UserProfile {
  id: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  avatar?: string | null;
  role: 'PARENT' | 'CHILD';
  status?: string;
  isVerified?: boolean;
}

export interface RegisterPayload {
  name?: string;
  email?: string;
  phone?: string;
  password: string;
  confirmPassword: string;
  channel?: 'email' | 'whatsapp';
}

export interface RegisterResponse {
  success: boolean;
  message: string;
  user: UserProfile;
  requiresVerification: boolean;
  channel: 'email' | 'whatsapp';
  target: string;
  availableChannels?: {
    email: boolean;
    whatsapp: boolean;
  };
}

export interface SendOtpPayload {
  target: string;
  channel: 'email' | 'whatsapp';
}

export interface VerifyOtpPayload {
  target: string;
  code: string;
}

export interface LoginPayload {
  identifier: string;
  password: string;
}

export interface AuthSuccessResponse {
  success: boolean;
  message: string;
  isNewUser?: boolean;
  mfaRequired?: boolean;
  challengeToken?: string;
  user: UserProfile;
  accessToken: string;
  refreshToken: string;
}

export const authApi = {
  register: (payload: RegisterPayload) =>
    api.post<RegisterResponse>('/auth/register', payload),

  googleAuth: (idToken: string) =>
    api.post<AuthSuccessResponse>('/auth/google', { idToken }),

  sendVerification: (payload: SendOtpPayload) =>
    api.post<{
      success: boolean;
      message: string;
      target: string;
      channel: 'email' | 'whatsapp';
      expiresInMinutes: number;
    }>('/auth/send-verification', payload),

  verifyCode: (payload: VerifyOtpPayload) =>
    api.post<{
      success: boolean;
      message: string;
      verified: boolean;
      user: UserProfile;
    }>('/auth/verify-code', payload),

  login: (payload: LoginPayload) =>
    api.post<AuthSuccessResponse>('/auth/login', payload),

  logout: (refreshToken: string) =>
    api.post<{ success: boolean; message: string }>('/auth/logout', {
      refreshToken,
    }),

  getMe: () =>
    api.get<{ success: boolean; user: UserProfile }>('/auth/parent/me', {
      requiresAuth: true,
    }),
};
