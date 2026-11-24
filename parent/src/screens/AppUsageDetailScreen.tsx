import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  SafeAreaView,
  ScrollView,
  Alert,
} from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import { ChildAppItem, UsageRangeFilter } from '../types/app.types';

const FILTER_OPTIONS: UsageRangeFilter[] = [
  'Today',
  'Yesterday',
  'Last 7 Days',
  '15 Days',
  '30 Days',
  'Custom',
];

const formatDuration = (sec: number) => {
  if (sec === 0) return '0 s';
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins} min`;
};

export const AppUsageDetailScreen = ({ route, navigation }: any) => {
  const { app }: { app: ChildAppItem } = route.params;
  const [selectedRange, setSelectedRange] =
    useState<UsageRangeFilter>('Last 7 Days');

  const currentMetrics = app.usageByRange[selectedRange];
  const maxChartMinutes = Math.max(
    ...currentMetrics.weeklyChart.map(d => d.minutes),
    2,
  );

  const handleRangePress = (range: UsageRangeFilter) => {
    if (range === 'Custom') {
      Alert.alert(
        'Custom Date Range',
        'Select start and end date picker here.',
      );
    }
    setSelectedRange(range);
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Top Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Icon name="arrow-back" size={24} color="#111827" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>App Usages</Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.container}
      >
        <Text style={styles.updatedText}>Updated: Today 6:05 PM</Text>

        {/* Time Filter Chips: Today, Yesterday, Last 7 Days, 15 Days, 30 Days, Custom */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.filterScroll}
        >
          {FILTER_OPTIONS.map(range => {
            const isActive = selectedRange === range;
            return (
              <TouchableOpacity
                key={range}
                style={[styles.filterChip, isActive && styles.activeFilterChip]}
                onPress={() => handleRangePress(range)}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    isActive && styles.activeFilterChipText,
                  ]}
                >
                  {range}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Usage Summary & Bar Chart */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionLabel}>App Usage</Text>
          <TouchableOpacity>
            <Text style={styles.moreLink}>More</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <Text style={styles.bigUsageText}>
            {formatDuration(currentMetrics.totalSeconds)}
          </Text>
          <View style={styles.compareRow}>
            <Text style={styles.compareLabel}>Compared with last week: </Text>
            <Icon name="arrow-down-circle" size={15} color="#16A34A" />
            <Text style={styles.compareValue}>
              {' '}
              {formatDuration(currentMetrics.comparedLastWeekSeconds)}
            </Text>
          </View>

          {/* 7-Day Bar Chart */}
          <View style={styles.chartWrapper}>
            <View style={styles.barsArea}>
              {currentMetrics.weeklyChart.map((item, idx) => {
                const heightPercent = (item.minutes / maxChartMinutes) * 100;
                return (
                  <View key={idx} style={styles.barColumn}>
                    <View style={styles.barTrack}>
                      <View
                        style={[
                          styles.barFill,
                          { height: `${Math.max(heightPercent, 4)}%` },
                        ]}
                      />
                    </View>
                    <Text style={styles.dayLabel}>{item.day}</Text>
                  </View>
                );
              })}
            </View>
            <View style={styles.yAxisLabels}>
              <Text style={styles.axisText}>{maxChartMinutes} min</Text>
              <Text style={styles.axisText}>0 min</Text>
            </View>
          </View>

          <View style={styles.divider} />

          <View style={styles.metricRow}>
            <Text style={styles.metricLabel}>Daily Average</Text>
            <Text style={styles.metricValue}>
              {formatDuration(currentMetrics.dailyAverageSeconds)}
            </Text>
          </View>

          <View style={styles.metricRow}>
            <Text style={styles.metricLabel}>Notification of this week</Text>
            <Text style={styles.metricValue}>
              {currentMetrics.notificationsCount} received
            </Text>
          </View>

          <View style={[styles.metricRow, { borderBottomWidth: 0 }]}>
            <Text style={styles.metricLabel}>Cellular Data Usage</Text>
            <Text style={styles.metricValue}>
              {currentMetrics.cellularDataBytes}
            </Text>
          </View>
        </View>

        {/* App Limits -> Navigates to Global AppLimitsScreen */}
        <Text style={styles.sectionLabel}>App Limits</Text>
        <TouchableOpacity
          style={styles.scheduleCard}
          onPress={() => navigation.navigate('AppLimits', { app })}
        >
          <Icon name="add-circle" size={22} color="#2563EB" />
          <Text style={styles.scheduleText}>Add Schedule</Text>
        </TouchableOpacity>

        {/* App Information */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionLabel}>App information</Text>
          <TouchableOpacity>
            <Text style={styles.moreLink}>Details</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <View style={styles.appInfoHeader}>
            <View style={[styles.appIcon, { backgroundColor: app.iconBg }]}>
              <Icon name={app.iconName} size={22} color="#FFF" />
            </View>
            <Text style={styles.infoAppName}>{app.name}</Text>
          </View>

          <View style={styles.metricRow}>
            <Text style={styles.metricLabel}>Version</Text>
            <Text style={styles.metricValue}>{app.version}</Text>
          </View>

          <View style={styles.metricRow}>
            <Text style={styles.metricLabel}>Category</Text>
            <Text style={styles.metricValue}>{app.category}</Text>
          </View>

          <View style={[styles.metricRow, { borderBottomWidth: 0 }]}>
            <Text style={styles.metricLabel}>Age Rating</Text>
            <Text style={styles.metricValue}>{app.ageRating}</Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

export default AppUsageDetailScreen;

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
  container: { paddingHorizontal: 16, paddingBottom: 32 },
  updatedText: {
    textAlign: 'center',
    fontSize: 12,
    color: '#6B7280',
    marginBottom: 12,
  },
  filterScroll: { marginBottom: 16 },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 18,
    backgroundColor: '#E5E7EB',
    marginRight: 8,
  },
  activeFilterChip: { backgroundColor: '#2563EB' },
  filterChipText: { fontSize: 13, fontWeight: '600', color: '#4B5563' },
  activeFilterChipText: { color: '#FFFFFF' },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  sectionLabel: {
    fontSize: 15,
    fontWeight: '600',
    color: '#4B5563',
    marginBottom: 8,
  },
  moreLink: { fontSize: 14, color: '#2563EB', fontWeight: '500' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 18,
  },
  bigUsageText: { fontSize: 28, fontWeight: '700', color: '#111827' },
  compareRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  compareLabel: { fontSize: 13, color: '#6B7280' },
  compareValue: { fontSize: 13, fontWeight: '600', color: '#16A34A' },
  chartWrapper: {
    flexDirection: 'row',
    height: 110,
    marginTop: 18,
    marginBottom: 10,
  },
  barsArea: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'flex-end',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    paddingBottom: 6,
  },
  barColumn: { alignItems: 'center' },
  barTrack: {
    width: 14,
    height: 75,
    backgroundColor: '#F3F4F6',
    borderRadius: 7,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  barFill: { width: '100%', backgroundColor: '#3B82F6', borderRadius: 7 },
  dayLabel: { fontSize: 11, color: '#9CA3AF', marginTop: 4 },
  yAxisLabels: {
    justifyContent: 'space-between',
    paddingLeft: 8,
    paddingBottom: 18,
  },
  axisText: { fontSize: 11, color: '#9CA3AF' },
  divider: { height: 1, backgroundColor: '#F3F4F6', marginVertical: 10 },
  metricRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  metricLabel: { fontSize: 14, color: '#374151', fontWeight: '500' },
  metricValue: { fontSize: 14, color: '#6B7280' },
  scheduleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingVertical: 16,
    marginBottom: 18,
  },
  scheduleText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#2563EB',
    marginLeft: 8,
  },
  appInfoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  appIcon: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  infoAppName: { fontSize: 16, fontWeight: '600', color: '#111827' },
});
