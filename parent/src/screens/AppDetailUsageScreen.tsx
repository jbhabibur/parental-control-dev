import React, {
  useState,
  useMemo,
  useEffect,
  useCallback,
  useRef,
} from 'react';
import {
  View,
  Image,
  Text,
  TouchableOpacity,
  ScrollView,
  Modal,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
  Alert,
  AppState,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { BarChart, LineChart } from 'react-native-gifted-charts';
import {
  Activity,
  BarChart3,
  Clock,
  Flame,
  TrendingUp,
} from 'lucide-react-native';
import { RootStackParamList } from '../navigation/AppNavigator';
import { ChildAppItem, ChildDeviceItem } from './AppManagementScreen';
import { AppLimitRulePayload } from './AppLimitsScreen';
import apiClient from '../api/client';
import { socket, connectParentSocket } from '../services/socketService';

type DateRangeTab = 'TODAY' | 'YESTERDAY' | '7D' | '30D' | 'CUSTOM';

export interface HourlyUsagePoint {
  label: string;
  minutes: number;
}

export interface DailyUsagePoint {
  date: string;
  label: string;
  minutes: number;
}

export interface AppUsageSession {
  id: string;
  date?: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  durationSeconds?: number;
}

export interface AppUsageStatsResponse {
  totalMinutes: number;
  totalSeconds?: number;
  dailyAverageMinutes: number;
  monthlyAverageMinutes?: number;
  thirtyDayTotalMinutes?: number;
  launchCount: number;
  lastUsedAt: string | null;
  hourlyBreakdown: HourlyUsagePoint[];
  dailyBreakdown?: DailyUsagePoint[];
  weeklyBreakdown?: DailyUsagePoint[];
  sessions: AppUsageSession[];
}

interface PendingAppRequestItem {
  id: string;
  childDeviceId: string;
  type: string;
  packageName: string | null;
  appName: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: string;
}

type Props = NativeStackScreenProps<RootStackParamList, 'AppDetailUsage'>;

const BASE_WIDTH = 375;

const EMERGENCY_AND_DIALER_PACKAGES = new Set([
  'com.android.phone',
  'com.android.dialer',
  'com.google.android.dialer',
  'com.samsung.android.dialer',
  'com.miui.incallui',
  'com.android.incallui',
  'com.android.server.telecom',
  'com.android.emergency',
  'com.google.android.apps.safetyhub',
  'com.android.settings',
  'com.android.systemui',
]);

const isExemptSystemOrDialer = (
  app?: ChildAppItem,
  alwaysAllowedList?: string[],
): boolean => {
  if (!app) return false;
  if (
    app.isSystemApp ||
    app.isEmergencyApp ||
    EMERGENCY_AND_DIALER_PACKAGES.has(app.packageName)
  ) {
    return true;
  }
  return Array.isArray(alwaysAllowedList)
    ? alwaysAllowedList.includes(app.packageName)
    : false;
};

const rScale = (size: number, screenWidth: number, factor = 0.5): number => {
  const scaled = (screenWidth / BASE_WIDTH) * size;
  return size + (scaled - size) * factor;
};

const rFont = (size: number, screenWidth: number): number => {
  return Math.round(
    PixelRatio.roundToNearestPixel(rScale(size, screenWidth, 0.45)),
  );
};

function getDhakaDateKey(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    const d = new Date(Date.now() + 6 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  }
}

const formatDuration = (mins: number) => {
  const safe = Math.max(0, Math.round(mins || 0));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h 0m`;
  return `${m}m`;
};

const formatDurationFromSeconds = (totalSecs: number) => {
  const safe = Math.max(0, Math.round(totalSecs || 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return s > 0 ? `${h}h ${m}m ${s}s` : `${h}h ${m}m`;
  if (m > 0) return s > 0 ? `${m}m ${s}s` : `${m}m`;
  return `${s}s`;
};

const formatDateIso = (date: Date) => {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

const formatDisplayDate = (date: Date) =>
  date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

const DEFAULT_HOURLY_SLOTS: HourlyUsagePoint[] = [
  { label: '08 AM', minutes: 0 },
  { label: '10 AM', minutes: 0 },
  { label: '12 PM', minutes: 0 },
  { label: '02 PM', minutes: 0 },
  { label: '04 PM', minutes: 0 },
  { label: '06 PM', minutes: 0 },
  { label: '08 PM', minutes: 0 },
  { label: '10 PM', minutes: 0 },
];

// Global L1 memory cache across screen visits for 0ms instant chart rendering
const GLOBAL_USAGE_CACHE = new Map<
  string,
  { data: AppUsageStatsResponse; cachedAtMs: number }
>();

const AppDetailUsageScreen: React.FC<Props> = ({ route, navigation }) => {
  const { width: screenWidth } = useWindowDimensions();

  const isSmallScreen = screenWidth < 360;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 640 : undefined;
  const hPad = rScale(isSmallScreen ? 12 : 16, screenWidth);

  const device = route.params?.device as ChildDeviceItem & {
    temporaryUnlocks?: Record<string, number>;
    permissionRequests?: PendingAppRequestItem[];
  };
  const app = route.params?.app as ChildAppItem;

  const isSystemOrDialer = isExemptSystemOrDialer(app);

  const [isAlwaysAllowed, setIsAlwaysAllowed] = useState<boolean>(
    Boolean(route.params?.isAlwaysAllowed) || isSystemOrDialer,
  );
  const [isBlocked, setIsBlocked] = useState<boolean>(
    isSystemOrDialer || Boolean(route.params?.isAlwaysAllowed)
      ? false
      : Boolean(route.params?.isBlocked),
  );
  const [activeLimitRule, setActiveLimitRule] = useState<
    AppLimitRulePayload | undefined
  >(route.params?.activeLimitRule as AppLimitRulePayload | undefined);

  const [tempUnlockUntilMs, setTempUnlockUntilMs] = useState<number>(() => {
    const raw = device?.temporaryUnlocks?.[app?.packageName || ''];
    return raw && Number.isFinite(Number(raw)) ? Number(raw) : 0;
  });

  const [pendingAppRequest, setPendingAppRequest] =
    useState<PendingAppRequestItem | null>(() => {
      const list = Array.isArray(device?.permissionRequests)
        ? device.permissionRequests
        : [];
      return (
        list.find(
          r =>
            r.status === 'PENDING' &&
            r.packageName === app?.packageName &&
            r.type === 'APP_ACCESS',
        ) || null
      );
    });

  // Approval modal state if Parent approves a pending request directly from this screen
  const [isApproveModalVisible, setIsApproveModalVisible] =
    useState<boolean>(false);
  const [selectedApprovalType, setSelectedApprovalType] = useState<
    'TEMPORARY' | 'PERMANENT'
  >('TEMPORARY');
  const [selectedDurationMinutes, setSelectedDurationMinutes] = useState<
    1 | 15 | 30 | 60 | 120
  >(15);
  const [respondingRequest, setRespondingRequest] = useState<boolean>(false);

  const [selectedTab, setSelectedTab] = useState<DateRangeTab>('TODAY');
  const [customDate, setCustomDate] = useState<Date>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 2);
    return d;
  });
  const [isCalendarVisible, setIsCalendarVisible] = useState(false);

  // Interactive bar selection state for touch-to-inspect tooltip
  const [selectedBarIndex, setSelectedBarIndex] = useState<number | null>(null);
  const [chartType, setChartType] = useState<'BAR' | 'LINE'>('BAR');
  const [isDeviceActive, setIsDeviceActive] = useState<boolean>(
    Boolean((device as any)?.isActive),
  );
  const [currentAppPackage, setCurrentAppPackage] = useState<string | null>(
    (device as any)?.currentAppPackage || null,
  );
  const dhakaDateRef = useRef<string>(getDhakaDateKey());

  const [loading, setLoading] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [syncingBg, setSyncingBg] = useState<boolean>(false);
  const [isFromCache, setIsFromCache] = useState<boolean>(false);
  const [isSocketConnected, setIsSocketConnected] = useState<boolean>(
    socket.connected,
  );
  const [lastSyncedTimeText, setLastSyncedTimeText] = useState<string>('Live');
  const [updatingPolicy, setUpdatingPolicy] = useState<boolean>(false);
  const [nowEpochMs, setNowEpochMs] = useState<number>(Date.now());

  const isFetchingRef = useRef<boolean>(false);
  const isFocusedRef = useRef<boolean>(false);
  const hasConnectedOnceRef = useRef<boolean>(socket.connected);
  const lastSyncedAtRef = useRef<number>(0);

  const localUsageCacheRef = useRef<
    Map<string, { data: AppUsageStatsResponse; cachedAtMs: number }>
  >(GLOBAL_USAGE_CACHE);

  const initialTodayMins =
    device?.todayUsageByPackage?.[app?.packageName || ''] || 0;

  const [usageData, setUsageData] = useState<AppUsageStatsResponse>(() => {
    const todayKey = `${device?.id || ''}:${
      app?.packageName || ''
    }:${formatDateIso(new Date())}`;
    const cached = GLOBAL_USAGE_CACHE.get(todayKey);
    if (cached) {
      return cached.data;
    }
    return {
      totalMinutes: initialTodayMins,
      dailyAverageMinutes: initialTodayMins,
      launchCount: initialTodayMins > 0 ? 1 : 0,
      lastUsedAt: null,
      hourlyBreakdown: DEFAULT_HOURLY_SLOTS,
      sessions: [],
    };
  });

  useEffect(() => {
    const timer = setInterval(() => {
      setNowEpochMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const recentCalendarDays = useMemo(() => {
    const days: Date[] = [];
    for (let i = 0; i < 30; i++) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      days.push(d);
    }
    return days;
  }, []);

  const resolvedDate = useMemo(() => {
    const now = new Date();
    if (selectedTab === 'TODAY') return now;
    if (selectedTab === 'YESTERDAY') {
      const y = new Date();
      y.setDate(now.getDate() - 1);
      return y;
    }
    return customDate;
  }, [selectedTab, customDate]);

  const cacheKey = useMemo(() => {
    return `${device?.id || 'dev'}:${app?.packageName || 'pkg'}:${selectedTab}:${formatDateIso(
      resolvedDate,
    )}`;
  }, [device?.id, app?.packageName, selectedTab, resolvedDate]);

  const fetchAppUsageDetails = useCallback(
    async (isPullRefresh = false, silentBackground = false) => {
      if (!device?.id || !app?.packageName) return;
      if (isFetchingRef.current && !isPullRefresh) return;

      const dateParam = formatDateIso(resolvedDate);
      const currentCacheKey = `${device.id}:${app.packageName}:${selectedTab}:${dateParam}`;
      const existingCached = localUsageCacheRef.current.get(currentCacheKey);

      // Instant 0ms cache hydration before network roundtrip
      if (existingCached && !isPullRefresh) {
        setUsageData(existingCached.data);
        setIsFromCache(true);
      }

      isFetchingRef.current = true;
      try {
        if (isPullRefresh) {
          setRefreshing(true);
        } else if (!existingCached && !silentBackground) {
          setLoading(true);
        } else if (silentBackground) {
          setSyncingBg(true);
        }

        const [usageRes, mgmtRes, reqRes] = await Promise.all([
          apiClient.get(
            `/app-management/${device.id}/usage/${encodeURIComponent(
              app.packageName,
            )}`,
            { params: { date: dateParam, range: selectedTab } },
          ),
          apiClient.get(`/app-management/${device.id}`).catch(() => null),
          apiClient
            .get(`/device/permission-requests/${device.id}`)
            .catch(() => null),
        ]);

        if (usageRes.data?.success && usageRes.data?.data) {
          const freshUsage: AppUsageStatsResponse = {
            totalMinutes: usageRes.data.data.totalMinutes ?? 0,
            totalSeconds:
              usageRes.data.data.totalSeconds ??
              (usageRes.data.data.totalMinutes ?? 0) * 60,
            dailyAverageMinutes: usageRes.data.data.dailyAverageMinutes ?? 0,
            monthlyAverageMinutes:
              usageRes.data.data.monthlyAverageMinutes ?? 0,
            thirtyDayTotalMinutes:
              usageRes.data.data.thirtyDayTotalMinutes ?? 0,
            launchCount: usageRes.data.data.launchCount ?? 0,
            lastUsedAt: usageRes.data.data.lastUsedAt ?? null,
            hourlyBreakdown:
              Array.isArray(usageRes.data.data.hourlyBreakdown) &&
              usageRes.data.data.hourlyBreakdown.length > 0
                ? usageRes.data.data.hourlyBreakdown
                : DEFAULT_HOURLY_SLOTS,
            dailyBreakdown: Array.isArray(usageRes.data.data.dailyBreakdown)
              ? usageRes.data.data.dailyBreakdown
              : [],
            weeklyBreakdown: Array.isArray(usageRes.data.data.weeklyBreakdown)
              ? usageRes.data.data.weeklyBreakdown
              : [],
            sessions: Array.isArray(usageRes.data.data.sessions)
              ? usageRes.data.data.sessions
              : [],
          };

          const syncedAt = Date.now();
          lastSyncedAtRef.current = syncedAt;
          localUsageCacheRef.current.set(currentCacheKey, {
            data: freshUsage,
            cachedAtMs: syncedAt,
          });
          setUsageData(freshUsage);
          setIsFromCache(false);
          setLastSyncedTimeText(
            new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
          );
        }

        if (mgmtRes?.data?.success && mgmtRes?.data?.data) {
          const {
            blockedPackages,
            alwaysAllowedPackages,
            allowedPackages,
            temporaryUnlocks,
            appLimitRules,
          } = mgmtRes.data.data;

          const effectiveAlwaysList = Array.isArray(alwaysAllowedPackages)
            ? alwaysAllowedPackages
            : Array.isArray(allowedPackages)
            ? allowedPackages
            : [];

          const allowedNow =
            isSystemOrDialer || effectiveAlwaysList.includes(app.packageName);

          setIsAlwaysAllowed(allowedNow);

          const rawTempMs =
            temporaryUnlocks && typeof temporaryUnlocks === 'object'
              ? Number(temporaryUnlocks[app.packageName] || 0)
              : 0;
          setTempUnlockUntilMs(
            Number.isFinite(rawTempMs) && rawTempMs > Date.now()
              ? rawTempMs
              : 0,
          );

          if (isSystemOrDialer || allowedNow) {
            setIsBlocked(false);
          } else if (Array.isArray(blockedPackages)) {
            setIsBlocked(
              blockedPackages.includes(app.packageName) || rawTempMs > Date.now(),
            );
          }

          if (Array.isArray(appLimitRules)) {
            const matchedRule = appLimitRules.find(
              (r: AppLimitRulePayload) =>
                r.isActive !== false &&
                ((Array.isArray(r.targetPackages) &&
                  r.targetPackages.includes(app.packageName)) ||
                  (Array.isArray(r.apps) &&
                    r.apps.some(a => a.packageName === app.packageName))),
            );
            setActiveLimitRule(matchedRule);
          }
        }

        if (reqRes?.data?.requests && Array.isArray(reqRes.data.requests)) {
          const matchedPending = reqRes.data.requests.find(
            (r: PendingAppRequestItem) =>
              r.status === 'PENDING' &&
              r.packageName === app.packageName &&
              r.type === 'APP_ACCESS',
          );
          setPendingAppRequest(matchedPending || null);
        }
      } catch {
        if (!existingCached) {
          setUsageData({
            totalMinutes: 0,
            dailyAverageMinutes: 0,
            launchCount: 0,
            lastUsedAt: null,
            hourlyBreakdown: DEFAULT_HOURLY_SLOTS,
            sessions: [],
          });
        }
      } finally {
        isFetchingRef.current = false;
        setLoading(false);
        setRefreshing(false);
        setSyncingBg(false);
      }
    },
    [device?.id, app?.packageName, resolvedDate, selectedTab, isSystemOrDialer],
  );

  useEffect(() => {
    setSelectedBarIndex(null);
    fetchAppUsageDetails(false, false);
  }, [fetchAppUsageDetails, cacheKey]);

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      connectParentSocket();
      return () => {
        isFocusedRef.current = false;
      };
    }, []),
  );

  // Sync immediately when app returns from background to foreground
  useEffect(() => {
    const sub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active' && isFocusedRef.current) {
        connectParentSocket();
        fetchAppUsageDetails(false, true);
      }
    });
    return () => sub.remove();
  }, [fetchAppUsageDetails]);

  // 1-second real-time ticking clock + Bangladesh (Asia/Dhaka) 12:00 AM reset
  useEffect(() => {
    if (selectedTab !== 'TODAY') return;
    const secondTicker = setInterval(() => {
      const nowDhaka = getDhakaDateKey();
      if (nowDhaka !== dhakaDateRef.current) {
        dhakaDateRef.current = nowDhaka;
        setUsageData(prev => ({
          ...prev,
          totalMinutes: 0,
          totalSeconds: 0,
          launchCount: 0,
          sessions: [],
          hourlyBreakdown: DEFAULT_HOURLY_SLOTS,
        }));
        fetchAppUsageDetails(false, true);
        return;
      }
      if (
        isFocusedRef.current &&
        AppState.currentState === 'active' &&
        isDeviceActive &&
        currentAppPackage === app.packageName
      ) {
        setUsageData(prev => {
          const nextSecs =
            (prev.totalSeconds ?? prev.totalMinutes * 60) + 1;
          return {
            ...prev,
            totalSeconds: nextSecs,
            totalMinutes: Math.floor(nextSecs / 60),
          };
        });
      }
    }, 1000);
    return () => clearInterval(secondTicker);
  }, [
    selectedTab,
    isDeviceActive,
    currentAppPackage,
    app.packageName,
    fetchAppUsageDetails,
  ]);

  // 10-second live sync / fallback pull for TODAY tab while screen is active
  useEffect(() => {
    if (selectedTab !== 'TODAY') return;
    const liveTimer = setInterval(() => {
      if (
        !isFocusedRef.current ||
        AppState.currentState !== 'active'
      ) {
        return;
      }
      if (!socket.connected) {
        connectParentSocket();
      }
      // Pull from DB every 10s unless a socket push already updated within the last 9s
      if (Date.now() - lastSyncedAtRef.current >= 9000) {
        fetchAppUsageDetails(false, true);
      }
    }, 10000);
    return () => clearInterval(liveTimer);
  }, [selectedTab, fetchAppUsageDetails]);

  // Real-time Socket.IO listeners for dynamic chart & policy updates
  useEffect(() => {
    if (!socket || !device?.id) return;
    connectParentSocket();
    setIsSocketConnected(socket.connected);

    const handleSocketConnect = () => {
      setIsSocketConnected(true);
      if (hasConnectedOnceRef.current) {
        fetchAppUsageDetails(false, true);
      }
      hasConnectedOnceRef.current = true;
    };

    const handleSocketDisconnect = () => {
      setIsSocketConnected(false);
    };

    const handleUsageSynced = (payload: {
      deviceId?: string;
      todayDate?: string;
      currentAppPackage?: string | null;
      todayUsageByPackage?: Record<string, number>;
      todayUsageSecondsByPackage?: Record<string, number>;
    }) => {
      if (payload?.deviceId === device.id) {
        if (payload?.todayDate && payload.todayDate !== dhakaDateRef.current) {
          dhakaDateRef.current = payload.todayDate;
        }
        if (payload?.currentAppPackage !== undefined) {
          setCurrentAppPackage(payload.currentAppPackage || null);
        }
        if (selectedTab === 'TODAY') {
          const liveSecs =
            payload?.todayUsageSecondsByPackage?.[app.packageName];
          if (typeof liveSecs === 'number') {
            setUsageData(prev => ({
              ...prev,
              totalSeconds: liveSecs,
              totalMinutes: Math.floor(liveSecs / 60),
            }));
          }
          lastSyncedAtRef.current = Date.now();
          fetchAppUsageDetails(false, true);
        }
      }
    };

    const handleDeviceStatus = (payload: any) => {
      if (payload?.deviceId !== device.id) return;
      if (typeof payload.isActive === 'boolean') {
        setIsDeviceActive(payload.isActive);
      }
    };

    const handleFamilySync = (payload: any) => {
      const matched = Array.isArray(payload?.devices)
        ? payload.devices.find((d: any) => d.id === device.id)
        : null;
      if (!matched) return;
      if (typeof matched.isActive === 'boolean') {
        setIsDeviceActive(matched.isActive);
      }
      if (matched.currentAppPackage !== undefined) {
        setCurrentAppPackage(matched.currentAppPackage || null);
      }
    };

    const handleAppsUpdated = (payload: {
      deviceId?: string;
      blockedPackages?: string[];
      alwaysAllowedPackages?: string[];
      temporaryUnlocks?: Record<string, number>;
      appLimitRules?: AppLimitRulePayload[];
    }) => {
      if (payload?.deviceId !== device.id) return;

      if (Array.isArray(payload.alwaysAllowedPackages)) {
        const isAlways =
          isSystemOrDialer ||
          payload.alwaysAllowedPackages.includes(app.packageName);
        setIsAlwaysAllowed(isAlways);
      }

      const nextTempMs = Number(
        payload.temporaryUnlocks?.[app.packageName] || 0,
      );
      setTempUnlockUntilMs(
        Number.isFinite(nextTempMs) && nextTempMs > Date.now() ? nextTempMs : 0,
      );

      if (Array.isArray(payload.blockedPackages)) {
        const isAlways =
          isSystemOrDialer ||
          (Array.isArray(payload.alwaysAllowedPackages) &&
            payload.alwaysAllowedPackages.includes(app.packageName));
        setIsBlocked(
          !isAlways &&
            (payload.blockedPackages.includes(app.packageName) ||
              nextTempMs > Date.now()),
        );
      }

      if (Array.isArray(payload.appLimitRules)) {
        const matchedRule = payload.appLimitRules.find(
          (r: AppLimitRulePayload) =>
            r.isActive !== false &&
            ((Array.isArray(r.targetPackages) &&
              r.targetPackages.includes(app.packageName)) ||
              (Array.isArray(r.apps) &&
                r.apps.some(a => a.packageName === app.packageName))),
        );
        setActiveLimitRule(matchedRule);
      }
    };

    const handleIncomingPermissionRequest = (payload: {
      request?: PendingAppRequestItem;
      device?: { id?: string };
    }) => {
      const req = payload?.request;
      if (
        req &&
        req.childDeviceId === device.id &&
        req.packageName === app.packageName &&
        req.type === 'APP_ACCESS'
      ) {
        setPendingAppRequest(req.status === 'PENDING' ? req : null);
      }
    };

    const handlePermissionRequestUpdated = (payload: {
      request?: PendingAppRequestItem;
      deviceId?: string;
    }) => {
      const req = payload?.request;
      if (
        req &&
        req.childDeviceId === device.id &&
        req.packageName === app.packageName
      ) {
        setPendingAppRequest(req.status === 'PENDING' ? req : null);
        fetchAppUsageDetails(false, true);
      }
    };

    socket.on('connect', handleSocketConnect);
    socket.on('disconnect', handleSocketDisconnect);
    socket.on('parent:usage_synced', handleUsageSynced);
    socket.on('device:status', handleDeviceStatus);
    socket.on('family:sync', handleFamilySync);
    socket.on('parent:apps_updated', handleAppsUpdated);
    socket.on('parent:permission_request', handleIncomingPermissionRequest);
    socket.on(
      'parent:permission_request_updated',
      handlePermissionRequestUpdated,
    );

    return () => {
      socket.off('connect', handleSocketConnect);
      socket.off('disconnect', handleSocketDisconnect);
      socket.off('parent:usage_synced', handleUsageSynced);
      socket.off('device:status', handleDeviceStatus);
      socket.off('family:sync', handleFamilySync);
      socket.off('parent:apps_updated', handleAppsUpdated);
      socket.off('parent:permission_request', handleIncomingPermissionRequest);
      socket.off(
        'parent:permission_request_updated',
        handlePermissionRequestUpdated,
      );
    };
  }, [
    device?.id,
    app?.packageName,
    selectedTab,
    isSystemOrDialer,
    fetchAppUsageDetails,
  ]);

  const handlePolicyAction = async (
    action:
      | 'ADD_ALWAYS_ALLOWED'
      | 'REMOVE_ALWAYS_ALLOWED'
      | 'BLOCK'
      | 'UNBLOCK',
  ) => {
    if (!device?.id || !app?.packageName || isSystemOrDialer) return;

    if (action === 'BLOCK' && isAlwaysAllowed) {
      Alert.alert(
        'Always Allowed App',
        'Remove this app from Always Allowed first before blocking it.',
      );
      return;
    }

    try {
      setUpdatingPolicy(true);
      const res = await apiClient.patch(
        `/app-management/${device.id}/app/${encodeURIComponent(
          app.packageName,
        )}/policy`,
        { action },
      );

      if (res.data?.success) {
        setTempUnlockUntilMs(0);
        if (action === 'ADD_ALWAYS_ALLOWED') {
          setIsAlwaysAllowed(true);
          setIsBlocked(false);
          setActiveLimitRule(undefined);
        } else if (action === 'REMOVE_ALWAYS_ALLOWED') {
          setIsAlwaysAllowed(false);
          setIsBlocked(false);
        } else if (action === 'BLOCK') {
          setIsBlocked(true);
          setIsAlwaysAllowed(false);
          setActiveLimitRule(undefined);
        } else if (action === 'UNBLOCK') {
          setIsBlocked(false);
        }
      }
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        'Could not update app policy in database.';
      Alert.alert('Policy Update Error', msg);
    } finally {
      setUpdatingPolicy(false);
    }
  };

  const handleRespondToPendingRequest = async (
    status: 'APPROVED' | 'REJECTED',
    approvalType: 'TEMPORARY' | 'PERMANENT' = 'TEMPORARY',
    durationMinutes: number = 15,
  ) => {
    if (!pendingAppRequest?.id) return;
    try {
      setRespondingRequest(true);
      const res = await apiClient.post(
        `/device/permission-request/${pendingAppRequest.id}/respond`,
        {
          status,
          approvalType: status === 'APPROVED' ? approvalType : undefined,
          durationMinutes:
            status === 'APPROVED' && approvalType === 'TEMPORARY'
              ? durationMinutes
              : undefined,
          unlockDurationMinutes:
            status === 'APPROVED' && approvalType === 'TEMPORARY'
              ? durationMinutes
              : undefined,
        },
      );
      if (res.data?.success) {
        setIsApproveModalVisible(false);
        setPendingAppRequest(null);
        await fetchAppUsageDetails(false, true);
      }
    } catch (err: any) {
      Alert.alert(
        'Request Action Failed',
        err?.response?.data?.message || 'Could not update request.',
      );
    } finally {
      setRespondingRequest(false);
    }
  };

  const handleOpenAppLimitForThisApp = () => {
    if (isSystemOrDialer) return;
    if (isAlwaysAllowed) {
      Alert.alert(
        'Always Allowed App',
        'App Time Limits cannot be set on Always Allowed apps. Remove it from Always Allowed first.',
      );
      return;
    }
    if (isBlocked) {
      Alert.alert(
        'Blocked App',
        'App Time Limits cannot be set on Blocked apps. Unblock it first to set a time limit.',
      );
      return;
    }

    navigation.navigate('AppLimits', {
      device,
      existingRule: activeLimitRule || {
        id: `limit_${Date.now()}`,
        remark: `${app.appName} Limit`,
        limitType: 'INDIVIDUAL_TIME',
        dayPreset: 'EVERY_DAY',
        customDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        totalMinutes: 60,
        individualLimits: { [app.packageName]: 60 },
        downtimeStart: '10:00 PM',
        downtimeEnd: '07:00 AM',
        geofenceEnabled: false,
        geofenceName: 'Geofence Zone',
        geofenceRadiusMeters: 200,
        apps: [app],
        targetPackages: [app.packageName],
        isActive: true,
      },
      onSaveRule: saved => {
        setActiveLimitRule(saved);
      },
    });
  };

  const chartPoints = useMemo<HourlyUsagePoint[]>(() => {
    if (selectedTab === '30D' && Array.isArray(usageData.dailyBreakdown) && usageData.dailyBreakdown.length > 0) {
      return usageData.dailyBreakdown.map(d => ({ label: d.label, minutes: d.minutes }));
    }
    if (selectedTab === '7D' && Array.isArray(usageData.weeklyBreakdown) && usageData.weeklyBreakdown.length > 0) {
      return usageData.weeklyBreakdown.map(d => ({ label: d.label, minutes: d.minutes }));
    }
    return usageData.hourlyBreakdown;
  }, [selectedTab, usageData.dailyBreakdown, usageData.weeklyBreakdown, usageData.hourlyBreakdown]);

  // Peak usage slot calculation
  const peakSlotInfo = useMemo(() => {
    let maxMins = 0;
    let maxIdx = -1;
    let maxLabel = 'None';
    chartPoints.forEach((pt, index) => {
      if (pt.minutes > maxMins) {
        maxMins = pt.minutes;
        maxIdx = index;
        maxLabel = pt.label;
      }
    });
    return { maxMins, maxIdx, maxLabel };
  }, [chartPoints]);

  const maxChartMinutes = useMemo(() => {
    const maxVal = Math.max(peakSlotInfo.maxMins, 30);
    return Math.ceil(maxVal / 15) * 15;
  }, [peakSlotInfo.maxMins]);

  // Configured daily limit in minutes (if an active time limit rule exists)
  const configuredLimitMinutes = useMemo(() => {
    if (!activeLimitRule) return null;
    if (activeLimitRule.limitType === 'INDIVIDUAL_TIME') {
      return (
        activeLimitRule.individualLimits?.[app?.packageName || ''] ||
        activeLimitRule.totalMinutes ||
        60
      );
    }
    if (activeLimitRule.limitType === 'TOTAL_TIME') {
      return activeLimitRule.totalMinutes || 60;
    }
    return null;
  }, [activeLimitRule, app?.packageName]);

  const averageSessionMinutes = useMemo(() => {
    if (usageData.launchCount <= 0 || usageData.totalMinutes <= 0) return 0;
    return Math.max(
      1,
      Math.round(usageData.totalMinutes / usageData.launchCount),
    );
  }, [usageData.launchCount, usageData.totalMinutes]);

  const avgComparisonBadge = useMemo(() => {
    const avg = usageData.dailyAverageMinutes || 0;
    const total = usageData.totalMinutes || 0;
    if (avg <= 0 && total <= 0) {
      return { text: 'No baseline yet', color: '#64748B', bg: '#F1F5F9' };
    }
    if (total > avg) {
      const diff = total - avg;
      return {
        text: `↑ +${formatDuration(diff)} vs 7d avg`,
        color: '#D97706',
        bg: '#FEF3C7',
      };
    }
    if (total < avg) {
      const diff = avg - total;
      return {
        text: `↓ -${formatDuration(diff)} vs 7d avg`,
        color: '#059669',
        bg: '#D1FAE5',
      };
    }
    return { text: '= Matches 7d avg', color: '#2563EB', bg: '#EFF6FF' };
  }, [usageData.dailyAverageMinutes, usageData.totalMinutes]);

  const activeTempCountdown = useMemo(() => {
    if (!tempUnlockUntilMs || tempUnlockUntilMs <= nowEpochMs) return null;
    const diffSec = Math.max(
      0,
      Math.floor((tempUnlockUntilMs - nowEpochMs) / 1000),
    );
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }, [tempUnlockUntilMs, nowEpochMs]);

  const statusBadge = useMemo(() => {
    if (isSystemOrDialer) {
      return {
        label: 'Priority 1 • System Protected',
        bg: '#D1FAE5',
        color: '#059669',
        icon: '🛡',
      };
    }
    if (isAlwaysAllowed) {
      return {
        label: 'Priority 2 • Always Allowed',
        bg: '#D1FAE5',
        color: '#059669',
        icon: '∞',
      };
    }
    if (activeTempCountdown) {
      return {
        label: `Temp Unlocked • ${activeTempCountdown} left`,
        bg: '#FEF3C7',
        color: '#B45309',
        icon: '⏱',
      };
    }
    if (isBlocked) {
      return {
        label: 'Priority 3 • Blocked',
        bg: '#FEE2E2',
        color: '#DC2626',
        icon: '🚫',
      };
    }
    if (activeLimitRule) {
      return {
        label: 'Priority 4 • Time Limited',
        bg: '#FEF3C7',
        color: '#D97706',
        icon: '⏱',
      };
    }
    return {
      label: 'Standard Access',
      bg: '#EFF6FF',
      color: '#2563EB',
      icon: '✓',
    };
  }, [
    isSystemOrDialer,
    isBlocked,
    isAlwaysAllowed,
    activeLimitRule,
    activeTempCountdown,
  ]);

  const selectedSlotPoint =
    selectedBarIndex !== null
      ? chartPoints[selectedBarIndex] || null
      : null;

  const avatarSize = rScale(isSmallScreen ? 48 : 56, screenWidth);
  const barWidth = rScale(isSmallScreen ? 13 : 18, screenWidth);

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Header */}
      <View
        style={[
          styles.header,
          {
            paddingHorizontal: hPad,
            paddingVertical: rScale(12, screenWidth),
            maxWidth: contentMaxWidth,
            width: '100%',
            alignSelf: 'center',
          },
        ]}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.iconBtn}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text
            style={[styles.backArrow, { fontSize: rFont(22, screenWidth) }]}
          >
            ←
          </Text>
        </TouchableOpacity>
        <Text
          style={[styles.headerTitle, { fontSize: rFont(18, screenWidth) }]}
          numberOfLines={1}
        >
          App Usage & Policy
        </Text>

        {/* Live Cache / Sync Status Pill */}
        <View
          style={[
            styles.syncBadge,
            { backgroundColor: isFromCache ? '#FEF3C7' : '#DCFCE7' },
          ]}
        >
          <View
            style={[
              styles.syncDot,
              { backgroundColor: isFromCache ? '#D97706' : '#16A34A' },
            ]}
          />
          {syncingBg && !refreshing && (
            <ActivityIndicator
              size="small"
              color="#2563EB"
              style={{ marginRight: 4 }}
            />
          )}
          <Text
            style={[
              styles.syncBadgeText,
              {
                fontSize: rFont(10.5, screenWidth),
                color: isFromCache
                  ? '#B45309'
                  : isSocketConnected
                  ? '#15803D'
                  : '#D97706',
              },
            ]}
          >
            {syncingBg
              ? 'Syncing...'
              : isFromCache
              ? 'Cached'
              : isSocketConnected
              ? 'Live • 10s'
              : 'Pull • 10s'}
          </Text>
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: hPad,
            paddingBottom: rScale(32, screenWidth),
            maxWidth: contentMaxWidth,
            width: '100%',
            alignSelf: 'center',
          },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => fetchAppUsageDetails(true, false)}
            colors={['#2563EB']}
            tintColor="#2563EB"
          />
        }
      >
        {/* App Profile Hero Card */}
        <View
          style={[
            styles.appProfileCard,
            { padding: rScale(isSmallScreen ? 13 : 16, screenWidth) },
          ]}
        >
          <View
            style={[
              styles.appAvatar,
              {
                width: avatarSize,
                height: avatarSize,
                borderRadius: rScale(16, screenWidth),
                marginRight: rScale(14, screenWidth),
                overflow: 'hidden',
              },
            ]}
          >
            {app?.appIconUrl ? (
              <Image
                source={{
                  uri: app.appIconUrl.startsWith('http')
                    ? app.appIconUrl
                    : `data:image/png;base64,${app.appIconUrl}`,
                }}
                style={{ width: '100%', height: '100%' }}
                resizeMode="cover"
              />
            ) : (
              <Text
                style={[
                  styles.appAvatarLetter,
                  { fontSize: rFont(24, screenWidth) },
                ]}
              >
                {app?.appName ? app.appName.charAt(0).toUpperCase() : '?'}
              </Text>
            )}
          </View>

          <View style={styles.appProfileInfo}>
            <Text
              style={[styles.appName, { fontSize: rFont(18, screenWidth) }]}
              numberOfLines={1}
            >
              {app?.appName || 'Unknown App'}
            </Text>
            <Text
              style={[styles.packageText, { fontSize: rFont(12, screenWidth) }]}
              numberOfLines={1}
            >
              {app?.packageName}
            </Text>

            <View
              style={[styles.statusPill, { backgroundColor: statusBadge.bg }]}
            >
              <Text
                style={[
                  styles.statusText,
                  {
                    color: statusBadge.color,
                    fontSize: rFont(11.5, screenWidth),
                  },
                ]}
              >
                {statusBadge.icon} {statusBadge.label}
              </Text>
            </View>
          </View>
        </View>

        {/* Live Pending App Access Request Alert Banner (if Child requested access for this app) */}
        {pendingAppRequest && (
          <View
            style={[
              styles.pendingRequestBanner,
              { padding: rScale(14, screenWidth) },
            ]}
          >
            <View style={styles.pendingBannerTop}>
              <View style={styles.pendingPulseDot} />
              <Text
                style={[
                  styles.pendingBannerTitle,
                  { fontSize: rFont(13.5, screenWidth) },
                ]}
              >
                Child requested permission to open {app?.appName}
              </Text>
            </View>
            <Text
              style={[
                styles.pendingBannerSub,
                { fontSize: rFont(11.5, screenWidth) },
              ]}
            >
              Approve temporarily (15m–2h) or permanently (Always Allowed), or
              reject to keep blocked.
            </Text>
            <View style={styles.pendingBannerActions}>
              <TouchableOpacity
                disabled={respondingRequest}
                onPress={() => handleRespondToPendingRequest('REJECTED')}
                style={styles.pendingRejectBtn}
              >
                <Text
                  style={[
                    styles.pendingRejectText,
                    { fontSize: rFont(12, screenWidth) },
                  ]}
                >
                  Reject
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={respondingRequest}
                onPress={() => {
                  setSelectedApprovalType('TEMPORARY');
                  setSelectedDurationMinutes(15);
                  setIsApproveModalVisible(true);
                }}
                style={styles.pendingApproveBtn}
              >
                <Text
                  style={[
                    styles.pendingApproveText,
                    { fontSize: rFont(12, screenWidth) },
                  ]}
                >
                  Approve Access
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Single Effective Policy Controls */}
        {!isSystemOrDialer && (
          <View
            style={[
              styles.card,
              { padding: rScale(isSmallScreen ? 12 : 14, screenWidth) },
            ]}
          >
            <Text
              style={[
                styles.cardSubLabel,
                {
                  fontSize: rFont(12.5, screenWidth),
                  marginBottom: rScale(10, screenWidth),
                },
              ]}
            >
              Single Effective Policy Control (Only 1 policy active at a time)
            </Text>

            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {/* Priority 2: Always Allowed Button */}
              <TouchableOpacity
                disabled={
                  updatingPolicy || isBlocked || Boolean(activeLimitRule)
                }
                onPress={() =>
                  handlePolicyAction(
                    isAlwaysAllowed
                      ? 'REMOVE_ALWAYS_ALLOWED'
                      : 'ADD_ALWAYS_ALLOWED',
                  )
                }
                style={{
                  flex: 1,
                  minWidth: 100,
                  paddingVertical: 10,
                  paddingHorizontal: 10,
                  borderRadius: 12,
                  backgroundColor:
                    isBlocked || activeLimitRule
                      ? '#F3F4F6'
                      : isAlwaysAllowed
                      ? '#059669'
                      : '#ECFDF5',
                  alignItems: 'center',
                  opacity: isBlocked || activeLimitRule ? 0.5 : 1,
                }}
              >
                <Text
                  style={{
                    fontSize: rFont(12, screenWidth),
                    fontWeight: '700',
                    color:
                      isBlocked || activeLimitRule
                        ? '#9CA3AF'
                        : isAlwaysAllowed
                        ? '#FFFFFF'
                        : '#059669',
                  }}
                >
                  {isAlwaysAllowed
                    ? '∞ Always (Remove)'
                    : isBlocked || activeLimitRule
                    ? '🔒 ∞ Always'
                    : '∞ Always Allowed'}
                </Text>
              </TouchableOpacity>

              {/* Priority 3: Blocked Button */}
              <TouchableOpacity
                disabled={
                  updatingPolicy ||
                  isAlwaysAllowed ||
                  Boolean(activeLimitRule)
                }
                onPress={() =>
                  handlePolicyAction(isBlocked ? 'UNBLOCK' : 'BLOCK')
                }
                style={{
                  flex: 1,
                  minWidth: 100,
                  paddingVertical: 10,
                  paddingHorizontal: 10,
                  borderRadius: 12,
                  backgroundColor:
                    isAlwaysAllowed || activeLimitRule
                      ? '#F3F4F6'
                      : isBlocked
                      ? '#DC2626'
                      : '#FEE2E2',
                  alignItems: 'center',
                  opacity: isAlwaysAllowed || activeLimitRule ? 0.5 : 1,
                }}
              >
                <Text
                  style={{
                    fontSize: rFont(12, screenWidth),
                    fontWeight: '700',
                    color:
                      isAlwaysAllowed || activeLimitRule
                        ? '#9CA3AF'
                        : isBlocked
                        ? '#FFFFFF'
                        : '#DC2626',
                  }}
                >
                  {isBlocked
                    ? '🚫 Blocked (Unblock)'
                    : isAlwaysAllowed || activeLimitRule
                    ? '🔒 🚫 Block'
                    : '🚫 Block App'}
                </Text>
              </TouchableOpacity>

              {/* Priority 4: App Limit Button */}
              <TouchableOpacity
                disabled={updatingPolicy || isAlwaysAllowed || isBlocked}
                onPress={handleOpenAppLimitForThisApp}
                style={{
                  flex: 1,
                  minWidth: 100,
                  paddingVertical: 10,
                  paddingHorizontal: 10,
                  borderRadius: 12,
                  backgroundColor:
                    isAlwaysAllowed || isBlocked
                      ? '#F3F4F6'
                      : activeLimitRule
                      ? '#D97706'
                      : '#FEF3C7',
                  alignItems: 'center',
                  opacity: isAlwaysAllowed || isBlocked ? 0.5 : 1,
                }}
              >
                <Text
                  style={{
                    fontSize: rFont(12, screenWidth),
                    fontWeight: '700',
                    color:
                      isAlwaysAllowed || isBlocked
                        ? '#9CA3AF'
                        : activeLimitRule
                        ? '#FFFFFF'
                        : '#D97706',
                  }}
                >
                  {activeLimitRule
                    ? '⏱ Limit Active (Edit)'
                    : isAlwaysAllowed || isBlocked
                    ? '🔒 ⏱ Limit'
                    : '⏱ Set Limit'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Date Range Selector Tabs */}
        <View style={styles.dateSegmentBar}>
          <TouchableOpacity
            style={[
              styles.dateTab,
              { paddingVertical: rScale(8, screenWidth) },
              selectedTab === 'TODAY' && styles.dateTabActive,
            ]}
            onPress={() => {
              setSelectedBarIndex(null);
              setSelectedTab('TODAY');
            }}
          >
            <Text
              style={[
                styles.dateTabText,
                { fontSize: rFont(isSmallScreen ? 11 : 12.5, screenWidth) },
                selectedTab === 'TODAY' && styles.dateTabTextActive,
              ]}
              numberOfLines={1}
            >
              Today
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.dateTab,
              { paddingVertical: rScale(8, screenWidth) },
              selectedTab === 'YESTERDAY' && styles.dateTabActive,
            ]}
            onPress={() => {
              setSelectedBarIndex(null);
              setSelectedTab('YESTERDAY');
            }}
          >
            <Text
              style={[
                styles.dateTabText,
                { fontSize: rFont(isSmallScreen ? 11 : 12.5, screenWidth) },
                selectedTab === 'YESTERDAY' && styles.dateTabTextActive,
              ]}
              numberOfLines={1}
            >
              Yesterday
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.dateTab,
              { paddingVertical: rScale(8, screenWidth) },
              selectedTab === '7D' && styles.dateTabActive,
            ]}
            onPress={() => {
              setSelectedBarIndex(null);
              setSelectedTab('7D');
            }}
          >
            <Text
              style={[
                styles.dateTabText,
                { fontSize: rFont(isSmallScreen ? 11 : 12.5, screenWidth) },
                selectedTab === '7D' && styles.dateTabTextActive,
              ]}
              numberOfLines={1}
            >
              7 Days
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.dateTab,
              { paddingVertical: rScale(8, screenWidth) },
              selectedTab === '30D' && styles.dateTabActive,
            ]}
            onPress={() => {
              setSelectedBarIndex(null);
              setSelectedTab('30D');
            }}
          >
            <Text
              style={[
                styles.dateTabText,
                { fontSize: rFont(isSmallScreen ? 11 : 12.5, screenWidth) },
                selectedTab === '30D' && styles.dateTabTextActive,
              ]}
              numberOfLines={1}
            >
              1 Month
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.dateTab,
              { paddingVertical: rScale(8, screenWidth) },
              selectedTab === 'CUSTOM' && styles.dateTabActive,
            ]}
            onPress={() => {
              setSelectedBarIndex(null);
              setSelectedTab('CUSTOM');
              setIsCalendarVisible(true);
            }}
          >
            <Text
              style={[
                styles.dateTabText,
                { fontSize: rFont(isSmallScreen ? 11 : 12.5, screenWidth) },
                selectedTab === 'CUSTOM' && styles.dateTabTextActive,
              ]}
              numberOfLines={1}
            >
              {selectedTab === 'CUSTOM'
                ? customDate.toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                  })
                : 'Calendar'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* EYE-CATCHING INTERACTIVE USAGE GRAPH CARD */}
        <View
          style={[
            styles.card,
            { padding: rScale(isSmallScreen ? 13 : 16, screenWidth) },
          ]}
        >
          <View style={styles.chartHeaderRow}>
            <View style={styles.flexShrinkWrap}>
              <Text
                style={[
                  styles.cardSubLabel,
                  { fontSize: rFont(12.5, screenWidth) },
                ]}
                numberOfLines={1}
              >
                Screen Time •{' '}
                {selectedTab === '30D'
                  ? 'Last 30 Days'
                  : selectedTab === '7D'
                  ? 'Last 7 Days'
                  : formatDisplayDate(resolvedDate)}
              </Text>
              <View style={styles.heroDurationRow}>
                <Text
                  style={[
                    styles.totalDurationHero,
                    { fontSize: rFont(28, screenWidth) },
                  ]}
                >
                  {formatDurationFromSeconds(
                    usageData.totalSeconds ?? usageData.totalMinutes * 60,
                  )}
                </Text>

                {/* vs 7-Day Average Insight Pill */}
                <View
                  style={[
                    styles.comparisonPill,
                    { backgroundColor: avgComparisonBadge.bg },
                  ]}
                >
                  <Text
                    style={[
                      styles.comparisonPillText,
                      {
                        color: avgComparisonBadge.color,
                        fontSize: rFont(10.8, screenWidth),
                      },
                    ]}
                  >
                    {avgComparisonBadge.text}
                  </Text>
                </View>
              </View>
            </View>

            {selectedTab === 'CUSTOM' ? (
              <TouchableOpacity
                style={styles.changeDateChip}
                onPress={() => setIsCalendarVisible(true)}
              >
                <Text
                  style={[
                    styles.changeDateText,
                    { fontSize: rFont(12, screenWidth) },
                  ]}
                >
                  📅 Change Date
                </Text>
              </TouchableOpacity>
            ) : (
              <Text
                style={{
                  color: '#9CA3AF',
                  fontSize: rFont(10.5, screenWidth),
                  fontWeight: '600',
                }}
              >
                Synced {lastSyncedTimeText}
              </Text>
            )}
          </View>

          {/* Daily Limit Visual Progress Bar (when an App Time Limit is configured) */}
          {configuredLimitMinutes !== null && configuredLimitMinutes > 0 && (
            <View style={styles.limitProgressBox}>
              <View style={styles.limitProgressHeader}>
                <Text
                  style={[
                    styles.limitProgressLabel,
                    { fontSize: rFont(11.5, screenWidth) },
                  ]}
                >
                  ⏱ Daily Limit Usage:{' '}
                  {formatDurationFromSeconds(
                    usageData.totalSeconds ?? usageData.totalMinutes * 60,
                  )}{' '}
                  /{' '}
                  {formatDuration(configuredLimitMinutes)}
                </Text>
                <Text
                  style={[
                    styles.limitProgressPercent,
                    {
                      fontSize: rFont(11.5, screenWidth),
                      color:
                        (usageData.totalSeconds ??
                          usageData.totalMinutes * 60) >=
                        configuredLimitMinutes * 60
                          ? '#DC2626'
                          : '#2563EB',
                    },
                  ]}
                >
                  {Math.min(
                    100,
                    Math.round(
                      ((usageData.totalSeconds ?? usageData.totalMinutes * 60) /
                        (configuredLimitMinutes * 60)) *
                        100,
                    ),
                  )}
                  %
                </Text>
              </View>
              <View style={styles.limitProgressTrack}>
                <View
                  style={[
                    styles.limitProgressFill,
                    {
                      width: `${Math.min(
                        100,
                        Math.round(
                          ((usageData.totalSeconds ??
                            usageData.totalMinutes * 60) /
                            (configuredLimitMinutes * 60)) *
                            100,
                        ),
                      )}%`,
                      backgroundColor:
                        (usageData.totalSeconds ??
                          usageData.totalMinutes * 60) >=
                        configuredLimitMinutes * 60
                          ? '#EF4444'
                          : (usageData.totalSeconds ??
                              usageData.totalMinutes * 60) >=
                            configuredLimitMinutes * 60 * 0.8
                          ? '#F59E0B'
                          : '#2563EB',
                    },
                  ]}
                />
              </View>
            </View>
          )}

          {/* Chart Type Toggle (Bar / Trend) + Interactive Selected Bar Tooltip Banner */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 10,
              gap: 8,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Activity size={14} color="#2563EB" />
              <Text
                style={{
                  fontSize: rFont(12, screenWidth),
                  fontWeight: '700',
                  color: '#334155',
                }}
              >
                {selectedTab === '30D' || selectedTab === '7D'
                  ? 'Daily Usage Breakdown'
                  : 'Hourly Usage Breakdown'}
              </Text>
              {selectedTab === 'TODAY' &&
                isDeviceActive &&
                currentAppPackage === app.packageName && (
                  <View
                    style={{
                      backgroundColor: '#DCFCE7',
                      paddingHorizontal: 7,
                      paddingVertical: 2,
                      borderRadius: 999,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: rFont(10, screenWidth),
                        fontWeight: '800',
                        color: '#15803D',
                      }}
                    >
                      ● LIVE
                    </Text>
                  </View>
                )}
            </View>

            <View
              style={{
                flexDirection: 'row',
                backgroundColor: '#F1F5F9',
                borderRadius: 10,
                padding: 3,
                gap: 2,
              }}
            >
              <TouchableOpacity
                onPress={() => setChartType('BAR')}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: 9,
                  paddingVertical: 4,
                  borderRadius: 8,
                  backgroundColor:
                    chartType === 'BAR' ? '#FFFFFF' : 'transparent',
                }}
              >
                <BarChart3
                  size={13}
                  color={chartType === 'BAR' ? '#2563EB' : '#64748B'}
                />
                <Text
                  style={{
                    fontSize: rFont(11, screenWidth),
                    fontWeight: '700',
                    color: chartType === 'BAR' ? '#2563EB' : '#64748B',
                  }}
                >
                  Bar
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setChartType('LINE')}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: 9,
                  paddingVertical: 4,
                  borderRadius: 8,
                  backgroundColor:
                    chartType === 'LINE' ? '#FFFFFF' : 'transparent',
                }}
              >
                <TrendingUp
                  size={13}
                  color={chartType === 'LINE' ? '#2563EB' : '#64748B'}
                />
                <Text
                  style={{
                    fontSize: rFont(11, screenWidth),
                    fontWeight: '700',
                    color: chartType === 'LINE' ? '#2563EB' : '#64748B',
                  }}
                >
                  Trend
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.interactiveTooltipBar}>
            {selectedSlotPoint ? (
              <View style={styles.tooltipActiveRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Clock size={13} color="#1E40AF" />
                  <Text
                    style={[
                      styles.tooltipTitle,
                      { fontSize: rFont(12, screenWidth) },
                    ]}
                  >
                    {selectedSlotPoint.label} Window:{' '}
                    <Text style={{ fontWeight: '800', color: '#1E40AF' }}>
                      {formatDuration(selectedSlotPoint.minutes)}
                    </Text>
                  </Text>
                </View>
                <Text
                  style={[
                    styles.tooltipShare,
                    { fontSize: rFont(11.5, screenWidth) },
                  ]}
                >
                  {usageData.totalMinutes > 0
                    ? `${Math.round(
                        (selectedSlotPoint.minutes / usageData.totalMinutes) *
                          100,
                      )}% of day`
                    : '0% of day'}
                </Text>
              </View>
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Flame size={13} color="#D97706" />
                <Text
                  style={[
                    styles.tooltipHintText,
                    { fontSize: rFont(11.5, screenWidth) },
                  ]}
                >
                  Tap any {chartType === 'BAR' ? 'bar' : 'point'} below to inspect{' '}
                  {selectedTab === '30D' || selectedTab === '7D'
                    ? 'daily'
                    : 'hourly'}{' '}
                  usage
                </Text>
              </View>
            )}
          </View>

          {loading ? (
            <View
              style={[styles.chartLoader, { height: rScale(165, screenWidth) }]}
            >
              <ActivityIndicator color="#2563EB" />
            </View>
          ) : (
            <View style={{ paddingTop: 10, paddingBottom: 4 }}>
              {chartType === 'BAR' ? (
                <BarChart
                  data={chartPoints.map((point, idx) => {
                    const isPeak =
                      point.minutes > 0 && idx === peakSlotInfo.maxIdx;
                    const isSelected = selectedBarIndex === idx;
                    const frontColor =
                      point.minutes <= 0
                        ? '#E2E8F0'
                        : isSelected
                          ? '#1D4ED8'
                          : isPeak
                            ? '#F59E0B'
                            : '#3B82F6';
                    return {
                      value: point.minutes,
                      label: point.label,
                      frontColor,
                      onPress: () =>
                        setSelectedBarIndex(prev => (prev === idx ? null : idx)),
                      topLabelComponent: () =>
                        point.minutes > 0 ? (
                          <Text
                            style={{
                              fontSize: rFont(9, screenWidth),
                              fontWeight: isPeak || isSelected ? '800' : '600',
                              color: isPeak
                                ? '#D97706'
                                : isSelected
                                  ? '#1D4ED8'
                                  : '#475569',
                              marginBottom: 2,
                            }}
                            numberOfLines={1}
                          >
                            {point.minutes}m
                          </Text>
                        ) : null,
                    };
                  })}
                  width={Math.max(220, screenWidth - 96)}
                  height={rScale(145, screenWidth)}
                  barWidth={
                    selectedTab === '30D'
                      ? 18
                      : selectedTab === '7D'
                        ? 26
                        : Math.max(22, Math.floor((screenWidth - 140) / Math.max(chartPoints.length, 6)) - 10)
                  }
                  spacing={selectedTab === '30D' ? 14 : 16}
                  initialSpacing={10}
                  roundedTop
                  roundedBottom={false}
                  noOfSections={3}
                  maxValue={Math.max(10, maxChartMinutes)}
                  yAxisThickness={0}
                  xAxisThickness={1}
                  xAxisColor="#E2E8F0"
                  rulesType="dashed"
                  rulesColor="#E2E8F0"
                  yAxisTextStyle={{
                    fontSize: rFont(10, screenWidth),
                    color: '#64748B',
                  }}
                  xAxisLabelTextStyle={{
                    fontSize: rFont(isSmallScreen ? 8.5 : 10, screenWidth),
                    color: '#64748B',
                    fontWeight: '600',
                  }}
                  formatYLabel={val => `${Math.round(Number(val))}m`}
                  isAnimated
                  animationDuration={350}
                />
              ) : (
                <LineChart
                  data={chartPoints.map((point, idx) => ({
                    value: point.minutes,
                    label: point.label,
                    dataPointColor:
                      idx === peakSlotInfo.maxIdx && point.minutes > 0
                        ? '#F59E0B'
                        : '#2563EB',
                    onPress: () =>
                      setSelectedBarIndex(prev => (prev === idx ? null : idx)),
                  }))}
                  width={Math.max(220, screenWidth - 96)}
                  height={rScale(145, screenWidth)}
                  spacing={
                    selectedTab === '30D'
                      ? 28
                      : Math.max(36, Math.floor((screenWidth - 110) / Math.max(chartPoints.length, 5)))
                  }
                  initialSpacing={16}
                  color="#2563EB"
                  thickness={2.5}
                  areaChart
                  startFillColor="rgba(59, 130, 246, 0.24)"
                  endFillColor="rgba(59, 130, 246, 0.02)"
                  startOpacity={0.9}
                  endOpacity={0.1}
                  dataPointsRadius={4}
                  noOfSections={3}
                  maxValue={Math.max(10, maxChartMinutes)}
                  yAxisThickness={0}
                  xAxisThickness={1}
                  xAxisColor="#E2E8F0"
                  rulesType="dashed"
                  rulesColor="#E2E8F0"
                  yAxisTextStyle={{
                    fontSize: rFont(10, screenWidth),
                    color: '#64748B',
                  }}
                  xAxisLabelTextStyle={{
                    fontSize: rFont(isSmallScreen ? 8.5 : 10, screenWidth),
                    color: '#64748B',
                    fontWeight: '600',
                  }}
                  formatYLabel={val => `${Math.round(Number(val))}m`}
                  curved
                  isAnimated
                  animationDuration={350}
                />
              )}
            </View>
          )}

          {/* Graph Color Legend */}
          <View style={styles.chartLegendRow}>
            <View style={styles.legendChip}>
              <View
                style={[styles.legendDot, { backgroundColor: '#60A5FA' }]}
              />
              <Text
                style={[
                  styles.legendChipText,
                  { fontSize: rFont(10.5, screenWidth) },
                ]}
              >
                Light
              </Text>
            </View>
            <View style={styles.legendChip}>
              <View
                style={[styles.legendDot, { backgroundColor: '#2563EB' }]}
              />
              <Text
                style={[
                  styles.legendChipText,
                  { fontSize: rFont(10.5, screenWidth) },
                ]}
              >
                High
              </Text>
            </View>
            <View style={styles.legendChip}>
              <View
                style={[styles.legendDot, { backgroundColor: '#F59E0B' }]}
              />
              <Text
                style={[
                  styles.legendChipText,
                  { fontSize: rFont(10.5, screenWidth) },
                ]}
              >
                🔥 Peak Slot
              </Text>
            </View>
          </View>
        </View>

        {/* 4-Grid Modern Analytics Metrics */}
        <View style={styles.metricsGrid}>
          <View
            style={[styles.metricBox, { padding: rScale(13, screenWidth) }]}
          >
            <Text
              style={[
                styles.metricLabel,
                { fontSize: rFont(12, screenWidth) },
              ]}
            >
              🚀 App Opens
            </Text>
            <Text
              style={[
                styles.metricValue,
                { fontSize: rFont(19, screenWidth) },
              ]}
            >
              {usageData.launchCount}x
            </Text>
          </View>

          <View
            style={[styles.metricBox, { padding: rScale(13, screenWidth) }]}
          >
            <Text
              style={[
                styles.metricLabel,
                { fontSize: rFont(12, screenWidth) },
              ]}
            >
              📊 7-Day Average
            </Text>
            <Text
              style={[
                styles.metricValue,
                { fontSize: rFont(19, screenWidth) },
              ]}
            >
              {formatDuration(usageData.dailyAverageMinutes)}
            </Text>
          </View>

          <View
            style={[styles.metricBox, { padding: rScale(13, screenWidth) }]}
          >
            <Text
              style={[
                styles.metricLabel,
                { fontSize: rFont(12, screenWidth) },
              ]}
            >
              🔥 Peak Window
            </Text>
            <Text
              style={[
                styles.metricValue,
                { fontSize: rFont(17, screenWidth) },
              ]}
              numberOfLines={1}
            >
              {peakSlotInfo.maxMins > 0 ? peakSlotInfo.maxLabel : 'No Peak'}
            </Text>
          </View>

          <View
            style={[styles.metricBox, { padding: rScale(13, screenWidth) }]}
          >
            <Text
              style={[
                styles.metricLabel,
                { fontSize: rFont(12, screenWidth) },
              ]}
            >
              ⏱ Avg Session
            </Text>
            <Text
              style={[
                styles.metricValue,
                { fontSize: rFont(19, screenWidth) },
              ]}
            >
              {formatDuration(averageSessionMinutes)}
            </Text>
          </View>
        </View>

        <Text
          style={[styles.sectionTitle, { fontSize: rFont(13.5, screenWidth) }]}
        >
          App Details & Active Policy
        </Text>
        <View
          style={[
            styles.card,
            { padding: rScale(isSmallScreen ? 13 : 16, screenWidth) },
          ]}
        >
          <View style={styles.detailRow}>
            <Text
              style={[styles.detailKey, { fontSize: rFont(14, screenWidth) }]}
            >
              Installed On
            </Text>
            <Text
              style={[styles.detailVal, { fontSize: rFont(14, screenWidth) }]}
            >
              {app?.installedAt
                ? new Date(app.installedAt).toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  })
                : 'N/A'}
            </Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.detailRow}>
            <Text
              style={[styles.detailKey, { fontSize: rFont(14, screenWidth) }]}
            >
              Last Active
            </Text>
            <Text
              style={[styles.detailVal, { fontSize: rFont(14, screenWidth) }]}
            >
              {usageData.lastUsedAt
                ? new Date(usageData.lastUsedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : 'No activity recorded'}
            </Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.detailRow}>
            <Text
              style={[styles.detailKey, { fontSize: rFont(14, screenWidth) }]}
            >
              Effective Policy
            </Text>
            <Text
              style={[
                styles.detailVal,
                { fontSize: rFont(14, screenWidth), color: statusBadge.color },
              ]}
            >
              {isSystemOrDialer
                ? '🛡 System Protected (Always Allowed)'
                : isAlwaysAllowed
                ? '∞ Always Allowed (Priority 2)'
                : activeTempCountdown
                ? `⏱ Temp Unlocked (${activeTempCountdown} left)`
                : isBlocked
                ? '🚫 Blocked by Parent (Priority 3)'
                : activeLimitRule
                ? activeLimitRule.limitType === 'DOWNTIME'
                  ? `⏱ Downtime (${activeLimitRule.downtimeStart} - ${activeLimitRule.downtimeEnd})`
                  : `⏱ Daily Limit (${formatDuration(
                      configuredLimitMinutes || 60,
                    )})`
                : '✓ Standard Access'}
            </Text>
          </View>
        </View>

        <Text
          style={[styles.sectionTitle, { fontSize: rFont(13.5, screenWidth) }]}
        >
          Usage Timeline Sessions ({usageData.sessions.length})
        </Text>
        <View
          style={[
            styles.card,
            { padding: rScale(isSmallScreen ? 13 : 16, screenWidth) },
          ]}
        >
          {usageData.sessions.length === 0 ? (
            <Text
              style={[
                styles.emptySessionText,
                { fontSize: rFont(13.5, screenWidth) },
              ]}
            >
              No usage sessions recorded for {formatDisplayDate(resolvedDate)}.
            </Text>
          ) : (
            usageData.sessions.map((session, idx) => {
              const sessionSharePercent =
                usageData.totalMinutes > 0
                  ? Math.min(
                      100,
                      Math.max(
                        8,
                        Math.round(
                          (session.durationMinutes / usageData.totalMinutes) *
                            100,
                        ),
                      ),
                    )
                  : 15;

              return (
                <View key={session.id || String(idx)}>
                  {idx > 0 && <View style={styles.divider} />}
                  <View style={styles.sessionRow}>
                    <View style={styles.sessionDot} />
                    <View style={styles.flexShrinkWrap}>
                      <Text
                        style={[
                          styles.sessionTime,
                          { fontSize: rFont(14, screenWidth) },
                        ]}
                        numberOfLines={1}
                      >
                        {session.startTime} – {session.endTime}
                      </Text>
                      <View style={styles.sessionMiniBarTrack}>
                        <View
                          style={[
                            styles.sessionMiniBarFill,
                            { width: `${sessionSharePercent}%` },
                          ]}
                        />
                      </View>
                    </View>
                    <View style={styles.sessionDurPill}>
                      <Text
                        style={[
                          styles.sessionDur,
                          { fontSize: rFont(13, screenWidth) },
                        ]}
                      >
                        {session.durationSeconds != null
                          ? formatDurationFromSeconds(session.durationSeconds)
                          : formatDuration(session.durationMinutes)}
                      </Text>
                    </View>
                  </View>
                </View>
              );
            })
          )}
        </View>
      </ScrollView>

      {/* Date Picker Modal */}
      <Modal
        visible={isCalendarVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsCalendarVisible(false)}
      >
        <View
          style={[
            styles.modalBackdrop,
            { paddingHorizontal: rScale(20, screenWidth) },
          ]}
        >
          <View
            style={[
              styles.calendarCard,
              {
                padding: rScale(20, screenWidth),
                maxWidth: isTablet ? 460 : undefined,
              },
            ]}
          >
            <Text
              style={[
                styles.calendarTitle,
                { fontSize: rFont(18, screenWidth) },
              ]}
            >
              Select Date
            </Text>
            <Text
              style={[
                styles.calendarSubtitle,
                { fontSize: rFont(12.5, screenWidth) },
              ]}
            >
              Choose a day from the last 14 days (instant cached playback)
            </Text>

            <View style={styles.dateGrid}>
              {recentCalendarDays.map(dayObj => {
                const isSelected =
                  formatDateIso(dayObj) === formatDateIso(customDate);
                return (
                  <TouchableOpacity
                    key={formatDateIso(dayObj)}
                    style={[
                      styles.dateChip,
                      {
                        width: isSmallScreen ? '23%' : '22%',
                        paddingVertical: rScale(10, screenWidth),
                      },
                      isSelected && styles.dateChipActive,
                    ]}
                    onPress={() => {
                      setCustomDate(dayObj);
                      setSelectedTab('CUSTOM');
                      setIsCalendarVisible(false);
                    }}
                  >
                    <Text
                      style={[
                        styles.dateChipDay,
                        { fontSize: rFont(11, screenWidth) },
                        isSelected && styles.dateChipTextActive,
                      ]}
                    >
                      {dayObj.toLocaleDateString('en-US', { weekday: 'short' })}
                    </Text>
                    <Text
                      style={[
                        styles.dateChipNum,
                        { fontSize: rFont(15, screenWidth) },
                        isSelected && styles.dateChipTextActive,
                      ]}
                    >
                      {dayObj.getDate()}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TouchableOpacity
              style={styles.closeModalBtn}
              onPress={() => setIsCalendarVisible(false)}
            >
              <Text
                style={[
                  styles.closeModalText,
                  { fontSize: rFont(15, screenWidth) },
                ]}
              >
                Cancel
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Inline Approval Modal (Option A: Temporary vs Option B: Permanent) */}
      <Modal
        visible={isApproveModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsApproveModalVisible(false)}
      >
        <View
          style={[
            styles.modalBackdrop,
            { paddingHorizontal: rScale(20, screenWidth) },
          ]}
        >
          <View
            style={[
              styles.calendarCard,
              {
                padding: rScale(20, screenWidth),
                maxWidth: isTablet ? 460 : undefined,
              },
            ]}
          >
            <Text
              style={{
                color: '#0F172A',
                fontSize: rFont(17, screenWidth),
                fontWeight: '800',
                marginBottom: 12,
              }}
            >
              Approve Access • {app?.appName}
            </Text>

            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => setSelectedApprovalType('TEMPORARY')}
              style={{
                padding: rScale(13, screenWidth),
                borderRadius: 14,
                borderWidth: 1.5,
                borderColor:
                  selectedApprovalType === 'TEMPORARY' ? '#2563EB' : '#E2E8F0',
                backgroundColor:
                  selectedApprovalType === 'TEMPORARY'
                    ? '#EFF6FF'
                    : 'transparent',
                marginBottom: 12,
              }}
            >
              <Text
                style={{
                  color: '#0F172A',
                  fontSize: rFont(14, screenWidth),
                  fontWeight: '700',
                }}
              >
                ⏱ Option A: Temporary Access
              </Text>
              <Text
                style={{
                  color: '#64748B',
                  fontSize: rFont(11.5, screenWidth),
                  marginTop: 3,
                }}
              >
                Unlocks temporarily and automatically restores BLOCK when time
                expires.
              </Text>
              {selectedApprovalType === 'TEMPORARY' && (
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    gap: 8,
                    marginTop: 10,
                  }}
                >
                  {(
                    [
                      { mins: 1, label: '1m' },
                      { mins: 15, label: '15m' },
                      { mins: 30, label: '30m' },
                      { mins: 60, label: '1h' },
                      { mins: 120, label: '2h' },
                    ] as const
                  ).map(opt => {
                    const active = selectedDurationMinutes === opt.mins;
                    return (
                      <TouchableOpacity
                        key={opt.mins}
                        onPress={() => setSelectedDurationMinutes(opt.mins)}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 9,
                          backgroundColor: active ? '#2563EB' : '#E2E8F0',
                        }}
                      >
                        <Text
                          style={{
                            color: active ? '#FFFFFF' : '#334155',
                            fontSize: rFont(12, screenWidth),
                            fontWeight: '700',
                          }}
                        >
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => setSelectedApprovalType('PERMANENT')}
              style={{
                padding: rScale(13, screenWidth),
                borderRadius: 14,
                borderWidth: 1.5,
                borderColor:
                  selectedApprovalType === 'PERMANENT' ? '#059669' : '#E2E8F0',
                backgroundColor:
                  selectedApprovalType === 'PERMANENT'
                    ? '#ECFDF5'
                    : 'transparent',
                marginBottom: 16,
              }}
            >
              <Text
                style={{
                  color: '#0F172A',
                  fontSize: rFont(14, screenWidth),
                  fontWeight: '700',
                }}
              >
                ∞ Option B: Permanent Access
              </Text>
              <Text
                style={{
                  color: '#64748B',
                  fontSize: rFont(11.5, screenWidth),
                  marginTop: 3,
                }}
              >
                Moves {app?.appName} to Always Allowed (∞ Priority 2).
              </Text>
            </TouchableOpacity>

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                onPress={() => setIsApproveModalVisible(false)}
                style={{
                  flex: 1,
                  paddingVertical: 11,
                  borderRadius: 12,
                  backgroundColor: '#F1F5F9',
                  alignItems: 'center',
                }}
              >
                <Text
                  style={{
                    color: '#334155',
                    fontSize: rFont(13.5, screenWidth),
                    fontWeight: '700',
                  }}
                >
                  Cancel
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                disabled={respondingRequest}
                onPress={() =>
                  handleRespondToPendingRequest(
                    'APPROVED',
                    selectedApprovalType,
                    selectedDurationMinutes,
                  )
                }
                style={{
                  flex: 1.4,
                  paddingVertical: 11,
                  borderRadius: 12,
                  backgroundColor:
                    selectedApprovalType === 'PERMANENT'
                      ? '#059669'
                      : '#2563EB',
                  alignItems: 'center',
                }}
              >
                <Text
                  style={{
                    color: '#FFFFFF',
                    fontSize: rFont(13.5, screenWidth),
                    fontWeight: '700',
                  }}
                >
                  Confirm Approval
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F3F4F6',
  },
  flexShrinkWrap: {
    flex: 1,
    flexShrink: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  iconBtn: {
    padding: 4,
  },
  backArrow: {
    color: '#111827',
    fontWeight: '600',
  },
  headerTitle: {
    fontWeight: '700',
    color: '#111827',
    flex: 1,
    marginLeft: 10,
  },
  syncBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    gap: 5,
  },
  syncDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  syncBadgeText: {
    fontWeight: '800',
  },
  scrollContent: {
    flexGrow: 1,
  },
  appProfileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    marginBottom: 14,
  },
  appAvatar: {
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  appAvatarLetter: {
    fontWeight: '800',
    color: '#2563EB',
  },
  appProfileInfo: {
    flex: 1,
  },
  appName: {
    fontWeight: '700',
    color: '#111827',
  },
  packageText: {
    color: '#6B7280',
    marginTop: 2,
    marginBottom: 8,
  },
  statusPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  statusText: {
    fontWeight: '700',
  },
  pendingRequestBanner: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#FECACA',
    borderRadius: 18,
    marginBottom: 14,
  },
  pendingBannerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pendingPulseDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: '#EF4444',
  },
  pendingBannerTitle: {
    fontWeight: '800',
    color: '#991B1B',
    flex: 1,
  },
  pendingBannerSub: {
    color: '#B91C1C',
    marginTop: 4,
    marginBottom: 10,
  },
  pendingBannerActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  pendingRejectBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  pendingRejectText: {
    color: '#DC2626',
    fontWeight: '700',
  },
  pendingApproveBtn: {
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#2563EB',
  },
  pendingApproveText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  dateSegmentBar: {
    flexDirection: 'row',
    backgroundColor: '#E5E7EB',
    borderRadius: 22,
    padding: 3,
    marginBottom: 14,
  },
  dateTab: {
    flex: 1,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  dateTabActive: {
    backgroundColor: '#FFFFFF',
    elevation: 1,
  },
  dateTabText: {
    fontWeight: '600',
    color: '#6B7280',
  },
  dateTabTextActive: {
    color: '#2563EB',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    marginBottom: 14,
  },
  chartHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
    gap: 8,
  },
  cardSubLabel: {
    color: '#6B7280',
    fontWeight: '500',
  },
  heroDurationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 2,
  },
  totalDurationHero: {
    fontWeight: '800',
    color: '#111827',
  },
  comparisonPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  comparisonPillText: {
    fontWeight: '700',
  },
  changeDateChip: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
  },
  changeDateText: {
    fontWeight: '600',
    color: '#2563EB',
  },
  limitProgressBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  limitProgressHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  limitProgressLabel: {
    color: '#334155',
    fontWeight: '600',
  },
  limitProgressPercent: {
    fontWeight: '800',
  },
  limitProgressTrack: {
    height: 7,
    borderRadius: 4,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
  },
  limitProgressFill: {
    height: '100%',
    borderRadius: 4,
  },
  interactiveTooltipBar: {
    backgroundColor: '#EFF6FF',
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 7,
    marginBottom: 10,
  },
  tooltipActiveRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  tooltipTitle: {
    color: '#1E3A8A',
    fontWeight: '600',
  },
  tooltipShare: {
    color: '#2563EB',
    fontWeight: '700',
  },
  tooltipHintText: {
    color: '#3B82F6',
    fontWeight: '500',
  },
  chartLoader: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  chartContainer: {
    flexDirection: 'row',
    paddingTop: 6,
  },
  yAxisColumn: {
    justifyContent: 'space-between',
    paddingBottom: 22,
    marginRight: 8,
  },
  axisLabel: {
    color: '#9CA3AF',
    fontWeight: '600',
  },
  barsArea: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    position: 'relative',
  },
  gridLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: '#F1F5F9',
  },
  barColumn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 2,
    borderRadius: 8,
  },
  barColumnSelected: {
    backgroundColor: '#EFF6FF',
  },
  barTopValue: {
    marginBottom: 4,
    height: 14,
  },
  barTrack: {
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  barFill: {
    width: '100%',
  },
  xAxisLabel: {
    marginTop: 6,
  },
  chartLegendRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 14,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  legendChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendChipText: {
    color: '#6B7280',
    fontWeight: '600',
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
  },
  metricBox: {
    width: '48%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
  },
  metricLabel: {
    color: '#6B7280',
    fontWeight: '600',
  },
  metricValue: {
    fontWeight: '800',
    color: '#111827',
    marginTop: 5,
  },
  sectionTitle: {
    fontWeight: '600',
    color: '#6B7280',
    marginBottom: 8,
    marginLeft: 4,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 10,
  },
  detailKey: {
    color: '#4B5563',
    fontWeight: '500',
  },
  detailVal: {
    color: '#111827',
    fontWeight: '600',
    maxWidth: '62%',
    textAlign: 'right',
  },
  divider: {
    height: 1,
    backgroundColor: '#F3F4F6',
  },
  emptySessionText: {
    textAlign: 'center',
    color: '#9CA3AF',
    paddingVertical: 12,
  },
  sessionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 11,
    gap: 10,
  },
  sessionDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#2563EB',
  },
  sessionTime: {
    fontWeight: '600',
    color: '#111827',
  },
  sessionMiniBarTrack: {
    height: 5,
    backgroundColor: '#F1F5F9',
    borderRadius: 3,
    marginTop: 5,
    width: '85%',
    overflow: 'hidden',
  },
  sessionMiniBarFill: {
    height: '100%',
    backgroundColor: '#60A5FA',
    borderRadius: 3,
  },
  sessionDurPill: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  sessionDur: {
    fontWeight: '800',
    color: '#2563EB',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  calendarCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
  },
  calendarTitle: {
    fontWeight: '700',
    color: '#111827',
    textAlign: 'center',
  },
  calendarSubtitle: {
    color: '#6B7280',
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 16,
  },
  dateGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 16,
  },
  dateChip: {
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
  },
  dateChipActive: {
    backgroundColor: '#2563EB',
  },
  dateChipDay: {
    color: '#6B7280',
    fontWeight: '600',
  },
  dateChipNum: {
    color: '#111827',
    fontWeight: '700',
    marginTop: 2,
  },
  dateChipTextActive: {
    color: '#FFFFFF',
  },
  closeModalBtn: {
    paddingVertical: 10,
    alignItems: 'center',
  },
  closeModalText: {
    fontWeight: '600',
    color: '#6B7280',
  },
});

export default AppDetailUsageScreen;
