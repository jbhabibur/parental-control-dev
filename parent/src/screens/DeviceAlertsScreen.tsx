import React, { useMemo, useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  Image,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  StatusBar,
  RefreshControl,
  ActivityIndicator,
  Alert,
  Modal,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import * as Keychain from 'react-native-keychain';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';
import apiClient from '../api/client';
import { socket } from '../services/socketService';

export type AlertCategory = 'all' | 'device' | 'permissions';

export type AppPermissionRequestType =
  | 'APP_INSTALL'
  | 'APP_UNINSTALL'
  | 'APP_ACCESS'
  | 'WEBSITE_ACCESS';

export type PermissionRequestStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'COMPLETED';

export interface BackendPermissionRequest {
  id: string;
  childDeviceId: string;
  type: AppPermissionRequestType;
  packageName: string | null;
  appName: string | null;
  appIconUrl?: string | null;
  reason: string | null;
  status: PermissionRequestStatus;
  approvalType?: 'TEMPORARY' | 'PERMANENT' | null;
  approvedDurationMinutes?: number | null;
  expiresAt?: string | null;
  createdAt: string;
}

export interface UnifiedAlertItem {
  id: string;
  category: Exclude<AlertCategory, 'all'>;
  title: string;
  description: string;
  deviceName: string;
  timestamp: string;
  isRead: boolean;
  requestId?: string;
  requestType?: AppPermissionRequestType;
  packageName?: string | null;
  appName?: string | null;
  appIconUrl?: string | null;
  requestStatus?: PermissionRequestStatus;
  approvalType?: 'TEMPORARY' | 'PERMANENT' | null;
  approvedDurationMinutes?: number | null;
  expiresAt?: string | null;
}

type Props = NativeStackScreenProps<RootStackParamList, 'DeviceAlerts'>;

const BASE_WIDTH = 390;

// --------------------------------------------------
// RESPONSIVE HELPERS
// --------------------------------------------------

const rScale = (size: number, screenWidth: number, factor = 0.25): number => {
  const scaled = (screenWidth / BASE_WIDTH) * size;
  const result = size + (scaled - size) * factor;
  return PixelRatio.roundToNearestPixel(
    Math.min(size * 1.3, Math.max(size * 0.85, result)),
  );
};

const rFont = (size: number, screenWidth: number): number => {
  return Math.round(
    PixelRatio.roundToNearestPixel(rScale(size, screenWidth, 0.2)),
  );
};

// --------------------------------------------------
// FORMAT HELPERS
// --------------------------------------------------

const formatRequestTitle = (req: BackendPermissionRequest): string => {
  const targetName = req.appName || req.packageName || 'an app';

  switch (req.type) {
    case 'APP_INSTALL':
      return `Install Request • ${targetName}`;
    case 'APP_UNINSTALL':
      return `Uninstall Request • ${targetName}`;
    case 'WEBSITE_ACCESS':
      return `Website Access • ${targetName}`;
    default:
      return `App Access • ${targetName}`;
  }
};

const formatRequestDescription = (req: BackendPermissionRequest): string => {
  const targetName = req.appName || req.packageName || 'this app';

  if (req.reason?.trim()) {
    return req.reason.trim();
  }

  switch (req.type) {
    case 'APP_INSTALL':
      return `Child requested permission to install ${targetName}.`;
    case 'APP_UNINSTALL':
      return `Child requested permission to uninstall ${targetName}.`;
    case 'WEBSITE_ACCESS':
      return `Child requested permission to open website ${targetName}.`;
    default:
      return `Child requested permission to open ${targetName}.`;
  }
};

const formatRelativeTime = (isoDate?: string): string => {
  if (!isoDate) return 'Just now';
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return 'Just now';
  return `${parsed.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
  })} • ${parsed.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
};

// ==================================================
// DEVICE ALERTS SCREEN
// ==================================================

const DeviceAlertsScreen: React.FC<Props> = ({ navigation, route }) => {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  // Responsive breakpoints
  const isSmallScreen = screenWidth < 360;
  const isTablet = screenWidth >= 768;
  const isLandscape = screenWidth > screenHeight;

  const contentMaxWidth = isTablet ? 680 : undefined;
  const hPad = rScale(isSmallScreen ? 14 : isTablet ? 24 : 18, screenWidth);
  const topInset = Math.max(insets.top, StatusBar.currentHeight || 0);
  const bottomInset = Math.max(insets.bottom, rScale(14, screenWidth));

  const deviceObj = route.params?.device as any;
  const childDeviceId: string | undefined = deviceObj?.id;
  const resolvedDeviceName: string =
    deviceObj?.deviceName ||
    deviceObj?.name ||
    deviceObj?.deviceModel ||
    'Child Device';

  // ------------------------------------------------
  // STATES
  // ------------------------------------------------

  const [deviceEvents, setDeviceEvents] = useState<UnifiedAlertItem[]>(() => [
    {
      id: 'device-on-1',
      category: 'device',
      title: 'Device On',
      description: `Device ${resolvedDeviceName} has turned on`,
      deviceName: resolvedDeviceName,
      timestamp: 'Today',
      isRead: false,
    },
  ]);

  const [permissionRequests, setPermissionRequests] = useState<
    BackendPermissionRequest[]
  >(() =>
    Array.isArray(deviceObj?.permissionRequests)
      ? deviceObj.permissionRequests
      : [],
  );
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AlertCategory>(
    route.params?.initialTab || 'all',
  );
  const [refreshing, setRefreshing] = useState(false);
  const [nowEpochMs, setNowEpochMs] = useState<number>(Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNowEpochMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const [approvalModalReqId, setApprovalModalReqId] = useState<string | null>(
    null,
  );
  const [selectedApprovalType, setSelectedApprovalType] = useState<
    'TEMPORARY' | 'PERMANENT'
  >('TEMPORARY');
  const [selectedDurationMinutes, setSelectedDurationMinutes] = useState<
    1 | 15 | 30 | 60 | 120
  >(15);

  // ------------------------------------------------
  // FETCH BACKEND PERMISSION REQUESTS
  // ------------------------------------------------

  const fetchAppPermissionRequests = useCallback(
    async (isPullToRefresh = false) => {
      if (!childDeviceId) return;

      try {
        if (isPullToRefresh) {
          setRefreshing(true);
        } else {
          setLoadingRequests(true);
        }

        const credentials = await Keychain.getGenericPassword();
        const token = credentials ? credentials.password : '';

        const response = await apiClient.get(
          `/device/permission-requests/${childDeviceId}`,
          {
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          },
        );

        const list: BackendPermissionRequest[] = response.data?.requests || [];
        const appOnly = list.filter(item =>
          ['APP_INSTALL', 'APP_UNINSTALL', 'APP_ACCESS', 'WEBSITE_ACCESS'].includes(item.type),
        );

        setPermissionRequests(appOnly);
      } catch (error: any) {
        if (isPullToRefresh) {
          Alert.alert(
            'Refresh Failed',
            error.response?.data?.message ||
              'Could not load app permission requests.',
          );
        }
      } finally {
        setLoadingRequests(false);
        setRefreshing(false);
      }
    },
    [childDeviceId],
  );

  useEffect(() => {
    fetchAppPermissionRequests(false);
  }, [fetchAppPermissionRequests]);

  // ------------------------------------------------
  // SOCKET.IO REAL-TIME LISTENER
  // ------------------------------------------------

  useEffect(() => {
    const handleIncomingPermissionRequest = (payload: {
      request?: BackendPermissionRequest;
      device?: {
        id?: string;
        deviceName?: string;
      };
    }) => {
      const incoming = payload?.request;
      if (!incoming) return;

      if (childDeviceId && incoming.childDeviceId !== childDeviceId) {
        return;
      }

      if (
        !['APP_INSTALL', 'APP_UNINSTALL', 'APP_ACCESS', 'WEBSITE_ACCESS'].includes(incoming.type)
      ) {
        return;
      }

      setPermissionRequests(prev => {
        const exists = prev.some(request => request.id === incoming.id);
        if (exists) {
          return prev.map(request =>
            request.id === incoming.id ? incoming : request,
          );
        }
        return [incoming, ...prev];
      });
    };

    const handleUpdatedPermissionRequest = (payload: {
      request?: BackendPermissionRequest;
      deviceId?: string;
    }) => {
      const updated = payload?.request;
      if (!updated) return;
      if (childDeviceId && updated.childDeviceId !== childDeviceId) return;
      setPermissionRequests(prev => {
        const exists = prev.some(request => request.id === updated.id);
        if (exists) {
          return prev.map(request =>
            request.id === updated.id ? updated : request,
          );
        }
        return [updated, ...prev];
      });
    };

    const handleScreenEvent = (payload: {
      deviceId?: string;
      deviceName?: string;
      event?: { id: string; state: 'ON' | 'OFF'; timestamp: string };
    }) => {
      if (!payload?.event) return;
      if (childDeviceId && payload.deviceId !== childDeviceId) return;
      const ev = payload.event;
      setDeviceEvents(prev => [
        {
          id: `screen-${ev.id}`,
          category: 'device',
          title:
            ev.state === 'ON' ? '☀️ Screen Turned ON' : '🌙 Screen Turned OFF',
          description: `${
            payload.deviceName || resolvedDeviceName
          } screen turned ${ev.state}`,
          deviceName: payload.deviceName || resolvedDeviceName,
          timestamp: formatRelativeTime(ev.timestamp),
          isRead: false,
        },
        ...prev,
      ]);
    };

    socket.on('parent:permission_request', handleIncomingPermissionRequest);
    socket.on(
      'parent:permission_request_updated',
      handleUpdatedPermissionRequest,
    );
    socket.on('parent:screen_event', handleScreenEvent);
    return () => {
      socket.off('parent:permission_request', handleIncomingPermissionRequest);
      socket.off(
        'parent:permission_request_updated',
        handleUpdatedPermissionRequest,
      );
      socket.off('parent:screen_event', handleScreenEvent);
    };
  }, [childDeviceId, resolvedDeviceName]);

  // ------------------------------------------------
  // CONVERT REQUESTS INTO ALERT ITEMS
  // ------------------------------------------------

  const iconByPackage = useMemo(() => {
    const map: Record<string, string> = {};
    const allApps = [
      ...(Array.isArray(deviceObj?.installedApps) ? deviceObj.installedApps : []),
      ...(Array.isArray(deviceObj?.uninstalledApps)
        ? deviceObj.uninstalledApps
        : []),
    ];
    for (const app of allApps) {
      if (app?.packageName && app?.appIconUrl) {
        map[app.packageName] = app.appIconUrl;
      }
    }
    return map;
  }, [deviceObj?.installedApps, deviceObj?.uninstalledApps]);

  const permissionAlertItems = useMemo<UnifiedAlertItem[]>(() => {
    return permissionRequests.map(req => ({
      id: `perm-${req.id}`,
      category: 'permissions',
      title: formatRequestTitle(req),
      description: formatRequestDescription(req),
      deviceName: resolvedDeviceName,
      timestamp: formatRelativeTime(req.createdAt),
      isRead: req.status !== 'PENDING',
      requestId: req.id,
      requestType: req.type,
      packageName: req.packageName,
      appName: req.appName,
      appIconUrl:
        req.appIconUrl ||
        (req.packageName ? iconByPackage[req.packageName] || null : null),
      requestStatus: req.status,
      approvalType: req.approvalType,
      approvedDurationMinutes: req.approvedDurationMinutes,
      expiresAt: req.expiresAt,
    }));
  }, [permissionRequests, resolvedDeviceName, iconByPackage]);

  const allItems = useMemo(
    () => [...permissionAlertItems, ...deviceEvents],
    [permissionAlertItems, deviceEvents],
  );

  // ------------------------------------------------
  // COUNTS
  // ------------------------------------------------

  const counts = useMemo(() => {
    const unreadDevice = deviceEvents.filter(item => !item.isRead).length;
    const pendingPermissions = permissionRequests.filter(
      req => req.status === 'PENDING',
    ).length;

    return {
      all: unreadDevice + pendingPermissions,
      device: unreadDevice,
      permissions: pendingPermissions,
    };
  }, [deviceEvents, permissionRequests]);

  // ------------------------------------------------
  // FILTER
  // ------------------------------------------------

  const visibleItems = useMemo(() => {
    if (activeTab === 'all') return allItems;
    if (activeTab === 'permissions') return permissionAlertItems;
    return deviceEvents;
  }, [activeTab, allItems, permissionAlertItems, deviceEvents]);

  // ------------------------------------------------
  // APPROVE / REJECT REQUEST
  // ------------------------------------------------

  const handleRespondToRequest = async (
    requestId: string,
    status: 'APPROVED' | 'REJECTED',
    approvalType: 'TEMPORARY' | 'PERMANENT' = 'TEMPORARY',
    durationMinutes: number = 15,
    action?: 'ALLOW' | 'BLOCK' | 'FLAG',
  ) => {
    try {
      setRespondingId(requestId);
      const credentials = await Keychain.getGenericPassword();
      const token = credentials ? credentials.password : '';

      const response = await apiClient.post(
        `/device/permission-request/${requestId}/respond`,
        {
          status,
          action,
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
        {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        },
      );

      if (response.data?.success) {
        setApprovalModalReqId(null);
        const updatedReq = response.data?.request;
        setPermissionRequests(prev =>
          prev.map(req =>
            req.id === requestId
              ? updatedReq
                ? { ...req, ...updatedReq }
                : { ...req, status, approvalType, approvedDurationMinutes: durationMinutes }
              : req,
          ),
        );
      } else {
        Alert.alert(
          'Action Failed',
          response.data?.message || 'Unable to update request.',
        );
      }
    } catch (error: any) {
      Alert.alert(
        'Action Failed',
        error.response?.data?.message ||
          'Unable to update app permission request.',
      );
    } finally {
      setRespondingId(null);
    }
  };

  // ------------------------------------------------
  // DEVICE EVENT ACTIONS
  // ------------------------------------------------

  const handleMarkDeviceEventRead = useCallback((id: string) => {
    setDeviceEvents(prev =>
      prev.map(item => (item.id === id ? { ...item, isRead: true } : item)),
    );
  }, []);

  const handleMarkAllRead = useCallback(() => {
    setDeviceEvents(prev => prev.map(item => ({ ...item, isRead: true })));
  }, []);

  const handleClearDeviceEvents = useCallback(() => {
    setDeviceEvents([]);
  }, []);

  // ------------------------------------------------
  // BADGE & ICON HELPERS
  // ------------------------------------------------

  const renderCategoryIcon = (item: UnifiedAlertItem) => {
    const iconBoxSize = rScale(40, screenWidth);
    const isPermission = item.category === 'permissions';
    const isPending = isPermission && item.requestStatus === 'PENDING';
    const appLetter = (item.appName || item.packageName || '').trim().charAt(0).toUpperCase();

    return (
      <View
        style={[
          styles.iconBadgeBox,
          {
            width: iconBoxSize,
            height: iconBoxSize,
            borderRadius: rScale(12, screenWidth),
            overflow: 'hidden',
            backgroundColor: isPending
              ? '#EEF2FF'
              : isPermission
              ? '#EFF6FF'
              : '#EFF6FF',
          },
        ]}
      >
        {isPermission && item.appIconUrl ? (
          <Image
            source={{
              uri: item.appIconUrl.startsWith('http')
                ? item.appIconUrl
                : `data:image/png;base64,${item.appIconUrl}`,
            }}
            style={{ width: '100%', height: '100%' }}
            resizeMode="cover"
          />
        ) : isPermission && appLetter ? (
          <Text
            style={{
              fontSize: rFont(17, screenWidth),
              fontWeight: '800',
              color: '#4F46E5',
            }}
          >
            {appLetter}
          </Text>
        ) : (
          <Text style={{ fontSize: rFont(17, screenWidth) }}>
            {isPermission ? '🛡️' : '⚡'}
          </Text>
        )}
      </View>
    );
  };

  const renderRightBadge = (item: UnifiedAlertItem) => {
    if (item.category === 'permissions') {
      const status = item.requestStatus || 'PENDING';

      const badgeStyle =
        status === 'APPROVED'
          ? styles.badgeApproved
          : status === 'REJECTED'
          ? styles.badgeRejected
          : styles.badgePending;

      const textStyle =
        status === 'APPROVED'
          ? styles.badgeApprovedText
          : status === 'REJECTED'
          ? styles.badgeRejectedText
          : styles.badgePendingText;

      const durLabel =
        item.approvedDurationMinutes === 60
          ? '1h'
          : item.approvedDurationMinutes === 120
          ? '2h'
          : item.approvedDurationMinutes
          ? `${item.approvedDurationMinutes}m`
          : '';

      const badgeLabel =
        status === 'APPROVED'
          ? item.approvalType === 'PERMANENT'
            ? 'APPROVED • ∞'
            : durLabel
            ? `APPROVED • ${durLabel}`
            : 'APPROVED'
          : status;

      return (
        <View style={[styles.badge, badgeStyle]}>
          <Text style={[textStyle, { fontSize: rFont(10, screenWidth) }]}>
            {badgeLabel}
          </Text>
        </View>
      );
    }

    return (
      <View style={[styles.badge, styles.badgeDevice]}>
        <Text
          style={[styles.badgeDeviceText, { fontSize: rFont(10, screenWidth) }]}
        >
          DEVICE
        </Text>
      </View>
    );
  };

  // ------------------------------------------------
  // ALERT CARD
  // ------------------------------------------------

  const renderItem = ({ item }: { item: UnifiedAlertItem }) => {
    const isPendingPermission =
      item.category === 'permissions' && item.requestStatus === 'PENDING';
    const isBusy = Boolean(item.requestId && respondingId === item.requestId);

    return (
      <View
        style={[
          styles.card,
          {
            padding: rScale(isSmallScreen ? 13 : 16, screenWidth),
          },
          isPendingPermission && styles.cardPendingHighlight,
          item.isRead && item.category === 'device' && styles.cardMuted,
        ]}
      >
        {/* Card Header */}
        <View style={styles.cardHeader}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => {
              if (item.category === 'device') {
                handleMarkDeviceEventRead(item.id);
              }
              if (
                (item.requestType as string) === 'WEBSITE_ACCESS' &&
                deviceObj
              ) {
                navigation.navigate('WebsiteRestrictions', {
                  device: deviceObj as any,
                });
                return;
              }
              if (
                item.packageName &&
                (item.requestType as string) !== 'WEBSITE_ACCESS'
              ) {
                const allApps = [
                  ...(Array.isArray(deviceObj?.installedApps)
                    ? deviceObj.installedApps
                    : []),
                  ...(Array.isArray(deviceObj?.uninstalledApps)
                    ? deviceObj.uninstalledApps
                    : []),
                ];
                const matched = allApps.find(
                  (a: any) => a.packageName === item.packageName,
                );
                const appPayload: any = matched || {
                  packageName: item.packageName,
                  appName: item.appName || item.packageName,
                  appIconUrl: item.appIconUrl || null,
                };
                navigation.navigate('AppDetailUsage', {
                  device: deviceObj as any,
                  app: appPayload,
                  isAlwaysAllowed: Array.isArray(deviceObj?.alwaysAllowedPackages)
                    ? deviceObj.alwaysAllowedPackages.includes(item.packageName)
                    : false,
                  isBlocked: Array.isArray(deviceObj?.blockedPackages)
                    ? deviceObj.blockedPackages.includes(item.packageName)
                    : false,
                });
              }
            }}
            style={styles.titleRow}
          >
            {renderCategoryIcon(item)}

            <View style={styles.titleContentCol}>
              <View style={styles.titleInlineRow}>
                <Text
                  style={[
                    styles.cardTitle,
                    { fontSize: rFont(15, screenWidth) },
                  ]}
                  numberOfLines={2}
                >
                  {item.title}
                </Text>
                {!item.isRead && (
                  <View
                    style={[
                      styles.dot,
                      isPendingPermission
                        ? styles.dotCritical
                        : styles.dotWarning,
                    ]}
                  />
                )}
              </View>

              <Text
                style={[
                  styles.cardDescription,
                  {
                    fontSize: rFont(13, screenWidth),
                    lineHeight: rFont(19, screenWidth),
                  },
                ]}
              >
                {item.description}
              </Text>
            </View>
          </TouchableOpacity>

          {renderRightBadge(item)}
        </View>

        {/* Package Pill & Live Temporary Access Countdown */}
        {item.packageName ||
        (item.requestStatus === 'APPROVED' &&
          item.approvalType === 'TEMPORARY' &&
          item.expiresAt) ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 6,
            }}
          >
            {item.packageName ? (
              <View style={styles.packagePill}>
                <Text
                  style={[
                    styles.packageTag,
                    { fontSize: rFont(11, screenWidth) },
                  ]}
                  numberOfLines={1}
                >
                  {item.packageName}
                </Text>
              </View>
            ) : (
              <View />
            )}

            {item.requestStatus === 'APPROVED' &&
              item.approvalType === 'TEMPORARY' &&
              item.expiresAt &&
              (() => {
                const expiresMs = new Date(item.expiresAt).getTime();
                const diffSec = Math.floor((expiresMs - nowEpochMs) / 1000);
                if (diffSec > 0) {
                  const m = Math.floor(diffSec / 60);
                  const s = diffSec % 60;
                  return (
                    <View
                      style={{
                        backgroundColor: '#D1FAE5',
                        paddingHorizontal: 9,
                        paddingVertical: 3,
                        borderRadius: 8,
                      }}
                    >
                      <Text
                        style={{
                          color: '#047857',
                          fontSize: rFont(11, screenWidth),
                          fontWeight: '800',
                        }}
                      >
                        ⏱ {String(m).padStart(2, '0')}:
                        {String(s).padStart(2, '0')} remaining
                      </Text>
                    </View>
                  );
                }
                return (
                  <View
                    style={{
                      backgroundColor: '#FEE2E2',
                      paddingHorizontal: 9,
                      paddingVertical: 3,
                      borderRadius: 8,
                    }}
                  >
                    <Text
                      style={{
                        color: '#DC2626',
                        fontSize: rFont(11, screenWidth),
                        fontWeight: '700',
                      }}
                    >
                      🔒 Expired • Block Restored
                    </Text>
                  </View>
                );
              })()}
          </View>
        ) : null}

        {/* Footer */}
        <View
          style={[styles.cardFooter, isSmallScreen && styles.cardFooterSmall]}
        >
          <Text
            style={[
              styles.metaText,
              { fontSize: rFont(11.5, screenWidth) },
              isSmallScreen && styles.metaTextSmall,
            ]}
            numberOfLines={1}
          >
            {item.deviceName} • {item.timestamp}
          </Text>

          {/* Approve / Reject (or Allow / Block / Flag for WEBSITE_ACCESS) */}
          {isPendingPermission && item.requestId && (
            item.requestType === 'WEBSITE_ACCESS' ? (
              <View
                style={[
                  styles.decisionRow,
                  isSmallScreen && styles.decisionRowSmall,
                ]}
              >
                <TouchableOpacity
                  activeOpacity={0.8}
                  disabled={isBusy}
                  onPress={() =>
                    handleRespondToRequest(
                      item.requestId!,
                      'REJECTED',
                      'PERMANENT',
                      15,
                      'BLOCK',
                    )
                  }
                  style={[
                    styles.rejectButton,
                    {
                      paddingHorizontal: rScale(11, screenWidth),
                      paddingVertical: rScale(7, screenWidth),
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.rejectButtonText,
                      { fontSize: rFont(12, screenWidth) },
                    ]}
                  >
                    Block
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.8}
                  disabled={isBusy}
                  onPress={() =>
                    handleRespondToRequest(
                      item.requestId!,
                      'REJECTED',
                      'PERMANENT',
                      15,
                      'FLAG',
                    )
                  }
                  style={[
                    styles.rejectButton,
                    {
                      backgroundColor: '#FEF3C7',
                      borderColor: '#FDE68A',
                      paddingHorizontal: rScale(11, screenWidth),
                      paddingVertical: rScale(7, screenWidth),
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.rejectButtonText,
                      {
                        color: '#B45309',
                        fontSize: rFont(12, screenWidth),
                      },
                    ]}
                  >
                    Flag
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.8}
                  disabled={isBusy}
                  onPress={() =>
                    handleRespondToRequest(
                      item.requestId!,
                      'APPROVED',
                      'PERMANENT',
                      15,
                      'ALLOW',
                    )
                  }
                  style={[
                    styles.approveButton,
                    {
                      paddingHorizontal: rScale(12, screenWidth),
                      paddingVertical: rScale(7, screenWidth),
                    },
                  ]}
                >
                  {isBusy ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text
                      style={[
                        styles.approveButtonText,
                        { fontSize: rFont(12, screenWidth) },
                      ]}
                    >
                      Allow
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            ) : (
            <View
              style={[
                styles.decisionRow,
                isSmallScreen && styles.decisionRowSmall,
              ]}
            >
              <TouchableOpacity
                activeOpacity={0.8}
                disabled={isBusy}
                onPress={() =>
                  handleRespondToRequest(item.requestId!, 'REJECTED')
                }
                style={[
                  styles.rejectButton,
                  {
                    paddingHorizontal: rScale(13, screenWidth),
                    paddingVertical: rScale(7, screenWidth),
                  },
                ]}
              >
                <Text
                  style={[
                    styles.rejectButtonText,
                    { fontSize: rFont(12, screenWidth) },
                  ]}
                >
                  Reject
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.8}
                disabled={isBusy}
                onPress={() => {
                  if (item.requestType === 'APP_UNINSTALL') {
                    // For APP_UNINSTALL, directly grant the 10-minute temporary package uninstall window
                    handleRespondToRequest(
                      item.requestId!,
                      'APPROVED',
                      'TEMPORARY',
                      10,
                    );
                  } else {
                    setApprovalModalReqId(item.requestId!);
                    setSelectedApprovalType('TEMPORARY');
                    setSelectedDurationMinutes(15);
                  }
                }}
                style={[
                  styles.approveButton,
                  {
                    paddingHorizontal: rScale(14, screenWidth),
                    paddingVertical: rScale(7, screenWidth),
                  },
                ]}
              >
                {isBusy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text
                    style={[
                      styles.approveButtonText,
                      { fontSize: rFont(12, screenWidth) },
                    ]}
                  >
                    Approve
                  </Text>
                )}
              </TouchableOpacity>
            </View>
            )
          )}
        </View>
      </View>
    );
  };

  // ------------------------------------------------
  // FILTER TABS
  // ------------------------------------------------

  const tabs = [
    { key: 'all' as const, label: 'All', count: counts.all },
    { key: 'device' as const, label: 'Device Events', count: counts.device },
    {
      key: 'permissions' as const,
      label: 'App Access Requests',
      count: counts.permissions,
    },
  ];

  // ==================================================
  // UI
  // ==================================================

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right']}>
      <StatusBar barStyle="dark-content" />

      {/* ============================================
          HEADER
      ============================================ */}
      <View
        style={[
          styles.topBar,
          {
            paddingTop: topInset + rScale(10, screenWidth),
            paddingBottom: rScale(14, screenWidth),
            paddingHorizontal: hPad,
          },
        ]}
      >
        <View
          style={[
            styles.headerInner,
            contentMaxWidth
              ? {
                  maxWidth: contentMaxWidth,
                  alignSelf: 'center',
                }
              : null,
          ]}
        >
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => navigation.goBack()}
            style={[
              styles.backButton,
              {
                width: rScale(38, screenWidth),
                height: rScale(38, screenWidth),
                borderRadius: rScale(19, screenWidth),
              },
            ]}
          >
            <Text
              style={[
                styles.backButtonText,
                { fontSize: rFont(18, screenWidth) },
              ]}
            >
              ←
            </Text>
          </TouchableOpacity>

          <View style={styles.headerTextWrap}>
            <Text
              style={[styles.headerTitle, { fontSize: rFont(18, screenWidth) }]}
              numberOfLines={1}
            >
              Device Alerts
            </Text>
            <Text
              style={[
                styles.headerSubtitle,
                { fontSize: rFont(12, screenWidth) },
              ]}
              numberOfLines={1}
            >
              {counts.all} unread • {resolvedDeviceName}
            </Text>
          </View>

          <TouchableOpacity
            activeOpacity={0.8}
            disabled={counts.device === 0}
            onPress={handleMarkAllRead}
            style={[
              styles.readAllButton,
              {
                paddingHorizontal: rScale(12, screenWidth),
                paddingVertical: rScale(7, screenWidth),
              },
              counts.device === 0 && styles.disabledButton,
            ]}
          >
            <Text
              style={[styles.readAllText, { fontSize: rFont(12, screenWidth) }]}
            >
              Read all
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* ============================================
          FILTER TABS
      ============================================ */}
      <View
        style={[
          styles.tabsContainer,
          {
            paddingHorizontal: hPad,
            paddingTop: rScale(14, screenWidth),
            paddingBottom: rScale(6, screenWidth),
            maxWidth: contentMaxWidth,
            alignSelf: 'center',
          },
        ]}
      >
        {tabs.map(tab => {
          const isSelected = activeTab === tab.key;

          return (
            <TouchableOpacity
              key={tab.key}
              activeOpacity={0.8}
              onPress={() => setActiveTab(tab.key)}
              style={[
                styles.tab,
                {
                  paddingHorizontal: rScale(
                    isSmallScreen ? 10 : 13,
                    screenWidth,
                  ),
                  paddingVertical: rScale(8, screenWidth),
                },
                isSelected && styles.tabSelected,
              ]}
            >
              <Text
                style={[
                  styles.tabText,
                  {
                    fontSize: rFont(isSmallScreen ? 12 : 13, screenWidth),
                  },
                  isSelected && styles.tabTextSelected,
                ]}
                numberOfLines={1}
              >
                {tab.label}
              </Text>

              {tab.count > 0 && (
                <View
                  style={[
                    styles.countBadge,
                    isSelected && styles.countBadgeSelected,
                  ]}
                >
                  <Text
                    style={[
                      styles.countBadgeText,
                      { fontSize: rFont(11, screenWidth) },
                      isSelected && styles.countBadgeTextSelected,
                    ]}
                  >
                    {tab.count}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </View>

      {/* ============================================
          SUB HEADER
      ============================================ */}
      {visibleItems.length > 0 && (
        <View
          style={[
            styles.subHeader,
            {
              paddingHorizontal: hPad + 2,
              maxWidth: contentMaxWidth,
              alignSelf: 'center',
            },
          ]}
        >
          <Text
            style={[
              styles.subHeaderCount,
              { fontSize: rFont(12, screenWidth) },
            ]}
          >
            {visibleItems.length} {visibleItems.length === 1 ? 'item' : 'items'}
          </Text>

          {activeTab !== 'permissions' && deviceEvents.length > 0 && (
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={handleClearDeviceEvents}
            >
              <Text
                style={[
                  styles.clearAllText,
                  { fontSize: rFont(12, screenWidth) },
                ]}
              >
                Clear device events
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* ============================================
          LOADING / ALERT LIST
      ============================================ */}
      {loadingRequests && permissionRequests.length === 0 ? (
        <View style={styles.loaderWrap}>
          <ActivityIndicator size="large" color="#4F46E5" />
          <Text
            style={[styles.loadingText, { fontSize: rFont(13, screenWidth) }]}
          >
            Loading alerts...
          </Text>
        </View>
      ) : (
        <FlatList
          data={visibleItems}
          keyExtractor={item => item.id}
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.listContent,
            {
              paddingHorizontal: hPad,
              paddingTop: rScale(6, screenWidth),
              paddingBottom: bottomInset + rScale(24, screenWidth),
              maxWidth: contentMaxWidth,
              alignSelf: 'center',
            },
            visibleItems.length === 0 && styles.emptyList,
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchAppPermissionRequests(true)}
              colors={['#4F46E5']}
              tintColor="#4F46E5"
            />
          }
          ListEmptyComponent={
            <View
              style={[
                styles.emptyWrap,
                {
                  paddingHorizontal: rScale(24, screenWidth),
                  paddingVertical: isLandscape
                    ? rScale(30, screenWidth)
                    : rScale(72, screenWidth),
                },
              ]}
            >
              <View style={styles.emptyIconCircle}>
                <Text style={{ fontSize: rFont(24, screenWidth) }}>🔔</Text>
              </View>

              <Text
                style={[
                  styles.emptyTitle,
                  { fontSize: rFont(16, screenWidth) },
                ]}
              >
                {activeTab === 'permissions'
                  ? 'No app permission requests'
                  : 'No alerts available'}
              </Text>

              <Text
                style={[
                  styles.emptySubtitle,
                  { fontSize: rFont(13, screenWidth) },
                ]}
              >
                {activeTab === 'permissions'
                  ? 'App install, uninstall, and blocked app access requests from your child will appear here.'
                  : 'Device events and app permission requests will appear here.'}
              </Text>
            </View>
          }
        />
      )}

      {/* APPROVAL OPTIONS MODAL */}
      <Modal
        visible={Boolean(approvalModalReqId)}
        transparent
        animationType="fade"
        onRequestClose={() => setApprovalModalReqId(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            justifyContent: 'center',
            alignItems: 'center',
            paddingHorizontal: hPad,
          }}
        >
          <View
            style={{
              width: '100%',
              maxWidth: contentMaxWidth || 440,
              backgroundColor: '#FFFFFF',
              borderRadius: 22,
              padding: rScale(20, screenWidth),
            }}
          >
            <Text
              style={{
                color: '#0F172A',
                fontSize: rFont(17, screenWidth),
                fontWeight: '800',
                marginBottom: 12,
              }}
            >
              Approve App Access
            </Text>

            {/* Option A: Temporary Access */}
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => setSelectedApprovalType('TEMPORARY')}
              style={{
                padding: rScale(13, screenWidth),
                borderRadius: 14,
                borderWidth: 1.5,
                borderColor:
                  selectedApprovalType === 'TEMPORARY' ? '#4F46E5' : '#E2E8F0',
                backgroundColor:
                  selectedApprovalType === 'TEMPORARY'
                    ? '#EEF2FF'
                    : 'transparent',
                marginBottom: 12,
              }}
            >
              <Text
                style={{
                  color: '#0F172A',
                  fontSize: rFont(14.5, screenWidth),
                  fontWeight: '700',
                }}
              >
                ⏱ Option A: Temporary Access
              </Text>
              <Text
                style={{
                  color: '#64748B',
                  fontSize: rFont(12, screenWidth),
                  marginTop: 4,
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
                      { mins: 1, label: '1 minute' },
                      { mins: 15, label: '15 minutes' },
                      { mins: 30, label: '30 minutes' },
                      { mins: 60, label: '1 hour' },
                      { mins: 120, label: '2 hours' },
                    ] as const
                  ).map(opt => {
                    const active = selectedDurationMinutes === opt.mins;
                    return (
                      <TouchableOpacity
                        key={opt.mins}
                        onPress={() => setSelectedDurationMinutes(opt.mins)}
                        style={{
                          paddingHorizontal: 11,
                          paddingVertical: 7,
                          borderRadius: 10,
                          backgroundColor: active ? '#4F46E5' : '#E2E8F0',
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

            {/* Option B: Permanent Access */}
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
                marginBottom: 18,
              }}
            >
              <Text
                style={{
                  color: '#0F172A',
                  fontSize: rFont(14.5, screenWidth),
                  fontWeight: '700',
                }}
              >
                ∞ Option B: Permanent Access
              </Text>
              <Text
                style={{
                  color: '#64748B',
                  fontSize: rFont(12, screenWidth),
                  marginTop: 4,
                }}
              >
                Removes BLOCK and adds this app to Always Allowed (∞ Priority
                2).
              </Text>
            </TouchableOpacity>

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                onPress={() => setApprovalModalReqId(null)}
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
                disabled={Boolean(respondingId)}
                onPress={() => {
                  if (!approvalModalReqId) return;
                  handleRespondToRequest(
                    approvalModalReqId,
                    'APPROVED',
                    selectedApprovalType,
                    selectedDurationMinutes,
                  );
                }}
                style={{
                  flex: 1.4,
                  paddingVertical: 11,
                  borderRadius: 12,
                  backgroundColor:
                    selectedApprovalType === 'PERMANENT'
                      ? '#059669'
                      : '#4F46E5',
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

// ==================================================
// MODERN & CLEAN STYLES
// ==================================================

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },

  // HEADER
  topBar: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#EEF2F6',
    width: '100%',
  },

  headerInner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  backButton: {
    flexShrink: 0,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },

  backButtonText: {
    fontWeight: '600',
    color: '#0F172A',
  },

  headerTextWrap: {
    flex: 1,
    minWidth: 0,
    marginHorizontal: 12,
  },

  headerTitle: {
    fontWeight: '700',
    color: '#0F172A',
    letterSpacing: -0.2,
  },

  headerSubtitle: {
    color: '#64748B',
    marginTop: 2,
  },

  readAllButton: {
    flexShrink: 0,
    borderRadius: 10,
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
  },

  readAllText: {
    fontWeight: '600',
    color: '#4338CA',
  },

  disabledButton: {
    opacity: 0.4,
  },

  // TABS
  tabsContainer: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },

  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 6,
  },

  tabSelected: {
    backgroundColor: '#4F46E5',
    borderColor: '#4F46E5',
  },

  tabText: {
    fontWeight: '600',
    color: '#475569',
  },

  tabTextSelected: {
    color: '#FFFFFF',
  },

  countBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    backgroundColor: '#FEF2F2',
    alignItems: 'center',
    justifyContent: 'center',
  },

  countBadgeSelected: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },

  countBadgeText: {
    fontWeight: '700',
    color: '#DC2626',
  },

  countBadgeTextSelected: {
    color: '#FFFFFF',
  },

  // SUB HEADER
  subHeader: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    paddingVertical: 8,
  },

  subHeaderCount: {
    color: '#64748B',
    fontWeight: '500',
  },

  clearAllText: {
    fontWeight: '600',
    color: '#E11D48',
  },

  // LOADER
  loaderWrap: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
  },

  loadingText: {
    color: '#64748B',
    fontWeight: '500',
  },

  // LIST
  listContent: {
    width: '100%',
    gap: 12,
  },

  emptyList: {
    flexGrow: 1,
  },

  // CARD
  card: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },

  cardPendingHighlight: {
    borderColor: '#C7D2FE',
    backgroundColor: '#FFFFFF',
  },

  cardMuted: {
    backgroundColor: '#FAFCFF',
  },

  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },

  titleRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },

  iconBadgeBox: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 1,
  },

  titleContentCol: {
    flex: 1,
    minWidth: 0,
  },

  titleInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },

  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    flexShrink: 0,
  },

  dotCritical: {
    backgroundColor: '#4F46E5',
  },

  dotWarning: {
    backgroundColor: '#F59E0B',
  },

  cardTitle: {
    flexShrink: 1,
    fontWeight: '700',
    color: '#0F172A',
    letterSpacing: -0.15,
  },

  // BADGES
  badge: {
    flexShrink: 0,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },

  badgePending: {
    backgroundColor: '#FEF3C7',
  },

  badgePendingText: {
    fontWeight: '700',
    color: '#B45309',
    letterSpacing: 0.3,
  },

  badgeApproved: {
    backgroundColor: '#DCFCE7',
  },

  badgeApprovedText: {
    fontWeight: '700',
    color: '#15803D',
    letterSpacing: 0.3,
  },

  badgeRejected: {
    backgroundColor: '#FFE4E6',
  },

  badgeRejectedText: {
    fontWeight: '700',
    color: '#BE123C',
    letterSpacing: 0.3,
  },

  badgeDevice: {
    backgroundColor: '#E0F2FE',
  },

  badgeDeviceText: {
    fontWeight: '700',
    color: '#0369A1',
    letterSpacing: 0.3,
  },

  // DESCRIPTION & PACKAGE
  cardDescription: {
    color: '#475569',
    marginTop: 4,
  },

  packagePill: {
    alignSelf: 'flex-start',
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 4,
    marginTop: 10,
  },

  packageTag: {
    color: '#475569',
    fontWeight: '500',
  },

  // FOOTER
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },

  cardFooterSmall: {
    flexDirection: 'column',
    alignItems: 'flex-start',
  },

  metaText: {
    flex: 1,
    minWidth: 0,
    color: '#94A3B8',
    fontWeight: '500',
  },

  metaTextSmall: {
    width: '100%',
    flex: 0,
  },

  // DECISION BUTTONS
  decisionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: 8,
  },

  decisionRowSmall: {
    width: '100%',
    justifyContent: 'flex-end',
  },

  rejectButton: {
    backgroundColor: '#FFF1F2',
    borderWidth: 1,
    borderColor: '#FECDD3',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },

  rejectButtonText: {
    fontWeight: '600',
    color: '#E11D48',
  },

  approveButton: {
    minWidth: 80,
    backgroundColor: '#4F46E5',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },

  approveButtonText: {
    fontWeight: '600',
    color: '#FFFFFF',
  },

  // EMPTY STATE
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },

  emptyTitle: {
    fontWeight: '700',
    color: '#0F172A',
    textAlign: 'center',
  },

  emptySubtitle: {
    color: '#64748B',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 20,
    maxWidth: 320,
  },
});

export default DeviceAlertsScreen;
