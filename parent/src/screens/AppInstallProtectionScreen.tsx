import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  Alert,
  StyleSheet,
  useWindowDimensions,
  PixelRatio,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Keychain from 'react-native-keychain';
import apiClient from '../api/client';
import { socket } from '../services/socketService';
import { RootStackParamList } from '../navigation/AppNavigator';
import { ChildDevice, AppManagementMode } from './HomeScreen';

type StrictProtectionMode = 'BLOCK_ALL' | 'ALLOW_ALL';

type Props = NativeStackScreenProps<RootStackParamList, 'AppInstallProtection'>;

// Responsive helpers matching SignUpScreen
const BASE_WIDTH = 375;

const rScale = (size: number, screenWidth: number, factor = 0.5): number => {
  const scaled = (screenWidth / BASE_WIDTH) * size;
  return size + (scaled - size) * factor;
};

const rFont = (size: number, screenWidth: number): number => {
  return Math.round(
    PixelRatio.roundToNearestPixel(rScale(size, screenWidth, 0.45)),
  );
};

const normalizeStrictMode = (
  mode?: AppManagementMode | null,
): StrictProtectionMode => {
  return mode === 'ALLOW_ALL' ? 'ALLOW_ALL' : 'BLOCK_ALL';
};

interface ModeCardConfig {
  key: StrictProtectionMode;
  label: string;
  tag: string;
  installDescription: string;
  uninstallDescription: string;
}

const PROTECTION_MODES: ModeCardConfig[] = [
  {
    key: 'BLOCK_ALL',
    label: 'Block All',
    tag: 'PROTECTED',
    installDescription:
      'Blocks new app installs & updates across all sources: Google Play Store, Xiaomi GetApps, Samsung Galaxy Store, Itel/Transsion Palm Store, Oppo/Vivo/Huawei stores, browsers, file managers, and APK installers.',
    uninstallDescription:
      'Blocks app removal across all sources: Home Launchers, Google Play Store, Xiaomi/Samsung/Itel/Oppo/Vivo OEM stores, Android Settings, and Package Uninstaller.',
  },
  {
    key: 'ALLOW_ALL',
    label: 'Allow All',
    tag: 'UNRESTRICTED',
    installDescription:
      'Allows your child to freely install new applications from Play Store, OEM app stores, or APK packages without restriction.',
    uninstallDescription:
      'Allows your child to uninstall normal user applications (Child App itself remains permanently protected until Unbind).',
  },
];

const AppInstallProtectionScreen: React.FC<Props> = ({ route, navigation }) => {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const isSmallScreen = screenWidth < 360 || screenHeight < 680;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 520 : undefined;
  const hPad = rScale(isSmallScreen ? 18 : 24, screenWidth);

  const initialDevice = route.params.device as ChildDevice;
  const [device, setDevice] = useState<ChildDevice>(initialDevice);

  const [installMode, setInstallMode] = useState<StrictProtectionMode>(() =>
    normalizeStrictMode(initialDevice?.installMode),
  );
  const [uninstallMode, setUninstallMode] = useState<StrictProtectionMode>(() =>
    normalizeStrictMode(initialDevice?.uninstallMode),
  );
  const [saving, setSaving] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const syncPolicyToServer = useCallback(
    async (
      nextInstall: StrictProtectionMode,
      nextUninstall: StrictProtectionMode,
      showAlertOnError = true,
    ) => {
      if (!device?.id) return;
      const prevInst = installMode;
      const prevUninst = uninstallMode;

      setInstallMode(nextInstall);
      setUninstallMode(nextUninstall);
      setSaving(true);

      try {
        if (socket.connected) {
          socket.emit('parent:update_protection_modes', {
            deviceId: device.id,
            installMode: nextInstall,
            uninstallMode: nextUninstall,
          });
        }
        await apiClient.patch(`/app-management/${device.id}/protection-modes`, {
          installMode: nextInstall,
          uninstallMode: nextUninstall,
        });
        setDevice(prev => ({
          ...prev,
          installMode: nextInstall,
          uninstallMode: nextUninstall,
          allowAppInstall: nextInstall === 'ALLOW_ALL',
          allowUninstall: nextUninstall === 'ALLOW_ALL',
        }));
      } catch (err: any) {
        setInstallMode(prevInst);
        setUninstallMode(prevUninst);
        if (showAlertOnError) {
          Alert.alert(
            'Update Failed',
            err?.response?.data?.message ||
              'Could not update app protection settings. Please try again.',
          );
        }
      } finally {
        setSaving(false);
      }
    },
    [device?.id, installMode, uninstallMode],
  );

  const fetchProtectionStatus = useCallback(
    async (isPull = false) => {
      if (!device?.id) return;
      try {
        if (isPull) setRefreshing(true);
        const credentials = await Keychain.getGenericPassword();
        const token = credentials ? credentials.password : '';
        const headers = token
          ? { Authorization: `Bearer ${token}` }
          : undefined;

        const dashRes = await apiClient.get('/parent/dashboard', { headers });
        const allDevices: ChildDevice[] = dashRes?.data?.data?.devices || [];
        const updated = allDevices.find(d => d.id === device.id);

        if (updated) {
          setDevice(updated);
          const normInst = normalizeStrictMode(updated.installMode);
          const normUninst = normalizeStrictMode(updated.uninstallMode);
          setInstallMode(normInst);
          setUninstallMode(normUninst);

          // Automatically migrate any legacy APPROVAL_REQUIRED state to BLOCK_ALL
          if (
            updated.installMode === 'APPROVAL_REQUIRED' ||
            updated.uninstallMode === 'APPROVAL_REQUIRED'
          ) {
            await apiClient
              .patch(`/app-management/${device.id}/protection-modes`, {
                installMode: normInst,
                uninstallMode: normUninst,
              })
              .catch(() => null);
          }
        }
      } catch (err) {
        console.log('Failed to refresh protection status:', err);
      } finally {
        setRefreshing(false);
      }
    },
    [device?.id],
  );

  useEffect(() => {
    fetchProtectionStatus(false);
  }, [fetchProtectionStatus]);

  useEffect(() => {
    if (!device?.id) return;

    const handlePolicyUpdated = (payload: any) => {
      if (payload?.deviceId && payload.deviceId !== device.id) return;
      const nextInst = payload?.installMode
        ? normalizeStrictMode(payload.installMode)
        : undefined;
      const nextUninst = payload?.uninstallMode
        ? normalizeStrictMode(payload.uninstallMode)
        : undefined;

      setDevice(prev => ({
        ...prev,
        installMode: nextInst ?? prev.installMode,
        uninstallMode: nextUninst ?? prev.uninstallMode,
        isDeviceOwner: payload?.isDeviceOwner ?? prev.isDeviceOwner,
      }));
      if (nextInst) setInstallMode(nextInst);
      if (nextUninst) setUninstallMode(nextUninst);
    };

    socket.on('parent:apps_updated', handlePolicyUpdated);
    socket.on('APP_MANAGEMENT_POLICY_UPDATED', handlePolicyUpdated);

    return () => {
      socket.off('parent:apps_updated', handlePolicyUpdated);
      socket.off('APP_MANAGEMENT_POLICY_UPDATED', handlePolicyUpdated);
    };
  }, [device?.id]);

  const isFullyLocked =
    installMode === 'BLOCK_ALL' && uninstallMode === 'BLOCK_ALL';

  const handleQuickFullLockdown = () => {
    if (saving) return;
    if (isFullyLocked) {
      syncPolicyToServer('ALLOW_ALL', 'ALLOW_ALL');
    } else {
      syncPolicyToServer('BLOCK_ALL', 'BLOCK_ALL');
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: hPad,
            paddingTop: rScale(12, screenWidth),
            paddingBottom: rScale(isSmallScreen ? 24 : 32, screenWidth),
            maxWidth: contentMaxWidth,
            width: '100%',
            alignSelf: 'center',
          },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => fetchProtectionStatus(true)}
            colors={['#3B66F5']}
            tintColor="#3B66F5"
          />
        }
      >
        {/* Top Header Bar matching SignUpScreen */}
        <View
          style={[
            styles.topBar,
            { marginBottom: rScale(isSmallScreen ? 16 : 22, screenWidth) },
          ]}
        >
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            style={styles.iconButton}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text
              style={[styles.backIcon, { fontSize: rFont(24, screenWidth) }]}
            >
              ←
            </Text>
          </TouchableOpacity>

          <View style={styles.topRightRow}>
            {saving && (
              <ActivityIndicator
                size="small"
                color="#3B66F5"
                style={{ marginRight: 8 }}
              />
            )}
            <View
              style={[
                styles.statusPill,
                device.isActive
                  ? styles.statusPillOnline
                  : styles.statusPillOffline,
              ]}
            >
              <View
                style={[
                  styles.statusDot,
                  {
                    backgroundColor: device.isActive ? '#10B981' : '#9CA3AF',
                  },
                ]}
              />
              <Text
                style={[
                  styles.statusPillText,
                  {
                    fontSize: rFont(12, screenWidth),
                    color: device.isActive ? '#059669' : '#6B7280',
                  },
                ]}
              >
                {device.isActive ? 'Online' : 'Offline'}
              </Text>
            </View>
          </View>
        </View>

        {/* Title & Subtitle matching SignUpScreen typography */}
        <Text
          style={[
            styles.title,
            { fontSize: rFont(isSmallScreen ? 25 : 28, screenWidth) },
          ]}
        >
          Install & Uninstall Guard
        </Text>
        <View
          style={[
            styles.subtitleRow,
            { marginBottom: rScale(isSmallScreen ? 18 : 24, screenWidth) },
          ]}
        >
          <Text
            style={[
              styles.subtitleText,
              {
                fontSize: rFont(14.5, screenWidth),
                lineHeight: rFont(21, screenWidth),
              },
            ]}
          >
            Enforce real-time installation and uninstallation policies on{' '}
            <Text style={styles.deviceNameHighlight}>
              {device.deviceName || 'Child Device'}
            </Text>
            .
          </Text>
        </View>

        {/* Device Summary Strip */}
        <View
          style={[
            styles.summaryBox,
            {
              paddingHorizontal: rScale(16, screenWidth),
              paddingVertical: rScale(14, screenWidth),
              marginBottom: rScale(22, screenWidth),
            },
          ]}
        >
          <View style={styles.summaryRow}>
            <View style={styles.summaryCol}>
              <Text
                style={[
                  styles.summaryMetaLabel,
                  { fontSize: rFont(12, screenWidth) },
                ]}
              >
                Install Policy
              </Text>
              <Text
                style={[
                  styles.summaryMetaValue,
                  {
                    fontSize: rFont(14.5, screenWidth),
                    color:
                      installMode === 'BLOCK_ALL' ? '#1F2937' : '#059669',
                  },
                ]}
              >
                {installMode === 'BLOCK_ALL' ? 'Blocked' : 'Allowed'}
              </Text>
            </View>

            <View style={styles.summaryDivider} />

            <View style={styles.summaryCol}>
              <Text
                style={[
                  styles.summaryMetaLabel,
                  { fontSize: rFont(12, screenWidth) },
                ]}
              >
                Uninstall Policy
              </Text>
              <Text
                style={[
                  styles.summaryMetaValue,
                  {
                    fontSize: rFont(14.5, screenWidth),
                    color:
                      uninstallMode === 'BLOCK_ALL' ? '#1F2937' : '#059669',
                  },
                ]}
              >
                {uninstallMode === 'BLOCK_ALL' ? 'Blocked' : 'Allowed'}
              </Text>
            </View>

            <View style={styles.summaryDivider} />

            <View style={styles.summaryCol}>
              <Text
                style={[
                  styles.summaryMetaLabel,
                  { fontSize: rFont(12, screenWidth) },
                ]}
              >
                Enforcement
              </Text>
              <Text
                style={[
                  styles.summaryMetaValue,
                  {
                    fontSize: rFont(14.5, screenWidth),
                    color: '#3B66F5',
                  },
                ]}
              >
                {device.isDeviceOwner ? 'Device Owner' : 'Device Admin'}
              </Text>
            </View>
          </View>
        </View>

        {/* SECTION 1: App Installation Policy */}
        <Text style={[styles.label, { fontSize: rFont(15, screenWidth) }]}>
          App Installation Policy
        </Text>
        <Text
          style={[
            styles.helperText,
            {
              fontSize: rFont(13, screenWidth),
              lineHeight: rFont(18, screenWidth),
              marginBottom: rScale(12, screenWidth),
            },
          ]}
        >
          Controls whether new apps can be installed from Play Store or APK
          files
        </Text>

        <View style={{ marginBottom: rScale(22, screenWidth), gap: 10 }}>
          {PROTECTION_MODES.map(option => {
            const isSelected = installMode === option.key;
            return (
              <TouchableOpacity
                key={`install-${option.key}`}
                activeOpacity={0.8}
                disabled={saving}
                onPress={() => {
                  if (installMode !== option.key) {
                    syncPolicyToServer(option.key, uninstallMode);
                  }
                }}
                style={[
                  styles.optionBox,
                  {
                    paddingHorizontal: rScale(16, screenWidth),
                    paddingVertical: rScale(14, screenWidth),
                  },
                  isSelected && styles.optionBoxSelected,
                ]}
              >
                <View style={styles.optionHeaderRow}>
                  <View style={styles.radioLabelRow}>
                    <View
                      style={[
                        styles.radioOuter,
                        isSelected && styles.radioOuterSelected,
                      ]}
                    >
                      {isSelected && <View style={styles.radioInner} />}
                    </View>
                    <Text
                      style={[
                        styles.optionTitle,
                        { fontSize: rFont(15, screenWidth) },
                        isSelected && styles.optionTitleSelected,
                      ]}
                    >
                      {option.label}
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.tagBadge,
                      isSelected ? styles.tagBadgeSelected : styles.tagBadgeIdle,
                    ]}
                  >
                    <Text
                      style={[
                        styles.tagBadgeText,
                        { fontSize: rFont(10.5, screenWidth) },
                        isSelected
                          ? styles.tagBadgeTextSelected
                          : styles.tagBadgeTextIdle,
                      ]}
                    >
                      {option.tag}
                    </Text>
                  </View>
                </View>

                <Text
                  style={[
                    styles.optionDescription,
                    {
                      fontSize: rFont(13, screenWidth),
                      lineHeight: rFont(18.5, screenWidth),
                    },
                  ]}
                >
                  {option.installDescription}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* SECTION 2: App Uninstallation Policy */}
        <Text style={[styles.label, { fontSize: rFont(15, screenWidth) }]}>
          App Uninstallation Policy
        </Text>
        <Text
          style={[
            styles.helperText,
            {
              fontSize: rFont(13, screenWidth),
              lineHeight: rFont(18, screenWidth),
              marginBottom: rScale(12, screenWidth),
            },
          ]}
        >
          Controls whether installed apps can be removed from the child device
        </Text>

        <View style={{ marginBottom: rScale(26, screenWidth), gap: 10 }}>
          {PROTECTION_MODES.map(option => {
            const isSelected = uninstallMode === option.key;
            return (
              <TouchableOpacity
                key={`uninstall-${option.key}`}
                activeOpacity={0.8}
                disabled={saving}
                onPress={() => {
                  if (uninstallMode !== option.key) {
                    syncPolicyToServer(installMode, option.key);
                  }
                }}
                style={[
                  styles.optionBox,
                  {
                    paddingHorizontal: rScale(16, screenWidth),
                    paddingVertical: rScale(14, screenWidth),
                  },
                  isSelected && styles.optionBoxSelected,
                ]}
              >
                <View style={styles.optionHeaderRow}>
                  <View style={styles.radioLabelRow}>
                    <View
                      style={[
                        styles.radioOuter,
                        isSelected && styles.radioOuterSelected,
                      ]}
                    >
                      {isSelected && <View style={styles.radioInner} />}
                    </View>
                    <Text
                      style={[
                        styles.optionTitle,
                        { fontSize: rFont(15, screenWidth) },
                        isSelected && styles.optionTitleSelected,
                      ]}
                    >
                      {option.label}
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.tagBadge,
                      isSelected ? styles.tagBadgeSelected : styles.tagBadgeIdle,
                    ]}
                  >
                    <Text
                      style={[
                        styles.tagBadgeText,
                        { fontSize: rFont(10.5, screenWidth) },
                        isSelected
                          ? styles.tagBadgeTextSelected
                          : styles.tagBadgeTextIdle,
                      ]}
                    >
                      {option.tag}
                    </Text>
                  </View>
                </View>

                <Text
                  style={[
                    styles.optionDescription,
                    {
                      fontSize: rFont(13, screenWidth),
                      lineHeight: rFont(18.5, screenWidth),
                    },
                  ]}
                >
                  {option.uninstallDescription}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Active 4-State Summary & Core Child App Self-Guard Banner */}
        <View
          style={{
            backgroundColor: '#EFF6FF',
            borderColor: '#BFDBFE',
            borderWidth: 1,
            borderRadius: 12,
            paddingHorizontal: rScale(15, screenWidth),
            paddingVertical: rScale(12, screenWidth),
            marginBottom: rScale(20, screenWidth),
          }}
        >
          <Text
            style={{
              fontSize: rFont(12.5, screenWidth),
              fontWeight: '700',
              color: '#1E3A8A',
              marginBottom: 4,
            }}
          >
            🛡️ Child App Core Self-Guard (Always Active)
          </Text>
          <Text
            style={{
              fontSize: rFont(12, screenWidth),
              lineHeight: rFont(17.5, screenWidth),
              color: '#1E40AF',
            }}
          >
            Regardless of which of the 4 Install/Uninstall states you select,
            the Child App itself can never be uninstalled, force-stopped, or
            have its Storage & Cache cleared unless you Unbind the device.
          </Text>
        </View>

        {/* Primary Action Button styled like SignUpScreen */}
        <TouchableOpacity
          style={[
            isFullyLocked ? styles.secondaryOutlineButton : styles.primaryButton,
            { paddingVertical: rScale(15, screenWidth) },
            saving && styles.disabledButton,
          ]}
          activeOpacity={0.85}
          disabled={saving}
          onPress={handleQuickFullLockdown}
        >
          {saving ? (
            <ActivityIndicator
              color={isFullyLocked ? '#374151' : '#FFFFFF'}
            />
          ) : (
            <Text
              style={[
                isFullyLocked
                  ? styles.secondaryOutlineButtonText
                  : styles.primaryButtonText,
                { fontSize: rFont(16, screenWidth) },
              ]}
            >
              {isFullyLocked
                ? 'Allow Both Install & Uninstall'
                : 'Enable Full Protection (Block Both)'}
            </Text>
          )}
        </TouchableOpacity>

        {/* Bottom Footnote matching SignUpScreen termsText */}
        <View
          style={[
            styles.bottomSection,
            { paddingTop: rScale(isSmallScreen ? 18 : 24, screenWidth) },
          ]}
        >
          <Text
            style={[
              styles.termsText,
              {
                fontSize: rFont(13, screenWidth),
                lineHeight: rFont(19, screenWidth),
              },
            ]}
          >
            Changes sync immediately to{' '}
            <Text style={styles.termsLink}>
              {device.deviceName || 'Child Device'}
            </Text>{' '}
            and are enforced automatically in the background.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  scrollContent: {
    flexGrow: 1,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  iconButton: {
    padding: 4,
  },
  backIcon: {
    color: '#1F2937',
  },
  topRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 6,
  },
  statusPillOnline: {
    backgroundColor: '#ECFDF5',
  },
  statusPillOffline: {
    backgroundColor: '#F3F4F6',
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  statusPillText: {
    fontWeight: '600',
  },
  title: {
    fontWeight: '700',
    color: '#1F2937',
    marginBottom: 8,
  },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  subtitleText: {
    color: '#6B7280',
  },
  deviceNameHighlight: {
    color: '#3B66F5',
    fontWeight: '600',
  },
  summaryBox: {
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  summaryCol: {
    flex: 1,
    alignItems: 'center',
  },
  summaryDivider: {
    width: 1,
    height: 28,
    backgroundColor: '#E5E7EB',
  },
  summaryMetaLabel: {
    color: '#6B7280',
    marginBottom: 3,
  },
  summaryMetaValue: {
    fontWeight: '700',
  },
  label: {
    fontWeight: '600',
    color: '#374151',
    marginBottom: 4,
  },
  helperText: {
    color: '#6B7280',
  },
  optionBox: {
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  optionBoxSelected: {
    backgroundColor: '#EFF6FF',
    borderColor: '#3B66F5',
  },
  optionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  radioLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.8,
    borderColor: '#9CA3AF',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  radioOuterSelected: {
    borderColor: '#3B66F5',
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#3B66F5',
  },
  optionTitle: {
    fontWeight: '600',
    color: '#111827',
  },
  optionTitleSelected: {
    color: '#3B66F5',
    fontWeight: '700',
  },
  tagBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 12,
  },
  tagBadgeSelected: {
    backgroundColor: '#3B66F5',
  },
  tagBadgeIdle: {
    backgroundColor: '#E5E7EB',
  },
  tagBadgeText: {
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  tagBadgeTextSelected: {
    color: '#FFFFFF',
  },
  tagBadgeTextIdle: {
    color: '#4B5563',
  },
  optionDescription: {
    color: '#6B7280',
    paddingLeft: 30,
  },
  primaryButton: {
    backgroundColor: '#3B66F5',
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  secondaryOutlineButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 28,
    backgroundColor: '#FFFFFF',
  },
  secondaryOutlineButtonText: {
    fontWeight: '600',
    color: '#374151',
  },
  disabledButton: {
    opacity: 0.7,
  },
  bottomSection: {
    marginTop: 'auto',
  },
  termsText: {
    color: '#6B7280',
    textAlign: 'center',
  },
  termsLink: {
    color: '#3B66F5',
    fontWeight: '500',
  },
});

export default AppInstallProtectionScreen;
