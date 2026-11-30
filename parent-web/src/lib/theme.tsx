'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { DASHBOARD_THEMES } from '../../../shared/theme';
import type { DashboardThemeKey, DashboardTheme } from '../../../shared/theme';

export type { DashboardThemeKey, DashboardTheme };

// Re-export ThemeKey for backward compatibility with existing code
export type ThemeKey = DashboardThemeKey;

interface ThemeContextValue {
  themeKey: DashboardThemeKey;
  theme: DashboardTheme;
  setThemeKey: (k: DashboardThemeKey) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  themeKey: 'ocean',
  theme: DASHBOARD_THEMES.ocean,
  setThemeKey: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeKey, setThemeKeyState] = useState<DashboardThemeKey>('ocean');

  useEffect(() => {
    const saved = localStorage.getItem('parent_web_theme') as DashboardThemeKey | null;
    if (saved && DASHBOARD_THEMES[saved]) {
      setThemeKeyState(saved);
    }
  }, []);

  const setThemeKey = useCallback((k: DashboardThemeKey) => {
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
