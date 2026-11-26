import { Dimensions, PixelRatio } from 'react-native';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

// Standard base design dimensions (iPhone 13/14 / standard Android 375x812)
const BASE_WIDTH = 375;
const BASE_HEIGHT = 812;

// Scale horizontally based on screen width
export const scaleWidth = (size: number): number => {
  return (SCREEN_WIDTH / BASE_WIDTH) * size;
};

// Scale vertically based on screen height
export const scaleHeight = (size: number): number => {
  return (SCREEN_HEIGHT / BASE_HEIGHT) * size;
};

// Moderate scale for padding, radius, and icons (prevents over-scaling on tablets)
export const moderateScale = (size: number, factor = 0.5): number => {
  return size + (scaleWidth(size) - size) * factor;
};

// Responsive font size respecting user accessibility font settings safely
export const scaleFont = (size: number): number => {
  const newSize = moderateScale(size, 0.45);
  return Math.round(PixelRatio.roundToNearestPixel(newSize));
};

// Screen breakpoints
export const isSmallDevice = SCREEN_WIDTH < 360;
export const isTablet = SCREEN_WIDTH >= 768;
