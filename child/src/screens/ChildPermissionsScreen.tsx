import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  Dimensions,
  AppState,
  NativeModules,
  BackHandler,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const { UsageTrackerModule } = NativeModules;

export interface PermissionStatusMap {
  usageStats: boolean;
  overlay: boolean;
  accessibility: boolean;
  batteryOptimization: boolean;
  deviceAdmin: boolean;
}

interface PermissionStep {
  key: keyof PermissionStatusMap;
  nativeType:
    | 'USAGE_STATS'
    | 'OVERLAY'
    | 'ACCESSIBILITY'
    | 'BATTERY'
    | 'DEVICE_ADMIN';
  stepNumber: number;
  icon: string;
  title: string;
  subtitle: string;
  instruction: string;
}

const PERMISSION_STEPS: PermissionStep[] = [
  {
    key: 'usageStats',
    nativeType: 'USAGE_STATS',
    stepNumber: 1,
    icon: '📊',
    title: 'App Usage Access',
    subtitle:
      'Required to track daily screen time and app activity accurately.',
    instruction:
      'Tap "Grant Permission" below, find this app in the list, and turn ON "Permit usage access".',
  },
  {
    key: 'overlay',
    nativeType: 'OVERLAY',
    stepNumber: 2,
    icon: '🛡️',
    title: 'Display Over Other Apps',
    subtitle:
      'Required to show lock alerts when time limits or downtime are reached.',
    instruction:
      'Tap "Grant Permission" below and toggle ON "Allow display over other apps".',
  },
  {
    key: 'accessibility',
    nativeType: 'ACCESSIBILITY',
    stepNumber: 3,
    icon: '🔒',
    title: 'Accessibility Protection',
    subtitle:
      'Required to enforce app blocks and prevent unauthorized settings changes.',
    instruction:
      'Tap "Grant Permission", open "Installed Apps" / "Downloaded Services", and enable this app.',
  },
  {
    key: 'batteryOptimization',
    nativeType: 'BATTERY',
    stepNumber: 4,
    icon: '⚡',
    title: 'Unrestricted Background Sync',
    subtitle:
      'Prevents Android from closing real-time protection in the background.',
    instruction:
      'Tap "Grant Permission" and select "Allow" on the system prompt.',
  },
  {
    key: 'deviceAdmin',
    nativeType: 'DEVICE_ADMIN',
    stepNumber: 5,
    icon: '🔐',
    title: 'Uninstall Protection',
    subtitle:
      'Prevents the child from uninstalling this app without parent approval.',
    instruction:
      'Tap "Grant Permission" below and select "Activate this device admin app".',
  },
];

type Props = NativeStackScreenProps<RootStackParamList, 'ChildPermissions'>;

const ChildPermissionsScreen: React.FC<Props> = ({ route, navigation }) => {
  const child = route.params?.child;
  const initialStepIndex = route.params?.initialStepIndex ?? 0;
  const flatListRef = useRef<FlatList<PermissionStep>>(null);

  const [currentIndex, setCurrentIndex] = useState<number>(initialStepIndex);
  const [permissions, setPermissions] = useState<PermissionStatusMap>({
    usageStats: false,
    overlay: false,
    accessibility: false,
    batteryOptimization: false,
    deviceAdmin: false,
  });

  const forceScrollToIndex = useCallback((index: number) => {
    const safeIndex = Math.max(0, Math.min(PERMISSION_STEPS.length - 1, index));
    setCurrentIndex(safeIndex);
    requestAnimationFrame(() => {
      flatListRef.current?.scrollToIndex({
        index: safeIndex,
        animated: true,
      });
    });
  }, []);

  // Check native permission states and force jump to the first missing permission tab
  const refreshPermissionStates = useCallback(async () => {
    try {
      if (!UsageTrackerModule?.checkAllPermissions) return;
      const status: PermissionStatusMap =
        await UsageTrackerModule.checkAllPermissions();
      setPermissions(status);

      const firstMissingIdx = PERMISSION_STEPS.findIndex(
        step => !status[step.key],
      );

      if (firstMissingIdx !== -1) {
        forceScrollToIndex(firstMissingIdx);
      }
    } catch (err) {
      console.warn('Permission check failed:', err);
    }
  }, [forceScrollToIndex]);

  useEffect(() => {
    refreshPermissionStates();

    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        refreshPermissionStates();
      }
    });

    return () => subscription.remove();
  }, [refreshPermissionStates]);

  // Block hardware back button so child cannot bypass permission setup
  useEffect(() => {
    const backHandler = BackHandler.addEventListener(
      'hardwareBackPress',
      () => true,
    );
    return () => backHandler.remove();
  }, []);

  const allGranted =
    permissions.usageStats &&
    permissions.overlay &&
    permissions.accessibility &&
    permissions.batteryOptimization &&
    permissions.deviceAdmin;

  const grantedCount = PERMISSION_STEPS.filter(
    step => permissions[step.key],
  ).length;

  const firstMissingIndex = PERMISSION_STEPS.findIndex(
    step => !permissions[step.key],
  );

  const handleOpenSettings = (step: PermissionStep) => {
    UsageTrackerModule?.openPermissionSettings?.(step.nativeType);
  };

  const handleEnterHome = () => {
    if (!allGranted || !child) return;
    navigation.reset({
      index: 0,
      routes: [{ name: 'ChildHome', params: { child } }],
    });
  };

  const renderStepCard = ({ item }: { item: PermissionStep }) => {
    const isGranted = permissions[item.key];

    return (
      <View style={[styles.pageWrapper, { width: SCREEN_WIDTH }]}>
        <View style={styles.stepCard}>
          <View style={styles.stepBadgeRow}>
            <Text style={styles.stepBadgeText}>
              STEP {item.stepNumber} OF {PERMISSION_STEPS.length}
            </Text>
            <View
              style={[
                styles.statusChip,
                isGranted ? styles.statusChipDone : styles.statusChipPending,
              ]}
            >
              <Text
                style={[
                  styles.statusChipText,
                  isGranted
                    ? styles.statusChipTextDone
                    : styles.statusChipTextPending,
                ]}
              >
                {isGranted ? '✓ Granted' : 'Required'}
              </Text>
            </View>
          </View>

          <View style={styles.heroIconCircle}>
            <Text style={styles.heroIcon}>{item.icon}</Text>
          </View>

          <Text style={styles.stepTitle}>{item.title}</Text>
          <Text style={styles.stepSubtitle}>{item.subtitle}</Text>

          <View style={styles.instructionBox}>
            <Text style={styles.instructionLabel}>How to enable:</Text>
            <Text style={styles.instructionText}>{item.instruction}</Text>
          </View>

          {isGranted ? (
            <TouchableOpacity
              style={styles.nextStepBtn}
              onPress={() => {
                if (firstMissingIndex !== -1) {
                  forceScrollToIndex(firstMissingIndex);
                } else if (currentIndex < PERMISSION_STEPS.length - 1) {
                  forceScrollToIndex(currentIndex + 1);
                } else if (allGranted) {
                  handleEnterHome();
                }
              }}
            >
              <Text style={styles.nextStepBtnText}>
                {firstMissingIndex !== -1
                  ? `Go to Missing Step ${firstMissingIndex + 1} →`
                  : currentIndex < PERMISSION_STEPS.length - 1
                  ? 'Continue to Next Step →'
                  : 'Complete Setup →'}
              </Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.grantBtn}
              activeOpacity={0.85}
              onPress={() => handleOpenSettings(item)}
            >
              <Text style={styles.grantBtnText}>Grant Permission</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Progress Header */}
      <View style={styles.topHeader}>
        <Text style={styles.headerTitle}>Device Setup Required</Text>
        <Text style={styles.headerSubtitle}>
          Complete all {PERMISSION_STEPS.length} permissions ({grantedCount}/
          {PERMISSION_STEPS.length} granted) to activate protection
        </Text>

        {/* Pagination Dots */}
        <View style={styles.dotsRow}>
          {PERMISSION_STEPS.map((step, idx) => {
            const done = permissions[step.key];
            const active = idx === currentIndex;
            return (
              <TouchableOpacity
                key={step.key}
                onPress={() => {
                  // Force missing permission tab if any permission is ungranted
                  if (
                    firstMissingIndex !== -1 &&
                    idx !== firstMissingIndex &&
                    !done
                  ) {
                    forceScrollToIndex(firstMissingIndex);
                  } else {
                    forceScrollToIndex(idx);
                  }
                }}
                style={[
                  styles.dot,
                  done && styles.dotDone,
                  active && styles.dotActive,
                ]}
              />
            );
          })}
        </View>
      </View>

      {/* Horizontal Paginated Slides */}
      <FlatList
        ref={flatListRef}
        data={PERMISSION_STEPS}
        keyExtractor={item => item.key}
        renderItem={renderStepCard}
        horizontal
        pagingEnabled
        initialScrollIndex={initialStepIndex}
        showsHorizontalScrollIndicator={false}
        getItemLayout={(_, index) => ({
          length: SCREEN_WIDTH,
          offset: SCREEN_WIDTH * index,
          index,
        })}
        onScrollToIndexFailed={info => {
          setTimeout(() => {
            flatListRef.current?.scrollToOffset({
              offset: info.index * SCREEN_WIDTH,
              animated: true,
            });
          }, 120);
        }}
        onMomentumScrollEnd={e => {
          const newIdx = Math.round(
            e.nativeEvent.contentOffset.x / SCREEN_WIDTH,
          );
          // Force snap back to the first missing permission if user swipes away
          if (firstMissingIndex !== -1 && newIdx !== firstMissingIndex) {
            forceScrollToIndex(firstMissingIndex);
          } else {
            setCurrentIndex(newIdx);
          }
        }}
      />

      {/* Bottom Gate Button: Locked until ALL permissions are granted */}
      <View style={styles.footer}>
        <TouchableOpacity
          style={[
            styles.enterHomeBtn,
            allGranted ? styles.enterHomeBtnReady : styles.enterHomeBtnLocked,
          ]}
          disabled={!allGranted}
          onPress={handleEnterHome}
        >
          <Text style={styles.enterHomeBtnText}>
            {allGranted
              ? 'Go to Home Dashboard'
              : `Grant Remaining ${
                  PERMISSION_STEPS.length - grantedCount
                } Permission(s) to Continue`}
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F3F4F6',
  },
  topHeader: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 10,
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#111827',
  },
  headerSubtitle: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    marginTop: 4,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#D1D5DB',
  },
  dotDone: {
    backgroundColor: '#10B981',
  },
  dotActive: {
    width: 26,
    backgroundColor: '#2563EB',
  },
  pageWrapper: {
    paddingHorizontal: 20,
    justifyContent: 'center',
  },
  stepCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 22,
    elevation: 2,
  },
  stepBadgeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 18,
  },
  stepBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6B7280',
    letterSpacing: 0.6,
  },
  statusChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  statusChipDone: {
    backgroundColor: '#D1FAE5',
  },
  statusChipPending: {
    backgroundColor: '#FEF3C7',
  },
  statusChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  statusChipTextDone: {
    color: '#059669',
  },
  statusChipTextPending: {
    color: '#D97706',
  },
  heroIconCircle: {
    width: 68,
    height: 68,
    borderRadius: 20,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 16,
  },
  heroIcon: {
    fontSize: 32,
  },
  stepTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#111827',
    textAlign: 'center',
  },
  stepSubtitle: {
    fontSize: 13.5,
    color: '#4B5563',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  instructionBox: {
    backgroundColor: '#F9FAFB',
    borderRadius: 14,
    padding: 14,
    marginTop: 18,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  instructionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
    marginBottom: 4,
  },
  instructionText: {
    fontSize: 13,
    color: '#4B5563',
    lineHeight: 18,
  },
  grantBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: 'center',
  },
  grantBtnText: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '700',
  },
  nextStepBtn: {
    backgroundColor: '#10B981',
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: 'center',
  },
  nextStepBtnText: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '700',
  },
  footer: {
    paddingHorizontal: 20,
    paddingBottom: 20,
    paddingTop: 8,
  },
  enterHomeBtn: {
    borderRadius: 18,
    paddingVertical: 15,
    alignItems: 'center',
  },
  enterHomeBtnReady: {
    backgroundColor: '#111827',
  },
  enterHomeBtnLocked: {
    backgroundColor: '#9CA3AF',
  },
  enterHomeBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});

export default ChildPermissionsScreen;
