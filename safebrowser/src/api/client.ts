import axios from 'axios';
import * as Keychain from 'react-native-keychain';
import { DeviceEventEmitter } from 'react-native';
import { SERVER_URL as ENV_SERVER_URL } from '@env';

const normalizedServerUrl = String(ENV_SERVER_URL || '')
  .trim()
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');

export const SERVER_URL = normalizedServerUrl;
export const API_BASE_URL = `${normalizedServerUrl}/api`;

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 45000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Attach the persistent SafeBrowser session to bound-device requests.
apiClient.interceptors.request.use(async config => {
  try {
    const credentials = await Keychain.getGenericPassword({
      service: 'safebrowser_child_session_v1',
    });
    if (credentials && credentials.password) {
      const session = JSON.parse(credentials.password);
      if (session?.safeBrowserToken) {
        config.headers.Authorization = `Bearer ${session.safeBrowserToken}`;
      }
    }
  } catch (error) {
    console.warn('[SafeBrowser API] Could not read the stored session:', error);
  }
  return config;
});

apiClient.interceptors.response.use(
  response => response,
  error => {
    const code = error?.response?.data?.code;
    const sentSessionToken = Boolean(
      error?.config?.headers?.Authorization ||
        error?.config?.headers?.authorization,
    );
    if (
      sentSessionToken &&
      (code === 'CHILD_NOT_BOUND' ||
        code === 'INVALID_DEVICE_ROLE' ||
        code === 'SESSION_REVOKED')
    ) {
      DeviceEventEmitter.emit('safebrowser:session_invalid', code);
    }
    return Promise.reject(error);
  },
);

export default apiClient;
