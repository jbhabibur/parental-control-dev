/**
 * ═══════════════════════════════════════════════════════════
 *  SHARED THEME — Barrel export
 *  import { palette, spacing, APP_THEMES, ... } from '../../shared/theme';
 * ═══════════════════════════════════════════════════════════
 */

// Primitive & Responsive design tokens
export {
    palette,
    breakpoints,
    containers,
    spacing,
    fluidSpacing,
    radii,
    fontSizes,
    fluidFontSizes,
    lineHeights,
    fontWeights,
    fontFamily,
    shadows,
    elevations,
    zIndex,
    transitions,
    iconSizes,
} from './tokens';

// Semantic themes (3 modes: default, light, dark/night)
export {
    APP_THEMES,
    defaultTheme,
    lightTheme,
    darkTheme,
} from './themes';
export type { AppThemeMode, AppThemeTokens } from './themes';

// Dashboard themes & layout tokens (parent-web)
export { DASHBOARD_THEMES } from './dashboard-themes';
export type {
    DashboardThemeKey,
    DashboardTheme,
    DashboardLayoutTokens,
} from './dashboard-themes';

// CSS variable generators (parent-web)
export { generateCssVariables, generateAllThemeCss } from './css-vars';