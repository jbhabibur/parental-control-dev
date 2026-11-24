import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  SafeAreaView,
  ScrollView,
  Switch,
  Alert,
} from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import { MOCK_APPS } from '../data/mockApps';
import {
  ChildAppItem,
  DayScheduleOption,
  LimitTypeOption,
} from '../types/app.types';

const DAYS_OF_WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TIME_OPTIONS = ['30 m', '1 h', '1 h 30 m', '2 h', '3 h'];

export const AppLimitsScreen = ({ route, navigation }: any) => {
  const preselectedApp: ChildAppItem | undefined = route?.params?.app;

  const [remark, setRemark] = useState('');
  const [limitType, setLimitType] = useState<LimitTypeOption>('total');
  const [daySchedule, setDaySchedule] = useState<DayScheduleOption>('everyday');
  const [customDays, setCustomDays] = useState<string[]>([
    'Mon',
    'Tue',
    'Wed',
    'Thu',
    'Fri',
  ]);
  const [selectedTimeLabel, setSelectedTimeLabel] = useState('1 h');
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [geofenceEnabled, setGeofenceEnabled] = useState(false);
  const [selectedAppIds, setSelectedAppIds] = useState<string[]>(
    preselectedApp ? [preselectedApp.id] : ['2'],
  );

  const selectedApps = MOCK_APPS.filter(a => selectedAppIds.includes(a.id));

  const toggleCustomDay = (day: string) => {
    setCustomDays(prev =>
      prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day],
    );
  };

  const removeApp = (id: string) => {
    setSelectedAppIds(prev => prev.filter(item => item !== id));
  };

  const openChooseApps = () => {
    navigation.navigate('ChooseApps', {
      selectedIds: selectedAppIds,
      selectionMode: 'multiple',
      onConfirm: (updatedIds: string[]) => {
        setSelectedAppIds(updatedIds);
      },
    });
  };

  const handleDone = () => {
    if (selectedAppIds.length === 0) {
      Alert.alert('Select App', 'Please add at least one app.');
      return;
    }

    Alert.alert(
      'App Limit Saved',
      `Limit: ${limitType}\nTime: ${selectedTimeLabel}\nGeofence: ${
        geofenceEnabled ? 'ON' : 'OFF'
      }\nApps: ${selectedAppIds.length}`,
      [{ text: 'OK', onPress: () => navigation.goBack() }],
    );
  };

  const renderRadio = (isSelected: boolean) =>
    isSelected ? (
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
        <Text style={styles.headerTitle}>App Limits</Text>
        <TouchableOpacity onPress={handleDone}>
          <Text style={styles.doneBtnText}>Done</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.container}
      >
        {/* 1. Remark Card */}
        <View style={styles.remarkCard}>
          <Text style={styles.remarkLabel}>Remark</Text>
          <TextInput
            style={styles.remarkInput}
            placeholder="Optional"
            placeholderTextColor="#9CA3AF"
            value={remark}
            onChangeText={setRemark}
            textAlign="right"
          />
        </View>

        {/* 2. Limit Type */}
        <Text style={styles.sectionLabel}>Limit Type</Text>
        <View style={styles.card}>
          <TouchableOpacity
            style={[styles.optionRow, styles.rowDivider]}
            onPress={() => setLimitType('total')}
          >
            <View style={styles.optionTextContainer}>
              <Text style={styles.optionTitle}>Total Time Limit</Text>
              <Text style={styles.optionDesc}>
                Limit the total daily usage for the selected apps. Once the time
                is up, your approval is needed for more time.
              </Text>
            </View>
            {renderRadio(limitType === 'total')}
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.optionRow, styles.rowDivider]}
            onPress={() => setLimitType('individual')}
          >
            <View style={styles.optionTextContainer}>
              <Text style={styles.optionTitle}>Individual App Limits</Text>
              <Text style={styles.optionDesc}>
                Set a custom time limit for each selected app. Approval is
                required when an app's time is up.
              </Text>
            </View>
            {renderRadio(limitType === 'individual')}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.optionRow}
            onPress={() => setLimitType('downtime')}
          >
            <View style={styles.optionTextContainer}>
              <Text style={styles.optionTitle}>Downtime</Text>
              <Text style={styles.optionDesc}>
                Schedule a downtime, during which access to the app requires
                your permission.
              </Text>
            </View>
            {renderRadio(limitType === 'downtime')}
          </TouchableOpacity>
        </View>

        {/* 3. Customize Days */}
        <Text style={styles.sectionLabel}>Customize Days</Text>
        <View style={styles.card}>
          <TouchableOpacity
            style={[styles.dayOptionRow, styles.rowDivider]}
            onPress={() => setDaySchedule('everyday')}
          >
            <Text style={styles.dayOptionTitle}>Every day</Text>
            {renderRadio(daySchedule === 'everyday')}
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.dayOptionRow, styles.rowDivider]}
            onPress={() => setDaySchedule('weekdays')}
          >
            <Text style={styles.dayOptionTitle}>Monday to Friday</Text>
            {renderRadio(daySchedule === 'weekdays')}
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.dayOptionRow, styles.rowDivider]}
            onPress={() => setDaySchedule('weekends')}
          >
            <Text style={styles.dayOptionTitle}>Saturday and Sunday</Text>
            {renderRadio(daySchedule === 'weekends')}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.dayOptionRow}
            onPress={() => setDaySchedule('custom')}
          >
            <Text style={styles.dayOptionTitle}>Customize</Text>
            {renderRadio(daySchedule === 'custom')}
          </TouchableOpacity>

          {daySchedule === 'custom' && (
            <View style={styles.customDaysRow}>
              {DAYS_OF_WEEK.map(day => {
                const active = customDays.includes(day);
                return (
                  <TouchableOpacity
                    key={day}
                    style={[styles.dayPill, active && styles.activeDayPill]}
                    onPress={() => toggleCustomDay(day)}
                  >
                    <Text
                      style={[
                        styles.dayPillText,
                        active && styles.activeDayPillText,
                      ]}
                    >
                      {day}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>

        {/* 4. Time Card (matches Pic 2: "Time   1 h >") */}
        <View style={styles.card}>
          <TouchableOpacity
            style={styles.timeRow}
            onPress={() => setShowTimePicker(prev => !prev)}
          >
            <Text style={styles.dayOptionTitle}>
              {limitType === 'downtime' ? 'Schedule Time' : 'Time'}
            </Text>
            <View style={styles.timeRight}>
              <Text style={styles.timeValueText}>
                {limitType === 'downtime' ? '21:00 - 07:00' : selectedTimeLabel}
              </Text>
              <Icon name="chevron-forward" size={18} color="#9CA3AF" />
            </View>
          </TouchableOpacity>

          {showTimePicker && limitType !== 'downtime' && (
            <View style={styles.presetRow}>
              {TIME_OPTIONS.map(opt => {
                const active = selectedTimeLabel === opt;
                return (
                  <TouchableOpacity
                    key={opt}
                    style={[
                      styles.presetChip,
                      active && styles.activePresetChip,
                    ]}
                    onPress={() => {
                      setSelectedTimeLabel(opt);
                      setShowTimePicker(false);
                    }}
                  >
                    <Text
                      style={[
                        styles.presetText,
                        active && styles.activePresetText,
                      ]}
                    >
                      {opt}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>

        {/* 5. Geofence Section */}
        <Text style={styles.sectionLabel}>Geofence</Text>
        <View style={styles.card}>
          <View style={styles.geofenceRow}>
            <Text style={styles.dayOptionTitle}>Geofence Area</Text>
            <Switch
              value={geofenceEnabled}
              onValueChange={setGeofenceEnabled}
              trackColor={{ false: '#D1D5DB', true: '#93C5FD' }}
              thumbColor={geofenceEnabled ? '#2563EB' : '#FFFFFF'}
            />
          </View>
        </View>
        <Text style={styles.helperText}>
          Turn on "Geofence Area" to apply the limit in the specific area.
        </Text>

        {/* 6. Apps List & Add Apps Button (matches Pic 2) */}
        <Text style={styles.sectionLabel}>Apps</Text>
        <View style={styles.card}>
          {selectedApps.map(app => (
            <View
              key={app.id}
              style={[styles.selectedAppRow, styles.rowDivider]}
            >
              <TouchableOpacity
                style={styles.minusBtn}
                onPress={() => removeApp(app.id)}
              >
                <Icon name="remove-circle" size={22} color="#EF4444" />
              </TouchableOpacity>

              <View style={[styles.appIcon, { backgroundColor: app.iconBg }]}>
                <Icon name={app.iconName} size={18} color="#FFF" />
              </View>

              <Text style={styles.appName}>{app.name}</Text>
            </View>
          ))}

          <TouchableOpacity style={styles.addAppsBtn} onPress={openChooseApps}>
            <Text style={styles.addAppsText}>Add Apps</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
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
  doneBtnText: { fontSize: 16, fontWeight: '700', color: '#111827' },
  container: { paddingHorizontal: 16, paddingBottom: 40 },
  remarkCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginBottom: 18,
  },
  remarkLabel: { fontSize: 16, fontWeight: '600', color: '#111827' },
  remarkInput: {
    flex: 1,
    fontSize: 15,
    color: '#374151',
    marginLeft: 16,
    paddingVertical: 4,
  },
  sectionLabel: {
    fontSize: 15,
    fontWeight: '600',
    color: '#6B7280',
    marginBottom: 8,
    marginLeft: 4,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingHorizontal: 16,
    marginBottom: 18,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
  },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  optionTextContainer: { flex: 1, paddingRight: 14 },
  optionTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111827',
    marginBottom: 4,
  },
  optionDesc: { fontSize: 13, color: '#6B7280', lineHeight: 18 },
  uncheckedCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: '#D1D5DB',
  },
  dayOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 16,
  },
  dayOptionTitle: { fontSize: 16, fontWeight: '500', color: '#111827' },
  customDaysRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 16,
    paddingTop: 4,
  },
  dayPill: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeDayPill: { backgroundColor: '#2563EB' },
  dayPillText: { fontSize: 12, fontWeight: '600', color: '#4B5563' },
  activeDayPillText: { color: '#FFFFFF' },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 16,
  },
  timeRight: { flexDirection: 'row', alignItems: 'center' },
  timeValueText: { fontSize: 15, color: '#6B7280', marginRight: 4 },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingBottom: 14,
  },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
  },
  activePresetChip: { backgroundColor: '#2563EB' },
  presetText: { fontSize: 13, fontWeight: '600', color: '#374151' },
  activePresetText: { color: '#FFFFFF' },
  geofenceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  helperText: {
    fontSize: 13,
    color: '#6B7280',
    marginTop: -10,
    marginBottom: 18,
    marginLeft: 4,
    lineHeight: 18,
  },
  selectedAppRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
  },
  minusBtn: { marginRight: 12 },
  appIcon: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  appName: { flex: 1, fontSize: 15, fontWeight: '500', color: '#1F2937' },
  addAppsBtn: {
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addAppsText: { fontSize: 16, fontWeight: '600', color: '#2563EB' },
});
