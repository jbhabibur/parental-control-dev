import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';

export interface PermissionWarningBannerProps {
  missingCount: number;
  deviceName?: string;
  onPress: () => void;
  maxWidth?: number;
}

const BASE_WIDTH = 390;

const rScale = (size: number, screenWidth: number, factor = 0.25): number => {
  const scaled = (screenWidth / BASE_WIDTH) * size;
  const result = size + (scaled - size) * factor;
  return PixelRatio.roundToNearestPixel(
    Math.min(size * 1.25, Math.max(size * 0.85, result)),
  );
};

const rFont = (size: number, screenWidth: number): number => {
  return Math.round(
    PixelRatio.roundToNearestPixel(rScale(size, screenWidth, 0.2)),
  );
};

const PermissionWarningBanner: React.FC<PermissionWarningBannerProps> = ({
  missingCount,
  onPress,
  maxWidth,
}) => {
  const { width: screenWidth } = useWindowDimensions();

  if (!missingCount || missingCount <= 0) {
    return null;
  }

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={onPress}
      style={[
        styles.bannerContainer,
        {
          paddingHorizontal: rScale(14, screenWidth),
          paddingVertical: rScale(11, screenWidth),
          borderRadius: rScale(16, screenWidth),
          maxWidth,
        },
      ]}
    >
      <View
        style={[
          styles.infoCircle,
          {
            width: rScale(22, screenWidth),
            height: rScale(22, screenWidth),
            borderRadius: rScale(11, screenWidth),
          },
        ]}
      >
        <Text style={[styles.infoText, { fontSize: rFont(13, screenWidth) }]}>
          i
        </Text>
      </View>

      <Text
        style={[styles.bannerMessage, { fontSize: rFont(13.5, screenWidth) }]}
        numberOfLines={1}
        ellipsizeMode="tail"
      >
        Please grant permissions on the child&apos;s device ({missingCount}{' '}
        missing)
      </Text>

      <Text style={[styles.chevron, { fontSize: rFont(18, screenWidth) }]}>
        ›
      </Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  bannerContainer: {
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    gap: 10,
    marginBottom: 12,
  },
  infoCircle: {
    backgroundColor: '#F59E0B',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  infoText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontStyle: 'italic',
  },
  bannerMessage: {
    flex: 1,
    minWidth: 0,
    color: '#1F2937',
    fontWeight: '500',
  },
  chevron: {
    color: '#6B7280',
    fontWeight: '600',
    flexShrink: 0,
  },
});

export default PermissionWarningBanner;
