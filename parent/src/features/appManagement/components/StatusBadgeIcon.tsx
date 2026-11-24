import React from 'react';
import { View, StyleSheet } from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import { AppAccessStatus } from '../../../types/app.types';

interface Props {
  status: AppAccessStatus;
}

export const StatusBadgeIcon: React.FC<Props> = ({ status }) => {
  if (status === 'allow') {
    return (
      <View style={[styles.badge, { backgroundColor: '#E6F7ED' }]}>
        <Icon name="checkmark-circle" size={18} color="#16A34A" />
      </View>
    );
  }

  if (status === 'block') {
    return (
      <View style={[styles.badge, { backgroundColor: '#FEE2E2' }]}>
        <Icon name="ban" size={18} color="#DC2626" />
      </View>
    );
  }

  // Partial block (Time limit / Schedule active)
  return (
    <View style={[styles.badge, { backgroundColor: '#FEF3C7' }]}>
      <Icon name="hourglass-outline" size={17} color="#D97706" />
    </View>
  );
};

export default StatusBadgeIcon;

const styles = StyleSheet.create({
  badge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
});
