import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Image,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import apiClient from '../api/client';
import { socket } from '../services/socketService';
import { Smartphone } from 'lucide-react-native';

type Props = NativeStackScreenProps<RootStackParamList, 'ScreenMirroring'>;

interface MirrorSessionItem {
  id: string;
  status: string;
  framesCount: number;
  lastSnapshotBase64?: string | null;
  errorMessage?: string | null;
  startedAt: string;
}

export default function ScreenMirroringScreen({ route, navigation }: Props) {
  const { device } = route.params;
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [status, setStatus] = useState<'IDLE' | 'REQUESTED' | 'ACTIVE' | 'FAILED'>('IDLE');
  const [frameUri, setFrameUri] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fps, setFps] = useState<number>(0);
  const [sessions, setSessions] = useState<MirrorSessionItem[]>([]);
  const [loadingAction, setLoadingAction] = useState(false);

  const frameCounterRef = useRef(0);
  const sessionIdRef = useRef<string | null>(null);
  sessionIdRef.current = sessionId;

  const fetchSessions = useCallback(async () => {
    try {
      const res = await apiClient.get(`/remote-media/${device.id}/sessions`, {
        params: { type: 'SCREEN_MIRRORING' },
      });
      if (res.data?.success && Array.isArray(res.data.data)) {
        setSessions(res.data.data);
      }
    } catch {}
  }, [device.id]);

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions]);

  // Fallback poller while REQUESTED or ACTIVE
  useEffect(() => {
    if (status !== 'REQUESTED' && status !== 'ACTIVE') return;
    const poller = setInterval(async () => {
      try {
        const res = await apiClient.get(`/remote-media/${device.id}/sessions`, {
          params: { type: 'SCREEN_MIRRORING' },
        });
        if (res.data?.success && Array.isArray(res.data.data)) {
          setSessions(res.data.data);
          const matched = sessionIdRef.current
            ? res.data.data.find((s: MirrorSessionItem) => s.id === sessionIdRef.current)
            : res.data.data[0];
          if (matched) {
            if (matched.status === 'FAILED') {
              setStatus('FAILED');
              setErrorMsg(matched.errorMessage || 'Screen mirroring failed on child device.');
            } else if (matched.status === 'ACTIVE' && matched.lastSnapshotBase64) {
              setFrameUri(`data:image/jpeg;base64,${matched.lastSnapshotBase64}`);
              setStatus('ACTIVE');
              setErrorMsg(null);
            }
          }
        }
      } catch {}
    }, 2000);
    return () => clearInterval(poller);
  }, [status, device.id]);

  useEffect(() => {
    const timer = setInterval(() => {
      setFps(frameCounterRef.current);
      frameCounterRef.current = 0;
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const onFrame = (payload: any) => {
      if (payload?.deviceId !== device.id || payload?.type !== 'SCREEN_MIRRORING') return;
      if (payload?.frameBase64) {
        setFrameUri(`data:image/jpeg;base64,${payload.frameBase64}`);
        setStatus('ACTIVE');
        setErrorMsg(null);
        frameCounterRef.current += 1;
      }
    };

    const onStatus = (payload: any) => {
      if (payload?.deviceId !== device.id) return;
      if (payload?.sessionId && sessionIdRef.current && payload.sessionId !== sessionIdRef.current) {
        return;
      }
      if (payload?.status === 'FAILED') {
        setStatus('FAILED');
        setErrorMsg(payload.errorMessage || 'Screen mirroring failed on child device.');
        fetchSessions();
      } else if (payload?.status === 'ENDED') {
        setStatus('IDLE');
        setSessionId(null);
        fetchSessions();
      } else if (payload?.status === 'ACTIVE') {
        setStatus('ACTIVE');
      }
    };

    socket.on('parent:remote_media_frame', onFrame);
    socket.on('parent:remote_media_status', onStatus);
    return () => {
      socket.off('parent:remote_media_frame', onFrame);
      socket.off('parent:remote_media_status', onStatus);
    };
  }, [device.id, fetchSessions]);

  useEffect(() => {
    return () => {
      if (sessionIdRef.current) {
        apiClient
          .post(`/remote-media/${device.id}/stop`, {
            sessionId: sessionIdRef.current,
            type: 'SCREEN_MIRRORING',
          })
          .catch(() => null);
      }
    };
  }, [device.id]);

  const handleStart = useCallback(async () => {
    setLoadingAction(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.post(`/remote-media/${device.id}/start`, {
        type: 'SCREEN_MIRRORING',
      });
      if (res.data?.success && res.data?.data?.id) {
        setSessionId(res.data.data.id);
        setStatus('REQUESTED');
      }
    } catch (err: any) {
      Alert.alert(
        'Cannot Start Mirroring',
        err?.response?.data?.message || 'Failed to start screen mirroring.',
      );
    } finally {
      setLoadingAction(false);
    }
  }, [device.id]);

  // Auto-start screen mirroring immediately when screen opens
  useEffect(() => {
    handleStart();
  }, [device.id]);

  const handleStop = async () => {
    setLoadingAction(true);
    try {
      await apiClient.post(`/remote-media/${device.id}/stop`, {
        sessionId,
        type: 'SCREEN_MIRRORING',
      });
      setStatus('IDLE');
      setSessionId(null);
      fetchSessions();
    } catch {
    } finally {
      setLoadingAction(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ Back</Text>
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 8 }}>
          <Text style={styles.headerTitle}>Screen Mirroring</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {device.deviceName} • Real-time screen stream
          </Text>
        </View>
        <View
          style={[
            styles.liveBadge,
            { backgroundColor: status === 'ACTIVE' ? '#10B981' : '#64748B' },
          ]}
        >
          <Text style={styles.liveBadgeText}>
            {status === 'ACTIVE' ? `LIVE • ${fps} FPS` : status}
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.viewportCard}>
          {frameUri ? (
            <Image
              source={{ uri: frameUri }}
              style={styles.streamImage}
              resizeMode="contain"
              fadeDuration={0}
            />
          ) : (
            <View style={styles.placeholderBox}>
              {status === 'REQUESTED' || loadingAction ? (
                <>
                  <ActivityIndicator size="large" color="#3B82F6" />
                  <Text style={styles.placeholderTitle}>
                    Requesting Screen Mirroring...
                  </Text>
                  <Text style={styles.placeholderSub}>
                    Waiting for child device screen projection stream
                  </Text>
                </>
              ) : (
                <>
                  <Smartphone size={42} color="#60A5FA" strokeWidth={1.8} style={{ marginBottom: 10 }} />
                  <Text style={styles.placeholderTitle}>Screen Mirroring Ready</Text>
                  <Text style={styles.placeholderSub}>
                    Tap Start Screen Mirroring to view {device.deviceName}&apos;s screen live
                  </Text>
                </>
              )}
            </View>
          )}

          {errorMsg && (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          )}
        </View>

        <View style={styles.controlsRow}>
          {status === 'ACTIVE' || status === 'REQUESTED' ? (
            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: '#DC2626' }]}
              onPress={handleStop}
              disabled={loadingAction}
            >
              <Text style={styles.primaryBtnText}>■ Stop Mirroring</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: '#2563EB' }]}
              onPress={handleStart}
              disabled={loadingAction}
            >
              <Text style={styles.primaryBtnText}>▶ Start Screen Mirroring</Text>
            </TouchableOpacity>
          )}
        </View>

        <Text style={styles.sectionTitle}>Recent Mirroring Sessions ({sessions.length})</Text>
        <View style={styles.historyCard}>
          {sessions.length === 0 ? (
            <Text style={styles.emptyText}>No screen mirroring sessions recorded yet.</Text>
          ) : (
            sessions.map((s, idx) => (
              <View
                key={s.id}
                style={[styles.sessionRow, idx > 0 && styles.sessionBorder]}
              >
                {s.lastSnapshotBase64 ? (
                  <Image
                    source={{ uri: `data:image/jpeg;base64,${s.lastSnapshotBase64}` }}
                    style={styles.thumb}
                  />
                ) : (
                  <View style={styles.thumbPlaceholder}>
                    <Text>📱</Text>
                  </View>
                )}
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={styles.sessionTitle}>Screen Mirror • {s.status}</Text>
                  <Text style={styles.sessionSub}>
                    {new Date(s.startedAt).toLocaleString()} • {s.framesCount} frames
                  </Text>
                </View>
              </View>
            ))
          )}
        </View>
      </ScrollView>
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
  liveBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  liveBadgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  content: { padding: 14, paddingBottom: 32 },
  viewportCard: {
    backgroundColor: '#0F172A',
    borderRadius: 18,
    overflow: 'hidden',
    height: 400,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  streamImage: { width: '100%', height: '100%' },
  placeholderBox: { padding: 24, alignItems: 'center' },
  placeholderTitle: { color: '#F8FAFC', fontSize: 16, fontWeight: '700', marginTop: 10 },
  placeholderSub: { color: '#94A3B8', fontSize: 12.5, textAlign: 'center', marginTop: 6 },
  errorBanner: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(220,38,38,0.9)',
    padding: 10,
  },
  errorText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700', textAlign: 'center' },
  controlsRow: { marginBottom: 18 },
  primaryBtn: {
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 14.5, fontWeight: '800' },
  sectionTitle: { fontSize: 14.5, fontWeight: '800', color: '#0F172A', marginBottom: 8 },
  historyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyText: { color: '#64748B', fontSize: 13, textAlign: 'center', paddingVertical: 12 },
  sessionRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10 },
  sessionBorder: { borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  thumb: { width: 48, height: 48, borderRadius: 10, backgroundColor: '#0F172A' },
  thumbPlaceholder: {
    width: 48,
    height: 48,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sessionTitle: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  sessionSub: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
});
