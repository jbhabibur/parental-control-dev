import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  SafeAreaView,
  ScrollView,
} from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import { MOCK_APPS } from '../data/mockApps';

export const ChooseAppsScreen = ({ route, navigation }: any) => {
  const initialSelectedIds: string[] = route?.params?.selectedIds || [];
  const selectionMode: 'single' | 'multiple' =
    route?.params?.selectionMode || 'multiple';
  const onConfirm: ((ids: string[]) => void) | undefined =
    route?.params?.onConfirm;

  const [selectedIds, setSelectedIds] = useState<string[]>(initialSelectedIds);
  const [searchQuery, setSearchQuery] = useState('');

  const filteredApps = useMemo(() => {
    return MOCK_APPS.filter(app =>
      app.name.toLowerCase().includes(searchQuery.toLowerCase()),
    );
  }, [searchQuery]);

  const isAllSelected =
    filteredApps.length > 0 &&
    filteredApps.every(app => selectedIds.includes(app.id));

  const toggleSelectAll = () => {
    if (isAllSelected) {
      const filteredIds = filteredApps.map(a => a.id);
      setSelectedIds(prev => prev.filter(id => !filteredIds.includes(id)));
    } else {
      const merged = Array.from(
        new Set([...selectedIds, ...filteredApps.map(a => a.id)]),
      );
      setSelectedIds(merged);
    }
  };

  const toggleApp = (id: string) => {
    if (selectionMode === 'single') {
      setSelectedIds([id]);
      return;
    }
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id],
    );
  };

  const handleDone = () => {
    if (onConfirm) {
      onConfirm(selectedIds);
    }
    navigation.goBack();
  };

  const renderRadio = (checked: boolean) =>
    checked ? (
      <Icon name="checkmark-circle" size={24} color="#2563EB" />
    ) : (
      <View style={styles.uncheckedCircle} />
    );

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Top Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Icon name="arrow-back" size={24} color="#111827" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Choose Apps</Text>
        <TouchableOpacity onPress={handleDone}>
          <Text style={styles.doneText}>Done</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.body}>
        {/* Search Input */}
        <View style={styles.searchBox}>
          <Icon name="search" size={18} color="#9CA3AF" />
          <TextInput
            style={styles.searchInput}
            placeholder="Search"
            placeholderTextColor="#9CA3AF"
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Icon name="close-circle" size={18} color="#9CA3AF" />
            </TouchableOpacity>
          )}
        </View>

        {/* Flat All Apps List (No Categories) */}
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
        >
          <View style={styles.listCard}>
            {/* Select All option when in multiple mode */}
            {selectionMode === 'multiple' && (
              <TouchableOpacity
                style={[styles.appRow, styles.rowDivider]}
                onPress={toggleSelectAll}
              >
                {renderRadio(isAllSelected)}
                <Text
                  style={[
                    styles.appName,
                    { fontWeight: '600', marginLeft: 12 },
                  ]}
                >
                  All Apps ({selectedIds.length}/{MOCK_APPS.length})
                </Text>
              </TouchableOpacity>
            )}

            {filteredApps.map((app, index) => {
              const isChecked = selectedIds.includes(app.id);
              return (
                <TouchableOpacity
                  key={app.id}
                  style={[
                    styles.appRow,
                    index !== filteredApps.length - 1 && styles.rowDivider,
                  ]}
                  onPress={() => toggleApp(app.id)}
                >
                  {renderRadio(isChecked)}

                  <View
                    style={[styles.appIcon, { backgroundColor: app.iconBg }]}
                  >
                    <Icon name={app.iconName} size={20} color="#FFF" />
                  </View>

                  <Text style={styles.appName} numberOfLines={1}>
                    {app.name}
                  </Text>
                </TouchableOpacity>
              );
            })}

            {filteredApps.length === 0 && (
              <Text style={styles.emptyText}>No apps found</Text>
            )}
          </View>
        </ScrollView>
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
  doneText: { fontSize: 16, fontWeight: '700', color: '#2563EB' },
  body: { flex: 1, paddingHorizontal: 16 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EAECEF',
    borderRadius: 22,
    paddingHorizontal: 14,
    height: 44,
    marginBottom: 16,
  },
  searchInput: {
    flex: 1,
    marginLeft: 8,
    fontSize: 15,
    color: '#111827',
  },
  scrollContent: { paddingBottom: 32 },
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
  uncheckedCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: '#D1D5DB',
  },
  appIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 12,
    marginRight: 12,
  },
  appName: {
    flex: 1,
    fontSize: 15,
    fontWeight: '500',
    color: '#1F2937',
  },
  emptyText: {
    textAlign: 'center',
    paddingVertical: 24,
    color: '#9CA3AF',
    fontSize: 14,
  },
});
