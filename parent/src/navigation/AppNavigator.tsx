import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  ActivityIndicator,
  StyleSheet,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import DeviceInfo from 'react-native-device-info';
import apiClient from '../api/client';
import SignInScreen from '../screens/SignInScreen';
import SignUpScreen from '../screens/SignUpScreen';
import VerifyOtpScreen from '../screens/VerifyOtpScreen';
import HomeScreen, { ChildDevice } from '../screens/HomeScreen';
import AddChildDeviceScreen from '../screens/AddChildDeviceScreen';
import ChildDeviceDetailsScreen from '../screens/ChildDeviceDetailsScreen';
import DeviceAlertsScreen from '../screens/DeviceAlertsScreen';
import RequiredPermissionsScreen from '../screens/RequiredPermissionsScreen';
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

// ==========================================
// 1. NAVIGATION TYPES
// ==========================================
export type RootStackParamList = {
  SignIn: undefined;
  SignUp: undefined;
  VerifyOtp: { email: string };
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
      <NavigationContainer>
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
        </Stack.Navigator>
      </NavigationContainer>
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
});

export default AppNavigator;
