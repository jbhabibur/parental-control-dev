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
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const { UsageTrackerModule, InstalledAppsModule } = NativeModules;

export interface PermissionStatusMap {
  deviceOwner: boolean;
  usageStats: boolean;
  overlay: boolean;
  accessibility: boolean;
  batteryOptimization: boolean;
  deviceAdmin: boolean;
}

interface StepItem {
  id: string;
  isInstruction?: boolean;
  permKey?: keyof PermissionStatusMap;
  nativeType?: string;
  badge: string;
  title: string;
  subtitle: string;
  content: string;
  buttonText: string;
}

const STEPS: StepItem[] = [
  {
    id: 'parent_instruction',
    isInstruction: true,
    badge: '🚨 অভিভাবকের জন্য করণীয়',
    title: 'ফুল কন্ট্রোল ও ডিপিইউ সেটআপ',
    subtitle: 'সব সোর্স থেকে অ্যাপ ইনস্টল ও আনইনস্টল স্থায়ীভাবে বন্ধ করতে ডিভাইস ওনার ক্ষমতা আবশ্যক।',
    content:
      'আপনার করণীয় (২টি বিকল্প পথ রয়েছে):\n\n' +
      '• বিকল্প ১ (সহজ উপায় — নতুন/রিসেট ফোনে):\n' +
      'ফোনের ওয়েলকাম স্ক্রিনে যেকোনো ফাঁকা স্থানে একটানা ৬ বার ট্যাপ করে কিউআর (QR) কোড স্ক্যান করে এনরোল করুন।\n\n' +
      '• বিকল্প ২ (ফোন রিসেট না করে — ADB মেথড):\n' +
      '১. ফোনের Settings -> Accounts এ গিয়ে সাময়িকভাবে গুগল ও অন্যান্য অ্যাকাউন্ট Remove করুন।\n' +
      '২. কম্পিউটারে ADB চালু করে এই কমান্ডটি রান করুন:\n' +
      '   adb shell dpm set-device-owner com.childapp/.ChildDeviceAdminReceiver\n' +
      '৩. সেটআপ সফল হলে পুনরায় গুগল অ্যাকাউন্ট লগইন করুন।',
    buttonText: 'আমি নির্দেশ বুঝেছি, সামনে চলুন ➔',
  },
  {
    id: 'device_owner_check',
    permKey: 'deviceOwner',
    nativeType: 'DEVICE_OWNER',
    badge: '🛡️ এন্টারপ্রাইজ প্রটেকশন (DPC)',
    title: 'ডিভাইস ওনার ক্ষমতা (Device Owner)',
    subtitle: 'অফিসিয়াল অ্যান্ড্রয়েড ওএস লেভেলে ইনস্টল ও আনইনস্টল সম্পূর্ণ লক রাখা।',
    content:
      'এই পারমিশন সক্রিয় থাকলে:\n' +
      '• চাইল্ড গুগল প্লে স্টোর বা ব্রাউজার থেকে কোনো অ্যাপ ইনস্টল করতে পারবে না।\n' +
      '• বিদ্যমান কোনো অ্যাপ বা প্যারেন্টাল কন্ট্রোল অ্যাপ আনইনস্টল করা সম্পূর্ণ বন্ধ থাকবে।\n' +
      '• প্যারেন্ট ড্যাশবোর্ড থেকে অনুমতি না দেওয়া পর্যন্ত ওএস সমস্ত পরিবর্তন ব্লক রাখবে।',
    buttonText: 'ডিভাইস ওনার স্ট্যাটাস ভেরিফাই করুন',
  },
  {
    id: 'usage_stats',
    permKey: 'usageStats',
    nativeType: 'USAGE_STATS',
    badge: '📊 স্ক্রিন টাইম ট্র্যাকিং',
    title: 'অ্যাপ ব্যবহারের অনুমতি (Usage Access)',
    subtitle: 'চাইল্ড সারাদিন কোন কোন অ্যাপ কত মিনিট ব্যবহার করছে তা রিয়েল-টাইমে ট্র্যাক করার জন্য।',
    content:
      'এই পারমিশন চালু করলে অভিভাবক তার ড্যাশবোর্ডে লাইভ গ্রাফ, ৭ দিনের গড় ব্যবহারের পরিসংখ্যান এবং লিমিট অ্যালার্ট দেখতে পাবেন।',
    buttonText: 'ব্যবহারের অনুমতি চালু করুন ➔',
  },
  {
    id: 'overlay',
    permKey: 'overlay',
    nativeType: 'OVERLAY',
    badge: '🔒 লক স্ক্রিন ওভারলে',
    title: 'অন্য অ্যাপের উপরে প্রদর্শন (Overlay)',
    subtitle: 'নিষিদ্ধ অ্যাপ বা লিমিট শেষ হওয়া অ্যাপ ওপেন করলে সাথে সাথে ব্লক স্ক্রিন প্রদর্শন করা।',
    content:
      'চাইল্ড যখন কোনো ব্লক করা অ্যাপ ওপেন করতে যাবে, তখন এটি তৎক্ষণাৎ পুরো স্ক্রিন ঢেকে দিয়ে অভিভাবকের অনুমতি চাওয়ার বাটন প্রদর্শন করবে।',
    buttonText: 'ওভারলে ডিসপ্লে চালু করুন ➔',
  },
  {
    id: 'accessibility',
    permKey: 'accessibility',
    nativeType: 'ACCESSIBILITY',
    badge: '⚡ রিয়েল-টাইম গার্ড',
    title: 'অ্যাক্সেসিবিলিটি সার্ভিস (Accessibility)',
    subtitle: 'সিস্টেম সেটিংস পরিবর্তন ঠেকানো ও প্লে স্টোরে অ্যাপ ইনস্টল বাটনের ক্লিক সরাসরি প্রতিরোধ করা।',
    content:
      'চাইল্ড যাতে ফোনের সেটিংসে গিয়ে টাইম পরিবর্তন বা রেস্ট্রিকশন বাইপাস করতে না পারে এবং ব্যাকগ্রাউন্ডে সবসময় প্রোটেকশন চালু থাকে।',
    buttonText: 'অ্যাক্সেসিবিলিটি সক্রিয় করুন ➔',
  },
  {
    id: 'battery',
    permKey: 'batteryOptimization',
    nativeType: 'BATTERY',
    badge: '🔋 সার্বক্ষণিক সক্রিয় সুরক্ষা',
    title: 'ব্যাটারি অপ্টিমাইজেশন ছাড় (Battery)',
    subtitle: 'অ্যান্ড্রয়েড যাতে ব্যাকগ্রাউন্ডে প্যারেন্টাল মনিটরিং সার্ভিস বন্ধ না করে দেয়।',
    content:
      'ব্যাকগ্রাউন্ডে চাইল্ড ডিভাইস প্রটেক্টেড নোটিফিকেশন সার্বক্ষণিক চালু থাকবে, যাতে অভিভাবকের রিয়েল-টাইম পলিসি প্রতি সেকেন্ডে সিঙ্ক হতে পারে।',
    buttonText: 'ব্যাটারি রেস্ট্রিকশন মুক্ত করুন ➔',
  },
  {
    id: 'admin',
    permKey: 'deviceAdmin',
    nativeType: 'DEVICE_ADMIN',
    badge: '🔐 ডিভাইস অ্যাডমিনিস্ট্রেটর',
    title: 'ডিভাইস অ্যাডমিন অ্যাক্টিভেশন',
    subtitle: 'ডিভাইস লক ও সিকিউরিটি পলিসি প্রয়োগ করার জন্য চূড়ান্ত নিরাপত্তা ধাপ।',
    content:
      'প্যারেন্ট ড্যাশবোর্ড থেকে জরুরি মুহূর্তে ডিভাইসটি এক ক্লিকে লক করতে এই অনুমতি প্রয়োজন।',
    buttonText: 'ডিভাইস অ্যাডমিন সক্রিয় করুন ➔',
  },
];

type Props = NativeStackScreenProps<RootStackParamList, 'ChildPermissions'>;

export default function PermissionScreen({ navigation, route }: Props): React.JSX.Element {
  const child = route.params?.child;
  const flatListRef = useRef<FlatList>(null);
  const [currentIndex, setCurrentIndex] = useState<number>(0);

  const [perms, setPerms] = useState<PermissionStatusMap>({
    deviceOwner: false,
    usageStats: false,
    overlay: false,
    accessibility: false,
    batteryOptimization: false,
    deviceAdmin: false,
  });

  const checkAllPermissions = useCallback(async () => {
    try {
      let isOwner = false;
      if (InstalledAppsModule?.isDeviceOwner) {
        isOwner = await InstalledAppsModule.isDeviceOwner();
      }

      let nativeMap: any = {};
      if (UsageTrackerModule?.checkAllPermissions) {
        nativeMap = await UsageTrackerModule.checkAllPermissions();
      }

      const updated: PermissionStatusMap = {
        deviceOwner: Boolean(isOwner),
        usageStats: Boolean(nativeMap?.usageStats),
        overlay: Boolean(nativeMap?.overlay),
        accessibility: Boolean(nativeMap?.accessibility),
        batteryOptimization: Boolean(nativeMap?.batteryOptimization),
        deviceAdmin: Boolean(nativeMap?.deviceAdmin),
      };

      setPerms(updated);

      // Check if all permissions are granted
      const allDone =
        updated.deviceOwner &&
        updated.usageStats &&
        updated.overlay &&
        updated.accessibility &&
        updated.batteryOptimization &&
        updated.deviceAdmin;

      if (allDone && child) {
        navigation.replace('ChildHome', { child });
      }
    } catch {}
  }, [child, navigation]);

  useEffect(() => {
    checkAllPermissions();

    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        checkAllPermissions();
      }
    });

    const backAction = () => true;
    const backHandler = BackHandler.addEventListener(
      'hardwareBackPress',
      backAction,
    );

    return () => {
      sub.remove();
      backHandler.remove();
    };
  }, [checkAllPermissions]);

  const handleAction = async (step: StepItem) => {
    if (step.isInstruction) {
      goToIndex(currentIndex + 1);
      return;
    }

    if (step.nativeType === 'DEVICE_OWNER') {
      await checkAllPermissions();
      if (perms.deviceOwner) {
        goToIndex(currentIndex + 1);
      }
      return;
    }

    if (step.nativeType && UsageTrackerModule?.requestSpecificPermission) {
      try {
        await UsageTrackerModule.requestSpecificPermission(step.nativeType);
      } catch {}
    }
  };

  const goToIndex = (idx: number) => {
    if (idx >= 0 && idx < STEPS.length) {
      setCurrentIndex(idx);
      flatListRef.current?.scrollToIndex({ index: idx, animated: true });
    }
  };

  const renderStep = ({ item, index }: { item: StepItem; index: number }) => {
    const isGranted = item.permKey ? perms[item.permKey] : false;

    return (
      <View style={styles.cardContainer}>
        <ScrollView
          style={styles.scrollArea}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.badgeWrap}>
            <Text style={styles.badgeText}>{item.badge}</Text>
          </View>

          <Text style={styles.stepTitle}>{item.title}</Text>
          <Text style={styles.stepSubtitle}>{item.subtitle}</Text>

          <View style={styles.divider} />

          <View style={styles.infoBox}>
            <Text style={styles.infoText}>{item.content}</Text>
          </View>

          {item.permKey && (
            <View style={styles.statusBox}>
              <Text style={styles.statusLabel}>বর্তমান স্ট্যাটাস:</Text>
              <Text
                style={[
                  styles.statusValue,
                  { color: isGranted ? '#10B981' : '#EF4444' },
                ]}
              >
                {isGranted ? '✅ অনুমোদিত (ACTIVE)' : '❌ অনিষ্পন্ন (REQUIRED)'}
              </Text>
            </View>
          )}

          <TouchableOpacity
            style={[
              styles.primaryBtn,
              isGranted && styles.grantedBtn,
            ]}
            onPress={() => handleAction(item)}
            activeOpacity={0.8}
          >
            <Text style={styles.primaryBtnText}>
              {isGranted ? 'পরবর্তী ধাপে চলুন ➔' : item.buttonText}
            </Text>
          </TouchableOpacity>

          <View style={styles.navRow}>
            {index > 0 && (
              <TouchableOpacity
                onPress={() => goToIndex(index - 1)}
                style={styles.backBtn}
              >
                <Text style={styles.backBtnText}>⬅ পেছনে</Text>
              </TouchableOpacity>
            )}
            {index < STEPS.length - 1 && isGranted && (
              <TouchableOpacity
                onPress={() => goToIndex(index + 1)}
                style={styles.nextBtn}
              >
                <Text style={styles.nextBtnText}>সামনে ➔</Text>
              </TouchableOpacity>
            )}
          </View>
        </ScrollView>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>চাইল্ড প্রোটেকশন সেটআপ</Text>
        <Text style={styles.headerCounter}>
          ধাপ {currentIndex + 1} / {STEPS.length}
        </Text>
      </View>

      {/* Progress Dots */}
      <View style={styles.dotsRow}>
        {STEPS.map((step, idx) => {
          const isDone = step.permKey ? perms[step.permKey] : idx < currentIndex;
          return (
            <View
              key={step.id}
              style={[
                styles.dot,
                currentIndex === idx && styles.activeDot,
                isDone && styles.doneDot,
              ]}
            />
          );
        })}
      </View>

      <FlatList
        ref={flatListRef}
        data={STEPS}
        renderItem={renderStep}
        horizontal
        pagingEnabled
        scrollEnabled={false}
        showsHorizontalScrollIndicator={false}
        keyExtractor={item => item.id}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 6,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  headerCounter: {
    fontSize: 14,
    fontWeight: '700',
    color: '#6366F1',
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  dotsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    paddingVertical: 10,
    gap: 6,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#CBD5E1',
  },
  activeDot: {
    width: 22,
    backgroundColor: '#4F46E5',
  },
  doneDot: {
    backgroundColor: '#10B981',
  },
  cardContainer: {
    width: SCREEN_WIDTH,
    paddingHorizontal: 16,
    paddingVertical: 8,
    flex: 1,
  },
  scrollArea: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    elevation: 3,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  scrollContent: {
    padding: 20,
  },
  badgeWrap: {
    alignSelf: 'flex-start',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    marginBottom: 12,
  },
  badgeText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
  },
  stepTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 6,
    lineHeight: 28,
  },
  stepSubtitle: {
    fontSize: 14,
    color: '#64748B',
    lineHeight: 20,
    marginBottom: 14,
  },
  divider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginBottom: 16,
  },
  infoBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  infoText: {
    fontSize: 14,
    color: '#334155',
    lineHeight: 22,
  },
  statusBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F1F5F9',
    padding: 12,
    borderRadius: 10,
    marginBottom: 20,
  },
  statusLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#475569',
  },
  statusValue: {
    fontSize: 14,
    fontWeight: '800',
  },
  primaryBtn: {
    backgroundColor: '#4F46E5',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
    marginBottom: 12,
  },
  grantedBtn: {
    backgroundColor: '#10B981',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  navRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  backBtn: {
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  backBtnText: {
    color: '#64748B',
    fontSize: 14,
    fontWeight: '600',
  },
  nextBtn: {
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  nextBtnText: {
    color: '#4F46E5',
    fontSize: 14,
    fontWeight: '700',
  },
});
