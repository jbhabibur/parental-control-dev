import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  NativeModules,
  AppState,
  Platform,
  PermissionsAndroid,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import { requestAndroidPermissions } from '../utils/runtimePermissions';

const { InstalledAppsModule } = NativeModules;

const BASE_WIDTH = 375;

const rScale = (size: number, screenWidth: number, factor = 0.5): number => {
  const scaled = (screenWidth / BASE_WIDTH) * size;
  return size + (scaled - size) * factor;
};

const rFont = (size: number, screenWidth: number): number => {
  return Math.round(
    PixelRatio.roundToNearestPixel(rScale(size, screenWidth, 0.45)),
  );
};

type Props = NativeStackScreenProps<RootStackParamList, 'ChildAlerts'>;

interface AlertItem {
  id: string;
  title: string;
  description: string;
  isActive: boolean;
  isRequired?: boolean;
  onToggle: () => void;
}

export default function ChildAlertsScreen({
  navigation,
  route,
}: Props): React.JSX.Element {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const isSmallScreen = screenWidth < 360 || screenHeight < 680;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 480 : undefined;
  const hPad = rScale(isSmallScreen ? 18 : 24, screenWidth);

  const child = route.params?.child;

  const [perms, setPerms] = useState({
    canDrawOverlays: false,
    canAccessibility: false,
    isAccessibilityCrashed: false,
    canUsageStats: false,
    canVpn: false,
    isDeviceOwner: false,
    isDeviceAdmin: false,
    isBatteryOptimizationIgnored: false,
    canPostNotifications: false,
  });

  const refreshStatus = useCallback(async () => {
    try {
      if (!InstalledAppsModule?.checkPermissions) return;
      const status = await InstalledAppsModule.checkPermissions();
      setPerms({
        canDrawOverlays: Boolean(status?.canDrawOverlays),
        canAccessibility: Boolean(status?.canAccessibility),
        isAccessibilityCrashed: Boolean(status?.isAccessibilityCrashed),
        canUsageStats: Boolean(status?.canUsageStats),
        canVpn: Boolean(status?.canVpn),
        isDeviceOwner: Boolean(status?.isDeviceOwner),
        isDeviceAdmin: Boolean(status?.isDeviceAdmin),
        isBatteryOptimizationIgnored: Boolean(
          status?.isBatteryOptimizationIgnored,
        ),
        canPostNotifications: Boolean(status?.canPostNotifications),
      });
    } catch {}
  }, []);

  useEffect(() => {
    refreshStatus();
    const sub = AppState.addEventListener('change', st => {
      if (st === 'active') refreshStatus();
    });
    return () => sub.remove();
  }, [refreshStatus]);

  const items: AlertItem[] = [
    {
      id: 'overlay',
      title: 'Display Over Other Apps',
      description: perms.canDrawOverlays
        ? 'Active — Block overlay protection is ready.'
        : 'Missing — Turn ON to display the app block screen.',
      isActive: perms.canDrawOverlays,
      isRequired: true,
      onToggle: () => InstalledAppsModule?.openOverlaySettings?.(),
    },
    {
      id: 'accessibility',
      title: 'Accessibility Service',
      description: perms.canAccessibility
        ? 'Active — Real-time app & store guard is running.'
        : perms.isAccessibilityCrashed
        ? 'Stopped by OS — Tap to re-bind Accessibility Service.'
        : 'Missing — Turn ON to enforce Parent app rules.',
      isActive: perms.canAccessibility,
      isRequired: true,
      onToggle: () => InstalledAppsModule?.openAccessibilitySettings?.(),
    },
    {
      id: 'usage',
      title: 'App Usage Access',
      description: perms.canUsageStats
        ? 'Active — Screen time tracking is enabled.'
        : 'Optional — Turn ON to report daily app usage to Parent.',
      isActive: perms.canUsageStats,
      onToggle: () => InstalledAppsModule?.openUsageAccessSettings?.(),
    },
    {
      id: 'vpn',
      title: 'Internet Kill-Switch VPN',
      description: perms.canVpn
        ? 'Active — Parent remote Internet ON/OFF control is ready.'
        : 'Optional — Turn ON to allow Parent remote internet pause.',
      isActive: perms.canVpn,
      onToggle: async () => {
        try {
          await InstalledAppsModule?.requestVpnPermission?.();
        } finally {
          refreshStatus();
        }
      },
    },
    {
      id: 'battery',
      title: 'Unrestricted Background Sync',
      description: perms.isBatteryOptimizationIgnored
        ? 'Active — Background protection will not be paused by battery saver.'
        : 'Optional — Turn ON to prevent Android from pausing sync.',
      isActive: perms.isBatteryOptimizationIgnored,
      onToggle: () => InstalledAppsModule?.openBatteryOptimizationSettings?.(),
    },
    {
      id: 'notifications',
      title: 'Notification Permission',
      description: perms.canPostNotifications
        ? 'Active — Protection status & approval alerts are enabled.'
        : 'Optional — Turn ON to receive Parent approval notifications.',
      isActive: perms.canPostNotifications,
      onToggle: async () => {
        if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
          try {
            await requestAndroidPermissions(
              [PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS],
              {
                settingsTitle: 'Permission blocked',
                settingsMessage:
                  'Android will not show this permission prompt again. Enable it in app Settings.',
                rationaleTitle: 'Notification permission',
                rationaleMessage:
                  'Allow notifications to receive Parent approval alerts.',
                cancel: 'Cancel',
                continue: 'Continue',
                openSettings: 'Open Settings',
              },
            );
            await refreshStatus();
            return;
          } catch (error) {
            console.warn('[Child Permissions] Notification request failed:', error);
          }
        }
        InstalledAppsModule?.openNotificationSettings?.();
      },
    },
    {
      id: 'admin',
      title: 'Device Administrator',
      description: perms.isDeviceAdmin
        ? 'Active — Remote screen lock is enabled.'
        : 'Optional — Turn ON to allow Parent remote screen lock.',
      isActive: perms.isDeviceAdmin,
      onToggle: () => InstalledAppsModule?.openDeviceAdminSettings?.(),
    },
  ];

  const missingCount = items.filter(i => !i.isActive).length;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: hPad,
            paddingTop: rScale(12, screenWidth),
            paddingBottom: rScale(28, screenWidth),
            maxWidth: contentMaxWidth,
            width: '100%',
            alignSelf: 'center',
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Top Header Bar matching SignUpScreen */}
        <View
          style={[
            styles.topBar,
            { marginBottom: rScale(isSmallScreen ? 16 : 22, screenWidth) },
          ]}
        >
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            style={styles.iconButton}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text
              style={[styles.backIcon, { fontSize: rFont(24, screenWidth) }]}
            >
              ←
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={refreshStatus}
            style={styles.iconButton}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text
              style={[styles.dotsIcon, { fontSize: rFont(15, screenWidth) }]}
            >
              Refresh
            </Text>
          </TouchableOpacity>
        </View>

        <Text
          style={[
            styles.title,
            { fontSize: rFont(isSmallScreen ? 24 : 27, screenWidth) },
          ]}
        >
          Alerts & Permissions
        </Text>
        <Text
          style={[
            styles.subtitleText,
            {
              fontSize: rFont(14.5, screenWidth),
              marginBottom: rScale(20, screenWidth),
            },
          ]}
        >
          {missingCount === 0
            ? 'All required and optional protections are currently active.'
            : `${missingCount} permission${
                missingCount > 1 ? 's' : ''
              } need attention. Use the toggles below to turn them ON.`}
        </Text>

        {items.map(item => (
          <TouchableOpacity
            key={item.id}
            activeOpacity={0.85}
            onPress={item.onToggle}
            style={[
              styles.card,
              {
                paddingHorizontal: rScale(16, screenWidth),
                paddingVertical: rScale(14, screenWidth),
                marginBottom: rScale(12, screenWidth),
                backgroundColor: item.isActive ? '#F3F4F6' : '#FEF2F2',
                borderColor: item.isActive ? '#E5E7EB' : '#FECACA',
              },
            ]}
          >
            <View style={{ flex: 1, paddingRight: 12 }}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  marginBottom: 4,
                }}
              >
                <Text
                  style={{
                    fontSize: rFont(15, screenWidth),
                    fontWeight: '700',
                    color: '#1F2937',
                  }}
                >
                  {item.title}
                </Text>
                <Text
                  style={{
                    fontSize: rFont(11, screenWidth),
                    fontWeight: '700',
                    color: item.isActive
                      ? '#059669'
                      : item.isRequired
                      ? '#DC2626'
                      : '#3B66F5',
                  }}
                >
                  {item.isActive
                    ? '• Active'
                    : item.isRequired
                    ? '• Required'
                    : '• Optional'}
                </Text>
              </View>
              <Text
                style={{
                  fontSize: rFont(13, screenWidth),
                  color: '#6B7280',
                  lineHeight: rFont(18, screenWidth),
                }}
              >
                {item.description}
              </Text>
            </View>

            <View
              style={[
                styles.switchTrack,
                {
                  backgroundColor: item.isActive ? '#3B66F5' : '#D1D5DB',
                  justifyContent: 'center',
                  alignItems: item.isActive ? 'flex-end' : 'flex-start',
                },
              ]}
            >
              <View style={styles.switchThumb} />
            </View>
          </TouchableOpacity>
        ))}

        <TouchableOpacity
          style={[
            styles.primaryButton,
            {
              paddingVertical: rScale(15, screenWidth),
              marginTop: rScale(10, screenWidth),
            },
          ]}
          activeOpacity={0.85}
          onPress={() =>
            navigation.navigate('ChildPermissions', {
              child,
              initialStepIndex: 0,
            })
          }
        >
          <Text
            style={[
              styles.primaryButtonText,
              { fontSize: rFont(15.5, screenWidth) },
            ]}
          >
            Open Step-by-Step Setup Wizard
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  scrollContent: {
    flexGrow: 1,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  iconButton: {
    padding: 4,
  },
  backIcon: {
    color: '#1F2937',
  },
  dotsIcon: {
    color: '#3B66F5',
    fontWeight: '600',
  },
  title: {
    fontWeight: '700',
    color: '#1F2937',
    marginBottom: 6,
  },
  subtitleText: {
    color: '#6B7280',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 12,
    borderWidth: 1,
  },
  switchTrack: {
    width: 50,
    height: 28,
    borderRadius: 14,
    paddingHorizontal: 3,
  },
  switchThumb: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    elevation: 2,
  },
  primaryButton: {
    backgroundColor: '#3B66F5',
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
});