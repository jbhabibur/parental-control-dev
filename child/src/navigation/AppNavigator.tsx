import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  ActivityIndicator,
  NativeModules,
  StyleSheet,
  AppState,
} from 'react-native';
import {
  NavigationContainer,
  createNavigationContainerRef,
  CommonActions,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import DeviceInfo from 'react-native-device-info';
import apiClient from '../api/client';
import {
  clearPendingBinding,
  getChildSession,
  PendingBindingData,
  saveChildSession,
} from '../utils/childSession';
import { clearChildSession } from '../storage/sessionStorage';
import { connectChildSocket, socket } from '../services/socketService';
import JoinFamilyScreen from '../screens/JoinFamilyScreen';
import PermissionScreen, {
  PermissionStatusMap,
} from '../screens/PermissionScreen';
import ChildHomeScreen from '../screens/ChildHomeScreen';
import ChildAlertsScreen from '../screens/ChildAlertsScreen';

const { InstalledAppsModule } = NativeModules;

// ==========================================
// 1. NAVIGATION TYPES & REF
// ==========================================
export interface ChildDeviceData {
  id: string;
  hardwareId: string;
  sessionToken?: string | null;
  deviceName: string;
  deviceModel: string | null;
  parentId: string | null;
  isBound?: boolean;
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

export const navigationRef = createNavigationContainerRef<RootStackParamList>();

export const resetToJoinFamily = (): void => {
  console.log('=== [TAP LOG] resetToJoinFamily ===', {
    isReady: navigationRef.isReady(),
    currentRoute: navigationRef.isReady()
      ? navigationRef.getCurrentRoute()?.name
      : null,
  });

  if (navigationRef.isReady()) {
    navigationRef.dispatch(
      CommonActions.reset({
        index: 0,
        routes: [{ name: 'JoinFamily' }],
      }),
    );
  }
};

let isUnbindResetRunning = false;

export const triggerChildSessionOffAndJoinFamily = async (
  reason?: string,
): Promise<void> => {
  console.log('=== [TAP LOG] triggerChildSessionOffAndJoinFamily ENTER ===', {
    reason: reason || 'NO_REASON',
    isUnbindResetRunning,
  });

  if (isUnbindResetRunning) return;
  isUnbindResetRunning = true;

  try {
    console.log('=== [CHILD SESSION OFF -> JOIN FAMILY] ===', reason || '');

    try {
      await InstalledAppsModule?.releaseAllProtectionsOnUnbind?.();
      console.log('=== [TAP LOG] releaseAllProtectionsOnUnbind DONE ===');
    } catch (e) {
      console.log('=== [TAP LOG] releaseAllProtectionsOnUnbind ERR ===', e);
    }

    try {
      await clearPendingBinding();
      console.log('=== [TAP LOG] clearPendingBinding DONE ===');
    } catch (e) {
      console.log('=== [TAP LOG] clearPendingBinding ERR ===', e);
    }

    try {
      await clearChildSession();
      console.log('=== [TAP LOG] clearChildSession DONE ===');
    } catch (e) {
      console.log('=== [TAP LOG] clearChildSession ERR ===', e);
    }

    try {
      if (socket?.connected) {
        socket.disconnect();
        console.log('=== [TAP LOG] socket.disconnect DONE ===');
      }
    } catch (e) {
      console.log('=== [TAP LOG] socket.disconnect ERR ===', e);
    }

    resetToJoinFamily();
  } finally {
    setTimeout(() => {
      isUnbindResetRunning = false;
    }, 1500);
  }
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

const isChildBoundToParent = (child?: ChildDeviceData | null): boolean => {
  const bound = Boolean(
    child &&
    child.parentId &&
    String(child.parentId).trim().length > 0 &&
    (child.isBound === undefined ? true : Boolean(child.isBound)),
  );
  console.log('=== [TAP LOG] isChildBoundToParent ===', {
    bound,
    id: child?.id,
    parentId: child?.parentId,
    isBound: child?.isBound,
  });
  return bound;
};

// ==========================================
// 2. SERVICE (Session + HardwareId & Permission Check)
// ==========================================
const getFirstMissingPermissionIndex = async (): Promise<number> => {
  try {
    if (!InstalledAppsModule?.checkPermissions) return -1;
    let nativePerms = await InstalledAppsModule.checkPermissions();

    // Wait briefly if Accessibility setting was just enabled or OS is still binding the service
    if (!nativePerms?.canAccessibility) {
      await new Promise<void>(resolve => setTimeout(() => resolve(), 350));
      nativePerms = await InstalledAppsModule.checkPermissions();
    }

    // STEPS[0] = overlay, STEPS[1] = accessibility in PermissionScreen.tsx
    if (!nativePerms?.canDrawOverlays) {
      return 0;
    }
    if (!nativePerms?.canAccessibility) {
      return 1;
    }
    return -1;
  } catch { }
  return -1;
};

const checkChildDeviceStatusService = async (): Promise<{
  isParentDevice: boolean;
  boundChild: ChildDeviceData | null;
  pendingBinding: PendingBindingData | null;
  missingPermissionIndex: number;
}> => {
  const hardwareId = await DeviceInfo.getUniqueId();
  const localSession = await getChildSession();

  console.log('=== [DEBUG 1] START VERIFY ===', {
    hardwareId,
    hasLocalSession: Boolean(localSession),
    localHardwareId: localSession?.child?.hardwareId,
    localParentId: localSession?.child?.parentId,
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
      try {
        await clearPendingBinding();
        await clearChildSession();
      } catch { }
      return {
        isParentDevice: true,
        boundChild: null,
        pendingBinding: null,
        missingPermissionIndex: -1,
      };
    }

    if (
      res.data?.isPaired &&
      res.data?.role === 'CHILD' &&
      isChildBoundToParent(res.data?.child)
    ) {
      const boundChild = res.data.child!;
      const validToken =
        res.data.sessionToken || localSession?.sessionToken || '';
      if (validToken) {
        await saveChildSession(validToken, boundChild);
      }
      try {
        await clearPendingBinding();
      } catch { }

      const missingIdx = await getFirstMissingPermissionIndex();
      return {
        isParentDevice: false,
        boundChild,
        pendingBinding: null,
        missingPermissionIndex: missingIdx,
      };
    }

    // DB-তে bound না থাকলে session ও pendingBinding মুছে JoinFamily-তে পাঠান
    if (
      res.data &&
      (!res.data.isPaired || !isChildBoundToParent(res.data.child))
    ) {
      console.log('=== [TAP LOG] UNBOUND RESPONSE -> CLEARING ===', {
        isPaired: res.data.isPaired,
        hasChild: Boolean(res.data.child),
      });
      try {
        await InstalledAppsModule?.releaseAllProtectionsOnUnbind?.();
      } catch { }
      try {
        await clearPendingBinding();
      } catch { }
      try {
        await clearChildSession();
      } catch { }
      return {
        isParentDevice: false,
        boundChild: null,
        pendingBinding: null,
        missingPermissionIndex: -1,
      };
    }
  } catch (err: any) {
    console.log('=== [DEBUG 3] API ERROR ===', {
      status: err?.response?.status,
      data: err?.response?.data,
      message: err?.message,
    });

    const status = err?.response?.status;
    // সার্ভার কোনো HTTP status (4xx বা 500) দিলে পুরনো localSession ধরে রাখবেন না
    if (typeof status === 'number') {
      try {
        await InstalledAppsModule?.releaseAllProtectionsOnUnbind?.();
      } catch { }
      try {
        await clearPendingBinding();
      } catch { }
      try {
        await clearChildSession();
      } catch { }
      return {
        isParentDevice: false,
        boundChild: null,
        pendingBinding: null,
        missingPermissionIndex: -1,
      };
    }

    // শুধু প্রকৃত offline/network error (status নেই) হলে local bound session ব্যবহার করুন
    if (
      localSession &&
      localSession.child.hardwareId === hardwareId &&
      isChildBoundToParent(localSession.child)
    ) {
      const missingIdx = await getFirstMissingPermissionIndex();
      return {
        isParentDevice: false,
        boundChild: localSession.child,
        pendingBinding: null,
        missingPermissionIndex: missingIdx,
      };
    }

    try {
      await clearPendingBinding();
      await clearChildSession();
    } catch { }
  }

  return {
    isParentDevice: false,
    boundChild: null,
    pendingBinding: null,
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
  const [pendingBinding, setPendingBinding] =
    useState<PendingBindingData | null>(null);
  const [missingPermissionIndex, setMissingPermissionIndex] =
    useState<number>(-1);

  useEffect(() => {
    const initRoleCheck = async () => {
      console.log('=== [TAP LOG] initRoleCheck START ===');
      try {
        const {
          isParentDevice,
          boundChild,
          pendingBinding: pending,
          missingPermissionIndex: idx,
        } = await checkChildDeviceStatusService();
        console.log('=== [TAP LOG] initRoleCheck RESULT ===', {
          isParentDevice,
          boundChildId: boundChild?.id || null,
          boundParentId: boundChild?.parentId || null,
          pendingCode: pending?.bindingCode || null,
          missingPermissionIndex: idx,
        });
        setIsBlockedParentDevice(isParentDevice);
        setExistingChild(boundChild);
        setPendingBinding(pending);
        setMissingPermissionIndex(idx);
      } catch (err) {
        console.log('Initial child device role check skipped:', err);
      } finally {
        setCheckingRole(false);
      }
    };

    initRoleCheck();
  }, []);

  useEffect(() => {
    let active = true;

    const setupSocket = async () => {
      const hwId = existingChild?.hardwareId || (await DeviceInfo.getUniqueId());
      if (isChildBoundToParent(existingChild) && hwId) {
        console.log('=== [TAP LOG] connectChildSocket ===', hwId);
        connectChildSocket(hwId);
      }
    };

    setupSocket();

    const onSocketUnbound = async (payload?: {
      reason?: string;
      hardwareId?: string;
    }) => {
      console.log('=== [TAP LOG] onSocketUnbound ===', payload);
      if (!active) return;
      const currentHwId =
        existingChild?.hardwareId || (await DeviceInfo.getUniqueId());
      if (
        payload?.hardwareId &&
        currentHwId &&
        payload.hardwareId !== currentHwId
      ) {
        return;
      }
      setExistingChild(null);
      setPendingBinding(null);
      await triggerChildSessionOffAndJoinFamily(
        payload?.reason || 'SOCKET_UNBOUND',
      );
    };

    socket?.on('child:unbound', onSocketUnbound);
    socket?.on('device:unbound', onSocketUnbound);

    const sub = AppState.addEventListener('change', async nextState => {
      console.log('=== [TAP LOG] AppState change ===', nextState);
      if (!active || nextState !== 'active') return;
      const session = await getChildSession();
      if (!isChildBoundToParent(session?.child)) return;

      const check = await checkChildDeviceStatusService();
      if (!active) return;
      if (!isChildBoundToParent(check.boundChild)) {
        setExistingChild(null);
        setPendingBinding(null);
        await triggerChildSessionOffAndJoinFamily('FOREGROUND_UNBOUND');
      }
    });

    return () => {
      active = false;
      sub.remove();
      socket?.off('child:unbound', onSocketUnbound);
      socket?.off('device:unbound', onSocketUnbound);
    };
  }, [existingChild?.id, existingChild?.hardwareId]);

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

  const hasValidBoundChild = isChildBoundToParent(existingChild);
  const hasMissingPermission =
    hasValidBoundChild && missingPermissionIndex !== -1;

  // DB-তে parent-এর সাথে bound child না থাকলে সবসময় JoinFamily
  const initialRoute: keyof RootStackParamList = !hasValidBoundChild
    ? 'JoinFamily'
    : hasMissingPermission
      ? 'ChildPermissions'
      : 'ChildHome';

  console.log('=== [TAP LOG] RENDER NAVIGATOR ===', {
    hasValidBoundChild,
    hasMissingPermission,
    initialRoute,
  });

  return (
    <NavigationContainer
      ref={navigationRef}
      onReady={() => {
        console.log('=== [TAP LOG] NavigationContainer READY ===', {
          currentRoute: navigationRef.getCurrentRoute()?.name,
          initialRoute,
        });
      }}
      onStateChange={() => {
        console.log('=== [TAP LOG] Navigation STATE CHANGE ===', {
          currentRoute: navigationRef.getCurrentRoute()?.name,
        });
      }}
    >
      <Stack.Navigator
        initialRouteName={initialRoute}
        screenOptions={{ headerShown: false }}
      >
        <Stack.Screen name="JoinFamily" component={JoinFamilyScreen} />
        <Stack.Screen
          name="ChildPermissions"
          component={PermissionScreen}
          initialParams={
            hasValidBoundChild && existingChild
              ? {
                child: existingChild,
                initialStepIndex:
                  missingPermissionIndex !== -1 ? missingPermissionIndex : 0,
              }
              : pendingBinding
                ? {
                  bindingCode: pendingBinding.bindingCode,
                  parentEmail: pendingBinding.parentEmail,
                  parentName: pendingBinding.parentName,
                  initialStepIndex:
                    missingPermissionIndex !== -1 ? missingPermissionIndex : 0,
                }
                : undefined
          }
        />
        <Stack.Screen
          name="ChildHome"
          component={ChildHomeScreen}
          initialParams={
            hasValidBoundChild && existingChild
              ? { child: existingChild }
              : undefined
          }
        />
        <Stack.Screen
          name="ChildAlerts"
          component={ChildAlertsScreen}
          initialParams={
            hasValidBoundChild && existingChild
              ? { child: existingChild }
              : undefined
          }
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