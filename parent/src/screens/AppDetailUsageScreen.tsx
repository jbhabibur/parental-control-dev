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
  const device = route.params?.device as ChildDeviceItem;
  const app = route.params?.app as ChildAppItem;

  const [isBlocked, setIsBlocked] = useState<boolean>(
    Boolean(route.params?.isBlocked),
  );
  const [isAlwaysAllowed, setIsAlwaysAllowed] = useState<boolean>(
    Boolean(route.params?.isAlwaysAllowed),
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
  const [usageData, setUsageData] = useState<AppUsageStatsResponse>({
    totalMinutes: 0,
    dailyAverageMinutes: 0,
    launchCount: 0,
    lastUsedAt: null,
    hourlyBreakdown: DEFAULT_HOURLY_SLOTS,
    sessions: [],
  });

  // Generate last 14 days for the Customize Calendar Picker
  const recentCalendarDays = useMemo(() => {
    const days: Date[] = [];
    for (let i = 0; i < 14; i++) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      days.push(d);
    }
    return days;
  }, []);

  // Resolve active target date based on selected tab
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

  // Fetch usage telemetry & live restriction state from backend API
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

        // Sync latest block / always-allowed / active time limit rule dynamically
        if (mgmtRes?.data?.success && mgmtRes?.data?.data) {
          const { blockedPackages, allowedPackages, appLimitRules } =
            mgmtRes.data.data;

          if (Array.isArray(blockedPackages)) {
            setIsBlocked(blockedPackages.includes(app.packageName));
          }
          if (Array.isArray(allowedPackages)) {
            setIsAlwaysAllowed(allowedPackages.includes(app.packageName));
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
        // Fallback clean empty state when no telemetry has been synced yet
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
    [device?.id, app?.packageName, resolvedDate, selectedTab],
  );

  useEffect(() => {
    fetchAppUsageDetails();
  }, [fetchAppUsageDetails]);

  // Listen for real-time usage syncs from the child device via Socket.IO
  useEffect(() => {
    if (!socket || !device?.id) return;

    const handleUsageSynced = (payload: { deviceId?: string }) => {
      if (payload?.deviceId === device.id && selectedTab === 'TODAY') {
        fetchAppUsageDetails(true);
      }
    };

    socket.on('parent:usage_synced', handleUsageSynced);
    return () => {
      socket.off('parent:usage_synced', handleUsageSynced);
    };
  }, [device?.id, selectedTab, fetchAppUsageDetails]);

  // Calculate max value for dynamic chart scaling
  const maxChartMinutes = useMemo(() => {
    const maxVal = Math.max(
      ...usageData.hourlyBreakdown.map(item => item.minutes),
      30,
    );
    return Math.ceil(maxVal / 15) * 15;
  }, [usageData.hourlyBreakdown]);

  const statusBadge = useMemo(() => {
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
    if (isAlwaysAllowed) {
      return {
        label: 'Always Allowed',
        bg: '#D1FAE5',
        color: '#059669',
        icon: '∞',
      };
    }
    return {
      label: 'Standard Access',
      bg: '#EFF6FF',
      color: '#2563EB',
      icon: '✓',
    };
  }, [isBlocked, isAlwaysAllowed, activeLimitRule]);

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.iconBtn}
        >
          <Text style={styles.backArrow}>←</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          App Usage Details
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => fetchAppUsageDetails(true)}
            colors={['#2563EB']}
            tintColor="#2563EB"
          />
        }
      >
        {/* 1. App Identity & Current Rule Status Card */}
        <View style={styles.appProfileCard}>
          <View style={styles.appAvatar}>
            <Text style={styles.appAvatarLetter}>
              {app?.appName ? app.appName.charAt(0).toUpperCase() : '?'}
            </Text>
          </View>

          <View style={styles.appProfileInfo}>
            <Text style={styles.appName} numberOfLines={1}>
              {app?.appName || 'Unknown App'}
            </Text>
            <Text style={styles.packageText} numberOfLines={1}>
              {app?.packageName}
            </Text>

            <View
              style={[styles.statusPill, { backgroundColor: statusBadge.bg }]}
            >
              <Text style={[styles.statusText, { color: statusBadge.color }]}>
                {statusBadge.icon} {statusBadge.label}
              </Text>
            </View>
          </View>
        </View>

        {/* 2. Date Filter Bar: Today | Yesterday | Customize */}
        <View style={styles.dateSegmentBar}>
          <TouchableOpacity
            style={[
              styles.dateTab,
              selectedTab === 'TODAY' && styles.dateTabActive,
            ]}
            onPress={() => setSelectedTab('TODAY')}
          >
            <Text
              style={[
                styles.dateTabText,
                selectedTab === 'TODAY' && styles.dateTabTextActive,
              ]}
            >
              Today
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.dateTab,
              selectedTab === 'YESTERDAY' && styles.dateTabActive,
            ]}
            onPress={() => setSelectedTab('YESTERDAY')}
          >
            <Text
              style={[
                styles.dateTabText,
                selectedTab === 'YESTERDAY' && styles.dateTabTextActive,
              ]}
            >
              Yesterday
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.dateTab,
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
                selectedTab === 'CUSTOM' && styles.dateTabTextActive,
              ]}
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

        {/* 3. Usage Chart Card */}
        <View style={styles.card}>
          <View style={styles.chartHeaderRow}>
            <View>
              <Text style={styles.cardSubLabel}>
                Screen Time • {formatDisplayDate(resolvedDate)}
              </Text>
              <Text style={styles.totalDurationHero}>
                {formatDuration(usageData.totalMinutes)}
              </Text>
            </View>

            {selectedTab === 'CUSTOM' && (
              <TouchableOpacity
                style={styles.changeDateChip}
                onPress={() => setIsCalendarVisible(true)}
              >
                <Text style={styles.changeDateText}>📅 Change Date</Text>
              </TouchableOpacity>
            )}
          </View>

          {loading ? (
            <View style={styles.chartLoader}>
              <ActivityIndicator color="#2563EB" />
            </View>
          ) : (
            <View style={styles.chartContainer}>
              {/* Y-Axis Guidelines */}
              <View style={styles.yAxisColumn}>
                <Text style={styles.axisLabel}>{maxChartMinutes}m</Text>
                <Text style={styles.axisLabel}>
                  {Math.round(maxChartMinutes / 2)}m
                </Text>
                <Text style={styles.axisLabel}>0m</Text>
              </View>

              {/* Bars */}
              <View style={styles.barsArea}>
                {usageData.hourlyBreakdown.map((point, idx) => {
                  const heightPercent = Math.min(
                    100,
                    Math.round((point.minutes / maxChartMinutes) * 100),
                  );
                  return (
                    <View key={idx} style={styles.barColumn}>
                      <Text style={styles.barTopValue}>
                        {point.minutes > 0 ? `${point.minutes}m` : ''}
                      </Text>
                      <View style={styles.barTrack}>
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
                            },
                          ]}
                        />
                      </View>
                      <Text style={styles.xAxisLabel}>{point.label}</Text>
                    </View>
                  );
                })}
              </View>
            </View>
          )}
        </View>

        {/* 4. Key Usage Metrics Grid */}
        <View style={styles.metricsRow}>
          <View style={styles.metricBox}>
            <Text style={styles.metricLabel}>App Opens</Text>
            <Text style={styles.metricValue}>{usageData.launchCount}x</Text>
          </View>

          <View style={styles.metricBox}>
            <Text style={styles.metricLabel}>Daily Average</Text>
            <Text style={styles.metricValue}>
              {formatDuration(usageData.dailyAverageMinutes)}
            </Text>
          </View>
        </View>

        {/* 5. App Metadata & Active Limit Info */}
        <Text style={styles.sectionTitle}>App Details & Restrictions</Text>
        <View style={styles.card}>
          <View style={styles.detailRow}>
            <Text style={styles.detailKey}>Installed On</Text>
            <Text style={styles.detailVal}>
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
            <Text style={styles.detailKey}>Last Active</Text>
            <Text style={styles.detailVal}>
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
            <Text style={styles.detailKey}>Restriction Rule</Text>
            <Text style={styles.detailVal}>
              {activeLimitRule
                ? activeLimitRule.limitType === 'DOWNTIME'
                  ? `Downtime (${activeLimitRule.downtimeStart} - ${activeLimitRule.downtimeEnd})`
                  : `Daily Limit (${formatDuration(
                      activeLimitRule.limitType === 'INDIVIDUAL_TIME'
                        ? activeLimitRule.individualLimits?.[app.packageName] ||
                            activeLimitRule.totalMinutes
                        : activeLimitRule.totalMinutes,
                    )})`
                : isBlocked
                ? 'Completely Blocked'
                : isAlwaysAllowed
                ? 'Exempt from Limits'
                : 'None'}
            </Text>
          </View>
        </View>

        {/* 6. Usage Timeline / Sessions */}
        <Text style={styles.sectionTitle}>Usage Sessions</Text>
        <View style={styles.card}>
          {usageData.sessions.length === 0 ? (
            <Text style={styles.emptySessionText}>
              No usage sessions recorded for {formatDisplayDate(resolvedDate)}.
            </Text>
          ) : (
            usageData.sessions.map((session, idx) => (
              <View key={session.id}>
                {idx > 0 && <View style={styles.divider} />}
                <View style={styles.sessionRow}>
                  <View>
                    <Text style={styles.sessionTime}>
                      {session.startTime} – {session.endTime}
                    </Text>
                    <Text style={styles.sessionDevice}>
                      {device?.deviceName || 'Child Device'}
                    </Text>
                  </View>
                  <Text style={styles.sessionDur}>
                    {formatDuration(session.durationMinutes)}
                  </Text>
                </View>
              </View>
            ))
          )}
        </View>
      </ScrollView>

      {/* ========================================== */}
      {/* CUSTOMIZE DATE PICKER MODAL                */}
      {/* ========================================== */}
      <Modal
        visible={isCalendarVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsCalendarVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.calendarCard}>
            <Text style={styles.calendarTitle}>Select Date</Text>
            <Text style={styles.calendarSubtitle}>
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
                        isSelected && styles.dateChipTextActive,
                      ]}
                    >
                      {dayObj.toLocaleDateString('en-US', { weekday: 'short' })}
                    </Text>
                    <Text
                      style={[
                        styles.dateChipNum,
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
              <Text style={styles.closeModalText}>Cancel</Text>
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  iconBtn: {
    padding: 4,
  },
  backArrow: {
    fontSize: 22,
    color: '#111827',
    fontWeight: '600',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
  },
  headerSpacer: {
    width: 28,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 32,
  },
  appProfileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
  },
  appAvatar: {
    width: 54,
    height: 54,
    borderRadius: 15,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  appAvatarLetter: {
    fontSize: 24,
    fontWeight: '800',
    color: '#2563EB',
  },
  appProfileInfo: {
    flex: 1,
  },
  appName: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
  },
  packageText: {
    fontSize: 12,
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
    fontSize: 12,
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
    paddingVertical: 8,
    borderRadius: 19,
    alignItems: 'center',
  },
  dateTabActive: {
    backgroundColor: '#FFFFFF',
    elevation: 1,
  },
  dateTabText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#6B7280',
  },
  dateTabTextActive: {
    color: '#2563EB',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
  },
  chartHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  cardSubLabel: {
    fontSize: 12.5,
    color: '#6B7280',
    fontWeight: '500',
  },
  totalDurationHero: {
    fontSize: 28,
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
    fontSize: 12,
    fontWeight: '600',
    color: '#2563EB',
  },
  chartLoader: {
    height: 150,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chartContainer: {
    flexDirection: 'row',
    height: 155,
    paddingTop: 8,
  },
  yAxisColumn: {
    justifyContent: 'space-between',
    paddingBottom: 20,
    marginRight: 8,
  },
  axisLabel: {
    fontSize: 10.5,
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
    fontSize: 9.5,
    color: '#4B5563',
    fontWeight: '600',
    marginBottom: 4,
    height: 13,
  },
  barTrack: {
    width: 14,
    height: 105,
    backgroundColor: '#F3F4F6',
    borderRadius: 7,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  barFill: {
    width: '100%',
    borderRadius: 7,
  },
  xAxisLabel: {
    fontSize: 10,
    color: '#6B7280',
    marginTop: 6,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 14,
  },
  metricBox: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
  },
  metricLabel: {
    fontSize: 12.5,
    color: '#6B7280',
    fontWeight: '500',
  },
  metricValue: {
    fontSize: 20,
    fontWeight: '700',
    color: '#111827',
    marginTop: 4,
  },
  sectionTitle: {
    fontSize: 13.5,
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
  },
  detailKey: {
    fontSize: 14,
    color: '#4B5563',
    fontWeight: '500',
  },
  detailVal: {
    fontSize: 14,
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
    fontSize: 13.5,
    paddingVertical: 12,
  },
  sessionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
  },
  sessionTime: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#111827',
  },
  sessionDevice: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  sessionDur: {
    fontSize: 14,
    fontWeight: '700',
    color: '#2563EB',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  calendarCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 20,
  },
  calendarTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
    textAlign: 'center',
  },
  calendarSubtitle: {
    fontSize: 12.5,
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
    width: '22%',
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
  },
  dateChipActive: {
    backgroundColor: '#2563EB',
  },
  dateChipDay: {
    fontSize: 11,
    color: '#6B7280',
    fontWeight: '600',
  },
  dateChipNum: {
    fontSize: 15,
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
    fontSize: 15,
    fontWeight: '600',
    color: '#6B7280',
  },
});

export default AppDetailUsageScreen;
