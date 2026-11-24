import React, { useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Switch,
  StyleSheet,
  Animated,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import Ionicons from 'react-native-vector-icons/Ionicons';
import { useAppTheme } from '../../../theme/ThemeContext';
import { ThemeMode } from '../../../theme/theme.types';

interface MyProfileTabProps {
  onActionPress: (actionName: string, isPro?: boolean) => void;
}

const THEME_OPTIONS: {
  mode: ThemeMode;
  label: string;
  icon: string;
  activeColor?: string;
}[] = [
  { mode: 'light', label: 'Light', icon: 'sunny-outline' },
  { mode: 'dark', label: 'Dark', icon: 'moon-outline', activeColor: '#FACC15' },
  {
    mode: 'emerald',
    label: 'Emerald',
    icon: 'leaf-outline',
    activeColor: '#10B981',
  },
];

export const MyProfileTab: React.FC<MyProfileTabProps> = ({
  onActionPress,
}) => {
  const { themeMode, colors, setThemeMode } = useAppTheme();
  const isDark = themeMode === 'dark';

  // Subtle rotation animation for theme icon
  const iconRotate = useRef(new Animated.Value(0)).current;

  const handleThemeSelect = (selectedMode: ThemeMode) => {
    Animated.sequence([
      Animated.timing(iconRotate, {
        toValue: 1,
        duration: 280,
        useNativeDriver: true,
      }),
      Animated.timing(iconRotate, {
        toValue: 0,
        duration: 0,
        useNativeDriver: true,
      }),
    ]).start();

    setThemeMode(selectedMode);
  };

  const spin = iconRotate.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const getCurrentThemeIcon = () => {
    if (themeMode === 'dark') return 'moon';
    if (themeMode === 'emerald') return 'leaf';
    return 'sunny';
  };

  const getCurrentThemeColor = () => {
    if (themeMode === 'dark') return '#FACC15';
    if (themeMode === 'emerald') return '#10B981';
    return colors.primary;
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Top Profile Header */}
      <LinearGradient colors={colors.headerGradient} style={styles.header}>
        <SafeAreaView edges={['top']}>
          <View style={styles.headerTopRow}>
            <Text style={[styles.headerTitle, { color: colors.textOnPrimary }]}>
              My Account
            </Text>
            <TouchableOpacity
              style={styles.headerIconBtn}
              onPress={() => onActionPress('Support & Help Center')}
            >
              <Ionicons
                name="help-circle-outline"
                size={24}
                color={colors.textOnPrimary}
              />
            </TouchableOpacity>
          </View>

          {/* Parent Info Row */}
          <View style={styles.profileRow}>
            <View
              style={[styles.avatarCircle, { backgroundColor: colors.surface }]}
            >
              <Ionicons name="person" size={28} color={colors.primary} />
            </View>
            <View style={styles.profileInfo}>
              <Text
                style={[styles.parentName, { color: colors.textOnPrimary }]}
              >
                Habibur Rahman
              </Text>
              <Text style={styles.parentEmail}>parent.account@example.com</Text>
              <View style={styles.planPill}>
                <Ionicons name="shield-checkmark" size={12} color="#FDE047" />
                <Text
                  style={[styles.planPillText, { color: colors.textOnPrimary }]}
                >
                  Free Plan • 2 Devices
                </Text>
              </View>
            </View>
            <TouchableOpacity
              style={styles.editBtn}
              onPress={() => onActionPress('Edit Profile')}
            >
              <Ionicons
                name="create-outline"
                size={20}
                color={colors.textOnPrimary}
              />
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </LinearGradient>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Upgrade Card */}
        <TouchableOpacity
          activeOpacity={0.9}
          onPress={() => onActionPress('Upgrade to Premium')}
        >
          <LinearGradient
            colors={['#1E1B4B', '#4C1D95', '#7C3AED']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.vipCard}
          >
            <View style={styles.vipLeft}>
              <View style={styles.crownBox}>
                <Ionicons name="diamond" size={22} color="#FDE047" />
              </View>
              <View>
                <Text style={styles.vipTitle}>Upgrade to Pro</Text>
                <Text style={styles.vipSub}>
                  Unlock Remote Camera, Mirroring & AI Alerts
                </Text>
              </View>
            </View>
            <View style={styles.vipBtn}>
              <Text style={styles.vipBtnText}>50% OFF</Text>
            </View>
          </LinearGradient>
        </TouchableOpacity>

        {/* Section 1: Appearance & Theme Settings */}
        <Text style={[styles.sectionHeading, { color: colors.textMuted }]}>
          APPEARANCE & THEME
        </Text>
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          {/* Quick Dark Mode Toggle */}
          <View style={[styles.row, { borderBottomColor: colors.divider }]}>
            <View style={styles.rowLeft}>
              <Animated.View
                style={[
                  styles.iconBadge,
                  {
                    backgroundColor: colors.primaryLight,
                    transform: [{ rotate: spin }],
                  },
                ]}
              >
                <Ionicons
                  name={getCurrentThemeIcon()}
                  size={20}
                  color={getCurrentThemeColor()}
                />
              </Animated.View>
              <View>
                <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>
                  Dark Mode
                </Text>
                <Text style={[styles.rowSub, { color: colors.textMuted }]}>
                  Active theme: {themeMode.toUpperCase()}
                </Text>
              </View>
            </View>
            <Switch
              value={isDark}
              onValueChange={val => handleThemeSelect(val ? 'dark' : 'light')}
              trackColor={{ false: '#CBD5E1', true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>

          {/* 3-Way Theme Picker (Light / Dark / Emerald) */}
          <View style={styles.themePickerWrapper}>
            <View
              style={[
                styles.segmentedTrack,
                { backgroundColor: colors.surfaceAlt },
              ]}
            >
              {THEME_OPTIONS.map(option => {
                const isSelected = themeMode === option.mode;
                const activeTint = option.activeColor || colors.primary;

                return (
                  <TouchableOpacity
                    key={option.mode}
                    style={[
                      styles.segmentOption,
                      isSelected && [
                        styles.segmentOptionActive,
                        { backgroundColor: colors.surface },
                      ],
                    ]}
                    onPress={() => handleThemeSelect(option.mode)}
                  >
                    <Ionicons
                      name={option.icon}
                      size={16}
                      color={isSelected ? activeTint : colors.textMuted}
                    />
                    <Text
                      style={[
                        styles.segmentLabel,
                        {
                          color: isSelected
                            ? colors.textPrimary
                            : colors.textMuted,
                          fontWeight: isSelected ? '700' : '500',
                        },
                      ]}
                    >
                      {option.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        </View>

        {/* Section 2: General & Security Settings */}
        <Text style={[styles.sectionHeading, { color: colors.textMuted }]}>
          SECURITY & PREFERENCES
        </Text>
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <TouchableOpacity
            style={[styles.row, { borderBottomColor: colors.divider }]}
            onPress={() => onActionPress('App Lock & Biometric')}
          >
            <View style={styles.rowLeft}>
              <View style={[styles.iconBadge, { backgroundColor: '#D1FAE5' }]}>
                <Ionicons name="finger-print" size={20} color="#059669" />
              </View>
              <View>
                <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>
                  App Lock PIN
                </Text>
                <Text style={[styles.rowSub, { color: colors.textMuted }]}>
                  Require PIN to open parent dashboard
                </Text>
              </View>
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={colors.textMuted}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.row, { borderBottomColor: colors.divider }]}
            onPress={() => onActionPress('Push Notification Settings')}
          >
            <View style={styles.rowLeft}>
              <View style={[styles.iconBadge, { backgroundColor: '#FEF3C7' }]}>
                <Ionicons name="notifications" size={20} color="#D97706" />
              </View>
              <View>
                <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>
                  Alert Preferences
                </Text>
                <Text style={[styles.rowSub, { color: colors.textMuted }]}>
                  SOS, low battery & geofence alerts
                </Text>
              </View>
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={colors.textMuted}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.rowLast}
            onPress={() => onActionPress('Sign Out')}
          >
            <View style={styles.rowLeft}>
              <View style={[styles.iconBadge, { backgroundColor: '#FEE2E2' }]}>
                <Ionicons
                  name="log-out-outline"
                  size={20}
                  color={colors.danger}
                />
              </View>
              <Text style={[styles.rowTitle, { color: colors.danger }]}>
                Sign Out
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={colors.textMuted}
            />
          </TouchableOpacity>
        </View>

        <View style={{ height: 30 }} />
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 18,
    paddingBottom: 22,
    borderBottomLeftRadius: 26,
    borderBottomRightRadius: 26,
  },
  headerTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: Platform.OS === 'android' ? 10 : 4,
    marginBottom: 16,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '800',
  },
  headerIconBtn: {
    padding: 4,
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  profileInfo: {
    flex: 1,
  },
  parentName: {
    fontSize: 18,
    fontWeight: '700',
  },
  parentEmail: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 13,
    marginTop: 2,
  },
  planPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 12,
    marginTop: 6,
    gap: 5,
  },
  planPillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  editBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingTop: 16,
  },
  vipCard: {
    marginHorizontal: 14,
    marginBottom: 18,
    borderRadius: 18,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  vipLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    paddingRight: 10,
  },
  crownBox: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: 'rgba(253, 224, 71, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  vipTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  vipSub: {
    color: '#DDD6FE',
    fontSize: 12,
    marginTop: 2,
  },
  vipBtn: {
    backgroundColor: '#FDE047',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  vipBtnText: {
    color: '#1E1B4B',
    fontSize: 12,
    fontWeight: '900',
  },
  sectionHeading: {
    fontSize: 12,
    fontWeight: '700',
    marginHorizontal: 18,
    marginBottom: 8,
    letterSpacing: 0.6,
  },
  card: {
    marginHorizontal: 14,
    marginBottom: 18,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  rowLast: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 14,
  },
  rowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    paddingRight: 10,
  },
  iconBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  rowSub: {
    fontSize: 12,
    marginTop: 2,
  },
  themePickerWrapper: {
    paddingTop: 14,
  },
  segmentedTrack: {
    flexDirection: 'row',
    borderRadius: 14,
    padding: 4,
  },
  segmentOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 11,
    gap: 5,
  },
  segmentOptionActive: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 2,
  },
  segmentLabel: {
    fontSize: 12,
  },
});
