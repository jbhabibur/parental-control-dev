import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  ActivityIndicator,
  StyleSheet,
  useWindowDimensions,
  PixelRatio,
  Modal,
  AppState,
} from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  NavigationContainer,
  createNavigationContainerRef,
} from '@react-navigation/native';
import * as Keychain from 'react-native-keychain';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import DeviceInfo from 'react-native-device-info';
import apiClient from '../api/client';
import {
  isTokenExpired,
  setSessionExpiredHandler,
} from '../services/authSession';
import { disconnectParentSocket } from '../services/socketService';
import SignInScreen from '../screens/SignInScreen';
import SignUpScreen from '../screens/SignUpScreen';
import VerifyOtpScreen from '../screens/VerifyOtpScreen';
import HomeScreen, { ChildDevice } from '../screens/HomeScreen';
import AddChildDeviceScreen from '../screens/AddChildDeviceScreen';
import ChildDeviceDetailsScreen from '../screens/ChildDeviceDetailsScreen';
import DeviceAlertsScreen from '../screens/DeviceAlertsScreen';
import RequiredPermissionsScreen from '../screens/RequiredPermissionsScreen';
import ChildPermissionsStatusScreen from '../screens/ChildPermissionsStatusScreen';
import AppManagementScreen, {
  ChildAppItem,
  ChildDeviceItem,
} from '../screens/AppManagementScreen';
import AppLimitsScreen, {
  AppLimitRulePayload,
} from '../screens/AppLimitsScreen';
import AppDetailUsageScreen from '../screens/AppDetailUsageScreen';
import WebsiteRestrictionsScreen from '../screens/WebsiteRestrictionsScreen';
import BrowsingHistoryScreen from '../screens/BrowsingHistoryScreen';
import AppInstallProtectionScreen from '../screens/AppInstallProtectionScreen';
import RemoteCameraScreen from '../screens/RemoteCameraScreen';
import ScreenMirroringScreen from '../screens/ScreenMirroringScreen';
import CallsSmsMonitoringScreen from '../screens/CallsSmsMonitoringScreen';
import NotificationMonitoringScreen from '../screens/NotificationMonitoringScreen';
import SocialContentScreen from '../screens/SocialContentScreen';
import ImageSafetyScreen from '../screens/ImageSafetyScreen';
import SnapshotsScreen from '../screens/SnapshotsScreen';
import TodaysEventReportScreen from '../screens/TodaysEventReportScreen';
import DeviceMetaInfoScreen from '../screens/DeviceMetaInfoScreen';

// ==========================================
// 1. NAVIGATION TYPES
// ==========================================
export type RootStackParamList = {
  SignIn: undefined;
  SignUp: undefined;
  VerifyOtp: { email: string; devOtp?: string };
  Home: { parent: any };
  AddChildDevice: undefined;
  ChildDeviceDetails: {
    device: ChildDevice;
    initialTab?: 'INSTALLED' | 'UNINSTALLED' | 'UNINSTALL_REQUESTS';
  };
  DeviceAlerts: {
    device: ChildDevice | ChildDeviceItem;
    missingPermissionsCount?: number;
    initialTab?: 'all' | 'device' | 'permissions';
  };
  RequiredPermissions: {
    device: ChildDevice | ChildDeviceItem;
    missingPermissions?: Array<{
      key: string;
      label: string;
      reason?: string;
      granted?: boolean;
    }>;
    missingPermissionsCount?: number;
  };
  ChildPermissionsStatus: {
    device: ChildDevice | ChildDeviceItem;
    permissionStatus?: any;
  };
  AppManagement: { device: ChildDevice | ChildDeviceItem };
  AppLimits: {
    device: ChildDevice | ChildDeviceItem;
    existingRule?: AppLimitRulePayload;
    blockedPackages?: string[];
    alwaysAllowedPackages?: string[];
    onSaveRule?: (rule: AppLimitRulePayload) => void;
  };
  AppDetailUsage: {
    device: ChildDevice | ChildDeviceItem;
    app: ChildAppItem;
    isBlocked?: boolean;
    isAlwaysAllowed?: boolean;
    activeLimitRule?: AppLimitRulePayload;
  };
  WebsiteRestrictions: { device: ChildDevice | ChildDeviceItem };
  BrowsingHistory: { device: ChildDevice | ChildDeviceItem };
  AppInstallProtection: { device: ChildDevice | ChildDeviceItem };
  RemoteCamera: { device: ChildDevice | ChildDeviceItem };
  ScreenMirroring: { device: ChildDevice | ChildDeviceItem };
  CallsSmsMonitoring: { device: ChildDevice | ChildDeviceItem };
  NotificationMonitoring: { device: ChildDevice | ChildDeviceItem };
  SocialContent: { device: ChildDevice | ChildDeviceItem };
  ImageSafety: { device: ChildDevice | ChildDeviceItem };
  Snapshots: { device: ChildDevice | ChildDeviceItem };
  TodaysEventReport: { device: ChildDevice | ChildDeviceItem };
  DeviceMetaInfo: { device: ChildDevice | ChildDeviceItem };
};

interface DeviceRoleResponse {
  success: boolean;
  isRegistered: boolean;
  role: 'PARENT' | 'CHILD' | null;
}

// ==========================================
// 2. RESPONSIVE HELPER (Adapts to screen width & orientation)
// ==========================================
const getResponsiveFont = (size: number, screenWidth: number): number => {
  const baseWidth = 375;
  const scale = screenWidth / baseWidth;
  const moderated = size + (size * scale - size) * 0.45;
  return Math.round(PixelRatio.roundToNearestPixel(moderated));
};

// ==========================================
// 3. SERVICE (1-Device-1-App Role Check)
// ==========================================
const checkIsChildDeviceService = async (): Promise<boolean> => {
  const hardwareId = await DeviceInfo.getUniqueId();
  if (!hardwareId) return false;
  const res = await apiClient.get<DeviceRoleResponse>(
    `/device/role/${encodeURIComponent(hardwareId)}`,
  );
  return Boolean(res.data?.isRegistered && res.data?.role === 'CHILD');
};

// ==========================================
// 4. NAVIGATOR COMPONENT
// ==========================================
const Stack = createNativeStackNavigator<RootStackParamList>();

// Global navigation ref so session expiry can redirect from any screen
export const navigationRef = createNavigationContainerRef<RootStackParamList>();

// Screens reachable without a valid parent session
const PUBLIC_ROUTES: Array<keyof RootStackParamList> = [
  'SignIn',
  'SignUp',
  'VerifyOtp',
];

const SESSION_REDIRECT_DELAY_MS = 1500;
const TOKEN_EXPIRY_CHECK_INTERVAL_MS = 30000;

const AppNavigator: React.FC = () => {
  const { width } = useWindowDimensions();
  const [checkingRole, setCheckingRole] = useState<boolean>(true);
  const [isBlockedChildDevice, setIsBlockedChildDevice] =
    useState<boolean>(false);

  const isTablet = width >= 768;
  const horizontalPadding = isTablet ? 48 : width < 360 ? 16 : 24;

  useEffect(() => {
    const initRoleCheck = async () => {
      try {
        const isChild = await checkIsChildDeviceService();
        setIsBlockedChildDevice(isChild);
      } catch (err) {
        console.log('Initial device role check skipped:', err);
      } finally {
        setCheckingRole(false);
      }
    };

    initRoleCheck();
  }, []);

  // ==========================================
  // SESSION EXPIRY -> loading overlay -> SignIn
  // ==========================================
  const [sessionExpiring, setSessionExpiring] = useState<boolean>(false);
  const sessionExpiringRef = useRef<boolean>(false);

  const isOnProtectedRoute = useCallback((): boolean => {
    if (!navigationRef.isReady()) return false;
    const current = navigationRef.getCurrentRoute()?.name as
      | keyof RootStackParamList
      | undefined;
    return Boolean(current) && !PUBLIC_ROUTES.includes(current!);
  }, []);

  const handleSessionExpired = useCallback((): boolean => {
    // Several requests may 401 at once; run the flow only once
    if (sessionExpiringRef.current) return true;
    if (!isOnProtectedRoute()) return false;

    sessionExpiringRef.current = true;
    setSessionExpiring(true);

    (async () => {
      try {
        disconnectParentSocket();
        await Keychain.resetGenericPassword();
      } catch {
        // Ignore cleanup errors; still redirect to SignIn
      }
      await new Promise<void>(resolve =>
        setTimeout(resolve, SESSION_REDIRECT_DELAY_MS),
      );
      if (navigationRef.isReady()) {
        navigationRef.reset({ index: 0, routes: [{ name: 'SignIn' }] });
      }
      setSessionExpiring(false);
      sessionExpiringRef.current = false;
    })();

    return true;
  }, [isOnProtectedRoute]);

  useEffect(() => {
    setSessionExpiredHandler(handleSessionExpired);
    return () => setSessionExpiredHandler(null);
  }, [handleSessionExpired]);

  // Proactive check: catch an expired token even if the screen is idle
  // (no API call in flight) or the app comes back from background.
  useEffect(() => {
    const checkStoredToken = async () => {
      if (sessionExpiringRef.current || !isOnProtectedRoute()) return;
      try {
        const credentials = await Keychain.getGenericPassword();
        const token = credentials ? credentials.password : '';
        if (!token || isTokenExpired(token)) {
          handleSessionExpired();
        }
      } catch {
        // Keychain unavailable; rely on API 401 handling instead
      }
    };

    const interval = setInterval(
      checkStoredToken,
      TOKEN_EXPIRY_CHECK_INTERVAL_MS,
    );
    const appStateSub = AppState.addEventListener('change', state => {
      if (state === 'active') checkStoredToken();
    });

    return () => {
      clearInterval(interval);
      appStateSub.remove();
    };
  }, [handleSessionExpired, isOnProtectedRoute]);

  if (checkingRole) {
    return (
      <SafeAreaProvider>
        <View
          style={[
            styles.centerContainer,
            { paddingHorizontal: horizontalPadding },
          ]}
        >
          <ActivityIndicator size="large" color="#3B66F5" />
        </View>
      </SafeAreaProvider>
    );
  }

  if (isBlockedChildDevice) {
    return (
      <SafeAreaProvider>
        <View
          style={[
            styles.centerContainer,
            { paddingHorizontal: horizontalPadding },
          ]}
        >
          <View style={styles.restrictedContentBox}>
            <Text
              style={[
                styles.restrictedTitle,
                { fontSize: getResponsiveFont(22, width) },
              ]}
            >
              Access Restricted
            </Text>
            <Text
              style={[
                styles.restrictedMessage,
                {
                  fontSize: getResponsiveFont(15, width),
                  lineHeight: getResponsiveFont(22, width),
                },
              ]}
            >
              This physical device is already registered as a Child device. Only
              one role (Parent or Child) is permitted per device.
            </Text>
          </View>
        </View>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <NavigationContainer ref={navigationRef}>
        <Stack.Navigator
          initialRouteName="SignIn"
          screenOptions={{ headerShown: false }}
        >
          <Stack.Screen name="SignIn" component={SignInScreen} />
          <Stack.Screen name="SignUp" component={SignUpScreen} />
          <Stack.Screen name="VerifyOtp" component={VerifyOtpScreen} />
          <Stack.Screen name="Home" component={HomeScreen} />
          <Stack.Screen
            name="AddChildDevice"
            component={AddChildDeviceScreen}
          />
          <Stack.Screen
            name="ChildDeviceDetails"
            component={ChildDeviceDetailsScreen}
          />
          <Stack.Screen name="DeviceAlerts" component={DeviceAlertsScreen} />
          <Stack.Screen
            name="RequiredPermissions"
            component={RequiredPermissionsScreen}
          />
          <Stack.Screen
            name="ChildPermissionsStatus"
            component={ChildPermissionsStatusScreen}
          />
          <Stack.Screen name="AppManagement" component={AppManagementScreen} />
          <Stack.Screen name="AppLimits" component={AppLimitsScreen} />
          <Stack.Screen
            name="AppDetailUsage"
            component={AppDetailUsageScreen}
          />
          <Stack.Screen
            name="WebsiteRestrictions"
            component={WebsiteRestrictionsScreen}
          />
          <Stack.Screen
            name="BrowsingHistory"
            component={BrowsingHistoryScreen}
          />
          <Stack.Screen
            name="AppInstallProtection"
            component={AppInstallProtectionScreen}
          />
          <Stack.Screen
            name="RemoteCamera"
            component={RemoteCameraScreen}
          />
          <Stack.Screen
            name="ScreenMirroring"
            component={ScreenMirroringScreen}
          />
          <Stack.Screen
            name="CallsSmsMonitoring"
            component={CallsSmsMonitoringScreen}
          />
          <Stack.Screen
            name="NotificationMonitoring"
            component={NotificationMonitoringScreen}
          />
          <Stack.Screen
            name="SocialContent"
            component={SocialContentScreen}
          />
          <Stack.Screen
            name="ImageSafety"
            component={ImageSafetyScreen}
          />
          <Stack.Screen
            name="Snapshots"
            component={SnapshotsScreen}
          />
          <Stack.Screen
            name="TodaysEventReport"
            component={TodaysEventReportScreen}
          />
          <Stack.Screen
            name="DeviceMetaInfo"
            component={DeviceMetaInfoScreen}
          />
        </Stack.Navigator>
      </NavigationContainer>

      {/* Global session-expired loading overlay (shown over any screen) */}
      <Modal
        visible={sessionExpiring}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {}}
      >
        <View style={styles.sessionOverlay}>
          <View style={styles.sessionCard}>
            <ActivityIndicator size="large" color="#3B66F5" />
            <Text style={styles.sessionTitle}>Session expired</Text>
            <Text style={styles.sessionMessage}>
              Redirecting you to sign in...
            </Text>
          </View>
        </View>
      </Modal>
    </SafeAreaProvider>
  );
};

// ==========================================
// 5. STYLES
// ==========================================
const styles = StyleSheet.create({
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },
  restrictedContentBox: {
    width: '100%',
    maxWidth: 460,
    alignItems: 'center',
  },
  restrictedTitle: {
    fontWeight: '700',
    color: '#DC2626',
    marginBottom: 10,
    textAlign: 'center',
  },
  restrictedMessage: {
    color: '#4B5563',
    textAlign: 'center',
  },
  sessionOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    paddingHorizontal: 32,
  },
  sessionCard: {
    width: '100%',
    maxWidth: 320,
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    paddingVertical: 28,
    paddingHorizontal: 24,
    gap: 10,
    elevation: 6,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
  },
  sessionTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 6,
  },
  sessionMessage: {
    fontSize: 13.5,
    fontWeight: '500',
    color: '#64748B',
    textAlign: 'center',
  },
});

export default AppNavigator;
