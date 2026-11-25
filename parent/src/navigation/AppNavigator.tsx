import React, { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator, StyleSheet } from 'react-native';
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
import AppManagementScreen, {
  ChildAppItem,
  ChildDeviceItem,
} from '../screens/AppManagementScreen';
import AppLimitsScreen, {
  AppLimitRulePayload,
} from '../screens/AppLimitsScreen';
import AppDetailUsageScreen from '../screens/AppDetailUsageScreen';

// ==========================================
// 1. NAVIGATION TYPES
// ==========================================
export type RootStackParamList = {
  SignIn: undefined;
  SignUp: undefined;
  VerifyOtp: { email: string };
  Home: { parent: any };
  AddChildDevice: undefined;
  ChildDeviceDetails: { device: ChildDevice };
  AppManagement: { device: ChildDevice | ChildDeviceItem };
  AppLimits: {
    device: ChildDevice | ChildDeviceItem;
    existingRule?: AppLimitRulePayload;
    onSaveRule?: (rule: AppLimitRulePayload) => void;
  };
  AppDetailUsage: {
    device: ChildDevice | ChildDeviceItem;
    app: ChildAppItem;
    isBlocked?: boolean;
    isAlwaysAllowed?: boolean;
    activeLimitRule?: AppLimitRulePayload;
  };
};

interface DeviceRoleResponse {
  success: boolean;
  isRegistered: boolean;
  role: 'PARENT' | 'CHILD' | null;
}

// ==========================================
// 2. SERVICE (1-Device-1-App Role Check)
// ==========================================
const checkIsChildDeviceService = async (): Promise<boolean> => {
  const hardwareId = await DeviceInfo.getUniqueId();
  const res = await apiClient.get<DeviceRoleResponse>(
    `/device/role/${hardwareId}`,
  );
  return Boolean(res.data?.isRegistered && res.data?.role === 'CHILD');
};

// ==========================================
// 3. NAVIGATOR COMPONENT
// ==========================================
const Stack = createNativeStackNavigator<RootStackParamList>();

const AppNavigator: React.FC = () => {
  const [checkingRole, setCheckingRole] = useState<boolean>(true);
  const [isBlockedChildDevice, setIsBlockedChildDevice] =
    useState<boolean>(false);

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
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color="#3B66F5" />
      </View>
    );
  }

  if (isBlockedChildDevice) {
    return (
      <View style={styles.centerContainer}>
        <Text style={styles.restrictedTitle}>Access Restricted</Text>
        <Text style={styles.restrictedMessage}>
          This physical device is already registered as a Child device. Only one
          role (Parent or Child) is permitted per device.
        </Text>
      </View>
    );
  }

  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName="SignIn"
        screenOptions={{ headerShown: false }}
      >
        <Stack.Screen name="SignIn" component={SignInScreen} />
        <Stack.Screen name="SignUp" component={SignUpScreen} />
        <Stack.Screen name="VerifyOtp" component={VerifyOtpScreen} />
        <Stack.Screen name="Home" component={HomeScreen} />
        <Stack.Screen name="AddChildDevice" component={AddChildDeviceScreen} />
        <Stack.Screen
          name="ChildDeviceDetails"
          component={ChildDeviceDetailsScreen}
        />
        <Stack.Screen name="AppManagement" component={AppManagementScreen} />
        <Stack.Screen name="AppLimits" component={AppLimitsScreen} />
        <Stack.Screen name="AppDetailUsage" component={AppDetailUsageScreen} />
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
