import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import * as Keychain from 'react-native-keychain';

export type AppThemeMode = 'default' | 'light' | 'dark';

export interface AppThemeTokens {
  mode: AppThemeMode;
  name: string;
  bg: string;
  surface: string;
  surfaceMuted: string;
  textPrimary: string;
  textSecondary: string;
  border: string;
  primary: string;
  primarySoft: string;
  accent: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  statusBarStyle: 'light-content' | 'dark-content';
}

export const SAFEBROWSER_THEMES: Record<AppThemeMode, AppThemeTokens> = {
  default: {
    mode: 'default',
    name: 'Default',
    bg: '#F3F6FB',
    surface: '#FFFFFF',
    surfaceMuted: '#EFF6FF',
    textPrimary: '#0F172A',
    textSecondary: '#64748B',
    border: '#E2E8F0',
    primary: '#2563EB',
    primarySoft: '#EFF6FF',
    accent: '#4F46E5',
    success: '#059669',
    successSoft: '#DCFCE7',
    warning: '#D97706',
    warningSoft: '#FEF3C7',
    danger: '#DC2626',
    dangerSoft: '#FEE2E2',
    statusBarStyle: 'dark-content',
  },
  light: {
    mode: 'light',
    name: 'Light',
    bg: '#FFFFFF',
    surface: '#F8FAFC',
    surfaceMuted: '#F1F5F9',
    textPrimary: '#111827',
    textSecondary: '#4B5563',
    border: '#E5E7EB',
    primary: '#0284C7',
    primarySoft: '#E0F2FE',
    accent: '#0EA5E9',
    success: '#16A34A',
    successSoft: '#DCFCE7',
    warning: '#EA580C',
    warningSoft: '#FFEDD5',
    danger: '#E11D48',
    dangerSoft: '#FFE4E6',
    statusBarStyle: 'dark-content',
  },
  dark: {
    mode: 'dark',
    name: 'Dark',
    bg: '#0B1220',
    surface: '#111C2E',
    surfaceMuted: '#1E293B',
    textPrimary: '#F8FAFC',
    textSecondary: '#94A3B8',
    border: '#253349',
    primary: '#3B82F6',
    primarySoft: '#1E3A5F',
    accent: '#6366F1',
    success: '#10B981',
    successSoft: '#064E3B',
    warning: '#F59E0B',
    warningSoft: '#451A03',
    danger: '#EF4444',
    dangerSoft: '#450A0A',
    statusBarStyle: 'light-content',
  },
};

const THEME_STORAGE_SERVICE = 'com.safebrowser.theme_mode';

interface ThemeContextValue {
  themeMode: AppThemeMode;
  theme: AppThemeTokens;
  setThemeMode: (mode: AppThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  themeMode: 'default',
  theme: SAFEBROWSER_THEMES.default,
  setThemeMode: () => {},
});

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [themeMode, setThemeModeState] = useState<AppThemeMode>('default');

  useEffect(() => {
    Keychain.getGenericPassword({ service: THEME_STORAGE_SERVICE })
      .then(creds => {
        if (creds && creds.password) {
          const saved = creds.password as AppThemeMode;
          if (saved === 'default' || saved === 'light' || saved === 'dark') {
            setThemeModeState(saved);
          }
        }
      })
      .catch(() => null);
  }, []);

  const setThemeMode = useCallback((mode: AppThemeMode) => {
    setThemeModeState(mode);
    Keychain.setGenericPassword('theme', mode, {
      service: THEME_STORAGE_SERVICE,
    }).catch(() => null);
  }, []);

  return (
    <ThemeContext.Provider
      value={{
        themeMode,
        theme: SAFEBROWSER_THEMES[themeMode],
        setThemeMode,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
