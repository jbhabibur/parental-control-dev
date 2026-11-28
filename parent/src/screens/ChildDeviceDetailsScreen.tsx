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
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Keychain from 'react-native-keychain';
import apiClient from '../api/client';
import { socket } from '../services/socketService';
import { RootStackParamList } from '../navigation/AppNavigator';
import {
  ChildDevice,
  AppItem,
  PermissionRequestItem,
  AppManagementMode,
} from './HomeScreen';

type Props = NativeStackScreenProps<RootStackParamList, 'ChildDeviceDetails'>;
type ActiveTab = 'INSTALLED' | 'UNINSTALLED' | 'UNINSTALL_REQUESTS';
type AppFilter = 'USER_ONLY' | 'ALL' | 'SYSTEM_ONLY';

const MODES: { key: AppManagementMode; label: string; shortDesc: string }[] = [
  {
    key: 'ALLOW_ALL',
    label: 'Allow All',
    shortDesc: 'No restriction',
  },
  {
    key: 'BLOCK_ALL',
    label: 'Block All',
    shortDesc: 'Strictly blocked',
  },
];

const ChildDeviceDetailsScreen: React.FC<Props> = ({ route, navigation }) => {
  const [device, setDevice] = useState<ChildDevice>(route.params.device);
  const [activeTab, setActiveTab] = useState<ActiveTab>(
    route.params?.initialTab || 'INSTALLED',
  );
  const [appFilter, setAppFilter] = useState<AppFilter>('USER_ONLY');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const [installMode, setInstallMode] = useState<AppManagementMode>(
    route.params.device?.installMode === 'ALLOW_ALL'
      ? 'ALLOW_ALL'
      : 'BLOCK_ALL',
  );
  const [uninstallMode, setUninstallMode] = useState<AppManagementMode>(
    route.params.device?.uninstallMode === 'ALLOW_ALL'
      ? 'ALLOW_ALL'
      : 'BLOCK_ALL',
  );
  const [updatingMode, setUpdatingMode] = useState<boolean>(false);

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
    if (iconUrl) {
      const uri = iconUrl.startsWith('http')
        ? iconUrl
        : `data:image/png;base64,${iconUrl}`;
      return (
        <View
          style={[
            styles.appAvatar,
            isUninstalled && styles.uninstalledAvatar,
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
          isUninstalled && styles.uninstalledAvatar,
        ]}
      >
        <Text
          style={[
            styles.appAvatarText,
            isUninstalled && styles.uninstalledAvatarText,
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
        const token = credentials ? credentials.password : '';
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
        return exists ? prev.map(r => (r.id === req.id ? req : r)) : [req, ...prev];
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
        return exists ? prev.map(r => (r.id === req.id ? req : r)) : [req, ...prev];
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

  const handleUpdateProtectionMode = async (
    nextInstall: AppManagementMode,
    nextUninstall: AppManagementMode,
  ) => {
    const prevInst = installMode;
    const prevUninst = uninstallMode;
    setInstallMode(nextInstall);
    setUninstallMode(nextUninstall);
    setUpdatingMode(true);
    try {
      await apiClient.patch(`/app-management/${device.id}/protection-modes`, {
        installMode: nextInstall,
        uninstallMode: nextUninstall,
      });
    } catch (err: any) {
      setInstallMode(prevInst);
      setUninstallMode(prevUninst);
      Alert.alert(
        'Update Failed',
        err?.response?.data?.message ||
          'Could not update app protection settings.',
      );
    } finally {
      setUpdatingMode(false);
    }
  };

  const handleRespondToUninstallRequest = async (
    requestId: string,
    status: 'APPROVED' | 'REJECTED',
    reqType: 'APP_INSTALL' | 'APP_UNINSTALL' = 'APP_UNINSTALL',
  ) => {
    try {
      setRespondingReqId(requestId);
      const durationMinutes = reqType === 'APP_INSTALL' ? 15 : 10;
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
        const actionLabel = reqType === 'APP_INSTALL' ? 'Install' : 'Uninstall';
        Alert.alert(
          status === 'APPROVED'
            ? `${actionLabel} Approved (${durationMinutes}m Window) ✅`
            : `${actionLabel} Request Rejected`,
          res.data?.message ||
            (status === 'APPROVED'
              ? `Temporary ${durationMinutes}-minute ${actionLabel.toLowerCase()} window granted.`
              : `${actionLabel} protection remains enforced.`),
        );
        fetchDeviceAndRequests(false);
      }
    } catch (err: any) {
      Alert.alert(
        'Action Failed',
        err?.response?.data?.message || 'Could not process request.',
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
    <SafeAreaView style={styles.container}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backButton}
        >
          <Text style={styles.backIcon}>←</Text>
        </TouchableOpacity>

        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {device.deviceName}
          </Text>
          <Text style={styles.headerSubtitle}>
            {device.deviceModel || 'Redmi Note 12'} •{' '}
            {device.isActive ? 'Online' : 'Offline'}
          </Text>
        </View>

        <View
          style={[
            styles.ownerBadge,
            device.isDeviceOwner ? styles.ownerBadgeActive : styles.ownerBadgeWarn,
          ]}
        >
          <Text
            style={[
              styles.ownerBadgeText,
              device.isDeviceOwner
                ? styles.ownerBadgeTextActive
                : styles.ownerBadgeTextWarn,
            ]}
          >
            {device.isDeviceOwner ? '🛡 Owner' : '⚠️ Admin'}
          </Text>
        </View>
      </View>

      {/* GLOBAL APP INSTALLATION & UNINSTALLATION PROTECTION BANNER -> NAVIGATES TO DEDICATED SCREEN */}
      <TouchableOpacity
        style={styles.protectionCard}
        activeOpacity={0.85}
        onPress={() =>
          navigation.navigate('AppInstallProtection', { device })
        }
      >
        <View style={styles.protectionHeaderRow}>
          <Text style={styles.protectionTitle}>
            🛡 Global App Install & Uninstall Protection
          </Text>
          <Text style={styles.protectionManageLink}>Manage ›</Text>
        </View>

        <View style={styles.protectionStatusRow}>
          <View style={styles.protectionStatusChip}>
            <Text style={styles.protectionStatusLabel}>📥 Install:</Text>
            <Text
              style={[
                styles.protectionStatusValue,
                installMode === 'ALLOW_ALL'
                  ? { color: '#059669' }
                  : { color: '#DC2626' },
              ]}
            >
              {installMode === 'ALLOW_ALL' ? 'Allow All' : 'Block All'}
            </Text>
          </View>

          <View style={styles.protectionStatusChip}>
            <Text style={styles.protectionStatusLabel}>🗑️ Uninstall:</Text>
            <Text
              style={[
                styles.protectionStatusValue,
                uninstallMode === 'ALLOW_ALL'
                  ? { color: '#059669' }
                  : { color: '#DC2626' },
              ]}
            >
              {uninstallMode === 'ALLOW_ALL' ? 'Allow All' : 'Block All'}
            </Text>
          </View>
        </View>

        <Text style={styles.modeHintText}>
          Tap to configure global app install and uninstall protection modes
          (Block All or Allow All).
        </Text>
      </TouchableOpacity>

      {/* Primary Segmented Tabs: Installed | Uninstalled | Uninstall Requests */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[
            styles.tabButton,
            activeTab === 'INSTALLED' && styles.tabButtonActive,
          ]}
          onPress={() => setActiveTab('INSTALLED')}
        >
          <Text
            style={[
              styles.tabText,
              activeTab === 'INSTALLED' && styles.tabTextActive,
            ]}
            numberOfLines={1}
          >
            Installed ({installedList.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.tabButton,
            activeTab === 'UNINSTALLED' && styles.tabButtonActiveDanger,
          ]}
          onPress={() => setActiveTab('UNINSTALLED')}
        >
          <Text
            style={[
              styles.tabText,
              activeTab === 'UNINSTALLED' && styles.tabTextActiveDanger,
            ]}
            numberOfLines={1}
          >
            Removed ({uninstalledList.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.tabButton,
            activeTab === 'UNINSTALL_REQUESTS' && styles.tabButtonActive,
          ]}
          onPress={() => setActiveTab('UNINSTALL_REQUESTS')}
        >
          <Text
            style={[
              styles.tabText,
              activeTab === 'UNINSTALL_REQUESTS' && styles.tabTextActive,
            ]}
            numberOfLines={1}
          >
            Requests ({pendingUninstallCount || uninstallRequests.length})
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
              colors={['#3B66F5']}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No Install / Uninstall Requests Yet</Text>
              <Text style={styles.emptySubtitle}>
                When the child requests permission to install or uninstall an app
                on {device.deviceName}, it will appear here for your approval.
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
              (isInstallReq ? 'App Installation' : 'Protected App');
            const appTitle = isInstallReq
              ? `📥 Install • ${rawTitle}`
              : `🗑️ Uninstall • ${rawTitle}`;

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

            return (
              <View style={styles.requestCard}>
                <TouchableOpacity
                  activeOpacity={0.75}
                  disabled={!item.packageName}
                  onPress={() =>
                    handleOpenAppUsage(item.packageName, appTitle, iconUrl)
                  }
                  style={styles.requestTopRow}
                >
                  {renderAppIcon(iconUrl, appTitle.charAt(0).toUpperCase())}

                  <View style={styles.appDetails}>
                    <Text style={styles.appName} numberOfLines={1}>
                      {appTitle}
                    </Text>
                    <Text style={styles.packageText} numberOfLines={1}>
                      {item.packageName}
                    </Text>
                    <Text style={styles.reqMetaText}>
                      {device.deviceName} • Requested{' '}
                      {formatDate(item.createdAt)}
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.statusBadge,
                      effectiveStatus === 'PENDING'
                        ? styles.statusPending
                        : effectiveStatus === 'APPROVED'
                        ? styles.statusApproved
                        : effectiveStatus === 'COMPLETED'
                        ? styles.statusCompleted
                        : styles.statusRejected,
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusBadgeText,
                        effectiveStatus === 'PENDING'
                          ? styles.statusTextPending
                          : effectiveStatus === 'APPROVED'
                          ? styles.statusTextApproved
                          : effectiveStatus === 'COMPLETED'
                          ? styles.statusTextCompleted
                          : styles.statusTextRejected,
                      ]}
                    >
                      {effectiveStatus === 'APPROVED' && remSecs > 0
                        ? `APPROVED • ${String(remM).padStart(2, '0')}:${String(
                            remS,
                          ).padStart(2, '0')}`
                        : effectiveStatus}
                    </Text>
                  </View>
                </TouchableOpacity>

                {isPending && (
                  <View style={styles.reqActionsRow}>
                    <TouchableOpacity
                      disabled={isBusy}
                      onPress={() =>
                        handleRespondToUninstallRequest(
                          item.id,
                          'REJECTED',
                          isInstallReq ? 'APP_INSTALL' : 'APP_UNINSTALL',
                        )
                      }
                      style={styles.rejectBtn}
                    >
                      <Text style={styles.rejectBtnText}>REJECT</Text>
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
                      style={styles.approveBtn}
                    >
                      {isBusy ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.approveBtnText}>
                          {isInstallReq
                            ? 'APPROVE (15m Window)'
                            : 'APPROVE (10m Window)'}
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
          <View style={styles.searchBox}>
            <TextInput
              style={styles.searchInput}
              placeholder="Search app name or package..."
              placeholderTextColor="#9CA3AF"
              value={searchQuery}
              onChangeText={setSearchQuery}
              autoCorrect={false}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <Text style={styles.clearSearch}>✕</Text>
              </TouchableOpacity>
            )}
          </View>

          {activeTab === 'INSTALLED' && (
            <View style={styles.filterRow}>
              <TouchableOpacity
                style={[
                  styles.filterChip,
                  appFilter === 'USER_ONLY' && styles.filterChipActive,
                ]}
                onPress={() => setAppFilter('USER_ONLY')}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    appFilter === 'USER_ONLY' && styles.filterChipTextActive,
                  ]}
                >
                  Manageable Apps
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.filterChip,
                  appFilter === 'ALL' && styles.filterChipActive,
                ]}
                onPress={() => setAppFilter('ALL')}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    appFilter === 'ALL' && styles.filterChipTextActive,
                  ]}
                >
                  All ({installedList.length})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.filterChip,
                  appFilter === 'SYSTEM_ONLY' && styles.filterChipActive,
                ]}
                onPress={() => setAppFilter('SYSTEM_ONLY')}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    appFilter === 'SYSTEM_ONLY' && styles.filterChipTextActive,
                  ]}
                >
                  Core System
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
                colors={['#3B66F5']}
              />
            }
            ListEmptyComponent={
              <View style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>
                  {searchQuery
                    ? 'No matching apps found'
                    : activeTab === 'INSTALLED'
                    ? 'No apps in this category'
                    : 'No uninstalled apps recorded'}
                </Text>
                <Text style={styles.emptySubtitle}>
                  {activeTab === 'UNINSTALLED'
                    ? 'Whenever the child removes an app from their device, it will appear here.'
                    : 'Pull down to sync the latest app list from the child device.'}
                </Text>
              </View>
            }
            renderItem={({ item }) => {
              const unlockUntilMs =
                device.uninstallUnlocks?.[item.packageName] || 0;
              const isTempUninstallUnlocked = unlockUntilMs > nowEpochMs;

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
                  style={styles.appCard}
                >
                  {renderAppIcon(
                    item.appIconUrl,
                    item.appName ? item.appName.charAt(0).toUpperCase() : '?',
                    activeTab === 'UNINSTALLED',
                  )}

                  <View style={styles.appDetails}>
                    <Text style={styles.appName} numberOfLines={1}>
                      {item.appName}
                    </Text>
                    <Text style={styles.packageText} numberOfLines={1}>
                      {item.packageName}
                    </Text>
                    {activeTab === 'UNINSTALLED' && item.uninstalledAt && (
                      <Text style={styles.removedTime}>
                        Removed: {formatDate(item.uninstalledAt)}
                      </Text>
                    )}
                  </View>

                  <View
                    style={[
                      styles.typeBadge,
                      activeTab === 'UNINSTALLED'
                        ? styles.removedBadge
                        : item.isSystemApp
                        ? styles.systemBadge
                        : isTempUninstallUnlocked ||
                          uninstallMode === 'ALLOW_ALL'
                        ? styles.unlockedBadge
                        : styles.userBadge,
                    ]}
                  >
                    <Text
                      style={[
                        styles.typeBadgeText,
                        activeTab === 'UNINSTALLED'
                          ? styles.removedBadgeText
                          : item.isSystemApp
                          ? styles.systemBadgeText
                          : isTempUninstallUnlocked ||
                            uninstallMode === 'ALLOW_ALL'
                          ? styles.unlockedBadgeText
                          : styles.userBadgeText,
                      ]}
                    >
                      {activeTab === 'UNINSTALLED'
                        ? 'Removed'
                        : item.isSystemApp
                        ? '🛡 Core'
                        : isTempUninstallUnlocked
                        ? '🔓 Temp Open'
                        : uninstallMode === 'ALLOW_ALL'
                        ? '🔓 Allowed'
                        : '🔒 Protected'}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            }}
          />
        </>
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  backButton: {
    padding: 4,
  },
  backIcon: {
    fontSize: 24,
    color: '#111827',
  },
  headerCenter: {
    alignItems: 'center',
    flex: 1,
  },
  headerTitle: {
    fontSize: 17.5,
    fontWeight: '700',
    color: '#111827',
  },
  headerSubtitle: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 1,
  },
  ownerBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  ownerBadgeActive: {
    backgroundColor: '#D1FAE5',
  },
  ownerBadgeWarn: {
    backgroundColor: '#FEF3C7',
  },
  ownerBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  ownerBadgeTextActive: {
    color: '#059669',
  },
  ownerBadgeTextWarn: {
    color: '#B45309',
  },
  protectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 13,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 12,
  },
  protectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  protectionTitle: {
    fontSize: 13.8,
    fontWeight: '800',
    color: '#111827',
  },
  protectionManageLink: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#2563EB',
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
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  protectionStatusLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#4B5563',
  },
  protectionStatusValue: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  modeSectionLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#4B5563',
    marginBottom: 5,
  },
  modePillsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  modePill: {
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: 9,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  modePillPrimary: {
    backgroundColor: '#2563EB',
    borderColor: '#2563EB',
  },
  modePillSuccess: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  modePillDanger: {
    backgroundColor: '#DC2626',
    borderColor: '#DC2626',
  },
  modePillLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#374151',
  },
  modePillLabelActive: {
    color: '#FFFFFF',
  },
  modeHintText: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 8,
    lineHeight: 15,
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#E5E7EB',
    borderRadius: 12,
    padding: 3,
    marginBottom: 12,
  },
  tabButton: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 9,
    alignItems: 'center',
  },
  tabButtonActive: {
    backgroundColor: '#FFFFFF',
  },
  tabButtonActiveDanger: {
    backgroundColor: '#FFFFFF',
  },
  tabText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4B5563',
  },
  tabTextActive: {
    color: '#3B66F5',
  },
  tabTextActiveDanger: {
    color: '#DC2626',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 10,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 9,
    fontSize: 13.5,
    color: '#111827',
  },
  clearSearch: {
    fontSize: 14,
    color: '#9CA3AF',
    paddingLeft: 8,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  filterChipActive: {
    backgroundColor: '#3B66F5',
    borderColor: '#3B66F5',
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4B5563',
  },
  filterChipTextActive: {
    color: '#FFFFFF',
  },
  listContent: {
    paddingBottom: 24,
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 22,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginTop: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1F2937',
  },
  emptySubtitle: {
    fontSize: 12.5,
    color: '#6B7280',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
  },
  appCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 13,
    borderRadius: 12,
    marginBottom: 9,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  requestCard: {
    backgroundColor: '#FFFFFF',
    padding: 14,
    borderRadius: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  requestTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  appAvatar: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  appAvatarImage: {
    width: '100%',
    height: '100%',
  },
  uninstalledAvatar: {
    backgroundColor: '#FEF2F2',
  },
  appAvatarText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#3B66F5',
  },
  uninstalledAvatarText: {
    color: '#DC2626',
  },
  appDetails: {
    flex: 1,
    marginRight: 8,
  },
  appName: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#111827',
  },
  packageText: {
    fontSize: 11.8,
    color: '#6B7280',
    marginTop: 2,
  },
  reqMetaText: {
    fontSize: 11,
    color: '#9CA3AF',
    marginTop: 2,
  },
  removedTime: {
    fontSize: 11.5,
    color: '#DC2626',
    marginTop: 3,
    fontWeight: '500',
  },
  typeBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  userBadge: {
    backgroundColor: '#EEF2FF',
  },
  unlockedBadge: {
    backgroundColor: '#D1FAE5',
  },
  systemBadge: {
    backgroundColor: '#F3F4F6',
  },
  removedBadge: {
    backgroundColor: '#FEF2F2',
  },
  typeBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  userBadgeText: {
    color: '#3B66F5',
  },
  unlockedBadgeText: {
    color: '#059669',
  },
  systemBadgeText: {
    color: '#6B7280',
  },
  removedBadgeText: {
    color: '#DC2626',
  },
  statusBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  statusPending: {
    backgroundColor: '#FEF3C7',
  },
  statusApproved: {
    backgroundColor: '#D1FAE5',
  },
  statusCompleted: {
    backgroundColor: '#DBEAFE',
  },
  statusRejected: {
    backgroundColor: '#FEE2E2',
  },
  statusBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  statusTextPending: {
    color: '#B45309',
  },
  statusTextApproved: {
    color: '#059669',
  },
  statusTextCompleted: {
    color: '#1D4ED8',
  },
  statusTextRejected: {
    color: '#DC2626',
  },
  reqActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  rejectBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 9,
    backgroundColor: '#FEE2E2',
  },
  rejectBtnText: {
    color: '#DC2626',
    fontSize: 11.5,
    fontWeight: '800',
  },
  approveBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 9,
    backgroundColor: '#059669',
  },
  approveBtnText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '800',
  },
});

export default ChildDeviceDetailsScreen;
