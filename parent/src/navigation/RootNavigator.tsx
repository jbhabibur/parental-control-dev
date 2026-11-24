import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../types/navigation';
import { useAuth } from '../providers/AppProvider';

import RegisterScreen from '../features/auth/screens/RegisterScreen';
import OtpVerificationScreen from '../features/auth/screens/OtpVerificationScreen';
import LoginScreen from '../features/auth/screens/LoginScreen';
import HomeScreen from '../features/home/screens/ParentHomeScreen';
import { AppManagementScreen } from '../features/appManagement/screens/AppManagementScreen';

// Global Shared Screens
import BindChildDeviceScreen from '../screens/BindChildDeviceScreen';
import AppUsageDetailScreen from '../screens/AppUsageDetailScreen';
import MissingPermissionsScreen from '../screens/MissingPermissionsScreen';
import { AppLimitsScreen } from '../screens/AppLimitsScreen';
import { ChooseAppsScreen } from '../screens/ChooseAppsScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();

export function RootNavigator() {
  // AppProvider থেকে hasPairedDevices (boolean) নিন; ডিফল্ট false রাখলে লগইনের পর পেয়ারিং স্ক্রিন আসবে
  const {
    isAuthenticated,
    isLoadingSession,
    hasPairedDevices = false,
  } = useAuth() as any;

  if (isLoadingSession) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#4675F5" />
      </View>
    );
  }

  return (
    <NavigationContainer>
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          animation: 'slide_from_right',
        }}
      >
        {isAuthenticated ? (
          <>
            {/* প্রথমবার লগইন করলে (০টি ডিভাইস) আগে BindChildDevice আসবে, নতুবা সরাসরি Home */}
            {!hasPairedDevices ? (
              <>
                <Stack.Screen
                  name="BindChildDevice"
                  component={BindChildDeviceScreen}
                  initialParams={{ isInitialSetup: true }}
                />
                <Stack.Screen name="Home" component={HomeScreen} />
              </>
            ) : (
              <>
                <Stack.Screen name="Home" component={HomeScreen} />
                <Stack.Screen
                  name="BindChildDevice"
                  component={BindChildDeviceScreen}
                  initialParams={{ isInitialSetup: false }}
                />
              </>
            )}

            <Stack.Screen
              name="AppManagement"
              component={AppManagementScreen}
            />
            <Stack.Screen
              name="AppUsageDetail"
              component={AppUsageDetailScreen}
            />
            <Stack.Screen
              name="MissingPermissions"
              component={MissingPermissionsScreen}
            />
            <Stack.Screen name="AppLimits" component={AppLimitsScreen} />
            <Stack.Screen name="ChooseApps" component={ChooseAppsScreen} />
          </>
        ) : (
          <>
            <Stack.Screen name="Register" component={RegisterScreen} />
            <Stack.Screen
              name="OtpVerification"
              component={OtpVerificationScreen}
            />
            <Stack.Screen name="Login" component={LoginScreen} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
