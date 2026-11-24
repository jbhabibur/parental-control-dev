import React, { createContext, useContext, useState, useMemo } from 'react';
import { APP_THEMES } from './themes';
import { ThemeColors, ThemeMode } from './theme.types';

interface ThemeContextValue {
  themeMode: ThemeMode;
  colors: ThemeColors;
  setThemeMode: (mode: ThemeMode) => void;
  cycleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

const THEME_ORDER: ThemeMode[] = ['light', 'dark', 'emerald'];

export function AppThemeProvider({
  children,
  defaultTheme = 'light',
}: {
  children: React.ReactNode;
  defaultTheme?: ThemeMode;
}) {
  const [themeMode, setThemeMode] = useState<ThemeMode>(defaultTheme);

  const cycleTheme = () => {
    setThemeMode(prev => {
      const nextIndex = (THEME_ORDER.indexOf(prev) + 1) % THEME_ORDER.length;
      return THEME_ORDER[nextIndex];
    });
  };

  const value = useMemo(
    () => ({
      themeMode,
      colors: APP_THEMES[themeMode],
      setThemeMode,
      cycleTheme,
    }),
    [themeMode],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useAppTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useAppTheme must be used inside AppThemeProvider');
  }
  return context;
}
