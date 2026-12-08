import React, {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ComponentRef,
} from 'react';
import {
  View,
  Text,
  Image,
  FlatList,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
  Modal,
  TextInput,
  Linking,
  StyleSheet,
  StatusBar,
  AppState,
  NativeEventEmitter,
  NativeModules,
  PermissionsAndroid,
  Platform,
  useWindowDimensions,
  PixelRatio,
  Animated,
  Alert,
  type ViewStyle,
  type StyleProp,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import * as Keychain from 'react-native-keychain';
import apiClient from '../api/client';
import { SERVER_URL } from '@env';
import { RootStackParamList } from '../navigation/AppNavigator';
import {
  socket,
  connectParentSocket,
  disconnectParentSocket,
} from '../services/socketService';
import {
  useTheme as useGlobalTheme,
  type DashboardThemeKey,
  type DashboardTheme,
} from '../theme/theme';
import { useLanguage } from '../i18n/LanguageContext';
import { DASHBOARD_THEMES } from '@shared/theme';
import ChatScreen from '../../../shared/screens/ChatScreen';
import {
  Bell,
  Plus,
  Smartphone,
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
  Phone,
  Globe,
  Zap,
  ChevronRight,
  X,
  Sun,
  Moon,
  Play,
  Home,
  Settings,
  AlertTriangle,
  Activity,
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
  currentAppPackage?: string | null;
  currentAppName?: string | null;
  currentAppUpdatedAt?: string | null;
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
  todayUsageSecondsByPackage?: Record<string, number>;
  lastLatitude?: number | null;
  lastLongitude?: number | null;
  safeBrowsingSummary?: SafeBrowsingSummary;
  alertSummary?: DeviceAlertSummary;
  permissionStatus?: {
    permissions?: Record<string, boolean> | null;
    missingPermissions?: Array<{
      key?: string;
      permKey?: string;
      label?: string;
      reason?: string;
    }>;
    missingPermissionsCount?: number;
    updatedAt?: string | null;
  };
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

export type ThemeKey = DashboardThemeKey;
type BottomTabKey = 'device' | 'family' | 'settings';
type Props = NativeStackScreenProps<RootStackParamList, 'Home'>;

// ==========================================
// 2. RESPONSIVE HELPERS & SKELETON WAVE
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

interface SkeletonWaveProps {
  width?: number | `${number}%`;
  height: number;
  borderRadius?: number;
  baseColor: string;
  highlightColor: string;
  delayMs?: number;
  style?: StyleProp<ViewStyle>;
}

const SkeletonWave: React.FC<SkeletonWaveProps> = ({
  width = '100%',
  height,
  borderRadius = 10,
  baseColor,
  highlightColor,
  delayMs = 0,
  style,
}) => {
  const waveProgress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let isMounted = true;
    let loopAnim: Animated.CompositeAnimation | null = null;

    const startWave = () => {
      if (!isMounted) return;
      loopAnim = Animated.loop(
        Animated.sequence([
          Animated.timing(waveProgress, {
            toValue: 1,
            duration: 750,
            useNativeDriver: true,
          }),
          Animated.timing(waveProgress, {
            toValue: 0,
            duration: 750,
            useNativeDriver: true,
          }),
        ]),
      );
      loopAnim.start();
    };

    const delayTimer =
      delayMs > 0 ? setTimeout(startWave, delayMs) : (startWave(), null);

    return () => {
      isMounted = false;
      if (delayTimer) clearTimeout(delayTimer);
      loopAnim?.stop();
    };
  }, [delayMs, waveProgress]);

  const highlightOpacity = waveProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.15, 0.72],
  });

  const waveTranslateX = waveProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [-36, 36],
  });

  return (
    <View
      style={[
        {
          width,
          height,
          borderRadius,
          backgroundColor: baseColor,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      <Animated.View
        style={{
          ...StyleSheet.absoluteFill,
          backgroundColor: highlightColor,
          opacity: highlightOpacity,
          transform: [{ translateX: waveTranslateX }],
        }}
      />
    </View>
  );
};

// ==========================================
// 3. SERVICE
// ==========================================
const THEME_SERVICE_KEY = 'parent_dashboard_theme';
const DASHBOARD_STALE_TIME_MS = 12000;
const FALLBACK_POLL_INTERVAL_MS = 45000;

let dashboardMemoryCache: {
  parentId: string;
  devices: ChildDevice[];
  fetchedAt: number;
} | null = null;

const clearSessionService = async (): Promise<void> => {
  await Keychain.resetGenericPassword();
};

const saveSelectedThemeService = async (themeKey: ThemeKey): Promise<void> => {
  try {
    await Keychain.setGenericPassword(THEME_SERVICE_KEY, themeKey, {
      service: THEME_SERVICE_KEY,
    });
  } catch {
    // Ignore storage errors
  }
};

const loadSelectedThemeService = async (): Promise<ThemeKey | null> => {
  try {
    const stored = await Keychain.getGenericPassword({
      service: THEME_SERVICE_KEY,
    });
    if (
      stored &&
      typeof stored !== 'boolean' &&
      stored.password in DASHBOARD_THEMES
    ) {
      return stored.password as ThemeKey;
    }
    return null;
  } catch {
    return null;
  }
};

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
  const {
    theme: globalTheme,
    setThemeMode,
    dashboardThemeKey,
    setDashboardThemeKey,
  } = useGlobalTheme();
  const { language, setLanguage, t } = useLanguage();

  const isSmallScreen = screenWidth < 360;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 640 : undefined;
  const hPad = rScale(isSmallScreen ? 12 : 16, screenWidth);
  const topInsetPad = Math.max(insets.top, StatusBar.currentHeight || 0);

  const normalizedServerUrl = String(SERVER_URL || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api$/, '');
  const chatApiBaseUrl = normalizedServerUrl
    ? `${normalizedServerUrl}/api`
    : 'http://10.0.2.2:5000/api';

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
  const [togglingInstantBlock, setTogglingInstantBlock] = useState(false);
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

  // Per-child chat state
  const [chatModalVisible, setChatModalVisible] = useState(false);
  const [activeChatChild, setActiveChatChild] = useState<ChildDevice | null>(
    null,
  );
  const [parentAuthToken, setParentAuthToken] = useState<string | undefined>(
    undefined,
  );
  const [unreadChatByChild, setUnreadChatByChild] = useState<
    Record<string, number>
  >({});

  // Gallery state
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
  const [galleryMediaFilter, setGalleryMediaFilter] = useState<
    'ALL' | 'IMAGE' | 'VIDEO'
  >('ALL');
  const [deletingGalleryPhotos, setDeletingGalleryPhotos] = useState(false);
  const [preventGalleryDelete, setPreventGalleryDelete] = useState(true);
  const [togglingGalleryProtection, setTogglingGalleryProtection] =
    useState(false);

  const [activeTab, setActiveTab] = useState<BottomTabKey>('device');
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [fetching, setFetching] = useState<boolean>(
    initialDevices.length === 0,
  );
  const [unbindingId, setUnbindingId] = useState<string | null>(null);
  const [nowEpochMs, setNowEpochMs] = useState<number>(Date.now());

  const childrenCarouselRef = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    Keychain.getGenericPassword()
      .then(creds => {
        if (creds) {
          setParentAuthToken(creds.password);
        }
      })
      .catch(() => { });
  }, []);

  useEffect(() => {
    if (!liveScreenBanner) return;
    const timer = setTimeout(() => setLiveScreenBanner(null), 5000);
    return () => clearTimeout(timer);
  }, [liveScreenBanner]);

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

  const chatModalVisibleRef = useRef<boolean>(false);
  chatModalVisibleRef.current = chatModalVisible;

  const activeChatChildIdRef = useRef<string | null>(null);
  activeChatChildIdRef.current = activeChatChild?.id ?? null;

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

  const theme = useMemo<
    DashboardTheme & { statusBarStyle: 'light-content' | 'dark-content' }
  >(() => {
    const dash =
      DASHBOARD_THEMES[dashboardThemeKey] || globalTheme.dashboardTheme;
    return {
      ...dash,
      primary: globalTheme.primary || dash.primary,
      primarySoft: globalTheme.primarySoft || dash.primarySoft,
      screenBg: globalTheme.screenBg || dash.screenBg,
      cardBg: globalTheme.cardBg || dash.cardBg,
      textPrimary: globalTheme.textPrimary || dash.textPrimary,
      textSecondary: globalTheme.textSecondary || dash.textSecondary,
      border: globalTheme.border || dash.border,
      statusBarStyle: globalTheme.statusBarStyle || 'light-content',
    };
  }, [dashboardThemeKey, globalTheme]);

  const skeletonBase = theme.primarySoft || theme.border;
  const skeletonHighlight = theme.cardBg || '#FFFFFF';

  useEffect(() => {
    const hydrateTheme = async () => {
      const saved = await loadSelectedThemeService();
      if (saved) {
        setDashboardThemeKey(saved);
      }
    };
    hydrateTheme();
  }, [setDashboardThemeKey]);

  const handleSelectTheme = async (nextTheme: ThemeKey) => {
    setDashboardThemeKey(nextTheme);
    setThemeMode(
      nextTheme === 'midnight'
        ? 'dark'
        : nextTheme === 'emerald'
          ? 'light'
          : 'default',
    );
    await saveSelectedThemeService(nextTheme);
  };

  const selectedChild = useMemo<ChildDevice | undefined>(() => {
    if (devices.length === 0) return undefined;
    return devices.find(d => d.id === selectedChildId) || devices[0];
  }, [devices, selectedChildId]);

  const orderedDevices = useMemo<ChildDevice[]>(() => {
    if (!selectedChild) return devices;
    return [
      selectedChild,
      ...devices.filter(d => d.id !== selectedChild.id),
    ];
  }, [devices, selectedChild]);

  const handleSelectChildCard = useCallback((childId: string) => {
    setSelectedChildId(childId);
    childrenCarouselRef.current?.scrollTo({ x: 0, animated: true });
  }, []);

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

  const openChatWithChild = useCallback(
    (child?: ChildDevice) => {
      const target = child || selectedChild;
      if (!target) {
        Alert.alert('No Child Device', 'Please add a child device first.');
        return;
      }
      setActiveChatChild(target);
      setChatModalVisible(true);
      setUnreadChatByChild(prev => ({
        ...prev,
        [target.id]: 0,
      }));
    },
    [selectedChild],
  );

  const pendingNotifChildIdRef = useRef<string | null>(null);
  const notifiedChatMsgIdsRef = useRef<Set<string>>(new Set());
  const chatBaselineSeededRef = useRef<Set<string>>(new Set());

  // Fallback check for new chat messages when ChatScreen is closed
  useEffect(() => {
    const checkLatestChatMessages = async () => {
      const list = devicesRef.current;
      if (!list || list.length === 0) return;

      for (const child of list) {
        const isViewing =
          AppState.currentState === 'active' &&
          chatModalVisibleRef.current &&
          activeChatChildIdRef.current === child.id;
        if (isViewing) continue;

        try {
          const res = await apiClient.get(`/chat/${child.id}/messages?limit=1`);
          const latest = res?.data?.data?.messages?.[0];
          if (!latest?.id) continue;

          if (!chatBaselineSeededRef.current.has(child.id)) {
            chatBaselineSeededRef.current.add(child.id);
            notifiedChatMsgIdsRef.current.add(latest.id);
            continue;
          }

          if (
            latest.senderRole === 'CHILD' &&
            !latest.readAt &&
            !notifiedChatMsgIdsRef.current.has(latest.id)
          ) {
            notifiedChatMsgIdsRef.current.add(latest.id);
            setUnreadChatByChild(prev => ({
              ...prev,
              [child.id]: (prev[child.id] || 0) + 1,
            }));
            const msgPreview =
              latest.body || (latest.imageUrl ? 'Sent a photo' : 'New message');
            const helper = NativeModules.ChatHelperModule;
            if (helper?.setActiveChat) {
              helper.showChatNotification?.(
                child.deviceName || 'Child Device',
                msgPreview,
                child.id,
                latest.id,
              );
            } else {
              helper?.showChatNotification?.(
                child.deviceName || 'Child Device',
                msgPreview,
                child.id,
              );
            }
          }
        } catch { }
      }
    };

    checkLatestChatMessages();
    const timer = setInterval(checkLatestChatMessages, 4000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const targetId = pendingNotifChildIdRef.current;
    if (!targetId || devices.length === 0) return;
    const matched = devices.find(d => d.id === targetId);
    if (matched) {
      pendingNotifChildIdRef.current = null;
      openChatWithChild(matched);
    }
  }, [devices, openChatWithChild]);

  useEffect(() => {
    const chatHelper = NativeModules.ChatHelperModule;
    if (!chatHelper) return;

    const handleOpenFromNotification = (childId: any) => {
      if (typeof childId !== 'string' || !childId) return;
      const matched = devicesRef.current.find(d => d.id === childId);
      if (matched) {
        pendingNotifChildIdRef.current = null;
        openChatWithChild(matched);
      } else {
        pendingNotifChildIdRef.current = childId;
      }
    };

    chatHelper
      .consumePendingChatOpen?.()
      ?.then(handleOpenFromNotification)
      ?.catch(() => { });

    const emitter = new NativeEventEmitter(chatHelper);
    const openSub = emitter.addListener(
      'chatOpenRequested',
      handleOpenFromNotification,
    );
    const tokenSub = emitter.addListener(
      'chatPushTokenChanged',
      (token: any) => {
        if (typeof token === 'string' && token) {
          if (socket.connected) {
            socket.emit('push:register_token', { token });
          }
          apiClient.post('/chat/push-token', { role: 'PARENT', token }).catch(() => { });
        }
      },
    );

    return () => {
      openSub.remove();
      tokenSub.remove();
    };
  }, [openChatWithChild]);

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

      if (!force && hasCachedDevices && isFresh) return;
      if (isFetchingRef.current && !isPullToRefresh) return;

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
          Alert.alert(
            'Refresh Error',
            error.response?.data?.message ||
            'Failed to refresh child devices.',
          );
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

  useEffect(() => {
    const sub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active' && isFocusedRef.current) {
        connectParentSocket();
        loadDashboard({ force: true, silent: devicesRef.current.length > 0 });
      }
    });
    return () => sub.remove();
  }, [loadDashboard]);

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

  useEffect(() => {
    connectParentSocket();
    setIsSocketConnected(socket.connected);

    const registerParentPushToken = () => {
      try {
        NativeModules.ChatHelperModule?.getPushToken?.()
          ?.then((token: string | null) => {
            if (token) {
              if (socket.connected) {
                socket.emit('push:register_token', { token });
              }
              apiClient.post('/chat/push-token', { role: 'PARENT', token }).catch(() => { });
            }
          })
          ?.catch(() => { });
      } catch { }
    };

    registerParentPushToken();

    const handleSocketConnect = () => {
      setIsSocketConnected(true);
      registerParentPushToken();
      if (hasConnectedOnceRef.current) {
        loadDashboard({ force: true, silent: devicesRef.current.length > 0 });
      }
      hasConnectedOnceRef.current = true;
    };

    const handleSocketDisconnect = () => {
      setIsSocketConnected(false);
    };

    const handleIncomingChatMessage = (payload: any) => {
      const targetDeviceId =
        payload?.childDeviceId || payload?.message?.childDeviceId;
      const msgId = payload?.message?.id as string | undefined;
      if (!targetDeviceId || payload?.message?.senderRole !== 'CHILD') return;

      if (msgId && notifiedChatMsgIdsRef.current.has(msgId)) return;
      if (msgId) notifiedChatMsgIdsRef.current.add(msgId);

      const isCurrentlyViewingThisChild =
        AppState.currentState === 'active' &&
        chatModalVisibleRef.current &&
        activeChatChildIdRef.current === targetDeviceId;

      if (!isCurrentlyViewingThisChild) {
        setUnreadChatByChild(prev => ({
          ...prev,
          [targetDeviceId]: (prev[targetDeviceId] || 0) + 1,
        }));
        try {
          const matchedChild = devicesRef.current.find(
            d => d.id === targetDeviceId,
          );
          const senderTitle = matchedChild?.deviceName || 'Child Device';
          const msgPreview =
            payload?.message?.body ||
            (payload?.message?.imageUrl ? 'Sent a photo' : 'New message');
          const helper = NativeModules.ChatHelperModule;
          if (helper?.setActiveChat) {
            helper.showChatNotification?.(
              senderTitle,
              msgPreview,
              targetDeviceId,
              msgId || null,
            );
          } else {
            helper?.showChatNotification?.(
              senderTitle,
              msgPreview,
              targetDeviceId,
            );
          }
        } catch { }
      }
    };

    const handleFamilySync = (payload: { devices: ChildDevice[] }) => {
      if (Array.isArray(payload?.devices)) setDevices(payload.devices);
    };

    const handleAppsUpdated = (payload: {
      deviceId: string;
      appSummary: any;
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
      currentAppPackage?: string | null;
      currentAppName?: string | null;
      currentAppUpdatedAt?: string | null;
    }) => {
      if (!payload?.deviceId) return;
      setDevices(prev =>
        prev.map(device =>
          device.id === payload.deviceId
            ? {
              ...device,
              ...(payload.todayUsageByPackage
                ? { todayUsageByPackage: payload.todayUsageByPackage }
                : {}),
              ...(payload.currentAppPackage !== undefined
                ? {
                  currentAppPackage: payload.currentAppPackage,
                  currentAppName:
                    payload.currentAppName || payload.currentAppPackage,
                  currentAppUpdatedAt:
                    payload.currentAppUpdatedAt || new Date().toISOString(),
                }
                : {}),
            }
            : device,
        ),
      );
    };

    const handleDeviceBound = () => loadDashboard(false);

    const upsertPermissionRequest = (
      targetId: string | undefined,
      req: PermissionRequestItem | undefined,
    ) => {
      if (!targetId) return;
      setDevices(prev =>
        prev.map(device => {
          if (device.id !== targetId) return device;
          const existingList = Array.isArray(device.permissionRequests)
            ? device.permissionRequests
            : [];
          const nextRequests = req
            ? existingList.some(r => r.id === req.id)
              ? existingList.map(r => (r.id === req.id ? req : r))
              : [req, ...existingList]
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
            ...(req?.type === 'WEBSITE_ACCESS' && device.safeBrowsingSummary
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

    const handlePermissionRequest = (payload: any) =>
      upsertPermissionRequest(
        payload?.device?.id || payload?.request?.childDeviceId,
        payload?.request,
      );

    const handlePermissionRequestUpdated = (payload: any) =>
      upsertPermissionRequest(
        payload?.deviceId || payload?.request?.childDeviceId,
        payload?.request,
      );

    const handleDeviceStatus = (payload: {
      deviceId: string;
      isActive: boolean;
    }) => {
      setDevices(prev =>
        prev.map(d =>
          d.id === payload.deviceId ? { ...d, isActive: payload.isActive } : d,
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
          if (device.id !== payload.deviceId) return device;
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

    const handlePermissionStatusUpdate = (payload: any) => {
      if (!payload?.deviceId && !payload?.hardwareId) return;
      setDevices(prev =>
        prev.map(device => {
          const matches =
            (payload.deviceId && device.id === payload.deviceId) ||
            (payload.hardwareId && device.hardwareId === payload.hardwareId);
          if (!matches) return device;

          const nextMissingList = Array.isArray(payload.missingPermissions)
            ? payload.missingPermissions
            : device.permissionStatus?.missingPermissions || [];
          const nextMissingCount =
            typeof payload.missingPermissionsCount === 'number'
              ? payload.missingPermissionsCount
              : nextMissingList.length;
          const prevPending = device.alertSummary?.pendingRequestsCount ?? 0;
          const prevDeviceOn =
            device.alertSummary?.deviceOnCount ?? (device.isActive ? 1 : 0);

          return {
            ...device,
            alertSummary: {
              ...device.alertSummary,
              missingPermissionsCount: nextMissingCount,
              unreadCount: prevPending + prevDeviceOn + nextMissingCount,
            },
            permissionStatus: {
              permissions:
                payload.permissions ??
                device.permissionStatus?.permissions ??
                null,
              missingPermissions: nextMissingList,
              missingPermissionsCount: nextMissingCount,
              updatedAt:
                payload.updatedAt ||
                payload.timestamp ||
                new Date().toISOString(),
            },
          };
        }),
      );
    };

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
        prev.map(device =>
          device.id === payload.deviceId
            ? {
              ...device,
              gallerySummary: {
                total: payload.total || 0,
                updatedAt: payload.updatedAt || null,
                preview: payload.preview || [],
              },
            }
            : device,
        ),
      );
    };

    const handleGalleryHighResReady = (payload: any) => {
      if (!payload?.mediaId || (!payload?.highResBase64 && !payload?.fileUrl))
        return;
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
        prev.map(device =>
          device.id !== payload.deviceId
            ? device
            : {
              ...device,
              safeBrowsingSummary: {
                ...(device.safeBrowsingSummary ||
                  ({} as SafeBrowsingSummary)),
                ...payload,
              },
            },
        ),
      );
    };

    const handleSafeBrowsingHistoryLogged = (payload: any) => {
      if (!payload?.deviceId || !payload?.entry) return;
      setDevices(prev =>
        prev.map(device => {
          if (device.id !== payload.deviceId) return device;
          const prevSummary = device.safeBrowsingSummary || {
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
              lastVisitedDomain:
                payload.entry?.domain || prevSummary.lastVisitedDomain,
              lastVisitedAction:
                payload.entry?.action || prevSummary.lastVisitedAction,
              lastVisitedAt: payload.entry?.visitedAt || new Date().toISOString(),
            },
          };
        }),
      );
    };

    socket.on('connect', handleSocketConnect);
    socket.on('disconnect', handleSocketDisconnect);
    socket.on('chat:new_message', handleIncomingChatMessage);
    socket.on('family:sync', handleFamilySync);
    socket.on('parent:apps_updated', handleAppsUpdated);
    socket.on('parent:usage_synced', handleUsageSynced);
    socket.on('parent:device_bound', handleDeviceBound);
    socket.on('parent:permission_request', handlePermissionRequest);
    socket.on(
      'parent:permission_request_updated',
      handlePermissionRequestUpdated,
    );
    socket.on('parent:permission_off', handlePermissionStatusUpdate);
    socket.on('device:status', handleDeviceStatus);
    socket.on('device:alert', handleDeviceAlert);
    socket.on('parent:device_alert', handleDeviceAlert);
    socket.on('parent:device_unbound', handleDeviceUnbound);
    socket.on('parent:telemetry_updated', handleTelemetryUpdated);
    socket.on('parent:device_lock_updated', handleDeviceLockUpdated);
    socket.on('parent:screen_event', handleScreenEvent);
    socket.on('parent:gallery_updated', handleGalleryUpdated);
    socket.on('parent:gallery_highres_ready', handleGalleryHighResReady);
    socket.on('parent:safe_browsing_updated', handleSafeBrowsingUpdated);
    socket.on('safe_browsing:history_logged', handleSafeBrowsingHistoryLogged);

    return () => {
      socket.off('connect', handleSocketConnect);
      socket.off('disconnect', handleSocketDisconnect);
      socket.off('chat:new_message', handleIncomingChatMessage);
      socket.off('family:sync', handleFamilySync);
      socket.off('parent:apps_updated', handleAppsUpdated);
      socket.off('parent:usage_synced', handleUsageSynced);
      socket.off('parent:device_bound', handleDeviceBound);
      socket.off('parent:permission_request', handlePermissionRequest);
      socket.off(
        'parent:permission_request_updated',
        handlePermissionRequestUpdated,
      );
      socket.off('parent:permission_off', handlePermissionStatusUpdate);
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
      Alert.alert(
        'Unbind Failed',
        error.response?.data?.message ||
        'Failed to unbind child device. Please try again.',
      );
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
    try {
      await apiClient.post('/parent-auth/signout');
    } catch {
      // Proceed locally
    }
    disconnectParentSocket();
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

  const [liveClockNowMs, setLiveClockNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setLiveClockNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const getDhakaElapsedSecondsToday = (nowMs: number): number => {
    const dhakaMs = nowMs + 6 * 3600 * 1000;
    const secsSinceMidnight = Math.floor((dhakaMs % 86400000) / 1000);
    return Math.min(86400, Math.max(0, secsSinceMidnight));
  };

  const formatExactSecondsDuration = (totalSecs: number, lang: string): string => {
    const safe = Math.max(0, Math.floor(totalSecs || 0));
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    if (lang === 'bn') {
      if (h > 0) return `${h}ঘ ${pad(m)}মি ${pad(s)}সে`;
      if (m > 0) return `${m}মি ${pad(s)}সে`;
      return `${s}সে`;
    }
    if (h > 0) return `${h}h ${pad(m)}m ${pad(s)}s`;
    if (m > 0) return `${m}m ${pad(s)}s`;
    return `${s}s`;
  };

  const getDeviceQuickStats = useCallback((device: ChildDevice) => {
    const secsMap = device?.todayUsageSecondsByPackage || null;
    const minsMap = device?.todayUsageByPackage || {};
    const entries = secsMap && Object.keys(secsMap).length > 0
      ? Object.entries(secsMap)
        .filter(([pkg]) => pkg !== 'com.android.systemui' && pkg !== 'android')
        .map(([pkg, secs]) => ({ pkg, secs: Math.max(0, Math.floor(Number(secs) || 0)) }))
        .filter(e => e.secs > 0)
        .sort((a, b) => b.secs - a.secs)
      : Object.entries(minsMap)
        .filter(([pkg]) => pkg !== 'com.android.systemui' && pkg !== 'android')
        .map(([pkg, mins]) => ({ pkg, secs: Math.max(0, Math.floor((Number(mins) || 0) * 60)) }))
        .filter(e => e.secs > 0)
        .sort((a, b) => b.secs - a.secs);

    const baseSeconds = entries.reduce((sum, e) => sum + e.secs, 0);
    const lastSyncMs = device?.lastSyncedAt ? new Date(device.lastSyncedAt).getTime() : 0;
    const liveDeltaSecs =
      device.isActive && !device.isLocked && lastSyncMs > 0
        ? Math.min(180, Math.max(0, Math.floor((liveClockNowMs - lastSyncMs) / 1000)))
        : 0;
    const maxDaySecs = getDhakaElapsedSecondsToday(liveClockNowMs);
    const totalSeconds = Math.min(maxDaySecs, baseSeconds + liveDeltaSecs);
    const totalMinutes = Math.floor(totalSeconds / 60);
    const formattedTotal = formatExactSecondsDuration(totalSeconds, language);

    const rawCurrentPkg = device.currentAppPackage || null;
    const rawCurrentName = device.currentAppName || null;
    const matchedInstalled = rawCurrentPkg
      ? (device.installedApps || []).find(a => a.packageName === rawCurrentPkg)
      : null;
    const currentAppLabel =
      rawCurrentName || matchedInstalled?.appName || rawCurrentPkg || null;

    const pendingCount = Array.isArray(device.permissionRequests)
      ? device.permissionRequests.filter(r => r.status === 'PENDING').length
      : device.alertSummary?.pendingRequestsCount ?? 0;

    const missingCount =
      typeof device.permissionStatus?.missingPermissionsCount === 'number'
        ? device.permissionStatus.missingPermissionsCount
        : device.alertSummary?.missingPermissionsCount ?? 0;

    return {
      totalMinutes,
      totalSeconds,
      formattedTotal,
      activeAppsCount: entries.length,
      currentAppLabel,
      currentAppPackage: rawCurrentPkg,
      pendingCount,
      missingCount,
    };
  }, [liveClockNowMs, language]);

  useEffect(() => {
    if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
      PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      ).catch(() => { });
    }
  }, []);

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
        'Device Locked',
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
        'Device Unlocked',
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
    if (pendingRequestsList.length > 0) return pendingRequestsList[0];
    return childRequests.length > 0 ? childRequests[0] : null;
  }, [pendingRequestsList, childRequests]);

  const activeTempUnlockOverview = useMemo(() => {
    const appUnlocks = selectedChild?.temporaryUnlocks || {};
    const instUnlocks = (selectedChild as any)?.installUnlocks || {};
    const uninstUnlocks = (selectedChild as any)?.uninstallUnlocks || {};
    const entries = [
      ...Object.entries(appUnlocks).map(([pkg, untilMs]) => ({
        kind: 'Access',
        pkg,
        untilMs: Number(untilMs),
      })),
      ...Object.entries(instUnlocks).map(([pkg, untilMs]) => ({
        kind: 'Install',
        pkg,
        untilMs: Number(untilMs),
      })),
      ...Object.entries(uninstUnlocks).map(([pkg, untilMs]) => ({
        kind: 'Uninstall',
        pkg,
        untilMs: Number(untilMs),
      })),
    ]
      .filter(
        item => Number.isFinite(item.untilMs) && item.untilMs > nowEpochMs,
      )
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
      kind: first.kind,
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

  const formatRequestTimeShort = (isoDate?: string): string => {
    if (!isoDate) return 'Just now';
    const d = new Date(isoDate);
    if (Number.isNaN(d.getTime())) return 'Just now';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const totalUnreadAllChildren = useMemo(
    () =>
      Object.values(unreadChatByChild).reduce((sum, count) => sum + count, 0),
    [unreadChatByChild],
  );

  const isDarkTheme = dashboardThemeKey === 'midnight';
  const activeTabSurfaceBg = isDarkTheme ? '#162033' : '#F8FAFC';
  const activeTabBorderColor = isDarkTheme ? '#33486B' : '#CBD5E1';

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: theme.screenBg }]}
      edges={['left', 'right']}
    >
      <StatusBar barStyle={theme.statusBarStyle} />

      {/* Clean Single-Row Top Header */}
      <View
        style={[
          styles.topHeaderSector,
          {
            backgroundColor: theme.primary,
            paddingTop: topInsetPad + rScale(10, screenWidth),
            paddingBottom: rScale(13, screenWidth),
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
          <View style={styles.headerBrandWrap}>
            <View
              style={[
                styles.brandIconCircle,
                {
                  width: rScale(34, screenWidth),
                  height: rScale(34, screenWidth),
                  borderRadius: rScale(11, screenWidth),
                },
              ]}
            >
              <Shield
                size={rFont(18, screenWidth)}
                color={theme.primary}
                strokeWidth={2.4}
              />
            </View>
            <Text
              style={[
                styles.childTitle,
                { fontSize: rFont(16.5, screenWidth) },
              ]}
              numberOfLines={1}
            >
              {language === 'bn' ? 'প্যারেন্ট গার্ড' : 'Parent Guard'}
            </Text>

            {activeTempUnlockOverview && (
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => handleOpenDeviceAlerts('permissions')}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  backgroundColor: 'rgba(255,255,255,0.2)',
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 999,
                  marginLeft: 4,
                }}
              >
                <Clock size={12} color="#FDE68A" strokeWidth={2.5} />
                <Text
                  style={{
                    color: '#FEF3C7',
                    fontSize: rFont(11, screenWidth),
                    fontWeight: '800',
                  }}
                >
                  {activeTempUnlockOverview.countdownText}
                </Text>
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.headerRightIcons}>
            <View style={styles.liveStatusPill}>
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 3.5,
                  backgroundColor:
                    fetching && !refreshing
                      ? '#FFFFFF'
                      : isSocketConnected
                        ? '#4ADE80'
                        : '#FBBF24',
                }}
              />
              <Text
                style={{
                  color: '#FFFFFF',
                  fontSize: rFont(10.5, screenWidth),
                  fontWeight: '700',
                }}
              >
                {fetching && !refreshing
                  ? t('syncing')
                  : isSocketConnected
                    ? t('live')
                    : t('reconnecting')}
              </Text>
            </View>

            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => navigation.navigate('AddChildDevice')}
              style={styles.headerAddBtn}
            >
              <Plus size={13.5} color={theme.primary} strokeWidth={2.6} />
              <Text
                style={[
                  styles.headerAddBtnText,
                  { color: theme.primary, fontSize: rFont(11.5, screenWidth) },
                ]}
                numberOfLines={1}
              >
                {language === 'bn' ? 'নতুন' : 'Add Child'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.headerIconBtn}
              activeOpacity={0.8}
              onPress={() => handleOpenDeviceAlerts('all')}
            >
              <Bell
                size={rFont(19, screenWidth)}
                color="#FFFFFF"
                strokeWidth={2.2}
              />
              {(totalAlertCount > 0 || totalUnreadAllChildren > 0) && (
                <View style={styles.bellRedDot} />
              )}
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
            paddingBottom: rScale(28, screenWidth),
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
          /* Settings Tab */
          <View style={{ gap: rScale(14, screenWidth) }}>
            <View
              style={[
                styles.themeGridCard,
                {
                  backgroundColor: theme.cardBg,
                  borderColor: theme.border,
                  padding: rScale(16, screenWidth),
                },
              ]}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: rScale(12, screenWidth),
                }}
              >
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
                    {(
                      parent?.name?.[0] ||
                      parent?.email?.[0] ||
                      'P'
                    ).toUpperCase()}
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
                    {parent?.name || t('parentAccount')}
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
                        {t('activeSession')}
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
                        {devices.length}{' '}
                        {devices.length === 1
                          ? t('childSingular')
                          : t('childrenPlural')}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>
            </View>

            <View
              style={[
                styles.themeGridCard,
                {
                  backgroundColor: theme.cardBg,
                  borderColor: theme.border,
                  padding: rScale(14, screenWidth),
                },
              ]}
            >
              <Text
                style={{
                  fontSize: rFont(14.5, screenWidth),
                  fontWeight: '800',
                  color: theme.textPrimary,
                }}
              >
                {t('appearanceTheme')}
              </Text>
              <Text
                style={{
                  fontSize: rFont(12, screenWidth),
                  color: theme.textSecondary,
                }}
              >
                {t('chooseThemeSubtitle')}
              </Text>

              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  gap: rScale(10, screenWidth),
                  marginTop: 4,
                }}
              >
                {(Object.keys(DASHBOARD_THEMES) as ThemeKey[]).map(key => {
                  const item = DASHBOARD_THEMES[key];
                  const isSelected = dashboardThemeKey === key;

                  return (
                    <TouchableOpacity
                      key={item.key}
                      activeOpacity={0.85}
                      onPress={() => handleSelectTheme(item.key)}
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
                              {t('activeBadge')}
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

            <View
              style={[
                styles.themeGridCard,
                {
                  backgroundColor: theme.cardBg,
                  borderColor: theme.border,
                  padding: rScale(14, screenWidth),
                },
              ]}
            >
              <Text
                style={{
                  fontSize: rFont(14.5, screenWidth),
                  fontWeight: '800',
                  color: theme.textPrimary,
                }}
              >
                {t('languageLabel')}
              </Text>
              <Text
                style={{
                  fontSize: rFont(12, screenWidth),
                  color: theme.textSecondary,
                }}
              >
                {t('switchLangSubtitle')}
              </Text>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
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
                        {lang === 'en' ? t('langEnglish') : t('langBangla')}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View
              style={[
                styles.themeGridCard,
                {
                  backgroundColor: theme.cardBg,
                  borderColor: theme.border,
                  padding: rScale(14, screenWidth),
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
                  {t('realTimeSync')}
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
                      backgroundColor: isSocketConnected
                        ? '#10B981'
                        : '#F59E0B',
                    }}
                  />
                  <Text
                    style={{
                      fontSize: rFont(12, screenWidth),
                      color: theme.textSecondary,
                    }}
                  >
                    {isSocketConnected
                      ? t('liveSocketConnected')
                      : t('reconnectingFallback')}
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
                <Text
                  style={{
                    fontSize: rFont(12.5, screenWidth),
                    fontWeight: '700',
                    color: theme.primary,
                  }}
                >
                  {refreshing || fetching ? t('syncingDots') : t('syncNow')}
                </Text>
              </TouchableOpacity>
            </View>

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
                {t('signOut')}
              </Text>
            </TouchableOpacity>
          </View>
        ) : activeTab === 'family' ? (
          /* Family Tab */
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
                {t('connectedChildren')} ({devices.length})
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
                  {t('addChildDevice')}
                </Text>
              </TouchableOpacity>
            </View>

            {devices.length === 0 ? (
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
                  {fetching ? t('syncingDots') : t('noChildDevicesLinked')}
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
                  {t('tapAddChildHint')}
                </Text>
              </View>
            ) : (
              devices.map(child => {
                const isSelected = selectedChild?.id === child.id;
                const isUnbinding = unbindingId === child.id;
                const childUnread = unreadChatByChild[child.id] || 0;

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
                        handleSelectChildCard(child.id);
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
                            {child.deviceModel || t('androidDevice')}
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
                          {child.isActive ? t('online') : t('offline')}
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
                            {t('installedLabel')} {child.appSummary.installed}
                          </Text>
                          <Text
                            style={[
                              styles.chipRed,
                              { fontSize: rFont(11.5, screenWidth) },
                            ]}
                          >
                            {t('uninstalledLabel')} {child.appSummary.uninstalled}
                          </Text>
                        </View>
                      )}
                    </TouchableOpacity>

                    <View style={styles.unbindActionRow}>
                      <TouchableOpacity
                        style={[
                          styles.selectChildBtn,
                          {
                            backgroundColor: theme.primary,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 5,
                          },
                        ]}
                        activeOpacity={0.8}
                        onPress={() => openChatWithChild(child)}
                      >
                        <MessageSquare
                          size={13}
                          color="#FFFFFF"
                          strokeWidth={2.2}
                        />
                        <Text
                          style={[
                            styles.selectChildBtnText,
                            {
                              color: '#FFFFFF',
                              fontSize: rFont(12, screenWidth),
                            },
                          ]}
                        >
                          {language === 'bn' ? 'চ্যাট' : 'Chat'}
                          {childUnread > 0 ? ` (${childUnread})` : ''}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.selectChildBtn,
                          { backgroundColor: theme.primarySoft },
                        ]}
                        activeOpacity={0.8}
                        onPress={() => {
                          handleSelectChildCard(child.id);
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
                          {isSelected ? t('selectedLabel') : t('selectLabel')}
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
                          <SkeletonWave
                            width={38}
                            height={14}
                            borderRadius={5}
                            baseColor="#FECACA"
                            highlightColor="#DC2626"
                          />
                        ) : (
                          <Text
                            style={[
                              styles.unbindBtnText,
                              { fontSize: rFont(12, screenWidth) },
                            ]}
                          >
                            {t('unbindLabel')}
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
          /* Device Tab: Selected Child First + Connected Content Surface */
          <>
            {!selectedChild ? (
              fetching ? (
                <View style={{ gap: rScale(12, screenWidth) }}>
                  {[0, 1, 2].map(idx => (
                    <View
                      key={idx}
                      style={[
                        styles.childSummaryCard,
                        {
                          padding: rScale(14, screenWidth),
                          backgroundColor: theme.cardBg,
                          borderColor: theme.border,
                          marginBottom: 0,
                          gap: 10,
                        },
                      ]}
                    >
                      <SkeletonWave
                        width="50%"
                        height={15}
                        borderRadius={7}
                        baseColor={skeletonBase}
                        highlightColor={skeletonHighlight}
                        delayMs={idx * 100}
                      />
                      <SkeletonWave
                        width="100%"
                        height={rScale(54, screenWidth)}
                        borderRadius={12}
                        baseColor={skeletonBase}
                        highlightColor={skeletonHighlight}
                        delayMs={idx * 100 + 80}
                      />
                    </View>
                  ))}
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
                    {t('noChildLinkedYet')}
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
                    {t('addChildAlertPrompt')}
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
                      {t('addChildDevice')}
                    </Text>
                  </TouchableOpacity>
                </View>
              )
            ) : (
              <View>
                {/* Child Selector Tabs (Selected device is first & connects into main content box) */}
                <ScrollView
                  ref={childrenCarouselRef}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{
                    gap: rScale(8, screenWidth),
                    paddingRight: 4,
                  }}
                >
                  {orderedDevices.map((child, index) => {
                    const isSelected = index === 0;
                    const stats = getDeviceQuickStats(child);
                    const childUnread = unreadChatByChild[child.id] || 0;
                    const hasAlert =
                      stats.pendingCount > 0 || stats.missingCount > 0;

                    return (
                      <TouchableOpacity
                        key={child.id}
                        activeOpacity={0.9}
                        onPress={() => {
                          if (isSelected || devices.length === 1) {
                            navigation.navigate('TodaysEventReport', {
                              device: child,
                            });
                          } else {
                            handleSelectChildCard(child.id);
                          }
                        }}
                        style={{
                          width: rScale(214, screenWidth),
                          padding: rScale(12, screenWidth),
                          borderTopLeftRadius: 16,
                          borderTopRightRadius: 16,
                          borderBottomLeftRadius: isSelected ? 0 : 14,
                          borderBottomRightRadius: isSelected ? 0 : 14,
                          backgroundColor: isSelected
                            ? activeTabSurfaceBg
                            : theme.cardBg,
                          borderTopWidth: isSelected ? 2 : 1,
                          borderLeftWidth: isSelected ? 2 : 1,
                          borderRightWidth: isSelected ? 2 : 1,
                          borderBottomWidth: isSelected ? 0 : 1,
                          borderColor: isSelected
                            ? theme.primary
                            : hasAlert
                              ? '#EF4444'
                              : theme.border,
                          marginBottom: isSelected ? -1.5 : 8,
                          zIndex: isSelected ? 3 : 1,
                        }}
                      >
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 6,
                            marginBottom: 7,
                          }}
                        >
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 6,
                              flex: 1,
                            }}
                          >
                            <View
                              style={{
                                width: 8,
                                height: 8,
                                borderRadius: 4,
                                backgroundColor: child.isActive
                                  ? '#10B981'
                                  : '#9CA3AF',
                              }}
                            />
                            <Text
                              style={{
                                fontSize: rFont(13.5, screenWidth),
                                fontWeight: '800',
                                color: isSelected
                                  ? theme.primary
                                  : theme.textPrimary,
                                flex: 1,
                              }}
                              numberOfLines={1}
                            >
                              {child.deviceName}
                            </Text>
                          </View>

                          <TouchableOpacity
                            activeOpacity={0.85}
                            onPress={() => openChatWithChild(child)}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 4,
                              backgroundColor: theme.primary,
                              paddingHorizontal: 8,
                              paddingVertical: 4,
                              borderRadius: 9,
                            }}
                          >
                            <MessageSquare
                              size={11.5}
                              color="#FFFFFF"
                              strokeWidth={2.3}
                            />
                            <Text
                              style={{
                                color: '#FFFFFF',
                                fontSize: rFont(10.5, screenWidth),
                                fontWeight: '700',
                              }}
                            >
                              {language === 'bn' ? 'চ্যাট' : 'Chat'}
                            </Text>
                            {childUnread > 0 && (
                              <View
                                style={{
                                  backgroundColor: '#EF4444',
                                  minWidth: 15,
                                  height: 15,
                                  borderRadius: 7.5,
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  paddingHorizontal: 3,
                                }}
                              >
                                <Text
                                  style={{
                                    color: '#FFFFFF',
                                    fontSize: 9,
                                    fontWeight: '800',
                                  }}
                                >
                                  {childUnread}
                                </Text>
                              </View>
                            )}
                          </TouchableOpacity>
                        </View>

                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                            marginBottom: 7,
                          }}
                        >
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 3,
                              backgroundColor: theme.cardBg,
                              paddingHorizontal: 7,
                              paddingVertical: 3,
                              borderRadius: 7,
                            }}
                          >
                            {child.isCharging ? (
                              <BatteryCharging
                                size={11}
                                color="#10B981"
                                strokeWidth={2.2}
                              />
                            ) : (
                              <Battery
                                size={11}
                                color={theme.textSecondary}
                                strokeWidth={2.2}
                              />
                            )}
                            <Text
                              style={{
                                fontSize: rFont(10.5, screenWidth),
                                fontWeight: '700',
                                color: theme.textPrimary,
                              }}
                            >
                              {child.batteryLevel != null
                                ? `${child.batteryLevel}%`
                                : '--%'}
                            </Text>
                          </View>

                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 3,
                              backgroundColor: theme.cardBg,
                              paddingHorizontal: 7,
                              paddingVertical: 3,
                              borderRadius: 7,
                            }}
                          >
                            {child.networkType === 'WIFI' ? (
                              <Wifi
                                size={11}
                                color={theme.primary}
                                strokeWidth={2.2}
                              />
                            ) : (
                              <Signal
                                size={11}
                                color={theme.textSecondary}
                                strokeWidth={2.2}
                              />
                            )}
                            <Text
                              style={{
                                fontSize: rFont(10.5, screenWidth),
                                fontWeight: '700',
                                color: theme.textPrimary,
                              }}
                            >
                              {child.networkType === 'WIFI'
                                ? t('wifi')
                                : child.networkType === 'MOBILE_DATA'
                                  ? t('mobileData')
                                  : child.isActive
                                    ? t('online')
                                    : t('offline')}
                            </Text>
                          </View>

                          {child.isLocked && (
                            <View
                              style={{
                                backgroundColor: '#FEE2E2',
                                paddingHorizontal: 6,
                                paddingVertical: 3,
                                borderRadius: 7,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: rFont(9.5, screenWidth),
                                  fontWeight: '800',
                                  color: '#DC2626',
                                }}
                              >
                                {language === 'bn' ? 'লকড' : 'Locked'}
                              </Text>
                            </View>
                          )}
                          {child.isInternetBlocked && !child.isLocked && (
                            <View
                              style={{
                                backgroundColor: '#FEF3C7',
                                paddingHorizontal: 6,
                                paddingVertical: 3,
                                borderRadius: 7,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: rFont(9.5, screenWidth),
                                  fontWeight: '800',
                                  color: '#B45309',
                                }}
                              >
                                {language === 'bn' ? 'নেট বন্ধ' : 'Net Off'}
                              </Text>
                            </View>
                          )}

                          {hasAlert && (
                            <View
                              style={{
                                backgroundColor: '#FEE2E2',
                                paddingHorizontal: 6,
                                paddingVertical: 3,
                                borderRadius: 7,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: rFont(10, screenWidth),
                                  fontWeight: '800',
                                  color: '#DC2626',
                                }}
                              >
                                !{stats.pendingCount + stats.missingCount}
                              </Text>
                            </View>
                          )}
                        </View>

                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            marginBottom: 6,
                          }}
                        >
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 4,
                            }}
                          >
                            <Clock
                              size={11.5}
                              color={theme.primary}
                              strokeWidth={2.2}
                            />
                            <Text
                              style={{
                                fontSize: rFont(11, screenWidth),
                                color: theme.textSecondary,
                                fontWeight: '600',
                              }}
                            >
                              {language === 'bn'
                                ? 'স্ক্রিন টাইম'
                                : 'Screen Time'}
                            </Text>
                          </View>
                          <Text
                            style={{
                              fontSize: rFont(12, screenWidth),
                              fontWeight: '800',
                              color: theme.primary,
                            }}
                          >
                            {stats.formattedTotal}
                          </Text>
                        </View>

                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 5,
                            backgroundColor: theme.cardBg,
                            borderRadius: 8,
                            paddingHorizontal: 8,
                            paddingVertical: 5,
                          }}
                        >
                          <Activity
                            size={11.5}
                            color={
                              stats.currentAppLabel
                                ? '#10B981'
                                : theme.textSecondary
                            }
                            strokeWidth={2.3}
                          />
                          <Text
                            style={{
                              fontSize: rFont(11, screenWidth),
                              fontWeight: '700',
                              color: stats.currentAppLabel
                                ? theme.textPrimary
                                : theme.textSecondary,
                              flex: 1,
                            }}
                            numberOfLines={1}
                          >
                            {stats.currentAppLabel
                              ? stats.currentAppLabel
                              : child.isActive
                                ? language === 'bn'
                                  ? 'হোম / আইডল'
                                  : 'Home / Idle'
                                : child.lastSyncedAt
                                  ? `${language === 'bn' ? 'শেষ দেখা' : 'Seen'} ${new Date(
                                    child.lastSyncedAt,
                                  ).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}`
                                  : language === 'bn'
                                    ? 'অফলাইন'
                                    : 'Offline'}
                          </Text>
                        </View>

                        <TouchableOpacity
                          activeOpacity={0.75}
                          onPress={() =>
                            navigation.navigate('TodaysEventReport', {
                              device: child,
                            })
                          }
                          style={{
                            marginTop: 6,
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            paddingTop: 5,
                            borderTopWidth: 1,
                            borderTopColor: theme.border,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: rFont(10.5, screenWidth),
                              fontWeight: '700',
                              color: theme.primary,
                            }}
                          >
                            {language === 'bn'
                              ? 'আজকের রিপোর্ট ও ডিটেইলস'
                              : "Today's Report & Details"}
                          </Text>
                          <ChevronRight size={13} color={theme.primary} strokeWidth={2.4} />
                        </TouchableOpacity>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                {/* Connected Main Content Section with Simple, Clear Border */}
                <View
                  style={[
                    styles.activeDevicePanel,
                    {
                      backgroundColor: activeTabSurfaceBg,
                      borderColor: theme.primary,
                      padding: rScale(12, screenWidth),
                    },
                  ]}
                >
                  {/* Active Device Bar */}
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingHorizontal: 2,
                      paddingBottom: rScale(10, screenWidth),
                      marginBottom: rScale(10, screenWidth),
                      borderBottomWidth: 1,
                      borderBottomColor: activeTabBorderColor,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        flex: 1,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: rFont(13.5, screenWidth),
                          fontWeight: '800',
                          color: theme.textPrimary,
                          flexShrink: 1,
                        }}
                        numberOfLines={1}
                      >
                        {selectedChild.deviceName}
                      </Text>
                      <Text
                        style={{
                          fontSize: rFont(11, screenWidth),
                          color: theme.textSecondary,
                          fontWeight: '600',
                        }}
                        numberOfLines={1}
                      >
                        - {selectedChild.deviceModel || t('androidDevice')}
                      </Text>
                    </View>

                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={() =>
                        navigation.navigate('DeviceMetaInfo', {
                          device: selectedChild,
                        })
                      }
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 2,
                        backgroundColor: theme.cardBg,
                        paddingHorizontal: 9,
                        paddingVertical: 5,
                        borderRadius: 9,
                        borderWidth: 1,
                        borderColor: theme.border,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: rFont(11, screenWidth),
                          fontWeight: '700',
                          color: theme.primary,
                        }}
                      >
                        {language === 'bn' ? 'বিস্তারিত' : 'Details'}
                      </Text>
                      <ChevronRight
                        size={13}
                        color={theme.primary}
                        strokeWidth={2.4}
                      />
                    </TouchableOpacity>
                  </View>

                  {/* Missing Permissions Banner */}
                  {(() => {
                    const missingList =
                      selectedChild.permissionStatus?.missingPermissions || [];
                    const missingCount =
                      typeof selectedChild.permissionStatus
                        ?.missingPermissionsCount === 'number'
                        ? selectedChild.permissionStatus.missingPermissionsCount
                        : selectedChild.alertSummary
                          ?.missingPermissionsCount ?? 0;

                    if (missingCount <= 0) return null;

                    const missingSummaryNames = missingList
                      .map(item => item?.label || item?.key)
                      .filter(Boolean)
                      .slice(0, 3)
                      .join(', ');

                    return (
                      <TouchableOpacity
                        activeOpacity={0.85}
                        onPress={() =>
                          navigation.navigate('ChildPermissionsStatus', {
                            device: selectedChild,
                            permissionStatus: selectedChild.permissionStatus,
                          })
                        }
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: rScale(10, screenWidth),
                          padding: rScale(12, screenWidth),
                          borderRadius: 14,
                          borderWidth: 1.2,
                          borderColor: '#EF4444',
                          backgroundColor: isDarkTheme
                            ? 'rgba(239, 68, 68, 0.16)'
                            : '#FEF2F2',
                          marginBottom: rScale(10, screenWidth),
                        }}
                      >
                        <AlertTriangle
                          size={rFont(18, screenWidth)}
                          color="#DC2626"
                          strokeWidth={2.3}
                        />
                        <View style={{ flex: 1 }}>
                          <Text
                            style={{
                              color: isDarkTheme ? '#FCA5A5' : '#991B1B',
                              fontSize: rFont(13, screenWidth),
                              fontWeight: '800',
                            }}
                            numberOfLines={1}
                          >
                            {language === 'bn'
                              ? `${missingCount}টি পারমিশন মিসিং`
                              : `${missingCount} missing permission${missingCount === 1 ? '' : 's'}`}
                          </Text>
                          <Text
                            style={{
                              color: isDarkTheme ? '#FECACA' : '#B91C1C',
                              fontSize: rFont(11, screenWidth),
                              marginTop: 1,
                            }}
                            numberOfLines={1}
                          >
                            {missingSummaryNames ||
                              (language === 'bn'
                                ? 'স্ট্যাটাস দেখতে ট্যাপ করুন'
                                : 'Tap to review permissions')}
                          </Text>
                        </View>
                        <ChevronRight
                          size={rFont(18, screenWidth)}
                          color="#DC2626"
                          strokeWidth={2.3}
                        />
                      </TouchableOpacity>
                    );
                  })()}

                  {/* Alerts Card */}
                  <View
                    style={[
                      styles.alertsCard,
                      {
                        padding: rScale(13, screenWidth),
                        backgroundColor: theme.cardBg,
                        borderColor:
                          pendingRequestsCount > 0 ? '#EF4444' : theme.border,
                      },
                    ]}
                  >
                    <TouchableOpacity
                      activeOpacity={0.85}
                      onPress={() => handleOpenDeviceAlerts('all')}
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
                          gap: 9,
                        }}
                      >
                        <Bell
                          size={rFont(16, screenWidth)}
                          color={theme.primary}
                          strokeWidth={2.2}
                        />
                        <Text
                          style={[
                            styles.alertsHeading,
                            {
                              color: theme.textPrimary,
                              fontSize: rFont(14.5, screenWidth),
                            },
                          ]}
                        >
                          {t('deviceAlerts')}
                        </Text>
                      </View>

                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        {totalAlertCount > 0 && (
                          <View
                            style={{
                              backgroundColor:
                                pendingRequestsCount > 0
                                  ? '#EF4444'
                                  : theme.primary,
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                              borderRadius: 999,
                            }}
                          >
                            <Text
                              style={{
                                color: '#FFFFFF',
                                fontSize: rFont(10.5, screenWidth),
                                fontWeight: '800',
                              }}
                            >
                              {totalAlertCount}
                            </Text>
                          </View>
                        )}
                        <ChevronRight
                          size={rFont(18, screenWidth)}
                          color={theme.textSecondary}
                          strokeWidth={2.2}
                        />
                      </View>
                    </TouchableOpacity>

                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={() => handleOpenDeviceAlerts('device')}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        paddingVertical: rScale(9, screenWidth),
                        paddingHorizontal: rScale(10, screenWidth),
                        borderRadius: 11,
                        backgroundColor: theme.screenBg,
                      }}
                    >
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          flex: 1,
                          gap: 9,
                          marginRight: 8,
                        }}
                      >
                        <Zap
                          size={rFont(14, screenWidth)}
                          color="#059669"
                          strokeWidth={2.2}
                        />
                        <View style={{ flex: 1 }}>
                          <Text
                            style={{
                              color: theme.textPrimary,
                              fontSize: rFont(13, screenWidth),
                              fontWeight: '700',
                            }}
                          >
                            {t('deviceOn')}
                          </Text>
                          <Text
                            style={{
                              color: theme.textSecondary,
                              fontSize: rFont(11, screenWidth),
                            }}
                            numberOfLines={1}
                          >
                            {selectedChild.alertSummary?.lastTurnedOnText ||
                              `${selectedChild.deviceName} ${t('deviceTurnedOnSuffix')}`}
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
                            { fontSize: rFont(11, screenWidth) },
                          ]}
                        >
                          {deviceOnCount}
                        </Text>
                      </View>
                    </TouchableOpacity>

                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={() => handleOpenDeviceAlerts('permissions')}
                      style={{
                        paddingVertical: rScale(9, screenWidth),
                        paddingHorizontal: rScale(10, screenWidth),
                        borderRadius: 11,
                        backgroundColor:
                          pendingRequestsCount > 0 ? '#FEF2F2' : theme.screenBg,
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
                            gap: 9,
                            marginRight: 8,
                          }}
                        >
                          <Shield
                            size={rFont(14, screenWidth)}
                            color={
                              pendingRequestsCount > 0
                                ? '#DC2626'
                                : theme.primary
                            }
                            strokeWidth={2.2}
                          />
                          <View style={{ flex: 1 }}>
                            <Text
                              style={{
                                color: theme.textPrimary,
                                fontSize: rFont(13, screenWidth),
                                fontWeight: '700',
                              }}
                            >
                              {t('appAccessRequests')}
                            </Text>
                            <Text
                              style={{
                                color:
                                  pendingRequestsCount > 0
                                    ? '#B91C1C'
                                    : theme.textSecondary,
                                fontSize: rFont(11, screenWidth),
                              }}
                              numberOfLines={1}
                            >
                              {pendingRequestsCount > 0 && latestAccessRequest
                                ? `${t('latestPrefix')} ${latestAccessRequest.appName ||
                                latestAccessRequest.packageName
                                } • ${formatRequestTimeShort(
                                  latestAccessRequest.createdAt,
                                )}`
                                : t('noPendingRequests')}
                            </Text>
                          </View>
                        </View>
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
                              { fontSize: rFont(11, screenWidth) },
                            ]}
                          >
                            {pendingRequestsCount}
                          </Text>
                        </View>
                      </View>

                      {activeTempUnlockOverview && (
                        <TouchableOpacity
                          activeOpacity={0.75}
                          onPress={() =>
                            navigation.navigate('AppDetailUsage', {
                              device: selectedChild as any,
                              app: (activeTempUnlockOverview.matchedApp || {
                                packageName:
                                  activeTempUnlockOverview.packageName,
                                appName: activeTempUnlockOverview.appName,
                              }) as any,
                            })
                          }
                          style={{
                            marginTop: 7,
                            paddingTop: 7,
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
                              fontSize: rFont(11, screenWidth),
                              fontWeight: '700',
                            }}
                            numberOfLines={1}
                          >
                            {t('activeTempAccess')}{' '}
                            {activeTempUnlockOverview.appName}
                          </Text>
                          <Text
                            style={{
                              color: '#047857',
                              fontSize: rFont(11, screenWidth),
                              fontWeight: '800',
                            }}
                          >
                            {activeTempUnlockOverview.countdownText}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </TouchableOpacity>
                  </View>

                  {/* Screen Time & Apps */}
                  <View
                    style={[
                      styles.sectionHeader,
                      { justifyContent: 'space-between' },
                    ]}
                  >
                    <View
                      style={{ flexDirection: 'row', alignItems: 'center' }}
                    >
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
                            fontSize: rFont(14.5, screenWidth),
                          },
                        ]}
                      >
                        {t('screenTimeApps')}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 2,
                      }}
                      onPress={() =>
                        navigation.navigate('TodaysEventReport', {
                          device: selectedChild,
                        })
                      }
                    >
                      <Text
                        style={{
                          color: theme.primary,
                          fontSize: rFont(12, screenWidth),
                          fontWeight: '700',
                        }}
                      >
                        {t('todaysEvent')}
                      </Text>
                      <ChevronRight
                        size={rFont(14, screenWidth)}
                        color={theme.primary}
                        strokeWidth={2.3}
                      />
                    </TouchableOpacity>
                  </View>

                  <View
                    style={[
                      styles.menuCard,
                      {
                        backgroundColor: theme.cardBg,
                        borderColor: theme.border,
                        paddingHorizontal: rScale(13, screenWidth),
                      },
                    ]}
                  >
                    <TouchableOpacity
                      style={[
                        styles.menuRow,
                        {
                          paddingVertical: rScale(12, screenWidth),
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
                            <Lock size={18} color="#DC2626" strokeWidth={2.1} />
                          ) : (
                            <Unlock
                              size={18}
                              color={theme.primary}
                              strokeWidth={2.1}
                            />
                          )}
                        </View>
                        <View>
                          <Text
                            style={[
                              styles.menuTitle,
                              {
                                color: theme.textPrimary,
                                fontSize: rFont(14, screenWidth),
                              },
                            ]}
                          >
                            {t('instantBlock')}
                          </Text>
                          <Text
                            style={{
                              color: selectedChild.isLocked
                                ? '#DC2626'
                                : theme.textSecondary,
                              fontSize: rFont(11, screenWidth),
                            }}
                          >
                            {selectedChild.isLocked
                              ? t('deviceCurrentlyLocked')
                              : t('tapToLockImmediately')}
                          </Text>
                        </View>
                      </View>
                      <ChevronRight
                        size={rFont(18, screenWidth)}
                        color="#9CA3AF"
                        strokeWidth={2.2}
                      />
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.menuRow,
                        {
                          paddingVertical: rScale(12, screenWidth),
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
                          <Clock size={18} color="#D97706" strokeWidth={2.1} />
                        </View>
                        <Text
                          style={[
                            styles.menuTitle,
                            {
                              color: theme.textPrimary,
                              fontSize: rFont(14, screenWidth),
                            },
                          ]}
                        >
                          {t('downtimeAppLimits')}
                        </Text>
                      </View>
                      <ChevronRight
                        size={rFont(18, screenWidth)}
                        color="#9CA3AF"
                        strokeWidth={2.2}
                      />
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.menuRow,
                        {
                          paddingVertical: rScale(12, screenWidth),
                          borderBottomWidth: 1,
                          borderBottomColor: theme.border,
                        },
                      ]}
                      activeOpacity={0.75}
                      onPress={() =>
                        navigation.navigate('AppManagement', {
                          device: selectedChild,
                        })
                      }
                    >
                      <View style={styles.menuLeft}>
                        <View style={styles.menuIconBox}>
                          <Package
                            size={18}
                            color={theme.primary}
                            strokeWidth={2.1}
                          />
                        </View>
                        <Text
                          style={[
                            styles.menuTitle,
                            {
                              color: theme.textPrimary,
                              fontSize: rFont(14, screenWidth),
                            },
                          ]}
                        >
                          {t('appManagement')}
                        </Text>
                      </View>
                      <ChevronRight
                        size={rFont(18, screenWidth)}
                        color="#9CA3AF"
                        strokeWidth={2.2}
                      />
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.menuRow,
                        { paddingVertical: rScale(12, screenWidth) },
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
                          <Shield size={18} color="#059669" strokeWidth={2.1} />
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
                            {t('installUninstallProtection')}
                          </Text>
                          <Text
                            style={{
                              color: theme.textSecondary,
                              fontSize: rFont(11, screenWidth),
                            }}
                            numberOfLines={1}
                          >
                            {t('installLabel')}{' '}
                            {selectedChild.installMode === 'ALLOW_ALL'
                              ? t('allowAll')
                              : selectedChild.installMode === 'APPROVAL_REQUIRED'
                                ? 'Ask Parent'
                                : t('blockAll')}{' '}
                            - {t('uninstallLabel')}{' '}
                            {selectedChild.uninstallMode === 'ALLOW_ALL'
                              ? t('allowAll')
                              : selectedChild.uninstallMode === 'APPROVAL_REQUIRED'
                                ? 'Ask Parent'
                                : t('blockAll')}
                          </Text>
                        </View>
                      </View>
                      <ChevronRight
                        size={rFont(18, screenWidth)}
                        color="#9CA3AF"
                        strokeWidth={2.2}
                      />
                    </TouchableOpacity>
                  </View>

                  {/* Content Safety & Safe Browsing */}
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
                          fontSize: rFont(14.5, screenWidth),
                          flex: 1,
                        },
                      ]}
                    >
                      {t('safeBrowsing')}
                    </Text>
                    <View
                      style={{
                        backgroundColor: '#ECFDF5',
                        paddingHorizontal: 9,
                        paddingVertical: 3,
                        borderRadius: 999,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: rFont(10.5, screenWidth),
                          fontWeight: '700',
                          color: '#059669',
                        }}
                      >
                        {t('protectedBadge')}
                      </Text>
                    </View>
                  </View>

                  <View
                    style={[
                      styles.menuCard,
                      {
                        backgroundColor: theme.cardBg,
                        borderColor: theme.border,
                        paddingHorizontal: rScale(13, screenWidth),
                      },
                    ]}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        paddingVertical: rScale(10, screenWidth),
                        borderBottomWidth: 1,
                        borderBottomColor: theme.border,
                      }}
                    >
                      <View style={{ flex: 1, alignItems: 'center' }}>
                        <Text
                          style={{
                            fontSize: rFont(14.5, screenWidth),
                            fontWeight: '800',
                            color: '#DC2626',
                          }}
                        >
                          {selectedChild.safeBrowsingSummary
                            ?.blockedDomainsCount ?? 0}
                        </Text>
                        <Text
                          style={{
                            fontSize: rFont(10.5, screenWidth),
                            color: theme.textSecondary,
                          }}
                        >
                          {t('blockedLabel')}
                        </Text>
                      </View>
                      <View style={{ flex: 1, alignItems: 'center' }}>
                        <Text
                          style={{
                            fontSize: rFont(14.5, screenWidth),
                            fontWeight: '800',
                            color: '#059669',
                          }}
                        >
                          {selectedChild.safeBrowsingSummary
                            ?.allowedDomainsCount ?? 0}
                        </Text>
                        <Text
                          style={{
                            fontSize: rFont(10.5, screenWidth),
                            color: theme.textSecondary,
                          }}
                        >
                          {t('allowedLabel')}
                        </Text>
                      </View>
                      <View style={{ flex: 1, alignItems: 'center' }}>
                        <Text
                          style={{
                            fontSize: rFont(14.5, screenWidth),
                            fontWeight: '800',
                            color: '#D97706',
                          }}
                        >
                          {selectedChild.safeBrowsingSummary
                            ?.blockedHistoryCount ?? 0}
                        </Text>
                        <Text
                          style={{
                            fontSize: rFont(10.5, screenWidth),
                            color: theme.textSecondary,
                          }}
                        >
                          {t('hitsBlockedLabel')}
                        </Text>
                      </View>
                      <View style={{ flex: 1, alignItems: 'center' }}>
                        <Text
                          style={{
                            fontSize: rFont(14.5, screenWidth),
                            fontWeight: '800',
                            color:
                              (selectedChild.safeBrowsingSummary
                                ?.pendingRequestsCount ?? 0) > 0
                                ? '#2563EB'
                                : theme.textPrimary,
                          }}
                        >
                          {selectedChild.safeBrowsingSummary
                            ?.pendingRequestsCount ?? 0}
                        </Text>
                        <Text
                          style={{
                            fontSize: rFont(10.5, screenWidth),
                            color: theme.textSecondary,
                          }}
                        >
                          {t('requestsLabel')}
                        </Text>
                      </View>
                    </View>

                    <TouchableOpacity
                      style={[
                        styles.menuRow,
                        {
                          paddingVertical: rScale(12, screenWidth),
                          borderBottomWidth: 1,
                          borderBottomColor: theme.border,
                        },
                      ]}
                      activeOpacity={0.75}
                      onPress={() =>
                        navigation.navigate('CallsSmsMonitoring', {
                          device: selectedChild,
                        })
                      }
                    >
                      <View style={styles.menuLeft}>
                        <View style={styles.menuIconBox}>
                          <Phone size={18} color="#DC2626" strokeWidth={2.1} />
                        </View>
                        <Text
                          style={[
                            styles.menuTitle,
                            {
                              color: theme.textPrimary,
                              fontSize: rFont(14, screenWidth),
                            },
                          ]}
                        >
                          {t('callsSmsMonitoring')}
                        </Text>
                      </View>
                      <ChevronRight
                        size={rFont(18, screenWidth)}
                        color="#9CA3AF"
                        strokeWidth={2.2}
                      />
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.menuRow,
                        {
                          paddingVertical: rScale(12, screenWidth),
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
                          <Shield size={18} color="#059669" strokeWidth={2.1} />
                        </View>
                        <Text
                          style={[
                            styles.menuTitle,
                            {
                              color: theme.textPrimary,
                              fontSize: rFont(14, screenWidth),
                            },
                          ]}
                        >
                          {t('websiteRestrictions')}
                        </Text>
                      </View>
                      <ChevronRight
                        size={rFont(18, screenWidth)}
                        color="#9CA3AF"
                        strokeWidth={2.2}
                      />
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.menuRow,
                        { paddingVertical: rScale(12, screenWidth) },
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
                          <Globe size={18} color="#2563EB" strokeWidth={2.1} />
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
                            {t('browsingHistory')}
                          </Text>
                          <Text
                            style={{
                              color: theme.textSecondary,
                              fontSize: rFont(11, screenWidth),
                            }}
                            numberOfLines={1}
                          >
                            {selectedChild.safeBrowsingSummary?.lastVisitedDomain
                              ? `${t('lastPrefix')} ${selectedChild.safeBrowsingSummary
                                .lastVisitedDomain
                              } (${selectedChild.safeBrowsingSummary
                                .lastVisitedAction || 'ALLOWED'
                              })`
                              : t('noBrowsingActivityYet')}
                          </Text>
                        </View>
                      </View>
                      <ChevronRight
                        size={rFont(18, screenWidth)}
                        color="#9CA3AF"
                        strokeWidth={2.2}
                      />
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            )}
          </>
        )}
      </ScrollView>

      {/* Bottom Tab Bar */}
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
            <Smartphone
              size={rFont(19, screenWidth)}
              color={
                activeTab === 'device' ? theme.primary : theme.textSecondary
              }
              strokeWidth={activeTab === 'device' ? 2.4 : 1.9}
            />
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
              {t('tabDevice')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.tabItem}
            activeOpacity={0.8}
            onPress={() => setActiveTab('family')}
          >
            <Home
              size={rFont(19, screenWidth)}
              color={
                activeTab === 'family' ? theme.primary : theme.textSecondary
              }
              strokeWidth={activeTab === 'family' ? 2.4 : 1.9}
            />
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
              {t('tabFamily')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.tabItem}
            activeOpacity={0.8}
            onPress={() => setActiveTab('settings')}
          >
            <Settings
              size={rFont(19, screenWidth)}
              color={
                activeTab === 'settings' ? theme.primary : theme.textSecondary
              }
              strokeWidth={activeTab === 'settings' ? 2.4 : 1.9}
            />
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
              {t('tabSettings')}
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>

      {/* Per-Child Chat Modal */}
      <Modal
        visible={chatModalVisible}
        animationType="slide"
        onRequestClose={() => {
          setChatModalVisible(false);
          setActiveChatChild(null);
        }}
      >
        <SafeAreaView
          style={[styles.container, { backgroundColor: theme.screenBg }]}
        >
          <View style={{ flex: 1 }}>
            <ChatScreen
              childDeviceId={activeChatChild?.id || ''}
              role="PARENT"
              peerName={activeChatChild?.deviceName || 'Child Device'}
              authToken={parentAuthToken}
              apiBaseUrl={chatApiBaseUrl}
              socket={socket}
              onClose={() => {
                setChatModalVisible(false);
                setActiveChatChild(null);
              }}
            />
          </View>
        </SafeAreaView>
      </Modal>

      {/* PIN Lock / Unlock Modal */}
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
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
            >
              <Lock
                size={19}
                color={selectedChild?.isLocked ? '#DC2626' : theme.primary}
                strokeWidth={2.2}
              />
              <Text
                style={{
                  fontSize: rFont(17, screenWidth),
                  fontWeight: '800',
                  color: theme.textPrimary,
                }}
              >
                {selectedChild?.isLocked
                  ? 'Device Currently Locked'
                  : 'Set PIN & Lock Device'}
              </Text>
            </View>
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
              onChangeText={val =>
                setPinInput(val.replace(/[^0-9]/g, '').slice(0, 6))
              }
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
                    : 'Lock Device with PIN'}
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
                <Text
                  style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14 }}
                >
                  Unlock Device Now
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              onPress={() => setPinLockModalVisible(false)}
              style={{ paddingVertical: 10, alignItems: 'center' }}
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

      {/* Live Screen ON/OFF Banner */}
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
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {liveScreenBanner.state === 'ON' ? (
              <Sun size={16} color="#FDE047" strokeWidth={2.2} />
            ) : (
              <Moon size={16} color="#93C5FD" strokeWidth={2.2} />
            )}
            <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 13 }}>
              {liveScreenBanner.deviceName} screen turned{' '}
              {liveScreenBanner.state}
            </Text>
          </View>
          <TouchableOpacity onPress={() => setLiveScreenBanner(null)}>
            <X size={16} color="#D1D5DB" strokeWidth={2.2} />
          </TouchableOpacity>
        </View>
      )}

      {/* Gallery Modal */}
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
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 12,
              }}
            >
              <Text
                style={{ fontSize: 20, fontWeight: '700', color: '#1F2937' }}
              >
                Child Gallery ({galleryPhotos.length})
              </Text>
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
                  style={{ fontSize: 13, fontWeight: '700', color: '#1F2937' }}
                >
                  {t('closeLabel')}
                </Text>
              </TouchableOpacity>
            </View>

            {!selectedGalleryPhoto && (
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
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
                      ? 'Child Delete Protection: ON'
                      : 'Child Delete Protection: OFF'}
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

            {selectedGalleryPhoto ? (
              <View style={{ paddingVertical: 4 }}>
                <View
                  style={{
                    position: 'relative',
                    width: '100%',
                    height: 360,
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
                            ? `${normalizedServerUrl}${selectedGalleryPhoto.fileUrl}`
                            : `data:image/jpeg;base64,${selectedGalleryPhoto.thumbnailBase64}`,
                    }}
                    style={{ width: '100%', height: '100%' }}
                    resizeMode="contain"
                  />

                  {selectedGalleryPhoto.mediaType === 'VIDEO' && (
                    <TouchableOpacity
                      activeOpacity={0.85}
                      onPress={() => {
                        const streamUrl = selectedGalleryPhoto.fileUrl
                          ? `${normalizedServerUrl}${selectedGalleryPhoto.fileUrl}`
                          : selectedChild
                            ? `${chatApiBaseUrl}/device/${selectedChild.id}/gallery/${encodeURIComponent(
                              selectedGalleryPhoto.id,
                            )}/file`
                            : null;
                        if (streamUrl) {
                          Linking.openURL(streamUrl).catch(() =>
                            Alert.alert(
                              'Video Player',
                              'Video stream is being prepared. Please try again shortly.',
                            ),
                          );
                        }
                      }}
                      style={{
                        position: 'absolute',
                        bottom: 16,
                        alignSelf: 'center',
                        backgroundColor: '#3B66F5',
                        paddingHorizontal: 20,
                        paddingVertical: 11,
                        borderRadius: 24,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <Play size={16} color="#FFFFFF" strokeWidth={2.4} />
                      <Text
                        style={{
                          color: '#FFFFFF',
                          fontSize: 14,
                          fontWeight: '700',
                        }}
                      >
                        Play Full-Res Video
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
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
                        {deletingGalleryPhotos ? 'Deleting...' : 'Delete Media'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ) : (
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
                    {loadingGallery
                      ? 'Loading gallery...'
                      : 'No gallery media found for this filter.'}
                  </Text>
                }
                renderItem={({ item }) => {
                  const isSelected = selectedGalleryIds.includes(item.id);
                  const isVideo = item.mediaType === 'VIDEO';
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
                          <Play size={10} color="#FFFFFF" strokeWidth={2.5} />
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                }}
              />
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
  container: { flex: 1 },
  flexShrinkWrap: { flex: 1, flexShrink: 1 },
  topHeaderSector: {
    width: '100%',
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
  },
  headerInner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerBrandWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flex: 1,
    marginRight: 4,
  },
  brandIconCircle: {
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  childTitle: { color: '#FFFFFF', fontWeight: '800', flexShrink: 1 },
  liveStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    gap: 5,
  },
  headerAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 10,
  },
  headerAddBtnText: {
    fontWeight: '800',
  },
  headerRightIcons: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  headerIconBtn: {
    minWidth: 32,
    height: 32,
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
  activeDevicePanel: {
    borderTopRightRadius: 16,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
    borderWidth: 2,
  },
  scrollView: { flex: 1 },
  scrollContent: { flexGrow: 1 },
  childSummaryCard: { borderRadius: 14, marginBottom: 12, borderWidth: 1 },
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
  alertsCard: { borderRadius: 14, gap: 8, borderWidth: 1 },
  alertsHeading: { fontWeight: '700' },
  redCountCircle: {
    backgroundColor: '#EF4444',
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  redCountCircleText: { color: '#FFFFFF', fontWeight: '700' },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
    marginBottom: 8,
  },
  themeBar: { width: 4, height: 15, borderRadius: 2, marginRight: 8 },
  sectionHeading: { fontWeight: '700' },
  menuCard: { borderRadius: 14, borderWidth: 1 },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  menuLeft: { flexDirection: 'row', alignItems: 'center', gap: 11, flex: 1 },
  menuIconBox: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuTitle: { fontWeight: '600', flexShrink: 1 },
  themeGridCard: { borderRadius: 14, gap: 8, borderWidth: 1 },
  familyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    gap: 8,
  },
  familySectionTitle: { fontWeight: '700', flexShrink: 1 },
  addChildPillBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
  },
  addChildPillText: { color: '#FFFFFF', fontWeight: '700' },
  childListCard: { borderRadius: 14, marginBottom: 10, borderWidth: 1 },
  childListTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  childListName: { fontWeight: '700' },
  childListModel: { marginTop: 2 },
  badgeState: {
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  badgeStateOnline: { backgroundColor: '#DCFCE7', color: '#16A34A' },
  badgeStateOffline: { backgroundColor: '#F3F4F6', color: '#6B7280' },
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
  selectChildBtnText: { fontWeight: '600' },
  unbindBtn: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    minWidth: 68,
    alignItems: 'center',
  },
  unbindBtnText: { color: '#DC2626', fontWeight: '700' },
  disabledBtn: { opacity: 0.6 },
  emptyCard: { borderRadius: 14, alignItems: 'center', borderWidth: 1 },
  emptyTitle: { fontWeight: '700' },
  emptySub: { textAlign: 'center', marginTop: 6 },
  primaryAddBtn: {
    marginTop: 14,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 20,
  },
  primaryAddBtnText: { color: '#FFFFFF', fontWeight: '700' },
  bottomSafe: { borderTopWidth: 1 },
  bottomTabBar: { flexDirection: 'row', justifyContent: 'space-around' },
  tabItem: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    flex: 1,
  },
  tabLabel: { marginTop: 3 },
});

export default HomeScreen;