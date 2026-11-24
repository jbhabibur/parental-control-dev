import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  API_BASE_URL as ENV_API_BASE_URL,
  SOCKET_URL as ENV_SOCKET_URL,
} from '@env';

export const API_BASE_URL = (
  ENV_API_BASE_URL || 'http://192.168.1.10:5000/api'
).replace(/\/+$/, '');

export const SOCKET_BASE_URL = (
  ENV_SOCKET_URL || API_BASE_URL.replace(/\/api$/, '')
).replace(/\/+$/, '');

export const TOKEN_KEYS = {
  ACCESS_TOKEN: '@app_access_token',
  REFRESH_TOKEN: '@app_refresh_token',
  USER: '@app_user',
} as const;

export interface ValidationErrorItem {
  message?: string;
  field?: string;
}

export class ApiError extends Error {
  status: number;
  errors: ValidationErrorItem[];

  constructor(
    message: string,
    status: number,
    errors: ValidationErrorItem[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
  }
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  user: any;
}

export const authStorage = {
  async saveSession(session: AuthSession): Promise<void> {
    await Promise.all([
      AsyncStorage.setItem(TOKEN_KEYS.ACCESS_TOKEN, session.accessToken),
      AsyncStorage.setItem(TOKEN_KEYS.REFRESH_TOKEN, session.refreshToken),
      AsyncStorage.setItem(TOKEN_KEYS.USER, JSON.stringify(session.user)),
    ]);
  },

  async updateTokens(tokens: {
    accessToken: string;
    refreshToken: string;
  }): Promise<void> {
    await Promise.all([
      AsyncStorage.setItem(TOKEN_KEYS.ACCESS_TOKEN, tokens.accessToken),
      AsyncStorage.setItem(TOKEN_KEYS.REFRESH_TOKEN, tokens.refreshToken),
    ]);
  },

  async getAccessToken(): Promise<string | null> {
    return AsyncStorage.getItem(TOKEN_KEYS.ACCESS_TOKEN);
  },

  async getRefreshToken(): Promise<string | null> {
    return AsyncStorage.getItem(TOKEN_KEYS.REFRESH_TOKEN);
  },

  async getUser<T = any>(): Promise<T | null> {
    const raw = await AsyncStorage.getItem(TOKEN_KEYS.USER);
    return raw ? (JSON.parse(raw) as T) : null;
  },

  async clearSession(): Promise<void> {
    await Promise.all([
      AsyncStorage.removeItem(TOKEN_KEYS.ACCESS_TOKEN),
      AsyncStorage.removeItem(TOKEN_KEYS.REFRESH_TOKEN),
      AsyncStorage.removeItem(TOKEN_KEYS.USER),
    ]);
  },
};

interface RequestOptions extends RequestInit {
  requiresAuth?: boolean;
  _retry?: boolean;
}

let refreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const refreshToken = await authStorage.getRefreshToken();
      if (!refreshToken) return null;

      const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });

      const json = await response.json().catch(() => ({}));

      if (!response.ok || !json?.accessToken) {
        await authStorage.clearSession();
        return null;
      }

      await authStorage.updateTokens({
        accessToken: json.accessToken,
        refreshToken: json.refreshToken || refreshToken,
      });

      return json.accessToken as string;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function apiRequest<T>(
  endpoint: string,
  options: RequestOptions = {},
): Promise<T> {
  const {
    requiresAuth = false,
    _retry = false,
    headers,
    body,
    ...restOptions
  } = options;

  const normalizedEndpoint = endpoint.startsWith('/')
    ? endpoint
    : `/${endpoint}`;

  const isFormData =
    typeof FormData !== 'undefined' && body instanceof FormData;

  const requestHeaders: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(headers as Record<string, string>),
  };

  if (requiresAuth) {
    const token = await authStorage.getAccessToken();
    if (token) {
      requestHeaders.Authorization = `Bearer ${token}`;
    }
  }

  const response = await fetch(`${API_BASE_URL}${normalizedEndpoint}`, {
    ...restOptions,
    body,
    headers: requestHeaders,
  });

  if (response.status === 401 && requiresAuth && !_retry) {
    const newAccessToken = await refreshAccessToken();
    if (newAccessToken) {
      return apiRequest<T>(endpoint, {
        ...options,
        _retry: true,
        headers: {
          ...requestHeaders,
          Authorization: `Bearer ${newAccessToken}`,
        },
      });
    }
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok || data?.success === false) {
    const errorMessage =
      data?.errors?.[0]?.message || data?.message || 'Something went wrong';

    throw new ApiError(errorMessage, response.status, data?.errors || []);
  }

  return data as T;
}

const serializeBody = (body?: unknown): BodyInit_ | undefined => {
  if (body === undefined) return undefined;
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    return body as unknown as BodyInit_;
  }
  return JSON.stringify(body);
};

export const api = {
  get: <T>(endpoint: string, options?: RequestOptions) =>
    apiRequest<T>(endpoint, { ...options, method: 'GET' }),

  post: <T>(endpoint: string, body?: unknown, options?: RequestOptions) =>
    apiRequest<T>(endpoint, {
      ...options,
      method: 'POST',
      body: serializeBody(body),
    }),

  put: <T>(endpoint: string, body?: unknown, options?: RequestOptions) =>
    apiRequest<T>(endpoint, {
      ...options,
      method: 'PUT',
      body: serializeBody(body),
    }),

  delete: <T>(endpoint: string, options?: RequestOptions) =>
    apiRequest<T>(endpoint, { ...options, method: 'DELETE' }),
};
