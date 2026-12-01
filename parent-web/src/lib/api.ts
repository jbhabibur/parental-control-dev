import axios, { AxiosError } from 'axios';
import { clearStoredSession, getStoredToken } from './auth';

const rawServerUrl = (process.env.NEXT_PUBLIC_SERVER_URL || '')
  .trim()
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');

if (!rawServerUrl && typeof window !== 'undefined') {
  console.error('[API] NEXT_PUBLIC_SERVER_URL is not configured. Set SERVER_URL in the root .env file.');
}

export const SERVER_URL = rawServerUrl;
export const API_BASE_URL = SERVER_URL ? `${SERVER_URL}/api` : '/api';

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 45000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use(config => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  response => response,
  (error: AxiosError<{ code?: string; message?: string }>) => {
    const status = error?.response?.status;
    const url = error?.config?.url || '';

    if (status === 401 && !url.includes('/parent-auth/')) {
      const isRevoked = error?.response?.data?.code === 'SESSION_REVOKED';
      clearStoredSession();
      if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/signin')) {
        window.location.href = isRevoked ? '/signin?reason=session_revoked' : '/signin';
      }
    }

    return Promise.reject(error);
  },
);

export default apiClient;