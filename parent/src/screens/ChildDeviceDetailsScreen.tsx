import React, { useState, useMemo, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  RefreshControl,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Keychain from 'react-native-keychain';
import apiClient from '../api/client';
import { socket } from '../services/socketService';
import { RootStackParamList } from '../navigation/AppNavigator';
import { ChildDevice, AppItem } from './HomeScreen';

// ==========================================
// 1. TYPES
// ==========================================
type Props = NativeStackScreenProps<RootStackParamList, 'ChildDeviceDetails'>;
type ActiveTab = 'INSTALLED' | 'UNINSTALLED';
type AppFilter = 'USER_ONLY' | 'ALL' | 'SYSTEM_ONLY';

// ==========================================
// 2. COMPONENT
// ==========================================
const ChildDeviceDetailsScreen: React.FC<Props> = ({ route, navigation }) => {
  const [device, setDevice] = useState<ChildDevice>(route.params.device);
  const [activeTab, setActiveTab] = useState<ActiveTab>('INSTALLED');
  const [appFilter, setAppFilter] = useState<AppFilter>('USER_ONLY');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [refreshing, setRefreshing] = useState<boolean>(false);

  // Real-time socket listener when child device syncs apps while parent is viewing this screen
  useEffect(() => {
    const handleAppsUpdated = (payload: {
      deviceId: string;
      appSummary: { total: number; installed: number; uninstalled: number };
      installedApps: AppItem[];
      uninstalledApps: AppItem[];
    }) => {
      if (payload.deviceId === device.id) {
        setDevice(prev => ({
          ...prev,
          appSummary: payload.appSummary,
          installedApps: payload.installedApps,
          uninstalledApps: payload.uninstalledApps,
        }));
      }
    };

    const handleDeviceStatus = (payload: {
      deviceId: string;
      isActive: boolean;
    }) => {
      if (payload.deviceId === device.id) {
        setDevice(prev => ({
          ...prev,
          isActive: payload.isActive,
        }));
      }
    };

    socket.on('parent:apps_updated', handleAppsUpdated);
    socket.on('device:status', handleDeviceStatus);

    return () => {
      socket.off('parent:apps_updated', handleAppsUpdated);
      socket.off('device:status', handleDeviceStatus);
    };
  }, [device.id]);

  // Pull-to-refresh latest device & app data from /parent-dashboard
  const handleRefresh = useCallback(async () => {
    try {
      setRefreshing(true);
      const credentials = await Keychain.getGenericPassword();
      const token = credentials ? credentials.password : '';

      const res = await apiClient.get('/parent/dashboard', {
        headers: { Authorization: `Bearer ${token}` },
      });

      const allDevices: ChildDevice[] = res.data?.data?.devices || [];
      const updated = allDevices.find(d => d.id === device.id);
      if (updated) {
        setDevice(updated);
      }
    } catch (error) {
      console.log('Failed to refresh device apps:', error);
    } finally {
      setRefreshing(false);
    }
  }, [device.id]);

  const installedList = device.installedApps || [];
  const uninstalledList = device.uninstalledApps || [];

  // Filter & Search logic (Memoized for instant scrolling)
  const filteredApps: AppItem[] = useMemo(() => {
    const sourceList =
      activeTab === 'INSTALLED' ? installedList : uninstalledList;

    return sourceList.filter(app => {
      // Filter by User vs System app (only applies to Installed tab)
      if (activeTab === 'INSTALLED') {
        if (appFilter === 'USER_ONLY' && app.isSystemApp) return false;
        if (appFilter === 'SYSTEM_ONLY' && !app.isSystemApp) return false;
      }

      // Search by App Name or Package Name
      if (searchQuery.trim().length > 0) {
        const q = searchQuery.toLowerCase();
        const matchName = app.appName.toLowerCase().includes(q);
        const matchPkg = app.packageName.toLowerCase().includes(q);
        return matchName || matchPkg;
      }

      return true;
    });
  }, [activeTab, appFilter, searchQuery, installedList, uninstalledList]);

  const formatDate = (isoString: string | null): string => {
    if (!isoString) return '';
    const date = new Date(isoString);
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backButton}
        >
          <Text style={styles.backIcon}>←</Text>
        </TouchableOpacity>

        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {device.deviceName}
          </Text>
          <Text style={styles.headerSubtitle}>
            {device.deviceModel || 'Android Device'} •{' '}
            {device.isActive ? 'Online' : 'Offline'}
          </Text>
        </View>

        <View style={styles.headerSpacer} />
      </View>

      {/* Primary Segmented Tabs: Installed vs Uninstalled */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[
            styles.tabButton,
            activeTab === 'INSTALLED' && styles.tabButtonActive,
          ]}
          onPress={() => setActiveTab('INSTALLED')}
        >
          <Text
            style={[
              styles.tabText,
              activeTab === 'INSTALLED' && styles.tabTextActive,
            ]}
          >
            Installed ({installedList.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.tabButton,
            activeTab === 'UNINSTALLED' && styles.tabButtonActiveDanger,
          ]}
          onPress={() => setActiveTab('UNINSTALLED')}
        >
          <Text
            style={[
              styles.tabText,
              activeTab === 'UNINSTALLED' && styles.tabTextActiveDanger,
            ]}
          >
            Uninstalled ({uninstalledList.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* Search Input */}
      <View style={styles.searchBox}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search app name or package..."
          placeholderTextColor="#9CA3AF"
          value={searchQuery}
          onChangeText={setSearchQuery}
          autoCorrect={false}
        />
        {searchQuery.length > 0 && (
          <TouchableOpacity onPress={() => setSearchQuery('')}>
            <Text style={styles.clearSearch}>✕</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Secondary Filter Chips (Only for Installed Apps) */}
      {activeTab === 'INSTALLED' && (
        <View style={styles.filterRow}>
          <TouchableOpacity
            style={[
              styles.filterChip,
              appFilter === 'USER_ONLY' && styles.filterChipActive,
            ]}
            onPress={() => setAppFilter('USER_ONLY')}
          >
            <Text
              style={[
                styles.filterChipText,
                appFilter === 'USER_ONLY' && styles.filterChipTextActive,
              ]}
            >
              Downloaded Apps
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.filterChip,
              appFilter === 'ALL' && styles.filterChipActive,
            ]}
            onPress={() => setAppFilter('ALL')}
          >
            <Text
              style={[
                styles.filterChipText,
                appFilter === 'ALL' && styles.filterChipTextActive,
              ]}
            >
              All ({installedList.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.filterChip,
              appFilter === 'SYSTEM_ONLY' && styles.filterChipActive,
            ]}
            onPress={() => setAppFilter('SYSTEM_ONLY')}
          >
            <Text
              style={[
                styles.filterChipText,
                appFilter === 'SYSTEM_ONLY' && styles.filterChipTextActive,
              ]}
            >
              System
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Apps List */}
      <FlatList
        data={filteredApps}
        keyExtractor={item => item.id}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            colors={['#3B66F5']}
          />
        }
        ListEmptyComponent={
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>
              {searchQuery
                ? 'No matching apps found'
                : activeTab === 'INSTALLED'
                ? 'No apps in this category'
                : 'No uninstalled apps recorded'}
            </Text>
            <Text style={styles.emptySubtitle}>
              {activeTab === 'UNINSTALLED'
                ? 'Whenever the child removes an app from their device, it will appear here.'
                : 'Pull down to sync the latest app list from the child device.'}
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <View style={styles.appCard}>
            <View
              style={[
                styles.appAvatar,
                activeTab === 'UNINSTALLED' && styles.uninstalledAvatar,
              ]}
            >
              <Text
                style={[
                  styles.appAvatarText,
                  activeTab === 'UNINSTALLED' && styles.uninstalledAvatarText,
                ]}
              >
                {item.appName ? item.appName.charAt(0).toUpperCase() : '?'}
              </Text>
            </View>

            <View style={styles.appDetails}>
              <Text style={styles.appName} numberOfLines={1}>
                {item.appName}
              </Text>
              <Text style={styles.packageText} numberOfLines={1}>
                {item.packageName}
              </Text>
              {activeTab === 'UNINSTALLED' && item.uninstalledAt && (
                <Text style={styles.removedTime}>
                  Removed: {formatDate(item.uninstalledAt)}
                </Text>
              )}
            </View>

            <View
              style={[
                styles.typeBadge,
                activeTab === 'UNINSTALLED'
                  ? styles.removedBadge
                  : item.isSystemApp
                  ? styles.systemBadge
                  : styles.userBadge,
              ]}
            >
              <Text
                style={[
                  styles.typeBadgeText,
                  activeTab === 'UNINSTALLED'
                    ? styles.removedBadgeText
                    : item.isSystemApp
                    ? styles.systemBadgeText
                    : styles.userBadgeText,
                ]}
              >
                {activeTab === 'UNINSTALLED'
                  ? 'Removed'
                  : item.isSystemApp
                  ? 'System'
                  : 'User'}
              </Text>
            </View>
          </View>
        )}
      />
    </SafeAreaView>
  );
};

// ==========================================
// 3. STYLES
// ==========================================
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  backButton: {
    padding: 4,
  },
  backIcon: {
    fontSize: 24,
    color: '#111827',
  },
  headerCenter: {
    alignItems: 'center',
    flex: 1,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
  },
  headerSubtitle: {
    fontSize: 12.5,
    color: '#6B7280',
    marginTop: 1,
  },
  headerSpacer: {
    width: 28,
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#E5E7EB',
    borderRadius: 12,
    padding: 4,
    marginBottom: 14,
  },
  tabButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 9,
    alignItems: 'center',
  },
  tabButtonActive: {
    backgroundColor: '#FFFFFF',
  },
  tabButtonActiveDanger: {
    backgroundColor: '#FFFFFF',
  },
  tabText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#4B5563',
  },
  tabTextActive: {
    color: '#3B66F5',
  },
  tabTextActiveDanger: {
    color: '#DC2626',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 12,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 14,
    color: '#111827',
  },
  clearSearch: {
    fontSize: 14,
    color: '#9CA3AF',
    paddingLeft: 8,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  filterChipActive: {
    backgroundColor: '#3B66F5',
    borderColor: '#3B66F5',
  },
  filterChipText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#4B5563',
  },
  filterChipTextActive: {
    color: '#FFFFFF',
  },
  listContent: {
    paddingBottom: 24,
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginTop: 12,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#1F2937',
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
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
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  uninstalledAvatar: {
    backgroundColor: '#FEF2F2',
  },
  appAvatarText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#3B66F5',
  },
  uninstalledAvatarText: {
    color: '#DC2626',
  },
  appDetails: {
    flex: 1,
    marginRight: 8,
  },
  appName: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#111827',
  },
  packageText: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  removedTime: {
    fontSize: 11.5,
    color: '#DC2626',
    marginTop: 3,
    fontWeight: '500',
  },
  typeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  userBadge: {
    backgroundColor: '#EEF2FF',
  },
  systemBadge: {
    backgroundColor: '#F3F4F6',
  },
  removedBadge: {
    backgroundColor: '#FEF2F2',
  },
  typeBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  userBadgeText: {
    color: '#3B66F5',
  },
  systemBadgeText: {
    color: '#6B7280',
  },
  removedBadgeText: {
    color: '#DC2626',
  },
});

export default ChildDeviceDetailsScreen;
