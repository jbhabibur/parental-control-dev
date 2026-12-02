import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Alert,
  StyleSheet,
  RefreshControl,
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

const normalizeMainDomain = (raw = ''): string => {
  try {
    let val = String(raw || '').trim().toLowerCase();
    if (!val) return '';
    if (!val.startsWith('http://') && !val.startsWith('https://')) {
      val = `https://${val}`;
    }
    const host = new URL(val).hostname.replace(/^www\./, '').replace(/\.$/, '');
    const parts = host.split('.').filter(Boolean);
    if (parts.length <= 2) return host;
    const lastTwo = parts.slice(-2).join('.');
    const twoPartTlds = new Set([
      'co.uk',
      'org.uk',
      'gov.uk',
      'ac.uk',
      'com.bd',
      'org.bd',
      'gov.bd',
      'edu.bd',
      'com.au',
      'co.in',
    ]);
    if (twoPartTlds.has(lastTwo) && parts.length >= 3) {
      return parts.slice(-3).join('.');
    }
    return lastTwo;
  } catch {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0]
      .split(':')[0]
      .replace(/\.$/, '');
  }
};

export default function WebsiteRestrictionsScreen({
  navigation,
  route,
}: Props): React.JSX.Element {
  const { device } = route.params;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [domainInput, setDomainInput] = useState('');

  // Loading states for top Block/Allow buttons, row buttons, remove, and PowerDNS actions
  const [submittingType, setSubmittingType] = useState<'BLOCK' | 'ALLOW' | null>(
    null,
  );
  const [rowLoadingKey, setRowLoadingKey] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [testingDns, setTestingDns] = useState(false);
  const [savingDns, setSavingDns] = useState(false);

  const [rules, setRules] = useState<WebsiteRuleItem[]>([]);
  const [config, setConfig] = useState<SafeBrowsingConfig>({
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
  });
  const [dohInput, setDohInput] = useState('');
  const [dotInput, setDotInput] = useState('');
  const [dnsTestResult, setDnsTestResult] = useState<{
    ok: boolean;
    message: string;
    latencyMs?: number;
  } | null>(null);

  const isFocusedRef = useRef(false);

  const fetchPolicyAndRules = useCallback(
    async (opts?: { isPullRefresh?: boolean; silent?: boolean }) => {
      console.log('[DEBUG][PARENT_UI][FETCH_POLICY_START]', {
        deviceId: device?.id,
        deviceName: device?.deviceName,
        baseURL: apiClient.defaults?.baseURL,
      });

      if (!device?.id) {
        console.warn('[DEBUG][PARENT_UI][MISSING_DEVICE_ID]', { device });
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (opts?.isPullRefresh) setRefreshing(true);
      try {
        const res = await apiClient.get(`/safe-browsing/${device.id}/policy`);
        console.log('[DEBUG][PARENT_UI][FETCH_POLICY_RES]', {
          status: res.status,
          success: res.data?.success,
          cfg: res.data?.data?.config,
        });

        if (res.data?.success && res.data?.data) {
          const d = res.data.data;
          if (d.config) {
            setConfig(prev => ({ ...prev, ...d.config }));
            setDohInput(d.config.dohEndpoint || '');
            setDotInput(d.config.dotHostname || '');
          }
          const nextRules: WebsiteRuleItem[] = Array.isArray(d.rules)
            ? d.rules.map((r: any) => ({
              ...r,
              domain: normalizeMainDomain(r.domain) || r.domain,
              ruleType: r.ruleType === 'ALLOW' ? 'ALLOW' : 'BLOCK',
            }))
            : [];
          setRules(nextRules);
        }
      } catch (err: any) {
        console.error('[DEBUG][PARENT_UI][FETCH_POLICY_ERR]', {
          status: err?.response?.status,
          data: err?.response?.data,
          message: err?.message,
        });
        if (!opts?.silent) {
          Alert.alert(
            'Load Failed',
            err?.response?.data?.message ||
            'Could not load Website Restrictions policy.',
          );
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [device?.id, device?.deviceName],
  );

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      connectParentSocket();
      fetchPolicyAndRules({ silent: true });
      return () => {
        isFocusedRef.current = false;
      };
    }, [fetchPolicyAndRules]),
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active' && isFocusedRef.current) {
        connectParentSocket();
        fetchPolicyAndRules({ silent: true });
      }
    });
    return () => sub.remove();
  }, [fetchPolicyAndRules]);

  useEffect(() => {
    connectParentSocket();
    const onPolicyUpdated = (payload: any) => {
      if (payload?.deviceId === device?.id) {
        fetchPolicyAndRules({ silent: true });
      }
    };
    socket.on('parent:safe_browsing_updated', onPolicyUpdated);
    return () => {
      socket.off('parent:safe_browsing_updated', onPolicyUpdated);
    };
  }, [device?.id, fetchPolicyAndRules]);

  const upsertMainDomainRule = async (
    rawDomain: string,
    ruleType: 'BLOCK' | 'ALLOW',
    targetRuleId?: string,
  ) => {
    const mainDomain = normalizeMainDomain(rawDomain);
    if (!mainDomain || !mainDomain.includes('.')) {
      Alert.alert(
        'Invalid Domain',
        'Please enter a valid main domain (e.g. youtube.com).',
      );
      return false;
    }

    const res = await apiClient.post(`/safe-browsing/${device.id}/rules`, {
      domain: mainDomain,
      ruleType,
      category: 'CUSTOM',
    });

    if (res.data?.success) {
      const savedRule: WebsiteRuleItem = res.data.data
        ? {
          ...res.data.data,
          domain: normalizeMainDomain(res.data.data.domain) || mainDomain,
          ruleType: res.data.data.ruleType === 'ALLOW' ? 'ALLOW' : 'BLOCK',
        }
        : {
          id: targetRuleId || `rule-${mainDomain}`,
          domain: mainDomain,
          ruleType,
          category: 'CUSTOM',
        };

      setRules(prev => {
        const withoutSame = prev.filter(
          r =>
            r.id !== targetRuleId &&
            (normalizeMainDomain(r.domain) || r.domain) !== mainDomain,
        );
        return [savedRule, ...withoutSame];
      });
      await fetchPolicyAndRules({ silent: true });
      return true;
    }
    return false;
  };

  const handleAddRule = async (ruleType: 'BLOCK' | 'ALLOW') => {
    const mainDomain = normalizeMainDomain(domainInput);
    if (!mainDomain || !mainDomain.includes('.')) {
      Alert.alert(
        'Enter Main Domain',
        'Please enter a main domain like youtube.com',
      );
      return;
    }
    setSubmittingType(ruleType);
    try {
      const ok = await upsertMainDomainRule(mainDomain, ruleType);
      if (ok) {
        setDomainInput('');
      }
    } catch (err: any) {
      Alert.alert(
        'Failed',
        err?.response?.data?.message || 'Could not save domain rule.',
      );
    } finally {
      setSubmittingType(null);
    }
  };

  const handleRowStateChange = async (
    rule: WebsiteRuleItem,
    nextType: 'BLOCK' | 'ALLOW',
  ) => {
    if (rule.ruleType === nextType) return;
    const key = `${rule.id}:${nextType}`;
    setRowLoadingKey(key);
    try {
      await upsertMainDomainRule(rule.domain, nextType, rule.id);
    } catch (err: any) {
      Alert.alert(
        'Update Failed',
        err?.response?.data?.message || 'Could not update rule state.',
      );
    } finally {
      setRowLoadingKey(null);
    }
  };

  const handleRemoveRule = async (ruleId: string) => {
    setRemovingId(ruleId);
    try {
      await apiClient.delete(`/safe-browsing/${device.id}/rules/${ruleId}`);
      setRules(prev => prev.filter(r => r.id !== ruleId));
      await fetchPolicyAndRules({ silent: true });
    } catch (err: any) {
      Alert.alert(
        'Remove Failed',
        err?.response?.data?.message || 'Could not remove rule.',
      );
    } finally {
      setRemovingId(null);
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

    setSavingDns(true);
    try {
      const normalizedDoh = rawDoh
        ? /^https?:\/\//i.test(rawDoh)
          ? rawDoh
          : `https://${rawDoh}`
        : null;
      const normalizedDot = rawDot || null;

      console.log('[DEBUG][PARENT_UI][SAVE_DNS_REQ]', {
        deviceId: device.id,
        dohEndpoint: normalizedDoh,
        dotHostname: normalizedDot,
      });

      const res = await apiClient.patch(`/safe-browsing/${device.id}/config`, {
        dnsProvider:
          normalizedDoh || normalizedDot ? 'POWERDNS_DOH' : 'SYSTEM_DEFAULT',
        dohEndpoint: normalizedDoh,
        dotHostname: normalizedDot,
      });

      console.log('[DEBUG][PARENT_UI][SAVE_DNS_RES]', res.data);

      const savedConfig = res.data?.data?.config || res.data?.data;
      if (savedConfig && typeof savedConfig === 'object') {
        setConfig(prev => ({ ...prev, ...savedConfig }));
        setDohInput(savedConfig.dohEndpoint || '');
        setDotInput(savedConfig.dotHostname || '');
      }
      await fetchPolicyAndRules({ silent: true });

      Alert.alert(
        normalizedDoh || normalizedDot
          ? 'PowerDNS Connected ✅'
          : 'PowerDNS Disconnected',
        normalizedDoh || normalizedDot
          ? 'Saved and synced with SafeBrowser in real time.'
          : 'Reverted to default DNS filtering.',
      );
    } catch (err: any) {
      console.error('[DEBUG][PARENT_UI][SAVE_DNS_ERR]', {
        status: err?.response?.status,
        data: err?.response?.data,
        message: err?.message,
      });
      Alert.alert(
        'Error',
        err?.response?.data?.message || 'Failed to save PowerDNS settings.',
      );
    } finally {
      setSavingDns(false);
    }
  };

  const handleDisconnectDns = () => {
    Alert.alert(
      'Disconnect PowerDNS?',
      'This will clear your ISP DoH & Private DNS settings.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: async () => {
            setSavingDns(true);
            try {
              const res = await apiClient.patch(
                `/safe-browsing/${device.id}/config`,
                {
                  dnsProvider: 'SYSTEM_DEFAULT',
                  dohEndpoint: null,
                  dotHostname: null,
                },
              );
              const savedConfig = res.data?.data?.config || res.data?.data;
              if (savedConfig && typeof savedConfig === 'object') {
                setConfig(prev => ({ ...prev, ...savedConfig }));
              }
              setDohInput('');
              setDotInput('');
              setDnsTestResult(null);
              await fetchPolicyAndRules({ silent: true });
            } catch (err: any) {
              Alert.alert(
                'Error',
                err?.response?.data?.message ||
                'Failed to disconnect PowerDNS.',
              );
            } finally {
              setSavingDns(false);
            }
          },
        },
      ],
    );
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#2563EB" />
        <Text style={styles.loadingText}>Loading Website Restrictions...</Text>
      </SafeAreaView>
    );
  }

  const anyTopSubmitting = submittingType !== null;
  const isDnsConnected = Boolean(config.dohEndpoint || config.dotHostname);

  return (
    <SafeAreaView style={styles.container}>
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
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchPolicyAndRules({ isPullRefresh: true })}
              colors={['#2563EB']}
              tintColor="#2563EB"
            />
          }
        >
          {/* 1. Main Domain Input + Block / Allow Buttons */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Website Restrictions Rules</Text>
            <Text style={styles.sectionSub}>
              Enter main domain (e.g. youtube.com) and select Block or Allow
            </Text>

            <TextInput
              style={styles.input}
              placeholder="youtube.com"
              placeholderTextColor="#94A3B8"
              value={domainInput}
              onChangeText={setDomainInput}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              editable={!anyTopSubmitting}
            />

            <View style={styles.topBtnRow}>
              <TouchableOpacity
                style={[
                  styles.topBlockBtn,
                  anyTopSubmitting && styles.btnDimmed,
                ]}
                onPress={() => handleAddRule('BLOCK')}
                disabled={anyTopSubmitting}
                activeOpacity={0.85}
              >
                {submittingType === 'BLOCK' ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.topBtnText}>Block</Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.topAllowBtn,
                  anyTopSubmitting && styles.btnDimmed,
                ]}
                onPress={() => handleAddRule('ALLOW')}
                disabled={anyTopSubmitting}
                activeOpacity={0.85}
              >
                {submittingType === 'ALLOW' ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.topBtnText}>Allow</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>

          {/* 2. Real-time Rules List with Disabled Active State */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>
              Active Domain Rules ({rules.length})
            </Text>

            {rules.length === 0 ? (
              <Text style={styles.emptyText}>No domain rules added yet.</Text>
            ) : (
              rules.map(rule => {
                const mainDomain = normalizeMainDomain(rule.domain) || rule.domain;
                const isAllowedActive = rule.ruleType === 'ALLOW';
                const isBlockedActive = rule.ruleType === 'BLOCK';

                const isAllowLoading = rowLoadingKey === `${rule.id}:ALLOW`;
                const isBlockLoading = rowLoadingKey === `${rule.id}:BLOCK`;
                const isRowBusy =
                  Boolean(rowLoadingKey) || removingId === rule.id;

                return (
                  <View key={rule.id} style={styles.ruleRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.domainText} numberOfLines={1}>
                        {mainDomain}
                      </Text>
                      <Text style={styles.statusLabel}>
                        Status: {isAllowedActive ? 'ALLOWED' : 'BLOCKED'}
                      </Text>
                    </View>

                    <View style={styles.rowActions}>
                      <TouchableOpacity
                        style={[
                          styles.stateBtn,
                          styles.allowBtn,
                          isAllowedActive && styles.stateBtnActiveDisabled,
                          !isAllowedActive && isRowBusy && styles.btnDimmed,
                        ]}
                        disabled={isAllowedActive || isRowBusy}
                        onPress={() => handleRowStateChange(rule, 'ALLOW')}
                        activeOpacity={0.8}
                      >
                        {isAllowLoading ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <Text
                            style={[
                              styles.stateBtnText,
                              isAllowedActive && styles.stateBtnTextDisabled,
                            ]}
                          >
                            Allowed
                          </Text>
                        )}
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.stateBtn,
                          styles.blockBtn,
                          isBlockedActive && styles.stateBtnActiveDisabled,
                          !isBlockedActive && isRowBusy && styles.btnDimmed,
                        ]}
                        disabled={isBlockedActive || isRowBusy}
                        onPress={() => handleRowStateChange(rule, 'BLOCK')}
                        activeOpacity={0.8}
                      >
                        {isBlockLoading ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <Text
                            style={[
                              styles.stateBtnText,
                              isBlockedActive && styles.stateBtnTextDisabled,
                            ]}
                          >
                            Blocked
                          </Text>
                        )}
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.removeBtn,
                          isRowBusy && styles.btnDimmed,
                        ]}
                        disabled={isRowBusy}
                        onPress={() => handleRemoveRule(rule.id)}
                        activeOpacity={0.8}
                      >
                        {removingId === rule.id ? (
                          <ActivityIndicator size="small" color="#334155" />
                        ) : (
                          <Text style={styles.removeBtnText}>Remove</Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })
            )}
          </View>

          {/* 3. ISP PowerDNS Connect Section (Evaluated After Parent Rules) */}
          <View style={styles.card}>
            <View style={styles.dnsHeaderRow}>
              <View style={styles.dnsIconBox}>
                <Zap size={18} color="#2563EB" strokeWidth={2.2} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>ISP PowerDNS Connect</Text>
                <Text style={styles.sectionSub}>
                  Checked after parent main domain rules
                </Text>
              </View>
              <View
                style={[
                  styles.dnsBadge,
                  {
                    backgroundColor: isDnsConnected ? '#DCFCE7' : '#F1F5F9',
                  },
                ]}
              >
                <View
                  style={[
                    styles.dnsBadgeDot,
                    {
                      backgroundColor: isDnsConnected ? '#16A34A' : '#94A3B8',
                    },
                  ]}
                />
                <Text
                  style={[
                    styles.dnsBadgeText,
                    { color: isDnsConnected ? '#15803D' : '#64748B' },
                  ]}
                >
                  {isDnsConnected ? 'CONNECTED' : 'NOT CONNECTED'}
                </Text>
              </View>
            </View>

            {isDnsConnected && (
              <View style={styles.activeDnsBox}>
                <View style={styles.activeDnsTop}>
                  <Text style={styles.activeDnsTitle}>Active PowerDNS</Text>
                  <TouchableOpacity
                    onPress={handleDisconnectDns}
                    disabled={savingDns || testingDns}
                  >
                    <Text style={styles.disconnectText}>Disconnect</Text>
                  </TouchableOpacity>
                </View>
                {!!config.dohEndpoint && (
                  <Text style={styles.activeDnsValue} numberOfLines={1}>
                    DoH: {config.dohEndpoint}
                  </Text>
                )}
                {!!config.dotHostname && (
                  <Text style={styles.activeDnsValue} numberOfLines={1}>
                    DoT: {config.dotHostname}
                  </Text>
                )}
              </View>
            )}

            <View style={styles.fieldLabelRow}>
              <Server size={13} color="#475569" />
              <Text style={styles.fieldLabel}>DoH Endpoint</Text>
            </View>
            <View style={styles.inputWrap}>
              <TextInput
                style={styles.inputFlex}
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
                editable={!savingDns && !testingDns}
              />
              {!!dohInput && (
                <TouchableOpacity
                  onPress={() => {
                    setDohInput('');
                    setDnsTestResult(null);
                  }}
                  style={styles.clearBtn}
                >
                  <X size={15} color="#64748B" />
                </TouchableOpacity>
              )}
            </View>

            <View style={styles.fieldLabelRow}>
              <Lock size={13} color="#475569" />
              <Text style={styles.fieldLabel}>Private DNS (DoT Hostname)</Text>
              {!!extractHostname(dohInput) && !dotInput.trim() && (
                <TouchableOpacity
                  onPress={() => setDotInput(extractHostname(dohInput))}
                  style={styles.useHostChip}
                >
                  <Text style={styles.useHostText}>Use DoH host</Text>
                </TouchableOpacity>
              )}
            </View>
            <View style={styles.inputWrap}>
              <TextInput
                style={styles.inputFlex}
                placeholder="dns.your-isp.net"
                placeholderTextColor="#94A3B8"
                value={dotInput}
                onChangeText={setDotInput}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!savingDns && !testingDns}
              />
              {!!dotInput && (
                <TouchableOpacity
                  onPress={() => setDotInput('')}
                  style={styles.clearBtn}
                >
                  <X size={15} color="#64748B" />
                </TouchableOpacity>
              )}
            </View>

            {dnsTestResult && (
              <View
                style={[
                  styles.dnsTestBanner,
                  dnsTestResult.ok ? styles.dnsTestOk : styles.dnsTestErr,
                ]}
              >
                {dnsTestResult.ok ? (
                  <CheckCircle2 size={16} color="#15803D" />
                ) : (
                  <AlertCircle size={16} color="#DC2626" />
                )}
                <Text
                  style={[
                    styles.dnsTestText,
                    { color: dnsTestResult.ok ? '#166534' : '#991B1B' },
                  ]}
                >
                  {dnsTestResult.message}
                </Text>
              </View>
            )}

            <View style={styles.dnsBtnRow}>
              <TouchableOpacity
                style={[
                  styles.testDnsBtn,
                  (testingDns || savingDns) && styles.btnDimmed,
                ]}
                onPress={handleTestDns}
                disabled={testingDns || savingDns}
                activeOpacity={0.85}
              >
                {testingDns ? (
                  <ActivityIndicator size="small" color="#1D4ED8" />
                ) : (
                  <Text style={styles.testDnsText}>Test DoH</Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.saveDnsBtn,
                  (savingDns || testingDns) && styles.btnDimmed,
                ]}
                onPress={handleSaveDns}
                disabled={savingDns || testingDns}
                activeOpacity={0.85}
              >
                {savingDns ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.saveDnsText}>Save &amp; Connect</Text>
                )}
              </TouchableOpacity>
            </View>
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
  loadingText: { fontSize: 13, fontWeight: '600', color: '#64748B' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 12,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  headerSub: { fontSize: 12, fontWeight: '600', color: '#64748B' },
  scrollContent: { padding: 16, gap: 14, paddingBottom: 40 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 12,
  },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  sectionSub: { fontSize: 12, color: '#64748B' },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    color: '#0F172A',
  },
  topBtnRow: { flexDirection: 'row', gap: 10 },
  topBlockBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topAllowBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  emptyText: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    paddingVertical: 14,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    gap: 8,
  },
  domainText: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  statusLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#64748B',
    marginTop: 2,
  },
  rowActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stateBtn: {
    minWidth: 68,
    height: 34,
    paddingHorizontal: 10,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  allowBtn: { backgroundColor: '#059669' },
  blockBtn: { backgroundColor: '#DC2626' },
  stateBtnActiveDisabled: {
    backgroundColor: '#E2E8F0',
    opacity: 0.65,
  },
  stateBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  stateBtnTextDisabled: { color: '#64748B' },
  removeBtn: {
    height: 34,
    paddingHorizontal: 10,
    borderRadius: 9,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeBtnText: { fontSize: 11.5, fontWeight: '700', color: '#334155' },
  dnsHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dnsIconBox: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dnsBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  dnsBadgeDot: { width: 6, height: 6, borderRadius: 3 },
  dnsBadgeText: { fontSize: 10, fontWeight: '800' },
  activeDnsBox: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  activeDnsTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  activeDnsTitle: { fontSize: 12, fontWeight: '800', color: '#166534' },
  disconnectText: { fontSize: 12, fontWeight: '700', color: '#DC2626' },
  activeDnsValue: { fontSize: 12, fontWeight: '600', color: '#15803D' },
  fieldLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  fieldLabel: { fontSize: 12.5, fontWeight: '700', color: '#334155', flex: 1 },
  useHostChip: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  useHostText: { fontSize: 11, fontWeight: '700', color: '#2563EB' },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  inputFlex: { flex: 1, paddingVertical: 10.5, fontSize: 13.5, color: '#0F172A' },
  clearBtn: { padding: 4 },
  dnsTestBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  dnsTestOk: { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' },
  dnsTestErr: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  dnsTestText: { flex: 1, fontSize: 12.5, fontWeight: '600' },
  dnsBtnRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  testDnsBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  testDnsText: { color: '#1D4ED8', fontSize: 13.5, fontWeight: '700' },
  saveDnsBtn: {
    flex: 1.5,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveDnsText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '700' },
  btnDimmed: { opacity: 0.55 },
});