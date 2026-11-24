import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { ChildDevice } from '../types/parentHome.types';
import { styles } from '../styles/parentHome.styles';

interface DeviceAlertsCardProps {
  selectedDevice: ChildDevice;
  onActionPress: (featureName: string, isPro?: boolean) => void;
}

export function DeviceAlertsCard({
  selectedDevice,
  onActionPress,
}: DeviceAlertsCardProps) {
  return (
    <View style={styles.card}>
      <View style={styles.alertHeaderRow}>
        <Text style={styles.cardMainTitle}>Device Alerts</Text>
        <View style={styles.smallRedDot} />
      </View>

      <TouchableOpacity
        style={styles.alertItem}
        onPress={() => onActionPress('Device Power Logs')}
      >
        <View style={styles.alertLeft}>
          <View style={styles.orangeBullet} />
          <View>
            <Text style={styles.alertTitle}>Device On</Text>
            <Text style={styles.alertDesc}>
              Device {selectedDevice.name} has turned on
            </Text>
          </View>
        </View>
        <View style={styles.redCountBadge}>
          <Text style={styles.redCountText}>
            {selectedDevice.alerts.deviceOn}
          </Text>
        </View>
      </TouchableOpacity>

      <View style={styles.divider} />

      <TouchableOpacity
        style={styles.alertItem}
        onPress={() => onActionPress('Missing Permissions Setup')}
      >
        <View style={styles.alertLeft}>
          <View style={styles.orangeBullet} />
          <Text style={styles.alertTitle}>Permissions missing</Text>
        </View>
        <View style={styles.redCountBadge}>
          <Text style={styles.redCountText}>
            {selectedDevice.alerts.missingPermissions}
          </Text>
        </View>
      </TouchableOpacity>
    </View>
  );
}
