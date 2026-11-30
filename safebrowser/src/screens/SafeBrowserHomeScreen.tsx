import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Modal,
  FlatList,
  Alert,
  StatusBar,
  ScrollView,
  BackHandler,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, WebViewNavigation } from 'react-native-webview';
import {
  ShieldCheck,
  Lock,
  Globe,
  X,
  RotateCw,
  ChevronLeft,
  ChevronRight,
  Home,
  History,
  ShieldAlert,
  Clock,
  XCircle,
  Search,
  Send,
  Smartphone,
  Link2,
  RefreshCw,
} from 'lucide-react-native';

import apiClient from '../api/client';
import { socket, connectSafeBrowserSocket } from '../services/socketService';
import { useTheme, AppThemeMode } from '../theme/theme';
import { useLanguage } from '../i18n/LanguageContext';
import {
  SafeBrowsingPolicyData,
  buildSafeUrlFromInput,
  evaluateUrlLocally,
  verifyWithPowerDnsBackend,
  normalizeDomain,
  getMainDomain,
  isParentBlocked,
} from '../services/dnsFilterService';

const SafeWebView = WebView as unknown as React.ComponentType<any>;

interface Props {
  hardwareId: string;
  initialPolicy?: SafeBrowsingPolicyData | null;
  onUnbound?: () => void;
}

interface LocalHistoryItem {
  id: string;
  url: string;
  domain: string;
  title: string;
  action: 'ALLOWED' | 'BLOCKED';
  time: string;
}

type BindingState = 'CHECKING' | 'PAIRED' | 'UNBOUND';

const DEFAULT_HOME_URL = 'about:blank';

const WELL_KNOWN_SAFE_DOMAINS = new Set([
  'google.com',
  'www.google.com',
  'gstatic.com',
  'googleapis.com',
  'googleusercontent.com',
  'google-analytics.com',
  'googlevideo.com',
  'ggpht.com',
  'gvt1.com',
  'wikipedia.org',
  'en.wikipedia.org',
  'wikimedia.org',
  'khanacademy.org',
  'www.khanacademy.org',
  'kastatic.org',
  'kasandbox.org',
  'bbc.co.uk',
  'www.bbc.co.uk',
  'bbci.co.uk',
  'nationalgeographic.com',
  'kids.nationalgeographic.com',
  'youtubekids.com',
  'www.youtubekids.com',
  'ytimg.com',
]);

const SAFE_BOOKMARKS = [
  {
    label: 'Google Safe',
    subtitle: 'Safe web search',
    emoji: '🔍',
    accent: '#2563EB',
    url: 'https://www.google.com/?safe=active',
  },
  {
    label: 'Wikipedia',
    subtitle: 'Encyclopedia',
    emoji: '📚',
    accent: '#0F766E',
    url: 'https://en.wikipedia.org',
  },
  {
    label: 'Khan Academy',
    subtitle: 'Free learning',
    emoji: '🎓',
    accent: '#16A34A',
    url: 'https://www.khanacademy.org',
  },
  {
    label: 'NatGeo Kids',
    subtitle: 'Science & nature',
    emoji: '🌍',
    accent: '#D97706',
    url: 'https://kids.nationalgeographic.com',
  },
  {
    label: 'YouTube Kids',
    subtitle: 'Kid-safe videos',
    emoji: '▶️',
    accent: '#DC2626',
    url: 'https://www.youtubekids.com',
  },
  {
    label: 'BBC Bitesize',
    subtitle: 'Study & revision',
    emoji: '✏️',
    accent: '#7C3AED',
    url: 'https://www.bbc.co.uk/bitesize',
  },
];

export default function SafeBrowserHomeScreen({
  hardwareId,
  initialPolicy = null,
  onUnbound,
}: Props): React.JSX.Element {
  const webViewRef = useRef<any>(null);
  const urlInputRef = useRef<any>(null);

  // Device binding verification state checked directly from ChildDevice / DeviceRegistry DB
  const [bindingState, setBindingState] = useState<BindingState>('CHECKING');
  const [checkingBinding, setCheckingBinding] = useState<boolean>(false);

  const [policy, setPolicy] = useState<SafeBrowsingPolicyData | null>(
    initialPolicy,
  );
  const policyRef = useRef<SafeBrowsingPolicyData | null>(initialPolicy);
  policyRef.current = policy;

  const [isHomeView, setIsHomeView] = useState<boolean>(true);
  const [homeSearchInput, setHomeSearchInput] = useState<string>('');
  const [urlInput, setUrlInput] = useState<string>('');
  const [currentUrl, setCurrentUrl] = useState<string>(DEFAULT_HOME_URL);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [pageLoading, setPageLoading] = useState(false);
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [blockedState, setBlockedState] = useState<{
    url: string;
    domain: string;
    reason: string;
    category?: string;
  } | null>(null);

  const [requestStatusByDomain, setRequestStatusByDomain] = useState<
    Record<string, 'PENDING' | 'APPROVED' | 'REJECTED'>
  >({});
  const [submittingRequest, setSubmittingRequest] = useState(false);

  const [historyVisible, setHistoryVisible] = useState(false);
  const [localHistory, setLocalHistory] = useState<LocalHistoryItem[]>([]);

  const lastLoggedUrlRef = useRef<string>('');
  const navigatingRef = useRef<boolean>(false);

  const { themeMode, theme, setThemeMode } = useTheme();
  const { language, setLanguage, t } = useLanguage();

  // Check database to see if this hardwareId is bound as an active ChildDevice
  const verifyAndSyncDeviceBinding = useCallback(
    async (isManualRetry = false) => {
      if (!hardwareId) {
        setBindingState('UNBOUND');
        return;
      }

      if (isManualRetry) {
        setCheckingBinding(true);
      }

      try {
        const verifyRes = await apiClient.post('/device/verify-child', {
          hardwareId,
        });

        const childInfo = verifyRes.data?.child;
        const isPairedInDb =
          Boolean(verifyRes.data?.success) &&
          Boolean(verifyRes.data?.isPaired) &&
          verifyRes.data?.role === 'CHILD' &&
          Boolean(childInfo?.id) &&
          childInfo?.isActive !== false;

        if (!isPairedInDb) {
          setPolicy(null);
          setBindingState('UNBOUND');
          return;
        }

        // Load SafeBrowsingConfig & WebsiteRule policy for this ChildDevice
        try {
          const policyRes = await apiClient.get(
            `/safe-browsing/child-policy/${encodeURIComponent(hardwareId)}`,
          );
          if (policyRes.data?.success && policyRes.data?.data) {
            const serverPolicy = policyRes.data.data as SafeBrowsingPolicyData;
            setPolicy({
              ...serverPolicy,
              deviceId: serverPolicy.deviceId || childInfo.id,
              hardwareId: serverPolicy.hardwareId || hardwareId,
              deviceName:
                serverPolicy.deviceName || childInfo.deviceName || 'Child Device',
            });
          } else {
            setPolicy(prev =>
              ({
                ...(prev || {}),
                deviceId: prev?.deviceId || childInfo.id,
                hardwareId: prev?.hardwareId || hardwareId,
                deviceName: childInfo.deviceName || 'Child Device',
              }) as SafeBrowsingPolicyData,
            );
          }
        } catch (policyErr: any) {
          if (policyErr?.response?.status === 404) {
            setPolicy(null);
            setBindingState('UNBOUND');
            return;
          }
        }

        setBindingState('PAIRED');
      } catch (err: any) {
        if (err?.response?.status === 404 || err?.response?.status === 403) {
          setPolicy(null);
          setBindingState('UNBOUND');
        } else if (initialPolicy) {
          setBindingState('PAIRED');
        } else {
          setBindingState('UNBOUND');
        }
      } finally {
        setCheckingBinding(false);
      }
    },
    [hardwareId, initialPolicy],
  );

  // Refresh policy while paired
  const refreshPolicy = useCallback(async () => {
    try {
      const res = await apiClient.get(
        `/safe-browsing/child-policy/${encodeURIComponent(hardwareId)}`,
      );
      if (res.data?.success && res.data?.data) {
        const serverPolicy = res.data.data as SafeBrowsingPolicyData;
        setPolicy({
          ...serverPolicy,
          deviceId: serverPolicy.deviceId || hardwareId,
          hardwareId: serverPolicy.hardwareId || hardwareId,
        });
        setBindingState('PAIRED');
      }
    } catch (err: any) {
      if (err?.response?.status === 404) {
        setPolicy(null);
        setBindingState('UNBOUND');
        onUnbound?.();
      }
    }
  }, [hardwareId, onUnbound]);

  // Run initial DB binding verification as soon as SafeBrowser opens
  useEffect(() => {
    verifyAndSyncDeviceBinding(false);
  }, [verifyAndSyncDeviceBinding]);

  const logHistory = useCallback(
    async (
      url: string,
      title: string,
      action: 'ALLOWED' | 'BLOCKED',
    ) => {
      const key = `${action}:${url}`;
      if (lastLoggedUrlRef.current === key) return;
      lastLoggedUrlRef.current = key;

      const mainDomain = getMainDomain(url) || normalizeDomain(url) || 'unknown';
      setLocalHistory(prev => [
        {
          id: `${Date.now()}-${Math.random()}`,
          url,
          domain: mainDomain,
          title: title || mainDomain,
          action,
          time: new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
        ...prev.slice(0, 49),
      ]);

      try {
        await apiClient.post('/safe-browsing/history', {
          hardwareId,
          url,
          title: title || mainDomain,
          browserApp: 'com.safebrowser',
          action,
        });
      } catch { }
    },
    [hardwareId],
  );

  const triggerBlockedView = useCallback(
    (targetUrl: string, rawDomain: string, reason: string, category?: string) => {
      const mainDomain = getMainDomain(rawDomain) || normalizeDomain(rawDomain);
      webViewRef.current?.stopLoading();
      setIsHomeView(false);
      setBlockedState({
        url: targetUrl,
        domain: mainDomain,
        reason,
        category,
      });
      logHistory(targetUrl, mainDomain, 'BLOCKED');
    },
    [logHistory],
  );

  // Connect real-time socket listeners only after device is verified as PAIRED
  useEffect(() => {
    if (bindingState !== 'PAIRED') return;

    connectSafeBrowserSocket(hardwareId);

    const onPolicyUpdated = (payload: any) => {
      if (payload?.hardwareId === hardwareId || !payload?.hardwareId) {
        setPolicy(prev => {
          const next = {
            ...(prev || {}),
            ...payload,
            deviceId: payload?.deviceId || prev?.deviceId || hardwareId,
            hardwareId: payload?.hardwareId || prev?.hardwareId || hardwareId,
          } as SafeBrowsingPolicyData;
          policyRef.current = next;

          const activeMainDomain = getMainDomain(
            blockedState?.domain || currentUrl || '',
          );

          if (
            activeMainDomain &&
            isParentBlocked(activeMainDomain, next.blockedDomains || [])
          ) {
            webViewRef.current?.stopLoading();
            setIsHomeView(false);
            setBlockedState({
              url: blockedState?.url || currentUrl,
              domain: activeMainDomain,
              reason: `${activeMainDomain} is blocked by Parent Website Restrictions.`,
              category: 'CUSTOM_BLOCK',
            });
            return next;
          }

          if (
            blockedState &&
            !isParentBlocked(blockedState.domain, next.blockedDomains || []) &&
            (next.allowedDomains || []).some((d: string) => {
              const allowedMain = getMainDomain(d);
              return (
                blockedState.domain === allowedMain ||
                blockedState.domain.endsWith(`.${allowedMain}`)
              );
            })
          ) {
            const target = blockedState.url;
            setBlockedState(null);
            setCurrentUrl(target);
            setUrlInput(target);
          }

          return next;
        });
      }
    };

    const onWebsiteApproved = (payload: any) => {
      const mainDomain = getMainDomain(
        payload?.packageName || payload?.appName || '',
      );
      if (mainDomain) {
        setRequestStatusByDomain(prev => ({ ...prev, [mainDomain]: 'APPROVED' }));
      }
      refreshPolicy();
      setBlockedState(prev => {
        if (
          prev &&
          prev.domain === mainDomain &&
          !isParentBlocked(mainDomain, policyRef.current?.blockedDomains || [])
        ) {
          const target = prev.url;
          setCurrentUrl(target);
          setUrlInput(target);
          return null;
        }
        return prev;
      });
      Alert.alert(
        'Website Approved',
        `Parent approved access to ${mainDomain || 'this website'}.`,
      );
    };

    const onWebsiteRejected = (payload: any) => {
      const mainDomain = getMainDomain(
        payload?.packageName || payload?.appName || '',
      );
      if (mainDomain) {
        setRequestStatusByDomain(prev => ({ ...prev, [mainDomain]: 'REJECTED' }));
      }
      refreshPolicy();
      Alert.alert(
        'Access Blocked',
        `Parent blocked access to ${mainDomain || 'this website'}.`,
      );
    };

    const handleUnboundEvent = () => {
      setPolicy(null);
      setBlockedState(null);
      setIsHomeView(true);
      setBindingState('UNBOUND');
      Alert.alert(
        'Device Unbound',
        'Parent has unbound this device. Please install the Child App and bind this device again to use SafeBrowser.',
      );
      onUnbound?.();
    };

    socket.on('safe_browsing:policy_updated', onPolicyUpdated);
    socket.on('WEBSITE_ACCESS_APPROVED', onWebsiteApproved);
    socket.on('WEBSITE_ACCESS_REJECTED', onWebsiteRejected);
    socket.on('child:unbound', handleUnboundEvent);

    return () => {
      socket.off('safe_browsing:policy_updated', onPolicyUpdated);
      socket.off('WEBSITE_ACCESS_APPROVED', onWebsiteApproved);
      socket.off('WEBSITE_ACCESS_REJECTED', onWebsiteRejected);
      socket.off('child:unbound', handleUnboundEvent);
    };
  }, [
    bindingState,
    hardwareId,
    refreshPolicy,
    onUnbound,
    blockedState,
    currentUrl,
  ]);

  const navigateToUrl = async (rawInput: string) => {
    const trimmed = rawInput.trim();
    if (!trimmed || navigatingRef.current) return;
    navigatingRef.current = true;

    try {
      const activePolicy = policyRef.current;
      const safeSearch = activePolicy?.config?.safeSearchEnabled ?? true;
      const targetUrl = buildSafeUrlFromInput(trimmed, safeSearch);
      const targetDomain = normalizeDomain(targetUrl);
      const mainDomain = getMainDomain(targetDomain) || targetDomain;
      setUrlInput(targetUrl);

      if (
        targetDomain &&
        isParentBlocked(targetDomain, activePolicy?.blockedDomains || [])
      ) {
        triggerBlockedView(
          targetUrl,
          mainDomain,
          `${mainDomain} is blocked by Parent Website Restrictions.`,
          'CUSTOM_BLOCK',
        );
        return;
      }

      const localVerdict = evaluateUrlLocally(targetUrl, activePolicy);
      if (!localVerdict.allowed) {
        triggerBlockedView(
          targetUrl,
          localVerdict.domain,
          localVerdict.reason || 'Blocked by SafeBrowser policy.',
          localVerdict.category,
        );
        return;
      }

      let dnsVerdict: {
        allowed: boolean;
        domain: string;
        reason?: string;
        category?: string;
      } = {
        allowed: true,
        domain: targetDomain,
      };

      if (targetDomain && !WELL_KNOWN_SAFE_DOMAINS.has(targetDomain)) {
        dnsVerdict = await verifyWithPowerDnsBackend(hardwareId, targetUrl);
      }

      if (
        targetDomain &&
        isParentBlocked(targetDomain, policyRef.current?.blockedDomains || [])
      ) {
        triggerBlockedView(
          targetUrl,
          mainDomain,
          `${mainDomain} is blocked by Parent Website Restrictions.`,
          'CUSTOM_BLOCK',
        );
        return;
      }

      if (!dnsVerdict.allowed) {
        triggerBlockedView(
          targetUrl,
          dnsVerdict.domain,
          dnsVerdict.reason || 'Blocked by DNS policy.',
          dnsVerdict.category,
        );
        return;
      }

      setBlockedState(null);
      setCurrentUrl(targetUrl);
      setIsHomeView(false);
    } finally {
      navigatingRef.current = false;
    }
  };

  const handleShouldStartLoad = (request: {
    url: string;
    isTopFrame?: boolean;
  }): boolean => {
    const reqUrl = request.url;
    if (!reqUrl || reqUrl === 'about:blank') return true;

    const lowerReq = reqUrl.toLowerCase().trim();
    if (lowerReq.startsWith('blob:') || lowerReq.startsWith('data:')) {
      return true;
    }
    if (
      lowerReq.startsWith('intent:') ||
      lowerReq.startsWith('vnd.youtube:') ||
      lowerReq.startsWith('market:')
    ) {
      return false;
    }

    const activePolicy = policyRef.current;
    const targetDomain = normalizeDomain(reqUrl);
    const mainDomain = getMainDomain(targetDomain) || targetDomain;

    if (
      targetDomain &&
      isParentBlocked(targetDomain, activePolicy?.blockedDomains || [])
    ) {
      triggerBlockedView(
        reqUrl,
        mainDomain,
        `${mainDomain} is blocked by Parent Website Restrictions.`,
        'CUSTOM_BLOCK',
      );
      return false;
    }

    const verdict = evaluateUrlLocally(reqUrl, activePolicy);
    if (!verdict.allowed) {
      triggerBlockedView(
        reqUrl,
        verdict.domain,
        verdict.reason || 'Blocked by SafeBrowser policy.',
        verdict.category,
      );
      return false;
    }

    if (
      request.isTopFrame !== false &&
      (lowerReq.startsWith('http://') || lowerReq.startsWith('https://'))
    ) {
      const isExplicitlyAllowed = activePolicy?.allowedDomains?.some(d => {
        const allowedMain = getMainDomain(d);
        return (
          targetDomain === allowedMain ||
          targetDomain.endsWith(`.${allowedMain}`)
        );
      });
      if (
        targetDomain &&
        !isExplicitlyAllowed &&
        !WELL_KNOWN_SAFE_DOMAINS.has(targetDomain)
      ) {
        navigateToUrl(reqUrl);
        return false;
      }
    }

    return true;
  };

  const handleNavigationStateChange = (navState: WebViewNavigation) => {
    setCanGoBack(navState.canGoBack);
    setCanGoForward(navState.canGoForward);
    setPageLoading(navState.loading);
    if (navState.url && !navState.loading && !blockedState) {
      const domain = normalizeDomain(navState.url);
      const mainDomain = getMainDomain(domain) || domain;
      if (
        domain &&
        isParentBlocked(domain, policyRef.current?.blockedDomains || [])
      ) {
        triggerBlockedView(
          navState.url,
          mainDomain,
          `${mainDomain} is blocked by Parent Website Restrictions.`,
          'CUSTOM_BLOCK',
        );
        return;
      }
      setUrlInput(navState.url);
      logHistory(navState.url, navState.title || navState.url, 'ALLOWED');
    }
  };

  const handleRequestWebsiteAccess = async () => {
    if (!blockedState) return;
    const mainDomain = getMainDomain(blockedState.domain) || blockedState.domain;
    setSubmittingRequest(true);
    try {
      const res = await apiClient.post('/device/permission-request', {
        hardwareId,
        type: 'WEBSITE_ACCESS',
        packageName: mainDomain,
        appName: mainDomain,
        reason: `Child requested access to ${mainDomain} (${blockedState.url})`,
      });
      if (res.data?.success) {
        setRequestStatusByDomain(prev => ({
          ...prev,
          [mainDomain]: 'PENDING',
        }));
        Alert.alert(
          'Request Sent',
          `Your request to visit "${mainDomain}" has been sent to the Parent App.`,
        );
      }
    } catch (err: any) {
      Alert.alert(
        'Request Failed',
        err?.response?.data?.message ||
        'Could not send website access request.',
      );
    } finally {
      setSubmittingRequest(false);
    }
  };

  const goHome = () => {
    setBlockedState(null);
    setIsHomeView(true);
    setUrlInput('');
    setHomeSearchInput('');
    setPageLoading(false);
  };

  const currentReqStatus = blockedState
    ? requestStatusByDomain[blockedState.domain] ||
    (policy?.pendingDomains?.includes(blockedState.domain)
      ? 'PENDING'
      : undefined)
    : undefined;

  const isSafeSearchOn = policy?.config?.safeSearchEnabled !== false;
  const isHttps = urlInput.startsWith('https://');

  useEffect(() => {
    const onBackPress = () => {
      if (bindingState !== 'PAIRED') {
        return false;
      }
      if (historyVisible) {
        setHistoryVisible(false);
        return true;
      }
      if (blockedState) {
        goHome();
        return true;
      }
      if (!isHomeView && canGoBack) {
        webViewRef.current?.goBack();
        return true;
      }
      if (!isHomeView) {
        goHome();
        return true;
      }
      return true;
    };

    const sub = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => sub.remove();
  }, [bindingState, isHomeView, canGoBack, blockedState, historyVisible]);

  const onPullRefresh = useCallback(async () => {
    setRefreshing(true);
    if (!isHomeView && !blockedState && webViewRef.current) {
      webViewRef.current.reload();
    } else {
      await refreshPolicy();
    }
    setTimeout(() => setRefreshing(false), 800);
  }, [isHomeView, blockedState, refreshPolicy]);

  if (bindingState === 'CHECKING') {
    return (
      <SafeAreaView
        style={[
          styles.container,
          styles.centerGateContainer,
          { backgroundColor: theme.bg },
        ]}
        edges={['top', 'bottom']}
      >
        <StatusBar barStyle={theme.statusBarStyle} />
        <View
          style={[
            styles.gateIconCircle,
            { backgroundColor: theme.primarySoft },
          ]}
        >
          <ShieldCheck size={34} color={theme.primary} strokeWidth={2.2} />
        </View>
        <ActivityIndicator
          size="large"
          color={theme.primary}
          style={{ marginTop: 18 }}
        />
        <Text style={[styles.gateTitle, { color: theme.textPrimary }]}>
          Checking Device Binding...
        </Text>
        <Text style={[styles.gateSubtitle, { color: theme.textSecondary }]}>
          Verifying if this device is linked with a Parent account.
        </Text>
      </SafeAreaView>
    );
  }

  if (bindingState === 'UNBOUND') {
    return (
      <SafeAreaView
        style={[styles.container, { backgroundColor: theme.bg }]}
        edges={['top', 'bottom']}
      >
        <StatusBar barStyle={theme.statusBarStyle} />
        <ScrollView
          contentContainerStyle={styles.unboundScrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View
            style={[
              styles.unboundCard,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
              },
            ]}
          >
            <View
              style={[
                styles.gateIconCircle,
                { backgroundColor: theme.warningSoft },
              ]}
            >
              <ShieldAlert size={34} color={theme.warning} strokeWidth={2.2} />
            </View>

            <Text style={[styles.gateTitle, { color: theme.textPrimary }]}>
              Child Device Not Bound
            </Text>

            <Text
              style={[styles.gateSubtitle, { color: theme.textSecondary }]}
            >
              SafeBrowser requires this device to be registered and bound to a
              Parent account first.
            </Text>

            <View
              style={[
                styles.stepsContainer,
                {
                  backgroundColor: theme.surfaceMuted,
                  borderColor: theme.border,
                },
              ]}
            >
              <View style={styles.stepRow}>
                <View
                  style={[
                    styles.stepBadge,
                    { backgroundColor: theme.primarySoft },
                  ]}
                >
                  <Smartphone size={16} color={theme.primary} />
                </View>
                <View style={styles.stepTextWrap}>
                  <Text
                    style={[styles.stepTitle, { color: theme.textPrimary }]}
                  >
                    1. Install Child App
                  </Text>
                  <Text
                    style={[
                      styles.stepDescription,
                      { color: theme.textSecondary },
                    ]}
                  >
                    Install the Parental Control Child App on this device and
                    grant the required permissions.
                  </Text>
                </View>
              </View>

              <View style={styles.stepRow}>
                <View
                  style={[
                    styles.stepBadge,
                    { backgroundColor: theme.successSoft },
                  ]}
                >
                  <Link2 size={16} color={theme.success} />
                </View>
                <View style={styles.stepTextWrap}>
                  <Text
                    style={[styles.stepTitle, { color: theme.textPrimary }]}
                  >
                    2. Bind with Parent Account
                  </Text>
                  <Text
                    style={[
                      styles.stepDescription,
                      { color: theme.textSecondary },
                    ]}
                  >
                    Bind this Child Device to the Parent account inside the
                    Child App so SafeBrowser can auto-pair.
                  </Text>
                </View>
              </View>
            </View>

            <View
              style={[
                styles.hardwareBadge,
                {
                  backgroundColor: theme.surfaceMuted,
                  borderColor: theme.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.hardwareBadgeText,
                  { color: theme.textSecondary },
                ]}
                numberOfLines={1}
              >
                Device ID: {hardwareId || 'Unknown'}
              </Text>
            </View>

            <TouchableOpacity
              style={[
                styles.primaryButton,
                { backgroundColor: theme.primary, marginTop: 4 },
              ]}
              onPress={() => verifyAndSyncDeviceBinding(true)}
              disabled={checkingBinding}
              activeOpacity={0.85}
            >
              {checkingBinding ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <View style={styles.btnIconRow}>
                  <RefreshCw size={16} color="#FFFFFF" />
                  <Text style={styles.primaryButtonText}>
                    Check Binding Status
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: theme.bg }]}
      edges={['top', 'bottom']}
    >
      <StatusBar barStyle={theme.statusBarStyle} />

      <View
        style={[
          styles.headerContainer,
          { backgroundColor: theme.surface, borderBottomColor: theme.border },
        ]}
      >
        <View style={styles.statusRow}>
          <View
            style={[styles.shieldBadge, { backgroundColor: theme.successSoft }]}
          >
            <ShieldCheck size={14} color={theme.success} strokeWidth={2.4} />
            <Text style={[styles.shieldText, { color: theme.success }]}>
              {t('safeBrowserTitle')}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            {(['default', 'light', 'dark'] as AppThemeMode[]).map(mode => (
              <TouchableOpacity
                key={mode}
                onPress={() => setThemeMode(mode)}
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                  borderRadius: 999,
                  backgroundColor:
                    themeMode === mode ? theme.primary : theme.surfaceMuted,
                }}
              >
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: '700',
                    color: themeMode === mode ? '#FFFFFF' : theme.textPrimary,
                  }}
                >
                  {mode === 'default'
                    ? 'Def'
                    : mode === 'light'
                      ? 'Light'
                      : 'Dark'}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              onPress={() => setLanguage(language === 'en' ? 'bn' : 'en')}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 2,
                borderRadius: 999,
                backgroundColor: theme.accent,
              }}
            >
              <Text style={{ fontSize: 10, fontWeight: '700', color: '#FFFFFF' }}>
                {language === 'en' ? 'বাংলা' : 'EN'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <View
          style={[
            styles.omnibox,
            { backgroundColor: theme.surfaceMuted },
            isInputFocused && {
              backgroundColor: theme.surface,
              borderColor: theme.primary,
            },
          ]}
        >
          <View style={styles.omniboxLeadingIcon}>
            {isHttps ? (
              <Lock size={14} color={theme.success} strokeWidth={2.2} />
            ) : (
              <Globe size={14} color={theme.textSecondary} strokeWidth={2} />
            )}
          </View>

          <TextInput
            ref={urlInputRef}
            style={[styles.addressInput, { color: theme.textPrimary }]}
            value={urlInput}
            onChangeText={setUrlInput}
            onFocus={() => setIsInputFocused(true)}
            onBlur={() => setIsInputFocused(false)}
            onSubmitEditing={() => navigateToUrl(urlInput)}
            placeholder={t('searchOrEnterUrl')}
            placeholderTextColor={theme.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            selectTextOnFocus
          />

          {isInputFocused ? (
            <TouchableOpacity
              onPress={() => {
                setUrlInput('');
                urlInputRef.current?.focus();
              }}
              style={styles.clearBtn}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <X size={12} color="#FFFFFF" strokeWidth={2.6} />
            </TouchableOpacity>
          ) : !isHomeView ? (
            <TouchableOpacity
              onPress={() =>
                blockedState
                  ? navigateToUrl(blockedState.url)
                  : pageLoading
                    ? webViewRef.current?.stopLoading()
                    : webViewRef.current?.reload()
              }
              style={styles.reloadBtn}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              {pageLoading ? (
                <X size={16} color={theme.textSecondary} strokeWidth={2.2} />
              ) : (
                <RotateCw
                  size={15}
                  color={theme.textSecondary}
                  strokeWidth={2.2}
                />
              )}
            </TouchableOpacity>
          ) : null}
        </View>

        {!isHomeView && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.bookmarksContent}
          >
            {SAFE_BOOKMARKS.map(bm => {
              const isActive =
                !blockedState && currentUrl.includes(normalizeDomain(bm.url));
              return (
                <TouchableOpacity
                  key={bm.label}
                  style={[
                    styles.bookmarkChip,
                    {
                      backgroundColor: theme.surfaceMuted,
                      borderColor: theme.border,
                    },
                    isActive && {
                      backgroundColor: theme.primary,
                      borderColor: theme.primary,
                    },
                  ]}
                  onPress={() => navigateToUrl(bm.url)}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[
                      styles.bookmarkText,
                      { color: theme.textSecondary },
                      isActive && styles.bookmarkTextActive,
                    ]}
                  >
                    {bm.emoji} {bm.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}

        {pageLoading && (
          <View style={[styles.loadingBar, { backgroundColor: theme.primary }]} />
        )}
      </View>

      <View style={[styles.contentArea, { backgroundColor: theme.bg }]}>
        {blockedState ? (
          <ScrollView
            contentContainerStyle={styles.blockedContainer}
            showsVerticalScrollIndicator={false}
          >
            <View
              style={[
                styles.blockedCard,
                {
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                },
              ]}
            >
              <View
                style={[
                  styles.blockedIconWrapper,
                  { backgroundColor: theme.dangerSoft },
                ]}
              >
                <ShieldAlert size={30} color={theme.danger} strokeWidth={2} />
              </View>

              <Text style={[styles.blockedTitle, { color: theme.textPrimary }]}>
                {t('blockedTitle')}
              </Text>

              <View
                style={[
                  styles.domainBadge,
                  {
                    backgroundColor: theme.surfaceMuted,
                    borderColor: theme.border,
                  },
                ]}
              >
                <Globe size={13} color={theme.textSecondary} />
                <Text
                  style={[styles.blockedDomain, { color: theme.textPrimary }]}
                  numberOfLines={1}
                >
                  {blockedState.domain}
                </Text>
              </View>

              <Text
                style={[styles.blockedReason, { color: theme.textSecondary }]}
              >
                {blockedState.reason}
              </Text>

              {currentReqStatus === 'PENDING' ? (
                <View
                  style={[
                    styles.statusBannerPending,
                    {
                      backgroundColor: theme.warningSoft,
                      borderColor: theme.warning,
                    },
                  ]}
                >
                  <Clock size={16} color={theme.warning} strokeWidth={2.2} />
                  <Text
                    style={[
                      styles.statusBannerPendingText,
                      { color: theme.warning },
                    ]}
                  >
                    Request sent • Waiting for parent approval
                  </Text>
                </View>
              ) : currentReqStatus === 'REJECTED' ? (
                <View style={{ width: '100%', gap: 10 }}>
                  <View
                    style={[
                      styles.statusBannerRejected,
                      {
                        backgroundColor: theme.dangerSoft,
                        borderColor: theme.danger,
                      },
                    ]}
                  >
                    <XCircle size={16} color={theme.danger} strokeWidth={2.2} />
                    <Text
                      style={[
                        styles.statusBannerRejectedText,
                        { color: theme.danger },
                      ]}
                    >
                      Parent declined access to this site
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={[
                      styles.primaryButton,
                      { backgroundColor: theme.primary },
                    ]}
                    onPress={handleRequestWebsiteAccess}
                    disabled={submittingRequest}
                    activeOpacity={0.85}
                  >
                    {submittingRequest ? (
                      <ActivityIndicator color="#FFFFFF" size="small" />
                    ) : (
                      <View style={styles.btnIconRow}>
                        <Send size={15} color="#FFFFFF" />
                        <Text style={styles.primaryButtonText}>
                          {t('requestAccess')}
                        </Text>
                      </View>
                    )}
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity
                  style={[
                    styles.primaryButton,
                    { backgroundColor: theme.primary },
                  ]}
                  onPress={handleRequestWebsiteAccess}
                  disabled={submittingRequest}
                  activeOpacity={0.85}
                >
                  {submittingRequest ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <View style={styles.btnIconRow}>
                      <Send size={15} color="#FFFFFF" />
                      <Text style={styles.primaryButtonText}>
                        {t('requestAccess')}
                      </Text>
                    </View>
                  )}
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={[
                  styles.secondaryButton,
                  {
                    backgroundColor: theme.surfaceMuted,
                    borderColor: theme.border,
                  },
                ]}
                onPress={goHome}
                activeOpacity={0.75}
              >
                <Home size={15} color={theme.textPrimary} />
                <Text
                  style={[
                    styles.secondaryButtonText,
                    { color: theme.textPrimary },
                  ]}
                >
                  {t('goBackSafe')}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        ) : isHomeView ? (
          <ScrollView
            contentContainerStyle={styles.homeScrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onPullRefresh}
                colors={[theme.primary]}
                tintColor={theme.primary}
              />
            }
          >
            <View
              style={[
                styles.homeHeroCard,
                {
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                },
              ]}
            >
              <View style={styles.homeHeroTop}>
                <View
                  style={[
                    styles.homeHeroIcon,
                    { backgroundColor: theme.primarySoft },
                  ]}
                >
                  <ShieldCheck
                    size={26}
                    color={theme.primary}
                    strokeWidth={2.2}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={[styles.homeHeroTitle, { color: theme.textPrimary }]}
                  >
                    {t('safeBrowserTitle')}
                  </Text>
                  <Text
                    style={[
                      styles.homeHeroSubtitle,
                      { color: theme.textSecondary },
                    ]}
                  >
                    {policy?.deviceName
                      ? `Protected browsing for ${policy.deviceName}`
                      : 'Kid-safe browsing protected by Parent'}
                  </Text>
                </View>
              </View>

              <View style={styles.homeStatusRow}>
                {isSafeSearchOn && (
                  <View
                    style={[
                      styles.homeStatusPill,
                      { backgroundColor: theme.successSoft },
                    ]}
                  >
                    <ShieldCheck size={12} color={theme.success} />
                    <Text
                      style={[
                        styles.homeStatusPillText,
                        { color: theme.success },
                      ]}
                    >
                      {t('safeSearchActive')}
                    </Text>
                  </View>
                )}
                {!!policy?.config?.dohEndpoint && (
                  <View
                    style={[
                      styles.homeStatusPill,
                      { backgroundColor: theme.primarySoft },
                    ]}
                  >
                    <Lock size={12} color={theme.primary} />
                    <Text
                      style={[
                        styles.homeStatusPillText,
                        { color: theme.primary },
                      ]}
                    >
                      ISP DNS Active
                    </Text>
                  </View>
                )}
              </View>

              <View
                style={[
                  styles.homeSearchBox,
                  {
                    backgroundColor: theme.surfaceMuted,
                    borderColor: theme.border,
                  },
                ]}
              >
                <Search size={18} color={theme.textSecondary} />
                <TextInput
                  style={[styles.homeSearchInput, { color: theme.textPrimary }]}
                  value={homeSearchInput}
                  onChangeText={setHomeSearchInput}
                  onSubmitEditing={() => navigateToUrl(homeSearchInput)}
                  placeholder={t('searchOrEnterUrl')}
                  placeholderTextColor={theme.textSecondary}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                />
                {homeSearchInput.trim().length > 0 && (
                  <TouchableOpacity
                    onPress={() => navigateToUrl(homeSearchInput)}
                    style={[
                      styles.homeSearchGoBtn,
                      { backgroundColor: theme.primary },
                    ]}
                  >
                    <Text style={styles.homeSearchGoText}>Go</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>

            <Text style={[styles.homeSectionTitle, { color: theme.textPrimary }]}>
              Quick Access
            </Text>
            <View style={styles.quickGrid}>
              {SAFE_BOOKMARKS.map(bm => (
                <TouchableOpacity
                  key={bm.label}
                  style={[
                    styles.quickCard,
                    {
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                    },
                  ]}
                  onPress={() => navigateToUrl(bm.url)}
                  activeOpacity={0.78}
                >
                  <View
                    style={[
                      styles.quickEmojiBox,
                      { backgroundColor: `${bm.accent}18` },
                    ]}
                  >
                    <Text style={styles.quickEmoji}>{bm.emoji}</Text>
                  </View>
                  <Text
                    style={[styles.quickCardTitle, { color: theme.textPrimary }]}
                    numberOfLines={1}
                  >
                    {bm.label}
                  </Text>
                  <Text
                    style={[
                      styles.quickCardSub,
                      { color: theme.textSecondary },
                    ]}
                    numberOfLines={1}
                  >
                    {bm.subtitle}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {localHistory.filter(h => h.action === 'ALLOWED').length > 0 && (
              <View style={{ marginTop: 18 }}>
                <Text
                  style={[styles.homeSectionTitle, { color: theme.textPrimary }]}
                >
                  Recent Visits
                </Text>
                <View style={styles.recentChipsWrap}>
                  {localHistory
                    .filter(h => h.action === 'ALLOWED')
                    .slice(0, 4)
                    .map(item => (
                      <TouchableOpacity
                        key={item.id}
                        style={[
                          styles.recentChip,
                          {
                            backgroundColor: theme.surface,
                            borderColor: theme.border,
                          },
                        ]}
                        onPress={() => navigateToUrl(item.url)}
                      >
                        <Globe size={12} color={theme.primary} />
                        <Text
                          style={[
                            styles.recentChipText,
                            { color: theme.textPrimary },
                          ]}
                          numberOfLines={1}
                        >
                          {item.domain}
                        </Text>
                      </TouchableOpacity>
                    ))}
                </View>
              </View>
            )}
          </ScrollView>
        ) : (
          <SafeWebView
            ref={webViewRef}
            source={{ uri: currentUrl }}
            onShouldStartLoadWithRequest={handleShouldStartLoad}
            onNavigationStateChange={handleNavigationStateChange}
            javaScriptEnabled
            domStorageEnabled
            allowsInlineMediaPlayback
            allowsFullscreenVideo
            mediaPlaybackRequiresUserAction={false}
            mixedContentMode="compatibility"
            thirdPartyCookiesEnabled
            pullToRefreshEnabled
            startInLoadingState
            renderLoading={() => (
              <View style={styles.webviewLoadingOverlay}>
                <ActivityIndicator size="large" color={theme.primary} />
              </View>
            )}
            style={styles.webview}
          />
        )}
      </View>

      <View
        style={[
          styles.bottomToolbar,
          {
            backgroundColor: theme.surface,
            borderTopColor: theme.border,
          },
        ]}
      >
        <TouchableOpacity
          disabled={!canGoBack || !!blockedState || isHomeView}
          onPress={() => webViewRef.current?.goBack()}
          style={styles.toolbarBtn}
          activeOpacity={0.6}
        >
          <ChevronLeft
            size={22}
            color={
              !canGoBack || !!blockedState || isHomeView
                ? theme.border
                : theme.textPrimary
            }
            strokeWidth={2}
          />
        </TouchableOpacity>

        <TouchableOpacity
          disabled={!canGoForward || !!blockedState || isHomeView}
          onPress={() => webViewRef.current?.goForward()}
          style={styles.toolbarBtn}
          activeOpacity={0.6}
        >
          <ChevronRight
            size={22}
            color={
              !canGoForward || !!blockedState || isHomeView
                ? theme.border
                : theme.textPrimary
            }
            strokeWidth={2}
          />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={goHome}
          style={styles.toolbarBtn}
          activeOpacity={0.6}
        >
          <Home
            size={20}
            color={isHomeView ? theme.primary : theme.textPrimary}
            strokeWidth={2.2}
          />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setHistoryVisible(true)}
          style={styles.toolbarBtn}
          activeOpacity={0.6}
        >
          <History size={20} color={theme.textPrimary} strokeWidth={2} />
        </TouchableOpacity>
      </View>

      <Modal
        visible={historyVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setHistoryVisible(false)}
      >
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Browsing Activity</Text>
            <TouchableOpacity
              onPress={() => setHistoryVisible(false)}
              style={styles.doneBtn}
            >
              <Text style={styles.doneBtnText}>Done</Text>
            </TouchableOpacity>
          </View>

          <FlatList
            data={localHistory}
            keyExtractor={item => item.id}
            contentContainerStyle={styles.historyListContent}
            ListEmptyComponent={
              <View style={styles.emptyState}>
                <History
                  size={36}
                  color="#CBD5E1"
                  strokeWidth={1.6}
                  style={{ marginBottom: 12 }}
                />
                <Text style={styles.emptyTitle}>No Recent Activity</Text>
                <Text style={styles.emptySubtitle}>
                  Websites you visit will appear here.
                </Text>
              </View>
            }
            renderItem={({ item }) => {
              const isBlocked = item.action === 'BLOCKED';
              return (
                <TouchableOpacity
                  style={styles.historyRow}
                  onPress={() => {
                    setHistoryVisible(false);
                    navigateToUrl(item.url);
                  }}
                  activeOpacity={0.7}
                >
                  <View style={styles.historyInfo}>
                    <Text style={styles.historyDomain} numberOfLines={1}>
                      {item.domain}
                    </Text>
                    <Text style={styles.historyUrl} numberOfLines={1}>
                      {item.url}
                    </Text>
                  </View>

                  <View style={styles.historyRight}>
                    <View
                      style={[
                        styles.statusPill,
                        isBlocked
                          ? styles.statusPillBlocked
                          : styles.statusPillAllowed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusPillText,
                          isBlocked
                            ? styles.statusPillTextBlocked
                            : styles.statusPillTextAllowed,
                        ]}
                      >
                        {isBlocked ? 'Blocked' : 'Allowed'}
                      </Text>
                    </View>
                    <Text style={styles.historyTime}>{item.time}</Text>
                  </View>
                </TouchableOpacity>
              );
            }}
          />
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centerGateContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  unboundScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  unboundCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 12,
  },
  gateIconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gateTitle: {
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: 4,
  },
  gateSubtitle: {
    fontSize: 13.5,
    textAlign: 'center',
    lineHeight: 20,
  },
  stepsContainer: {
    width: '100%',
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 14,
    marginTop: 4,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  stepBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  stepTextWrap: {
    flex: 1,
    gap: 3,
  },
  stepTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  stepDescription: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  hardwareBadge: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: '100%',
  },
  hardwareBadgeText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  headerContainer: {
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shieldBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  shieldText: { fontSize: 12, fontWeight: '700' },
  omnibox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'transparent',
    paddingHorizontal: 10,
    minHeight: 42,
  },
  omniboxLeadingIcon: { marginRight: 8 },
  addressInput: { flex: 1, fontSize: 13.5, paddingVertical: 8 },
  clearBtn: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reloadBtn: { padding: 4 },
  bookmarksContent: { gap: 8, paddingTop: 2 },
  bookmarkChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  bookmarkText: { fontSize: 12, fontWeight: '600' },
  bookmarkTextActive: { color: '#FFFFFF' },
  loadingBar: { height: 2.5, borderRadius: 2, marginTop: 2 },
  contentArea: { flex: 1 },
  blockedContainer: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  blockedCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 22,
    alignItems: 'center',
    gap: 12,
  },
  blockedIconWrapper: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
  },
  blockedTitle: { fontSize: 19, fontWeight: '800', textAlign: 'center' },
  domainBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: '100%',
  },
  blockedDomain: { fontSize: 13, fontWeight: '700' },
  blockedReason: { fontSize: 13.5, textAlign: 'center', lineHeight: 20 },
  statusBannerPending: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  statusBannerPendingText: { flex: 1, fontSize: 12.5, fontWeight: '700' },
  statusBannerRejected: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  statusBannerRejectedText: { flex: 1, fontSize: 12.5, fontWeight: '700' },
  primaryButton: {
    width: '100%',
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnIconRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  primaryButtonText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  secondaryButton: {
    width: '100%',
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: { fontWeight: '700', fontSize: 13.5 },
  homeScrollContent: { padding: 16, paddingBottom: 32 },
  homeHeroCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 12,
    marginBottom: 18,
  },
  homeHeroTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  homeHeroIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  homeHeroTitle: { fontSize: 17, fontWeight: '800' },
  homeHeroSubtitle: { fontSize: 12.5, marginTop: 2 },
  homeStatusRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  homeStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  homeStatusPillText: { fontSize: 11.5, fontWeight: '700' },
  homeSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    gap: 8,
  },
  homeSearchInput: { flex: 1, paddingVertical: 10, fontSize: 13.5 },
  homeSearchGoBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
  },
  homeSearchGoText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12.5 },
  homeSectionTitle: { fontSize: 15, fontWeight: '800', marginBottom: 10 },
  quickGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 12,
  },
  quickCard: {
    width: '48.5%',
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 6,
  },
  quickEmojiBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickEmoji: { fontSize: 20 },
  quickCardTitle: { fontSize: 14, fontWeight: '700' },
  quickCardSub: { fontSize: 12 },
  recentChipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  recentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  recentChipText: { fontSize: 12, fontWeight: '600' },
  webview: { flex: 1 },
  webviewLoadingOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 10,
    borderTopWidth: 1,
  },
  toolbarBtn: { padding: 6 },
  modalContainer: { flex: 1, backgroundColor: '#F8FAFC' },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  modalTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  doneBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  doneBtnText: { fontSize: 14, fontWeight: '700', color: '#2563EB' },
  historyListContent: { padding: 14, gap: 10 },
  emptyState: { alignItems: 'center', marginTop: 60, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: '#334155' },
  emptySubtitle: { fontSize: 13, color: '#64748B', marginTop: 4 },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 10,
  },
  historyInfo: { flex: 1, gap: 2 },
  historyDomain: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  historyUrl: { fontSize: 12, color: '#64748B' },
  historyRight: { alignItems: 'flex-end', gap: 4 },
  statusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  statusPillBlocked: { backgroundColor: '#FEE2E2' },
  statusPillAllowed: { backgroundColor: '#D1FAE5' },
  statusPillText: { fontSize: 11, fontWeight: '800' },
  statusPillTextBlocked: { color: '#B91C1C' },
  statusPillTextAllowed: { color: '#047857' },
  historyTime: { fontSize: 11, color: '#94A3B8' },
});