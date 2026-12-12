import React, {
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import { SERVER_URL } from '@env';
const normalizedServerUrl = String(SERVER_URL || '')
  .trim()
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');
const API_BASE_URL = `${normalizedServerUrl}/api`;

import {
  View,
  Text,
  NativeModules,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
  StatusBar,
  AppState,
  TextInput,
  Modal,
  Alert,
  PermissionsAndroid,
  Platform,
  DeviceEventEmitter,
  Animated,
  Image,
  Linking,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import apiClient from '../api/client';
import { useTheme } from '../theme/theme';
import { useLanguage } from '../i18n/LanguageContext';
import { socket, connectChildSocket } from '../services/socketService';
import { getDevicePayload } from '../utils/deviceInfo';
import { getChildSession, saveChildSession } from '../utils/childSession';
import { clearChildSession } from '../storage/sessionStorage';
import {
  RootStackParamList,
  ChildDeviceData,
} from '../navigation/AppNavigator';
import ChatScreen from '../../../shared/screens/ChatScreen';

export type AppManagementMode =
  | 'ALLOW_ALL'
  | 'APPROVAL_REQUIRED'
  | 'BLOCK_ALL';

export type UninstallRequestStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'COMPLETED';

export interface InstalledAppItem {
  appName: string;
  packageName: string;
  isSystemApp: boolean;
  isCrashSafe?: boolean;
  isAlwaysAllowed?: boolean;
  isBlocked: boolean;
  isUninstallProtected?: boolean;
  isUninstallUnlocked?: boolean;
  uninstallUnlockUntilMs?: number;
  uninstallRequestStatus?: UninstallRequestStatus | null;
  iconBase64: string | null;
}

interface PermissionStatus {
  canDrawOverlays: boolean;
  canAccessibility: boolean;
  isAccessibilityCrashed?: boolean;
  canUsageStats?: boolean;
  canVpn?: boolean;
  isDeviceOwner?: boolean;
  isDeviceAdmin?: boolean;
  isBatteryOptimizationIgnored?: boolean;
  canPostNotifications?: boolean;
  canCamera?: boolean;
  canLocation?: boolean;
  canCallLog?: boolean;
  canSms?: boolean;
}

interface CachedPolicyData {
  isLocked?: boolean;
  allowAppInstall?: boolean;
  allowUninstall?: boolean;
  installMode?: AppManagementMode;
  uninstallMode?: AppManagementMode;
  isDeviceOwner?: boolean;
  alwaysAllowedPackages?: string[];
  blockedPackages?: string[];
  allowedPackages?: string[];
  appLimitRules?: any[];
  appLimitRulesJson?: string;
  temporaryUnlocksJson?: string;
  uninstallUnlocksJson?: string;
  uninstallRequestStatusJson?: string;
}

interface InstalledAppsNativeModule {
  getInstalledApps(includeSystemApps: boolean): Promise<InstalledAppItem[]>;
  checkPermissions(): Promise<PermissionStatus>;
  openOverlaySettings(): void;
  openAccessibilitySettings(): void;
  openUsageAccessSettings?(): void;
  requestVpnPermission?(): Promise<boolean>;
  requestSystemUninstall?(packageName: string): Promise<boolean>;
  openPlayStoreDetails?(packageName: string): Promise<boolean>;
  verifyPackageInstalled?(packageName: string): Promise<boolean>;
  isDeviceOwner?(): Promise<boolean>;
  releaseAllProtectionsOnUnbind?(): Promise<boolean>;
  applyRemoteDeviceControls?(
    isLocked: boolean,
    isInternetBlocked: boolean,
    screenAction?: string | null,
    lockPin?: string | null,
  ): Promise<boolean>;
  getRecentGalleryPhotos?(limit: number): Promise<any[]>;
  getGalleryPhotoHighRes?(mediaId: string): Promise<string | null>;
  deleteGalleryPhotos?(mediaIds: string[]): Promise<string[]>;
  openSafeBrowser?(): Promise<{ launched: boolean; installed: boolean }>;
  syncPolicyCache(policy: {
    isLocked: boolean;
    allowAppInstall: boolean;
    allowUninstall: boolean;
    installMode?: AppManagementMode;
    uninstallMode?: AppManagementMode;
    alwaysAllowedPackages: string[];
    blockedPackages: string[];
    allowedPackages: string[];
    appLimitRulesJson: string;
    temporaryUnlocksJson?: string;
    installUnlocksJson?: string;
    uninstallUnlocksJson?: string;
    uninstallRequestStatusJson?: string;
    pendingRequestPackages?: string[];
    rejectedRequestPackages?: string[];
    serverBaseUrl?: string;
    childDeviceId?: string;
    hardwareId?: string;
    sessionToken?: string;
  }): Promise<boolean>;
  getCachedPolicy(): Promise<CachedPolicyData | null>;
  getTodayUsageSessions(): Promise<any[]>;
  getHistoricalUsageSessions?(days: number): Promise<any[]>;
  startRemoteMedia?(
    sessionId: string,
    deviceId: string,
    type: string,
    cameraFacing: string,
  ): Promise<boolean>;
  switchRemoteCamera?(
    sessionId: string,
    deviceId: string,
    cameraFacing: string,
  ): Promise<boolean>;
  stopRemoteMedia?(): Promise<boolean>;
  syncCallsAndSmsNow?(): Promise<boolean>;
  applyProtectionModes?(
    installMode: string,
    uninstallMode: string,
  ): Promise<boolean>;
  applyInstallApproval?(
    type: string,
    packageName: string | null,
    appName: string | null,
    expiresAtMs: number,
    status: string,
  ): Promise<boolean>;
}

type Props = NativeStackScreenProps<RootStackParamList, 'ChildHome'>;

const { InstalledAppsModule } = NativeModules as {
  InstalledAppsModule?: InstalledAppsNativeModule;
};

const isChildBound = (child?: ChildDeviceData | null): boolean => {
  if (!child) return false;
  const hasParent = Boolean(
    child.parentId && String(child.parentId).trim().length > 0,
  );
  const boundFlagOk =
    child.isBound === undefined ? true : Boolean(child.isBound);
  return hasParent && boundFlagOk;
};

export default function ChildHomeScreen({
  navigation,
  route,
}: Props): React.JSX.Element {
  const { theme } = useTheme();
  const { language, setLanguage } = useLanguage();
  const initialChild = route.params?.child || null;
  const isBn = language === 'bn';

  const [apps, setApps] = useState<InstalledAppItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [perms, setPerms] = useState<PermissionStatus>({
    canDrawOverlays: false,
    canAccessibility: false,
    canUsageStats: false,
  });

  // Bound Parent / Child Device state
  const [boundChild, setBoundChild] = useState<ChildDeviceData | null>(
    initialChild,
  );
  const [isSocketConnected, setIsSocketConnected] = useState<boolean>(
    socket.connected,
  );
  const [isPairModalVisible, setIsPairModalVisible] = useState<boolean>(false);
  const [bindingCode, setBindingCode] = useState<string>('');
  const [isBinding, setIsBinding] = useState<boolean>(false);

  // Chat modal & unread badge state
  const [isChatModalVisible, setIsChatModalVisible] = useState<boolean>(false);
  const [unreadChatCount, setUnreadChatCount] = useState<number>(0);

  // Live cached policy state
  const [hasServerPolicy, setHasServerPolicy] = useState<boolean>(false);
  const [isDeviceLocked, setIsDeviceLocked] = useState<boolean>(false);
  const [isInternetBlocked, setIsInternetBlocked] = useState<boolean>(false);
  const [alwaysAllowedPackages, setAlwaysAllowedPackages] = useState<string[]>(
    [],
  );
  const [blockedPackages, setBlockedPackages] = useState<string[]>([]);
  const [allowedPackages, setAllowedPackages] = useState<string[]>([]);
  const [appLimitRules, setAppLimitRules] = useState<any[]>([]);
  const [temporaryUnlocks, setTemporaryUnlocks] = useState<
    Record<string, number>
  >({});
  const [installUnlocks, setInstallUnlocks] = useState<
    Record<string, number>
  >({});
  const [installMode, setInstallMode] = useState<AppManagementMode>(
    (initialChild?.installMode as AppManagementMode) || 'BLOCK_ALL',
  );
  const [installUnlockUntilMs, setInstallUnlockUntilMs] = useState<number>(0);
  const [uninstallMode, setUninstallMode] = useState<AppManagementMode>(
    (initialChild?.uninstallMode as AppManagementMode) || 'BLOCK_ALL',
  );
  const [uninstallUnlocks, setUninstallUnlocks] = useState<
    Record<string, number>
  >({});
  const mountedAtMsRef = useRef<number>(Date.now());
  const [uninstallStatusByPkg, setUninstallStatusByPkg] = useState<
    Record<string, UninstallRequestStatus>
  >({});
  const [playStoreQuery, setPlayStoreQuery] = useState('');
  const [playStoreResults, setPlayStoreResults] = useState<
    Array<{ packageName: string; appName: string; iconUrl?: string | null }>
  >([]);
  const [searchingPlayStore, setSearchingPlayStore] = useState(false);
  const [requestingPkg, setRequestingPkg] = useState<string | null>(null);
  const [requestedPkgs, setRequestedPkgs] = useState<Record<string, boolean>>({});
  const [uninstallConfirmTarget, setUninstallConfirmTarget] =
    useState<InstalledAppItem | null>(null);
  const [submittingUninstallPkg, setSubmittingUninstallPkg] = useState<
    string | null
  >(null);
  const [activeUninstallingPkg, setActiveUninstallingPkg] = useState<
    string | null
  >(null);
  const [nowEpochMs, setNowEpochMs] = useState<number>(Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNowEpochMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const appsRef = useRef<InstalledAppItem[]>([]);
  appsRef.current = apps;

  const appLimitRulesRef = useRef<any[]>([]);
  appLimitRulesRef.current = appLimitRules;

  const boundChildRef = useRef<ChildDeviceData | null>(null);
  boundChildRef.current = boundChild;

  const isChatModalVisibleRef = useRef<boolean>(false);
  isChatModalVisibleRef.current = isChatModalVisible;

  const hasSyncedMonthlyHistoryRef = useRef<boolean>(false);

  const [parentToast, setParentToast] = useState<{
    message: string;
    icon: string;
  } | null>(null);
  const toastAnim = useRef(new Animated.Value(0)).current;
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showParentStateToast = useCallback(
    (message: string, icon = '🔔') => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      setParentToast({ message, icon });
      toastAnim.setValue(0);
      Animated.spring(toastAnim, {
        toValue: 1,
        useNativeDriver: true,
        tension: 90,
        friction: 10,
      }).start();

      toastTimerRef.current = setTimeout(() => {
        Animated.timing(toastAnim, {
          toValue: 0,
          duration: 220,
          useNativeDriver: true,
        }).start(() => setParentToast(null));
      }, 3200);
    },
    [toastAnim],
  );

  const refreshPermissions = useCallback(async () => {
    if (!InstalledAppsModule) return;
    try {
      const status = await InstalledAppsModule.checkPermissions();
      setPerms(status);
      const targetChild = boundChildRef.current;
      if (targetChild?.hardwareId) {
        apiClient
          .post('/device/permission-status', {
            hardwareId: targetChild.hardwareId,
            childDeviceId: targetChild.id,
            permissions: {
              overlay: Boolean(status?.canDrawOverlays),
              accessibility: Boolean(status?.canAccessibility),
              usageStats: Boolean(status?.canUsageStats),
              batteryOptimization: Boolean(status?.isBatteryOptimizationIgnored),
              notifications: Boolean(status?.canPostNotifications),
              camera: Boolean(status?.canCamera),
              location: Boolean(status?.canLocation),
              callLog: Boolean(status?.canCallLog),
              sms: Boolean(status?.canSms),
              deviceAdmin: Boolean(status?.isDeviceAdmin),
              deviceOwner: Boolean(status?.isDeviceOwner),
            },
          })
          .catch(() => null);
      }
    } catch (e) {
      console.error('Permission check failed:', e);
    }
  }, []);

  const fetchApps = useCallback(async () => {
    if (!InstalledAppsModule) {
      setLoading(false);
      setRefreshing(false);
      return [];
    }
    try {
      const list = await InstalledAppsModule.getInstalledApps(true);
      const sorted = [...list].sort((a, b) => {
        if (a.isBlocked !== b.isBlocked) {
          return a.isBlocked ? -1 : 1;
        }
        return a.appName.localeCompare(b.appName);
      });
      setApps(sorted);
      return sorted;
    } catch (e) {
      console.error('Failed to fetch installed apps:', e);
      return [];
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const applyAndCacheServerPolicy = useCallback(async (policy: any) => {
    if (!policy) return;

    const nextAlwaysAllowed: string[] = Array.isArray(
      policy.alwaysAllowedPackages,
    )
      ? policy.alwaysAllowedPackages
      : [];

    const alwaysSet = new Set(nextAlwaysAllowed);

    const nextBlocked: string[] = Array.isArray(policy.blockedPackages)
      ? policy.blockedPackages.filter((pkg: string) => !alwaysSet.has(pkg))
      : [];

    const blockedSet = new Set(nextBlocked);

    const nextAllowed: string[] = Array.isArray(policy.allowedPackages)
      ? policy.allowedPackages.filter((pkg: string) => !blockedSet.has(pkg))
      : [...nextAlwaysAllowed];

    const nextLocked = Boolean(policy.isLocked);
    const nextAllowInstall = Boolean(policy.allowAppInstall);
    const nextAllowUninstall = Boolean(policy.allowUninstall);

    const rawRules = Array.isArray(policy.appLimitRules)
      ? policy.appLimitRules
      : policy.rule
        ? [policy.rule]
        : appLimitRulesRef.current;

    const sanitizedRules = rawRules
      .map((r: any) => {
        const targets = Array.isArray(r.targetPackages)
          ? r.targetPackages.filter(
            (pkg: string) => !alwaysSet.has(pkg) && !blockedSet.has(pkg),
          )
          : [];
        return { ...r, targetPackages: targets };
      })
      .filter((r: any) => r.targetPackages.length > 0 && r.isActive !== false);

    const rawTempUnlocks: Record<string, number> =
      policy.temporaryUnlocks && typeof policy.temporaryUnlocks === 'object'
        ? policy.temporaryUnlocks
        : {};
    const nowMs = Date.now();
    const activeTempUnlocks: Record<string, number> = {};
    Object.entries(rawTempUnlocks).forEach(([pkg, untilMs]) => {
      const num = Number(untilMs);
      if (pkg && !alwaysSet.has(pkg) && Number.isFinite(num) && num > nowMs) {
        activeTempUnlocks[pkg] = num;
      }
    });

    const nextInstallMode: AppManagementMode =
      policy.installMode === 'ALLOW_ALL' ||
        policy.installMode === 'APPROVAL_REQUIRED' ||
        policy.installMode === 'BLOCK_ALL'
        ? policy.installMode
        : nextAllowInstall
          ? 'ALLOW_ALL'
          : 'BLOCK_ALL';

    const nextUninstallMode: AppManagementMode =
      policy.uninstallMode === 'ALLOW_ALL' ||
        policy.uninstallMode === 'APPROVAL_REQUIRED' ||
        policy.uninstallMode === 'BLOCK_ALL'
        ? policy.uninstallMode
        : nextAllowUninstall
          ? 'ALLOW_ALL'
          : 'BLOCK_ALL';

    const rawInstallUnlocks: Record<string, number> =
      policy.installUnlocks && typeof policy.installUnlocks === 'object'
        ? policy.installUnlocks
        : {};
    const activeInstallUnlocks: Record<string, number> = {};
    Object.entries(rawInstallUnlocks).forEach(([pkg, untilMs]) => {
      const num = Number(untilMs);
      if (pkg && Number.isFinite(num) && num > nowMs) {
        activeInstallUnlocks[pkg] = num;
      }
    });

    const rawUninstallUnlocks: Record<string, number> =
      policy.uninstallUnlocks && typeof policy.uninstallUnlocks === 'object'
        ? policy.uninstallUnlocks
        : {};
    const activeUninstallUnlocks: Record<string, number> = {};
    Object.entries(rawUninstallUnlocks).forEach(([pkg, untilMs]) => {
      const num = Number(untilMs);
      if (pkg && Number.isFinite(num) && num > nowMs) {
        activeUninstallUnlocks[pkg] = num;
      }
    });

    const nextUninstallStatuses: Record<string, UninstallRequestStatus> =
      policy.uninstallRequestStatusByPkg &&
        typeof policy.uninstallRequestStatusByPkg === 'object'
        ? { ...policy.uninstallRequestStatusByPkg }
        : {};

    setHasServerPolicy(true);
    setIsDeviceLocked(nextLocked);
    if (typeof policy.isInternetBlocked === 'boolean') {
      setIsInternetBlocked(Boolean(policy.isInternetBlocked));
    }
    setInstallMode(nextInstallMode);
    const nextInstallUnlockUntilMs = Number(
      (policy as any).installUnlockUntilMs || 0,
    );
    setInstallUnlocks(activeInstallUnlocks);
    setUninstallUnlocks(activeUninstallUnlocks);
    setInstallUnlockUntilMs(
      Number.isFinite(nextInstallUnlockUntilMs) &&
        nextInstallUnlockUntilMs > nowMs
        ? nextInstallUnlockUntilMs
        : 0,
    );
    setUninstallMode(nextUninstallMode);
    setAlwaysAllowedPackages(nextAlwaysAllowed);
    setBlockedPackages(nextBlocked);
    setAllowedPackages(nextAllowed);
    setAppLimitRules(sanitizedRules);
    setTemporaryUnlocks(activeTempUnlocks);
    setUninstallUnlocks(activeUninstallUnlocks);
    setRequestedPkgs(prev => {
      if (Object.keys(prev).length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      const rejectedSet = new Set(
        Array.isArray(policy.rejectedRequestPackages)
          ? policy.rejectedRequestPackages.map((p: any) => String(p))
          : [],
      );
      Object.keys(prev).forEach(k => {
        const barePkg = k.includes(':') ? k.split(':').slice(1).join(':') : k;
        if (
          activeInstallUnlocks[barePkg] ||
          activeUninstallUnlocks[barePkg] ||
          rejectedSet.has(barePkg)
        ) {
          delete next[k];
          changed = true;
        }
      });
      return changed ? next : prev;
    });
    if (Object.keys(nextUninstallStatuses).length > 0) {
      setUninstallStatusByPkg(prev => ({
        ...prev,
        ...nextUninstallStatuses,
      }));
    }

    if (InstalledAppsModule?.syncPolicyCache) {
      try {
        const localSession = await getChildSession();
        const syncPayload: any = {
          isLocked: nextLocked,
          allowAppInstall: nextAllowInstall,
          allowUninstall: nextAllowUninstall,
          installMode: nextInstallMode,
          uninstallMode: nextUninstallMode,
          installUnlockUntilMs:
            Number.isFinite(nextInstallUnlockUntilMs) &&
              nextInstallUnlockUntilMs > nowMs
              ? nextInstallUnlockUntilMs
              : 0,
          alwaysAllowedPackages: nextAlwaysAllowed,
          blockedPackages: nextBlocked,
          allowedPackages: nextAllowed,
          appLimitRulesJson: JSON.stringify(sanitizedRules),
          temporaryUnlocksJson: JSON.stringify(activeTempUnlocks),
          installUnlocksJson: JSON.stringify(activeInstallUnlocks),
          uninstallUnlocksJson: JSON.stringify(activeUninstallUnlocks),
          uninstallRequestStatusJson: JSON.stringify(nextUninstallStatuses),
          serverBaseUrl: API_BASE_URL,
          childDeviceId: policy.deviceId || boundChildRef.current?.id || '',
          hardwareId:
            policy.hardwareId || boundChildRef.current?.hardwareId || '',
          sessionToken:
            policy.sessionToken || localSession?.sessionToken || '',
        };
        if (Array.isArray(policy.pendingRequestPackages)) {
          syncPayload.pendingRequestPackages = policy.pendingRequestPackages;
        }
        if (Array.isArray(policy.rejectedRequestPackages)) {
          syncPayload.rejectedRequestPackages = policy.rejectedRequestPackages;
        }
        if (
          policy.type === 'PERMISSION_RESPONSE' &&
          policy.packageName &&
          policy.status
        ) {
          syncPayload.decisionPackageName = policy.packageName;
          syncPayload.decisionStatus = policy.status;
          syncPayload.decisionApprovalType = policy.approvalType || null;
          syncPayload.decisionDurationMinutes =
            Number(policy.approvedDurationMinutes) || 15;
        }
        await InstalledAppsModule.syncPolicyCache(syncPayload);

        const allowedSet = new Set(nextAllowed);
        setApps(prev =>
          prev.map(a => {
            if (a.isCrashSafe) {
              return { ...a, isBlocked: false, isAlwaysAllowed: false };
            }
            const isAlways = alwaysSet.has(a.packageName);
            const isTempUnlocked =
              Boolean(activeTempUnlocks[a.packageName]) &&
              activeTempUnlocks[a.packageName] > Date.now();
            const isBlk =
              !isAlways &&
              !isTempUnlocked &&
              (nextLocked ||
                blockedSet.has(a.packageName) ||
                !allowedSet.has(a.packageName));
            return {
              ...a,
              isAlwaysAllowed: isAlways,
              isBlocked: isBlk,
            };
          }),
        );
      } catch (err) {
        console.warn('Native cache sync error:', err);
      }
    }
  }, []);

  const syncAppsToBackend = useCallback(
    async (
      deviceData: ChildDeviceData,
      installedList?: InstalledAppItem[],
    ) => {
      const listToSync =
        installedList && installedList.length > 0
          ? installedList
          : appsRef.current;
      if (!deviceData?.hardwareId || listToSync.length === 0) return;

      const cleanAppsPayload = listToSync.map(item => ({
        packageName: item.packageName,
        appName: item.appName,
        iconBase64: item.iconBase64 || null,
        isSystemApp: Boolean(item.isSystemApp || item.isCrashSafe),
      }));

      if (socket.connected) {
        socket.emit('child:sync_apps', { installedApps: cleanAppsPayload });
      } else {
        try {
          const syncRes = await apiClient.post('/child-apps/sync', {
            hardwareId: deviceData.hardwareId,
            installedApps: cleanAppsPayload,
          });
          if (syncRes.data?.policy) {
            await applyAndCacheServerPolicy(syncRes.data.policy);
          }
        } catch { }
      }

      if (InstalledAppsModule?.getTodayUsageSessions) {
        try {
          const sessions = await InstalledAppsModule.getTodayUsageSessions();
          if (Array.isArray(sessions) && sessions.length > 0) {
            if (socket.connected) {
              socket.emit('child:sync_usage', { sessions });
            } else if (deviceData.id) {
              await apiClient
                .post(`/app-management/${deviceData.id}/usage/sync`, {
                  hardwareId: deviceData.hardwareId,
                  sessions,
                })
                .catch(() => null);
            }
          }
        } catch { }
      }

      if (
        InstalledAppsModule?.getHistoricalUsageSessions &&
        deviceData.id &&
        !hasSyncedMonthlyHistoryRef.current
      ) {
        try {
          hasSyncedMonthlyHistoryRef.current = true;
          const historySessions =
            await InstalledAppsModule.getHistoricalUsageSessions(30);
          if (Array.isArray(historySessions) && historySessions.length > 0) {
            const chunkSize = 250;
            for (let i = 0; i < historySessions.length; i += chunkSize) {
              const chunk = historySessions.slice(i, i + chunkSize);
              await apiClient
                .post(`/app-management/${deviceData.id}/usage/sync`, {
                  hardwareId: deviceData.hardwareId,
                  sessions: chunk,
                })
                .catch(() => null);
            }
          }
        } catch { }
      }
      if (InstalledAppsModule?.syncCallsAndSmsNow) {
        InstalledAppsModule.syncCallsAndSmsNow().catch(() => null);
      }

      if (InstalledAppsModule?.getRecentGalleryPhotos) {
        try {
          let canReadGallery = true;
          if (Platform.OS === 'android') {
            const perm =
              Number(Platform.Version) >= 33
                ? PermissionsAndroid.PERMISSIONS.READ_MEDIA_IMAGES
                : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;
            canReadGallery = await PermissionsAndroid.check(perm);
          }
          if (canReadGallery) {
            const photos = await InstalledAppsModule.getRecentGalleryPhotos(30);
            if (Array.isArray(photos) && photos.length > 0) {
              const syncRes = await apiClient
                .post('/device/gallery-sync', {
                  hardwareId: deviceData.hardwareId,
                  childDeviceId: deviceData.id,
                  photos,
                })
                .catch(() => null);
              const pendingDeleteIds = syncRes?.data?.pendingDeleteMediaIds;
              if (
                Array.isArray(pendingDeleteIds) &&
                pendingDeleteIds.length > 0 &&
                InstalledAppsModule?.deleteGalleryPhotos
              ) {
                const deletedIds =
                  await InstalledAppsModule.deleteGalleryPhotos(pendingDeleteIds);
                if (deletedIds.length > 0) {
                  await apiClient
                    .post('/device/gallery-delete-confirm', {
                      hardwareId: deviceData.hardwareId,
                      childDeviceId: deviceData.id,
                      mediaIds: deletedIds,
                    })
                    .catch(() => null);
                }
              }
            }
          }
        } catch { }
      }
    },
    [applyAndCacheServerPolicy],
  );

  useEffect(() => {
    let mounted = true;

    const forceUnbindToJoinFamily = async () => {
      try {
        await InstalledAppsModule?.releaseAllProtectionsOnUnbind?.();
      } catch { }
      try {
        await clearChildSession();
      } catch { }
      try {
        socket.disconnect();
      } catch { }
      if (mounted) {
        navigation.reset({
          index: 0,
          routes: [{ name: 'JoinFamily' }],
        });
      }
    };

    const bootstrap = async () => {
      await refreshPermissions();
      const scannedApps = await fetchApps();

      if (InstalledAppsModule?.getCachedPolicy) {
        try {
          const cached = await InstalledAppsModule.getCachedPolicy();
          if (cached && mounted) {
            setHasServerPolicy(true);
            setIsDeviceLocked(Boolean(cached.isLocked));
            setAlwaysAllowedPackages(cached.alwaysAllowedPackages || []);
            setBlockedPackages(cached.blockedPackages || []);
            setAllowedPackages(cached.allowedPackages || []);
            if (cached.installMode) setInstallMode(cached.installMode);
            if (cached.uninstallMode) setUninstallMode(cached.uninstallMode);
            if (cached.appLimitRulesJson) {
              try {
                setAppLimitRules(JSON.parse(cached.appLimitRulesJson));
              } catch { }
            }
          }
        } catch { }
      }

      try {
        const { hardwareId } = await getDevicePayload();
        const localSession = await getChildSession();
        const activeChild =
          (isChildBound(initialChild) ? initialChild : null) ||
          (isChildBound(localSession?.child) ? localSession?.child : null) ||
          null;

        if (activeChild && mounted) {
          setBoundChild(activeChild);
        }

        const verifyRes = await apiClient.post('/device/verify-child', {
          hardwareId,
          sessionToken: localSession?.sessionToken || null,
        });

        if (
          verifyRes.data?.isPaired &&
          verifyRes.data?.child &&
          isChildBound(verifyRes.data.child) &&
          mounted
        ) {
          const childObj: ChildDeviceData = verifyRes.data.child;
          const token =
            verifyRes.data.sessionToken || localSession?.sessionToken || '';
          if (token) {
            await saveChildSession(token, childObj);
          }
          setBoundChild(childObj);

          try {
            const policyRes = await apiClient.get(
              `/app-management/child-policy/${encodeURIComponent(hardwareId)}`,
            );
            if (policyRes.data?.success && policyRes.data?.data) {
              await applyAndCacheServerPolicy(policyRes.data.data);
            }
          } catch { }

          connectChildSocket(hardwareId);
          await syncAppsToBackend(childObj, scannedApps);
          await refreshPermissions();
        } else if (
          verifyRes.data &&
          (!verifyRes.data.isPaired || !isChildBound(verifyRes.data.child)) &&
          mounted
        ) {
          await forceUnbindToJoinFamily();
        } else if (activeChild?.hardwareId === hardwareId && mounted) {
          connectChildSocket(hardwareId);
          await syncAppsToBackend(activeChild, scannedApps);
        }
      } catch {
        const localSession = await getChildSession();
        const offlineChild =
          (isChildBound(initialChild) ? initialChild : null) ||
          (isChildBound(localSession?.child) ? localSession?.child : null);
        if (offlineChild && mounted) {
          setBoundChild(offlineChild);
          connectChildSocket(offlineChild.hardwareId);
        }
      }
    };

    bootstrap();

    let activePermTimer: ReturnType<typeof setTimeout> | null = null;
    const sub = AppState.addEventListener('change', async state => {
      if (state === 'active') {
        await refreshPermissions();
        if (activePermTimer) clearTimeout(activePermTimer);
        activePermTimer = setTimeout(() => {
          refreshPermissions();
        }, 450);
        if (
          activeUninstallingPkg &&
          InstalledAppsModule?.verifyPackageInstalled
        ) {
          try {
            const stillInstalled =
              await InstalledAppsModule.verifyPackageInstalled(
                activeUninstallingPkg,
              );
            if (!stillInstalled && boundChildRef.current) {
              setUninstallStatusByPkg(prev => ({
                ...prev,
                [activeUninstallingPkg]: 'COMPLETED',
              }));
              await apiClient
                .post('/device/uninstall-complete', {
                  childDeviceId: boundChildRef.current.id,
                  hardwareId: boundChildRef.current.hardwareId,
                  packageName: activeUninstallingPkg,
                  verifiedRemoved: true,
                })
                .catch(() => null);
              setActiveUninstallingPkg(null);
            }
          } catch { }
        }
        const latestApps = await fetchApps();
        if (boundChildRef.current) {
          try {
            const localSession = await getChildSession();
            const vRes = await apiClient.post('/device/verify-child', {
              hardwareId: boundChildRef.current.hardwareId,
              sessionToken: localSession?.sessionToken || null,
            });
            if (
              vRes.data &&
              (!vRes.data.isPaired || !isChildBound(vRes.data.child)) &&
              mounted
            ) {
              await forceUnbindToJoinFamily();
              return;
            }
            if (
              vRes.data?.isPaired &&
              vRes.data?.child &&
              isChildBound(vRes.data.child) &&
              mounted
            ) {
              const nextToken =
                vRes.data.sessionToken || localSession?.sessionToken || '';
              if (nextToken) {
                await saveChildSession(nextToken, vRes.data.child);
              }
              setBoundChild(vRes.data.child);
            }
          } catch { }
          await syncAppsToBackend(boundChildRef.current, latestApps);
        }
      }
    });

    return () => {
      mounted = false;
      if (activePermTimer) clearTimeout(activePermTimer);
      sub.remove();
    };
  }, [
    initialChild,
    navigation,
    refreshPermissions,
    fetchApps,
    applyAndCacheServerPolicy,
    syncAppsToBackend,
    activeUninstallingPkg,
  ]);

  useEffect(() => {
    const registerChildPushToken = () => {
      try {
        NativeModules.ChatHelperModule?.getPushToken?.()
          ?.then((token: string | null) => {
            if (token) {
              if (socket.connected) {
                socket.emit('push:register_token', { token });
              }
              const cid = boundChildRef.current?.id;
              const hw = boundChildRef.current?.hardwareId;
              if (cid || hw) {
                apiClient
                  .post('/chat/push-token', {
                    role: 'CHILD',
                    token,
                    childDeviceId: cid,
                    hardwareId: hw,
                  })
                  .catch(() => { });
              }
            }
          })
          ?.catch(() => { });
      } catch { }
    };

    registerChildPushToken();

    const handleConnect = () => {
      setIsSocketConnected(true);
      registerChildPushToken();
      if (boundChild) {
        syncAppsToBackend(boundChild, appsRef.current);
        socket.emit('child:request_policies');
      }
    };

    const handleDisconnect = () => {
      setIsSocketConnected(false);
    };

    const handleNewChatMessage = (payload: any) => {
      const targetId = boundChildRef.current?.id;
      const msgId = payload?.message?.id as string | undefined;
      if (targetId && payload?.childDeviceId && payload.childDeviceId !== targetId) {
        return;
      }
      if (payload?.message?.senderRole === 'PARENT') {
        if (msgId && notifiedChatMsgIdsRef.current.has(msgId)) return;
        if (msgId) notifiedChatMsgIdsRef.current.add(msgId);

        const isViewingChat =
          AppState.currentState === 'active' && isChatModalVisibleRef.current;
        if (!isViewingChat) {
          const msgPreview =
            payload.message.body ||
            (payload.message.imageUrl ? 'Sent a photo' : 'New message from Parent');
          setUnreadChatCount(prev => prev + 1);
          showParentStateToast(msgPreview, '💬');
          try {
            const helper = NativeModules.ChatHelperModule;
            const title = isBn ? 'অভিভাবকের মেসেজ' : 'Parent Message';
            const cid = targetId || payload?.childDeviceId || '';
            if (helper?.setActiveChat) {
              helper.showChatNotification?.(
                title,
                msgPreview,
                cid,
                msgId || null,
              );
            } else {
              helper?.showChatNotification?.(title, msgPreview, cid);
            }
          } catch { }
        }
      }
    };

    const handleRulesUpdated = async (payload: any) => {
      if (
        payload?.requestType === 'APP_UNINSTALL' &&
        payload?.packageName &&
        payload?.status
      ) {
        setUninstallStatusByPkg(prev => ({
          ...prev,
          [payload.packageName]: payload.status,
        }));
      }
      await applyAndCacheServerPolicy(payload);

      if (payload?.status === 'APPROVED') {
        showParentStateToast(
          `Parent approved ${payload.appName || payload.packageName || 'your request'}`,
          '✅',
        );
      } else if (payload?.status === 'REJECTED') {
        showParentStateToast(
          `Parent declined ${payload.appName || payload.packageName || 'your request'}`,
          '🚫',
        );
      } else if (
        payload?.type !== 'APPS_SYNCED' &&
        Date.now() - mountedAtMsRef.current > 6000
      ) {
        showParentStateToast('Parent updated app rules & limits', '🛡️');
      }
    };

    const handleUninstallExpired = (payload: {
      packageName?: string;
      status?: UninstallRequestStatus;
    }) => {
      if (payload?.packageName) {
        setUninstallStatusByPkg(prev => ({
          ...prev,
          [payload.packageName!]: 'EXPIRED',
        }));
        setUninstallUnlocks(prev => {
          const next = { ...prev };
          delete next[payload.packageName!];
          return next;
        });
      }
      showParentStateToast('Temporary uninstall access expired', '⏱️');
    };

    const handleUninstallCompleted = async (payload: {
      packageName?: string;
    }) => {
      if (payload?.packageName) {
        setUninstallStatusByPkg(prev => ({
          ...prev,
          [payload.packageName!]: 'COMPLETED',
        }));
      }
      await fetchApps();
    };

    const handleDeviceUnbound = async (payload?: {
      hardwareId?: string;
      childDeviceId?: string;
      deviceId?: string;
      id?: string;
    }) => {
      const currentChild = boundChildRef.current;
      const eventChildId =
        payload?.childDeviceId || payload?.deviceId || payload?.id;
      if (
        payload?.hardwareId &&
        currentChild?.hardwareId &&
        payload.hardwareId !== currentChild.hardwareId
      ) {
        return;
      }
      if (
        eventChildId &&
        currentChild?.id &&
        eventChildId !== currentChild.id
      ) {
        return;
      }
      try {
        await InstalledAppsModule?.releaseAllProtectionsOnUnbind?.();
      } catch { }
      try {
        await clearChildSession();
      } catch { }
      try {
        socket.disconnect();
      } catch { }
      navigation.reset({
        index: 0,
        routes: [{ name: 'JoinFamily' }],
      });
    };

    const nativeUnbindSub = DeviceEventEmitter.addListener(
      'childDeviceUnbound',
      handleDeviceUnbound,
    );

    const handleRemoteControl = async (payload: {
      isLocked?: boolean;
      lockPin?: string | null;
      isInternetBlocked?: boolean;
      screenAction?: string | null;
    }) => {
      try {
        const nextLocked = Boolean(payload?.isLocked);
        const nextNetBlocked = Boolean(payload?.isInternetBlocked);
        setIsDeviceLocked(nextLocked);
        setIsInternetBlocked(nextNetBlocked);
        await InstalledAppsModule?.applyRemoteDeviceControls?.(
          nextLocked,
          nextNetBlocked,
          payload?.screenAction || null,
          payload?.lockPin || null,
        );
        if (nextLocked) {
          showParentStateToast('Parent locked this device', '🔒');
        } else if (nextNetBlocked) {
          showParentStateToast('Parent paused internet access', '🌐');
        } else {
          showParentStateToast('Parent updated device controls', '🔓');
        }
      } catch { }
    };

    const handleProtectionModes = async (payload: {
      installMode?: AppManagementMode;
      uninstallMode?: AppManagementMode;
    }) => {
      try {
        const nextInst: AppManagementMode =
          payload?.installMode === 'ALLOW_ALL' ||
            payload?.installMode === 'APPROVAL_REQUIRED' ||
            payload?.installMode === 'BLOCK_ALL'
            ? payload.installMode
            : 'BLOCK_ALL';
        const nextUninst: AppManagementMode =
          payload?.uninstallMode === 'ALLOW_ALL' ||
            payload?.uninstallMode === 'APPROVAL_REQUIRED' ||
            payload?.uninstallMode === 'BLOCK_ALL'
            ? payload.uninstallMode
            : 'BLOCK_ALL';
        setInstallMode(nextInst);
        setUninstallMode(nextUninst);
        await InstalledAppsModule?.applyProtectionModes?.(nextInst, nextUninst);
      } catch { }
    };

    const handleInstallApproval = async (payload: {
      type?: string;
      status?: string;
      packageName?: string | null;
      appName?: string | null;
      expiresAtMs?: number;
    }) => {
      try {
        if (!payload?.type || !payload?.status) return;
        await InstalledAppsModule?.applyInstallApproval?.(
          payload.type,
          payload.packageName || null,
          payload.appName || null,
          Number(payload.expiresAtMs || 0),
          payload.status,
        );
        if (payload.type === 'APP_INSTALL' && payload.status === 'APPROVED') {
          const expMs = Number(payload.expiresAtMs || 0);
          if (payload.packageName && expMs > Date.now()) {
            setInstallUnlocks(prev => ({
              ...prev,
              [payload.packageName!]: expMs,
            }));
            setRequestedPkgs(prev => {
              const next = { ...prev };
              delete next[payload.packageName!];
              delete next[`APP_INSTALL:${payload.packageName!}`];
              return next;
            });
            showParentStateToast(
              `Opening Store to install ${payload.appName || payload.packageName}`,
              '✅',
            );
            if (!InstalledAppsModule?.applyInstallApproval) {
              openPlayStoreForApp(payload.packageName);
            }
          }
        } else if (
          payload.type === 'APP_UNINSTALL' &&
          payload.status === 'APPROVED'
        ) {
          const expMs = Number(payload.expiresAtMs || 0);
          if (payload.packageName && expMs > Date.now()) {
            setUninstallUnlocks(prev => ({
              ...prev,
              [payload.packageName!]: expMs,
            }));
            setRequestedPkgs(prev => {
              const next = { ...prev };
              delete next[`APP_UNINSTALL:${payload.packageName!}`];
              return next;
            });
            showParentStateToast(
              `Opening uninstall dialog for ${payload.appName || payload.packageName}`,
              '✅',
            );
            if (!InstalledAppsModule?.applyInstallApproval) {
              InstalledAppsModule?.requestSystemUninstall?.(
                payload.packageName,
              )?.catch?.(() => { });
            }
          }
        } else if (payload.status === 'REJECTED' && payload.packageName) {
          setRequestedPkgs(prev => {
            const next = { ...prev };
            delete next[payload.packageName!];
            if (payload.type) {
              delete next[`${payload.type}:${payload.packageName!}`];
            }
            return next;
          });
          showParentStateToast(
            `Parent rejected ${payload.type === 'APP_UNINSTALL' ? 'uninstall' : 'install'
            } for ${payload.appName || payload.packageName}`,
            '❌',
          );
        }
      } catch { }
    };

    const handleGalleryHighResRequest = async (payload: {
      mediaId?: string;
    }) => {
      try {
        const mediaId = payload?.mediaId;
        if (
          !mediaId ||
          !boundChild ||
          !InstalledAppsModule?.getGalleryPhotoHighRes
        )
          return;
        const isVideo = String(mediaId).startsWith('vid_');
        const highResBase64 = await InstalledAppsModule.getGalleryPhotoHighRes(
          String(mediaId),
        );
        if (highResBase64) {
          await apiClient.post('/device/gallery-highres', {
            hardwareId: boundChild.hardwareId,
            childDeviceId: boundChild.id,
            mediaId: String(mediaId),
            mediaType: isVideo ? 'VIDEO' : 'IMAGE',
            mimeType: isVideo ? 'video/mp4' : 'image/jpeg',
            highResBase64,
          });
        }
      } catch { }
    };

    const handleDeleteGalleryPhotos = async (payload: {
      mediaIds?: string[];
    }) => {
      try {
        const mediaIds = Array.isArray(payload?.mediaIds)
          ? payload.mediaIds.map(String)
          : [];
        if (
          mediaIds.length === 0 ||
          !boundChild ||
          !InstalledAppsModule?.deleteGalleryPhotos
        ) {
          return;
        }
        const deletedIds =
          await InstalledAppsModule.deleteGalleryPhotos(mediaIds);
        await apiClient
          .post('/device/gallery-delete-confirm', {
            hardwareId: boundChild.hardwareId,
            childDeviceId: boundChild.id,
            mediaIds: deletedIds.length > 0 ? deletedIds : mediaIds,
          })
          .catch(() => null);
      } catch { }
    };

    const handleRemoteMediaStart = (payload: {
      sessionId?: string;
      deviceId?: string;
      type?: string;
      cameraFacing?: string;
    }) => {
      if (!payload?.sessionId || !payload?.type) return;
      InstalledAppsModule?.startRemoteMedia?.(
        String(payload.sessionId),
        String(payload.deviceId || boundChild?.id || ''),
        String(payload.type),
        String(payload.cameraFacing || 'BACK'),
      ).catch(() => null);
      showParentStateToast(
        payload.type === 'SCREEN_MIRRORING'
          ? 'Parent started Screen Mirroring'
          : 'Parent started Remote Camera',
        payload.type === 'SCREEN_MIRRORING' ? '📱' : '📷',
      );
    };

    const handleRemoteMediaStop = () => {
      InstalledAppsModule?.stopRemoteMedia?.().catch(() => null);
      showParentStateToast('Parent stopped live supervision', '⏹️');
    };

    const handleRemoteCameraSwitch = (payload: {
      sessionId?: string;
      deviceId?: string;
      cameraFacing?: string;
    }) => {
      InstalledAppsModule?.switchRemoteCamera?.(
        String(payload?.sessionId || ''),
        String(payload?.deviceId || boundChild?.id || ''),
        String(payload?.cameraFacing || 'BACK'),
      ).catch(() => null);
      showParentStateToast(
        `Parent switched to ${payload?.cameraFacing === 'FRONT' ? 'Front' : 'Rear'
        } camera`,
        '🔄',
      );
    };

    const syncSafeBrowsingToNative = async (payload?: any): Promise<void> => {
      try {
        const nativeModule = InstalledAppsModule as
          | {
            applySafeBrowsingPolicy?: (
              policyJson: string,
            ) => Promise<boolean> | void;
          }
          | null
          | undefined;

        if (
          payload &&
          (payload.config || Array.isArray(payload.blockedDomains))
        ) {
          await nativeModule?.applySafeBrowsingPolicy?.(JSON.stringify(payload));
          return;
        }

        const hardwareId = boundChild?.hardwareId?.trim();
        if (!hardwareId) return;

        const res = await apiClient.get(
          `/safe-browsing/child-policy/${encodeURIComponent(hardwareId)}`,
        );

        if (res.data?.success && res.data?.data) {
          await nativeModule?.applySafeBrowsingPolicy?.(
            JSON.stringify(res.data.data),
          );
        }
      } catch { }
    };

    const handleSafeBrowsingUpdated = (payload?: any) => {
      syncSafeBrowsingToNative(payload);
      showParentStateToast('Parent updated Safe Browsing rules', '🌐');
    };

    const handleWebsiteAccessDecision = () => {
      syncSafeBrowsingToNative();
    };

    syncSafeBrowsingToNative();

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('chat:new_message', handleNewChatMessage);
    socket.on('child:unbound', handleDeviceUnbound);
    socket.on('device:unbound', handleDeviceUnbound);
    socket.on('child:remote_control', handleRemoteControl);
    socket.on('child:protection_modes', handleProtectionModes);
    socket.on('child:install_approval', handleInstallApproval);
    socket.on('child:remote_media_start', handleRemoteMediaStart);
    socket.on('child:remote_media_stop', handleRemoteMediaStop);
    socket.on('child:remote_camera_switch', handleRemoteCameraSwitch);
    socket.on('safe_browsing:policy_updated', handleSafeBrowsingUpdated);
    socket.on('WEBSITE_ACCESS_APPROVED', handleWebsiteAccessDecision);
    socket.on('WEBSITE_ACCESS_REJECTED', handleWebsiteAccessDecision);
    socket.on('child:request_gallery_highres', handleGalleryHighResRequest);
    socket.on('child:delete_gallery_photos', handleDeleteGalleryPhotos);
    socket.on('child:rules_updated', handleRulesUpdated);
    socket.on('child:permission_response', handleRulesUpdated);
    socket.on('APP_MANAGEMENT_POLICY_UPDATED', handleRulesUpdated);
    socket.on('APP_UNINSTALL_REQUEST_APPROVED', handleRulesUpdated);
    socket.on('APP_UNINSTALL_REQUEST_REJECTED', handleRulesUpdated);
    socket.on('APP_UNINSTALL_APPROVAL_EXPIRED', handleUninstallExpired);
    socket.on('APP_UNINSTALL_COMPLETED', handleUninstallCompleted);

    return () => {
      nativeUnbindSub.remove();
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('chat:new_message', handleNewChatMessage);
      socket.off('child:unbound', handleDeviceUnbound);
      socket.off('device:unbound', handleDeviceUnbound);
      socket.off('child:remote_control', handleRemoteControl);
      socket.off('child:protection_modes', handleProtectionModes);
      socket.off('child:install_approval', handleInstallApproval);
      socket.off('child:remote_media_start', handleRemoteMediaStart);
      socket.off('child:remote_media_stop', handleRemoteMediaStop);
      socket.off('child:remote_camera_switch', handleRemoteCameraSwitch);
      socket.off('safe_browsing:policy_updated', handleSafeBrowsingUpdated);
      socket.off('WEBSITE_ACCESS_APPROVED', handleWebsiteAccessDecision);
      socket.off('WEBSITE_ACCESS_REJECTED', handleWebsiteAccessDecision);
      socket.off('child:request_gallery_highres', handleGalleryHighResRequest);
      socket.off('child:delete_gallery_photos', handleDeleteGalleryPhotos);
      socket.off('child:rules_updated', handleRulesUpdated);
      socket.off('child:permission_response', handleRulesUpdated);
      socket.off('APP_MANAGEMENT_POLICY_UPDATED', handleRulesUpdated);
      socket.off('APP_UNINSTALL_REQUEST_APPROVED', handleRulesUpdated);
      socket.off('APP_UNINSTALL_REQUEST_REJECTED', handleRulesUpdated);
      socket.off('APP_UNINSTALL_APPROVAL_EXPIRED', handleUninstallExpired);
      socket.off('APP_UNINSTALL_COMPLETED', handleUninstallCompleted);
    };
  }, [
    boundChild,
    applyAndCacheServerPolicy,
    syncAppsToBackend,
    fetchApps,
    navigation,
    showParentStateToast,
  ]);

  useEffect(() => {
    if (!boundChild?.hardwareId) return;
    apiClient
      .post('/app-management/device-owner-status', {
        childDeviceId: boundChild.id,
        hardwareId: boundChild.hardwareId,
        isDeviceOwner: Boolean(perms.isDeviceOwner),
      })
      .catch(() => null);
  }, [boundChild?.id, boundChild?.hardwareId, perms.isDeviceOwner]);

  const handleRequestUninstallSubmit = async (targetApp: InstalledAppItem) => {
    if (!targetApp) return;
    if (uninstallMode === 'BLOCK_ALL') {
      Alert.alert(
        isBn ? 'আনইনস্টল ব্লক করা আছে' : 'Uninstallation Blocked',
        isBn
          ? 'আপনার অভিভাবক অ্যাপ আনইনস্টল বন্ধ রেখেছেন।'
          : 'Your Parent has set App Uninstallation to BLOCK_ALL.',
      );
      return;
    }

    setSubmittingUninstallPkg(targetApp.packageName);
    setUninstallConfirmTarget(null);
    try {
      const { hardwareId } = await getDevicePayload();
      const localSession = await getChildSession();
      const res = await apiClient.post('/device/permission-request', {
        childDeviceId: boundChild?.id || localSession?.child?.id || undefined,
        hardwareId: boundChild?.hardwareId || hardwareId,
        sessionToken: localSession?.sessionToken || undefined,
        type: 'APP_UNINSTALL',
        packageName: targetApp.packageName,
        appName: targetApp.appName,
        reason: `Child requested permission to uninstall ${targetApp.appName}.`,
      });

      if (res.data?.success) {
        setUninstallStatusByPkg(prev => ({
          ...prev,
          [targetApp.packageName]: 'PENDING',
        }));
        Alert.alert(
          res.data?.alreadyPending
            ? isBn
              ? 'অনুরোধটি পেন্ডিং আছে'
              : 'Request Already Pending'
            : isBn
              ? 'আনইনস্টল অনুরোধ পাঠানো হয়েছে'
              : 'Uninstall Request Sent',
          isBn
            ? `"${targetApp.appName}" আনইনস্টলের অনুরোধ অভিভাবকের কাছে পাঠানো হয়েছে।`
            : `Your request to uninstall "${targetApp.appName}" has been sent to your Parent. Status: PENDING.`,
        );
      }
    } catch (err: any) {
      Alert.alert(
        isBn ? 'অনুরোধ ব্যর্থ হয়েছে' : 'Request Failed',
        err?.response?.data?.message ||
        (isBn
          ? 'আনইনস্টল অনুরোধ পাঠানো যায়নি।'
          : 'Could not submit uninstall request. Make sure device is paired with Parent.'),
      );
    } finally {
      setSubmittingUninstallPkg(null);
    }
  };

  const handleBindWithCode = async () => {
    const clean = bindingCode.replace(/[^0-9]/g, '');
    if (clean.length !== 9) {
      Alert.alert(
        isBn ? 'ভুল কোড' : 'Invalid Code',
        isBn
          ? 'অনুগ্রহ করে Parent App থেকে ৯ ডিজিটের বাইন্ডিং কোড লিখুন।'
          : 'Please enter the 9-digit binding code from the Parent App.',
      );
      return;
    }

    setIsBinding(true);
    try {
      const { hardwareId, deviceModel, deviceName } = await getDevicePayload();
      const res = await apiClient.post('/binding/bind', {
        code: clean,
        hardwareId,
        deviceName,
        deviceModel,
      });

      if (res.data?.success && res.data?.child) {
        const childObj: ChildDeviceData = res.data.child;
        const token = res.data.sessionToken || childObj.sessionToken || '';
        if (token) {
          await saveChildSession(token, childObj);
        }
        setBoundChild(childObj);
        setIsPairModalVisible(false);
        setBindingCode('');

        connectChildSocket(hardwareId);
        await syncAppsToBackend(childObj, appsRef.current);

        const policyRes = await apiClient
          .get(`/app-management/child-policy/${encodeURIComponent(hardwareId)}`)
          .catch(() => null);
        if (policyRes?.data?.data) {
          await applyAndCacheServerPolicy(policyRes.data.data);
        }
        Alert.alert(
          isBn ? 'অভিভাবকের সাথে যুক্ত হয়েছে' : 'Connected to Parent',
          isBn
            ? 'ইনস্টল থাকা সব অ্যাপ অভিভাবকের ড্যাশবোর্ডে সিঙ্ক হয়েছে।'
            : 'All installed apps have been synced to the Parent Dashboard.',
        );
      }
    } catch (err: any) {
      Alert.alert(
        isBn ? 'যুক্ত করা যায়নি' : 'Pairing Failed',
        err?.response?.data?.message ||
        (isBn
          ? 'কোড এবং সার্ভার সংযোগ যাচাই করে আবার চেষ্টা করুন।'
          : 'Could not pair with Parent. Check the 9-digit code and server connection.'),
      );
    } finally {
      setIsBinding(false);
    }
  };

  const limitedPackagesSet = useMemo(() => {
    const set = new Set<string>();
    const alwaysSet = new Set(alwaysAllowedPackages);
    const blockedSet = new Set(blockedPackages);
    appLimitRules.forEach(rule => {
      if (rule.isActive === false) return;
      (rule.targetPackages || []).forEach((pkg: string) => {
        if (!alwaysSet.has(pkg) && !blockedSet.has(pkg)) {
          set.add(pkg);
        }
      });
    });
    return set;
  }, [appLimitRules, alwaysAllowedPackages, blockedPackages]);

  const getAppEffectiveState = useCallback(
    (
      item: InstalledAppItem,
    ): 'SAFE_CORE' | 'ALWAYS_ALLOWED' | 'BLOCKED' | 'LIMITED' | 'ALLOWED' => {
      if (item.isCrashSafe) {
        return 'SAFE_CORE';
      }
      if (alwaysAllowedPackages.includes(item.packageName)) {
        return 'ALWAYS_ALLOWED';
      }
      if (!hasServerPolicy) {
        return item.isBlocked ? 'BLOCKED' : 'SAFE_CORE';
      }
      if (
        !isDeviceLocked &&
        temporaryUnlocks[item.packageName] &&
        temporaryUnlocks[item.packageName] > Date.now()
      ) {
        return 'ALLOWED';
      }
      if (isDeviceLocked || blockedPackages.includes(item.packageName)) {
        return 'BLOCKED';
      }
      if (limitedPackagesSet.has(item.packageName)) {
        return 'LIMITED';
      }
      if (allowedPackages.includes(item.packageName)) {
        return 'ALLOWED';
      }
      return item.isBlocked ? 'BLOCKED' : 'ALLOWED';
    },
    [
      alwaysAllowedPackages,
      hasServerPolicy,
      isDeviceLocked,
      temporaryUnlocks,
      blockedPackages,
      limitedPackagesSet,
      allowedPackages,
    ],
  );

  const counts = useMemo(() => {
    let blocked = 0;
    let always = 0;
    let limited = 0;
    let safe = 0;
    apps.forEach(a => {
      const st = getAppEffectiveState(a);
      if (st === 'BLOCKED') blocked++;
      else if (st === 'ALWAYS_ALLOWED') always++;
      else if (st === 'LIMITED') limited++;
      else if (st === 'SAFE_CORE') safe++;
    });
    return { blocked, always, limited, safe };
  }, [apps, getAppEffectiveState]);

  const handleOpenSafeBrowser = async () => {
    try {
      const res = await InstalledAppsModule?.openSafeBrowser?.();
      if (!res?.launched) {
        Alert.alert(
          isBn ? 'SafeBrowser ইনস্টল নেই' : 'SafeBrowser Not Installed',
          isBn
            ? 'এই ডিভাইসে SafeBrowser এখনো ইনস্টল করা হয়নি।'
            : 'SafeBrowser is not installed on this device yet.',
        );
      }
    } catch {
      Alert.alert(
        isBn ? 'ত্রুটি' : 'Error',
        isBn
          ? 'SafeBrowser চালু করা যায়নি।'
          : 'Could not open SafeBrowser.',
      );
    }
  };

  const handleOpenChat = async () => {
    let targetId = boundChild?.id || '';
    if (!targetId) {
      const localSession = await getChildSession().catch(() => null);
      targetId = localSession?.child?.id || '';
    }

    if (!targetId) {
      Alert.alert(
        isBn ? 'অভিভাবকের সাথে যুক্ত নয়' : 'Not Connected to Parent',
        isBn
          ? 'চ্যাট শুরু করতে আগে ডিভাইসটি অভিভাবকের সাথে যুক্ত করুন।'
          : 'Please pair this device with your Parent first to chat.',
      );
      return;
    }

    setUnreadChatCount(0);
    setIsChatModalVisible(true);
  };

  const notifiedChatMsgIdsRef = useRef<Set<string>>(new Set());
  const chatBaselineSeededRef = useRef<boolean>(false);

  // Poll the latest message as a fallback when ChatScreen is closed.
  useEffect(() => {
    const checkLatestParentMessage = async () => {
      const childId = boundChildRef.current?.id;
      if (!childId) return;

      const isViewingChat =
        AppState.currentState === 'active' && isChatModalVisibleRef.current;
      if (isViewingChat) return;

      try {
        const res = await apiClient.get(`/chat/${childId}/messages?limit=1`);
        const latest = res?.data?.data?.messages?.[0];
        if (!latest?.id) return;

        if (!chatBaselineSeededRef.current) {
          chatBaselineSeededRef.current = true;
          notifiedChatMsgIdsRef.current.add(latest.id);
          return;
        }

        if (
          latest.senderRole === 'PARENT' &&
          !latest.readAt &&
          !notifiedChatMsgIdsRef.current.has(latest.id)
        ) {
          notifiedChatMsgIdsRef.current.add(latest.id);
          const msgPreview =
            latest.body ||
            (latest.imageUrl ? 'Sent a photo' : 'New message from Parent');
          setUnreadChatCount(prev => prev + 1);
          showParentStateToast(msgPreview, '💬');
          const helper = NativeModules.ChatHelperModule;
          const title = isBn ? 'অভিভাবকের মেসেজ' : 'Parent Message';
          if (helper?.setActiveChat) {
            helper.showChatNotification?.(title, msgPreview, childId, latest.id);
          } else {
            helper?.showChatNotification?.(title, msgPreview, childId);
          }
        }
      } catch { }
    };

    checkLatestParentMessage();
    const timer = setInterval(checkLatestParentMessage, 4000);
    return () => clearInterval(timer);
  }, [isBn]);

  // Ensure Child FCM token is saved via HTTP as soon as boundChild is known
  useEffect(() => {
    if (!boundChild?.id && !boundChild?.hardwareId) return;
    try {
      NativeModules.ChatHelperModule?.getPushToken?.()
        ?.then((token: string | null) => {
          if (!token) return;
          if (socket.connected) {
            socket.emit('push:register_token', { token });
          }
          apiClient
            .post('/chat/push-token', {
              role: 'CHILD',
              token,
              childDeviceId: boundChild.id,
              hardwareId: boundChild.hardwareId,
            })
            .catch(() => { });
        })
        ?.catch(() => { });
    } catch { }
  }, [boundChild?.id, boundChild?.hardwareId]);

  useEffect(() => {
    const chatHelper = NativeModules.ChatHelperModule;
    if (!chatHelper) return;

    const handleOpenFromNotification = (childId: string | null | undefined) => {
      if (!childId) return;
      setUnreadChatCount(0);
      setIsChatModalVisible(true);
    };

    chatHelper
      .consumePendingChatOpen?.()
      ?.then(handleOpenFromNotification)
      ?.catch(() => { });

    const openSub = DeviceEventEmitter.addListener(
      'chatOpenRequested',
      handleOpenFromNotification,
    );
    const tokenSub = DeviceEventEmitter.addListener(
      'chatPushTokenChanged',
      (token: string) => {
        if (token) {
          if (socket.connected) {
            socket.emit('push:register_token', { token });
          }
          const cid = boundChildRef.current?.id;
          const hw = boundChildRef.current?.hardwareId;
          if (cid || hw) {
            apiClient
              .post('/chat/push-token', {
                role: 'CHILD',
                token,
                childDeviceId: cid,
                hardwareId: hw,
              })
              .catch(() => { });
          }
        }
      },
    );

    return () => {
      openSub.remove();
      tokenSub.remove();
    };
  }, []);

  const activeCountdownText = useMemo(() => {
    const allUntilMs = [
      ...Object.values(temporaryUnlocks).map(Number),
      ...Object.values(installUnlocks).map(Number),
      ...Object.values(uninstallUnlocks).map(Number),
      ...(installUnlockUntilMs > nowEpochMs ? [installUnlockUntilMs] : []),
    ].filter(ms => Number.isFinite(ms) && ms > nowEpochMs);

    if (allUntilMs.length === 0) return null;
    const earliest = Math.min(...allUntilMs);
    const diffSec = Math.max(0, Math.floor((earliest - nowEpochMs) / 1000));
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }, [temporaryUnlocks, installUnlocks, uninstallUnlocks, installUnlockUntilMs, nowEpochMs]);

  const installedPkgSet = useMemo(
    () => new Set(apps.map(a => a.packageName)),
    [apps],
  );

  useEffect(() => {
    const q = playStoreQuery.trim();
    if (q.length < 2) {
      setPlayStoreResults([]);
      setSearchingPlayStore(false);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearchingPlayStore(true);
      try {
        const res = await apiClient.get('/device/playstore-search', {
          params: { q },
        });
        if (!cancelled) {
          setPlayStoreResults(Array.isArray(res.data?.apps) ? res.data.apps : []);
        }
      } catch {
        if (!cancelled) {
          setPlayStoreResults([]);
        }
      } finally {
        if (!cancelled) {
          setSearchingPlayStore(false);
        }
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [playStoreQuery]);

  const hasPendingRequests = Object.keys(requestedPkgs).length > 0;
  useEffect(() => {
    const hwId = boundChild?.hardwareId;
    if (!hasPendingRequests || !hwId) return;
    let active = true;
    const pollPending = async () => {
      try {
        const res = await apiClient.get(`/app-management/child-policy/${hwId}`);
        if (active && res.data?.policy) {
          await applyAndCacheServerPolicy(res.data.policy);
        }
      } catch { }
    };
    const timer = setInterval(pollPending, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [hasPendingRequests, boundChild?.hardwareId, applyAndCacheServerPolicy]);

  const openPlayStoreForApp = (pkg: string) => {
    if (InstalledAppsModule?.openPlayStoreDetails) {
      InstalledAppsModule.openPlayStoreDetails(pkg).catch(() => {
        Linking.openURL(
          `https://play.google.com/store/apps/details?id=${pkg}`,
        ).catch(() => { });
      });
      return;
    }
    Linking.openURL(
      `https://play.google.com/store/apps/details?id=${pkg}`,
    ).catch(() => { });
  };

  const handleSearchPlayStore = async () => {
    const q = playStoreQuery.trim();
    if (q.length < 2) {
      setPlayStoreResults([]);
      return;
    }
    setSearchingPlayStore(true);
    try {
      const res = await apiClient.get('/device/playstore-search', {
        params: { q },
      });
      setPlayStoreResults(Array.isArray(res.data?.apps) ? res.data.apps : []);
    } catch {
      setPlayStoreResults([]);
    } finally {
      setSearchingPlayStore(false);
    }
  };

  const handleRequestPlayStoreApp = async (
    app: {
      packageName: string;
      appName: string;
      iconUrl?: string | null;
    },
    requestType: 'APP_INSTALL' | 'APP_UNINSTALL' = 'APP_INSTALL',
  ) => {
    if (!boundChild) return;
    setRequestingPkg(app.packageName);
    try {
      await apiClient.post('/device/permission-request', {
        childDeviceId: boundChild.id,
        hardwareId: boundChild.hardwareId,
        type: requestType,
        packageName: app.packageName,
        appName: app.appName,
        appIconUrl: app.iconUrl || undefined,
        reason:
          requestType === 'APP_UNINSTALL'
            ? 'Uninstall requested from Child App Search'
            : 'Install requested from Child App Search',
      });
      setRequestedPkgs(prev => ({
        ...prev,
        [`${requestType}:${app.packageName}`]: true,
      }));
      showParentStateToast(
        requestType === 'APP_UNINSTALL'
          ? `Uninstall request sent for ${app.appName}`
          : `Install request sent for ${app.appName}`,
        '📩',
      );
    } catch (e: any) {
      Alert.alert(
        'Request Failed',
        e?.response?.data?.message || 'Could not send app request to Parent.',
      );
    } finally {
      setRequestingPkg(null);
    }
  };

  if (loading && !refreshing) {
    return (
      <SafeAreaView style={[styles.center, { backgroundColor: theme.bg }]}>
        <ActivityIndicator size="large" color={theme.primary} />
        <Text style={[styles.loadingLabel, { color: theme.textSecondary }]}>
          {isBn
            ? 'সুরক্ষা স্ট্যাটাস লোড হচ্ছে...'
            : 'Loading protection status...'}
        </Text>
      </SafeAreaView>
    );
  }

  const allReady = perms.canDrawOverlays && perms.canAccessibility;
  const activeTempUnlockCount = Object.values(temporaryUnlocks).filter(
    until => Number(until) > nowEpochMs,
  ).length;
  const installTemporarilyAllowed =
    installMode === 'ALLOW_ALL' || installUnlockUntilMs > nowEpochMs;

  const statusChips = [
    {
      id: 'guard',
      label: allReady
        ? isBn
          ? 'গার্ড সক্রিয়'
          : 'Guard Active'
        : isBn
          ? 'পারমিশন বাকি'
          : 'Needs Setup',
      bg: allReady ? theme.successSoft : theme.warningSoft,
      border: allReady ? theme.success : theme.warning,
      color: allReady ? theme.success : theme.warning,
    },
    {
      id: 'lock',
      label: isDeviceLocked
        ? isBn
          ? 'ডিভাইস লকড'
          : 'Device Locked'
        : isBn
          ? 'আনলকড'
          : 'Unlocked',
      bg: isDeviceLocked ? theme.dangerSoft : theme.surfaceElevated,
      border: isDeviceLocked ? theme.danger : theme.border,
      color: isDeviceLocked ? theme.danger : theme.textSecondary,
    },
    {
      id: 'apps',
      label: isBn
        ? `ব্লক ${counts.blocked} • সীমিত ${counts.limited}`
        : `Blocked ${counts.blocked} • Limited ${counts.limited}`,
      bg: counts.blocked > 0 ? theme.warningSoft : theme.surfaceElevated,
      border: counts.blocked > 0 ? theme.warning : theme.border,
      color: counts.blocked > 0 ? theme.warning : theme.textSecondary,
    },
    {
      id: 'install',
      label: installTemporarilyAllowed
        ? isBn
          ? 'ইনস্টল চালু'
          : 'Install On'
        : isBn
          ? 'ইনস্টল ব্লকড'
          : 'Install Blocked',
      bg: installTemporarilyAllowed ? theme.successSoft : theme.surfaceElevated,
      border: installTemporarilyAllowed ? theme.success : theme.border,
      color: installTemporarilyAllowed ? theme.success : theme.textSecondary,
    },
    {
      id: 'net',
      label: isInternetBlocked
        ? isBn
          ? 'ইন্টারনেট পজড'
          : 'Net Paused'
        : isBn
          ? 'ইন্টারনেট চালু'
          : 'Net Active',
      bg: isInternetBlocked ? theme.dangerSoft : theme.successSoft,
      border: isInternetBlocked ? theme.danger : theme.success,
      color: isInternetBlocked ? theme.danger : theme.success,
    },
    {
      id: 'dpc',
      label: perms.isDeviceOwner
        ? 'Device Owner'
        : perms.canUsageStats
          ? isBn
            ? 'Usage চালু'
            : 'Usage On'
          : isBn
            ? 'স্ট্যান্ডার্ড'
            : 'Standard',
      bg: perms.isDeviceOwner ? theme.successSoft : theme.surfaceElevated,
      border: perms.isDeviceOwner ? theme.success : theme.border,
      color: perms.isDeviceOwner ? theme.success : theme.textSecondary,
    },
  ];

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.screenBg }]}>
      <StatusBar barStyle={theme.statusBarStyle} />

      {/* Top Header */}
      <View style={styles.cleanHeader}>
        <View style={styles.cleanHeaderLeft}>
          <View
            style={[
              styles.cleanShieldPill,
              {
                backgroundColor: theme.primarySoft,
                borderColor: theme.border,
              },
            ]}
          >
            <Text style={{ fontSize: 15 }}>🛡️</Text>
          </View>
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={[styles.cleanHeaderTitle, { color: theme.textPrimary }]}>
                {isBn ? 'প্যারেন্টাল কন্ট্রোল' : 'Parental Control'}
              </Text>
              {activeCountdownText && (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 3,
                    backgroundColor: theme.primarySoft,
                    borderWidth: 1,
                    borderColor: theme.primary,
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                    borderRadius: 999,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: '800',
                      color: theme.primary,
                    }}
                  >
                    ⏱ {activeCountdownText}
                  </Text>
                </View>
              )}
            </View>
            <View style={styles.cleanConnRow}>
              <View
                style={[
                  styles.cleanConnDot,
                  {
                    backgroundColor: isSocketConnected
                      ? theme.success
                      : theme.textMuted,
                  },
                ]}
              />
              <Text style={[styles.cleanConnText, { color: theme.textMuted }]}>
                {isSocketConnected
                  ? isBn
                    ? 'লাইভ যুক্ত'
                    : 'Connected'
                  : isBn
                    ? 'সিঙ্ক হচ্ছে...'
                    : 'Syncing...'}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.cleanLangRow}>
          {(['en', 'bn'] as const).map(lang => {
            const active = language === lang;
            return (
              <TouchableOpacity
                key={lang}
                onPress={() => setLanguage(lang)}
                style={[
                  styles.cleanLangPill,
                  {
                    backgroundColor: active ? theme.primary : theme.surface,
                    borderColor: active ? theme.primary : theme.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.cleanLangText,
                    { color: active ? '#FFFFFF' : theme.textSecondary },
                  ]}
                >
                  {lang === 'en' ? 'EN' : 'বাংলা'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Main Content Area: Compact Monitoring Banner + Live Status Strip */}
      <View style={styles.mainContent}>
        <View
          style={[
            styles.compactMonitorCard,
            {
              backgroundColor: theme.cardBg,
              borderColor: theme.border,
            },
          ]}
        >
          <View style={styles.compactMonitorTop}>
            <View
              style={[
                styles.compactIconBox,
                {
                  backgroundColor: isDeviceLocked
                    ? theme.dangerSoft
                    : theme.primarySoft,
                },
              ]}
            >
              <Text style={{ fontSize: 20 }}>
                {isDeviceLocked ? '🔒' : '🛡️'}
              </Text>
            </View>
            <View style={styles.compactMonitorTextWrap}>
              <Text
                style={[
                  styles.compactMonitorTitle,
                  { color: theme.textPrimary },
                ]}
              >
                {isBn
                  ? 'আপনার অভিভাবক আপনাকে পর্যবেক্ষণ করছেন'
                  : 'Your parent is monitoring you'}
              </Text>
              <Text
                style={[
                  styles.compactMonitorSubtitle,
                  { color: theme.textSecondary },
                ]}
                numberOfLines={2}
              >
                {isDeviceLocked
                  ? isBn
                    ? 'অভিভাবক ডিভাইসটি লক করেছেন।'
                    : 'This device is currently locked by your parent.'
                  : isBn
                    ? 'অ্যাপ, স্ক্রিন টাইম ও নিরাপদ ব্রাউজিং সুরক্ষিত আছে।'
                    : 'Apps, screen time, and safe browsing are active.'}
              </Text>
            </View>
          </View>

          <View style={styles.statusChipsWrap}>
            {statusChips.map(chip => (
              <View
                key={chip.id}
                style={[
                  styles.statusChip,
                  {
                    backgroundColor: chip.bg,
                    borderColor: chip.border,
                  },
                ]}
              >
                <Text style={[styles.statusChipText, { color: chip.color }]}>
                  {chip.label}
                </Text>
              </View>
            ))}
          </View>

          {activeTempUnlockCount > 0 && (
            <Text style={[styles.tempUnlockNote, { color: theme.primary }]}>
              {isBn
                ? `${activeTempUnlockCount}টি অ্যাপ সাময়িকভাবে আনলক করা আছে`
                : `${activeTempUnlockCount} app(s) temporarily unlocked`}
            </Text>
          )}

          {!allReady && (
            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.rebindBtn, { backgroundColor: theme.primary }]}
              onPress={() =>
                navigation.navigate('ChildPermissions', {
                  child: boundChild || undefined,
                })
              }
            >
              <Text style={styles.rebindBtnText}>
                {isBn
                  ? 'প্রয়োজনীয় পারমিশন চালু করুন'
                  : 'Restore Required Permissions'}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Play Store App Search & Parent Request Card */}
        <View
          style={{
            marginTop: 12,
            backgroundColor: theme.cardBg,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: theme.border,
            padding: 12,
            flex: 1,
          }}
        >
          <Text
            style={{
              color: theme.textPrimary,
              fontSize: 14,
              fontWeight: '700',
              marginBottom: 8,
            }}
          >
            {isBn ? 'Play Store থেকে অ্যাপ রিকোয়েস্ট করুন' : 'Request App from Play Store'}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TextInput
              value={playStoreQuery}
              onChangeText={setPlayStoreQuery}
              onSubmitEditing={handleSearchPlayStore}
              returnKeyType="search"
              placeholder={isBn ? 'অ্যাপের নাম লিখুন (যেমন Facebook)...' : 'Search app name (e.g. Facebook)...'}
              placeholderTextColor="#94A3B8"
              style={{
                flex: 1,
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.screenBg,
                color: theme.textPrimary,
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 8,
                fontSize: 13.5,
              }}
            />
            <TouchableOpacity
              onPress={handleSearchPlayStore}
              disabled={searchingPlayStore}
              activeOpacity={0.8}
              style={{
                backgroundColor: theme.primary,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderRadius: 10,
              }}
            >
              {searchingPlayStore ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 13 }}>
                  {isBn ? 'খুঁজুন' : 'Search'}
                </Text>
              )}
            </TouchableOpacity>
          </View>

          <ScrollView
            style={{ marginTop: 10 }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {playStoreResults.map(app => {
              const isInstalled = installedPkgSet.has(app.packageName);
              const isProtectedCore =
                app.packageName === 'com.childapp' ||
                app.packageName === 'com.safebrowser';
              const requestType: 'APP_INSTALL' | 'APP_UNINSTALL' = isInstalled
                ? 'APP_UNINSTALL'
                : 'APP_INSTALL';
              const unlockUntil = Number(
                (isInstalled
                  ? uninstallUnlocks[app.packageName]
                  : installUnlocks[app.packageName]) || 0,
              );
              const isApprovedNow = unlockUntil > nowEpochMs;
              const isPending = Boolean(
                requestedPkgs[`${requestType}:${app.packageName}`],
              );
              const isBusy = requestingPkg === app.packageName;
              return (
                <View
                  key={app.packageName}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingVertical: 8,
                    borderBottomWidth: 1,
                    borderBottomColor: theme.border,
                    gap: 10,
                  }}
                >
                  {app.iconUrl ? (
                    <Image
                      source={{ uri: app.iconUrl }}
                      style={{ width: 38, height: 38, borderRadius: 10 }}
                    />
                  ) : (
                    <View
                      style={{
                        width: 38,
                        height: 38,
                        borderRadius: 10,
                        backgroundColor: theme.primarySoft,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Text style={{ fontWeight: '800', color: theme.primary }}>
                        {app.appName.charAt(0).toUpperCase()}
                      </Text>
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{ color: theme.textPrimary, fontWeight: '700', fontSize: 13.5 }}
                      numberOfLines={1}
                    >
                      {app.appName}
                    </Text>
                    <Text
                      style={{ color: theme.textSecondary, fontSize: 11 }}
                      numberOfLines={1}
                    >
                      {isInstalled
                        ? `${app.packageName} • Installed`
                        : app.packageName}
                    </Text>
                  </View>
                  {isProtectedCore ? (
                    <View
                      style={{
                        backgroundColor: theme.border,
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 8,
                      }}
                    >
                      <Text style={{ color: theme.textSecondary, fontWeight: '700', fontSize: 11.5 }}>
                        Protected
                      </Text>
                    </View>
                  ) : isApprovedNow ? (
                    isInstalled ? (
                      <TouchableOpacity
                        activeOpacity={0.8}
                        onPress={() => {
                          InstalledAppsModule?.requestSystemUninstall?.(
                            app.packageName,
                          )?.catch?.(() => { });
                        }}
                        style={{
                          backgroundColor: '#059669',
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 8,
                        }}
                      >
                        <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 12 }}>
                          Uninstall
                        </Text>
                      </TouchableOpacity>
                    ) : (
                      <TouchableOpacity
                        activeOpacity={0.8}
                        onPress={() => {
                          openPlayStoreForApp(app.packageName);
                        }}
                        style={{
                          backgroundColor: '#059669',
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 8,
                        }}
                      >
                        <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 12 }}>
                          Install
                        </Text>
                      </TouchableOpacity>
                    )
                  ) : isPending ? (
                    <View
                      style={{
                        backgroundColor: '#FEF3C7',
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 8,
                      }}
                    >
                      <Text style={{ color: '#B45309', fontWeight: '700', fontSize: 11.5 }}>
                        Pending
                      </Text>
                    </View>
                  ) : (
                    <TouchableOpacity
                      disabled={isBusy}
                      activeOpacity={0.8}
                      onPress={() => handleRequestPlayStoreApp(app, requestType)}
                      style={{
                        backgroundColor: isInstalled ? '#EA580C' : theme.primary,
                        paddingHorizontal: 11,
                        paddingVertical: 6,
                        borderRadius: 8,
                      }}
                    >
                      {isBusy ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 12 }}>
                          {isInstalled ? 'Req Uninstall' : 'Req Install'}
                        </Text>
                      )}
                    </TouchableOpacity>
                  )}
                </View>
              );
            })}
          </ScrollView>
        </View>
      </View>

      {/* Bottom Dock: Chat with Parent + SafeBrowser Launcher */}
      <View
        style={[
          styles.bottomDock,
          {
            backgroundColor: theme.screenBg,
            borderTopColor: theme.border,
          },
        ]}
      >
        <TouchableOpacity
          activeOpacity={0.88}
          onPress={handleOpenChat}
          style={[
            styles.chatActionRow,
            {
              backgroundColor: theme.surface,
              borderColor: unreadChatCount > 0 ? theme.primary : theme.border,
            },
          ]}
        >
          <View style={styles.dockSearchLeft}>
            <Text style={styles.dockSearchIcon}>💬</Text>
            <View style={styles.dockTextGroup}>
              <Text style={[styles.dockTitle, { color: theme.textPrimary }]} numberOfLines={1}>
                {isBn ? 'অভিভাবকের সাথে চ্যাট করুন' : 'Chat with Parent'}
              </Text>
              <Text style={[styles.dockSubtitle, { color: theme.textMuted }]} numberOfLines={1}>
                {unreadChatCount > 0
                  ? isBn
                    ? `${unreadChatCount}টি নতুন মেসেজ এসেছে`
                    : `${unreadChatCount} unread message(s)`
                  : isBn
                    ? 'মেসেজ ও ছবি পাঠান'
                    : 'Send messages & photos'}
              </Text>
            </View>
          </View>

          {unreadChatCount > 0 && (
            <View style={[styles.unreadBadge, { backgroundColor: theme.danger }]}>
              <Text style={styles.unreadBadgeText}>{unreadChatCount}</Text>
            </View>
          )}

          <View style={[styles.dockActionBtn, { backgroundColor: theme.primary }]}>
            <Text style={styles.dockActionText}>
              {isBn ? 'চ্যাট' : 'Chat'}
            </Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.88}
          onPress={handleOpenSafeBrowser}
          style={[
            styles.dockSearchPill,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
            },
          ]}
        >
          <View style={styles.dockSearchLeft}>
            <Text style={styles.dockSearchIcon}>🔍</Text>
            <View style={styles.dockTextGroup}>
              <Text style={[styles.dockTitle, { color: theme.textPrimary }]} numberOfLines={1}>
                Open SafeBrowser
              </Text>
              <Text style={[styles.dockSubtitle, { color: theme.textMuted }]} numberOfLines={1}>
                {isBn
                  ? 'নিরাপদে ওয়েব সার্চ ও ব্রাউজ করুন'
                  : 'Search & browse safely'}
              </Text>
            </View>
          </View>
          <View style={[styles.dockActionBtn, { backgroundColor: theme.primary }]}>
            <Text style={styles.dockActionText}>
              {isBn ? 'খুলুন' : 'Open'}
            </Text>
          </View>
        </TouchableOpacity>
      </View>

      {/* Child Chat Modal */}
      <Modal
        visible={isChatModalVisible}
        animationType="slide"
        onRequestClose={() => setIsChatModalVisible(false)}
      >
        <SafeAreaView style={[styles.container, { backgroundColor: theme.screenBg }]}>
          <View style={styles.flexOne}>
            <ChatScreen
              childDeviceId={boundChild?.id || ''}
              role="CHILD"
              peerName={isBn ? 'অভিভাবক' : 'Parent'}
              apiBaseUrl={API_BASE_URL}
              socket={socket}
              onClose={() => setIsChatModalVisible(false)}
            />
          </View>
        </SafeAreaView>
      </Modal>

      {/* Uninstall Request Confirmation Modal */}
      <Modal
        visible={Boolean(uninstallConfirmTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setUninstallConfirmTarget(null)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
                borderWidth: 1,
              },
            ]}
          >
            <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
              Request Uninstall Approval?
            </Text>
            <Text style={[styles.modalSubtitle, { color: theme.textSecondary }]}>
              "{uninstallConfirmTarget?.appName}" (
              {uninstallConfirmTarget?.packageName}) is protected against
              uninstallation. Send a request to your Parent for a temporary
              10-minute uninstall window?
            </Text>
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[
                  styles.modalCancelBtn,
                  { backgroundColor: theme.surfaceElevated },
                ]}
                onPress={() => setUninstallConfirmTarget(null)}
              >
                <Text
                  style={[styles.modalCancelText, { color: theme.textSecondary }]}
                >
                  Cancel
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBindBtn, { backgroundColor: theme.primary }]}
                onPress={() => {
                  if (uninstallConfirmTarget) {
                    handleRequestUninstallSubmit(uninstallConfirmTarget);
                  }
                }}
              >
                <Text style={styles.modalBindText}>Send Request</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Pairing Modal to link or switch Parent account via 9-digit Binding Code */}
      <Modal
        visible={isPairModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsPairModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
                borderWidth: 1,
              },
            ]}
          >
            <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
              {boundChild ? 'Parent Connection Status' : 'Pair with Parent App'}
            </Text>
            <Text style={[styles.modalSubtitle, { color: theme.textSecondary }]}>
              {boundChild
                ? `Connected as "${boundChild.deviceName}". Enter a new 9-digit code below only if you want to re-bind.`
                : 'Open the Parent App, tap "+ Add Child Device", and enter the 9-digit binding code below:'}
            </Text>

            <TextInput
              style={[
                styles.codeInput,
                {
                  color: theme.textPrimary,
                  borderColor: theme.border,
                  backgroundColor: theme.surfaceElevated,
                },
              ]}
              placeholder="Enter 9-digit code"
              placeholderTextColor={theme.textMuted}
              keyboardType="number-pad"
              maxLength={9}
              value={bindingCode}
              onChangeText={setBindingCode}
            />

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[
                  styles.modalCancelBtn,
                  { backgroundColor: theme.surfaceElevated },
                ]}
                onPress={() => setIsPairModalVisible(false)}
              >
                <Text
                  style={[styles.modalCancelText, { color: theme.textSecondary }]}
                >
                  Close
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modalBindBtn, { backgroundColor: theme.primary }]}
                onPress={handleBindWithCode}
                disabled={isBinding}
              >
                {isBinding ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <Text style={styles.modalBindText}>Bind & Sync Apps</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Single Bottom Toast for Parent State Changes */}
      {parentToast && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 16,
            right: 16,
            bottom: 148,
            backgroundColor: theme.surfaceElevated,
            borderColor: theme.border,
            borderWidth: 1,
            borderRadius: 14,
            paddingHorizontal: 14,
            paddingVertical: 12,
            flexDirection: 'row',
            alignItems: 'center',
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: 0.2,
            shadowRadius: 8,
            elevation: 8,
            opacity: toastAnim,
            transform: [
              {
                translateY: toastAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [24, 0],
                }),
              },
            ],
          }}
        >
          <Text style={{ fontSize: 16, marginRight: 10 }}>
            {parentToast.icon}
          </Text>
          <Text
            style={{
              color: theme.textPrimary,
              fontSize: 13.5,
              fontWeight: '700',
              flex: 1,
            }}
            numberOfLines={2}
          >
            {parentToast.message}
          </Text>
        </Animated.View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flexOne: { flex: 1 },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingLabel: {
    marginTop: 12,
    fontSize: 14,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    borderRadius: 20,
    padding: 20,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 6,
  },
  modalSubtitle: {
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 14,
  },
  codeInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: 3,
    textAlign: 'center',
    marginBottom: 16,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  modalCancelText: {
    fontSize: 14,
    fontWeight: '700',
  },
  modalBindBtn: {
    flex: 1.5,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  modalBindText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#ffffff',
  },
  cleanHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 10,
  },
  cleanHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  cleanShieldPill: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cleanHeaderTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  cleanConnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 2,
  },
  cleanConnDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  cleanConnText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  cleanLangRow: {
    flexDirection: 'row',
    gap: 6,
  },
  cleanLangPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  cleanLangText: {
    fontSize: 11,
    fontWeight: '700',
  },
  mainContent: {
    flex: 1,
    paddingHorizontal: 18,
    paddingTop: 6,
    justifyContent: 'flex-start',
  },
  compactMonitorCard: {
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 1,
  },
  compactMonitorTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    marginBottom: 11,
  },
  compactIconBox: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactMonitorTextWrap: {
    flex: 1,
  },
  compactMonitorTitle: {
    fontSize: 14.5,
    fontWeight: '800',
  },
  compactMonitorSubtitle: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 2,
  },
  statusChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  statusChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusChipText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  tempUnlockNote: {
    marginTop: 8,
    fontSize: 11,
    fontWeight: '600',
  },
  rebindBtn: {
    marginTop: 11,
    paddingVertical: 9,
    borderRadius: 11,
    alignItems: 'center',
  },
  rebindBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  bottomDock: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 16,
    borderTopWidth: 1,
    gap: 10,
  },
  chatActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 999,
    paddingLeft: 16,
    paddingRight: 7,
    paddingVertical: 7,
    gap: 10,
  },
  unreadBadge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  chatModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  chatModalTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  chatCloseBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
  },
  chatCloseText: {
    fontSize: 12,
    fontWeight: '700',
  },
  dockSearchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 999,
    paddingLeft: 16,
    paddingRight: 7,
    paddingVertical: 7,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 3,
    gap: 10,
  },
  dockSearchLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 10,
  },
  dockSearchIcon: {
    fontSize: 16,
  },
  dockTextGroup: {
    flex: 1,
  },
  dockTitle: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  dockSubtitle: {
    fontSize: 11,
    marginTop: 1,
  },
  dockActionBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
  },
  dockActionText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
});