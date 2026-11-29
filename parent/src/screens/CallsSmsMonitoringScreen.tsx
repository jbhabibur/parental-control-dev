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

type Props = NativeStackScreenProps<RootStackParamList, 'CallsSmsMonitoring'>;

interface CallItem {
  id: string;
  phoneNumber: string;
  contactName?: string | null;
  callType: 'INCOMING' | 'OUTGOING' | 'MISSED' | 'REJECTED' | string;
  durationSeconds: number;
  calledAt: string;
}

interface SmsItem {
  id: string;
  address: string;
  contactName?: string | null;
  body: string;
  smsType: 'INBOX' | 'SENT' | string;
  receivedAt: string;
}

const formatDurationSec = (sec: number) => {
  const s = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
};

export default function CallsSmsMonitoringScreen({ route, navigation }: Props) {
  const { device } = route.params;
  const [activeTab, setActiveTab] = useState<'CALLS' | 'SMS'>('CALLS');
  const [calls, setCalls] = useState<CallItem[]>([]);
  const [sms, setSms] = useState<SmsItem[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchData = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) setRefreshing(true);
        const res = await apiClient.get(`/content-safety/${device.id}/calls-sms`);
        if (res.data?.success && res.data?.data) {
          setCalls(Array.isArray(res.data.data.calls) ? res.data.data.calls : []);
          setSms(Array.isArray(res.data.data.sms) ? res.data.data.sms : []);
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
    fetchData(false);
  }, [fetchData]);

  useEffect(() => {
    const onSynced = (payload: any) => {
      if (payload?.deviceId === device.id) {
        fetchData(false);
      }
    };
    socket.on('parent:calls_sms_synced', onSynced);
    return () => {
      socket.off('parent:calls_sms_synced', onSynced);
    };
  }, [device.id, fetchData]);

  const filteredCalls = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return calls;
    return calls.filter(
      c =>
        c.phoneNumber.toLowerCase().includes(q) ||
        (c.contactName || '').toLowerCase().includes(q),
    );
  }, [calls, search]);

  const filteredSms = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sms;
    return sms.filter(
      s =>
        s.address.toLowerCase().includes(q) ||
        (s.contactName || '').toLowerCase().includes(q) ||
        s.body.toLowerCase().includes(q),
    );
  }, [sms, search]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ Back</Text>
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 8 }}>
          <Text style={styles.headerTitle}>Calls &amp; SMS Monitoring</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {device.deviceName} • Real-time call &amp; message logs
          </Text>
        </View>
      </View>

      <View style={styles.tabRow}>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'CALLS' && styles.tabBtnActive]}
          onPress={() => setActiveTab('CALLS')}
        >
          <Text style={[styles.tabText, activeTab === 'CALLS' && styles.tabTextActive]}>
            📞 Calls ({calls.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'SMS' && styles.tabBtnActive]}
          onPress={() => setActiveTab('SMS')}
        >
          <Text style={[styles.tabText, activeTab === 'SMS' && styles.tabTextActive]}>
            💬 SMS ({sms.length})
          </Text>
        </TouchableOpacity>
      </View>

      <View style={styles.searchWrap}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search number, contact, or message..."
          placeholderTextColor="#94A3B8"
          value={search}
          onChangeText={setSearch}
        />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
        </View>
      ) : activeTab === 'CALLS' ? (
        <FlatList
          data={filteredCalls}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => fetchData(true)} />
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No call logs recorded yet</Text>
              <Text style={styles.emptySub}>
                Ensure Call Log permission is granted on {device.deviceName}.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const badgeColor =
              item.callType === 'MISSED' || item.callType === 'REJECTED'
                ? '#DC2626'
                : item.callType === 'OUTGOING'
                ? '#2563EB'
                : '#059669';
            const badgeIcon =
              item.callType === 'MISSED'
                ? '📵'
                : item.callType === 'OUTGOING'
                ? '📲'
                : '📞';

            return (
              <View style={styles.card}>
                <View style={styles.rowTop}>
                  <View style={styles.iconCircle}>
                    <Text style={{ fontSize: 18 }}>{badgeIcon}</Text>
                  </View>
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={styles.titleText} numberOfLines={1}>
                      {item.contactName || item.phoneNumber}
                    </Text>
                    {item.contactName ? (
                      <Text style={styles.subText}>{item.phoneNumber}</Text>
                    ) : null}
                    <Text style={styles.timeText}>
                      {new Date(item.calledAt).toLocaleString()} • Duration:{' '}
                      {formatDurationSec(item.durationSeconds)}
                    </Text>
                  </View>
                  <View style={[styles.badge, { backgroundColor: `${badgeColor}18` }]}>
                    <Text style={[styles.badgeText, { color: badgeColor }]}>
                      {item.callType}
                    </Text>
                  </View>
                </View>
              </View>
            );
          }}
        />
      ) : (
        <FlatList
          data={filteredSms}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => fetchData(true)} />
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No SMS logs recorded yet</Text>
              <Text style={styles.emptySub}>
                Ensure SMS permission is granted on {device.deviceName}.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const isSent = item.smsType === 'SENT';
            return (
              <View style={styles.card}>
                <View style={styles.rowTop}>
                  <View style={styles.iconCircle}>
                    <Text style={{ fontSize: 18 }}>{isSent ? '📤' : '📩'}</Text>
                  </View>
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={styles.titleText} numberOfLines={1}>
                      {item.contactName || item.address}
                    </Text>
                    <Text style={styles.timeText}>
                      {new Date(item.receivedAt).toLocaleString()}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.badge,
                      { backgroundColor: isSent ? '#EFF6FF' : '#ECFDF5' },
                    ]}
                  >
                    <Text
                      style={[
                        styles.badgeText,
                        { color: isSent ? '#2563EB' : '#059669' },
                      ]}
                    >
                      {item.smsType}
                    </Text>
                  </View>
                </View>
                <Text style={styles.smsBody}>{item.body}</Text>
              </View>
            );
          }}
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
  tabRow: {
    flexDirection: 'row',
    marginHorizontal: 14,
    marginTop: 12,
    backgroundColor: '#E2E8F0',
    borderRadius: 12,
    padding: 4,
  },
  tabBtn: { flex: 1, paddingVertical: 9, borderRadius: 9, alignItems: 'center' },
  tabBtnActive: { backgroundColor: '#FFFFFF' },
  tabText: { fontSize: 13.5, fontWeight: '700', color: '#475569' },
  tabTextActive: { color: '#2563EB' },
  searchWrap: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 4 },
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
  rowTop: { flexDirection: 'row', alignItems: 'center' },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleText: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  subText: { fontSize: 12, color: '#475569', marginTop: 1 },
  timeText: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  badge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  badgeText: { fontSize: 10.5, fontWeight: '800' },
  smsBody: {
    marginTop: 10,
    fontSize: 13.5,
    color: '#1E293B',
    backgroundColor: '#F8FAFC',
    padding: 10,
    borderRadius: 10,
    lineHeight: 19,
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  emptySub: { fontSize: 12.5, color: '#64748B', marginTop: 4, textAlign: 'center' },
});
