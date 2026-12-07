import React, { useState, useMemo, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  Image,
  TextInput,
  TouchableOpacity,
  FlatList,
  RefreshControl,
  ActivityIndicator,
  Alert,
  StyleSheet,
  StatusBar,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Keychain from 'react-native-keychain';
import {
  ArrowLeft,
  Shield,
  AlertTriangle,
  Search,
  X,
  ChevronRight,
  Download,
  Trash2,
  Lock,
  Unlock,
} from 'lucide-react-native';
import apiClient from '../api/client';
import { socket } from '../services/socketService';
import { RootStackParamList } from '../navigation/AppNavigator';
import {
  ChildDevice,
  AppItem,
  PermissionRequestItem,
  AppManagementMode,
} from './HomeScreen';
import { useTheme } from '../theme/theme';
import { useLanguage } from '../i18n/LanguageContext';

type Props = NativeStackScreenProps<RootStackParamList, 'ChildDeviceDetails'>;
type ActiveTab = 'INSTALLED' | 'UNINSTALLED' | 'UNINSTALL_REQUESTS';
type AppFilter = 'USER_ONLY' | 'ALL' | 'SYSTEM_ONLY';

const BASE_WIDTH = 390;

const rScale = (size: number, screenWidth: number, factor = 0.25): number => {
  const scaled = (screenWidth / BASE_WIDTH) * size;
  return Math.round(size + (scaled - size) * factor);
};

const rFont = (size: number, screenWidth: number): number => {
  const scaledSize = rScale(size, screenWidth, 0.25);
  return Math.round(PixelRatio.roundToNearestPixel(scaledSize));
};

const ChildDeviceDetailsScreen: React.FC<Props> = ({ route, navigation }) => {
  const { width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { theme, themeMode } = useTheme();
  const { t } = useLanguage();

  const isSmallScreen = screenWidth < 360;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 640 : undefined;
  const hPad = rScale(isSmallScreen ? 12 : 16, screenWidth);
  const topInsetPad = Math.max(insets.top, StatusBar.currentHeight || 0);

  const colors = {
    bg: theme.bg,
    cardBg: theme.surface,
    surfaceMuted: theme.surfaceMuted,
    textPrimary: theme.textPrimary,
    textSecondary: theme.textSecondary,
    placeholder: theme.placeholder,
    border: theme.border,
    primary: theme.primary,
    primarySoft: theme.primarySoft,
    onPrimary: theme.onPrimary,
    secondary: theme.secondary,
    secondarySoft: theme.secondarySoft,
    onSecondary: theme.onSecondary,
    success: theme.success,
    successSoft: theme.successSoft,
    warning: theme.warning,
    warningSoft: theme.warningSoft,
    danger: theme.danger,
    dangerSoft: theme.dangerSoft,
  };

  const [device, setDevice] = useState<ChildDevice>(route.params.device);
  const [activeTab, setActiveTab] = useState<ActiveTab>(
    route.params?.initialTab || 'INSTALLED',
  );
  const [appFilter, setAppFilter] = useState<AppFilter>('USER_ONLY');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const [installMode, setInstallMode] = useState<AppManagementMode>(
    route.params.device?.installMode === 'ALLOW_ALL' ||
      route.params.device?.installMode === 'APPROVAL_REQUIRED'
      ? route.params.device.installMode
      : 'BLOCK_ALL',
  );
  const [uninstallMode, setUninstallMode] = useState<AppManagementMode>(
    route.params.device?.uninstallMode === 'ALLOW_ALL' ||
      route.params.device?.uninstallMode === 'APPROVAL_REQUIRED'
      ? route.params.device.uninstallMode
      : 'BLOCK_ALL',
  );

  const [uninstallRequests, setUninstallRequests] = useState<
    PermissionRequestItem[]
  >(() =>
    (route.params.device?.permissionRequests || []).filter(
      r => r.type === 'APP_UNINSTALL',
    ),
  );

  const iconByPackage = useMemo(() => {
    const map: Record<string, string> = {};
    const allApps = [
      ...(device.installedApps || []),
      ...(device.uninstalledApps || []),
    ];
    for (const app of allApps) {
      if (app.packageName && app.appIconUrl) {
        map[app.packageName] = app.appIconUrl;
      }
    }
    return map;
  }, [device.installedApps, device.uninstalledApps]);

  const handleOpenAppUsage = (
    packageName?: string | null,
    appName?: string | null,
    appIconUrl?: string | null,
    isSystemApp?: boolean,
  ) => {
    if (!packageName) return;
    const matched = (device.installedApps || []).find(
      a => a.packageName === packageName,
    );
    const appPayload: any = matched || {
      packageName,
      appName: appName || packageName,
      appIconUrl: appIconUrl || null,
      isSystemApp: Boolean(isSystemApp),
    };
    const isAlwaysAllowed = Array.isArray(device.alwaysAllowedPackages)
      ? device.alwaysAllowedPackages.includes(packageName)
      : false;
    const isBlocked = Array.isArray(device.blockedPackages)
      ? device.blockedPackages.includes(packageName)
      : false;
    const activeLimitRule = Array.isArray((device as any).appLimitRules)
      ? (device as any).appLimitRules.find(
        (r: any) =>
          r.isActive !== false &&
          Array.isArray(r.targetPackages) &&
          r.targetPackages.includes(packageName),
      )
      : undefined;

    navigation.navigate('AppDetailUsage', {
      device: device as any,
      app: appPayload,
      isAlwaysAllowed,
      isBlocked,
      activeLimitRule,
    });
  };

  const renderAppIcon = (
    iconUrl: string | null | undefined,
    fallbackLetter: string,
    isUninstalled = false,
  ) => {
    const avatarDim = rScale(40, screenWidth);
    if (iconUrl) {
      const uri = iconUrl.startsWith('http')
        ? iconUrl
        : `data:image/png;base64,${iconUrl}`;
      return (
        <View
          style={[
            styles.appAvatar,
            {
              width: avatarDim,
              height: avatarDim,
              borderRadius: rScale(10, screenWidth),
              backgroundColor: isUninstalled
                ? colors.dangerSoft
                : colors.primarySoft,
            },
            { overflow: 'hidden' },
          ]}
        >
          <Image
            source={{ uri }}
            style={styles.appAvatarImage}
            resizeMode="cover"
          />
        </View>
      );
    }
    return (
      <View
        style={[
          styles.appAvatar,
          {
            width: avatarDim,
            height: avatarDim,
            borderRadius: rScale(10, screenWidth),
            backgroundColor: isUninstalled
              ? colors.dangerSoft
              : colors.primarySoft,
          },
        ]}
      >
        <Text
          style={[
            styles.appAvatarText,
            {
              fontSize: rFont(16, screenWidth),
              color: isUninstalled ? colors.danger : colors.primary,
            },
          ]}
        >
          {fallbackLetter}
        </Text>
      </View>
    );
  };

  const [respondingReqId, setRespondingReqId] = useState<string | null>(null);
  const [nowEpochMs, setNowEpochMs] = useState<number>(Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNowEpochMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const fetchDeviceAndRequests = useCallback(
    async (isPull = false) => {
      try {
        if (isPull) setRefreshing(true);
        const credentials = await Keychain.getGenericPassword();
        const token =
          credentials && typeof credentials !== 'boolean'
            ? credentials.password
            : '';
        const headers = token ? { Authorization: `Bearer ${token}` } : undefined;

        const [dashRes, reqRes] = await Promise.all([
          apiClient.get('/parent/dashboard', { headers }),
          apiClient
            .get(`/device/permission-requests/${device.id}`, {
              headers,
            })
            .catch(() => null),
        ]);

        const allDevices: ChildDevice[] = dashRes.data?.data?.devices || [];
        const updated = allDevices.find(d => d.id === device.id);
        if (updated) {
          setDevice(updated);
          if (updated.installMode) setInstallMode(updated.installMode);
          if (updated.uninstallMode) setUninstallMode(updated.uninstallMode);
        }

        if (reqRes?.data?.requests && Array.isArray(reqRes.data.requests)) {
          setUninstallRequests(
            reqRes.data.requests.filter(
              (r: PermissionRequestItem) =>
                r.type === 'APP_UNINSTALL' || r.type === 'APP_INSTALL',
            ),
          );
        } else if (updated?.permissionRequests) {
          setUninstallRequests(
            updated.permissionRequests.filter(
              r => r.type === 'APP_UNINSTALL' || r.type === 'APP_INSTALL',
            ),
          );
        }
      } catch (error) {
        console.log('Failed to refresh device details:', error);
      } finally {
        setRefreshing(false);
      }
    },
    [device.id],
  );

  useEffect(() => {
    fetchDeviceAndRequests(false);
  }, [fetchDeviceAndRequests]);

  useEffect(() => {
    const handleAppsUpdated = (payload: {
      deviceId: string;
      installMode?: AppManagementMode;
      uninstallMode?: AppManagementMode;
      isDeviceOwner?: boolean;
      appSummary: { total: number; installed: number; uninstalled: number };
      installedApps: AppItem[];
      uninstalledApps: AppItem[];
      uninstallUnlocks?: Record<string, number>;
    }) => {
      if (payload.deviceId === device.id) {
        setDevice(prev => ({
          ...prev,
          installMode: payload.installMode ?? prev.installMode,
          uninstallMode: payload.uninstallMode ?? prev.uninstallMode,
          isDeviceOwner: payload.isDeviceOwner ?? prev.isDeviceOwner,
          appSummary: payload.appSummary,
          installedApps: payload.installedApps,
          uninstalledApps: payload.uninstalledApps,
          uninstallUnlocks: payload.uninstallUnlocks ?? prev.uninstallUnlocks,
        }));
        if (payload.installMode) setInstallMode(payload.installMode);
        if (payload.uninstallMode) setUninstallMode(payload.uninstallMode);
      }
    };

    const handleDeviceStatus = (payload: {
      deviceId: string;
      isActive: boolean;
    }) => {
      if (payload.deviceId === device.id) {
        setDevice(prev => ({
          ...prev,
          isActive: payload.isActive,
        }));
      }
    };

    const handleIncomingRequest = (payload: {
      request?: PermissionRequestItem;
      device?: { id?: string };
    }) => {
      const req = payload?.request;
      if (
        !req ||
        req.childDeviceId !== device.id ||
        (req.type !== 'APP_UNINSTALL' && req.type !== 'APP_INSTALL')
      )
        return;
      setUninstallRequests(prev => {
        const exists = prev.some(r => r.id === req.id);
        return exists
          ? prev.map(r => (r.id === req.id ? req : r))
          : [req, ...prev];
      });
    };

    const handleRequestUpdated = (payload: {
      request?: PermissionRequestItem;
      deviceId?: string;
    }) => {
      const req = payload?.request;
      if (
        !req ||
        req.childDeviceId !== device.id ||
        (req.type !== 'APP_UNINSTALL' && req.type !== 'APP_INSTALL')
      )
        return;
      setUninstallRequests(prev => {
        const exists = prev.some(r => r.id === req.id);
        return exists
          ? prev.map(r => (r.id === req.id ? req : r))
          : [req, ...prev];
      });
    };

    const handleUninstallCompleted = (payload: {
      deviceId?: string;
      packageName?: string;
      request?: PermissionRequestItem;
    }) => {
      if (payload?.deviceId !== device.id) return;
      if (payload.request) {
        handleRequestUpdated({
          request: payload.request,
          deviceId: payload.deviceId,
        });
      }
      fetchDeviceAndRequests(false);
    };

    socket.on('parent:apps_updated', handleAppsUpdated);
    socket.on('APP_MANAGEMENT_POLICY_UPDATED', handleAppsUpdated);
    socket.on('device:status', handleDeviceStatus);
    socket.on('parent:permission_request', handleIncomingRequest);
    socket.on('APP_UNINSTALL_REQUESTED', handleIncomingRequest);
    socket.on('parent:permission_request_updated', handleRequestUpdated);
    socket.on('APP_UNINSTALL_COMPLETED', handleUninstallCompleted);

    return () => {
      socket.off('parent:apps_updated', handleAppsUpdated);
      socket.off('APP_MANAGEMENT_POLICY_UPDATED', handleAppsUpdated);
      socket.off('device:status', handleDeviceStatus);
      socket.off('parent:permission_request', handleIncomingRequest);
      socket.off('APP_UNINSTALL_REQUESTED', handleIncomingRequest);
      socket.off('parent:permission_request_updated', handleRequestUpdated);
      socket.off('APP_UNINSTALL_COMPLETED', handleUninstallCompleted);
    };
  }, [device.id, fetchDeviceAndRequests]);

  const handleRespondToUninstallRequest = async (
    requestId: string,
    status: 'APPROVED' | 'REJECTED',
    reqType: 'APP_INSTALL' | 'APP_UNINSTALL' = 'APP_UNINSTALL',
  ) => {
    try {
      setRespondingReqId(requestId);
      const durationMinutes = 15;
      const res = await apiClient.post(
        `/device/permission-request/${requestId}/respond`,
        {
          status,
          approvalType: 'TEMPORARY',
          durationMinutes,
        },
      );
      if (res.data?.success && res.data?.request) {
        const updatedReq: PermissionRequestItem = res.data.request;
        setUninstallRequests(prev =>
          prev.map(r => (r.id === updatedReq.id ? updatedReq : r)),
        );
        const actionLabel =
          reqType === 'APP_INSTALL'
            ? t('installActionLabel') || 'Install'
            : t('uninstallActionLabel') || 'Uninstall';
        Alert.alert(
          status === 'APPROVED'
            ? `${actionLabel} ${t('approvedWindowSuffix') || `Approved (${durationMinutes}m Window)`
            }`
            : `${actionLabel} ${t('requestRejectedSuffix') || 'Request Rejected'
            }`,
          res.data?.message ||
          (status === 'APPROVED'
            ? `${t('tempWindowGrantedPrefix') || 'Temporary'
            } ${durationMinutes}-minute ${actionLabel.toLowerCase()} ${t('windowGrantedSuffix') || 'window granted.'
            }`
            : `${actionLabel} ${t('protectionEnforcedSuffix') ||
            'protection remains enforced.'
            }`),
        );
        fetchDeviceAndRequests(false);
      }
    } catch (err: any) {
      Alert.alert(
        t('actionFailedTitle') || 'Action Failed',
        err?.response?.data?.message ||
        t('couldNotProcessRequestMsg') ||
        'Could not process request.',
      );
    } finally {
      setRespondingReqId(null);
    }
  };

  const installedList = device.installedApps || [];
  const uninstalledList = device.uninstalledApps || [];
  const pendingUninstallCount = useMemo(
    () => uninstallRequests.filter(r => r.status === 'PENDING').length,
    [uninstallRequests],
  );

  const filteredApps: AppItem[] = useMemo(() => {
    const sourceList =
      activeTab === 'INSTALLED' ? installedList : uninstalledList;

    return sourceList.filter(app => {
      if (activeTab === 'INSTALLED') {
        if (appFilter === 'USER_ONLY' && app.isSystemApp) return false;
        if (appFilter === 'SYSTEM_ONLY' && !app.isSystemApp) return false;
      }

      if (searchQuery.trim().length > 0) {
        const q = searchQuery.toLowerCase();
        const matchName = app.appName.toLowerCase().includes(q);
        const matchPkg = app.packageName.toLowerCase().includes(q);
        return matchName || matchPkg;
      }

      return true;
    });
  }, [activeTab, appFilter, searchQuery, installedList, uninstalledList]);

  const formatDate = (isoString?: string | null): string => {
    if (!isoString) return '';
    const date = new Date(isoString);
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.bg }]}
      edges={['left', 'right', 'bottom']}
    >
      <StatusBar
        barStyle={themeMode === 'dark' ? 'light-content' : 'dark-content'}
      />

      {/* Top Block Header */}
      <View
        style={[
          styles.topHeader,
          {
            backgroundColor: colors.primary,
            paddingTop: topInsetPad + rScale(10, screenWidth),
            paddingBottom: rScale(14, screenWidth),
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
            onPress={() => navigation.goBack()}
            style={styles.backButton}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <ArrowLeft
              size={rFont(22, screenWidth)}
              color={colors.onPrimary}
              strokeWidth={2.2}
            />
          </TouchableOpacity>

          <View style={styles.headerCenter}>
            <Text
              style={[
                styles.headerTitle,
                {
                  color: colors.onPrimary,
                  fontSize: rFont(17.5, screenWidth),
                },
              ]}
              numberOfLines={1}
            >
              {device.deviceName ||
                t('childDeviceDetailsTitle') ||
                'Device Details'}
            </Text>
            <Text
              style={[
                styles.headerSubtitle,
                {
                  color: colors.onPrimary,
                  fontSize: rFont(12, screenWidth),
                },
              ]}
              numberOfLines={1}
            >
              {device.deviceModel || t('androidDevice') || 'Android Device'} •{' '}
              {device.isActive
                ? t('online') || 'Online'
                : t('offline') || 'Offline'}
            </Text>
          </View>

          <View
            style={[
              styles.ownerBadge,
              {
                backgroundColor: device.isDeviceOwner
                  ? colors.successSoft
                  : colors.warningSoft,
              },
            ]}
          >
            {device.isDeviceOwner ? (
              <Shield
                size={rFont(12, screenWidth)}
                color={colors.success}
                strokeWidth={2.3}
              />
            ) : (
              <AlertTriangle
                size={rFont(12, screenWidth)}
                color={colors.warning}
                strokeWidth={2.3}
              />
            )}
            <Text
              style={[
                styles.ownerBadgeText,
                {
                  fontSize: rFont(10.5, screenWidth),
                  color: device.isDeviceOwner
                    ? colors.success
                    : colors.warning,
                },
              ]}
            >
              {device.isDeviceOwner
                ? t('ownerBadge') || 'Owner'
                : t('adminBadge') || 'Admin'}
            </Text>
          </View>
        </View>
      </View>

      {/* Main Content Container */}
      <View
        style={[
          styles.bodyWrapper,
          {
            paddingHorizontal: hPad,
            paddingTop: rScale(12, screenWidth),
            maxWidth: contentMaxWidth,
            width: '100%',
            alignSelf: 'center',
          },
        ]}
      >
        {/* GLOBAL APP INSTALLATION & UNINSTALLATION PROTECTION BANNER */}
        <TouchableOpacity
          style={[
            styles.protectionCard,
            {
              backgroundColor: colors.cardBg,
              borderColor: colors.border,
              padding: rScale(13, screenWidth),
              marginBottom: rScale(12, screenWidth),
            },
          ]}
          activeOpacity={0.85}
          onPress={() =>
            navigation.navigate('AppInstallProtection', { device })
          }
        >
          <View style={styles.protectionHeaderRow}>
            <View style={styles.protectionTitleLeft}>
              <Shield
                size={rFont(16, screenWidth)}
                color={colors.primary}
                strokeWidth={2.2}
              />
              <Text
                style={[
                  styles.protectionTitle,
                  {
                    color: colors.textPrimary,
                    fontSize: rFont(13.8, screenWidth),
                  },
                ]}
                numberOfLines={1}
              >
                {t('globalInstallUninstallProtection') ||
                  'Global App Install & Uninstall Protection'}
              </Text>
            </View>

            <View style={styles.protectionManageRow}>
              <Text
                style={[
                  styles.protectionManageLink,
                  {
                    color: colors.primary,
                    fontSize: rFont(12.5, screenWidth),
                  },
                ]}
              >
                {t('manageLabel') || 'Manage'}
              </Text>
              <ChevronRight
                size={rFont(15, screenWidth)}
                color={colors.primary}
                strokeWidth={2.2}
              />
            </View>
          </View>

          <View style={styles.protectionStatusRow}>
            <View
              style={[
                styles.protectionStatusChip,
                {
                  backgroundColor: colors.surfaceMuted,
                  borderColor: colors.border,
                },
              ]}
            >
              <View style={styles.chipLabelRow}>
                <Download
                  size={rFont(13, screenWidth)}
                  color={colors.textSecondary}
                  strokeWidth={2.2}
                />
                <Text
                  style={[
                    styles.protectionStatusLabel,
                    {
                      color: colors.textSecondary,
                      fontSize: rFont(11.5, screenWidth),
                    },
                  ]}
                >
                  {t('installLabel') || 'Install:'}
                </Text>
              </View>
              <Text
                style={[
                  styles.protectionStatusValue,
                  {
                    fontSize: rFont(11.5, screenWidth),
                    color:
                      installMode === 'ALLOW_ALL'
                        ? colors.success
                        : installMode === 'APPROVAL_REQUIRED'
                          ? colors.warning
                          : colors.danger,
                  },
                ]}
              >
                {installMode === 'ALLOW_ALL'
                  ? t('allowAll') || 'Allow All'
                  : installMode === 'APPROVAL_REQUIRED'
                    ? 'Ask Parent'
                    : t('blockAll') || 'Block All'}
              </Text>
            </View>

            <View
              style={[
                styles.protectionStatusChip,
                {
                  backgroundColor: colors.surfaceMuted,
                  borderColor: colors.border,
                },
              ]}
            >
              <View style={styles.chipLabelRow}>
                <Trash2
                  size={rFont(13, screenWidth)}
                  color={colors.textSecondary}
                  strokeWidth={2.2}
                />
                <Text
                  style={[
                    styles.protectionStatusLabel,
                    {
                      color: colors.textSecondary,
                      fontSize: rFont(11.5, screenWidth),
                    },
                  ]}
                >
                  {t('uninstallLabel') || 'Uninstall:'}
                </Text>
              </View>
              <Text
                style={[
                  styles.protectionStatusValue,
                  {
                    fontSize: rFont(11.5, screenWidth),
                    color:
                      uninstallMode === 'ALLOW_ALL'
                        ? colors.success
                        : uninstallMode === 'APPROVAL_REQUIRED'
                          ? colors.warning
                          : colors.danger,
                  },
                ]}
              >
                {uninstallMode === 'ALLOW_ALL'
                  ? t('allowAll') || 'Allow All'
                  : uninstallMode === 'APPROVAL_REQUIRED'
                    ? 'Ask Parent'
                    : t('blockAll') || 'Block All'}
              </Text>
            </View>
          </View>

          <Text
            style={[
              styles.modeHintText,
              {
                color: colors.textSecondary,
                fontSize: rFont(11, screenWidth),
              },
            ]}
          >
            {t('protectionBannerHint') ||
              'Tap to configure app install & uninstall protection modes (Strict Lock, Allow All, or Ask Parent).'}
          </Text>
        </TouchableOpacity>

        {/* Primary Segmented Tabs: Installed | Uninstalled | Uninstall Requests */}
        <View
          style={[
            styles.tabContainer,
            {
              backgroundColor: colors.surfaceMuted,
              borderColor: colors.border,
              marginBottom: rScale(12, screenWidth),
            },
          ]}
        >
          <TouchableOpacity
            style={[
              styles.tabButton,
              activeTab === 'INSTALLED' && {
                backgroundColor: colors.cardBg,
              },
            ]}
            onPress={() => setActiveTab('INSTALLED')}
          >
            <Text
              style={[
                styles.tabText,
                {
                  fontSize: rFont(12, screenWidth),
                  color:
                    activeTab === 'INSTALLED'
                      ? colors.primary
                      : colors.textSecondary,
                },
              ]}
              numberOfLines={1}
            >
              {t('installedTabLabel') || 'Installed'} ({installedList.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.tabButton,
              activeTab === 'UNINSTALLED' && {
                backgroundColor: colors.cardBg,
              },
            ]}
            onPress={() => setActiveTab('UNINSTALLED')}
          >
            <Text
              style={[
                styles.tabText,
                {
                  fontSize: rFont(12, screenWidth),
                  color:
                    activeTab === 'UNINSTALLED'
                      ? colors.danger
                      : colors.textSecondary,
                },
              ]}
              numberOfLines={1}
            >
              {t('removedTabLabel') || 'Removed'} ({uninstalledList.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.tabButton,
              activeTab === 'UNINSTALL_REQUESTS' && {
                backgroundColor: colors.cardBg,
              },
            ]}
            onPress={() => setActiveTab('UNINSTALL_REQUESTS')}
          >
            <Text
              style={[
                styles.tabText,
                {
                  fontSize: rFont(12, screenWidth),
                  color:
                    activeTab === 'UNINSTALL_REQUESTS'
                      ? colors.primary
                      : colors.textSecondary,
                },
              ]}
              numberOfLines={1}
            >
              {t('requestsTabLabel') || 'Requests'} (
              {pendingUninstallCount || uninstallRequests.length})
            </Text>
          </TouchableOpacity>
        </View>

        {activeTab === 'UNINSTALL_REQUESTS' ? (
          /* DEDICATED UNINSTALL REQUESTS LIST */
          <FlatList
            data={uninstallRequests}
            keyExtractor={item => item.id}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => fetchDeviceAndRequests(true)}
                colors={[colors.primary]}
                tintColor={colors.primary}
              />
            }
            ListEmptyComponent={
              <View
                style={[
                  styles.emptyCard,
                  {
                    backgroundColor: colors.cardBg,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.emptyTitle,
                    {
                      color: colors.textPrimary,
                      fontSize: rFont(15, screenWidth),
                    },
                  ]}
                >
                  {t('noInstallUninstallRequestsYet') ||
                    'No Install / Uninstall Requests Yet'}
                </Text>
                <Text
                  style={[
                    styles.emptySubtitle,
                    {
                      color: colors.textSecondary,
                      fontSize: rFont(12.5, screenWidth),
                    },
                  ]}
                >
                  {t('noRequestsEmptyHintPrefix') ||
                    'When the child requests permission to install or uninstall an app on'}{' '}
                  {device.deviceName}
                  {t('noRequestsEmptyHintSuffix') ||
                    ', it will appear here for your approval.'}
                </Text>
              </View>
            }
            renderItem={({ item }) => {
              const isPending = item.status === 'PENDING';
              const isApproved = item.status === 'APPROVED';
              const isBusy = respondingReqId === item.id;
              const isInstallReq = item.type === 'APP_INSTALL';
              const rawTitle =
                item.appName ||
                item.packageName ||
                (isInstallReq
                  ? t('appInstallationFallback') || 'App Installation'
                  : t('protectedAppFallback') || 'Protected App');
              const appTitle = isInstallReq
                ? `${t('installPrefix') || 'Install'} • ${rawTitle}`
                : `${t('uninstallPrefix') || 'Uninstall'} • ${rawTitle}`;

              const expiresMs = item.expiresAt
                ? new Date(item.expiresAt).getTime()
                : 0;
              const remSecs =
                isApproved && expiresMs > nowEpochMs
                  ? Math.max(0, Math.floor((expiresMs - nowEpochMs) / 1000))
                  : 0;
              const remM = Math.floor(remSecs / 60);
              const remS = remSecs % 60;
              const effectiveStatus =
                isApproved && expiresMs > 0 && expiresMs <= nowEpochMs
                  ? 'EXPIRED'
                  : item.status;

              const iconUrl =
                item.appIconUrl ||
                (item.packageName ? iconByPackage[item.packageName] : null);

              const badgeStyle =
                effectiveStatus === 'PENDING'
                  ? { bg: colors.warningSoft, fg: colors.warning }
                  : effectiveStatus === 'APPROVED'
                    ? { bg: colors.successSoft, fg: colors.success }
                    : effectiveStatus === 'COMPLETED'
                      ? { bg: colors.primarySoft, fg: colors.primary }
                      : { bg: colors.dangerSoft, fg: colors.danger };

              return (
                <View
                  style={[
                    styles.requestCard,
                    {
                      backgroundColor: colors.cardBg,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <TouchableOpacity
                    activeOpacity={0.75}
                    disabled={!item.packageName}
                    onPress={() =>
                      handleOpenAppUsage(item.packageName, appTitle, iconUrl)
                    }
                    style={styles.requestTopRow}
                  >
                    {renderAppIcon(
                      iconUrl,
                      appTitle.charAt(0).toUpperCase(),
                    )}

                    <View style={styles.appDetails}>
                      <Text
                        style={[
                          styles.appName,
                          {
                            color: colors.textPrimary,
                            fontSize: rFont(14.5, screenWidth),
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {appTitle}
                      </Text>
                      <Text
                        style={[
                          styles.packageText,
                          {
                            color: colors.textSecondary,
                            fontSize: rFont(11.8, screenWidth),
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {item.packageName}
                      </Text>
                      <Text
                        style={[
                          styles.reqMetaText,
                          {
                            color: colors.placeholder,
                            fontSize: rFont(11, screenWidth),
                          },
                        ]}
                      >
                        {device.deviceName} •{' '}
                        {t('requestedPrefix') || 'Requested'}{' '}
                        {formatDate(item.createdAt)}
                      </Text>
                    </View>

                    <View
                      style={[
                        styles.statusBadge,
                        { backgroundColor: badgeStyle.bg },
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusBadgeText,
                          {
                            color: badgeStyle.fg,
                            fontSize: rFont(10.5, screenWidth),
                          },
                        ]}
                      >
                        {effectiveStatus === 'APPROVED' && remSecs > 0
                          ? `APPROVED • ${String(remM).padStart(
                            2,
                            '0',
                          )}:${String(remS).padStart(2, '0')}`
                          : effectiveStatus}
                      </Text>
                    </View>
                  </TouchableOpacity>

                  {isPending && (
                    <View
                      style={[
                        styles.reqActionsRow,
                        { borderTopColor: colors.border },
                      ]}
                    >
                      <TouchableOpacity
                        disabled={isBusy}
                        onPress={() =>
                          handleRespondToUninstallRequest(
                            item.id,
                            'REJECTED',
                            isInstallReq ? 'APP_INSTALL' : 'APP_UNINSTALL',
                          )
                        }
                        style={[
                          styles.rejectBtn,
                          { backgroundColor: colors.dangerSoft },
                        ]}
                      >
                        <Text
                          style={[
                            styles.rejectBtnText,
                            {
                              color: colors.danger,
                              fontSize: rFont(11.5, screenWidth),
                            },
                          ]}
                        >
                          {t('rejectButton') || 'REJECT'}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        disabled={isBusy}
                        onPress={() =>
                          handleRespondToUninstallRequest(
                            item.id,
                            'APPROVED',
                            isInstallReq ? 'APP_INSTALL' : 'APP_UNINSTALL',
                          )
                        }
                        style={[
                          styles.approveBtn,
                          { backgroundColor: colors.success },
                        ]}
                      >
                        {isBusy ? (
                          <ActivityIndicator
                            size="small"
                            color={colors.onPrimary}
                          />
                        ) : (
                          <Text
                            style={[
                              styles.approveBtnText,
                              {
                                color: colors.onPrimary,
                                fontSize: rFont(11.5, screenWidth),
                              },
                            ]}
                          >
                            {isInstallReq
                              ? t('approve15mWindow') || 'APPROVE (15m Window)'
                              : t('approve10mWindow') || 'APPROVE (10m Window)'}
                          </Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              );
            }}
          />
        ) : (
          <>
            {/* Search Input */}
            <View
              style={[
                styles.searchBox,
                {
                  backgroundColor: colors.cardBg,
                  borderColor: colors.border,
                  marginBottom: rScale(10, screenWidth),
                },
              ]}
            >
              <Search
                size={rFont(16, screenWidth)}
                color={colors.placeholder}
                strokeWidth={2.1}
              />
              <TextInput
                style={[
                  styles.searchInput,
                  {
                    color: colors.textPrimary,
                    fontSize: rFont(13.5, screenWidth),
                  },
                ]}
                placeholder={
                  t('searchAppPlaceholder') ||
                  'Search app name or package...'
                }
                placeholderTextColor={colors.placeholder}
                value={searchQuery}
                onChangeText={setSearchQuery}
                autoCorrect={false}
              />
              {searchQuery.length > 0 && (
                <TouchableOpacity onPress={() => setSearchQuery('')}>
                  <X
                    size={rFont(15, screenWidth)}
                    color={colors.placeholder}
                    strokeWidth={2.2}
                  />
                </TouchableOpacity>
              )}
            </View>

            {activeTab === 'INSTALLED' && (
              <View
                style={[
                  styles.filterRow,
                  { marginBottom: rScale(12, screenWidth) },
                ]}
              >
                <TouchableOpacity
                  style={[
                    styles.filterChip,
                    {
                      backgroundColor:
                        appFilter === 'USER_ONLY'
                          ? colors.primary
                          : colors.cardBg,
                      borderColor:
                        appFilter === 'USER_ONLY'
                          ? colors.primary
                          : colors.border,
                    },
                  ]}
                  onPress={() => setAppFilter('USER_ONLY')}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      {
                        fontSize: rFont(12, screenWidth),
                        color:
                          appFilter === 'USER_ONLY'
                            ? colors.onPrimary
                            : colors.textSecondary,
                      },
                    ]}
                  >
                    {t('manageableAppsFilter') || 'Manageable Apps'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.filterChip,
                    {
                      backgroundColor:
                        appFilter === 'ALL' ? colors.primary : colors.cardBg,
                      borderColor:
                        appFilter === 'ALL' ? colors.primary : colors.border,
                    },
                  ]}
                  onPress={() => setAppFilter('ALL')}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      {
                        fontSize: rFont(12, screenWidth),
                        color:
                          appFilter === 'ALL'
                            ? colors.onPrimary
                            : colors.textSecondary,
                      },
                    ]}
                  >
                    {t('allFilterPrefix') || 'All'} ({installedList.length})
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.filterChip,
                    {
                      backgroundColor:
                        appFilter === 'SYSTEM_ONLY'
                          ? colors.primary
                          : colors.cardBg,
                      borderColor:
                        appFilter === 'SYSTEM_ONLY'
                          ? colors.primary
                          : colors.border,
                    },
                  ]}
                  onPress={() => setAppFilter('SYSTEM_ONLY')}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      {
                        fontSize: rFont(12, screenWidth),
                        color:
                          appFilter === 'SYSTEM_ONLY'
                            ? colors.onPrimary
                            : colors.textSecondary,
                      },
                    ]}
                  >
                    {t('coreSystemFilter') || 'Core System'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Apps List */}
            <FlatList
              data={filteredApps}
              keyExtractor={item => item.id || item.packageName}
              contentContainerStyle={styles.listContent}
              showsVerticalScrollIndicator={false}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => fetchDeviceAndRequests(true)}
                  colors={[colors.primary]}
                  tintColor={colors.primary}
                />
              }
              ListEmptyComponent={
                <View
                  style={[
                    styles.emptyCard,
                    {
                      backgroundColor: colors.cardBg,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.emptyTitle,
                      {
                        color: colors.textPrimary,
                        fontSize: rFont(15, screenWidth),
                      },
                    ]}
                  >
                    {searchQuery
                      ? t('noMatchingAppsFound') || 'No matching apps found'
                      : activeTab === 'INSTALLED'
                        ? t('noAppsInCategory') || 'No apps in this category'
                        : t('noUninstalledAppsRecorded') ||
                        'No uninstalled apps recorded'}
                  </Text>
                  <Text
                    style={[
                      styles.emptySubtitle,
                      {
                        color: colors.textSecondary,
                        fontSize: rFont(12.5, screenWidth),
                      },
                    ]}
                  >
                    {activeTab === 'UNINSTALLED'
                      ? t('uninstalledEmptyHint') ||
                      'Whenever the child removes an app from their device, it will appear here.'
                      : t('pullToSyncAppsHint') ||
                      'Pull down to sync the latest app list from the child device.'}
                  </Text>
                </View>
              }
              renderItem={({ item }) => {
                const unlockUntilMs =
                  device.uninstallUnlocks?.[item.packageName] || 0;
                const isTempUninstallUnlocked = unlockUntilMs > nowEpochMs;

                const isRemovedTab = activeTab === 'UNINSTALLED';
                const isUnlockedState =
                  !isRemovedTab &&
                  !item.isSystemApp &&
                  (isTempUninstallUnlocked || uninstallMode === 'ALLOW_ALL');

                const badgeColors = isRemovedTab
                  ? { bg: colors.dangerSoft, fg: colors.danger }
                  : item.isSystemApp
                    ? { bg: colors.surfaceMuted, fg: colors.textSecondary }
                    : isUnlockedState
                      ? { bg: colors.successSoft, fg: colors.success }
                      : { bg: colors.primarySoft, fg: colors.primary };

                const badgeLabel = isRemovedTab
                  ? t('removedBadgeLabel') || 'Removed'
                  : item.isSystemApp
                    ? t('coreBadgeLabel') || 'Core'
                    : isTempUninstallUnlocked
                      ? t('tempOpenBadgeLabel') || 'Temp Open'
                      : uninstallMode === 'ALLOW_ALL'
                        ? t('allowedBadgeLabel') || 'Allowed'
                        : t('protectedBadgeLabel') || 'Protected';

                return (
                  <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={() =>
                      handleOpenAppUsage(
                        item.packageName,
                        item.appName,
                        item.appIconUrl,
                        item.isSystemApp,
                      )
                    }
                    style={[
                      styles.appCard,
                      {
                        backgroundColor: colors.cardBg,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    {renderAppIcon(
                      item.appIconUrl,
                      item.appName
                        ? item.appName.charAt(0).toUpperCase()
                        : '?',
                      isRemovedTab,
                    )}

                    <View style={styles.appDetails}>
                      <Text
                        style={[
                          styles.appName,
                          {
                            color: colors.textPrimary,
                            fontSize: rFont(14.5, screenWidth),
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {item.appName}
                      </Text>
                      <Text
                        style={[
                          styles.packageText,
                          {
                            color: colors.textSecondary,
                            fontSize: rFont(11.8, screenWidth),
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {item.packageName}
                      </Text>
                      {isRemovedTab && item.uninstalledAt && (
                        <Text
                          style={[
                            styles.removedTime,
                            {
                              color: colors.danger,
                              fontSize: rFont(11.5, screenWidth),
                            },
                          ]}
                        >
                          {t('removedPrefix') || 'Removed:'}{' '}
                          {formatDate(item.uninstalledAt)}
                        </Text>
                      )}
                    </View>

                    <View
                      style={[
                        styles.typeBadge,
                        { backgroundColor: badgeColors.bg },
                      ]}
                    >
                      {!isRemovedTab &&
                        !item.isSystemApp &&
                        (isUnlockedState ? (
                          <Unlock
                            size={rFont(11, screenWidth)}
                            color={badgeColors.fg}
                            strokeWidth={2.3}
                          />
                        ) : (
                          <Lock
                            size={rFont(11, screenWidth)}
                            color={badgeColors.fg}
                            strokeWidth={2.3}
                          />
                        ))}
                      <Text
                        style={[
                          styles.typeBadgeText,
                          {
                            color: badgeColors.fg,
                            fontSize: rFont(11, screenWidth),
                          },
                        ]}
                      >
                        {badgeLabel}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              }}
            />
          </>
        )}
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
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
  backButton: {
    padding: 4,
  },
  headerCenter: {
    alignItems: 'center',
    flex: 1,
    paddingHorizontal: 8,
  },
  headerTitle: {
    fontWeight: '700',
  },
  headerSubtitle: {
    opacity: 0.9,
    marginTop: 2,
  },
  ownerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  ownerBadgeText: {
    fontWeight: '800',
  },
  bodyWrapper: {
    flex: 1,
  },
  protectionCard: {
    borderRadius: 16,
    borderWidth: 1,
  },
  protectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
    gap: 8,
  },
  protectionTitleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
  },
  protectionTitle: {
    fontWeight: '800',
    flexShrink: 1,
  },
  protectionManageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  protectionManageLink: {
    fontWeight: '700',
  },
  protectionStatusRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  protectionStatusChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  chipLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  protectionStatusLabel: {
    fontWeight: '700',
  },
  protectionStatusValue: {
    fontWeight: '800',
  },
  modeHintText: {
    marginTop: 8,
    lineHeight: 15,
  },
  tabContainer: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 3,
  },
  tabButton: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 9,
    alignItems: 'center',
  },
  tabText: {
    fontWeight: '700',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    paddingHorizontal: 12,
    gap: 8,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 9,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
  },
  filterChipText: {
    fontWeight: '600',
  },
  listContent: {
    paddingBottom: 24,
  },
  emptyCard: {
    borderRadius: 12,
    padding: 22,
    alignItems: 'center',
    borderWidth: 1,
    marginTop: 8,
  },
  emptyTitle: {
    fontWeight: '700',
  },
  emptySubtitle: {
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
  },
  appCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 13,
    borderRadius: 12,
    marginBottom: 9,
    borderWidth: 1,
  },
  requestCard: {
    padding: 14,
    borderRadius: 14,
    marginBottom: 10,
    borderWidth: 1,
  },
  requestTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  appAvatar: {
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  appAvatarImage: {
    width: '100%',
    height: '100%',
  },
  appAvatarText: {
    fontWeight: '700',
  },
  appDetails: {
    flex: 1,
    marginRight: 8,
  },
  appName: {
    fontWeight: '700',
  },
  packageText: {
    marginTop: 2,
  },
  reqMetaText: {
    marginTop: 2,
  },
  removedTime: {
    marginTop: 3,
    fontWeight: '500',
  },
  typeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  typeBadgeText: {
    fontWeight: '700',
  },
  statusBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  statusBadgeText: {
    fontWeight: '800',
  },
  reqActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
  },
  rejectBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 9,
  },
  rejectBtnText: {
    fontWeight: '800',
  },
  approveBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 9,
  },
  approveBtnText: {
    fontWeight: '800',
  },
});

export default ChildDeviceDetailsScreen;