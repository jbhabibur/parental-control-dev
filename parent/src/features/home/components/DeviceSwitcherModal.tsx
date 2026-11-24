import React from 'react';
import { View, Text, TouchableOpacity, Modal } from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import FontAwesome5 from 'react-native-vector-icons/FontAwesome5';
import { ChildDevice } from '../types/parentHome.types';
import { styles } from '../styles/parentHome.styles';

interface DeviceSwitcherModalProps {
  visible: boolean;
  devices: ChildDevice[];
  selectedDevice: ChildDevice;
  onClose: () => void;
  onSelectDevice: (device: ChildDevice) => void;
}

export function DeviceSwitcherModal({
  visible,
  devices,
  selectedDevice,
  onClose,
  onSelectDevice,
}: DeviceSwitcherModalProps) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <TouchableOpacity
        style={styles.modalOverlay}
        activeOpacity={1}
        onPress={onClose}
      >
        <View style={styles.modalContent}>
          <Text style={styles.modalTitle}>Select Child Device</Text>
          {devices.map(device => {
            const isSelected = device.id === selectedDevice.id;
            return (
              <TouchableOpacity
                key={device.id}
                style={[
                  styles.deviceOption,
                  isSelected && styles.deviceOptionSelected,
                ]}
                onPress={() => onSelectDevice(device)}
              >
                <View
                  style={[
                    styles.avatarCircle,
                    { backgroundColor: device.avatarBg },
                  ]}
                >
                  <FontAwesome5 name="child" size={18} color="#312E81" />
                </View>
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={styles.optionDeviceName}>{device.name}</Text>
                  <Text style={styles.optionChildName}>
                    Child: {device.childName} • Battery {device.battery}%
                  </Text>
                </View>
                {isSelected && (
                  <Ionicons name="checkmark-circle" size={22} color="#2E5BFF" />
                )}
              </TouchableOpacity>
            );
          })}
        </View>
      </TouchableOpacity>
    </Modal>
  );
}
