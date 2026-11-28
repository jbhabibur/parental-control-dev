import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  View,
  Image,
  Text,
  TouchableOpacity,
  TextInput,
  FlatList,
  ScrollView,
  Modal,
  StyleSheet,
  Alert,
  LayoutAnimation,
  Platform,
  UIManager,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import { AppLimitRulePayload } from './AppLimitsScreen';
import { socket } from '../services/socketService';
import apiClient from '../api/client';

export interface ChildAppItem {
  id: string;
  packageName: string;
  appName: string;
  appIconUrl?: string | null;
  isSystemApp: boolean;
  isEmergencyApp?: boolean;
  isInstalled: boolean;
  isBlocked?: boolean;
  isAlwaysAllowed?: boolean;
  installedAt: string;
  uninstalledAt: string | null;
}

export interface ChildDeviceItem {
  id: string;
  hardwareId: string;
  deviceName: string;
  deviceModel: string;
  isActive: boolean;
  installedApps?: ChildAppItem[];
  uninstalledApps?: ChildAppItem[];
  todayUsageByPackage?: Record<string, number>;
  appLimitRules?: Array<
    Omit<AppLimitRulePayload, 'apps'> & {
      apps?: ChildAppItem[];
      targetPackages?: string[];
    }
  >;
}

type RuleCategory = 'BLOCKED' | 'ALLOWED';

type AccordionSectionKey = 'BLOCKED' | 'ALLOWED' | 'LIMITS';

if (
  Platform.OS === 'android' &&
  UIManager.setLayoutAnimationEnabledExperimental
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

type Props = NativeStackScreenProps<RootStackParamList, 'AppManagement'>;

// Emergency, dialer, and essential system packages that must remain accessible
const PROTECTED_EMERGENCY_DIALER_PACKAGES = new Set([
  'com.android.phone',
  'com.android.dialer',
  'com.google.android.dialer',
  'com.samsung.android.dialer',
  'com.miui.incallui',
  'com.android.incallui',
  'com.android.server.telecom',
  'com.android.emergency',
  'com.google.android.apps.safetyhub',
  'com.android.settings',
  'com.android.systemui',
]);

const isProtectedSystemOrDialerApp = (app: ChildAppItem) => {
  return Boolean(
    app.isSystemApp ||
      app.isEmergencyApp ||
      PROTECTED_EMERGENCY_DIALER_PACKAGES.has(app.packageName),
  );
};

const formatUsageDuration = (mins?: number) => {
  if (!mins || mins <= 0) return '0m';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h 0m`;
  return `${m}m`;
};

const formatRuleSubtitle = (rule: AppLimitRulePayload) => {
  if (rule.limitType === 'TOTAL_TIME') {
    const h = Math.floor(rule.totalMinutes / 60);
    const m = rule.totalMinutes % 60;
    const dur = h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
    return `Total Limit • ${dur}/day`;
  }
  if (rule.limitType === 'INDIVIDUAL_TIME') {
    return `Individual Limits • ${rule.apps.length} apps`;
  }
  return `Downtime • ${rule.downtimeStart} - ${rule.downtimeEnd}`;
};

const AppManagementScreen: React.FC<Props> = ({ route, navigation }) => {
  const initialDevice = route.params?.device as ChildDeviceItem;

  const [activeTab, setActiveTab] = useState<'MANAGEMENT' | 'APPLICATIONS'>(
    'MANAGEMENT',
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [installedApps, setInstalledApps] = useState<ChildAppItem[]>(
    initialDevice?.installedApps || [],
  );

  const [todayUsageMap, setTodayUsageMap] = useState<Record<string, number>>(
    initialDevice?.todayUsageByPackage || {},
  );

  const [blockedPackages, setBlockedPackages] = useState<string[]>(() =>
    (initialDevice?.installedApps || [])
      .filter(app => !isProtectedSystemOrDialerApp(app) && app.isBlocked)
      .map(app => app.packageName),
  );
  const [allowedPackages, setAllowedPackages] = useState<string[]>(() =>
    (initialDevice?.installedApps || [])
      .filter(app => !isProtectedSystemOrDialerApp(app) && app.isAlwaysAllowed)
      .map(app => app.packageName),
  );

  const [savedLimitRules, setSavedLimitRules] = useState<AppLimitRulePayload[]>(
    () => {
      const rawRules = initialDevice?.appLimitRules || [];
      const allApps = initialDevice?.installedApps || [];
      return rawRules.map(rule => ({
        ...rule,
        remark: rule.remark || '',
        downtimeStart: rule.downtimeStart || '10:00 PM',
        downtimeEnd: rule.downtimeEnd || '07:00 AM',
        geofenceName: rule.geofenceName || 'Geofence Zone',
        apps:
          rule.apps ||
          allApps.filter(app =>
            (rule.targetPackages || []).includes(app.packageName),
          ),
      }));
    },
  );

  const [activeModalCategory, setActiveModalCategory] =
    useState<RuleCategory | null>(null);
  const [modalDraftSelection, setModalDraftSelection] = useState<string[]>([]);

  // Accordion sections (all expanded initially)
  const [expandedSections, setExpandedSections] = useState<
    Record<AccordionSectionKey, boolean>
  >({ BLOCKED: true, ALLOWED: true, LIMITS: true });

  const toggleSection = (key: AccordionSectionKey) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpandedSections(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const [removalTarget, setRemovalTarget] = useState<
    | { type: 'APP'; app: ChildAppItem; category: RuleCategory }
    | { type: 'LIMIT_RULE'; rule: AppLimitRulePayload }
    | null
  >(null);

  const applyAppStateFromServer = useCallback(
    (appsList: ChildAppItem[], rawLimitRules?: any[]) => {
      setInstalledApps(appsList);
      setBlockedPackages(
        appsList
          .filter(a => !isProtectedSystemOrDialerApp(a) && a.isBlocked)
          .map(a => a.packageName),
      );
      setAllowedPackages(
        appsList
          .filter(a => !isProtectedSystemOrDialerApp(a) && a.isAlwaysAllowed)
          .map(a => a.packageName),
      );

      if (Array.isArray(rawLimitRules)) {
        setSavedLimitRules(
          rawLimitRules.map((rule: any) => ({
            ...rule,
            remark: rule.remark || '',
            downtimeStart: rule.downtimeStart || '10:00 PM',
            downtimeEnd: rule.downtimeEnd || '07:00 AM',
            geofenceName: rule.geofenceName || 'Geofence Zone',
            apps: appsList.filter(app =>
              (rule.targetPackages || []).includes(app.packageName),
            ),
          })),
        );
      }
    },
    [],
  );

  const fetchLatestAppManagement = useCallback(async () => {
    if (!initialDevice?.id) return;
    try {
      const res = await apiClient.get(`/app-management/${initialDevice.id}`);
      const data = res.data?.data;
      if (!data) return;

      const appsSource: ChildAppItem[] = Array.isArray(data.apps)
        ? data.apps
        : initialDevice?.installedApps || [];

      applyAppStateFromServer(appsSource, data.appLimitRules);
    } catch (err) {
      console.log('App management initial fetch skipped:', err);
    }
  }, [
    initialDevice?.id,
    initialDevice?.installedApps,
    applyAppStateFromServer,
  ]);

  useFocusEffect(
    useCallback(() => {
      fetchLatestAppManagement();
    }, [fetchLatestAppManagement]),
  );

  useEffect(() => {
    const handleFamilySync = (payload: { devices?: ChildDeviceItem[] }) => {
      const matched = payload?.devices?.find(d => d.id === initialDevice?.id);
      if (!matched) return;

      if (Array.isArray(matched.installedApps)) {
        applyAppStateFromServer(matched.installedApps, matched.appLimitRules);
      }
      if (matched.todayUsageByPackage) {
        setTodayUsageMap(matched.todayUsageByPackage);
      }
    };

    const handleAppsUpdated = (payload: {
      deviceId: string;
      installedApps: ChildAppItem[];
      appLimitRules?: any[];
    }) => {
      if (payload.deviceId === initialDevice?.id) {
        applyAppStateFromServer(
          payload.installedApps || [],
          payload.appLimitRules,
        );
      }
    };

    const handleUsageSynced = (payload: {
      deviceId?: string;
      todayUsageByPackage?: Record<string, number>;
    }) => {
      if (
        payload?.deviceId === initialDevice?.id &&
        payload.todayUsageByPackage
      ) {
        setTodayUsageMap(prev => ({
          ...prev,
          ...payload.todayUsageByPackage,
        }));
      }
    };

    socket.on('family:sync', handleFamilySync);
    socket.on('parent:apps_updated', handleAppsUpdated);
    socket.on('parent:usage_synced', handleUsageSynced);

    return () => {
      socket.off('family:sync', handleFamilySync);
      socket.off('parent:apps_updated', handleAppsUpdated);
      socket.off('parent:usage_synced', handleUsageSynced);
    };
  }, [initialDevice?.id, applyAppStateFromServer]);

  const syncRuleChange = async (
    type: RuleCategory,
    updatedPackages: string[],
  ) => {
    if (!initialDevice?.id) return;

    setInstalledApps(prev =>
      prev.map(app => {
        if (isProtectedSystemOrDialerApp(app)) {
          return { ...app, isBlocked: false };
        }
        if (type === 'BLOCKED') {
          const isNowBlocked = updatedPackages.includes(app.packageName);
          return {
            ...app,
            isBlocked: isNowBlocked,
            isAlwaysAllowed: isNowBlocked ? false : app.isAlwaysAllowed,
          };
        } else {
          const wasAllowed = app.isAlwaysAllowed;
          const isNowAllowed = updatedPackages.includes(app.packageName);
          return {
            ...app,
            isAlwaysAllowed: isNowAllowed,
            // When added to AlwaysAllowed OR just removed from AlwaysAllowed, keep isBlocked false
            // so a removed app becomes Standard Access and can then be blocked or time-limited
            isBlocked: isNowAllowed || wasAllowed ? false : app.isBlocked,
          };
        }
      }),
    );

    // Condition 3: Automatically prune any app now in Blocked or Always Allowed from local limit rules
    const restrictedNow = new Set(
      type === 'BLOCKED'
        ? [...updatedPackages, ...allowedPackages]
        : [...blockedPackages, ...updatedPackages],
    );
    setSavedLimitRules(prev =>
      prev
        .map(rule => {
          const nextApps = (rule.apps || []).filter(
            a => !restrictedNow.has(a.packageName),
          );
          const nextTargets = (rule.targetPackages || []).filter(
            pkg => !restrictedNow.has(pkg),
          );
          return {
            ...rule,
            apps: nextApps,
            targetPackages: nextTargets,
          };
        })
        .filter(rule => rule.apps.length > 0),
    );

    try {
      const res =
        type === 'BLOCKED'
          ? await apiClient.put(
              `/app-management/${initialDevice.id}/blocked-apps`,
              {
                blockedPackages: updatedPackages,
              },
            )
          : await apiClient.put(
              `/app-management/${initialDevice.id}/allowed-apps`,
              {
                allowedPackages: updatedPackages,
              },
            );
      if (res.data?.data?.apps) {
        applyAppStateFromServer(
          res.data.data.apps,
          res.data.data.appLimitRules,
        );
      }
    } catch (err: any) {
      const serverCode = err?.response?.data?.code;
      if (serverCode === 'REMOVE_FROM_ALWAYS_ALLOWED_FIRST') {
        await fetchLatestAppManagement();
        Alert.alert(
          'Action Required',
          'Remove the app from Always Allowed first before blocking it.',
        );
        return;
      }

      console.error('Failed to save app rule via REST:', err);
      if (socket.connected) {
        if (type === 'BLOCKED') {
          socket.emit('parent:update_blocked_apps', {
            deviceId: initialDevice.id,
            blockedPackages: updatedPackages,
          });
        } else {
          socket.emit('parent:update_allowed_apps', {
            deviceId: initialDevice.id,
            allowedPackages: updatedPackages,
          });
        }
      } else {
        await fetchLatestAppManagement();
        Alert.alert(
          'Sync Error',
          'Could not save app rule to server. Please check your internet connection.',
        );
      }
    }
  };

  const syncDeleteLimitRule = async (ruleId: string) => {
    if (!initialDevice?.id) return;

    try {
      await apiClient.delete(
        `/app-management/${initialDevice.id}/limits/${ruleId}`,
      );
    } catch (err) {
      console.error('Failed to delete time limit rule via REST:', err);
      if (socket.connected) {
        socket.emit('parent:delete_app_limit', {
          deviceId: initialDevice.id,
          ruleId,
        });
      }
    }
  };

  // Manageable user apps excluding emergency/dialer/core system apps
  const userApps = useMemo(
    () => installedApps.filter(app => !isProtectedSystemOrDialerApp(app)),
    [installedApps],
  );

  const limitedPackagesSet = useMemo(() => {
    const pkgSet = new Set<string>();
    savedLimitRules.forEach(rule => {
      rule.apps?.forEach(app => pkgSet.add(app.packageName));
    });
    return pkgSet;
  }, [savedLimitRules]);

  const blockedAppsList = useMemo(
    () =>
      userApps.filter(
        app =>
          blockedPackages.includes(app.packageName) &&
          !allowedPackages.includes(app.packageName),
      ),
    [userApps, blockedPackages, allowedPackages],
  );

  const allowedAppsList = useMemo(
    () => userApps.filter(app => allowedPackages.includes(app.packageName)),
    [userApps, allowedPackages],
  );

  const filteredApps = useMemo(() => {
    if (!searchQuery.trim()) {
      return userApps;
    }

    const q = searchQuery.toLowerCase();
    return userApps.filter(
      app =>
        app.appName.toLowerCase().includes(q) ||
        app.packageName.toLowerCase().includes(q),
    );
  }, [userApps, searchQuery]);

  const openRuleSelectorModal = (category: RuleCategory) => {
    setActiveModalCategory(category);
    if (category === 'BLOCKED') {
      // Never include Always Allowed apps in the block selection draft
      setModalDraftSelection(
        blockedPackages.filter(pkg => !allowedPackages.includes(pkg)),
      );
    } else {
      setModalDraftSelection([...allowedPackages]);
    }
  };

  const toggleDraftSelection = (packageName: string) => {
    const isInAlwaysAllowed = allowedPackages.includes(packageName);
    const isInBlocked = blockedPackages.includes(packageName);
    const isInAppLimits = limitedPackagesSet.has(packageName);

    // Strict Single Effective Policy & Mutual Exclusion Enforcement:
    // An app cannot be in Always Allowed, Blocked, and App Limit at the same time.
    if (activeModalCategory === 'BLOCKED') {
      if (isInAlwaysAllowed) {
        Alert.alert(
          '∞ Always Allowed Policy Active',
          'This app is currently in Always Allowed (Priority 2). Remove it from Always Allowed first before blocking it.',
        );
        return;
      }
      if (isInAppLimits && !isInBlocked) {
        Alert.alert(
          '⏱ App Limit Policy Active',
          'This app currently has an App Time Limit (Priority 4). Remove it from App Time Limits first before blocking it.',
        );
        return;
      }
    } else if (activeModalCategory === 'ALLOWED') {
      if (isInBlocked && !isInAlwaysAllowed) {
        Alert.alert(
          '🚫 Blocked Policy Active',
          'This app is currently in Blocked Apps (Priority 3). Remove/unblock it from Blocked Apps first before adding it to Always Allowed.',
        );
        return;
      }
      if (isInAppLimits && !isInAlwaysAllowed) {
        Alert.alert(
          '⏱ App Limit Policy Active',
          'This app currently has an App Time Limit (Priority 4). Remove it from App Time Limits first before adding it to Always Allowed.',
        );
        return;
      }
    }

    setModalDraftSelection(prev =>
      prev.includes(packageName)
        ? prev.filter(pkg => pkg !== packageName)
        : [...prev, packageName],
    );
  };

  const confirmModalSelection = () => {
    if (!activeModalCategory) return;

    if (activeModalCategory === 'BLOCKED') {
      const sanitizedBlocked = modalDraftSelection.filter(
        pkg => !allowedPackages.includes(pkg),
      );
      setBlockedPackages(sanitizedBlocked);
      syncRuleChange('BLOCKED', sanitizedBlocked);
    } else {
      setAllowedPackages(modalDraftSelection);
      setBlockedPackages(prev =>
        prev.filter(pkg => !modalDraftSelection.includes(pkg)),
      );
      syncRuleChange('ALLOWED', modalDraftSelection);
    }

    setActiveModalCategory(null);
  };

  const confirmRemoval = () => {
    if (!removalTarget) return;

    if (removalTarget.type === 'LIMIT_RULE') {
      const ruleId = removalTarget.rule.id;
      const updatedRules = savedLimitRules.filter(r => r.id !== ruleId);
      setSavedLimitRules(updatedRules);
      syncDeleteLimitRule(ruleId);
    } else {
      const { app, category } = removalTarget;
      if (category === 'BLOCKED') {
        const updated = blockedPackages.filter(pkg => pkg !== app.packageName);
        setBlockedPackages(updated);
        syncRuleChange('BLOCKED', updated);
      } else {
        // Removing from Always Allowed restores normal unblocked/manageable state
        const updated = allowedPackages.filter(pkg => pkg !== app.packageName);
        setAllowedPackages(updated);
        syncRuleChange('ALLOWED', updated);
      }
    }

    setRemovalTarget(null);
  };

  const navigateToAppLimits = (existingRule?: AppLimitRulePayload) => {
    navigation.navigate('AppLimits', {
      device: {
        ...initialDevice,
        installedApps,
      },
      existingRule,
      blockedPackages,
      alwaysAllowedPackages: allowedPackages,
      onSaveRule: (savedRule: AppLimitRulePayload) => {
        setSavedLimitRules(prev => {
          const exists = prev.some(r => r.id === savedRule.id);
          return exists
            ? prev.map(r => (r.id === savedRule.id ? savedRule : r))
            : [...prev, savedRule];
        });
      },
    });
  };

  const renderAppIcon = (
    app: ChildAppItem,
    boxStyle: any,
    letterStyle: any,
    fallbackLetter?: string,
  ) => {
    if (app.appIconUrl) {
      const uri =
        app.appIconUrl.startsWith('http') || app.appIconUrl.startsWith('data:')
          ? app.appIconUrl
          : `data:image/png;base64,${app.appIconUrl}`;
      return (
        <View style={[boxStyle, { overflow: 'hidden' }]}>
          <Image
            source={{ uri }}
            style={styles.realAppIconImage}
            resizeMode="cover"
          />
        </View>
      );
    }
    return (
      <View style={boxStyle}>
        <Text style={letterStyle}>
          {fallbackLetter || (app.appName ? app.appName.charAt(0).toUpperCase() : '?')}
        </Text>
      </View>
    );
  };

  const navigateToAppDetail = (app: ChildAppItem) => {
    const latestApp =
      installedApps.find(a => a.packageName === app.packageName) || app;
    const isAllowed = allowedPackages.includes(latestApp.packageName);
    const isBlocked =
      !isAllowed && blockedPackages.includes(latestApp.packageName);
    const matchingRule = savedLimitRules.find(r =>
      r.apps?.some(a => a.packageName === latestApp.packageName),
    );

    navigation.navigate('AppDetailUsage', {
      device: {
        ...initialDevice,
        installedApps,
        todayUsageByPackage: todayUsageMap,
      },
      app: latestApp,
      isBlocked,
      isAlwaysAllowed: isAllowed,
      activeLimitRule: matchingRule,
    });
  };

  const renderAccordionHeader = (
    sectionKey: AccordionSectionKey,
    title: string,
    description: string,
    count: number,
    manageLabel: string,
    onManage: () => void,
  ) => {
    const isExpanded = expandedSections[sectionKey];
    return (
      <TouchableOpacity
        style={styles.ruleRow}
        activeOpacity={0.7}
        onPress={() => toggleSection(sectionKey)}
      >
        <View style={styles.ruleTextGroup}>
          <View style={styles.accordionTitleRow}>
            <Text style={styles.ruleTitle}>{title}</Text>
            <View
              style={[styles.countBadge, count > 0 && styles.countBadgeActive]}
            >
              <Text
                style={[
                  styles.countBadgeText,
                  count > 0 && styles.countBadgeTextActive,
                ]}
              >
                {count}
              </Text>
            </View>
          </View>
          <Text style={styles.ruleDesc}>{description}</Text>
        </View>

        <View style={styles.accordionActions}>
          <TouchableOpacity
            style={styles.manageBtn}
            activeOpacity={0.75}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            onPress={onManage}
          >
            <Text style={styles.manageBtnText}>{manageLabel}</Text>
          </TouchableOpacity>
          <Text style={styles.accordionChevron}>{isExpanded ? '▾' : '▸'}</Text>
        </View>
      </TouchableOpacity>
    );
  };

  const renderEmptySection = (message: string) => (
    <View style={styles.nestedAppsWrapper}>
      <Text style={styles.sectionEmptyText}>{message}</Text>
    </View>
  );

  const formatTimestamp = (isoDate?: string) => {
    if (!isoDate) return '';
    const date = new Date(isoDate);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const renderSectionApps = (apps: ChildAppItem[], category: RuleCategory) => {
    if (apps.length === 0) {
      return renderEmptySection(
        category === 'BLOCKED'
          ? 'No blocked apps yet. Tap Edit to add.'
          : 'No always allowed apps yet. Tap Edit to add.',
      );
    }

    return (
      <View style={styles.nestedAppsWrapper}>
        {apps.map(item => (
          <TouchableOpacity
            key={item.packageName}
            style={styles.cleanAppRow}
            activeOpacity={0.7}
            onPress={() => navigateToAppDetail(item)}
          >
            {renderAppIcon(
              item,
              styles.cleanAppIconBox,
              styles.cleanAppIconLetter,
            )}

            <Text style={styles.cleanAppName} numberOfLines={1}>
              {item.appName}
            </Text>

            <View style={styles.cleanRowActions}>
              <View
                style={
                  category === 'ALLOWED'
                    ? styles.stateIconAllowed
                    : styles.stateIconBlocked
                }
              >
                <Text
                  style={
                    category === 'ALLOWED'
                      ? styles.stateInfinityText
                      : styles.stateIconText
                  }
                >
                  {category === 'ALLOWED' ? '∞' : '🚫'}
                </Text>
              </View>

              <TouchableOpacity
                style={styles.removeIconBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                onPress={() =>
                  setRemovalTarget({ type: 'APP', app: item, category })
                }
              >
                <Text style={styles.removeIconText}>✕</Text>
              </TouchableOpacity>

              <Text style={styles.cleanRowChevron}>›</Text>
            </View>
          </TouchableOpacity>
        ))}
      </View>
    );
  };

  const confirmRemovalAndBlock = async () => {
    if (!removalTarget || removalTarget.type !== 'APP' || !initialDevice?.id) {
      return;
    }
    const { app } = removalTarget;
    setRemovalTarget(null);

    try {
      const res = await apiClient.patch(
        `/app-management/${initialDevice.id}/app/${encodeURIComponent(
          app.packageName,
        )}/policy`,
        { action: 'REMOVE_ALWAYS_ALLOWED_AND_BLOCK' },
      );
      if (res.data?.data?.apps) {
        applyAppStateFromServer(
          res.data.data.apps,
          res.data.data.appLimitRules,
        );
      } else {
        await fetchLatestAppManagement();
      }
    } catch {
      await fetchLatestAppManagement();
      Alert.alert(
        'Sync Error',
        'Could not block app after removing from Always Allowed.',
      );
    }
  };

  const handleSingleAppQuickAction = async (
    item: ChildAppItem,
    isCurrentlyAllowed: boolean,
    isCurrentlyBlocked: boolean,
  ) => {
    if (!initialDevice?.id) return;

    if (isCurrentlyAllowed) {
      Alert.alert(
        'Always Allowed App',
        `"${item.appName}" is in Always Allowed. Remove it from Always Allowed first if you want to block or limit it.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Remove (Keep Allowed)',
            onPress: async () => {
              try {
                const res = await apiClient.patch(
                  `/app-management/${initialDevice.id}/app/${encodeURIComponent(
                    item.packageName,
                  )}/policy`,
                  { action: 'REMOVE_ALWAYS_ALLOWED' },
                );
                if (res.data?.data?.apps) {
                  applyAppStateFromServer(
                    res.data.data.apps,
                    res.data.data.appLimitRules,
                  );
                } else {
                  fetchLatestAppManagement();
                }
              } catch {
                Alert.alert('Error', 'Could not update app policy.');
              }
            },
          },
          {
            text: 'Remove & Block App',
            style: 'destructive',
            onPress: async () => {
              try {
                const res = await apiClient.patch(
                  `/app-management/${initialDevice.id}/app/${encodeURIComponent(
                    item.packageName,
                  )}/policy`,
                  { action: 'REMOVE_ALWAYS_ALLOWED_AND_BLOCK' },
                );
                if (res.data?.data?.apps) {
                  applyAppStateFromServer(
                    res.data.data.apps,
                    res.data.data.appLimitRules,
                  );
                } else {
                  fetchLatestAppManagement();
                }
              } catch {
                Alert.alert('Error', 'Could not update app policy.');
              }
            },
          },
        ],
      );
      return;
    }

    const nextAction = isCurrentlyBlocked ? 'UNBLOCK' : 'BLOCK';
    try {
      const res = await apiClient.patch(
        `/app-management/${initialDevice.id}/app/${encodeURIComponent(
          item.packageName,
        )}/policy`,
        { action: nextAction },
      );
      if (res.data?.data?.apps) {
        applyAppStateFromServer(
          res.data.data.apps,
          res.data.data.appLimitRules,
        );
      } else {
        fetchLatestAppManagement();
      }
    } catch (err: any) {
      if (err?.response?.data?.code === 'REMOVE_FROM_ALWAYS_ALLOWED_FIRST') {
        Alert.alert('Action Required', err.response.data.message);
      } else {
        Alert.alert('Sync Error', 'Could not update app policy.');
      }
    }
  };

  const renderApplicationRow = ({ item }: { item: ChildAppItem }) => {
    const isAllowed = allowedPackages.includes(item.packageName);
    const isBlocked = !isAllowed && blockedPackages.includes(item.packageName);
    const isLimited = limitedPackagesSet.has(item.packageName);
    const todayMinutes = todayUsageMap[item.packageName] || 0;

    return (
      <TouchableOpacity
        style={styles.appRow}
        activeOpacity={0.7}
        onPress={() => navigateToAppDetail(item)}
      >
        {renderAppIcon(
          item,
          styles.appIconBox,
          styles.appIconLetter,
        )}

        <View style={styles.appInfoCol}>
          <View style={styles.appNameWithUsageRow}>
            <Text style={styles.appNameText} numberOfLines={1}>
              {item.appName}
            </Text>
            <View
              style={[
                styles.usagePill,
                todayMinutes > 0 && styles.usagePillActive,
              ]}
            >
              <Text
                style={[
                  styles.usagePillText,
                  todayMinutes > 0 && styles.usagePillTextActive,
                ]}
              >
                {formatUsageDuration(todayMinutes)}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.rightMeta}>
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() =>
              handleSingleAppQuickAction(item, isAllowed, isBlocked)
            }
            style={[
              styles.quickToggleBtn,
              isAllowed
                ? styles.quickToggleAllowed
                : isBlocked
                ? styles.quickToggleBlocked
                : isLimited
                ? styles.quickToggleLimited
                : styles.quickToggleUnblocked,
            ]}
          >
            <Text
              style={[
                styles.quickToggleText,
                isAllowed
                  ? styles.quickToggleTextAllowed
                  : isBlocked
                  ? styles.quickToggleTextBlocked
                  : isLimited
                  ? styles.quickToggleTextLimited
                  : styles.quickToggleTextUnblocked,
              ]}
            >
              {isAllowed
                ? '∞ Always'
                : isBlocked
                ? '🚫 Blocked'
                : isLimited
                ? '⏱ Limited'
                : '✓ Allowed'}
            </Text>
          </TouchableOpacity>

          <Text style={styles.rowChevron}>›</Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.iconBtn}
        >
          <Text style={styles.backArrow}>←</Text>
        </TouchableOpacity>

        <Text style={styles.headerTitle}>App Management</Text>

        <TouchableOpacity
          style={styles.iconBtn}
          onPress={() =>
            navigation.navigate('AppInstallProtection', {
              device: initialDevice,
            })
          }
        >
          <Text style={styles.gearIcon}>🛡️</Text>
        </TouchableOpacity>
      </View>

      {/* Segmented Tabs */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[
            styles.tabPill,
            activeTab === 'MANAGEMENT' && styles.tabPillActive,
          ]}
          onPress={() => setActiveTab('MANAGEMENT')}
        >
          <Text
            style={[
              styles.tabLabel,
              activeTab === 'MANAGEMENT' && styles.tabLabelActive,
            ]}
          >
            App Management
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.tabPill,
            activeTab === 'APPLICATIONS' && styles.tabPillActive,
          ]}
          onPress={() => setActiveTab('APPLICATIONS')}
        >
          <Text
            style={[
              styles.tabLabel,
              activeTab === 'APPLICATIONS' && styles.tabLabelActive,
            ]}
          >
            Applications
          </Text>
        </TouchableOpacity>
      </View>

      {/* TAB 1: App Management */}
      {activeTab === 'MANAGEMENT' ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 28 }}
        >
          <View style={styles.summaryBox}>
            <View>
              <Text style={styles.summaryTitle}>Managed Device</Text>
              <Text style={styles.summarySubtitle}>
                {initialDevice?.deviceName || 'Child Device'} •{' '}
                {userApps.length} User Apps
              </Text>
            </View>
            <TouchableOpacity
              style={styles.viewAppsBtn}
              onPress={() => setActiveTab('APPLICATIONS')}
            >
              <Text style={styles.viewAppsBtnText}>View Apps ›</Text>
            </TouchableOpacity>
          </View>

          {/* SECTION 0: Global App Install & Uninstall Protection */}
          <TouchableOpacity
            style={[
              styles.sectionCard,
              {
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingVertical: 14,
              },
            ]}
            activeOpacity={0.75}
            onPress={() =>
              navigation.navigate('AppInstallProtection', {
                device: initialDevice,
              })
            }
          >
            <View style={{ flex: 1, marginRight: 12 }}>
              <Text style={styles.ruleTitle}>
                🛡 Global Install & Uninstall Protection
              </Text>
              <Text style={styles.ruleDesc}>
                Configure Allow All or Block All for app installs & uninstalls
              </Text>
            </View>
            <View style={styles.manageBtn}>
              <Text style={styles.manageBtnText}>Configure ›</Text>
            </View>
          </TouchableOpacity>

          {/* SECTION 1: Blocked Apps */}
          <View style={styles.sectionCard}>
            {renderAccordionHeader(
              'BLOCKED',
              'Blocked Apps',
              'Block non-allowed apps (remove from Always Allowed first)',
              blockedAppsList.length,
              'Edit',
              () => openRuleSelectorModal('BLOCKED'),
            )}

            {expandedSections.BLOCKED &&
              renderSectionApps(blockedAppsList, 'BLOCKED')}
          </View>

          {/* SECTION 2: Always Allowed Apps */}
          <View style={styles.sectionCard}>
            {renderAccordionHeader(
              'ALLOWED',
              'Always Allowed Apps',
              'Add or remove apps that stay allowed anytime',
              allowedAppsList.length,
              'Edit',
              () => openRuleSelectorModal('ALLOWED'),
            )}

            {expandedSections.ALLOWED &&
              renderSectionApps(allowedAppsList, 'ALLOWED')}
          </View>

          {/* SECTION 3: App Time Limits */}
          <View style={styles.sectionCard}>
            {renderAccordionHeader(
              'LIMITS',
              'App Time Limits',
              'Set daily usage durations, downtime & geofence limits',
              savedLimitRules.length,
              '+ Add',
              () => navigateToAppLimits(),
            )}

            {expandedSections.LIMITS &&
              savedLimitRules.length === 0 &&
              renderEmptySection('No time limits yet. Tap + Add to create.')}

            {expandedSections.LIMITS && savedLimitRules.length > 0 && (
              <View style={styles.nestedAppsWrapper}>
                {savedLimitRules.map(rule => {
                  const title =
                    rule.remark ||
                    (rule.apps.length > 0
                      ? rule.apps.map(a => a.appName).join(', ')
                      : 'Time Limit Rule');

                  return (
                    <View key={rule.id} style={styles.limitRuleBlock}>
                      <TouchableOpacity
                        style={styles.cleanAppRow}
                        activeOpacity={0.7}
                        onPress={() => navigateToAppLimits(rule)}
                      >
                        <View style={styles.cleanAppIconBox}>
                          <Text style={styles.cleanAppIconLetter}>⏱</Text>
                        </View>

                        <View style={styles.limitInfoCol}>
                          <Text style={styles.cleanAppName} numberOfLines={1}>
                            {title}
                          </Text>
                          <Text style={styles.limitSubText} numberOfLines={1}>
                            {formatRuleSubtitle(rule)}
                            {rule.geofenceEnabled
                              ? ` • 📍 ${rule.geofenceName}`
                              : ''}
                          </Text>
                        </View>

                        <View style={styles.cleanRowActions}>
                          <TouchableOpacity
                            style={styles.removeIconBtn}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            onPress={() =>
                              setRemovalTarget({ type: 'LIMIT_RULE', rule })
                            }
                          >
                            <Text style={styles.removeIconText}>✕</Text>
                          </TouchableOpacity>

                          <Text style={styles.cleanRowChevron}>›</Text>
                        </View>
                      </TouchableOpacity>

                      {(rule.apps || []).map(app => (
                        <TouchableOpacity
                          key={`${rule.id}-${app.packageName}`}
                          style={styles.limitAppRow}
                          activeOpacity={0.7}
                          onPress={() => navigateToAppDetail(app)}
                        >
                          {renderAppIcon(
                            app,
                            styles.limitAppIconBox,
                            styles.limitAppIconLetter,
                          )}
                          <Text style={styles.limitAppName} numberOfLines={1}>
                            {app.appName}
                          </Text>
                          <Text style={styles.limitAppUsage}>
                            {formatUsageDuration(
                              todayUsageMap[app.packageName],
                            )}
                          </Text>
                          <Text style={styles.cleanRowChevron}>›</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        </ScrollView>
      ) : (
        /* TAB 2: Applications */
        <>
          <View style={styles.searchBar}>
            <Text style={styles.searchIcon}>🔍</Text>
            <TextInput
              style={styles.searchInput}
              placeholder="Search"
              placeholderTextColor="#9CA3AF"
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
          </View>

          <View style={styles.listCard}>
            <View style={styles.listSectionHeader}>
              <Text style={styles.listSectionTitle}>
                Recently Added ({filteredApps.length})
              </Text>

              <View style={styles.legendRow}>
                <Text style={styles.legendItem}>
                  <Text style={styles.legendInfinity}>∞</Text> Always
                </Text>
                <Text style={styles.legendItem}>⏱ Limit</Text>
                <Text style={styles.legendItem}>🚫 Block</Text>
              </View>
            </View>

            <FlatList
              data={filteredApps}
              keyExtractor={item => item.packageName}
              renderItem={renderApplicationRow}
              showsVerticalScrollIndicator={false}
              ListEmptyComponent={
                <Text style={styles.emptyText}>No apps found.</Text>
              }
            />
          </View>
        </>
      )}

      {/* MODAL 1: ADD APPS SELECTOR */}
      <Modal
        visible={Boolean(activeModalCategory)}
        animationType="slide"
        transparent
        onRequestClose={() => setActiveModalCategory(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.addAppsSheet}>
            <Text style={styles.modalSheetTitle}>
              {activeModalCategory === 'BLOCKED'
                ? 'Select Blocked Apps'
                : 'Select Always Allowed Apps'}
            </Text>

            <Text style={styles.modalRuleHint}>
              {activeModalCategory === 'BLOCKED'
                ? 'Apps with ∞ Always Allowed or ⏱ App Limit policies are disabled here until removed from their active policy.'
                : 'Apps with 🚫 Blocked or ⏱ App Limit policies are disabled here until removed from their active policy.'}
            </Text>

            <View style={styles.modalListBox}>
              <View style={styles.modalCategoryHeader}>
                <Text style={styles.modalCategoryText}>
                  Manageable Apps ({userApps.length})
                </Text>
              </View>

              <FlatList
                data={userApps}
                keyExtractor={item => item.packageName}
                showsVerticalScrollIndicator={false}
                renderItem={({ item }) => {
                  const isInAlwaysAllowed = allowedPackages.includes(
                    item.packageName,
                  );
                  const isInBlocked =
                    !isInAlwaysAllowed &&
                    blockedPackages.includes(item.packageName);
                  const isInAppLimits =
                    !isInAlwaysAllowed &&
                    !isInBlocked &&
                    limitedPackagesSet.has(item.packageName);

                  // Mutual Exclusion: Disable row if app belongs to a different active policy category
                  const isDisabledByOtherPolicy =
                    activeModalCategory === 'BLOCKED'
                      ? isInAlwaysAllowed || isInAppLimits
                      : isInBlocked || isInAppLimits;

                  const isChecked =
                    !isDisabledByOtherPolicy &&
                    modalDraftSelection.includes(item.packageName);

                  return (
                    <TouchableOpacity
                      style={[
                        styles.modalAppRow,
                        isDisabledByOtherPolicy && styles.modalAppRowDisabled,
                      ]}
                      activeOpacity={isDisabledByOtherPolicy ? 0.9 : 0.7}
                      onPress={() => toggleDraftSelection(item.packageName)}
                    >
                      <View
                        style={[
                          styles.radioCircle,
                          isChecked && styles.radioCircleSelected,
                          isDisabledByOtherPolicy && styles.radioCircleDisabled,
                        ]}
                      >
                        {isChecked ? (
                          <View style={styles.radioInnerDot} />
                        ) : isDisabledByOtherPolicy ? (
                          <Text style={{ fontSize: 10, color: '#9CA3AF' }}>
                            🔒
                          </Text>
                        ) : null}
                      </View>

                      {renderAppIcon(
                        item,
                        styles.appIconBox,
                        styles.appIconLetter,
                      )}

                      <View style={styles.modalAppTextCol}>
                        <Text
                          style={[
                            styles.modalAppName,
                            isDisabledByOtherPolicy &&
                              styles.modalAppNameDisabled,
                          ]}
                          numberOfLines={1}
                        >
                          {item.appName}
                        </Text>
                        {isInAlwaysAllowed && (
                          <Text style={styles.modalLockedBadgeText}>
                            Priority 2 • Always Allowed
                          </Text>
                        )}
                        {isInBlocked && (
                          <Text
                            style={[
                              styles.modalLockedBadgeText,
                              { color: '#DC2626' },
                            ]}
                          >
                            Priority 3 • Blocked App
                          </Text>
                        )}
                        {isInAppLimits && (
                          <Text
                            style={[
                              styles.modalLockedBadgeText,
                              { color: '#D97706' },
                            ]}
                          >
                            Priority 4 • Active Time Limit
                          </Text>
                        )}
                      </View>

                      {/* Policy Icon Badge on the right of every app that has an active policy */}
                      {isInAlwaysAllowed && (
                        <View
                          style={[
                            styles.quickToggleBtn,
                            styles.quickToggleAllowed,
                            { marginLeft: 8 },
                          ]}
                        >
                          <Text
                            style={[
                              styles.quickToggleText,
                              styles.quickToggleTextAllowed,
                            ]}
                          >
                            ∞ Always
                          </Text>
                        </View>
                      )}
                      {isInBlocked && (
                        <View
                          style={[
                            styles.quickToggleBtn,
                            styles.quickToggleBlocked,
                            { marginLeft: 8 },
                          ]}
                        >
                          <Text
                            style={[
                              styles.quickToggleText,
                              styles.quickToggleTextBlocked,
                            ]}
                          >
                            🚫 Blocked
                          </Text>
                        </View>
                      )}
                      {isInAppLimits && (
                        <View
                          style={[
                            styles.quickToggleBtn,
                            styles.quickToggleLimited,
                            { marginLeft: 8 },
                          ]}
                        >
                          <Text
                            style={[
                              styles.quickToggleText,
                              styles.quickToggleTextLimited,
                            ]}
                          >
                            ⏱ Limit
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
                styles.okButton,
                modalDraftSelection.length > 0 && styles.okButtonActive,
              ]}
              activeOpacity={0.85}
              onPress={confirmModalSelection}
            >
              <Text style={styles.okButtonText}>
                OK
                {modalDraftSelection.length > 0
                  ? ` (${modalDraftSelection.length})`
                  : ''}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.cancelButton}
              onPress={() => setActiveModalCategory(null)}
            >
              <Text style={styles.cancelButtonText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL 2: REMOVE CONFIRMATION */}
      <Modal
        visible={Boolean(removalTarget)}
        animationType="fade"
        transparent
        onRequestClose={() => setRemovalTarget(null)}
      >
        <View style={styles.confirmBackdrop}>
          <View style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>
              {removalTarget?.type === 'LIMIT_RULE'
                ? 'Delete Time Limit Rule?'
                : `Remove from ${
                    removalTarget?.category === 'BLOCKED'
                      ? 'Blocked Apps'
                      : 'Always Allowed Apps'
                  }?`}
            </Text>
            <Text style={styles.confirmMessage}>
              {removalTarget?.type === 'LIMIT_RULE' ? (
                'Are you sure you want to remove this app time limit rule?'
              ) : (
                <>
                  Are you sure you want to remove{' '}
                  <Text style={styles.confirmAppName}>
                    {removalTarget?.app.appName}
                  </Text>{' '}
                  from{' '}
                  {removalTarget?.category === 'BLOCKED'
                    ? 'Blocked Apps'
                    : 'Always Allowed Apps'}
                  ?
                </>
              )}
            </Text>

            <View style={styles.confirmActions}>
              <TouchableOpacity
                style={styles.confirmCancelBtn}
                onPress={() => setRemovalTarget(null)}
              >
                <Text style={styles.confirmCancelText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.confirmRemoveBtn}
                onPress={confirmRemoval}
              >
                <Text style={styles.confirmRemoveText}>
                  {removalTarget?.type === 'APP' &&
                  removalTarget?.category === 'ALLOWED'
                    ? 'Remove (Allow)'
                    : 'Remove'}
                </Text>
              </TouchableOpacity>
            </View>

            {removalTarget?.type === 'APP' &&
              removalTarget?.category === 'ALLOWED' && (
                <TouchableOpacity
                  style={[
                    styles.confirmRemoveBtn,
                    {
                      marginTop: 10,
                      width: '100%',
                      backgroundColor: '#B91C1C',
                    },
                  ]}
                  onPress={confirmRemovalAndBlock}
                >
                  <Text style={styles.confirmRemoveText}>
                    Remove & Block App Now
                  </Text>
                </TouchableOpacity>
              )}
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
    paddingHorizontal: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  iconBtn: {
    padding: 6,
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
    marginLeft: 10,
  },
  gearIcon: {
    fontSize: 20,
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    marginBottom: 14,
  },
  warningBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#F59E0B',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  warningBadgeText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  warningBannerText: {
    flex: 1,
    fontSize: 13,
    color: '#374151',
    fontWeight: '500',
  },
  warningChevron: {
    fontSize: 18,
    color: '#D97706',
    marginLeft: 6,
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#E5E7EB',
    borderRadius: 24,
    padding: 3,
    marginBottom: 14,
  },
  tabPill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 21,
    alignItems: 'center',
  },
  tabPillActive: {
    backgroundColor: '#FFFFFF',
    elevation: 1,
  },
  tabLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#6B7280',
  },
  tabLabelActive: {
    color: '#2563EB',
  },
  summaryBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 18,
    marginBottom: 14,
  },
  summaryTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#111827',
  },
  summarySubtitle: {
    fontSize: 12.5,
    color: '#6B7280',
    marginTop: 3,
  },
  viewAppsBtn: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
  },
  viewAppsBtnText: {
    color: '#2563EB',
    fontSize: 13,
    fontWeight: '600',
  },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 4,
    marginBottom: 12,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
  },
  ruleTextGroup: {
    flex: 1,
    marginRight: 12,
  },
  ruleTitle: {
    fontSize: 15.5,
    fontWeight: '600',
    color: '#111827',
  },
  ruleDesc: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  accordionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  countBadge: {
    minWidth: 22,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 10,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  countBadgeActive: {
    backgroundColor: '#DBEAFE',
  },
  countBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#9CA3AF',
  },
  countBadgeTextActive: {
    color: '#2563EB',
  },
  accordionActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  manageBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#EFF6FF',
  },
  manageBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#2563EB',
  },
  accordionChevron: {
    fontSize: 16,
    color: '#6B7280',
    width: 16,
    textAlign: 'center',
  },
  sectionEmptyText: {
    fontSize: 12.5,
    color: '#9CA3AF',
    paddingVertical: 12,
    textAlign: 'center',
  },
  limitRuleBlock: {
    paddingBottom: 4,
  },
  limitAppRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingLeft: 48,
  },
  limitAppIconBox: {
    width: 26,
    height: 26,
    borderRadius: 7,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  limitAppIconLetter: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#D97706',
  },
  limitAppName: {
    flex: 1,
    fontSize: 14,
    color: '#374151',
    marginRight: 8,
  },
  limitAppUsage: {
    fontSize: 12,
    color: '#6B7280',
    marginRight: 8,
  },
  nestedAppsWrapper: {
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
    paddingTop: 4,
    paddingBottom: 6,
  },
  cleanAppRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
  },
  realAppIconImage: {
    width: '100%',
    height: '100%',
    borderRadius: 8,
  },
  cleanAppIconBox: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  cleanAppIconLetter: {
    fontSize: 15,
    fontWeight: '700',
    color: '#2563EB',
  },
  limitInfoCol: {
    flex: 1,
    marginRight: 10,
  },
  cleanAppName: {
    flex: 1,
    fontSize: 15.5,
    fontWeight: '500',
    color: '#1F2937',
    marginRight: 10,
  },
  limitSubText: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  cleanRowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  removeIconBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeIconText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#DC2626',
  },
  cleanRowChevron: {
    fontSize: 20,
    color: '#9CA3AF',
    fontWeight: '400',
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E5E7EB',
    borderRadius: 20,
    paddingHorizontal: 14,
    height: 40,
    marginBottom: 14,
  },
  searchIcon: {
    fontSize: 14,
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#111827',
    paddingVertical: 0,
  },
  listCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingTop: 14,
    marginBottom: 12,
  },
  listSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
    marginBottom: 6,
  },
  listSectionTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#4B5563',
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  legendItem: {
    fontSize: 11,
    color: '#6B7280',
    fontWeight: '500',
  },
  legendInfinity: {
    color: '#10B981',
    fontWeight: '800',
    fontSize: 13,
  },
  appRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  appIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  appIconLetter: {
    fontSize: 16,
    fontWeight: '700',
    color: '#2563EB',
  },
  appInfoCol: {
    flex: 1,
    marginRight: 8,
  },
  appNameWithUsageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  appNameText: {
    fontSize: 15,
    fontWeight: '500',
    color: '#111827',
    flexShrink: 1,
  },
  usagePill: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  usagePillActive: {
    backgroundColor: '#EFF6FF',
  },
  usagePillText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#9CA3AF',
  },
  usagePillTextActive: {
    color: '#2563EB',
  },
  rightMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  quickToggleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  quickToggleAllowed: {
    backgroundColor: '#D1FAE5',
  },
  quickToggleBlocked: {
    backgroundColor: '#FEE2E2',
  },
  quickToggleLimited: {
    backgroundColor: '#FEF3C7',
  },
  quickToggleUnblocked: {
    backgroundColor: '#EFF6FF',
  },
  quickToggleText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  quickToggleTextAllowed: {
    color: '#059669',
  },
  quickToggleTextBlocked: {
    color: '#DC2626',
  },
  quickToggleTextLimited: {
    color: '#D97706',
  },
  quickToggleTextUnblocked: {
    color: '#2563EB',
  },
  stateIconBlocked: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stateIconLimited: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stateIconAllowed: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#D1FAE5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stateIconText: {
    fontSize: 12,
  },
  stateInfinityText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#10B981',
    lineHeight: 18,
  },
  timeText: {
    fontSize: 12,
    color: '#9CA3AF',
  },
  rowChevron: {
    fontSize: 18,
    color: '#9CA3AF',
  },
  emptyText: {
    textAlign: 'center',
    color: '#9CA3AF',
    marginTop: 24,
    fontSize: 14,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  addAppsSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 24,
    maxHeight: '85%',
  },
  modalSheetTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
    textAlign: 'center',
    marginBottom: 6,
  },
  modalRuleHint: {
    fontSize: 12,
    color: '#6B7280',
    textAlign: 'center',
    marginBottom: 12,
  },
  modalListBox: {
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 10,
    maxHeight: 420,
    marginBottom: 16,
  },
  modalCategoryHeader: {
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
    marginBottom: 6,
  },
  modalCategoryText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#4B5563',
  },
  modalAppRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
  },
  modalAppRowDisabled: {
    opacity: 0.55,
  },
  radioCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: '#D1D5DB',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  radioCircleSelected: {
    borderColor: '#2563EB',
  },
  radioCircleDisabled: {
    borderColor: '#E5E7EB',
    backgroundColor: '#F9FAFB',
  },
  radioInnerDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#2563EB',
  },
  modalAppTextCol: {
    flex: 1,
  },
  modalAppName: {
    fontSize: 15,
    fontWeight: '500',
    color: '#111827',
  },
  modalAppNameDisabled: {
    color: '#6B7280',
  },
  modalLockedBadgeText: {
    fontSize: 11,
    color: '#059669',
    fontWeight: '600',
    marginTop: 1,
  },
  okButton: {
    backgroundColor: '#93B4F8',
    borderRadius: 24,
    paddingVertical: 13,
    alignItems: 'center',
    marginBottom: 10,
  },
  okButtonActive: {
    backgroundColor: '#2563EB',
  },
  okButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  cancelButton: {
    paddingVertical: 8,
    alignItems: 'center',
  },
  cancelButtonText: {
    color: '#6B7280',
    fontSize: 15,
    fontWeight: '600',
  },
  confirmBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  confirmCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
  },
  confirmTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#111827',
    marginBottom: 8,
  },
  confirmMessage: {
    fontSize: 14,
    color: '#4B5563',
    lineHeight: 20,
    marginBottom: 18,
  },
  confirmAppName: {
    fontWeight: '700',
    color: '#111827',
  },
  confirmActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  confirmCancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
  },
  confirmCancelText: {
    color: '#374151',
    fontSize: 14,
    fontWeight: '600',
  },
  confirmRemoveBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#DC2626',
  },
  confirmRemoveText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
});

export default AppManagementScreen;
