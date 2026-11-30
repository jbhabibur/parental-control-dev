import React, {
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import { SERVER_URL } from '@env';
const normalizedServerUrl = String(SERVER_URL || "")
  .trim()
  .replace(/\/+$/, "")
  .replace(/\/api$/, "");
const API_BASE_URL = `${normalizedServerUrl}/api`;

import {
  View,
  Text,
  FlatList,
  Image,
  NativeModules,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
  RefreshControl,
  StatusBar,
  AppState,
  TextInput,
  Modal,
  Alert,
  PermissionsAndroid,
  Platform,
  DeviceEventEmitter,
  Animated,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import apiClient from '../api/client';
import { useTheme, AppThemeMode } from '../theme/theme';
import { useLanguage } from '../i18n/LanguageContext';
import { socket, connectChildSocket } from '../services/socketService';
import { getDevicePayload } from '../utils/deviceInfo';
import { getChildSession, saveChildSession } from '../utils/childSession';
import { clearChildSession } from '../storage/sessionStorage';
import {
  RootStackParamList,
  ChildDeviceData,
} from '../navigation/AppNavigator';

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
}

type FilterTab = 'ALL' | 'BLOCKED' | 'ALWAYS_ALLOWED' | 'LIMITED' | 'SAFE_CORE';
type Props = NativeStackScreenProps<RootStackParamList, 'ChildHome'>;

const { InstalledAppsModule } = NativeModules as {
  InstalledAppsModule?: InstalledAppsNativeModule;
};

export default function ChildHomeScreen({
  navigation,
  route,
}: Props): React.JSX.Element {
  const { themeMode, theme, setThemeMode } = useTheme();
  const { language, setLanguage, t } = useLanguage();
  const initialChild = route.params?.child || null;

  const [apps, setApps] = useState<InstalledAppItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeTab, setActiveTab] = useState<FilterTab>('ALL');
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

  // Live cached policy state
  const [hasServerPolicy, setHasServerPolicy] = useState<boolean>(false);
  const [isDeviceLocked, setIsDeviceLocked] = useState<boolean>(false);
  const [alwaysAllowedPackages, setAlwaysAllowedPackages] = useState<string[]>(
    [],
  );
  const [blockedPackages, setBlockedPackages] = useState<string[]>([]);
  const [allowedPackages, setAllowedPackages] = useState<string[]>([]);
  const [appLimitRules, setAppLimitRules] = useState<any[]>([]);
  const [temporaryUnlocks, setTemporaryUnlocks] = useState<
    Record<string, number>
  >({});
  const [installMode, setInstallMode] = useState<AppManagementMode>(
    (initialChild?.installMode as AppManagementMode) || 'BLOCK_ALL',
  );
  const [installUnlockUntilMs, setInstallUnlockUntilMs] = useState<number>(0);
  const [installRequestStatus, setInstallRequestStatus] = useState<
    string | null
  >(null);
  const [uninstallMode, setUninstallMode] = useState<AppManagementMode>(
    (initialChild?.uninstallMode as AppManagementMode) || 'BLOCK_ALL',
  );
  const [uninstallUnlocks, setUninstallUnlocks] = useState<
    Record<string, number>
  >({});
  const [uninstallStatusByPkg, setUninstallStatusByPkg] = useState<
    Record<string, UninstallRequestStatus>
  >({});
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

  // Push incoming server policy into React state AND Native SharedPreferences cache
  const applyAndCacheServerPolicy = useCallback(async (policy: any) => {
    if (!policy) return;

    const nextAlwaysAllowed: string[] = Array.isArray(
      policy.alwaysAllowedPackages,
    )
      ? policy.alwaysAllowedPackages
      : [];

    const alwaysSet = new Set(nextAlwaysAllowed);

    // AlwaysAllowed apps can never be in blockedPackages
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

    // Limits only apply to apps neither in AlwaysAllowed nor in Blocked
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
        (!policy.installMode && nextAllowInstall)
        ? 'ALLOW_ALL'
        : 'BLOCK_ALL';

    const nextUninstallMode: AppManagementMode =
      policy.uninstallMode === 'ALLOW_ALL' ||
        (!policy.uninstallMode && nextAllowUninstall)
        ? 'ALLOW_ALL'
        : 'BLOCK_ALL';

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
    setInstallMode(nextInstallMode);
    const nextInstallUnlockUntilMs = Number((policy as any).installUnlockUntilMs || 0);
    setInstallUnlockUntilMs(
      Number.isFinite(nextInstallUnlockUntilMs) && nextInstallUnlockUntilMs > nowMs
        ? nextInstallUnlockUntilMs
        : 0,
    );
    if ((policy as any).installRequestStatus !== undefined) {
      setInstallRequestStatus((policy as any).installRequestStatus || null);
    }
    setUninstallMode(nextUninstallMode);
    setAlwaysAllowedPackages(nextAlwaysAllowed);
    setBlockedPackages(nextBlocked);
    setAllowedPackages(nextAllowed);
    setAppLimitRules(sanitizedRules);
    setTemporaryUnlocks(activeTempUnlocks);
    setUninstallUnlocks(activeUninstallUnlocks);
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

  // Sync installed apps & usage sessions to Server so Parent Dashboard gets them in real time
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
        } catch {
          // Will sync via socket when connected
        }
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
          if (Platform.OS === 'android') {
            const perm =
              Number(Platform.Version) >= 33
                ? PermissionsAndroid.PERMISSIONS.READ_MEDIA_IMAGES
                : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;
            const granted = await PermissionsAndroid.check(perm);
            if (!granted) {
              await PermissionsAndroid.request(perm);
            }
          }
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
              const deletedIds = await InstalledAppsModule.deleteGalleryPhotos(
                pendingDeleteIds,
              );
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
        } catch {
          // Gallery permission or sync skipped
        }
      }
    },
    [applyAndCacheServerPolicy],
  );

  // Load initial cached policy from Native SharedPreferences, then verify pairing & connect Socket
  useEffect(() => {
    let mounted = true;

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
        const activeChild = initialChild || localSession?.child || null;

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
          mounted
        ) {
          const childObj: ChildDeviceData = verifyRes.data.child;
          const token =
            verifyRes.data.sessionToken || localSession?.sessionToken || '';
          if (token) {
            await saveChildSession(token, childObj);
          }
          setBoundChild(childObj);

          // Fetch cached/latest policies from Server REST endpoint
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
        } else if (verifyRes.data && verifyRes.data.isPaired === false && mounted) {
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
        } else if (activeChild?.hardwareId === hardwareId && mounted) {
          connectChildSocket(hardwareId);
          await syncAppsToBackend(activeChild, scannedApps);
        }
      } catch {
        // Offline mode: use initialChild or localSession + native SharedPreferences cache
        const localSession = await getChildSession();
        const offlineChild = initialChild || localSession?.child;
        if (offlineChild && mounted) {
          setBoundChild(offlineChild);
          connectChildSocket(offlineChild.hardwareId);
        }
      }
    };

    bootstrap();

    const sub = AppState.addEventListener('change', async state => {
      if (state === 'active') {
        await refreshPermissions();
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
            if (vRes.data && vRes.data.isPaired === false && mounted) {
              await InstalledAppsModule?.releaseAllProtectionsOnUnbind?.();
              await clearChildSession();
              socket.disconnect();
              navigation.reset({
                index: 0,
                routes: [{ name: 'JoinFamily' }],
              });
              return;
            }
            if (vRes.data?.isPaired && vRes.data?.child && mounted) {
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

  // Real-time Socket.IO listeners for instant lock/unlock & policy cache updates
  useEffect(() => {
    const handleConnect = () => {
      setIsSocketConnected(true);
      if (boundChild) {
        syncAppsToBackend(boundChild, appsRef.current);
        socket.emit('child:request_policies');
      }
    };

    const handleDisconnect = () => {
      setIsSocketConnected(false);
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
      } else {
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

    const handleDeviceUnbound = async () => {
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
        await InstalledAppsModule?.applyRemoteDeviceControls?.(
          Boolean(payload?.isLocked),
          Boolean(payload?.isInternetBlocked),
          payload?.screenAction || null,
          payload?.lockPin || null,
        );
        if (payload?.isLocked) {
          showParentStateToast('Parent locked this device', '🔒');
        } else if (payload?.isInternetBlocked) {
          showParentStateToast('Parent paused internet access', '🌐');
        } else {
          showParentStateToast('Parent updated device controls', '🔓');
        }
      } catch { }
    };

    const handleGalleryHighResRequest = async (payload: {
      mediaId?: string;
    }) => {
      try {
        const mediaId = payload?.mediaId;
        if (!mediaId || !boundChild || !InstalledAppsModule?.getGalleryPhotoHighRes) return;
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
        const deletedIds = await InstalledAppsModule.deleteGalleryPhotos(
          mediaIds,
        );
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

    // Sync SafeBrowsing policy payload or fetch latest policy from backend for the bound child device.
    const syncSafeBrowsingToNative = async (payload?: any): Promise<void> => {
      try {
        const nativeModule = InstalledAppsModule as
          | { applySafeBrowsingPolicy?: (policyJson: string) => Promise<boolean> | void }
          | null
          | undefined;

        if (payload && (payload.config || Array.isArray(payload.blockedDomains))) {
          await nativeModule?.applySafeBrowsingPolicy?.(JSON.stringify(payload));
          return;
        }

        const hardwareId = boundChild?.hardwareId?.trim();
        if (!hardwareId) return;

        const res = await apiClient.get(
          `/safe-browsing/child-policy/${encodeURIComponent(hardwareId)}`,
        );

        if (res.data?.success && res.data?.data) {
          await nativeModule?.applySafeBrowsingPolicy?.(JSON.stringify(res.data.data));
        }
      } catch {
        // Ignore transient sync errors so background/UI flow is not interrupted
      }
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
    socket.on('child:unbound', handleDeviceUnbound);
    socket.on('child:remote_control', handleRemoteControl);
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
      socket.off('child:unbound', handleDeviceUnbound);
      socket.off('child:remote_control', handleRemoteControl);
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
  }, [boundChild, applyAndCacheServerPolicy, syncAppsToBackend, fetchApps, navigation, showParentStateToast]);

  // Report native Device Owner status to backend whenever permissions or boundChild updates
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
        'Uninstallation Blocked',
        'Your Parent has set App Uninstallation to BLOCK_ALL.',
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
            ? 'Request Already Pending'
            : 'Uninstall Request Sent ✅',
          `Your request to uninstall "${targetApp.appName}" has been sent to your Parent. Status: PENDING.`,
        );
      }
    } catch (err: any) {
      Alert.alert(
        'Request Failed',
        err?.response?.data?.message ||
        'Could not submit uninstall request. Make sure device is paired with Parent.',
      );
    } finally {
      setSubmittingUninstallPkg(null);
    }
  };

  const handleExecuteApprovedUninstall = async (item: InstalledAppItem) => {
    if (!InstalledAppsModule?.requestSystemUninstall) return;
    try {
      setActiveUninstallingPkg(item.packageName);
      await InstalledAppsModule.requestSystemUninstall(item.packageName);
    } catch (err: any) {
      setActiveUninstallingPkg(null);
      Alert.alert(
        'Cannot Uninstall',
        err?.message ||
        'Parent approval is required before uninstalling this application.',
      );
    }
  };

  const handleBindWithCode = async () => {
    const clean = bindingCode.replace(/[^0-9]/g, '');
    if (clean.length !== 9) {
      Alert.alert(
        'Invalid Code',
        'Please enter the 9-digit binding code from the Parent App.',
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
          'Connected to Parent ✅',
          'All installed apps have been synced to the Parent Dashboard.',
        );
      }
    } catch (err: any) {
      Alert.alert(
        'Pairing Failed',
        err?.response?.data?.message ||
        'Could not pair with Parent. Check the 9-digit code and server connection.',
      );
    } finally {
      setIsBinding(false);
    }
  };

  // Compute effective status for each app based on the 5-level policy hierarchy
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

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return apps.filter(item => {
      const st = getAppEffectiveState(item);
      if (activeTab === 'BLOCKED' && st !== 'BLOCKED') return false;
      if (activeTab === 'ALWAYS_ALLOWED' && st !== 'ALWAYS_ALLOWED')
        return false;
      if (activeTab === 'LIMITED' && st !== 'LIMITED') return false;
      if (activeTab === 'SAFE_CORE' && st !== 'SAFE_CORE') return false;
      if (!q) return true;
      return (
        item.appName.toLowerCase().includes(q) ||
        item.packageName.toLowerCase().includes(q)
      );
    });
  }, [apps, activeTab, searchQuery, getAppEffectiveState]);

  const handleOpenSafeBrowser = async () => {
    try {
      const res = await InstalledAppsModule?.openSafeBrowser?.();
      if (!res?.launched) {
        Alert.alert(
          'SafeBrowser Not Installed',
          'SafeBrowser is not installed on this device yet.',
        );
      }
    } catch {
      Alert.alert('Error', 'Could not open SafeBrowser.');
    }
  };

  if (loading && !refreshing) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#2563eb" />
        <Text style={styles.loadingLabel}>Loading protection status...</Text>
      </SafeAreaView>
    );
  }

  const allReady = perms.canDrawOverlays && perms.canAccessibility;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: '#F8FAFC' }]}>
      <StatusBar barStyle="dark-content" />

      {/* Minimal Header */}
      <View style={styles.cleanHeader}>
        <View style={styles.cleanHeaderLeft}>
          <View style={styles.cleanShieldPill}>
            <Text style={{ fontSize: 15 }}>🛡️</Text>
          </View>
          <View>
            <Text style={styles.cleanHeaderTitle}>Parental Control</Text>
            <View style={styles.cleanConnRow}>
              <View
                style={[
                  styles.cleanConnDot,
                  {
                    backgroundColor: isSocketConnected ? '#10B981' : '#94A3B8',
                  },
                ]}
              />
              <Text style={styles.cleanConnText}>
                {isSocketConnected ? 'Connected' : 'Syncing...'}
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
                  active && styles.cleanLangPillActive,
                ]}
              >
                <Text
                  style={[
                    styles.cleanLangText,
                    active && styles.cleanLangTextActive,
                  ]}
                >
                  {lang === 'en' ? 'EN' : 'বাংলা'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <View style={styles.cleanBody}>
        {/* Main Monitoring Status Card */}
        <View style={styles.monitorCard}>
          <View
            style={[
              styles.monitorIconCircle,
              { backgroundColor: isDeviceLocked ? '#FEF2F2' : '#EFF6FF' },
            ]}
          >
            <Text style={{ fontSize: 34 }}>{isDeviceLocked ? '🔒' : '🛡️'}</Text>
          </View>
          <Text style={styles.monitorTitle}>
            Your parent is monitoring you
          </Text>
          <Text style={styles.monitorSubtitle}>
            {isDeviceLocked
              ? 'This device is currently locked by your parent.'
              : 'This device is protected. App usage, screen time, and browsing are managed by your parent.'}
          </Text>

          <View
            style={[
              styles.monitorBadge,
              {
                backgroundColor: allReady ? '#DCFCE7' : '#FEF3C7',
              },
            ]}
          >
            <View
              style={[
                styles.monitorBadgeDot,
                { backgroundColor: allReady ? '#16A34A' : '#D97706' },
              ]}
            />
            <Text
              style={[
                styles.monitorBadgeText,
                { color: allReady ? '#15803D' : '#B45309' },
              ]}
            >
              {allReady ? 'Protection Active' : 'Permissions Needed'}
            </Text>
          </View>

          {!allReady && (
            <TouchableOpacity
              activeOpacity={0.85}
              style={styles.rebindBtn}
              onPress={() =>
                navigation.navigate('ChildPermissions', {
                  child: boundChild || undefined,
                })
              }
            >
              <Text style={styles.rebindBtnText}>
                Restore Required Permissions
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* SafeBrowser Search Bar Card */}
        <View style={styles.browserCard}>
          <Text style={styles.browserCardLabel}>SafeBrowser</Text>
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={handleOpenSafeBrowser}
            style={styles.browserSearchBar}
          >
            <Text style={styles.browserSearchIcon}>🔍</Text>
            <Text style={styles.browserSearchPlaceholder} numberOfLines={1}>
              Search safely with SafeBrowser...
            </Text>
            <View style={styles.browserOpenPill}>
              <Text style={styles.browserOpenPillText}>Open</Text>
            </View>
          </TouchableOpacity>
          <Text style={styles.browserHelperText}>
            Tap to launch the SafeBrowser app for filtered web browsing.
          </Text>
        </View>
      </View>

      {/* Uninstall Request Confirmation Modal */}
      <Modal
        visible={Boolean(uninstallConfirmTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setUninstallConfirmTarget(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Request Uninstall Approval?</Text>
            <Text style={styles.modalSubtitle}>
              "{uninstallConfirmTarget?.appName}" (
              {uninstallConfirmTarget?.packageName}) is protected against
              uninstallation. Send a request to your Parent for a temporary
              10-minute uninstall window?
            </Text>
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setUninstallConfirmTarget(null)}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalBindBtn}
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
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {boundChild ? 'Parent Connection Status' : 'Pair with Parent App'}
            </Text>
            <Text style={styles.modalSubtitle}>
              {boundChild
                ? `Connected as "${boundChild.deviceName}". Enter a new 9-digit code below only if you want to re-bind.`
                : 'Open the Parent App, tap "+ Add Child Device", and enter the 9-digit binding code below:'}
            </Text>

            <TextInput
              style={styles.codeInput}
              placeholder="Enter 9-digit code"
              placeholderTextColor="#9ca3af"
              keyboardType="number-pad"
              maxLength={9}
              value={bindingCode}
              onChangeText={setBindingCode}
            />

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setIsPairModalVisible(false)}
              >
                <Text style={styles.modalCancelText}>Close</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalBindBtn}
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
            bottom: 22,
            backgroundColor: '#0F172A',
            borderRadius: 14,
            paddingHorizontal: 14,
            paddingVertical: 12,
            flexDirection: 'row',
            alignItems: 'center',
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: 0.25,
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
              color: '#F8FAFC',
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
  container: { flex: 1, backgroundColor: '#ffffff' },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#ffffff',
  },
  loadingLabel: {
    marginTop: 12,
    fontSize: 14,
    fontWeight: '600',
    color: '#4b5563',
  },
  topBox: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
    backgroundColor: '#f9fafb',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
    gap: 8,
  },
  header: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
  },
  subHeader: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#4b5563',
    marginTop: 2,
  },
  pairBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  pairBadgeLive: { backgroundColor: '#dcfce7' },
  pairBadgeCached: { backgroundColor: '#fef3c7' },
  pairBadgeUnbound: { backgroundColor: '#fee2e2' },
  pairBadgeText: { fontSize: 11, fontWeight: '800' },
  statusLine: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
    marginBottom: 10,
  },
  readyText: { color: '#15803d' },
  cachedText: { color: '#b45309' },
  warnText: { color: '#b91c1c' },
  permRow: { flexDirection: 'row', gap: 6, marginBottom: 10 },
  permBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
  },
  permBtnOk: {
    backgroundColor: '#dcfce7',
    borderColor: '#86efac',
  },
  permBtnNeed: {
    backgroundColor: '#2563eb',
    borderColor: '#1d4ed8',
  },
  permBtnOptional: {
    backgroundColor: '#f3f4f6',
    borderColor: '#d1d5db',
  },
  permText: { fontSize: 11.5, fontWeight: '700' },
  permTextOk: { color: '#166534' },
  permTextNeed: { color: '#ffffff' },
  permTextOptional: { color: '#374151' },
  searchInput: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13.5,
    color: '#111827',
    marginBottom: 8,
  },
  tabRow: {
    flexDirection: 'row',
    gap: 5,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 4,
    borderRadius: 8,
    backgroundColor: '#e5e7eb',
    alignItems: 'center',
  },
  tabBtnActive: {
    backgroundColor: '#111827',
  },
  tabBtnText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#374151',
  },
  tabBtnTextActive: {
    color: '#ffffff',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f3f4f6',
  },
  icon: { width: 42, height: 42, borderRadius: 10, marginRight: 12 },
  placeholder: {
    backgroundColor: '#e5e7eb',
    justifyContent: 'center',
    alignItems: 'center',
  },
  placeholderLetter: {
    fontSize: 16,
    fontWeight: '700',
    color: '#4b5563',
  },
  meta: { flex: 1, paddingRight: 8 },
  name: { fontSize: 15, fontWeight: '600', color: '#111827' },
  pkg: { fontSize: 12, color: '#6b7280', marginTop: 2 },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  blockedBadge: { backgroundColor: '#fee2e2' },
  alwaysBadge: { backgroundColor: '#d1fae5' },
  limitedBadge: { backgroundColor: '#fef3c7' },
  safeBadge: { backgroundColor: '#e0f2fe' },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  blockedBadgeText: { color: '#b91c1c' },
  alwaysBadgeText: { color: '#047857' },
  limitedBadgeText: { color: '#b45309' },
  safeBadgeText: { color: '#0369a1' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 20,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 6,
  },
  modalSubtitle: {
    fontSize: 13,
    color: '#4b5563',
    lineHeight: 19,
    marginBottom: 14,
  },
  codeInput: {
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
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
    backgroundColor: '#f3f4f6',
    alignItems: 'center',
  },
  modalCancelText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#374151',
  },
  modalBindBtn: {
    flex: 1.5,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#2563eb',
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
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 12,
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
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cleanHeaderTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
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
    color: '#64748B',
  },
  cleanLangRow: {
    flexDirection: 'row',
    gap: 6,
  },
  cleanLangPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  cleanLangPillActive: {
    backgroundColor: '#2563EB',
    borderColor: '#2563EB',
  },
  cleanLangText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  cleanLangTextActive: {
    color: '#FFFFFF',
  },
  cleanBody: {
    flex: 1,
    paddingHorizontal: 20,
    justifyContent: 'center',
    gap: 18,
    paddingBottom: 32,
  },
  monitorCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.05,
    shadowRadius: 14,
    elevation: 2,
  },
  monitorIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  monitorTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0F172A',
    textAlign: 'center',
  },
  monitorSubtitle: {
    fontSize: 13.5,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 20,
    marginTop: 8,
    marginBottom: 16,
  },
  monitorBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  monitorBadgeDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  monitorBadgeText: {
    fontSize: 12,
    fontWeight: '800',
  },
  rebindBtn: {
    marginTop: 14,
    backgroundColor: '#2563EB',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
  },
  rebindBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  browserCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 2,
  },
  browserCardLabel: {
    fontSize: 13,
    fontWeight: '800',
    color: '#334155',
    marginBottom: 10,
  },
  browserSearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 14,
    paddingLeft: 14,
    paddingRight: 8,
    paddingVertical: 8,
    gap: 8,
  },
  browserSearchIcon: {
    fontSize: 16,
  },
  browserSearchPlaceholder: {
    flex: 1,
    fontSize: 14,
    color: '#64748B',
    fontWeight: '500',
  },
  browserOpenPill: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
  },
  browserOpenPillText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  browserHelperText: {
    fontSize: 11.5,
    color: '#94A3B8',
    marginTop: 8,
  },
});
