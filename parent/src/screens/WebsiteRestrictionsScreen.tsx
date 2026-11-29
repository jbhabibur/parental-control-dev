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
import apiClient from '../api/client';
import { socket, connectParentSocket } from '../services/socketService';
import { RootStackParamList } from '../navigation/AppNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'WebsiteRestrictions'>;

interface SafeBrowsingConfig {
  filterMode: 'BLOCKLIST' | 'WHITELIST_ONLY';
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
          { backgroundColor: isAllow ? '#10B981' : '#EF4444' },
        ]}
      />
      <View style={{ flex: 1 }}>
        <Text style={styles.ruleDomain}>{rule.domain}</Text>
        <View style={styles.badgeRow}>
          <View
            style={[
              styles.rulePill,
              { backgroundColor: isAllow ? '#ECFDF5' : '#FEF2F2' },
            ]}
          >
            <Text
              style={[
                styles.ruleBadge,
                { color: isAllow ? '#059669' : '#DC2626' },
              ]}
            >
              {isAllow ? 'ALLOWED' : 'BLOCKED'}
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
  const [isSocketConnected, setIsSocketConnected] = useState(socket.connected);

  const [config, setConfig] = useState<SafeBrowsingConfig>(
    () =>
      cachedPolicy?.config ?? {
        filterMode: 'BLOCKLIST',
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

  const modeAnim = useRef(new Animated.Value(0)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const scrollViewRef = useRef<any>(null);
  const dnsCardYRef = useRef<number>(0);
  const isFetchingRef = useRef<boolean>(false);
  const isFocusedRef = useRef<boolean>(false);
  const hasConnectedOnceRef = useRef<boolean>(socket.connected);

  useEffect(() => {
    Animated.spring(modeAnim, {
      toValue: config.filterMode === 'BLOCKLIST' ? 0 : 1,
      useNativeDriver: true,
      friction: 8,
      tension: 110,
    }).start();
  }, [config.filterMode, modeAnim]);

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

  const handleSaveDns = async () => {
    setSaving(true);
    try {
      const rawDoh = dohInput.trim();
      const normalizedDoh = rawDoh
        ? /^https?:\/\//i.test(rawDoh)
          ? rawDoh
          : `https://${rawDoh}`
        : null;
      const rawDot = dotInput
        .trim()
        .replace(/^https?:\/\//i, '')
        .split('/')[0]
        .split(':')[0]
        .trim();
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
      await fetchPolicy();

      Alert.alert(
        'PowerDNS Profile Saved ✅',
        'Saved to database and synced with SafeBrowser & Child Device in real time.',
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

  const handleAddRule = async (ruleType: 'BLOCK' | 'ALLOW') => {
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
        category: 'CUSTOM',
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
      setRules(prev => prev.filter(r => r.id !== ruleId));
    } catch {
      Alert.alert('Error', 'Could not delete rule.');
    }
  };

  const handleRespondRequest = async (
    reqId: string,
    status: 'APPROVED' | 'REJECTED',
  ) => {
    setRespondingId(reqId);
    try {
      await apiClient.post(`/device/permission-request/${reqId}/respond`, {
        status,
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
            style={[
              styles.card,
              styles.alertCard,
              { transform: [{ scale: pulseAnim }] },
            ]}
          >
            <View style={styles.alertHeaderRow}>
              <Text style={styles.alertTitle}>
                🌐 Website Access Requests
              </Text>
              <View style={styles.countBadge}>
                <Text style={styles.countBadgeText}>{pendingRequests.length}</Text>
              </View>
            </View>
            {pendingRequests.map(reqItem => (
              <View key={reqItem.id} style={styles.reqRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.reqDomain}>
                    {reqItem.packageName || reqItem.appName}
                  </Text>
                  <Text style={styles.reqReason} numberOfLines={2}>
                    {reqItem.reason || 'Child requested access to this website.'}
                  </Text>
                </View>
                <View style={styles.reqActions}>
                  <TouchableOpacity
                    style={[styles.reqBtn, styles.approveBtn]}
                    disabled={respondingId === reqItem.id}
                    onPress={() => handleRespondRequest(reqItem.id, 'APPROVED')}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.reqBtnText}>Approve</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.reqBtn, styles.rejectBtn]}
                    disabled={respondingId === reqItem.id}
                    onPress={() => handleRespondRequest(reqItem.id, 'REJECTED')}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.reqBtnText}>Reject</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </Animated.View>
        )}

        {/* ISP PowerDNS & External Browser Protection */}
        <View
          onLayout={e => {
            dnsCardYRef.current = e.nativeEvent.layout.y;
          }}
        >
        <AnimatedSectionCard index={0} style={styles.card}>
          <View style={styles.sectionHeader}>
            <View style={[styles.iconBadge, { backgroundColor: '#EFF6FF' }]}>
              <Text style={styles.iconBadgeText}>🛡️</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>
                PowerDNS & External Browser Guard
              </Text>
              <Text style={styles.sectionCaption}>
                Encrypted DNS routing & real-time browser inspection
              </Text>
            </View>
          </View>

          <View style={styles.switchRow}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={styles.rowTitle}>SafeBrowser-Only Mode</Text>
              <Text style={styles.rowSub}>
                Blocks Chrome, Firefox, Opera & all external browsers so web
                access is only allowed inside SafeBrowser.
              </Text>
            </View>
            <Switch
              value={Boolean(config.blockExternalBrowsers)}
              onValueChange={val =>
                updateConfigField({ blockExternalBrowsers: val })
              }
              trackColor={{ false: '#CBD5E1', true: '#2563EB' }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={styles.switchRow}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={styles.rowTitle}>
                Protect Chrome & External Browsers
              </Text>
              <Text style={styles.rowSub}>
                Inspects URLs in Chrome, Firefox, Edge, Phoenix & in-app
                WebViews in real time.
              </Text>
            </View>
            <Switch
              value={config.externalBrowserProtection}
              onValueChange={val =>
                updateConfigField({ externalBrowserProtection: val })
              }
              trackColor={{ false: '#CBD5E1', true: '#2563EB' }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={styles.switchRow}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={styles.rowTitle}>
                Block Incognito & Browser Secure DNS
              </Text>
              <Text style={styles.rowSub}>
                Prevents Private/Incognito tabs and disables browser DoH bypass
                settings.
              </Text>
            </View>
            <Switch
              value={config.blockIncognitoAndDoh !== false}
              onValueChange={val =>
                updateConfigField({ blockIncognitoAndDoh: val })
              }
              trackColor={{ false: '#CBD5E1', true: '#2563EB' }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={styles.switchRow}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={styles.rowTitle}>
                Block VPNs, Private DNS & Web Proxies
              </Text>
              <Text style={styles.rowSub}>
                Blocks VPN apps, Android Private DNS changes, direct IP sites,
                AMP/Cache & proxy tools.
              </Text>
            </View>
            <Switch
              value={config.blockVpnsAndProxies !== false}
              onValueChange={val =>
                updateConfigField({ blockVpnsAndProxies: val })
              }
              trackColor={{ false: '#CBD5E1', true: '#2563EB' }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={[styles.switchRow, styles.switchRowLast]}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={styles.rowTitle}>Enforce SafeSearch</Text>
              <Text style={styles.rowSub}>
                Forces strict SafeSearch on Google, Bing, DuckDuckGo & YouTube.
              </Text>
            </View>
            <Switch
              value={config.safeSearchEnabled}
              onValueChange={val =>
                updateConfigField({ safeSearchEnabled: val })
              }
              trackColor={{ false: '#CBD5E1', true: '#2563EB' }}
              thumbColor="#FFFFFF"
            />
          </View>

          <Text style={styles.inputLabel}>ISP PowerDNS DoH Endpoint</Text>
          <TextInput
            style={styles.input}
            placeholder="https://dns.your-isp.net/dns-query"
            placeholderTextColor="#94A3B8"
            value={dohInput}
            onChangeText={setDohInput}
            autoCapitalize="none"
            onFocus={() => {
              setTimeout(() => {
                scrollViewRef.current?.scrollTo({
                  y: Math.max(0, dnsCardYRef.current - 20),
                  animated: true,
                });
              }, 140);
            }}
          />

          <Text style={styles.inputLabel}>
            Android Private DNS (DoT Hostname)
          </Text>
          <TextInput
            style={styles.input}
            placeholder="dns.your-isp.net"
            placeholderTextColor="#94A3B8"
            value={dotInput}
            onChangeText={setDotInput}
            autoCapitalize="none"
            onFocus={() => {
              setTimeout(() => {
                scrollViewRef.current?.scrollTo({
                  y: Math.max(0, dnsCardYRef.current + 40),
                  animated: true,
                });
              }, 140);
            }}
          />

          <TouchableOpacity
            style={styles.saveDnsBtn}
            onPress={handleSaveDns}
            disabled={saving}
            activeOpacity={0.85}
          >
            <Text style={styles.saveDnsBtnText}>
              {saving ? 'Saving...' : 'Save PowerDNS Profile'}
            </Text>
          </TouchableOpacity>
        </AnimatedSectionCard>
        </View>

        {/* Filtering Mode with Sliding Pill Animation */}
        <AnimatedSectionCard index={1} style={styles.card}>
          <View style={styles.sectionHeader}>
            <View style={[styles.iconBadge, { backgroundColor: '#F1F5F9' }]}>
              <Text style={styles.iconBadgeText}>⚙️</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>Filtering Mode</Text>
              <Text style={styles.sectionCaption}>
                {config.filterMode === 'BLOCKLIST'
                  ? 'Blocks prohibited categories & listed domains by default'
                  : 'Blocks all sites except explicitly allowed domains'}
              </Text>
            </View>
          </View>

          <View
            style={styles.modeTrack}
            onLayout={e => setModeTrackWidth(e.nativeEvent.layout.width)}
          >
            {sliderThumbWidth > 0 && (
              <Animated.View
                style={[
                  styles.modeSliderThumb,
                  {
                    width: sliderThumbWidth,
                    transform: [
                      {
                        translateX: modeAnim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0, sliderThumbWidth],
                        }),
                      },
                    ],
                  },
                ]}
              />
            )}
            {(['BLOCKLIST', 'WHITELIST_ONLY'] as const).map(mode => {
              const active = config.filterMode === mode;
              return (
                <TouchableOpacity
                  key={mode}
                  style={styles.modeBtn}
                  onPress={() => updateConfigField({ filterMode: mode })}
                  activeOpacity={0.85}
                >
                  <Text
                    style={[
                      styles.modeBtnText,
                      active && styles.modeBtnTextActive,
                    ]}
                  >
                    {mode === 'BLOCKLIST' ? 'Block Prohibited' : 'Allowlist Only'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </AnimatedSectionCard>

        {/* Category Filters */}
        <AnimatedSectionCard index={2} style={styles.card}>
          <View style={styles.sectionHeader}>
            <View style={[styles.iconBadge, { backgroundColor: '#FEF2F2' }]}>
              <Text style={styles.iconBadgeText}>🚫</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>Prohibited Categories</Text>
              <Text style={styles.sectionCaption}>
                Instant category-level protection on child device
              </Text>
            </View>
          </View>

          {[
            { key: 'blockAdult', label: 'Adult & Explicit Content', icon: '🔞' },
            { key: 'blockGambling', label: 'Gambling & Betting', icon: '🎰' },
            { key: 'blockMalware', label: 'Malware & Unsafe APKs', icon: '🦠' },
            { key: 'blockPhishing', label: 'Phishing & Scam Sites', icon: '🎣' },
            { key: 'blockSocialMedia', label: 'Social Media Networks', icon: '📱' },
          ].map((cat, idx, arr) => {
            const enabled = Boolean((config as any)[cat.key]);
            return (
              <View
                key={cat.key}
                style={[
                  styles.switchRow,
                  idx === arr.length - 1 && styles.switchRowLast,
                ]}
              >
                <View style={styles.catLabelWrap}>
                  <Text style={styles.catEmoji}>{cat.icon}</Text>
                  <Text style={styles.rowTitle}>{cat.label}</Text>
                </View>
                <Switch
                  value={enabled}
                  onValueChange={val => updateConfigField({ [cat.key]: val })}
                  trackColor={{ false: '#CBD5E1', true: '#EF4444' }}
                  thumbColor="#FFFFFF"
                />
              </View>
            );
          })}
        </AnimatedSectionCard>

        {/* Custom Rules */}
        <AnimatedSectionCard index={3} style={styles.card}>
          <View style={styles.sectionHeader}>
            <View style={[styles.iconBadge, { backgroundColor: '#ECFDF5' }]}>
              <Text style={styles.iconBadgeText}>🌐</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>Custom Domain Rules</Text>
              <Text style={styles.sectionCaption}>
                Override category filters for specific domains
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
                scrollViewRef.current?.scrollToEnd({ animated: true });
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
              <Text style={styles.ruleActionText}>🚫 Block Domain</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.ruleActionBtn, { backgroundColor: '#059669' }]}
              onPress={() => handleAddRule('ALLOW')}
              disabled={saving}
              activeOpacity={0.85}
            >
              <Text style={styles.ruleActionText}>✅ Allow Domain</Text>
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
});