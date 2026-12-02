import axios from 'axios';
import * as Keychain from 'react-native-keychain';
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

export default apiClient;
