import React, { useState, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInputKeyPressEvent,
  Modal,
  NativeModules,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import apiClient from '../api/client';
import { getDevicePayload } from '../utils/deviceInfo';
import { clearChildSession } from '../storage/sessionStorage';
import {
  RootStackParamList,
  ChildDeviceData,
} from '../navigation/AppNavigator';

const { InstalledAppsModule } = NativeModules;

// ==========================================
// 1. TYPES (Screen-Specific)
// ==========================================
interface BindChildPayload {
  code: string;
  hardwareId: string;
  deviceName: string;
  deviceModel: string;
}

interface BindChildResponse {
  success: boolean;
  message: string;
  sessionToken?: string;
  child?: ChildDeviceData;
  parent?: {
    id: string;
    name?: string;
  };
}

type Props = NativeStackScreenProps<RootStackParamList, 'JoinFamily'>;
type TextInputInstance = React.ComponentRef<typeof TextInput>;

// ==========================================
// 2. SERVICE (API & Device Logic)
// ==========================================
const bindChildDeviceService = async (
  code: string,
): Promise<BindChildResponse> => {
  const { hardwareId, deviceModel, deviceName } = await getDevicePayload();

  const payload: BindChildPayload = {
    code,
    hardwareId,
    deviceName,
    deviceModel,
  };

  const response = await apiClient.post<BindChildResponse>(
    '/binding/bind',
    payload,
  );
  return response.data;
};

// ==========================================
// 3. UI COMPONENT
// ==========================================
const JoinFamilyScreen: React.FC<Props> = ({ navigation }) => {
  const [digits, setDigits] = useState<string[]>(Array(9).fill(''));
  const [loading, setLoading] = useState<boolean>(false);
  const [pairedInfo, setPairedInfo] = useState<{
    child: ChildDeviceData;
    parentName: string;
  } | null>(null);
  const inputRefs = useRef<Array<TextInputInstance | null>>([]);

  // Safety net: whenever JoinFamily (unbound binding screen) is shown, ensure all protections & session are reset
  React.useEffect(() => {
    InstalledAppsModule?.releaseAllProtectionsOnUnbind?.().catch?.(() => null);
    clearChildSession().catch(() => null);
  }, []);

  const handleChangeText = (text: string, index: number): void => {
    const cleaned = text.replace(/[^0-9]/g, '');

    if (cleaned.length > 1) {
      const pastedChars = cleaned.slice(0, 9).split('');
      const updated = [...digits];
      pastedChars.forEach((char, idx) => {
        if (index + idx < 9) {
          updated[index + idx] = char;
        }
      });
      setDigits(updated);

      const nextFocusIndex = Math.min(index + pastedChars.length, 8);
      inputRefs.current[nextFocusIndex]?.focus();
      return;
    }

    const updated = [...digits];
    updated[index] = cleaned;
    setDigits(updated);

    if (cleaned && index < 8) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyPress = (e: TextInputKeyPressEvent, index: number): void => {
    if (e.nativeEvent.key === 'Backspace' && !digits[index] && index > 0) {
      const updated = [...digits];
      updated[index - 1] = '';
      setDigits(updated);
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handleSubmit = async (): Promise<void> => {
    const fullCode = digits.join('');

    if (fullCode.length !== 9) {
      Alert.alert(
        'Incomplete Code',
        'Please enter the full 9-digit binding code from the parent app.',
      );
      return;
    }

    try {
      setLoading(true);
      const { hardwareId } = await getDevicePayload();
      const verifyRes = await apiClient.post('/binding/verify-code', {
        code: fullCode,
        hardwareId,
      });

      if (verifyRes.data?.success) {
        navigation.reset({
          index: 0,
          routes: [
            {
              name: 'ChildPermissions',
              params: {
                bindingCode: fullCode,
                parentEmail: verifyRes.data?.parent?.email || '',
                parentName: verifyRes.data?.parent?.name || 'Parent',
              },
            },
          ],
        });
      }
    } catch (error: any) {
      const message =
        error.response?.data?.message ||
        'Invalid or expired binding code. Please try again.';
      Alert.alert('Binding Failed', message);
    } finally {
      setLoading(false);
    }
  };

  const handleHelpPress = (): void => {
    Alert.alert(
      'Where to find the binding code?',
      'Open the Parent App on the guardian’s phone, sign in, and tap "+ Add Child Device" to generate a 9-digit code.',
    );
  };

  const renderDigitGroup = (startIndex: number) => (
    <View style={styles.digitGroup}>
      {[0, 1, 2].map(offset => {
        const idx = startIndex + offset;
        return (
          <TextInput
            key={idx}
            ref={ref => {
              inputRefs.current[idx] = ref;
            }}
            style={[
              styles.digitInput,
              digits[idx] ? styles.digitInputFilled : null,
            ]}
            value={digits[idx]}
            onChangeText={text => handleChangeText(text, idx)}
            onKeyPress={e => handleKeyPress(e, idx)}
            keyboardType="number-pad"
            maxLength={9}
            selectTextOnFocus
            textAlign="center"
          />
        );
      })}
    </View>
  );

  const isCodeComplete = digits.join('').length === 9;

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flexOne}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {/* Top Right Menu Dots */}
          <View style={styles.topBar}>
            <TouchableOpacity style={styles.dotsButton}>
              <Text style={styles.dotsText}>•••</Text>
            </TouchableOpacity>
          </View>

          {/* Center Illustration Placeholder */}
          <View style={styles.illustrationWrapper}>
            <View style={styles.illustrationCircle}>
              <View style={styles.badgeLeft}>
                <Text style={styles.badgeText}>Join!</Text>
              </View>
              <Text style={styles.illustrationEmoji}>👨‍👩‍👧</Text>
              <View style={styles.badgeRight}>
                <Text style={styles.badgeText}>Hi</Text>
              </View>
            </View>
          </View>

          {/* Title & Subtitle */}
          <Text style={styles.title}>Join Your Family Group</Text>
          <Text style={styles.subtitle}>
            Enter the binding code from the guardian's Parental Control app
          </Text>

          {/* 9-Digit Binding Code Inputs (3 - 3 - 3) */}
          <View style={styles.codeContainer}>
            {renderDigitGroup(0)}
            {renderDigitGroup(3)}
            {renderDigitGroup(6)}
          </View>

          {/* Helper Link */}
          <TouchableOpacity
            onPress={handleHelpPress}
            style={styles.helpLinkContainer}
            activeOpacity={0.7}
          >
            <Text style={styles.helpLinkText}>
              Where can I get the binding code?
            </Text>
          </TouchableOpacity>

          {/* Bottom OK Button */}
          <View style={styles.bottomSection}>
            <TouchableOpacity
              style={[
                styles.okButton,
                (!isCodeComplete || loading) && styles.okButtonDisabled,
              ]}
              onPress={handleSubmit}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.okButtonText}>OK</Text>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Non-dismissible Loading Popup while verifying binding code */}
      <Modal
        visible={loading}
        transparent
        animationType="fade"
        onRequestClose={() => {}}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { maxWidth: 300, paddingVertical: 26 }]}>
            <ActivityIndicator size="large" color="#3B66F5" />
            <Text style={[styles.modalTitle, { marginTop: 14 }]}>
              Joining Family Group...
            </Text>
            <Text style={styles.modalSubtitle}>
              Please wait while we verify your 9-digit binding code.
            </Text>
          </View>
        </View>
      </Modal>

      {/* Device Added / Connected Half-Bottom Modal */}
      <Modal
        visible={Boolean(pairedInfo)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (pairedInfo) {
            const target = pairedInfo.child;
            setPairedInfo(null);
            navigation.reset({
              index: 0,
              routes: [{ name: 'ChildPermissions', params: { child: target } }],
            });
          }
        }}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            justifyContent: 'flex-end',
          }}
        >
          <View
            style={{
              backgroundColor: '#FFFFFF',
              borderTopLeftRadius: 26,
              borderTopRightRadius: 26,
              paddingHorizontal: 22,
              paddingTop: 12,
              paddingBottom: 28,
              alignItems: 'center',
            }}
          >
            <View
              style={{
                width: 42,
                height: 4,
                borderRadius: 2,
                backgroundColor: '#CBD5E1',
                marginBottom: 18,
              }}
            />
            <View style={styles.modalIconCircle}>
              <Text style={styles.modalIconText}>✅</Text>
            </View>
            <Text style={styles.modalTitle}>Device Added Successfully</Text>
            <Text style={styles.modalSubtitle}>
              This device is now paired with {pairedInfo?.parentName || 'Parent'}'s family group.
            </Text>

            <View style={styles.modalInfoCard}>
              <View style={styles.modalInfoRow}>
                <Text style={styles.modalInfoLabel}>Device Name</Text>
                <Text style={styles.modalInfoValue}>
                  {pairedInfo?.child.deviceName || 'Child Device'}
                </Text>
              </View>
              <View style={styles.modalInfoRow}>
                <Text style={styles.modalInfoLabel}>Model</Text>
                <Text style={styles.modalInfoValue}>
                  {pairedInfo?.child.deviceModel || 'Android'}
                </Text>
              </View>
              <View style={styles.modalInfoRow}>
                <Text style={styles.modalInfoLabel}>Status</Text>
                <Text style={[styles.modalInfoValue, { color: '#059669' }]}>
                  Paired & Protected
                </Text>
              </View>
            </View>

            <TouchableOpacity
              style={styles.modalContinueBtn}
              activeOpacity={0.85}
              onPress={() => {
                if (pairedInfo) {
                  const target = pairedInfo.child;
                  setPairedInfo(null);
                  navigation.reset({
                    index: 0,
                    routes: [{ name: 'ChildPermissions', params: { child: target } }],
                  });
                }
              }}
            >
              <Text style={styles.modalContinueText}>Setup Permissions ➔</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

// ==========================================
// 4. STYLES
// ==========================================
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 28,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    marginBottom: 16,
  },
  dotsButton: {
    padding: 6,
  },
  dotsText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#1F2937',
    letterSpacing: 2,
  },
  illustrationWrapper: {
    alignItems: 'center',
    marginTop: 12,
    marginBottom: 28,
  },
  illustrationCircle: {
    width: 170,
    height: 150,
    borderRadius: 32,
    backgroundColor: '#EEF4FF',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  illustrationEmoji: {
    fontSize: 64,
  },
  badgeLeft: {
    position: 'absolute',
    top: 18,
    left: -14,
    backgroundColor: '#D9A05B',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    transform: [{ rotate: '-10deg' }],
  },
  badgeRight: {
    position: 'absolute',
    top: 16,
    right: -10,
    backgroundColor: '#6BA4F8',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    transform: [{ rotate: '10deg' }],
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#1F2937',
    textAlign: 'center',
    marginBottom: 12,
  },
  subtitle: {
    fontSize: 14,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 20,
    paddingHorizontal: 12,
    marginBottom: 32,
  },
  codeContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 18,
  },
  digitGroup: {
    flexDirection: 'row',
    gap: 6,
  },
  digitInput: {
    width: 28,
    height: 44,
    borderBottomWidth: 2,
    borderBottomColor: '#CBD5E1',
    fontSize: 24,
    fontWeight: '700',
    color: '#111827',
    paddingVertical: 4,
  },
  digitInputFilled: {
    borderBottomColor: '#4F74E3',
  },
  helpLinkContainer: {
    alignSelf: 'flex-start',
    marginTop: 4,
  },
  helpLinkText: {
    fontSize: 13.5,
    color: '#4F74E3',
    fontWeight: '500',
  },
  bottomSection: {
    marginTop: 'auto',
    paddingTop: 40,
  },
  okButton: {
    backgroundColor: '#4F74E3',
    borderRadius: 28,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  okButtonDisabled: {
    opacity: 0.75,
  },
  okButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
  },
  modalIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  modalIconText: {
    fontSize: 30,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 6,
    textAlign: 'center',
  },
  modalSubtitle: {
    fontSize: 13.5,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 18,
  },
  modalInfoCard: {
    width: '100%',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 20,
    gap: 8,
  },
  modalInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalInfoLabel: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '600',
  },
  modalInfoValue: {
    fontSize: 13.5,
    color: '#0F172A',
    fontWeight: '700',
  },
  modalContinueBtn: {
    width: '100%',
    backgroundColor: '#4F74E3',
    borderRadius: 28,
    paddingVertical: 14,
    alignItems: 'center',
  },
  modalContinueText: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '700',
  },
});

export default JoinFamilyScreen;
