import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  Dimensions,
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
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList, ChildDeviceData } from '../navigation/AppNavigator';
import { getChildSession, saveChildSession } from '../utils/childSession';
import apiClient from '../api/client';
import { API_BASE_URL } from '../config/server';
import { getDevicePayload } from '../utils/deviceInfo';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const { InstalledAppsModule } = NativeModules;

export interface PermissionStatusMap {
  deviceOwner: boolean;
  usageStats: boolean;
  overlay: boolean;
  accessibility: boolean;
  batteryOptimization: boolean;
  notifications: boolean;
  deviceAdmin: boolean;
}

interface StepItem {
  id: string;
  isInstruction?: boolean;
  permKey?: keyof PermissionStatusMap;
  nativeType?:
    | 'DEVICE_OWNER'
    | 'USAGE_STATS'
    | 'OVERLAY'
    | 'ACCESSIBILITY'
    | 'BATTERY'
    | 'NOTIFICATIONS'
    | 'DEVICE_ADMIN';
  badge: string;
  title: string;
  subtitle: string;
  content: string;
  buttonText: string;
}

const STEPS: StepItem[] = [
  {
    id: 'parent_instruction',
    isInstruction: true,
    badge: '🚨 PARENT SETUP GUIDE',
    title: 'Enterprise Control & Device Owner Setup',
    subtitle:
      'Device Owner privileges permanently lock app installation, uninstallation, and Clear Storage across all sources.',
    content:
      'Provisioning Options (2 Methods):\n\n' +
      '• Option 1 (Recommended — New or Factory-Reset Device):\n' +
      'On the Android Welcome screen, tap any blank area 6 times consecutively to open the QR scanner and enroll this app as Device Owner.\n\n' +
      '• Option 2 (Without Factory Reset — ADB Method):\n' +
      '1. Go to Settings -> Accounts on this device and temporarily remove all Google / OEM accounts.\n' +
      '2. Connect via USB debugging and run:\n' +
      '   adb shell dpm set-device-owner com.childapp/.ChildDeviceAdminReceiver\n' +
      '3. Once Device Owner is active, you may sign back into your accounts.',
    buttonText: 'I Understand, Continue ➔',
  },
  {
    id: 'device_owner_check',
    permKey: 'deviceOwner',
    nativeType: 'DEVICE_OWNER',
    badge: '🛡️ ENTERPRISE DPC PROTECTION',
    title: 'Device Owner Privilege',
    subtitle:
      'Locks app installation, uninstallation, and Child App Clear Storage / Force Stop at the OS level.',
    content:
      'When Device Owner is active:\n' +
      '• The child cannot install new apps from Google Play Store, browsers, or APK files.\n' +
      '• Existing apps and this Parental Control app cannot be uninstalled without Parent approval.\n' +
      '• Clear Storage, Clear Cache, and Force Stop are disabled for this app.',
    buttonText: 'Verify Device Owner Status',
  },
  {
    id: 'usage_stats',
    permKey: 'usageStats',
    nativeType: 'USAGE_STATS',
    badge: '📊 SCREEN TIME TRACKING',
    title: 'App Usage Access',
    subtitle:
      'Required to accurately track daily screen time and per-app usage sessions.',
    content:
      'Tap the button below, select this app in Usage Access settings, and turn ON "Permit usage access".',
    buttonText: 'Grant Usage Access ➔',
  },
  {
    id: 'overlay',
    permKey: 'overlay',
    nativeType: 'OVERLAY',
    badge: '🔒 LOCK SCREEN OVERLAY',
    title: 'Display Over Other Apps',
    subtitle:
      'Required to show the real-time full-screen block overlay when restricted apps or time limits are triggered.',
    content:
      'Tap the button below, locate this app, and toggle ON "Allow display over other apps".',
    buttonText: 'Grant Overlay Permission ➔',
  },
  {
    id: 'accessibility',
    permKey: 'accessibility',
    nativeType: 'ACCESSIBILITY',
    badge: '⚡ REAL-TIME GUARD',
    title: 'Accessibility Service',
    subtitle:
      'Detects foreground apps in real time and blocks unauthorized store or installer actions.',
    content:
      'Tap the button below, open "Downloaded Apps" / "Installed Services", and turn ON Parental Control Child.',
    buttonText: 'Enable Accessibility Service ➔',
  },
  {
    id: 'battery',
    permKey: 'batteryOptimization',
    nativeType: 'BATTERY',
    badge: '🔋 ALWAYS-ON PROTECTION',
    title: 'Unrestricted Background Sync',
    subtitle:
      'Prevents Android from closing real-time parental monitoring in the background.',
    content:
      'Tap the button below and select "Allow" so the protection service runs continuously even when the app is closed.',
    buttonText: 'Allow Unrestricted Battery ➔',
  },
  {
    id: 'notifications',
    permKey: 'notifications',
    nativeType: 'NOTIFICATIONS',
    badge: '🔔 MONITORING NOTIFICATION',
    title: 'Notification Permission',
    subtitle:
      'Displays the persistent "Child Device Protected — Monitored by Parent" status notification.',
    content:
      'Tap the button below and allow notifications so Android keeps the foreground protection service visible and active.',
    buttonText: 'Allow Notifications ➔',
  },
  {
    id: 'admin',
    permKey: 'deviceAdmin',
    nativeType: 'DEVICE_ADMIN',
    badge: '🔐 DEVICE ADMINISTRATOR',
    title: 'Device Admin Activation',
    subtitle:
      'Final security layer for remote device locking and uninstall protection.',
    content:
      'Tap the button below and select "Activate this device admin app" on the system prompt.',
    buttonText: 'Activate Device Admin ➔',
  },
];

type Props = NativeStackScreenProps<RootStackParamList, 'ChildPermissions'>;

export default function PermissionScreen({
  navigation,
  route,
}: Props): React.JSX.Element {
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

  const allowWithoutOwnerRef = useRef<boolean>(false);

  const [perms, setPerms] = useState<PermissionStatusMap>({
    deviceOwner: false,
    usageStats: false,
    overlay: false,
    accessibility: false,
    batteryOptimization: false,
    notifications: false,
    deviceAdmin: false,
  });

  const goToIndex = useCallback((idx: number) => {
    if (idx >= 0 && idx < STEPS.length) {
      setCurrentIndex(idx);
      flatListRef.current?.scrollToIndex({ index: idx, animated: true });
    }
  }, []);

  const checkAllPermissions = useCallback(
    async (autoAdvanceIfCurrentGranted = false): Promise<PermissionStatusMap | null> => {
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
          deviceAdmin: Boolean(instPerms?.isDeviceAdmin),
        };

        setPerms(updated);

        const ownerSatisfied =
          updated.deviceOwner || allowWithoutOwnerRef.current;

        const allDone =
          ownerSatisfied &&
          updated.usageStats &&
          updated.overlay &&
          updated.accessibility &&
          updated.batteryOptimization &&
          updated.notifications &&
          updated.deviceAdmin;

        if (allDone) {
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
                isDeviceOwner: updated.deviceOwner,
                permissionsGranted: true,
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
                  } catch {}
                }
                setBoundConfirmation({
                  child: data.child,
                  parentEmail:
                    data.parent?.email || parentEmailParam || 'Parent',
                  parentName: data.parent?.name || parentNameParam || 'Parent',
                });
                return updated;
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
            return updated;
          }

          if (!bindingCode) {
            let resolvedChild: ChildDeviceData | undefined = child;
            if (!resolvedChild) {
              const localSession = await getChildSession();
              resolvedChild = localSession?.child;
            }
            if (resolvedChild) {
              navigation.replace('ChildHome', { child: resolvedChild });
              return updated;
            }
          }
        }

        if (autoAdvanceIfCurrentGranted) {
          const activeIdx = currentIndexRef.current;
          const activeStep = STEPS[activeIdx];
          if (
            activeStep?.permKey &&
            updated[activeStep.permKey] &&
            activeIdx < STEPS.length - 1
          ) {
            goToIndex(activeIdx + 1);
          }
        }

        return updated;
      } catch {
        return null;
      }
    },
    [
      child,
      navigation,
      goToIndex,
      bindingCode,
      boundConfirmation,
      parentEmailParam,
      parentNameParam,
    ],
  );

  useEffect(() => {
    checkAllPermissions(false);

    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        checkAllPermissions(true);
      }
    });

    const backAction = () => true;
    const backHandler = BackHandler.addEventListener(
      'hardwareBackPress',
      backAction,
    );

    return () => {
      sub.remove();
      backHandler.remove();
    };
  }, [checkAllPermissions]);

  const handleAction = async (step: StepItem) => {
    if (step.isInstruction) {
      goToIndex(currentIndex + 1);
      return;
    }

    // If this step's permission is already granted, advance immediately
    if (step.permKey && perms[step.permKey]) {
      if (currentIndex < STEPS.length - 1) {
        goToIndex(currentIndex + 1);
      } else {
        const latest = await checkAllPermissions();
        if (latest) {
          const ownerOk = latest.deviceOwner || allowWithoutOwnerRef.current;
          const missingIdx = STEPS.findIndex(s => {
            if (!s.permKey) return false;
            if (s.permKey === 'deviceOwner') return !ownerOk;
            return !latest[s.permKey];
          });
          if (missingIdx !== -1) {
            const missingStep = STEPS[missingIdx];
            if (missingStep.permKey === 'deviceOwner') {
              Alert.alert(
                'Device Owner Not Active',
                'Device Owner is not enabled yet. You can go back to set it up via ADB, or continue with standard Device Admin.',
                [
                  { text: 'Go to Step', onPress: () => goToIndex(missingIdx) },
                  {
                    text: 'Continue Without Owner',
                    onPress: () => {
                      allowWithoutOwnerRef.current = true;
                      checkAllPermissions(false);
                    },
                  },
                ],
              );
            } else {
              Alert.alert(
                'Permission Missing',
                `Please grant "${missingStep.title}" to finish binding.`,
                [{ text: 'Go to Step', onPress: () => goToIndex(missingIdx) }],
              );
            }
          }
        }
      }
      return;
    }

    if (step.nativeType === 'DEVICE_OWNER') {
      const latest = await checkAllPermissions();
      if (latest?.deviceOwner) {
        goToIndex(currentIndex + 1);
      } else {
        Alert.alert(
          'Device Owner Not Active',
          'Android does not provide a Settings toggle to enable Device Owner manually.\n\nTo activate it via ADB:\n1. Remove any Google/OEM accounts temporarily\n2. Run:\nadb shell dpm set-device-owner com.childapp/.ChildDeviceAdminReceiver',
          [
            { text: 'Check Again', onPress: () => checkAllPermissions(false) },
            {
              text: 'Continue Without Owner',
              onPress: () => {
                allowWithoutOwnerRef.current = true;
                goToIndex(currentIndex + 1);
              },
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
          const res = await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
          );
          const latest = await checkAllPermissions();
          if (res === PermissionsAndroid.RESULTS.GRANTED || latest?.notifications) {
            if (currentIndex < STEPS.length - 1) {
              goToIndex(currentIndex + 1);
            }
            return;
          }
        } catch {}
      }
      InstalledAppsModule?.openNotificationSettings?.();
      return;
    }

    if (step.nativeType === 'DEVICE_ADMIN') {
      InstalledAppsModule?.openDeviceAdminSettings?.();
    }
  };

  const renderStep = ({ item, index }: { item: StepItem; index: number }) => {
    const isGranted = item.permKey ? perms[item.permKey] : false;

    return (
      <View style={styles.cardContainer}>
        <ScrollView
          style={styles.scrollArea}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.badgeWrap}>
            <Text style={styles.badgeText}>{item.badge}</Text>
          </View>

          <Text style={styles.stepTitle}>{item.title}</Text>
          <Text style={styles.stepSubtitle}>{item.subtitle}</Text>

          <View style={styles.divider} />

          <View style={styles.infoBox}>
            <Text style={styles.infoText}>{item.content}</Text>
          </View>

          {item.permKey && (
            <View style={styles.statusBox}>
              <Text style={styles.statusLabel}>Current Status:</Text>
              <Text
                style={[
                  styles.statusValue,
                  { color: isGranted ? '#10B981' : '#EF4444' },
                ]}
              >
                {isGranted ? '✅ GRANTED (ACTIVE)' : '❌ REQUIRED'}
              </Text>
            </View>
          )}

          <TouchableOpacity
            style={[styles.primaryBtn, isGranted && styles.grantedBtn]}
            onPress={() => handleAction(item)}
            activeOpacity={0.8}
          >
            <Text style={styles.primaryBtnText}>
              {isGranted ? 'Continue to Next Step ➔' : item.buttonText}
            </Text>
          </TouchableOpacity>

          <View style={styles.navRow}>
            {index > 0 && (
              <TouchableOpacity
                onPress={() => goToIndex(index - 1)}
                style={styles.backBtn}
              >
                <Text style={styles.backBtnText}>⬅ Back</Text>
              </TouchableOpacity>
            )}
            {index < STEPS.length - 1 && isGranted && (
              <TouchableOpacity
                onPress={() => goToIndex(index + 1)}
                style={styles.nextBtn}
              >
                <Text style={styles.nextBtnText}>Next ➔</Text>
              </TouchableOpacity>
            )}
          </View>
        </ScrollView>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Child Protection Setup</Text>
        <Text style={styles.headerCounter}>
          Step {currentIndex + 1} / {STEPS.length}
        </Text>
      </View>

      {/* Progress Dots */}
      <View style={styles.dotsRow}>
        {STEPS.map((step, idx) => {
          const isDone = step.permKey ? perms[step.permKey] : idx < currentIndex;
          return (
            <View
              key={step.id}
              style={[
                styles.dot,
                currentIndex === idx && styles.activeDot,
                isDone && styles.doneDot,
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
          length: SCREEN_WIDTH,
          offset: SCREEN_WIDTH * index,
          index,
        })}
        showsHorizontalScrollIndicator={false}
        keyExtractor={item => item.id}
      />

      {finalizingBinding && (
        <View
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: 'rgba(15,23,42,0.45)',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <View
            style={{
              backgroundColor: '#FFFFFF',
              padding: 24,
              borderRadius: 16,
              alignItems: 'center',
            }}
          >
            <ActivityIndicator size="large" color="#4F46E5" />
            <Text style={{ marginTop: 12, fontWeight: '700', color: '#0F172A' }}>
              Completing Final Binding...
            </Text>
          </View>
        </View>
      )}

      <Modal
        visible={Boolean(boundConfirmation)}
        transparent
        animationType="fade"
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
            backgroundColor: 'rgba(15,23,42,0.55)',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
          }}
        >
          <View
            style={{
              width: '100%',
              backgroundColor: '#FFFFFF',
              borderRadius: 20,
              padding: 24,
              alignItems: 'center',
            }}
          >
            <Text style={{ fontSize: 40, marginBottom: 10 }}>✅</Text>
            <Text
              style={{
                fontSize: 19,
                fontWeight: '800',
                color: '#0F172A',
                textAlign: 'center',
              }}
            >
              Binding Completed!
            </Text>
            <Text
              style={{
                fontSize: 14,
                color: '#475569',
                textAlign: 'center',
                marginTop: 8,
                lineHeight: 20,
              }}
            >
              This device is now bound with parent:{'\n'}
              <Text style={{ fontWeight: '800', color: '#4F46E5' }}>
                {boundConfirmation?.parentEmail}
              </Text>
            </Text>
            <TouchableOpacity
              style={{
                marginTop: 20,
                width: '100%',
                backgroundColor: '#4F46E5',
                paddingVertical: 14,
                borderRadius: 12,
                alignItems: 'center',
              }}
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
              <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '800' }}>
                OK
              </Text>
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
    backgroundColor: '#F8FAFC',
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 6,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  headerCounter: {
    fontSize: 14,
    fontWeight: '700',
    color: '#6366F1',
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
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
    backgroundColor: '#CBD5E1',
  },
  activeDot: {
    width: 22,
    backgroundColor: '#4F46E5',
  },
  doneDot: {
    backgroundColor: '#10B981',
  },
  cardContainer: {
    width: SCREEN_WIDTH,
    paddingHorizontal: 16,
    paddingVertical: 8,
    flex: 1,
  },
  scrollArea: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    elevation: 3,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  scrollContent: {
    padding: 20,
  },
  badgeWrap: {
    alignSelf: 'flex-start',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    marginBottom: 12,
  },
  badgeText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
  },
  stepTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 6,
    lineHeight: 28,
  },
  stepSubtitle: {
    fontSize: 14,
    color: '#64748B',
    lineHeight: 20,
    marginBottom: 14,
  },
  divider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginBottom: 16,
  },
  infoBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  infoText: {
    fontSize: 14,
    color: '#334155',
    lineHeight: 22,
  },
  statusBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F1F5F9',
    padding: 12,
    borderRadius: 10,
    marginBottom: 20,
  },
  statusLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#475569',
  },
  statusValue: {
    fontSize: 14,
    fontWeight: '800',
  },
  primaryBtn: {
    backgroundColor: '#4F46E5',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
    marginBottom: 12,
  },
  grantedBtn: {
    backgroundColor: '#10B981',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  navRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  backBtn: {
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  backBtnText: {
    color: '#64748B',
    fontSize: 14,
    fontWeight: '600',
  },
  nextBtn: {
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  nextBtnText: {
    color: '#4F46E5',
    fontSize: 14,
    fontWeight: '700',
  },
});
