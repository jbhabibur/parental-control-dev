/**
 * ═══════════════════════════════════════════════════════════
 *  CSS CUSTOM PROPERTIES GENERATOR
 *  Converts JS tokens → CSS variables for parent-web (Next.js)
 * ═══════════════════════════════════════════════════════════
 */
import { palette, spacing, radii, fontSizes, fontFamily, transitions } from './tokens';
import { APP_THEMES, type AppThemeMode } from './themes';

/** Generate :root CSS variables from palette + spacing + radii */
export function generateCssVariables(themeMode: AppThemeMode = 'default'): string {
  const theme = APP_THEMES[themeMode];

  return `
:root {
  /* ── Palette ─────────────────────────────── */
${Object.entries(palette).map(([k, v]) => `  --color-${camelToKebab(k)}: ${v};`).join('\n')}

  /* ── Semantic (theme-aware) ──────────────── */
  --bg: ${theme.bg};
  --surface: ${theme.surface};
  --surface-muted: ${theme.surfaceMuted};
  --text-primary: ${theme.textPrimary};
  --text-secondary: ${theme.textSecondary};
  --border: ${theme.border};
  --primary: ${theme.primary};
  --primary-soft: ${theme.primarySoft};
  --accent: ${theme.accent};
  --success: ${theme.success};
  --success-soft: ${theme.successSoft};
  --warning: ${theme.warning};
  --warning-soft: ${theme.warningSoft};
  --danger: ${theme.danger};
  --danger-soft: ${theme.dangerSoft};

  /* ── Spacing ─────────────────────────────── */
${Object.entries(spacing).map(([k, v]) => `  --space-${k}: ${v}px;`).join('\n')}

  /* ── Radii ───────────────────────────────── */
${Object.entries(radii).map(([k, v]) => `  --radius-${k}: ${v === 999 ? '9999px' : `${v}px`};`).join('\n')}

  /* ── Font Sizes ──────────────────────────── */
${Object.entries(fontSizes).map(([k, v]) => `  --text-${k}: ${v}px;`).join('\n')}

  /* ── Font Family ─────────────────────────── */
  --font-sans: ${fontFamily.sans};
  --font-mono: ${fontFamily.mono};

  /* ── Transitions ─────────────────────────── */
${Object.entries(transitions).map(([k, v]) => `  --transition-${k}: ${v};`).join('\n')}

  color-scheme: ${themeMode === 'dark' ? 'dark' : 'light'};
}
`.trim();
}

function camelToKebab(str: string): string {
  return str.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}
