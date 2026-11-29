import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  Image,
  TouchableOpacity,
  Modal,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import apiClient from '../api/client';
import { Camera, Smartphone } from 'lucide-react-native';

type Props = NativeStackScreenProps<RootStackParamList, 'Snapshots'>;

interface SnapshotSession {
  id: string;
  type: 'REMOTE_CAMERA' | 'SCREEN_MIRRORING' | string;
  cameraFacing: string;
  status: string;
  framesCount: number;
  lastSnapshotBase64?: string | null;
  startedAt: string;
}

export default function SnapshotsScreen({ route, navigation }: Props) {
  const { device } = route.params;
  const [sessions, setSessions] = useState<SnapshotSession[]>([]);
  const [selected, setSelected] = useState<SnapshotSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchSnapshots = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) setRefreshing(true);
        const res = await apiClient.get(`/remote-media/${device.id}/sessions`);
        if (res.data?.success && Array.isArray(res.data.data)) {
          setSessions(res.data.data);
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
    fetchSnapshots(false);
  }, [fetchSnapshots]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ Back</Text>
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 8 }}>
          <Text style={styles.headerTitle}>Screen &amp; Camera Snapshots</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {device.deviceName} • Captured remote frames
          </Text>
        </View>
      </View>

      <View style={styles.quickRow}>
        <TouchableOpacity
          style={[styles.quickBtn, { flexDirection: 'row', justifyContent: 'center', gap: 6 }]}
          onPress={() => navigation.navigate('RemoteCamera', { device })}
        >
          <Camera size={16} color="#2563EB" strokeWidth={2.2} />
          <Text style={styles.quickBtnText}>Open Remote Camera</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.quickBtn, { flexDirection: 'row', justifyContent: 'center', gap: 6 }]}
          onPress={() => navigation.navigate('ScreenMirroring', { device })}
        >
          <Smartphone size={16} color="#D97706" strokeWidth={2.2} />
          <Text style={styles.quickBtnText}>Open Screen Mirror</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
        </View>
      ) : (
        <FlatList
          data={sessions}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => fetchSnapshots(true)} />
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No snapshots captured yet</Text>
              <Text style={styles.emptySub}>
                Start Remote Camera or Screen Mirroring above to capture live snapshots.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.card}
              activeOpacity={0.85}
              disabled={!item.lastSnapshotBase64}
              onPress={() => setSelected(item)}
            >
              {item.lastSnapshotBase64 ? (
                <Image
                  source={{ uri: `data:image/jpeg;base64,${item.lastSnapshotBase64}` }}
                  style={styles.thumb}
                />
              ) : (
                <View style={styles.thumbPlaceholder}>
                  <Text style={{ fontSize: 22 }}>
                    {item.type === 'SCREEN_MIRRORING' ? '📱' : '📷'}
                  </Text>
                </View>
              )}
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.titleText}>
                  {item.type === 'SCREEN_MIRRORING'
                    ? 'Screen Snapshot'
                    : `Camera (${item.cameraFacing})`}
                </Text>
                <Text style={styles.subText}>
                  Status: {item.status} • {item.framesCount} frames
                </Text>
                <Text style={styles.timeText}>
                  {new Date(item.startedAt).toLocaleString()}
                </Text>
              </View>
            </TouchableOpacity>
          )}
        />
      )}

      <Modal
        visible={Boolean(selected)}
        transparent
        animationType="fade"
        onRequestClose={() => setSelected(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalBox}>
            {selected?.lastSnapshotBase64 && (
              <Image
                source={{ uri: `data:image/jpeg;base64,${selected.lastSnapshotBase64}` }}
                style={styles.fullImg}
                resizeMode="contain"
              />
            )}
            <TouchableOpacity style={styles.closeBtn} onPress={() => setSelected(null)}>
              <Text style={styles.closeBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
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
  quickRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 14, paddingTop: 12 },
  quickBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  quickBtnText: { fontSize: 12.5, fontWeight: '700', color: '#1E293B' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  listContent: { padding: 14, paddingBottom: 32 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  thumb: { width: 64, height: 64, borderRadius: 12, backgroundColor: '#0F172A' },
  thumbPlaceholder: {
    width: 64,
    height: 64,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleText: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  subText: { fontSize: 12, color: '#475569', marginTop: 2 },
  timeText: { fontSize: 11, color: '#94A3B8', marginTop: 2 },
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
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  modalBox: {
    width: '100%',
    backgroundColor: '#0F172A',
    borderRadius: 18,
    padding: 14,
    alignItems: 'center',
  },
  fullImg: { width: '100%', height: 360, borderRadius: 12 },
  closeBtn: {
    marginTop: 12,
    backgroundColor: '#2563EB',
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 10,
  },
  closeBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13.5 },
});
