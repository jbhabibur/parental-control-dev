import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  PixelRatio,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  AlertTriangle,
  Battery,
  Bell,
  Camera,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Layers,
  Lock,
  MapPin,
  MessageSquare,
  Phone,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react-native';
import apiClient from '../api/client';
import { socket } from '../services/socketService';
import { useTheme as useGlobalTheme } from '../theme/theme';
import { useLanguage } from '../i18n/LanguageContext';
import type { RootStackParamList } from '../navigation/AppNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'ChildPermissionsStatus'>;

interface PermissionItemDef {
  key: string;
  code: string;
  labelEn: string;
  labelBn: string;
  descEn: string;
  descBn: string;
  Icon: React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
}

const ALL_REQUIRED_PERMISSIONS: PermissionItemDef[] = [
  {
    key: 'overlay',
    code: 'OVERLAY',
    labelEn: 'Display Over Other Apps',
    labelBn: 'অন্যান্য অ্যাপের উপরে ডিসপ্লে',
    descEn: 'Displays the block & lock overlay over restricted apps.',
    descBn: 'ব্লক বা লক করা অ্যাপের উপরে সুরক্ষা স্ক্রিন দেখায়।',
    Icon: Layers,
  },
  {
    key: 'accessibility',
    code: 'ACCESSIBILITY',
    labelEn: 'Accessibility Service',
    labelBn: 'অ্যাক্সেসিবিলিটি সার্ভিস',
    descEn: 'Monitors foreground apps, blocks uninstall & prevents tampering.',
    descBn: 'অ্যাপ ব্লকিং, আনইনস্টল ও সেটিংস টেম্পারিং প্রতিরোধ করে।',
    Icon: Shield,
  },
  {
    key: 'usageStats',
    code: 'USAGE_STATS',
    labelEn: 'Usage Access',
    labelBn: 'ইউসেজ অ্যাক্সেস',
    descEn: 'Tracks daily screen time and enforces app time limits.',
    descBn: 'প্রতিদিনের স্ক্রিন টাইম ও অ্যাপ লিমিট ট্র্যাক করে।',
    Icon: Clock,
  },
  {
    key: 'batteryOptimization',
    code: 'BATTERY',
    labelEn: 'Unrestricted Battery',
    labelBn: 'আনরেস্ট্রিক্টেড ব্যাটারি',
    descEn: 'Keeps background monitoring running 24/7 without OS kills.',
    descBn: 'ব্যাকগ্রাউন্ড সুরক্ষা সার্বক্ষণিক চালু রাখে।',
    Icon: Battery,
  },
  {
    key: 'notifications',
    code: 'NOTIFICATIONS',
    labelEn: 'Notifications',
    labelBn: 'নোটিফিকেশন',
    descEn: 'Keeps protection status and parent alert notifications active.',
    descBn: 'সুরক্ষা ও অভিভাবক অ্যালার্ট নোটিফিকেশন চালু রাখে।',
    Icon: Bell,
  },
  {
    key: 'camera',
    code: 'CAMERA',
    labelEn: 'Camera',
    labelBn: 'ক্যামেরা',
    descEn: 'Enables parent-authorized remote safety camera checks.',
    descBn: 'অভিভাবকের অনুমোদিত রিমোট সেফটি ক্যামেরা চালু রাখে।',
    Icon: Camera,
  },
  {
    key: 'location',
    code: 'LOCATION',
    labelEn: 'Location',
    labelBn: 'লোকেশন',
    descEn: 'Provides live GPS location and geofencing safety alerts.',
    descBn: 'লাইভ জিপিএস লোকেশন ও জিওফেন্স অ্যালার্ট পাঠায়।',
    Icon: MapPin,
  },
  {
    key: 'callLog',
    code: 'CALL_LOG',
    labelEn: 'Call Logs',
    labelBn: 'কল লগ',
    descEn: 'Syncs call safety logs for parent review.',
    descBn: 'নিরাপত্তার জন্য কল লগ অভিভাবকের কাছে পাঠায়।',
    Icon: Phone,
  },
  {
    key: 'sms',
    code: 'SMS',
    labelEn: 'SMS',
    labelBn: 'এসএমএস',
    descEn: 'Monitors SMS safety alerts for parent review.',
    descBn: 'নিরাপত্তার জন্য এসএমএস তথ্য অভিভাবকের কাছে পাঠায়।',
    Icon: MessageSquare,
  },
  {
    key: 'deviceAdmin',
    code: 'DEVICE_ADMIN',
    labelEn: 'Device Admin',
    labelBn: 'ডিভাইস অ্যাডমিন',
    descEn: 'Prevents unauthorized uninstallation and enables remote lock.',
    descBn: 'অননুমোদিত আনইনস্টল বন্ধ করে ও রিমোট লক সক্রিয় রাখে।',
    Icon: Lock,
  },
];

const BASE_WIDTH = 390;

const rScale = (size: number, screenWidth: number, factor = 0.25): number => {
  const scaled = (screenWidth / BASE_WIDTH) * size;
  const result = size + (scaled - size) * factor;
  return PixelRatio.roundToNearestPixel(
    Math.min(size * 1.25, Math.max(size * 0.85, result)),
  );
};

const rFont = (size: number, screenWidth: number): number =>
  Math.round(PixelRatio.roundToNearestPixel(rScale(size, screenWidth, 0.2)));

export default function ChildPermissionsStatusScreen({
  navigation,
  route,
}: Props): React.JSX.Element {
  const { theme } = useGlobalTheme();
  const { language } = useLanguage();
  const isBn = language === 'bn';

  const { width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, StatusBar.currentHeight || 0);
  const bottomInset = Math.max(insets.bottom, rScale(18, screenWidth));
  const hPad = rScale(screenWidth < 360 ? 14 : 18, screenWidth);
  const contentMaxWidth = screenWidth >= 768 ? 640 : undefined;

  const device = route.params?.device as any;
  const childDeviceId: string | undefined = device?.id;
  const hardwareId: string | undefined = device?.hardwareId;
  const deviceName: string =
    device?.deviceName || device?.deviceModel || 'Child Device';

  const initialStatus =
    route.params?.permissionStatus || device?.permissionStatus || null;

  const [permissionsMap, setPermissionsMap] = useState<Record<
    string,
    boolean
  > | null>(initialStatus?.permissions || null);
  const [missingList, setMissingList] = useState<
    Array<{ key?: string; permKey?: string; label?: string; reason?: string }>
  >(initialStatus?.missingPermissions || []);
  const [updatedAt, setUpdatedAt] = useState<string | null>(
    initialStatus?.updatedAt || null,
  );
  const [isDeviceOwner, setIsDeviceOwner] = useState<boolean>(
    Boolean(
      initialStatus?.permissions?.deviceOwner ?? device?.isDeviceOwner ?? false,
    ),
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const fetchLatestStatus = useCallback(
    async (isPull = false) => {
      if (!childDeviceId) return;
      try {
        if (isPull) setRefreshing(true);
        else setLoading(true);

        const res = await apiClient.get(
          `/device/${encodeURIComponent(childDeviceId)}/permissions-status`,
        );
        const data = res.data?.data;
        if (data) {
          setPermissionsMap(data.permissions || null);
          setMissingList(
            Array.isArray(data.missingPermissions)
              ? data.missingPermissions
              : [],
          );
          setUpdatedAt(data.updatedAt || null);
          setIsDeviceOwner(
            Boolean(data.permissions?.deviceOwner ?? data.isDeviceOwner),
          );
        }
      } catch {
        // Keep currently cached snapshot if request fails
      } finally {
        setRefreshing(false);
        setLoading(false);
      }
    },
    [childDeviceId],
  );

  useEffect(() => {
    fetchLatestStatus(false);
  }, [fetchLatestStatus]);

  useEffect(() => {
    const handlePermissionUpdate = (payload: {
      deviceId?: string;
      hardwareId?: string;
      permissions?: Record<string, boolean> | null;
      missingPermissions?: Array<{
        key?: string;
        permKey?: string;
        label?: string;
        reason?: string;
      }>;
      updatedAt?: string;
      timestamp?: string;
    }) => {
      const sameDevice =
        (childDeviceId && payload?.deviceId === childDeviceId) ||
        (hardwareId && payload?.hardwareId === hardwareId);
      if (!sameDevice) return;

      if (payload.permissions) {
        setPermissionsMap(payload.permissions);
        if (typeof payload.permissions.deviceOwner === 'boolean') {
          setIsDeviceOwner(payload.permissions.deviceOwner);
        }
      }
      if (Array.isArray(payload.missingPermissions)) {
        setMissingList(payload.missingPermissions);
      }
      setUpdatedAt(payload.updatedAt || payload.timestamp || new Date().toISOString());
    };

    socket.on('parent:permission_off', handlePermissionUpdate);
    return () => {
      socket.off('parent:permission_off', handlePermissionUpdate);
    };
  }, [childDeviceId, hardwareId]);

  const missingCodeSet = useMemo(() => {
    const set = new Set<string>();
    missingList.forEach(item => {
      if (item.permKey) set.add(item.permKey);
      if (item.key) set.add(item.key.toUpperCase());
    });
    return set;
  }, [missingList]);

  const resolvedItems = useMemo(() => {
    return ALL_REQUIRED_PERMISSIONS.map(item => {
      let granted: boolean | null = null;
      if (permissionsMap && typeof permissionsMap[item.key] === 'boolean') {
        granted = permissionsMap[item.key];
      } else if (missingCodeSet.size > 0) {
        granted = !(
          missingCodeSet.has(item.key) || missingCodeSet.has(item.code)
        );
      }
      return {
        ...item,
        granted,
      };
    });
  }, [permissionsMap, missingCodeSet]);

  const missingCount = useMemo(() => {
    if (permissionsMap) {
      return resolvedItems.filter(i => i.granted === false).length;
    }
    return missingList.length;
  }, [permissionsMap, resolvedItems, missingList.length]);

  const grantedCount = useMemo(() => {
    if (!permissionsMap) return ALL_REQUIRED_PERMISSIONS.length - missingCount;
    return resolvedItems.filter(i => i.granted === true).length;
  }, [permissionsMap, resolvedItems, missingCount]);

  const isSynced = Boolean(permissionsMap) || missingList.length > 0;
  const allGood = isSynced && missingCount === 0;

  const formattedUpdated = useMemo(() => {
    if (!updatedAt) return isBn ? 'এখনো সিঙ্ক হয়নি' : 'Waiting for child sync';
    const d = new Date(updatedAt);
    if (Number.isNaN(d.getTime())) return updatedAt;
    return d.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [updatedAt, isBn]);

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: theme.screenBg }]}
      edges={['left', 'right']}
    >
      <StatusBar barStyle="light-content" />

      {/* Top Header */}
      <View
        style={[
          styles.headerBar,
          {
            backgroundColor: theme.primary,
            paddingTop: topInset + rScale(10, screenWidth),
            paddingBottom: rScale(14, screenWidth),
            paddingHorizontal: hPad,
          },
        ]}
      >
        <View
          style={[
            styles.headerInner,
            contentMaxWidth
              ? { maxWidth: contentMaxWidth, alignSelf: 'center', width: '100%' }
              : { width: '100%' },
          ]}
        >
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => navigation.goBack()}
            style={styles.backBtn}
          >
            <ChevronLeft size={rFont(22, screenWidth)} color="#FFFFFF" strokeWidth={2.4} />
          </TouchableOpacity>

          <View style={styles.headerTitleWrap}>
            <Text
              style={[styles.headerTitle, { fontSize: rFont(17, screenWidth) }]}
              numberOfLines={1}
            >
              {isBn ? 'চাইল্ড পারমিশন স্ট্যাটাস' : 'Child Permissions Status'}
            </Text>
            <Text
              style={[styles.headerSub, { fontSize: rFont(12, screenWidth) }]}
              numberOfLines={1}
            >
              {deviceName}
            </Text>
          </View>

          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => fetchLatestStatus(true)}
            style={styles.refreshBtn}
            disabled={loading || refreshing}
          >
            {loading && !refreshing ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <RefreshCw size={rFont(18, screenWidth)} color="#FFFFFF" strokeWidth={2.2} />
            )}
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={{
          padding: hPad,
          paddingBottom: bottomInset,
          maxWidth: contentMaxWidth,
          width: '100%',
          alignSelf: 'center',
        }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => fetchLatestStatus(true)}
            colors={[theme.primary]}
            tintColor={theme.primary}
          />
        }
      >
        {/* Status Summary Banner */}
        <View
          style={[
            styles.summaryCard,
            {
              backgroundColor:
                missingCount > 0
                  ? '#FEF2F2'
                  : allGood
                    ? '#ECFDF5'
                    : '#FFFBEB',
              borderColor:
                missingCount > 0
                  ? '#FCA5A5'
                  : allGood
                    ? '#6EE7B7'
                    : '#FCD34D',
            },
          ]}
        >
          <View
            style={[
              styles.summaryIconBox,
              {
                backgroundColor:
                  missingCount > 0
                    ? '#FEE2E2'
                    : allGood
                      ? '#D1FAE5'
                      : '#FEF3C7',
              },
            ]}
          >
            {missingCount > 0 ? (
              <ShieldAlert size={24} color="#DC2626" strokeWidth={2.2} />
            ) : allGood ? (
              <ShieldCheck size={24} color="#059669" strokeWidth={2.2} />
            ) : (
              <AlertTriangle size={24} color="#D97706" strokeWidth={2.2} />
            )}
          </View>

          <View style={{ flex: 1 }}>
            <Text
              style={[
                styles.summaryTitle,
                {
                  fontSize: rFont(15.5, screenWidth),
                  color:
                    missingCount > 0
                      ? '#991B1B'
                      : allGood
                        ? '#065F46'
                        : '#92400E',
                },
              ]}
            >
              {missingCount > 0
                ? isBn
                  ? `${missingCount}টি পারমিশন বন্ধ/মিসিং আছে`
                  : `${missingCount} Permission${missingCount === 1 ? '' : 's'} Missing`
                : allGood
                  ? isBn
                    ? `সব ${ALL_REQUIRED_PERMISSIONS.length}টি পারমিশন চালু আছে`
                    : `All ${ALL_REQUIRED_PERMISSIONS.length} Permissions Granted`
                  : isBn
                    ? 'পারমিশন স্ট্যাটাস সিঙ্কের অপেক্ষায়'
                    : 'Waiting for Permission Sync'}
            </Text>
            <Text
              style={[
                styles.summaryDesc,
                {
                  fontSize: rFont(12, screenWidth),
                  color:
                    missingCount > 0
                      ? '#B91C1C'
                      : allGood
                        ? '#047857'
                        : '#B45309',
                },
              ]}
            >
              {isSynced
                ? isBn
                  ? `${grantedCount}/${ALL_REQUIRED_PERMISSIONS.length}টি সক্রিয় • সর্বশেষ চেক: ${formattedUpdated}`
                  : `${grantedCount}/${ALL_REQUIRED_PERMISSIONS.length} active • Last checked: ${formattedUpdated}`
                : isBn
                  ? 'চাইল্ড ডিভাইস অনলাইনে এলে সব পারমিশনের স্ট্যাটাস এখানে দেখাবে।'
                  : 'Status will update automatically once the child device syncs.'}
            </Text>
          </View>
        </View>

        {/* All Permissions List */}
        <Text
          style={[
            styles.sectionHeading,
            { color: theme.textPrimary, fontSize: rFont(14.5, screenWidth) },
          ]}
        >
          {isBn
            ? `সকল পারমিশন (${ALL_REQUIRED_PERMISSIONS.length})`
            : `All Required Permissions (${ALL_REQUIRED_PERMISSIONS.length})`}
        </Text>

        <View
          style={[
            styles.listCard,
            { backgroundColor: theme.cardBg, borderColor: theme.border },
          ]}
        >
          {resolvedItems.map((item, idx) => {
            const IconComp = item.Icon;
            const isGranted = item.granted === true;
            const isMissing = item.granted === false;

            return (
              <View
                key={item.key}
                style={[
                  styles.permRow,
                  idx < resolvedItems.length - 1 && {
                    borderBottomWidth: 1,
                    borderBottomColor: theme.border,
                  },
                ]}
              >
                <View
                  style={[
                    styles.permIconBox,
                    {
                      backgroundColor: isMissing
                        ? 'rgba(239, 68, 68, 0.12)'
                        : isGranted
                          ? 'rgba(16, 185, 129, 0.12)'
                          : theme.primarySoft,
                    },
                  ]}
                >
                  <IconComp
                    size={19}
                    color={
                      isMissing ? '#DC2626' : isGranted ? '#059669' : theme.primary
                    }
                    strokeWidth={2.1}
                  />
                </View>

                <View style={styles.permTextWrap}>
                  <Text
                    style={[
                      styles.permLabel,
                      {
                        color: theme.textPrimary,
                        fontSize: rFont(13.5, screenWidth),
                      },
                    ]}
                  >
                    {isBn ? item.labelBn : item.labelEn}
                  </Text>
                  <Text
                    style={[
                      styles.permDesc,
                      {
                        color: theme.textSecondary,
                        fontSize: rFont(11.5, screenWidth),
                      },
                    ]}
                  >
                    {isBn ? item.descBn : item.descEn}
                  </Text>
                </View>

                <View
                  style={[
                    styles.statusBadge,
                    {
                      backgroundColor: isMissing
                        ? '#FEE2E2'
                        : isGranted
                          ? '#DCFCE7'
                          : '#F1F5F9',
                    },
                  ]}
                >
                  {isMissing ? (
                    <XCircle size={13} color="#DC2626" strokeWidth={2.3} />
                  ) : isGranted ? (
                    <CheckCircle2 size={13} color="#059669" strokeWidth={2.3} />
                  ) : null}
                  <Text
                    style={[
                      styles.statusBadgeText,
                      {
                        fontSize: rFont(11, screenWidth),
                        color: isMissing
                          ? '#DC2626'
                          : isGranted
                            ? '#059669'
                            : '#64748B',
                      },
                    ]}
                  >
                    {isMissing
                      ? isBn
                        ? 'মিসিং'
                        : 'Missing'
                      : isGranted
                        ? isBn
                          ? 'চালু'
                          : 'Granted'
                        : isBn
                          ? 'অপেক্ষায়'
                          : 'Pending'}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>

        {/* Device Owner Informational Row */}
        <View
          style={[
            styles.ownerCard,
            { backgroundColor: theme.cardBg, borderColor: theme.border },
          ]}
        >
          <View style={styles.ownerTextWrap}>
            <Text
              style={[
                styles.permLabel,
                { color: theme.textPrimary, fontSize: rFont(13.5, screenWidth) },
              ]}
            >
              {isBn ? 'ডিভাইস ওনার (অ্যাডভান্সড লক)' : 'Device Owner (OS-Level Lock)'}
            </Text>
            <Text
              style={[
                styles.permDesc,
                { color: theme.textSecondary, fontSize: rFont(11.5, screenWidth) },
              ]}
            >
              {isDeviceOwner
                ? isBn
                  ? 'সক্রিয় আছে — সিস্টেম লেভেলে পারমিশন ও আনইনস্টল লক করা।'
                  : 'Enabled — OS-level permission lock and uninstall protection active.'
                : isBn
                  ? 'স্ট্যান্ডার্ড মোড — অ্যাক্সেসিবিলিটি গার্ড ও অ্যাডমিন প্রোটেকশন সক্রিয়।'
                  : 'Standard mode — protected via Accessibility Guard & Device Admin.'}
            </Text>
          </View>
          <View
            style={[
              styles.statusBadge,
              { backgroundColor: isDeviceOwner ? '#DBEAFE' : '#F1F5F9' },
            ]}
          >
            <Text
              style={[
                styles.statusBadgeText,
                {
                  fontSize: rFont(11, screenWidth),
                  color: isDeviceOwner ? '#1D4ED8' : '#64748B',
                },
              ]}
            >
              {isDeviceOwner
                ? isBn
                  ? 'সক্রিয়'
                  : 'Active'
                : isBn
                  ? 'স্ট্যান্ডার্ড'
                  : 'Standard'}
            </Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleWrap: {
    flex: 1,
  },
  headerTitle: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  headerSub: {
    color: 'rgba(255,255,255,0.85)',
    marginTop: 1,
  },
  scrollView: {
    flex: 1,
  },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1.4,
    marginBottom: 16,
  },
  summaryIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryTitle: {
    fontWeight: '800',
  },
  summaryDesc: {
    marginTop: 3,
    lineHeight: 17,
  },
  sectionHeading: {
    fontWeight: '800',
    marginBottom: 10,
  },
  listCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: 14,
  },
  permRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  permIconBox: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  permTextWrap: {
    flex: 1,
  },
  permLabel: {
    fontWeight: '700',
  },
  permDesc: {
    marginTop: 2,
    lineHeight: 16,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  statusBadgeText: {
    fontWeight: '700',
  },
  ownerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
  },
  ownerTextWrap: {
    flex: 1,
  },
});
