/**
 * ═══════════════════════════════════════════════════════════
 *  DASHBOARD THEMES (parent-web only)
 *  Maps the shared tokens to parent-web's named theme variants
 * ═══════════════════════════════════════════════════════════
 */
import { palette, containers, spacing } from './tokens';

export type DashboardThemeKey = 'violetMint' | 'ocean' | 'emerald' | 'midnight';

export interface DashboardLayoutTokens {
  sidebarWidth: number;
  mobileDrawerWidth: number;
  headerHeight: number;
  contentMaxWidth: number;
  gridGap: number;
  cardPadding: number;
}

export interface DashboardTheme {
  key: DashboardThemeKey;
  name: string;
  subtitle: string;
  primary: string;
  primaryHover: string;
  primarySoft: string;
  onPrimary: string;
  secondary: string;
  secondarySoft: string;
  onSecondary: string;
  screenBg: string;
  cardBg: string;
  cardElevatedBg: string;
  textPrimary: string;
  textSecondary: string;
  border: string;
  layout: DashboardLayoutTokens;
}

const DEFAULT_DASHBOARD_LAYOUT: DashboardLayoutTokens = {
  sidebarWidth: containers.drawerWidth,
  mobileDrawerWidth: containers.drawerWidth,
  headerHeight: spacing['6xl'],
  contentMaxWidth: containers['2xl'],
  gridGap: spacing.lg,
  cardPadding: spacing.xl,
};

export const DASHBOARD_THEMES: Record<DashboardThemeKey, DashboardTheme> = {
  violetMint: {
    key: 'violetMint',
    name: 'Violet & Mint',
    subtitle: 'Signature #8774E1 violet with #C9E8DE mint accent',
    primary: palette.violet500, // #8774E1
    primaryHover: palette.violet600,
    primarySoft: palette.violet50,
    onPrimary: palette.white,
    secondary: palette.mint200, // #C9E8DE
    secondarySoft: palette.mint50,
    onSecondary: palette.mint900,
    screenBg: palette.violet50,
    cardBg: palette.white,
    cardElevatedBg: palette.mint50,
    textPrimary: palette.slate900,
    textSecondary: palette.slate600,
    border: palette.violet200,
    layout: DEFAULT_DASHBOARD_LAYOUT,
  },
  ocean: {
    key: 'ocean',
    name: 'Ocean & Mint',
    subtitle: 'Classic royal blue paired with #C9E8DE & #8774E1',
    primary: '#3563F6',
    primaryHover: palette.blue700,
    primarySoft: palette.blue50,
    onPrimary: palette.white,
    secondary: palette.mint200,
    secondarySoft: palette.mint50,
    onSecondary: palette.mint900,
    screenBg: '#F3F5FA',
    cardBg: palette.white,
    cardElevatedBg: palette.slate50,
    textPrimary: palette.gray900,
    textSecondary: palette.gray500,
    border: palette.gray200,
    layout: DEFAULT_DASHBOARD_LAYOUT,
  },
  emerald: {
    key: 'emerald',
    name: 'Emerald & Mint',
    subtitle: 'Calm green & soft #C9E8DE mint surface',
    primary: palette.green600,
    primaryHover: palette.green700,
    primarySoft: palette.green50,
    onPrimary: palette.white,
    secondary: palette.mint200,
    secondarySoft: palette.mint100,
    onSecondary: palette.mint900,
    screenBg: '#F2FBF7',
    cardBg: palette.white,
    cardElevatedBg: palette.mint50,
    textPrimary: palette.slate900,
    textSecondary: palette.slate600,
    border: '#D1FAE5',
    layout: DEFAULT_DASHBOARD_LAYOUT,
  },
  midnight: {
    key: 'midnight',
    name: 'Night Mode',
    subtitle: 'Deep violet-slate night mode with #8774E1 & #C9E8DE',
    primary: palette.violet500, // #8774E1
    primaryHover: palette.violet400,
    primarySoft: palette.nightPrimarySoft,
    onPrimary: palette.white,
    secondary: palette.mint300,
    secondarySoft: palette.nightMintSoft,
    onSecondary: palette.mint900,
    screenBg: palette.nightBg,
    cardBg: palette.nightSurface,
    cardElevatedBg: palette.nightSurfaceElevated,
    textPrimary: palette.slate50,
    textSecondary: palette.slate400,
    border: palette.nightBorder,
    layout: DEFAULT_DASHBOARD_LAYOUT,
  },
};