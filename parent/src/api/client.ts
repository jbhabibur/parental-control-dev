import axios from 'axios';
import * as Keychain from 'react-native-keychain';
import { triggerSessionExpired } from '../services/authSession';
import { SERVER_URL } from '@env';

const normalizedServerUrl = String(SERVER_URL || '')
  .trim()
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');

const API_BASE_URL = `${normalizedServerUrl}/api`;

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 45000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Public auth endpoints: a 401 here means "wrong credentials", not "session expired"
const PUBLIC_AUTH_PATH_PREFIXES = ['/parent-auth/'];

const isPublicAuthRequest = (url?: string): boolean =>
  Boolean(url) && PUBLIC_AUTH_PATH_PREFIXES.some(p => url!.includes(p));

// Automatically attach Parent JWT token to authenticated requests
apiClient.interceptors.request.use(async config => {
  try {
    const credentials = await Keychain.getGenericPassword();
    if (credentials && credentials.password) {
      config.headers.Authorization = `Bearer ${credentials.password}`;
    }
  } catch {
    // Keychain access unavailable
  }
  return config;
});

// Global session-expiry handling: any 401 from a protected endpoint, on any
// screen, triggers the loading overlay + redirect to SignIn.
apiClient.interceptors.response.use(
  response => response,
  error => {
    const status = error?.response?.status;
    const url: string | undefined = error?.config?.url;

    if (status === 401 && !isPublicAuthRequest(url)) {
      const handled = triggerSessionExpired('API_401');
      if (handled) {
        // Keep the promise pending so individual screens don't show
        // "Load Failed" alerts on top of the redirect; the screen is
        // unmounted when the stack is reset to SignIn.
        return new Promise(() => { });
      }
    }

    return Promise.reject(error);
  },
);

export default apiClient;
