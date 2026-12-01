import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
} from 'react';
import * as Keychain from 'react-native-keychain';
import {
  APP_THEMES,
  DASHBOARD_THEMES,
  type AppThemeMode,
  type AppThemeTokens,
  type DashboardThemeKey,
  type DashboardTheme,
} from '@shared/theme';

export type { AppThemeMode, AppThemeTokens, DashboardThemeKey, DashboardTheme };

export interface CombinedTheme extends AppThemeTokens {
  dashboardTheme: DashboardTheme;
  dashboardThemeKey: DashboardThemeKey;
  screenBg: string;
  cardBg: string;
  textMuted: string;
}

const THEME_STORAGE_SERVICE = 'com.parentapp.theme_mode';
const DASHBOARD_THEME_SERVICE = 'parent_dashboard_theme';
const DEFAULT_DASHBOARD_KEY: DashboardThemeKey = 'violetMint';

interface ThemeContextValue {
  themeMode: AppThemeMode;
  theme: CombinedTheme;
  dashboardThemeKey: DashboardThemeKey;
  dashboardTheme: DashboardTheme;
  setThemeMode: (mode: AppThemeMode) => void;
  setDashboardThemeKey: (key: DashboardThemeKey) => void;
}

const buildCombinedTheme = (
  mode: AppThemeMode,
  dashKey: DashboardThemeKey,
): CombinedTheme => {
  const base = APP_THEMES[mode] || APP_THEMES.default;
  const dash =
    DASHBOARD_THEMES[dashKey] || DASHBOARD_THEMES[DEFAULT_DASHBOARD_KEY];

  return {
    ...base,
    dashboardTheme: dash,
    dashboardThemeKey: dash.key,
    screenBg: mode === 'dark' ? base.bg : dash.screenBg || base.bg,
    cardBg: mode === 'dark' ? base.surface : dash.cardBg || base.surface,
    textMuted: base.textMuted || base.textSecondary,
  };
};

const ThemeContext = createContext<ThemeContextValue>({
  themeMode: 'default',
  theme: buildCombinedTheme('default', DEFAULT_DASHBOARD_KEY),
  dashboardThemeKey: DEFAULT_DASHBOARD_KEY,
  dashboardTheme: DASHBOARD_THEMES[DEFAULT_DASHBOARD_KEY],
  setThemeMode: () => { },
  setDashboardThemeKey: () => { },
});

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [themeMode, setThemeModeState] = useState<AppThemeMode>('default');
  const [dashboardThemeKey, setDashboardThemeKeyState] =
    useState<DashboardThemeKey>(DEFAULT_DASHBOARD_KEY);

  useEffect(() => {
    Keychain.getGenericPassword({ service: THEME_STORAGE_SERVICE })
      .then(creds => {
        if (!creds) return;
        const saved = creds.password as AppThemeMode;
        if (saved === 'default' || saved === 'light' || saved === 'dark') {
          setThemeModeState(saved);
        }
      })
      .catch(() => null);

    Keychain.getGenericPassword({ service: DASHBOARD_THEME_SERVICE })
      .then(creds => {
        if (!creds) return;
        if (creds.password in DASHBOARD_THEMES) {
          setDashboardThemeKeyState(creds.password as DashboardThemeKey);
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

  const setDashboardThemeKey = useCallback((key: DashboardThemeKey) => {
    setDashboardThemeKeyState(key);
    Keychain.setGenericPassword(DASHBOARD_THEME_SERVICE, key, {
      service: DASHBOARD_THEME_SERVICE,
    }).catch(() => null);
  }, []);

  const value = useMemo<ThemeContextValue>(() => {
    const combined = buildCombinedTheme(themeMode, dashboardThemeKey);
    return {
      themeMode,
      theme: combined,
      dashboardThemeKey,
      dashboardTheme: combined.dashboardTheme,
      setThemeMode,
      setDashboardThemeKey,
    };
  }, [themeMode, dashboardThemeKey, setThemeMode, setDashboardThemeKey]);

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);