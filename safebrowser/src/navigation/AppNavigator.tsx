import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  ActivityIndicator,
  StyleSheet,
  TouchableOpacity,
  AppState,
  NativeModules,
  ScrollView,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import DeviceInfo from 'react-native-device-info';
import * as Keychain from 'react-native-keychain';
import apiClient from '../api/client';
import SafeBrowserHomeScreen from '../screens/SafeBrowserHomeScreen';
import { SafeBrowsingPolicyData } from '../services/dnsFilterService';

const LINK_KEYCHAIN_SERVICE = 'safebrowser_child_link';
const { SafeBrowserLinkModule } = NativeModules;

const buildFallbackPolicy = (
  hwId: string,
  deviceName?: string,
  childId?: string,
): SafeBrowsingPolicyData =>
  ({
    deviceId: childId || hwId || '',
    hardwareId: hwId || '',
    deviceName: deviceName || 'Child Device',
    blockedDomains: [],
    allowedDomains: [],
    pendingDomains: [],
    activeCategoryKeywords: [],
    config: {
      safeSearchEnabled: true,
    },
  }) as unknown as SafeBrowsingPolicyData;

const AppNavigator: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [rechecking, setRechecking] = useState(false);
  const [hardwareId, setHardwareId] = useState<string>('');
  const [policy, setPolicy] = useState<SafeBrowsingPolicyData | null>(null);
  const [needsChildBinding, setNeedsChildBinding] = useState(false);

  const persistBoundHardwareId = async (hwId: string, token = 'paired') => {
    try {
      await Keychain.setGenericPassword(hwId, token, {
        service: LINK_KEYCHAIN_SERVICE,
      });
    } catch { }
    try {
      await SafeBrowserLinkModule?.saveLocalLink?.(hwId);
    } catch { }
  };

  const clearBoundHardwareId = async () => {
    try {
      await Keychain.resetGenericPassword({ service: LINK_KEYCHAIN_SERVICE });
    } catch { }
    try {
      await SafeBrowserLinkModule?.clearLocalLink?.();
    } catch { }
  };

  const handleUnbound = useCallback(async () => {
    await clearBoundHardwareId();
    setPolicy(null);
    setHardwareId('');
    setNeedsChildBinding(true);
  }, []);

  const resolveHardwareId = async (): Promise<string> => {
    let hwId = '';

    // 1. Check if Child App already reports a bound hardwareId on this device
    try {
      const childLink = await SafeBrowserLinkModule?.getChildAppLinkStatus?.();
      if (childLink?.isBound && childLink?.hardwareId) {
        hwId = String(childLink.hardwareId).trim();
        await persistBoundHardwareId(hwId, 'child_linked');
      }
    } catch { }

    // 2. Fallback: Check previously saved link in Keychain
    if (!hwId) {
      try {
        const creds = await Keychain.getGenericPassword({
          service: LINK_KEYCHAIN_SERVICE,
        });
        if (creds && typeof creds === 'object' && creds.username) {
          hwId = String(creds.username).trim();
        }
      } catch { }
    }

    // 3. Fallback: Use physical device unique ID
    if (!hwId) {
      hwId = await DeviceInfo.getUniqueId();
    }

    return hwId;
  };

  const bootstrap = useCallback(
    async (opts?: { silent?: boolean; manual?: boolean }) => {
      const silent = Boolean(opts?.silent);
      const manual = Boolean(opts?.manual);

      if (!silent && !manual) {
        setLoading(true);
      }
      if (manual) {
        setRechecking(true);
      }

      try {
        const hwId = await resolveHardwareId();
        setHardwareId(hwId);

        if (!hwId) {
          setPolicy(null);
          setNeedsChildBinding(true);
          return;
        }

        // Verify ChildDevice & DeviceRegistry binding directly from DB
        const verifyRes = await apiClient.post('/device/verify-child', {
          hardwareId: hwId,
        });

        const childRecord = verifyRes.data?.child;
        const isBoundInDb =
          Boolean(verifyRes.data?.success) &&
          Boolean(verifyRes.data?.isPaired) &&
          verifyRes.data?.role === 'CHILD' &&
          Boolean(childRecord?.id) &&
          childRecord?.isActive !== false;

        if (!isBoundInDb) {
          await clearBoundHardwareId();
          setPolicy(null);
          setNeedsChildBinding(true);
          return;
        }

        await persistBoundHardwareId(
          hwId,
          verifyRes.data?.sessionToken || 'paired',
        );

        // Load SafeBrowsingConfig & WebsiteRule policy for this bound ChildDevice
        const policyRes = await apiClient.get(
          `/safe-browsing/child-policy/${encodeURIComponent(hwId)}`,
        );

        if (policyRes.data?.success && policyRes.data?.data) {
          const serverPolicy = policyRes.data.data as SafeBrowsingPolicyData;
          setPolicy({
            ...serverPolicy,
            deviceId: serverPolicy.deviceId || childRecord.id,
            hardwareId: serverPolicy.hardwareId || hwId,
            deviceName:
              serverPolicy.deviceName || childRecord.deviceName || 'Child Device',
          });
          setNeedsChildBinding(false);
          return;
        }

        setPolicy(
          buildFallbackPolicy(hwId, childRecord.deviceName, childRecord.id),
        );
        setNeedsChildBinding(false);
      } catch (err: any) {
        if (err?.response?.status === 404) {
          await clearBoundHardwareId();
        }
        setPolicy(null);
        setNeedsChildBinding(true);
      } finally {
        if (!silent && !manual) {
          setLoading(false);
        }
        if (manual) {
          setRechecking(false);
        }
      }
    },
    [],
  );

  // Check DB binding immediately when SafeBrowser opens
  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  // Re-check DB automatically when app returns to foreground or polls while unbound
  useEffect(() => {
    if (!needsChildBinding) return;

    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        bootstrap({ silent: true });
      }
    });

    const interval = setInterval(() => {
      if (!rechecking) {
        bootstrap({ silent: true });
      }
    }, 4000);

    return () => {
      sub.remove();
      clearInterval(interval);
    };
  }, [needsChildBinding, rechecking, bootstrap]);

  if (loading) {
    return (
      <SafeAreaProvider>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#3B66F5" />
          <Text style={styles.loadingText}>
            Checking Device Binding in Database...
          </Text>
        </View>
      </SafeAreaProvider>
    );
  }

  if (needsChildBinding) {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.pairContainer}>
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.card}>
              <Text style={styles.pairEmoji}>🛡️</Text>
              <Text style={styles.pairTitle}>Child Device Not Bound</Text>
              <Text style={styles.pairSub}>
                SafeBrowser is not active yet. Please install the Child App and
                bind this device to the Parent account first.
              </Text>

              <View style={styles.infoBox}>
                <Text style={styles.infoHeading}>Required Steps:</Text>
                <Text style={styles.infoStep}>
                  1. Install the Child App on this device.
                </Text>
                <Text style={styles.infoStep}>
                  2. Bind this Child Device with the Parent account.
                </Text>
                <Text style={styles.infoStep}>
                  3. Once bound in the database, SafeBrowser will auto-pair on
                  open.
                </Text>
              </View>

              {!!hardwareId && (
                <Text style={styles.hwLabel} numberOfLines={1}>
                  Hardware ID: {hardwareId}
                </Text>
              )}

              <TouchableOpacity
                style={styles.pairBtn}
                onPress={() => bootstrap({ manual: true })}
                disabled={rechecking}
              >
                {rechecking ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.pairBtnText}>Check Binding Status</Text>
                )}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <SafeBrowserHomeScreen
        hardwareId={hardwareId}
        initialPolicy={policy}
        onUnbound={handleUnbound}
      />
    </SafeAreaProvider>
  );
};

const styles = StyleSheet.create({
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    fontWeight: '600',
    color: '#475569',
  },
  pairContainer: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 24,
    alignItems: 'center',
  },
  pairEmoji: { fontSize: 50, marginBottom: 12 },
  pairTitle: {
    fontSize: 21,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 8,
    textAlign: 'center',
  },
  pairSub: {
    fontSize: 13.5,
    color: '#475569',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 18,
  },
  infoBox: {
    width: '100%',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 8,
    marginBottom: 16,
  },
  infoHeading: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  infoStep: {
    fontSize: 13,
    color: '#334155',
    lineHeight: 19,
  },
  hwLabel: {
    fontSize: 11.5,
    color: '#64748B',
    marginBottom: 16,
  },
  pairBtn: {
    width: '100%',
    backgroundColor: '#3B66F5',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  pairBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});

export default AppNavigator;