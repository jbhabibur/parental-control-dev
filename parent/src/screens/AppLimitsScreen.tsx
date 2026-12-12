import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Image,
  Text,
  TouchableOpacity,
  TextInput,
  ScrollView,
  Switch,
  Modal,
  FlatList,
  RefreshControl,
  StyleSheet,
  Alert,
  ActivityIndicator,
  Linking,
  AppState,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { RootStackParamList } from '../navigation/AppNavigator';
import { ChildAppItem, ChildDeviceItem } from './AppManagementScreen';
import { socket, connectParentSocket } from '../services/socketService';
import apiClient from '../api/client';

export type LimitType = 'TOTAL_TIME' | 'INDIVIDUAL_TIME' | 'DOWNTIME';
export type DayPreset =
  | 'EVERY_DAY'
  | 'MON_TO_FRI'
  | 'SAT_AND_SUN'
  | 'CUSTOMIZE';

export interface GeofencePlaceItem {
  id: string;
  childDeviceId: string;
  name: string;
  address?: string | null;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  mapUrl?: string | null;
  createdAt?: string;
}

export interface AppLimitRulePayload {
  id: string;
  remark: string;
  limitType: LimitType;
  dayPreset: DayPreset;
  customDays: string[];
  totalMinutes: number;
  individualLimits: Record<string, number>;
  downtimeStart: string;
  downtimeEnd: string;
  geofenceEnabled: boolean;
  geofenceName: string;
  geofenceAddress?: string | null;
  geofenceMapUrl?: string | null;
  geofenceLatitude?: number | null;
  geofenceLongitude?: number | null;
  geofenceRadiusMeters: number;
  saveAsGeofencePlace?: boolean;
  apps: ChildAppItem[];
  targetPackages?: string[];
  isActive?: boolean;
}

type Props = NativeStackScreenProps<RootStackParamList, 'AppLimits'>;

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

const WEEK_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DURATION_OPTIONS = [1, 15, 30, 45, 60, 90, 120, 180, 240];
const TIME_SLOTS = [
  '08:00 PM',
  '09:00 PM',
  '10:00 PM',
  '11:00 PM',
  '12:00 AM',
  '06:00 AM',
  '07:00 AM',
  '08:00 AM',
  '09:00 AM',
  '02:00 PM',
  '04:00 PM',
  '06:00 PM',
];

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

function formatLiveDuration(totalSeconds: number): string {
  const secs = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const rem = secs % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${rem}s`;
  if (mins > 0) return `${mins}m ${rem}s`;
  return `${rem}s`;
}

const formatMinutes = (mins: number) => {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
};

const GLOBAL_LIMITS_CACHE = new Map<
  string,
  {
    installedApps: ChildAppItem[];
    rules: AppLimitRulePayload[];
    blockedPackages: string[];
    alwaysAllowedPackages: string[];
    todayUsageByPackage: Record<string, number>;
    todayUsageSecondsByPackage?: Record<string, number>;
    cachedAtMs: number;
  }
>();

const AppLimitsScreen: React.FC<Props> = ({ route, navigation }) => {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const isSmallScreen = screenWidth < 360;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 640 : undefined;
  const hPad = rScale(isSmallScreen ? 16 : 22, screenWidth);

  const device = route.params?.device as ChildDeviceItem;
  const existingRule = route.params?.existingRule as
    | AppLimitRulePayload
    | undefined;
  const cachedEntry = device?.id ? GLOBAL_LIMITS_CACHE.get(device.id) : undefined;

  // Dynamic live state synced from backend Prisma + Redis + Socket
  const [liveApps, setLiveApps] = useState<ChildAppItem[]>(
    () =>
      cachedEntry?.installedApps ??
      (device?.installedApps || []).filter(app => !app.isSystemApp),
  );
  const [liveRules, setLiveRules] = useState<AppLimitRulePayload[]>(
    () =>
      cachedEntry?.rules ??
      (Array.isArray((device as any)?.appLimitRules)
        ? (device as any).appLimitRules
        : []),
  );
  const [liveBlockedPkgs, setLiveBlockedPkgs] = useState<string[]>(
    () =>
      cachedEntry?.blockedPackages ??
      (Array.isArray(route.params?.blockedPackages)
        ? route.params.blockedPackages
        : (device?.installedApps || [])
            .filter(a => a.isBlocked && !a.isAlwaysAllowed)
            .map(a => a.packageName)),
  );
  const [liveAlwaysAllowedPkgs, setLiveAlwaysAllowedPkgs] = useState<string[]>(
    () =>
      cachedEntry?.alwaysAllowedPackages ??
      (Array.isArray(route.params?.alwaysAllowedPackages)
        ? route.params.alwaysAllowedPackages
        : (device?.installedApps || [])
            .filter(a => a.isAlwaysAllowed)
            .map(a => a.packageName)),
  );
  const [todayUsageByPkg, setTodayUsageByPkg] = useState<Record<string, number>>(
    () =>
      cachedEntry?.todayUsageByPackage ??
      ((device as any)?.todayUsageByPackage || {}),
  );
  const [todayUsageSecondsByPkg, setTodayUsageSecondsByPkg] = useState<
    Record<string, number>
  >(
    () =>
      cachedEntry?.todayUsageSecondsByPackage ??
      ((device as any)?.todayUsageSecondsByPackage || {}),
  );
  const [currentAppPackage, setCurrentAppPackage] = useState<string | null>(
    (device as any)?.currentAppPackage || null,
  );
  const [isDeviceActive, setIsDeviceActive] = useState<boolean>(
    Boolean((device as any)?.isActive),
  );
  const dhakaDateRef = useRef<string>(getDhakaDateKey());
  const [loadingSync, setLoadingSync] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [savingRule, setSavingRule] = useState(false);
  const [togglingRuleId, setTogglingRuleId] = useState<string | null>(null);
  const [deletingRuleId, setDeletingRuleId] = useState<string | null>(null);
  const [isSocketConnected, setIsSocketConnected] = useState<boolean>(
    socket.connected,
  );
  const [editingRuleId, setEditingRuleId] = useState<string | null>(
    existingRule?.id || null,
  );

  const isFetchingRef = useRef<boolean>(false);
  const isFocusedRef = useRef<boolean>(false);
  const hasConnectedOnceRef = useRef<boolean>(socket.connected);

  const userApps = useMemo(
    () => liveApps.filter(app => !app.isSystemApp),
    [liveApps],
  );

  const blockedPackagesSet = useMemo(
    () => new Set(liveBlockedPkgs),
    [liveBlockedPkgs],
  );
  const alwaysAllowedPackagesSet = useMemo(
    () => new Set(liveAlwaysAllowedPkgs),
    [liveAlwaysAllowedPkgs],
  );

  const isAppEligibleForLimit = useCallback(
    (packageName: string): boolean => {
      return (
        !alwaysAllowedPackagesSet.has(packageName) &&
        !blockedPackagesSet.has(packageName)
      );
    },
    [alwaysAllowedPackagesSet, blockedPackagesSet],
  );

  // Form states matching Prisma AppLimitRule
  const [remark, setRemark] = useState(existingRule?.remark || '');
  const [limitType, setLimitType] = useState<LimitType>(
    existingRule?.limitType || 'TOTAL_TIME',
  );
  const [dayPreset, setDayPreset] = useState<DayPreset>(
    existingRule?.dayPreset || 'EVERY_DAY',
  );
  const [customDays, setCustomDays] = useState<string[]>(
    existingRule?.customDays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  );
  const [totalMinutes, setTotalMinutes] = useState<number>(
    existingRule?.totalMinutes || 60,
  );
  const [individualLimits, setIndividualLimits] = useState<
    Record<string, number>
  >(existingRule?.individualLimits || {});
  const [downtimeStart, setDowntimeStart] = useState(
    existingRule?.downtimeStart || '10:00 PM',
  );
  const [downtimeEnd, setDowntimeEnd] = useState(
    existingRule?.downtimeEnd || '07:00 AM',
  );
  const [geofenceEnabled, setGeofenceEnabled] = useState<boolean>(
    existingRule?.geofenceEnabled || false,
  );
  const [geofenceName, setGeofenceName] = useState(
    existingRule?.geofenceName || 'Home / School Zone',
  );
  const [geofenceAddress, setGeofenceAddress] = useState(
    existingRule?.geofenceAddress || '',
  );
  const [geofenceMapUrl, setGeofenceMapUrl] = useState(
    existingRule?.geofenceMapUrl || '',
  );
  const [geofenceLatitude, setGeofenceLatitude] = useState<string>(
    existingRule?.geofenceLatitude != null
      ? String(existingRule.geofenceLatitude)
      : '',
  );
  const [geofenceLongitude, setGeofenceLongitude] = useState<string>(
    existingRule?.geofenceLongitude != null
      ? String(existingRule.geofenceLongitude)
      : '',
  );
  const [geofenceRadiusMeters, setGeofenceRadiusMeters] = useState<number>(
    existingRule?.geofenceRadiusMeters || 200,
  );
  const [resolvingMapLink, setResolvingMapLink] = useState(false);
  const [isActiveRule, setIsActiveRule] = useState<boolean>(
    existingRule?.isActive !== false,
  );

  const [selectedApps, setSelectedApps] = useState<ChildAppItem[]>(() => {
    if (Array.isArray(existingRule?.apps) && existingRule.apps.length > 0) {
      return existingRule.apps;
    }
    if (Array.isArray(existingRule?.targetPackages)) {
      return userApps.filter(app =>
        existingRule.targetPackages!.includes(app.packageName),
      );
    }
    return [];
  });

  // Modals
  const [isAddAppsVisible, setIsAddAppsVisible] = useState(false);
  const [draftPackages, setDraftPackages] = useState<string[]>([]);
  const [durationTargetPkg, setDurationTargetPkg] = useState<
    'TOTAL' | string | null
  >(null);
  const [customMinuteInput, setCustomMinuteInput] = useState('');
  const [downtimePickerTarget, setDowntimePickerTarget] = useState<
    'START' | 'END' | null
  >(null);

  const fetchLimitsFromBackend = useCallback(
    async (opts?: { isPullRefresh?: boolean; silent?: boolean }) => {
      if (!device?.id) return;
      const isPullRefresh = Boolean(opts?.isPullRefresh);
      const silent = Boolean(opts?.silent);
      if (isFetchingRef.current && !isPullRefresh) return;

      isFetchingRef.current = true;
      if (isPullRefresh) {
        setRefreshing(true);
      } else if (!silent) {
        setLoadingSync(true);
      }
      try {
        const res = await apiClient.get(`/app-management/${device.id}/limits`);
        const data = res.data?.data;
        if (data) {
          const nextApps = Array.isArray(data.installedApps)
            ? data.installedApps
            : liveApps;
          const nextRules = Array.isArray(data.rules) ? data.rules : liveRules;
          const nextBlocked = Array.isArray(data.blockedPackages)
            ? data.blockedPackages
            : liveBlockedPkgs;
          const nextAlways = Array.isArray(data.alwaysAllowedPackages)
            ? data.alwaysAllowedPackages
            : liveAlwaysAllowedPkgs;
          const nextUsage =
            data.todayUsageByPackage &&
            typeof data.todayUsageByPackage === 'object'
              ? data.todayUsageByPackage
              : todayUsageByPkg;
          const nextUsageSecs =
            data.todayUsageSecondsByPackage &&
            typeof data.todayUsageSecondsByPackage === 'object'
              ? data.todayUsageSecondsByPackage
              : todayUsageSecondsByPkg;

          if (Array.isArray(data.installedApps)) setLiveApps(nextApps);
          if (Array.isArray(data.rules)) setLiveRules(nextRules);
          if (Array.isArray(data.blockedPackages)) setLiveBlockedPkgs(nextBlocked);
          if (Array.isArray(data.alwaysAllowedPackages))
            setLiveAlwaysAllowedPkgs(nextAlways);
          if (
            data.todayUsageByPackage &&
            typeof data.todayUsageByPackage === 'object'
          ) {
            setTodayUsageByPkg(nextUsage);
          }
          if (
            data.todayUsageSecondsByPackage &&
            typeof data.todayUsageSecondsByPackage === 'object'
          ) {
            setTodayUsageSecondsByPkg(nextUsageSecs);
          }

          GLOBAL_LIMITS_CACHE.set(device.id, {
            installedApps: nextApps,
            rules: nextRules,
            blockedPackages: nextBlocked,
            alwaysAllowedPackages: nextAlways,
            todayUsageByPackage: nextUsage,
            todayUsageSecondsByPackage: nextUsageSecs,
            cachedAtMs: Date.now(),
          });
        }
      } catch {
        // keep existing fallback state
      } finally {
        isFetchingRef.current = false;
        setLoadingSync(false);
        setRefreshing(false);
      }
    },
    [
      device?.id,
      liveApps,
      liveRules,
      liveBlockedPkgs,
      liveAlwaysAllowedPkgs,
      todayUsageByPkg,
      todayUsageSecondsByPkg,
    ],
  );

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      connectParentSocket();
      const hasCached = Boolean(
        device?.id && GLOBAL_LIMITS_CACHE.has(device.id),
      );
      fetchLimitsFromBackend({ silent: hasCached });
      return () => {
        isFocusedRef.current = false;
      };
    }, [device?.id, fetchLimitsFromBackend]),
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active' && isFocusedRef.current) {
        connectParentSocket();
        fetchLimitsFromBackend({ silent: true });
      }
    });
    return () => sub.remove();
  }, [fetchLimitsFromBackend]);

  // Fallback polling ONLY when socket is disconnected
  useEffect(() => {
    if (isSocketConnected) return;
    const timer = setInterval(() => {
      if (
        !socket.connected &&
        isFocusedRef.current &&
        AppState.currentState === 'active'
      ) {
        connectParentSocket();
        fetchLimitsFromBackend({ silent: true });
      }
    }, 30000);
    return () => clearInterval(timer);
  }, [isSocketConnected, fetchLimitsFromBackend]);

  useEffect(() => {
    if (!device?.id) return;
    connectParentSocket();
    setIsSocketConnected(socket.connected);

    const handleSocketConnect = () => {
      setIsSocketConnected(true);
      if (hasConnectedOnceRef.current) {
        fetchLimitsFromBackend({ silent: true });
      }
      hasConnectedOnceRef.current = true;
    };

    const handleSocketDisconnect = () => {
      setIsSocketConnected(false);
    };

    const handlePolicyUpdate = (payload: any) => {
      if (payload?.deviceId && payload.deviceId !== device.id) return;
      fetchLimitsFromBackend({ silent: true });
    };

    const handleAppsUpdated = (payload: any) => {
      if (!payload || payload.deviceId !== device.id) return;
      if (Array.isArray(payload.installedApps)) {
        setLiveApps(
          payload.installedApps.filter((a: ChildAppItem) => !a.isSystemApp),
        );
      }
      if (Array.isArray(payload.appLimitRules)) {
        setLiveRules(payload.appLimitRules);
      }
      if (Array.isArray(payload.blockedPackages)) {
        setLiveBlockedPkgs(payload.blockedPackages);
      }
      if (Array.isArray(payload.alwaysAllowedPackages)) {
        setLiveAlwaysAllowedPkgs(payload.alwaysAllowedPackages);
      }
      if (
        !Array.isArray(payload.appLimitRules) ||
        payload.type === 'GEOFENCE_PLACE_UPSERTED' ||
        payload.type === 'GEOFENCE_PLACE_DELETED'
      ) {
        fetchLimitsFromBackend({ silent: true });
      }
    };

    const handleUsageSync = (payload: any) => {
      if (payload?.deviceId !== device.id) return;
      if (payload?.todayDate && payload.todayDate !== dhakaDateRef.current) {
        dhakaDateRef.current = payload.todayDate;
      }
      if (payload?.todayUsageByPackage) {
        setTodayUsageByPkg(payload.todayUsageByPackage);
      }
      if (payload?.todayUsageSecondsByPackage) {
        setTodayUsageSecondsByPkg(payload.todayUsageSecondsByPackage);
      }
      if (payload?.currentAppPackage !== undefined) {
        setCurrentAppPackage(payload.currentAppPackage || null);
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
      if (typeof matched.isActive === 'boolean') setIsDeviceActive(matched.isActive);
      if (matched.currentAppPackage !== undefined) {
        setCurrentAppPackage(matched.currentAppPackage || null);
      }
      if (matched.todayUsageByPackage) setTodayUsageByPkg(matched.todayUsageByPackage);
      if (matched.todayUsageSecondsByPackage) {
        setTodayUsageSecondsByPkg(matched.todayUsageSecondsByPackage);
      }
    };

    socket.on('connect', handleSocketConnect);
    socket.on('disconnect', handleSocketDisconnect);
    socket.on('parent:apps_updated', handleAppsUpdated);
    socket.on('APP_LIMIT_UPSERTED', handlePolicyUpdate);
    socket.on('APP_LIMIT_DELETED', handlePolicyUpdate);
    socket.on('APP_MANAGEMENT_POLICY_UPDATED', handlePolicyUpdate);
    socket.on('GEOFENCE_PLACE_UPSERTED', handlePolicyUpdate);
    socket.on('GEOFENCE_PLACE_DELETED', handlePolicyUpdate);
    socket.on('parent:usage_synced', handleUsageSync);
    socket.on('device:status', handleDeviceStatus);
    socket.on('family:sync', handleFamilySync);
    return () => {
      socket.off('connect', handleSocketConnect);
      socket.off('disconnect', handleSocketDisconnect);
      socket.off('parent:apps_updated', handleAppsUpdated);
      socket.off('APP_LIMIT_UPSERTED', handlePolicyUpdate);
      socket.off('APP_LIMIT_DELETED', handlePolicyUpdate);
      socket.off('APP_MANAGEMENT_POLICY_UPDATED', handlePolicyUpdate);
      socket.off('GEOFENCE_PLACE_UPSERTED', handlePolicyUpdate);
      socket.off('GEOFENCE_PLACE_DELETED', handlePolicyUpdate);
      socket.off('parent:usage_synced', handleUsageSync);
      socket.off('device:status', handleDeviceStatus);
      socket.off('family:sync', handleFamilySync);
    };
  }, [device?.id, fetchLimitsFromBackend]);

  // Real-time 1-second ticking clock + Bangladesh (Asia/Dhaka) 12:00 AM reset
  useEffect(() => {
    const ticker = setInterval(() => {
      const nowDhaka = getDhakaDateKey();
      if (nowDhaka !== dhakaDateRef.current) {
        dhakaDateRef.current = nowDhaka;
        setTodayUsageByPkg({});
        setTodayUsageSecondsByPkg({});
        fetchLimitsFromBackend({ silent: true });
        return;
      }
      if (isDeviceActive && currentAppPackage && AppState.currentState === 'active') {
        setTodayUsageSecondsByPkg(prev => {
          const nextSecs = (prev[currentAppPackage] ?? (todayUsageByPkg[currentAppPackage] || 0) * 60) + 1;
          return { ...prev, [currentAppPackage]: nextSecs };
        });
      }
    }, 1000);
    return () => clearInterval(ticker);
  }, [isDeviceActive, currentAppPackage, todayUsageByPkg, fetchLimitsFromBackend]);

  const loadRuleIntoForm = (rule: AppLimitRulePayload) => {
    setEditingRuleId(rule.id);
    setRemark(rule.remark || '');
    setLimitType((rule.limitType as LimitType) || 'TOTAL_TIME');
    setDayPreset((rule.dayPreset as DayPreset) || 'EVERY_DAY');
    setCustomDays(
      Array.isArray(rule.customDays) && rule.customDays.length > 0
        ? rule.customDays
        : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    );
    setTotalMinutes(Number(rule.totalMinutes || 60));
    setIndividualLimits(
      rule.individualLimits && typeof rule.individualLimits === 'object'
        ? rule.individualLimits
        : {},
    );
    setDowntimeStart(rule.downtimeStart || '10:00 PM');
    setDowntimeEnd(rule.downtimeEnd || '07:00 AM');
    setGeofenceEnabled(Boolean(rule.geofenceEnabled));
    setGeofenceName(rule.geofenceName || 'Home / School Zone');
    setGeofenceAddress(rule.geofenceAddress || '');
    setGeofenceMapUrl(rule.geofenceMapUrl || '');
    setGeofenceLatitude(
      rule.geofenceLatitude != null ? String(rule.geofenceLatitude) : '',
    );
    setGeofenceLongitude(
      rule.geofenceLongitude != null ? String(rule.geofenceLongitude) : '',
    );
    setGeofenceRadiusMeters(Number(rule.geofenceRadiusMeters || 200));
    setIsActiveRule(rule.isActive !== false);

    if (Array.isArray(rule.apps) && rule.apps.length > 0) {
      setSelectedApps(rule.apps);
    } else if (Array.isArray(rule.targetPackages)) {
      setSelectedApps(
        userApps.filter(a => rule.targetPackages!.includes(a.packageName)),
      );
    }
  };

  const resetFormForNewRule = () => {
    setEditingRuleId(null);
    setRemark('');
    setLimitType('TOTAL_TIME');
    setDayPreset('EVERY_DAY');
    setCustomDays(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    setTotalMinutes(60);
    setIndividualLimits({});
    setDowntimeStart('10:00 PM');
    setDowntimeEnd('07:00 AM');
    setGeofenceEnabled(false);
    setGeofenceName('Home / School Zone');
    setGeofenceAddress('');
    setGeofenceMapUrl('');
    setGeofenceRadiusMeters(200);
    setIsActiveRule(true);
    setSelectedApps([]);
  };

  const extractClientMapCoords = (rawInput: string) => {
    const input = rawInput.trim();
    if (!input) return null;
    const pin = input.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/i);
    if (pin) return { lat: Number(pin[1]), lng: Number(pin[2]) };
    const at = input.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
    if (at) return { lat: Number(at[1]), lng: Number(at[2]) };
    const q = input.match(
      /(?:q|query|ll|center)=(-?\d+(?:\.\d+)?)(?:%2C|,|\s)+(-?\d+(?:\.\d+)?)/i,
    );
    if (q) return { lat: Number(q[1]), lng: Number(q[2]) };
    const pair = input.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
    if (pair) return { lat: Number(pair[1]), lng: Number(pair[2]) };
    return null;
  };

  const handleOpenGoogleMapsApp = async (latStr: string, lngStr: string) => {
    const lat = Number(latStr);
    const lng = Number(lngStr);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    try {
      await Linking.openURL(
        `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
      );
    } catch {
      Alert.alert('Google Maps', 'Could not open Google Maps on this device.');
    }
  };

  // Resolves a pasted Google Maps link (incl. short maps.app.goo.gl links) into coordinates.
  const handleResolveGoogleMapsLink = async (inputUrl: string) => {
    const trimmed = inputUrl.trim();
    if (!trimmed) return;

    const localCoords = extractClientMapCoords(trimmed);
    if (localCoords) {
      setGeofenceLatitude(String(localCoords.lat));
      setGeofenceLongitude(String(localCoords.lng));
      return;
    }

    if (!device?.id) return;
    setResolvingMapLink(true);
    try {
      const res = await apiClient.post(
        `/app-management/${device.id}/geofences/resolve-map-link`,
        { mapInput: trimmed },
      );
      const d = res.data?.data;
      if (d && d.latitude != null && d.longitude != null) {
        setGeofenceLatitude(String(d.latitude));
        setGeofenceLongitude(String(d.longitude));
        if (d.mapUrl) setGeofenceMapUrl(d.mapUrl);
      }
    } catch (err: any) {
      setGeofenceLatitude('');
      setGeofenceLongitude('');
      Alert.alert(
        'Could Not Read Location',
        err?.response?.data?.message ||
          'Please copy the link again from Google Maps (Share → Copy link) and paste it here.',
      );
    } finally {
      setResolvingMapLink(false);
    }
  };

  const handleGeofenceMapInputChange = (text: string) => {
    const wasPaste = text.length - geofenceMapUrl.length > 5;
    setGeofenceMapUrl(text);

    if (!text.trim()) {
      setGeofenceLatitude('');
      setGeofenceLongitude('');
      return;
    }

    const coords = extractClientMapCoords(text);
    if (coords) {
      setGeofenceLatitude(String(coords.lat));
      setGeofenceLongitude(String(coords.lng));
      return;
    }

    // Short links (maps.app.goo.gl etc.) are resolved on paste by the server.
    if (wasPaste && /^https?:\/\//i.test(text.trim())) {
      handleResolveGoogleMapsLink(text);
    }
  };

  const handleToggleRuleActive = async (rule: AppLimitRulePayload) => {
    if (!device?.id || togglingRuleId === rule.id) return;
    const nextState = rule.isActive === false;
    setTogglingRuleId(rule.id);
    setLiveRules(prev =>
      prev.map(r => (r.id === rule.id ? { ...r, isActive: nextState } : r)),
    );
    try {
      await apiClient.post(`/app-management/${device.id}/limits`, {
        ...rule,
        targetPackages:
          rule.targetPackages ||
          (Array.isArray(rule.apps) ? rule.apps.map(a => a.packageName) : []),
        isActive: nextState,
      });
    } catch {
      try {
        await apiClient.patch(
          `/app-management/${device.id}/limits/${rule.id}/toggle`,
          { isActive: nextState },
        );
      } catch (err: any) {
        setLiveRules(prev =>
          prev.map(r => (r.id === rule.id ? { ...r, isActive: !nextState } : r)),
        );
        Alert.alert(
          'Update Failed',
          err?.response?.data?.message || 'Could not update rule status. Please try again.',
        );
        fetchLimitsFromBackend({ silent: true });
      }
    } finally {
      setTogglingRuleId(null);
    }
  };

  const handleDeleteRule = (rule: AppLimitRulePayload) => {
    if (!device?.id || deletingRuleId === rule.id) return;
    Alert.alert(
      'Delete App Limit Rule',
      `Are you sure you want to delete "${rule.remark || rule.limitType}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setDeletingRuleId(rule.id);
            try {
              await apiClient.delete(
                `/app-management/${device.id}/limits/${rule.id}`,
              );
              setLiveRules(prev => prev.filter(r => r.id !== rule.id));
              if (editingRuleId === rule.id) {
                resetFormForNewRule();
              }
            } catch (err: any) {
              Alert.alert(
                'Delete Failed',
                err?.response?.data?.message || 'Could not delete rule.',
              );
            } finally {
              setDeletingRuleId(null);
            }
          },
        },
      ],
    );
  };

  const toggleCustomDay = (day: string) => {
    setCustomDays(prev =>
      prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day],
    );
  };

  const openAddAppsModal = () => {
    setDraftPackages(
      selectedApps
        .map(a => a.packageName)
        .filter(pkg => isAppEligibleForLimit(pkg)),
    );
    setIsAddAppsVisible(true);
  };

  const toggleDraftPackage = (pkg: string) => {
    if (alwaysAllowedPackagesSet.has(pkg)) {
      Alert.alert(
        'Always Allowed App',
        'App Limits cannot be set on Always Allowed apps. Remove it from Always Allowed first.',
      );
      return;
    }
    if (blockedPackagesSet.has(pkg)) {
      Alert.alert(
        'Blocked App',
        'App Limits cannot be set on Blocked apps. Unblock the app first to set a time limit.',
      );
      return;
    }
    setDraftPackages(prev =>
      prev.includes(pkg) ? prev.filter(p => p !== pkg) : [...prev, pkg],
    );
  };

  const confirmAddApps = () => {
    const updatedApps = userApps.filter(
      app =>
        draftPackages.includes(app.packageName) &&
        isAppEligibleForLimit(app.packageName),
    );
    setSelectedApps(updatedApps);

    setIndividualLimits(prev => {
      const next = { ...prev };
      updatedApps.forEach(app => {
        if (!next[app.packageName]) {
          next[app.packageName] = 60;
        }
      });
      return next;
    });

    setIsAddAppsVisible(false);
  };

  const removeApp = (packageName: string) => {
    setSelectedApps(prev =>
      prev.filter(app => app.packageName !== packageName),
    );
  };

  const handleDone = async () => {
    const eligibleSelectedApps = selectedApps.filter(a =>
      isAppEligibleForLimit(a.packageName),
    );
    if (eligibleSelectedApps.length === 0) {
      Alert.alert(
        'Select Eligible Apps',
        'Please select at least one app that is neither in Always Allowed nor in Blocked Apps.',
      );
      return;
    }
    if (!Number.isInteger(totalMinutes) || totalMinutes < 1 || totalMinutes > 1440) {
      Alert.alert('Invalid Limit', 'Daily limit must be between 1 and 1440 minutes.');
      return;
    }
    if (dayPreset === 'CUSTOMIZE' && customDays.length === 0) {
      Alert.alert('Choose Days', 'Please select at least one day for the custom schedule.');
      return;
    }
    if (limitType === 'DOWNTIME') {
      const validTimeSlot = /^\d{1,2}:[0-5]\d\s?(AM|PM)$/i;
      if (!validTimeSlot.test(downtimeStart.trim()) || !validTimeSlot.test(downtimeEnd.trim())) {
        Alert.alert('Invalid Downtime', 'Please select valid downtime start and end times.');
        return;
      }
      if (downtimeStart.trim() === downtimeEnd.trim()) {
        Alert.alert('Invalid Downtime', 'Downtime start and end must be different.');
        return;
      }
    }
    if (limitType === 'INDIVIDUAL_TIME') {
      for (const app of eligibleSelectedApps) {
        const value = individualLimits[app.packageName];
        if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > 1440)) {
          Alert.alert('Invalid App Limit', 'Each individual app limit must be between 1 and 1440 minutes.');
          return;
        }
      }
    }
    if (
      geofenceEnabled &&
      (!geofenceLatitude.trim() ||
        !geofenceLongitude.trim() ||
        !Number.isFinite(Number(geofenceLatitude)) ||
        !Number.isFinite(Number(geofenceLongitude)) ||
        Number(geofenceLatitude) < -90 ||
        Number(geofenceLatitude) > 90 ||
        Number(geofenceLongitude) < -180 ||
        Number(geofenceLongitude) > 180)
    ) {
      Alert.alert(
        'Location Required',
        'Please paste a Google Maps location link for the geofence zone, or turn the geofence off.',
      );
      return;
    }
    if (
      geofenceEnabled &&
      (!Number.isInteger(geofenceRadiusMeters) ||
        geofenceRadiusMeters < 10 ||
        geofenceRadiusMeters > 10000)
    ) {
      Alert.alert(
        'Invalid Zone Radius',
        'Geofence radius must be between 10 and 10000 meters.',
      );
      return;
    }
    const targetPackages = eligibleSelectedApps.map(a => a.packageName);
    const parsedLat =
      geofenceEnabled &&
      geofenceLatitude.trim() !== '' &&
      Number.isFinite(Number(geofenceLatitude))
        ? Number(geofenceLatitude)
        : null;
    const parsedLng =
      geofenceEnabled &&
      geofenceLongitude.trim() !== '' &&
      Number.isFinite(Number(geofenceLongitude))
        ? Number(geofenceLongitude)
        : null;

    const rulePayload: AppLimitRulePayload = {
      id: editingRuleId || `limit_${Date.now()}`,
      remark: remark.trim(),
      limitType,
      dayPreset,
      customDays,
      totalMinutes,
      individualLimits,
      downtimeStart,
      downtimeEnd,
      geofenceEnabled,
      geofenceName: geofenceName.trim() || 'Geofence Zone',
      geofenceAddress: geofenceAddress.trim() || null,
      geofenceMapUrl:
        geofenceMapUrl.trim() ||
        (parsedLat != null && parsedLng != null
          ? `https://www.google.com/maps/search/?api=1&query=${parsedLat},${parsedLng}`
          : null),
      geofenceLatitude: parsedLat,
      geofenceLongitude: parsedLng,
      geofenceRadiusMeters,
      apps: eligibleSelectedApps,
      targetPackages,
      isActive: isActiveRule,
    };

    setSavingRule(true);
    try {
      if (device?.id) {
        const res = await apiClient.post(
          `/app-management/${device.id}/limits`,
          rulePayload,
        );
        if (res.data?.data?.id) {
          rulePayload.id = res.data.data.id;
        }
      }
      if (route.params?.onSaveRule) {
        route.params.onSaveRule(rulePayload);
      }
      await fetchLimitsFromBackend();
      navigation.goBack();
    } catch (err: any) {
      if (err?.response?.data?.code === 'INVALID_LIMIT_TARGET_APPS') {
        Alert.alert(
          'Cannot Set Limit',
          err.response.data.message ||
            'Limits can only be set on apps not in Always Allowed or Blocked Apps.',
        );
        return;
      }
      if (socket.connected && device?.id) {
        socket.emit('parent:save_app_limits', {
          deviceId: device.id,
          rule: rulePayload,
        });
        if (route.params?.onSaveRule) {
          route.params.onSaveRule(rulePayload);
        }
        navigation.goBack();
        return;
      }
      Alert.alert(
        'Save Failed',
        err?.response?.data?.message || 'Failed to save app limit rule.',
      );
    } finally {
      setSavingRule(false);
    }
  };

  const dayPillSize = rScale(isSmallScreen ? 32 : 38, screenWidth);
  const radioSize = rScale(22, screenWidth);
  const appIconSize = rScale(36, screenWidth);

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Bar styled like SignUpScreen */}
      <View
        style={[
          styles.topBar,
          {
            paddingHorizontal: hPad,
            paddingTop: rScale(8, screenWidth),
            paddingBottom: rScale(10, screenWidth),
            maxWidth: contentMaxWidth,
            width: '100%',
            alignSelf: 'center',
          },
        ]}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.iconButton}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={[styles.backIcon, { fontSize: rFont(24, screenWidth) }]}>
            ←
          </Text>
        </TouchableOpacity>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {loadingSync ? (
            <ActivityIndicator size="small" color="#3B66F5" />
          ) : (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                backgroundColor: isSocketConnected ? '#ECFDF5' : '#FEF3C7',
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 999,
                gap: 5,
              }}
            >
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: isSocketConnected ? '#10B981' : '#F59E0B',
                }}
              />
              <Text
                style={{
                  fontSize: rFont(10.5, screenWidth),
                  fontWeight: '700',
                  color: isSocketConnected ? '#059669' : '#B45309',
                }}
              >
                {isSocketConnected ? 'Live' : 'Reconnecting'}
              </Text>
            </View>
          )}
          <TouchableOpacity
            onPress={handleDone}
            disabled={savingRule}
            style={styles.topDonePill}
          >
            <Text
              style={[styles.topDoneText, { fontSize: rFont(13.5, screenWidth) }]}
            >
              {savingRule ? 'Saving...' : 'Save Rule'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() =>
              fetchLimitsFromBackend({ isPullRefresh: true })
            }
            colors={['#3B66F5']}
            tintColor="#3B66F5"
          />
        }
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: hPad,
            paddingBottom: rScale(40, screenWidth),
            maxWidth: contentMaxWidth,
            width: '100%',
            alignSelf: 'center',
          },
        ]}
      >
        {/* Title & Subtitle matching SignUpScreen */}
        <Text
          style={[
            styles.pageTitle,
            { fontSize: rFont(isSmallScreen ? 24 : 27, screenWidth) },
          ]}
        >
          App Limits & Schedules
        </Text>
        <Text
          style={[
            styles.pageSubtitle,
            {
              fontSize: rFont(14, screenWidth),
              marginBottom: rScale(18, screenWidth),
            },
          ]}
        >
          Manage real-time daily screen limits, per-app timers, downtime
          windows, and geofence rules for {device?.deviceName || 'Child Device'}.
        </Text>

        {/* Live Saved Rules Section from Prisma */}
        {liveRules.length > 0 && (
          <View style={{ marginBottom: 18 }}>
            <View style={styles.sectionHeaderRow}>
              <Text
                style={[styles.label, { fontSize: rFont(15, screenWidth), marginBottom: 0 }]}
              >
                Active & Saved Rules ({liveRules.length})
              </Text>
              {editingRuleId && (
                <TouchableOpacity onPress={resetFormForNewRule}>
                  <Text style={styles.linkText}>+ Create New</Text>
                </TouchableOpacity>
              )}
            </View>

            {liveRules.map(rule => {
              const isEditingThis = editingRuleId === rule.id;
              const targetCount =
                rule.targetPackages?.length || rule.apps?.length || 0;
              return (
                <View
                  key={rule.id}
                  style={[
                    styles.savedRuleCard,
                    isEditingThis && styles.savedRuleCardEditing,
                  ]}
                >
                  <View style={styles.savedRuleTopRow}>
                    <View style={{ flex: 1, paddingRight: 10 }}>
                      <Text
                        style={[
                          styles.savedRuleTitle,
                          { fontSize: rFont(14.5, screenWidth) },
                        ]}
                        numberOfLines={1}
                      >
                        {rule.remark ||
                          (rule.limitType === 'TOTAL_TIME'
                            ? `Total Limit (${formatMinutes(rule.totalMinutes || 60)})`
                            : rule.limitType === 'INDIVIDUAL_TIME'
                            ? 'Individual App Limits'
                            : `Downtime (${rule.downtimeStart} - ${rule.downtimeEnd})`)}
                      </Text>
                      <Text
                        style={[
                          styles.savedRuleSub,
                          { fontSize: rFont(12, screenWidth) },
                        ]}
                      >
                        {rule.limitType.replace('_', ' ')} • {rule.dayPreset} •{' '}
                        {targetCount} app{targetCount === 1 ? '' : 's'}
                        {rule.geofenceEnabled ? ` • 📍 ${rule.geofenceName}` : ''}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      {togglingRuleId === rule.id && (
                        <ActivityIndicator size="small" color="#3B66F5" />
                      )}
                      <Switch
                        disabled={togglingRuleId === rule.id}
                        value={rule.isActive !== false}
                        onValueChange={() => handleToggleRuleActive(rule)}
                        trackColor={{ false: '#D1D5DB', true: '#93C5FD' }}
                        thumbColor={
                          rule.isActive !== false ? '#3B66F5' : '#F9FAFB'
                        }
                      />
                    </View>
                  </View>

                  <View style={styles.savedRuleActionRow}>
                    <TouchableOpacity
                      style={styles.ruleActionPill}
                      onPress={() => loadRuleIntoForm(rule)}
                    >
                      <Text style={styles.ruleActionEditText}>
                        {isEditingThis ? 'Editing Now' : 'Edit Rule'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      disabled={deletingRuleId === rule.id}
                      style={[
                        styles.ruleActionPill,
                        {
                          backgroundColor: '#FEE2E2',
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                        },
                      ]}
                      onPress={() => handleDeleteRule(rule)}
                    >
                      {deletingRuleId === rule.id && (
                        <ActivityIndicator size="small" color="#DC2626" />
                      )}
                      <Text style={styles.ruleActionDeleteText}>
                        {deletingRuleId === rule.id ? 'Deleting...' : 'Delete'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {/* 1. Remark Input matching SignUpScreen */}
        <Text style={[styles.label, { fontSize: rFont(15, screenWidth) }]}>
          Rule Name / Remark
        </Text>
        <TextInput
          style={[
            styles.input,
            {
              paddingHorizontal: rScale(16, screenWidth),
              paddingVertical: rScale(13, screenWidth),
              fontSize: rFont(15, screenWidth),
              marginBottom: rScale(18, screenWidth),
            },
          ]}
          placeholder="e.g. School Night Limit / Gaming Cap"
          placeholderTextColor="#9CA3AF"
          value={remark}
          onChangeText={setRemark}
        />

        {/* 2. Limit Type */}
        <Text style={[styles.label, { fontSize: rFont(15, screenWidth) }]}>
          Limit Type
        </Text>
        <View
          style={[
            styles.card,
            { paddingHorizontal: rScale(isSmallScreen ? 12 : 16, screenWidth) },
          ]}
        >
          <TouchableOpacity
            style={styles.radioOptionRow}
            activeOpacity={0.7}
            onPress={() => setLimitType('TOTAL_TIME')}
          >
            <View style={styles.optionTextCol}>
              <Text
                style={[
                  styles.optionTitle,
                  { fontSize: rFont(15, screenWidth) },
                ]}
              >
                Total Time Limit
              </Text>
              <Text
                style={[
                  styles.optionDesc,
                  {
                    fontSize: rFont(12.5, screenWidth),
                    lineHeight: rFont(17, screenWidth),
                  },
                ]}
              >
                Combined daily usage cap across all selected apps. Blocks access
                on Child device once total time is reached.
              </Text>
            </View>
            <View
              style={[
                styles.radioCircle,
                {
                  width: radioSize,
                  height: radioSize,
                  borderRadius: radioSize / 2,
                },
                limitType === 'TOTAL_TIME' && styles.radioCircleSelected,
              ]}
            >
              {limitType === 'TOTAL_TIME' && (
                <Text
                  style={[
                    styles.checkMark,
                    { fontSize: rFont(12, screenWidth) },
                  ]}
                >
                  ✓
                </Text>
              )}
            </View>
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.radioOptionRow}
            activeOpacity={0.7}
            onPress={() => setLimitType('INDIVIDUAL_TIME')}
          >
            <View style={styles.optionTextCol}>
              <Text
                style={[
                  styles.optionTitle,
                  { fontSize: rFont(15, screenWidth) },
                ]}
              >
                Individual App Limits
              </Text>
              <Text
                style={[
                  styles.optionDesc,
                  {
                    fontSize: rFont(12.5, screenWidth),
                    lineHeight: rFont(17, screenWidth),
                  },
                ]}
              >
                Set a custom daily minute allowance for each selected app
                individually.
              </Text>
            </View>
            <View
              style={[
                styles.radioCircle,
                {
                  width: radioSize,
                  height: radioSize,
                  borderRadius: radioSize / 2,
                },
                limitType === 'INDIVIDUAL_TIME' && styles.radioCircleSelected,
              ]}
            >
              {limitType === 'INDIVIDUAL_TIME' && (
                <Text
                  style={[
                    styles.checkMark,
                    { fontSize: rFont(12, screenWidth) },
                  ]}
                >
                  ✓
                </Text>
              )}
            </View>
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.radioOptionRow}
            activeOpacity={0.7}
            onPress={() => setLimitType('DOWNTIME')}
          >
            <View style={styles.optionTextCol}>
              <Text
                style={[
                  styles.optionTitle,
                  { fontSize: rFont(15, screenWidth) },
                ]}
              >
                Downtime Schedule
              </Text>
              <Text
                style={[
                  styles.optionDesc,
                  {
                    fontSize: rFont(12.5, screenWidth),
                    lineHeight: rFont(17, screenWidth),
                  },
                ]}
              >
                Block selected apps during a scheduled time window (e.g. bedtime
                or study hours).
              </Text>
            </View>
            <View
              style={[
                styles.radioCircle,
                {
                  width: radioSize,
                  height: radioSize,
                  borderRadius: radioSize / 2,
                },
                limitType === 'DOWNTIME' && styles.radioCircleSelected,
              ]}
            >
              {limitType === 'DOWNTIME' && (
                <Text
                  style={[
                    styles.checkMark,
                    { fontSize: rFont(12, screenWidth) },
                  ]}
                >
                  ✓
                </Text>
              )}
            </View>
          </TouchableOpacity>
        </View>

        {/* 3. Customize Days */}
        <Text
          style={[
            styles.label,
            { fontSize: rFont(15, screenWidth), marginTop: 18 },
          ]}
        >
          Active Days
        </Text>
        <View
          style={[
            styles.card,
            { paddingHorizontal: rScale(isSmallScreen ? 12 : 16, screenWidth) },
          ]}
        >
          {(
            [
              { key: 'EVERY_DAY', label: 'Every day' },
              { key: 'MON_TO_FRI', label: 'Monday to Friday' },
              { key: 'SAT_AND_SUN', label: 'Saturday and Sunday' },
              { key: 'CUSTOMIZE', label: 'Customize Days' },
            ] as { key: DayPreset; label: string }[]
          ).map((item, idx) => (
            <View key={item.key}>
              {idx > 0 && <View style={styles.divider} />}
              <TouchableOpacity
                style={styles.dayRow}
                activeOpacity={0.7}
                onPress={() => setDayPreset(item.key)}
              >
                <Text
                  style={[
                    styles.dayLabel,
                    { fontSize: rFont(15, screenWidth) },
                  ]}
                >
                  {item.label}
                </Text>
                <View
                  style={[
                    styles.radioCircle,
                    {
                      width: radioSize,
                      height: radioSize,
                      borderRadius: radioSize / 2,
                    },
                    dayPreset === item.key && styles.radioCircleSelected,
                  ]}
                >
                  {dayPreset === item.key && (
                    <Text
                      style={[
                        styles.checkMark,
                        { fontSize: rFont(12, screenWidth) },
                      ]}
                    >
                      ✓
                    </Text>
                  )}
                </View>
              </TouchableOpacity>
            </View>
          ))}

          {dayPreset === 'CUSTOMIZE' && (
            <View style={styles.calendarDaysRow}>
              {WEEK_DAYS.map(day => {
                const active = customDays.includes(day);
                return (
                  <TouchableOpacity
                    key={day}
                    style={[
                      styles.dayPill,
                      {
                        width: dayPillSize,
                        height: dayPillSize,
                        borderRadius: dayPillSize / 2,
                      },
                      active && styles.dayPillActive,
                    ]}
                    onPress={() => toggleCustomDay(day)}
                  >
                    <Text
                      style={[
                        styles.dayPillText,
                        {
                          fontSize: rFont(
                            isSmallScreen ? 10.5 : 12,
                            screenWidth,
                          ),
                        },
                        active && styles.dayPillTextActive,
                      ]}
                      numberOfLines={1}
                    >
                      {day}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>

        {/* 4. Time Configuration */}
        {limitType === 'TOTAL_TIME' && (
          <>
            <Text
              style={[
                styles.label,
                { fontSize: rFont(15, screenWidth), marginTop: 18 },
              ]}
            >
              Daily Total Allowance
            </Text>
            <View
              style={[
                styles.card,
                {
                  paddingHorizontal: rScale(
                    isSmallScreen ? 12 : 16,
                    screenWidth,
                  ),
                },
              ]}
            >
              <TouchableOpacity
                style={styles.timeRow}
                activeOpacity={0.7}
                onPress={() => {
                  setCustomMinuteInput(String(totalMinutes));
                  setDurationTargetPkg('TOTAL');
                }}
              >
                <Text
                  style={[
                    styles.timeLabel,
                    { fontSize: rFont(15, screenWidth) },
                  ]}
                >
                  Total Daily Time
                </Text>
                <View style={styles.timeValueRight}>
                  <Text
                    style={[
                      styles.timeValueText,
                      { fontSize: rFont(15, screenWidth) },
                    ]}
                  >
                    {formatMinutes(totalMinutes)}
                  </Text>
                  <Text
                    style={[styles.chevron, { fontSize: rFont(19, screenWidth) }]}
                  >
                    ›
                  </Text>
                </View>
              </TouchableOpacity>
            </View>
          </>
        )}

        {limitType === 'DOWNTIME' && (
          <>
            <Text
              style={[
                styles.label,
                { fontSize: rFont(15, screenWidth), marginTop: 18 },
              ]}
            >
              Downtime Window
            </Text>
            <View
              style={[
                styles.card,
                {
                  paddingHorizontal: rScale(
                    isSmallScreen ? 12 : 16,
                    screenWidth,
                  ),
                },
              ]}
            >
              <TouchableOpacity
                style={styles.timeRow}
                onPress={() => setDowntimePickerTarget('START')}
              >
                <Text
                  style={[
                    styles.timeLabel,
                    { fontSize: rFont(15, screenWidth) },
                  ]}
                >
                  From (Start Time)
                </Text>
                <View style={styles.timeValueRight}>
                  <Text
                    style={[
                      styles.timeValueText,
                      { fontSize: rFont(15, screenWidth) },
                    ]}
                  >
                    {downtimeStart}
                  </Text>
                  <Text
                    style={[
                      styles.chevron,
                      { fontSize: rFont(19, screenWidth) },
                    ]}
                  >
                    ›
                  </Text>
                </View>
              </TouchableOpacity>

              <View style={styles.divider} />

              <TouchableOpacity
                style={styles.timeRow}
                onPress={() => setDowntimePickerTarget('END')}
              >
                <Text
                  style={[
                    styles.timeLabel,
                    { fontSize: rFont(15, screenWidth) },
                  ]}
                >
                  To (End Time)
                </Text>
                <View style={styles.timeValueRight}>
                  <Text
                    style={[
                      styles.timeValueText,
                      { fontSize: rFont(15, screenWidth) },
                    ]}
                  >
                    {downtimeEnd}
                  </Text>
                  <Text
                    style={[
                      styles.chevron,
                      { fontSize: rFont(19, screenWidth) },
                    ]}
                  >
                    ›
                  </Text>
                </View>
              </TouchableOpacity>
            </View>
          </>
        )}

        {/* 5. Geofence Zone - paste Google Maps location */}
        <View style={[styles.sectionHeaderRow, { marginTop: 18 }]}>
          <Text
            style={[
              styles.label,
              { fontSize: rFont(15, screenWidth), marginBottom: 0 },
            ]}
          >
            Geofence Zone
          </Text>
        </View>
        <View
          style={[
            styles.card,
            { paddingHorizontal: rScale(isSmallScreen ? 12 : 16, screenWidth) },
          ]}
        >
          <View style={styles.geofenceHeaderRow}>
            <Text
              style={[styles.timeLabel, { fontSize: rFont(15, screenWidth) }]}
            >
              Apply Only Inside Geofence
            </Text>
            <Switch
              value={geofenceEnabled}
              onValueChange={setGeofenceEnabled}
              trackColor={{ false: '#D1D5DB', true: '#93C5FD' }}
              thumbColor={geofenceEnabled ? '#3B66F5' : '#F9FAFB'}
            />
          </View>

          {geofenceEnabled && (
            <View style={styles.geofenceDetails}>
              <View style={styles.divider} />

              <Text
                style={[
                  styles.geoFieldLabel,
                  {
                    fontSize: rFont(13, screenWidth),
                    marginTop: 12,
                    marginBottom: 6,
                  },
                ]}
              >
                Paste Google Maps Location
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  style={[
                    styles.geoTextInput,
                    {
                      marginLeft: 0,
                      textAlign: 'left',
                      paddingVertical: 10,
                      fontSize: rFont(13, screenWidth),
                    },
                  ]}
                  value={geofenceMapUrl}
                  onChangeText={handleGeofenceMapInputChange}
                  onEndEditing={() => {
                    if (
                      geofenceMapUrl.trim() &&
                      !geofenceLatitude.trim() &&
                      /^https?:\/\//i.test(geofenceMapUrl.trim())
                    ) {
                      handleResolveGoogleMapsLink(geofenceMapUrl);
                    }
                  }}
                  placeholder="Paste Google Maps link here"
                  placeholderTextColor="#9CA3AF"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                {resolvingMapLink && (
                  <View style={{ justifyContent: 'center' }}>
                    <ActivityIndicator size="small" color="#3B66F5" />
                  </View>
                )}
              </View>

              {geofenceLatitude.trim() !== '' &&
              geofenceLongitude.trim() !== '' ? (
                <View style={styles.geoLocationOkBox}>
                  <Text
                    style={[
                      styles.geoLocationOkTitle,
                      { fontSize: rFont(13, screenWidth) },
                    ]}
                  >
                    ✅ Location detected
                  </Text>
                  <Text
                    style={[
                      styles.geoLocationOkCoords,
                      { fontSize: rFont(12.5, screenWidth) },
                    ]}
                  >
                    {Number(geofenceLatitude).toFixed(5)},{' '}
                    {Number(geofenceLongitude).toFixed(5)}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 16, marginTop: 6 }}>
                    <TouchableOpacity
                      onPress={() =>
                        handleOpenGoogleMapsApp(
                          geofenceLatitude,
                          geofenceLongitude,
                        )
                      }
                    >
                      <Text style={styles.linkText}>View on Maps</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleGeofenceMapInputChange('')}
                    >
                      <Text style={[styles.linkText, { color: '#DC2626' }]}>
                        Clear
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <Text
                  style={[
                    styles.geoHintText,
                    { fontSize: rFont(12, screenWidth) },
                  ]}
                >
                  In Google Maps: open the place → Share → Copy link, then paste
                  it above. Coordinates are filled in automatically.
                </Text>
              )}

              <View style={styles.geoInputRow}>
                <Text
                  style={[
                    styles.geoFieldLabel,
                    { fontSize: rFont(13.5, screenWidth) },
                  ]}
                >
                  Zone Name
                </Text>
                <TextInput
                  style={[
                    styles.geoTextInput,
                    { fontSize: rFont(14, screenWidth) },
                  ]}
                  value={geofenceName}
                  onChangeText={setGeofenceName}
                  placeholder="e.g. Home / School"
                  placeholderTextColor="#9CA3AF"
                />
              </View>

              <View
                style={[
                  styles.geoRadiusRow,
                  {
                    flexDirection: isSmallScreen ? 'column' : 'row',
                    alignItems: isSmallScreen ? 'flex-start' : 'center',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.geoFieldLabel,
                    { fontSize: rFont(13.5, screenWidth) },
                  ]}
                >
                  Radius
                </Text>
                <View style={styles.radiusChips}>
                  {[100, 200, 500, 1000].map(r => (
                    <TouchableOpacity
                      key={r}
                      style={[
                        styles.radiusChip,
                        {
                          paddingHorizontal: rScale(
                            isSmallScreen ? 8 : 11,
                            screenWidth,
                          ),
                        },
                        geofenceRadiusMeters === r && styles.radiusChipActive,
                      ]}
                      onPress={() => setGeofenceRadiusMeters(r)}
                    >
                      <Text
                        style={[
                          styles.radiusChipText,
                          { fontSize: rFont(12, screenWidth) },
                          geofenceRadiusMeters === r &&
                            styles.radiusChipTextActive,
                        ]}
                      >
                        {r}m
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>
          )}
        </View>

        {/* 6. Target Apps */}
        <View style={[styles.sectionHeaderRow, { marginTop: 18 }]}>
          <Text
            style={[
              styles.label,
              { fontSize: rFont(15, screenWidth), marginBottom: 0 },
            ]}
          >
            Target Apps ({selectedApps.length})
          </Text>
          <TouchableOpacity onPress={openAddAppsModal}>
            <Text style={styles.linkText}>+ Select Apps</Text>
          </TouchableOpacity>
        </View>

        <View
          style={[
            styles.card,
            { paddingHorizontal: rScale(isSmallScreen ? 12 : 16, screenWidth) },
          ]}
        >
          {selectedApps.map((app, index) => {
            const usedMins = todayUsageByPkg[app.packageName] || 0;
            const usedSecs =
              todayUsageSecondsByPkg[app.packageName] ?? usedMins * 60;
            const isLiveNow =
              isDeviceActive && currentAppPackage === app.packageName;
            return (
              <View key={app.packageName}>
                {index > 0 && <View style={styles.divider} />}
                <View style={styles.selectedAppRow}>
                  <TouchableOpacity
                    style={styles.redMinusBtn}
                    onPress={() => removeApp(app.packageName)}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  >
                    <Text
                      style={[
                        styles.redMinusText,
                        { fontSize: rFont(15, screenWidth) },
                      ]}
                    >
                      −
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={() =>
                      navigation.navigate('AppDetailUsage', {
                        device: device as any,
                        app: app as any,
                        isAlwaysAllowed: alwaysAllowedPackagesSet.has(
                          app.packageName,
                        ),
                        isBlocked: blockedPackagesSet.has(app.packageName),
                        activeLimitRule: existingRule,
                      })
                    }
                    style={{
                      flex: 1,
                      flexDirection: 'row',
                      alignItems: 'center',
                    }}
                  >
                    <View
                      style={[
                        styles.appIconBox,
                        {
                          width: appIconSize,
                          height: appIconSize,
                          borderRadius: rScale(10, screenWidth),
                          overflow: 'hidden',
                        },
                      ]}
                    >
                      {app.appIconUrl ? (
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
                            styles.appIconLetter,
                            { fontSize: rFont(15, screenWidth) },
                          ]}
                        >
                          {app.appName ? app.appName.charAt(0).toUpperCase() : '?'}
                        </Text>
                      )}
                    </View>

                    <View style={{ flex: 1, marginRight: 8 }}>
                      <Text
                        style={[
                          styles.selectedAppName,
                          { fontSize: rFont(15, screenWidth) },
                        ]}
                        numberOfLines={1}
                      >
                        {app.appName}
                      </Text>
                      <Text
                        style={{
                          fontSize: rFont(11.5, screenWidth),
                          color: isLiveNow
                            ? '#16A34A'
                            : usedSecs > 0
                              ? '#3B66F5'
                              : '#6B7280',
                          fontWeight: '600',
                          marginTop: 2,
                        }}
                      >
                        Used today: {formatLiveDuration(usedSecs)}
                        {isLiveNow ? '  ● Live' : ''}
                      </Text>
                    </View>
                  </TouchableOpacity>

                  {limitType === 'INDIVIDUAL_TIME' && (
                    <TouchableOpacity
                      style={styles.individualTimeBadge}
                      onPress={() => {
                        setCustomMinuteInput(
                          String(individualLimits[app.packageName] || 60),
                        );
                        setDurationTargetPkg(app.packageName);
                      }}
                    >
                      <Text
                        style={[
                          styles.individualTimeText,
                          { fontSize: rFont(13, screenWidth) },
                        ]}
                      >
                        {formatMinutes(individualLimits[app.packageName] || 60)}{' '}
                        ›
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            );
          })}

          {selectedApps.length > 0 && <View style={styles.divider} />}

          <TouchableOpacity
            style={styles.addAppsBtn}
            activeOpacity={0.7}
            onPress={openAddAppsModal}
          >
            <Text
              style={[
                styles.addAppsBtnText,
                { fontSize: rFont(15.5, screenWidth) },
              ]}
            >
              + Add or Remove Apps
            </Text>
          </TouchableOpacity>
        </View>

        {/* Primary Pill Submit Button matching SignUpScreen */}
        <TouchableOpacity
          style={[
            styles.primaryButton,
            {
              paddingVertical: rScale(isSmallScreen ? 13 : 15, screenWidth),
              marginTop: rScale(22, screenWidth),
            },
            savingRule && { opacity: 0.65 },
          ]}
          activeOpacity={0.85}
          disabled={savingRule}
          onPress={handleDone}
        >
          {savingRule ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text
              style={[
                styles.primaryButtonText,
                { fontSize: rFont(16, screenWidth) },
              ]}
            >
              {editingRuleId ? 'Update App Limit Rule' : 'Save & Sync Rule'}
            </Text>
          )}
        </TouchableOpacity>
      </ScrollView>

      {/* ========================================== */}
      {/* MODAL A: ADD APPS SELECTOR                 */}
      {/* ========================================== */}
      <Modal
        visible={isAddAppsVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setIsAddAppsVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.bottomSheet,
              {
                padding: rScale(20, screenWidth),
                maxWidth: contentMaxWidth,
                width: '100%',
                alignSelf: 'center',
              },
            ]}
          >
            <Text
              style={[styles.sheetTitle, { fontSize: rFont(18, screenWidth) }]}
            >
              Select Eligible Apps
            </Text>
            <Text
              style={{
                fontSize: rFont(12.5, screenWidth),
                color: '#6B7280',
                textAlign: 'center',
                marginBottom: 12,
              }}
            >
              Apps in Always Allowed or Blocked list cannot have time limits.
            </Text>

            <View
              style={[
                styles.sheetListBox,
                { maxHeight: Math.round(screenHeight * 0.48) },
              ]}
            >
              <FlatList
                data={userApps}
                keyExtractor={item => item.packageName}
                showsVerticalScrollIndicator={false}
                renderItem={({ item }) => {
                  const isAlways = alwaysAllowedPackagesSet.has(
                    item.packageName,
                  );
                  const isBlocked = blockedPackagesSet.has(item.packageName);
                  const isRestricted = isAlways || isBlocked;
                  const checked =
                    !isRestricted && draftPackages.includes(item.packageName);
                  const usedToday = todayUsageByPkg[item.packageName] || 0;
                  return (
                    <TouchableOpacity
                      style={[
                        styles.modalAppRow,
                        isRestricted && { opacity: 0.5 },
                      ]}
                      onPress={() => toggleDraftPackage(item.packageName)}
                    >
                      <View
                        style={[
                          styles.radioCircle,
                          {
                            width: radioSize,
                            height: radioSize,
                            borderRadius: radioSize / 2,
                          },
                          checked && styles.radioCircleSelected,
                        ]}
                      >
                        {checked ? (
                          <Text
                            style={[
                              styles.checkMark,
                              { fontSize: rFont(12, screenWidth) },
                            ]}
                          >
                            ✓
                          </Text>
                        ) : isRestricted ? (
                          <Text style={{ fontSize: 10 }}>🔒</Text>
                        ) : null}
                      </View>
                      <View
                        style={[
                          styles.appIconBox,
                          {
                            width: appIconSize,
                            height: appIconSize,
                            borderRadius: rScale(9, screenWidth),
                            overflow: 'hidden',
                          },
                        ]}
                      >
                        {item.appIconUrl ? (
                          <Image
                            source={{
                              uri: item.appIconUrl.startsWith('http')
                                ? item.appIconUrl
                                : `data:image/png;base64,${item.appIconUrl}`,
                            }}
                            style={{ width: '100%', height: '100%' }}
                            resizeMode="cover"
                          />
                        ) : (
                          <Text
                            style={[
                              styles.appIconLetter,
                              { fontSize: rFont(15, screenWidth) },
                            ]}
                          >
                            {item.appName.charAt(0).toUpperCase()}
                          </Text>
                        )}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.modalAppName,
                            { fontSize: rFont(14.5, screenWidth) },
                          ]}
                          numberOfLines={1}
                        >
                          {item.appName}
                        </Text>
                        {isAlways ? (
                          <Text
                            style={{
                              fontSize: rFont(11, screenWidth),
                              color: '#059669',
                              fontWeight: '600',
                            }}
                          >
                            Always Allowed (Exempt)
                          </Text>
                        ) : isBlocked ? (
                          <Text
                            style={{
                              fontSize: rFont(11, screenWidth),
                              color: '#DC2626',
                              fontWeight: '600',
                            }}
                          >
                            Blocked App (Unblock first)
                          </Text>
                        ) : (
                          <Text
                            style={{
                              fontSize: rFont(11, screenWidth),
                              color: '#6B7280',
                            }}
                          >
                            Used today: {formatMinutes(usedToday)}
                          </Text>
                        )}
                      </View>
                    </TouchableOpacity>
                  );
                }}
              />
            </View>

            <TouchableOpacity
              style={[
                styles.primaryButton,
                { paddingVertical: rScale(13, screenWidth), marginBottom: 10 },
              ]}
              onPress={confirmAddApps}
            >
              <Text
                style={[
                  styles.primaryButtonText,
                  { fontSize: rFont(15.5, screenWidth) },
                ]}
              >
                Confirm Selection ({draftPackages.length})
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setIsAddAppsVisible(false)}
            >
              <Text
                style={[
                  styles.cancelBtnText,
                  { fontSize: rFont(14.5, screenWidth) },
                ]}
              >
                Cancel
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ========================================== */}
      {/* MODAL B: TIME DURATION PICKER              */}
      {/* ========================================== */}
      <Modal
        visible={Boolean(durationTargetPkg)}
        animationType="fade"
        transparent
        onRequestClose={() => setDurationTargetPkg(null)}
      >
        <View
          style={[
            styles.centerBackdrop,
            { paddingHorizontal: rScale(20, screenWidth) },
          ]}
        >
          <View
            style={[
              styles.pickerCard,
              {
                padding: rScale(20, screenWidth),
                maxWidth: isTablet ? 460 : undefined,
              },
            ]}
          >
            <Text
              style={[styles.pickerTitle, { fontSize: rFont(17, screenWidth) }]}
            >
              Select Daily Limit
            </Text>
            <View style={styles.durationGrid}>
              {DURATION_OPTIONS.map(mins => (
                <TouchableOpacity
                  key={mins}
                  style={styles.durationChip}
                  onPress={() => {
                    if (durationTargetPkg === 'TOTAL') {
                      setTotalMinutes(mins);
                    } else if (durationTargetPkg) {
                      setIndividualLimits(prev => ({
                        ...prev,
                        [durationTargetPkg]: mins,
                      }));
                    }
                    setDurationTargetPkg(null);
                  }}
                >
                  <Text
                    style={[
                      styles.durationChipText,
                      { fontSize: rFont(14, screenWidth) },
                    ]}
                  >
                    {formatMinutes(mins)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Custom Minutes Entry */}
            <View style={styles.customMinutesRow}>
              <TextInput
                style={styles.customMinutesInput}
                value={customMinuteInput}
                onChangeText={setCustomMinuteInput}
                keyboardType="number-pad"
                placeholder="Custom minutes (e.g. 50)"
                placeholderTextColor="#9CA3AF"
              />
              <TouchableOpacity
                style={styles.customMinutesApplyBtn}
                onPress={() => {
                  const parsed = Math.max(
                    1,
                    Math.min(1440, parseInt(customMinuteInput || '60', 10) || 60),
                  );
                  if (durationTargetPkg === 'TOTAL') {
                    setTotalMinutes(parsed);
                  } else if (durationTargetPkg) {
                    setIndividualLimits(prev => ({
                      ...prev,
                      [durationTargetPkg]: parsed,
                    }));
                  }
                  setDurationTargetPkg(null);
                }}
              >
                <Text style={styles.customMinutesApplyText}>Apply</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setDurationTargetPkg(null)}
            >
              <Text
                style={[
                  styles.cancelBtnText,
                  { fontSize: rFont(15, screenWidth) },
                ]}
              >
                Cancel
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ========================================== */}
      {/* MODAL C: DOWNTIME START / END PICKER       */}
      {/* ========================================== */}
      <Modal
        visible={Boolean(downtimePickerTarget)}
        animationType="fade"
        transparent
        onRequestClose={() => setDowntimePickerTarget(null)}
      >
        <View
          style={[
            styles.centerBackdrop,
            { paddingHorizontal: rScale(20, screenWidth) },
          ]}
        >
          <View
            style={[
              styles.pickerCard,
              {
                padding: rScale(20, screenWidth),
                maxWidth: isTablet ? 460 : undefined,
              },
            ]}
          >
            <Text
              style={[styles.pickerTitle, { fontSize: rFont(17, screenWidth) }]}
            >
              {downtimePickerTarget === 'START'
                ? 'Select Start Time'
                : 'Select End Time'}
            </Text>
            <View style={styles.durationGrid}>
              {TIME_SLOTS.map(slot => (
                <TouchableOpacity
                  key={slot}
                  style={styles.durationChip}
                  onPress={() => {
                    if (downtimePickerTarget === 'START') {
                      setDowntimeStart(slot);
                    } else {
                      setDowntimeEnd(slot);
                    }
                    setDowntimePickerTarget(null);
                  }}
                >
                  <Text
                    style={[
                      styles.durationChipText,
                      { fontSize: rFont(14, screenWidth) },
                    ]}
                  >
                    {slot}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setDowntimePickerTarget(null)}
            >
              <Text
                style={[
                  styles.cancelBtnText,
                  { fontSize: rFont(15, screenWidth) },
                ]}
              >
                Cancel
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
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
    fontWeight: '600',
  },
  topDonePill: {
    backgroundColor: '#3B66F5',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 24,
  },
  topDoneText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  scrollContent: {
    flexGrow: 1,
  },
  pageTitle: {
    fontWeight: '700',
    color: '#1F2937',
    marginBottom: 6,
  },
  pageSubtitle: {
    color: '#6B7280',
    lineHeight: 20,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  label: {
    fontWeight: '600',
    color: '#1F2937',
    marginBottom: 8,
  },
  linkText: {
    color: '#3B66F5',
    fontWeight: '700',
    fontSize: 13.5,
  },
  input: {
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    color: '#1F2937',
  },
  card: {
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    paddingVertical: 4,
  },
  savedRuleCard: {
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    padding: 13,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  savedRuleCardEditing: {
    borderColor: '#3B66F5',
    backgroundColor: '#EFF6FF',
  },
  savedRuleTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  savedRuleTitle: {
    fontWeight: '700',
    color: '#1F2937',
  },
  savedRuleSub: {
    color: '#6B7280',
    marginTop: 3,
  },
  savedRuleActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  ruleActionPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  ruleActionEditText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#3B66F5',
  },
  ruleActionDeleteText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#DC2626',
  },
  radioOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
  },
  optionTextCol: {
    flex: 1,
    marginRight: 14,
  },
  optionTitle: {
    fontWeight: '600',
    color: '#1F2937',
    marginBottom: 4,
  },
  optionDesc: {
    color: '#6B7280',
  },
  radioCircle: {
    borderWidth: 1.5,
    borderColor: '#D1D5DB',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioCircleSelected: {
    backgroundColor: '#3B66F5',
    borderColor: '#3B66F5',
  },
  checkMark: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  divider: {
    height: 1,
    backgroundColor: '#E5E7EB',
  },
  dayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
  },
  dayLabel: {
    fontWeight: '500',
    color: '#1F2937',
  },
  calendarDaysRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    gap: 4,
  },
  dayPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayPillActive: {
    backgroundColor: '#3B66F5',
    borderColor: '#3B66F5',
  },
  dayPillText: {
    fontWeight: '600',
    color: '#4B5563',
  },
  dayPillTextActive: {
    color: '#FFFFFF',
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 15,
    gap: 8,
  },
  timeLabel: {
    fontWeight: '600',
    color: '#1F2937',
    flexShrink: 1,
  },
  timeValueRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  timeValueText: {
    color: '#3B66F5',
    fontWeight: '700',
    marginRight: 6,
  },
  chevron: {
    color: '#9CA3AF',
  },
  geofenceHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  geofenceDetails: {
    paddingBottom: 12,
  },
  useCurrentGpsBtn: {
    marginTop: 10,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  useCurrentGpsText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#3B66F5',
  },
  geoInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 12,
  },
  geoLocationOkBox: {
    marginTop: 10,
    backgroundColor: '#ECFDF5',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  geoLocationOkTitle: {
    fontWeight: '700',
    color: '#047857',
  },
  geoLocationOkCoords: {
    color: '#065F46',
    marginTop: 2,
  },
  geoHintText: {
    marginTop: 8,
    color: '#6B7280',
    lineHeight: 17,
  },
  geoFieldLabel: {
    fontWeight: '600',
    color: '#4B5563',
  },
  geoTextInput: {
    flex: 1,
    textAlign: 'right',
    color: '#1F2937',
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginLeft: 12,
  },
  geoRadiusRow: {
    justifyContent: 'space-between',
    marginTop: 12,
    gap: 8,
  },
  radiusChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  radiusChip: {
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  radiusChipActive: {
    backgroundColor: '#3B66F5',
    borderColor: '#3B66F5',
  },
  radiusChipText: {
    fontWeight: '600',
    color: '#4B5563',
  },
  radiusChipTextActive: {
    color: '#FFFFFF',
  },
  selectedAppRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  redMinusBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  redMinusText: {
    color: '#FFFFFF',
    fontWeight: '800',
    lineHeight: 17,
  },
  appIconBox: {
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  appIconLetter: {
    fontWeight: '700',
    color: '#3B66F5',
  },
  selectedAppName: {
    fontWeight: '600',
    color: '#1F2937',
  },
  individualTimeBadge: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 16,
  },
  individualTimeText: {
    fontWeight: '700',
    color: '#3B66F5',
  },
  addAppsBtn: {
    paddingVertical: 15,
    alignItems: 'center',
  },
  addAppsBtnText: {
    fontWeight: '700',
    color: '#3B66F5',
  },
  primaryButton: {
    backgroundColor: '#3B66F5',
    borderRadius: 28,
    alignItems: 'center',
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  bottomSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '85%',
  },
  sheetTitle: {
    fontWeight: '700',
    color: '#1F2937',
    textAlign: 'center',
    marginBottom: 4,
  },
  sheetListBox: {
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    paddingHorizontal: 14,
    marginBottom: 16,
  },
  modalAppRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 12,
  },
  modalAppName: {
    fontWeight: '600',
    color: '#1F2937',
  },
  cancelBtn: {
    paddingVertical: 10,
    alignItems: 'center',
  },
  cancelBtnText: {
    color: '#6B7280',
    fontWeight: '600',
  },
  centerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  pickerCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
  },
  pickerTitle: {
    fontWeight: '700',
    color: '#1F2937',
    textAlign: 'center',
    marginBottom: 16,
  },
  durationGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 14,
  },
  durationChip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
  },
  durationChipText: {
    fontWeight: '700',
    color: '#3B66F5',
  },
  customMinutesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  customMinutesInput: {
    flex: 1,
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#1F2937',
    fontSize: 14,
  },
  customMinutesApplyBtn: {
    backgroundColor: '#3B66F5',
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  customMinutesApplyText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
});

export default AppLimitsScreen;
