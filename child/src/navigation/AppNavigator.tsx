import React, { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator, StyleSheet } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import DeviceInfo from 'react-native-device-info';
import apiClient from '../api/client';
import JoinFamilyScreen from '../screens/JoinFamilyScreen';
import ChildHomeScreen from '../screens/ChildHomeScreen';

// ==========================================
// 1. NAVIGATION TYPES
// ==========================================
export interface ChildDeviceData {
  id: string;
  hardwareId: string;
  deviceName: string;
  deviceModel: string | null;
  parentId: string;
  isActive?: boolean;
}

export type RootStackParamList = {
  JoinFamily: undefined;
  ChildHome: { child: ChildDeviceData };
};

interface DeviceRoleResponse {
  success: boolean;
  isRegistered: boolean;
  role: 'PARENT' | 'CHILD' | null;
  child?: ChildDeviceData;
}

// ==========================================
// 2. SERVICE (1-Device-1-App Role Check)
// ==========================================
const checkChildDeviceStatusService = async (): Promise<{
  isParentDevice: boolean;
  boundChild: ChildDeviceData | null;
}> => {
  const hardwareId = await DeviceInfo.getUniqueId();
  const res = await apiClient.get<DeviceRoleResponse>(
    `/device/role/${hardwareId}`,
  );

  if (res.data?.isRegistered && res.data?.role === 'PARENT') {
    return { isParentDevice: true, boundChild: null };
  }

  if (res.data?.isRegistered && res.data?.role === 'CHILD' && res.data?.child) {
    return { isParentDevice: false, boundChild: res.data.child };
  }

  return { isParentDevice: false, boundChild: null };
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

  useEffect(() => {
    const initRoleCheck = async () => {
      try {
        const { isParentDevice, boundChild } =
          await checkChildDeviceStatusService();
        setIsBlockedParentDevice(isParentDevice);
        setExistingChild(boundChild);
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

  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName={existingChild ? 'ChildHome' : 'JoinFamily'}
        screenOptions={{ headerShown: false }}
      >
        <Stack.Screen name="JoinFamily" component={JoinFamilyScreen} />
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
