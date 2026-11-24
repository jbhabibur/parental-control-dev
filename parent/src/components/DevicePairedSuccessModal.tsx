import React, { useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  Animated,
  Dimensions,
} from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

interface Props {
  visible: boolean;
  deviceName: string;
  deviceModel?: string;
  onGoHome: () => void;
  onCheckPermissions?: () => void;
}

export const DevicePairedSuccessModal: React.FC<Props> = ({
  visible,
  deviceName,
  deviceModel = 'Android Device • Connected',
  onGoHome,
  onCheckPermissions,
}) => {
  const slideAnim = useRef(new Animated.Value(SCREEN_HEIGHT * 0.55)).current;
  const backdropOpacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 1,
          duration: 240,
          useNativeDriver: true,
        }),
        Animated.spring(slideAnim, {
          toValue: 0,
          damping: 20,
          stiffness: 180,
          useNativeDriver: true,
        }),
      ]).start();
    } else {
      slideAnim.setValue(SCREEN_HEIGHT * 0.55);
      backdropOpacity.setValue(0);
    }
  }, [visible, slideAnim, backdropOpacity]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      statusBarTranslucent
    >
      <Animated.View style={[styles.backdrop, { opacity: backdropOpacity }]}>
        <Animated.View
          style={[
            styles.bottomSheet,
            { transform: [{ translateY: slideAnim }] },
          ]}
        >
          {/* Top Drag Handle */}
          <View style={styles.dragHandle} />

          {/* Success Badge */}
          <View style={styles.successOuterRing}>
            <View style={styles.successInnerCircle}>
              <Icon name="checkmark" size={34} color="#FFFFFF" />
            </View>
          </View>

          <Text style={styles.title}>Child Device Added!</Text>
          <Text style={styles.subtitle}>
            Your child's phone is now linked and ready to monitor in real time.
          </Text>

          {/* Paired Device Summary Card */}
          <View style={styles.deviceCard}>
            <View style={styles.deviceIconBox}>
              <Icon name="phone-portrait" size={24} color="#2563EB" />
            </View>
            <View style={styles.deviceInfo}>
              <Text style={styles.deviceName}>{deviceName}</Text>
              <Text style={styles.deviceStatus}>{deviceModel}</Text>
            </View>
            <View style={styles.activePill}>
              <View style={styles.activeDot} />
              <Text style={styles.activeText}>Added</Text>
            </View>
          </View>

          {/* Primary Action -> Go to Home */}
          <TouchableOpacity
            style={styles.primaryBtn}
            activeOpacity={0.85}
            onPress={onGoHome}
          >
            <Text style={styles.primaryBtnText}>Go to Home Dashboard</Text>
            <Icon name="arrow-forward" size={18} color="#FFFFFF" />
          </TouchableOpacity>

          {/* Secondary Action -> Check Permissions */}
          {onCheckPermissions && (
            <TouchableOpacity
              style={styles.secondaryBtn}
              activeOpacity={0.7}
              onPress={onCheckPermissions}
            >
              <Text style={styles.secondaryBtnText}>
                Review Required Permissions
              </Text>
            </TouchableOpacity>
          )}
        </Animated.View>
      </Animated.View>
    </Modal>
  );
};

export default DevicePairedSuccessModal;

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  bottomSheet: {
    minHeight: SCREEN_HEIGHT * 0.48,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: 34,
    alignItems: 'center',
    elevation: 16,
  },
  dragHandle: {
    width: 42,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#E2E8F0',
    marginBottom: 20,
  },
  successOuterRing: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  successInnerCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#16A34A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 21,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 13.5,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 19,
    paddingHorizontal: 12,
    marginBottom: 20,
  },
  deviceCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 14,
    marginBottom: 22,
  },
  deviceIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  deviceInfo: {
    flex: 1,
  },
  deviceName: {
    fontSize: 15.5,
    fontWeight: '700',
    color: '#1E293B',
  },
  deviceStatus: {
    fontSize: 12.5,
    color: '#64748B',
    marginTop: 2,
  },
  activePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  activeDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#16A34A',
    marginRight: 5,
  },
  activeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  primaryBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563EB',
    paddingVertical: 15,
    borderRadius: 14,
    gap: 8,
  },
  primaryBtnText: {
    fontSize: 15.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  secondaryBtn: {
    marginTop: 14,
    paddingVertical: 6,
  },
  secondaryBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#2563EB',
  },
});
