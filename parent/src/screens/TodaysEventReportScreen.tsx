import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  Image,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import apiClient from '../api/client';
import { socket } from '../services/socketService';

type Props = NativeStackScreenProps<RootStackParamList, 'TodaysEventReport'>;

const formatDuration = (mins: number) => {
  const safe = Math.max(0, Math.round(mins || 0));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h 0m`;
  return `${m}m`;
};

export default function TodaysEventReportScreen({ route, navigation }: Props) {
  const { device } = route.params;
  const [usageMap, setUsageMap] = useState<Record<string, number>>(
    () => (device as any)?.todayUsageByPackage || {},
  );
  const [installedApps, setInstalledApps] = useState<any[]>(
    () => (device as any)?.installedApps || [],
  );
  const [screenEvents, setScreenEvents] = useState<any[]>(
    () => (device as any)?.screenState?.events || [],
  );
  const [requests, setRequests] = useState<any[]>(
    () => (device as any)?.permissionRequests || [],
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchReport = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) setRefreshing(true);
        const [mgmtRes, screenRes, reqRes] = await Promise.all([
          apiClient.get(`/app-management/${device.id}`).catch(() => null),
          apiClient.get(`/device/${device.id}/screen-events`).catch(() => null),
          apiClient.get(`/device/permission-requests/${device.id}`).catch(() => null),
        ]);

        if (mgmtRes?.data?.success && mgmtRes.data?.data) {
          const d = mgmtRes.data.data;
          if (d.todayUsageByPackage && typeof d.todayUsageByPackage === 'object') {
            setUsageMap(d.todayUsageByPackage);
          }
          if (Array.isArray(d.installedApps)) {
            setInstalledApps(d.installedApps);
          }
        }
        if (screenRes?.data?.success && Array.isArray(screenRes.data?.data?.events)) {
          setScreenEvents(screenRes.data.data.events);
        }
        if (reqRes?.data?.success && Array.isArray(reqRes.data?.data)) {
          setRequests(reqRes.data.data);
        }
      } catch {
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [device.id],
  );

  useEffect(() => {
    fetchReport(false);
  }, [fetchReport]);

  useEffect(() => {
    const onUsageSynced = (payload: any) => {
      if (payload?.deviceId === device.id && payload?.todayUsageByPackage) {
        setUsageMap(prev => ({ ...prev, ...payload.todayUsageByPackage }));
      }
    };
    const onScreenEvent = (payload: any) => {
      if (payload?.deviceId === device.id && payload?.event) {
        setScreenEvents(prev => [payload.event, ...prev].slice(0, 30));
      }
    };
    socket.on('parent:usage_synced', onUsageSynced);
    socket.on('parent:screen_event', onScreenEvent);
    return () => {
      socket.off('parent:usage_synced', onUsageSynced);
      socket.off('parent:screen_event', onScreenEvent);
    };
  }, [device.id]);

  const appUsageBreakdown = useMemo(() => {
    const byPkg = new Map<string, any>();
    installedApps.forEach(a => {
      if (a?.packageName) byPkg.set(a.packageName, a);
    });

    return Object.entries(usageMap)
      .map(([pkg, mins]) => {
        const appObj = byPkg.get(pkg);
        return {
          packageName: pkg,
          appName: appObj?.appName || pkg,
          appIconUrl: appObj?.appIconUrl || null,
          appObj: appObj || { packageName: pkg, appName: pkg },
          minutes: Number(mins) || 0,
        };
      })
      .filter(item => item.minutes > 0)
      .sort((a, b) => b.minutes - a.minutes);
  }, [usageMap, installedApps]);

  const totalMinutes = useMemo(
    () => appUsageBreakdown.reduce((sum, item) => sum + item.minutes, 0),
    [appUsageBreakdown],
  );

  const todayStr = useMemo(() => new Date().toDateString(), []);
  const todaysRequests = useMemo(
    () =>
      requests.filter(r => {
        if (!r?.createdAt) return false;
        return new Date(r.createdAt).toDateString() === todayStr;
      }),
    [requests, todayStr],
  );

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ Back</Text>
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 8 }}>
          <Text style={styles.headerTitle}>Today&apos;s Event Report</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {device.deviceName} • {new Date().toLocaleDateString('en-US', {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
            })}
          </Text>
        </View>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => fetchReport(true)} />
          }
        >
          {/* Total Screen Time Hero */}
          <View style={styles.heroCard}>
            <Text style={styles.heroLabel}>Total Apps Screen Time Today</Text>
            <Text style={styles.heroValue}>{formatDuration(totalMinutes)}</Text>
            <View style={styles.heroStatsRow}>
              <View style={styles.heroPill}>
                <Text style={styles.heroPillText}>
                  📱 {appUsageBreakdown.length} Apps Active
                </Text>
              </View>
              <View style={styles.heroPill}>
                <Text style={styles.heroPillText}>
                  🔔 {todaysRequests.length} Requests Today
                </Text>
              </View>
            </View>
          </View>

          {/* App Usage Breakdown */}
          <Text style={styles.sectionTitle}>
            App Screen Time Breakdown ({appUsageBreakdown.length})
          </Text>
          <View style={styles.card}>
            {appUsageBreakdown.length === 0 ? (
              <Text style={styles.emptyText}>
                No app usage recorded yet for today.
              </Text>
            ) : (
              appUsageBreakdown.map((item, idx) => {
                const share =
                  totalMinutes > 0
                    ? Math.max(4, Math.round((item.minutes / totalMinutes) * 100))
                    : 0;
                return (
                  <TouchableOpacity
                    key={item.packageName}
                    activeOpacity={0.75}
                    onPress={() =>
                      navigation.navigate('AppDetailUsage', {
                        device: device as any,
                        app: item.appObj,
                      })
                    }
                    style={[styles.appRow, idx > 0 && styles.borderTop]}
                  >
                    <View style={styles.appIconBox}>
                      {item.appIconUrl ? (
                        <Image
                          source={{
                            uri: item.appIconUrl.startsWith('http')
                              ? item.appIconUrl
                              : `data:image/png;base64,${item.appIconUrl}`,
                          }}
                          style={styles.appIconImg}
                        />
                      ) : (
                        <Text style={styles.appIconLetter}>
                          {item.appName.charAt(0).toUpperCase()}
                        </Text>
                      )}
                    </View>
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <View style={styles.appTopLine}>
                        <Text style={styles.appName} numberOfLines={1}>
                          {item.appName}
                        </Text>
                        <Text style={styles.appDur}>
                          {formatDuration(item.minutes)}
                        </Text>
                      </View>
                      <View style={styles.barTrack}>
                        <View style={[styles.barFill, { width: `${share}%` }]} />
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })
            )}
          </View>

          {/* Today's Screen ON/OFF Activity */}
          <Text style={styles.sectionTitle}>
            Screen ON / OFF Events ({screenEvents.length})
          </Text>
          <View style={styles.card}>
            {screenEvents.length === 0 ? (
              <Text style={styles.emptyText}>
                No screen activity events recorded today.
              </Text>
            ) : (
              screenEvents.slice(0, 15).map((ev, idx) => (
                <View key={ev.id || String(idx)} style={[styles.eventRow, idx > 0 && styles.borderTop]}>
                  <Text style={styles.eventTitle}>
                    {ev.state === 'ON' ? '☀️ Screen Turned ON' : '🌙 Screen Turned OFF'}
                  </Text>
                  <Text style={styles.eventTime}>
                    {new Date(ev.occurredAt || ev.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </Text>
                </View>
              ))
            )}
          </View>

          {/* Today's Permission Requests */}
          <Text style={styles.sectionTitle}>
            Today&apos;s App &amp; Website Requests ({todaysRequests.length})
          </Text>
          <View style={styles.card}>
            {todaysRequests.length === 0 ? (
              <Text style={styles.emptyText}>
                No permission requests sent today.
              </Text>
            ) : (
              todaysRequests.slice(0, 15).map((reqItem, idx) => (
                <View key={reqItem.id} style={[styles.eventRow, idx > 0 && styles.borderTop]}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={styles.eventTitle} numberOfLines={1}>
                      {reqItem.appName || reqItem.packageName || reqItem.type}
                    </Text>
                    <Text style={styles.eventSub}>
                      {reqItem.type} • {reqItem.status}
                    </Text>
                  </View>
                  <Text style={styles.eventTime}>
                    {new Date(reqItem.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </Text>
                </View>
              ))
            )}
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F3F6FB' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#2563EB',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  backBtn: { paddingVertical: 4, paddingRight: 8 },
  backText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  headerTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '800' },
  headerSub: { color: '#DBEAFE', fontSize: 12, marginTop: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  content: { padding: 14, paddingBottom: 32 },
  heroCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
    alignItems: 'center',
  },
  heroLabel: { fontSize: 12.5, fontWeight: '700', color: '#64748B' },
  heroValue: { fontSize: 32, fontWeight: '900', color: '#2563EB', marginTop: 4 },
  heroStatsRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  heroPill: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  heroPillText: { fontSize: 12, fontWeight: '700', color: '#1E40AF' },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A', marginBottom: 8 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 13,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  emptyText: { fontSize: 13, color: '#64748B', textAlign: 'center', paddingVertical: 10 },
  appRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10 },
  borderTop: { borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  appIconBox: {
    width: 40,
    height: 40,
    borderRadius: 11,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  appIconImg: { width: '100%', height: '100%' },
  appIconLetter: { fontSize: 16, fontWeight: '800', color: '#2563EB' },
  appTopLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  appName: { fontSize: 14, fontWeight: '700', color: '#0F172A', flex: 1, marginRight: 8 },
  appDur: { fontSize: 13, fontWeight: '800', color: '#2563EB' },
  barTrack: { height: 6, backgroundColor: '#F1F5F9', borderRadius: 3, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: '#2563EB', borderRadius: 3 },
  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 9,
  },
  eventTitle: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  eventSub: { fontSize: 11.5, color: '#64748B', marginTop: 1 },
  eventTime: { fontSize: 12, fontWeight: '600', color: '#64748B' },
});
