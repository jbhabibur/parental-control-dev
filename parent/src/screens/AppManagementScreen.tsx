import React, { useState, useMemo, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  FlatList,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import { socket } from '../services/socketService';

export interface ChildAppItem {
  id: string;
  packageName: string;
  appName: string;
  isSystemApp: boolean;
  isInstalled: boolean;
  installedAt?: string;
  uninstalledAt?: string | null;
}

export interface ChildDeviceItem {
  id: string;
  hardwareId: string;
  deviceName: string;
  deviceModel: string;
  isActive: boolean;
  installedApps?: ChildAppItem[];
  uninstalledApps?: ChildAppItem[];
}

type Props = NativeStackScreenProps<RootStackParamList, 'AppManagement'>;

const AppManagementScreen: React.FC<Props> = ({ route, navigation }) => {
  const initialDevice = route.params?.device as ChildDeviceItem;

  // Default to the first tab ('App Management')
  const [activeTab, setActiveTab] = useState<'MANAGEMENT' | 'APPLICATIONS'>(
    'MANAGEMENT',
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPackages, setSelectedPackages] = useState<string[]>([]);
  const [installedApps, setInstalledApps] = useState<ChildAppItem[]>(
    initialDevice?.installedApps || [],
  );

  // Listen for live app sync updates from the child device
  useEffect(() => {
    const handleAppsUpdated = (payload: {
      deviceId: string;
      installedApps: ChildAppItem[];
    }) => {
      if (payload.deviceId === initialDevice?.id) {
        setInstalledApps(payload.installedApps || []);
      }
    };

    socket.on('parent:apps_updated', handleAppsUpdated);
    return () => {
      socket.off('parent:apps_updated', handleAppsUpdated);
    };
  }, [initialDevice?.id]);

  // Filter apps for the 'Applications' tab
  const filteredApps = useMemo(() => {
    const userApps = installedApps.filter(app => !app.isSystemApp);

    if (!searchQuery.trim()) {
      return userApps;
    }

    const q = searchQuery.toLowerCase();
    return userApps.filter(
      app =>
        app.appName.toLowerCase().includes(q) ||
        app.packageName.toLowerCase().includes(q),
    );
  }, [installedApps, searchQuery]);

  const toggleSelectApp = (packageName: string) => {
    setSelectedPackages(prev =>
      prev.includes(packageName)
        ? prev.filter(pkg => pkg !== packageName)
        : [...prev, packageName],
    );
  };

  const formatTimestamp = (isoDate?: string) => {
    if (!isoDate) return '';
    const date = new Date(isoDate);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const renderAppRow = ({ item }: { item: ChildAppItem }) => {
    const isSelected = selectedPackages.includes(item.packageName);

    return (
      <TouchableOpacity
        style={styles.appRow}
        activeOpacity={0.7}
        onPress={() => toggleSelectApp(item.packageName)}
      >
        {/* Selection Radio Circle */}
        <View
          style={[styles.radioCircle, isSelected && styles.radioCircleSelected]}
        >
          {isSelected && <View style={styles.radioInnerDot} />}
        </View>

        {/* App Avatar Icon */}
        <View style={styles.appIconBox}>
          <Text style={styles.appIconLetter}>
            {item.appName ? item.appName.charAt(0).toUpperCase() : '?'}
          </Text>
        </View>

        {/* App Name */}
        <Text style={styles.appNameText} numberOfLines={1}>
          {item.appName}
        </Text>

        {/* Timestamp & Chevron */}
        <View style={styles.rightMeta}>
          <Text style={styles.timeText}>
            {formatTimestamp(item.installedAt)}
          </Text>
          <Text style={styles.rowChevron}>›</Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.iconBtn}
        >
          <Text style={styles.backArrow}>←</Text>
        </TouchableOpacity>

        <Text style={styles.headerTitle}>App Management</Text>

        <TouchableOpacity style={styles.iconBtn}>
          <Text style={styles.gearIcon}>⚙️</Text>
        </TouchableOpacity>
      </View>

      {/* Permission Warning Banner */}
      <TouchableOpacity style={styles.warningBanner} activeOpacity={0.8}>
        <View style={styles.warningBadge}>
          <Text style={styles.warningBadgeText}>i</Text>
        </View>
        <Text style={styles.warningBannerText} numberOfLines={1}>
          Please grant permissions on the child's device
        </Text>
        <Text style={styles.warningChevron}>›</Text>
      </TouchableOpacity>

      {/* Segmented Tabs (Default: App Management) */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[
            styles.tabPill,
            activeTab === 'MANAGEMENT' && styles.tabPillActive,
          ]}
          onPress={() => setActiveTab('MANAGEMENT')}
        >
          <Text
            style={[
              styles.tabLabel,
              activeTab === 'MANAGEMENT' && styles.tabLabelActive,
            ]}
          >
            App Management
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.tabPill,
            activeTab === 'APPLICATIONS' && styles.tabPillActive,
          ]}
          onPress={() => setActiveTab('APPLICATIONS')}
        >
          <Text
            style={[
              styles.tabLabel,
              activeTab === 'APPLICATIONS' && styles.tabLabelActive,
            ]}
          >
            Applications
          </Text>
        </TouchableOpacity>
      </View>

      {/* TAB 1: App Management (Default - Rules & Controls) */}
      {activeTab === 'MANAGEMENT' ? (
        <View style={styles.managementContainer}>
          <View style={styles.summaryBox}>
            <View>
              <Text style={styles.summaryTitle}>Managed Device</Text>
              <Text style={styles.summarySubtitle}>
                {initialDevice?.deviceName || 'Child Device'} •{' '}
                {filteredApps.length} User Apps
              </Text>
            </View>
            <TouchableOpacity
              style={styles.viewAppsBtn}
              onPress={() => setActiveTab('APPLICATIONS')}
            >
              <Text style={styles.viewAppsBtnText}>View Apps ›</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.ruleCard}>
            <View style={styles.ruleRow}>
              <View style={styles.ruleTextGroup}>
                <Text style={styles.ruleTitle}>Always Allowed Apps</Text>
                <Text style={styles.ruleDesc}>
                  Apps permitted even during Downtime or Instant Block
                </Text>
              </View>
              <Text style={styles.ruleCount}>0 ›</Text>
            </View>

            <View style={styles.divider} />

            <View style={styles.ruleRow}>
              <View style={styles.ruleTextGroup}>
                <Text style={styles.ruleTitle}>Blocked Apps</Text>
                <Text style={styles.ruleDesc}>
                  Apps restricted from opening on the child's device
                </Text>
              </View>
              <Text style={styles.ruleCount}>0 ›</Text>
            </View>

            <View style={styles.divider} />

            <View style={styles.ruleRow}>
              <View style={styles.ruleTextGroup}>
                <Text style={styles.ruleTitle}>App Time Limits</Text>
                <Text style={styles.ruleDesc}>
                  Set daily usage durations for specific apps
                </Text>
              </View>
              <Text style={styles.ruleCount}>0 ›</Text>
            </View>
          </View>
        </View>
      ) : (
        /* TAB 2: Applications (Search + Full App List) */
        <>
          <View style={styles.searchBar}>
            <Text style={styles.searchIcon}>🔍</Text>
            <TextInput
              style={styles.searchInput}
              placeholder="Search"
              placeholderTextColor="#9CA3AF"
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
          </View>

          <View style={styles.listCard}>
            <View style={styles.listSectionHeader}>
              <Text style={styles.listSectionTitle}>
                Recently Added ({filteredApps.length})
              </Text>
            </View>

            <FlatList
              data={filteredApps}
              keyExtractor={item => item.packageName}
              renderItem={renderAppRow}
              showsVerticalScrollIndicator={false}
              ListEmptyComponent={
                <Text style={styles.emptyText}>No apps found.</Text>
              }
            />
          </View>
        </>
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  iconBtn: {
    padding: 6,
  },
  backArrow: {
    fontSize: 22,
    color: '#111827',
    fontWeight: '600',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
    flex: 1,
    marginLeft: 10,
  },
  gearIcon: {
    fontSize: 20,
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    marginBottom: 14,
  },
  warningBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#F59E0B',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  warningBadgeText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  warningBannerText: {
    flex: 1,
    fontSize: 13,
    color: '#374151',
    fontWeight: '500',
  },
  warningChevron: {
    fontSize: 18,
    color: '#D97706',
    marginLeft: 6,
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#E5E7EB',
    borderRadius: 24,
    padding: 3,
    marginBottom: 14,
  },
  tabPill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 21,
    alignItems: 'center',
  },
  tabPillActive: {
    backgroundColor: '#FFFFFF',
    elevation: 1,
  },
  tabLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#6B7280',
  },
  tabLabelActive: {
    color: '#2563EB',
  },
  managementContainer: {
    flex: 1,
  },
  summaryBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 18,
    marginBottom: 14,
  },
  summaryTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#111827',
  },
  summarySubtitle: {
    fontSize: 12.5,
    color: '#6B7280',
    marginTop: 3,
  },
  viewAppsBtn: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
  },
  viewAppsBtnText: {
    color: '#2563EB',
    fontSize: 13,
    fontWeight: '600',
  },
  ruleCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
  },
  ruleTextGroup: {
    flex: 1,
    marginRight: 12,
  },
  ruleTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#111827',
  },
  ruleDesc: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  ruleCount: {
    fontSize: 14,
    color: '#9CA3AF',
    fontWeight: '600',
  },
  divider: {
    height: 1,
    backgroundColor: '#F3F4F6',
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E5E7EB',
    borderRadius: 20,
    paddingHorizontal: 14,
    height: 40,
    marginBottom: 14,
  },
  searchIcon: {
    fontSize: 14,
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#111827',
    paddingVertical: 0,
  },
  listCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingTop: 14,
    marginBottom: 12,
  },
  listSectionHeader: {
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
    marginBottom: 6,
  },
  listSectionTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#4B5563',
  },
  appRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  radioCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: '#D1D5DB',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  radioCircleSelected: {
    borderColor: '#2563EB',
  },
  radioInnerDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#2563EB',
  },
  appIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  appIconLetter: {
    fontSize: 16,
    fontWeight: '700',
    color: '#2563EB',
  },
  appNameText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '500',
    color: '#111827',
    marginRight: 8,
  },
  rightMeta: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  timeText: {
    fontSize: 12,
    color: '#9CA3AF',
    marginRight: 4,
  },
  rowChevron: {
    fontSize: 18,
    color: '#9CA3AF',
  },
  emptyText: {
    textAlign: 'center',
    color: '#9CA3AF',
    marginTop: 24,
    fontSize: 14,
  },
});

export default AppManagementScreen;
