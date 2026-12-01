/**
 * ═══════════════════════════════════════════════════════════
 *  GLOBAL DESIGN TOKENS — Single source of truth
 *  Used by: parent/, child/, safebrowser/, parent-web/
 * ═══════════════════════════════════════════════════════════
 */

// ─── Primitive Color Palette ───────────────────────────────
export const palette = {
  // Brand Primary — Violet (#8774E1)
  violet50: '#F4F2FD',
  violet100: '#E8E3FB',
  violet200: '#D2CAF7',
  violet300: '#B5A8F0',
  violet400: '#9B8AE8',
  violet500: '#8774E1', // Main Brand Color
  violet600: '#6F59D4',
  violet700: '#5842B8',
  violet800: '#453394',
  violet900: '#2E2266',

  // Brand Secondary — Mint (#C9E8DE)
  mint50: '#F4FBF9',
  mint100: '#E4F5EF',
  mint200: '#C9E8DE', // Second Color
  mint300: '#A3D5C5',
  mint400: '#76BEA8',
  mint500: '#4FA389',
  mint600: '#39836C',
  mint700: '#2B6654',
  mint800: '#214E41',
  mint900: '#16362D',

  // Blues (Supporting / Info)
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
  sky50: '#E0F2FE',
  sky500: '#0EA5E9',
  sky600: '#0284C7',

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

  // Night Mode Backgrounds & Surfaces (Deep Violet-Slate)
  nightBg: '#0B0A12',
  nightSurface: '#13111F',
  nightSurfaceElevated: '#1A172A',
  nightMuted: '#221E36',
  nightBorder: '#2C2744',
  nightPrimarySoft: '#251F47',
  nightMintSoft: '#142923',

  // Legacy Dark Aliases (Backward Compatibility)
  darkBg: '#0B0A12',
  darkSurface: '#13111F',
  darkMuted: '#221E36',
  darkBorder: '#2C2744',
  darkPrimarySoft: '#251F47',

  // Pure
  white: '#FFFFFF',
  black: '#000000',
  transparent: 'transparent',
} as const;

// ─── Responsive Breakpoints & Containers ───────────────────
export const breakpoints = {
  xs: 360,
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  '2xl': 1536,
} as const;

export const containers = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1200,
  '2xl': 1400,
  formMaxWidth: 480,
  drawerWidth: 280,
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

// ─── Fluid Spacing (Responsive Web / CSS clamp) ──────────
export const fluidSpacing = {
  pageX: 'clamp(1rem, 3vw, 2.5rem)',
  pageY: 'clamp(1rem, 2.5vw, 2rem)',
  sectionGap: 'clamp(1.5rem, 4vw, 3.5rem)',
  cardPad: 'clamp(0.875rem, 2vw, 1.5rem)',
  gridGap: 'clamp(0.75rem, 1.8vw, 1.5rem)',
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

// ─── Fluid Typography (Responsive Web / CSS clamp) ─────────
export const fluidFontSizes = {
  xs: 'clamp(0.6875rem, 0.2vw + 0.65rem, 0.75rem)',
  sm: 'clamp(0.75rem, 0.25vw + 0.7rem, 0.875rem)',
  base: 'clamp(0.875rem, 0.35vw + 0.8rem, 1rem)',
  lg: 'clamp(1rem, 0.45vw + 0.9rem, 1.125rem)',
  xl: 'clamp(1.125rem, 0.6vw + 1rem, 1.25rem)',
  '2xl': 'clamp(1.25rem, 0.9vw + 1.05rem, 1.5rem)',
  '3xl': 'clamp(1.5rem, 1.4vw + 1.15rem, 2rem)',
  '4xl': 'clamp(1.75rem, 2vw + 1.25rem, 2.5rem)',
} as const;

export const lineHeights = {
  tight: 1.2,
  snug: 1.35,
  normal: 1.5,
  relaxed: 1.65,
  bangla: 1.75,
} as const;

export const fontWeights = {
  normal: '400' as const,
  medium: '500' as const,
  semibold: '600' as const,
  bold: '700' as const,
  extrabold: '800' as const,
} as const;

export const fontFamily = {
  sans: '"Inter", "Noto Sans Bengali", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  bangla: '"Noto Sans Bengali", "Hind Siliguri", ui-sans-serif, system-ui, sans-serif',
  mono: '"SF Mono", "Fira Code", "Fira Mono", "Roboto Mono", Menlo, monospace',
} as const;

// ─── Shadows (iOS / web) ───────────────────────────────────
export const shadows = {
  sm: {
    shadowColor: palette.nightBg,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
  },
  md: {
    shadowColor: palette.nightBg,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
  },
  lg: {
    shadowColor: palette.nightBg,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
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