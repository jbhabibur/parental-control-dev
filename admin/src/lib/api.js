const SERVER_URL = import.meta.env.SERVER_URL.trim().replace(/\/+$/, '');
export const API_BASE_URL = `${SERVER_URL}/api`;

const TOKEN_KEY = 'pc_admin_token';

export const getStoredToken = () => localStorage.getItem(TOKEN_KEY);

export const setStoredToken = (token) => {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
};

function buildUrl(path, params) {
  const base = `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  if (!params) return base;

  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, String(value));
    }
  }

  const qs = query.toString();
  return qs ? `${base}?${qs}` : base;
}

export async function apiRequest(path, { method = 'GET', body, params, signal, skipAuth = false } = {}) {
  const headers = { Accept: 'application/json' };
  const token = !skipAuth ? getStoredToken() : null;

  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(buildUrl(path, params), {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
    cache: 'no-store',
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    if (response.status === 401 && !skipAuth) {
      window.dispatchEvent(new CustomEvent('admin:unauthorized'));
    }
    const err = new Error(payload?.message || `Request failed (${response.status})`);
    err.status = response.status;
    err.payload = payload;
    throw err;
  }

  return payload;
}
