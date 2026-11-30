import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  AppState,
  NativeModules,
  BackHandler,
  StyleSheet,
  ScrollView,
  Alert,
  Platform,
  PermissionsAndroid,
  Modal,
  ActivityIndicator,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList, ChildDeviceData } from '../navigation/AppNavigator';
import { getChildSession, saveChildSession } from '../utils/childSession';
import apiClient from '../api/client';
import { SERVER_URL } from '@env';

// Build API base URL from root .env SERVER_URL.
const normalizedServerUrl = String(SERVER_URL || "")
  .trim()
  .replace(/\/+$/, "")
  .replace(/\/api$/, "");
const API_BASE_URL = `${normalizedServerUrl}/api`;
import { getDevicePayload } from '../utils/deviceInfo';

const { InstalledAppsModule } = NativeModules;

// Responsive helpers matching parent/src/screens/SignUpScreen.tsx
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

export interface PermissionStatusMap {
  deviceOwner: boolean;
  usageStats: boolean;
  overlay: boolean;
  accessibility: boolean;
  batteryOptimization: boolean;
  notifications: boolean;
  camera: boolean;
  location: boolean;
  callLog: boolean;
  sms: boolean;
  deviceAdmin: boolean;
}

interface StepItem {
  id: string;
  isInstruction?: boolean;
  isOptional?: boolean;
  permKey?: keyof PermissionStatusMap;
  nativeType?:
  | 'DEVICE_OWNER'
  | 'USAGE_STATS'
  | 'OVERLAY'
  | 'ACCESSIBILITY'
  | 'BATTERY'
  | 'NOTIFICATIONS'
  | 'CAMERA'
  | 'LOCATION'
  | 'CALL_LOG'
  | 'SMS'
  | 'DEVICE_ADMIN';
  badge: string;
  title: string;
  subtitle: string;
  content: string;
  toggleLabel: string;
}

const STEPS: StepItem[] = [
  {
    id: 'parent_instruction',
    isInstruction: true,
    isOptional: true,
    badge: 'Parent Setup Guide • Optional',
    title: 'Enterprise Control Setup',
    subtitle:
      'Review how Device Owner works, or skip straight to standard permission toggles.',
    content:
      'Provisioning Options (2 Methods):\n\n' +
      '• Option 1 (New or Factory-Reset Device):\n' +
      'On the Android Welcome screen, tap any blank area 6 times to open the QR scanner and enroll this app as Device Owner.\n\n' +
      '• Option 2 (ADB Method Without Reset):\n' +
      '1. Temporarily remove Google / OEM accounts in Settings -> Accounts.\n' +
      '2. Connect via USB debugging and run:\n' +
      '   adb shell dpm set-device-owner com.childapp/.ChildDeviceAdminReceiver\n' +
      '3. Once active, sign back into your accounts.',
    toggleLabel: 'I have reviewed the setup guide',
  },
  {
    id: 'device_owner_check',
    permKey: 'deviceOwner',
    nativeType: 'DEVICE_OWNER',
    isOptional: true,
    badge: 'Enterprise DPC • Optional',
    title: 'Device Owner Privilege',
    subtitle:
      'Optional OS-level lock for app installation, uninstallation, and Clear Storage.',
    content:
      'When Device Owner is active:\n' +
      '• App installation and uninstallation are locked at the Android OS level.\n' +
      '• Clear Storage and Force Stop are disabled for this app.\n' +
      '• If you did not run ADB provisioning, you can skip this step.',
    toggleLabel: 'Enable / Verify Device Owner',
  },
  {
    id: 'overlay',
    permKey: 'overlay',
    nativeType: 'OVERLAY',
    isOptional: false,
    badge: 'Core Protection • Required',
    title: 'Display Over Other Apps',
    subtitle:
      'Required to show the real-time block screen when restricted apps or time limits are triggered.',
    content:
      'Turn on the toggle below, locate Parental Control Child in the list, and switch ON "Allow display over other apps".',
    toggleLabel: 'Allow Display Over Other Apps',
  },
  {
    id: 'accessibility',
    permKey: 'accessibility',
    nativeType: 'ACCESSIBILITY',
    isOptional: false,
    badge: 'Real-Time Guard • Required',
    title: 'Accessibility Service',
    subtitle:
      'Required to detect active apps in real time and enforce Parent app rules.',
    content:
      'Turn on the toggle below, open "Downloaded Apps" or "Installed Services", and switch ON Parental Control Child.',
    toggleLabel: 'Enable Accessibility Service',
  },
  {
    id: 'usage_stats',
    permKey: 'usageStats',
    nativeType: 'USAGE_STATS',
    isOptional: true,
    badge: 'Screen Time • Optional',
    title: 'App Usage Access',
    subtitle:
      'Tracks daily screen time and per-app usage sessions for Parent reports.',
    content:
      'Turn on the toggle below, select this app in Usage Access settings, and enable "Permit usage access".',
    toggleLabel: 'Permit Usage Access',
  },
  {
    id: 'battery',
    permKey: 'batteryOptimization',
    nativeType: 'BATTERY',
    isOptional: true,
    badge: 'Background Sync • Optional',
    title: 'Unrestricted Battery',
    subtitle:
      'Prevents Android from pausing real-time parental sync in the background.',
    content:
      'Turn on the toggle below and select "Allow" so protection stays active continuously.',
    toggleLabel: 'Allow Unrestricted Battery',
  },
  {
    id: 'notifications',
    permKey: 'notifications',
    nativeType: 'NOTIFICATIONS',
    isOptional: true,
    badge: 'Status Alert • Optional',
    title: 'Notification Permission',
    subtitle:
      'Shows the persistent protection status notification and Parent approval alerts.',
    content:
      'Turn on the toggle below and allow notifications on the system prompt.',
    toggleLabel: 'Allow Notifications',
  },
  {
    id: 'camera',
    permKey: 'camera',
    nativeType: 'CAMERA',
    isOptional: true,
    badge: 'Remote Safety • Optional',
    title: 'Camera Permission',
    subtitle:
      'Allows Parent to check surroundings safely via Remote Camera supervision.',
    content:
      'Turn on the toggle below and select "While using the app" or "Allow" on the system prompt.',
    toggleLabel: 'Allow Camera Access',
  },
  {
    id: 'location',
    permKey: 'location',
    nativeType: 'LOCATION',
    isOptional: true,
    badge: 'Geofencing • Optional',
    title: 'Location Permission',
    subtitle:
      'Shares live device location and geofence safety alerts with Parent.',
    content:
      'Turn on the toggle below and allow location access on the system prompt.',
    toggleLabel: 'Allow Location Access',
  },
  {
    id: 'call_log',
    permKey: 'callLog',
    nativeType: 'CALL_LOG',
    isOptional: true,
    badge: 'Call Safety • Optional',
    title: 'Call Logs Permission',
    subtitle:
      'Syncs incoming, outgoing, and missed call logs to Parent in real time.',
    content:
      'Turn on the toggle below and allow Call Logs & Contacts access on the system prompt.',
    toggleLabel: 'Allow Call Logs Access',
  },
  {
    id: 'sms',
    permKey: 'sms',
    nativeType: 'SMS',
    isOptional: true,
    badge: 'Message Safety • Optional',
    title: 'SMS Messages Permission',
    subtitle:
      'Syncs incoming and sent SMS messages to Parent in real time.',
    content:
      'Turn on the toggle below and allow SMS access on the system prompt.',
    toggleLabel: 'Allow SMS Access',
  },
  {
    id: 'admin',
    permKey: 'deviceAdmin',
    nativeType: 'DEVICE_ADMIN',
    isOptional: true,
    badge: 'Remote Lock • Optional',
    title: 'Device Administrator',
    subtitle:
      'Enables instant remote screen locking when Parent locks the device.',
    content:
      'Turn on the toggle below and tap "Activate this device admin app" on the system screen.',
    toggleLabel: 'Activate Device Admin',
  },
];

type Props = NativeStackScreenProps<RootStackParamList, 'ChildPermissions'>;

export default function PermissionScreen({
  navigation,
  route,
}: Props): React.JSX.Element {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const isSmallScreen = screenWidth < 360 || screenHeight < 680;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 480 : undefined;
  const hPad = rScale(isSmallScreen ? 18 : 24, screenWidth);

  const child = route.params?.child;
  const bindingCode = route.params?.bindingCode;
  const parentEmailParam = route.params?.parentEmail;
  const parentNameParam = route.params?.parentName;
  const initialStepIndex = route.params?.initialStepIndex ?? 0;

  const [finalizingBinding, setFinalizingBinding] = useState(false);
  const [boundConfirmation, setBoundConfirmation] = useState<{
    child: ChildDeviceData;
    parentEmail: string;
    parentName: string;
  } | null>(null);
  const isFinalizingRef = useRef(false);
  const flatListRef = useRef<FlatList>(null);
  const [currentIndex, setCurrentIndex] = useState<number>(
    initialStepIndex >= 0 && initialStepIndex < STEPS.length
      ? initialStepIndex
      : 0,
  );
  const currentIndexRef = useRef<number>(currentIndex);
  currentIndexRef.current = currentIndex;

  const [guideAcknowledged, setGuideAcknowledged] = useState<boolean>(false);
  const [skippedStepIds, setSkippedStepIds] = useState<Record<string, boolean>>(
    {},
  );
  const skippedStepIdsRef = useRef<Record<string, boolean>>({});
  skippedStepIdsRef.current = skippedStepIds;

  const [perms, setPerms] = useState<PermissionStatusMap>({
    deviceOwner: false,
    usageStats: false,
    overlay: false,
    accessibility: false,
    batteryOptimization: false,
    notifications: false,
    camera: false,
    location: false,
    callLog: false,
    sms: false,
    deviceAdmin: false,
  });

  const canReturnToPreviousRoute = useCallback(() => {
    if (bindingCode || boundConfirmation) return false;
    const state = navigation.getState?.();
    if (!state || !Array.isArray(state.routes) || state.index <= 0) {
      return false;
    }
    const prevRoute = state.routes[state.index - 1];
    return Boolean(prevRoute && prevRoute.name !== 'JoinFamily');
  }, [bindingCode, boundConfirmation, navigation]);

  const goToIndex = useCallback((idx: number) => {
    if (idx >= 0 && idx < STEPS.length) {
      setCurrentIndex(idx);
      flatListRef.current?.scrollToIndex({ index: idx, animated: true });
    }
  }, []);

  const finalizeOrNavigateHome = useCallback(
    async (latestPerms: PermissionStatusMap) => {
      if (bindingCode && !boundConfirmation && !isFinalizingRef.current) {
        isFinalizingRef.current = true;
        setFinalizingBinding(true);
        try {
          const deviceInfo = await getDevicePayload();
          const res = await apiClient.post('/binding/complete', {
            code: bindingCode,
            hardwareId: deviceInfo.hardwareId,
            deviceName: deviceInfo.deviceName,
            deviceModel: deviceInfo.deviceModel,
            isDeviceOwner: latestPerms.deviceOwner,
            permissionsGranted:
              latestPerms.overlay && latestPerms.accessibility,
          });
          const data = res.data;
          if (data?.success && data?.child) {
            const tokenToSave =
              data.sessionToken || data.child.sessionToken || '';
            if (tokenToSave) {
              await saveChildSession(tokenToSave, data.child);
            }
            if (InstalledAppsModule?.syncPolicyCache) {
              try {
                await InstalledAppsModule.syncPolicyCache({
                  isLocked: Boolean(data.child.isLocked),
                  allowAppInstall: Boolean(data.child.allowAppInstall),
                  allowUninstall: Boolean(data.child.allowUninstall),
                  installMode: data.child.installMode || 'BLOCK_ALL',
                  uninstallMode: data.child.uninstallMode || 'BLOCK_ALL',
                  alwaysAllowedPackages: [],
                  blockedPackages: [],
                  allowedPackages: [],
                  appLimitRulesJson: '[]',
                  serverBaseUrl: API_BASE_URL,
                  childDeviceId: data.child.id,
                  hardwareId: data.child.hardwareId,
                  sessionToken: tokenToSave,
                });
              } catch { }
            }
            setBoundConfirmation({
              child: data.child,
              parentEmail: data.parent?.email || parentEmailParam || 'Parent',
              parentName: data.parent?.name || parentNameParam || 'Parent',
            });
            return;
          }
        } catch (err: any) {
          isFinalizingRef.current = false;
          Alert.alert(
            'Binding Error',
            err?.response?.data?.message ||
            'Could not complete final binding. Please try again.',
          );
        } finally {
          setFinalizingBinding(false);
        }
        return;
      }

      if (!bindingCode) {
        let resolvedChild: ChildDeviceData | undefined = child;
        if (!resolvedChild) {
          const localSession = await getChildSession();
          resolvedChild = localSession?.child;
        }
        if (resolvedChild) {
          navigation.reset({
            index: 0,
            routes: [{ name: 'ChildHome', params: { child: resolvedChild } }],
          });
        } else if (canReturnToPreviousRoute()) {
          navigation.goBack();
        }
      }
    },
    [
      bindingCode,
      boundConfirmation,
      child,
      navigation,
      parentEmailParam,
      parentNameParam,
    ],
  );

  const checkAllPermissions = useCallback(async (): Promise<PermissionStatusMap | null> => {
    try {
      if (!InstalledAppsModule?.checkPermissions) return null;
      const instPerms = await InstalledAppsModule.checkPermissions();

      const updated: PermissionStatusMap = {
        deviceOwner: Boolean(instPerms?.isDeviceOwner),
        usageStats: Boolean(instPerms?.canUsageStats),
        overlay: Boolean(instPerms?.canDrawOverlays),
        accessibility: Boolean(instPerms?.canAccessibility),
        batteryOptimization: Boolean(instPerms?.isBatteryOptimizationIgnored),
        notifications: Boolean(instPerms?.canPostNotifications),
        camera: Boolean(instPerms?.canCamera),
        location: Boolean(instPerms?.canLocation),
        callLog: Boolean(instPerms?.canCallLog),
        sms: Boolean(instPerms?.canSms),
        deviceAdmin: Boolean(instPerms?.isDeviceAdmin),
      };

      setPerms(updated);
      return updated;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    checkAllPermissions();

    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        checkAllPermissions();
      }
    });

    const backAction = () => {
      if (currentIndexRef.current > 0) {
        goToIndex(currentIndexRef.current - 1);
        return true;
      }
      if (canReturnToPreviousRoute()) {
        navigation.goBack();
        return true;
      }
      // Stay on PermissionScreen when in binding setup so back never returns to JoinFamily
      return true;
    };
    const backHandler = BackHandler.addEventListener(
      'hardwareBackPress',
      backAction,
    );

    return () => {
      sub.remove();
      backHandler.remove();
    };
  }, [checkAllPermissions, goToIndex, canReturnToPreviousRoute, navigation]);

  const handleTogglePermission = async (step: StepItem) => {
    if (step.isInstruction) {
      setGuideAcknowledged(prev => !prev);
      return;
    }

    if (step.permKey && perms[step.permKey]) {
      return;
    }

    if (step.nativeType === 'DEVICE_OWNER') {
      const latest = await checkAllPermissions();
      if (!latest?.deviceOwner) {
        Alert.alert(
          'Device Owner Not Active',
          'Device Owner is set via ADB:\nadb shell dpm set-device-owner com.childapp/.ChildDeviceAdminReceiver\n\nSince this is optional, you can tap "Skip this step" below to continue without Device Owner.',
          [
            { text: 'Check Again', onPress: () => checkAllPermissions() },
            {
              text: 'Skip Step',
              onPress: () => handleSkipStep(step, currentIndex),
            },
          ],
        );
      }
      return;
    }

    if (step.nativeType === 'USAGE_STATS') {
      InstalledAppsModule?.openUsageAccessSettings?.();
      return;
    }

    if (step.nativeType === 'OVERLAY') {
      InstalledAppsModule?.openOverlaySettings?.();
      return;
    }

    if (step.nativeType === 'ACCESSIBILITY') {
      InstalledAppsModule?.openAccessibilitySettings?.();
      return;
    }

    if (step.nativeType === 'BATTERY') {
      InstalledAppsModule?.openBatteryOptimizationSettings?.();
      return;
    }

    if (step.nativeType === 'NOTIFICATIONS') {
      if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
        try {
          await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
          );
          await checkAllPermissions();
          return;
        } catch { }
      }
      InstalledAppsModule?.openNotificationSettings?.();
      return;
    }

    if (step.nativeType === 'CAMERA') {
      if (Platform.OS === 'android') {
        try {
          await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.CAMERA,
          );
          await checkAllPermissions();
          return;
        } catch { }
      }
      return;
    }

    if (step.nativeType === 'LOCATION') {
      if (Platform.OS === 'android') {
        try {
          await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
          );
          await checkAllPermissions();
          return;
        } catch { }
      }
      return;
    }

    if (step.nativeType === 'CALL_LOG') {
      if (Platform.OS === 'android') {
        try {
          await PermissionsAndroid.requestMultiple([
            PermissionsAndroid.PERMISSIONS.READ_CALL_LOG,
            PermissionsAndroid.PERMISSIONS.READ_CONTACTS,
          ]);
          await checkAllPermissions();
          return;
        } catch { }
      }
      return;
    }

    if (step.nativeType === 'SMS') {
      if (Platform.OS === 'android') {
        try {
          await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.READ_SMS,
          );
          await checkAllPermissions();
          return;
        } catch { }
      }
      return;
    }

    if (step.nativeType === 'DEVICE_ADMIN') {
      InstalledAppsModule?.openDeviceAdminSettings?.();
    }
  };

  const handleNextStep = async (index: number) => {
    const latest = (await checkAllPermissions()) || perms;
    if (index < STEPS.length - 1) {
      goToIndex(index + 1);
      return;
    }

    // Final step: verify required permissions (Overlay & Accessibility)
    const missingRequiredIdx = STEPS.findIndex(
      s => !s.isOptional && s.permKey && !latest[s.permKey],
    );
    if (missingRequiredIdx !== -1) {
      const missingStep = STEPS[missingRequiredIdx];
      Alert.alert(
        'Required Permission Missing',
        `Please turn ON "${missingStep.title}" before finishing setup.`,
        [{ text: 'Go to Step', onPress: () => goToIndex(missingRequiredIdx) }],
      );
      return;
    }

    await finalizeOrNavigateHome(latest);
  };

  const handleSkipStep = async (step: StepItem, index: number) => {
    setSkippedStepIds(prev => ({ ...prev, [step.id]: true }));
    if (index < STEPS.length - 1) {
      goToIndex(index + 1);
    } else {
      const latest = (await checkAllPermissions()) || perms;
      const missingRequiredIdx = STEPS.findIndex(
        s => !s.isOptional && s.permKey && !latest[s.permKey],
      );
      if (missingRequiredIdx !== -1) {
        const missingStep = STEPS[missingRequiredIdx];
        Alert.alert(
          'Required Permission Missing',
          `Please turn ON "${missingStep.title}" before finishing setup.`,
          [{ text: 'Go to Step', onPress: () => goToIndex(missingRequiredIdx) }],
        );
        return;
      }
      await finalizeOrNavigateHome(latest);
    }
  };

  const renderStep = ({ item, index }: { item: StepItem; index: number }) => {
    const isGranted = item.isInstruction
      ? guideAcknowledged
      : item.permKey
        ? perms[item.permKey]
        : false;
    const isLastStep = index === STEPS.length - 1;

    return (
      <View style={{ width: screenWidth, flex: 1 }}>
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingHorizontal: hPad,
              paddingTop: rScale(8, screenWidth),
              paddingBottom: rScale(isSmallScreen ? 24 : 32, screenWidth),
              maxWidth: contentMaxWidth,
              width: '100%',
              alignSelf: 'center',
            },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {/* Step Category / Optional Pill */}
          <View style={styles.subtitleRow}>
            <Text
              style={[
                styles.linkText,
                {
                  fontSize: rFont(13.5, screenWidth),
                  color: item.isOptional ? '#3B66F5' : '#059669',
                },
              ]}
            >
              {item.badge}
            </Text>
          </View>

          {/* Main Title & Subtitle matching SignUpScreen */}
          <Text
            style={[
              styles.title,
              { fontSize: rFont(isSmallScreen ? 24 : 27, screenWidth) },
            ]}
          >
            {item.title}
          </Text>
          <Text
            style={[
              styles.subtitleText,
              {
                fontSize: rFont(14.5, screenWidth),
                lineHeight: rFont(21, screenWidth),
                marginBottom: rScale(18, screenWidth),
              },
            ]}
          >
            {item.subtitle}
          </Text>

          {/* Instruction / Details Section styled like SignUpScreen input fields */}
          <Text style={[styles.label, { fontSize: rFont(14.5, screenWidth) }]}>
            How to Enable
          </Text>
          <View
            style={[
              styles.inputCard,
              {
                paddingHorizontal: rScale(16, screenWidth),
                paddingVertical: rScale(14, screenWidth),
                marginBottom: rScale(18, screenWidth),
              },
            ]}
          >
            <Text
              style={[
                styles.helperText,
                {
                  fontSize: rFont(13.5, screenWidth),
                  lineHeight: rFont(20, screenWidth),
                  color: '#374151',
                },
              ]}
            >
              {item.content}
            </Text>
          </View>

          {/* Toggle Switch Card */}
          <Text style={[styles.label, { fontSize: rFont(14.5, screenWidth) }]}>
            Permission Toggle
          </Text>
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => handleTogglePermission(item)}
            style={[
              styles.toggleRowCard,
              {
                paddingHorizontal: rScale(16, screenWidth),
                paddingVertical: rScale(15, screenWidth),
                marginBottom: rScale(22, screenWidth),
                borderColor: isGranted ? '#3B66F5' : '#E5E7EB',
                backgroundColor: isGranted ? '#EEF2FF' : '#F3F4F6',
              },
            ]}
          >
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text
                style={{
                  fontSize: rFont(15, screenWidth),
                  fontWeight: '600',
                  color: '#111827',
                }}
              >
                {item.toggleLabel}
              </Text>
              <Text
                style={{
                  fontSize: rFont(12.5, screenWidth),
                  color: isGranted ? '#3B66F5' : '#6B7280',
                  marginTop: 3,
                  fontWeight: isGranted ? '600' : '400',
                }}
              >
                {isGranted
                  ? '✓ Enabled & Verified — Ready to continue'
                  : 'Tap toggle switch to turn ON'}
              </Text>
            </View>

            {/* Custom Toggle Switch */}
            <View
              style={[
                styles.switchTrack,
                {
                  backgroundColor: isGranted ? '#3B66F5' : '#D1D5DB',
                  justifyContent: 'center',
                  alignItems: isGranted ? 'flex-end' : 'flex-start',
                },
              ]}
            >
              <View style={styles.switchThumb} />
            </View>
          </TouchableOpacity>

          {/* Primary Action Button: Next Button appears when Toggle is ON / Success */}
          {isGranted ? (
            <TouchableOpacity
              style={[
                styles.primaryButton,
                {
                  paddingVertical: rScale(15, screenWidth),
                  marginBottom: rScale(12, screenWidth),
                },
              ]}
              activeOpacity={0.85}
              onPress={() => handleNextStep(index)}
            >
              <Text
                style={[
                  styles.primaryButtonText,
                  { fontSize: rFont(16, screenWidth) },
                ]}
              >
                {isLastStep ? 'Complete Setup ✓' : 'Next ➔'}
              </Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={[
                styles.primaryButton,
                {
                  paddingVertical: rScale(15, screenWidth),
                  marginBottom: rScale(12, screenWidth),
                },
              ]}
              activeOpacity={0.85}
              onPress={() => handleTogglePermission(item)}
            >
              <Text
                style={[
                  styles.primaryButtonText,
                  { fontSize: rFont(16, screenWidth) },
                ]}
              >
                Turn On Permission
              </Text>
            </TouchableOpacity>
          )}

          {/* Optional Skip Button (matching SignUpScreen googleButton secondary pill style) */}
          {item.isOptional && !isGranted && (
            <TouchableOpacity
              style={[
                styles.secondaryButton,
                {
                  paddingVertical: rScale(13, screenWidth),
                  marginBottom: rScale(12, screenWidth),
                },
              ]}
              activeOpacity={0.8}
              onPress={() => handleSkipStep(item, index)}
            >
              <Text
                style={[
                  styles.secondaryButtonText,
                  { fontSize: rFont(15, screenWidth) },
                ]}
              >
                {isLastStep ? 'Skip & Finish Setup' : 'Skip this step'}
              </Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Header Bar matching SignUpScreen */}
      <View
        style={[
          styles.topBar,
          {
            paddingHorizontal: hPad,
            paddingTop: rScale(10, screenWidth),
            paddingBottom: rScale(8, screenWidth),
          },
        ]}
      >
        <TouchableOpacity
          onPress={() => {
            if (currentIndex > 0) {
              goToIndex(currentIndex - 1);
            } else if (canReturnToPreviousRoute()) {
              navigation.goBack();
            }
          }}
          disabled={currentIndex === 0 && !canReturnToPreviousRoute()}
          style={[
            styles.iconButton,
            currentIndex === 0 &&
            !canReturnToPreviousRoute() && { opacity: 0 },
          ]}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text
            style={[styles.backIcon, { fontSize: rFont(24, screenWidth) }]}
          >
            ←
          </Text>
        </TouchableOpacity>

        <Text
          style={{
            fontSize: rFont(13.5, screenWidth),
            fontWeight: '600',
            color: '#6B7280',
          }}
        >
          Step {currentIndex + 1} of {STEPS.length}
        </Text>

        <TouchableOpacity
          onPress={() => checkAllPermissions()}
          style={styles.iconButton}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text
            style={[styles.dotsIcon, { fontSize: rFont(16, screenWidth) }]}
          >
            •••
          </Text>
        </TouchableOpacity>
      </View>

      {/* Progress Dots */}
      <View style={styles.dotsRow}>
        {STEPS.map((step, idx) => {
          const isDone = step.isInstruction
            ? guideAcknowledged || Boolean(skippedStepIds[step.id])
            : step.permKey
              ? perms[step.permKey] || Boolean(skippedStepIds[step.id])
              : idx < currentIndex;
          return (
            <TouchableOpacity
              key={step.id}
              onPress={() => goToIndex(idx)}
              style={[
                styles.dot,
                currentIndex === idx && styles.activeDot,
                isDone && currentIndex !== idx && styles.doneDot,
              ]}
            />
          );
        })}
      </View>

      <FlatList
        ref={flatListRef}
        data={STEPS}
        renderItem={renderStep}
        horizontal
        pagingEnabled
        scrollEnabled={false}
        initialScrollIndex={currentIndex}
        getItemLayout={(_, index) => ({
          length: screenWidth,
          offset: screenWidth * index,
          index,
        })}
        showsHorizontalScrollIndicator={false}
        keyExtractor={item => item.id}
      />

      <Modal
        visible={finalizingBinding}
        transparent
        animationType="fade"
        onRequestClose={() => { }}
      >
        <View style={styles.overlayLoading}>
          <View style={styles.overlayCard}>
            <ActivityIndicator size="large" color="#3B66F5" />
            <Text
              style={{
                marginTop: 14,
                fontSize: 16,
                fontWeight: '800',
                color: '#111827',
              }}
            >
              Completing Binding...
            </Text>
            <Text
              style={{
                marginTop: 6,
                fontSize: 13,
                color: '#6B7280',
                textAlign: 'center',
              }}
            >
              Please wait while we link your device with Parent.
            </Text>
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(boundConfirmation)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (boundConfirmation) {
            const target = boundConfirmation.child;
            setBoundConfirmation(null);
            navigation.reset({
              index: 0,
              routes: [{ name: 'ChildHome', params: { child: target } }],
            });
          }
        }}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            justifyContent: 'flex-end',
          }}
        >
          <View
            style={{
              backgroundColor: '#FFFFFF',
              borderTopLeftRadius: 26,
              borderTopRightRadius: 26,
              paddingHorizontal: 22,
              paddingTop: 12,
              paddingBottom: 28,
              alignItems: 'center',
            }}
          >
            <View
              style={{
                width: 42,
                height: 4,
                borderRadius: 2,
                backgroundColor: '#CBD5E1',
                marginBottom: 18,
              }}
            />
            <Text style={{ fontSize: 42, marginBottom: 10 }}>✅</Text>
            <Text style={styles.modalTitle}>
              {boundConfirmation?.parentEmail || 'Parent'} added
            </Text>
            <Text style={styles.modalDesc}>
              This device is now linked with parent:{'\n'}
              <Text style={{ fontWeight: '700', color: '#3B66F5' }}>
                {boundConfirmation?.parentEmail}
              </Text>
            </Text>
            <TouchableOpacity
              style={[
                styles.primaryButton,
                {
                  marginTop: 20,
                  width: '100%',
                  paddingVertical: 14,
                },
              ]}
              onPress={() => {
                if (boundConfirmation) {
                  const target = boundConfirmation.child;
                  setBoundConfirmation(null);
                  navigation.reset({
                    index: 0,
                    routes: [{ name: 'ChildHome', params: { child: target } }],
                  });
                }
              }}
            >
              <Text style={styles.primaryButtonText}>Continue to Home</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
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
    color: '#1F2937',
    letterSpacing: 2,
  },
  dotsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    paddingVertical: 10,
    gap: 6,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#E5E7EB',
  },
  activeDot: {
    width: 24,
    backgroundColor: '#3B66F5',
  },
  doneDot: {
    backgroundColor: '#93C5FD',
  },
  title: {
    fontWeight: '700',
    color: '#1F2937',
    marginBottom: 8,
  },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  subtitleText: {
    color: '#6B7280',
  },
  linkText: {
    color: '#3B66F5',
    fontWeight: '600',
  },
  label: {
    fontWeight: '600',
    color: '#374151',
    marginBottom: 8,
  },
  inputCard: {
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
  },
  toggleRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  switchTrack: {
    width: 52,
    height: 30,
    borderRadius: 15,
    paddingHorizontal: 3,
  },
  switchThumb: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    elevation: 2,
  },
  helperText: {
    color: '#6B7280',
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
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 28,
    backgroundColor: '#FFFFFF',
  },
  secondaryButtonText: {
    fontWeight: '600',
    color: '#374151',
  },
  overlayLoading: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(15,23,42,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  overlayCard: {
    backgroundColor: '#FFFFFF',
    padding: 24,
    borderRadius: 16,
    alignItems: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1F2937',
    textAlign: 'center',
  },
  modalDesc: {
    fontSize: 14,
    color: '#6B7280',
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 20,
  },
});
