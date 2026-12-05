import { useCallback, useEffect, useState } from 'react';
import { apiRequest, getStoredToken, setStoredToken } from '../lib/api';
import { AuthContext } from './auth';

export function AuthProvider({ children }) {
  const [admin, setAdmin] = useState(null);
  const [loading, setLoading] = useState(() => Boolean(getStoredToken()));

  const logout = useCallback(() => {
    setStoredToken(null);
    setAdmin(null);
  }, []);

  const refreshMe = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setAdmin(null);
      setLoading(false);
      return null;
    }

    try {
      const res = await apiRequest('/admin/auth/me');
      setAdmin(res.data);
      return res.data;
    } catch {
      setStoredToken(null);
      setAdmin(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const token = getStoredToken();
    if (!token) return undefined;

    apiRequest('/admin/auth/me')
      .then((res) => {
        if (active) setAdmin(res.data);
      })
      .catch(() => {
        if (active) {
          setStoredToken(null);
          setAdmin(null);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => {
      logout();
    };
    window.addEventListener('admin:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('admin:unauthorized', handleUnauthorized);
  }, [logout]);

  const login = useCallback(async ({ email, password }) => {
    const res = await apiRequest('/admin/auth/login', {
      method: 'POST',
      body: { email, password },
      skipAuth: true,
    });
    setStoredToken(res.data.token);
    setAdmin(res.data.admin);
    return res.data.admin;
  }, []);

  const register = useCallback(async ({ name, email, password }) => {
    const res = await apiRequest('/admin/auth/register', {
      method: 'POST',
      body: { name, email, password },
      skipAuth: true,
    });
    setStoredToken(res.data.token);
    setAdmin(res.data.admin);
    return res.data.admin;
  }, []);

  return (
    <AuthContext.Provider
      value={{
        admin,
        isAuthenticated: Boolean(admin),
        loading,
        login,
        register,
        logout,
        refreshMe,
        setAdmin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
