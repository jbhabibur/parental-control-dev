import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    authService,
    LoginPayload,
    RegisterPayload,
    SendVerificationPayload,
    VerifyCodePayload,
    AuthResponse,
} from '../services/authService.auth';

export const AUTH_QUERY_KEYS = {
    me: ['auth', 'me'] as const,
};

export function extractFieldErrors(err: any): Record<string, string> {
    if (!Array.isArray(err?.errors)) return {};
    const map: Record<string, string> = {};
    for (const item of err.errors) {
        if (item?.field) {
            map[item.field] = item.message;
        }
    }
    return map;
}

export function useRegister() {
    return useMutation<AuthResponse, any, RegisterPayload>({
        mutationFn: (payload) => authService.register(payload),
    });
}

export function useSendVerificationCode() {
    return useMutation<AuthResponse, any, SendVerificationPayload>({
        mutationFn: (payload) => authService.sendVerificationCode(payload),
    });
}

export function useVerifyCode() {
    return useMutation<AuthResponse, any, VerifyCodePayload>({
        mutationFn: (payload) => authService.verifyCode(payload),
    });
}

export function useLogin() {
    const queryClient = useQueryClient();

    return useMutation<AuthResponse, any, LoginPayload>({
        mutationFn: (payload) => authService.login(payload),
        onSuccess: (res) => {
            const data = res.data ?? res;
            if (!data.mfaRequired) {
                queryClient.invalidateQueries({ queryKey: AUTH_QUERY_KEYS.me });
            }
        },
    });
}

export function useLogout() {
    const queryClient = useQueryClient();

    return useMutation<void, any, void>({
        mutationFn: () => authService.logout(),
        onSuccess: () => {
            queryClient.clear();
        },
    });
}

export function useCurrentUser(enabled = false) {
    return useQuery<AuthResponse, any>({
        queryKey: AUTH_QUERY_KEYS.me,
        queryFn: () => authService.getMe(),
        enabled,
    });
}