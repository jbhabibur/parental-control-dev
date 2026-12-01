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

  // Backgrounds & Surfaces
  bg: string;
  surface: string;
  surfaceElevated: string;
  surfaceMuted: string;

  // Typography
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  placeholder: string;

  // Borders
  border: string;
  borderSubtle: string;

  // Brand (Primary = #8774E1, Secondary = #C9E8DE)
  primary: string;
  primaryHover: string;
  primarySoft: string;
  onPrimary: string;

  secondary: string;
  secondaryHover: string;
  secondarySoft: string;
  onSecondary: string;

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

/** Default Theme: Clean Soft Violet & Mint Tint */
export const defaultTheme: AppThemeTokens = {
  mode: 'default',
  name: 'Default',

  bg: palette.violet50,
  surface: palette.white,
  surfaceElevated: palette.mint50,
  surfaceMuted: palette.violet100,

  textPrimary: palette.slate900,
  textSecondary: palette.slate600,
  textMuted: palette.slate500,
  placeholder: palette.slate400,

  border: palette.violet200,
  borderSubtle: palette.slate200,

  primary: palette.violet500, // #8774E1
  primaryHover: palette.violet600,
  primarySoft: palette.violet100,
  onPrimary: palette.white,

  secondary: palette.mint200, // #C9E8DE
  secondaryHover: palette.mint300,
  secondarySoft: palette.mint100,
  onSecondary: palette.mint900,

  accent: palette.mint600,

  success: palette.green600,
  successSoft: palette.green100,
  warning: palette.amber600,
  warningSoft: palette.amber100,
  danger: palette.red600,
  dangerSoft: palette.red100,

  statusBarStyle: 'dark-content',
};

/** Light Theme: Crisp Pure White with #8774E1 & #C9E8DE */
export const lightTheme: AppThemeTokens = {
  mode: 'light',
  name: 'Light',

  bg: palette.white,
  surface: palette.gray50,
  surfaceElevated: palette.white,
  surfaceMuted: palette.gray100,

  textPrimary: palette.gray900,
  textSecondary: palette.gray600,
  textMuted: palette.gray500,
  placeholder: palette.gray400,

  border: palette.gray200,
  borderSubtle: palette.gray100,

  primary: palette.violet500, // #8774E1
  primaryHover: palette.violet600,
  primarySoft: palette.violet50,
  onPrimary: palette.white,

  secondary: palette.mint200, // #C9E8DE
  secondaryHover: palette.mint300,
  secondarySoft: palette.mint50,
  onSecondary: palette.mint900,

  accent: palette.mint500,

  success: palette.green700,
  successSoft: palette.green100,
  warning: palette.orange600,
  warningSoft: palette.orange100,
  danger: palette.red700,
  dangerSoft: palette.rose50,

  statusBarStyle: 'dark-content',
};

/** Night / Dark Theme: Deep Violet-Slate with Luminous #8774E1 & Balanced Mint */
export const darkTheme: AppThemeTokens = {
  mode: 'dark',
  name: 'Dark',

  bg: palette.nightBg,
  surface: palette.nightSurface,
  surfaceElevated: palette.nightSurfaceElevated,
  surfaceMuted: palette.nightMuted,

  textPrimary: palette.slate50,
  textSecondary: palette.slate300,
  textMuted: palette.slate400,
  placeholder: palette.slate500,

  border: palette.nightBorder,
  borderSubtle: palette.nightMuted,

  primary: palette.violet500, // #8774E1
  primaryHover: palette.violet400,
  primarySoft: palette.nightPrimarySoft,
  onPrimary: palette.white,

  secondary: palette.mint300,
  secondaryHover: palette.mint200, // #C9E8DE
  secondarySoft: palette.nightMintSoft,
  onSecondary: palette.mint900,

  accent: palette.mint400,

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