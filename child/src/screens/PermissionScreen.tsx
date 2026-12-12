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
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList, ChildDeviceData } from '../navigation/AppNavigator';
import {
  clearPendingBinding,
  getChildSession,
  saveChildSession,
} from '../utils/childSession';
import apiClient from '../api/client';
import { SERVER_URL } from '@env';
import { getDevicePayload } from '../utils/deviceInfo';
import { useTheme } from '../theme/theme';
import { useLanguage } from '../i18n/LanguageContext';
import {
  requestAndroidPermissions,
} from '../utils/runtimePermissions';

const normalizedServerUrl = String(SERVER_URL || '')
  .trim()
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');
const API_BASE_URL = `${normalizedServerUrl}/api`;

const { InstalledAppsModule } = NativeModules;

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

const dlog = (tag: string, data?: unknown): void => {
  if (data !== undefined) {
    console.log(`=== [PERM DEBUG] ${tag} ===`, data);
  } else {
    console.log(`=== [PERM DEBUG] ${tag} ===`);
  }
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

type NativePermType =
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

interface StepItem {
  id: string;
  permKey: keyof PermissionStatusMap;
  nativeType: NativePermType;
  required: boolean;
  badgeKey: string;
  titleKey: string;
  subtitleKey: string;
  contentKey: string;
  actionLabelKey: string;
}

type AndroidPermission =
  (typeof PermissionsAndroid.PERMISSIONS)[keyof typeof PermissionsAndroid.PERMISSIONS];

const STEPS: StepItem[] = [
  {
    id: 'overlay',
    permKey: 'overlay',
    nativeType: 'OVERLAY',
    required: true,
    badgeKey: 'requiredBadge',
    titleKey: 'overlayTitle',
    subtitleKey: 'overlaySubtitle',
    contentKey: 'overlayContent',
    actionLabelKey: 'openSettingsButton',
  },
  {
    id: 'accessibility',
    permKey: 'accessibility',
    nativeType: 'ACCESSIBILITY',
    required: true,
    badgeKey: 'requiredBadge',
    titleKey: 'accessibilityTitle',
    subtitleKey: 'accessibilitySubtitle',
    contentKey: 'accessibilityContent',
    actionLabelKey: 'openSettingsButton',
  },
  {
    id: 'usage_stats',
    permKey: 'usageStats',
    nativeType: 'USAGE_STATS',
    required: false,
    badgeKey: 'optionalBadge',
    titleKey: 'usageStatsTitle',
    subtitleKey: 'usageStatsSubtitle',
    contentKey: 'usageStatsContent',
    actionLabelKey: 'openSettingsButton',
  },
  {
    id: 'battery',
    permKey: 'batteryOptimization',
    nativeType: 'BATTERY',
    required: false,
    badgeKey: 'optionalBadge',
    titleKey: 'batteryTitle',
    subtitleKey: 'batterySubtitle',
    contentKey: 'batteryContent',
    actionLabelKey: 'openSettingsButton',
  },
  {
    id: 'notifications',
    permKey: 'notifications',
    nativeType: 'NOTIFICATIONS',
    required: false,
    badgeKey: 'optionalBadge',
    titleKey: 'notificationsTitle',
    subtitleKey: 'notificationsSubtitle',
    contentKey: 'notificationsContent',
    actionLabelKey: 'openSettingsButton',
  },
  {
    id: 'camera',
    permKey: 'camera',
    nativeType: 'CAMERA',
    required: false,
    badgeKey: 'optionalBadge',
    titleKey: 'cameraTitle',
    subtitleKey: 'cameraSubtitle',
    contentKey: 'cameraContent',
    actionLabelKey: 'openSettingsButton',
  },
  {
    id: 'location',
    permKey: 'location',
    nativeType: 'LOCATION',
    required: false,
    badgeKey: 'optionalBadge',
    titleKey: 'locationTitle',
    subtitleKey: 'locationSubtitle',
    contentKey: 'locationContent',
    actionLabelKey: 'openSettingsButton',
  },
  {
    id: 'call_log',
    permKey: 'callLog',
    nativeType: 'CALL_LOG',
    required: false,
    badgeKey: 'optionalBadge',
    titleKey: 'callLogTitle',
    subtitleKey: 'callLogSubtitle',
    contentKey: 'callLogContent',
    actionLabelKey: 'openSettingsButton',
  },
  {
    id: 'sms',
    permKey: 'sms',
    nativeType: 'SMS',
    required: false,
    badgeKey: 'optionalBadge',
    titleKey: 'smsTitle',
    subtitleKey: 'smsSubtitle',
    contentKey: 'smsContent',
    actionLabelKey: 'openSettingsButton',
  },
  {
    id: 'admin',
    permKey: 'deviceAdmin',
    nativeType: 'DEVICE_ADMIN',
    required: false,
    badgeKey: 'optionalBadge',
    titleKey: 'adminTitle',
    subtitleKey: 'adminSubtitle',
    contentKey: 'adminContent',
    actionLabelKey: 'openSettingsButton',
  },
];

type Props = NativeStackScreenProps<RootStackParamList, 'ChildPermissions'>;

export default function PermissionScreen({
  navigation,
  route,
}: Props): React.JSX.Element {
  const { theme } = useTheme();
  const { t, formatNumber } = useLanguage();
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

  dlog('MOUNT_PARAMS', {
    childId: child?.id || null,
    childParentId: child?.parentId || null,
    bindingCode: bindingCode || null,
    initialStepIndex,
  });

  const [finalizingBinding, setFinalizingBinding] = useState(false);
  const [boundConfirmation, setBoundConfirmation] = useState<{
    child: ChildDeviceData;
    parentEmail: string;
    parentName: string;
  } | null>(null);
  const isFinalizingRef = useRef(false);
  const flatListRef = useRef<FlatList>(null);

  const clampedInitialIndex =
    initialStepIndex >= 0 && initialStepIndex < STEPS.length
      ? initialStepIndex
      : 0;
  const [currentIndex, setCurrentIndex] = useState<number>(clampedInitialIndex);
  const currentIndexRef = useRef<number>(currentIndex);
  currentIndexRef.current = currentIndex;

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
    dlog('GO_TO_INDEX', { from: currentIndexRef.current, to: idx });
    if (idx >= 0 && idx < STEPS.length) {
      setCurrentIndex(idx);
      flatListRef.current?.scrollToIndex({ index: idx, animated: true });
    }
  }, []);

  const checkAllPermissions =
    useCallback(async (): Promise<PermissionStatusMap | null> => {
      try {
        if (!InstalledAppsModule?.checkPermissions) {
          dlog('CHECK_PERMS_NO_NATIVE_MODULE');
          return null;
        }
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

        dlog('CHECK_PERMS_RESULT', updated);
        setPerms(updated);
        if (child?.hardwareId) {
          apiClient
            .post('/device/permission-status', {
              hardwareId: child.hardwareId,
              childDeviceId: child.id,
              permissions: updated,
            })
            .catch(err => dlog('PERMISSION_STATUS_POST_ERR', err?.message));
        }
        return updated;
      } catch (err) {
        dlog('CHECK_PERMS_ERR', err);
        return null;
      }
    }, [child?.hardwareId, child?.id]);

  const finalizeOrNavigateHome = useCallback(
    async (latestPerms: PermissionStatusMap) => {
      dlog('FINALIZE_OR_HOME_START', {
        hasBindingCode: Boolean(bindingCode),
        hasBoundConfirmation: Boolean(boundConfirmation),
        isFinalizing: isFinalizingRef.current,
      });

      if (bindingCode && !boundConfirmation && !isFinalizingRef.current) {
        isFinalizingRef.current = true;
        setFinalizingBinding(true);
        try {
          const deviceInfo = await getDevicePayload();
          dlog('BINDING_COMPLETE_REQ', {
            code: bindingCode,
            hardwareId: deviceInfo.hardwareId,
          });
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
          dlog('BINDING_COMPLETE_RES', data);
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
            if (InstalledAppsModule?.lockGrantedPermissions) {
              try {
                await InstalledAppsModule.lockGrantedPermissions();
              } catch { }
            }
            apiClient
              .post('/device/permission-status', {
                hardwareId: data.child.hardwareId,
                childDeviceId: data.child.id,
                permissions: latestPerms,
              })
              .catch(() => null);
            await clearPendingBinding();
            setBoundConfirmation({
              child: data.child,
              parentEmail:
                data.parent?.email ||
                parentEmailParam ||
                t('parentDefaultLabel'),
              parentName:
                data.parent?.name ||
                parentNameParam ||
                t('parentDefaultLabel'),
            });
            return;
          }
        } catch (err: any) {
          isFinalizingRef.current = false;
          const errStatus = err?.response?.status;
          const errMsg =
            err?.response?.data?.message || t('bindingErrorFallbackMsg');
          dlog('BINDING_COMPLETE_ERR', { errStatus, errMsg });
          let verifiedUnbound = false;
          try {
            const verifyRes = await apiClient.post('/device/verify-child', {
              hardwareId: (await getDevicePayload()).hardwareId,
            });
            dlog('BINDING_FALLBACK_VERIFY_RES', verifyRes.data);
            if (verifyRes.data?.isPaired && verifyRes.data?.child) {
              const validToken =
                verifyRes.data.sessionToken ||
                verifyRes.data.child.sessionToken ||
                '';
              if (validToken) {
                await saveChildSession(validToken, verifyRes.data.child);
              }
              await clearPendingBinding();
              navigation.reset({
                index: 0,
                routes: [
                  {
                    name: 'ChildHome',
                    params: { child: verifyRes.data.child },
                  },
                ],
              });
              return;
            }
            verifiedUnbound =
              verifyRes.data?.success === true &&
              verifyRes.data?.isPaired === false;
          } catch (verifyErr) {
            dlog('BINDING_FALLBACK_VERIFY_ERR', verifyErr);
          }

          if (
            verifiedUnbound &&
            errStatus === 400 &&
            /expired|invalid/i.test(String(errMsg))
          ) {
            await clearPendingBinding();
            Alert.alert(t('bindingErrorTitle'), errMsg, [
              {
                text: 'OK',
                onPress: () =>
                  navigation.reset({
                    index: 0,
                    routes: [{ name: 'JoinFamily' }],
                  }),
              },
            ]);
          } else {
            Alert.alert(t('bindingErrorTitle'), errMsg);
          }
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
          dlog('RESOLVED_CHILD_FROM_LOCAL', resolvedChild?.id || null);
        }
        if (!resolvedChild) {
          try {
            const devInfo = await getDevicePayload();
            const verifyRes = await apiClient.post('/device/verify-child', {
              hardwareId: devInfo.hardwareId,
            });
            dlog('FINISH_VERIFY_RES', verifyRes.data);
            if (verifyRes.data?.isPaired && verifyRes.data?.child) {
              const validToken =
                verifyRes.data.sessionToken || verifyRes.data.child.sessionToken || '';
              if (validToken) {
                await saveChildSession(validToken, verifyRes.data.child);
              }
              resolvedChild = verifyRes.data.child;
            }
          } catch (e) {
            dlog('FINISH_VERIFY_ERR', e);
          }
        }
        if (resolvedChild) {
          dlog('NAV_RESET_TO_CHILD_HOME', { childId: resolvedChild.id });
          navigation.reset({
            index: 0,
            routes: [{ name: 'ChildHome', params: { child: resolvedChild } }],
          });
        } else if (canReturnToPreviousRoute()) {
          dlog('NAV_GO_BACK');
          navigation.goBack();
        } else {
          dlog('NO_RESOLVED_CHILD_AND_CANNOT_GO_BACK');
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
      canReturnToPreviousRoute,
      t,
    ],
  );

  useEffect(() => {
    checkAllPermissions();
    let activeRecheckTimer: ReturnType<typeof setTimeout> | null = null;

    const sub = AppState.addEventListener('change', state => {
      dlog('APP_STATE', state);
      if (state === 'active') {
        checkAllPermissions();
        if (activeRecheckTimer) clearTimeout(activeRecheckTimer);
        activeRecheckTimer = setTimeout(() => {
          checkAllPermissions();
        }, 450);
      }
    });

    const backAction = () => {
      dlog('HARDWARE_BACK', { currentIndex: currentIndexRef.current });
      if (currentIndexRef.current > 0) {
        goToIndex(currentIndexRef.current - 1);
        return true;
      }
      if (canReturnToPreviousRoute()) {
        navigation.goBack();
        return true;
      }
      return true;
    };
    const backHandler = BackHandler.addEventListener(
      'hardwareBackPress',
      backAction,
    );

    return () => {
      if (activeRecheckTimer) clearTimeout(activeRecheckTimer);
      sub.remove();
      backHandler.remove();
    };
  }, [checkAllPermissions, goToIndex, canReturnToPreviousRoute, navigation]);

  const requestRuntimePermissions = async (
    requestedPermissions: AndroidPermission[],
  ): Promise<void> => {
    try {
      await requestAndroidPermissions(requestedPermissions, {
        settingsTitle: t('permissionSettingsTitle'),
        settingsMessage: t('permissionSettingsMessage'),
        rationaleTitle: t('permissionRationaleTitle'),
        rationaleMessage: t('permissionRationaleMessage'),
        cancel: t('cancelButton'),
        continue: t('continueButton'),
        openSettings: t('openSettingsButton'),
      });
      await checkAllPermissions();
    } catch (error) {
      console.warn('[Child Permissions] Runtime permission request failed:', error);
    }
  };

  const handleRequestPermission = async (step: StepItem) => {
    dlog('REQUEST_PERM', { id: step.id, nativeType: step.nativeType });
    if (perms[step.permKey]) {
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
        await requestRuntimePermissions([
          PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
        ]);
        return;
      }
      InstalledAppsModule?.openNotificationSettings?.();
      return;
    }

    if (step.nativeType === 'CAMERA') {
      if (Platform.OS === 'android') {
        await requestRuntimePermissions([
          PermissionsAndroid.PERMISSIONS.CAMERA,
        ]);
      }
      return;
    }

    if (step.nativeType === 'LOCATION') {
      if (Platform.OS === 'android') {
        await requestRuntimePermissions([
          PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
        ]);
      }
      return;
    }

    if (step.nativeType === 'CALL_LOG') {
      if (Platform.OS === 'android') {
        await requestRuntimePermissions([
            PermissionsAndroid.PERMISSIONS.READ_CALL_LOG,
            PermissionsAndroid.PERMISSIONS.READ_CONTACTS,
        ]);
      }
      return;
    }

    if (step.nativeType === 'SMS') {
      if (Platform.OS === 'android') {
        await requestRuntimePermissions([
          PermissionsAndroid.PERMISSIONS.READ_SMS,
        ]);
      }
      return;
    }

    if (step.nativeType === 'DEVICE_ADMIN') {
      InstalledAppsModule?.openDeviceAdminSettings?.();
    }
  };

  const handleNextStep = async (index: number) => {
    dlog('NEXT_STEP_CLICK', { index, stepId: STEPS[index]?.id });
    const latest = (await checkAllPermissions()) || perms;
    const currentStep = STEPS[index];

    if (currentStep.required && !latest[currentStep.permKey]) {
      dlog('STEP_PERM_NOT_GRANTED', currentStep.permKey);
      Alert.alert(
        t('requiredPermMissingTitle'),
        `${t('requiredPermMissingPrefix')} "${t(currentStep.titleKey)}" ${t('requiredPermMissingSuffix')}`,
      );
      return;
    }

    if (index < STEPS.length - 1) {
      goToIndex(index + 1);
      return;
    }

    const missingRequiredIdx = STEPS.findIndex(
      s => s.required && !latest[s.permKey],
    );
    if (missingRequiredIdx !== -1) {
      const missingStep = STEPS[missingRequiredIdx];
      dlog('MISSING_REQUIRED_STEP', { missingRequiredIdx, id: missingStep.id });
      Alert.alert(
        t('requiredPermMissingTitle'),
        `${t('requiredPermMissingPrefix')} "${t(missingStep.titleKey)}" ${t('requiredPermMissingSuffix')}`,
        [
          {
            text: t('goToStepButton'),
            onPress: () => goToIndex(missingRequiredIdx),
          },
        ],
      );
      return;
    }

    await finalizeOrNavigateHome(latest);
  };

  const renderStep = ({ item, index }: { item: StepItem; index: number }) => {
    const isGranted = Boolean(perms[item.permKey]);
    const isLastStep = index === STEPS.length - 1;

    return (
      <View style={{ width: screenWidth, flex: 1 }}>
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingHorizontal: hPad,
              paddingTop: rScale(10, screenWidth),
              paddingBottom: rScale(isSmallScreen ? 24 : 32, screenWidth),
              maxWidth: contentMaxWidth,
              width: '100%',
              alignSelf: 'center',
            },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.metaRow}>
            <View
              style={[
                styles.badgePill,
                { backgroundColor: theme.dangerSoft },
              ]}
            >
              <Text
                style={[
                  styles.badgeText,
                  { fontSize: rFont(12, screenWidth), color: theme.danger },
                ]}
              >
                {t(item.badgeKey)}
              </Text>
            </View>

            <View
              style={[
                styles.statusPill,
                {
                  backgroundColor: isGranted
                    ? theme.successSoft
                    : theme.surfaceElevated,
                },
              ]}
            >
              <Text
                style={[
                  styles.statusText,
                  {
                    fontSize: rFont(12, screenWidth),
                    color: isGranted ? theme.success : theme.textMuted,
                  },
                ]}
              >
                {isGranted ? t('statusGranted') : t('statusPending')}
              </Text>
            </View>
          </View>

          <Text
            style={[
              styles.title,
              {
                fontSize: rFont(isSmallScreen ? 23 : 26, screenWidth),
                color: theme.textPrimary,
              },
            ]}
          >
            {t(item.titleKey)}
          </Text>

          <Text
            style={[
              styles.subtitleText,
              {
                fontSize: rFont(14.5, screenWidth),
                lineHeight: rFont(21, screenWidth),
                color: theme.textSecondary,
                marginBottom: rScale(18, screenWidth),
              },
            ]}
          >
            {t(item.subtitleKey)}
          </Text>

          <View
            style={[
              styles.card,
              {
                backgroundColor: theme.cardBg,
                borderColor: theme.border,
                padding: rScale(16, screenWidth),
                marginBottom: rScale(22, screenWidth),
              },
            ]}
          >
            <Text
              style={[
                styles.contentText,
                {
                  fontSize: rFont(13.5, screenWidth),
                  lineHeight: rFont(20, screenWidth),
                  color: theme.textSecondary,
                },
              ]}
            >
              {t(item.contentKey)}
            </Text>
          </View>

          {!isGranted && (
            <TouchableOpacity
              style={[
                styles.secondaryButton,
                {
                  borderColor: theme.border,
                  backgroundColor: theme.surface,
                  paddingVertical: rScale(14, screenWidth),
                  marginBottom: rScale(12, screenWidth),
                },
              ]}
              activeOpacity={0.8}
              onPress={() => handleRequestPermission(item)}
            >
              <Text
                style={[
                  styles.secondaryButtonText,
                  {
                    fontSize: rFont(15, screenWidth),
                    color: theme.textPrimary,
                  },
                ]}
              >
                {t(item.actionLabelKey)}
              </Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={[
              styles.primaryButton,
              {
                backgroundColor:
                  isGranted || !item.required
                    ? theme.primary
                    : theme.surfaceElevated,
                borderColor:
                  isGranted || !item.required ? theme.primary : theme.border,
                borderWidth: isGranted || !item.required ? 0 : 1,
                paddingVertical: rScale(15, screenWidth),
              },
            ]}
            activeOpacity={0.85}
            onPress={() => handleNextStep(index)}
          >
            <Text
              style={[
                styles.primaryButtonText,
                {
                  fontSize: rFont(15.5, screenWidth),
                  color:
                    isGranted || !item.required
                      ? '#FFFFFF'
                      : theme.textMuted,
                },
              ]}
            >
            {isLastStep
              ? t('completeSetupButton')
              : !item.required && !isGranted
                ? t('skipForNowButton')
                : t('nextButton')}
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    );
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.screenBg }]}>
      <StatusBar barStyle={theme.statusBarStyle} />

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
            style={[
              styles.backIcon,
              {
                fontSize: rFont(22, screenWidth),
                color: theme.textPrimary,
              },
            ]}
          >
            ←
          </Text>
        </TouchableOpacity>

        <Text
          style={{
            fontSize: rFont(13.5, screenWidth),
            fontWeight: '600',
            color: theme.textMuted,
          }}
        >
          {t('stepPrefix')} {formatNumber(currentIndex + 1)} {t('ofWord')}{' '}
          {formatNumber(STEPS.length)}
        </Text>

        <View style={styles.iconPlaceholder} />
      </View>

      <View style={styles.dotsRow}>
        {STEPS.map((step, idx) => {
          const isGranted = Boolean(perms[step.permKey]);
          return (
            <TouchableOpacity
              key={step.id}
              onPress={() => goToIndex(idx)}
              style={[
                styles.dot,
                { backgroundColor: theme.border },
                isGranted && { backgroundColor: theme.success },
                currentIndex === idx && {
                  width: 22,
                  backgroundColor: theme.primary,
                },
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
        initialScrollIndex={clampedInitialIndex}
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
        <View style={styles.backdrop}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <ActivityIndicator size="large" color={theme.primary} />
            <Text
              style={[
                styles.modalTitle,
                { color: theme.textPrimary, marginTop: 14 },
              ]}
            >
              {t('completingBindingTitle')}
            </Text>
            <Text style={[styles.modalDesc, { color: theme.textMuted }]}>
              {t('completingBindingSubtitle')}
            </Text>
          </View>
        </View>
      </Modal>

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
        <View style={styles.backdrop}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
              {boundConfirmation?.parentEmail || t('parentDefaultLabel')}{' '}
              {t('addedSuffix')}
            </Text>
            <Text style={[styles.modalDesc, { color: theme.textSecondary }]}>
              {t('linkedWithPrefix')}{' '}
              <Text style={{ fontWeight: '700', color: theme.primary }}>
                {boundConfirmation?.parentEmail}
              </Text>
            </Text>
            <TouchableOpacity
              style={[
                styles.primaryButton,
                {
                  backgroundColor: theme.primary,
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
              <Text style={[styles.primaryButtonText, { color: '#FFFFFF' }]}>
                {t('continueToHomeButton')}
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
    minWidth: 32,
  },
  iconPlaceholder: {
    minWidth: 32,
  },
  backIcon: {
    fontWeight: '600',
  },
  dotsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 6,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    gap: 8,
  },
  badgePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeText: {
    fontWeight: '600',
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statusText: {
    fontWeight: '600',
  },
  title: {
    fontWeight: '700',
    marginBottom: 8,
  },
  subtitleText: {},
  card: {
    borderRadius: 14,
    borderWidth: 1,
  },
  contentText: {},
  primaryButton: {
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    fontWeight: '600',
  },
  secondaryButton: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 28,
  },
  secondaryButtonText: {
    fontWeight: '600',
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    borderRadius: 18,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  modalDesc: {
    fontSize: 14,
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 20,
  },
});