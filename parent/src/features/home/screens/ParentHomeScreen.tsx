import React, { useMemo, useRef, useEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  RefreshControl,
  StatusBar,
  Animated,
  Easing,
  Modal,
  Pressable,
  StyleSheet,
} from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from '@tanstack/react-query';
import LinearGradient from 'react-native-linear-gradient';
import Ionicons from 'react-native-vector-icons/Ionicons';

import { AppThemeProvider, useAppTheme } from '../../../theme/ThemeContext';
import {
  CONTENT_SAFETY_FEATURES,
  LOCATION_SAFETY_FEATURES,
  SAFE_BROWSING_FEATURES,
  SCREEN_TIME_FEATURES,
} from '../constants/parentHome.constants';
import { useParentHome } from '../hooks/useParentHome';
import { createParentHomeStyles } from '../styles/parentHome.styles';
import {
  socketService,
  PairedDeviceEventPayload,
} from '../../../services/socket';
import { authStorage } from '../../../services/api';
import { useAuth } from '../../../providers/AppProvider';

import { HomeHeader } from '../components/HomeHeader';
import { QuickRemoteTools } from '../components/QuickRemoteTools';
import { DeviceAlertsCard } from '../components/DeviceAlertsCard';
import { FeatureSection } from '../components/FeatureSection';
import { BottomNavBar } from '../components/BottomNavBar';
import { DeviceSwitcherModal } from '../components/DeviceSwitcherModal';
import { MyProfileTab } from '../components/MyProfileTab';

const queryClient = new QueryClient();

// Reusable Spring Scale Button Wrapper for Tactile Feedback
const ScalePressable = ({
  children,
  onPress,
  style,
}: {
  children: React.ReactNode;
  onPress: () => void;
  style?: any;
}) => {
  const scaleAnim = useRef(new Animated.Value(1)).current;

  const handlePressIn = () => {
    Animated.spring(scaleAnim, {
      toValue: 0.96,
      useNativeDriver: true,
      speed: 24,
      bounciness: 6,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(scaleAnim, {
      toValue: 1,
      useNativeDriver: true,
      speed: 20,
      bounciness: 8,
    }).start();
  };

  return (
    <TouchableOpacity
      activeOpacity={0.95}
      onPress={onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
    >
      <Animated.View style={[style, { transform: [{ scale: scaleAnim }] }]}>
        {children}
      </Animated.View>
    </TouchableOpacity>
  );
};

// Staggered Fade + Slide-Up Wrapper for Cards
const AnimatedSectionEntrance = ({
  children,
  delay = 0,
}: {
  children: React.ReactNode;
  delay?: number;
}) => {
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(22)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 450,
        delay,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 450,
        delay,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [delay, fadeAnim, translateY]);

  return (
    <Animated.View
      style={{
        opacity: fadeAnim,
        transform: [{ translateY }],
      }}
    >
      {children}
    </Animated.View>
  );
};

function ParentHomeContent() {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createParentHomeStyles(colors), [colors]);
  const { user, accessToken } = useAuth() as any;
  const rqClient = useQueryClient();

  const {
    devices,
    selectedDevice,
    deviceModalVisible,
    setDeviceModalVisible,
    refreshing,
    lastUpdated,
    activeTab,
    setActiveTab,
    onRefresh,
    handleSelectDevice,
    handleActionPress,
    deviceSupportFeatures,
  } = useParentHome();

  // Real-time Half Bottom Sheet Modal State when a Child Device pairs
  const [addedModalVisible, setAddedModalVisible] = useState(false);
  const [pairedDeviceName, setPairedDeviceName] =
    useState<string>('Child Device');

  // Scroll Tracking for Smooth Header Parallax
  const scrollY = useRef(new Animated.Value(0)).current;

  // Shimmer Animation for Promo Banner
  const shimmerTranslate = useRef(new Animated.Value(-220)).current;

  // Live Status Dot Pulse Animation
  const pulseAnim = useRef(new Animated.Value(1)).current;

  // Real-time Socket.io Listener for Device Pairing & Child Profile Edits
  useEffect(() => {
    if (!user?.id) return;

    let isMounted = true;
    let activeSocket = socketService.getSocket();

    // 1. Trigger Half Bottom Sheet Modal immediately when child confirms pairing
    const handleDevicePaired = (payload: PairedDeviceEventPayload) => {
      if (!isMounted) return;

      rqClient.invalidateQueries({ queryKey: ['bound-devices'] });
      onRefresh?.();

      const displayName =
        payload?.child?.name || payload?.device?.deviceName || 'Child Device';

      setPairedDeviceName(displayName);
      setAddedModalVisible(true);
    };

    // 2. Auto-refresh Dashboard immediately when child edits name/avatar/DOB
    const handleChildProfileUpdated = () => {
      if (!isMounted) return;

      rqClient.invalidateQueries({ queryKey: ['bound-devices'] });
      onRefresh?.();
    };

    const setupRealtimeListeners = async () => {
      if (!activeSocket || !activeSocket.connected) {
        const storedCreds = await (authStorage as any)?.getCredentials?.();
        const token =
          accessToken ||
          storedCreds?.accessToken ||
          (await (authStorage as any)?.getToken?.());

        if (token) {
          activeSocket = socketService.connect(token);
        }
      }

      if (activeSocket) {
        activeSocket.off('device:paired', handleDevicePaired);
        activeSocket.on('device:paired', handleDevicePaired);

        activeSocket.off('child:profile-updated', handleChildProfileUpdated);
        activeSocket.on('child:profile-updated', handleChildProfileUpdated);
      }
    };

    setupRealtimeListeners();

    return () => {
      isMounted = false;
      activeSocket?.off('device:paired', handleDevicePaired);
      activeSocket?.off('child:profile-updated', handleChildProfileUpdated);
    };
  }, [user?.id, accessToken, rqClient, onRefresh]);

  useEffect(() => {
    // Infinite Shimmer Loop
    const shimmerLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmerTranslate, {
          toValue: 350,
          duration: 1800,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.delay(2500),
      ]),
    );

    // Infinite Live Pulse Loop
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.45,
          duration: 900,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 900,
          useNativeDriver: true,
        }),
      ]),
    );

    shimmerLoop.start();
    pulseLoop.start();

    return () => {
      shimmerLoop.stop();
      pulseLoop.stop();
    };
  }, [shimmerTranslate, pulseAnim]);

  // Interpolate Header Curve Opacity & Scale on Scroll
  const updatedOpacity = scrollY.interpolate({
    inputRange: [0, 50],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });

  const curveScaleY = scrollY.interpolate({
    inputRange: [-60, 0, 80],
    outputRange: [1.25, 1, 0.9],
    extrapolate: 'clamp',
  });

  const handleDismissAddedModal = () => {
    setAddedModalVisible(false);
    rqClient.invalidateQueries({ queryKey: ['bound-devices'] });
    onRefresh?.();
  };

  return (
    <View style={styles.rootContainer}>
      <StatusBar barStyle={colors.statusBarStyle} />

      {activeTab === 'My' ? (
        <MyProfileTab onActionPress={handleActionPress} />
      ) : (
        <>
          <HomeHeader
            selectedDevice={selectedDevice}
            onOpenDeviceModal={() => setDeviceModalVisible(true)}
            onActionPress={handleActionPress}
          />

          <Animated.ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={Animated.event(
              [{ nativeEvent: { contentOffset: { y: scrollY } } }],
              { useNativeDriver: true },
            )}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                tintColor={colors.primary}
                colors={[colors.primary]}
              />
            }
          >
            {/* Animated Curved Extension */}
            <Animated.View style={{ transform: [{ scaleY: curveScaleY }] }}>
              <LinearGradient
                colors={colors.curveGradient}
                style={styles.headerCurveExtension}
              >
                <Animated.View
                  style={[styles.liveSyncPill, { opacity: updatedOpacity }]}
                >
                  <Animated.View
                    style={[
                      styles.livePulseDot,
                      { transform: [{ scale: pulseAnim }] },
                    ]}
                  />
                  <Text style={styles.updatedText}>
                    Live Sync • Updated {lastUpdated}
                  </Text>
                </Animated.View>
              </LinearGradient>
            </Animated.View>

            {/* Card 1: Modern Today's Event + Quick Stats + Shimmer Promo */}
            <AnimatedSectionEntrance delay={60}>
              <View
                style={[
                  styles.card,
                  styles.firstCardOverlap,
                  styles.elevatedCard,
                ]}
              >
                <TouchableOpacity
                  style={styles.eventHeader}
                  activeOpacity={0.7}
                  onPress={() => handleActionPress("Today's Event Report")}
                >
                  <View>
                    <View style={styles.titleWithBadge}>
                      <Text style={styles.cardMainTitle}>
                        Today&apos;s Activity
                      </Text>
                      <View style={styles.todayTag}>
                        <Text style={styles.todayTagText}>2h 15m</Text>
                      </View>
                    </View>
                    <Text style={styles.cardSubTitle}>
                      Most used: YouTube & Chrome
                    </Text>
                  </View>
                  <View style={styles.roundChevronBtn}>
                    <Ionicons
                      name="chevron-forward"
                      size={18}
                      color={colors.primary}
                    />
                  </View>
                </TouchableOpacity>

                {/* Mini Usage Progress Bar */}
                <View style={styles.usageBarTrack}>
                  <LinearGradient
                    colors={['#3B82F6', '#8B5CF6']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={[styles.usageBarFill, { width: '62%' }]}
                  />
                </View>

                {/* Interactive Shimmering Promo Banner */}
                <ScalePressable
                  onPress={() => handleActionPress('50% OFF Premium Offer')}
                >
                  <LinearGradient
                    colors={['#0F172A', '#2E1065', '#6D28D9']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={styles.promoBanner}
                  >
                    {/* Moving Shimmer Light Beam */}
                    <Animated.View
                      pointerEvents="none"
                      style={[
                        styles.shimmerOverlay,
                        {
                          transform: [
                            { translateX: shimmerTranslate },
                            { skewX: '-20deg' },
                          ],
                        },
                      ]}
                    >
                      <LinearGradient
                        colors={[
                          'rgba(255,255,255,0)',
                          'rgba(255,255,255,0.18)',
                          'rgba(255,255,255,0)',
                        ]}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={{ flex: 1 }}
                      />
                    </Animated.View>

                    <View style={styles.promoIconBox}>
                      <Ionicons name="sparkles" size={22} color="#38BDF8" />
                    </View>
                    <View style={styles.promoTextCenter}>
                      <Text style={styles.promoTitle}>
                        UNLOCK ALL PRO TOOLS
                      </Text>
                      <Text style={styles.promoDiscount}>50% OFF</Text>
                    </View>
                    <View style={styles.promoClaimBtn}>
                      <Text style={styles.promoClaimText}>Claim</Text>
                    </View>
                  </LinearGradient>
                </ScalePressable>
              </View>
            </AnimatedSectionEntrance>

            {/* Card 2: Quick Live Remote Tools */}
            <AnimatedSectionEntrance delay={140}>
              <QuickRemoteTools onActionPress={handleActionPress} />
            </AnimatedSectionEntrance>

            {/* Card 3: Device Alerts */}
            <AnimatedSectionEntrance delay={220}>
              <DeviceAlertsCard
                selectedDevice={selectedDevice}
                onActionPress={handleActionPress}
              />
            </AnimatedSectionEntrance>

            {/* Feature Sections */}
            <AnimatedSectionEntrance delay={300}>
              <FeatureSection
                title="Screen Time & Apps"
                items={SCREEN_TIME_FEATURES}
                rightActionText="Plan"
                onActionPress={handleActionPress}
              />
              <FeatureSection
                title="Content Safety"
                items={CONTENT_SAFETY_FEATURES}
                onActionPress={handleActionPress}
              />
              <FeatureSection
                title="Safe Browsing"
                items={SAFE_BROWSING_FEATURES}
                onActionPress={handleActionPress}
              />
              <FeatureSection
                title="Location & Safety"
                items={LOCATION_SAFETY_FEATURES}
                onActionPress={handleActionPress}
              />
              <FeatureSection
                title="Devices & Support"
                items={deviceSupportFeatures}
                onActionPress={handleActionPress}
              />
            </AnimatedSectionEntrance>

            <View style={{ height: 35 }} />
          </Animated.ScrollView>
        </>
      )}

      <BottomNavBar activeTab={activeTab} onSelectTab={setActiveTab} />

      <DeviceSwitcherModal
        visible={deviceModalVisible}
        devices={devices}
        selectedDevice={selectedDevice}
        onClose={() => setDeviceModalVisible(false)}
        onSelectDevice={handleSelectDevice}
      />

      {/* Real-time Half Bottom Sheet Modal ("{Device} Added!" -> OK) */}
      <Modal
        visible={addedModalVisible}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={handleDismissAddedModal}
      >
        <Pressable
          style={halfModalStyles.backdrop}
          onPress={handleDismissAddedModal}
        >
          <Pressable style={halfModalStyles.sheet} onPress={() => {}}>
            <View style={halfModalStyles.illustrationHeader}>
              <View style={halfModalStyles.dragHandle} />
              <View style={halfModalStyles.topRightCircle} />

              <View style={halfModalStyles.illustrationCenter}>
                <View style={halfModalStyles.locationBadge}>
                  <Ionicons name="location" size={16} color="#2563EB" />
                </View>

                <View style={halfModalStyles.phoneMockup}>
                  <View style={halfModalStyles.shieldCircle}>
                    <Ionicons name="checkmark" size={22} color="#FFFFFF" />
                  </View>
                  <View style={halfModalStyles.clockBadge}>
                    <Ionicons name="time" size={14} color="#FFFFFF" />
                  </View>
                </View>

                <View style={halfModalStyles.kidBadge}>
                  <Ionicons name="happy" size={34} color="#F59E0B" />
                </View>
              </View>
            </View>

            <View style={halfModalStyles.body}>
              <Text style={halfModalStyles.title}>
                {pairedDeviceName} Added!
              </Text>

              <Text style={halfModalStyles.description}>
                You can now track your child&apos;s location and set up parental
                controls.
              </Text>

              <Text style={halfModalStyles.subDescription}>
                For best results, we encourage you to discuss and create a
                &quot;Family Tech Agreement&quot; with your child.
              </Text>

              <TouchableOpacity
                activeOpacity={0.85}
                style={halfModalStyles.okButton}
                onPress={handleDismissAddedModal}
              >
                <Text style={halfModalStyles.okButtonText}>OK</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

export default function ParentHomeScreen() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppThemeProvider defaultTheme="light">
        <SafeAreaProvider>
          <ParentHomeContent />
        </SafeAreaProvider>
      </AppThemeProvider>
    </QueryClientProvider>
  );
}

const halfModalStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    overflow: 'hidden',
  },
  illustrationHeader: {
    backgroundColor: '#EBF2FE',
    paddingTop: 12,
    paddingBottom: 24,
    alignItems: 'center',
    position: 'relative',
  },
  dragHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
    marginBottom: 16,
  },
  topRightCircle: {
    position: 'absolute',
    top: 14,
    right: 18,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#CBD5E1',
    opacity: 0.7,
  },
  illustrationCenter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 115,
    position: 'relative',
  },
  locationBadge: {
    position: 'absolute',
    top: 2,
    right: -12,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
    zIndex: 3,
  },
  phoneMockup: {
    width: 64,
    height: 98,
    borderRadius: 14,
    backgroundColor: '#22C55E',
    borderWidth: 3,
    borderColor: '#1E293B',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  shieldCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  clockBadge: {
    position: 'absolute',
    bottom: 10,
    left: -12,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#F472B6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  kidBadge: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -10,
    marginTop: 22,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  body: {
    paddingHorizontal: 24,
    paddingTop: 22,
    paddingBottom: 28,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: '#111827',
    textAlign: 'center',
    marginBottom: 14,
  },
  description: {
    fontSize: 15,
    color: '#4B5563',
    lineHeight: 22,
    marginBottom: 12,
  },
  subDescription: {
    fontSize: 15,
    color: '#4B5563',
    lineHeight: 22,
    marginBottom: 26,
  },
  okButton: {
    backgroundColor: '#3B66F5',
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
  },
  okButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
});
