'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { ThemeKey } from './types';

export interface DashboardTheme {
  key: ThemeKey;
  name: string;
  subtitle: string;
  primary: string;
  primarySoft: string;
  screenBg: string;
  cardBg: string;
  textPrimary: string;
  textSecondary: string;
  border: string;
}

export const DASHBOARD_THEMES: Record<ThemeKey, DashboardTheme> = {
  ocean: {
    key: 'ocean',
    name: 'Ocean Blue',
    subtitle: 'Classic royal blue & soft slate',
    primary: '#3563F6',
    primarySoft: '#EEF2FF',
    screenBg: '#F3F5FA',
    cardBg: '#FFFFFF',
    textPrimary: '#111827',
    textSecondary: '#6B7280',
    border: '#E5E7EB',
  },
  emerald: {
    key: 'emerald',
    name: 'Emerald Fresh',
    subtitle: 'Calm green & soft mint surface',
    primary: '#059669',
    primarySoft: '#ECFDF5',
    screenBg: '#F2FBF7',
    cardBg: '#FFFFFF',
    textPrimary: '#0F172A',
    textSecondary: '#475569',
    border: '#D1FAE5',
  },
  sunset: {
    key: 'sunset',
    name: 'Sunset Warm',
    subtitle: 'Warm amber-coral & cream tint',
    primary: '#EA580C',
    primarySoft: '#FFF7ED',
    screenBg: '#FDF7F2',
    cardBg: '#FFFFFF',
    textPrimary: '#1C1917',
    textSecondary: '#57534E',
    border: '#FFEDD5',
  },
  midnight: {
    key: 'midnight',
    name: 'Midnight Slate',
    subtitle: 'Sleek dark mode for low light',
    primary: '#6366F1',
    primarySoft: '#1E293B',
    screenBg: '#0B1120',
    cardBg: '#111827',
    textPrimary: '#F8FAFC',
    textSecondary: '#94A3B8',
    border: '#1E293B',
  },
};

interface ThemeContextValue {
  themeKey: ThemeKey;
  theme: DashboardTheme;
  setThemeKey: (k: ThemeKey) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  themeKey: 'ocean',
  theme: DASHBOARD_THEMES.ocean,
  setThemeKey: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeKey, setThemeKeyState] = useState<ThemeKey>('ocean');

  useEffect(() => {
    const saved = localStorage.getItem('parent_web_theme') as ThemeKey | null;
    if (saved && DASHBOARD_THEMES[saved]) {
      setThemeKeyState(saved);
    }
  }, []);

  const setThemeKey = useCallback((k: ThemeKey) => {
    setThemeKeyState(k);
    localStorage.setItem('parent_web_theme', k);
  }, []);

  return (
    <ThemeContext.Provider value={{ themeKey, theme: DASHBOARD_THEMES[themeKey], setThemeKey }}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useAppTheme = () => useContext(ThemeContext);
