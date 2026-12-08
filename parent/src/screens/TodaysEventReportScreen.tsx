import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  Image,
  TouchableOpacity,
  RefreshControl,
  StyleSheet,
  StatusBar,
  Animated,
  type ViewStyle,
  type StyleProp,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  ChevronLeft,
  Smartphone,
  Bell,
  Sun,
  Moon,
} from 'lucide-react-native';
import { RootStackParamList } from '../navigation/AppNavigator';
import apiClient from '../api/client';
import { socket } from '../services/socketService';
import { useTheme, type DashboardTheme } from '../theme/theme';
import { useLanguage } from '../i18n/LanguageContext';
import { DASHBOARD_THEMES } from '@shared/theme';

type Props = NativeStackScreenProps<RootStackParamList, 'TodaysEventReport'>;

interface SkeletonWaveProps {
  width?: number | `${number}%`;
  height: number;
  borderRadius?: number;
  baseColor: string;
  highlightColor: string;
  delayMs?: number;
  style?: StyleProp<ViewStyle>;
}

const SkeletonWave: React.FC<SkeletonWaveProps> = ({
  width = '100%',
  height,
  borderRadius = 10,
  baseColor,
  highlightColor,
  delayMs = 0,
  style,
}) => {
  const waveProgress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let isMounted = true;
    let loopAnim: Animated.CompositeAnimation | null = null;

    const startWave = () => {
      if (!isMounted) return;
      loopAnim = Animated.loop(
        Animated.sequence([
          Animated.timing(waveProgress, {
            toValue: 1,
            duration: 750,
            useNativeDriver: true,
          }),
          Animated.timing(waveProgress, {
            toValue: 0,
            duration: 750,
            useNativeDriver: true,
          }),
        ]),
      );
      loopAnim.start();
    };

    const timer =
      delayMs > 0 ? setTimeout(startWave, delayMs) : (startWave(), null);

    return () => {
      isMounted = false;
      if (timer) clearTimeout(timer);
      loopAnim?.stop();
    };
  }, [delayMs, waveProgress]);

  const highlightOpacity = waveProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.15, 0.72],
  });

  const waveTranslateX = waveProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [-32, 32],
  });

  return (
    <View
      style={[
        {
          width,
          height,
          borderRadius,
          backgroundColor: baseColor,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      <Animated.View
        style={{
          ...StyleSheet.absoluteFill,
          backgroundColor: highlightColor,
          opacity: highlightOpacity,
          transform: [{ translateX: waveTranslateX }],
        }}
      />
    </View>
  );
};

const toLocaleNum = (val: number, lang: string): string => {
  const safe = Math.max(0, Math.round(val || 0));
  if (lang === 'bn') {
    return safe.toLocaleString('bn-BD');
  }
  return String(safe);
};

const formatDurationDynamic = (totalSecs: number, lang: string): string => {
  const safe = Math.max(0, Math.floor(totalSecs || 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const hStr = toLocaleNum(h, lang);
  const mStr = lang === 'bn' ? toLocaleNum(m, lang) : String(m).padStart(h > 0 ? 2 : 1, '0');
  const sStr = lang === 'bn' ? toLocaleNum(s, lang) : String(s).padStart(2, '0');

  if (lang === 'bn') {
    if (h > 0) return `${hStr}ঘ ${mStr}মি ${sStr}সে`;
    if (m > 0) return `${mStr}মি ${sStr}সে`;
    return `${sStr}সে`;
  }

  if (h > 0) return `${hStr}h ${mStr}m ${sStr}s`;
  if (m > 0) return `${mStr}m ${sStr}s`;
  return `${sStr}s`;
};

const getDhakaElapsedSecondsToday = (nowMs: number): number => {
  const dhakaMs = nowMs + 6 * 3600 * 1000;
  const secsSinceMidnight = Math.floor((dhakaMs % 86400000) / 1000);
  return Math.min(86400, Math.max(0, secsSinceMidnight));
};

export default function TodaysEventReportScreen({ route, navigation }: Props) {
  const { device } = route.params;
  const {
    theme: globalTheme,
    dashboardThemeKey,
  } = useTheme();
  const { language, t } = useLanguage();

  const theme = useMemo<
    DashboardTheme & { statusBarStyle: 'light-content' | 'dark-content' }
  >(() => {
    const dash =
      DASHBOARD_THEMES[dashboardThemeKey] || globalTheme.dashboardTheme;
    return {
      ...dash,
      primary: globalTheme.primary || dash.primary,
      primarySoft: globalTheme.primarySoft || dash.primarySoft,
      screenBg: globalTheme.screenBg || dash.screenBg,
      cardBg: globalTheme.cardBg || dash.cardBg,
      textPrimary: globalTheme.textPrimary || dash.textPrimary,
      textSecondary: globalTheme.textSecondary || dash.textSecondary,
      border: globalTheme.border || dash.border,
      statusBarStyle: globalTheme.statusBarStyle || 'light-content',
    };
  }, [dashboardThemeKey, globalTheme]);

  const skeletonBase = theme.primarySoft || theme.border;
  const skeletonHighlight = theme.cardBg || '#FFFFFF';

  const [usageSecondsMap, setUsageSecondsMap] = useState<Record<string, number>>(
    () => {
      const secsObj = (device as any)?.todayUsageSecondsByPackage;
      if (secsObj && typeof secsObj === 'object' && Object.keys(secsObj).length > 0) {
        return secsObj;
      }
      const minsObj = (device as any)?.todayUsageByPackage || {};
      const mapped: Record<string, number> = {};
      Object.entries(minsObj).forEach(([k, v]) => {
        mapped[k] = Math.max(0, Math.floor((Number(v) || 0) * 60));
      });
      return mapped;
    },
  );
  const [visibleAppsCount, setVisibleAppsCount] = useState(10);
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());
  const [lastSyncMs, setLastSyncMs] = useState<number>(() => Date.now());
  const [installedApps, setInstalledApps] = useState<any[]>(
    () => (device as any)?.installedApps || [],
  );
  const [screenEvents, setScreenEvents] = useState<any[]>(
    () => (device as any)?.screenState?.events || [],
  );
  const [requests, setRequests] = useState<any[]>(
    () => (device as any)?.permissionRequests || [],
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchReport = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) setRefreshing(true);
        const [mgmtRes, screenRes, reqRes] = await Promise.all([
          apiClient.get(`/app-management/${device.id}`).catch(() => null),
          apiClient.get(`/device/${device.id}/screen-events`).catch(() => null),
          apiClient
            .get(`/device/permission-requests/${device.id}`)
            .catch(() => null),
        ]);

        if (mgmtRes?.data?.success && mgmtRes.data?.data) {
          const d = mgmtRes.data.data;
          if (
            d.todayUsageSecondsByPackage &&
            typeof d.todayUsageSecondsByPackage === 'object'
          ) {
            setUsageSecondsMap(d.todayUsageSecondsByPackage);
            setLastSyncMs(Date.now());
          } else if (
            d.todayUsageByPackage &&
            typeof d.todayUsageByPackage === 'object'
          ) {
            const mapped: Record<string, number> = {};
            Object.entries(d.todayUsageByPackage).forEach(([k, v]) => {
              mapped[k] = Math.max(0, Math.floor((Number(v) || 0) * 60));
            });
            setUsageSecondsMap(mapped);
            setLastSyncMs(Date.now());
          }
          if (Array.isArray(d.installedApps)) {
            setInstalledApps(d.installedApps);
          }
        }
        if (
          screenRes?.data?.success &&
          Array.isArray(screenRes.data?.data?.events)
        ) {
          setScreenEvents(screenRes.data.data.events);
        }
        if (reqRes?.data?.success && Array.isArray(reqRes.data?.data)) {
          setRequests(reqRes.data.data);
        }
      } catch {
        // Keep existing state on transient errors
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [device.id],
  );

  useEffect(() => {
    fetchReport(false);
  }, [fetchReport]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowTickMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const onUsageSynced = (payload: any) => {
      if (payload?.deviceId === device.id) {
        if (payload?.todayUsageSecondsByPackage) {
          setUsageSecondsMap(payload.todayUsageSecondsByPackage);
          setLastSyncMs(Date.now());
        } else if (payload?.todayUsageByPackage) {
          const mapped: Record<string, number> = {};
          Object.entries(payload.todayUsageByPackage).forEach(([k, v]) => {
            mapped[k] = Math.max(0, Math.floor((Number(v) || 0) * 60));
          });
          setUsageSecondsMap(mapped);
          setLastSyncMs(Date.now());
        }
      }
    };
    const onScreenEvent = (payload: any) => {
      if (payload?.deviceId === device.id && payload?.event) {
        setScreenEvents(prev => [payload.event, ...prev].slice(0, 30));
      }
    };
    socket.on('parent:usage_synced', onUsageSynced);
    socket.on('parent:screen_event', onScreenEvent);
    return () => {
      socket.off('parent:usage_synced', onUsageSynced);
      socket.off('parent:screen_event', onScreenEvent);
    };
  }, [device.id]);

  const appUsageBreakdown = useMemo(() => {
    const byPkg = new Map<string, any>();
    installedApps.forEach(a => {
      if (a?.packageName) byPkg.set(a.packageName, a);
    });

    const isOnline = Boolean((device as any)?.isActive) && !Boolean((device as any)?.isLocked);
    const activePkg = (device as any)?.currentAppPackage || null;
    const liveDeltaSecs = isOnline
      ? Math.min(180, Math.max(0, Math.floor((nowTickMs - lastSyncMs) / 1000)))
      : 0;
    const maxDaySecs = getDhakaElapsedSecondsToday(nowTickMs);

    const rawItems = Object.entries(usageSecondsMap)
      .filter(([pkg]) => pkg !== 'com.android.systemui' && pkg !== 'android')
      .map(([pkg, secs]) => {
        const appObj = byPkg.get(pkg);
        const baseSecs = Math.max(0, Math.floor(Number(secs) || 0));
        const liveSecs = pkg === activePkg ? baseSecs + liveDeltaSecs : baseSecs;
        return {
          packageName: pkg,
          appName: appObj?.appName || pkg,
          appIconUrl: appObj?.appIconUrl || null,
          appObj: appObj || { packageName: pkg, appName: pkg },
          seconds: liveSecs,
        };
      })
      .filter(item => item.seconds > 0)
      .sort((a, b) => b.seconds - a.seconds);

    const rawSum = rawItems.reduce((sum, item) => sum + item.seconds, 0);
    if (rawSum > maxDaySecs && maxDaySecs > 0) {
      const ratio = maxDaySecs / rawSum;
      return rawItems.map(item => ({
        ...item,
        seconds: Math.floor(item.seconds * ratio),
      }));
    }
    return rawItems;
  }, [usageSecondsMap, installedApps, device, nowTickMs, lastSyncMs]);

  const totalSeconds = useMemo(() => {
    const maxDaySecs = getDhakaElapsedSecondsToday(nowTickMs);
    const sum = appUsageBreakdown.reduce((acc, item) => acc + item.seconds, 0);
    return Math.min(maxDaySecs, sum);
  }, [appUsageBreakdown, nowTickMs]);

  const todayStr = useMemo(() => new Date().toDateString(), []);
  const todaysRequests = useMemo(
    () =>
      requests.filter(r => {
        if (!r?.createdAt) return false;
        return new Date(r.createdAt).toDateString() === todayStr;
      }),
    [requests, todayStr],
  );

  const dateLocale = language === 'bn' ? 'bn-BD' : 'en-US';
  const formattedDate = useMemo(
    () =>
      new Date().toLocaleDateString(dateLocale, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }),
    [dateLocale],
  );

  const formatTimeDynamic = useCallback(
    (isoOrMs?: string | number) => {
      if (!isoOrMs) return '';
      const dt = new Date(isoOrMs);
      if (Number.isNaN(dt.getTime())) return '';
      return dt.toLocaleTimeString(dateLocale, {
        hour: '2-digit',
        minute: '2-digit',
      });
    },
    [dateLocale],
  );

  const localizeRequestType = useCallback(
    (type?: string) => {
      if (!type) return '';
      if (language === 'bn') {
        const mapBn: Record<string, string> = {
          APP_ACCESS: 'অ্যাপ অ্যাক্সেস',
          APP_INSTALL: 'অ্যাপ ইনস্টল',
          APP_UNINSTALL: 'অ্যাপ আনইনস্টল',
          WEBSITE_ACCESS: 'ওয়েবসাইট অ্যাক্সেস',
        };
        return mapBn[type] || type.replace(/_/g, ' ');
      }
      return type.replace(/_/g, ' ');
    },
    [language],
  );

  const localizeRequestStatus = useCallback(
    (status?: string) => {
      if (!status) return '';
      if (language === 'bn') {
        const mapBn: Record<string, string> = {
          PENDING: 'অপেক্ষমান',
          APPROVED: 'অনুমোদিত',
          REJECTED: 'প্রত্যাখ্যাত',
          EXPIRED: 'মেয়াদোত্তীর্ণ',
          COMPLETED: 'সম্পন্ন',
        };
        return mapBn[status] || status;
      }
      return status;
    },
    [language],
  );

  const backLabelText = useMemo(() => {
    const translated = t('backLabel');
    if (translated && translated !== 'backLabel') return translated;
    return language === 'bn' ? 'ফিরে যান' : 'Back';
  }, [t, language]);

  const reportTitleText = useMemo(() => {
    const translated = t('todaysEventReport');
    if (translated && translated !== 'todaysEventReport') return translated;
    return language === 'bn' ? 'আজকের ইভেন্ট রিপোর্ট' : "Today's Event Report";
  }, [t, language]);

  const totalScreenLabelText = useMemo(() => {
    const translated = t('totalAppsScreenTimeToday');
    if (translated && translated !== 'totalAppsScreenTimeToday') {
      return translated;
    }
    return language === 'bn'
      ? 'আজকের মোট অ্যাপ স্ক্রিন টাইম'
      : 'Total Apps Screen Time Today';
  }, [t, language]);

  const appsActiveText = useMemo(() => {
    const countStr = toLocaleNum(appUsageBreakdown.length, language);
    return language === 'bn'
      ? `${countStr}টি অ্যাপ সক্রিয়`
      : `${countStr} Apps Active`;
  }, [appUsageBreakdown.length, language]);

  const requestsTodayText = useMemo(() => {
    const countStr = toLocaleNum(todaysRequests.length, language);
    return language === 'bn'
      ? `আজকের ${countStr}টি অনুরোধ`
      : `${countStr} Requests Today`;
  }, [todaysRequests.length, language]);

  const appBreakdownHeadingText = useMemo(() => {
    const countStr = toLocaleNum(appUsageBreakdown.length, language);
    return language === 'bn'
      ? `অ্যাপ স্ক্রিন টাইম বিবরণ (${countStr})`
      : `App Screen Time Breakdown (${countStr})`;
  }, [appUsageBreakdown.length, language]);

  const noAppUsageText = useMemo(() => {
    const translated = t('noAppUsageRecordedToday');
    if (translated && translated !== 'noAppUsageRecordedToday') {
      return translated;
    }
    return language === 'bn'
      ? 'আজ এখনও কোনো অ্যাপ ব্যবহার রেকর্ড হয়নি।'
      : 'No app usage recorded yet for today.';
  }, [t, language]);

  const screenEventsHeadingText = useMemo(() => {
    const countStr = toLocaleNum(screenEvents.length, language);
    return language === 'bn'
      ? `স্ক্রিন চালু / বন্ধ ইভেন্ট (${countStr})`
      : `Screen ON / OFF Events (${countStr})`;
  }, [screenEvents.length, language]);

  const noScreenEventsText = useMemo(() => {
    return language === 'bn'
      ? 'আজ কোনো স্ক্রিন কার্যকলাপের ইভেন্ট রেকর্ড হয়নি।'
      : 'No screen activity events recorded today.';
  }, [language]);

  const requestsHeadingText = useMemo(() => {
    const countStr = toLocaleNum(todaysRequests.length, language);
    return language === 'bn'
      ? `আজকের অ্যাপ ও ওয়েবসাইট অনুরোধ (${countStr})`
      : `Today's App & Website Requests (${countStr})`;
  }, [todaysRequests.length, language]);

  const noRequestsText = useMemo(() => {
    return language === 'bn'
      ? 'আজ কোনো অনুমতি অনুরোধ পাঠানো হয়নি।'
      : 'No permission requests sent today.';
  }, [language]);

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: theme.screenBg }]}
      edges={['top', 'left', 'right']}
    >
      <StatusBar barStyle={theme.statusBarStyle} />

      <View style={[styles.header, { backgroundColor: theme.primary }]}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
          activeOpacity={0.75}
        >
          <ChevronLeft size={20} color="#FFFFFF" strokeWidth={2.4} />
          <Text style={styles.backText}>{backLabelText}</Text>
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 6 }}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {reportTitleText}
          </Text>
          <Text
            style={[styles.headerSub, { color: theme.primarySoft }]}
            numberOfLines={1}
          >
            {device.deviceName} • {formattedDate}
          </Text>
        </View>
      </View>

      {loading ? (
        <ScrollView contentContainerStyle={styles.content}>
          <View
            style={[
              styles.heroCard,
              { backgroundColor: theme.cardBg, borderColor: theme.border },
            ]}
          >
            <SkeletonWave
              width="56%"
              height={13}
              borderRadius={6}
              baseColor={skeletonBase}
              highlightColor={skeletonHighlight}
              delayMs={0}
            />
            <SkeletonWave
              width="42%"
              height={34}
              borderRadius={10}
              baseColor={skeletonBase}
              highlightColor={skeletonHighlight}
              delayMs={100}
              style={{ marginTop: 10 }}
            />
            <View style={styles.heroStatsRow}>
              <SkeletonWave
                width={118}
                height={28}
                borderRadius={999}
                baseColor={skeletonBase}
                highlightColor={skeletonHighlight}
                delayMs={180}
              />
              <SkeletonWave
                width={126}
                height={28}
                borderRadius={999}
                baseColor={skeletonBase}
                highlightColor={skeletonHighlight}
                delayMs={240}
              />
            </View>
          </View>

          <SkeletonWave
            width="48%"
            height={14}
            borderRadius={6}
            baseColor={skeletonBase}
            highlightColor={skeletonHighlight}
            delayMs={140}
            style={{ marginBottom: 8 }}
          />
          <View
            style={[
              styles.card,
              { backgroundColor: theme.cardBg, borderColor: theme.border },
            ]}
          >
            {[0, 1, 2].map(idx => (
              <View
                key={idx}
                style={[styles.appRow, idx > 0 && styles.borderTop, { borderTopColor: theme.border }]}
              >
                <SkeletonWave
                  width={40}
                  height={40}
                  borderRadius={11}
                  baseColor={skeletonBase}
                  highlightColor={skeletonHighlight}
                  delayMs={idx * 120}
                />
                <View style={{ flex: 1, marginLeft: 12, gap: 8 }}>
                  <SkeletonWave
                    width="72%"
                    height={13}
                    borderRadius={6}
                    baseColor={skeletonBase}
                    highlightColor={skeletonHighlight}
                    delayMs={idx * 120 + 60}
                  />
                  <SkeletonWave
                    width="100%"
                    height={6}
                    borderRadius={3}
                    baseColor={skeletonBase}
                    highlightColor={skeletonHighlight}
                    delayMs={idx * 120 + 110}
                  />
                </View>
              </View>
            ))}
          </View>

          <SkeletonWave
            width="44%"
            height={14}
            borderRadius={6}
            baseColor={skeletonBase}
            highlightColor={skeletonHighlight}
            delayMs={220}
            style={{ marginBottom: 8 }}
          />
          <View
            style={[
              styles.card,
              { backgroundColor: theme.cardBg, borderColor: theme.border, gap: 10 },
            ]}
          >
            {[0, 1].map(idx => (
              <SkeletonWave
                key={idx}
                width="100%"
                height={24}
                borderRadius={7}
                baseColor={skeletonBase}
                highlightColor={skeletonHighlight}
                delayMs={260 + idx * 110}
              />
            ))}
          </View>
        </ScrollView>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchReport(true)}
              colors={[theme.primary]}
              tintColor={theme.primary}
            />
          }
        >
          {/* Total Screen Time Hero */}
          <View
            style={[
              styles.heroCard,
              { backgroundColor: theme.cardBg, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.heroLabel, { color: theme.textSecondary }]}>
              {totalScreenLabelText}
            </Text>
            <Text style={[styles.heroValue, { color: theme.primary }]}>
              {formatDurationDynamic(totalSeconds, language)}
            </Text>
            <View style={styles.heroStatsRow}>
              <View
                style={[
                  styles.heroPill,
                  { backgroundColor: theme.primarySoft },
                ]}
              >
                <View style={styles.pillInner}>
                  <Smartphone
                    size={13}
                    color={theme.primary}
                    strokeWidth={2.2}
                  />
                  <Text style={[styles.heroPillText, { color: theme.primary }]}>
                    {appsActiveText}
                  </Text>
                </View>
              </View>
              <View
                style={[
                  styles.heroPill,
                  { backgroundColor: theme.primarySoft },
                ]}
              >
                <View style={styles.pillInner}>
                  <Bell size={13} color={theme.primary} strokeWidth={2.2} />
                  <Text style={[styles.heroPillText, { color: theme.primary }]}>
                    {requestsTodayText}
                  </Text>
                </View>
              </View>
            </View>
          </View>

          {/* App Usage Breakdown */}
          <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
            {appBreakdownHeadingText}
          </Text>
          <View
            style={[
              styles.card,
              { backgroundColor: theme.cardBg, borderColor: theme.border },
            ]}
          >
            {appUsageBreakdown.length === 0 ? (
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                {noAppUsageText}
              </Text>
            ) : (
              <>
                {appUsageBreakdown.slice(0, visibleAppsCount).map((item, idx) => {
                  const share =
                    totalSeconds > 0
                      ? Math.max(
                        4,
                        Math.round((item.seconds / totalSeconds) * 100),
                      )
                      : 0;
                  return (
                    <TouchableOpacity
                      key={item.packageName}
                      activeOpacity={0.75}
                      onPress={() =>
                        navigation.navigate('AppDetailUsage', {
                          device: device as any,
                          app: item.appObj,
                        })
                      }
                      style={[
                        styles.appRow,
                        idx > 0 && [styles.borderTop, { borderTopColor: theme.border }],
                      ]}
                    >
                      <View
                        style={[
                          styles.appIconBox,
                          { backgroundColor: theme.primarySoft },
                        ]}
                      >
                        {item.appIconUrl ? (
                          <Image
                            source={{
                              uri: item.appIconUrl.startsWith('http')
                                ? item.appIconUrl
                                : `data:image/png;base64,${item.appIconUrl}`,
                            }}
                            style={styles.appIconImg}
                          />
                        ) : (
                          <Text
                            style={[
                              styles.appIconLetter,
                              { color: theme.primary },
                            ]}
                          >
                            {item.appName.charAt(0).toUpperCase()}
                          </Text>
                        )}
                      </View>
                      <View style={{ flex: 1, marginLeft: 12 }}>
                        <View style={styles.appTopLine}>
                          <Text
                            style={[styles.appName, { color: theme.textPrimary }]}
                            numberOfLines={1}
                          >
                            {item.appName}
                          </Text>
                          <Text style={[styles.appDur, { color: theme.primary }]}>
                            {formatDurationDynamic(item.seconds, language)}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.barTrack,
                            { backgroundColor: theme.screenBg },
                          ]}
                        >
                          <View
                            style={[
                              styles.barFill,
                              {
                                width: `${share}%`,
                                backgroundColor: theme.primary,
                              },
                            ]}
                          />
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })}
                {appUsageBreakdown.length > visibleAppsCount && (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => setVisibleAppsCount(prev => prev + 10)}
                    style={{
                      marginTop: 10,
                      paddingVertical: 10,
                      borderRadius: 10,
                      backgroundColor: theme.primarySoft,
                      alignItems: 'center',
                    }}
                  >
                    <Text
                      style={{
                        color: theme.primary,
                        fontWeight: '700',
                        fontSize: 13,
                      }}
                    >
                      {language === 'bn'
                        ? `আরও দেখুন (${appUsageBreakdown.length - visibleAppsCount}টি বাকি)`
                        : `Load More Apps (${appUsageBreakdown.length - visibleAppsCount} more)`}
                    </Text>
                  </TouchableOpacity>
                )}
              </>
            )}
          </View>

          {/* Today's Screen ON/OFF Activity */}
          <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
            {screenEventsHeadingText}
          </Text>
          <View
            style={[
              styles.card,
              { backgroundColor: theme.cardBg, borderColor: theme.border },
            ]}
          >
            {screenEvents.length === 0 ? (
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                {noScreenEventsText}
              </Text>
            ) : (
              screenEvents.slice(0, 15).map((ev, idx) => {
                const isOn = ev.state === 'ON';
                const label = isOn
                  ? language === 'bn'
                    ? 'স্ক্রিন চালু হয়েছে'
                    : 'Screen Turned ON'
                  : language === 'bn'
                    ? 'স্ক্রিন বন্ধ হয়েছে'
                    : 'Screen Turned OFF';

                return (
                  <View
                    key={ev.id || String(idx)}
                    style={[
                      styles.eventRow,
                      idx > 0 && [styles.borderTop, { borderTopColor: theme.border }],
                    ]}
                  >
                    <View style={styles.eventLeft}>
                      {isOn ? (
                        <Sun size={15} color="#D97706" strokeWidth={2.2} />
                      ) : (
                        <Moon
                          size={15}
                          color={theme.textSecondary}
                          strokeWidth={2.2}
                        />
                      )}
                      <Text
                        style={[
                          styles.eventTitle,
                          { color: theme.textPrimary },
                        ]}
                      >
                        {label}
                      </Text>
                    </View>
                    <Text
                      style={[styles.eventTime, { color: theme.textSecondary }]}
                    >
                      {formatTimeDynamic(ev.occurredAt || ev.createdAt || ev.timestamp)}
                    </Text>
                  </View>
                );
              })
            )}
          </View>

          {/* Today's Permission Requests */}
          <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
            {requestsHeadingText}
          </Text>
          <View
            style={[
              styles.card,
              { backgroundColor: theme.cardBg, borderColor: theme.border },
            ]}
          >
            {todaysRequests.length === 0 ? (
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                {noRequestsText}
              </Text>
            ) : (
              todaysRequests.slice(0, 15).map((reqItem, idx) => (
                <View
                  key={reqItem.id}
                  style={[
                    styles.eventRow,
                    idx > 0 && [styles.borderTop, { borderTopColor: theme.border }],
                  ]}
                >
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text
                      style={[styles.eventTitle, { color: theme.textPrimary }]}
                      numberOfLines={1}
                    >
                      {reqItem.appName ||
                        reqItem.packageName ||
                        localizeRequestType(reqItem.type)}
                    </Text>
                    <Text
                      style={[styles.eventSub, { color: theme.textSecondary }]}
                    >
                      {localizeRequestType(reqItem.type)} •{' '}
                      {localizeRequestStatus(reqItem.status)}
                    </Text>
                  </View>
                  <Text
                    style={[styles.eventTime, { color: theme.textSecondary }]}
                  >
                    {formatTimeDynamic(reqItem.createdAt)}
                  </Text>
                </View>
              ))
            )}
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingRight: 8,
    gap: 2,
  },
  backText: { color: '#FFFFFF', fontSize: 15.5, fontWeight: '700' },
  headerTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '800' },
  headerSub: { fontSize: 12, marginTop: 1, fontWeight: '500' },
  content: { padding: 14, paddingBottom: 32 },
  heroCard: {
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    marginBottom: 16,
    alignItems: 'center',
  },
  heroLabel: { fontSize: 12.5, fontWeight: '700' },
  heroValue: { fontSize: 32, fontWeight: '900', marginTop: 4 },
  heroStatsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
    marginTop: 12,
  },
  heroPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  pillInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  heroPillText: { fontSize: 12, fontWeight: '700' },
  sectionTitle: { fontSize: 14, fontWeight: '800', marginBottom: 8 },
  card: {
    borderRadius: 16,
    padding: 13,
    borderWidth: 1,
    marginBottom: 16,
  },
  emptyText: { fontSize: 13, textAlign: 'center', paddingVertical: 10 },
  appRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10 },
  borderTop: { borderTopWidth: 1 },
  appIconBox: {
    width: 40,
    height: 40,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  appIconImg: { width: '100%', height: '100%' },
  appIconLetter: { fontSize: 16, fontWeight: '800' },
  appTopLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  appName: { fontSize: 14, fontWeight: '700', flex: 1, marginRight: 8 },
  appDur: { fontSize: 13, fontWeight: '800' },
  barTrack: { height: 6, borderRadius: 3, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 3 },
  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 9,
  },
  eventLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
    paddingRight: 8,
  },
  eventTitle: { fontSize: 13.5, fontWeight: '700' },
  eventSub: { fontSize: 11.5, marginTop: 1 },
  eventTime: { fontSize: 12, fontWeight: '600' },
});