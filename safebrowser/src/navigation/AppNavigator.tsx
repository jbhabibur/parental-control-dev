import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  ActivityIndicator,
  StyleSheet,
  TouchableOpacity,
  NativeModules,
  Platform,
  AppState,
  DeviceEventEmitter,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import DeviceInfo from 'react-native-device-info';
import apiClient from '../api/client';
import SafeBrowserHomeScreen from '../screens/SafeBrowserHomeScreen';
import { SafeBrowsingPolicyData } from '../services/dnsFilterService';
import {
  clearSafeBrowserSession,
  getSafeBrowserSession,
  saveSafeBrowserSession,
} from '../storage/sessionStorage';

const { SafeBrowserLinkModule } = NativeModules;

type BindingStatusState =
  | 'CHECKING'
  | 'NO_CHILD_DEVICE'
  | 'NEEDS_PARENT_PAIRING'
  | 'CHECK_FAILED'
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
  const [safeBrowserToken, setSafeBrowserToken] = useState<string>('');
  const [initialPolicy, setInitialPolicy] =
    useState<SafeBrowsingPolicyData | null>(null);

  // Prefer the Child app's verified device ID so both apps bind to the same record.
  const resolveHardwareId = async (): Promise<string> => {
    let hwId = '';

    try {
      const childLink = await SafeBrowserLinkModule?.getChildAppLinkStatus?.();
      if (childLink?.isBound && childLink?.hardwareId) {
        hwId = String(childLink.hardwareId).trim();
      }
    } catch (error) {
      console.warn('[SafeBrowser] Could not read the Child app link:', error);
    }

    try {
      if (!hwId) {
        const uniqueId = await DeviceInfo.getUniqueId();
        if (uniqueId && String(uniqueId).trim()) {
          hwId = String(uniqueId).trim();
        }
      }
    } catch (error) {
      console.warn('[SafeBrowser] Could not resolve the device ID:', error);
    }

    if (!hwId && Platform.OS === 'android') {
      try {
        const androidId = await DeviceInfo.getAndroidId();
        if (androidId && String(androidId).trim()) {
          hwId = String(androidId).trim();
        }
      } catch (error) {
        console.warn('[SafeBrowser] Could not resolve Android ID:', error);
      }
    }

    return hwId.trim();
  };

  const persistBoundHardwareId = async (hwId: string) => {
    try {
      await SafeBrowserLinkModule?.saveLocalLink?.(hwId);
    } catch (error) {
      console.warn('[SafeBrowser] Could not sync the local device link:', error);
    }
  };

  const clearBoundHardwareId = async () => {
    try {
      await SafeBrowserLinkModule?.clearLocalLink?.();
    } catch (error) {
      console.warn('[SafeBrowser] Could not clear the local device link:', error);
    }
  };

  const verifyChildAndPairing = useCallback(async (isManual = false) => {
    if (isManual) {
      setRechecking(true);
    } else {
      setStatus('CHECKING');
    }

    try {
      const savedSession = await getSafeBrowserSession();
      const hwId =
        (await resolveHardwareId()) || savedSession?.hardwareId || '';
      setHardwareId(hwId);

      if (!hwId) {
        setInitialPolicy(null);
        setStatus('NO_CHILD_DEVICE');
        return;
      }

      let res;
      if (savedSession?.safeBrowserToken) {
        try {
          res = await apiClient.get('/safe-browsing/session-check');
        } catch (sessionError: any) {
          const code = sessionError?.response?.data?.code;
          if (
            code !== 'CHILD_NOT_BOUND' &&
            code !== 'INVALID_DEVICE_ROLE' &&
            code !== 'SESSION_REVOKED'
          ) {
            setInitialPolicy(null);
            setStatus('CHECK_FAILED');
            return;
          }
          await clearSafeBrowserSession();
          await clearBoundHardwareId();
          setSafeBrowserToken('');
          setInitialPolicy(null);
          setStatus('NO_CHILD_DEVICE');
          return;
        }
      } else {
        res = await apiClient.post('/safe-browsing/login', {
          hardwareId: hwId,
        });
      }

      const data = res?.data || {};
      const childRecord = data?.child;
      const token =
        data?.safeBrowserToken || savedSession?.safeBrowserToken || '';
      if (!childRecord?.id || !childRecord?.hardwareId || !token) {
        setInitialPolicy(null);
        setStatus('NO_CHILD_DEVICE');
        return;
      }

      await saveSafeBrowserSession({
        safeBrowserToken: token,
        childId: childRecord.id,
        hardwareId: childRecord.hardwareId,
      });
      await persistBoundHardwareId(childRecord.hardwareId);
      setSafeBrowserToken(token);
      setInitialPolicy(
        buildInitialDevicePolicy(
          childRecord.hardwareId,
          childRecord.deviceName,
          childRecord.id,
        ),
      );
      setHardwareId(childRecord.hardwareId);
      setStatus('READY');
    } catch (err: any) {
      const code = err?.response?.data?.code;
      if (
        code === 'CHILD_NOT_BOUND' ||
        code === 'INVALID_DEVICE_ROLE' ||
        code === 'SESSION_REVOKED'
      ) {
        await clearSafeBrowserSession();
        await clearBoundHardwareId();
        setSafeBrowserToken('');
        setInitialPolicy(null);
        setStatus('NO_CHILD_DEVICE');
        return;
      }
      console.warn('[SafeBrowser] Could not verify the bound session:', err);
      setInitialPolicy(null);
      setStatus('CHECK_FAILED');
    } finally {
      setRechecking(false);
    }
  }, []);

  const handleUnbound = useCallback(async () => {
    console.log(
      '[SafeBrowser][Unbound] Punorai child-ke bind korte hobe',
    );
    await clearSafeBrowserSession();
    await clearBoundHardwareId();
    setInitialPolicy(null);
    setSafeBrowserToken('');
    setHardwareId('');
    setStatus('NO_CHILD_DEVICE');
  }, []);

  useEffect(() => {
    verifyChildAndPairing(false);
  }, [verifyChildAndPairing]);

  useEffect(() => {
    const subscription = DeviceEventEmitter.addListener(
      'safebrowser:session_invalid',
      handleUnbound,
    );
    const appStateSubscription = AppState.addEventListener('change', state => {
      if (state === 'active') verifyChildAndPairing(false);
    });
    return () => {
      subscription.remove();
      appStateSubscription.remove();
    };
  }, [handleUnbound, verifyChildAndPairing]);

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

  if (status === 'CHECK_FAILED') {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.container}>
          <View style={styles.card}>
            <Text style={styles.emoji}>📡</Text>
            <Text style={styles.title}>Binding যাচাই করা যাচ্ছে না</Text>
            <Text style={styles.message}>
              নেটওয়ার্ক বা সার্ভার সমস্যার কারণে SafeBrowser session যাচাই করা যায়নি।
              আপনার সংরক্ষিত session মুছে ফেলা হয়নি। সংযোগ ফিরে এলে আবার চেষ্টা করুন।
            </Text>
            <TouchableOpacity
              style={styles.btn}
              onPress={() => verifyChildAndPairing(true)}
              disabled={rechecking}
            >
              {rechecking ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.btnText}>আবার চেষ্টা করুন</Text>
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
        safeBrowserToken={safeBrowserToken}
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