import Config from 'react-native-config';
import * as Keychain from 'react-native-keychain';

export const API_BASE_URL = Config.API_BASE_URL || 'http://localhost:5000/api';

export interface StoredAuthCredentials {
  accessToken: string;
  refreshToken: string;
  deviceId?: string;
  user?: any;
}

export const authStorage = {
  async getCredentials(): Promise<StoredAuthCredentials | null> {
    try {
      const credentials = await Keychain.getGenericPassword();
      if (!credentials) return null;
      return JSON.parse(credentials.password);
    } catch {
      return null;
    }
  },

  async setCredentials(data: StoredAuthCredentials): Promise<void> {
    await Keychain.setGenericPassword('app_auth', JSON.stringify(data));
  },

  async clearCredentials(): Promise<void> {
    await Keychain.resetGenericPassword();
  },
};

interface RequestOptions extends RequestInit {
  requiresAuth?: boolean;
}

class ApiClient {
  private baseURL: string;

  constructor(baseURL: string) {
    this.baseURL = baseURL;
  }

  async request<T = any>(
    endpoint: string,
    options: RequestOptions = {},
  ): Promise<T> {
    const { requiresAuth = false, headers = {}, ...restOptions } = options;

    const requestHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(headers as Record<string, string>),
    };

    if (requiresAuth) {
      const creds = await authStorage.getCredentials();
      if (creds?.accessToken) {
        requestHeaders.Authorization = `Bearer ${creds.accessToken}`;
      }
    }

    const response = await fetch(`${this.baseURL}${endpoint}`, {
      ...restOptions,
      headers: requestHeaders,
    });

    const json = await response.json().catch(() => ({}));

    if (!response.ok || json.success === false) {
      throw new Error(json.message || `Request failed (${response.status})`);
    }

    return json;
  }

  get<T = any>(endpoint: string, options?: RequestOptions) {
    return this.request<T>(endpoint, { ...options, method: 'GET' });
  }

  post<T = any>(endpoint: string, body?: any, options?: RequestOptions) {
    return this.request<T>(endpoint, {
      ...options,
      method: 'POST',
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  put<T = any>(endpoint: string, body?: any, options?: RequestOptions) {
    return this.request<T>(endpoint, {
      ...options,
      method: 'PUT',
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  delete<T = any>(endpoint: string, options?: RequestOptions) {
    return this.request<T>(endpoint, { ...options, method: 'DELETE' });
  }
}

export const api = new ApiClient(API_BASE_URL);
