import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Alert,
  StyleSheet,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import apiClient from '../api/client';
import { socket } from '../services/socketService';
import { RootStackParamList } from '../navigation/AppNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'BrowsingHistory'>;

interface HistoryEntry {
  id: string;
  url: string;
  domain: string;
  title?: string;
  browserApp: string;
  action: 'ALLOWED' | 'BLOCKED';
  visitedAt: string;
}

const normalizeHost = (raw = ''): string => {
  try {
    let val = String(raw || '').trim().toLowerCase();
    if (!val) return '';
    if (!val.startsWith('http://') && !val.startsWith('https://')) {
      val = `https://${val}`;
    }
    return new URL(val).hostname.replace(/^www\./, '').replace(/\.$/, '');
  } catch {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0]
      .split(':')[0]
      .replace(/\.$/, '');
  }
};

const toMainDomain = (raw = ''): string => {
  const host = normalizeHost(raw);
  if (!host) return '';
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;

  const lastTwo = parts.slice(-2).join('.');
  const twoPartTlds = new Set([
    'co.uk',
    'org.uk',
    'gov.uk',
    'ac.uk',
    'com.bd',
    'org.bd',
    'gov.bd',
    'edu.bd',
    'com.au',
    'co.in',
  ]);
  if (twoPartTlds.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
};

export default function BrowsingHistoryScreen({
  navigation,
  route,
}: Props): React.JSX.Element {
  const { device } = route.params;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [filter, setFilter] = useState<'ALL' | 'ALLOWED' | 'BLOCKED'>('ALL');
  const [search, setSearch] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Load persisted history from database
  const fetchHistory = useCallback(async () => {
    try {
      const res = await apiClient.get(`/safe-browsing/${device.id}/history`);
      if (res.data?.success && Array.isArray(res.data.data)) {
        setEntries(res.data.data);
      }
    } catch (err: any) {
      Alert.alert(
        'Load Failed',
        err?.response?.data?.message || 'Could not load browsing history.',
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [device.id]);

  // Clear only from current screen view without deleting from database
  const handleClearScreenOnly = useCallback(() => {
    if (entries.length === 0) return;

    Alert.alert(
      'Clear Screen View?',
      'This will only clear the list on this screen. Saved history in the database will remain safe.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear View',
          style: 'destructive',
          onPress: () => {
            setEntries([]);
          },
        },
      ],
    );
  }, [entries.length]);

  useEffect(() => {
    fetchHistory();

    if (!socket.connected) {
      socket.connect();
    }

    const handleNewHistory = (payload: any) => {
      const entry = payload?.entry || payload;
      const incomingDeviceId =
        payload?.deviceId || entry?.childDeviceId || entry?.deviceId;
      const incomingHardwareId = payload?.hardwareId || entry?.hardwareId;

      const matchesDevice =
        (incomingDeviceId && incomingDeviceId === device.id) ||
        (incomingHardwareId &&
          device.hardwareId &&
          incomingHardwareId === device.hardwareId);

      if (matchesDevice && entry?.url) {
        const incoming: HistoryEntry = {
          id: String(entry.id || `${Date.now()}-${Math.random()}`),
          url: entry.url,
          domain:
            entry.domain ||
            toMainDomain(entry.url) ||
            normalizeHost(entry.url) ||
            'unknown',
          title: entry.title,
          browserApp: entry.browserApp || 'com.safebrowser',
          action: entry.action === 'BLOCKED' ? 'BLOCKED' : 'ALLOWED',
          visitedAt: entry.visitedAt || new Date().toISOString(),
        };

        setEntries(prev => {
          const withoutDup = prev.filter(item => item.id !== incoming.id);
          return [incoming, ...withoutDup];
        });
      }
    };

    const handlePolicySync = (payload: any) => {
      const targetDeviceId = payload?.deviceId || payload?.childDeviceId;
      if (targetDeviceId === device.id) {
        fetchHistory();
      }
    };

    socket.on('safe_browsing:history_logged', handleNewHistory);
    socket.on('safe_browsing:website_alert', handleNewHistory);
    socket.on('parent:safe_browsing_updated', handlePolicySync);

    return () => {
      socket.off('safe_browsing:history_logged', handleNewHistory);
      socket.off('safe_browsing:website_alert', handleNewHistory);
      socket.off('parent:safe_browsing_updated', handlePolicySync);
    };
  }, [device.id, device.hardwareId, fetchHistory]);

  const handleToggleRule = async (
    rawDomain: string,
    action: 'ALLOW' | 'BLOCK',
    historyId?: string,
    rawUrl?: string,
  ) => {
    const mainDomain = toMainDomain(rawDomain || rawUrl || '');
    if (!mainDomain || !mainDomain.includes('.')) {
      Alert.alert('Invalid Domain', 'Could not determine a valid main domain.');
      return;
    }

    const nextAction: 'ALLOWED' | 'BLOCKED' =
      action === 'ALLOW' ? 'ALLOWED' : 'BLOCKED';
    const actionKey = `${historyId || mainDomain}:${action}`;
    setBusyKey(actionKey);

    try {
      await apiClient.post(`/safe-browsing/${device.id}/rules`, {
        domain: mainDomain,
        ruleType: action,
        category: 'CUSTOM',
        historyId,
      });

      setEntries(prev =>
        prev.map(e => {
          const entryMain = toMainDomain(e.domain || e.url);
          const entryHost = normalizeHost(e.domain || e.url);
          const matchesDomain =
            entryMain === mainDomain || entryHost.endsWith(`.${mainDomain}`);
          return matchesDomain ? { ...e, action: nextAction } : e;
        }),
      );

      Alert.alert(
        'Updated ✅',
        `${mainDomain} is now ${action === 'BLOCK' ? 'BLOCKED' : 'ALLOWED'}.`,
      );
    } catch (err: any) {
      await fetchHistory();
      Alert.alert(
        'Error',
        err?.response?.data?.message || 'Could not update domain rule.',
      );
    } finally {
      setBusyKey(null);
    }
  };

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter(e => {
      if (filter !== 'ALL' && e.action !== filter) return false;
      if (!q) return true;
      return (
        e.domain.toLowerCase().includes(q) ||
        e.url.toLowerCase().includes(q) ||
        (e.title || '').toLowerCase().includes(q)
      );
    });
  }, [entries, filter, search]);

  if (loading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#3B66F5" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
        >
          <Text style={styles.backText}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Browsing History</Text>
          <Text style={styles.headerSub}>
            {device.deviceName} • SafeBrowser & External Browsers
          </Text>
        </View>
        <TouchableOpacity
          onPress={handleClearScreenOnly}
          disabled={entries.length === 0}
          style={[
            styles.clearScreenBtn,
            entries.length === 0 && styles.clearScreenBtnDisabled,
          ]}
        >
          <Text
            style={[
              styles.clearScreenText,
              entries.length === 0 && styles.clearScreenTextDisabled,
            ]}
          >
            Clear
          </Text>
        </TouchableOpacity>
      </View>

      <View style={styles.controls}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search domain or URL..."
          placeholderTextColor="#94A3B8"
          value={search}
          onChangeText={setSearch}
          autoCapitalize="none"
        />

        <View style={styles.tabRow}>
          {(['ALL', 'BLOCKED', 'ALLOWED'] as const).map(tab => (
            <TouchableOpacity
              key={tab}
              style={[styles.tabBtn, filter === tab && styles.tabBtnActive]}
              onPress={() => setFilter(tab)}
            >
              <Text
                style={[styles.tabText, filter === tab && styles.tabTextActive]}
              >
                {tab}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <FlatList
        data={filteredEntries}
        keyExtractor={item => item.id}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              fetchHistory();
            }}
          />
        }
        ListEmptyComponent={
          <Text style={styles.emptyText}>
            No browsing history shown on screen. Pull down to sync from DB.
          </Text>
        }
        renderItem={({ item }) => {
          const isBlocked = item.action === 'BLOCKED';
          const mainDomain =
            toMainDomain(item.domain || item.url) || item.domain;
          const isAllowLoading = busyKey === `${item.id}:ALLOW`;
          const isBlockLoading = busyKey === `${item.id}:BLOCK`;
          const isAnyActionBusy = Boolean(busyKey);

          return (
            <View style={styles.card}>
              <View style={styles.cardTop}>
                <Text style={styles.domainText} numberOfLines={1}>
                  {mainDomain}
                </Text>
                <View
                  style={[
                    styles.badge,
                    isBlocked ? styles.badgeBlocked : styles.badgeAllowed,
                  ]}
                >
                  <Text
                    style={[
                      styles.badgeText,
                      { color: isBlocked ? '#B91C1C' : '#047857' },
                    ]}
                  >
                    {item.action}
                  </Text>
                </View>
              </View>

              <Text style={styles.urlText} numberOfLines={2}>
                {item.url}
              </Text>

              <View style={styles.cardFooter}>
                <Text style={styles.metaText} numberOfLines={1}>
                  {item.browserApp === 'com.safebrowser'
                    ? '🛡️ SafeBrowser'
                    : `🌐 ${item.browserApp}`}{' '}
                  - {new Date(item.visitedAt).toLocaleTimeString()}
                </Text>
                <View style={styles.quickActionsRow}>
                  <TouchableOpacity
                    style={[
                      styles.quickBtn,
                      { backgroundColor: '#ECFDF5' },
                      isAnyActionBusy && styles.quickBtnDisabled,
                    ]}
                    disabled={isAnyActionBusy}
                    onPress={() =>
                      handleToggleRule(item.domain, 'ALLOW', item.id, item.url)
                    }
                  >
                    {isAllowLoading ? (
                      <ActivityIndicator size="small" color="#059669" />
                    ) : (
                      <Text style={[styles.quickBtnText, { color: '#059669' }]}>
                        Allow
                      </Text>
                    )}
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.quickBtn,
                      { backgroundColor: '#FEF2F2' },
                      isAnyActionBusy && styles.quickBtnDisabled,
                    ]}
                    disabled={isAnyActionBusy}
                    onPress={() =>
                      handleToggleRule(item.domain, 'BLOCK', item.id, item.url)
                    }
                  >
                    {isBlockLoading ? (
                      <ActivityIndicator size="small" color="#DC2626" />
                    ) : (
                      <Text style={[styles.quickBtnText, { color: '#DC2626' }]}>
                        Block
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 12,
  },
  backBtn: { padding: 6 },
  backText: { fontSize: 22, fontWeight: '700', color: '#0F172A' },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  headerSub: { fontSize: 12, color: '#64748B', fontWeight: '600' },
  clearScreenBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  clearScreenBtnDisabled: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
  },
  clearScreenText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#DC2626',
  },
  clearScreenTextDisabled: {
    color: '#94A3B8',
  },
  controls: {
    padding: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 10,
  },
  searchInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13.5,
    color: '#0F172A',
  },
  tabRow: { flexDirection: 'row', gap: 6 },
  tabBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: '#0F172A' },
  tabText: { fontSize: 11.5, fontWeight: '700', color: '#475569' },
  tabTextActive: { color: '#FFFFFF' },
  listContent: { padding: 14, gap: 10 },
  emptyText: {
    textAlign: 'center',
    color: '#94A3B8',
    fontSize: 14,
    marginTop: 40,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  domainText: { fontSize: 15, fontWeight: '800', color: '#0F172A', flex: 1 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeBlocked: { backgroundColor: '#FEE2E2' },
  badgeAllowed: { backgroundColor: '#D1FAE5' },
  badgeText: { fontSize: 10.5, fontWeight: '800' },
  urlText: { fontSize: 12, color: '#64748B', marginBottom: 8 },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  metaText: { fontSize: 11.5, color: '#475569', fontWeight: '600', flex: 1 },
  quickActionsRow: { flexDirection: 'row', gap: 6 },
  quickBtn: {
    minWidth: 56,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickBtnDisabled: {
    opacity: 0.65,
  },
  quickBtnText: { fontSize: 11.5, fontWeight: '800' },
});