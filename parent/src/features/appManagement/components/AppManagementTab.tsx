import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import Icon from 'react-native-vector-icons/Ionicons';
import { ChildAppItem } from '../../../types/app.types';
import { RootStackParamList } from '../../../types/navigation';

interface Props {
  apps: ChildAppItem[];
  onSelectApp: (app: ChildAppItem) => void;
}

export const AppManagementTab: React.FC<Props> = ({ apps, onSelectApp }) => {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const alwaysAllowedApps = apps.filter(a => a.isAlwaysAllowed);
  const blockedApps = apps.filter(a => a.status === 'block');

  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.container}
    >
      {/* App Limits Card */}
      <Text style={styles.sectionTitle}>App Limits</Text>
      <View style={styles.card}>
        <View style={styles.illustrationCircle}>
          <Icon name="phone-portrait-outline" size={32} color="#6366F1" />
        </View>
        <Text style={styles.cardDescription}>
          Apps are restricted after reaching the limit or during scheduled
          downtime
        </Text>
        <TouchableOpacity
          style={styles.primaryBtn}
          onPress={() => navigation.navigate('AppLimits')}
        >
          <Text style={styles.primaryBtnText}>Add Limit</Text>
        </TouchableOpacity>
      </View>

      {/* Always Allowed Section */}
      <View style={styles.sectionHeaderRow}>
        <Text style={styles.sectionTitle}>Always Allowed</Text>
        <TouchableOpacity
          onPress={() =>
            navigation.navigate('ChooseApps', { selectionMode: 'multiple' })
          }
        >
          <Text style={styles.addLink}>Add +</Text>
        </TouchableOpacity>
      </View>
      <Text style={styles.sectionSubtitle}>
        Apps that are added to "Always Allowed" are always available to use.
      </Text>

      <View style={styles.listCard}>
        {alwaysAllowedApps.map((app, index) => (
          <TouchableOpacity
            key={app.id}
            style={[
              styles.appRow,
              index !== alwaysAllowedApps.length - 1 && styles.rowDivider,
            ]}
            onPress={() => onSelectApp(app)}
          >
            <View style={[styles.appIcon, { backgroundColor: app.iconBg }]}>
              <Icon name={app.iconName} size={20} color="#FFF" />
            </View>
            <Text style={styles.appName}>{app.name}</Text>
            <Icon name="chevron-forward" size={18} color="#9CA3AF" />
          </TouchableOpacity>
        ))}
      </View>

      {/* App Blocker Section */}
      <Text style={[styles.sectionTitle, { marginTop: 20 }]}>App Blocker</Text>
      <View style={styles.listCard}>
        {blockedApps.length === 0 ? (
          <Text style={styles.emptyText}>No blocked apps yet</Text>
        ) : (
          blockedApps.map((app, index) => (
            <TouchableOpacity
              key={app.id}
              style={[
                styles.appRow,
                index !== blockedApps.length - 1 && styles.rowDivider,
              ]}
              onPress={() => onSelectApp(app)}
            >
              <View style={[styles.appIcon, { backgroundColor: app.iconBg }]}>
                <Icon name={app.iconName} size={20} color="#FFF" />
              </View>
              <Text style={styles.appName}>{app.name}</Text>
              <Icon name="ban" size={18} color="#DC2626" />
            </TouchableOpacity>
          ))
        )}
      </View>
    </ScrollView>
  );
};

export default AppManagementTab;

const styles = StyleSheet.create({
  container: { paddingBottom: 32 },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#111827',
    marginBottom: 8,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 20,
  },
  addLink: { fontSize: 15, fontWeight: '600', color: '#2563EB' },
  sectionSubtitle: { fontSize: 13, color: '#6B7280', marginBottom: 10 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
  },
  illustrationCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  cardDescription: {
    textAlign: 'center',
    color: '#6B7280',
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 16,
  },
  primaryBtn: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 28,
    paddingVertical: 10,
    borderRadius: 22,
  },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '600', fontSize: 14 },
  listCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingHorizontal: 14,
  },
  appRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
  },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  appIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  appName: { flex: 1, fontSize: 15, fontWeight: '500', color: '#1F2937' },
  emptyText: { paddingVertical: 18, textAlign: 'center', color: '#9CA3AF' },
});
