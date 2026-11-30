import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  ActivityIndicator,
  StyleSheet,
  TouchableOpacity,
  NativeModules,
  Platform,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import DeviceInfo from 'react-native-device-info';
import * as Keychain from 'react-native-keychain';
import apiClient from '../api/client';
import SafeBrowserHomeScreen from '../screens/SafeBrowserHomeScreen';
import { SafeBrowsingPolicyData } from '../services/dnsFilterService';

const LINK_KEYCHAIN_SERVICE = 'safebrowser_child_link';
const { SafeBrowserLinkModule } = NativeModules;

type BindingStatusState =
  | 'CHECKING'
  | 'NO_CHILD_DEVICE'
  | 'NEEDS_PARENT_PAIRING'
  | 'READY';

const buildInitialDevicePolicy = (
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
  const [status, setStatus] = useState<BindingStatusState>('CHECKING');
  const [rechecking, setRechecking] = useState(false);
  const [hardwareId, setHardwareId] = useState<string>('');
  const [initialPolicy, setInitialPolicy] =
    useState<SafeBrowsingPolicyData | null>(null);

  // Resolve hardwareId using device unique ID first, with native/keychain fallbacks
  const resolveHardwareId = async (): Promise<string> => {
    let hwId = '';

    try {
      const uniqueId = await DeviceInfo.getUniqueId();
      if (uniqueId && String(uniqueId).trim()) {
        hwId = String(uniqueId).trim();
      }
    } catch { }

    if (!hwId && Platform.OS === 'android') {
      try {
        const androidId = await DeviceInfo.getAndroidId();
        if (androidId && String(androidId).trim()) {
          hwId = String(androidId).trim();
        }
      } catch { }
    }

    if (!hwId) {
      try {
        const childLink = await SafeBrowserLinkModule?.getChildAppLinkStatus?.();
        if (childLink?.isBound && childLink?.hardwareId) {
          hwId = String(childLink.hardwareId).trim();
        }
      } catch { }
    }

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

    return hwId.trim();
  };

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

  // Call verify-child endpoint with /api fallback if needed
  const postVerifyChild = async (hwId: string) => {
    try {
      return await apiClient.post('/device/verify-child', {
        hardwareId: hwId,
      });
    } catch (err: any) {
      if (err?.response?.status === 404) {
        return await apiClient.post('/api/device/verify-child', {
          hardwareId: hwId,
        });
      }
      throw err;
    }
  };

  const verifyChildAndPairing = useCallback(async (isManual = false) => {
    if (isManual) {
      setRechecking(true);
    } else {
      setStatus('CHECKING');
    }

    try {
      const hwId = await resolveHardwareId();
      setHardwareId(hwId);
      console.log('[SafeBrowser][Check] hardwareId:', hwId);

      if (!hwId) {
        console.log(
          '[SafeBrowser][Check] Child device pawa jai nai -> Child app install dite hobe',
        );
        setInitialPolicy(null);
        setStatus('NO_CHILD_DEVICE');
        return;
      }

      const res = await postVerifyChild(hwId);
      const data = res?.data || {};
      const childRecord = data?.child;

      // Check 1: Does ChildDevice exist in DB?
      const childExists = Boolean(childRecord?.id);

      // Check 2: Is ChildDevice paired with a Parent?
      const parentPaired =
        Boolean(childRecord?.parentId) ||
        Boolean(childRecord?.parent?.id) ||
        Boolean(data?.isPaired);

      console.log('[SafeBrowser][Check] Result:', {
        childExists,
        parentPaired,
        childId: childRecord?.id,
        parentId: childRecord?.parentId || childRecord?.parent?.id,
      });

      if (!childExists) {
        await clearBoundHardwareId();
        setInitialPolicy(null);
        setStatus('NO_CHILD_DEVICE');
        console.log(
          '[SafeBrowser][Check] Child device nai -> Child app install din',
        );
        return;
      }

      if (!parentPaired) {
        setInitialPolicy(null);
        setStatus('NEEDS_PARENT_PAIRING');
        console.log(
          '[SafeBrowser][Check] Child device ache, kintu parent pairing nai -> Child app e paired korun',
        );
        return;
      }

      // Both ChildDevice and Parent pairing exist -> navigate to SafeBrowserHomeScreen
      await persistBoundHardwareId(hwId, data?.sessionToken || 'paired');
      setInitialPolicy(
        buildInitialDevicePolicy(hwId, childRecord.deviceName, childRecord.id),
      );
      setStatus('READY');
      console.log(
        '[SafeBrowser][Check] Child device + Parent pairing duitai ache -> SafeBrowserHomeScreen',
      );
    } catch (err: any) {
      const errStatus = err?.response?.status;
      console.log('[SafeBrowser][Check] Error:', {
        message: err?.message,
        status: errStatus,
        data: err?.response?.data,
      });

      // If backend explicitly says child device is not found (404), prompt Child app install
      if (errStatus === 404) {
        await clearBoundHardwareId();
        setInitialPolicy(null);
        setStatus('NO_CHILD_DEVICE');
      } else {
        setInitialPolicy(null);
        setStatus('NO_CHILD_DEVICE');
      }
    } finally {
      setRechecking(false);
    }
  }, []);

  const handleUnbound = useCallback(async () => {
    console.log(
      '[SafeBrowser][Unbound] Punorai child-ke bind korte hobe',
    );
    await clearBoundHardwareId();
    setInitialPolicy(null);
    setHardwareId('');
    setStatus('NO_CHILD_DEVICE');
  }, []);

  useEffect(() => {
    verifyChildAndPairing(false);
  }, [verifyChildAndPairing]);

  if (status === 'CHECKING') {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.center}>
          <ActivityIndicator size="large" color="#3B66F5" />
          <Text style={styles.loadingText}>
            Checking Child Device & Parent Pairing...
          </Text>
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  if (status === 'NO_CHILD_DEVICE') {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.container}>
          <View style={styles.card}>
            <Text style={styles.emoji}>📲</Text>
            <Text style={styles.title}>Child Device পাওয়া যায়নি</Text>
            <Text style={styles.message}>
              এই ডিভাইসে Child Device রেকর্ড পাওয়া যায়নি। দয়া করে আগে Child App
              install দিন।
            </Text>
            {!!hardwareId && (
              <Text style={styles.hwText} selectable>
                Device ID: {hardwareId}
              </Text>
            )}
            <TouchableOpacity
              style={styles.btn}
              onPress={() => verifyChildAndPairing(true)}
              disabled={rechecking}
            >
              {rechecking ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.btnText}>আবার চেক করুন</Text>
              )}
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  if (status === 'NEEDS_PARENT_PAIRING') {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.container}>
          <View style={styles.card}>
            <Text style={styles.emoji}>🔗</Text>
            <Text style={styles.title}>Parent Pairing পাওয়া যায়নি</Text>
            <Text style={styles.message}>
              Child Device পাওয়া গেছে, কিন্তু Parent-এর সাথে pairing করা নেই।
              দয়া করে Child App-এ গিয়ে Parent-এর সাথে paired করুন।
            </Text>
            {!!hardwareId && (
              <Text style={styles.hwText} selectable>
                Device ID: {hardwareId}
              </Text>
            )}
            <TouchableOpacity
              style={styles.btn}
              onPress={() => verifyChildAndPairing(true)}
              disabled={rechecking}
            >
              {rechecking ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.btnText}>Pairing চেক করুন</Text>
              )}
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <SafeBrowserHomeScreen
        hardwareId={hardwareId}
        initialPolicy={initialPolicy}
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
    backgroundColor: '#0F172A',
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    fontWeight: '600',
    color: '#CBD5E1',
  },
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#1E293B',
    borderRadius: 18,
    padding: 24,
    borderWidth: 1,
    borderColor: '#334155',
    alignItems: 'center',
  },
  emoji: {
    fontSize: 44,
    marginBottom: 12,
  },
  title: {
    fontSize: 19,
    fontWeight: '800',
    color: '#F8FAFC',
    marginBottom: 8,
    textAlign: 'center',
  },
  message: {
    fontSize: 14,
    color: '#CBD5E1',
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: 16,
  },
  hwText: {
    fontSize: 12,
    color: '#38BDF8',
    fontWeight: '700',
    marginBottom: 18,
  },
  btn: {
    width: '100%',
    backgroundColor: '#3B66F5',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  btnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});

export default AppNavigator;