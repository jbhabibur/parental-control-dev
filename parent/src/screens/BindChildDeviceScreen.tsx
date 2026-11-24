import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Share,
  Alert,
  ActivityIndicator,
  Modal,
  Pressable,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Clipboard from '@react-native-clipboard/clipboard';
import Icon from 'react-native-vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import {
  useGeneratePairingCodeMutation,
  useRecreatePairingCodeMutation,
} from '../hooks/usePairingQueries';
import type { PairingCodeData } from '../services/pairing.api';
import { socketService, PairedDeviceEventPayload } from '../services/socket';
import { authStorage } from '../services/api';
import { useAuth } from '../providers/AppProvider';

export const BindChildDeviceScreen = ({ route, navigation }: any) => {
  const isInitialSetup: boolean = route?.params?.isInitialSetup ?? false;
  const { user, accessToken } = useAuth() as any;
  const queryClient = useQueryClient();

  const generateMutation = useGeneratePairingCodeMutation();
  const recreateMutation = useRecreatePairingCodeMutation();

  const [pairingData, setPairingData] = useState<PairingCodeData | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  // Real-time Half Modal State
  const [addedModalVisible, setAddedModalVisible] = useState(false);
  const [pairedDeviceName, setPairedDeviceName] =
    useState<string>('Child Device');

  const syncTimerFromExpiry = (expiresAt?: string) => {
    if (!expiresAt) return;
    const diff = Math.max(
      0,
      Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000),
    );
    setSecondsLeft(diff);
  };

  // 1. Fetch pairing code from backend API (`POST /device-pairing/generate`) on mount
  useEffect(() => {
    generateMutation.mutate(undefined, {
      onSuccess: res => {
        const data: PairingCodeData = (res as any)?.data ?? res;
        setPairingData(data);
        syncTimerFromExpiry(data?.expiresAt);
      },
      onError: (err: any) => {
        Alert.alert(
          'Error',
          err?.message || 'Failed to generate pairing code.',
        );
      },
    });
  }, []);

  // 2. Live countdown timer based on backend `expiresAt` (5 minutes)
  useEffect(() => {
    if (secondsLeft <= 0) return;

    const timer = setInterval(() => {
      setSecondsLeft(prev => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => clearInterval(timer);
  }, [secondsLeft]);

  // 3. Real-time Socket.io listener using authenticated socketService
  useEffect(() => {
    if (!user?.id) return;

    let isMounted = true;
    let activeSocket = socketService.getSocket();

    const handleDevicePaired = (payload: PairedDeviceEventPayload) => {
      if (!isMounted) return;

      // Refresh bound devices list in the background for Home Screen
      queryClient.invalidateQueries({ queryKey: ['bound-devices'] });

      const displayName =
        payload?.child?.name || payload?.device?.deviceName || 'Child Device';

      setPairedDeviceName(displayName);
      setAddedModalVisible(true);
    };

    const initializeRealTimeSocket = async () => {
      if (!activeSocket || !activeSocket.connected) {
        // Resolve JWT token from auth context or persistent storage
        const storedCreds = await (authStorage as any)?.getCredentials?.();
        const token =
          accessToken ||
          storedCreds?.accessToken ||
          (await (authStorage as any)?.getToken?.());

        if (token) {
          activeSocket = socketService.connect(token);
        }
      }

      if (activeSocket) {
        // Backend automatically joins `parent:${user.id}` upon JWT auth
        activeSocket.off('device:paired', handleDevicePaired);
        activeSocket.on('device:paired', handleDevicePaired);
      }
    };

    initializeRealTimeSocket();

    return () => {
      isMounted = false;
      activeSocket?.off('device:paired', handleDevicePaired);
    };
  }, [user?.id, accessToken, queryClient]);

  const handleGoToHome = () => {
    setAddedModalVisible(false);
    navigation.reset({
      index: 0,
      routes: [{ name: 'Home' }],
    });
  };

  const formatTimer = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const remSec = sec % 60;
    return `${mins}:${remSec < 10 ? '0' : ''}${remSec}`;
  };

  // Regenerate pairing code when expired (`POST /device-pairing/recreate`)
  const handleRegenerate = () => {
    recreateMutation.mutate(undefined, {
      onSuccess: res => {
        const data: PairingCodeData = (res as any)?.data ?? res;
        setPairingData(data);
        syncTimerFromExpiry(data?.expiresAt);
      },
      onError: (err: any) => {
        Alert.alert('Error', err?.message || 'Unable to regenerate code.');
      },
    });
  };

  const pairingCode = pairingData?.pairingCode || '';

  const handleCopyCode = () => {
    if (!pairingCode) return;
    Clipboard.setString(pairingCode);
    Alert.alert('Copied', `Pairing code ${pairingCode} copied!`);
  };

  const handleShareCode = async () => {
    if (!pairingCode) return;
    try {
      await Share.share({
        message: `Install Child App and enter this pairing code to link your device: ${pairingCode}`,
      });
    } catch {
      Alert.alert('Error', 'Unable to share code right now.');
    }
  };

  const isLoading = generateMutation.isPending || recreateMutation.isPending;
  const formattedCode =
    pairingCode.length === 6
      ? `${pairingCode.slice(0, 3)}  ${pairingCode.slice(3)}`
      : '---  ---';

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Top Header (Skip button removed) */}
      <View style={styles.header}>
        {!isInitialSetup ? (
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Icon name="arrow-back" size={24} color="#111827" />
          </TouchableOpacity>
        ) : (
          <View style={{ width: 24 }} />
        )}

        <Text style={styles.headerTitle}>Bind Child Device</Text>

        <View style={{ width: 24 }} />
      </View>

      <View style={styles.container}>
        {/* Pairing Code Card */}
        <View style={styles.codeCard}>
          <View style={styles.iconCircle}>
            <Icon name="link-outline" size={30} color="#2563EB" />
          </View>

          <Text style={styles.cardTitle}>Pairing Code</Text>
          <Text style={styles.cardSubtitle}>
            Enter this 6-digit code in the Child App on your child&apos;s phone
          </Text>

          <View style={styles.codeBox}>
            {isLoading ? (
              <ActivityIndicator size="small" color="#2563EB" />
            ) : (
              <Text
                style={[
                  styles.codeText,
                  secondsLeft === 0 && { color: '#9CA3AF' },
                ]}
              >
                {formattedCode}
              </Text>
            )}
          </View>

          {secondsLeft > 0 ? (
            <View style={styles.timerRow}>
              <Icon name="time-outline" size={16} color="#D97706" />
              <Text style={styles.timerText}>
                Code expires in {formatTimer(secondsLeft)}
              </Text>
            </View>
          ) : (
            !isLoading && (
              <TouchableOpacity
                style={styles.regenerateBtn}
                onPress={handleRegenerate}
              >
                <Icon name="refresh" size={16} color="#2563EB" />
                <Text style={styles.regenerateText}>Regenerate Code</Text>
              </TouchableOpacity>
            )
          )}

          <View style={styles.actionRow}>
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={handleCopyCode}
              disabled={!pairingCode || isLoading}
            >
              <Icon name="copy-outline" size={18} color="#2563EB" />
              <Text style={styles.secondaryBtnText}>Copy Code</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={handleShareCode}
              disabled={!pairingCode || isLoading}
            >
              <Icon name="share-social-outline" size={18} color="#FFFFFF" />
              <Text style={styles.primaryBtnText}>Share</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Instructions Card */}
        <View style={styles.stepsCard}>
          <Text style={styles.stepsHeader}>How to connect:</Text>

          <View style={styles.stepRow}>
            <View style={styles.stepBadge}>
              <Text style={styles.stepNum}>1</Text>
            </View>
            <Text style={styles.stepText}>
              Download & open <Text style={styles.bold}>Child App</Text> on your
              child&apos;s device.
            </Text>
          </View>

          <View style={styles.stepRow}>
            <View style={styles.stepBadge}>
              <Text style={styles.stepNum}>2</Text>
            </View>
            <Text style={styles.stepText}>
              Enter the <Text style={styles.bold}>6-digit pairing code</Text>{' '}
              shown above.
            </Text>
          </View>

          <View style={[styles.stepRow, { marginBottom: 0 }]}>
            <View style={styles.stepBadge}>
              <Text style={styles.stepNum}>3</Text>
            </View>
            <Text style={styles.stepText}>
              Once paired, you will see a live confirmation and can head to your
              dashboard.
            </Text>
          </View>
        </View>

        {/* Real-time Listening Status */}
        <View style={styles.listeningFooter}>
          <View style={styles.pulseDot} />
          <Text style={styles.listeningText}>
            Waiting for child device to connect in real time...
          </Text>
        </View>
      </View>

      {/* Real-time Half Bottom Sheet Modal ("Device Added!" -> OK -> Home) */}
      <Modal
        visible={addedModalVisible}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={handleGoToHome}
      >
        <Pressable style={styles.modalBackdrop} onPress={handleGoToHome}>
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            {/* Top Illustration Banner */}
            <View style={styles.modalIllustrationHeader}>
              <View style={styles.modalDragHandle} />
              <View style={styles.modalTopRightCircle} />

              <View style={styles.modalIllustrationCenter}>
                <View style={styles.modalLocationBadge}>
                  <Icon name="location" size={16} color="#2563EB" />
                </View>

                <View style={styles.modalPhoneMockup}>
                  <View style={styles.modalShieldCircle}>
                    <Icon name="checkmark" size={22} color="#FFFFFF" />
                  </View>
                  <View style={styles.modalClockBadge}>
                    <Icon name="time" size={14} color="#FFFFFF" />
                  </View>
                </View>

                <View style={styles.modalKidBadge}>
                  <Icon name="happy" size={34} color="#F59E0B" />
                </View>
              </View>
            </View>

            {/* Modal Content */}
            <View style={styles.modalBody}>
              <Text style={styles.modalTitle}>{pairedDeviceName} Added!</Text>

              <Text style={styles.modalDescription}>
                You can now track your child&apos;s location and set up parental
                controls.
              </Text>

              <Text style={styles.modalSubDescription}>
                For best results, we encourage you to discuss and create a
                &quot;Family Tech Agreement&quot; with your child.
              </Text>

              <TouchableOpacity
                activeOpacity={0.85}
                style={styles.modalOkButton}
                onPress={handleGoToHome}
              >
                <Text style={styles.modalOkButtonText}>OK</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
};

export default BindChildDeviceScreen;

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F5F6F8' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  headerTitle: { fontSize: 19, fontWeight: '700', color: '#111827' },
  container: { flex: 1, paddingHorizontal: 16, paddingTop: 8 },
  codeCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 22,
    alignItems: 'center',
    marginBottom: 18,
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  cardTitle: { fontSize: 18, fontWeight: '700', color: '#111827' },
  cardSubtitle: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 18,
    paddingHorizontal: 10,
  },
  codeBox: {
    backgroundColor: '#F3F4F6',
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 12,
    minWidth: 180,
    alignItems: 'center',
  },
  codeText: {
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: 3,
    color: '#2563EB',
  },
  timerRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 18 },
  timerText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#D97706',
    marginLeft: 5,
  },
  regenerateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 18,
  },
  regenerateText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#2563EB',
    marginLeft: 5,
  },
  actionRow: { flexDirection: 'row', width: '100%', gap: 12 },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EFF6FF',
    paddingVertical: 12,
    borderRadius: 12,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#2563EB',
    marginLeft: 6,
  },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563EB',
    paddingVertical: 12,
    borderRadius: 12,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
    marginLeft: 6,
  },
  stepsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
  },
  stepsHeader: {
    fontSize: 15,
    fontWeight: '700',
    color: '#111827',
    marginBottom: 14,
  },
  stepRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
  stepBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  stepNum: { fontSize: 12, fontWeight: '700', color: '#4F46E5' },
  stepText: { flex: 1, fontSize: 13, color: '#4B5563', lineHeight: 18 },
  bold: { fontWeight: '700', color: '#111827' },
  listeningFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 22,
    paddingVertical: 10,
  },
  pulseDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#16A34A',
    marginRight: 8,
  },
  listeningText: { fontSize: 13, color: '#4B5563', fontWeight: '500' },

  // Half Bottom Sheet Modal Styles
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    overflow: 'hidden',
  },
  modalIllustrationHeader: {
    backgroundColor: '#EBF2FE',
    paddingTop: 12,
    paddingBottom: 24,
    alignItems: 'center',
    position: 'relative',
  },
  modalDragHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
    marginBottom: 16,
  },
  modalTopRightCircle: {
    position: 'absolute',
    top: 14,
    right: 18,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#CBD5E1',
    opacity: 0.7,
  },
  modalIllustrationCenter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 115,
    position: 'relative',
  },
  modalLocationBadge: {
    position: 'absolute',
    top: 2,
    right: -12,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
    zIndex: 3,
  },
  modalPhoneMockup: {
    width: 64,
    height: 98,
    borderRadius: 14,
    backgroundColor: '#22C55E',
    borderWidth: 3,
    borderColor: '#1E293B',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  modalShieldCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalClockBadge: {
    position: 'absolute',
    bottom: 10,
    left: -12,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#F472B6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalKidBadge: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -10,
    marginTop: 22,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  modalBody: {
    paddingHorizontal: 24,
    paddingTop: 22,
    paddingBottom: 28,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#111827',
    textAlign: 'center',
    marginBottom: 14,
  },
  modalDescription: {
    fontSize: 15,
    color: '#4B5563',
    lineHeight: 22,
    marginBottom: 12,
  },
  modalSubDescription: {
    fontSize: 15,
    color: '#4B5563',
    lineHeight: 22,
    marginBottom: 26,
  },
  modalOkButton: {
    backgroundColor: '#3B66F5',
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
  },
  modalOkButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
});
