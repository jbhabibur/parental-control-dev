import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import * as Keychain from 'react-native-keychain';
import { APP_THEMES } from '../../../shared/theme';
import type { AppThemeMode, AppThemeTokens } from '../../../shared/theme';

export type { AppThemeMode, AppThemeTokens };

const THEME_STORAGE_SERVICE = 'com.childapp.theme_mode';

interface ThemeContextValue {
  themeMode: AppThemeMode;
  theme: AppThemeTokens;
  setThemeMode: (mode: AppThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  themeMode: 'default',
  theme: APP_THEMES.default,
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
        theme: APP_THEMES[themeMode],
        setThemeMode,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
