/**
 * ═══════════════════════════════════════════════════════════
 *  SEMANTIC THEME — Maps design tokens to meaning-based keys
 *  Used by: parent/, child/, safebrowser/, parent-web/
 * ═══════════════════════════════════════════════════════════
 */
import { palette } from './tokens';

export type AppThemeMode = 'default' | 'light' | 'dark';

/** Full semantic token set that every screen/component uses */
export interface AppThemeTokens {
  mode: AppThemeMode;
  name: string;

  // Backgrounds
  bg: string;
  surface: string;
  surfaceMuted: string;

  // Typography
  textPrimary: string;
  textSecondary: string;

  // Borders
  border: string;

  // Brand
  primary: string;
  primarySoft: string;
  accent: string;

  // Semantic status
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;

  // StatusBar (React Native)
  statusBarStyle: 'light-content' | 'dark-content';
}

// ─── Shared Theme Definitions ──────────────────────────────

export const defaultTheme: AppThemeTokens = {
  mode: 'default',
  name: 'Default',
  bg: '#F3F6FB',
  surface: palette.white,
  surfaceMuted: palette.blue50,
  textPrimary: palette.slate900,
  textSecondary: palette.slate500,
  border: palette.slate200,
  primary: palette.blue600,
  primarySoft: palette.blue50,
  accent: palette.indigo600,
  success: palette.green600,
  successSoft: palette.green100,
  warning: palette.amber600,
  warningSoft: palette.amber100,
  danger: palette.red600,
  dangerSoft: palette.red100,
  statusBarStyle: 'dark-content',
};

export const lightTheme: AppThemeTokens = {
  mode: 'light',
  name: 'Light',
  bg: palette.white,
  surface: palette.slate50,
  surfaceMuted: palette.slate100,
  textPrimary: palette.gray900,
  textSecondary: palette.gray600,
  border: palette.gray200,
  primary: palette.sky600,
  primarySoft: palette.sky50,
  accent: palette.sky500,
  success: palette.green700,
  successSoft: palette.green100,
  warning: palette.orange600,
  warningSoft: palette.orange100,
  danger: palette.red700,
  dangerSoft: palette.rose50,
  statusBarStyle: 'dark-content',
};

export const darkTheme: AppThemeTokens = {
  mode: 'dark',
  name: 'Dark',
  bg: palette.darkBg,
  surface: palette.darkSurface,
  surfaceMuted: palette.darkMuted,
  textPrimary: palette.slate50,
  textSecondary: palette.slate400,
  border: palette.darkBorder,
  primary: palette.blue500,
  primarySoft: palette.darkPrimarySoft,
  accent: palette.indigo500,
  success: palette.green500,
  successSoft: palette.green900,
  warning: palette.amber500,
  warningSoft: palette.amber900,
  danger: palette.red500,
  dangerSoft: palette.red900,
  statusBarStyle: 'light-content',
};

/** All 3 modes keyed for quick lookup */
export const APP_THEMES: Record<AppThemeMode, AppThemeTokens> = {
  default: defaultTheme,
  light: lightTheme,
  dark: darkTheme,
};
