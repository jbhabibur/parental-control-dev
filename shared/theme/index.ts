/**
 * ═══════════════════════════════════════════════════════════
 *  SHARED THEME — Barrel export
 *  import { palette, spacing, APP_THEMES, ... } from '../../shared/theme';
 * ═══════════════════════════════════════════════════════════
 */

// Primitive design tokens
export { palette, spacing, radii, fontSizes, fontWeights, fontFamily, shadows, elevations, zIndex, transitions, iconSizes } from './tokens';

// Semantic themes (3 modes)
export { APP_THEMES, defaultTheme, lightTheme, darkTheme } from './themes';
export type { AppThemeMode, AppThemeTokens } from './themes';

// Dashboard themes (parent-web)
export { DASHBOARD_THEMES } from './dashboard-themes';
export type { DashboardThemeKey, DashboardTheme } from './dashboard-themes';

// CSS variable generator (parent-web)
export { generateCssVariables } from './css-vars';
