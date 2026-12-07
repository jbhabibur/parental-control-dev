import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import apiClient from '../api/client';
import { Smartphone, Battery, BatteryCharging, Wifi, Signal } from 'lucide-react-native';

type Props = NativeStackScreenProps<RootStackParamList, 'DeviceMetaInfo'>;

export default function DeviceMetaInfoScreen({ route, navigation }: Props) {
  const [device, setDevice] = useState<any>(route.params.device);
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await apiClient.get('/parent/dashboard');
      if (res.data?.success && Array.isArray(res.data?.data?.devices)) {
        const matched = res.data.data.devices.find(
          (d: any) => d.id === device.id,
        );
        if (matched) setDevice(matched);
      }
    } catch {
    } finally {
      setRefreshing(false);
    }
  }, [device.id]);

  const networkLabel =
    device.networkType === 'WIFI'
      ? 'Wi-Fi'
      : device.networkType === 'MOBILE_DATA'
      ? 'Mobile Data'
      : device.isActive
      ? 'Online'
      : 'Offline';

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ Back</Text>
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 8 }}>
          <Text style={styles.headerTitle}>Device Info &amp; Meta</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {device.deviceName}
          </Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />
        }
      >
        {/* Hero Card */}
        <View style={styles.heroCard}>
          <View style={styles.avatar}>
            <Smartphone size={28} color="#2563EB" strokeWidth={2} />
          </View>
          <Text style={styles.heroName}>{device.deviceName}</Text>
          <Text style={styles.heroModel}>
            {device.deviceModel || 'Android Device'} • {device.osVersion || 'Android'}
          </Text>
          <View style={styles.pillRow}>
            <View
              style={[
                styles.pill,
                { backgroundColor: device.isActive ? '#DCFCE7' : '#F1F5F9' },
              ]}
            >
              <Text
                style={[
                  styles.pillText,
                  { color: device.isActive ? '#059669' : '#64748B' },
                ]}
              >
                {device.isActive ? '🟢 Online' : '⚫ Offline'}
              </Text>
            </View>
            <View style={[styles.pill, { backgroundColor: '#EFF6FF', flexDirection: 'row', alignItems: 'center', gap: 4 }]}>
              {device.isCharging ? (
                <BatteryCharging size={13} color="#2563EB" strokeWidth={2.2} />
              ) : (
                <Battery size={13} color="#2563EB" strokeWidth={2.2} />
              )}
              <Text style={[styles.pillText, { color: '#2563EB' }]}>
                {device.batteryLevel ?? '--'}%
              </Text>
            </View>
            <View style={[styles.pill, { backgroundColor: '#EFF6FF', flexDirection: 'row', alignItems: 'center', gap: 4 }]}>
              {device.networkType === 'WIFI' ? (
                <Wifi size={13} color="#2563EB" strokeWidth={2.2} />
              ) : (
                <Signal size={13} color="#2563EB" strokeWidth={2.2} />
              )}
              <Text style={[styles.pillText, { color: '#2563EB' }]}>
                {networkLabel}
              </Text>
            </View>
          </View>
        </View>

        {/* System & Hardware Metadata */}
        <Text style={styles.sectionTitle}>System &amp; Hardware Metadata</Text>
        <View style={styles.card}>
          {[
            ['Device Name', device.deviceName],
            ['Device Model', device.deviceModel || 'Android Device'],
            ['OS Version', device.osVersion || 'Android'],
            ['Hardware ID', device.hardwareId || 'N/A'],
            [
              'Device Owner (DPC)',
              device.isDeviceOwner ? 'Active (Enterprise Protected)' : 'Standard Mode',
            ],
            [
              'Last Synced',
              device.lastSyncedAt
                ? new Date(device.lastSyncedAt).toLocaleString()
                : 'N/A',
            ],
            [
              'Bound Since',
              device.createdAt
                ? new Date(device.createdAt).toLocaleDateString()
                : 'N/A',
            ],
          ].map(([label, value], idx) => (
            <View key={label} style={[styles.row, idx > 0 && styles.borderTop]}>
              <Text style={styles.rowLabel}>{label}</Text>
              <Text style={styles.rowValue} numberOfLines={1}>
                {value}
              </Text>
            </View>
          ))}
        </View>

        {/* Protection & Security Policies */}
        <Text style={styles.sectionTitle}>Protection &amp; Security State</Text>
        <View style={styles.card}>
          {[
            ['Instant Block (Lock)', device.isLocked ? '🔒 Locked' : '🔓 Unlocked'],
            [
              'Internet Access',
              device.isInternetBlocked ? '🚫 Blocked' : '✅ Allowed',
            ],
            [
              'App Install Mode',
              device.installMode === 'ALLOW_ALL'
                ? 'Allow All'
                : device.installMode === 'APPROVAL_REQUIRED'
                  ? 'Ask Parent'
                  : 'Block All',
            ],
            [
              'App Uninstall Mode',
              device.uninstallMode === 'ALLOW_ALL'
                ? 'Allow All'
                : device.uninstallMode === 'APPROVAL_REQUIRED'
                  ? 'Ask Parent'
                  : 'Block All',
            ],
            [
              'Gallery Delete Guard',
              device.preventGalleryDelete !== false ? '🛡️ Protected' : 'Off',
            ],
          ].map(([label, value], idx) => (
            <View key={label} style={[styles.row, idx > 0 && styles.borderTop]}>
              <Text style={styles.rowLabel}>{label}</Text>
              <Text style={styles.rowValue}>{value}</Text>
            </View>
          ))}
        </View>

        {/* App Summary */}
        {device.appSummary && (
          <>
            <Text style={styles.sectionTitle}>App Inventory Summary</Text>
            <View style={styles.card}>
              {[
                ['Installed Apps', String(device.appSummary.installed ?? 0)],
                ['Uninstalled Apps', String(device.appSummary.uninstalled ?? 0)],
                ['Blocked Apps', String(device.appSummary.blocked ?? 0)],
                ['Always Allowed', String(device.appSummary.alwaysAllowed ?? 0)],
              ].map(([label, value], idx) => (
                <View key={label} style={[styles.row, idx > 0 && styles.borderTop]}>
                  <Text style={styles.rowLabel}>{label}</Text>
                  <Text style={styles.rowValue}>{value}</Text>
                </View>
              ))}
            </View>
          </>
        )}

        <View style={styles.actionsRow}>
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={() =>
              navigation.navigate('ChildDeviceDetails', { device })
            }
          >
            <Text style={styles.primaryBtnText}>App Inventory &amp; Requests ›</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={() => navigation.navigate('AppManagement', { device })}
          >
            <Text style={styles.secondaryBtnText}>Manage Apps ›</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F3F6FB' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#2563EB',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  backBtn: { paddingVertical: 4, paddingRight: 8 },
  backText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  headerTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '800' },
  headerSub: { color: '#DBEAFE', fontSize: 12, marginTop: 1 },
  content: { padding: 14, paddingBottom: 32 },
  heroCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  avatar: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  heroName: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  heroModel: { fontSize: 13, color: '#64748B', marginTop: 3 },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 12,
  },
  pill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  pillText: { fontSize: 12, fontWeight: '700' },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A', marginBottom: 8 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 11,
  },
  borderTop: { borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  rowLabel: { fontSize: 13.5, fontWeight: '600', color: '#64748B' },
  rowValue: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
    maxWidth: '58%',
    textAlign: 'right',
  },
  actionsRow: { gap: 10, marginTop: 4 },
  primaryBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 14.5, fontWeight: '800' },
  secondaryBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
  secondaryBtnText: { color: '#1E293B', fontSize: 14, fontWeight: '700' },
});
