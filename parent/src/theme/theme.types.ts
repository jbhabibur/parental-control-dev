export type ThemeMode = 'light' | 'dark' | 'emerald';

export interface ThemeColors {
  mode: ThemeMode;
  statusBarStyle: 'light-content' | 'dark-content';

  // Primary Brand Colors
  primary: string;
  primaryLight: string;
  headerGradient: [string, string];
  curveGradient: [string, string];

  // Backgrounds & Surfaces
  background: string;
  surface: string;
  surfaceAlt: string;
  modalOverlay: string;

  // Text Colors
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textOnPrimary: string;

  // Borders & Dividers
  border: string;
  divider: string;

  // Badges & Status
  danger: string;
  warning: string;
  proBg: string;
  proText: string;
  tabActiveBg: string;
  tabInactiveIcon: string;
}
