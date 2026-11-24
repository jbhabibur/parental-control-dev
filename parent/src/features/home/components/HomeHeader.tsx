import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import Ionicons from 'react-native-vector-icons/Ionicons';
import FontAwesome5 from 'react-native-vector-icons/FontAwesome5';
import { ChildDevice } from '../types/parentHome.types';
import { styles } from '../styles/parentHome.styles';

interface HomeHeaderProps {
  selectedDevice: ChildDevice;
  onOpenDeviceModal: () => void;
  onActionPress: (featureName: string, isPro?: boolean) => void;
}

export function HomeHeader({
  selectedDevice,
  onOpenDeviceModal,
  onActionPress,
}: HomeHeaderProps) {
  return (
    <LinearGradient
      colors={['#2E5BFF', '#3B66FF']}
      style={styles.headerGradient}
    >
      <SafeAreaView edges={['top']}>
        <View style={styles.topBar}>
          <TouchableOpacity
            style={styles.deviceSelector}
            onPress={onOpenDeviceModal}
            activeOpacity={0.8}
          >
            <View
              style={[
                styles.avatarCircle,
                { backgroundColor: selectedDevice.avatarBg },
              ]}
            >
              <FontAwesome5 name="child" size={20} color="#312E81" />
            </View>
            <View>
              <View style={styles.deviceNameRow}>
                <Text style={styles.deviceNameText}>{selectedDevice.name}</Text>
                <Ionicons
                  name="caret-down"
                  size={14}
                  color="#FFFFFF"
                  style={{ marginLeft: 5 }}
                />
              </View>
              <View style={styles.deviceStatusRow}>
                <View style={styles.statusChip}>
                  <Ionicons name="battery-charging" size={13} color="#A7F3D0" />
                  <Text style={styles.statusChipText}>
                    {selectedDevice.battery}%
                  </Text>
                </View>
                <View style={[styles.statusChip, { marginLeft: 8 }]}>
                  <Ionicons name="wifi" size={13} color="#E0E7FF" />
                  <Text style={styles.statusChipText}>
                    {selectedDevice.wifiStatus}
                  </Text>
                </View>
              </View>
            </View>
          </TouchableOpacity>

          <View style={styles.headerActions}>
            <TouchableOpacity
              style={styles.headerIconBtn}
              onPress={() => onActionPress('Notifications')}
            >
              <Ionicons
                name="notifications-outline"
                size={24}
                color="#FFFFFF"
              />
              <View style={styles.notificationDot} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.headerIconBtn}
              onPress={() => onActionPress('Add New Child Device')}
            >
              <Ionicons name="add-circle-outline" size={25} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>
      </SafeAreaView>
    </LinearGradient>
  );
}
