import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { RootStackParamList } from '../types/navigation';
import SplashScreen from '../features/splash/screens/SplashScreen';
import GuardianConsentScreen from '../features/onboarding/screens/GuardianConsentScreen';
import JoinFamilyGroupScreen from '../features/onboarding/screens/JoinFamilyGroupScreen';
import EditChildProfileScreen from '../features/onboarding/screens/EditChildProfileScreen';
import PermissionsScreen from '../features/onboarding/screens/PermissionsScreen';
import HomeScreen from '../features/home/screens/HomeScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();

export const RootNavigator: React.FC = () => {
  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName="Splash"
        screenOptions={{
          headerShown: false,
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="Splash" component={SplashScreen} />
        <Stack.Screen
          name="GuardianConsent"
          component={GuardianConsentScreen}
        />
        <Stack.Screen
          name="JoinFamilyGroup"
          component={JoinFamilyGroupScreen}
        />
        <Stack.Screen
          name="EditChildProfile"
          component={EditChildProfileScreen}
        />
        <Stack.Screen name="Permissions" component={PermissionsScreen} />
        <Stack.Screen name="Home" component={HomeScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
};
