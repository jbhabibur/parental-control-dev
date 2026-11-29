import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  Image,
  FlatList,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  Alert,
  Modal,
  TextInput,
  Linking,
  Switch,
  StyleSheet,
  StatusBar,
  AppState,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import * as Keychain from 'react-native-keychain';
import apiClient from '../api/client';
import { SERVER_URL } from '../config/server';
import { RootStackParamList } from '../navigation/AppNavigator';
import { socket, connectParentSocket } from '../services/socketService';
import { useTheme as useGlobalTheme, AppThemeMode } from '../theme/theme';
import { useLanguage } from '../i18n/LanguageContext';
import {
  Bell,
  Plus,
  Camera,
  Smartphone,
  Headphones,
  Battery,
  BatteryCharging,
  Wifi,
  Signal,
  Lock,
  Unlock,
  Clock,
  Package,
  Shield,
  MessageSquare,
  Eye,
  Image as ImageIcon,
  Phone,
  Globe,
  History,
  Zap,
} from 'lucide-react-native';

// ==========================================
// 1. TYPES & THEMES
// ==========================================
export interface AppItem {
  id: string;
  packageName: string;
  appName: string;
  appIconUrl?: string | null;
  isSystemApp: boolean;
  isEmergencyApp?: boolean;
  isInstalled: boolean;
  isBlocked?: boolean;
  isAlwaysAllowed?: boolean;
  installedAt: string;
  uninstalledAt: string | null;
}

export interface DeviceAlertSummary {
  unreadCount?: number;
  pendingRequestsCount?: number;
  deviceOnCount?: number;
  missingPermissionsCount?: number;
  lastTurnedOnText?: string;
}

export type AppManagementMode =
  | 'ALLOW_ALL'
  | 'APPROVAL_REQUIRED'
  | 'BLOCK_ALL';

export interface PermissionRequestItem {
  id: string;
  childDeviceId: string;
  type: 'APP_ACCESS' | 'APP_INSTALL' | 'APP_UNINSTALL' | 'WEBSITE_ACCESS';
  packageName: string | null;
  appName: string | null;
  appIconUrl?: string | null;
  reason: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'COMPLETED';
  approvalType?: 'TEMPORARY' | 'PERMANENT' | null;
  approvedDurationMinutes?: number | null;
  expiresAt?: string | null;
  respondedAt?: string | null;
  createdAt: string;
}

export interface ScreenEventItem {
  id: string;
  state: 'ON' | 'OFF';
  timestamp: string;
  deviceName?: string;
}

export interface GalleryPhotoItem {
  id: string;
  filename: string;
  mediaType?: 'IMAGE' | 'VIDEO';
  mimeType?: string;
  takenAt: number;
  width?: number;
  height?: number;
  durationMs?: number;
  fileSize?: number;
  thumbnailBase64: string;
  hasHighRes?: boolean;
  highResBase64?: string | null;
  fileUrl?: string | null;
}

export interface SafeBrowsingSummary {
  filterMode: 'BLOCKLIST' | 'WHITELIST_ONLY';
  safeSearchEnabled: boolean;
  externalBrowserProtection: boolean;
  blockExternalBrowsers: boolean;
  blockIncognitoAndDoh: boolean;
  blockVpnsAndProxies: boolean;
  dohConfigured: boolean;
  dotConfigured: boolean;
  blockedDomainsCount: number;
  allowedDomainsCount: number;
  totalHistoryCount: number;
  blockedHistoryCount: number;
  pendingRequestsCount: number;
  lastVisitedDomain?: string | null;
  lastVisitedAction?: 'ALLOWED' | 'BLOCKED' | 'FLAGGED' | null;
  lastVisitedAt?: string | null;
}

export interface ChildDevice {
  id: string;
  hardwareId: string;
  deviceName: string;
  deviceModel: string | null;
  isActive: boolean;
  isLocked?: boolean;
  lockPin?: string | null;
  isInternetBlocked?: boolean;
  preventGalleryDelete?: boolean;
  allowAppInstall?: boolean;
  allowUninstall?: boolean;
  installMode?: AppManagementMode;
  uninstallMode?: AppManagementMode;
  isDeviceOwner?: boolean;
  batteryLevel?: number | null;
  isCharging?: boolean;
  networkType?: string | null;
  osVersion?: string | null;
  lastSyncedAt?: string | null;
  createdAt?: string;
  appSummary?: {
    total: number;
    installed: number;
    uninstalled: number;
    blocked?: number;
    alwaysAllowed?: number;
    limited?: number;
    temporarilyUnlocked?: number;
    uninstallUnlocked?: number;
  };
  installedApps?: AppItem[];
  uninstalledApps?: AppItem[];
  blockedPackages?: string[];
  allowedPackages?: string[];
  alwaysAllowedPackages?: string[];
  temporarilyUnlockedPackages?: string[];
  temporaryUnlocks?: Record<string, number>;
  uninstallUnlockedPackages?: string[];
  uninstallUnlocks?: Record<string, number>;
  permissionRequests?: PermissionRequestItem[];
  appLimitRules?: any[];
  todayUsageByPackage?: Record<string, number>;
  safeBrowsingSummary?: SafeBrowsingSummary;
  alertSummary?: DeviceAlertSummary;
  screenState?: {
    isScreenOn: boolean | null;
    lastChangedAt: string | null;
    events: ScreenEventItem[];
  };
  gallerySummary?: {
    total: number;
    updatedAt: string | null;
    preview: GalleryPhotoItem[];
  };
}

export type ThemeKey = 'ocean' | 'emerald' | 'sunset' | 'midnight';

export interface DashboardTheme {
  key: ThemeKey;
  name: string;
  subtitle: string;
  primary: string;
  primarySoft: string;
  screenBg: string;
  cardBg: string;
  textPrimary: string;
  textSecondary: string;
  border: string;
  statusBarStyle: 'light-content' | 'dark-content';
}

export const DASHBOARD_THEMES: Record<ThemeKey, DashboardTheme> = {
  ocean: {
    key: 'ocean',
    name: 'Ocean Blue',
    subtitle: 'Classic royal blue & soft slate',
    primary: '#3563F6',
    primarySoft: '#EEF2FF',
    screenBg: '#F3F5FA',
    cardBg: '#FFFFFF',
    textPrimary: '#111827',
    textSecondary: '#6B7280',
    border: '#E5E7EB',
    statusBarStyle: 'light-content',
  },
  emerald: {
    key: 'emerald',
    name: 'Emerald Fresh',
    subtitle: 'Calm green & soft mint surface',
    primary: '#059669',
    primarySoft: '#ECFDF5',
    screenBg: '#F2FBF7',
    cardBg: '#FFFFFF',
    textPrimary: '#0F172A',
    textSecondary: '#475569',
    border: '#D1FAE5',
    statusBarStyle: 'light-content',
  },
  sunset: {
    key: 'sunset',
    name: 'Sunset Warm',
    subtitle: 'Warm amber-coral & cream tint',
    primary: '#EA580C',
    primarySoft: '#FFF7ED',
    screenBg: '#FDF7F2',
    cardBg: '#FFFFFF',
    textPrimary: '#1C1917',
    textSecondary: '#57534E',
    border: '#FFEDD5',
    statusBarStyle: 'light-content',
  },
  midnight: {
    key: 'midnight',
    name: 'Midnight Slate',
    subtitle: 'Sleek dark mode for low light',
    primary: '#6366F1',
    primarySoft: '#1E293B',
    screenBg: '#0B1120',
    cardBg: '#111827',
    textPrimary: '#F8FAFC',
    textSecondary: '#94A3B8',
    border: '#1E293B',
    statusBarStyle: 'light-content',
  },
};

type BottomTabKey = 'device' | 'family' | 'settings';

type Props = NativeStackScreenProps<RootStackParamList, 'Home'>;

// ==========================================
// 2. RESPONSIVE HELPERS
// ==========================================
const BASE_WIDTH = 390;

const rScale = (size: number, screenWidth: number, factor = 0.25): number => {
  const scaled = (screenWidth / BASE_WIDTH) * size;
  return Math.round(size + (scaled - size) * factor);
};

const rFont = (size: number, screenWidth: number): number => {
  const scaledSize = rScale(size, screenWidth, 0.25);
  return Math.round(PixelRatio.roundToNearestPixel(scaledSize));
};

// ==========================================
// 3. SERVICE
// ==========================================
const THEME_SERVICE_KEY = 'parent_dashboard_theme';

const getAuthToken = async (): Promise<string> => {
  const credentials = await Keychain.getGenericPassword();
  return credentials ? credentials.password : '';
};

const clearSessionService = async (): Promise<void> => {
  await Keychain.resetGenericPassword();
};

const saveSelectedThemeService = async (themeKey: ThemeKey): Promise<void> => {
  try {
    await Keychain.setGenericPassword(THEME_SERVICE_KEY, themeKey, {
      service: THEME_SERVICE_KEY,
    });
  } catch {
    // Ignore storage errors if keychain is unavailable
  }
};

const loadSelectedThemeService = async (): Promise<ThemeKey | null> => {
  try {
    const stored = await Keychain.getGenericPassword({
      service: THEME_SERVICE_KEY,
    });
    if (stored && stored.password && stored.password in DASHBOARD_THEMES) {
      return stored.password as ThemeKey;
    }
    return null;
  } catch {
    return null;
  }
};

const DASHBOARD_STALE_TIME_MS = 12000;
const FALLBACK_POLL_INTERVAL_MS = 45000;

let dashboardMemoryCache: {
  parentId: string;
  devices: ChildDevice[];
  fetchedAt: number;
} | null = null;

const fetchParentDashboardService = async (): Promise<ChildDevice[]> => {
  const response = await apiClient.get('/parent/dashboard');
  return response.data?.data?.devices || [];
};

const unbindChildDeviceService = async (
  childDeviceId: string,
): Promise<void> => {
  await apiClient.delete(`/device/${childDeviceId}/unbind`);
};

// ==========================================
// 4. UI COMPONENT
// ==========================================
const HomeScreen: React.FC<Props> = ({ route, navigation }) => {
  const { parent } = route.params;
  const { width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { themeMode, theme: globalTheme, setThemeMode } = useGlobalTheme();
  const { language, setLanguage, t } = useLanguage();

  const isSmallScreen = screenWidth < 360;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 640 : undefined;
  const hPad = rScale(isSmallScreen ? 12 : 16, screenWidth);
  const topInsetPad = Math.max(insets.top, StatusBar.currentHeight || 0);

  const initialDevices = useMemo<ChildDevice[]>(() => {
    if (Array.isArray(parent?.devices) && parent.devices.length > 0) {
      return parent.devices;
    }
    if (
      dashboardMemoryCache &&
      dashboardMemoryCache.parentId === parent?.id &&
      Array.isArray(dashboardMemoryCache.devices)
    ) {
      return dashboardMemoryCache.devices;
    }
    return [];
  }, [parent?.devices, parent?.id]);

  const [devices, setDevices] = useState<ChildDevice[]>(initialDevices);
  const [selectedChildId, setSelectedChildId] = useState<string | null>(
    initialDevices[0]?.id ?? null,
  );
  const [deviceMetaModalVisible, setDeviceMetaModalVisible] = useState(false);
  const [togglingInstantBlock, setTogglingInstantBlock] = useState(false);
  const [togglingSafeBrowsing, setTogglingSafeBrowsing] = useState(false);
  const [isSocketConnected, setIsSocketConnected] = useState<boolean>(
    socket.connected,
  );
  const [pinLockModalVisible, setPinLockModalVisible] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [liveScreenBanner, setLiveScreenBanner] = useState<{
    deviceName: string;
    state: 'ON' | 'OFF';
    timestamp: string;
  } | null>(null);
  const [screenModalVisible, setScreenModalVisible] = useState(false);
  const [screenEventsList, setScreenEventsList] = useState<ScreenEventItem[]>(
    [],
  );
  const [loadingScreenEvents, setLoadingScreenEvents] = useState(false);

  const [galleryModalVisible, setGalleryModalVisible] = useState(false);
  const [galleryPhotos, setGalleryPhotos] = useState<GalleryPhotoItem[]>([]);
  const [loadingGallery, setLoadingGallery] = useState(false);
  const [selectedGalleryPhoto, setSelectedGalleryPhoto] =
    useState<GalleryPhotoItem | null>(null);
  const [selectedPhotoHighRes, setSelectedPhotoHighRes] = useState<
    string | null
  >(null);
  const [loadingHighRes, setLoadingHighRes] = useState(false);
  const [gallerySelectMode, setGallerySelectMode] = useState(false);
  const [selectedGalleryIds, setSelectedGalleryIds] = useState<string[]>([]);
  const [galleryMediaFilter, setGalleryMediaFilter] = useState<'ALL' | 'IMAGE' | 'VIDEO'>('ALL');
  const [deletingGalleryPhotos, setDeletingGalleryPhotos] = useState(false);
  const [preventGalleryDelete, setPreventGalleryDelete] = useState(true);
  const [togglingGalleryProtection, setTogglingGalleryProtection] =
    useState(false);

  useEffect(() => {
    if (!liveScreenBanner) return;
    const t = setTimeout(() => setLiveScreenBanner(null), 5000);
    return () => clearTimeout(t);
  }, [liveScreenBanner]);

  const openScreenActivityModal = async (child: ChildDevice) => {
    setScreenEventsList(child.screenState?.events || []);
    setScreenModalVisible(true);
    setLoadingScreenEvents(true);
    try {
      const res = await apiClient.get(`/device/${child.id}/screen-events`);
      if (Array.isArray(res.data?.data?.events)) {
        setScreenEventsList(res.data.data.events);
      }
    } catch {
      // keep cached events
    } finally {
      setLoadingScreenEvents(false);
    }
  };

  const openGalleryPhotoViewer = async (
    child: ChildDevice,
    photo: GalleryPhotoItem,
  ) => {
    setSelectedGalleryPhoto(photo);
    setSelectedPhotoHighRes(photo.highResBase64 || null);
    setLoadingHighRes(!photo.highResBase64 && !photo.fileUrl);
    try {
      const res = await apiClient.get(
        `/device/${child.id}/gallery/${encodeURIComponent(photo.id)}/highres`,
      );
      const data = res.data?.data;
      if (data?.highResBase64 || data?.fileUrl) {
        if (data.highResBase64) {
          setSelectedPhotoHighRes(data.highResBase64);
        }
        setLoadingHighRes(false);
        setGalleryPhotos(prev =>
          prev.map(p =>
            p.id === photo.id
              ? {
                ...p,
                hasHighRes: true,
                highResBase64: data.highResBase64 || p.highResBase64,
                fileUrl: data.fileUrl || p.fileUrl,
              }
              : p,
          ),
        );
        setSelectedGalleryPhoto(curr =>
          curr && curr.id === photo.id
            ? {
              ...curr,
              hasHighRes: true,
              highResBase64: data.highResBase64 || curr.highResBase64,
              fileUrl: data.fileUrl || curr.fileUrl,
            }
            : curr,
        );
      } else {
        setTimeout(() => setLoadingHighRes(false), 12000);
      }
    } catch {
      setLoadingHighRes(false);
    }
  };

  const openGalleryModal = async (
    child: ChildDevice,
    initialPhoto?: GalleryPhotoItem,
  ) => {
    setGalleryPhotos(child.gallerySummary?.preview || []);
    setPreventGalleryDelete(child.preventGalleryDelete ?? true);
    setGallerySelectMode(false);
    setSelectedGalleryIds([]);
    if (initialPhoto) {
      openGalleryPhotoViewer(child, initialPhoto);
    } else {
      setSelectedGalleryPhoto(null);
      setSelectedPhotoHighRes(null);
    }
    setGalleryModalVisible(true);
    setLoadingGallery(true);
    try {
      const res = await apiClient.get(`/device/${child.id}/gallery`);
      if (Array.isArray(res.data?.data?.photos)) {
        setGalleryPhotos(res.data.data.photos);
      }
      if (typeof res.data?.data?.preventGalleryDelete === 'boolean') {
        setPreventGalleryDelete(res.data.data.preventGalleryDelete);
      }
    } catch {
      // keep preview
    } finally {
      setLoadingGallery(false);
    }
  };

  const handleDeleteGalleryPhotos = (
    child: ChildDevice,
    mediaIds: string[],
  ) => {
    if (!mediaIds.length || deletingGalleryPhotos) return;
    Alert.alert(
      'Delete Media',
      `Delete ${mediaIds.length} item${mediaIds.length > 1 ? 's' : ''} from Parent Gallery & Child device?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setDeletingGalleryPhotos(true);
            try {
              await apiClient.post(`/device/${child.id}/gallery/delete`, {
                mediaIds,
              });
              const idSet = new Set(mediaIds);
              setGalleryPhotos(prev => prev.filter(p => !idSet.has(p.id)));
              if (selectedGalleryPhoto && idSet.has(selectedGalleryPhoto.id)) {
                setSelectedGalleryPhoto(null);
                setSelectedPhotoHighRes(null);
              }
              setSelectedGalleryIds([]);
              setGallerySelectMode(false);
              setDevices(prev =>
                prev.map(d => {
                  if (d.id !== child.id || !d.gallerySummary) return d;
                  const nextPreview = d.gallerySummary.preview.filter(
                    p => !idSet.has(p.id),
                  );
                  return {
                    ...d,
                    gallerySummary: {
                      ...d.gallerySummary,
                      total: Math.max(
                        0,
                        d.gallerySummary.total - mediaIds.length,
                      ),
                      preview: nextPreview,
                    },
                  };
                }),
              );
            } catch (err: any) {
              Alert.alert(
                'Delete Failed',
                err?.response?.data?.message || 'Could not delete photo(s).',
              );
            } finally {
              setDeletingGalleryPhotos(false);
            }
          },
        },
      ],
    );
  };

  const handleToggleGalleryProtection = async (child: ChildDevice) => {
    if (togglingGalleryProtection) return;
    const nextValue = !preventGalleryDelete;
    setTogglingGalleryProtection(true);
    try {
      await apiClient.post(`/device/${child.id}/gallery-protection`, {
        preventGalleryDelete: nextValue,
      });
      setPreventGalleryDelete(nextValue);
      setDevices(prev =>
        prev.map(d =>
          d.id === child.id ? { ...d, preventGalleryDelete: nextValue } : d,
        ),
      );
    } catch (err: any) {
      Alert.alert(
        'Update Failed',
        err?.response?.data?.message ||
        'Could not update child delete protection.',
      );
    } finally {
      setTogglingGalleryProtection(false);
    }
  };
  const [childDropdownOpen, setChildDropdownOpen] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<BottomTabKey>('device');
  const [themeKey, setThemeKey] = useState<ThemeKey>('ocean');
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [fetching, setFetching] = useState<boolean>(
    initialDevices.length === 0,
  );
  const [unbindingId, setUnbindingId] = useState<string | null>(null);
  const [nowEpochMs, setNowEpochMs] = useState<number>(Date.now());

  const devicesRef = useRef<ChildDevice[]>(devices);
  useEffect(() => {
    devicesRef.current = devices;
    if (parent?.id && devices.length > 0) {
      dashboardMemoryCache = {
        parentId: parent.id,
        devices,
        fetchedAt: dashboardMemoryCache?.fetchedAt || Date.now(),
      };
    }
  }, [devices, parent?.id]);

  const lastFetchedAtRef = useRef<number>(
    dashboardMemoryCache?.parentId === parent?.id
      ? dashboardMemoryCache?.fetchedAt ?? 0
      : 0,
  );
  const isFetchingRef = useRef<boolean>(false);
  const isFocusedRef = useRef<boolean>(false);
  const hasConnectedOnceRef = useRef<boolean>(socket.connected);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowEpochMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const theme = DASHBOARD_THEMES[themeKey];

  useEffect(() => {
    const hydrateTheme = async () => {
      const saved = await loadSelectedThemeService();
      if (saved) {
        setThemeKey(saved);
      }
    };
    hydrateTheme();
  }, []);

  const handleSelectTheme = async (nextTheme: ThemeKey) => {
    setThemeKey(nextTheme);
    await saveSelectedThemeService(nextTheme);
  };

  const selectedChild = useMemo<ChildDevice | undefined>(() => {
    if (devices.length === 0) {
      return undefined;
    }
    return devices.find(d => d.id === selectedChildId) || devices[0];
  }, [devices, selectedChildId]);

  useEffect(() => {
    if (devices.length === 0) {
      setSelectedChildId(null);
      return;
    }
    const stillExists = devices.some(d => d.id === selectedChildId);
    if (!stillExists) {
      setSelectedChildId(devices[0].id);
    }
  }, [devices, selectedChildId]);

  const loadDashboard = useCallback(
    async (
      arg:
        | boolean
        | { force?: boolean; isPullToRefresh?: boolean; silent?: boolean } = false,
    ) => {
      const opts =
        typeof arg === 'boolean'
          ? { isPullToRefresh: arg, force: arg, silent: false }
          : arg;
      const isPullToRefresh = Boolean(opts.isPullToRefresh);
      const force = Boolean(opts.force || isPullToRefresh);
      const silent = Boolean(opts.silent);

      const now = Date.now();
      const hasCachedDevices = devicesRef.current.length > 0;
      const isFresh =
        lastFetchedAtRef.current > 0 &&
        now - lastFetchedAtRef.current < DASHBOARD_STALE_TIME_MS;

      if (!force && hasCachedDevices && isFresh) {
        return;
      }
      if (isFetchingRef.current && !isPullToRefresh) {
        return;
      }

      isFetchingRef.current = true;
      try {
        if (isPullToRefresh) {
          setRefreshing(true);
        } else if (!silent) {
          setFetching(true);
        }

        const updatedDevices = await fetchParentDashboardService();
        const fetchedAt = Date.now();
        lastFetchedAtRef.current = fetchedAt;
        if (parent?.id) {
          dashboardMemoryCache = {
            parentId: parent.id,
            devices: updatedDevices,
            fetchedAt,
          };
        }
        setDevices(updatedDevices);
      } catch (error: any) {
        if (isPullToRefresh) {
          const message =
            error.response?.data?.message || 'Failed to refresh child devices.';
          Alert.alert('Refresh Error', message);
        }
      } finally {
        isFetchingRef.current = false;
        setRefreshing(false);
        setFetching(false);
      }
    },
    [parent?.id],
  );

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      setActiveTab('device');
      connectParentSocket();
      loadDashboard({ force: false });
      return () => {
        isFocusedRef.current = false;
      };
    }, [loadDashboard]),
  );

  // Sync immediately when app returns from background to foreground
  useEffect(() => {
    const sub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active' && isFocusedRef.current) {
        connectParentSocket();
        loadDashboard({ force: true, silent: devicesRef.current.length > 0 });
      }
    });
    return () => sub.remove();
  }, [loadDashboard]);

  // Fallback polling ONLY when socket is disconnected & screen is active
  useEffect(() => {
    if (isSocketConnected) return;
    const fallbackTimer = setInterval(() => {
      if (
        !socket.connected &&
        isFocusedRef.current &&
        AppState.currentState === 'active'
      ) {
        connectParentSocket();
        loadDashboard({ force: true, silent: devicesRef.current.length > 0 });
      }
    }, FALLBACK_POLL_INTERVAL_MS);
    return () => clearInterval(fallbackTimer);
  }, [isSocketConnected, loadDashboard]);

  // Real-time Socket listeners per child device
  useEffect(() => {
    connectParentSocket();
    setIsSocketConnected(socket.connected);

    const handleSocketConnect = () => {
      setIsSocketConnected(true);
      if (hasConnectedOnceRef.current) {
        // Reconnected after a drop -> fetch missed updates immediately
        loadDashboard({ force: true, silent: devicesRef.current.length > 0 });
      }
      hasConnectedOnceRef.current = true;
    };

    const handleSocketDisconnect = () => {
      setIsSocketConnected(false);
    };

    socket.on('connect', handleSocketConnect);
    socket.on('disconnect', handleSocketDisconnect);

    const handleFamilySync = (payload: { devices: ChildDevice[] }) => {
      if (Array.isArray(payload?.devices)) {
        setDevices(payload.devices);
      }
    };

    const handleAppsUpdated = (payload: {
      deviceId: string;
      appSummary: {
        total: number;
        installed: number;
        uninstalled: number;
        blocked?: number;
        alwaysAllowed?: number;
      };
      installedApps: AppItem[];
      uninstalledApps: AppItem[];
      blockedPackages?: string[];
      allowedPackages?: string[];
      alwaysAllowedPackages?: string[];
      appLimitRules?: any[];
    }) => {
      setDevices(prev =>
        prev.map(device =>
          device.id === payload.deviceId
            ? {
              ...device,
              appSummary: payload.appSummary,
              installedApps: payload.installedApps,
              uninstalledApps: payload.uninstalledApps,
              blockedPackages:
                payload.blockedPackages ?? device.blockedPackages,
              allowedPackages:
                payload.allowedPackages ?? device.allowedPackages,
              alwaysAllowedPackages:
                payload.alwaysAllowedPackages ?? device.alwaysAllowedPackages,
              appLimitRules: payload.appLimitRules ?? device.appLimitRules,
            }
            : device,
        ),
      );
    };

    const handleUsageSynced = (payload: {
      deviceId?: string;
      todayUsageByPackage?: Record<string, number>;
    }) => {
      if (!payload?.deviceId || !payload.todayUsageByPackage) return;
      setDevices(prev =>
        prev.map(device =>
          device.id === payload.deviceId
            ? {
              ...device,
              todayUsageByPackage: {
                ...(device.todayUsageByPackage || {}),
                ...payload.todayUsageByPackage,
              },
            }
            : device,
        ),
      );
    };

    const handleDeviceBound = (payload: {
      deviceId?: string;
      device?: ChildDevice;
    }) => {
      loadDashboard(false);
    };

    const handlePermissionRequest = (payload: {
      request?: PermissionRequestItem;
      device?: { id?: string };
    }) => {
      const targetId =
        payload?.device?.id || payload?.request?.childDeviceId;
      if (!targetId) return;
      const incomingReq = payload?.request;
      setDevices(prev =>
        prev.map(device => {
          if (device.id !== targetId) return device;
          const existingList = Array.isArray(device.permissionRequests)
            ? device.permissionRequests
            : [];
          const alreadyInList = incomingReq
            ? existingList.some(r => r.id === incomingReq.id)
            : false;
          const nextRequests = incomingReq
            ? alreadyInList
              ? existingList.map(r =>
                r.id === incomingReq.id ? incomingReq : r,
              )
              : [incomingReq, ...existingList]
            : existingList;
          const nextPendingCount = nextRequests.filter(
            r => r.status === 'PENDING',
          ).length;
          const nextWebsitePendingCount = nextRequests.filter(
            r => r.type === 'WEBSITE_ACCESS' && r.status === 'PENDING',
          ).length;
          const prevDeviceOn =
            device.alertSummary?.deviceOnCount ?? (device.isActive ? 1 : 0);
          return {
            ...device,
            permissionRequests: nextRequests,
            alertSummary: {
              ...device.alertSummary,
              unreadCount: nextPendingCount + prevDeviceOn,
              pendingRequestsCount: nextPendingCount,
            },
            ...(incomingReq?.type === 'WEBSITE_ACCESS' && device.safeBrowsingSummary
              ? {
                  safeBrowsingSummary: {
                    ...device.safeBrowsingSummary,
                    pendingRequestsCount: nextWebsitePendingCount,
                  },
                }
              : {}),
          };
        }),
      );
    };

    const handlePermissionRequestUpdated = (payload: {
      request?: PermissionRequestItem;
      deviceId?: string;
    }) => {
      const updatedReq = payload?.request;
      const targetId = payload?.deviceId || updatedReq?.childDeviceId;
      if (!targetId || !updatedReq) return;
      setDevices(prev =>
        prev.map(device => {
          if (device.id !== targetId) return device;
          const existingList = Array.isArray(device.permissionRequests)
            ? device.permissionRequests
            : [];
          const nextRequests = existingList.some(r => r.id === updatedReq.id)
            ? existingList.map(r => (r.id === updatedReq.id ? updatedReq : r))
            : [updatedReq, ...existingList];
          const nextPendingCount = nextRequests.filter(
            r => r.status === 'PENDING',
          ).length;
          const nextWebsitePendingCount = nextRequests.filter(
            r => r.type === 'WEBSITE_ACCESS' && r.status === 'PENDING',
          ).length;
          const prevDeviceOn =
            device.alertSummary?.deviceOnCount ?? (device.isActive ? 1 : 0);
          return {
            ...device,
            permissionRequests: nextRequests,
            alertSummary: {
              ...device.alertSummary,
              unreadCount: nextPendingCount + prevDeviceOn,
              pendingRequestsCount: nextPendingCount,
            },
            ...(updatedReq.type === 'WEBSITE_ACCESS' && device.safeBrowsingSummary
              ? {
                  safeBrowsingSummary: {
                    ...device.safeBrowsingSummary,
                    pendingRequestsCount: nextWebsitePendingCount,
                  },
                }
              : {}),
          };
        }),
      );
    };

    const handleDeviceStatus = (payload: {
      deviceId: string;
      isActive: boolean;
    }) => {
      setDevices(prev =>
        prev.map(device =>
          device.id === payload.deviceId
            ? { ...device, isActive: payload.isActive }
            : device,
        ),
      );
    };

    const handleDeviceAlert = (payload: {
      deviceId: string;
      category?: 'device' | 'permissions';
      unreadCount?: number;
      missingPermissionsCount?: number;
      deviceOnCount?: number;
    }) => {
      setDevices(prev =>
        prev.map(device => {
          if (device.id !== payload.deviceId) {
            return device;
          }

          const prevUnread = device.alertSummary?.unreadCount ?? 0;
          const prevMissing = device.alertSummary?.missingPermissionsCount ?? 0;
          const prevDeviceOn =
            device.alertSummary?.deviceOnCount ?? (device.isActive ? 1 : 0);

          return {
            ...device,
            alertSummary: {
              ...device.alertSummary,
              unreadCount:
                typeof payload.unreadCount === 'number'
                  ? payload.unreadCount
                  : prevUnread + 1,
              deviceOnCount:
                typeof payload.deviceOnCount === 'number'
                  ? payload.deviceOnCount
                  : payload.category === 'device'
                    ? prevDeviceOn + 1
                    : prevDeviceOn,
              missingPermissionsCount:
                typeof payload.missingPermissionsCount === 'number'
                  ? payload.missingPermissionsCount
                  : payload.category === 'permissions'
                    ? prevMissing + 1
                    : prevMissing,
            },
          };
        }),
      );
    };

    const handleDeviceUnbound = (payload: { deviceId?: string }) => {
      if (!payload?.deviceId) return;
      setDevices(prev => prev.filter(d => d.id !== payload.deviceId));
    };

    const handleTelemetryUpdated = (payload: {
      deviceId?: string;
      batteryLevel?: number | null;
      isCharging?: boolean;
      networkType?: string | null;
      lastSyncedAt?: string;
    }) => {
      if (!payload?.deviceId) return;
      setDevices(prev =>
        prev.map(device =>
          device.id === payload.deviceId
            ? {
              ...device,
              batteryLevel:
                payload.batteryLevel !== undefined
                  ? payload.batteryLevel
                  : device.batteryLevel,
              isCharging:
                payload.isCharging !== undefined
                  ? payload.isCharging
                  : device.isCharging,
              networkType:
                payload.networkType !== undefined
                  ? payload.networkType
                  : device.networkType,
              lastSyncedAt: payload.lastSyncedAt ?? device.lastSyncedAt,
              isActive: true,
            }
            : device,
        ),
      );
    };

    const handleDeviceLockUpdated = (payload: {
      deviceId?: string;
      isLocked?: boolean;
      lockPin?: string | null;
    }) => {
      if (!payload?.deviceId) return;
      setDevices(prev =>
        prev.map(d =>
          d.id === payload.deviceId
            ? {
              ...d,
              isLocked:
                typeof payload.isLocked === 'boolean'
                  ? payload.isLocked
                  : d.isLocked,
              lockPin:
                payload.lockPin !== undefined ? payload.lockPin : d.lockPin,
            }
            : d,
        ),
      );
    };

    socket.on('family:sync', handleFamilySync);
    socket.on('parent:apps_updated', handleAppsUpdated);
    socket.on('parent:usage_synced', handleUsageSynced);
    socket.on('parent:device_bound', handleDeviceBound);
    socket.on('parent:permission_request', handlePermissionRequest);
    socket.on(
      'parent:permission_request_updated',
      handlePermissionRequestUpdated,
    );
    socket.on('parent:permission_off', handleDeviceAlert);
    socket.on('device:status', handleDeviceStatus);
    socket.on('device:alert', handleDeviceAlert);
    socket.on('parent:device_alert', handleDeviceAlert);
    socket.on('parent:device_unbound', handleDeviceUnbound);
    socket.on('parent:telemetry_updated', handleTelemetryUpdated);
    socket.on('parent:device_lock_updated', handleDeviceLockUpdated);

    const handleScreenEvent = (payload: {
      deviceId?: string;
      deviceName?: string;
      isScreenOn?: boolean;
      lastChangedAt?: string;
      event?: ScreenEventItem;
    }) => {
      if (!payload?.deviceId || !payload?.event) return;
      setDevices(prev =>
        prev.map(device => {
          if (device.id !== payload.deviceId) return device;
          const prevEvents = device.screenState?.events || [];
          return {
            ...device,
            screenState: {
              isScreenOn: Boolean(payload.isScreenOn),
              lastChangedAt: payload.lastChangedAt || payload.event!.timestamp,
              events: [payload.event!, ...prevEvents].slice(0, 60),
            },
          };
        }),
      );
      setLiveScreenBanner({
        deviceName: payload.deviceName || 'Child Device',
        state: payload.event.state,
        timestamp: payload.event.timestamp,
      });
    };

    const handleGalleryUpdated = (payload: {
      deviceId?: string;
      total?: number;
      updatedAt?: string;
      preview?: GalleryPhotoItem[];
    }) => {
      if (!payload?.deviceId) return;
      setDevices(prev =>
        prev.map(device => {
          if (device.id !== payload.deviceId) return device;
          return {
            ...device,
            gallerySummary: {
              total: payload.total || 0,
              updatedAt: payload.updatedAt || null,
              preview: payload.preview || [],
            },
          };
        }),
      );
    };

    const handleGalleryHighResReady = (payload: {
      deviceId?: string;
      mediaId?: string;
      mediaType?: 'IMAGE' | 'VIDEO';
      mimeType?: string;
      fileUrl?: string;
      highResBase64?: string;
    }) => {
      if (!payload?.mediaId || (!payload?.highResBase64 && !payload?.fileUrl)) return;
      setGalleryPhotos(prev =>
        prev.map(p =>
          p.id === payload.mediaId
            ? {
              ...p,
              hasHighRes: true,
              highResBase64: payload.highResBase64 || p.highResBase64,
              fileUrl: payload.fileUrl || p.fileUrl,
            }
            : p,
        ),
      );
      setSelectedGalleryPhoto(curr => {
        if (curr && curr.id === payload.mediaId) {
          if (payload.highResBase64) {
            setSelectedPhotoHighRes(payload.highResBase64);
          }
          setLoadingHighRes(false);
          return {
            ...curr,
            hasHighRes: true,
            highResBase64: payload.highResBase64 || curr.highResBase64,
            fileUrl: payload.fileUrl || curr.fileUrl,
          };
        }
        return curr;
      });
    };

    const handleSafeBrowsingUpdated = (payload: any) => {
      if (!payload?.deviceId) return;
      setDevices(prev =>
        prev.map(device => {
          if (device.id !== payload.deviceId) return device;
          const prevSummary = device.safeBrowsingSummary || ({} as SafeBrowsingSummary);
          return {
            ...device,
            safeBrowsingSummary: {
              ...prevSummary,
              ...payload,
            },
          };
        }),
      );
    };

    const handleSafeBrowsingHistoryLogged = (payload: {
      deviceId?: string;
      entry?: { domain?: string; action?: 'ALLOWED' | 'BLOCKED' | 'FLAGGED'; visitedAt?: string };
    }) => {
      if (!payload?.deviceId || !payload?.entry) return;
      setDevices(prev =>
        prev.map(device => {
          if (device.id !== payload.deviceId) return device;
          const prevSummary = device.safeBrowsingSummary || {
            filterMode: 'BLOCKLIST',
            safeSearchEnabled: true,
            externalBrowserProtection: true,
            blockExternalBrowsers: false,
            blockIncognitoAndDoh: true,
            blockVpnsAndProxies: true,
            dohConfigured: false,
            dotConfigured: false,
            blockedDomainsCount: 0,
            allowedDomainsCount: 0,
            totalHistoryCount: 0,
            blockedHistoryCount: 0,
            pendingRequestsCount: 0,
          };
          return {
            ...device,
            safeBrowsingSummary: {
              ...prevSummary,
              totalHistoryCount: (prevSummary.totalHistoryCount || 0) + 1,
              blockedHistoryCount:
                (prevSummary.blockedHistoryCount || 0) +
                (payload.entry?.action === 'BLOCKED' ? 1 : 0),
              lastVisitedDomain: payload.entry?.domain || prevSummary.lastVisitedDomain,
              lastVisitedAction: payload.entry?.action || prevSummary.lastVisitedAction,
              lastVisitedAt: payload.entry?.visitedAt || new Date().toISOString(),
            },
          };
        }),
      );
    };

    socket.on('parent:screen_event', handleScreenEvent);
    socket.on('parent:gallery_updated', handleGalleryUpdated);
    socket.on('parent:gallery_highres_ready', handleGalleryHighResReady);
    socket.on('parent:safe_browsing_updated', handleSafeBrowsingUpdated);
    socket.on('safe_browsing:history_logged', handleSafeBrowsingHistoryLogged);

    return () => {
      socket.off('connect', handleSocketConnect);
      socket.off('disconnect', handleSocketDisconnect);
      socket.off('family:sync', handleFamilySync);
      socket.off('parent:apps_updated', handleAppsUpdated);
      socket.off('parent:usage_synced', handleUsageSynced);
      socket.off('parent:device_bound', handleDeviceBound);
      socket.off('parent:permission_request', handlePermissionRequest);
      socket.off(
        'parent:permission_request_updated',
        handlePermissionRequestUpdated,
      );
      socket.off('parent:permission_off', handleDeviceAlert);
      socket.off('device:status', handleDeviceStatus);
      socket.off('device:alert', handleDeviceAlert);
      socket.off('parent:device_alert', handleDeviceAlert);
      socket.off('parent:device_unbound', handleDeviceUnbound);
      socket.off('parent:telemetry_updated', handleTelemetryUpdated);
      socket.off('parent:device_lock_updated', handleDeviceLockUpdated);
      socket.off('parent:screen_event', handleScreenEvent);
      socket.off('parent:gallery_updated', handleGalleryUpdated);
      socket.off('parent:gallery_highres_ready', handleGalleryHighResReady);
      socket.off('parent:safe_browsing_updated', handleSafeBrowsingUpdated);
      socket.off('safe_browsing:history_logged', handleSafeBrowsingHistoryLogged);
    };
  }, [loadDashboard]);

  const executeUnbindChild = async (child: ChildDevice): Promise<void> => {
    try {
      setUnbindingId(child.id);
      await unbindChildDeviceService(child.id);
      setDevices(prev => prev.filter(d => d.id !== child.id));
      Alert.alert(
        'Unbound',
        `${child.deviceName} has been removed from your family list.`,
      );
    } catch (error: any) {
      const message =
        error.response?.data?.message ||
        'Failed to unbind child device. Please try again.';
      Alert.alert('Unbind Failed', message);
    } finally {
      setUnbindingId(null);
    }
  };

  const handleConfirmUnbindChild = (child: ChildDevice): void => {
    Alert.alert(
      'Unbind Child Device',
      `Are you sure you want to unbind "${child.deviceName}"? Monitoring and app rules for this device will stop.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unbind',
          style: 'destructive',
          onPress: () => executeUnbindChild(child),
        },
      ],
    );
  };

  const handleLogout = async (): Promise<void> => {
    dashboardMemoryCache = null;
    lastFetchedAtRef.current = 0;
    socket.disconnect();
    await clearSessionService();
    navigation.replace('SignIn');
  };

  const deviceOnCount = selectedChild
    ? selectedChild.alertSummary?.deviceOnCount ??
    (selectedChild.isActive ? 1 : 0)
    : 0;

  const childRequests = useMemo<PermissionRequestItem[]>(() => {
    return Array.isArray(selectedChild?.permissionRequests)
      ? selectedChild!.permissionRequests!
      : [];
  }, [selectedChild]);

  const pendingRequestsList = useMemo<PermissionRequestItem[]>(() => {
    return childRequests.filter(r => r.status === 'PENDING');
  }, [childRequests]);

  const pendingRequestsCount = selectedChild
    ? pendingRequestsList.length ||
    (selectedChild.alertSummary?.pendingRequestsCount ?? 0)
    : 0;

  const orderedDevices = useMemo(() => {
    if (!selectedChildId) return devices;
    const idx = devices.findIndex(d => d.id === selectedChildId);
    if (idx <= 0) return devices;
    const copy = [...devices];
    const [picked] = copy.splice(idx, 1);
    return [picked, ...copy];
  }, [devices, selectedChildId]);

  const todayScreenTimeSummary = useMemo(() => {
    const usageMap = selectedChild?.todayUsageByPackage || {};
    const entries = Object.entries(usageMap)
      .map(([pkg, mins]) => ({ pkg, mins: Number(mins) || 0 }))
      .filter(e => e.mins > 0)
      .sort((a, b) => b.mins - a.mins);

    const totalMinutes = entries.reduce((sum, e) => sum + e.mins, 0);
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    const formattedTotal = h > 0 ? `${h}h ${m}m` : `${m}m`;

    const topEntry = entries[0];
    const topAppObj = topEntry
      ? (selectedChild?.installedApps || []).find(
        a => a.packageName === topEntry.pkg,
      )
      : null;

    return {
      totalMinutes,
      formattedTotal,
      activeAppsCount: entries.length,
      topAppName: topAppObj?.appName || topEntry?.pkg || null,
      topAppMinutes: topEntry?.mins || 0,
      topAppObj,
    };
  }, [selectedChild]);

  const handleOpenPinLockModal = () => {
    if (!selectedChild) return;
    setPinInput(selectedChild.lockPin || '');
    setPinLockModalVisible(true);
  };

  const handleLockWithPin = async () => {
    if (!selectedChild || togglingInstantBlock) return;
    const cleanPin = pinInput.trim();
    if (!/^\d{4,6}$/.test(cleanPin)) {
      Alert.alert('Invalid PIN', 'Please enter a 4 to 6 digit numeric PIN.');
      return;
    }
    setTogglingInstantBlock(true);
    try {
      const res = await apiClient.post(
        `/device/${selectedChild.id}/remote-controls`,
        {
          isLocked: true,
          lockPin: cleanPin,
        },
      );
      setDevices(prev =>
        prev.map(d =>
          d.id === selectedChild.id
            ? {
              ...d,
              isLocked: true,
              lockPin: res.data?.data?.lockPin || cleanPin,
            }
            : d,
        ),
      );
      setPinLockModalVisible(false);
      Alert.alert(
        'Device Locked 🔒',
        `${selectedChild.deviceName} is now locked with PIN ${cleanPin}.`,
      );
    } catch (err: any) {
      Alert.alert(
        'Failed',
        err?.response?.data?.message || 'Could not lock child device.',
      );
    } finally {
      setTogglingInstantBlock(false);
    }
  };

  const handleUnlockChildDevice = async () => {
    if (!selectedChild || togglingInstantBlock) return;
    setTogglingInstantBlock(true);
    try {
      await apiClient.post(`/device/${selectedChild.id}/remote-controls`, {
        isLocked: false,
      });
      setDevices(prev =>
        prev.map(d =>
          d.id === selectedChild.id ? { ...d, isLocked: false } : d,
        ),
      );
      setPinLockModalVisible(false);
      Alert.alert(
        'Device Unlocked 🔓',
        `${selectedChild.deviceName} has been unlocked.`,
      );
    } catch (err: any) {
      Alert.alert(
        'Failed',
        err?.response?.data?.message || 'Could not unlock child device.',
      );
    } finally {
      setTogglingInstantBlock(false);
    }
  };

  const latestAccessRequest = useMemo<PermissionRequestItem | null>(() => {
    if (pendingRequestsList.length > 0) {
      return pendingRequestsList[0];
    }
    return childRequests.length > 0 ? childRequests[0] : null;
  }, [pendingRequestsList, childRequests]);

  const activeTempUnlockOverview = useMemo(() => {
    const unlocks = selectedChild?.temporaryUnlocks || {};
    const entries = Object.entries(unlocks)
      .map(([pkg, untilMs]) => ({ pkg, untilMs: Number(untilMs) }))
      .filter(item => Number.isFinite(item.untilMs) && item.untilMs > nowEpochMs)
      .sort((a, b) => a.untilMs - b.untilMs);

    if (entries.length === 0) return null;
    const first = entries[0];
    const diffSec = Math.max(0, Math.floor((first.untilMs - nowEpochMs) / 1000));
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    const matchedApp = (selectedChild?.installedApps || []).find(
      a => a.packageName === first.pkg,
    );
    return {
      packageName: first.pkg,
      matchedApp,
      appName: matchedApp?.appName || first.pkg,
      countdownText: `${String(mins).padStart(2, '0')}:${String(secs).padStart(
        2,
        '0',
      )}`,
      totalActive: entries.length,
    };
  }, [selectedChild, nowEpochMs]);

  const totalAlertCount = deviceOnCount + pendingRequestsCount;

  const handleOpenDeviceAlerts = (
    initialTab: 'all' | 'device' | 'permissions' = 'all',
  ) => {
    if (!selectedChild) {
      Alert.alert('No Child Device', 'Please add a child device first.');
      return;
    }

    navigation.navigate('DeviceAlerts', {
      device: selectedChild,
      missingPermissionsCount: pendingRequestsCount,
      initialTab,
    });
  };

  const handleOpenAppManagement = () => {
    if (!selectedChild) {
      Alert.alert('No Child Device', 'Please add a child device first.');
      return;
    }

    navigation.navigate('AppManagement', { device: selectedChild });
  };

  const handleOpenChildDeviceDetails = () => {
    if (!selectedChild) {
      Alert.alert('No Child Device', 'Please add a child device first.');
      return;
    }

    navigation.navigate('ChildDeviceDetails', { device: selectedChild });
  };

  const formatRequestTimeShort = (isoDate?: string): string => {
    if (!isoDate) return 'Just now';
    const d = new Date(isoDate);
    if (Number.isNaN(d.getTime())) return 'Just now';
    return d.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const avatarSize = rScale(isSmallScreen ? 36 : 40, screenWidth);

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: theme.screenBg }]}
      edges={['left', 'right']}
    >
      <StatusBar barStyle={theme.statusBarStyle} />

      {/* Top Header with Safe Top Inset + Child Dropdown (Down Chevron) */}
      <View
        style={[
          styles.topHeader,
          {
            backgroundColor: theme.primary,
            paddingTop: topInsetPad + rScale(10, screenWidth),
            paddingBottom: rScale(12, screenWidth),
            paddingHorizontal: hPad,
          },
        ]}
      >
        <View
          style={[
            styles.headerInner,
            contentMaxWidth
              ? { maxWidth: contentMaxWidth, alignSelf: 'center' }
              : null,
          ]}
        >
          <TouchableOpacity
            style={styles.childDropdownTrigger}
            activeOpacity={0.8}
            onPress={() => {
              if (devices.length > 0) {
                setChildDropdownOpen(prev => !prev);
              } else {
                navigation.navigate('AddChildDevice');
              }
            }}
          >
            <View
              style={[
                styles.avatarCircle,
                {
                  width: avatarSize,
                  height: avatarSize,
                  borderRadius: avatarSize / 2,
                },
              ]}
            >
              <Smartphone size={rFont(19, screenWidth)} color={theme.primary} strokeWidth={2.2} />
            </View>

            <View style={styles.headerTextWrap}>
              <View style={styles.titleChevronRow}>
                <Text
                  style={[
                    styles.childTitle,
                    { fontSize: rFont(16, screenWidth) },
                  ]}
                  numberOfLines={1}
                >
                  {selectedChild
                    ? selectedChild.deviceName
                    : 'Add Child Device'}
                </Text>
                {devices.length > 0 && (
                  <Text
                    style={[
                      styles.downChevron,
                      { fontSize: rFont(14, screenWidth) },
                    ]}
                  >
                    {childDropdownOpen ? '▴' : '▾'}
                  </Text>
                )}
              </View>

              <View style={styles.statusRow}>
                <View
                  style={[
                    styles.statusChip,
                    selectedChild?.isActive
                      ? styles.statusChipOnline
                      : styles.statusChipOffline,
                    { flexDirection: 'row', alignItems: 'center', gap: 4 },
                  ]}
                >
                  {selectedChild?.isCharging ? (
                    <BatteryCharging size={12} color="#FFFFFF" strokeWidth={2.2} />
                  ) : (
                    <Battery size={12} color="#FFFFFF" strokeWidth={2.2} />
                  )}
                  <Text
                    style={[
                      styles.statusChipText,
                      { fontSize: rFont(10.5, screenWidth) },
                    ]}
                  >
                    {selectedChild
                      ? selectedChild.batteryLevel !== null &&
                        selectedChild.batteryLevel !== undefined
                        ? `${selectedChild.batteryLevel}%`
                        : '--%'
                      : 'No Device'}
                  </Text>
                </View>

                <View
                  style={[
                    styles.statusChip,
                    selectedChild?.isActive
                      ? styles.statusChipOnline
                      : styles.statusChipOffline,
                    { flexDirection: 'row', alignItems: 'center', gap: 4 },
                  ]}
                >
                  {selectedChild?.networkType === 'WIFI' ? (
                    <Wifi size={12} color="#FFFFFF" strokeWidth={2.2} />
                  ) : (
                    <Signal size={12} color="#FFFFFF" strokeWidth={2.2} />
                  )}
                  <Text
                    style={[
                      styles.statusChipText,
                      { fontSize: rFont(10.5, screenWidth) },
                    ]}
                  >
                    {selectedChild?.networkType === 'WIFI'
                      ? 'Wi-Fi'
                      : selectedChild?.networkType === 'MOBILE_DATA'
                        ? 'Mobile Data'
                        : selectedChild?.isActive
                          ? 'Online'
                          : 'Offline'}
                  </Text>
                </View>
              </View>
            </View>
          </TouchableOpacity>

          {/* Right Live/Sync Status, Bell & "+" Add Child Icon */}
          <View style={styles.headerRightIcons}>
            {fetching && !refreshing ? (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: 'rgba(255,255,255,0.18)',
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 12,
                  gap: 5,
                }}
              >
                <ActivityIndicator size="small" color="#FFFFFF" />
                <Text
                  style={{
                    color: '#FFFFFF',
                    fontSize: rFont(10.5, screenWidth),
                    fontWeight: '700',
                  }}
                >
                  Syncing
                </Text>
              </View>
            ) : (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: 'rgba(255,255,255,0.16)',
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 12,
                  gap: 5,
                }}
              >
                <View
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 3.5,
                    backgroundColor: isSocketConnected ? '#4ADE80' : '#FBBF24',
                  }}
                />
                <Text
                  style={{
                    color: '#FFFFFF',
                    fontSize: rFont(10.5, screenWidth),
                    fontWeight: '700',
                  }}
                >
                  {isSocketConnected ? 'Live' : 'Reconnecting'}
                </Text>
              </View>
            )}

            <TouchableOpacity
              style={styles.headerIconBtn}
              activeOpacity={0.8}
              onPress={() => handleOpenDeviceAlerts('all')}
            >
              <Text style={{ fontSize: rFont(19, screenWidth) }}>🔔</Text>
              {totalAlertCount > 0 && <View style={styles.bellRedDot} />}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.headerIconBtn}
              activeOpacity={0.8}
              onPress={() => navigation.navigate('AddChildDevice')}
            >
              <View
                style={[
                  styles.addCircleOutline,
                  {
                    width: rScale(23, screenWidth),
                    height: rScale(23, screenWidth),
                    borderRadius: rScale(11.5, screenWidth),
                  },
                ]}
              >
                <Text
                  style={[
                    styles.addPlusSign,
                    {
                      fontSize: rFont(15, screenWidth),
                      lineHeight: rFont(17, screenWidth),
                    },
                  ]}
                >
                  +
                </Text>
              </View>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {/* Main Scroll Content */}
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          {
            padding: hPad,
            paddingBottom: rScale(24, screenWidth),
            maxWidth: contentMaxWidth,
            width: '100%',
            alignSelf: 'center',
          },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() =>
              loadDashboard({ force: true, isPullToRefresh: true })
            }
            colors={[theme.primary]}
            tintColor={theme.primary}
          />
        }
      >
        {activeTab === 'settings' ? (
          /* Settings Tab: Modern Profile, Unified Theme Grid, Language, Live Sync & Sign Out */
          <View style={{ gap: rScale(14, screenWidth) }}>
            {/* 1. Account Profile Hero Card */}
            <View
              style={[
                styles.themeGridCard,
                {
                  backgroundColor: theme.cardBg,
                  borderColor: theme.border,
                  padding: rScale(16, screenWidth),
                  marginBottom: 0,
                },
              ]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: rScale(12, screenWidth) }}>
                <View
                  style={{
                    width: rScale(48, screenWidth),
                    height: rScale(48, screenWidth),
                    borderRadius: rScale(24, screenWidth),
                    backgroundColor: theme.primarySoft,
                    borderWidth: 1.5,
                    borderColor: theme.primary,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text
                    style={{
                      fontSize: rFont(19, screenWidth),
                      fontWeight: '800',
                      color: theme.primary,
                    }}
                  >
                    {(parent?.name?.[0] || parent?.email?.[0] || 'P').toUpperCase()}
                  </Text>
                </View>

                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontSize: rFont(15.5, screenWidth),
                      fontWeight: '800',
                      color: theme.textPrimary,
                    }}
                    numberOfLines={1}
                  >
                    {parent?.name || 'Parent Account'}
                  </Text>
                  <Text
                    style={{
                      fontSize: rFont(12.5, screenWidth),
                      color: theme.textSecondary,
                      marginTop: 2,
                    }}
                    numberOfLines={1}
                  >
                    {parent?.email}
                  </Text>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      marginTop: 8,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        backgroundColor: 'rgba(16, 185, 129, 0.12)',
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        borderRadius: 999,
                        gap: 5,
                      }}
                    >
                      <View
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 3,
                          backgroundColor: '#10B981',
                        }}
                      />
                      <Text
                        style={{
                          fontSize: rFont(11, screenWidth),
                          fontWeight: '700',
                          color: '#059669',
                        }}
                      >
                        Active Session
                      </Text>
                    </View>
                    <View
                      style={{
                        backgroundColor: theme.primarySoft,
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        borderRadius: 999,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: rFont(11, screenWidth),
                          fontWeight: '700',
                          color: theme.primary,
                        }}
                      >
                        {devices.length} {devices.length === 1 ? 'Child' : 'Children'}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>
            </View>

            {/* 2. Unified Appearance & Theme Selector (2x2 Modern Grid) */}
            <View
              style={[
                styles.themeGridCard,
                {
                  backgroundColor: theme.cardBg,
                  borderColor: theme.border,
                  padding: rScale(14, screenWidth),
                  marginBottom: 0,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: rFont(14.5, screenWidth),
                  fontWeight: '800',
                  color: theme.textPrimary,
                  marginBottom: 4,
                }}
              >
                {t('appearanceTheme')}
              </Text>
              <Text
                style={{
                  fontSize: rFont(12, screenWidth),
                  color: theme.textSecondary,
                  marginBottom: rScale(12, screenWidth),
                }}
              >
                Choose a color theme for your dashboard
              </Text>

              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  gap: rScale(10, screenWidth),
                }}
              >
                {(Object.keys(DASHBOARD_THEMES) as ThemeKey[]).map(key => {
                  const item = DASHBOARD_THEMES[key];
                  const isSelected = themeKey === key;

                  return (
                    <TouchableOpacity
                      key={item.key}
                      activeOpacity={0.85}
                      onPress={() => {
                        handleSelectTheme(item.key);
                        setThemeMode(
                          item.key === 'midnight'
                            ? 'dark'
                            : item.key === 'emerald'
                              ? 'light'
                              : 'default',
                        );
                      }}
                      style={{
                        width: '48%',
                        padding: rScale(12, screenWidth),
                        borderRadius: 14,
                        borderWidth: isSelected ? 1.8 : 1,
                        borderColor: isSelected ? item.primary : theme.border,
                        backgroundColor: isSelected
                          ? theme.primarySoft
                          : 'transparent',
                      }}
                    >
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          marginBottom: 8,
                        }}
                      >
                        <View
                          style={{
                            width: rScale(24, screenWidth),
                            height: rScale(24, screenWidth),
                            borderRadius: rScale(12, screenWidth),
                            backgroundColor: item.primary,
                            borderWidth: 2,
                            borderColor: 'rgba(255,255,255,0.6)',
                          }}
                        />
                        {isSelected && (
                          <View
                            style={{
                              backgroundColor: item.primary,
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: 999,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: rFont(10, screenWidth),
                                fontWeight: '800',
                                color: '#FFFFFF',
                              }}
                            >
                              Active
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text
                        style={{
                          fontSize: rFont(13.5, screenWidth),
                          fontWeight: '700',
                          color: theme.textPrimary,
                        }}
                        numberOfLines={1}
                      >
                        {item.name}
                      </Text>
                      <Text
                        style={{
                          fontSize: rFont(11, screenWidth),
                          color: theme.textSecondary,
                          marginTop: 2,
                        }}
                        numberOfLines={2}
                      >
                        {item.subtitle}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* 3. Language Selector */}
            <View
              style={[
                styles.themeGridCard,
                {
                  backgroundColor: theme.cardBg,
                  borderColor: theme.border,
                  padding: rScale(14, screenWidth),
                  marginBottom: 0,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: rFont(14.5, screenWidth),
                  fontWeight: '800',
                  color: theme.textPrimary,
                  marginBottom: 4,
                }}
              >
                {t('languageLabel')}
              </Text>
              <Text
                style={{
                  fontSize: rFont(12, screenWidth),
                  color: theme.textSecondary,
                  marginBottom: rScale(10, screenWidth),
                }}
              >
                Switch app display language
              </Text>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {(['en', 'bn'] as const).map(lang => {
                  const active = language === lang;
                  return (
                    <TouchableOpacity
                      key={lang}
                      activeOpacity={0.85}
                      onPress={() => setLanguage(lang)}
                      style={{
                        flex: 1,
                        paddingVertical: rScale(11, screenWidth),
                        borderRadius: 12,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: active
                          ? theme.primary
                          : theme.primarySoft,
                        borderWidth: 1,
                        borderColor: active ? theme.primary : theme.border,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: rFont(13, screenWidth),
                          fontWeight: '700',
                          color: active ? '#FFFFFF' : theme.textPrimary,
                        }}
                      >
                        {lang === 'en' ? `🇺🇸  ${t('langEnglish')}` : `🇧🇩  ${t('langBangla')}`}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* 4. Real-Time Connection & Manual Sync */}
            <View
              style={[
                styles.themeGridCard,
                {
                  backgroundColor: theme.cardBg,
                  borderColor: theme.border,
                  padding: rScale(14, screenWidth),
                  marginBottom: 0,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                },
              ]}
            >
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text
                  style={{
                    fontSize: rFont(14, screenWidth),
                    fontWeight: '700',
                    color: theme.textPrimary,
                  }}
                >
                  Real-Time Sync
                </Text>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    marginTop: 4,
                  }}
                >
                  <View
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: isSocketConnected ? '#10B981' : '#F59E0B',
                    }}
                  />
                  <Text
                    style={{
                      fontSize: rFont(12, screenWidth),
                      color: theme.textSecondary,
                    }}
                  >
                    {isSocketConnected
                      ? 'Live Socket Connected'
                      : 'Reconnecting (Fallback Sync Active)'}
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                activeOpacity={0.85}
                disabled={refreshing || fetching}
                onPress={() =>
                  loadDashboard({ force: true, isPullToRefresh: true })
                }
                style={{
                  backgroundColor: theme.primarySoft,
                  borderColor: theme.primary,
                  borderWidth: 1,
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: 10,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                {(refreshing || fetching) && (
                  <ActivityIndicator size="small" color={theme.primary} />
                )}
                <Text
                  style={{
                    fontSize: rFont(12.5, screenWidth),
                    fontWeight: '700',
                    color: theme.primary,
                  }}
                >
                  {refreshing || fetching ? 'Syncing...' : 'Sync Now'}
                </Text>
              </TouchableOpacity>
            </View>

            {/* 5. Sign Out Button */}
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={handleLogout}
              style={{
                backgroundColor: 'rgba(239, 68, 68, 0.1)',
                borderColor: 'rgba(239, 68, 68, 0.3)',
                borderWidth: 1,
                borderRadius: 14,
                paddingVertical: rScale(14, screenWidth),
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text
                style={{
                  fontSize: rFont(14.5, screenWidth),
                  fontWeight: '800',
                  color: '#EF4444',
                }}
              >
                Sign Out
              </Text>
            </TouchableOpacity>
          </View>
        ) : activeTab === 'family' ? (
          /* Family Tab: All Children List + Unbind + "+ Add Child Device" */
          <View>
            <View style={styles.familyHeaderRow}>
              <Text
                style={[
                  styles.familySectionTitle,
                  {
                    color: theme.textPrimary,
                    fontSize: rFont(15, screenWidth),
                  },
                ]}
                numberOfLines={1}
              >
                Connected Children ({devices.length})
              </Text>
              <TouchableOpacity
                style={[
                  styles.addChildPillBtn,
                  { backgroundColor: theme.primary },
                ]}
                activeOpacity={0.85}
                onPress={() => navigation.navigate('AddChildDevice')}
              >
                <Text
                  style={[
                    styles.addChildPillText,
                    { fontSize: rFont(12, screenWidth) },
                  ]}
                >
                  + Add Child Device
                </Text>
              </TouchableOpacity>
            </View>

            {devices.length === 0 ? (
              fetching ? (
                <View
                  style={[
                    styles.emptyCard,
                    {
                      backgroundColor: theme.cardBg,
                      borderColor: theme.border,
                      padding: rScale(24, screenWidth),
                      alignItems: 'center',
                    },
                  ]}
                >
                  <ActivityIndicator size="large" color={theme.primary} />
                  <Text
                    style={[
                      styles.emptyTitle,
                      {
                        color: theme.textPrimary,
                        fontSize: rFont(15, screenWidth),
                        marginTop: 12,
                      },
                    ]}
                  >
                    Loading child devices...
                  </Text>
                  <Text
                    style={[
                      styles.emptySub,
                      {
                        color: theme.textSecondary,
                        fontSize: rFont(12.5, screenWidth),
                      },
                    ]}
                  >
                    Fetching real-time status &amp; policies
                  </Text>
                </View>
              ) : (
                <View
                  style={[
                    styles.emptyCard,
                    {
                      backgroundColor: theme.cardBg,
                      borderColor: theme.border,
                      padding: rScale(20, screenWidth),
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.emptyTitle,
                      {
                        color: theme.textPrimary,
                        fontSize: rFont(15.5, screenWidth),
                      },
                    ]}
                  >
                    No child devices linked
                  </Text>
                  <Text
                    style={[
                      styles.emptySub,
                      {
                        color: theme.textSecondary,
                        fontSize: rFont(13, screenWidth),
                      },
                    ]}
                  >
                    Tap &quot;+ Add Child Device&quot; to connect a child device.
                  </Text>
                </View>
              )
            ) : (
              devices.map(child => {
                const isSelected = selectedChild?.id === child.id;
                const isUnbinding = unbindingId === child.id;

                return (
                  <View
                    key={child.id}
                    style={[
                      styles.childListCard,
                      {
                        padding: rScale(13, screenWidth),
                        backgroundColor: theme.cardBg,
                        borderColor: isSelected ? theme.primary : theme.border,
                      },
                    ]}
                  >
                    <TouchableOpacity
                      activeOpacity={0.85}
                      onPress={() => {
                        setSelectedChildId(child.id);
                        setActiveTab('device');
                      }}
                    >
                      <View style={styles.childListTop}>
                        <View style={styles.flexShrinkWrap}>
                          <Text
                            style={[
                              styles.childListName,
                              {
                                color: theme.textPrimary,
                                fontSize: rFont(14.5, screenWidth),
                              },
                            ]}
                            numberOfLines={1}
                          >
                            {child.deviceName}
                          </Text>
                          <Text
                            style={[
                              styles.childListModel,
                              {
                                color: theme.textSecondary,
                                fontSize: rFont(12, screenWidth),
                              },
                            ]}
                            numberOfLines={1}
                          >
                            {child.deviceModel || 'Android Device'}
                          </Text>
                        </View>

                        <Text
                          style={[
                            styles.badgeState,
                            { fontSize: rFont(11.5, screenWidth) },
                            child.isActive
                              ? styles.badgeStateOnline
                              : styles.badgeStateOffline,
                          ]}
                        >
                          {child.isActive ? 'Online' : 'Offline'}
                        </Text>
                      </View>

                      {child.appSummary && (
                        <View style={styles.summaryChipRow}>
                          <Text
                            style={[
                              styles.chipBlue,
                              {
                                backgroundColor: theme.primarySoft,
                                color: theme.primary,
                                fontSize: rFont(11.5, screenWidth),
                              },
                            ]}
                          >
                            Installed: {child.appSummary.installed}
                          </Text>
                          <Text
                            style={[
                              styles.chipRed,
                              { fontSize: rFont(11.5, screenWidth) },
                            ]}
                          >
                            Uninstalled: {child.appSummary.uninstalled}
                          </Text>
                        </View>
                      )}
                    </TouchableOpacity>

                    {/* Unbind Action Row */}
                    <View style={styles.unbindActionRow}>
                      <TouchableOpacity
                        style={[
                          styles.selectChildBtn,
                          { backgroundColor: theme.primarySoft },
                        ]}
                        activeOpacity={0.8}
                        onPress={() => {
                          setSelectedChildId(child.id);
                          setActiveTab('device');
                        }}
                      >
                        <Text
                          style={[
                            styles.selectChildBtnText,
                            {
                              color: theme.primary,
                              fontSize: rFont(12, screenWidth),
                            },
                          ]}
                        >
                          {isSelected ? 'Selected' : 'Select'}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.unbindBtn,
                          isUnbinding && styles.disabledBtn,
                        ]}
                        activeOpacity={0.8}
                        disabled={isUnbinding}
                        onPress={() => handleConfirmUnbindChild(child)}
                      >
                        {isUnbinding ? (
                          <ActivityIndicator size="small" color="#DC2626" />
                        ) : (
                          <Text
                            style={[
                              styles.unbindBtnText,
                              { fontSize: rFont(12, screenWidth) },
                            ]}
                          >
                            Unbind
                          </Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })
            )}
          </View>
        ) : (
          /* Device Tab: Driven by Selected Child */
          <>
            {!selectedChild ? (
              fetching ? (
                <View
                  style={[
                    styles.emptyCard,
                    {
                      backgroundColor: theme.cardBg,
                      borderColor: theme.border,
                      padding: rScale(24, screenWidth),
                      alignItems: 'center',
                    },
                  ]}
                >
                  <ActivityIndicator size="large" color={theme.primary} />
                  <Text
                    style={[
                      styles.emptyTitle,
                      {
                        color: theme.textPrimary,
                        fontSize: rFont(15.5, screenWidth),
                        marginTop: 14,
                      },
                    ]}
                  >
                    Syncing Parent Dashboard...
                  </Text>
                  <Text
                    style={[
                      styles.emptySub,
                      {
                        color: theme.textSecondary,
                        fontSize: rFont(13, screenWidth),
                        textAlign: 'center',
                      },
                    ]}
                  >
                    Loading real-time screen time, alerts &amp; device controls
                  </Text>
                  <View style={{ width: '100%', marginTop: 16, gap: 10 }}>
                    {[1, 2, 3].map(idx => (
                      <View
                        key={idx}
                        style={{
                          height: rScale(44, screenWidth),
                          borderRadius: 12,
                          backgroundColor: theme.border,
                          opacity: 0.45,
                        }}
                      />
                    ))}
                  </View>
                </View>
              ) : (
                <View
                  style={[
                    styles.emptyCard,
                    {
                      backgroundColor: theme.cardBg,
                      borderColor: theme.border,
                      padding: rScale(20, screenWidth),
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.emptyTitle,
                      {
                        color: theme.textPrimary,
                        fontSize: rFont(15.5, screenWidth),
                      },
                    ]}
                  >
                    No child device linked yet
                  </Text>
                  <Text
                    style={[
                      styles.emptySub,
                      {
                        color: theme.textSecondary,
                        fontSize: rFont(13, screenWidth),
                      },
                    ]}
                  >
                    Add a child device to view device alerts and manage apps.
                  </Text>
                  <TouchableOpacity
                    style={[
                      styles.primaryAddBtn,
                      { backgroundColor: theme.primary },
                    ]}
                    activeOpacity={0.85}
                    onPress={() => navigation.navigate('AddChildDevice')}
                  >
                    <Text
                      style={[
                        styles.primaryAddBtnText,
                        { fontSize: rFont(14, screenWidth) },
                      ]}
                    >
                      + Add Child Device
                    </Text>
                  </TouchableOpacity>
                </View>
              )
            ) : (
              <>
                {/* 1. Today's Event Card (Total Apps Screen Time Today) */}
                <TouchableOpacity
                  style={[
                    styles.childSummaryCard,
                    {
                      padding: rScale(15, screenWidth),
                      backgroundColor: theme.cardBg,
                      borderColor: theme.border,
                    },
                  ]}
                  activeOpacity={0.85}
                  onPress={() =>
                    navigation.navigate('TodaysEventReport', {
                      device: selectedChild,
                    })
                  }
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginBottom: 8,
                    }}
                  >
                    <View>
                      <Text
                        style={{
                          color: theme.textPrimary,
                          fontSize: rFont(15.5, screenWidth),
                          fontWeight: '800',
                        }}
                      >
                        {t('todaysEvent')}
                      </Text>
                      <Text
                        style={{
                          color: theme.textSecondary,
                          fontSize: rFont(11.5, screenWidth),
                          marginTop: 1,
                        }}
                      >
                        {t('detailedEventReport')}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.rightChevron,
                        { fontSize: rFont(21, screenWidth) },
                      ]}
                    >
                      ›
                    </Text>
                  </View>

                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      backgroundColor: theme.screenBg,
                      borderRadius: 12,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                    }}
                  >
                    <View>
                      <Text
                        style={{
                          color: theme.textSecondary,
                          fontSize: rFont(11, screenWidth),
                          fontWeight: '600',
                        }}
                      >
                        Total Apps Screen Time Today
                      </Text>
                      <Text
                        style={{
                          color: theme.primary,
                          fontSize: rFont(22, screenWidth),
                          fontWeight: '800',
                          marginTop: 2,
                        }}
                      >
                        {todayScreenTimeSummary.formattedTotal}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end', maxWidth: '52%' }}>
                      <Text
                        style={{
                          color: theme.textPrimary,
                          fontSize: rFont(12, screenWidth),
                          fontWeight: '700',
                        }}
                        numberOfLines={1}
                      >
                        {todayScreenTimeSummary.activeAppsCount} apps used
                      </Text>
                      <Text
                        style={{
                          color: theme.textSecondary,
                          fontSize: rFont(11, screenWidth),
                          marginTop: 2,
                        }}
                        numberOfLines={1}
                      >
                        {todayScreenTimeSummary.topAppName
                          ? `Top: ${todayScreenTimeSummary.topAppName} (${todayScreenTimeSummary.topAppMinutes}m)`
                          : 'No app usage recorded yet'}
                      </Text>
                    </View>
                  </View>
                </TouchableOpacity>

                {/* 2. Selected Child Info & Full Device Meta Trigger (Above Remote Camera) */}
                <TouchableOpacity
                  style={[
                    styles.childSummaryCard,
                    {
                      padding: rScale(14, screenWidth),
                      backgroundColor: theme.cardBg,
                      borderColor: theme.border,
                    },
                  ]}
                  activeOpacity={0.9}
                  onPress={() =>
                    navigation.navigate('DeviceMetaInfo', {
                      device: selectedChild,
                    })
                  }
                >
                  <View style={styles.childSummaryTop}>
                    <View style={styles.flexShrinkWrap}>
                      <Text
                        style={[
                          styles.childSummaryTitle,
                          {
                            color: theme.textPrimary,
                            fontSize: rFont(15.5, screenWidth),
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {selectedChild.deviceName}
                      </Text>
                      <Text
                        style={[
                          styles.childSummarySub,
                          {
                            color: theme.textSecondary,
                            fontSize: rFont(12, screenWidth),
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {selectedChild.deviceModel || 'Android Device'} • Tap
                        for device details
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.rightChevron,
                        { fontSize: rFont(21, screenWidth) },
                      ]}
                    >
                      ›
                    </Text>
                  </View>

                  {selectedChild.appSummary && (
                    <View style={styles.summaryChipRow}>
                      <Text
                        style={[
                          styles.chipBlue,
                          {
                            backgroundColor: theme.primarySoft,
                            color: theme.primary,
                            fontSize: rFont(11.5, screenWidth),
                          },
                        ]}
                      >
                        Installed: {selectedChild.appSummary.installed}
                      </Text>
                      <Text
                        style={[
                          styles.chipRed,
                          { fontSize: rFont(11.5, screenWidth) },
                        ]}
                      >
                        Uninstalled: {selectedChild.appSummary.uninstalled}
                      </Text>
                      <Text
                        style={[
                          styles.chipBlue,
                          {
                            backgroundColor:
                              selectedChild.uninstallMode === 'ALLOW_ALL'
                                ? '#D1FAE5'
                                : '#FEF3C7',
                            color:
                              selectedChild.uninstallMode === 'ALLOW_ALL'
                                ? '#059669'
                                : '#B45309',
                            fontSize: rFont(11, screenWidth),
                          },
                        ]}
                      >
                        Uninstall:{' '}
                        {selectedChild.uninstallMode === 'ALLOW_ALL'
                          ? 'Allow All'
                          : 'Block All'}
                      </Text>
                    </View>
                  )}
                </TouchableOpacity>

                {/* 3. Quick Actions Card (Remote Camera, Screen Mirroring, One-Way Audio) - Hidden, preserved */}
                {Boolean(false) && selectedChild && (
                <View
                  style={[
                    styles.childSummaryCard,
                    {
                      paddingVertical: rScale(14, screenWidth),
                      paddingHorizontal: rScale(10, screenWidth),
                      backgroundColor: theme.cardBg,
                      borderColor: theme.border,
                      flexDirection: 'row',
                      justifyContent: 'space-around',
                      alignItems: 'center',
                    },
                  ]}
                >
                  <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={() =>
                      navigation.navigate('RemoteCamera', {
                        device: selectedChild,
                      })
                    }
                    style={{ alignItems: 'center', flex: 1 }}
                  >
                    <View
                      style={{
                        width: 46,
                        height: 46,
                        borderRadius: 14,
                        backgroundColor: '#EFF6FF',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: 6,
                      }}
                    >
                      <Camera size={22} color="#2563EB" strokeWidth={2.1} />
                    </View>
                    <Text
                      style={{
                        color: theme.textPrimary,
                        fontSize: rFont(12, screenWidth),
                        fontWeight: '600',
                        textAlign: 'center',
                      }}
                    >
                      Remote{'\n'}Camera
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={() =>
                      navigation.navigate('ScreenMirroring', {
                        device: selectedChild,
                      })
                    }
                    style={{ alignItems: 'center', flex: 1 }}
                  >
                    <View
                      style={{
                        width: 46,
                        height: 46,
                        borderRadius: 14,
                        backgroundColor: '#FEF3C7',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: 6,
                      }}
                    >
                      <Smartphone size={22} color="#D97706" strokeWidth={2.1} />
                    </View>
                    <Text
                      style={{
                        color: theme.textPrimary,
                        fontSize: rFont(12, screenWidth),
                        fontWeight: '600',
                        textAlign: 'center',
                      }}
                    >
                      Screen{'\n'}Mirroring
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={() =>
                      Alert.alert(
                        'One-Way Audio',
                        'This feature is currently disabled and will be available in the next version.',
                      )
                    }
                    style={{ alignItems: 'center', flex: 1, opacity: 0.55 }}
                  >
                    <View
                      style={{
                        width: 46,
                        height: 46,
                        borderRadius: 14,
                        backgroundColor: '#F1F5F9',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: 6,
                      }}
                    >
                      <Headphones size={22} color="#64748B" strokeWidth={2.1} />
                    </View>
                    <Text
                      style={{
                        color: theme.textSecondary,
                        fontSize: rFont(12, screenWidth),
                        fontWeight: '600',
                        textAlign: 'center',
                      }}
                    >
                      One-Way{'\n'}Audio (Soon)
                    </Text>
                  </TouchableOpacity>
                </View>
                )}

                {/* Modern Industry-Standard Device Alerts Card (with App Access Requests + Live Overview & Countdown) */}
                <View
                  style={[
                    styles.alertsCard,
                    {
                      padding: rScale(15, screenWidth),
                      backgroundColor: theme.cardBg,
                      borderColor:
                        pendingRequestsCount > 0 ? '#EF4444' : theme.border,
                      borderWidth: pendingRequestsCount > 0 ? 1.5 : 1,
                    },
                  ]}
                >
                  {/* Card Header */}
                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={() => handleOpenDeviceAlerts('all')}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginBottom: rScale(12, screenWidth),
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 10,
                      }}
                    >
                      <View
                        style={{
                          width: rScale(34, screenWidth),
                          height: rScale(34, screenWidth),
                          borderRadius: rScale(10, screenWidth),
                          backgroundColor:
                            totalAlertCount > 0 ? '#FEF2F2' : theme.primarySoft,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Bell size={rFont(17, screenWidth)} color="#2563EB" strokeWidth={2.2} />
                        {totalAlertCount > 0 && (
                          <View
                            style={{
                              position: 'absolute',
                              top: 4,
                              right: 4,
                              width: 8,
                              height: 8,
                              borderRadius: 4,
                              backgroundColor: '#EF4444',
                            }}
                          />
                        )}
                      </View>
                      <View>
                        <Text
                          style={[
                            styles.alertsHeading,
                            {
                              color: theme.textPrimary,
                              fontSize: rFont(15.5, screenWidth),
                            },
                          ]}
                        >
                          Device Alerts
                        </Text>
                        <Text
                          style={{
                            color: theme.textSecondary,
                            fontSize: rFont(11.5, screenWidth),
                            marginTop: 1,
                          }}
                        >
                          Real-time status & app access requests
                        </Text>
                      </View>
                    </View>

                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      {totalAlertCount > 0 && (
                        <View
                          style={{
                            backgroundColor:
                              pendingRequestsCount > 0
                                ? '#EF4444'
                                : theme.primary,
                            paddingHorizontal: 9,
                            paddingVertical: 3,
                            borderRadius: 999,
                          }}
                        >
                          <Text
                            style={{
                              color: '#FFFFFF',
                              fontSize: rFont(11, screenWidth),
                              fontWeight: '800',
                            }}
                          >
                            {totalAlertCount} Active
                          </Text>
                        </View>
                      )}
                      <Text
                        style={{
                          color: theme.textSecondary,
                          fontSize: rFont(20, screenWidth),
                        }}
                      >
                        ›
                      </Text>
                    </View>
                  </TouchableOpacity>

                  {/* Row 1: Device On Alert */}
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => handleOpenDeviceAlerts('device')}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingVertical: rScale(10, screenWidth),
                      paddingHorizontal: rScale(11, screenWidth),
                      borderRadius: 12,
                      backgroundColor: theme.screenBg,
                      marginBottom: rScale(9, screenWidth),
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        flex: 1,
                        marginRight: 10,
                      }}
                    >
                      <View
                        style={{
                          width: rScale(32, screenWidth),
                          height: rScale(32, screenWidth),
                          borderRadius: rScale(9, screenWidth),
                          backgroundColor: selectedChild.isActive
                            ? '#DCFCE7'
                            : '#F3F4F6',
                          alignItems: 'center',
                          justifyContent: 'center',
                          marginRight: 10,
                        }}
                      >
                        <Zap size={rFont(15, screenWidth)} color="#059669" strokeWidth={2.2} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={{
                            color: theme.textPrimary,
                            fontSize: rFont(13.8, screenWidth),
                            fontWeight: '700',
                          }}
                        >
                          Device On
                        </Text>
                        <Text
                          style={{
                            color: theme.textSecondary,
                            fontSize: rFont(11.8, screenWidth),
                            marginTop: 2,
                          }}
                          numberOfLines={1}
                        >
                          {selectedChild.alertSummary?.lastTurnedOnText ||
                            `Device ${selectedChild.deviceName} has turned on`}
                        </Text>
                      </View>
                    </View>

                    <View
                      style={[
                        styles.redCountCircle,
                        {
                          backgroundColor:
                            deviceOnCount > 0 ? '#10B981' : '#9CA3AF',
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.redCountCircleText,
                          { fontSize: rFont(11.5, screenWidth) },
                        ]}
                      >
                        {deviceOnCount}
                      </Text>
                    </View>
                  </TouchableOpacity>

                  {/* Row 2: App Access Requests (Replaces Permissions Missing + Live Overview & Countdown) */}
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => handleOpenDeviceAlerts('permissions')}
                    style={{
                      paddingVertical: rScale(11, screenWidth),
                      paddingHorizontal: rScale(11, screenWidth),
                      borderRadius: 12,
                      backgroundColor:
                        pendingRequestsCount > 0 ? '#FEF2F2' : theme.screenBg,
                      borderWidth: pendingRequestsCount > 0 ? 1 : 0,
                      borderColor: '#FECACA',
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          flex: 1,
                          marginRight: 10,
                        }}
                      >
                        <View
                          style={{
                            width: rScale(32, screenWidth),
                            height: rScale(32, screenWidth),
                            borderRadius: rScale(9, screenWidth),
                            backgroundColor:
                              pendingRequestsCount > 0
                                ? '#FEE2E2'
                                : theme.primarySoft,
                            alignItems: 'center',
                            justifyContent: 'center',
                            marginRight: 10,
                          }}
                        >
                          <Text style={{ fontSize: rFont(15, screenWidth) }}>
                            🛡️
                          </Text>
                        </View>

                        <View style={{ flex: 1 }}>
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 6,
                            }}
                          >
                            <Text
                              style={{
                                color: theme.textPrimary,
                                fontSize: rFont(13.8, screenWidth),
                                fontWeight: '700',
                              }}
                            >
                              App Access Requests
                            </Text>
                            {pendingRequestsCount > 0 && (
                              <View
                                style={{
                                  width: 7,
                                  height: 7,
                                  borderRadius: 3.5,
                                  backgroundColor: '#EF4444',
                                }}
                              />
                            )}
                          </View>

                          {/* Compact Latest Request Overview */}
                          <Text
                            style={{
                              color:
                                pendingRequestsCount > 0
                                  ? '#B91C1C'
                                  : theme.textSecondary,
                              fontSize: rFont(11.8, screenWidth),
                              fontWeight:
                                pendingRequestsCount > 0 ? '600' : '400',
                              marginTop: 2,
                            }}
                            numberOfLines={1}
                          >
                            {pendingRequestsCount > 0 && latestAccessRequest
                              ? `Latest: ${latestAccessRequest.appName ||
                              latestAccessRequest.packageName
                              } • ${formatRequestTimeShort(
                                latestAccessRequest.createdAt,
                              )}${pendingRequestsCount > 1
                                ? ` (+${pendingRequestsCount - 1} more)`
                                : ''
                              }`
                              : latestAccessRequest
                                ? `Last: ${latestAccessRequest.appName ||
                                latestAccessRequest.packageName
                                } (${latestAccessRequest.status})`
                                : 'No pending app access requests'}
                          </Text>
                        </View>
                      </View>

                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <View
                          style={[
                            styles.redCountCircle,
                            {
                              backgroundColor:
                                pendingRequestsCount > 0
                                  ? '#EF4444'
                                  : '#9CA3AF',
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.redCountCircleText,
                              { fontSize: rFont(11.5, screenWidth) },
                            ]}
                          >
                            {pendingRequestsCount}
                          </Text>
                        </View>
                        <Text
                          style={{
                            color: theme.textSecondary,
                            fontSize: rFont(18, screenWidth),
                          }}
                        >
                          ›
                        </Text>
                      </View>
                    </View>

                    {/* Live Countdown Pill if a Temporary Access approval is currently active */}
                    {activeTempUnlockOverview && (
                      <TouchableOpacity
                        activeOpacity={0.75}
                        onPress={() => {
                          if (!selectedChild) return;
                          navigation.navigate('AppDetailUsage', {
                            device: selectedChild as any,
                            app: (activeTempUnlockOverview.matchedApp || {
                              packageName: activeTempUnlockOverview.packageName,
                              appName: activeTempUnlockOverview.appName,
                            }) as any,
                          });
                        }}
                        style={{
                          marginTop: 8,
                          paddingTop: 8,
                          borderTopWidth: 1,
                          borderTopColor:
                            pendingRequestsCount > 0
                              ? '#FECACA'
                              : theme.border,
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                        }}
                      >
                        <Text
                          style={{
                            color: '#059669',
                            fontSize: rFont(11.5, screenWidth),
                            fontWeight: '700',
                          }}
                          numberOfLines={1}
                        >
                          ⏱ Active Temp Access:{' '}
                          {activeTempUnlockOverview.appName}
                          {activeTempUnlockOverview.totalActive > 1
                            ? ` (+${activeTempUnlockOverview.totalActive - 1
                            } more)`
                            : ''}
                        </Text>
                        <View
                          style={{
                            backgroundColor: '#D1FAE5',
                            paddingHorizontal: 8,
                            paddingVertical: 2,
                            borderRadius: 6,
                          }}
                        >
                          <Text
                            style={{
                              color: '#047857',
                              fontSize: rFont(11, screenWidth),
                              fontWeight: '800',
                            }}
                          >
                            {activeTempUnlockOverview.countdownText} left
                          </Text>
                        </View>
                      </TouchableOpacity>
                    )}
                  </TouchableOpacity>
                </View>

                {/* Screen Time & Apps (Instant Block, Downtime, App Management) */}
                <View
                  style={[
                    styles.sectionHeader,
                    { justifyContent: 'space-between' },
                  ]}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <View
                      style={[
                        styles.themeBar,
                        { backgroundColor: theme.primary },
                      ]}
                    />
                    <Text
                      style={[
                        styles.sectionHeading,
                        {
                          color: theme.textPrimary,
                          fontSize: rFont(15.5, screenWidth),
                        },
                      ]}
                    >
                      {t('screenTimeApps')}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() =>
                      navigation.navigate('AppLimits', {
                        device: selectedChild,
                      })
                    }
                  >
                    <Text
                      style={{
                        color: theme.textSecondary,
                        fontSize: rFont(13, screenWidth),
                        fontWeight: '600',
                      }}
                    >
                      Plan ›
                    </Text>
                  </TouchableOpacity>
                </View>

                <View
                  style={[
                    styles.menuCard,
                    {
                      backgroundColor: theme.cardBg,
                      borderColor: theme.border,
                      paddingHorizontal: rScale(14, screenWidth),
                    },
                  ]}
                >
                  <TouchableOpacity
                    style={[
                      styles.menuRow,
                      {
                        paddingVertical: rScale(13, screenWidth),
                        borderBottomWidth: 1,
                        borderBottomColor: theme.border,
                      },
                    ]}
                    activeOpacity={0.75}
                    onPress={handleOpenPinLockModal}
                  >
                    <View style={styles.menuLeft}>
                      <View style={styles.menuIconBox}>
                        {selectedChild.isLocked ? (
                          <Lock size={19} color="#DC2626" strokeWidth={2.1} />
                        ) : (
                          <Unlock size={19} color={theme.primary} strokeWidth={2.1} />
                        )}
                      </View>
                      <View>
                        <Text
                          style={[
                            styles.menuTitle,
                            {
                              color: theme.textPrimary,
                              fontSize: rFont(14.5, screenWidth),
                            },
                          ]}
                        >
                          Instant Block
                        </Text>
                        <Text
                          style={{
                            color: selectedChild.isLocked
                              ? '#DC2626'
                              : theme.textSecondary,
                            fontSize: rFont(11.5, screenWidth),
                            marginTop: 1,
                          }}
                        >
                          {selectedChild.isLocked
                            ? 'Device is currently locked'
                            : 'Tap to lock child device immediately'}
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={[
                        styles.rightChevron,
                        { fontSize: rFont(21, screenWidth) },
                      ]}
                    >
                      ›
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.menuRow,
                      {
                        paddingVertical: rScale(13, screenWidth),
                        borderBottomWidth: 1,
                        borderBottomColor: theme.border,
                      },
                    ]}
                    activeOpacity={0.75}
                    onPress={() =>
                      navigation.navigate('AppLimits', {
                        device: selectedChild,
                      })
                    }
                  >
                    <View style={styles.menuLeft}>
                      <View style={styles.menuIconBox}>
                        <Clock size={19} color="#D97706" strokeWidth={2.1} />
                      </View>
                      <Text
                        style={[
                          styles.menuTitle,
                          {
                            color: theme.textPrimary,
                            fontSize: rFont(14.5, screenWidth),
                          },
                        ]}
                      >
                        Downtime &amp; App Limits
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.rightChevron,
                        { fontSize: rFont(21, screenWidth) },
                      ]}
                    >
                      ›
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.menuRow,
                      {
                        paddingVertical: rScale(13, screenWidth),
                        borderBottomWidth: 1,
                        borderBottomColor: theme.border,
                      },
                    ]}
                    activeOpacity={0.75}
                    onPress={handleOpenAppManagement}
                  >
                    <View style={styles.menuLeft}>
                      <View style={styles.menuIconBox}>
                        <Package size={19} color={theme.primary} strokeWidth={2.1} />
                        <View style={styles.warningBadge}>
                          <Text style={styles.warningBadgeText}>!</Text>
                        </View>
                      </View>
                      <Text
                        style={[
                          styles.menuTitle,
                          {
                            color: theme.textPrimary,
                            fontSize: rFont(14.5, screenWidth),
                          },
                        ]}
                      >
                        App Management
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.rightChevron,
                        { fontSize: rFont(21, screenWidth) },
                      ]}
                    >
                      ›
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.menuRow,
                      { paddingVertical: rScale(13, screenWidth) },
                    ]}
                    activeOpacity={0.75}
                    onPress={() =>
                      navigation.navigate('AppInstallProtection', {
                        device: selectedChild,
                      })
                    }
                  >
                    <View style={styles.menuLeft}>
                      <View style={styles.menuIconBox}>
                        <Shield size={19} color="#059669" strokeWidth={2.1} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.menuTitle,
                            {
                              color: theme.textPrimary,
                              fontSize: rFont(14.5, screenWidth),
                            },
                          ]}
                        >
                          Install & Uninstall Protection
                        </Text>
                        <Text
                          style={{
                            color: theme.textSecondary,
                            fontSize: rFont(11.5, screenWidth),
                            marginTop: 2,
                          }}
                          numberOfLines={1}
                        >
                          Install:{' '}
                          {selectedChild.installMode === 'ALLOW_ALL'
                            ? 'Allow All'
                            : 'Block All'}{' '}
                          • Uninstall:{' '}
                          {selectedChild.uninstallMode === 'ALLOW_ALL'
                            ? 'Allow All'
                            : 'Block All'}
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={[
                        styles.rightChevron,
                        { fontSize: rFont(21, screenWidth) },
                      ]}
                    >
                      ›
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Content Safety Section (Matches Reference Layout) */}
                <View style={styles.sectionHeader}>
                  <View
                    style={[
                      styles.themeBar,
                      { backgroundColor: theme.primary },
                    ]}
                  />
                  <Text
                    style={[
                      styles.sectionHeading,
                      {
                        color: theme.textPrimary,
                        fontSize: rFont(15.5, screenWidth),
                      },
                    ]}
                  >
                    {t('contentSafety')}
                  </Text>
                </View>

                <View
                  style={[
                    styles.menuCard,
                    {
                      backgroundColor: theme.cardBg,
                      borderColor: theme.border,
                      paddingHorizontal: rScale(14, screenWidth),
                    },
                  ]}
                >
                  {[
                    {
                      icon: <MessageSquare size={19} color="#2563EB" strokeWidth={2.1} />,
                      title: 'Notification Monitoring',
                      hidden: true,
                      onPress: () =>
                        navigation.navigate('NotificationMonitoring', {
                          device: selectedChild,
                        }),
                    },
                    {
                      icon: <Eye size={19} color="#7C3AED" strokeWidth={2.1} />,
                      title: 'Social Content Detection',
                      hidden: true,
                      onPress: () =>
                        navigation.navigate('SocialContent', {
                          device: selectedChild,
                        }),
                    },
                    {
                      icon: <ImageIcon size={19} color="#059669" strokeWidth={2.1} />,
                      title: 'Inappropriate Image Detection',
                      hidden: true,
                      onPress: () =>
                        navigation.navigate('ImageSafety', {
                          device: selectedChild,
                        }),
                    },
                    {
                      icon: <Camera size={19} color="#D97706" strokeWidth={2.1} />,
                      title: 'Screen & Camera Snapshots',
                      hidden: true,
                      onPress: () =>
                        navigation.navigate('Snapshots', {
                          device: selectedChild,
                        }),
                    },
                    {
                      icon: <Phone size={19} color="#DC2626" strokeWidth={2.1} />,
                      title: 'Calls & SMS Monitoring',
                      hidden: false,
                      onPress: () =>
                        navigation.navigate('CallsSmsMonitoring', {
                          device: selectedChild,
                        }),
                    },
                  ]
                    .filter(item => !item.hidden)
                    .map((item, idx, arr) => (
                    <TouchableOpacity
                      key={item.title}
                      style={[
                        styles.menuRow,
                        {
                          paddingVertical: rScale(13, screenWidth),
                          borderBottomWidth: idx < arr.length - 1 ? 1 : 0,
                          borderBottomColor: theme.border,
                        },
                      ]}
                      activeOpacity={0.75}
                      onPress={item.onPress}
                    >
                      <View style={styles.menuLeft}>
                        <View style={styles.menuIconBox}>
                          {item.icon}
                        </View>
                        <Text
                          style={[
                            styles.menuTitle,
                            {
                              color: theme.textPrimary,
                              fontSize: rFont(14.5, screenWidth),
                            },
                          ]}
                        >
                          {item.title}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.rightChevron,
                          { fontSize: rFont(21, screenWidth) },
                        ]}
                      >
                        ›
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {/* Safe Browsing Section (Matches AirDroid Kids Layout) */}
                <View style={styles.sectionHeader}>
                  <View
                    style={[
                      styles.themeBar,
                      { backgroundColor: theme.primary },
                    ]}
                  />
                  <Text
                    style={[
                      styles.sectionHeading,
                      {
                        color: theme.textPrimary,
                        fontSize: rFont(15.5, screenWidth),
                        flex: 1,
                      },
                    ]}
                  >
                    {t('safeBrowsing')}
                  </Text>
                  <View
                    style={{
                      backgroundColor: selectedChild.safeBrowsingSummary?.blockExternalBrowsers
                        ? '#EFF6FF'
                        : selectedChild.safeBrowsingSummary?.filterMode === 'WHITELIST_ONLY'
                          ? '#FEF3C7'
                          : '#ECFDF5',
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                      borderRadius: 999,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: rFont(11, screenWidth),
                        fontWeight: '700',
                        color: selectedChild.safeBrowsingSummary?.blockExternalBrowsers
                          ? '#2563EB'
                          : selectedChild.safeBrowsingSummary?.filterMode === 'WHITELIST_ONLY'
                            ? '#B45309'
                            : '#059669',
                      }}
                    >
                      {selectedChild.safeBrowsingSummary?.blockExternalBrowsers
                        ? 'SafeBrowser-Only'
                        : selectedChild.safeBrowsingSummary?.filterMode === 'WHITELIST_ONLY'
                          ? 'Allowlist Only'
                          : 'Blocklist Active'}
                    </Text>
                  </View>
                </View>

                <View
                  style={[
                    styles.menuCard,
                    {
                      backgroundColor: theme.cardBg,
                      borderColor: theme.border,
                      paddingHorizontal: rScale(14, screenWidth),
                    },
                  ]}
                >
                  {/* Dynamic DB + Socket Stats Strip */}
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      paddingVertical: rScale(11, screenWidth),
                      borderBottomWidth: 1,
                      borderBottomColor: theme.border,
                    }}
                  >
                    <View style={{ flex: 1, alignItems: 'center' }}>
                      <Text
                        style={{
                          fontSize: rFont(15, screenWidth),
                          fontWeight: '800',
                          color: '#DC2626',
                        }}
                      >
                        {selectedChild.safeBrowsingSummary?.blockedDomainsCount ?? 0}
                      </Text>
                      <Text
                        style={{
                          fontSize: rFont(11, screenWidth),
                          color: theme.textSecondary,
                          marginTop: 2,
                        }}
                      >
                        Blocked
                      </Text>
                    </View>
                    <View style={{ flex: 1, alignItems: 'center' }}>
                      <Text
                        style={{
                          fontSize: rFont(15, screenWidth),
                          fontWeight: '800',
                          color: '#059669',
                        }}
                      >
                        {selectedChild.safeBrowsingSummary?.allowedDomainsCount ?? 0}
                      </Text>
                      <Text
                        style={{
                          fontSize: rFont(11, screenWidth),
                          color: theme.textSecondary,
                          marginTop: 2,
                        }}
                      >
                        Allowed
                      </Text>
                    </View>
                    <View style={{ flex: 1, alignItems: 'center' }}>
                      <Text
                        style={{
                          fontSize: rFont(15, screenWidth),
                          fontWeight: '800',
                          color: '#D97706',
                        }}
                      >
                        {selectedChild.safeBrowsingSummary?.blockedHistoryCount ?? 0}
                      </Text>
                      <Text
                        style={{
                          fontSize: rFont(11, screenWidth),
                          color: theme.textSecondary,
                          marginTop: 2,
                        }}
                      >
                        Hits Blocked
                      </Text>
                    </View>
                    <View style={{ flex: 1, alignItems: 'center' }}>
                      <Text
                        style={{
                          fontSize: rFont(15, screenWidth),
                          fontWeight: '800',
                          color:
                            (selectedChild.safeBrowsingSummary?.pendingRequestsCount ?? 0) > 0
                              ? '#2563EB'
                              : theme.textPrimary,
                        }}
                      >
                        {selectedChild.safeBrowsingSummary?.pendingRequestsCount ?? 0}
                      </Text>
                      <Text
                        style={{
                          fontSize: rFont(11, screenWidth),
                          color: theme.textSecondary,
                          marginTop: 2,
                        }}
                      >
                        Requests
                      </Text>
                    </View>
                  </View>

                  {/* Quick SafeBrowser-Only Toggle synced to DB + Socket */}
                  <View
                    style={[
                      styles.menuRow,
                      {
                        paddingVertical: rScale(11, screenWidth),
                        borderBottomWidth: 1,
                        borderBottomColor: theme.border,
                      },
                    ]}
                  >
                    <View style={[styles.menuLeft, { flex: 1, paddingRight: 10 }]}>
                      <View style={styles.menuIconBox}>
                        <Text style={{ fontSize: rFont(20, screenWidth) }}>
                          🔒
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.menuTitle,
                            {
                              color: theme.textPrimary,
                              fontSize: rFont(14, screenWidth),
                            },
                          ]}
                        >
                          SafeBrowser-Only Mode
                        </Text>
                        <Text
                          style={{
                            color: theme.textSecondary,
                            fontSize: rFont(11.5, screenWidth),
                            marginTop: 1,
                          }}
                          numberOfLines={1}
                        >
                          {selectedChild.safeBrowsingSummary?.blockExternalBrowsers
                            ? 'Chrome & other browsers are blocked'
                            : 'External browsers protected via URL guard'}
                        </Text>
                      </View>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      {togglingSafeBrowsing && (
                        <ActivityIndicator size="small" color={theme.primary} />
                      )}
                      <Switch
                        disabled={togglingSafeBrowsing}
                        value={Boolean(
                          selectedChild.safeBrowsingSummary?.blockExternalBrowsers,
                        )}
                        onValueChange={async val => {
                          if (togglingSafeBrowsing) return;
                          const targetId = selectedChild.id;
                          setTogglingSafeBrowsing(true);
                          setDevices(prev =>
                            prev.map(d =>
                              d.id === targetId
                                ? {
                                  ...d,
                                  safeBrowsingSummary: {
                                    ...(d.safeBrowsingSummary || {
                                      filterMode: 'BLOCKLIST',
                                      safeSearchEnabled: true,
                                      externalBrowserProtection: true,
                                      blockExternalBrowsers: val,
                                      blockIncognitoAndDoh: true,
                                      blockVpnsAndProxies: true,
                                      dohConfigured: false,
                                      dotConfigured: false,
                                      blockedDomainsCount: 0,
                                      allowedDomainsCount: 0,
                                      totalHistoryCount: 0,
                                      blockedHistoryCount: 0,
                                      pendingRequestsCount: 0,
                                    }),
                                    blockExternalBrowsers: val,
                                  },
                                }
                                : d,
                            ),
                          );
                          try {
                            await apiClient.patch(
                              `/safe-browsing/${targetId}/config`,
                              { blockExternalBrowsers: val },
                            );
                          } catch {
                            setDevices(prev =>
                              prev.map(d =>
                                d.id === targetId && d.safeBrowsingSummary
                                  ? {
                                    ...d,
                                    safeBrowsingSummary: {
                                      ...d.safeBrowsingSummary,
                                      blockExternalBrowsers: !val,
                                    },
                                  }
                                  : d,
                              ),
                            );
                          } finally {
                            setTogglingSafeBrowsing(false);
                          }
                        }}
                        trackColor={{ false: '#CBD5E1', true: '#2563EB' }}
                        thumbColor="#FFFFFF"
                      />
                    </View>
                  </View>

                  <TouchableOpacity
                    style={[
                      styles.menuRow,
                      {
                        paddingVertical: rScale(13, screenWidth),
                        borderBottomWidth: 1,
                        borderBottomColor: theme.border,
                      },
                    ]}
                    activeOpacity={0.75}
                    onPress={() =>
                      navigation.navigate('WebsiteRestrictions', {
                        device: selectedChild,
                      })
                    }
                  >
                    <View style={[styles.menuLeft, { flex: 1 }]}>
                      <View style={styles.menuIconBox}>
                        <Shield size={19} color="#059669" strokeWidth={2.1} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.menuTitle,
                            {
                              color: theme.textPrimary,
                              fontSize: rFont(14.5, screenWidth),
                            },
                          ]}
                        >
                          Website Restrictions
                        </Text>
                        <Text
                          style={{
                            color: theme.textSecondary,
                            fontSize: rFont(11.5, screenWidth),
                            marginTop: 2,
                          }}
                          numberOfLines={1}
                        >
                          {`SafeSearch ${selectedChild.safeBrowsingSummary?.safeSearchEnabled !== false
                            ? 'ON'
                            : 'OFF'
                            } • VPN/Proxy Guard ${selectedChild.safeBrowsingSummary?.blockVpnsAndProxies !== false
                              ? 'ON'
                              : 'OFF'
                            }${selectedChild.safeBrowsingSummary?.dohConfigured ||
                              selectedChild.safeBrowsingSummary?.dotConfigured
                              ? ' • PowerDNS'
                              : ''
                            }`}
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={[
                        styles.rightChevron,
                        { fontSize: rFont(21, screenWidth) },
                      ]}
                    >
                      ›
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.menuRow,
                      { paddingVertical: rScale(13, screenWidth) },
                    ]}
                    activeOpacity={0.75}
                    onPress={() =>
                      navigation.navigate('BrowsingHistory', {
                        device: selectedChild,
                      })
                    }
                  >
                    <View style={[styles.menuLeft, { flex: 1 }]}>
                      <View style={styles.menuIconBox}>
                        <Globe size={19} color="#2563EB" strokeWidth={2.1} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.menuTitle,
                            {
                              color: theme.textPrimary,
                              fontSize: rFont(14.5, screenWidth),
                            },
                          ]}
                        >
                          Browsing History
                        </Text>
                        <Text
                          style={{
                            color: theme.textSecondary,
                            fontSize: rFont(11.5, screenWidth),
                            marginTop: 2,
                          }}
                          numberOfLines={1}
                        >
                          {selectedChild.safeBrowsingSummary?.lastVisitedDomain
                            ? `Last: ${selectedChild.safeBrowsingSummary.lastVisitedDomain} (${selectedChild.safeBrowsingSummary.lastVisitedAction || 'ALLOWED'
                            }) • ${selectedChild.safeBrowsingSummary.totalHistoryCount ?? 0
                            } visits`
                            : 'No browsing activity recorded yet'}
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={[
                        styles.rightChevron,
                        { fontSize: rFont(21, screenWidth) },
                      ]}
                    >
                      ›
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* SECTION: Activity & Media (Hidden, preserved for future re-enable) */}
                {Boolean(false) && selectedChild && (
                <>
                <View style={styles.sectionHeader}>
                  <View
                    style={[
                      styles.themeBar,
                      { backgroundColor: theme.primary },
                    ]}
                  />
                  <Text
                    style={[
                      styles.sectionHeading,
                      {
                        color: theme.textPrimary,
                        fontSize: rFont(15.5, screenWidth),
                      },
                    ]}
                  >
                    Activity &amp; Media
                  </Text>
                </View>

                <View
                  style={[
                    styles.menuCard,
                    {
                      backgroundColor: theme.cardBg,
                      borderColor: theme.border,
                      paddingHorizontal: rScale(14, screenWidth),
                      marginBottom: rScale(16, screenWidth),
                    },
                  ]}
                >
                  <TouchableOpacity
                    style={[
                      styles.menuRow,
                      {
                        paddingVertical: rScale(13, screenWidth),
                        borderBottomWidth: 1,
                        borderBottomColor: theme.border,
                      },
                    ]}
                    activeOpacity={0.75}
                    onPress={() => openScreenActivityModal(selectedChild)}
                  >
                    <View style={[styles.menuLeft, { flex: 1 }]}>
                      <View style={styles.menuIconBox}>
                        <Smartphone size={19} color={theme.primary} strokeWidth={2.1} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.menuTitle,
                            {
                              color: theme.textPrimary,
                              fontSize: rFont(14.5, screenWidth),
                            },
                          ]}
                        >
                          Screen Activity
                        </Text>
                        <Text
                          style={{
                            color:
                              selectedChild.screenState?.isScreenOn === false
                                ? theme.textSecondary
                                : '#059669',
                            fontSize: rFont(11.5, screenWidth),
                            marginTop: 2,
                          }}
                          numberOfLines={1}
                        >
                          {selectedChild.screenState?.isScreenOn === null ||
                            selectedChild.screenState?.isScreenOn === undefined
                            ? 'Waiting for screen event...'
                            : selectedChild.screenState?.isScreenOn
                              ? 'Screen is currently ON'
                              : 'Screen is currently OFF'}
                          {(selectedChild.screenState?.events || []).length > 0
                            ? ` • ${selectedChild.screenState?.events?.length} events`
                            : ''}
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={[
                        styles.rightChevron,
                        { fontSize: rFont(21, screenWidth) },
                      ]}
                    >
                      ›
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.menuRow,
                      { paddingVertical: rScale(13, screenWidth) },
                    ]}
                    activeOpacity={0.75}
                    onPress={() => openGalleryModal(selectedChild)}
                  >
                    <View style={[styles.menuLeft, { flex: 1 }]}>
                      <View style={styles.menuIconBox}>
                        <ImageIcon size={19} color="#059669" strokeWidth={2.1} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.menuTitle,
                            {
                              color: theme.textPrimary,
                              fontSize: rFont(14.5, screenWidth),
                            },
                          ]}
                        >
                          Child Gallery
                        </Text>
                        <Text
                          style={{
                            color: theme.textSecondary,
                            fontSize: rFont(11.5, screenWidth),
                            marginTop: 2,
                          }}
                          numberOfLines={1}
                        >
                          {selectedChild.gallerySummary?.total
                            ? `${selectedChild.gallerySummary.total} recent photos synced`
                            : 'No photos synced yet'}
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={[
                        styles.rightChevron,
                        { fontSize: rFont(21, screenWidth) },
                      ]}
                    >
                      ›
                    </Text>
                  </TouchableOpacity>
                </View>
                </>
                )}
              </>
            )}
          </>
        )}
      </ScrollView>

      {/* Bottom Tab Bar (Device, Family, Settings) */}
      <SafeAreaView
        edges={['bottom']}
        style={[
          styles.bottomSafe,
          { backgroundColor: theme.cardBg, borderTopColor: theme.border },
        ]}
      >
        <View
          style={[
            styles.bottomTabBar,
            {
              backgroundColor: theme.cardBg,
              paddingVertical: rScale(7, screenWidth),
              maxWidth: contentMaxWidth,
              width: '100%',
              alignSelf: 'center',
            },
          ]}
        >
          <TouchableOpacity
            style={styles.tabItem}
            activeOpacity={0.8}
            onPress={() => setActiveTab('device')}
          >
            <Text
              style={[
                styles.tabEmoji,
                { fontSize: rFont(18, screenWidth) },
                activeTab === 'device' && styles.tabEmojiActive,
              ]}
            >
              📱
            </Text>
            <Text
              style={[
                styles.tabLabel,
                {
                  fontSize: rFont(11.5, screenWidth),
                  color:
                    activeTab === 'device'
                      ? theme.primary
                      : theme.textSecondary,
                  fontWeight: activeTab === 'device' ? '700' : '600',
                },
              ]}
            >
              Device
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.tabItem}
            activeOpacity={0.8}
            onPress={() => setActiveTab('family')}
          >
            <Text
              style={[
                styles.tabEmoji,
                { fontSize: rFont(18, screenWidth) },
                activeTab === 'family' && styles.tabEmojiActive,
              ]}
            >
              🏠
            </Text>
            <Text
              style={[
                styles.tabLabel,
                {
                  fontSize: rFont(11.5, screenWidth),
                  color:
                    activeTab === 'family'
                      ? theme.primary
                      : theme.textSecondary,
                  fontWeight: activeTab === 'family' ? '700' : '600',
                },
              ]}
            >
              Family
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.tabItem}
            activeOpacity={0.8}
            onPress={() => setActiveTab('settings')}
          >
            <Text
              style={[
                styles.tabEmoji,
                { fontSize: rFont(18, screenWidth) },
                activeTab === 'settings' && styles.tabEmojiActive,
              ]}
            >
              ⚙️
            </Text>
            <Text
              style={[
                styles.tabLabel,
                {
                  fontSize: rFont(11.5, screenWidth),
                  color:
                    activeTab === 'settings'
                      ? theme.primary
                      : theme.textSecondary,
                  fontWeight: activeTab === 'settings' ? '700' : '600',
                },
              ]}
            >
              Settings
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>

      {/* Top Dropdown Menu for Switching Child Device */}
      <Modal
        visible={childDropdownOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setChildDropdownOpen(false)}
      >
        <TouchableOpacity
          style={[
            styles.dropdownOverlay,
            {
              paddingTop: topInsetPad + rScale(62, screenWidth),
              paddingHorizontal: hPad,
            },
          ]}
          activeOpacity={1}
          onPress={() => setChildDropdownOpen(false)}
        >
          <View
            style={[
              styles.dropdownMenuCard,
              {
                backgroundColor: theme.cardBg,
                padding: rScale(14, screenWidth),
                maxWidth: contentMaxWidth,
                width: '100%',
                alignSelf: 'center',
              },
            ]}
          >
            <Text
              style={[
                styles.dropdownMenuHeader,
                {
                  color: theme.textSecondary,
                  fontSize: rFont(13, screenWidth),
                },
              ]}
            >
              Switch Child Device
            </Text>

            {orderedDevices.map(child => {
              const isSelected = selectedChild?.id === child.id;
              return (
                <TouchableOpacity
                  key={child.id}
                  style={[
                    styles.dropdownItem,
                    {
                      backgroundColor: isSelected
                        ? theme.primarySoft
                        : theme.screenBg,
                    },
                  ]}
                  activeOpacity={0.8}
                  onPress={() => {
                    setSelectedChildId(child.id);
                    setChildDropdownOpen(false);
                  }}
                >
                  <View style={styles.dropdownItemLeft}>
                    <View
                      style={[
                        styles.dropdownStatusDot,
                        child.isActive ? styles.dotOnline : styles.dotOffline,
                      ]}
                    />
                    <View style={styles.flexShrinkWrap}>
                      <Text
                        style={[
                          styles.dropdownItemName,
                          {
                            color: theme.textPrimary,
                            fontSize: rFont(14.5, screenWidth),
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {child.deviceName}
                      </Text>
                      <Text
                        style={[
                          styles.dropdownItemSub,
                          {
                            color: theme.textSecondary,
                            fontSize: rFont(12, screenWidth),
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {child.deviceModel || 'Android Device'} •{' '}
                        {child.isActive ? 'Online' : 'Offline'}
                      </Text>
                    </View>
                  </View>

                  {isSelected && (
                    <Text
                      style={[
                        styles.selectedCheck,
                        {
                          color: theme.primary,
                          fontSize: rFont(16, screenWidth),
                        },
                      ]}
                    >
                      ✓
                    </Text>
                  )}
                </TouchableOpacity>
              );
            })}

            <TouchableOpacity
              style={[
                styles.dropdownAddBtn,
                { backgroundColor: theme.primary },
              ]}
              activeOpacity={0.85}
              onPress={() => {
                setChildDropdownOpen(false);
                navigation.navigate('AddChildDevice');
              }}
            >
              <Text
                style={[
                  styles.dropdownAddText,
                  { fontSize: rFont(13, screenWidth) },
                ]}
              >
                + Add Child Device
              </Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Device Meta All Info Modal */}
      <Modal
        visible={deviceMetaModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setDeviceMetaModalVisible(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15,23,42,0.55)',
            justifyContent: 'flex-end',
          }}
        >
          <View
            style={{
              backgroundColor: theme.cardBg,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 18,
              maxHeight: '82%',
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 14,
              }}
            >
              <Text
                style={{
                  fontSize: rFont(17, screenWidth),
                  fontWeight: '800',
                  color: theme.textPrimary,
                }}
              >
                Device Meta &amp; System Info
              </Text>
              <TouchableOpacity
                onPress={() => setDeviceMetaModalVisible(false)}
                style={{ paddingHorizontal: 10, paddingVertical: 4 }}
              >
                <Text
                  style={{
                    color: theme.primary,
                    fontWeight: '700',
                    fontSize: rFont(14, screenWidth),
                  }}
                >
                  Close
                </Text>
              </TouchableOpacity>
            </View>

            {selectedChild && (
              <ScrollView showsVerticalScrollIndicator={false}>
                {[
                  ['Device Name', selectedChild.deviceName],
                  ['Model', selectedChild.deviceModel || 'Android Device'],
                  ['OS Version', selectedChild.osVersion || 'Android'],
                  ['Hardware ID', selectedChild.hardwareId || 'N/A'],
                  [
                    'Status',
                    selectedChild.isActive ? '🟢 Online' : '⚫ Offline',
                  ],
                  [
                    'Battery',
                    `${selectedChild.batteryLevel ?? '--'}%${selectedChild.isCharging ? ' (Charging)' : ''
                    }`,
                  ],
                  [
                    'Network',
                    selectedChild.networkType === 'WIFI'
                      ? 'Wi-Fi'
                      : selectedChild.networkType === 'MOBILE_DATA'
                        ? 'Mobile Data'
                        : selectedChild.networkType || 'Unknown',
                  ],
                  [
                    'Device Owner',
                    selectedChild.isDeviceOwner ? 'Active (Protected)' : 'No',
                  ],
                  [
                    'Instant Block',
                    selectedChild.isLocked ? 'Locked' : 'Unlocked',
                  ],
                  [
                    'Install Mode',
                    selectedChild.installMode === 'ALLOW_ALL'
                      ? 'Allow All'
                      : 'Block All',
                  ],
                  [
                    'Uninstall Mode',
                    selectedChild.uninstallMode === 'ALLOW_ALL'
                      ? 'Allow All'
                      : 'Block All',
                  ],
                  [
                    'Installed Apps',
                    String(selectedChild.appSummary?.installed ?? 0),
                  ],
                  [
                    'Last Synced',
                    selectedChild.lastSyncedAt
                      ? new Date(selectedChild.lastSyncedAt).toLocaleString()
                      : 'N/A',
                  ],
                ].map(([label, value], idx) => (
                  <View
                    key={label}
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      paddingVertical: 10,
                      borderTopWidth: idx > 0 ? 1 : 0,
                      borderTopColor: theme.border,
                    }}
                  >
                    <Text
                      style={{
                        color: theme.textSecondary,
                        fontSize: rFont(13, screenWidth),
                        fontWeight: '600',
                      }}
                    >
                      {label}
                    </Text>
                    <Text
                      style={{
                        color: theme.textPrimary,
                        fontSize: rFont(13, screenWidth),
                        fontWeight: '700',
                        maxWidth: '60%',
                        textAlign: 'right',
                      }}
                      numberOfLines={1}
                    >
                      {value}
                    </Text>
                  </View>
                ))}

                <TouchableOpacity
                  onPress={() => {
                    setDeviceMetaModalVisible(false);
                    handleOpenChildDeviceDetails();
                  }}
                  style={{
                    marginTop: 14,
                    marginBottom: 8,
                    backgroundColor: theme.primary,
                    borderRadius: 14,
                    paddingVertical: 13,
                    alignItems: 'center',
                  }}
                >
                  <Text
                    style={{
                      color: '#FFFFFF',
                      fontWeight: '800',
                      fontSize: rFont(14, screenWidth),
                    }}
                  >
                    Open Full App Inventory &amp; Details ›
                  </Text>
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {/* Parent PIN Setup & Device Lock/Unlock Modal */}
      <Modal
        visible={pinLockModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPinLockModalVisible(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15,23,42,0.58)',
            justifyContent: 'center',
            paddingHorizontal: 20,
          }}
        >
          <View
            style={{
              backgroundColor: theme.cardBg,
              borderRadius: 20,
              padding: 20,
              borderWidth: 1,
              borderColor: theme.border,
            }}
          >
            <Text
              style={{
                fontSize: rFont(17, screenWidth),
                fontWeight: '800',
                color: theme.textPrimary,
              }}
            >
              {selectedChild?.isLocked
                ? '🔒 Device Currently Locked'
                : '🔐 Set PIN & Lock Device'}
            </Text>
            <Text
              style={{
                fontSize: rFont(12.5, screenWidth),
                color: theme.textSecondary,
                marginTop: 5,
                marginBottom: 14,
              }}
            >
              Set a 4–6 digit PIN to lock {selectedChild?.deviceName}. Your child
              can only unlock it with this PIN or when you unlock remotely.
            </Text>

            <TextInput
              value={pinInput}
              onChangeText={t => setPinInput(t.replace(/[^0-9]/g, '').slice(0, 6))}
              placeholder="Enter 4–6 digit PIN (e.g. 1234)"
              placeholderTextColor="#94A3B8"
              keyboardType="number-pad"
              maxLength={6}
              secureTextEntry
              style={{
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.screenBg,
                borderRadius: 12,
                paddingHorizontal: 14,
                paddingVertical: 12,
                fontSize: rFont(16, screenWidth),
                fontWeight: '700',
                color: theme.textPrimary,
                textAlign: 'center',
                letterSpacing: 6,
                marginBottom: 14,
              }}
            />

            <TouchableOpacity
              disabled={togglingInstantBlock}
              onPress={handleLockWithPin}
              style={{
                backgroundColor: '#DC2626',
                borderRadius: 12,
                paddingVertical: 13,
                alignItems: 'center',
                marginBottom: 8,
              }}
            >
              <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14 }}>
                {togglingInstantBlock
                  ? 'Applying...'
                  : selectedChild?.isLocked
                    ? 'Update PIN & Keep Locked'
                    : '🔒 Lock Device with PIN'}
              </Text>
            </TouchableOpacity>

            {selectedChild?.isLocked && (
              <TouchableOpacity
                disabled={togglingInstantBlock}
                onPress={handleUnlockChildDevice}
                style={{
                  backgroundColor: '#059669',
                  borderRadius: 12,
                  paddingVertical: 13,
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14 }}>
                  🔓 Unlock Device Now
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              onPress={() => setPinLockModalVisible(false)}
              style={{
                paddingVertical: 10,
                alignItems: 'center',
              }}
            >
              <Text
                style={{
                  color: theme.textSecondary,
                  fontWeight: '700',
                  fontSize: 13.5,
                }}
              >
                Cancel
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Live Screen ON/OFF Notification Banner */}
      {liveScreenBanner && (
        <View
          style={{
            position: 'absolute',
            top: topInsetPad + 10,
            left: 16,
            right: 16,
            backgroundColor:
              liveScreenBanner.state === 'ON' ? '#065F46' : '#1F2937',
            borderRadius: 14,
            paddingHorizontal: 14,
            paddingVertical: 11,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            shadowColor: '#000',
            shadowOpacity: 0.2,
            shadowRadius: 8,
            elevation: 8,
            zIndex: 99,
          }}
        >
          <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 13 }}>
            {liveScreenBanner.state === 'ON' ? '☀️' : '🌙'}{' '}
            {liveScreenBanner.deviceName} screen turned {liveScreenBanner.state}
          </Text>
          <TouchableOpacity onPress={() => setLiveScreenBanner(null)}>
            <Text style={{ color: '#D1D5DB', fontWeight: '700', fontSize: 13 }}>
              ✕
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Screen Activity History Modal */}
      <Modal
        visible={screenModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setScreenModalVisible(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.45)',
            justifyContent: 'flex-end',
          }}
        >
          <View
            style={{
              backgroundColor: theme.cardBg,
              borderTopLeftRadius: 22,
              borderTopRightRadius: 22,
              maxHeight: '78%',
              padding: 18,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 12,
              }}
            >
              <Text
                style={{
                  fontSize: 17,
                  fontWeight: '800',
                  color: theme.textPrimary,
                }}
              >
                📱 Screen ON/OFF History
              </Text>
              <TouchableOpacity onPress={() => setScreenModalVisible(false)}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: theme.primary }}>
                  Close
                </Text>
              </TouchableOpacity>
            </View>
            {loadingScreenEvents && (
              <ActivityIndicator color={theme.primary} style={{ marginVertical: 10 }} />
            )}
            <FlatList
              data={screenEventsList}
              keyExtractor={item => item.id}
              ListEmptyComponent={
                <Text style={{ color: theme.textSecondary, textAlign: 'center', paddingVertical: 20 }}>
                  {loadingScreenEvents
                    ? 'Loading screen events...'
                    : 'No screen events yet.'}
                </Text>
              }
              renderItem={({ item }) => (
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingVertical: 10,
                    borderBottomWidth: 1,
                    borderBottomColor: theme.border,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: '600',
                      color: item.state === 'ON' ? '#059669' : '#4B5563',
                    }}
                  >
                    {item.state === 'ON' ? '☀️ Screen Turned ON' : '🌙 Screen Turned OFF'}
                  </Text>
                  <Text style={{ fontSize: 12, color: theme.textSecondary }}>
                    {new Date(item.timestamp).toLocaleString()}
                  </Text>
                </View>
              )}
            />
          </View>
        </View>
      </Modal>

      {/* Child Gallery Modal — Styled cleanly matching SignUpScreen.tsx */}
      <Modal
        visible={galleryModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setSelectedGalleryPhoto(null);
          setSelectedPhotoHighRes(null);
          setGallerySelectMode(false);
          setSelectedGalleryIds([]);
          setGalleryModalVisible(false);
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
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              maxHeight: '92%',
              paddingHorizontal: 20,
              paddingTop: 14,
              paddingBottom: 20,
            }}
          >
            {/* Top Drag Handle */}
            <View
              style={{
                width: 42,
                height: 4,
                borderRadius: 2,
                backgroundColor: '#E5E7EB',
                alignSelf: 'center',
                marginBottom: 12,
              }}
            />

            {/* Header */}
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 12,
              }}
            >
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text
                  style={{
                    fontSize: 20,
                    fontWeight: '700',
                    color: '#1F2937',
                  }}
                >
                  Child Gallery ({galleryPhotos.length})
                </Text>
                <Text
                  style={{
                    fontSize: 12.5,
                    color: '#6B7280',
                    marginTop: 2,
                  }}
                >
                  {selectedGalleryPhoto
                    ? selectedGalleryPhoto.mediaType === 'VIDEO'
                      ? 'Full High-Resolution Video'
                      : 'Full High-Resolution Image'
                    : 'Tap for real full-res view or long-press to delete'}
                </Text>
              </View>

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {!selectedGalleryPhoto && galleryPhotos.length > 0 && (
                  <TouchableOpacity
                    onPress={() => {
                      setGallerySelectMode(prev => !prev);
                      setSelectedGalleryIds([]);
                    }}
                    style={{
                      paddingHorizontal: 14,
                      paddingVertical: 7,
                      borderRadius: 20,
                      backgroundColor: gallerySelectMode
                        ? '#FEE2E2'
                        : '#EFF6FF',
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: '700',
                        color: gallerySelectMode ? '#DC2626' : '#3B66F5',
                      }}
                    >
                      {gallerySelectMode ? 'Cancel' : 'Select'}
                    </Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  onPress={() => {
                    setSelectedGalleryPhoto(null);
                    setSelectedPhotoHighRes(null);
                    setGallerySelectMode(false);
                    setSelectedGalleryIds([]);
                    setGalleryModalVisible(false);
                  }}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 7,
                    borderRadius: 20,
                    backgroundColor: '#F3F4F6',
                  }}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: '700',
                      color: '#1F2937',
                    }}
                  >
                    Close
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Media Type Filter Pills (All / Photos / Videos) */}
            {!selectedGalleryPhoto && (
              <View
                style={{
                  flexDirection: 'row',
                  gap: 8,
                  marginBottom: 12,
                }}
              >
                {(
                  [
                    { key: 'ALL', label: 'All Media' },
                    { key: 'IMAGE', label: 'Photos' },
                    { key: 'VIDEO', label: 'Videos' },
                  ] as const
                ).map(tab => {
                  const active = galleryMediaFilter === tab.key;
                  return (
                    <TouchableOpacity
                      key={tab.key}
                      onPress={() => setGalleryMediaFilter(tab.key)}
                      style={{
                        paddingHorizontal: 14,
                        paddingVertical: 7,
                        borderRadius: 20,
                        backgroundColor: active ? '#3B66F5' : '#F3F4F6',
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontWeight: '700',
                          color: active ? '#FFFFFF' : '#4B5563',
                        }}
                      >
                        {tab.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {/* Child Delete Protection Banner */}
            {selectedChild && !selectedGalleryPhoto && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: '#F3F4F6',
                  borderRadius: 12,
                  paddingHorizontal: 14,
                  paddingVertical: 11,
                  marginBottom: 12,
                }}
              >
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text
                    style={{
                      fontSize: 13.5,
                      fontWeight: '700',
                      color: '#1F2937',
                    }}
                  >
                    {preventGalleryDelete
                      ? '🛡️ Child Delete Protection: ON'
                      : '⚠️ Child Delete Protection: OFF'}
                  </Text>
                  <Text
                    style={{
                      fontSize: 11.5,
                      color: '#6B7280',
                      marginTop: 2,
                    }}
                  >
                    {preventGalleryDelete
                      ? 'Child cannot delete photos/videos on their phone'
                      : 'Child is allowed to delete media from their gallery'}
                  </Text>
                </View>
                <TouchableOpacity
                  disabled={togglingGalleryProtection}
                  onPress={() => handleToggleGalleryProtection(selectedChild)}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 7,
                    borderRadius: 20,
                    backgroundColor: preventGalleryDelete
                      ? '#3B66F5'
                      : '#E5E7EB',
                  }}
                >
                  <Text
                    style={{
                      color: preventGalleryDelete ? '#FFFFFF' : '#1F2937',
                      fontSize: 12,
                      fontWeight: '700',
                    }}
                  >
                    {togglingGalleryProtection
                      ? '...'
                      : preventGalleryDelete
                        ? 'Enabled'
                        : 'Disabled'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Multi-select Action Bar */}
            {gallerySelectMode && !selectedGalleryPhoto && selectedChild && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: '#EFF6FF',
                  borderRadius: 12,
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                  marginBottom: 12,
                }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '700',
                    color: '#3B66F5',
                  }}
                >
                  {selectedGalleryIds.length} selected
                </Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    onPress={() => {
                      if (selectedGalleryIds.length === galleryPhotos.length) {
                        setSelectedGalleryIds([]);
                      } else {
                        setSelectedGalleryIds(galleryPhotos.map(p => p.id));
                      }
                    }}
                    style={{
                      paddingHorizontal: 12,
                      paddingVertical: 6,
                      borderRadius: 18,
                      backgroundColor: '#FFFFFF',
                      borderWidth: 1,
                      borderColor: '#E5E7EB',
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '700',
                        color: '#1F2937',
                      }}
                    >
                      {selectedGalleryIds.length === galleryPhotos.length
                        ? 'Deselect All'
                        : 'Select All'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={
                      selectedGalleryIds.length === 0 || deletingGalleryPhotos
                    }
                    onPress={() =>
                      handleDeleteGalleryPhotos(
                        selectedChild,
                        selectedGalleryIds,
                      )
                    }
                    style={{
                      paddingHorizontal: 14,
                      paddingVertical: 6,
                      borderRadius: 18,
                      backgroundColor:
                        selectedGalleryIds.length > 0 ? '#DC2626' : '#FCA5A5',
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '700',
                        color: '#FFFFFF',
                      }}
                    >
                      {deletingGalleryPhotos
                        ? 'Deleting...'
                        : `Delete (${selectedGalleryIds.length})`}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {selectedGalleryPhoto ? (
              <View style={{ paddingVertical: 4 }}>
                <View
                  style={{
                    position: 'relative',
                    width: '100%',
                    height: 370,
                    borderRadius: 14,
                    backgroundColor: '#0F172A',
                    overflow: 'hidden',
                  }}
                >
                  <Image
                    source={{
                      uri:
                        selectedGalleryPhoto.mediaType !== 'VIDEO' &&
                          selectedPhotoHighRes
                          ? `data:${selectedGalleryPhoto.mimeType || 'image/jpeg'
                          };base64,${selectedPhotoHighRes}`
                          : selectedGalleryPhoto.mediaType !== 'VIDEO' &&
                            selectedGalleryPhoto.fileUrl
                            ? `${SERVER_URL}${selectedGalleryPhoto.fileUrl}`
                            : `data:image/jpeg;base64,${selectedGalleryPhoto.thumbnailBase64}`,
                    }}
                    style={{
                      width: '100%',
                      height: '100%',
                    }}
                    resizeMode="contain"
                  />

                  {/* Video Play Overlay when mediaType === 'VIDEO' */}
                  {selectedGalleryPhoto.mediaType === 'VIDEO' && (
                    <View
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        backgroundColor: 'rgba(15, 23, 42, 0.35)',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <TouchableOpacity
                        activeOpacity={0.85}
                        onPress={() => {
                          const streamUrl = selectedGalleryPhoto.fileUrl
                            ? `${SERVER_URL}${selectedGalleryPhoto.fileUrl}`
                            : selectedChild
                              ? `${SERVER_URL}/api/device/${selectedChild.id
                              }/gallery/${encodeURIComponent(
                                selectedGalleryPhoto.id,
                              )}/file`
                              : null;
                          if (streamUrl) {
                            Linking.openURL(streamUrl).catch(() =>
                              Alert.alert(
                                'Video Player',
                                'Video stream is being prepared from the Child device. Please try again in a few seconds.',
                              ),
                            );
                          }
                        }}
                        style={{
                          backgroundColor: '#3B66F5',
                          paddingHorizontal: 22,
                          paddingVertical: 12,
                          borderRadius: 28,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 8,
                        }}
                      >
                        <Text
                          style={{
                            color: '#FFFFFF',
                            fontSize: 15,
                            fontWeight: '700',
                          }}
                        >
                          ▶ Play Full-Res Video
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  <View
                    style={{
                      position: 'absolute',
                      top: 10,
                      right: 10,
                      paddingHorizontal: 11,
                      paddingVertical: 5,
                      borderRadius: 20,
                      backgroundColor:
                        selectedPhotoHighRes || selectedGalleryPhoto.fileUrl
                          ? '#059669'
                          : 'rgba(15, 23, 42, 0.78)',
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    {loadingHighRes && (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    )}
                    <Text
                      style={{
                        color: '#FFFFFF',
                        fontSize: 11,
                        fontWeight: '800',
                      }}
                    >
                      {selectedGalleryPhoto.mediaType === 'VIDEO'
                        ? selectedPhotoHighRes || selectedGalleryPhoto.fileUrl
                          ? 'VIDEO READY'
                          : loadingHighRes
                            ? 'Syncing Video...'
                            : 'VIDEO'
                        : selectedPhotoHighRes || selectedGalleryPhoto.fileUrl
                          ? 'FULL HD'
                          : loadingHighRes
                            ? 'Loading Full HD...'
                            : 'Preview'}
                    </Text>
                  </View>
                </View>

                <View
                  style={{
                    marginTop: 12,
                    padding: 13,
                    borderRadius: 12,
                    backgroundColor: '#F3F4F6',
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 14.5,
                      fontWeight: '700',
                      color: '#1F2937',
                    }}
                  >
                    {selectedGalleryPhoto.filename}
                  </Text>
                  <Text
                    style={{
                      marginTop: 4,
                      fontSize: 12,
                      color: '#6B7280',
                    }}
                  >
                    {selectedGalleryPhoto.mediaType === 'VIDEO'
                      ? 'VIDEO • '
                      : 'IMAGE • '}
                    {selectedGalleryPhoto.width && selectedGalleryPhoto.height
                      ? `${selectedGalleryPhoto.width} × ${selectedGalleryPhoto.height} px • `
                      : ''}
                    {selectedGalleryPhoto.takenAt
                      ? new Date(selectedGalleryPhoto.takenAt).toLocaleString()
                      : ''}
                  </Text>
                </View>

                <View
                  style={{
                    flexDirection: 'row',
                    gap: 10,
                    marginTop: 14,
                  }}
                >
                  <TouchableOpacity
                    onPress={() => {
                      setSelectedGalleryPhoto(null);
                      setSelectedPhotoHighRes(null);
                      setLoadingHighRes(false);
                    }}
                    style={{
                      flex: 1,
                      paddingVertical: 13,
                      borderRadius: 28,
                      backgroundColor: '#FFFFFF',
                      borderWidth: 1,
                      borderColor: '#E5E7EB',
                      alignItems: 'center',
                    }}
                  >
                    <Text
                      style={{
                        color: '#1F2937',
                        fontWeight: '700',
                        fontSize: 14,
                      }}
                    >
                      ← Back to Gallery
                    </Text>
                  </TouchableOpacity>
                  {selectedChild && (
                    <TouchableOpacity
                      disabled={deletingGalleryPhotos}
                      onPress={() =>
                        handleDeleteGalleryPhotos(selectedChild, [
                          selectedGalleryPhoto.id,
                        ])
                      }
                      style={{
                        flex: 1,
                        paddingVertical: 13,
                        borderRadius: 28,
                        backgroundColor: '#DC2626',
                        alignItems: 'center',
                      }}
                    >
                      <Text
                        style={{
                          color: '#FFFFFF',
                          fontWeight: '700',
                          fontSize: 14,
                        }}
                      >
                        {deletingGalleryPhotos
                          ? 'Deleting...'
                          : 'Delete Media'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ) : (
              <>
                {loadingGallery && (
                  <ActivityIndicator
                    color="#3B66F5"
                    style={{ marginVertical: 10 }}
                  />
                )}
                <FlatList
                  data={galleryPhotos.filter(item =>
                    galleryMediaFilter === 'ALL'
                      ? true
                      : (item.mediaType || 'IMAGE') === galleryMediaFilter,
                  )}
                  keyExtractor={item => item.id}
                  numColumns={3}
                  columnWrapperStyle={{ gap: 8 }}
                  contentContainerStyle={{ gap: 8, paddingBottom: 20 }}
                  ListEmptyComponent={
                    <Text
                      style={{
                        color: '#6B7280',
                        textAlign: 'center',
                        paddingVertical: 28,
                      }}
                    >
                      No gallery media found for this filter.
                    </Text>
                  }
                  renderItem={({ item }) => {
                    const isSelected = selectedGalleryIds.includes(item.id);
                    const isVideo = item.mediaType === 'VIDEO';
                    const durSec = Math.round((item.durationMs || 0) / 1000);
                    const durFormatted =
                      durSec > 0
                        ? `${Math.floor(durSec / 60)}:${String(
                          durSec % 60,
                        ).padStart(2, '0')}`
                        : 'VIDEO';
                    return (
                      <TouchableOpacity
                        style={{
                          flex: 1 / 3,
                          aspectRatio: 1,
                          position: 'relative',
                        }}
                        activeOpacity={0.85}
                        onLongPress={() => {
                          if (!gallerySelectMode) {
                            setGallerySelectMode(true);
                            setSelectedGalleryIds([item.id]);
                          }
                        }}
                        onPress={() => {
                          if (gallerySelectMode) {
                            setSelectedGalleryIds(prev =>
                              prev.includes(item.id)
                                ? prev.filter(id => id !== item.id)
                                : [...prev, item.id],
                            );
                          } else if (selectedChild) {
                            openGalleryPhotoViewer(selectedChild, item);
                          }
                        }}
                      >
                        <Image
                          source={{
                            uri: `data:image/jpeg;base64,${item.thumbnailBase64}`,
                          }}
                          style={{
                            width: '100%',
                            height: '100%',
                            borderRadius: 12,
                            backgroundColor: '#F3F4F6',
                            borderWidth: isSelected ? 2.5 : 0,
                            borderColor: '#3B66F5',
                          }}
                          resizeMode="cover"
                        />
                        {isVideo && (
                          <View
                            style={{
                              position: 'absolute',
                              bottom: 5,
                              left: 5,
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: 6,
                              backgroundColor: 'rgba(15, 23, 42, 0.78)',
                            }}
                          >
                            <Text
                              style={{
                                color: '#FFFFFF',
                                fontSize: 9.5,
                                fontWeight: '800',
                              }}
                            >
                              ▶ {durFormatted}
                            </Text>
                          </View>
                        )}
                        {item.hasHighRes && !gallerySelectMode && (
                          <View
                            style={{
                              position: 'absolute',
                              bottom: 5,
                              right: 5,
                              paddingHorizontal: 5,
                              paddingVertical: 2,
                              borderRadius: 5,
                              backgroundColor: '#3B66F5',
                            }}
                          >
                            <Text
                              style={{
                                color: '#FFFFFF',
                                fontSize: 9,
                                fontWeight: '800',
                              }}
                            >
                              HD
                            </Text>
                          </View>
                        )}
                        {gallerySelectMode && (
                          <View
                            style={{
                              position: 'absolute',
                              top: 6,
                              right: 6,
                              width: 22,
                              height: 22,
                              borderRadius: 11,
                              backgroundColor: isSelected
                                ? '#3B66F5'
                                : 'rgba(15, 23, 42, 0.5)',
                              borderWidth: 1.5,
                              borderColor: '#FFFFFF',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            {isSelected && (
                              <Text
                                style={{
                                  color: '#FFFFFF',
                                  fontSize: 12,
                                  fontWeight: '900',
                                }}
                              >
                                ✓
                              </Text>
                            )}
                          </View>
                        )}
                      </TouchableOpacity>
                    );
                  }}
                />
              </>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

// ==========================================
// 5. STYLES
// ==========================================
const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  flexShrinkWrap: {
    flex: 1,
    flexShrink: 1,
  },
  topHeader: {
    width: '100%',
  },
  headerInner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  childDropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  avatarCircle: {
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  headerTextWrap: {
    flex: 1,
  },
  titleChevronRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  childTitle: {
    color: '#FFFFFF',
    fontWeight: '700',
    flexShrink: 1,
  },
  downChevron: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  statusChip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  statusChipOnline: {
    backgroundColor: 'rgba(34, 197, 94, 0.3)',
  },
  statusChipOffline: {
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  statusChipText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  modelSubtitle: {
    color: 'rgba(255, 255, 255, 0.88)',
    flexShrink: 1,
  },
  headerRightIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerIconBtn: {
    minWidth: 32,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  bellRedDot: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EF4444',
  },
  addCircleOutline: {
    borderWidth: 1.8,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addPlusSign: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  childSummaryCard: {
    borderRadius: 16,
    marginBottom: 12,
    borderWidth: 1,
  },
  childSummaryTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  childSummaryTitle: {
    fontWeight: '700',
  },
  childSummarySub: {
    marginTop: 2,
  },
  rightChevron: {
    color: '#9CA3AF',
  },
  summaryChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(156, 163, 175, 0.16)',
  },
  chipBlue: {
    fontWeight: '600',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  chipRed: {
    backgroundColor: '#FEF2F2',
    color: '#DC2626',
    fontWeight: '600',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  alertsCard: {
    borderRadius: 16,
    gap: 12,
    borderWidth: 1,
  },
  alertsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  alertsHeading: {
    fontWeight: '700',
  },
  alertsRedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#EF4444',
  },
  alertLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  alertLineLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  amberDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#F59E0B',
  },
  alertLineTexts: {
    flex: 1,
  },
  alertLineTitle: {
    fontWeight: '600',
  },
  alertLineDesc: {
    marginTop: 2,
  },
  redCountCircle: {
    backgroundColor: '#EF4444',
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  redCountCircleText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 16,
    marginBottom: 8,
  },
  themeBar: {
    width: 4,
    height: 16,
    borderRadius: 2,
    marginRight: 8,
  },
  sectionHeading: {
    fontWeight: '700',
  },
  menuCard: {
    borderRadius: 16,
    borderWidth: 1,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  menuLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  menuIconBox: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  warningBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 13,
    height: 13,
    borderRadius: 6.5,
    backgroundColor: '#F59E0B',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  warningBadgeText: {
    color: '#FFFFFF',
    fontSize: 8,
    fontWeight: '800',
  },
  menuTitle: {
    fontWeight: '600',
    flexShrink: 1,
  },
  themeGridCard: {
    borderRadius: 16,
    gap: 10,
    borderWidth: 1,
  },
  themeOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 12,
    borderWidth: 1.5,
    gap: 10,
  },
  themeOptionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  swatchCircle: {},
  themeOptionName: {
    fontWeight: '700',
  },
  themeOptionSub: {
    marginTop: 2,
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  accountInfoRow: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(156, 163, 175, 0.16)',
  },
  accountLabel: {},
  accountEmail: {
    fontWeight: '600',
    marginTop: 3,
  },
  familyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    gap: 8,
  },
  familySectionTitle: {
    fontWeight: '700',
    flexShrink: 1,
  },
  addChildPillBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
  },
  addChildPillText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  childListCard: {
    borderRadius: 14,
    marginBottom: 10,
    borderWidth: 1,
  },
  childListTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  childListName: {
    fontWeight: '700',
  },
  childListModel: {
    marginTop: 2,
  },
  badgeState: {
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  badgeStateOnline: {
    backgroundColor: '#DCFCE7',
    color: '#16A34A',
  },
  badgeStateOffline: {
    backgroundColor: '#F3F4F6',
    color: '#6B7280',
  },
  unbindActionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(156, 163, 175, 0.16)',
  },
  selectChildBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  selectChildBtnText: {
    fontWeight: '600',
  },
  unbindBtn: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    minWidth: 68,
    alignItems: 'center',
  },
  unbindBtnText: {
    color: '#DC2626',
    fontWeight: '700',
  },
  disabledBtn: {
    opacity: 0.6,
  },
  emptyCard: {
    borderRadius: 16,
    alignItems: 'center',
    borderWidth: 1,
  },
  emptyTitle: {
    fontWeight: '700',
  },
  emptySub: {
    textAlign: 'center',
    marginTop: 6,
  },
  primaryAddBtn: {
    marginTop: 14,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 20,
  },
  primaryAddBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  signOutBtn: {
    marginVertical: 12,
    backgroundColor: '#FEE2E2',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  signOutText: {
    color: '#DC2626',
    fontWeight: '700',
  },
  bottomSafe: {
    borderTopWidth: 1,
  },
  bottomTabBar: {
    flexDirection: 'row',
    justifyContent: 'space-around',
  },
  tabItem: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    flex: 1,
  },
  tabEmoji: {
    opacity: 0.55,
  },
  tabEmojiActive: {
    opacity: 1,
  },
  tabLabel: {
    marginTop: 2,
  },
  dropdownOverlay: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.35)',
  },
  dropdownMenuCard: {
    borderRadius: 16,
    elevation: 6,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
  },
  dropdownMenuHeader: {
    fontWeight: '700',
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  dropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: 12,
    marginBottom: 6,
    gap: 8,
  },
  dropdownItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  dropdownStatusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  dotOnline: {
    backgroundColor: '#22C55E',
  },
  dotOffline: {
    backgroundColor: '#9CA3AF',
  },
  dropdownItemName: {
    fontWeight: '600',
  },
  dropdownItemSub: {
    marginTop: 2,
  },
  selectedCheck: {
    fontWeight: '700',
  },
  dropdownAddBtn: {
    marginTop: 6,
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
  },
  dropdownAddText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
});

export default HomeScreen;
