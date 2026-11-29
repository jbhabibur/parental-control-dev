import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import apiClient from '../api/client';
import { socket } from '../services/socketService';

type Props = NativeStackScreenProps<RootStackParamList, 'NotificationMonitoring'>;

interface NotificationLogItem {
  id: string;
  packageName: string;
  appName: string;
  title?: string | null;
  text?: string | null;
  postedAt: string;
}

export default function NotificationMonitoringScreen({ route, navigation }: Props) {
  const { device } = route.params;
  const [logs, setLogs] = useState<NotificationLogItem[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchNotifications = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) setRefreshing(true);
        const res = await apiClient.get(`/content-safety/${device.id}/notifications`);
        if (res.data?.success && Array.isArray(res.data.data)) {
          setLogs(res.data.data);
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
    fetchNotifications(false);
  }, [fetchNotifications]);

  useEffect(() => {
    const onSynced = (payload: any) => {
      if (payload?.deviceId === device.id) {
        fetchNotifications(false);
      }
    };
    socket.on('parent:notifications_synced', onSynced);
    return () => {
      socket.off('parent:notifications_synced', onSynced);
    };
  }, [device.id, fetchNotifications]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      n =>
        n.appName.toLowerCase().includes(q) ||
        (n.title || '').toLowerCase().includes(q) ||
        (n.text || '').toLowerCase().includes(q),
    );
  }, [logs, search]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ Back</Text>
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 8 }}>
          <Text style={styles.headerTitle}>Notification Monitoring</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {device.deviceName} • Live child app notifications
          </Text>
        </View>
      </View>

      <View style={styles.searchWrap}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search app, sender, or message..."
          placeholderTextColor="#94A3B8"
          value={search}
          onChangeText={setSearch}
        />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
        </View>
      ) : (
        <FlatList
          data={filteredLogs}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => fetchNotifications(true)} />
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No notifications captured yet</Text>
              <Text style={styles.emptySub}>
                Enable Notification Access for Parental Control Child on {device.deviceName} to
                mirror incoming app notifications here.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <View style={styles.card}>
              <View style={styles.rowTop}>
                <View style={styles.appBadge}>
                  <Text style={styles.appBadgeText}>
                    {item.appName.charAt(0).toUpperCase()}
                  </Text>
                </View>
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text style={styles.appNameText} numberOfLines={1}>
                    {item.appName}
                  </Text>
                  <Text style={styles.timeText}>
                    {new Date(item.postedAt).toLocaleString()}
                  </Text>
                </View>
              </View>
              {item.title ? <Text style={styles.notifTitle}>{item.title}</Text> : null}
              {item.text ? <Text style={styles.notifBody}>{item.text}</Text> : null}
            </View>
          )}
        />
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
  searchWrap: { paddingHorizontal: 14, paddingTop: 12, paddingBottom: 4 },
  searchInput: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13.5,
    color: '#0F172A',
  },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  listContent: { padding: 14, paddingBottom: 32 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 13,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  rowTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  appBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  appBadgeText: { color: '#2563EB', fontSize: 15, fontWeight: '800' },
  appNameText: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  timeText: { fontSize: 11, color: '#64748B', marginTop: 1 },
  notifTitle: { fontSize: 14, fontWeight: '700', color: '#1E293B', marginTop: 4 },
  notifBody: { fontSize: 13, color: '#475569', marginTop: 3, lineHeight: 18 },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  emptySub: { fontSize: 12.5, color: '#64748B', marginTop: 6, textAlign: 'center', lineHeight: 18 },
});
