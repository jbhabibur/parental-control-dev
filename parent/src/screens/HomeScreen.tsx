import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  RefreshControl,
  ActivityIndicator,
  Alert,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import * as Keychain from 'react-native-keychain';
import apiClient from '../api/client';
import { RootStackParamList } from '../navigation/AppNavigator';
import { socket, connectParentSocket } from '../services/socketService';

// ==========================================
// 1. TYPES (Matched with /parent/dashboard API)
// ==========================================
export interface AppItem {
  id: string;
  packageName: string;
  appName: string;
  isSystemApp: boolean;
  isInstalled: boolean;
  installedAt: string;
  uninstalledAt: string | null;
}

export interface ChildDevice {
  id: string;
  hardwareId: string;
  deviceName: string;
  deviceModel: string | null;
  isActive: boolean;
  createdAt?: string;
  appSummary?: {
    total: number;
    installed: number;
    uninstalled: number;
  };
  installedApps?: AppItem[];
  uninstalledApps?: AppItem[];
}

type Props = NativeStackScreenProps<RootStackParamList, 'Home'>;

// ==========================================
// 2. SERVICE
// ==========================================
const clearSessionService = async (): Promise<void> => {
  await Keychain.resetGenericPassword();
};

const fetchParentDashboardService = async (): Promise<ChildDevice[]> => {
  const credentials = await Keychain.getGenericPassword();
  const token = credentials ? credentials.password : '';

  const response = await apiClient.get('/parent/dashboard', {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  return response.data?.data?.devices || [];
};

// ==========================================
// 3. UI COMPONENT
// ==========================================
const HomeScreen: React.FC<Props> = ({ route, navigation }) => {
  const { parent } = route.params;

  const [devices, setDevices] = useState<ChildDevice[]>(parent?.devices || []);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [fetching, setFetching] = useState<boolean>(false);

  const loadDashboard = useCallback(async (isPullToRefresh = false) => {
    try {
      if (isPullToRefresh) {
        setRefreshing(true);
      } else {
        setFetching(true);
      }

      const updatedDevices = await fetchParentDashboardService();
      setDevices(updatedDevices);
    } catch (error: any) {
      if (isPullToRefresh) {
        const message =
          error.response?.data?.message || 'Failed to refresh child devices.';
        Alert.alert('Refresh Error', message);
      }
    } finally {
      setRefreshing(false);
      setFetching(false);
    }
  }, []);

  // Automatically triggers API call whenever user comes back to Home (e.g., clicking "Done")
  useFocusEffect(
    useCallback(() => {
      loadDashboard(false);
    }, [loadDashboard]),
  );

  // Real-time Socket listeners for initial sync, child app updates & online/offline status
  useEffect(() => {
    connectParentSocket();

    // 1. Initial sync right when parent socket connects
    const handleFamilySync = (payload: { devices: ChildDevice[] }) => {
      if (Array.isArray(payload?.devices)) {
        setDevices(payload.devices);
      }
    };

    // 2. Live apps list update when child device syncs apps
    const handleAppsUpdated = (payload: {
      deviceId: string;
      appSummary: { total: number; installed: number; uninstalled: number };
      installedApps: AppItem[];
      uninstalledApps: AppItem[];
    }) => {
      setDevices(prev =>
        prev.map(device =>
          device.id === payload.deviceId
            ? {
                ...device,
                appSummary: payload.appSummary,
                installedApps: payload.installedApps,
                uninstalledApps: payload.uninstalledApps,
              }
            : device,
        ),
      );
    };

    // 3. Live online/offline status update
    const handleDeviceStatus = (payload: {
      deviceId: string;
      isActive: boolean;
    }) => {
      setDevices(prev =>
        prev.map(device =>
          device.id === payload.deviceId
            ? { ...device, isActive: payload.isActive }
            : device,
        ),
      );
    };

    socket.on('family:sync', handleFamilySync);
    socket.on('parent:apps_updated', handleAppsUpdated);
    socket.on('device:status', handleDeviceStatus);

    return () => {
      socket.off('family:sync', handleFamilySync);
      socket.off('parent:apps_updated', handleAppsUpdated);
      socket.off('device:status', handleDeviceStatus);
    };
  }, []);

  const handleLogout = async (): Promise<void> => {
    socket.disconnect();
    await clearSessionService();
    navigation.replace('SignIn');
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Header Section */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>Parent Dashboard</Text>
          <Text style={styles.headerSubtitle}>{parent?.email}</Text>
        </View>
        <TouchableOpacity
          onPress={handleLogout}
          style={styles.logoutButton}
          activeOpacity={0.7}
        >
          <Text style={styles.logoutButtonText}>Sign Out</Text>
        </TouchableOpacity>
      </View>

      {/* Section Title + Inline Loading Indicator */}
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>
          Connected Child Devices ({devices.length})
        </Text>
        {fetching && !refreshing && (
          <ActivityIndicator size="small" color="#3B66F5" />
        )}
      </View>

      {/* Pull-to-Refresh FlatList */}
      <FlatList
        data={devices}
        keyExtractor={item => item.id}
        contentContainerStyle={
          devices.length === 0 ? styles.emptyListContent : styles.listContent
        }
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadDashboard(true)}
            colors={['#3B66F5']}
            tintColor="#3B66F5"
          />
        }
        ListEmptyComponent={
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No child devices linked yet</Text>
            <Text style={styles.emptySubtitle}>
              You can add multiple child devices to monitor and manage from this
              parent account. Pull down to refresh.
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <TouchableOpacity
            style={styles.deviceCard}
            activeOpacity={0.85}
            onPress={() =>
              navigation.navigate('ChildDeviceDetails', { device: item })
            }
          >
            <View style={styles.deviceInfoRow}>
              <View>
                <Text style={styles.deviceName}>{item.deviceName}</Text>
                <Text style={styles.deviceModel}>
                  {item.deviceModel || 'Android Device'}
                </Text>
              </View>

              <View
                style={[
                  styles.statusBadge,
                  item.isActive ? styles.statusActive : styles.statusInactive,
                ]}
              >
                <Text
                  style={[
                    styles.statusText,
                    item.isActive
                      ? styles.statusTextActive
                      : styles.statusTextInactive,
                  ]}
                >
                  {item.isActive ? 'Active' : 'Inactive'}
                </Text>
              </View>
            </View>

            {/* Installed & Uninstalled Apps Count Badges */}
            {item.appSummary && (
              <View style={styles.appSummaryRow}>
                <View style={styles.installedPill}>
                  <Text style={styles.installedPillText}>
                    Installed Apps: {item.appSummary.installed}
                  </Text>
                </View>

                <View style={styles.uninstalledPill}>
                  <Text style={styles.uninstalledPillText}>
                    Uninstalled: {item.appSummary.uninstalled}
                  </Text>
                </View>
              </View>
            )}
          </TouchableOpacity>
        )}
      />

      {/* Screen Time & Apps Section */}
      <View style={styles.sectionHeaderRow}>
        <View style={styles.sectionTitleWrapper}>
          <View style={styles.blueIndicator} />
          <Text style={styles.sectionHeading}>Screen Time & Apps</Text>
        </View>
      </View>

      <View style={styles.menuCard}>
        <TouchableOpacity
          style={styles.menuRow}
          activeOpacity={0.7}
          onPress={() => {
            if (devices.length > 0) {
              navigation.navigate('AppManagement', { device: devices[0] });
            }
          }}
        >
          <View style={styles.menuLeft}>
            <View style={styles.menuIconBox}>
              <Text style={styles.menuIconText}>📦</Text>
              <View style={styles.warningDot}>
                <Text style={styles.warningExclamation}>!</Text>
              </View>
            </View>
            <Text style={styles.menuLabel}>App Management</Text>
          </View>

          <Text style={styles.chevronText}>›</Text>
        </TouchableOpacity>
      </View>

      {/* Add Device Button */}
      <TouchableOpacity
        style={styles.addButton}
        activeOpacity={0.85}
        onPress={() => navigation.navigate('AddChildDevice')}
      >
        <Text style={styles.addButtonText}>+ Add Child Device</Text>
      </TouchableOpacity>
    </SafeAreaView>
  );
};

// ==========================================
// 4. STYLES
// ==========================================
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    padding: 20,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 24,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#111827',
  },
  headerSubtitle: {
    fontSize: 14,
    color: '#6B7280',
    marginTop: 2,
  },
  logoutButton: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  logoutButtonText: {
    color: '#DC2626',
    fontWeight: '600',
    fontSize: 13,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#374151',
  },
  emptyListContent: {
    flexGrow: 1,
  },
  listContent: {
    paddingBottom: 16,
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  emptyTitle: {
    fontSize: 16,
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
  deviceCard: {
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  deviceInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  deviceName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111827',
  },
  deviceModel: {
    fontSize: 13,
    color: '#6B7280',
    marginTop: 4,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  statusActive: {
    backgroundColor: '#DCFCE7',
  },
  statusInactive: {
    backgroundColor: '#F3F4F6',
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  statusTextActive: {
    color: '#16A34A',
  },
  statusTextInactive: {
    color: '#6B7280',
  },
  appSummaryRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  installedPill: {
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  installedPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#3B66F5',
  },
  uninstalledPill: {
    backgroundColor: '#FEF2F2',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  uninstalledPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#DC2626',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 22,
    marginBottom: 10,
  },
  sectionTitleWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  blueIndicator: {
    width: 4,
    height: 18,
    borderRadius: 2,
    backgroundColor: '#3B82F6',
    marginRight: 8,
  },
  sectionHeading: {
    fontSize: 17,
    fontWeight: '700',
    color: '#111827',
  },
  menuCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  menuRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 14,
  },
  menuLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  menuIconBox: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  menuIconText: {
    fontSize: 22,
  },
  warningDot: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#F59E0B',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  warningExclamation: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
  menuLabel: {
    fontSize: 16,
    fontWeight: '500',
    color: '#1F2937',
  },
  chevronText: {
    fontSize: 22,
    color: '#9CA3AF',
    fontWeight: '400',
  },
  addButton: {
    marginTop: 12,
    backgroundColor: '#3B66F5',
    borderRadius: 28,
    paddingVertical: 15,
    alignItems: 'center',
  },
  addButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
});

export default HomeScreen;
