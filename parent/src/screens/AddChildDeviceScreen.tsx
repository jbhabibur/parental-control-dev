import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Share,
  StyleSheet,
  ScrollView,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import DeviceInfo from 'react-native-device-info';
import apiClient from '../api/client';
import { socket } from '../services/socketService';
import { RootStackParamList } from '../navigation/AppNavigator';

// ==========================================
// 1. TYPES (Matched with Backend Controller)
// ==========================================
interface GenerateCodeResponse {
  success: boolean;
  code: string;
  expiresAt: string;
  message?: string;
}

type Props = NativeStackScreenProps<RootStackParamList, 'AddChildDevice'>;

// ==========================================
// 2. SERVICE (API Logic)
// ==========================================
const generateBindingCodeService = async (): Promise<GenerateCodeResponse> => {
  let parentHardwareId: string | undefined;
  try {
    parentHardwareId = await DeviceInfo.getUniqueId();
  } catch { }
  const response = await apiClient.post<GenerateCodeResponse>(
    '/binding/generate',
    { parentHardwareId },
  );
  return response.data;
};

// ==========================================
// 3. UI COMPONENT
// ==========================================
const AddChildDeviceScreen: React.FC<Props> = ({ navigation }) => {
  const [code, setCode] = useState<string>('');
  const [expiresAt, setExpiresAt] = useState<Date | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [bindingInProgress, setBindingInProgress] = useState<boolean>(false);
  const [loadingDashboard, setLoadingDashboard] = useState<boolean>(false);
  const [boundDeviceName, setBoundDeviceName] = useState<string | null>(null);
  const hasCompletedRef = React.useRef<boolean>(false);

  const fetchNewCode = useCallback(async () => {
    try {
      setLoading(true);
      const data = await generateBindingCodeService();

      if (data.success && data.code) {
        setCode(data.code);
        const expiryDate = new Date(data.expiresAt);
        setExpiresAt(expiryDate);

        const diffSec = Math.max(
          0,
          Math.floor((expiryDate.getTime() - Date.now()) / 1000),
        );
        setSecondsLeft(diffSec);
      }
    } catch (error: any) {
      const message =
        error.response?.data?.message ||
        'Failed to generate binding code. Please try again.';
      Alert.alert('Error', message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchNewCode();
  }, [fetchNewCode]);

  const completeAndRedirectHome = useCallback(
    async (devName: string) => {
      if (hasCompletedRef.current) return;
      hasCompletedRef.current = true;
      setBoundDeviceName(devName || 'Child Device');
      setBindingInProgress(false);
      setLoadingDashboard(true);
      try {
        const res = await apiClient.get('/parent/dashboard');
        const freshParent = res.data?.data;
        if (res.data?.success && freshParent) {
          setLoadingDashboard(false);
          navigation.reset({
            index: 0,
            routes: [{ name: 'Home', params: { parent: freshParent } }],
          });
          return;
        }
      } catch { }
      setLoadingDashboard(false);
      navigation.goBack();
    },
    [navigation],
  );

  useEffect(() => {
    const handleBindingInProgress = () => {
      if (!hasCompletedRef.current) {
        setBindingInProgress(true);
      }
    };

    const handleDeviceBound = (payload: {
      device?: { deviceName?: string };
    }) => {
      completeAndRedirectHome(payload?.device?.deviceName || 'Child Device');
    };

    socket.on('parent:binding_in_progress', handleBindingInProgress);
    socket.on('parent:device_bound', handleDeviceBound);
    return () => {
      socket.off('parent:binding_in_progress', handleBindingInProgress);
      socket.off('parent:device_bound', handleDeviceBound);
    };
  }, [completeAndRedirectHome]);

  // Reliable 2-second status poller fallback alongside Socket.IO
  useEffect(() => {
    if (!code) return;
    const poller = setInterval(async () => {
      if (hasCompletedRef.current) return;
      try {
        const res = await apiClient.get(`/binding/status/${code}`);
        const st = res.data?.status;
        if (st === 'IN_PROGRESS' && !hasCompletedRef.current) {
          setBindingInProgress(true);
        } else if (st === 'COMPLETED') {
          clearInterval(poller);
          completeAndRedirectHome(
            res.data?.device?.deviceName || 'Child Device',
          );
        }
      } catch { }
    }, 2000);
    return () => clearInterval(poller);
  }, [code, completeAndRedirectHome]);

  useEffect(() => {
    if (!expiresAt) return;

    const interval = setInterval(() => {
      const remaining = Math.max(
        0,
        Math.floor((expiresAt.getTime() - Date.now()) / 1000),
      );
      setSecondsLeft(remaining);

      if (remaining === 0) {
        clearInterval(interval);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [expiresAt]);

  const formatTime = (totalSeconds: number): string => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const formattedCodeGroups = [
    code.slice(0, 3) || '---',
    code.slice(3, 6) || '---',
    code.slice(6, 9) || '---',
  ];

  const handleShareCode = async (): Promise<void> => {
    if (!code) return;
    try {
      await Share.share({
        message: `Use this 9-digit binding code to connect your child device: ${formattedCodeGroups.join(
          ' ',
        )}`,
      });
    } catch (error) {
      console.log('Share error:', error);
    }
  };

  // Return to HomeScreen; useFocusEffect on HomeScreen automatically fetches updated dashboard
  const handleDone = (): void => {
    navigation.goBack();
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Top Bar */}
        <View style={styles.topBar}>
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            style={styles.backButton}
          >
            <Text style={styles.backIcon}>←</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Add Child Device</Text>
          <View style={styles.placeholderSpace} />
        </View>

        {/* Main Code Card */}
        <View style={styles.card}>
          <Text style={styles.cardBadge}>BINDING CODE</Text>
          <Text style={styles.cardTitle}>Link Child's Phone</Text>
          <Text style={styles.cardSubtitle}>
            Open the Child App (or SafeBrowser if Child App is not installed) on
            your child’s device and enter this 9-digit code to pair it.
          </Text>

          {/* 9-Digit Display Box (3 - 3 - 3) */}
          <View style={styles.codeBox}>
            {loading ? (
              <ActivityIndicator size="large" color="#3B66F5" />
            ) : (
              <View style={styles.codeRow}>
                <Text style={styles.codeGroup}>{formattedCodeGroups[0]}</Text>
                <Text style={styles.codeGroup}>{formattedCodeGroups[1]}</Text>
                <Text style={styles.codeGroup}>{formattedCodeGroups[2]}</Text>
              </View>
            )}
          </View>

          {/* Expiration Timer or Expired Notice */}
          {!loading && (
            <View style={styles.timerContainer}>
              {secondsLeft > 0 ? (
                <Text style={styles.timerText}>
                  Code expires in{' '}
                  <Text style={styles.timerBold}>
                    {formatTime(secondsLeft)}
                  </Text>
                </Text>
              ) : (
                <Text style={styles.expiredText}>
                  This binding code has expired. Generate a new one.
                </Text>
              )}
            </View>
          )}

          {/* Share & Refresh Actions */}
          <View style={styles.actionRow}>
            <TouchableOpacity
              style={[styles.secondaryBtn, loading && styles.disabledBtn]}
              onPress={fetchNewCode}
              disabled={loading}
            >
              <Text style={styles.secondaryBtnText}>↻ New Code</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.primaryBtn,
                (loading || secondsLeft === 0) && styles.disabledBtn,
              ]}
              onPress={handleShareCode}
              disabled={loading || secondsLeft === 0}
            >
              <Text style={styles.primaryBtnText}>Share Code</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Step-by-Step Instructions */}
        <View style={styles.stepsContainer}>
          <Text style={styles.stepsHeading}>How to connect:</Text>

          <View style={styles.stepRow}>
            <View style={styles.stepCircle}>
              <Text style={styles.stepNumber}>1</Text>
            </View>
            <Text style={styles.stepText}>
              Install and open the Child App on your child's Android phone.
            </Text>
          </View>

          <View style={styles.stepRow}>
            <View style={styles.stepCircle}>
              <Text style={styles.stepNumber}>2</Text>
            </View>
            <Text style={styles.stepText}>
              Enter the 9-digit binding code shown above and tap OK.
            </Text>
          </View>

          <View style={styles.stepRow}>
            <View style={styles.stepCircle}>
              <Text style={styles.stepNumber}>3</Text>
            </View>
            <Text style={styles.stepText}>
              Grant the required permissions on the child device to start
              monitoring.
            </Text>
          </View>
        </View>

        {/* Done Button */}
        <TouchableOpacity
          style={styles.doneButton}
          onPress={handleDone}
          activeOpacity={0.85}
        >
          <Text style={styles.doneButtonText}>Done</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Non-dismissible Loading Popup while Child is completing binding & loading Home data */}
      <Modal
        visible={bindingInProgress || loadingDashboard}
        transparent
        animationType="fade"
        onRequestClose={() => { }}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              { maxWidth: 310, paddingVertical: 26, borderRadius: 20 },
            ]}
          >
            <ActivityIndicator size="large" color="#2563EB" />
            <Text style={[styles.modalTitle, { marginTop: 14 }]}>
              {loadingDashboard
                ? `${boundDeviceName || 'Child Device'} Added!`
                : 'Linking Child Device...'}
            </Text>
            <Text style={styles.modalSubtitle}>
              {loadingDashboard
                ? 'Loading Parent Dashboard data before opening Home...'
                : 'Please wait while the child device completes setup.'}
            </Text>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

// ==========================================
// 4. STYLES
// ==========================================
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  scrollContent: {
    flexGrow: 1,
    padding: 20,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  backButton: {
    padding: 4,
  },
  backIcon: {
    fontSize: 24,
    color: '#1F2937',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
  },
  placeholderSpace: {
    width: 28,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 24,
  },
  cardBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#3B66F5',
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    letterSpacing: 1,
    marginBottom: 12,
  },
  cardTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#111827',
    marginBottom: 8,
  },
  cardSubtitle: {
    fontSize: 13.5,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  codeBox: {
    width: '100%',
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    paddingVertical: 18,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 72,
    marginBottom: 14,
  },
  codeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18,
  },
  codeGroup: {
    fontSize: 28,
    fontWeight: '800',
    color: '#111827',
    letterSpacing: 3,
  },
  timerContainer: {
    marginBottom: 22,
  },
  timerText: {
    fontSize: 13.5,
    color: '#6B7280',
  },
  timerBold: {
    fontWeight: '700',
    color: '#3B66F5',
  },
  expiredText: {
    fontSize: 13.5,
    color: '#DC2626',
    fontWeight: '500',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  secondaryBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 24,
    paddingVertical: 12,
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#374151',
  },
  primaryBtn: {
    flex: 1,
    backgroundColor: '#3B66F5',
    borderRadius: 24,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  disabledBtn: {
    opacity: 0.5,
  },
  stepsContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 24,
  },
  stepsHeading: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1F2937',
    marginBottom: 14,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 12,
    gap: 12,
  },
  stepCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  stepNumber: {
    fontSize: 12,
    fontWeight: '700',
    color: '#3B66F5',
  },
  stepText: {
    flex: 1,
    fontSize: 13.5,
    color: '#4B5563',
    lineHeight: 20,
  },
  doneButton: {
    marginTop: 'auto',
    backgroundColor: '#111827',
    borderRadius: 28,
    paddingVertical: 15,
    alignItems: 'center',
  },
  doneButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
  },
  modalIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  modalIconText: {
    fontSize: 30,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 6,
    textAlign: 'center',
  },
  modalSubtitle: {
    fontSize: 13.5,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 18,
  },
  modalInfoCard: {
    width: '100%',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 20,
    gap: 8,
  },
  modalInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalInfoLabel: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '600',
  },
  modalInfoValue: {
    fontSize: 13.5,
    color: '#0F172A',
    fontWeight: '700',
  },
  modalDoneBtn: {
    width: '100%',
    backgroundColor: '#3B66F5',
    borderRadius: 28,
    paddingVertical: 14,
    alignItems: 'center',
  },
  modalDoneText: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '700',
  },
});

export default AddChildDeviceScreen;
