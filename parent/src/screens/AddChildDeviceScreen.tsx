import React, { useState, useEffect, useCallback, useRef } from 'react';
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
  StatusBar,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import DeviceInfo from 'react-native-device-info';
import {
  ArrowLeft,
  RefreshCw,
  Share2,
  Smartphone,
  KeyRound,
  CheckCircle2,
  Clock,
} from 'lucide-react-native';
import apiClient from '../api/client';
import { socket } from '../services/socketService';
import { RootStackParamList } from '../navigation/AppNavigator';
import { useTheme } from '../theme/theme';
import { useLanguage } from '../i18n/LanguageContext';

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
// 2. RESPONSIVE HELPERS
// ==========================================
const BASE_WIDTH = 390;

const rScale = (size: number, screenWidth: number, factor = 0.25): number => {
  const scaled = (screenWidth / BASE_WIDTH) * size;
  return Math.round(size + (scaled - size) * factor);
};

const rFont = (size: number, screenWidth: number): number => {
  const scaledSize = rScale(size, screenWidth, 0.25);
  return Math.round(PixelRatio.roundToNearestPixel(scaledSize));
};

// ==========================================
// 3. SERVICE (API Logic)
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
// 4. UI COMPONENT
// ==========================================
const AddChildDeviceScreen: React.FC<Props> = ({ navigation }) => {
  const { width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { theme, themeMode } = useTheme();
  const { t } = useLanguage();

  const isSmallScreen = screenWidth < 360;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 640 : undefined;
  const hPad = rScale(isSmallScreen ? 14 : 18, screenWidth);
  const topInsetPad = Math.max(insets.top, StatusBar.currentHeight || 0);

  const colors = {
    bg: theme.bg,
    cardBg: theme.surface,
    surfaceMuted: theme.surfaceMuted,
    textPrimary: theme.textPrimary,
    textSecondary: theme.textSecondary,
    border: theme.border,
    primary: theme.primary,
    primarySoft: theme.primarySoft,
    onPrimary: theme.onPrimary,
    secondary: theme.secondary,
    secondarySoft: theme.secondarySoft,
    onSecondary: theme.onSecondary,
    success: theme.success,
    successSoft: theme.successSoft,
    danger: theme.danger,
  };

  const [code, setCode] = useState<string>('');
  const [expiresAt, setExpiresAt] = useState<Date | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [bindingInProgress, setBindingInProgress] = useState<boolean>(false);
  const [loadingDashboard, setLoadingDashboard] = useState<boolean>(false);
  const [boundDeviceName, setBoundDeviceName] = useState<string | null>(null);
  const hasCompletedRef = useRef<boolean>(false);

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
        t('failedGenerateCodeMsg') ||
        'Failed to generate binding code. Please try again.';
      Alert.alert(t('errorTitle') || 'Error', message);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    fetchNewCode();
  }, [fetchNewCode]);

  const completeAndRedirectHome = useCallback(
    async (devName: string) => {
      if (hasCompletedRef.current) return;
      hasCompletedRef.current = true;
      setBoundDeviceName(devName || t('childDeviceDefault') || 'Child Device');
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
    [navigation, t],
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
      completeAndRedirectHome(
        payload?.device?.deviceName || t('childDeviceDefault') || 'Child Device',
      );
    };

    socket.on('parent:binding_in_progress', handleBindingInProgress);
    socket.on('parent:device_bound', handleDeviceBound);
    return () => {
      socket.off('parent:binding_in_progress', handleBindingInProgress);
      socket.off('parent:device_bound', handleDeviceBound);
    };
  }, [completeAndRedirectHome, t]);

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
            res.data?.device?.deviceName ||
            t('childDeviceDefault') ||
            'Child Device',
          );
        }
      } catch { }
    }, 2000);
    return () => clearInterval(poller);
  }, [code, completeAndRedirectHome, t]);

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
        message: `${t('shareBindingPrefix') ||
          'Use this 9-digit binding code to connect your child device:'
          } ${formattedCodeGroups.join(' ')}`,
      });
    } catch (error) {
      console.log('Share error:', error);
    }
  };

  // Return to HomeScreen; useFocusEffect on HomeScreen automatically fetches updated dashboard
  const handleDone = (): void => {
    navigation.goBack();
  };

  const steps = [
    {
      num: '1',
      text:
        t('bindingStep1') ||
        "Install and open the Child App on your child's Android phone.",
    },
    {
      num: '2',
      text:
        t('bindingStep2') ||
        'Enter the 9-digit binding code shown above and tap OK.',
    },
    {
      num: '3',
      text:
        t('bindingStep3') ||
        'Grant the required permissions on the child device to start monitoring.',
    },
  ];

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.bg }]}
      edges={['left', 'right', 'bottom']}
    >
      <StatusBar barStyle={themeMode === 'dark' ? 'light-content' : 'dark-content'} />

      {/* Top Bar */}
      <View
        style={[
          styles.topHeader,
          {
            backgroundColor: colors.primary,
            paddingTop: topInsetPad + rScale(10, screenWidth),
            paddingBottom: rScale(14, screenWidth),
            paddingHorizontal: hPad,
          },
        ]}
      >
        <View
          style={[
            styles.headerInner,
            contentMaxWidth
              ? { maxWidth: contentMaxWidth, alignSelf: 'center' }
              : null,
          ]}
        >
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            style={styles.backButton}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <ArrowLeft
              size={rFont(22, screenWidth)}
              color={colors.onPrimary}
              strokeWidth={2.2}
            />
          </TouchableOpacity>
          <Text
            style={[
              styles.headerTitle,
              {
                color: colors.onPrimary,
                fontSize: rFont(18, screenWidth),
              },
            ]}
            numberOfLines={1}
          >
            {t('addChildDeviceTitle') || 'Add Child Device'}
          </Text>
          <View style={styles.placeholderSpace} />
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: hPad,
            paddingTop: rScale(18, screenWidth),
            paddingBottom: rScale(28, screenWidth),
            maxWidth: contentMaxWidth,
            width: '100%',
            alignSelf: 'center',
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Main Code Card */}
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.cardBg,
              borderColor: colors.border,
              padding: rScale(isSmallScreen ? 18 : 22, screenWidth),
              marginBottom: rScale(16, screenWidth),
            },
          ]}
        >
          <View
            style={[
              styles.cardBadgeRow,
              {
                backgroundColor: colors.primarySoft,
              },
            ]}
          >
            <KeyRound
              size={rFont(13, screenWidth)}
              color={colors.primary}
              strokeWidth={2.2}
            />
            <Text
              style={[
                styles.cardBadgeText,
                {
                  color: colors.primary,
                  fontSize: rFont(11, screenWidth),
                },
              ]}
            >
              {t('bindingCodeBadge') || 'BINDING CODE'}
            </Text>
          </View>

          <Text
            style={[
              styles.cardTitle,
              {
                color: colors.textPrimary,
                fontSize: rFont(20, screenWidth),
              },
            ]}
          >
            {t('linkChildsPhoneTitle') || "Link Child's Phone"}
          </Text>
          <Text
            style={[
              styles.cardSubtitle,
              {
                color: colors.textSecondary,
                fontSize: rFont(13.5, screenWidth),
                lineHeight: rFont(20, screenWidth),
              },
            ]}
          >
            {t('linkChildsPhoneSubtitle') ||
              'Open the Child App on your child’s device and enter this 9-digit code to pair it.'}
          </Text>

          {/* 9-Digit Display Box (3 - 3 - 3) */}
          <View
            style={[
              styles.codeBox,
              {
                backgroundColor: colors.surfaceMuted,
                borderColor: colors.border,
                paddingVertical: rScale(18, screenWidth),
                paddingHorizontal: rScale(14, screenWidth),
                marginBottom: rScale(14, screenWidth),
              },
            ]}
          >
            {loading ? (
              <ActivityIndicator size="large" color={colors.primary} />
            ) : (
              <View style={styles.codeRow}>
                <Text
                  style={[
                    styles.codeGroup,
                    {
                      color: colors.textPrimary,
                      fontSize: rFont(isSmallScreen ? 23 : 27, screenWidth),
                    },
                  ]}
                >
                  {formattedCodeGroups[0]}
                </Text>
                <Text
                  style={[
                    styles.codeGroup,
                    {
                      color: colors.textPrimary,
                      fontSize: rFont(isSmallScreen ? 23 : 27, screenWidth),
                    },
                  ]}
                >
                  {formattedCodeGroups[1]}
                </Text>
                <Text
                  style={[
                    styles.codeGroup,
                    {
                      color: colors.textPrimary,
                      fontSize: rFont(isSmallScreen ? 23 : 27, screenWidth),
                    },
                  ]}
                >
                  {formattedCodeGroups[2]}
                </Text>
              </View>
            )}
          </View>

          {/* Expiration Timer or Expired Notice */}
          {!loading && (
            <View
              style={[
                styles.timerContainer,
                { marginBottom: rScale(20, screenWidth) },
              ]}
            >
              {secondsLeft > 0 ? (
                <View style={styles.timerInlineRow}>
                  <Clock
                    size={rFont(14, screenWidth)}
                    color={colors.primary}
                    strokeWidth={2.2}
                  />
                  <Text
                    style={[
                      styles.timerText,
                      {
                        color: colors.textSecondary,
                        fontSize: rFont(13.5, screenWidth),
                      },
                    ]}
                  >
                    {t('codeExpiresInPrefix') || 'Code expires in'}{' '}
                    <Text
                      style={[
                        styles.timerBold,
                        { color: colors.primary },
                      ]}
                    >
                      {formatTime(secondsLeft)}
                    </Text>
                  </Text>
                </View>
              ) : (
                <Text
                  style={[
                    styles.expiredText,
                    {
                      color: colors.danger,
                      fontSize: rFont(13.5, screenWidth),
                    },
                  ]}
                >
                  {t('bindingCodeExpiredMsg') ||
                    'This binding code has expired. Generate a new one.'}
                </Text>
              )}
            </View>
          )}

          {/* Share & Refresh Actions */}
          <View style={styles.actionRow}>
            <TouchableOpacity
              style={[
                styles.secondaryBtn,
                {
                  backgroundColor: colors.cardBg,
                  borderColor: colors.border,
                  paddingVertical: rScale(12, screenWidth),
                },
                loading && styles.disabledBtn,
              ]}
              onPress={fetchNewCode}
              disabled={loading}
              activeOpacity={0.8}
            >
              <RefreshCw
                size={rFont(15, screenWidth)}
                color={colors.textPrimary}
                strokeWidth={2.2}
              />
              <Text
                style={[
                  styles.secondaryBtnText,
                  {
                    color: colors.textPrimary,
                    fontSize: rFont(14, screenWidth),
                  },
                ]}
              >
                {t('newCodeButton') || 'New Code'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.primaryBtn,
                {
                  backgroundColor: colors.primary,
                  paddingVertical: rScale(12, screenWidth),
                },
                (loading || secondsLeft === 0) && styles.disabledBtn,
              ]}
              onPress={handleShareCode}
              disabled={loading || secondsLeft === 0}
              activeOpacity={0.85}
            >
              <Share2
                size={rFont(15, screenWidth)}
                color={colors.onPrimary}
                strokeWidth={2.2}
              />
              <Text
                style={[
                  styles.primaryBtnText,
                  {
                    color: colors.onPrimary,
                    fontSize: rFont(14, screenWidth),
                  },
                ]}
              >
                {t('shareCodeButton') || 'Share Code'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Step-by-Step Instructions */}
        <View
          style={[
            styles.stepsContainer,
            {
              backgroundColor: colors.cardBg,
              borderColor: colors.border,
              padding: rScale(18, screenWidth),
              marginBottom: rScale(20, screenWidth),
            },
          ]}
        >
          <Text
            style={[
              styles.stepsHeading,
              {
                color: colors.textPrimary,
                fontSize: rFont(15, screenWidth),
              },
            ]}
          >
            {t('howToConnectTitle') || 'How to connect:'}
          </Text>

          {steps.map(step => (
            <View key={step.num} style={styles.stepRow}>
              <View
                style={[
                  styles.stepCircle,
                  { backgroundColor: colors.primarySoft },
                ]}
              >
                <Text
                  style={[
                    styles.stepNumber,
                    {
                      color: colors.primary,
                      fontSize: rFont(12, screenWidth),
                    },
                  ]}
                >
                  {step.num}
                </Text>
              </View>
              <Text
                style={[
                  styles.stepText,
                  {
                    color: colors.textSecondary,
                    fontSize: rFont(13.5, screenWidth),
                    lineHeight: rFont(20, screenWidth),
                  },
                ]}
              >
                {step.text}
              </Text>
            </View>
          ))}
        </View>

        {/* Done Button */}
        <TouchableOpacity
          style={[
            styles.doneButton,
            {
              backgroundColor: colors.primary,
              paddingVertical: rScale(15, screenWidth),
            },
          ]}
          onPress={handleDone}
          activeOpacity={0.85}
        >
          <Text
            style={[
              styles.doneButtonText,
              {
                color: colors.onPrimary,
                fontSize: rFont(15.5, screenWidth),
              },
            ]}
          >
            {t('doneButton') || 'Done'}
          </Text>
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
              {
                backgroundColor: colors.cardBg,
                borderColor: colors.border,
                maxWidth: 320,
                paddingVertical: rScale(24, screenWidth),
                paddingHorizontal: rScale(20, screenWidth),
              },
            ]}
          >
            {loadingDashboard ? (
              <View
                style={[
                  styles.modalIconCircle,
                  { backgroundColor: colors.successSoft },
                ]}
              >
                <CheckCircle2
                  size={rFont(30, screenWidth)}
                  color={colors.success}
                  strokeWidth={2.2}
                />
              </View>
            ) : (
              <View
                style={[
                  styles.modalIconCircle,
                  { backgroundColor: colors.primarySoft },
                ]}
              >
                <Smartphone
                  size={rFont(28, screenWidth)}
                  color={colors.primary}
                  strokeWidth={2.2}
                />
              </View>
            )}

            <ActivityIndicator
              size="small"
              color={colors.primary}
              style={{ marginBottom: 10 }}
            />

            <Text
              style={[
                styles.modalTitle,
                {
                  color: colors.textPrimary,
                  fontSize: rFont(18, screenWidth),
                },
              ]}
            >
              {loadingDashboard
                ? `${boundDeviceName || t('childDeviceDefault') || 'Child Device'} ${t('addedSuffix') || 'Added!'
                }`
                : t('linkingChildDeviceTitle') || 'Linking Child Device...'}
            </Text>
            <Text
              style={[
                styles.modalSubtitle,
                {
                  color: colors.textSecondary,
                  fontSize: rFont(13.5, screenWidth),
                  lineHeight: rFont(20, screenWidth),
                },
              ]}
            >
              {loadingDashboard
                ? t('loadingDashboardBeforeHomeMsg') ||
                'Loading Parent Dashboard data before opening Home...'
                : t('waitChildSetupMsg') ||
                'Please wait while the child device completes setup.'}
            </Text>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

// ==========================================
// 5. STYLES
// ==========================================
const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topHeader: {
    width: '100%',
  },
  headerInner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  scrollContent: {
    flexGrow: 1,
  },
  backButton: {
    padding: 4,
  },
  headerTitle: {
    fontWeight: '700',
  },
  placeholderSpace: {
    width: 28,
  },
  card: {
    borderRadius: 16,
    alignItems: 'center',
    borderWidth: 1,
  },
  cardBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
    marginBottom: 12,
  },
  cardBadgeText: {
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  cardTitle: {
    fontWeight: '700',
    marginBottom: 8,
    textAlign: 'center',
  },
  cardSubtitle: {
    textAlign: 'center',
    marginBottom: 22,
  },
  codeBox: {
    width: '100%',
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 72,
  },
  codeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  codeGroup: {
    fontWeight: '800',
    letterSpacing: 3,
  },
  timerContainer: {
    alignItems: 'center',
  },
  timerInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  timerText: {},
  timerBold: {
    fontWeight: '700',
  },
  expiredText: {
    fontWeight: '600',
    textAlign: 'center',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderWidth: 1,
    borderRadius: 24,
  },
  secondaryBtnText: {
    fontWeight: '600',
  },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: 24,
  },
  primaryBtnText: {
    fontWeight: '600',
  },
  disabledBtn: {
    opacity: 0.5,
  },
  stepsContainer: {
    borderRadius: 16,
    borderWidth: 1,
  },
  stepsHeading: {
    fontWeight: '700',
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
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  stepNumber: {
    fontWeight: '700',
  },
  stepText: {
    flex: 1,
  },
  doneButton: {
    marginTop: 'auto',
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneButtonText: {
    fontWeight: '700',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
  },
  modalIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  modalTitle: {
    fontWeight: '800',
    marginBottom: 6,
    textAlign: 'center',
  },
  modalSubtitle: {
    textAlign: 'center',
  },
});

export default AddChildDeviceScreen;