import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Switch,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import apiClient from '../api/client';

type Props = NativeStackScreenProps<RootStackParamList, 'SocialContent'>;

const SOCIAL_KEYWORDS = [
  'facebook',
  'instagram',
  'tiktok',
  'snapchat',
  'whatsapp',
  'messenger',
  'telegram',
  'twitter',
  'x.com',
  'reddit',
  'youtube',
];

export default function SocialContentScreen({ route, navigation }: Props) {
  const { device } = route.params;
  const [blockSocialMedia, setBlockSocialMedia] = useState(false);
  const [socialNotifications, setSocialNotifications] = useState<any[]>([]);
  const [socialVisits, setSocialVisits] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchSocialData = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) setRefreshing(true);
        const [sbRes, notifRes, histRes] = await Promise.all([
          apiClient.get(`/safe-browsing/${device.id}/policy`).catch(() => null),
          apiClient.get(`/content-safety/${device.id}/notifications`).catch(() => null),
          apiClient.get(`/safe-browsing/${device.id}/history`).catch(() => null),
        ]);

        if (sbRes?.data?.success && sbRes.data?.data?.config) {
          setBlockSocialMedia(Boolean(sbRes.data.data.config.blockSocialMedia));
        }

        const allNotifs = Array.isArray(notifRes?.data?.data) ? notifRes.data.data : [];
        setSocialNotifications(
          allNotifs.filter((n: any) =>
            SOCIAL_KEYWORDS.some(k =>
              `${n.packageName} ${n.appName} ${n.title || ''}`.toLowerCase().includes(k),
            ),
          ),
        );

        const allHist = Array.isArray(histRes?.data?.data) ? histRes.data.data : [];
        setSocialVisits(
          allHist.filter((h: any) =>
            SOCIAL_KEYWORDS.some(k => `${h.domain} ${h.url || ''}`.toLowerCase().includes(k)),
          ),
        );
      } catch {
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [device.id],
  );

  useEffect(() => {
    fetchSocialData(false);
  }, [fetchSocialData]);

  const handleToggleSocialBlock = async (val: boolean) => {
    setBlockSocialMedia(val);
    try {
      await apiClient.patch(`/safe-browsing/${device.id}/config`, {
        blockSocialMedia: val,
      });
    } catch {
      setBlockSocialMedia(!val);
      Alert.alert('Failed', 'Could not update social media filter.');
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ Back</Text>
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 8 }}>
          <Text style={styles.headerTitle}>Social Content Detection</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {device.deviceName} • Social app &amp; web monitoring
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
            <RefreshControl refreshing={refreshing} onRefresh={() => fetchSocialData(true)} />
          }
        >
          <View style={styles.card}>
            <View style={styles.switchRow}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={styles.cardTitle}>Block Social Media Platforms</Text>
                <Text style={styles.cardSub}>
                  Blocks Facebook, Instagram, TikTok, Snapchat, Twitter/X &amp; Reddit in
                  browsers.
                </Text>
              </View>
              <Switch
                value={blockSocialMedia}
                onValueChange={handleToggleSocialBlock}
                trackColor={{ false: '#CBD5E1', true: '#2563EB' }}
                thumbColor="#FFFFFF"
              />
            </View>
          </View>

          <Text style={styles.sectionTitle}>
            Social App Notifications ({socialNotifications.length})
          </Text>
          <View style={styles.card}>
            {socialNotifications.length === 0 ? (
              <Text style={styles.emptyText}>No social app notifications detected yet.</Text>
            ) : (
              socialNotifications.slice(0, 25).map((n, idx) => (
                <View key={n.id} style={[styles.itemRow, idx > 0 && styles.borderTop]}>
                  <Text style={styles.itemTitle}>
                    {n.appName} • {n.title || 'Notification'}
                  </Text>
                  {n.text ? <Text style={styles.itemBody}>{n.text}</Text> : null}
                  <Text style={styles.itemTime}>
                    {new Date(n.postedAt).toLocaleString()}
                  </Text>
                </View>
              ))
            )}
          </View>

          <Text style={styles.sectionTitle}>
            Social Web Visits ({socialVisits.length})
          </Text>
          <View style={styles.card}>
            {socialVisits.length === 0 ? (
              <Text style={styles.emptyText}>No social website visits detected yet.</Text>
            ) : (
              socialVisits.slice(0, 25).map((v, idx) => (
                <View key={v.id} style={[styles.itemRow, idx > 0 && styles.borderTop]}>
                  <Text style={styles.itemTitle}>
                    {v.domain} ({v.action})
                  </Text>
                  <Text style={styles.itemTime}>
                    {new Date(v.visitedAt).toLocaleString()}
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
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTitle: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  cardSub: { fontSize: 12, color: '#64748B', marginTop: 3 },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A', marginBottom: 8 },
  emptyText: { fontSize: 13, color: '#64748B', textAlign: 'center', paddingVertical: 10 },
  itemRow: { paddingVertical: 9 },
  borderTop: { borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  itemTitle: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  itemBody: { fontSize: 12.5, color: '#475569', marginTop: 2 },
  itemTime: { fontSize: 11, color: '#94A3B8', marginTop: 2 },
});
