import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Switch,
  TextInput,
  ActivityIndicator,
  Alert,
  StyleSheet,
  RefreshControl,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Platform,
  AppState,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import {
  Zap,
  CheckCircle2,
  AlertCircle,
  X,
  Server,
  Lock,
} from 'lucide-react-native';
import apiClient from '../api/client';
import { socket, connectParentSocket } from '../services/socketService';
import { RootStackParamList } from '../navigation/AppNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'WebsiteRestrictions'>;

interface SafeBrowsingConfig {
  safeSearchEnabled: boolean;
  blockAdult: boolean;
  blockGambling: boolean;
  blockMalware: boolean;
  blockPhishing: boolean;
  blockSocialMedia: boolean;
  externalBrowserProtection: boolean;
  blockExternalBrowsers: boolean;
  blockIncognitoAndDoh: boolean;
  blockVpnsAndProxies: boolean;
  dnsProvider: string;
  dohEndpoint?: string | null;
  dotHostname?: string | null;
}

interface WebsiteRuleItem {
  id: string;
  domain: string;
  ruleType: 'BLOCK' | 'ALLOW';
  category?: string;
}

interface WebsiteRequestItem {
  id: string;
  packageName?: string;
  appName?: string;
  reason?: string;
  createdAt: string;
}

function AnimatedSectionCard({
  children,
  index = 0,
  style,
}: {
  children: React.ReactNode;
  index?: number;
  style?: any;
}) {
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(18)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 420,
        delay: index * 75,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 420,
        delay: index * 75,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [index, opacity, translateY]);

  return (
    <Animated.View
      style={[
        style,
        {
          opacity,
          transform: [{ translateY }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

function AnimatedRuleRow({
  rule,
  index,
  onDelete,
}: {
  rule: WebsiteRuleItem;
  index: number;
  onDelete: (id: string) => void;
}) {
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(anim, {
      toValue: 1,
      delay: Math.min(index * 45, 250),
      useNativeDriver: true,
      friction: 8,
      tension: 80,
    }).start();
  }, [anim, index]);

  const isAllow = rule.ruleType === 'ALLOW';

  return (
    <Animated.View
      style={[
        styles.ruleItem,
        {
          opacity: anim,
          transform: [
            {
              translateX: anim.interpolate({
                inputRange: [0, 1],
                outputRange: [-14, 0],
              }),
            },
          ],
        },
      ]}
    >
      <View
        style={[
          styles.ruleDot,
          {
            backgroundColor: isAllow
              ? '#10B981'
              : rule.category === 'FLAGGED'
                ? '#F59E0B'
                : '#EF4444',
          },
        ]}
      />
      <View style={{ flex: 1 }}>
        <Text style={styles.ruleDomain}>{rule.domain}</Text>
        <View style={styles.badgeRow}>
          <View
            style={[
              styles.rulePill,
              {
                backgroundColor: isAllow
                  ? '#ECFDF5'
                  : rule.category === 'FLAGGED'
                    ? '#FEF3C7'
                    : '#FEF2F2',
              },
            ]}
          >
            <Text
              style={[
                styles.ruleBadge,
                {
                  color: isAllow
                    ? '#059669'
                    : rule.category === 'FLAGGED'
                      ? '#B45309'
                      : '#DC2626',
                },
              ]}
            >
              {isAllow
                ? 'ALLOWED'
                : rule.category === 'FLAGGED'
                  ? 'FLAGGED'
                  : 'BLOCKED'}
            </Text>
          </View>
          <Text style={styles.ruleCategory}>{rule.category || 'CUSTOM'}</Text>
        </View>
      </View>
      <TouchableOpacity
        onPress={() => onDelete(rule.id)}
        style={styles.deleteBtn}
        activeOpacity={0.7}
      >
        <Text style={styles.deleteBtnText}>Remove</Text>
      </TouchableOpacity>
    </Animated.View>
  );
}

const GLOBAL_SAFE_BROWSING_CACHE = new Map<
  string,
  {
    config: SafeBrowsingConfig;
    rules: WebsiteRuleItem[];
    pendingRequests: WebsiteRequestItem[];
    cachedAtMs: number;
  }
>();

export default function WebsiteRestrictionsScreen({
  navigation,
  route,
}: Props): React.JSX.Element {
  const { device } = route.params;
  const cachedPolicy = device?.id
    ? GLOBAL_SAFE_BROWSING_CACHE.get(device.id)
    : undefined;

  const [loading, setLoading] = useState(!cachedPolicy);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingBg, setSyncingBg] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingDns, setTestingDns] = useState(false);
  const [isSocketConnected, setIsSocketConnected] = useState(socket.connected);

  const [config, setConfig] = useState<SafeBrowsingConfig>(
    () =>
      cachedPolicy?.config ?? {
        safeSearchEnabled: true,
        blockAdult: true,
        blockGambling: true,
        blockMalware: true,
        blockPhishing: true,
        blockSocialMedia: false,
        externalBrowserProtection: true,
        blockExternalBrowsers: false,
        blockIncognitoAndDoh: true,
        blockVpnsAndProxies: true,
        dnsProvider: 'POWERDNS_DOH',
        dohEndpoint: '',
        dotHostname: '',
      },
  );
  const [rules, setRules] = useState<WebsiteRuleItem[]>(
    () => cachedPolicy?.rules ?? [],
  );
  const [pendingRequests, setPendingRequests] = useState<WebsiteRequestItem[]>(
    () => cachedPolicy?.pendingRequests ?? [],
  );

  const [domainInput, setDomainInput] = useState('');
  const [dohInput, setDohInput] = useState(
    () => cachedPolicy?.config?.dohEndpoint || '',
  );
  const [dotInput, setDotInput] = useState(
    () => cachedPolicy?.config?.dotHostname || '',
  );
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [modeTrackWidth, setModeTrackWidth] = useState(0);
  const [dnsTestResult, setDnsTestResult] = useState<{
    ok: boolean;
    message: string;
    latencyMs?: number;
  } | null>(null);

  const pulseAnim = useRef(new Animated.Value(1)).current;
  const scrollViewRef = useRef<any>(null);
  const dnsCardYRef = useRef<number>(0);
  const isFetchingRef = useRef<boolean>(false);
  const isFocusedRef = useRef<boolean>(false);
  const hasConnectedOnceRef = useRef<boolean>(socket.connected);

  useEffect(() => {
    if (pendingRequests.length === 0) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.015,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pendingRequests.length, pulseAnim]);

  const fetchPolicy = useCallback(
    async (opts?: { isPullRefresh?: boolean; silent?: boolean }) => {
      if (!device?.id) return;
      const isPullRefresh = Boolean(opts?.isPullRefresh);
      const silent = Boolean(opts?.silent);
      if (isFetchingRef.current && !isPullRefresh) return;

      isFetchingRef.current = true;
      if (isPullRefresh) {
        setRefreshing(true);
      } else if (silent) {
        setSyncingBg(true);
      }
      try {
        const res = await apiClient.get(`/safe-browsing/${device.id}/policy`);
        if (res.data?.success && res.data?.data) {
          const d = res.data.data;
          const nextConfig = d.config || config;
          const nextRules = Array.isArray(d.rules) ? d.rules : [];
          const nextReqs = Array.isArray(d.pendingRequests)
            ? d.pendingRequests
            : [];
          if (d.config) {
            setConfig(d.config);
            setDohInput(d.config.dohEndpoint || '');
            setDotInput(d.config.dotHostname || '');
          }
          setRules(nextRules);
          setPendingRequests(nextReqs);
          GLOBAL_SAFE_BROWSING_CACHE.set(device.id, {
            config: nextConfig,
            rules: nextRules,
            pendingRequests: nextReqs,
            cachedAtMs: Date.now(),
          });
        }
      } catch (err: any) {
        if (!silent) {
          Alert.alert(
            'Load Failed',
            err?.response?.data?.message ||
              'Could not load Safe Browsing policy.',
          );
        }
      } finally {
        isFetchingRef.current = false;
        setLoading(false);
        setRefreshing(false);
        setSyncingBg(false);
      }
    },
    [device.id],
  );

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      connectParentSocket();
      const hasCached = Boolean(
        device?.id && GLOBAL_SAFE_BROWSING_CACHE.has(device.id),
      );
      fetchPolicy({ silent: hasCached });
      return () => {
        isFocusedRef.current = false;
      };
    }, [device?.id, fetchPolicy]),
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active' && isFocusedRef.current) {
        connectParentSocket();
        fetchPolicy({ silent: true });
      }
    });
    return () => sub.remove();
  }, [fetchPolicy]);

  // Fallback polling ONLY when socket is disconnected
  useEffect(() => {
    if (isSocketConnected) return;
    const timer = setInterval(() => {
      if (
        !socket.connected &&
        isFocusedRef.current &&
        AppState.currentState === 'active'
      ) {
        connectParentSocket();
        fetchPolicy({ silent: true });
      }
    }, 30000);
    return () => clearInterval(timer);
  }, [isSocketConnected, fetchPolicy]);

  useEffect(() => {
    connectParentSocket();
    setIsSocketConnected(socket.connected);

    const handleSocketConnect = () => {
      setIsSocketConnected(true);
      if (hasConnectedOnceRef.current) {
        fetchPolicy({ silent: true });
      }
      hasConnectedOnceRef.current = true;
    };

    const handleSocketDisconnect = () => {
      setIsSocketConnected(false);
    };

    const handleNewReq = (payload: any) => {
      if (
        payload?.request?.type === 'WEBSITE_ACCESS' &&
        (payload?.device?.id === device.id ||
          payload?.request?.childDeviceId === device.id)
      ) {
        fetchPolicy({ silent: true });
      }
    };

    const handleReqUpdated = (payload: any) => {
      if (
        !payload?.deviceId ||
        payload.deviceId === device.id ||
        payload?.request?.childDeviceId === device.id
      ) {
        fetchPolicy({ silent: true });
      }
    };

    const handleSafeBrowsingUpdated = (payload: any) => {
      if (payload?.deviceId === device.id) {
        fetchPolicy({ silent: true });
      }
    };

    socket.on('connect', handleSocketConnect);
    socket.on('disconnect', handleSocketDisconnect);
    socket.on('parent:permission_request', handleNewReq);
    socket.on('parent:permission_request_updated', handleReqUpdated);
    socket.on('parent:safe_browsing_updated', handleSafeBrowsingUpdated);
    return () => {
      socket.off('connect', handleSocketConnect);
      socket.off('disconnect', handleSocketDisconnect);
      socket.off('parent:permission_request', handleNewReq);
      socket.off('parent:permission_request_updated', handleReqUpdated);
      socket.off('parent:safe_browsing_updated', handleSafeBrowsingUpdated);
    };
  }, [device.id, fetchPolicy]);

  const updateConfigField = async (patch: Partial<SafeBrowsingConfig>) => {
    const prev = { ...config };
    setConfig({ ...config, ...patch });
    try {
      await apiClient.patch(`/safe-browsing/${device.id}/config`, patch);
    } catch (err: any) {
      setConfig(prev);
      Alert.alert(
        'Update Failed',
        err?.response?.data?.message || 'Could not update setting.',
      );
    }
  };

  const extractHostname = (urlStr: string): string => {
    const trimmed = urlStr.trim();
    if (!trimmed) return '';
    return trimmed
      .replace(/^https?:\/\//i, '')
      .split('/')[0]
      .split(':')[0]
      .trim();
  };

  const handleTestDns = async () => {
    const rawDoh = dohInput.trim();
    if (!rawDoh) {
      setDnsTestResult({
        ok: false,
        message: 'Enter your ISP PowerDNS DoH endpoint first.',
      });
      return;
    }
    const normalizedDoh = /^https?:\/\//i.test(rawDoh)
      ? rawDoh
      : `https://${rawDoh}`;
    setTestingDns(true);
    setDnsTestResult(null);
    try {
      const res = await apiClient.post(`/safe-browsing/${device.id}/test-dns`, {
        dohEndpoint: normalizedDoh,
      });
      if (res.data?.connected) {
        setDnsTestResult({
          ok: true,
          latencyMs: res.data?.latencyMs,
          message: res.data.message || 'DoH endpoint is reachable.',
        });
      } else {
        setDnsTestResult({
          ok: false,
          latencyMs: res.data?.latencyMs,
          message:
            res.data?.message || 'Could not reach PowerDNS DoH endpoint.',
        });
      }
    } catch (err: any) {
      setDnsTestResult({
        ok: false,
        message:
          err?.response?.data?.message || 'Could not test PowerDNS connection.',
      });
    } finally {
      setTestingDns(false);
    }
  };

  const handleDisconnectDns = () => {
    Alert.alert(
      'Disconnect PowerDNS?',
      'This will clear your ISP DoH & Private DNS settings and revert to default filtering.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: async () => {
            setSaving(true);
            try {
              const res = await apiClient.patch(
                `/safe-browsing/${device.id}/config`,
                {
                  dnsProvider: 'SYSTEM_DEFAULT',
                  dohEndpoint: null,
                  dotHostname: null,
                },
              );
              if (res.data?.data) {
                setConfig(prev => ({ ...prev, ...res.data.data }));
              }
              setDohInput('');
              setDotInput('');
              setDnsTestResult(null);
              await fetchPolicy({ silent: true });
            } catch (err: any) {
              Alert.alert(
                'Error',
                err?.response?.data?.message ||
                  'Failed to disconnect PowerDNS.',
              );
            } finally {
              setSaving(false);
            }
          },
        },
      ],
    );
  };

  const handleSaveDns = async () => {
    const rawDoh = dohInput.trim();
    const rawDot = dotInput
      .trim()
      .replace(/^https?:\/\//i, '')
      .split('/')[0]
      .split(':')[0]
      .trim();

    if (!rawDoh && !rawDot && !config.dohEndpoint && !config.dotHostname) {
      Alert.alert(
        'Input Required',
        'Please enter your ISP PowerDNS DoH Endpoint or Private DNS (DoT) Hostname.',
      );
      return;
    }

    setSaving(true);
    try {
      const normalizedDoh = rawDoh
        ? /^https?:\/\//i.test(rawDoh)
          ? rawDoh
          : `https://${rawDoh}`
        : null;
      const normalizedDot = rawDot || null;

      const res = await apiClient.patch(`/safe-browsing/${device.id}/config`, {
        dnsProvider: normalizedDoh || normalizedDot ? 'POWERDNS_DOH' : 'SYSTEM_DEFAULT',
        dohEndpoint: normalizedDoh,
        dotHostname: normalizedDot,
      });

      if (res.data?.data) {
        setConfig(prev => ({ ...prev, ...res.data.data }));
        setDohInput(res.data.data.dohEndpoint || '');
        setDotInput(res.data.data.dotHostname || '');
      }
      await fetchPolicy({ silent: true });

      Alert.alert(
        normalizedDoh || normalizedDot
          ? 'PowerDNS Connected ✅'
          : 'PowerDNS Disconnected',
        normalizedDoh || normalizedDot
          ? 'Saved to database and synced with SafeBrowser & Child Device in real time.'
          : 'Reverted to default DNS filtering.',
      );
    } catch (err: any) {
      Alert.alert(
        'Error',
        err?.response?.data?.message || 'Failed to save PowerDNS settings.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleAddRule = async (
    ruleType: 'BLOCK' | 'ALLOW',
    category: string = 'CUSTOM',
  ) => {
    const clean = domainInput.trim();
    if (!clean) {
      Alert.alert('Enter Domain', 'Please enter a website domain (e.g. tiktok.com).');
      return;
    }
    setSaving(true);
    try {
      const res = await apiClient.post(`/safe-browsing/${device.id}/rules`, {
        domain: clean,
        ruleType,
        category,
      });
      if (res.data?.success) {
        setDomainInput('');
        await fetchPolicy();
      }
    } catch (err: any) {
      Alert.alert(
        'Invalid Domain',
        err?.response?.data?.message || 'Could not add website rule.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    try {
      await apiClient.delete(`/safe-browsing/${device.id}/rules/${ruleId}`);
      setRules(prev => {
        const nextRules = prev.filter(r => r.id !== ruleId);
        const existingCache = GLOBAL_SAFE_BROWSING_CACHE.get(device.id);
        if (existingCache) {
          GLOBAL_SAFE_BROWSING_CACHE.set(device.id, {
            ...existingCache,
            rules: nextRules,
            cachedAtMs: Date.now(),
          });
        }
        return nextRules;
      });
    } catch (err: any) {
      Alert.alert(
        'Error',
        err?.response?.data?.message || 'Could not delete rule.',
      );
    }
  };

  const handleRespondRequest = async (
    reqId: string,
    action: 'ALLOW' | 'BLOCK' | 'FLAG',
  ) => {
    setRespondingId(reqId);
    try {
      const status = action === 'ALLOW' ? 'APPROVED' : 'REJECTED';
      await apiClient.post(`/device/permission-request/${reqId}/respond`, {
        status,
        action,
        approvalType: 'PERMANENT',
      });
      await fetchPolicy();
    } catch (err: any) {
      Alert.alert(
        'Action Failed',
        err?.response?.data?.message || 'Could not respond to website request.',
      );
    } finally {
      setRespondingId(null);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#2563EB" />
        <Text style={styles.loadingText}>Syncing Safe Browsing Policy...</Text>
      </SafeAreaView>
    );
  }

  const sliderThumbWidth = modeTrackWidth > 8 ? (modeTrackWidth - 8) / 2 : 0;

  return (
    <SafeAreaView style={styles.container}>
      {/* Modern Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
          activeOpacity={0.75}
        >
          <Text style={styles.backText}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Website Restrictions</Text>
          <Text style={styles.headerSub}>{device.deviceName}</Text>
        </View>
        <View
          style={[
            styles.livePill,
            !isSocketConnected && !syncingBg && { backgroundColor: '#FEF3C7' },
          ]}
        >
          {syncingBg ? (
            <ActivityIndicator size="small" color="#16A34A" />
          ) : (
            <View
              style={[
                styles.liveDot,
                !isSocketConnected && { backgroundColor: '#F59E0B' },
              ]}
            />
          )}
          <Text
            style={[
              styles.liveText,
              !isSocketConnected && !syncingBg && { color: '#B45309' },
            ]}
          >
            {syncingBg ? 'SYNCING' : isSocketConnected ? 'LIVE' : 'RETRYING'}
          </Text>
        </View>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 20}
      >
        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={[styles.scrollContent, { paddingBottom: 90 }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchPolicy({ isPullRefresh: true })}
              tintColor="#2563EB"
              colors={['#2563EB']}
            />
          }
        >
        {/* Pending Website Access Requests */}
        {pendingRequests.length > 0 && (
          <Animated.View
            style={[styles.card, { transform: [{ scale: pulseAnim }] }]}
          >
            <View style={styles.sectionHeader}>
              <View style={[styles.iconBadge, { backgroundColor: '#FEF3C7' }]}>
                <Text style={styles.iconBadgeText}>🔔</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>
                  Website Access Requests ({pendingRequests.length})
                </Text>
                <Text style={styles.sectionCaption}>
                  Allow, block, or flag websites requested from SafeBrowser
                </Text>
              </View>
            </View>

            {pendingRequests.map(req => {
              const domainLabel = req.packageName || req.appName || 'Unknown site';
              const isBusy = respondingId === req.id;
              return (
                <View key={req.id} style={styles.requestRow}>
                  <Text style={styles.requestDomain} numberOfLines={1}>
                    {domainLabel}
                  </Text>
                  {!!req.reason && (
                    <Text style={styles.requestReason} numberOfLines={2}>
                      {req.reason}
                    </Text>
                  )}
                  <View style={styles.requestActionRow}>
                    <TouchableOpacity
                      style={[
                        styles.reqActionBtn,
                        { backgroundColor: '#059669' },
                      ]}
                      onPress={() => handleRespondRequest(req.id, 'ALLOW')}
                      disabled={isBusy}
                      activeOpacity={0.85}
                    >
                      {isBusy ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.reqActionBtnText}>Allow</Text>
                      )}
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.reqActionBtn,
                        { backgroundColor: '#DC2626' },
                      ]}
                      onPress={() => handleRespondRequest(req.id, 'BLOCK')}
                      disabled={isBusy}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.reqActionBtnText}>Block</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.reqActionBtn,
                        { backgroundColor: '#D97706' },
                      ]}
                      onPress={() => handleRespondRequest(req.id, 'FLAG')}
                      disabled={isBusy}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.reqActionBtnText}>Flag</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </Animated.View>
        )}

        {/* Custom Rules */}
        <AnimatedSectionCard index={0} style={styles.card}>
          <View style={styles.sectionHeader}>
            <View style={[styles.iconBadge, { backgroundColor: '#ECFDF5' }]}>
              <Text style={styles.iconBadgeText}>🌐</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>Custom Domain Rules</Text>
              <Text style={styles.sectionCaption}>
                Allow or block specific domains in real time
              </Text>
            </View>
          </View>

          <TextInput
            style={styles.input}
            placeholder="Enter domain (e.g. youtube.com or 1xbet.com)"
            placeholderTextColor="#94A3B8"
            value={domainInput}
            onChangeText={setDomainInput}
            autoCapitalize="none"
            onFocus={() => {
              setTimeout(() => {
                scrollViewRef.current?.scrollTo({ y: 120, animated: true });
              }, 150);
            }}
          />
          <View style={styles.ruleBtnRow}>
            <TouchableOpacity
              style={[styles.ruleActionBtn, { backgroundColor: '#DC2626' }]}
              onPress={() => handleAddRule('BLOCK')}
              disabled={saving}
              activeOpacity={0.85}
            >
              <Text style={styles.ruleActionText}>🚫 Block</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.ruleActionBtn, { backgroundColor: '#059669' }]}
              onPress={() => handleAddRule('ALLOW')}
              disabled={saving}
              activeOpacity={0.85}
            >
              <Text style={styles.ruleActionText}>✅ Allow</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.ruleActionBtn, { backgroundColor: '#D97706' }]}
              onPress={() => handleAddRule('BLOCK', 'FLAGGED')}
              disabled={saving}
              activeOpacity={0.85}
            >
              <Text style={styles.ruleActionText}>🚩 Flag</Text>
            </TouchableOpacity>
          </View>

          {rules.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>No custom domain rules yet.</Text>
            </View>
          ) : (
            rules.map((rule, idx) => (
              <AnimatedRuleRow
                key={rule.id}
                rule={rule}
                index={idx}
                onDelete={handleDeleteRule}
              />
            ))
          )}
        </AnimatedSectionCard>

        {/* ISP PowerDNS Connect Section */}
        <View
          onLayout={e => {
            dnsCardYRef.current = e.nativeEvent.layout.y;
          }}
        >
        <AnimatedSectionCard index={1} style={styles.card}>
          <View style={styles.sectionHeader}>
            <View style={[styles.iconBadge, { backgroundColor: '#EFF6FF' }]}>
              <Zap size={18} color="#2563EB" strokeWidth={2.2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>ISP PowerDNS Connect</Text>
              <Text style={styles.sectionCaption}>
                Network-level DNS filtering via your ISP PowerDNS resolver
              </Text>
            </View>
            <View
              style={[
                styles.dnsStatusBadge,
                {
                  backgroundColor:
                    config.dohEndpoint || config.dotHostname
                      ? '#DCFCE7'
                      : '#F1F5F9',
                },
              ]}
            >
              <View
                style={[
                  styles.dnsStatusDot,
                  {
                    backgroundColor:
                      config.dohEndpoint || config.dotHostname
                        ? '#16A34A'
                        : '#94A3B8',
                  },
                ]}
              />
              <Text
                style={[
                  styles.dnsStatusText,
                  {
                    color:
                      config.dohEndpoint || config.dotHostname
                        ? '#15803D'
                        : '#64748B',
                  },
                ]}
              >
                {config.dohEndpoint || config.dotHostname
                  ? 'CONNECTED'
                  : 'OPTIONAL'}
              </Text>
            </View>
          </View>

          {(config.dohEndpoint || config.dotHostname) && (
            <View style={styles.activeDnsBox}>
              <View style={styles.activeDnsHeader}>
                <Text style={styles.activeDnsTitle}>Active Configuration</Text>
                <TouchableOpacity
                  onPress={handleDisconnectDns}
                  disabled={saving || testingDns}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={styles.disconnectLink}>Disconnect</Text>
                </TouchableOpacity>
              </View>
              {!!config.dohEndpoint && (
                <Text style={styles.activeDnsItem} numberOfLines={1}>
                  DoH: {config.dohEndpoint}
                </Text>
              )}
              {!!config.dotHostname && (
                <Text style={styles.activeDnsItem} numberOfLines={1}>
                  DoT: {config.dotHostname}
                </Text>
              )}
            </View>
          )}

          <View style={styles.dnsLabelRow}>
            <View style={styles.dnsLabelLeft}>
              <Server size={13} color="#475569" />
              <Text style={styles.dnsFieldLabel}>DoH Endpoint</Text>
            </View>
            <View style={styles.dnsTagPill}>
              <Text style={styles.dnsTagText}>SafeBrowser</Text>
            </View>
          </View>
          <View style={styles.inputWrapper}>
            <TextInput
              style={styles.inputInner}
              placeholder="https://dns.your-isp.net/dns-query"
              placeholderTextColor="#94A3B8"
              value={dohInput}
              onChangeText={val => {
                setDohInput(val);
                if (dnsTestResult) setDnsTestResult(null);
              }}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              onFocus={() => {
                setTimeout(() => {
                  scrollViewRef.current?.scrollToEnd({ animated: true });
                }, 140);
              }}
            />
            {!!dohInput && (
              <TouchableOpacity
                onPress={() => {
                  setDohInput('');
                  setDnsTestResult(null);
                }}
                style={styles.clearInputBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <X size={15} color="#64748B" />
              </TouchableOpacity>
            )}
          </View>
          <Text style={styles.dnsHelperText}>
            Filters domains inside SafeBrowser using your ISP&apos;s DNS-over-HTTPS.
          </Text>

          <View style={styles.dnsLabelRow}>
            <View style={styles.dnsLabelLeft}>
              <Lock size={13} color="#475569" />
              <Text style={styles.dnsFieldLabel}>Private DNS (DoT Hostname)</Text>
            </View>
            {!!extractHostname(dohInput) && !dotInput.trim() ? (
              <TouchableOpacity
                onPress={() => setDotInput(extractHostname(dohInput))}
                style={[styles.dnsTagPill, { backgroundColor: '#EFF6FF' }]}
              >
                <Text style={[styles.dnsTagText, { color: '#2563EB' }]}>
                  Use DoH host
                </Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.dnsTagPill}>
                <Text style={styles.dnsTagText}>System-wide</Text>
              </View>
            )}
          </View>
          <View style={styles.inputWrapper}>
            <TextInput
              style={styles.inputInner}
              placeholder="dns.your-isp.net"
              placeholderTextColor="#94A3B8"
              value={dotInput}
              onChangeText={setDotInput}
              autoCapitalize="none"
              autoCorrect={false}
              onFocus={() => {
                setTimeout(() => {
                  scrollViewRef.current?.scrollToEnd({ animated: true });
                }, 140);
              }}
            />
            {!!dotInput && (
              <TouchableOpacity
                onPress={() => setDotInput('')}
                style={styles.clearInputBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <X size={15} color="#64748B" />
              </TouchableOpacity>
            )}
          </View>
          <Text style={styles.dnsHelperText}>
            Applies Android Private DNS across all apps &amp; external browsers.
          </Text>

          {dnsTestResult && (
            <View
              style={[
                styles.dnsTestBanner,
                dnsTestResult.ok
                  ? styles.dnsTestBannerOk
                  : styles.dnsTestBannerErr,
              ]}
            >
              {dnsTestResult.ok ? (
                <CheckCircle2 size={16} color="#15803D" />
              ) : (
                <AlertCircle size={16} color="#DC2626" />
              )}
              <Text
                style={[
                  styles.dnsTestBannerText,
                  { color: dnsTestResult.ok ? '#166534' : '#991B1B' },
                ]}
              >
                {dnsTestResult.message}
              </Text>
            </View>
          )}

          <View style={styles.dnsBtnRow}>
            <TouchableOpacity
              style={styles.testDnsBtn}
              onPress={handleTestDns}
              disabled={testingDns || saving}
              activeOpacity={0.85}
            >
              {testingDns ? (
                <ActivityIndicator size="small" color="#1D4ED8" />
              ) : (
                <Text style={styles.testDnsBtnText}>Test DoH</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.saveDnsPrimaryBtn}
              onPress={handleSaveDns}
              disabled={saving || testingDns}
              activeOpacity={0.85}
            >
              {saving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.saveDnsBtnText}>Save &amp; Connect</Text>
              )}
            </TouchableOpacity>
          </View>
        </AnimatedSectionCard>
        </View>
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F1F5F9' },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    gap: 10,
  },
  loadingText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 13,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 12,
    elevation: 2,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  backText: { fontSize: 19, fontWeight: '700', color: '#0F172A', marginTop: -2 },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A', letterSpacing: -0.3 },
  headerSub: { fontSize: 12.5, color: '#64748B', fontWeight: '600', marginTop: 1 },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    gap: 5,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  liveText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#047857',
    letterSpacing: 0.6,
  },
  scrollContent: { padding: 16, gap: 16, paddingBottom: 36 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.05,
    shadowRadius: 14,
    elevation: 2,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  iconBadge: {
    width: 40,
    height: 40,
    borderRadius: 13,
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconBadgeText: { fontSize: 18 },
  sectionCaption: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
    marginTop: 1,
  },
  alertCard: {
    borderColor: '#FCA5A5',
    backgroundColor: '#FEF2F2',
  },
  alertHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  alertTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: '#B91C1C',
  },
  countBadge: {
    backgroundColor: '#DC2626',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  countBadgeText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  reqRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 12,
    borderRadius: 14,
    marginBottom: 8,
    gap: 10,
    borderWidth: 1,
    borderColor: '#FEE2E2',
  },
  reqDomain: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  reqReason: { fontSize: 12, color: '#64748B', marginTop: 2 },
  reqActions: { flexDirection: 'row', gap: 6 },
  reqBtn: { paddingHorizontal: 11, paddingVertical: 8, borderRadius: 10 },
  approveBtn: { backgroundColor: '#059669' },
  rejectBtn: { backgroundColor: '#DC2626' },
  reqBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  sectionTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: -0.2,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  switchRowLast: {
    borderBottomWidth: 0,
    paddingBottom: 4,
  },
  catLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    paddingRight: 10,
  },
  catEmoji: { fontSize: 16 },
  rowTitle: { fontSize: 14, fontWeight: '700', color: '#1E293B' },
  rowSub: { fontSize: 12, color: '#64748B', marginTop: 2, lineHeight: 16 },
  inputLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#334155',
    marginTop: 14,
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 13.5,
    color: '#0F172A',
  },
  saveDnsBtn: {
    marginTop: 14,
    backgroundColor: '#2563EB',
    borderRadius: 12,
    paddingVertical: 12.5,
    alignItems: 'center',
    shadowColor: '#2563EB',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 8,
    elevation: 3,
  },
  saveDnsBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  dnsStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  dnsStatusDot: { width: 6, height: 6, borderRadius: 3 },
  dnsStatusText: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.3 },
  activeDnsBox: {
    marginTop: 12,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  activeDnsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  activeDnsTitle: { fontSize: 11.5, fontWeight: '800', color: '#166534' },
  disconnectLink: { fontSize: 11.5, fontWeight: '700', color: '#DC2626' },
  activeDnsItem: { fontSize: 12, fontWeight: '600', color: '#15803D' },
  dnsLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    marginBottom: 6,
  },
  dnsLabelLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dnsFieldLabel: { fontSize: 12.5, fontWeight: '700', color: '#334155' },
  dnsTagPill: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 6,
  },
  dnsTagText: { fontSize: 10.5, fontWeight: '700', color: '#64748B' },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  inputInner: {
    flex: 1,
    paddingVertical: 11,
    fontSize: 13.5,
    color: '#0F172A',
  },
  clearInputBtn: {
    padding: 4,
    marginLeft: 4,
  },
  dnsHelperText: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 5,
    lineHeight: 16,
  },
  dnsTestBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  dnsTestBannerOk: {
    backgroundColor: '#F0FDF4',
    borderColor: '#BBF7D0',
  },
  dnsTestBannerErr: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  dnsTestBannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 17,
  },
  dnsBtnRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  testDnsBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  testDnsBtnText: { color: '#1D4ED8', fontWeight: '700', fontSize: 13.5 },
  saveDnsPrimaryBtn: {
    flex: 1.5,
    minHeight: 46,
    borderRadius: 12,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#2563EB',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 8,
    elevation: 3,
  },
  modeTrack: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    padding: 4,
    position: 'relative',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modeSliderThumb: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    backgroundColor: '#2563EB',
    borderRadius: 11,
    shadowColor: '#2563EB',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 2,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 10.5,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  modeBtnText: { fontSize: 13, fontWeight: '700', color: '#475569' },
  modeBtnTextActive: { color: '#FFFFFF' },
  ruleBtnRow: { flexDirection: 'row', gap: 10, marginTop: 12, marginBottom: 14 },
  ruleActionBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
    elevation: 2,
  },
  ruleActionText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  emptyBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    paddingVertical: 14,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
  },
  emptyText: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '600',
    textAlign: 'center',
  },
  ruleItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    gap: 10,
  },
  ruleDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  ruleDomain: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  rulePill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  ruleBadge: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.3 },
  ruleCategory: { fontSize: 11, fontWeight: '700', color: '#94A3B8' },
  deleteBtn: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  deleteBtnText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  requestRow: {
    paddingTop: 12,
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    gap: 6,
  },
  requestDomain: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  requestReason: {
    fontSize: 12.5,
    color: '#64748B',
    lineHeight: 17,
  },
  requestActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  reqActionBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reqActionBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
});