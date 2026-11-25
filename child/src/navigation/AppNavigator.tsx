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
import JoinFamilyScreen from '../screens/JoinFamilyScreen';
import ChildPermissionsScreen from '../screens/ChildPermissionsScreen';
import ChildHomeScreen from '../screens/ChildHomeScreen';

const { UsageTrackerModule } = NativeModules;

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
}

export type RootStackParamList = {
  JoinFamily: undefined;
  ChildPermissions: { child: ChildDeviceData };
  ChildHome: { child: ChildDeviceData };
};

interface VerifyChildResponse {
  success: boolean;
  isPaired: boolean;
  role: 'PARENT' | 'CHILD' | null;
  sessionToken?: string;
  child?: ChildDeviceData;
}

// ==========================================
// 2. SERVICE (Session + HardwareId & Permission Check)
// ==========================================
const checkAllNativePermissions = async (): Promise<boolean> => {
  try {
    if (UsageTrackerModule?.checkAllPermissions) {
      const permStatus = await UsageTrackerModule.checkAllPermissions();
      return Boolean(
        permStatus?.usageStats &&
          permStatus?.overlay &&
          permStatus?.accessibility &&
          permStatus?.batteryOptimization &&
          permStatus?.deviceAdmin,
      );
    }
  } catch {}
  return false;
};

const checkChildDeviceStatusService = async (): Promise<{
  isParentDevice: boolean;
  boundChild: ChildDeviceData | null;
  allPermissionsGranted: boolean;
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
        allPermissionsGranted: false,
      };
    }

    if (res.data?.isPaired && res.data?.role === 'CHILD' && res.data?.child) {
      const validToken =
        res.data.sessionToken || localSession?.sessionToken || '';
      if (validToken) {
        await saveChildSession(validToken, res.data.child);
      }

      const allGranted = await checkAllNativePermissions();
      return {
        isParentDevice: false,
        boundChild: res.data.child,
        allPermissionsGranted: allGranted,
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
      const allGranted = await checkAllNativePermissions();
      return {
        isParentDevice: false,
        boundChild: localSession.child,
        allPermissionsGranted: allGranted,
      };
    }
  }

  return {
    isParentDevice: false,
    boundChild: null,
    allPermissionsGranted: false,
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
  const [hasAllPermissions, setHasAllPermissions] = useState<boolean>(false);

  useEffect(() => {
    const initRoleCheck = async () => {
      try {
        const { isParentDevice, boundChild, allPermissionsGranted } =
          await checkChildDeviceStatusService();
        setIsBlockedParentDevice(isParentDevice);
        setExistingChild(boundChild);
        setHasAllPermissions(allPermissionsGranted);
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

  // Decide initial screen:
  // 1. Not paired -> JoinFamily
  // 2. Paired, missing any permission -> ChildPermissions (Mandatory Pagination)
  // 3. Paired + All permissions granted -> ChildHome
  const initialRoute: keyof RootStackParamList = !existingChild
    ? 'JoinFamily'
    : hasAllPermissions
    ? 'ChildHome'
    : 'ChildPermissions';

  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName={initialRoute}
        screenOptions={{ headerShown: false }}
      >
        <Stack.Screen name="JoinFamily" component={JoinFamilyScreen} />
        <Stack.Screen
          name="ChildPermissions"
          component={ChildPermissionsScreen}
          initialParams={existingChild ? { child: existingChild } : undefined}
        />
        <Stack.Screen
          name="ChildHome"
          component={ChildHomeScreen}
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
