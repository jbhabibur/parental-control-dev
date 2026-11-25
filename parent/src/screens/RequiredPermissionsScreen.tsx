import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  StatusBar,
  RefreshControl,
  ActivityIndicator,
  Alert,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import * as Keychain from 'react-native-keychain';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';
import apiClient from '../api/client';
import { socket } from '../services/socketService';

export interface MissingPermissionEntry {
  key: string;
  label: string;
  reason: string;
  icon: string;
}

type Props = NativeStackScreenProps<RootStackParamList, 'RequiredPermissions'>;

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

const PERMISSION_META: Record<
  string,
  { label: string; reason: string; icon: string }
> = {
  ACCESSIBILITY: {
    label: 'App Blocking & Tamper Protection',
    reason:
      "You haven't granted permission to Accessibility on the child's device.",
    icon: '🛡️',
  },
  USAGE_STATS: {
    label: 'Usage Limits & Screen Time',
    reason:
      "You haven't granted permission to Usage Access on the child's device.",
    icon: '⏱️',
  },
  SYSTEM_ALERT_WINDOW: {
    label: 'Block & Lock Screen Overlay',
    reason:
      "You haven't granted Display Over Other Apps permission on the child's device.",
    icon: '🪟',
  },
  DEVICE_ADMIN: {
    label: 'Uninstall & Reset Protection',
    reason:
      "You haven't activated Device Admin permission on the child's device.",
    icon: '🔒',
  },
};

const DEFAULT_MISSING_PERMISSIONS: MissingPermissionEntry[] = [
  {
    key: 'ACCESSIBILITY',
    ...PERMISSION_META.ACCESSIBILITY,
  },
  {
    key: 'USAGE_STATS',
    ...PERMISSION_META.USAGE_STATS,
  },
  {
    key: 'SYSTEM_ALERT_WINDOW',
    ...PERMISSION_META.SYSTEM_ALERT_WINDOW,
  },
  {
    key: 'DEVICE_ADMIN',
    ...PERMISSION_META.DEVICE_ADMIN,
  },
];

const mapRawPermissions = (
  rawList?: Array<{ key?: string; label?: string; reason?: string }>,
  fallbackCount?: number,
): MissingPermissionEntry[] => {
  if (Array.isArray(rawList) && rawList.length > 0) {
    return rawList.map((item, idx) => {
      const key = (item.key || `PERM_${idx}`).toUpperCase();
      const meta = PERMISSION_META[key];
      return {
        key,
        label: item.label || meta?.label || key,
        reason:
          item.reason ||
          meta?.reason ||
          "You haven't granted this permission on the child's device.",
        icon: meta?.icon || '⚠️',
      };
    });
  }

  if (typeof fallbackCount === 'number') {
    const safeCount = Math.max(
      0,
      Math.min(DEFAULT_MISSING_PERMISSIONS.length, fallbackCount),
    );
    return DEFAULT_MISSING_PERMISSIONS.slice(0, safeCount);
  }

  return DEFAULT_MISSING_PERMISSIONS;
};

const RequiredPermissionsScreen: React.FC<Props> = ({ navigation, route }) => {
  const { width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const isSmallScreen = screenWidth < 360;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 640 : undefined;
  const hPad = rScale(isSmallScreen ? 14 : 18, screenWidth);
  const topInset = Math.max(insets.top, StatusBar.currentHeight || 0);
  const bottomInset = Math.max(insets.bottom, rScale(16, screenWidth));

  const deviceObj = route.params?.device as any;
  const childDeviceId: string | undefined = deviceObj?.id;
  const hardwareId: string | undefined = deviceObj?.hardwareId;
  const resolvedDeviceName: string =
    deviceObj?.deviceName ||
    deviceObj?.name ||
    deviceObj?.deviceModel ||
    'Child Device';

  const [missingItems, setMissingItems] = useState<MissingPermissionEntry[]>(
    () =>
      mapRawPermissions(
        route.params?.missingPermissions,
        route.params?.missingPermissionsCount,
      ),
  );
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [checkingLive, setCheckingLive] = useState<boolean>(false);

  const syncFromBackend = useCallback(
    async (isPullToRefresh = false) => {
      if (!childDeviceId && !hardwareId) return;

      try {
        if (isPullToRefresh) {
          setRefreshing(true);
        } else {
          setCheckingLive(true);
        }

        const credentials = await Keychain.getGenericPassword();
        const token = credentials ? credentials.password : '';

        const response = await apiClient.get('/parent/dashboard', {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });

        const devicesList: any[] = response.data?.data?.devices || [];
        const matched = devicesList.find(
          d =>
            (childDeviceId && d.id === childDeviceId) ||
            (hardwareId && d.hardwareId === hardwareId),
        );

        if (matched) {
          const count = matched.alertSummary?.missingPermissionsCount;
          if (typeof count === 'number') {
            setMissingItems(mapRawPermissions(undefined, count));
          }
        }
      } catch (error: any) {
        if (isPullToRefresh) {
          Alert.alert(
            'Refresh Failed',
            error.response?.data?.message ||
              'Could not check child device permissions.',
          );
        }
      } finally {
        setRefreshing(false);
        setCheckingLive(false);
      }
    },
    [childDeviceId, hardwareId],
  );

  useEffect(() => {
    const handlePermissionOff = (payload: {
      deviceId?: string;
      hardwareId?: string;
      missingPermissions?: Array<{
        key?: string;
        label?: string;
        reason?: string;
      }>;
      missingPermissionsCount?: number;
    }) => {
      const sameDevice =
        (childDeviceId && payload?.deviceId === childDeviceId) ||
        (hardwareId && payload?.hardwareId === hardwareId);

      if (!sameDevice) return;

      setMissingItems(
        mapRawPermissions(
          payload.missingPermissions,
          payload.missingPermissionsCount,
        ),
      );
    };

    socket.on('parent:permission_off', handlePermissionOff);
    return () => {
      socket.off('parent:permission_off', handlePermissionOff);
    };
  }, [childDeviceId, hardwareId]);

  const isFullyProtected = missingItems.length === 0;

  const missingHeaderText = useMemo(() => {
    const count = missingItems.length;
    return `${count} ${count === 1 ? 'permission' : 'permissions'} missing`;
  }, [missingItems.length]);

  const handleOpenGuideModal = (item: MissingPermissionEntry) => {
    Alert.alert(
      item.label,
      `${item.reason}\n\nOpen the Child App on "${resolvedDeviceName}" and enable this permission under Settings & Permissions.`,
      [{ text: 'Got it', style: 'default' }],
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right']}>
      <StatusBar barStyle="dark-content" />

      {/* Top Hero Banner with Header + Warning Icon + Protection Status */}
      <View
        style={[
          styles.heroBanner,
          {
            paddingTop: topInset + rScale(10, screenWidth),
            paddingHorizontal: hPad,
            paddingBottom: rScale(24, screenWidth),
            backgroundColor: isFullyProtected ? '#ECFDF5' : '#FEF3C7',
          },
        ]}
      >
        <View
          style={[
            styles.headerRow,
            contentMaxWidth
              ? { maxWidth: contentMaxWidth, alignSelf: 'center' }
              : null,
          ]}
        >
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => navigation.goBack()}
            style={[
              styles.iconCircleBtn,
              {
                width: rScale(36, screenWidth),
                height: rScale(36, screenWidth),
                borderRadius: rScale(18, screenWidth),
              },
            ]}
          >
            <Text
              style={[styles.navGlyph, { fontSize: rFont(20, screenWidth) }]}
            >
              ←
            </Text>
          </TouchableOpacity>

          <Text
            style={[styles.headerTitle, { fontSize: rFont(17, screenWidth) }]}
            numberOfLines={1}
          >
            Check the Required Permissions
          </Text>

          <TouchableOpacity
            activeOpacity={0.75}
            disabled={checkingLive || refreshing}
            onPress={() => syncFromBackend(false)}
            style={[
              styles.iconCircleBtn,
              {
                width: rScale(36, screenWidth),
                height: rScale(36, screenWidth),
                borderRadius: rScale(18, screenWidth),
              },
            ]}
          >
            {checkingLive ? (
              <ActivityIndicator size="small" color="#111827" />
            ) : (
              <Text
                style={[styles.navGlyph, { fontSize: rFont(19, screenWidth) }]}
              >
                ↻
              </Text>
            )}
          </TouchableOpacity>
        </View>

        {/* Warning / Shield Emblem */}
        <View
          style={[
            styles.heroCenterWrap,
            contentMaxWidth
              ? { maxWidth: contentMaxWidth, alignSelf: 'center' }
              : null,
          ]}
        >
          <View
            style={[
              styles.emblemBadge,
              {
                width: rScale(58, screenWidth),
                height: rScale(58, screenWidth),
                borderRadius: rScale(18, screenWidth),
                backgroundColor: isFullyProtected ? '#10B981' : '#F59E0B',
              },
            ]}
          >
            <Text
              style={[
                styles.emblemSymbol,
                { fontSize: rFont(28, screenWidth) },
              ]}
            >
              {isFullyProtected ? '✓' : '!'}
            </Text>
          </View>

          <Text
            style={[
              styles.heroTitle,
              {
                fontSize: rFont(20, screenWidth),
                lineHeight: rFont(27, screenWidth),
              },
            ]}
          >
            {isFullyProtected
              ? `${resolvedDeviceName} is fully protected`
              : `${resolvedDeviceName} is not fully protected`}
          </Text>
        </View>
      </View>

      {/* Scrollable Content */}
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: hPad,
            paddingTop: rScale(14, screenWidth),
            paddingBottom: bottomInset + rScale(24, screenWidth),
            maxWidth: contentMaxWidth,
            width: '100%',
            alignSelf: 'center',
          },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => syncFromBackend(true)}
            colors={['#4F46E5']}
            tintColor="#4F46E5"
          />
        }
      >
        {/* Instruction Card */}
        <View
          style={[styles.instructionCard, { padding: rScale(15, screenWidth) }]}
        >
          <View style={styles.instructionTextCol}>
            <Text
              style={[
                styles.instructionTitle,
                {
                  fontSize: rFont(13.5, screenWidth),
                  lineHeight: rFont(19, screenWidth),
                },
              ]}
            >
              Open the <Text style={styles.boldAccent}>Child App</Text> on your
              child&apos;s device and follow the instructions to grant
              permissions.
            </Text>

            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() =>
                Alert.alert(
                  'Child App Not Visible?',
                  'On MIUI / HyperOS or Android devices, open App Info for the Child App and enable Autostart, Unrestricted Battery, and Display Over Other Apps.',
                )
              }
              style={styles.linkRow}
            >
              <Text
                style={[styles.linkText, { fontSize: rFont(13, screenWidth) }]}
              >
                Child app hidden or killed?
              </Text>
              <Text
                style={[
                  styles.linkChevron,
                  { fontSize: rFont(15, screenWidth) },
                ]}
              >
                ›
              </Text>
            </TouchableOpacity>
          </View>

          <View
            style={[
              styles.deviceMiniIllustration,
              {
                width: rScale(54, screenWidth),
                height: rScale(68, screenWidth),
                borderRadius: rScale(12, screenWidth),
              },
            ]}
          >
            <Text style={{ fontSize: rFont(24, screenWidth) }}>📱</Text>
          </View>
        </View>

        {/* Missing Permissions List */}
        {!isFullyProtected ? (
          <View style={styles.missingSection}>
            <Text
              style={[
                styles.missingCountHeading,
                { fontSize: rFont(14.5, screenWidth) },
              ]}
            >
              {missingHeaderText}
            </Text>

            <View
              style={[
                styles.permissionListCard,
                { paddingVertical: rScale(6, screenWidth) },
              ]}
            >
              {missingItems.map((item, index) => {
                const isLast = index === missingItems.length - 1;
                return (
                  <TouchableOpacity
                    key={item.key}
                    activeOpacity={0.75}
                    onPress={() => handleOpenGuideModal(item)}
                    style={[
                      styles.permissionRow,
                      {
                        paddingHorizontal: rScale(14, screenWidth),
                        paddingVertical: rScale(13, screenWidth),
                      },
                      !isLast && styles.permissionRowDivider,
                    ]}
                  >
                    <View
                      style={[
                        styles.permIconCircle,
                        {
                          width: rScale(34, screenWidth),
                          height: rScale(34, screenWidth),
                          borderRadius: rScale(17, screenWidth),
                        },
                      ]}
                    >
                      <Text style={{ fontSize: rFont(16, screenWidth) }}>
                        {item.icon}
                      </Text>
                    </View>

                    <View style={styles.permTextCol}>
                      <Text
                        style={[
                          styles.permLabel,
                          { fontSize: rFont(15, screenWidth) },
                        ]}
                      >
                        {item.label}
                      </Text>
                      <Text
                        style={[
                          styles.permReason,
                          {
                            fontSize: rFont(12.5, screenWidth),
                            lineHeight: rFont(18, screenWidth),
                          },
                        ]}
                      >
                        {item.reason}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        ) : (
          <View
            style={[styles.allGoodCard, { padding: rScale(20, screenWidth) }]}
          >
            <Text
              style={[
                styles.allGoodTitle,
                { fontSize: rFont(15.5, screenWidth) },
              ]}
            >
              All required permissions are active
            </Text>
            <Text
              style={[styles.allGoodSub, { fontSize: rFont(13, screenWidth) }]}
            >
              App blocking, usage limits, and tamper protection are running on{' '}
              {resolvedDeviceName}.
            </Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F6F7FB',
  },
  heroBanner: {
    width: '100%',
  },
  headerRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  iconCircleBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.75)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  navGlyph: {
    color: '#111827',
    fontWeight: '700',
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    color: '#111827',
    fontWeight: '700',
  },
  heroCenterWrap: {
    width: '100%',
    alignItems: 'center',
    marginTop: 18,
  },
  emblemBadge: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  emblemSymbol: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  heroTitle: {
    color: '#111827',
    fontWeight: '800',
    textAlign: 'center',
    maxWidth: 320,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  instructionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  instructionTextCol: {
    flex: 1,
    minWidth: 0,
  },
  instructionTitle: {
    color: '#374151',
    fontWeight: '500',
  },
  boldAccent: {
    color: '#4F46E5',
    fontWeight: '700',
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    gap: 4,
  },
  linkText: {
    color: '#4F46E5',
    fontWeight: '600',
  },
  linkChevron: {
    color: '#4F46E5',
    fontWeight: '700',
  },
  deviceMiniIllustration: {
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  missingSection: {
    marginTop: 18,
  },
  missingCountHeading: {
    color: '#374151',
    fontWeight: '700',
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  permissionListCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  permissionRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  permissionRowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  permIconCircle: {
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 2,
  },
  permTextCol: {
    flex: 1,
    minWidth: 0,
  },
  permLabel: {
    color: '#111827',
    fontWeight: '700',
  },
  permReason: {
    color: '#6B7280',
    marginTop: 3,
  },
  allGoodCard: {
    marginTop: 18,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#D1FAE5',
    alignItems: 'center',
  },
  allGoodTitle: {
    color: '#065F46',
    fontWeight: '700',
  },
  allGoodSub: {
    color: '#4B5563',
    textAlign: 'center',
    marginTop: 6,
  },
});

export default RequiredPermissionsScreen;
