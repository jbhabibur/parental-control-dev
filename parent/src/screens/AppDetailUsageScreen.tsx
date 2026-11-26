import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Modal,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
  Alert,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import { ChildAppItem, ChildDeviceItem } from './AppManagementScreen';
import { AppLimitRulePayload } from './AppLimitsScreen';
import apiClient from '../api/client';
import { socket } from '../services/socketService';

type DateRangeTab = 'TODAY' | 'YESTERDAY' | 'CUSTOM';

export interface HourlyUsagePoint {
  label: string;
  minutes: number;
}

export interface AppUsageSession {
  id: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
}

export interface AppUsageStatsResponse {
  totalMinutes: number;
  dailyAverageMinutes: number;
  launchCount: number;
  lastUsedAt: string | null;
  hourlyBreakdown: HourlyUsagePoint[];
  sessions: AppUsageSession[];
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

const formatDuration = (mins: number) => {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h 0m`;
  return `${m}m`;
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

const AppDetailUsageScreen: React.FC<Props> = ({ route, navigation }) => {
  const { width: screenWidth } = useWindowDimensions();

  const isSmallScreen = screenWidth < 360;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 640 : undefined;
  const hPad = rScale(isSmallScreen ? 12 : 16, screenWidth);

  const device = route.params?.device as ChildDeviceItem;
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

  const [selectedTab, setSelectedTab] = useState<DateRangeTab>('TODAY');
  const [customDate, setCustomDate] = useState<Date>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 2);
    return d;
  });
  const [isCalendarVisible, setIsCalendarVisible] = useState(false);

  const [loading, setLoading] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [updatingPolicy, setUpdatingPolicy] = useState<boolean>(false);
  const [usageData, setUsageData] = useState<AppUsageStatsResponse>({
    totalMinutes: 0,
    dailyAverageMinutes: 0,
    launchCount: 0,
    lastUsedAt: null,
    hourlyBreakdown: DEFAULT_HOURLY_SLOTS,
    sessions: [],
  });

  const recentCalendarDays = useMemo(() => {
    const days: Date[] = [];
    for (let i = 0; i < 14; i++) {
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

  const fetchAppUsageDetails = useCallback(
    async (isPullRefresh = false) => {
      if (!device?.id || !app?.packageName) return;
      try {
        if (isPullRefresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }

        const dateParam = formatDateIso(resolvedDate);
        const [usageRes, mgmtRes] = await Promise.all([
          apiClient.get(
            `/app-management/${device.id}/usage/${encodeURIComponent(
              app.packageName,
            )}`,
            { params: { date: dateParam, range: selectedTab } },
          ),
          apiClient.get(`/app-management/${device.id}`).catch(() => null),
        ]);

        if (usageRes.data?.success && usageRes.data?.data) {
          setUsageData({
            totalMinutes: usageRes.data.data.totalMinutes ?? 0,
            dailyAverageMinutes: usageRes.data.data.dailyAverageMinutes ?? 0,
            launchCount: usageRes.data.data.launchCount ?? 0,
            lastUsedAt: usageRes.data.data.lastUsedAt ?? null,
            hourlyBreakdown:
              Array.isArray(usageRes.data.data.hourlyBreakdown) &&
              usageRes.data.data.hourlyBreakdown.length > 0
                ? usageRes.data.data.hourlyBreakdown
                : DEFAULT_HOURLY_SLOTS,
            sessions: Array.isArray(usageRes.data.data.sessions)
              ? usageRes.data.data.sessions
              : [],
          });
        }

        if (mgmtRes?.data?.success && mgmtRes?.data?.data) {
          const {
            blockedPackages,
            alwaysAllowedPackages,
            allowedPackages,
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

          if (isSystemOrDialer || allowedNow) {
            setIsBlocked(false);
          } else if (Array.isArray(blockedPackages)) {
            setIsBlocked(blockedPackages.includes(app.packageName));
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
      } catch {
        setUsageData({
          totalMinutes: 0,
          dailyAverageMinutes: 0,
          launchCount: 0,
          lastUsedAt: null,
          hourlyBreakdown: DEFAULT_HOURLY_SLOTS,
          sessions: [],
        });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [device?.id, app?.packageName, resolvedDate, selectedTab, isSystemOrDialer],
  );

  useEffect(() => {
    fetchAppUsageDetails();
  }, [fetchAppUsageDetails]);

  useEffect(() => {
    if (!socket || !device?.id) return;

    const handleUsageSynced = (payload: { deviceId?: string }) => {
      if (payload?.deviceId === device.id && selectedTab === 'TODAY') {
        fetchAppUsageDetails(true);
      }
    };

    const handleAppsUpdated = (payload: { deviceId?: string }) => {
      if (payload?.deviceId === device.id) {
        fetchAppUsageDetails(true);
      }
    };

    socket.on('parent:usage_synced', handleUsageSynced);
    socket.on('parent:apps_updated', handleAppsUpdated);
    return () => {
      socket.off('parent:usage_synced', handleUsageSynced);
      socket.off('parent:apps_updated', handleAppsUpdated);
    };
  }, [device?.id, selectedTab, fetchAppUsageDetails]);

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

  const maxChartMinutes = useMemo(() => {
    const maxVal = Math.max(
      ...usageData.hourlyBreakdown.map(item => item.minutes),
      30,
    );
    return Math.ceil(maxVal / 15) * 15;
  }, [usageData.hourlyBreakdown]);

  const statusBadge = useMemo(() => {
    if (isSystemOrDialer) {
      return {
        label: 'Emergency / System',
        bg: '#D1FAE5',
        color: '#059669',
        icon: '🛡',
      };
    }
    if (isAlwaysAllowed) {
      return {
        label: 'Always Allowed',
        bg: '#D1FAE5',
        color: '#059669',
        icon: '∞',
      };
    }
    if (isBlocked) {
      return {
        label: 'Blocked',
        bg: '#FEE2E2',
        color: '#DC2626',
        icon: '🚫',
      };
    }
    if (activeLimitRule) {
      return {
        label: 'Time Limited',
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
  }, [isSystemOrDialer, isBlocked, isAlwaysAllowed, activeLimitRule]);

  const avatarSize = rScale(isSmallScreen ? 46 : 54, screenWidth);
  const barWidth = rScale(isSmallScreen ? 10 : 14, screenWidth);

  return (
    <SafeAreaView style={styles.container}>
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
          App Usage Details
        </Text>
        <View style={styles.headerSpacer} />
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
            onRefresh={() => fetchAppUsageDetails(true)}
            colors={['#2563EB']}
            tintColor="#2563EB"
          />
        }
      >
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
                borderRadius: rScale(15, screenWidth),
                marginRight: rScale(14, screenWidth),
              },
            ]}
          >
            <Text
              style={[
                styles.appAvatarLetter,
                { fontSize: rFont(24, screenWidth) },
              ]}
            >
              {app?.appName ? app.appName.charAt(0).toUpperCase() : '?'}
            </Text>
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
                    fontSize: rFont(12, screenWidth),
                  },
                ]}
              >
                {statusBadge.icon} {statusBadge.label}
              </Text>
            </View>
          </View>
        </View>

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
              {/* Priority 2: Always Allowed Button (Disabled if Blocked or App Limit is active) */}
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

              {/* Priority 3: Blocked Button (Disabled if Always Allowed or App Limit is active) */}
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

              {/* Priority 4: App Limit Button (Disabled if Always Allowed or Blocked is active) */}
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

        <View style={styles.dateSegmentBar}>
          <TouchableOpacity
            style={[
              styles.dateTab,
              { paddingVertical: rScale(8, screenWidth) },
              selectedTab === 'TODAY' && styles.dateTabActive,
            ]}
            onPress={() => setSelectedTab('TODAY')}
          >
            <Text
              style={[
                styles.dateTabText,
                { fontSize: rFont(isSmallScreen ? 12 : 13.5, screenWidth) },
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
            onPress={() => setSelectedTab('YESTERDAY')}
          >
            <Text
              style={[
                styles.dateTabText,
                { fontSize: rFont(isSmallScreen ? 12 : 13.5, screenWidth) },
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
              selectedTab === 'CUSTOM' && styles.dateTabActive,
            ]}
            onPress={() => {
              setSelectedTab('CUSTOM');
              setIsCalendarVisible(true);
            }}
          >
            <Text
              style={[
                styles.dateTabText,
                { fontSize: rFont(isSmallScreen ? 12 : 13.5, screenWidth) },
                selectedTab === 'CUSTOM' && styles.dateTabTextActive,
              ]}
              numberOfLines={1}
            >
              {selectedTab === 'CUSTOM'
                ? customDate.toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                  })
                : 'Customize'}
            </Text>
          </TouchableOpacity>
        </View>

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
                Screen Time • {formatDisplayDate(resolvedDate)}
              </Text>
              <Text
                style={[
                  styles.totalDurationHero,
                  { fontSize: rFont(28, screenWidth) },
                ]}
              >
                {formatDuration(usageData.totalMinutes)}
              </Text>
            </View>

            {selectedTab === 'CUSTOM' && (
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
            )}
          </View>

          {loading ? (
            <View
              style={[styles.chartLoader, { height: rScale(150, screenWidth) }]}
            >
              <ActivityIndicator color="#2563EB" />
            </View>
          ) : (
            <View
              style={[
                styles.chartContainer,
                { height: rScale(155, screenWidth) },
              ]}
            >
              <View style={styles.yAxisColumn}>
                <Text
                  style={[
                    styles.axisLabel,
                    { fontSize: rFont(10.5, screenWidth) },
                  ]}
                >
                  {maxChartMinutes}m
                </Text>
                <Text
                  style={[
                    styles.axisLabel,
                    { fontSize: rFont(10.5, screenWidth) },
                  ]}
                >
                  {Math.round(maxChartMinutes / 2)}m
                </Text>
                <Text
                  style={[
                    styles.axisLabel,
                    { fontSize: rFont(10.5, screenWidth) },
                  ]}
                >
                  0m
                </Text>
              </View>

              <View style={styles.barsArea}>
                {usageData.hourlyBreakdown.map((point, idx) => {
                  const heightPercent = Math.min(
                    100,
                    Math.round((point.minutes / maxChartMinutes) * 100),
                  );
                  return (
                    <View key={idx} style={styles.barColumn}>
                      <Text
                        style={[
                          styles.barTopValue,
                          { fontSize: rFont(9.5, screenWidth) },
                        ]}
                        numberOfLines={1}
                      >
                        {point.minutes > 0 ? `${point.minutes}m` : ''}
                      </Text>
                      <View
                        style={[
                          styles.barTrack,
                          {
                            width: barWidth,
                            height: rScale(105, screenWidth),
                            borderRadius: barWidth / 2,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.barFill,
                            {
                              height: `${Math.max(
                                heightPercent,
                                point.minutes > 0 ? 6 : 2,
                              )}%`,
                              backgroundColor:
                                point.minutes > 0 ? '#3B66F5' : '#E5E7EB',
                              borderRadius: barWidth / 2,
                            },
                          ]}
                        />
                      </View>
                      <Text
                        style={[
                          styles.xAxisLabel,
                          {
                            fontSize: rFont(
                              isSmallScreen ? 8.5 : 10,
                              screenWidth,
                            ),
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {point.label}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>
          )}
        </View>

        <View
          style={[
            styles.metricsRow,
            { flexDirection: isSmallScreen ? 'column' : 'row' },
          ]}
        >
          <View
            style={[styles.metricBox, { padding: rScale(14, screenWidth) }]}
          >
            <Text
              style={[
                styles.metricLabel,
                { fontSize: rFont(12.5, screenWidth) },
              ]}
            >
              App Opens
            </Text>
            <Text
              style={[styles.metricValue, { fontSize: rFont(20, screenWidth) }]}
            >
              {usageData.launchCount}x
            </Text>
          </View>

          <View
            style={[styles.metricBox, { padding: rScale(14, screenWidth) }]}
          >
            <Text
              style={[
                styles.metricLabel,
                { fontSize: rFont(12.5, screenWidth) },
              ]}
            >
              Daily Average
            </Text>
            <Text
              style={[styles.metricValue, { fontSize: rFont(20, screenWidth) }]}
            >
              {formatDuration(usageData.dailyAverageMinutes)}
            </Text>
          </View>
        </View>

        <Text
          style={[styles.sectionTitle, { fontSize: rFont(13.5, screenWidth) }]}
        >
          App Details & Restrictions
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
              Restriction Rule
            </Text>
            <Text
              style={[styles.detailVal, { fontSize: rFont(14, screenWidth) }]}
            >
              {isSystemOrDialer
                ? 'Emergency / Dialer (Always Allowed)'
                : isAlwaysAllowed
                ? 'Always Allowed (Exempt)'
                : isBlocked
                ? 'Blocked'
                : activeLimitRule
                ? activeLimitRule.limitType === 'DOWNTIME'
                  ? `Downtime (${activeLimitRule.downtimeStart} - ${activeLimitRule.downtimeEnd})`
                  : `Daily Limit (${formatDuration(
                      activeLimitRule.limitType === 'INDIVIDUAL_TIME'
                        ? activeLimitRule.individualLimits?.[app.packageName] ||
                            activeLimitRule.totalMinutes
                        : activeLimitRule.totalMinutes,
                    )})`
                : 'Unblocked'}
            </Text>
          </View>
        </View>

        <Text
          style={[styles.sectionTitle, { fontSize: rFont(13.5, screenWidth) }]}
        >
          Usage Sessions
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
            usageData.sessions.map((session, idx) => (
              <View key={session.id}>
                {idx > 0 && <View style={styles.divider} />}
                <View style={styles.sessionRow}>
                  <View style={styles.flexShrinkWrap}>
                    <Text
                      style={[
                        styles.sessionTime,
                        { fontSize: rFont(14.5, screenWidth) },
                      ]}
                      numberOfLines={1}
                    >
                      {session.startTime} – {session.endTime}
                    </Text>
                    <Text
                      style={[
                        styles.sessionDevice,
                        { fontSize: rFont(12, screenWidth) },
                      ]}
                      numberOfLines={1}
                    >
                      {device?.deviceName || 'Child Device'}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.sessionDur,
                      { fontSize: rFont(14, screenWidth) },
                    ]}
                  >
                    {formatDuration(session.durationMinutes)}
                  </Text>
                </View>
              </View>
            ))
          )}
        </View>
      </ScrollView>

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
              Choose a day from the last 14 days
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
  },
  headerSpacer: {
    width: 28,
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
    marginBottom: 16,
    gap: 8,
  },
  cardSubLabel: {
    color: '#6B7280',
    fontWeight: '500',
  },
  totalDurationHero: {
    fontWeight: '800',
    color: '#111827',
    marginTop: 2,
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
  chartLoader: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  chartContainer: {
    flexDirection: 'row',
    paddingTop: 8,
  },
  yAxisColumn: {
    justifyContent: 'space-between',
    paddingBottom: 20,
    marginRight: 8,
  },
  axisLabel: {
    color: '#9CA3AF',
  },
  barsArea: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  barColumn: {
    flex: 1,
    alignItems: 'center',
  },
  barTopValue: {
    color: '#4B5563',
    fontWeight: '600',
    marginBottom: 4,
    height: 13,
  },
  barTrack: {
    backgroundColor: '#F3F4F6',
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  barFill: {
    width: '100%',
  },
  xAxisLabel: {
    color: '#6B7280',
    marginTop: 6,
  },
  metricsRow: {
    gap: 12,
    marginBottom: 14,
  },
  metricBox: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
  },
  metricLabel: {
    color: '#6B7280',
    fontWeight: '500',
  },
  metricValue: {
    fontWeight: '700',
    color: '#111827',
    marginTop: 4,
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
    maxWidth: '60%',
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
    paddingVertical: 10,
    gap: 10,
  },
  sessionTime: {
    fontWeight: '600',
    color: '#111827',
  },
  sessionDevice: {
    color: '#6B7280',
    marginTop: 2,
  },
  sessionDur: {
    fontWeight: '700',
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
