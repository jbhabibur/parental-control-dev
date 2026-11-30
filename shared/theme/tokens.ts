/**
 * ═══════════════════════════════════════════════════════════
 *  GLOBAL DESIGN TOKENS — Single source of truth
 *  Used by: parent/, child/, safebrowser/, parent-web/
 * ═══════════════════════════════════════════════════════════
 */

// ─── Primitive Color Palette ───────────────────────────────
export const palette = {
  // Blues
  blue50: '#EFF6FF',
  blue100: '#DBEAFE',
  blue200: '#BFDBFE',
  blue400: '#60A5FA',
  blue500: '#3B82F6',
  blue600: '#2563EB',
  blue700: '#1D4ED8',

  // Indigo
  indigo400: '#818CF8',
  indigo500: '#6366F1',
  indigo600: '#4F46E5',

  // Sky
  sky500: '#0EA5E9',
  sky600: '#0284C7',
  sky50: '#E0F2FE',

  // Slate (Neutrals)
  slate50: '#F8FAFC',
  slate100: '#F1F5F9',
  slate200: '#E2E8F0',
  slate300: '#CBD5E1',
  slate400: '#94A3B8',
  slate500: '#64748B',
  slate600: '#475569',
  slate700: '#334155',
  slate800: '#1E293B',
  slate900: '#0F172A',
  slate950: '#020617',

  // Gray
  gray50: '#F9FAFB',
  gray100: '#F3F4F6',
  gray200: '#E5E7EB',
  gray300: '#D1D5DB',
  gray400: '#9CA3AF',
  gray500: '#6B7280',
  gray600: '#4B5563',
  gray800: '#1F2937',
  gray900: '#111827',

  // Green / Success
  green50: '#ECFDF5',
  green100: '#DCFCE7',
  green500: '#10B981',
  green600: '#059669',
  green700: '#16A34A',
  green900: '#064E3B',

  // Amber / Warning
  amber50: '#FFFBEB',
  amber100: '#FEF3C7',
  amber500: '#F59E0B',
  amber600: '#D97706',
  amber700: '#EA580C',
  amber900: '#451A03',

  // Orange
  orange50: '#FFF7ED',
  orange100: '#FFEDD5',
  orange600: '#EA580C',

  // Red / Danger
  red50: '#FEF2F2',
  red100: '#FEE2E2',
  red200: '#FECACA',
  red500: '#EF4444',
  red600: '#DC2626',
  red700: '#E11D48',
  red900: '#450A0A',

  // Rose
  rose50: '#FFE4E6',

  // Dark backgrounds
  darkBg: '#0B1220',
  darkSurface: '#111C2E',
  darkMuted: '#1E293B',
  darkBorder: '#253349',
  darkPrimarySoft: '#1E3A5F',

  // Pure
  white: '#FFFFFF',
  black: '#000000',
  transparent: 'transparent',
} as const;

// ─── Spacing Scale (4px base) ──────────────────────────────
export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  '2xl': 24,
  '3xl': 32,
  '4xl': 40,
  '5xl': 48,
  '6xl': 64,
} as const;

// ─── Border Radius ─────────────────────────────────────────
export const radii = {
  none: 0,
  xs: 4,
  sm: 6,
  md: 8,
  lg: 12,
  xl: 14,
  '2xl': 16,
  '3xl': 20,
  full: 999,
} as const;

// ─── Typography ────────────────────────────────────────────
export const fontSizes = {
  xxs: 10,
  xs: 11,
  sm: 12,
  md: 13,
  base: 14,
  lg: 16,
  xl: 18,
  '2xl': 20,
  '3xl': 24,
  '4xl': 28,
} as const;

export const fontWeights = {
  normal: '400' as const,
  medium: '500' as const,
  semibold: '600' as const,
  bold: '700' as const,
  extrabold: '800' as const,
};

export const fontFamily = {
  sans: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  mono: '"SF Mono", "Fira Code", "Fira Mono", "Roboto Mono", Menlo, monospace',
};

// ─── Shadows (iOS / web) ───────────────────────────────────
export const shadows = {
  sm: {
    shadowColor: palette.slate900,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 4,
  },
  md: {
    shadowColor: palette.slate900,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 12,
  },
  lg: {
    shadowColor: palette.slate900,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.04,
    shadowRadius: 16,
  },
} as const;

// ─── Elevation (Android) ───────────────────────────────────
export const elevations = {
  sm: 1,
  md: 2,
  lg: 4,
  xl: 8,
} as const;

// ─── Z-Index ───────────────────────────────────────────────
export const zIndex = {
  base: 0,
  dropdown: 10,
  sticky: 20,
  overlay: 30,
  modal: 40,
  toast: 50,
} as const;

// ─── Transitions / Animation (web) ────────────────────────
export const transitions = {
  fast: '150ms ease',
  normal: '250ms ease',
  slow: '350ms ease',
} as const;

// ─── Icon Sizes ────────────────────────────────────────────
export const iconSizes = {
  xs: 12,
  sm: 14,
  md: 16,
  lg: 20,
  xl: 24,
  '2xl': 30,
  '3xl': 36,
} as const;
