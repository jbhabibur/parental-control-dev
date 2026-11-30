import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { clearStoredSession, getStoredToken } from './auth';

const PRIMARY_SERVER_URL = (
  process.env.NEXT_PUBLIC_SERVER_URL || 'https://parental-control-dev-1qdx.onrender.com'
).replace(/\/+$/, '');

const FALLBACK_SERVER_URL = (
  process.env.NEXT_PUBLIC_FALLBACK_SERVER_URL || 'http://localhost:5000'
).replace(/\/+$/, '');

export const SERVER_URLS = Array.from(new Set([PRIMARY_SERVER_URL, FALLBACK_SERVER_URL]));

let activeServerUrl = SERVER_URLS[0];
const serverChangeListeners = new Set<(url: string) => void>();

export const getActiveServerUrl = () => activeServerUrl;

export const setActiveServerUrl = (url: string) => {
  const normalized = url.replace(/\/+$/, '');
  if (normalized === activeServerUrl) return;
  activeServerUrl = normalized;
  serverChangeListeners.forEach(listener => listener(activeServerUrl));
};

export const onServerUrlChange = (listener: (url: string) => void) => {
  serverChangeListeners.add(listener);
  return () => {
    serverChangeListeners.delete(listener);
  };
};

export const SERVER_URL = PRIMARY_SERVER_URL;
export const API_BASE_URL = `${PRIMARY_SERVER_URL}/api`;

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _triedServerUrls?: string[];
}

const isFailoverEligibleError = (err: AxiosError) => {
  if (!err.response) return true;
  return err.response.status >= 500;
};

const apiClient = axios.create({
  baseURL: `${activeServerUrl}/api`,
  timeout: 45000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use(config => {
  const retryConfig = config as RetryableRequestConfig;
  if (!retryConfig._triedServerUrls) {
    config.baseURL = `${activeServerUrl}/api`;
  }
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  res => {
    const succeededBase = (res.config.baseURL || '').replace(/\/api\/?$/, '');
    if (succeededBase && SERVER_URLS.includes(succeededBase)) {
      setActiveServerUrl(succeededBase);
    }
    return res;
  },
  async err => {
    const config = err?.config as RetryableRequestConfig | undefined;

    if (config && isFailoverEligibleError(err)) {
      const currentBase = (config.baseURL || `${activeServerUrl}/api`).replace(/\/api\/?$/, '');
      const tried = config._triedServerUrls ?? [currentBase];
      const nextUrl = SERVER_URLS.find(url => !tried.includes(url));

      if (nextUrl) {
        config._triedServerUrls = [...tried, nextUrl];
        config.baseURL = `${nextUrl}/api`;
        return apiClient.request(config);
      }
    }

    const status = err?.response?.status;
    const url: string = err?.config?.url || '';
    if (status === 401 && !url.includes('/parent-auth/')) {
      const isRevoked = err?.response?.data?.code === 'SESSION_REVOKED';
      clearStoredSession();
      if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/signin')) {
        window.location.href = isRevoked ? '/signin?reason=session_revoked' : '/signin';
      }
    }
    return Promise.reject(err);
  },
);

export default apiClient;
