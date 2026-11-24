import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import { ChildAppItem } from '../types/appManagement.types';
import { StatusBadgeIcon } from './StatusBadgeIcon';

interface Props {
  apps: ChildAppItem[];
  onSelectApp: (app: ChildAppItem) => void;
}

export const ApplicationsTab: React.FC<Props> = ({ apps, onSelectApp }) => {
  const [searchQuery, setSearchQuery] = useState('');

  const filteredApps = useMemo(() => {
    return apps.filter(app =>
      app.name.toLowerCase().includes(searchQuery.toLowerCase()),
    );
  }, [apps, searchQuery]);

  const categories = ['Recently Added', 'Business'] as const;

  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.container}
    >
      {/* Search Bar */}
      <View style={styles.searchBox}>
        <Icon name="search" size={18} color="#9CA3AF" />
        <TextInput
          style={styles.searchInput}
          placeholder="Search"
          placeholderTextColor="#9CA3AF"
          value={searchQuery}
          onChangeText={setSearchQuery}
        />
      </View>

      {categories.map(category => {
        const categoryApps = filteredApps.filter(a => a.category === category);
        if (categoryApps.length === 0) return null;

        return (
          <View key={category} style={styles.categoryBlock}>
            <Text style={styles.categoryTitle}>{category}</Text>
            <View style={styles.listCard}>
              {categoryApps.map((app, index) => (
                <TouchableOpacity
                  key={app.id}
                  style={[
                    styles.appRow,
                    index !== categoryApps.length - 1 && styles.rowDivider,
                  ]}
                  onPress={() => onSelectApp(app)}
                >
                  {/* Allow / Block / Partial Status Icon */}
                  <StatusBadgeIcon status={app.status} />

                  {/* App Icon */}
                  <View
                    style={[styles.appIcon, { backgroundColor: app.iconBg }]}
                  >
                    <Icon name={app.iconName} size={20} color="#FFF" />
                  </View>

                  {/* App Name */}
                  <Text style={styles.appName} numberOfLines={1}>
                    {app.name}
                  </Text>

                  {/* Right Side Timestamp or Infinity Icon */}
                  {app.isAlwaysAllowed ? (
                    <Icon
                      name="infinite"
                      size={20}
                      color="#16A34A"
                      style={{ marginRight: 4 }}
                    />
                  ) : app.lastUsedText ? (
                    <Text style={styles.timeText}>{app.lastUsedText}</Text>
                  ) : null}

                  <Icon name="chevron-forward" size={16} color="#9CA3AF" />
                </TouchableOpacity>
              ))}
            </View>
          </View>
        );
      })}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { paddingBottom: 32 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EAECEF',
    borderRadius: 22,
    paddingHorizontal: 14,
    height: 42,
    marginBottom: 16,
  },
  searchInput: {
    flex: 1,
    marginLeft: 8,
    fontSize: 15,
    color: '#111827',
  },
  categoryBlock: { marginBottom: 18 },
  categoryTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#374151',
    marginBottom: 8,
  },
  listCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingHorizontal: 12,
  },
  appRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
  },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  appIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  appName: {
    flex: 1,
    fontSize: 15,
    fontWeight: '500',
    color: '#1F2937',
  },
  timeText: {
    fontSize: 12,
    color: '#9CA3AF',
    marginRight: 4,
  },
});
