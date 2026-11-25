import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  ScrollView,
  Switch,
  Modal,
  FlatList,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import { ChildAppItem, ChildDeviceItem } from './AppManagementScreen';
import { socket } from '../services/socketService';
import apiClient from '../api/client';

export type LimitType = 'TOTAL_TIME' | 'INDIVIDUAL_TIME' | 'DOWNTIME';
export type DayPreset =
  | 'EVERY_DAY'
  | 'MON_TO_FRI'
  | 'SAT_AND_SUN'
  | 'CUSTOMIZE';

export interface AppLimitRulePayload {
  id: string;
  remark: string;
  limitType: LimitType;
  dayPreset: DayPreset;
  customDays: string[];
  totalMinutes: number;
  individualLimits: Record<string, number>;
  downtimeStart: string;
  downtimeEnd: string;
  geofenceEnabled: boolean;
  geofenceName: string;
  geofenceRadiusMeters: number;
  apps: ChildAppItem[];
  targetPackages?: string[];
  isActive?: boolean;
}

type Props = NativeStackScreenProps<RootStackParamList, 'AppLimits'>;

const WEEK_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DURATION_OPTIONS = [15, 30, 45, 60, 90, 120, 180, 240];
const TIME_SLOTS = [
  '08:00 PM',
  '09:00 PM',
  '10:00 PM',
  '11:00 PM',
  '12:00 AM',
  '06:00 AM',
  '07:00 AM',
  '08:00 AM',
  '09:00 AM',
  '02:00 PM',
  '04:00 PM',
  '06:00 PM',
];

const formatMinutes = (mins: number) => {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h} h ${m} m`;
  if (h > 0) return `${h} h`;
  return `${m} m`;
};

const AppLimitsScreen: React.FC<Props> = ({ route, navigation }) => {
  const device = route.params?.device as ChildDeviceItem;
  const existingRule = route.params?.existingRule as
    | AppLimitRulePayload
    | undefined;

  const userApps = useMemo(
    () => (device?.installedApps || []).filter(app => !app.isSystemApp),
    [device?.installedApps],
  );

  // 1. Remark
  const [remark, setRemark] = useState(existingRule?.remark || '');

  // 2. Limit Type (Default: Total Time Limit)
  const [limitType, setLimitType] = useState<LimitType>(
    existingRule?.limitType || 'TOTAL_TIME',
  );

  // 3. Customize Days
  const [dayPreset, setDayPreset] = useState<DayPreset>(
    existingRule?.dayPreset || 'EVERY_DAY',
  );
  const [customDays, setCustomDays] = useState<string[]>(
    existingRule?.customDays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  );

  // 4. Time / Duration States
  const [totalMinutes, setTotalMinutes] = useState<number>(
    existingRule?.totalMinutes || 60,
  );
  const [individualLimits, setIndividualLimits] = useState<
    Record<string, number>
  >(existingRule?.individualLimits || {});
  const [downtimeStart, setDowntimeStart] = useState(
    existingRule?.downtimeStart || '10:00 PM',
  );
  const [downtimeEnd, setDowntimeEnd] = useState(
    existingRule?.downtimeEnd || '07:00 AM',
  );

  // 5. Geofence
  const [geofenceEnabled, setGeofenceEnabled] = useState<boolean>(
    existingRule?.geofenceEnabled || false,
  );
  const [geofenceName, setGeofenceName] = useState(
    existingRule?.geofenceName || 'Home / School Zone',
  );
  const [geofenceRadiusMeters, setGeofenceRadiusMeters] = useState<number>(
    existingRule?.geofenceRadiusMeters || 200,
  );

  // 6. Selected Apps (supports both pre-hydrated apps array and backend targetPackages)
  const [selectedApps, setSelectedApps] = useState<ChildAppItem[]>(() => {
    if (Array.isArray(existingRule?.apps) && existingRule.apps.length > 0) {
      return existingRule.apps;
    }
    if (Array.isArray(existingRule?.targetPackages)) {
      return userApps.filter(app =>
        existingRule.targetPackages!.includes(app.packageName),
      );
    }
    return [];
  });

  // Modals
  const [isAddAppsVisible, setIsAddAppsVisible] = useState(false);
  const [draftPackages, setDraftPackages] = useState<string[]>([]);
  const [durationTargetPkg, setDurationTargetPkg] = useState<
    'TOTAL' | string | null
  >(null);
  const [downtimePickerTarget, setDowntimePickerTarget] = useState<
    'START' | 'END' | null
  >(null);

  const toggleCustomDay = (day: string) => {
    setCustomDays(prev =>
      prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day],
    );
  };

  const openAddAppsModal = () => {
    setDraftPackages(selectedApps.map(a => a.packageName));
    setIsAddAppsVisible(true);
  };

  const toggleDraftPackage = (pkg: string) => {
    setDraftPackages(prev =>
      prev.includes(pkg) ? prev.filter(p => p !== pkg) : [...prev, pkg],
    );
  };

  const confirmAddApps = () => {
    const updatedApps = userApps.filter(app =>
      draftPackages.includes(app.packageName),
    );
    setSelectedApps(updatedApps);

    // Initialize default 60m for any newly added app in Individual mode
    setIndividualLimits(prev => {
      const next = { ...prev };
      updatedApps.forEach(app => {
        if (!next[app.packageName]) {
          next[app.packageName] = 60;
        }
      });
      return next;
    });

    setIsAddAppsVisible(false);
  };

  const removeApp = (packageName: string) => {
    setSelectedApps(prev =>
      prev.filter(app => app.packageName !== packageName),
    );
  };

  const handleDone = async () => {
    const targetPackages = selectedApps.map(a => a.packageName);
    const rulePayload: AppLimitRulePayload = {
      id: existingRule?.id || `limit_${Date.now()}`,
      remark: remark.trim(),
      limitType,
      dayPreset,
      customDays,
      totalMinutes,
      individualLimits,
      downtimeStart,
      downtimeEnd,
      geofenceEnabled,
      geofenceName: geofenceName.trim() || 'Geofence Zone',
      geofenceRadiusMeters,
      apps: selectedApps,
      targetPackages,
      isActive: true,
    };

    if (device?.id) {
      if (socket.connected) {
        socket.emit('parent:save_app_limits', {
          deviceId: device.id,
          rule: rulePayload,
        });
      } else {
        await apiClient
          .post(`/app-management/${device.id}/limits`, rulePayload)
          .catch(() => null);
      }
    }

    if (route.params?.onSaveRule) {
      route.params.onSaveRule(rulePayload);
    }

    navigation.goBack();
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.headerBtn}
        >
          <Text style={styles.backArrow}>←</Text>
        </TouchableOpacity>

        <Text style={styles.headerTitle}>App Limits</Text>

        <TouchableOpacity onPress={handleDone} style={styles.headerBtn}>
          <Text style={styles.doneText}>Done</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* 1. Remark Card */}
        <View style={styles.card}>
          <View style={styles.remarkRow}>
            <Text style={styles.remarkLabel}>Remark</Text>
            <TextInput
              style={styles.remarkInput}
              placeholder="Optional"
              placeholderTextColor="#9CA3AF"
              value={remark}
              onChangeText={setRemark}
            />
          </View>
        </View>

        {/* 2. Limit Type */}
        <Text style={styles.sectionLabel}>Limit Type</Text>
        <View style={styles.card}>
          {/* Option 1: Total Time Limit */}
          <TouchableOpacity
            style={styles.radioOptionRow}
            activeOpacity={0.7}
            onPress={() => setLimitType('TOTAL_TIME')}
          >
            <View style={styles.optionTextCol}>
              <Text style={styles.optionTitle}>Total Time Limit</Text>
              <Text style={styles.optionDesc}>
                Limit the total daily usage for the selected apps. Once the time
                is up, your approval is needed for more time.
              </Text>
            </View>
            <View
              style={[
                styles.radioCircle,
                limitType === 'TOTAL_TIME' && styles.radioCircleSelected,
              ]}
            >
              {limitType === 'TOTAL_TIME' && (
                <Text style={styles.checkMark}>✓</Text>
              )}
            </View>
          </TouchableOpacity>

          <View style={styles.divider} />

          {/* Option 2: Individual App Limits */}
          <TouchableOpacity
            style={styles.radioOptionRow}
            activeOpacity={0.7}
            onPress={() => setLimitType('INDIVIDUAL_TIME')}
          >
            <View style={styles.optionTextCol}>
              <Text style={styles.optionTitle}>Individual App Limits</Text>
              <Text style={styles.optionDesc}>
                Set a custom time limit for each selected app. Approval is
                required when an app's time is up.
              </Text>
            </View>
            <View
              style={[
                styles.radioCircle,
                limitType === 'INDIVIDUAL_TIME' && styles.radioCircleSelected,
              ]}
            >
              {limitType === 'INDIVIDUAL_TIME' && (
                <Text style={styles.checkMark}>✓</Text>
              )}
            </View>
          </TouchableOpacity>

          <View style={styles.divider} />

          {/* Option 3: Downtime */}
          <TouchableOpacity
            style={styles.radioOptionRow}
            activeOpacity={0.7}
            onPress={() => setLimitType('DOWNTIME')}
          >
            <View style={styles.optionTextCol}>
              <Text style={styles.optionTitle}>Downtime</Text>
              <Text style={styles.optionDesc}>
                Schedule a downtime, during which access to the app requires
                your permission.
              </Text>
            </View>
            <View
              style={[
                styles.radioCircle,
                limitType === 'DOWNTIME' && styles.radioCircleSelected,
              ]}
            >
              {limitType === 'DOWNTIME' && (
                <Text style={styles.checkMark}>✓</Text>
              )}
            </View>
          </TouchableOpacity>
        </View>

        {/* 3. Customize Days (Calendar Schedule) */}
        <Text style={styles.sectionLabel}>Customize Days</Text>
        <View style={styles.card}>
          {(
            [
              { key: 'EVERY_DAY', label: 'Every day' },
              { key: 'MON_TO_FRI', label: 'Monday to Friday' },
              { key: 'SAT_AND_SUN', label: 'Saturday and Sunday' },
              { key: 'CUSTOMIZE', label: 'Customize' },
            ] as { key: DayPreset; label: string }[]
          ).map((item, idx) => (
            <View key={item.key}>
              {idx > 0 && <View style={styles.divider} />}
              <TouchableOpacity
                style={styles.dayRow}
                activeOpacity={0.7}
                onPress={() => setDayPreset(item.key)}
              >
                <Text style={styles.dayLabel}>{item.label}</Text>
                <View
                  style={[
                    styles.radioCircle,
                    dayPreset === item.key && styles.radioCircleSelected,
                  ]}
                >
                  {dayPreset === item.key && (
                    <Text style={styles.checkMark}>✓</Text>
                  )}
                </View>
              </TouchableOpacity>
            </View>
          ))}

          {/* Calendar Day Pills shown when 'Customize' is selected */}
          {dayPreset === 'CUSTOMIZE' && (
            <View style={styles.calendarDaysRow}>
              {WEEK_DAYS.map(day => {
                const active = customDays.includes(day);
                return (
                  <TouchableOpacity
                    key={day}
                    style={[styles.dayPill, active && styles.dayPillActive]}
                    onPress={() => toggleCustomDay(day)}
                  >
                    <Text
                      style={[
                        styles.dayPillText,
                        active && styles.dayPillTextActive,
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

        {/* 4. Dynamic Time Configuration Card (Changes based on Limit Type) */}
        {limitType === 'TOTAL_TIME' && (
          <View style={[styles.card, { marginTop: 14 }]}>
            <TouchableOpacity
              style={styles.timeRow}
              activeOpacity={0.7}
              onPress={() => setDurationTargetPkg('TOTAL')}
            >
              <Text style={styles.timeLabel}>Time</Text>
              <View style={styles.timeValueRight}>
                <Text style={styles.timeValueText}>
                  {formatMinutes(totalMinutes)}
                </Text>
                <Text style={styles.chevron}>›</Text>
              </View>
            </TouchableOpacity>
          </View>
        )}

        {limitType === 'DOWNTIME' && (
          <>
            <Text style={styles.sectionLabel}>Downtime Schedule</Text>
            <View style={styles.card}>
              <TouchableOpacity
                style={styles.timeRow}
                onPress={() => setDowntimePickerTarget('START')}
              >
                <Text style={styles.timeLabel}>From (Start Time)</Text>
                <View style={styles.timeValueRight}>
                  <Text style={styles.timeValueText}>{downtimeStart}</Text>
                  <Text style={styles.chevron}>›</Text>
                </View>
              </TouchableOpacity>

              <View style={styles.divider} />

              <TouchableOpacity
                style={styles.timeRow}
                onPress={() => setDowntimePickerTarget('END')}
              >
                <Text style={styles.timeLabel}>To (End Time)</Text>
                <View style={styles.timeValueRight}>
                  <Text style={styles.timeValueText}>{downtimeEnd}</Text>
                  <Text style={styles.chevron}>›</Text>
                </View>
              </TouchableOpacity>
            </View>
          </>
        )}

        {/* 5. Geofence */}
        <Text style={styles.sectionLabel}>Geofence</Text>
        <View style={styles.card}>
          <View style={styles.geofenceHeaderRow}>
            <Text style={styles.timeLabel}>Geofence Area</Text>
            <Switch
              value={geofenceEnabled}
              onValueChange={setGeofenceEnabled}
              trackColor={{ false: '#D1D5DB', true: '#93C5FD' }}
              thumbColor={geofenceEnabled ? '#2563EB' : '#F9FAFB'}
            />
          </View>

          {geofenceEnabled && (
            <View style={styles.geofenceDetails}>
              <View style={styles.divider} />
              <View style={styles.geoInputRow}>
                <Text style={styles.geoFieldLabel}>Zone Name</Text>
                <TextInput
                  style={styles.geoTextInput}
                  value={geofenceName}
                  onChangeText={setGeofenceName}
                  placeholder="e.g. Home / School"
                  placeholderTextColor="#9CA3AF"
                />
              </View>

              <View style={styles.geoRadiusRow}>
                <Text style={styles.geoFieldLabel}>Radius</Text>
                <View style={styles.radiusChips}>
                  {[100, 200, 500, 1000].map(r => (
                    <TouchableOpacity
                      key={r}
                      style={[
                        styles.radiusChip,
                        geofenceRadiusMeters === r && styles.radiusChipActive,
                      ]}
                      onPress={() => setGeofenceRadiusMeters(r)}
                    >
                      <Text
                        style={[
                          styles.radiusChipText,
                          geofenceRadiusMeters === r &&
                            styles.radiusChipTextActive,
                        ]}
                      >
                        {r}m
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>
          )}
        </View>
        <Text style={styles.helperCaption}>
          Turn on "Geofence Area" to apply the limit in the specific area.
        </Text>

        {/* 6. Category and App */}
        <Text style={styles.sectionLabel}>Category and App</Text>
        <View style={styles.card}>
          {selectedApps.map((app, index) => (
            <View key={app.packageName}>
              {index > 0 && <View style={styles.divider} />}
              <View style={styles.selectedAppRow}>
                {/* Red Minus Remove Button */}
                <TouchableOpacity
                  style={styles.redMinusBtn}
                  onPress={() => removeApp(app.packageName)}
                >
                  <Text style={styles.redMinusText}>−</Text>
                </TouchableOpacity>

                {/* App Icon */}
                <View style={styles.appIconBox}>
                  <Text style={styles.appIconLetter}>
                    {app.appName ? app.appName.charAt(0).toUpperCase() : '?'}
                  </Text>
                </View>

                {/* App Name */}
                <Text style={styles.selectedAppName} numberOfLines={1}>
                  {app.appName}
                </Text>

                {/* Per-App Time Selector when Individual App Limits is selected */}
                {limitType === 'INDIVIDUAL_TIME' && (
                  <TouchableOpacity
                    style={styles.individualTimeBadge}
                    onPress={() => setDurationTargetPkg(app.packageName)}
                  >
                    <Text style={styles.individualTimeText}>
                      {formatMinutes(individualLimits[app.packageName] || 60)} ›
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          ))}

          {selectedApps.length > 0 && <View style={styles.divider} />}

          <TouchableOpacity
            style={styles.addAppsBtn}
            activeOpacity={0.7}
            onPress={openAddAppsModal}
          >
            <Text style={styles.addAppsBtnText}>Add Apps</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* ========================================== */}
      {/* MODAL A: ADD APPS SELECTOR                 */}
      {/* ========================================== */}
      <Modal
        visible={isAddAppsVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setIsAddAppsVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.bottomSheet}>
            <Text style={styles.sheetTitle}>Add Apps</Text>

            <View style={styles.sheetListBox}>
              <FlatList
                data={userApps}
                keyExtractor={item => item.packageName}
                showsVerticalScrollIndicator={false}
                renderItem={({ item }) => {
                  const checked = draftPackages.includes(item.packageName);
                  return (
                    <TouchableOpacity
                      style={styles.modalAppRow}
                      onPress={() => toggleDraftPackage(item.packageName)}
                    >
                      <View
                        style={[
                          styles.radioCircle,
                          checked && styles.radioCircleSelected,
                        ]}
                      >
                        {checked && <Text style={styles.checkMark}>✓</Text>}
                      </View>
                      <View style={styles.appIconBox}>
                        <Text style={styles.appIconLetter}>
                          {item.appName.charAt(0).toUpperCase()}
                        </Text>
                      </View>
                      <Text style={styles.modalAppName} numberOfLines={1}>
                        {item.appName}
                      </Text>
                    </TouchableOpacity>
                  );
                }}
              />
            </View>

            <TouchableOpacity
              style={[
                styles.okBtn,
                draftPackages.length > 0 && styles.okBtnActive,
              ]}
              onPress={confirmAddApps}
            >
              <Text style={styles.okBtnText}>
                OK{draftPackages.length > 0 ? ` (${draftPackages.length})` : ''}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setIsAddAppsVisible(false)}
            >
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ========================================== */}
      {/* MODAL B: TIME DURATION PICKER              */}
      {/* ========================================== */}
      <Modal
        visible={Boolean(durationTargetPkg)}
        animationType="fade"
        transparent
        onRequestClose={() => setDurationTargetPkg(null)}
      >
        <View style={styles.centerBackdrop}>
          <View style={styles.pickerCard}>
            <Text style={styles.pickerTitle}>Select Daily Limit</Text>
            <View style={styles.durationGrid}>
              {DURATION_OPTIONS.map(mins => (
                <TouchableOpacity
                  key={mins}
                  style={styles.durationChip}
                  onPress={() => {
                    if (durationTargetPkg === 'TOTAL') {
                      setTotalMinutes(mins);
                    } else if (durationTargetPkg) {
                      setIndividualLimits(prev => ({
                        ...prev,
                        [durationTargetPkg]: mins,
                      }));
                    }
                    setDurationTargetPkg(null);
                  }}
                >
                  <Text style={styles.durationChipText}>
                    {formatMinutes(mins)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setDurationTargetPkg(null)}
            >
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ========================================== */}
      {/* MODAL C: DOWNTIME START / END PICKER       */}
      {/* ========================================== */}
      <Modal
        visible={Boolean(downtimePickerTarget)}
        animationType="fade"
        transparent
        onRequestClose={() => setDowntimePickerTarget(null)}
      >
        <View style={styles.centerBackdrop}>
          <View style={styles.pickerCard}>
            <Text style={styles.pickerTitle}>
              {downtimePickerTarget === 'START'
                ? 'Select Start Time'
                : 'Select End Time'}
            </Text>
            <View style={styles.durationGrid}>
              {TIME_SLOTS.map(slot => (
                <TouchableOpacity
                  key={slot}
                  style={styles.durationChip}
                  onPress={() => {
                    if (downtimePickerTarget === 'START') {
                      setDowntimeStart(slot);
                    } else {
                      setDowntimeEnd(slot);
                    }
                    setDowntimePickerTarget(null);
                  }}
                >
                  <Text style={styles.durationChipText}>{slot}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setDowntimePickerTarget(null)}
            >
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F3F4F6',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  headerBtn: {
    padding: 4,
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
    marginLeft: 12,
  },
  doneText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#2563EB',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 36,
  },
  sectionLabel: {
    fontSize: 13.5,
    fontWeight: '500',
    color: '#6B7280',
    marginTop: 18,
    marginBottom: 8,
    marginLeft: 4,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  remarkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  remarkLabel: {
    fontSize: 15.5,
    fontWeight: '500',
    color: '#111827',
  },
  remarkInput: {
    flex: 1,
    textAlign: 'right',
    fontSize: 15,
    color: '#111827',
    marginLeft: 16,
    paddingVertical: 4,
  },
  radioOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
  },
  optionTextCol: {
    flex: 1,
    marginRight: 14,
  },
  optionTitle: {
    fontSize: 15.5,
    fontWeight: '600',
    color: '#111827',
    marginBottom: 4,
  },
  optionDesc: {
    fontSize: 12.5,
    color: '#6B7280',
    lineHeight: 17,
  },
  radioCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: '#D1D5DB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioCircleSelected: {
    backgroundColor: '#3B66F5',
    borderColor: '#3B66F5',
  },
  checkMark: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  divider: {
    height: 1,
    backgroundColor: '#F3F4F6',
  },
  dayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
  },
  dayLabel: {
    fontSize: 15.5,
    fontWeight: '500',
    color: '#111827',
  },
  calendarDaysRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  dayPill: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayPillActive: {
    backgroundColor: '#3B66F5',
  },
  dayPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4B5563',
  },
  dayPillTextActive: {
    color: '#FFFFFF',
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 15,
  },
  timeLabel: {
    fontSize: 15.5,
    fontWeight: '500',
    color: '#111827',
  },
  timeValueRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  timeValueText: {
    fontSize: 15,
    color: '#6B7280',
    marginRight: 6,
  },
  chevron: {
    fontSize: 19,
    color: '#9CA3AF',
  },
  geofenceHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  geofenceDetails: {
    paddingBottom: 12,
  },
  geoInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 12,
  },
  geoFieldLabel: {
    fontSize: 13.5,
    fontWeight: '500',
    color: '#4B5563',
  },
  geoTextInput: {
    flex: 1,
    textAlign: 'right',
    fontSize: 14,
    color: '#111827',
    marginLeft: 12,
  },
  geoRadiusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  radiusChips: {
    flexDirection: 'row',
    gap: 6,
  },
  radiusChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
  },
  radiusChipActive: {
    backgroundColor: '#2563EB',
  },
  radiusChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4B5563',
  },
  radiusChipTextActive: {
    color: '#FFFFFF',
  },
  helperCaption: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 8,
    marginHorizontal: 4,
    lineHeight: 17,
  },
  selectedAppRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  redMinusBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  redMinusText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    lineHeight: 17,
  },
  appIconBox: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  appIconLetter: {
    fontSize: 15,
    fontWeight: '700',
    color: '#2563EB',
  },
  selectedAppName: {
    flex: 1,
    fontSize: 15.5,
    fontWeight: '500',
    color: '#111827',
    marginRight: 8,
  },
  individualTimeBadge: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  individualTimeText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#2563EB',
  },
  addAppsBtn: {
    paddingVertical: 15,
    alignItems: 'center',
  },
  addAppsBtnText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#2563EB',
  },
  // Modals
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  bottomSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '85%',
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
    textAlign: 'center',
    marginBottom: 14,
  },
  sheetListBox: {
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 16,
    paddingHorizontal: 14,
    maxHeight: 400,
    marginBottom: 16,
  },
  modalAppRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 12,
  },
  modalAppName: {
    flex: 1,
    fontSize: 15,
    fontWeight: '500',
    color: '#111827',
  },
  okBtn: {
    backgroundColor: '#93B4F8',
    borderRadius: 24,
    paddingVertical: 13,
    alignItems: 'center',
    marginBottom: 10,
  },
  okBtnActive: {
    backgroundColor: '#2563EB',
  },
  okBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  cancelBtn: {
    paddingVertical: 8,
    alignItems: 'center',
  },
  cancelBtnText: {
    color: '#6B7280',
    fontSize: 15,
    fontWeight: '600',
  },
  centerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  pickerCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
  },
  pickerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#111827',
    textAlign: 'center',
    marginBottom: 16,
  },
  durationGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 14,
  },
  durationChip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#EFF6FF',
  },
  durationChipText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#2563EB',
  },
});

export default AppLimitsScreen;
