import axios from 'axios';
import * as Keychain from 'react-native-keychain';
import { DeviceEventEmitter } from 'react-native';
import { SERVER_URL } from '@env';

// Normalize base URL so appending /api never results in /api/api.
const normalizedServerUrl = String(SERVER_URL || '')
  .trim()
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');

const apiClient = axios.create({
  baseURL: `${normalizedServerUrl}/api`,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use(async config => {
  try {
    const credentials = await Keychain.getGenericPassword({
      service: 'child_device_session_v1',
    });
    if (credentials && credentials.password) {
      const session = JSON.parse(credentials.password);
      if (session?.sessionToken) {
        config.headers.Authorization = `Bearer ${session.sessionToken}`;
      }
    }
  } catch (error) {
    console.warn('[Child API] Could not read the stored session:', error);
  }
  return config;
});

apiClient.interceptors.response.use(
  response => response,
  error => {
    const code = error?.response?.data?.code;
    if (
      code === 'SESSION_REVOKED' ||
      code === 'INVALID_DEVICE_ROLE' ||
      code === 'CHILD_SESSION_INVALID'
    ) {
      DeviceEventEmitter.emit('child:session_invalid', code);
    }
    return Promise.reject(error);
  },
);

export default apiClient;