import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
} from 'react';
import {
  View,
  Text,
  FlatList,
  ActivityIndicator,
  RefreshControl,
  NativeModules,
  StyleSheet,
  AppState,
  AppStateStatus,
  TouchableOpacity,
  Modal,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import { socket } from '../services/socketService';
import apiClient from '../api/client';

// ==========================================
// 1. TYPES & NATIVE MODULES
// ==========================================

const { InstalledAppsModule, UsageTrackerModule } = NativeModules;

export interface InstalledAppItem {
  packageName: string;
  appName: string;
  isSystemApp: boolean;
}

type PermissionRequestType = 'APP_ACCESS' | 'APP_INSTALL' | 'APP_UNINSTALL';
type AppFilterTab = 'ALL' | 'BLOCKED' | 'ALWAYS_ALLOWED';

interface ActiveRequestTarget {
  type: PermissionRequestType;
  packageName?: string;
  appName: string;
}

interface ChildPolicyPayload {
  type?: string;
  isLocked?: boolean;
  allowAppInstall?: boolean;
  allowUninstall?: boolean;
  blockedPackages?: string[];
  allowedPackages?: string[];
  alwaysAllowedPackages?: string[];
  appLimitRules?: any[];
}

type Props = NativeStackScreenProps<RootStackParamList, 'ChildHome'>;

// Emergency, dialer, and core system packages that remain accessible
const ESSENTIAL_DIALER_AND_EMERGENCY_PACKAGES = [
  'com.childapp',
  'com.android.phone',
  'com.android.dialer',
  'com.google.android.dialer',
  'com.samsung.android.dialer',
  'com.miui.incallui',
  'com.android.incallui',
  'com.android.server.telecom',
  'com.android.emergency',
  'com.google.android.apps.safetyhub',
  'com.android.contacts',
  'com.google.android.contacts',
];

// ==========================================
// 2. FETCH INSTALLED APPS FROM ANDROID
// ==========================================

const fetchInstalledApps = async (): Promise<InstalledAppItem[]> => {
  if (!InstalledAppsModule) {
    throw new Error(
      'InstalledAppsModule not found. Check MainApplication.kt registration.',
    );
  }

  const rawApps: InstalledAppItem[] =
    await InstalledAppsModule.getInstalledApps();

  return [...rawApps].sort((a, b) => a.appName.localeCompare(b.appName));
};

// ==========================================
// 3. CHILD HOME SCREEN
// ==========================================

const ChildHomeScreen: React.FC<Props> = ({ route }) => {
  const { child } = route.params;

  const [apps, setApps] = useState<InstalledAppItem[]>([]);
  const [activeFilter, setActiveFilter] = useState<AppFilterTab>('ALL');

  // Live policies synced from Parent via DB + Socket
  const [blockedPackages, setBlockedPackages] = useState<string[]>(
    Array.isArray((child as any)?.blockedPackages)
      ? (child as any).blockedPackages
      : [],
  );
  const [alwaysAllowedPackages, setAlwaysAllowedPackages] = useState<string[]>(
    Array.isArray((child as any)?.alwaysAllowedPackages)
      ? (child as any).alwaysAllowedPackages
      : Array.isArray((child as any)?.allowedPackages)
      ? (child as any).allowedPackages
      : [],
  );
  const [isDeviceLocked, setIsDeviceLocked] = useState<boolean>(
    Boolean(child?.isLocked),
  );
  const [allowAppInstall, setAllowAppInstall] = useState<boolean>(
    Boolean(child?.allowAppInstall),
  );
  const [allowUninstall, setAllowUninstall] = useState<boolean>(
    Boolean(child?.allowUninstall),
  );
  const [isSocketConnected, setIsSocketConnected] = useState<boolean>(
    socket.connected,
  );

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [requestTarget, setRequestTarget] =
    useState<ActiveRequestTarget | null>(null);
  const [requestReason, setRequestReason] = useState('');
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false);

  const isFetching = useRef(false);
  const isMounted = useRef(true);

  useEffect(() => {
    if (
      UsageTrackerModule?.setBackendConfig &&
      apiClient.defaults.baseURL &&
      child?.hardwareId
    ) {
      UsageTrackerModule.setBackendConfig(
        apiClient.defaults.baseURL,
        child.hardwareId,
        child.id || '',
      );
    }
  }, [child?.hardwareId, child?.id]);

  // AlwaysAllowed + emergency/dialer packages remain permitted
  const effectiveAlwaysAllowedPackages = useMemo(() => {
    return Array.from(
      new Set([
        ...ESSENTIAL_DIALER_AND_EMERGENCY_PACKAGES,
        ...alwaysAllowedPackages,
      ]),
    );
  }, [alwaysAllowedPackages]);

  // Push live Parent rules to native layer
  useEffect(() => {
    if (!UsageTrackerModule) return;

    UsageTrackerModule.updateAlwaysAllowedPackages?.(
      effectiveAlwaysAllowedPackages,
    );
    UsageTrackerModule.updateBlockedPackages?.(blockedPackages);
    UsageTrackerModule.setDeviceLocked?.(isDeviceLocked);
    UsageTrackerModule.setAllowAppInstall?.(allowAppInstall);
    UsageTrackerModule.setAllowUninstall?.(allowUninstall);
  }, [
    effectiveAlwaysAllowedPackages,
    blockedPackages,
    isDeviceLocked,
    allowAppInstall,
    allowUninstall,
  ]);

  const applyServerPolicies = useCallback(
    (policy: ChildPolicyPayload) => {
      if (!policy || !isMounted.current) return;

      const incomingAlwaysAllowed = Array.isArray(policy.alwaysAllowedPackages)
        ? policy.alwaysAllowedPackages
        : Array.isArray(policy.allowedPackages)
        ? policy.allowedPackages
        : null;

      if (incomingAlwaysAllowed) {
        setAlwaysAllowedPackages(incomingAlwaysAllowed);
      }

      if (Array.isArray(policy.blockedPackages)) {
        const alwaysSet = new Set(
          incomingAlwaysAllowed || alwaysAllowedPackages,
        );
        setBlockedPackages(
          policy.blockedPackages.filter(pkg => !alwaysSet.has(pkg)),
        );
      }

      if (typeof policy.isLocked === 'boolean') {
        setIsDeviceLocked(policy.isLocked);
      }
      if (typeof policy.allowAppInstall === 'boolean') {
        setAllowAppInstall(policy.allowAppInstall);
      }
      if (typeof policy.allowUninstall === 'boolean') {
        setAllowUninstall(policy.allowUninstall);
      }
    },
    [alwaysAllowedPackages],
  );

  const fetchRealPoliciesFromDB = useCallback(async () => {
    const hardwareId = child?.hardwareId;
    if (!hardwareId) return;

    try {
      const res = await apiClient.get(
        `/app-management/child-policy/${encodeURIComponent(hardwareId)}`,
      );
      if (res.data?.success && res.data?.data) {
        applyServerPolicies(res.data.data);
      }
    } catch (err) {
      console.log('[CHILD REST] Policy fetch skipped:', err);
    }
  }, [child?.hardwareId, applyServerPolicies]);

  useEffect(() => {
    const hardwareId = child?.hardwareId;
    if (!hardwareId) return;

    fetchRealPoliciesFromDB();

    if (!socket.connected) {
      socket.auth = { role: 'CHILD', hardwareId };
      socket.connect();
    } else {
      socket.emit('child:request_policies');
    }

    const handleConnect = () => {
      if (!isMounted.current) return;
      setIsSocketConnected(true);
      socket.emit('child:request_policies');
    };

    const handleDisconnect = () => {
      if (!isMounted.current) return;
      setIsSocketConnected(false);
    };

    const handleRulesUpdated = (payload: ChildPolicyPayload) => {
      applyServerPolicies(payload);
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('child:rules_updated', handleRulesUpdated);
    socket.on('child:permission_response', handleRulesUpdated);

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('child:rules_updated', handleRulesUpdated);
      socket.off('child:permission_response', handleRulesUpdated);
    };
  }, [child?.hardwareId, fetchRealPoliciesFromDB, applyServerPolicies]);

  const loadAndSyncApps = useCallback(
    async (pullRefresh = false) => {
      if (isFetching.current) return;
      isFetching.current = true;

      if (pullRefresh) {
        setRefreshing(true);
      } else if (apps.length === 0 && !lastUpdated) {
        setLoading(true);
      }

      try {
        const sortedApps = await fetchInstalledApps();
        if (!isMounted.current) return;

        setApps(sortedApps);
        setError(null);
        setLastUpdated(new Date());

        await fetchRealPoliciesFromDB();

        if (socket.connected) {
          socket.emit('child:sync_apps', { installedApps: sortedApps });
          socket.emit('child:request_policies');
        }
      } catch (err) {
        console.error('[CHILD HOME] Installed apps error:', err);
        if (isMounted.current) {
          setError(
            err instanceof Error
              ? err.message
              : 'Unable to load installed apps.',
          );
        }
      } finally {
        isFetching.current = false;
        if (isMounted.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [apps.length, lastUpdated, fetchRealPoliciesFromDB],
  );

  useEffect(() => {
    isMounted.current = true;
    loadAndSyncApps();

    const appStateSubscription = AppState.addEventListener(
      'change',
      (nextState: AppStateStatus) => {
        if (nextState === 'active') {
          loadAndSyncApps();
        }
      },
    );

    return () => {
      isMounted.current = false;
      appStateSubscription.remove();
    };
  }, [loadAndSyncApps]);

  const userVisibleApps = useMemo(
    () => apps.filter(app => !app.isSystemApp),
    [apps],
  );

  const isExemptApp = useCallback((packageName: string): boolean => {
    return ESSENTIAL_DIALER_AND_EMERGENCY_PACKAGES.includes(packageName);
  }, []);

  const isAppAlwaysAllowed = useCallback(
    (packageName: string): boolean => {
      return (
        isExemptApp(packageName) || alwaysAllowedPackages.includes(packageName)
      );
    },
    [isExemptApp, alwaysAllowedPackages],
  );

  // Default policy: non-exempt apps are blocked unless explicitly allowed by Parent
  const isAppAllowed = useCallback(
    (packageName: string): boolean => {
      if (isAppAlwaysAllowed(packageName)) {
        return true;
      }
      if (isDeviceLocked) {
        return false;
      }
      if (blockedPackages.length > 0) {
        return !blockedPackages.includes(packageName);
      }
      return false;
    },
    [isAppAlwaysAllowed, isDeviceLocked, blockedPackages],
  );

  const blockedAppsObjects = useMemo(() => {
    return userVisibleApps.filter(app => !isAppAllowed(app.packageName));
  }, [userVisibleApps, isAppAllowed]);

  const alwaysAllowedAppsObjects = useMemo(() => {
    return alwaysAllowedPackages.map(pkg => {
      const found = apps.find(a => a.packageName === pkg);
      return (
        found || {
          packageName: pkg,
          appName: pkg.split('.').pop() || pkg,
          isSystemApp: false,
        }
      );
    });
  }, [apps, alwaysAllowedPackages]);

  const filteredListApps = useMemo(() => {
    if (activeFilter === 'BLOCKED') return blockedAppsObjects;
    if (activeFilter === 'ALWAYS_ALLOWED') return alwaysAllowedAppsObjects;
    return userVisibleApps;
  }, [
    activeFilter,
    userVisibleApps,
    blockedAppsObjects,
    alwaysAllowedAppsObjects,
  ]);

  const handleSendRequest = async () => {
    if (!requestTarget) return;

    setIsSubmittingRequest(true);
    try {
      await apiClient.post('/device/permission-request', {
        hardwareId: child?.hardwareId,
        childDeviceId: child?.id,
        sessionToken: child?.sessionToken || null,
        type: requestTarget.type,
        packageName: requestTarget.packageName || null,
        appName: requestTarget.appName,
        reason: requestReason.trim() || null,
      });

      const targetName = requestTarget.appName;
      setRequestTarget(null);
      setRequestReason('');
      Alert.alert(
        'Request Sent ✅',
        `Your request for "${targetName}" has been sent to your Parent.`,
      );
    } catch (err) {
      console.error('Failed to send permission request:', err);
      Alert.alert(
        'Request Failed',
        'Could not send request right now. Please try again.',
      );
    } finally {
      setIsSubmittingRequest(false);
    }
  };

  const handleAppItemPress = (item: InstalledAppItem, allowed: boolean) => {
    if (allowed) return;
    setRequestReason('');
    setRequestTarget({
      type: 'APP_ACCESS',
      packageName: item.packageName,
      appName: item.appName,
    });
  };

  const handleRequestInstallPress = () => {
    setRequestReason('');
    setRequestTarget({
      type: 'APP_INSTALL',
      appName: 'App Install (Play Store & APK)',
    });
  };

  const handleRequestUninstallPress = () => {
    setRequestReason('');
    setRequestTarget({
      type: 'APP_UNINSTALL',
      appName: 'Uninstall Access',
    });
  };

  const allowedCount = userVisibleApps.filter(item =>
    isAppAllowed(item.packageName),
  ).length;

  const renderListHeader = () => (
    <View>
      <View style={styles.card}>
        <Text style={styles.cardIcon}>🛡️</Text>

        <Text style={styles.cardTitle}>
          {isDeviceLocked
            ? 'Device Locked by Parent'
            : 'Parental Protection Active'}
        </Text>

        <Text style={styles.cardSubtitle}>
          {isDeviceLocked
            ? 'Only Always-Allowed apps and Phone Dialer are accessible right now.'
            : `${blockedAppsObjects.length} Blocked • ${alwaysAllowedAppsObjects.length} Always Allowed`}
        </Text>

        <View style={styles.infoBox}>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Device Name</Text>
            <Text style={styles.infoValue}>
              {child?.deviceName || 'Child Device'}
            </Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Model</Text>
            <Text style={styles.infoValue}>
              {child?.deviceModel || 'Android Device'}
            </Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Sync Status</Text>
            <Text style={styles.infoValue}>
              {isSocketConnected ? 'Real-Time Live' : 'Offline Cached'}
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.rulesOverviewCard}>
        <Text style={styles.rulesOverviewHeading}>Parent App Controls</Text>

        <View style={styles.ruleSubBoxBlocked}>
          <View style={styles.ruleSubHeader}>
            <Text style={styles.ruleSubTitleBlocked}>
              🚫 Blocked Apps ({blockedAppsObjects.length})
            </Text>
            <Text style={styles.ruleSubHint}>Tap app to ask access</Text>
          </View>

          {blockedAppsObjects.length === 0 ? (
            <Text style={styles.ruleEmptyText}>
              No blocked apps in this view.
            </Text>
          ) : (
            <View style={styles.chipWrap}>
              {blockedAppsObjects.map(app => (
                <TouchableOpacity
                  key={app.packageName}
                  style={styles.blockedChip}
                  activeOpacity={0.75}
                  onPress={() => handleAppItemPress(app, false)}
                >
                  <Text style={styles.blockedChipText} numberOfLines={1}>
                    🔒 {app.appName}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>

        <View style={styles.ruleSubBoxAllowed}>
          <View style={styles.ruleSubHeader}>
            <Text style={styles.ruleSubTitleAllowed}>
              ∞ Always Allowed Apps ({alwaysAllowedAppsObjects.length})
            </Text>
            <Text style={styles.ruleSubHintAllowed}>Always accessible</Text>
          </View>

          {alwaysAllowedAppsObjects.length === 0 ? (
            <Text style={styles.ruleEmptyText}>
              No always-allowed apps set by Parent.
            </Text>
          ) : (
            <View style={styles.chipWrap}>
              {alwaysAllowedAppsObjects.map(app => (
                <View key={app.packageName} style={styles.allowedChip}>
                  <Text style={styles.allowedChipText} numberOfLines={1}>
                    ✓ {app.appName}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>
      </View>

      <View style={styles.actionButtonsRow}>
        <TouchableOpacity
          style={styles.actionBtn}
          activeOpacity={0.8}
          onPress={handleRequestInstallPress}
        >
          <Text style={styles.actionBtnIcon}>📥</Text>
          <Text style={styles.actionBtnText}>Request App Install</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.actionBtn, styles.actionBtnSecondary]}
          activeOpacity={0.8}
          onPress={handleRequestUninstallPress}
        >
          <Text style={styles.actionBtnIcon}>🗑️</Text>
          <Text style={styles.actionBtnText}>Request Uninstall Access</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.summaryCard}>
        <View>
          <Text style={styles.summaryLabel}>User Installed Apps</Text>
          <Text style={styles.summaryNumber}>{userVisibleApps.length}</Text>
          <Text style={styles.summaryBreakdown}>
            {allowedCount} allowed •{' '}
            {Math.max(0, userVisibleApps.length - allowedCount)} blocked
          </Text>
        </View>

        <View style={styles.summaryIcon}>
          <Text style={{ fontSize: 26 }}>📱</Text>
        </View>
      </View>

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Applications</Text>

        <View
          style={[
            styles.syncBadge,
            isSocketConnected ? styles.liveBadge : styles.localBadge,
          ]}
        >
          <View
            style={[
              styles.syncDot,
              isSocketConnected ? styles.liveDot : styles.localDot,
            ]}
          />
          <Text
            style={[
              styles.syncText,
              isSocketConnected ? styles.liveText : styles.localText,
            ]}
          >
            {isSocketConnected ? 'Live Sync' : 'Reconnecting'}
          </Text>
        </View>
      </View>

      <Text style={styles.updateText}>
        {lastUpdated
          ? `Last synced: ${lastUpdated.toLocaleTimeString()}`
          : 'Checking device apps...'}
      </Text>

      <View style={styles.filterTabsRow}>
        <TouchableOpacity
          style={[
            styles.filterPill,
            activeFilter === 'ALL' && styles.filterPillActive,
          ]}
          onPress={() => setActiveFilter('ALL')}
        >
          <Text
            style={[
              styles.filterPillText,
              activeFilter === 'ALL' && styles.filterPillTextActive,
            ]}
          >
            All ({userVisibleApps.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.filterPill,
            activeFilter === 'BLOCKED' && styles.filterPillBlockedActive,
          ]}
          onPress={() => setActiveFilter('BLOCKED')}
        >
          <Text
            style={[
              styles.filterPillText,
              activeFilter === 'BLOCKED' && styles.filterPillTextBlockedActive,
            ]}
          >
            Blocked ({blockedAppsObjects.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.filterPill,
            activeFilter === 'ALWAYS_ALLOWED' && styles.filterPillAllowedActive,
          ]}
          onPress={() => setActiveFilter('ALWAYS_ALLOWED')}
        >
          <Text
            style={[
              styles.filterPillText,
              activeFilter === 'ALWAYS_ALLOWED' &&
                styles.filterPillTextAllowedActive,
            ]}
          >
            Always ({alwaysAllowedAppsObjects.length})
          </Text>
        </TouchableOpacity>
      </View>

      {error && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}
    </View>
  );

  const renderAppItem = ({ item }: { item: InstalledAppItem }) => {
    const allowed = isAppAllowed(item.packageName);
    const isAlwaysAllowed = alwaysAllowedPackages.includes(item.packageName);

    return (
      <TouchableOpacity
        style={[
          styles.appCard,
          !allowed && styles.appCardLocked,
          allowed && isAlwaysAllowed && styles.appCardAlwaysAllowed,
        ]}
        activeOpacity={allowed ? 1 : 0.7}
        onPress={() => handleAppItemPress(item, allowed)}
      >
        <View
          style={[
            styles.appAvatar,
            !allowed && styles.appAvatarLocked,
            allowed && isAlwaysAllowed && styles.appAvatarAlwaysAllowed,
          ]}
        >
          <Text
            style={[
              styles.appAvatarText,
              !allowed && styles.appAvatarTextLocked,
            ]}
          >
            {item.appName ? item.appName.charAt(0).toUpperCase() : '?'}
          </Text>
        </View>

        <View style={styles.appInfo}>
          <Text style={styles.appName} numberOfLines={1}>
            {item.appName}
          </Text>

          <Text style={styles.packageName} numberOfLines={1}>
            {item.packageName}
          </Text>
        </View>

        <View
          style={[
            styles.typeBadge,
            !allowed
              ? styles.lockedBadge
              : isAlwaysAllowed
              ? styles.alwaysAllowedBadge
              : styles.allowedBadge,
          ]}
        >
          <Text
            style={[
              styles.typeText,
              !allowed
                ? styles.lockedText
                : isAlwaysAllowed
                ? styles.alwaysAllowedText
                : styles.allowedText,
            ]}
          >
            {!allowed ? '🔒 Blocked' : isAlwaysAllowed ? '∞ Always' : 'Allowed'}
          </Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Child Protection</Text>

        <View style={styles.statusBadge}>
          <View style={styles.statusDot} />
          <Text style={styles.statusText}>Active</Text>
        </View>
      </View>

      {loading ? (
        <View style={styles.loaderContainer}>
          {renderListHeader()}

          <View style={styles.spinnerBox}>
            <ActivityIndicator size="large" color="#477A5B" />
            <Text style={styles.loadingText}>Loading installed apps...</Text>
          </View>
        </View>
      ) : (
        <FlatList
          data={filteredListApps}
          keyExtractor={item => item.packageName}
          renderItem={renderAppItem}
          ListHeaderComponent={renderListHeader}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadAndSyncApps(true)}
              colors={['#477A5B']}
              tintColor="#477A5B"
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyIcon}>📱</Text>
              <Text style={styles.emptyTitle}>No Apps in This Category</Text>
              <Text style={styles.emptyText}>
                {activeFilter === 'BLOCKED'
                  ? 'No blocked apps found.'
                  : activeFilter === 'ALWAYS_ALLOWED'
                  ? 'Parent has not marked any apps as Always Allowed yet.'
                  : 'No user-installed apps found on this device.'}
              </Text>
            </View>
          }
        />
      )}

      <Modal
        visible={requestTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isSubmittingRequest) {
            setRequestTarget(null);
          }
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalContainer}>
            <Text style={styles.modalEmoji}>🔒</Text>

            <Text style={styles.modalHeading}>
              {requestTarget?.appName} is Locked — Ask Parent for Permission?
            </Text>

            {requestTarget?.packageName && (
              <Text style={styles.modalPackageName}>
                {requestTarget.packageName}
              </Text>
            )}

            <Text style={styles.modalLabel}>Optional Note for Parent</Text>

            <TextInput
              style={styles.modalInput}
              placeholder="Write a short reason (e.g. For school study)..."
              placeholderTextColor="#9CA3AF"
              value={requestReason}
              onChangeText={setRequestReason}
              multiline
              maxLength={200}
              editable={!isSubmittingRequest}
            />

            <View style={styles.modalButtonRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setRequestTarget(null)}
                disabled={isSubmittingRequest}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.modalSubmitBtn,
                  isSubmittingRequest && styles.modalSubmitBtnDisabled,
                ]}
                onPress={handleSendRequest}
                disabled={isSubmittingRequest}
              >
                {isSubmittingRequest ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.modalSubmitText}>Send Request</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8F8F1',
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#172B20',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 6,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#16A34A',
  },
  statusText: {
    color: '#15803D',
    fontSize: 13,
    fontWeight: '600',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 14,
  },
  cardIcon: {
    fontSize: 42,
    marginBottom: 10,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#172B20',
    marginBottom: 6,
    textAlign: 'center',
  },
  cardSubtitle: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 18,
  },
  infoBox: {
    width: '100%',
    backgroundColor: '#F9FAFB',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 5,
  },
  infoLabel: {
    fontSize: 13,
    color: '#6B7280',
  },
  infoValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#111827',
    maxWidth: '60%',
  },
  divider: {
    height: 1,
    backgroundColor: '#E5E7EB',
    marginVertical: 5,
  },
  rulesOverviewCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 14,
  },
  rulesOverviewHeading: {
    fontSize: 15,
    fontWeight: '700',
    color: '#172B20',
    marginBottom: 12,
  },
  ruleSubBoxBlocked: {
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FECACA',
    marginBottom: 10,
  },
  ruleSubBoxAllowed: {
    backgroundColor: '#ECFDF5',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  ruleSubHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  ruleSubTitleBlocked: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#B91C1C',
  },
  ruleSubTitleAllowed: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#047857',
  },
  ruleSubHint: {
    fontSize: 11,
    color: '#DC2626',
    fontWeight: '500',
  },
  ruleSubHintAllowed: {
    fontSize: 11,
    color: '#059669',
    fontWeight: '500',
  },
  ruleEmptyText: {
    fontSize: 12,
    color: '#6B7280',
    fontStyle: 'italic',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  blockedChip: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  blockedChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#991B1B',
  },
  allowedChip: {
    backgroundColor: '#D1FAE5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  allowedChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#065F46',
  },
  actionButtonsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#172B20',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 12,
    gap: 6,
  },
  actionBtnSecondary: {
    backgroundColor: '#374151',
  },
  actionBtnIcon: {
    fontSize: 15,
  },
  actionBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    flexShrink: 1,
  },
  summaryCard: {
    backgroundColor: '#E8F1E8',
    borderRadius: 14,
    padding: 18,
    marginBottom: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  summaryLabel: {
    fontSize: 13,
    color: '#477A5B',
    fontWeight: '600',
  },
  summaryNumber: {
    fontSize: 32,
    fontWeight: '800',
    color: '#244B32',
    marginTop: 4,
  },
  summaryBreakdown: {
    fontSize: 12,
    color: '#477A5B',
    marginTop: 2,
    fontWeight: '500',
  },
  summaryIcon: {
    width: 50,
    height: 50,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 5,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#1F2937',
  },
  syncBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    gap: 5,
  },
  liveBadge: {
    backgroundColor: '#DCFCE7',
  },
  localBadge: {
    backgroundColor: '#FEF3C7',
  },
  syncDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  liveDot: {
    backgroundColor: '#16A34A',
  },
  localDot: {
    backgroundColor: '#D97706',
  },
  syncText: {
    fontSize: 11,
    fontWeight: '700',
  },
  liveText: {
    color: '#15803D',
  },
  localText: {
    color: '#B45309',
  },
  updateText: {
    fontSize: 11,
    color: '#6B7280',
    marginBottom: 10,
  },
  filterTabsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  filterPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#E5E7EB',
    alignItems: 'center',
  },
  filterPillActive: {
    backgroundColor: '#172B20',
  },
  filterPillBlockedActive: {
    backgroundColor: '#DC2626',
  },
  filterPillAllowedActive: {
    backgroundColor: '#059669',
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4B5563',
  },
  filterPillTextActive: {
    color: '#FFFFFF',
  },
  filterPillTextBlockedActive: {
    color: '#FFFFFF',
  },
  filterPillTextAllowedActive: {
    color: '#FFFFFF',
  },
  loaderContainer: {
    flex: 1,
  },
  spinnerBox: {
    alignItems: 'center',
    marginTop: 30,
  },
  loadingText: {
    marginTop: 10,
    fontSize: 13,
    color: '#6B7280',
  },
  listContent: {
    paddingBottom: 30,
  },
  emptyBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  emptyIcon: {
    fontSize: 35,
    marginBottom: 10,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#172B20',
  },
  emptyText: {
    fontSize: 12,
    color: '#6B7280',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
  },
  errorBox: {
    backgroundColor: '#FEF2F2',
    padding: 12,
    borderRadius: 10,
    marginBottom: 12,
  },
  errorText: {
    color: '#B91C1C',
    fontSize: 12,
  },
  appCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 14,
    borderRadius: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  appCardLocked: {
    borderColor: '#FECACA',
    backgroundColor: '#FFFDFD',
  },
  appCardAlwaysAllowed: {
    borderColor: '#A7F3D0',
    backgroundColor: '#F9FEFB',
  },
  appAvatar: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#E8F1E8',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  appAvatarLocked: {
    backgroundColor: '#FEE2E2',
  },
  appAvatarAlwaysAllowed: {
    backgroundColor: '#D1FAE5',
  },
  appAvatarText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#477A5B',
  },
  appAvatarTextLocked: {
    color: '#B91C1C',
  },
  appInfo: {
    flex: 1,
    marginRight: 8,
  },
  appName: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#111827',
  },
  packageName: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 3,
  },
  typeBadge: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  allowedBadge: {
    backgroundColor: '#DCFCE7',
  },
  alwaysAllowedBadge: {
    backgroundColor: '#D1FAE5',
  },
  lockedBadge: {
    backgroundColor: '#FEE2E2',
  },
  typeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  allowedText: {
    color: '#15803D',
  },
  alwaysAllowedText: {
    color: '#065F46',
  },
  lockedText: {
    color: '#B91C1C',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  modalContainer: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 22,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  modalEmoji: {
    fontSize: 36,
    textAlign: 'center',
    marginBottom: 10,
  },
  modalHeading: {
    fontSize: 17,
    fontWeight: '700',
    color: '#172B20',
    textAlign: 'center',
    marginBottom: 6,
  },
  modalPackageName: {
    fontSize: 11,
    color: '#6B7280',
    textAlign: 'center',
    marginBottom: 14,
  },
  modalLabel: {
    fontSize: 13,
    color: '#374151',
    marginBottom: 8,
    fontWeight: '500',
  },
  modalInput: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 12,
    padding: 12,
    fontSize: 13,
    color: '#111827',
    minHeight: 76,
    textAlignVertical: 'top',
    marginBottom: 18,
  },
  modalButtonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  modalCancelBtn: {
    flex: 1,
    backgroundColor: '#F3F4F6',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  modalCancelText: {
    color: '#374151',
    fontSize: 14,
    fontWeight: '600',
  },
  modalSubmitBtn: {
    flex: 1.4,
    backgroundColor: '#477A5B',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSubmitBtnDisabled: {
    opacity: 0.7,
  },
  modalSubmitText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});

export default ChildHomeScreen;
