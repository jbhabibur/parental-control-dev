import { useMutation } from '@tanstack/react-query';
import {
  authApi,
  type LoginPayload,
  type RegisterPayload,
  type SendOtpPayload,
  type VerifyOtpPayload,
} from '../services/auth.api';
import { useAuth } from '../providers/AppProvider';

export function useRegisterMutation() {
  return useMutation({
    mutationFn: (payload: RegisterPayload) => authApi.register(payload),
  });
}

export function useSendOtpMutation() {
  return useMutation({
    mutationFn: (payload: SendOtpPayload) => authApi.sendVerification(payload),
  });
}

export function useVerifyOtpMutation() {
  return useMutation({
    mutationFn: (payload: VerifyOtpPayload) => authApi.verifyCode(payload),
  });
}

export function useLoginMutation() {
  const { setSession } = useAuth();

  return useMutation({
    mutationFn: (payload: LoginPayload) => authApi.login(payload),
    onSuccess: async data => {
      if (data?.accessToken && data?.user) {
        await setSession({
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
          user: data.user,
        });
      }
    },
  });
}

export function useGoogleAuthMutation() {
  const { setSession } = useAuth();

  return useMutation({
    mutationFn: (idToken: string) => authApi.googleAuth(idToken),
    onSuccess: async data => {
      if (data?.accessToken && data?.user) {
        await setSession({
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
          user: data.user,
        });
      }
    },
  });
}
