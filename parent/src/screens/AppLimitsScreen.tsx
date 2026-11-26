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
  Alert,
  useWindowDimensions,
  PixelRatio,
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
  geofenceLatitude?: number | null;
  geofenceLongitude?: number | null;
  geofenceRadiusMeters: number;
  apps: ChildAppItem[];
  targetPackages?: string[];
  isActive?: boolean;
}

type Props = NativeStackScreenProps<RootStackParamList, 'AppLimits'>;

// Responsive helpers adapted to screen width
const BASE_WIDTH = 375;

const rScale = (size: number, screenWidth: number, factor = 0.5): number => {
  const scaled = (screenWidth / BASE_WIDTH) * size;
  return size + (scaled - size) * factor;
};

const rFont = (size: number, screenWidth: number): number => {
  return Math.round(
    PixelRatio.roundToNearestPixel(rScale(size, screenWidth, 0.45)),
  );
};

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
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const isSmallScreen = screenWidth < 360;
  const isTablet = screenWidth >= 768;
  const contentMaxWidth = isTablet ? 640 : undefined;
  const hPad = rScale(isSmallScreen ? 12 : 16, screenWidth);

  const device = route.params?.device as ChildDeviceItem;
  const existingRule = route.params?.existingRule as
    | AppLimitRulePayload
    | undefined;

  const userApps = useMemo(
    () => (device?.installedApps || []).filter(app => !app.isSystemApp),
    [device?.installedApps],
  );

  const blockedPackagesSet = useMemo(() => {
    if (Array.isArray(route.params?.blockedPackages)) {
      return new Set(route.params.blockedPackages);
    }
    return new Set(
      userApps
        .filter(app => app.isBlocked && !app.isAlwaysAllowed)
        .map(app => app.packageName),
    );
  }, [route.params?.blockedPackages, userApps]);

  const alwaysAllowedPackagesSet = useMemo(() => {
    if (Array.isArray(route.params?.alwaysAllowedPackages)) {
      return new Set(route.params.alwaysAllowedPackages);
    }
    return new Set(
      userApps.filter(app => app.isAlwaysAllowed).map(app => app.packageName),
    );
  }, [route.params?.alwaysAllowedPackages, userApps]);

  // Condition 3: Only apps that are NEITHER in Always Allowed NOR in Blocked Apps can receive App Limits
  const isAppEligibleForLimit = (packageName: string): boolean => {
    return (
      !alwaysAllowedPackagesSet.has(packageName) &&
      !blockedPackagesSet.has(packageName)
    );
  };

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

  // 5. Geofence (includes geofenceLatitude & geofenceLongitude per Prisma AppLimitRule model)
  const [geofenceEnabled, setGeofenceEnabled] = useState<boolean>(
    existingRule?.geofenceEnabled || false,
  );
  const [geofenceName, setGeofenceName] = useState(
    existingRule?.geofenceName || 'Home / School Zone',
  );
  const [geofenceLatitude, setGeofenceLatitude] = useState<string>(
    existingRule?.geofenceLatitude != null
      ? String(existingRule.geofenceLatitude)
      : (device as any)?.lastLatitude != null
      ? String((device as any).lastLatitude)
      : '',
  );
  const [geofenceLongitude, setGeofenceLongitude] = useState<string>(
    existingRule?.geofenceLongitude != null
      ? String(existingRule.geofenceLongitude)
      : (device as any)?.lastLongitude != null
      ? String((device as any).lastLongitude)
      : '',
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
    setDraftPackages(
      selectedApps
        .map(a => a.packageName)
        .filter(pkg => isAppEligibleForLimit(pkg)),
    );
    setIsAddAppsVisible(true);
  };

  const toggleDraftPackage = (pkg: string) => {
    if (alwaysAllowedPackagesSet.has(pkg)) {
      Alert.alert(
        'Always Allowed App',
        'App Limits cannot be set on Always Allowed apps. Remove it from Always Allowed first.',
      );
      return;
    }
    if (blockedPackagesSet.has(pkg)) {
      Alert.alert(
        'Blocked App',
        'App Limits cannot be set on Blocked apps. Unblock the app first to set a time limit.',
      );
      return;
    }
    setDraftPackages(prev =>
      prev.includes(pkg) ? prev.filter(p => p !== pkg) : [...prev, pkg],
    );
  };

  const confirmAddApps = () => {
    const updatedApps = userApps.filter(
      app =>
        draftPackages.includes(app.packageName) &&
        isAppEligibleForLimit(app.packageName),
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
    const eligibleSelectedApps = selectedApps.filter(a =>
      isAppEligibleForLimit(a.packageName),
    );
    if (eligibleSelectedApps.length === 0) {
      Alert.alert(
        'Select Eligible Apps',
        'Please select at least one app that is neither in Always Allowed nor in Blocked Apps.',
      );
      return;
    }
    const targetPackages = eligibleSelectedApps.map(a => a.packageName);
    const parsedLat =
      geofenceEnabled &&
      geofenceLatitude.trim() !== '' &&
      Number.isFinite(Number(geofenceLatitude))
        ? Number(geofenceLatitude)
        : null;
    const parsedLng =
      geofenceEnabled &&
      geofenceLongitude.trim() !== '' &&
      Number.isFinite(Number(geofenceLongitude))
        ? Number(geofenceLongitude)
        : null;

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
      geofenceLatitude: parsedLat,
      geofenceLongitude: parsedLng,
      geofenceRadiusMeters,
      apps: eligibleSelectedApps,
      targetPackages,
      isActive: true,
    };

    if (device?.id) {
      try {
        const res = await apiClient.post(
          `/app-management/${device.id}/limits`,
          rulePayload,
        );
        if (res.data?.data?.id) {
          rulePayload.id = res.data.data.id;
        }
      } catch (err: any) {
        if (err?.response?.data?.code === 'INVALID_LIMIT_TARGET_APPS') {
          Alert.alert(
            'Cannot Set Limit',
            err.response.data.message ||
              'Limits can only be set on apps not in Always Allowed or Blocked Apps.',
          );
          return;
        }
        if (socket.connected) {
          socket.emit('parent:save_app_limits', {
            deviceId: device.id,
            rule: rulePayload,
          });
        }
      }
    }

    if (route.params?.onSaveRule) {
      route.params.onSaveRule(rulePayload);
    }

    navigation.goBack();
  };

  const dayPillSize = rScale(isSmallScreen ? 32 : 38, screenWidth);
  const radioSize = rScale(22, screenWidth);
  const appIconSize = rScale(34, screenWidth);

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Header */}
      <View
        style={[
          styles.header,
          {
            paddingHorizontal: hPad,
            paddingVertical: rScale(12, screenWidth),
            maxWidth: contentMaxWidth,
            width: '100%',
            alignSelf: 'center',
          },
        ]}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.headerBtn}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text
            style={[styles.backArrow, { fontSize: rFont(22, screenWidth) }]}
          >
            ←
          </Text>
        </TouchableOpacity>

        <Text
          style={[styles.headerTitle, { fontSize: rFont(18, screenWidth) }]}
          numberOfLines={1}
        >
          App Limits
        </Text>

        <TouchableOpacity
          onPress={handleDone}
          style={styles.headerBtn}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={[styles.doneText, { fontSize: rFont(16, screenWidth) }]}>
            Done
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: hPad,
            paddingBottom: rScale(36, screenWidth),
            maxWidth: contentMaxWidth,
            width: '100%',
            alignSelf: 'center',
          },
        ]}
      >
        {/* 1. Remark Card */}
        <View
          style={[
            styles.card,
            { paddingHorizontal: rScale(isSmallScreen ? 12 : 16, screenWidth) },
          ]}
        >
          <View style={styles.remarkRow}>
            <Text
              style={[
                styles.remarkLabel,
                { fontSize: rFont(15.5, screenWidth) },
              ]}
            >
              Remark
            </Text>
            <TextInput
              style={[styles.remarkInput, { fontSize: rFont(15, screenWidth) }]}
              placeholder="Optional"
              placeholderTextColor="#9CA3AF"
              value={remark}
              onChangeText={setRemark}
            />
          </View>
        </View>

        {/* 2. Limit Type */}
        <Text
          style={[styles.sectionLabel, { fontSize: rFont(13.5, screenWidth) }]}
        >
          Limit Type
        </Text>
        <View
          style={[
            styles.card,
            { paddingHorizontal: rScale(isSmallScreen ? 12 : 16, screenWidth) },
          ]}
        >
          {/* Option 1: Total Time Limit */}
          <TouchableOpacity
            style={styles.radioOptionRow}
            activeOpacity={0.7}
            onPress={() => setLimitType('TOTAL_TIME')}
          >
            <View style={styles.optionTextCol}>
              <Text
                style={[
                  styles.optionTitle,
                  { fontSize: rFont(15.5, screenWidth) },
                ]}
              >
                Total Time Limit
              </Text>
              <Text
                style={[
                  styles.optionDesc,
                  {
                    fontSize: rFont(12.5, screenWidth),
                    lineHeight: rFont(17, screenWidth),
                  },
                ]}
              >
                Limit the total daily usage for the selected apps. Once the time
                is up, your approval is needed for more time.
              </Text>
            </View>
            <View
              style={[
                styles.radioCircle,
                {
                  width: radioSize,
                  height: radioSize,
                  borderRadius: radioSize / 2,
                },
                limitType === 'TOTAL_TIME' && styles.radioCircleSelected,
              ]}
            >
              {limitType === 'TOTAL_TIME' && (
                <Text
                  style={[
                    styles.checkMark,
                    { fontSize: rFont(12, screenWidth) },
                  ]}
                >
                  ✓
                </Text>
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
              <Text
                style={[
                  styles.optionTitle,
                  { fontSize: rFont(15.5, screenWidth) },
                ]}
              >
                Individual App Limits
              </Text>
              <Text
                style={[
                  styles.optionDesc,
                  {
                    fontSize: rFont(12.5, screenWidth),
                    lineHeight: rFont(17, screenWidth),
                  },
                ]}
              >
                Set a custom time limit for each selected app. Approval is
                required when an app's time is up.
              </Text>
            </View>
            <View
              style={[
                styles.radioCircle,
                {
                  width: radioSize,
                  height: radioSize,
                  borderRadius: radioSize / 2,
                },
                limitType === 'INDIVIDUAL_TIME' && styles.radioCircleSelected,
              ]}
            >
              {limitType === 'INDIVIDUAL_TIME' && (
                <Text
                  style={[
                    styles.checkMark,
                    { fontSize: rFont(12, screenWidth) },
                  ]}
                >
                  ✓
                </Text>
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
              <Text
                style={[
                  styles.optionTitle,
                  { fontSize: rFont(15.5, screenWidth) },
                ]}
              >
                Downtime
              </Text>
              <Text
                style={[
                  styles.optionDesc,
                  {
                    fontSize: rFont(12.5, screenWidth),
                    lineHeight: rFont(17, screenWidth),
                  },
                ]}
              >
                Schedule a downtime, during which access to the app requires
                your permission.
              </Text>
            </View>
            <View
              style={[
                styles.radioCircle,
                {
                  width: radioSize,
                  height: radioSize,
                  borderRadius: radioSize / 2,
                },
                limitType === 'DOWNTIME' && styles.radioCircleSelected,
              ]}
            >
              {limitType === 'DOWNTIME' && (
                <Text
                  style={[
                    styles.checkMark,
                    { fontSize: rFont(12, screenWidth) },
                  ]}
                >
                  ✓
                </Text>
              )}
            </View>
          </TouchableOpacity>
        </View>

        {/* 3. Customize Days (Calendar Schedule) */}
        <Text
          style={[styles.sectionLabel, { fontSize: rFont(13.5, screenWidth) }]}
        >
          Customize Days
        </Text>
        <View
          style={[
            styles.card,
            { paddingHorizontal: rScale(isSmallScreen ? 12 : 16, screenWidth) },
          ]}
        >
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
                <Text
                  style={[
                    styles.dayLabel,
                    { fontSize: rFont(15.5, screenWidth) },
                  ]}
                >
                  {item.label}
                </Text>
                <View
                  style={[
                    styles.radioCircle,
                    {
                      width: radioSize,
                      height: radioSize,
                      borderRadius: radioSize / 2,
                    },
                    dayPreset === item.key && styles.radioCircleSelected,
                  ]}
                >
                  {dayPreset === item.key && (
                    <Text
                      style={[
                        styles.checkMark,
                        { fontSize: rFont(12, screenWidth) },
                      ]}
                    >
                      ✓
                    </Text>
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
                    style={[
                      styles.dayPill,
                      {
                        width: dayPillSize,
                        height: dayPillSize,
                        borderRadius: dayPillSize / 2,
                      },
                      active && styles.dayPillActive,
                    ]}
                    onPress={() => toggleCustomDay(day)}
                  >
                    <Text
                      style={[
                        styles.dayPillText,
                        {
                          fontSize: rFont(
                            isSmallScreen ? 10.5 : 12,
                            screenWidth,
                          ),
                        },
                        active && styles.dayPillTextActive,
                      ]}
                      numberOfLines={1}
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
          <View
            style={[
              styles.card,
              {
                marginTop: rScale(14, screenWidth),
                paddingHorizontal: rScale(isSmallScreen ? 12 : 16, screenWidth),
              },
            ]}
          >
            <TouchableOpacity
              style={styles.timeRow}
              activeOpacity={0.7}
              onPress={() => setDurationTargetPkg('TOTAL')}
            >
              <Text
                style={[
                  styles.timeLabel,
                  { fontSize: rFont(15.5, screenWidth) },
                ]}
              >
                Time
              </Text>
              <View style={styles.timeValueRight}>
                <Text
                  style={[
                    styles.timeValueText,
                    { fontSize: rFont(15, screenWidth) },
                  ]}
                >
                  {formatMinutes(totalMinutes)}
                </Text>
                <Text
                  style={[styles.chevron, { fontSize: rFont(19, screenWidth) }]}
                >
                  ›
                </Text>
              </View>
            </TouchableOpacity>
          </View>
        )}

        {limitType === 'DOWNTIME' && (
          <>
            <Text
              style={[
                styles.sectionLabel,
                { fontSize: rFont(13.5, screenWidth) },
              ]}
            >
              Downtime Schedule
            </Text>
            <View
              style={[
                styles.card,
                {
                  paddingHorizontal: rScale(
                    isSmallScreen ? 12 : 16,
                    screenWidth,
                  ),
                },
              ]}
            >
              <TouchableOpacity
                style={styles.timeRow}
                onPress={() => setDowntimePickerTarget('START')}
              >
                <Text
                  style={[
                    styles.timeLabel,
                    { fontSize: rFont(15.5, screenWidth) },
                  ]}
                >
                  From (Start Time)
                </Text>
                <View style={styles.timeValueRight}>
                  <Text
                    style={[
                      styles.timeValueText,
                      { fontSize: rFont(15, screenWidth) },
                    ]}
                  >
                    {downtimeStart}
                  </Text>
                  <Text
                    style={[
                      styles.chevron,
                      { fontSize: rFont(19, screenWidth) },
                    ]}
                  >
                    ›
                  </Text>
                </View>
              </TouchableOpacity>

              <View style={styles.divider} />

              <TouchableOpacity
                style={styles.timeRow}
                onPress={() => setDowntimePickerTarget('END')}
              >
                <Text
                  style={[
                    styles.timeLabel,
                    { fontSize: rFont(15.5, screenWidth) },
                  ]}
                >
                  To (End Time)
                </Text>
                <View style={styles.timeValueRight}>
                  <Text
                    style={[
                      styles.timeValueText,
                      { fontSize: rFont(15, screenWidth) },
                    ]}
                  >
                    {downtimeEnd}
                  </Text>
                  <Text
                    style={[
                      styles.chevron,
                      { fontSize: rFont(19, screenWidth) },
                    ]}
                  >
                    ›
                  </Text>
                </View>
              </TouchableOpacity>
            </View>
          </>
        )}

        {/* 5. Geofence */}
        <Text
          style={[styles.sectionLabel, { fontSize: rFont(13.5, screenWidth) }]}
        >
          Geofence
        </Text>
        <View
          style={[
            styles.card,
            { paddingHorizontal: rScale(isSmallScreen ? 12 : 16, screenWidth) },
          ]}
        >
          <View style={styles.geofenceHeaderRow}>
            <Text
              style={[styles.timeLabel, { fontSize: rFont(15.5, screenWidth) }]}
            >
              Geofence Area
            </Text>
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
                <Text
                  style={[
                    styles.geoFieldLabel,
                    { fontSize: rFont(13.5, screenWidth) },
                  ]}
                >
                  Zone Name
                </Text>
                <TextInput
                  style={[
                    styles.geoTextInput,
                    { fontSize: rFont(14, screenWidth) },
                  ]}
                  value={geofenceName}
                  onChangeText={setGeofenceName}
                  placeholder="e.g. Home / School"
                  placeholderTextColor="#9CA3AF"
                />
              </View>

              <View style={styles.geoInputRow}>
                <Text
                  style={[
                    styles.geoFieldLabel,
                    { fontSize: rFont(13.5, screenWidth) },
                  ]}
                >
                  Center Latitude
                </Text>
                <TextInput
                  style={[
                    styles.geoTextInput,
                    { fontSize: rFont(14, screenWidth) },
                  ]}
                  value={geofenceLatitude}
                  onChangeText={setGeofenceLatitude}
                  keyboardType="numeric"
                  placeholder="e.g. 23.8103"
                  placeholderTextColor="#9CA3AF"
                />
              </View>

              <View style={styles.geoInputRow}>
                <Text
                  style={[
                    styles.geoFieldLabel,
                    { fontSize: rFont(13.5, screenWidth) },
                  ]}
                >
                  Center Longitude
                </Text>
                <TextInput
                  style={[
                    styles.geoTextInput,
                    { fontSize: rFont(14, screenWidth) },
                  ]}
                  value={geofenceLongitude}
                  onChangeText={setGeofenceLongitude}
                  keyboardType="numeric"
                  placeholder="e.g. 90.4125"
                  placeholderTextColor="#9CA3AF"
                />
              </View>

              <View
                style={[
                  styles.geoRadiusRow,
                  {
                    flexDirection: isSmallScreen ? 'column' : 'row',
                    alignItems: isSmallScreen ? 'flex-start' : 'center',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.geoFieldLabel,
                    { fontSize: rFont(13.5, screenWidth) },
                  ]}
                >
                  Radius
                </Text>
                <View style={styles.radiusChips}>
                  {[100, 200, 500, 1000].map(r => (
                    <TouchableOpacity
                      key={r}
                      style={[
                        styles.radiusChip,
                        {
                          paddingHorizontal: rScale(
                            isSmallScreen ? 8 : 10,
                            screenWidth,
                          ),
                        },
                        geofenceRadiusMeters === r && styles.radiusChipActive,
                      ]}
                      onPress={() => setGeofenceRadiusMeters(r)}
                    >
                      <Text
                        style={[
                          styles.radiusChipText,
                          { fontSize: rFont(12, screenWidth) },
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
        <Text
          style={[
            styles.helperCaption,
            {
              fontSize: rFont(12, screenWidth),
              lineHeight: rFont(17, screenWidth),
            },
          ]}
        >
          Turn on "Geofence Area" to apply the limit in the specific area.
        </Text>

        {/* 6. Category and App */}
        <Text
          style={[styles.sectionLabel, { fontSize: rFont(13.5, screenWidth) }]}
        >
          Category and App
        </Text>
        <View
          style={[
            styles.card,
            { paddingHorizontal: rScale(isSmallScreen ? 12 : 16, screenWidth) },
          ]}
        >
          {selectedApps.map((app, index) => (
            <View key={app.packageName}>
              {index > 0 && <View style={styles.divider} />}
              <View style={styles.selectedAppRow}>
                {/* Red Minus Remove Button */}
                <TouchableOpacity
                  style={styles.redMinusBtn}
                  onPress={() => removeApp(app.packageName)}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                >
                  <Text
                    style={[
                      styles.redMinusText,
                      { fontSize: rFont(15, screenWidth) },
                    ]}
                  >
                    −
                  </Text>
                </TouchableOpacity>

                {/* App Icon */}
                <View
                  style={[
                    styles.appIconBox,
                    {
                      width: appIconSize,
                      height: appIconSize,
                      borderRadius: rScale(9, screenWidth),
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.appIconLetter,
                      { fontSize: rFont(15, screenWidth) },
                    ]}
                  >
                    {app.appName ? app.appName.charAt(0).toUpperCase() : '?'}
                  </Text>
                </View>

                {/* App Name */}
                <Text
                  style={[
                    styles.selectedAppName,
                    { fontSize: rFont(15.5, screenWidth) },
                  ]}
                  numberOfLines={1}
                >
                  {app.appName}
                </Text>

                {/* Per-App Time Selector when Individual App Limits is selected */}
                {limitType === 'INDIVIDUAL_TIME' && (
                  <TouchableOpacity
                    style={styles.individualTimeBadge}
                    onPress={() => setDurationTargetPkg(app.packageName)}
                  >
                    <Text
                      style={[
                        styles.individualTimeText,
                        { fontSize: rFont(13, screenWidth) },
                      ]}
                    >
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
            <Text
              style={[
                styles.addAppsBtnText,
                { fontSize: rFont(16, screenWidth) },
              ]}
            >
              Add Apps
            </Text>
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
          <View
            style={[
              styles.bottomSheet,
              {
                padding: rScale(20, screenWidth),
                maxWidth: contentMaxWidth,
                width: '100%',
                alignSelf: 'center',
              },
            ]}
          >
            <Text
              style={[styles.sheetTitle, { fontSize: rFont(18, screenWidth) }]}
            >
              Add Apps
            </Text>

            <View
              style={[
                styles.sheetListBox,
                { maxHeight: Math.round(screenHeight * 0.48) },
              ]}
            >
              <FlatList
                data={userApps}
                keyExtractor={item => item.packageName}
                showsVerticalScrollIndicator={false}
                renderItem={({ item }) => {
                  const isAlways = alwaysAllowedPackagesSet.has(
                    item.packageName,
                  );
                  const isBlocked = blockedPackagesSet.has(item.packageName);
                  const isRestricted = isAlways || isBlocked;
                  const checked =
                    !isRestricted && draftPackages.includes(item.packageName);
                  return (
                    <TouchableOpacity
                      style={[
                        styles.modalAppRow,
                        isRestricted && { opacity: 0.5 },
                      ]}
                      onPress={() => toggleDraftPackage(item.packageName)}
                    >
                      <View
                        style={[
                          styles.radioCircle,
                          {
                            width: radioSize,
                            height: radioSize,
                            borderRadius: radioSize / 2,
                          },
                          checked && styles.radioCircleSelected,
                        ]}
                      >
                        {checked ? (
                          <Text
                            style={[
                              styles.checkMark,
                              { fontSize: rFont(12, screenWidth) },
                            ]}
                          >
                            ✓
                          </Text>
                        ) : isRestricted ? (
                          <Text style={{ fontSize: 10 }}>🔒</Text>
                        ) : null}
                      </View>
                      <View
                        style={[
                          styles.appIconBox,
                          {
                            width: appIconSize,
                            height: appIconSize,
                            borderRadius: rScale(9, screenWidth),
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.appIconLetter,
                            { fontSize: rFont(15, screenWidth) },
                          ]}
                        >
                          {item.appName.charAt(0).toUpperCase()}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.modalAppName,
                            { fontSize: rFont(15, screenWidth) },
                          ]}
                          numberOfLines={1}
                        >
                          {item.appName}
                        </Text>
                        {isAlways && (
                          <Text
                            style={{
                              fontSize: rFont(11, screenWidth),
                              color: '#059669',
                              fontWeight: '600',
                            }}
                          >
                            Priority 2 • Always Allowed (Disabled)
                          </Text>
                        )}
                        {!isAlways && isBlocked && (
                          <Text
                            style={{
                              fontSize: rFont(11, screenWidth),
                              color: '#DC2626',
                              fontWeight: '600',
                            }}
                          >
                            Priority 3 • Blocked App (Disabled)
                          </Text>
                        )}
                      </View>

                      {isAlways && (
                        <View
                          style={{
                            backgroundColor: '#D1FAE5',
                            paddingHorizontal: 9,
                            paddingVertical: 4,
                            borderRadius: 10,
                            marginLeft: 8,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: rFont(11, screenWidth),
                              fontWeight: '700',
                              color: '#059669',
                            }}
                          >
                            ∞ Always
                          </Text>
                        </View>
                      )}
                      {!isAlways && isBlocked && (
                        <View
                          style={{
                            backgroundColor: '#FEE2E2',
                            paddingHorizontal: 9,
                            paddingVertical: 4,
                            borderRadius: 10,
                            marginLeft: 8,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: rFont(11, screenWidth),
                              fontWeight: '700',
                              color: '#DC2626',
                            }}
                          >
                            🚫 Blocked
                          </Text>
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                }}
              />
            </View>

            <TouchableOpacity
              style={[
                styles.okBtn,
                { paddingVertical: rScale(13, screenWidth) },
                draftPackages.length > 0 && styles.okBtnActive,
              ]}
              onPress={confirmAddApps}
            >
              <Text
                style={[styles.okBtnText, { fontSize: rFont(16, screenWidth) }]}
              >
                OK{draftPackages.length > 0 ? ` (${draftPackages.length})` : ''}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setIsAddAppsVisible(false)}
            >
              <Text
                style={[
                  styles.cancelBtnText,
                  { fontSize: rFont(15, screenWidth) },
                ]}
              >
                Cancel
              </Text>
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
        <View
          style={[
            styles.centerBackdrop,
            { paddingHorizontal: rScale(20, screenWidth) },
          ]}
        >
          <View
            style={[
              styles.pickerCard,
              {
                padding: rScale(20, screenWidth),
                maxWidth: isTablet ? 460 : undefined,
              },
            ]}
          >
            <Text
              style={[styles.pickerTitle, { fontSize: rFont(17, screenWidth) }]}
            >
              Select Daily Limit
            </Text>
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
                  <Text
                    style={[
                      styles.durationChipText,
                      { fontSize: rFont(14, screenWidth) },
                    ]}
                  >
                    {formatMinutes(mins)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setDurationTargetPkg(null)}
            >
              <Text
                style={[
                  styles.cancelBtnText,
                  { fontSize: rFont(15, screenWidth) },
                ]}
              >
                Cancel
              </Text>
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
        <View
          style={[
            styles.centerBackdrop,
            { paddingHorizontal: rScale(20, screenWidth) },
          ]}
        >
          <View
            style={[
              styles.pickerCard,
              {
                padding: rScale(20, screenWidth),
                maxWidth: isTablet ? 460 : undefined,
              },
            ]}
          >
            <Text
              style={[styles.pickerTitle, { fontSize: rFont(17, screenWidth) }]}
            >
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
                  <Text
                    style={[
                      styles.durationChipText,
                      { fontSize: rFont(14, screenWidth) },
                    ]}
                  >
                    {slot}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setDowntimePickerTarget(null)}
            >
              <Text
                style={[
                  styles.cancelBtnText,
                  { fontSize: rFont(15, screenWidth) },
                ]}
              >
                Cancel
              </Text>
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
  },
  headerBtn: {
    padding: 4,
  },
  backArrow: {
    color: '#111827',
    fontWeight: '600',
  },
  headerTitle: {
    fontWeight: '700',
    color: '#111827',
    flex: 1,
    marginLeft: 12,
  },
  doneText: {
    fontWeight: '700',
    color: '#2563EB',
  },
  scrollContent: {
    flexGrow: 1,
  },
  sectionLabel: {
    fontWeight: '500',
    color: '#6B7280',
    marginTop: 18,
    marginBottom: 8,
    marginLeft: 4,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingVertical: 4,
  },
  remarkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    gap: 12,
  },
  remarkLabel: {
    fontWeight: '500',
    color: '#111827',
  },
  remarkInput: {
    flex: 1,
    textAlign: 'right',
    color: '#111827',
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
    fontWeight: '600',
    color: '#111827',
    marginBottom: 4,
  },
  optionDesc: {
    color: '#6B7280',
  },
  radioCircle: {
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
    fontWeight: '500',
    color: '#111827',
  },
  calendarDaysRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
    gap: 4,
  },
  dayPill: {
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayPillActive: {
    backgroundColor: '#3B66F5',
  },
  dayPillText: {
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
    gap: 8,
  },
  timeLabel: {
    fontWeight: '500',
    color: '#111827',
    flexShrink: 1,
  },
  timeValueRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  timeValueText: {
    color: '#6B7280',
    marginRight: 6,
  },
  chevron: {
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
    fontWeight: '500',
    color: '#4B5563',
  },
  geoTextInput: {
    flex: 1,
    textAlign: 'right',
    color: '#111827',
    marginLeft: 12,
  },
  geoRadiusRow: {
    justifyContent: 'space-between',
    marginTop: 12,
    gap: 8,
  },
  radiusChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  radiusChip: {
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
  },
  radiusChipActive: {
    backgroundColor: '#2563EB',
  },
  radiusChipText: {
    fontWeight: '600',
    color: '#4B5563',
  },
  radiusChipTextActive: {
    color: '#FFFFFF',
  },
  helperCaption: {
    color: '#6B7280',
    marginTop: 8,
    marginHorizontal: 4,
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
    fontWeight: '800',
    lineHeight: 17,
  },
  appIconBox: {
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  appIconLetter: {
    fontWeight: '700',
    color: '#2563EB',
  },
  selectedAppName: {
    flex: 1,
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
    fontWeight: '600',
    color: '#2563EB',
  },
  addAppsBtn: {
    paddingVertical: 15,
    alignItems: 'center',
  },
  addAppsBtnText: {
    fontWeight: '600',
    color: '#2563EB',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  bottomSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '85%',
  },
  sheetTitle: {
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
    fontWeight: '500',
    color: '#111827',
  },
  okBtn: {
    backgroundColor: '#93B4F8',
    borderRadius: 24,
    alignItems: 'center',
    marginBottom: 10,
  },
  okBtnActive: {
    backgroundColor: '#2563EB',
  },
  okBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  cancelBtn: {
    paddingVertical: 8,
    alignItems: 'center',
  },
  cancelBtnText: {
    color: '#6B7280',
    fontWeight: '600',
  },
  centerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  pickerCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
  },
  pickerTitle: {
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
    fontWeight: '600',
    color: '#2563EB',
  },
});

export default AppLimitsScreen;
