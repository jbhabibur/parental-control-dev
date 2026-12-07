import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  Switch,
  StatusBar,
  StyleSheet,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Keychain from 'react-native-keychain';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react-native';
import apiClient from '../api/client';
import { socket } from '../services/socketService';
import { RootStackParamList } from '../navigation/AppNavigator';
import { useTheme } from '../theme/theme';
import { ChildDevice, AppManagementMode } from './HomeScreen';

type StrictProtectionMode = 'BLOCK_ALL' | 'APPROVAL_REQUIRED' | 'ALLOW_ALL';

type Props = NativeStackScreenProps<RootStackParamList, 'AppInstallProtection'>;

const BASE_WIDTH = 375;

const rScale = (size: number, screenWidth: number, factor = 0.5): number => {
  const scaled = (screenWidth / BASE_WIDTH) * size;
  return size + (scaled - size) * factor;
};

const rFont = (size: number, screenWidth: number): number =>
  Math.round(PixelRatio.roundToNearestPixel(rScale(size, screenWidth, 0.45)));

const normalizeStrictMode = (
  mode?: AppManagementMode | null,
): StrictProtectionMode => {
  if (mode === 'ALLOW_ALL') return 'ALLOW_ALL';
  if (mode === 'APPROVAL_REQUIRED') return 'APPROVAL_REQUIRED';
  return 'BLOCK_ALL';
};

const AppInstallProtectionScreen: React.FC<Props> = ({ route, navigation }) => {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();

  const isSmallScreen =
    screenWidth < 360 || (Number.isFinite(screenHeight) ? screenHeight : 800) < 680;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 540 : undefined;
  const hPad = rScale(isSmallScreen ? 16 : 20, screenWidth);

  const initialDevice = route.params.device as ChildDevice;
  const [device, setDevice] = useState<ChildDevice>(initialDevice);

  const [installMode, setInstallMode] = useState<StrictProtectionMode>(() =>
    normalizeStrictMode(initialDevice?.installMode),
  );
  const [uninstallMode, setUninstallMode] = useState<StrictProtectionMode>(() =>
    normalizeStrictMode(initialDevice?.uninstallMode),
  );

  const [initialLoading, setInitialLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const savingRef = useRef<boolean>(false);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showFeedback = useCallback((type: 'success' | 'error', text: string) => {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    setFeedbackBanner({ type, text });
    feedbackTimerRef.current = setTimeout(() => {
      setFeedbackBanner(null);
    }, 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const fetchProtectionStatus = useCallback(
    async (isPull = false) => {
      if (!device?.id) {
        setInitialLoading(false);
        return;
      }
      if (isPull) setRefreshing(true);

      try {
        const credentials = await Keychain.getGenericPassword();
        const token = credentials ? credentials.password : '';
        const res = await apiClient.get(
          `/app-management/${device.id}`,
          token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
        );
        const updated = res?.data?.data;
        if (updated && !savingRef.current) {
          const normInst = normalizeStrictMode(updated.installMode);
          const normUninst = normalizeStrictMode(updated.uninstallMode);
          setInstallMode(normInst);
          setUninstallMode(normUninst);
          setDevice(prev => ({
            ...prev,
            installMode: normInst,
            uninstallMode: normUninst,
            isDeviceOwner:
              typeof updated.isDeviceOwner === 'boolean'
                ? updated.isDeviceOwner
                : prev.isDeviceOwner,
          }));
        }
      } catch (err: any) {
        if (isPull) {
          showFeedback(
            'error',
            err?.response?.data?.message || 'Unable to refresh protection status.',
          );
        }
      } finally {
        setInitialLoading(false);
        setRefreshing(false);
      }
    },
    [device?.id, showFeedback],
  );

  useFocusEffect(
    useCallback(() => {
      fetchProtectionStatus(false);
    }, [fetchProtectionStatus]),
  );

  useEffect(() => {
    const handlePolicyUpdated = (payload: any) => {
      if (!payload || (payload.deviceId && payload.deviceId !== device?.id)) return;
      if (savingRef.current) return;
      const normInst = normalizeStrictMode(payload.installMode);
      const normUninst = normalizeStrictMode(payload.uninstallMode);
      setInstallMode(normInst);
      setUninstallMode(normUninst);
      setDevice(prev => ({
        ...prev,
        installMode: normInst,
        uninstallMode: normUninst,
      }));
    };

    const handleDeviceStatus = (payload: any) => {
      if (payload?.deviceId !== device?.id) return;
      if (typeof payload.isActive === 'boolean') {
        setDevice(prev => ({ ...prev, isActive: payload.isActive }));
      }
    };

    socket.on('parent:apps_updated', handlePolicyUpdated);
    socket.on('APP_MANAGEMENT_POLICY_UPDATED', handlePolicyUpdated);
    socket.on('device:status', handleDeviceStatus);
    return () => {
      socket.off('parent:apps_updated', handlePolicyUpdated);
      socket.off('APP_MANAGEMENT_POLICY_UPDATED', handlePolicyUpdated);
      socket.off('device:status', handleDeviceStatus);
    };
  }, [device?.id]);

  const applyModes = useCallback(
    async (
      nextInstall: StrictProtectionMode,
      nextUninstall: StrictProtectionMode,
      successLabel: string,
    ) => {
      if (!device?.id || savingRef.current) return;
      const prevInst = installMode;
      const prevUninst = uninstallMode;

      savingRef.current = true;
      setSaving(true);
      setInstallMode(nextInstall);
      setUninstallMode(nextUninstall);

      try {
        const credentials = await Keychain.getGenericPassword();
        const token = credentials ? credentials.password : '';
        const res = await apiClient.patch(
          `/app-management/${device.id}/protection-modes`,
          { installMode: nextInstall, uninstallMode: nextUninstall },
          token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
        );
        const saved = res?.data?.data;
        const finalInst = normalizeStrictMode(saved?.installMode ?? nextInstall);
        const finalUninst = normalizeStrictMode(saved?.uninstallMode ?? nextUninstall);
        setInstallMode(finalInst);
        setUninstallMode(finalUninst);
        setDevice(prev => ({
          ...prev,
          installMode: finalInst,
          uninstallMode: finalUninst,
        }));
        showFeedback('success', successLabel);
      } catch (err: any) {
        setInstallMode(prevInst);
        setUninstallMode(prevUninst);
        showFeedback(
          'error',
          err?.response?.data?.message ||
            'Could not save protection policy. Please check connection.',
        );
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [device?.id, installMode, uninstallMode, showFeedback],
  );

  const isStrictLockActive =
    installMode === 'BLOCK_ALL' && uninstallMode === 'BLOCK_ALL';
  const isInstallAllowed = installMode === 'ALLOW_ALL';
  const isUninstallAllowed = uninstallMode === 'ALLOW_ALL';
  const isApprovalModeActive =
    installMode === 'APPROVAL_REQUIRED' && uninstallMode === 'APPROVAL_REQUIRED';

  return (
    <View style={[styles.container, { backgroundColor: theme.screenBg }]}>
      <StatusBar barStyle="light-content" />

      <View
        style={[
          styles.header,
          {
            backgroundColor: theme.primary,
            paddingTop: Math.max(insets.top, StatusBar.currentHeight || 0) + 10,
            paddingBottom: rScale(14, screenWidth),
            paddingHorizontal: hPad,
          },
        ]}
      >
        <View
          style={[
            styles.headerInner,
            contentMaxWidth
              ? { maxWidth: contentMaxWidth, alignSelf: 'center', width: '100%' }
              : null,
          ]}
        >
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            activeOpacity={0.7}
            style={styles.backBtn}
          >
            <ArrowLeft size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={styles.headerTextWrap}>
            <Text style={[styles.headerTitle, { fontSize: rFont(17, screenWidth) }]}>
              Install & Uninstall Protection
            </Text>
            <Text
              style={[styles.headerSubtitle, { fontSize: rFont(12, screenWidth) }]}
              numberOfLines={1}
            >
              {device?.deviceName || 'Child Device'}
            </Text>
          </View>
          {saving ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
        </View>
      </View>

      {feedbackBanner ? (
        <View
          style={[
            styles.feedbackBar,
            {
              backgroundColor:
                feedbackBanner.type === 'success' ? '#ECFDF5' : '#FEF2F2',
              borderBottomColor:
                feedbackBanner.type === 'success' ? '#A7F3D0' : '#FECACA',
            },
          ]}
        >
          {feedbackBanner.type === 'success' ? (
            <CheckCircle2 size={16} color="#059669" />
          ) : (
            <ShieldAlert size={16} color="#DC2626" />
          )}
          <Text
            style={[
              styles.feedbackText,
              {
                color: feedbackBanner.type === 'success' ? '#065F46' : '#991B1B',
                fontSize: rFont(12.5, screenWidth),
              },
            ]}
          >
            {feedbackBanner.text}
          </Text>
        </View>
      ) : null}

      {initialLoading ? (
        <View style={styles.centerLoader}>
          <ActivityIndicator size="large" color={theme.primary} />
          <Text
            style={[
              styles.loadingText,
              { color: theme.textSecondary, fontSize: rFont(13, screenWidth) },
            ]}
          >
            Loading protection modes...
          </Text>
        </View>
      ) : (
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingHorizontal: hPad,
              paddingTop: rScale(18, screenWidth),
              paddingBottom: rScale(28, screenWidth) + insets.bottom,
            },
            contentMaxWidth
              ? { maxWidth: contentMaxWidth, alignSelf: 'center', width: '100%' }
              : null,
          ]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchProtectionStatus(true)}
              colors={[theme.primary]}
              tintColor={theme.primary}
            />
          }
        >
          <View
            style={[
              styles.toggleCard,
              {
                backgroundColor: theme.cardBg,
                borderColor: isStrictLockActive ? '#DC2626' : theme.border,
              },
            ]}
          >
            <View style={[styles.iconBadge, { backgroundColor: '#FEF2F2' }]}>
              <ShieldCheck size={20} color="#DC2626" />
            </View>
            <View style={styles.cardBody}>
              <Text
                style={[
                  styles.cardTitle,
                  { color: theme.textPrimary, fontSize: rFont(14.5, screenWidth) },
                ]}
              >
                1. Strict Lock (Install & Uninstall Block)
              </Text>
              <Text
                style={[
                  styles.cardDesc,
                  { color: theme.textSecondary, fontSize: rFont(12.2, screenWidth) },
                ]}
              >
                Default protection. Strictly blocks all app installs and uninstalls across Play Store, Xiaomi, Samsung, Oppo, APK & Launcher.
              </Text>
            </View>
            <Switch
              value={isStrictLockActive}
              disabled={saving}
              trackColor={{ false: '#CBD5E1', true: '#FCA5A5' }}
              thumbColor={isStrictLockActive ? '#DC2626' : '#F8FAFC'}
              onValueChange={val =>
                applyModes(
                  val ? 'BLOCK_ALL' : 'ALLOW_ALL',
                  val ? 'BLOCK_ALL' : 'ALLOW_ALL',
                  val
                    ? 'Strict Lock enabled: All installs & uninstalls blocked'
                    : 'Strict Lock disabled',
                )
              }
            />
          </View>

          <View
            style={[
              styles.toggleCard,
              {
                backgroundColor: theme.cardBg,
                borderColor: isInstallAllowed ? '#059669' : theme.border,
              },
            ]}
          >
            <View style={[styles.iconBadge, { backgroundColor: '#ECFDF5' }]}>
              <Download size={20} color="#059669" />
            </View>
            <View style={styles.cardBody}>
              <Text
                style={[
                  styles.cardTitle,
                  { color: theme.textPrimary, fontSize: rFont(14.5, screenWidth) },
                ]}
              >
                2. Install All Allow
              </Text>
              <Text
                style={[
                  styles.cardDesc,
                  { color: theme.textSecondary, fontSize: rFont(12.2, screenWidth) },
                ]}
              >
                ON: Child can install apps from Play Store, OEM stores & APKs. OFF: All installs blocked.
              </Text>
            </View>
            <Switch
              value={isInstallAllowed}
              disabled={saving}
              trackColor={{ false: '#CBD5E1', true: '#6EE7B7' }}
              thumbColor={isInstallAllowed ? '#059669' : '#F8FAFC'}
              onValueChange={val =>
                applyModes(
                  val ? 'ALLOW_ALL' : 'BLOCK_ALL',
                  uninstallMode === 'APPROVAL_REQUIRED' ? 'BLOCK_ALL' : uninstallMode,
                  val ? 'Install Allow All enabled' : 'Install Block All enabled',
                )
              }
            />
          </View>

          <View
            style={[
              styles.toggleCard,
              {
                backgroundColor: theme.cardBg,
                borderColor: isUninstallAllowed ? '#059669' : theme.border,
              },
            ]}
          >
            <View style={[styles.iconBadge, { backgroundColor: '#ECFDF5' }]}>
              <Trash2 size={20} color="#059669" />
            </View>
            <View style={styles.cardBody}>
              <Text
                style={[
                  styles.cardTitle,
                  { color: theme.textPrimary, fontSize: rFont(14.5, screenWidth) },
                ]}
              >
                3. Uninstall All Allow
              </Text>
              <Text
                style={[
                  styles.cardDesc,
                  { color: theme.textSecondary, fontSize: rFont(12.2, screenWidth) },
                ]}
              >
                ON: Allows your child to uninstall user apps (Child App stays protected). OFF: Strictly blocks all uninstalls.
              </Text>
            </View>
            <Switch
              value={isUninstallAllowed}
              disabled={saving}
              trackColor={{ false: '#CBD5E1', true: '#6EE7B7' }}
              thumbColor={isUninstallAllowed ? '#059669' : '#F8FAFC'}
              onValueChange={val =>
                applyModes(
                  installMode === 'APPROVAL_REQUIRED' ? 'BLOCK_ALL' : installMode,
                  val ? 'ALLOW_ALL' : 'BLOCK_ALL',
                  val ? 'Uninstall Allow All enabled' : 'Uninstall Block All enabled',
                )
              }
            />
          </View>

          <View
            style={[
              styles.toggleCard,
              {
                backgroundColor: theme.cardBg,
                borderColor: isApprovalModeActive ? '#D97706' : theme.border,
              },
            ]}
          >
            <View style={[styles.iconBadge, { backgroundColor: '#FFFBEB' }]}>
              <ShieldAlert size={20} color="#D97706" />
            </View>
            <View style={styles.cardBody}>
              <Text
                style={[
                  styles.cardTitle,
                  { color: theme.textPrimary, fontSize: rFont(14.5, screenWidth) },
                ]}
              >
                4. Ask Parent Approval Mode (15m)
              </Text>
              <Text
                style={[
                  styles.cardDesc,
                  { color: theme.textSecondary, fontSize: rFont(12.2, screenWidth) },
                ]}
              >
                Child must request Parent approval to install or uninstall any app. Once approved in Device Alerts, only that app opens & installs for 15 minutes.
              </Text>
            </View>
            <Switch
              value={isApprovalModeActive}
              disabled={saving}
              trackColor={{ false: '#CBD5E1', true: '#FCD34D' }}
              thumbColor={isApprovalModeActive ? '#D97706' : '#F8FAFC'}
              onValueChange={val =>
                applyModes(
                  val ? 'APPROVAL_REQUIRED' : 'BLOCK_ALL',
                  val ? 'APPROVAL_REQUIRED' : 'BLOCK_ALL',
                  val
                    ? 'Ask Parent Approval Mode enabled (15m per app)'
                    : 'Ask Parent Approval Mode turned off (Strict Lock restored)',
                )
              }
            />
          </View>
        </ScrollView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  headerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextWrap: { flex: 1 },
  headerTitle: { color: '#FFFFFF', fontWeight: '700' },
  headerSubtitle: { color: 'rgba(255,255,255,0.82)', marginTop: 2 },
  feedbackBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  feedbackText: { flex: 1, fontWeight: '600' },
  centerLoader: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: { fontWeight: '500' },
  scrollView: { flex: 1 },
  scrollContent: { gap: 14 },
  toggleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 15,
    borderRadius: 16,
    borderWidth: 1.4,
    gap: 12,
  },
  iconBadge: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardBody: { flex: 1 },
  cardTitle: { fontWeight: '700' },
  cardDesc: { marginTop: 4, lineHeight: 17.5 },
});

export default AppInstallProtectionScreen;
