import React, { useState, useEffect, useCallback, useRef } from 'react';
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
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import { socket, connectChildSocket } from '../services/socketService';

// ==========================================
// 1. TYPES & NATIVE MODULE
// ==========================================

const { InstalledAppsModule } = NativeModules;

export interface InstalledAppItem {
  packageName: string;
  appName: string;
  isSystemApp: boolean;
}

type Props = NativeStackScreenProps<RootStackParamList, 'ChildHome'>;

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
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [isSynced, setIsSynced] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const isFetching = useRef(false);
  const isMounted = useRef(true);
  const latestAppsRef = useRef<InstalledAppItem[]>([]);

  // ==========================================
  // FETCH & SYNC APP LIST WITH SERVER
  // ==========================================

  const loadAndSyncApps = useCallback(
    async (pullRefresh = false) => {
      if (isFetching.current) {
        return;
      }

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
        latestAppsRef.current = sortedApps;
        setError(null);
        setLastUpdated(new Date());

        // Sync apps via Socket if hardwareId is available
        if (child?.hardwareId) {
          connectChildSocket(child.hardwareId);

          if (socket.connected) {
            socket.emit('child:sync_apps', { installedApps: sortedApps });
            setIsSynced(true);
          }
        } else {
          setError('Hardware ID missing from child profile.');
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
    [apps.length, lastUpdated, child?.hardwareId],
  );

  // ==========================================
  // INITIAL LOAD, SOCKET EVENTS & POLLING
  // ==========================================

  useEffect(() => {
    isMounted.current = true;

    const handleConnect = () => {
      if (!isMounted.current) return;
      console.log('✅ Child Socket Connected:', socket.id);
      setError(null);

      if (latestAppsRef.current.length > 0) {
        socket.emit('child:sync_apps', {
          installedApps: latestAppsRef.current,
        });
        setIsSynced(true);
      }
    };

    const handleConnectError = (err: Error) => {
      if (!isMounted.current) return;
      console.log('❌ Child Socket Error:', err.message);
      setIsSynced(false);
      setError(`Socket Error: ${err.message}`);
    };

    const handleDisconnect = () => {
      if (isMounted.current) {
        setIsSynced(false);
      }
    };

    socket.on('connect', handleConnect);
    socket.on('connect_error', handleConnectError);
    socket.on('disconnect', handleDisconnect);

    // Initial installed apps fetch & sync
    loadAndSyncApps();

    // Check and sync installed apps every 10 seconds
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') {
        loadAndSyncApps();
      }
    }, 10000);

    // Refresh & sync when app returns to foreground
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
      clearInterval(interval);
      appStateSubscription.remove();
      socket.off('connect', handleConnect);
      socket.off('connect_error', handleConnectError);
      socket.off('disconnect', handleDisconnect);
    };
  }, [loadAndSyncApps]);

  // ==========================================
  // 4. SUMMARY HEADER
  // ==========================================

  const renderListHeader = () => (
    <View>
      {/* Device Connection Card */}
      <View style={styles.card}>
        <Text style={styles.cardIcon}>🛡️</Text>

        <Text style={styles.cardTitle}>Connected to Family Group</Text>

        <Text style={styles.cardSubtitle}>
          This device is connected to your family group. Installed app
          information is automatically synced with the parent dashboard.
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
            <Text style={styles.infoLabel}>Hardware ID</Text>
            <Text style={styles.infoValue} numberOfLines={1}>
              {child?.hardwareId || 'Not available'}
            </Text>
          </View>
        </View>
      </View>

      {/* App Summary */}
      <View style={styles.summaryCard}>
        <View>
          <Text style={styles.summaryLabel}>Total Installed Apps</Text>
          <Text style={styles.summaryNumber}>{apps.length}</Text>
        </View>

        <View style={styles.summaryIcon}>
          <Text style={{ fontSize: 26 }}>📱</Text>
        </View>
      </View>

      {/* App List Header */}
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Installed Apps ({apps.length})</Text>

        <View
          style={[
            styles.syncBadge,
            isSynced ? styles.syncedBadge : styles.localBadge,
          ]}
        >
          <View
            style={[
              styles.syncDot,
              isSynced ? styles.syncedDot : styles.localDot,
            ]}
          />
          <Text
            style={[
              styles.syncText,
              isSynced ? styles.syncedText : styles.localText,
            ]}
          >
            {isSynced ? 'Synced' : 'Local Only'}
          </Text>
        </View>
      </View>

      <Text style={styles.updateText}>
        {lastUpdated
          ? `Last checked: ${lastUpdated.toLocaleTimeString()}`
          : 'Checking device apps...'}
      </Text>

      <Text style={styles.pollingText}>
        Automatic refresh & sync every 10 seconds
      </Text>

      {error && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}
    </View>
  );

  // ==========================================
  // 5. APP LIST ITEM
  // ==========================================

  const renderAppItem = ({ item }: { item: InstalledAppItem }) => (
    <View style={styles.appCard}>
      <View style={styles.appAvatar}>
        <Text style={styles.appAvatarText}>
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
          item.isSystemApp ? styles.systemBadge : styles.userBadge,
        ]}
      >
        <Text
          style={[
            styles.typeText,
            item.isSystemApp ? styles.systemText : styles.userText,
          ]}
        >
          {item.isSystemApp ? 'System' : 'User'}
        </Text>
      </View>
    </View>
  );

  // ==========================================
  // 6. UI
  // ==========================================

  return (
    <SafeAreaView style={styles.container}>
      {/* Fixed Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Child Protection</Text>

        <View style={styles.statusBadge}>
          <View style={styles.statusDot} />
          <Text style={styles.statusText}>Active</Text>
        </View>
      </View>

      {/* Initial Loading */}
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
          data={apps}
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
              <Text style={styles.emptyTitle}>No Installed Apps Found</Text>
              <Text style={styles.emptyText}>
                No launchable or user-installed apps were returned by Android.
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
};

// ==========================================
// 7. STYLES
// ==========================================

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

  summaryCard: {
    backgroundColor: '#E8F1E8',
    borderRadius: 14,
    padding: 18,
    marginBottom: 22,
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

  syncedBadge: {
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

  syncedDot: {
    backgroundColor: '#16A34A',
  },

  localDot: {
    backgroundColor: '#D97706',
  },

  syncText: {
    fontSize: 11,
    fontWeight: '700',
  },

  syncedText: {
    color: '#15803D',
  },

  localText: {
    color: '#B45309',
  },

  updateText: {
    fontSize: 11,
    color: '#6B7280',
    marginBottom: 3,
  },

  pollingText: {
    fontSize: 11,
    color: '#477A5B',
    marginBottom: 12,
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

  appAvatar: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#E8F1E8',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },

  appAvatarText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#477A5B',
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
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },

  userBadge: {
    backgroundColor: '#E8F1E8',
  },

  systemBadge: {
    backgroundColor: '#F3F4F6',
  },

  typeText: {
    fontSize: 11,
    fontWeight: '600',
  },

  userText: {
    color: '#477A5B',
  },

  systemText: {
    color: '#6B7280',
  },
});

export default ChildHomeScreen;
