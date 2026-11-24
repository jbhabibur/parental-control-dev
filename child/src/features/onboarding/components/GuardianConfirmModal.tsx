import React from 'react';
import { Modal, View, Text, TouchableOpacity } from 'react-native';
import { useCountdownSeconds } from '../hooks/useOnboardingFlow';
import { styles } from '../styles/guardianConfirmModal.styles';

interface GuardianConfirmModalProps {
  visible: boolean;
  guardianEmail: string;
  countdownSeconds?: number;
  onConfirm: () => void;
  onCancel: () => void;
}

export const GuardianConfirmModal: React.FC<GuardianConfirmModalProps> = ({
  visible,
  guardianEmail,
  countdownSeconds = 5,
  onConfirm,
  onCancel,
}) => {
  const { secondsLeft, isReady } = useCountdownSeconds(
    visible,
    countdownSeconds,
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.illustrationBox}>
            <View style={styles.yellowBlob} />
            <View style={styles.megaphone}>
              <View style={styles.megaphoneCone} />
            </View>
            <View style={styles.greenBadge} />
            <View style={styles.pinkBadge} />
            <View style={styles.phoneBody}>
              <View style={styles.phoneScreenLine} />
              <View style={styles.phoneGrid}>
                <View style={styles.phoneGridCell} />
                <View style={styles.phoneGridCell} />
                <View style={styles.phoneGridCell} />
                <View style={styles.phoneGridCell} />
                <View style={styles.phoneGridCell} />
                <View style={styles.phoneGridCell} />
              </View>
            </View>
            <View style={styles.blueBadge} />
          </View>

          <Text style={styles.messageText}>
            Parent connected with this gmail:{'\n'}
            <Text style={styles.emailText}>{guardianEmail}</Text>
            {'\n'}This guardian will be able to manage how this device is used.
          </Text>

          <TouchableOpacity
            activeOpacity={0.85}
            disabled={!isReady}
            onPress={onConfirm}
            style={[
              styles.okButton,
              isReady ? styles.okButtonEnabled : styles.okButtonDisabled,
            ]}
          >
            <Text style={styles.okButtonText}>
              {isReady ? 'OK' : `OK (${secondsLeft}s)`}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.7}
            onPress={onCancel}
            style={styles.cancelButton}
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};
