import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  ActivityIndicator,
  NativeModules,
  StyleSheet,
} from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import DeviceInfo from 'react-native-device-info';
import apiClient from '../api/client';
import { getChildSession, saveChildSession } from '../utils/childSession';
import { clearChildSession } from '../storage/sessionStorage';
import JoinFamilyScreen from '../screens/JoinFamilyScreen';
import PermissionScreen, {
  PermissionStatusMap,
} from '../screens/PermissionScreen';
import ChildHomeScreen from '../screens/ChildHomeScreen';
import ChildAlertsScreen from '../screens/ChildAlertsScreen';

const { InstalledAppsModule } = NativeModules;

// ==========================================
// 1. NAVIGATION TYPES
// ==========================================
export interface ChildDeviceData {
  id: string;
  hardwareId: string;
  sessionToken?: string | null;
  deviceName: string;
  deviceModel: string | null;
  parentId: string;
  isActive?: boolean;
  isLocked?: boolean;
  allowAppInstall?: boolean;
  allowUninstall?: boolean;
  installMode?: 'ALLOW_ALL' | 'APPROVAL_REQUIRED' | 'BLOCK_ALL';
  uninstallMode?: 'ALLOW_ALL' | 'APPROVAL_REQUIRED' | 'BLOCK_ALL';
  isDeviceOwner?: boolean;
}

export type RootStackParamList = {
  JoinFamily: undefined;
  ChildPermissions: {
    child?: ChildDeviceData;
    bindingCode?: string;
    parentEmail?: string;
    parentName?: string;
    initialStepIndex?: number;
  };
  ChildHome: { child: ChildDeviceData };
  ChildAlerts: { child?: ChildDeviceData };
};

interface VerifyChildResponse {
  success: boolean;
  isPaired: boolean;
  role: 'PARENT' | 'CHILD' | null;
  sessionToken?: string;
  child?: ChildDeviceData;
}

const ORDERED_PERMISSION_KEYS: Array<keyof PermissionStatusMap> = [
  'deviceOwner',
  'usageStats',
  'overlay',
  'accessibility',
  'batteryOptimization',
  'notifications',
  'deviceAdmin',
];

// ==========================================
// 2. SERVICE (Session + HardwareId & Permission Check)
// ==========================================
const getFirstMissingPermissionIndex = async (): Promise<number> => {
  try {
    if (!InstalledAppsModule?.checkPermissions) return -1;
    const nativePerms = await InstalledAppsModule.checkPermissions();

    // Only require the 2 core blocking permissions (Overlay = step 2, Accessibility = step 3)
    // on startup; optional permissions can be skipped or enabled anytime from ChildAlertsScreen.
    if (!nativePerms?.canDrawOverlays) {
      return 2;
    }
    if (!nativePerms?.canAccessibility) {
      return 3;
    }
    return -1;
  } catch {}
  return -1;
};

const checkChildDeviceStatusService = async (): Promise<{
  isParentDevice: boolean;
  boundChild: ChildDeviceData | null;
  missingPermissionIndex: number;
}> => {
  const hardwareId = await DeviceInfo.getUniqueId();
  const localSession = await getChildSession();

  console.log('=== [DEBUG 1] START VERIFY ===', {
    hardwareId,
    hasLocalSession: Boolean(localSession),
    localHardwareId: localSession?.child?.hardwareId,
    baseURL: apiClient.defaults.baseURL,
  });

  try {
    const res = await apiClient.post<VerifyChildResponse>(
      '/device/verify-child',
      {
        hardwareId,
        sessionToken: localSession?.sessionToken || null,
      },
    );

    console.log('=== [DEBUG 2] API RESPONSE ===', res.data);

    if (res.data?.role === 'PARENT') {
      return {
        isParentDevice: true,
        boundChild: null,
        missingPermissionIndex: -1,
      };
    }

    if (res.data?.isPaired && res.data?.role === 'CHILD' && res.data?.child) {
      const validToken =
        res.data.sessionToken || localSession?.sessionToken || '';
      if (validToken) {
        await saveChildSession(validToken, res.data.child);
      }

      const missingIdx = await getFirstMissingPermissionIndex();
      return {
        isParentDevice: false,
        boundChild: res.data.child,
        missingPermissionIndex: missingIdx,
      };
    }

    if (res.data && res.data.isPaired === false) {
      // Check if SafeBrowser on this device already bound with a code earlier
      try {
        const sbLink = await InstalledAppsModule?.getSafeBrowserLinkStatus?.();
        if (sbLink?.isBound && sbLink?.hardwareId && sbLink.hardwareId !== hardwareId) {
          const sbRes = await apiClient.post<VerifyChildResponse>(
            '/device/verify-child',
            {
              hardwareId: sbLink.hardwareId,
              sessionToken: localSession?.sessionToken || null,
            },
          );
          if (sbRes.data?.isPaired && sbRes.data?.role === 'CHILD' && sbRes.data?.child) {
            const validToken =
              sbRes.data.sessionToken || localSession?.sessionToken || '';
            if (validToken) {
              await saveChildSession(validToken, sbRes.data.child);
            }
            const missingIdx = await getFirstMissingPermissionIndex();
            return {
              isParentDevice: false,
              boundChild: sbRes.data.child,
              missingPermissionIndex: missingIdx,
            };
          }
        }
      } catch {}

      try {
        await NativeModules.InstalledAppsModule?.releaseAllProtectionsOnUnbind?.();
      } catch {}
      try {
        await clearChildSession();
      } catch {}
      return {
        isParentDevice: false,
        boundChild: null,
        missingPermissionIndex: -1,
      };
    }
  } catch (err: any) {
    console.log('=== [DEBUG 3] API ERROR ===', {
      status: err?.response?.status,
      data: err?.response?.data,
      message: err?.message,
    });

    // Offline fallback: verify hardwareId matches local stored session
    if (localSession && localSession.child.hardwareId === hardwareId) {
      const missingIdx = await getFirstMissingPermissionIndex();
      return {
        isParentDevice: false,
        boundChild: localSession.child,
        missingPermissionIndex: missingIdx,
      };
    }
  }

  return {
    isParentDevice: false,
    boundChild: null,
    missingPermissionIndex: -1,
  };
};

// ==========================================
// 3. NAVIGATOR COMPONENT
// ==========================================
const Stack = createNativeStackNavigator<RootStackParamList>();

const AppNavigator: React.FC = () => {
  const [checkingRole, setCheckingRole] = useState<boolean>(true);
  const [isBlockedParentDevice, setIsBlockedParentDevice] =
    useState<boolean>(false);
  const [existingChild, setExistingChild] = useState<ChildDeviceData | null>(
    null,
  );
  const [missingPermissionIndex, setMissingPermissionIndex] =
    useState<number>(-1);

  useEffect(() => {
    const initRoleCheck = async () => {
      try {
        const {
          isParentDevice,
          boundChild,
          missingPermissionIndex: idx,
        } = await checkChildDeviceStatusService();
        setIsBlockedParentDevice(isParentDevice);
        setExistingChild(boundChild);
        setMissingPermissionIndex(idx);
      } catch (err) {
        console.log('Initial child device role check skipped:', err);
      } finally {
        setCheckingRole(false);
      }
    };

    initRoleCheck();
  }, []);

  if (checkingRole) {
    return (
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color="#4F74E3" />
      </View>
    );
  }

  if (isBlockedParentDevice) {
    return (
      <View style={styles.centerContainer}>
        <Text style={styles.restrictedTitle}>Access Restricted</Text>
        <Text style={styles.restrictedMessage}>
          This physical device is already registered as a Parent device. Only
          one role (Parent or Child) is permitted per device.
        </Text>
      </View>
    );
  }

  const hasMissingPermission = existingChild && missingPermissionIndex !== -1;

  const initialRoute: keyof RootStackParamList = !existingChild
    ? 'JoinFamily'
    : hasMissingPermission
    ? 'ChildPermissions'
    : 'ChildHome';

  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName={initialRoute}
        screenOptions={{ headerShown: false }}
      >
        <Stack.Screen name="JoinFamily" component={JoinFamilyScreen} />
        <Stack.Screen
          name="ChildPermissions"
          component={PermissionScreen}
          initialParams={
            existingChild
              ? {
                  child: existingChild,
                  initialStepIndex:
                    missingPermissionIndex !== -1 ? missingPermissionIndex : 0,
                }
              : undefined
          }
        />
        <Stack.Screen
          name="ChildHome"
          component={ChildHomeScreen}
          initialParams={existingChild ? { child: existingChild } : undefined}
        />
        <Stack.Screen
          name="ChildAlerts"
          component={ChildAlertsScreen}
          initialParams={existingChild ? { child: existingChild } : undefined}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
};

// ==========================================
// 4. STYLES
// ==========================================
const styles = StyleSheet.create({
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: '#FFFFFF',
  },
  restrictedTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#DC2626',
    marginBottom: 10,
  },
  restrictedMessage: {
    fontSize: 15,
    color: '#4B5563',
    textAlign: 'center',
    lineHeight: 22,
  },
});

export default AppNavigator;
