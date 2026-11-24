import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  SafeAreaView,
} from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import { MOCK_APPS, MOCK_MISSING_PERMISSIONS } from '../data/mockAppManagement';
import { AppManagementTab } from '../components/AppManagementTab';
import { ApplicationsTab } from '../components/ApplicationsTab';
import { ChildAppItem } from '../types/appManagement.types';

export const AppManagementScreen = ({ navigation }: any) => {
  // Default tab is 'management' (Pic 2)
  const [activeTab, setActiveTab] = useState<'management' | 'applications'>(
    'management',
  );
  const missingCount = MOCK_MISSING_PERMISSIONS.filter(
    p => !p.isGranted,
  ).length;

  const handleSelectApp = (app: ChildAppItem) => {
    navigation.navigate('AppUsageDetail', { app });
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Top Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Icon name="arrow-back" size={24} color="#111827" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>App Management</Text>
        <TouchableOpacity>
          <Icon name="settings-outline" size={22} color="#111827" />
        </TouchableOpacity>
      </View>

      <View style={styles.body}>
        {/* Yellow Warning Banner -> Navigates to Screen 4 */}
        {missingCount > 0 && (
          <TouchableOpacity
            style={styles.warningBanner}
            onPress={() => navigation.navigate('MissingPermissions')}
          >
            <Icon name="alert-circle" size={20} color="#D97706" />
            <Text style={styles.warningText} numberOfLines={1}>
              Please grant permissions on the child's device...
            </Text>
            <Icon name="chevron-forward" size={18} color="#92400E" />
          </TouchableOpacity>
        )}

        {/* Segmented Tabs */}
        <View style={styles.tabContainer}>
          <TouchableOpacity
            style={[
              styles.tabBtn,
              activeTab === 'management' && styles.activeTabBtn,
            ]}
            onPress={() => setActiveTab('management')}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === 'management' && styles.activeTabText,
              ]}
            >
              App Management
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.tabBtn,
              activeTab === 'applications' && styles.activeTabBtn,
            ]}
            onPress={() => setActiveTab('applications')}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === 'applications' && styles.activeTabText,
              ]}
            >
              Applications
            </Text>
          </TouchableOpacity>
        </View>

        {/* Tab Content */}
        {activeTab === 'management' ? (
          <AppManagementTab apps={MOCK_APPS} onSelectApp={handleSelectApp} />
        ) : (
          <ApplicationsTab apps={MOCK_APPS} onSelectApp={handleSelectApp} />
        )}
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F5F6F8' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  headerTitle: { fontSize: 19, fontWeight: '700', color: '#111827' },
  body: { flex: 1, paddingHorizontal: 16 },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
    marginBottom: 14,
  },
  warningText: {
    flex: 1,
    marginHorizontal: 8,
    fontSize: 13,
    fontWeight: '500',
    color: '#78350F',
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#E5E7EB',
    borderRadius: 24,
    padding: 3,
    marginBottom: 16,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 21,
    alignItems: 'center',
  },
  activeTabBtn: {
    backgroundColor: '#FFFFFF',
    elevation: 1,
  },
  tabText: { fontSize: 14, fontWeight: '600', color: '#6B7280' },
  activeTabText: { color: '#2563EB' },
});
