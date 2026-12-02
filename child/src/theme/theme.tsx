import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
} from 'react';
import * as Keychain from 'react-native-keychain';

export type AppThemeMode = 'default' | 'light' | 'dark';

export type DashboardThemeKey =
  | 'violetMint'
  | 'oceanBlue'
  | 'emeraldFresh'
  | 'sunsetWarm';

export interface AppThemeTokens {
  mode: AppThemeMode;
  bg: string;
  surface: string;
  surfaceElevated: string;
  primary: string;
  primarySoft: string;
  secondary: string;
  accent: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  border: string;
  divider: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  statusBarStyle: 'dark-content' | 'light-content';
}

export interface DashboardTheme {
  key: DashboardThemeKey;
  name: string;
  screenBg: string;
  cardBg: string;
  headerBg: string;
  primary: string;
  accent: string;
  pillBg: string;
  pillText: string;
}

export const APP_THEMES: Record<AppThemeMode, AppThemeTokens> = {
  default: {
    mode: 'default',
    bg: '#F8FAFC',
    surface: '#FFFFFF',
    surfaceElevated: '#F1F5F9',
    primary: '#3B66F5',
    primarySoft: '#EEF2FF',
    secondary: '#6366F1',
    accent: '#10B981',
    textPrimary: '#0F172A',
    textSecondary: '#475569',
    textMuted: '#64748B',
    border: '#E2E8F0',
    divider: '#F1F5F9',
    success: '#059669',
    successSoft: '#ECFDF5',
    warning: '#D97706',
    warningSoft: '#FFFBEB',
    danger: '#DC2626',
    dangerSoft: '#FEF2F2',
    statusBarStyle: 'dark-content',
  },
  light: {
    mode: 'light',
    bg: '#FFFFFF',
    surface: '#F8FAFC',
    surfaceElevated: '#F3F4F6',
    primary: '#3B66F5',
    primarySoft: '#EEF2FF',
    secondary: '#4F46E5',
    accent: '#059669',
    textPrimary: '#111827',
    textSecondary: '#374151',
    textMuted: '#6B7280',
    border: '#E5E7EB',
    divider: '#F3F4F6',
    success: '#059669',
    successSoft: '#ECFDF5',
    warning: '#D97706',
    warningSoft: '#FFFBEB',
    danger: '#DC2626',
    dangerSoft: '#FEF2F2',
    statusBarStyle: 'dark-content',
  },
  dark: {
    mode: 'dark',
    bg: '#0B1120',
    surface: '#111827',
    surfaceElevated: '#1E293B',
    primary: '#60A5FA',
    primarySoft: '#1E293B',
    secondary: '#818CF8',
    accent: '#34D399',
    textPrimary: '#F8FAFC',
    textSecondary: '#CBD5E1',
    textMuted: '#94A3B8',
    border: '#1E293B',
    divider: '#1E293B',
    success: '#34D399',
    successSoft: '#064E3B',
    warning: '#FBBF24',
    warningSoft: '#451A03',
    danger: '#F87171',
    dangerSoft: '#450A0A',
    statusBarStyle: 'light-content',
  },
};

export const DASHBOARD_THEMES: Record<DashboardThemeKey, DashboardTheme> = {
  violetMint: {
    key: 'violetMint',
    name: 'Violet Mint',
    screenBg: '#FFFFFF',
    cardBg: '#F8FAFC',
    headerBg: '#EEF2FF',
    primary: '#3B66F5',
    accent: '#10B981',
    pillBg: '#EEF2FF',
    pillText: '#3B66F5',
  },
  oceanBlue: {
    key: 'oceanBlue',
    name: 'Ocean Blue',
    screenBg: '#F8FAFC',
    cardBg: '#FFFFFF',
    headerBg: '#E0F2FE',
    primary: '#0284C7',
    accent: '#0EA5E9',
    pillBg: '#E0F2FE',
    pillText: '#0369A1',
  },
  emeraldFresh: {
    key: 'emeraldFresh',
    name: 'Emerald Fresh',
    screenBg: '#F8FAFC',
    cardBg: '#FFFFFF',
    headerBg: '#ECFDF5',
    primary: '#059669',
    accent: '#10B981',
    pillBg: '#ECFDF5',
    pillText: '#047857',
  },
  sunsetWarm: {
    key: 'sunsetWarm',
    name: 'Sunset Warm',
    screenBg: '#FFFBEB',
    cardBg: '#FFFFFF',
    headerBg: '#FEF3C7',
    primary: '#D97706',
    accent: '#F59E0B',
    pillBg: '#FEF3C7',
    pillText: '#B45309',
  },
};

export interface CombinedTheme extends AppThemeTokens {
  dashboardTheme: DashboardTheme;
  dashboardThemeKey: DashboardThemeKey;
  screenBg: string;
  cardBg: string;
  textMuted: string;
}

const THEME_STORAGE_SERVICE = 'com.childapp.theme_mode';
const DASHBOARD_THEME_SERVICE = 'child_dashboard_theme';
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
    primary: mode === 'dark' ? base.primary : dash.primary || base.primary,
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
  setThemeMode: () => {},
  setDashboardThemeKey: () => {},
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
    Keychain.setGenericPassword('child_theme', mode, {
      service: THEME_STORAGE_SERVICE,
    }).catch(() => null);
  }, []);

  const setDashboardThemeKey = useCallback((key: DashboardThemeKey) => {
    setDashboardThemeKeyState(key);
    Keychain.setGenericPassword('child_dashboard_theme', key, {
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