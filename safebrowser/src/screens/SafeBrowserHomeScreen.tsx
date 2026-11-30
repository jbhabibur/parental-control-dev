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
  Platform,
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
} from 'lucide-react-native';

const SafeWebView = WebView as unknown as React.ComponentType<any>;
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
} from '../services/dnsFilterService';

interface Props {
  hardwareId: string;
  initialPolicy: SafeBrowsingPolicyData | null;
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

const DEFAULT_HOME_URL = 'about:blank';

/** Domains that never need PowerDNS verification (core infrastructure / search engines) */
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
  initialPolicy,
  onUnbound,
}: Props): React.JSX.Element {
  const webViewRef = useRef<any>(null);
  const urlInputRef = useRef<any>(null);

  const [policy, setPolicy] = useState<SafeBrowsingPolicyData | null>(
    initialPolicy,
  );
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
  const verifiedDomainsRef = useRef<Set<string>>(new Set(WELL_KNOWN_SAFE_DOMAINS));
  const navigatingRef = useRef<boolean>(false);
  const policyRef = useRef<SafeBrowsingPolicyData | null>(initialPolicy);
  const blockedStateRef = useRef<{
    url: string;
    domain: string;
    reason: string;
    category?: string;
  } | null>(null);

  useEffect(() => {
    policyRef.current = policy;
  }, [policy]);

  useEffect(() => {
    blockedStateRef.current = blockedState;
  }, [blockedState]);

  const refreshPolicy = useCallback(async () => {
    try {
      const res = await apiClient.get(
        `/safe-browsing/child-policy/${encodeURIComponent(hardwareId)}`,
      );
      if (res.data?.success && res.data?.data) {
        setPolicy(res.data.data);
      }
    } catch (err: any) {
      if (err?.response?.status === 404) {
        onUnbound?.();
      }
    }
  }, [hardwareId, onUnbound]);

  useEffect(() => {
    refreshPolicy();
    connectSafeBrowserSocket(hardwareId);

    const onPolicyUpdated = async (payload: any) => {
      if (payload?.hardwareId === hardwareId || !payload?.hardwareId) {
        const nextPolicy: SafeBrowsingPolicyData = {
          ...(policyRef.current || {}),
          ...payload,
        };
        policyRef.current = nextPolicy;
        setPolicy(nextPolicy);
        // Policy changed (parent may have blocked/allowed/removed domains)
        // Clear verified cache so every domain gets re-checked
        verifiedDomainsRef.current = new Set(WELL_KNOWN_SAFE_DOMAINS);

        const curBlocked = blockedStateRef.current;
        if (curBlocked) {
          const localCheck = evaluateUrlLocally(curBlocked.url, nextPolicy);
          if (localCheck.allowed) {
            const isExplicitlyAllowed = nextPolicy.allowedDomains?.some(
              d => curBlocked.domain === d || curBlocked.domain.endsWith(`.${d}`),
            );
            let canUnblock = isExplicitlyAllowed || curBlocked.category !== 'POWERDNS_RPZ';
            if (!canUnblock) {
              const dnsCheck = await verifyWithPowerDnsBackend(hardwareId, curBlocked.url);
              canUnblock = dnsCheck.allowed;
            }
            if (canUnblock) {
              verifiedDomainsRef.current.add(curBlocked.domain);
              setRequestStatusByDomain(prev => {
                const copy = { ...prev };
                delete copy[curBlocked.domain];
                return copy;
              });
              setBlockedState(null);
              setCurrentUrl(curBlocked.url);
              setUrlInput(curBlocked.url);
              setIsHomeView(false);
            }
          }
        }
      }
    };

    const onWebsiteApproved = (payload: any) => {
      const domain = normalizeDomain(
        payload?.packageName || payload?.appName || '',
      );
      if (domain) {
        setRequestStatusByDomain(prev => {
          const copy = { ...prev };
          delete copy[domain];
          return copy;
        });
        verifiedDomainsRef.current.add(domain);
      }
      refreshPolicy();
      const curBlocked = blockedStateRef.current;
      if (
        curBlocked &&
        domain &&
        (curBlocked.domain === domain || curBlocked.domain.endsWith(`.${domain}`))
      ) {
        const target = curBlocked.url;
        setBlockedState(null);
        setCurrentUrl(target);
        setUrlInput(target);
        setIsHomeView(false);
      }
      Alert.alert(
        'Website Approved',
        `Parent approved access to ${domain || 'this website'}.`,
      );
    };

    const onWebsiteRejected = (payload: any) => {
      const domain = normalizeDomain(
        payload?.packageName || payload?.appName || '',
      );
      if (domain) {
        // Reset request button back to its initial state so child can request again later
        setRequestStatusByDomain(prev => {
          const copy = { ...prev };
          delete copy[domain];
          return copy;
        });
      }
      // Refresh policy so blockedDomains & pendingDomains are up-to-date
      refreshPolicy();
      // Clear DNS cache so blocked domain gets re-checked
      verifiedDomainsRef.current = new Set(WELL_KNOWN_SAFE_DOMAINS);
      Alert.alert(
        'Access Declined',
        `Parent declined your request for ${domain || 'this website'}.`,
      );
    };

    const handleUnboundEvent = () => {
      Alert.alert(
        'Device Unbound',
        'Parent has unbound this device. SafeBrowser will return to the pairing screen.',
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
  }, [hardwareId, refreshPolicy, onUnbound]);

  const logHistory = useCallback(
    async (
      url: string,
      title: string,
      action: 'ALLOWED' | 'BLOCKED',
      category?: string,
    ) => {
      const key = `${action}:${url}`;
      if (lastLoggedUrlRef.current === key) return;
      lastLoggedUrlRef.current = key;

      const domain = normalizeDomain(url) || 'unknown';
      setLocalHistory(prev => [
        {
          id: `${Date.now()}-${Math.random()}`,
          url,
          domain,
          title: title || domain,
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
          title: title || domain,
          browserApp: 'com.safebrowser',
          action,
          category,
        });
      } catch { }
    },
    [hardwareId],
  );

  const navigateToUrl = async (rawInput: string) => {
    const trimmed = rawInput.trim();
    if (!trimmed) return;

    // Prevent concurrent navigations
    if (navigatingRef.current) return;
    navigatingRef.current = true;

    try {
      const safeSearch = policy?.config?.safeSearchEnabled ?? true;
      const targetUrl = buildSafeUrlFromInput(trimmed, safeSearch);
      setUrlInput(targetUrl);

      // Layer 1 + 2: Instant Local URL & Network Filter
      const localVerdict = evaluateUrlLocally(targetUrl, policy);
      if (!localVerdict.allowed) {
        setIsHomeView(false);
        setBlockedState({
          url: targetUrl,
          domain: localVerdict.domain,
          reason: localVerdict.reason || 'Blocked by SafeBrowser policy.',
          category: localVerdict.category,
        });
        logHistory(
          targetUrl,
          localVerdict.domain,
          'BLOCKED',
          localVerdict.category,
        );
        return;
      }

      // Layer 3: PowerDNS / DoH Backend Check
      // Skip DNS check for well-known safe domains only
      const targetDomain = normalizeDomain(targetUrl);
      let dnsAllowed = true;
      let dnsVerdict: { allowed: boolean; domain: string; reason?: string; category?: string } = {
        allowed: true,
        domain: targetDomain,
      };

      if (targetDomain && !WELL_KNOWN_SAFE_DOMAINS.has(targetDomain)) {
        dnsVerdict = await verifyWithPowerDnsBackend(hardwareId, targetUrl);
        dnsAllowed = dnsVerdict.allowed;
      }

      if (!dnsAllowed) {
        setIsHomeView(false);
        setBlockedState({
          url: targetUrl,
          domain: dnsVerdict.domain,
          reason: dnsVerdict.reason || 'Blocked by PowerDNS policy.',
          category: dnsVerdict.category,
        });
        logHistory(targetUrl, dnsVerdict.domain, 'BLOCKED', dnsVerdict.category);
        return;
      }

      // All checks passed — cache verified domain, set URL first, THEN switch out of home view
      if (targetDomain) {
        verifiedDomainsRef.current.add(targetDomain);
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
      // Silently prevent WebView from handing off to external YouTube/Play Store apps
      // without replacing the current allowed page with a blocked screen.
      return false;
    }

    const verdict = evaluateUrlLocally(reqUrl, policy);
    if (!verdict.allowed) {
      setBlockedState({
        url: reqUrl,
        domain: verdict.domain,
        reason: verdict.reason || 'Blocked by SafeBrowser policy.',
        category: verdict.category,
      });
      logHistory(reqUrl, verdict.domain, 'BLOCKED', verdict.category);
      return false;
    }

    if (
      request.isTopFrame !== false &&
      (lowerReq.startsWith('http://') || lowerReq.startsWith('https://'))
    ) {
      const targetDomain = normalizeDomain(reqUrl);

      // Always check blocked list first — block overrides allow
      const isExplicitlyBlocked = policy?.blockedDomains?.some(
        d => targetDomain === d || targetDomain.endsWith(`.${d}`),
      );
      if (isExplicitlyBlocked) {
        setBlockedState({
          url: reqUrl,
          domain: targetDomain,
          reason: `${targetDomain} is blocked by Parent Website Restrictions.`,
          category: 'CUSTOM_BLOCK',
        });
        logHistory(reqUrl, targetDomain, 'BLOCKED', 'CUSTOM_BLOCK');
        return false;
      }

      const isExplicitlyAllowed = policy?.allowedDomains?.some(
        d => targetDomain === d || targetDomain.endsWith(`.${d}`),
      );
      if (
        targetDomain &&
        !isExplicitlyAllowed &&
        !verifiedDomainsRef.current.has(targetDomain)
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
      setUrlInput(navState.url);
      logHistory(navState.url, navState.title || navState.url, 'ALLOWED');
    }
  };

  const handleRequestWebsiteAccess = async () => {
    if (!blockedState) return;
    setSubmittingRequest(true);
    try {
      const res = await apiClient.post('/device/permission-request', {
        hardwareId,
        type: 'WEBSITE_ACCESS',
        packageName: blockedState.domain,
        appName: blockedState.domain,
        reason: `Child requested access to ${blockedState.domain} (${blockedState.url})`,
      });
      if (res.data?.success) {
        setRequestStatusByDomain(prev => ({
          ...prev,
          [blockedState.domain]: 'PENDING',
        }));
        Alert.alert(
          'Request Sent',
          `Your request to visit "${blockedState.domain}" has been sent to the Parent App.`,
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

  const { themeMode, theme, setThemeMode } = useTheme();
  const { language, setLanguage, t } = useLanguage();
  const isSafeSearchOn = policy?.config?.safeSearchEnabled !== false;
  const isHttps = urlInput.startsWith('https://');

  /* ── Android hardware back button ─────────────────────── */
  useEffect(() => {
    const onBackPress = () => {
      // If history modal is open, close it
      if (historyVisible) {
        setHistoryVisible(false);
        return true;
      }
      // If blocked screen, go home
      if (blockedState) {
        goHome();
        return true;
      }
      // If WebView can go back, go back in WebView
      if (!isHomeView && canGoBack) {
        webViewRef.current?.goBack();
        return true;
      }
      // If browsing (not home), go to home view
      if (!isHomeView) {
        goHome();
        return true;
      }
      // Already at home — block exit (don't go to child app)
      return true;
    };

    const sub = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => sub.remove();
  }, [isHomeView, canGoBack, blockedState, historyVisible]);

  /* ── Pull-to-refresh handler ──────────────────────────── */
  const onPullRefresh = useCallback(async () => {
    setRefreshing(true);
    if (!isHomeView && !blockedState && webViewRef.current) {
      webViewRef.current.reload();
    } else {
      await refreshPolicy();
    }
    // Give reload a moment to start before hiding spinner
    setTimeout(() => setRefreshing(false), 800);
  }, [isHomeView, blockedState, refreshPolicy]);

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: theme.bg }]}
      edges={['top', 'bottom']}
    >
      <StatusBar barStyle={theme.statusBarStyle} />

      {/* Top Header & Omnibox */}
      <View
        style={[
          styles.headerContainer,
          { backgroundColor: theme.surface, borderBottomColor: theme.border },
        ]}
      >
        {/* Minimal Shield Pill */}
        <View style={styles.statusRow}>
          <View style={[styles.shieldBadge, { backgroundColor: theme.successSoft }]}>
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
                  {mode === 'default' ? 'Def' : mode === 'light' ? 'Light' : 'Dark'}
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

        {/* Capsule Search / URL Bar */}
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
                <RotateCw size={15} color={theme.textSecondary} strokeWidth={2.2} />
              )}
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Horizontal Scrollable Quick Bookmarks when browsing */}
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

        {/* Subtle Top Loading Line */}
        {pageLoading && (
          <View style={[styles.loadingBar, { backgroundColor: theme.primary }]} />
        )}
      </View>

      {/* Main Content Area */}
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
                {blockedState.category === 'POWERDNS_RPZ'
                  ? 'Blocked by PowerDNS'
                  : t('blockedTitle')}
              </Text>

              {blockedState.category === 'POWERDNS_RPZ' && (
                <View
                  style={{
                    backgroundColor: '#EFF6FF',
                    borderColor: '#BFDBFE',
                    borderWidth: 1,
                    borderRadius: 999,
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                    marginBottom: 8,
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: '700', color: '#1D4ED8' }}>
                    🌐 DNS-Level Block (ISP PowerDNS)
                  </Text>
                </View>
              )}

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
            {/* Friendly Hero Card */}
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
                  <ShieldCheck size={26} color={theme.primary} strokeWidth={2.2} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.homeHeroTitle, { color: theme.textPrimary }]}>
                    {t('safeBrowserTitle')}
                  </Text>
                  <Text
                    style={[styles.homeHeroSubtitle, { color: theme.textSecondary }]}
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
                      style={[styles.homeStatusPillText, { color: theme.success }]}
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
                      style={[styles.homeStatusPillText, { color: theme.primary }]}
                    >
                      ISP DNS Active
                    </Text>
                  </View>
                )}
              </View>

              {/* Prominent Home Search Input */}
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

            {/* Quick Access Grid */}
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

            {/* Recent Allowed Visits */}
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

      {/* Bottom Browser Navigation Toolbar */}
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

      {/* Clean Browsing History Modal */}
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
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },

  /* Header & Omnibox */
  headerContainer: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E2E8F0',
    paddingTop: 6,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  shieldBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  shieldText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0F172A',
    letterSpacing: -0.2,
  },
  policyMetaText: {
    fontSize: 11,
    fontWeight: '500',
    color: '#64748B',
  },
  omnibox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    marginHorizontal: 14,
    height: 42,
    borderRadius: 12,
    paddingHorizontal: 12,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  omniboxFocused: {
    backgroundColor: '#FFFFFF',
    borderColor: '#0F172A',
  },
  omniboxLeadingIcon: {
    marginRight: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addressInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
    paddingVertical: 0,
    fontWeight: '400',
  },
  clearBtn: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6,
  },
  reloadBtn: {
    paddingLeft: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Bookmarks */
  bookmarksContent: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  bookmarkChip: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  bookmarkChipActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  bookmarkText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  bookmarkTextActive: {
    color: '#FFFFFF',
  },
  loadingBar: {
    height: 2,
    backgroundColor: '#2563EB',
    width: '100%',
  },

  /* WebView & Blocked State */
  contentArea: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  webview: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  webviewLoadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  blockedContainer: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  blockedCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...Platform.select({
      ios: {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.04,
        shadowRadius: 16,
      },
      android: {
        elevation: 2,
      },
    }),
  },
  blockedIconWrapper: {
    width: 56,
    height: 56,
    borderRadius: 16,
    backgroundColor: '#FEF2F2',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  blockedTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#0F172A',
    letterSpacing: -0.3,
    marginBottom: 8,
  },
  domainBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    marginBottom: 14,
    maxWidth: '100%',
  },
  blockedDomain: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
  },
  blockedReason: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  primaryButton: {
    backgroundColor: '#0F172A',
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 14,
    width: '100%',
    alignItems: 'center',
    marginBottom: 10,
  },
  btnIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '600',
  },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    paddingHorizontal: 18,
    borderRadius: 14,
    borderWidth: 1,
    width: '100%',
    marginTop: 4,
  },
  secondaryButtonText: {
    color: '#475569',
    fontSize: 14,
    fontWeight: '600',
  },

  /* Home Landing UI */
  homeScrollContent: {
    padding: 16,
    paddingBottom: 28,
  },
  homeHeroCard: {
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    marginBottom: 20,
    gap: 14,
  },
  homeHeroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  homeHeroIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  homeHeroTitle: {
    fontSize: 19,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  homeHeroSubtitle: {
    fontSize: 12.5,
    marginTop: 2,
  },
  homeStatusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  homeStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  homeStatusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  homeSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    paddingLeft: 12,
    paddingRight: 6,
    height: 46,
    gap: 8,
  },
  homeSearchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  homeSearchGoBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  homeSearchGoText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  homeSectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 10,
    letterSpacing: -0.2,
  },
  quickGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  quickCard: {
    width: '48.2%',
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 6,
  },
  quickEmojiBox: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  quickEmoji: {
    fontSize: 18,
  },
  quickCardTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  quickCardSub: {
    fontSize: 11.5,
  },
  recentChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  recentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: '48%',
  },
  recentChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  statusBannerPending: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    padding: 13,
    borderRadius: 12,
    width: '100%',
    marginBottom: 10,
  },
  statusBannerPendingText: {
    color: '#92400E',
    fontSize: 13,
    fontWeight: '600',
  },
  statusBannerRejected: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    padding: 13,
    borderRadius: 12,
    width: '100%',
    marginBottom: 10,
  },
  statusBannerRejectedText: {
    color: '#991B1B',
    fontSize: 13,
    fontWeight: '600',
  },

  /* Bottom Navigation Toolbar */
  bottomToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    height: 48,
    backgroundColor: '#FFFFFF',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#E2E8F0',
  },
  toolbarBtn: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* History Modal */
  modalContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E2E8F0',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
    letterSpacing: -0.3,
  },
  doneBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
  },
  doneBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  historyListContent: {
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  emptyState: {
    alignItems: 'center',
    marginTop: 80,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#0F172A',
    marginBottom: 4,
  },
  emptySubtitle: {
    fontSize: 13.5,
    color: '#94A3B8',
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#F1F5F9',
    gap: 12,
  },
  historyInfo: {
    flex: 1,
  },
  historyDomain: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#0F172A',
    marginBottom: 2,
  },
  historyUrl: {
    fontSize: 12,
    color: '#94A3B8',
  },
  historyRight: {
    alignItems: 'flex-end',
    gap: 4,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusPillAllowed: {
    backgroundColor: '#ECFDF5',
  },
  statusPillBlocked: {
    backgroundColor: '#FEF2F2',
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  statusPillTextAllowed: {
    color: '#059669',
  },
  statusPillTextBlocked: {
    color: '#DC2626',
  },
  historyTime: {
    fontSize: 11,
    color: '#94A3B8',
  },
});