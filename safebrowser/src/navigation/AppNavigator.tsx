import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  ActivityIndicator,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Alert,
  AppState,
  NativeModules,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import DeviceInfo from 'react-native-device-info';
import * as Keychain from 'react-native-keychain';
import apiClient from '../api/client';
import SafeBrowserHomeScreen from '../screens/SafeBrowserHomeScreen';
import { SafeBrowsingPolicyData } from '../services/dnsFilterService';

const LINK_KEYCHAIN_SERVICE = 'safebrowser_child_link';
const { SafeBrowserLinkModule } = NativeModules;

const AppNavigator: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [hardwareId, setHardwareId] = useState<string>('');
  const [policy, setPolicy] = useState<SafeBrowsingPolicyData | null>(null);
  const [needsPairing, setNeedsPairing] = useState(false);
  const [bindingCode, setBindingCode] = useState('');
  const [bindingLoading, setBindingLoading] = useState(false);

  const persistBoundHardwareId = async (hwId: string, token = 'paired') => {
    try {
      await Keychain.setGenericPassword(hwId, token, {
        service: LINK_KEYCHAIN_SERVICE,
      });
    } catch {}
    try {
      await SafeBrowserLinkModule?.saveLocalLink?.(hwId);
    } catch {}
  };

  const handleUnbound = useCallback(async () => {
    try {
      await Keychain.resetGenericPassword({ service: LINK_KEYCHAIN_SERVICE });
    } catch {}
    try {
      await SafeBrowserLinkModule?.clearLocalLink?.();
    } catch {}
    setPolicy(null);
    setHardwareId('');
    setNeedsPairing(true);
  }, []);

  const bootstrap = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) {
      setLoading(true);
    }
    try {
      let hwId = '';

      // 1. Priority: If Child App (com.childapp) is installed and bound on this device,
      //    auto-connect SafeBrowser using the Child App's exact hardwareId.
      try {
        const childLink = await SafeBrowserLinkModule?.getChildAppLinkStatus?.();
        if (childLink?.isBound && childLink?.hardwareId) {
          hwId = String(childLink.hardwareId).trim();
          await persistBoundHardwareId(hwId, 'child_linked');
        }
      } catch {}

      // 2. Fallback: Check previously persisted SafeBrowser link in Keychain
      if (!hwId) {
        try {
          const creds = await Keychain.getGenericPassword({
            service: LINK_KEYCHAIN_SERVICE,
          });
          if (creds && creds.username) {
            hwId = creds.username;
          }
        } catch {}
      }

      // 3. Fallback: Use device's hardwareId (matches Child App when sharing keystore)
      if (!hwId) {
        hwId = await DeviceInfo.getUniqueId();
      }

      setHardwareId(hwId);

      const res = await apiClient.get(
        `/safe-browsing/child-policy/${encodeURIComponent(hwId)}`,
      );
      if (res.data?.success && res.data?.data) {
        await persistBoundHardwareId(hwId, 'linked');
        setPolicy(res.data.data);
        setNeedsPairing(false);
        return;
      }
      setNeedsPairing(true);
    } catch (err: any) {
      if (err?.response?.status === 404) {
        try {
          await Keychain.resetGenericPassword({ service: LINK_KEYCHAIN_SERVICE });
          await SafeBrowserLinkModule?.clearLocalLink?.();
        } catch {}
      }
      setNeedsPairing(true);
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  // Auto-detect Child App binding when returning to SafeBrowser or while waiting on pairing screen
  useEffect(() => {
    if (!needsPairing) return;
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        bootstrap({ silent: true });
      }
    });
    const interval = setInterval(() => {
      if (!bindingLoading) {
        bootstrap({ silent: true });
      }
    }, 4000);
    return () => {
      sub.remove();
      clearInterval(interval);
    };
  }, [needsPairing, bindingLoading, bootstrap]);

  const handlePair = async () => {
    const clean = bindingCode.replace(/[^0-9]/g, '');
    if (clean.length !== 9) {
      Alert.alert(
        'Invalid Code',
        'Please enter the 9-digit binding code from the Parent App.',
      );
      return;
    }
    setBindingLoading(true);
    try {
      // Check if Child App became bound right before pairing
      const childLink = await SafeBrowserLinkModule?.getChildAppLinkStatus?.();
      if (childLink?.isBound && childLink?.hardwareId) {
        await persistBoundHardwareId(childLink.hardwareId, 'child_linked');
        await bootstrap();
        return;
      }

      const hwId = await DeviceInfo.getUniqueId();
      const deviceModel = DeviceInfo.getModel();
      const deviceName = await DeviceInfo.getDeviceName();
      const res = await apiClient.post('/binding/bind', {
        code: clean,
        hardwareId: hwId,
        deviceName: deviceName || deviceModel || 'SafeBrowser Device',
        deviceModel,
      });
      if (res.data?.success) {
        await persistBoundHardwareId(hwId, res.data.sessionToken || 'paired');
        setBindingCode('');
        await bootstrap();
      }
    } catch (err: any) {
      Alert.alert(
        'Pairing Failed',
        err?.response?.data?.message || 'Could not pair SafeBrowser with Parent.',
      );
    } finally {
      setBindingLoading(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaProvider>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#3B66F5" />
          <Text style={styles.loadingText}>
            Connecting SafeBrowser to Parent Policy...
          </Text>
        </View>
      </SafeAreaProvider>
    );
  }

  if (needsPairing) {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.pairContainer}>
          <Text style={styles.pairEmoji}>🛡️</Text>
          <Text style={styles.pairTitle}>Link SafeBrowser to Parent</Text>
          <Text style={styles.pairSub}>
            Enter the 9-digit binding code from your Parent App, or open Child
            App first on this device to pair automatically.
          </Text>
          <TextInput
            style={styles.codeInput}
            placeholder="9-digit binding code"
            placeholderTextColor="#94A3B8"
            keyboardType="number-pad"
            maxLength={9}
            value={bindingCode}
            onChangeText={setBindingCode}
          />
          <TouchableOpacity
            style={styles.pairBtn}
            onPress={handlePair}
            disabled={bindingLoading}
          >
            {bindingLoading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.pairBtnText}>Connect SafeBrowser</Text>
            )}
          </TouchableOpacity>
          <TouchableOpacity style={styles.retryBtn} onPress={() => bootstrap()}>
            <Text style={styles.retryBtnText}>Retry Auto-Detect</Text>
          </TouchableOpacity>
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
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    fontWeight: '600',
    color: '#475569',
  },
  pairContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: '#F8FAFC',
  },
  pairEmoji: { fontSize: 52, marginBottom: 12 },
  pairTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 8,
  },
  pairSub: {
    fontSize: 13.5,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
  },
  codeInput: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 14,
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: 4,
    color: '#0F172A',
    marginBottom: 14,
  },
  pairBtn: {
    width: '100%',
    backgroundColor: '#3B66F5',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  pairBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  retryBtn: { marginTop: 14, padding: 8 },
  retryBtnText: { color: '#3B66F5', fontSize: 13.5, fontWeight: '700' },
});

export default AppNavigator;
