/**
 * ═══════════════════════════════════════════════════════════
 *  DASHBOARD THEMES (parent-web only)
 *  Maps the shared tokens to parent-web's named theme variants
 * ═══════════════════════════════════════════════════════════
 */
import { palette } from './tokens';

export type DashboardThemeKey = 'ocean' | 'emerald' | 'sunset' | 'midnight';

export interface DashboardTheme {
  key: DashboardThemeKey;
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

export const DASHBOARD_THEMES: Record<DashboardThemeKey, DashboardTheme> = {
  ocean: {
    key: 'ocean',
    name: 'Ocean Blue',
    subtitle: 'Classic royal blue & soft slate',
    primary: '#3563F6',
    primarySoft: palette.blue50,
    screenBg: '#F3F5FA',
    cardBg: palette.white,
    textPrimary: palette.gray900,
    textSecondary: palette.gray500,
    border: palette.gray200,
  },
  emerald: {
    key: 'emerald',
    name: 'Emerald Fresh',
    subtitle: 'Calm green & soft mint surface',
    primary: palette.green600,
    primarySoft: palette.green50,
    screenBg: '#F2FBF7',
    cardBg: palette.white,
    textPrimary: palette.slate900,
    textSecondary: palette.slate600,
    border: '#D1FAE5',
  },
  sunset: {
    key: 'sunset',
    name: 'Sunset Warm',
    subtitle: 'Warm amber-coral & cream tint',
    primary: palette.orange600,
    primarySoft: palette.orange50,
    screenBg: '#FDF7F2',
    cardBg: palette.white,
    textPrimary: '#1C1917',
    textSecondary: '#57534E',
    border: palette.orange100,
  },
  midnight: {
    key: 'midnight',
    name: 'Midnight Slate',
    subtitle: 'Sleek dark mode for low light',
    primary: palette.indigo500,
    primarySoft: palette.darkMuted,
    screenBg: palette.darkBg,
    cardBg: palette.gray800,
    textPrimary: palette.slate50,
    textSecondary: palette.slate400,
    border: palette.darkMuted,
  },
};
