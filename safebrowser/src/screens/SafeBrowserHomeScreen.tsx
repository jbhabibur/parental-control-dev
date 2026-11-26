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
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, WebViewNavigation } from 'react-native-webview';
const SafeWebView = WebView as unknown as React.ComponentType<any>;
import apiClient from '../api/client';
import { socket, connectSafeBrowserSocket } from '../services/socketService';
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
}

interface LocalHistoryItem {
  id: string;
  url: string;
  domain: string;
  title: string;
  action: 'ALLOWED' | 'BLOCKED';
  time: string;
}

const SAFE_BOOKMARKS = [
  { label: 'Google Safe', url: 'https://www.google.com/?safe=active' },
  { label: 'Wikipedia', url: 'https://en.wikipedia.org' },
  { label: 'Khan Academy', url: 'https://www.khanacademy.org' },
  { label: 'NatGeo Kids', url: 'https://kids.nationalgeographic.com' },
];

export default function SafeBrowserHomeScreen({
  hardwareId,
  initialPolicy,
}: Props): React.JSX.Element {
  const webViewRef = useRef<any>(null);

  const [policy, setPolicy] = useState<SafeBrowsingPolicyData | null>(
    initialPolicy,
  );
  const [urlInput, setUrlInput] = useState<string>(
    'https://www.google.com/?safe=active',
  );
  const [currentUrl, setCurrentUrl] = useState<string>(
    'https://www.google.com/?safe=active',
  );
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [pageLoading, setPageLoading] = useState(false);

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
    } catch {}
  }, [hardwareId]);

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
        'Website Approved ✅',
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
        'Access Rejected ❌',
        `Parent rejected your request for ${domain || 'this website'}.`,
      );
    };

    socket.on('safe_browsing:policy_updated', onPolicyUpdated);
    socket.on('WEBSITE_ACCESS_APPROVED', onWebsiteApproved);
    socket.on('WEBSITE_ACCESS_REJECTED', onWebsiteRejected);

    return () => {
      socket.off('safe_browsing:policy_updated', onPolicyUpdated);
      socket.off('WEBSITE_ACCESS_APPROVED', onWebsiteApproved);
      socket.off('WEBSITE_ACCESS_REJECTED', onWebsiteRejected);
    };
  }, [hardwareId, refreshPolicy]);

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
          time: new Date().toLocaleTimeString(),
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
      } catch {}
    },
    [hardwareId],
  );

  const navigateToUrl = async (rawInput: string) => {
    const safeSearch = policy?.config?.safeSearchEnabled ?? true;
    const targetUrl = buildSafeUrlFromInput(rawInput, safeSearch);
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
          'Request Sent ✅',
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

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" />

      {/* Top Security Status Strip */}
      <View style={styles.securityBar}>
        <Text style={styles.securityText}>
          🛡️ SafeBrowser • {policy?.config?.dnsProvider || 'POWERDNS_DOH'} •{' '}
          {policy?.config?.safeSearchEnabled !== false
            ? 'SafeSearch ON'
            : 'SafeSearch OFF'}
        </Text>
      </View>

      {/* Address & Navigation Bar */}
      <View style={styles.navBar}>
        <TouchableOpacity
          disabled={!canGoBack}
          onPress={() => webViewRef.current?.goBack()}
          style={[styles.iconBtn, !canGoBack && styles.iconBtnDisabled]}
        >
          <Text style={styles.iconText}>◀</Text>
        </TouchableOpacity>
        <TouchableOpacity
          disabled={!canGoForward}
          onPress={() => webViewRef.current?.goForward()}
          style={[styles.iconBtn, !canGoForward && styles.iconBtnDisabled]}
        >
          <Text style={styles.iconText}>▶</Text>
        </TouchableOpacity>

        <TextInput
          style={styles.addressInput}
          value={urlInput}
          onChangeText={setUrlInput}
          onSubmitEditing={() => navigateToUrl(urlInput)}
          placeholder="Search or enter website URL..."
          placeholderTextColor="#94A3B8"
          autoCapitalize="none"
          keyboardType="url"
          returnKeyType="go"
          selectTextOnFocus
        />

        <TouchableOpacity
          onPress={() =>
            blockedState
              ? navigateToUrl(blockedState.url)
              : webViewRef.current?.reload()
          }
          style={styles.iconBtn}
        >
          <Text style={styles.iconText}>{pageLoading ? '✕' : '↻'}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setHistoryVisible(true)}
          style={styles.iconBtn}
        >
          <Text style={styles.iconText}>🕒</Text>
        </TouchableOpacity>
      </View>

      {/* Quick Safe Bookmarks */}
      <View style={styles.bookmarksRow}>
        {SAFE_BOOKMARKS.map(bm => (
          <TouchableOpacity
            key={bm.label}
            style={styles.bookmarkPill}
            onPress={() => navigateToUrl(bm.url)}
          >
            <Text style={styles.bookmarkText}>{bm.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Browser Engine OR Blocked Screen */}
      {blockedState ? (
        <View style={styles.blockedContainer}>
          <Text style={styles.blockedEmoji}>🚫</Text>
          <Text style={styles.blockedTitle}>Website Blocked</Text>
          <Text style={styles.blockedDomain}>{blockedState.domain}</Text>
          <Text style={styles.blockedReason}>{blockedState.reason}</Text>

          {currentReqStatus === 'PENDING' ? (
            <View style={styles.pendingBanner}>
              <Text style={styles.pendingBannerText}>
                ⏳ Request Sent — Waiting for Parent Approval
              </Text>
            </View>
          ) : currentReqStatus === 'REJECTED' ? (
            <View style={styles.rejectedBanner}>
              <Text style={styles.rejectedBannerText}>
                ❌ Parent Rejected Access to This Website
              </Text>
            </View>
          ) : (
            <TouchableOpacity
              style={styles.requestBtn}
              onPress={handleRequestWebsiteAccess}
              disabled={submittingRequest}
            >
              {submittingRequest ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.requestBtnText}>
                  ✋ Request Website Access
                </Text>
              )}
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.safeHomeBtn}
            onPress={() => navigateToUrl('https://www.google.com/?safe=active')}
          >
            <Text style={styles.safeHomeBtnText}>Back to Safe Search</Text>
          </TouchableOpacity>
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
          style={styles.webview}
        />
      )}

      {/* Local Browsing History Modal */}
      <Modal
        visible={historyVisible}
        animationType="slide"
        onRequestClose={() => setHistoryVisible(false)}
      >
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Recent Browsing History</Text>
            <TouchableOpacity onPress={() => setHistoryVisible(false)}>
              <Text style={styles.modalClose}>Close</Text>
            </TouchableOpacity>
          </View>
          <FlatList
            data={localHistory}
            keyExtractor={item => item.id}
            ListEmptyComponent={
              <Text style={styles.emptyHistory}>No pages visited yet.</Text>
            }
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.historyRow}
                onPress={() => {
                  setHistoryVisible(false);
                  navigateToUrl(item.url);
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.historyDomain}>{item.domain}</Text>
                  <Text style={styles.historyUrl} numberOfLines={1}>
                    {item.url}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.historyAction,
                    {
                      color:
                        item.action === 'BLOCKED' ? '#DC2626' : '#059669',
                    },
                  ]}
                >
                  {item.action}
                </Text>
              </TouchableOpacity>
            )}
          />
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  securityBar: {
    backgroundColor: '#EEF2FF',
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E0E7FF',
  },
  securityText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#3730A3',
    textAlign: 'center',
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 8,
    gap: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  iconBtn: {
    width: 34,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnDisabled: { opacity: 0.4 },
  iconText: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  addressInput: {
    flex: 1,
    height: 38,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    fontSize: 13.5,
    color: '#0F172A',
  },
  bookmarksRow: {
    flexDirection: 'row',
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 6,
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  bookmarkPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  bookmarkText: { fontSize: 11.5, fontWeight: '700', color: '#334155' },
  webview: { flex: 1 },
  blockedContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    backgroundColor: '#F8FAFC',
  },
  blockedEmoji: { fontSize: 56, marginBottom: 12 },
  blockedTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#DC2626',
    marginBottom: 6,
  },
  blockedDomain: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 8,
  },
  blockedReason: {
    fontSize: 13.5,
    color: '#475569',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  requestBtn: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 14,
    width: '100%',
    alignItems: 'center',
    marginBottom: 12,
  },
  requestBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  pendingBanner: {
    backgroundColor: '#FEF3C7',
    padding: 14,
    borderRadius: 12,
    width: '100%',
    marginBottom: 12,
  },
  pendingBannerText: {
    color: '#B45309',
    fontWeight: '700',
    textAlign: 'center',
  },
  rejectedBanner: {
    backgroundColor: '#FEE2E2',
    padding: 14,
    borderRadius: 12,
    width: '100%',
    marginBottom: 12,
  },
  rejectedBannerText: {
    color: '#B91C1C',
    fontWeight: '700',
    textAlign: 'center',
  },
  safeHomeBtn: {
    paddingVertical: 12,
    paddingHorizontal: 20,
  },
  safeHomeBtnText: { color: '#2563EB', fontSize: 14, fontWeight: '700' },
  modalContainer: { flex: 1, backgroundColor: '#FFFFFF' },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  modalClose: { fontSize: 15, fontWeight: '700', color: '#2563EB' },
  emptyHistory: {
    textAlign: 'center',
    color: '#94A3B8',
    marginTop: 40,
    fontSize: 14,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    gap: 10,
  },
  historyDomain: { fontSize: 14.5, fontWeight: '700', color: '#0F172A' },
  historyUrl: { fontSize: 12, color: '#64748B', marginTop: 2 },
  historyAction: { fontSize: 11.5, fontWeight: '800' },
});
