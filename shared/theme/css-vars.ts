/**
 * ═══════════════════════════════════════════════════════════
 *  CSS CUSTOM PROPERTIES GENERATOR
 *  Converts JS tokens → CSS variables for parent-web (Next.js)
 * ═══════════════════════════════════════════════════════════
 */
import {
  palette,
  breakpoints,
  containers,
  spacing,
  fluidSpacing,
  radii,
  fontSizes,
  fluidFontSizes,
  lineHeights,
  fontFamily,
  transitions,
} from './tokens';
import { APP_THEMES, type AppThemeMode, type AppThemeTokens } from './themes';

function camelToKebab(str: string): string {
  return str.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

function buildSemanticVarLines(theme: AppThemeTokens): string {
  return [
    `  --bg: ${theme.bg};`,
    `  --surface: ${theme.surface};`,
    `  --surface-elevated: ${theme.surfaceElevated};`,
    `  --surface-muted: ${theme.surfaceMuted};`,
    `  --text-primary: ${theme.textPrimary};`,
    `  --text-secondary: ${theme.textSecondary};`,
    `  --text-muted: ${theme.textMuted};`,
    `  --placeholder: ${theme.placeholder};`,
    `  --border: ${theme.border};`,
    `  --border-subtle: ${theme.borderSubtle};`,
    `  --primary: ${theme.primary};`,
    `  --primary-hover: ${theme.primaryHover};`,
    `  --primary-soft: ${theme.primarySoft};`,
    `  --on-primary: ${theme.onPrimary};`,
    `  --secondary: ${theme.secondary};`,
    `  --secondary-hover: ${theme.secondaryHover};`,
    `  --secondary-soft: ${theme.secondarySoft};`,
    `  --on-secondary: ${theme.onSecondary};`,
    `  --accent: ${theme.accent};`,
    `  --success: ${theme.success};`,
    `  --success-soft: ${theme.successSoft};`,
    `  --warning: ${theme.warning};`,
    `  --warning-soft: ${theme.warningSoft};`,
    `  --danger: ${theme.danger};`,
    `  --danger-soft: ${theme.dangerSoft};`,
  ].join('\n');
}

/** Generate :root CSS variables from palette + responsive tokens + active theme */
export function generateCssVariables(themeMode: AppThemeMode = 'default'): string {
  const theme = APP_THEMES[themeMode];

  return `
:root {
  /* ── Palette ─────────────────────────────── */
${Object.entries(palette)
      .map(([k, v]) => `  --color-${camelToKebab(k)}: ${v};`)
      .join('\n')}

  /* ── Semantic (theme-aware) ──────────────── */
${buildSemanticVarLines(theme)}

  /* ── Breakpoints & Containers (Responsive) ─ */
${Object.entries(breakpoints)
      .map(([k, v]) => `  --breakpoint-${camelToKebab(k)}: ${v}px;`)
      .join('\n')}
${Object.entries(containers)
      .map(([k, v]) => `  --container-${camelToKebab(k)}: ${v}px;`)
      .join('\n')}

  /* ── Spacing (Fixed + Fluid) ─────────────── */
${Object.entries(spacing)
      .map(([k, v]) => `  --space-${k}: ${v}px;`)
      .join('\n')}
${Object.entries(fluidSpacing)
      .map(([k, v]) => `  --fluid-space-${camelToKebab(k)}: ${v};`)
      .join('\n')}

  /* ── Radii ───────────────────────────────── */
${Object.entries(radii)
      .map(([k, v]) => `  --radius-${k}: ${v === 999 ? '9999px' : `${v}px`};`)
      .join('\n')}

  /* ── Font Sizes (Fixed + Fluid) ──────────── */
${Object.entries(fontSizes)
      .map(([k, v]) => `  --text-${k}: ${v}px;`)
      .join('\n')}
${Object.entries(fluidFontSizes)
      .map(([k, v]) => `  --fluid-text-${camelToKebab(k)}: ${v};`)
      .join('\n')}

  /* ── Line Heights & Font Family ──────────── */
${Object.entries(lineHeights)
      .map(([k, v]) => `  --leading-${camelToKebab(k)}: ${v};`)
      .join('\n')}
  --font-sans: ${fontFamily.sans};
  --font-bangla: ${fontFamily.bangla};
  --font-mono: ${fontFamily.mono};

  /* ── Transitions ─────────────────────────── */
${Object.entries(transitions)
      .map(([k, v]) => `  --transition-${k}: ${v};`)
      .join('\n')}

  color-scheme: ${themeMode === 'dark' ? 'dark' : 'light'};
}
`.trim();
}

/** Generate CSS for all themes so switching [data-theme] is instant without reload */
export function generateAllThemeCss(defaultMode: AppThemeMode = 'default'): string {
  const rootVars = generateCssVariables(defaultMode);

  const themeBlocks = (Object.keys(APP_THEMES) as AppThemeMode[])
    .map(mode => {
      const theme = APP_THEMES[mode];
      return `
[data-theme="${mode}"] {
${buildSemanticVarLines(theme)}
  color-scheme: ${mode === 'dark' ? 'dark' : 'light'};
}
`.trim();
    })
    .join('\n\n');

  return `${rootVars}\n\n${themeBlocks}`;
}