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

const DEFAULT_HOME_URL = 'https://www.google.com/?safe=active';

const SAFE_BOOKMARKS = [
  { label: 'Google Safe', url: 'https://www.google.com/?safe=active' },
  { label: 'Wikipedia', url: 'https://en.wikipedia.org' },
  { label: 'Khan Academy', url: 'https://www.khanacademy.org' },
  { label: 'NatGeo Kids', url: 'https://kids.nationalgeographic.com' },
];

export default function SafeBrowserHomeScreen({
  hardwareId,
  initialPolicy,
  onUnbound,
}: Props): React.JSX.Element {
  const webViewRef = useRef<any>(null);

  const [policy, setPolicy] = useState<SafeBrowsingPolicyData | null>(
    initialPolicy,
  );
  const [urlInput, setUrlInput] = useState<string>(DEFAULT_HOME_URL);
  const [currentUrl, setCurrentUrl] = useState<string>(DEFAULT_HOME_URL);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [pageLoading, setPageLoading] = useState(false);
  const [isInputFocused, setIsInputFocused] = useState(false);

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

    const onPolicyUpdated = (payload: any) => {
      if (payload?.hardwareId === hardwareId || !payload?.hardwareId) {
        setPolicy(prev => ({ ...(prev || {}), ...payload }));
      }
    };

    const onWebsiteApproved = (payload: any) => {
      const domain = normalizeDomain(
        payload?.packageName || payload?.appName || '',
      );
      if (domain) {
        setRequestStatusByDomain(prev => ({ ...prev, [domain]: 'APPROVED' }));
      }
      refreshPolicy();
      setBlockedState(prev => {
        if (prev && prev.domain === domain) {
          const target = prev.url;
          setCurrentUrl(target);
          setUrlInput(target);
          return null;
        }
        return prev;
      });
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
        setRequestStatusByDomain(prev => ({ ...prev, [domain]: 'REJECTED' }));
      }
      Alert.alert(
        'Access Rejected',
        `Parent rejected your request for ${domain || 'this website'}.`,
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

    const safeSearch = policy?.config?.safeSearchEnabled ?? true;
    const targetUrl = buildSafeUrlFromInput(trimmed, safeSearch);
    setUrlInput(targetUrl);

    // Layer 1 + 2: Instant Local URL & Network Filter
    const localVerdict = evaluateUrlLocally(targetUrl, policy);
    if (!localVerdict.allowed) {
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
    const dnsVerdict = await verifyWithPowerDnsBackend(hardwareId, targetUrl);
    if (!dnsVerdict.allowed) {
      setBlockedState({
        url: targetUrl,
        domain: dnsVerdict.domain,
        reason: dnsVerdict.reason || 'Blocked by PowerDNS policy.',
        category: dnsVerdict.category,
      });
      logHistory(targetUrl, dnsVerdict.domain, 'BLOCKED', dnsVerdict.category);
      return;
    }

    setBlockedState(null);
    setCurrentUrl(targetUrl);
  };

  const handleShouldStartLoad = (request: { url: string }): boolean => {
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

  const currentReqStatus = blockedState
    ? requestStatusByDomain[blockedState.domain]
    : undefined;

  const { themeMode, theme, setThemeMode } = useTheme();
  const { language, setLanguage, t } = useLanguage();
  const isSafeSearchOn = policy?.config?.safeSearchEnabled !== false;
  const isHttps = urlInput.startsWith('https://');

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
            isInputFocused && styles.omniboxFocused,
          ]}
        >
          <View style={styles.omniboxLeadingIcon}>
            {isHttps ? (
              <Lock size={14} color="#10B981" strokeWidth={2.2} />
            ) : (
              <Globe size={14} color="#64748B" strokeWidth={2} />
            )}
          </View>

          <TextInput
            style={styles.addressInput}
            value={urlInput}
            onChangeText={setUrlInput}
            onFocus={() => setIsInputFocused(true)}
            onBlur={() => setIsInputFocused(false)}
            onSubmitEditing={() => navigateToUrl(urlInput)}
            placeholder="Search or enter website..."
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            selectTextOnFocus
          />

          {isInputFocused && urlInput.length > 0 ? (
            <TouchableOpacity
              onPress={() => setUrlInput('')}
              style={styles.clearBtn}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <X size={12} color="#FFFFFF" strokeWidth={2.6} />
            </TouchableOpacity>
          ) : (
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
                <X size={16} color="#475569" strokeWidth={2.2} />
              ) : (
                <RotateCw size={15} color="#475569" strokeWidth={2.2} />
              )}
            </TouchableOpacity>
          )}
        </View>

        {/* Horizontal Scrollable Quick Bookmarks */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.bookmarksContent}
        >
          {SAFE_BOOKMARKS.map(bm => {
            const isActive = currentUrl.includes(normalizeDomain(bm.url));
            return (
              <TouchableOpacity
                key={bm.label}
                style={[
                  styles.bookmarkChip,
                  isActive && styles.bookmarkChipActive,
                ]}
                onPress={() => navigateToUrl(bm.url)}
                activeOpacity={0.7}
              >
                <Text
                  style={[
                    styles.bookmarkText,
                    isActive && styles.bookmarkTextActive,
                  ]}
                >
                  {bm.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Subtle Top Loading Line */}
        {pageLoading && <View style={styles.loadingBar} />}
      </View>

      {/* Main Content Area */}
      <View style={styles.contentArea}>
        {blockedState ? (
          <View style={styles.blockedContainer}>
            <View style={styles.blockedCard}>
              <View style={styles.blockedIconWrapper}>
                <ShieldAlert size={28} color="#DC2626" strokeWidth={2} />
              </View>

              <Text style={styles.blockedTitle}>Access Restricted</Text>
              <View style={styles.domainBadge}>
                <Text style={styles.blockedDomain} numberOfLines={1}>
                  {blockedState.domain}
                </Text>
              </View>

              <Text style={styles.blockedReason}>{blockedState.reason}</Text>

              {blockedState.category !== 'CUSTOM_BLOCK' &&
                blockedState.category !== 'WHITELIST_ONLY' ? (
                <View style={styles.statusBannerRejected}>
                  <XCircle size={16} color="#B91C1C" strokeWidth={2.2} />
                  <Text style={styles.statusBannerRejectedText}>
                    Permanently blocked by Default Safety Policy
                  </Text>
                </View>
              ) : currentReqStatus === 'PENDING' ? (
                <View style={styles.statusBannerPending}>
                  <Clock size={16} color="#B45309" strokeWidth={2.2} />
                  <Text style={styles.statusBannerPendingText}>
                    Request sent • Waiting for parent approval
                  </Text>
                </View>
              ) : currentReqStatus === 'REJECTED' ? (
                <View style={styles.statusBannerRejected}>
                  <XCircle size={16} color="#B91C1C" strokeWidth={2.2} />
                  <Text style={styles.statusBannerRejectedText}>
                    Parent declined access to this site
                  </Text>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.primaryButton}
                  onPress={handleRequestWebsiteAccess}
                  disabled={submittingRequest}
                  activeOpacity={0.85}
                >
                  {submittingRequest ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.primaryButtonText}>
                      Request Parent Permission
                    </Text>
                  )}
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={styles.secondaryButton}
                onPress={() => navigateToUrl(DEFAULT_HOME_URL)}
                activeOpacity={0.7}
              >
                <Text style={styles.secondaryButtonText}>
                  Return to Safe Search
                </Text>
              </TouchableOpacity>
            </View>
          </View>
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
            style={styles.webview}
          />
        )}
      </View>

      {/* Bottom Browser Navigation Toolbar */}
      <View style={styles.bottomToolbar}>
        <TouchableOpacity
          disabled={!canGoBack || !!blockedState}
          onPress={() => webViewRef.current?.goBack()}
          style={styles.toolbarBtn}
          activeOpacity={0.6}
        >
          <ChevronLeft
            size={22}
            color={!canGoBack || !!blockedState ? '#CBD5E1' : '#0F172A'}
            strokeWidth={2}
          />
        </TouchableOpacity>

        <TouchableOpacity
          disabled={!canGoForward || !!blockedState}
          onPress={() => webViewRef.current?.goForward()}
          style={styles.toolbarBtn}
          activeOpacity={0.6}
        >
          <ChevronRight
            size={22}
            color={!canGoForward || !!blockedState ? '#CBD5E1' : '#0F172A'}
            strokeWidth={2}
          />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => navigateToUrl(DEFAULT_HOME_URL)}
          style={styles.toolbarBtn}
          activeOpacity={0.6}
        >
          <Home size={20} color="#0F172A" strokeWidth={2} />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setHistoryVisible(true)}
          style={styles.toolbarBtn}
          activeOpacity={0.6}
        >
          <History size={20} color="#0F172A" strokeWidth={2} />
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
  blockedContainer: {
    flex: 1,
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
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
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
    borderRadius: 12,
    width: '100%',
    alignItems: 'center',
    marginBottom: 10,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '600',
  },
  secondaryButton: {
    paddingVertical: 12,
    width: '100%',
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#475569',
    fontSize: 14,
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