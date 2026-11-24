import React, { useRef, useState, type ComponentRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Alert,
  Modal,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../../../types/navigation';
import { useAppContext } from '../../../providers/AppProvider';
import { TopMenuHeader } from '../components/TopMenuHeader';
import { GuardianConfirmModal } from '../components/GuardianConfirmModal';
import { useBindingCodeInput } from '../hooks/useOnboardingFlow';
import { useCompletePairing } from '../hooks/useCompletePairing';
import { devicePairingService } from '../services/devicePairing.service';
import { styles } from '../styles/joinFamilyGroupScreen.styles';

type Props = NativeStackScreenProps<RootStackParamList, 'JoinFamilyGroup'>;

export default function JoinFamilyGroupScreen({ navigation }: Props) {
  const { bindingCode, setBindingCode, setConsentTimestamp, boundParent } =
    useAppContext();

  const { code, handleChangeCode, getDigitAt, isComplete } =
    useBindingCodeInput(bindingCode);
  const { isSubmitting, submitPairing } = useCompletePairing();
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);

  const [isVerifying, setIsVerifying] = useState(false);
  const [confirmModalVisible, setConfirmModalVisible] = useState(false);
  const [previewGuardianContact, setPreviewGuardianContact] =
    useState<string>('');

  // Step 1: Main screen OK -> Only verify code & open GuardianConfirmModal (DO NOT pair yet)
  const handleOkPress = async () => {
    if (!isComplete) {
      Alert.alert(
        'Incomplete Code',
        'Please enter the 6-digit binding code from the guardian app.',
      );
      return;
    }

    try {
      setIsVerifying(true);
      const verifiedData = await devicePairingService.verifyPairingCode(code);
      const parentInfo = verifiedData?.parent;
      const contact =
        parentInfo?.email ||
        parentInfo?.phone ||
        boundParent?.email ||
        boundParent?.phone ||
        'Guardian';

      setPreviewGuardianContact(contact);
      setConfirmModalVisible(true);
    } catch (error: any) {
      Alert.alert(
        'Invalid Code',
        error?.message || 'The pairing code is invalid or expired.',
      );
    } finally {
      setIsVerifying(false);
    }
  };

  // Step 2: Modal OK (after 5s countdown) -> Pair in DB & trigger "Device Added!" on Parent
  const handleConfirmAndPair = () => {
    setConfirmModalVisible(false);

    const nowIso = new Date().toISOString();
    setBindingCode(code);
    setConsentTimestamp(nowIso);

    submitPairing(
      {
        pairingCode: code,
        consentTimestamp: nowIso,
      },
      data => {
        navigation.reset({
          index: 0,
          routes: [
            {
              name: 'EditChildProfile',
              params: {
                bindingCode: code,
                consentTimestamp: nowIso,
                pairedData: data,
                alreadyPaired: true,
              },
            },
          ],
        });
      },
    );
  };

  // Step 3: Modal Cancel -> Close modal, nothing saved, Parent not notified
  const handleCancelConfirmation = () => {
    setConfirmModalVisible(false);
  };

  const renderGroup = (startIndex: number) => (
    <View style={styles.digitGroup}>
      {[0, 1, 2].map(offset => {
        const idx = startIndex + offset;
        return (
          <View key={idx} style={styles.digitCell}>
            <Text style={styles.digitText}>{getDigitAt(idx)}</Text>
            <View style={styles.digitUnderline} />
          </View>
        );
      })}
    </View>
  );

  const busy = isVerifying || isSubmitting;

  return (
    <SafeAreaView style={styles.safeArea}>
      <TopMenuHeader />

      <View style={styles.content}>
        <View style={styles.heroIllustration}>
          <View style={styles.bgShape} />
          <View style={styles.joinBubble}>
            <Text style={styles.joinText}>Join!</Text>
          </View>
          <View style={styles.hiBubble}>
            <Text style={styles.hiText}>Hi</Text>
          </View>

          <View style={styles.dadFigure}>
            <View style={styles.dadHead} />
            <View style={styles.dadTorso} />
          </View>

          <View style={styles.momFigure}>
            <View style={styles.momHair} />
            <View style={styles.momHead} />
            <View style={styles.momTorso} />
          </View>

          <View style={styles.pinkHouse}>
            <View style={styles.pinkHouseRoof} />
            <View style={styles.pinkHouseBody}>
              <View style={styles.houseCrossV} />
              <View style={styles.houseCrossH} />
            </View>
          </View>
        </View>

        <Text style={styles.title}>Join Your Family Group</Text>
        <Text style={styles.subtitle}>
          Enter the 6-digit binding code from the guardian&apos;s{'\n'}
          Parental Control app
        </Text>

        <TouchableOpacity
          activeOpacity={1}
          onPress={() => inputRef.current?.focus()}
          style={styles.codeRowWrapper}
        >
          <View style={styles.codeRow}>
            {renderGroup(0)}
            {renderGroup(3)}
          </View>
        </TouchableOpacity>

        <TextInput
          ref={inputRef}
          value={code}
          onChangeText={handleChangeCode}
          keyboardType="number-pad"
          maxLength={6}
          autoFocus
          style={styles.hiddenInput}
        />

        <TouchableOpacity
          activeOpacity={0.7}
          onPress={() =>
            Alert.alert(
              'Binding Code',
              'Open Parental Control on the guardian device to view the 6-digit binding code.',
            )
          }
          style={styles.helperLinkWrap}
        >
          <Text style={styles.helperLink}>
            Where can I get the binding code?
          </Text>
        </TouchableOpacity>
      </View>

      <View style={styles.footer}>
        <TouchableOpacity
          activeOpacity={0.85}
          disabled={busy}
          onPress={handleOkPress}
          style={[styles.okButton, busy && { opacity: 0.6 }]}
        >
          <Text style={styles.okButtonText}>
            {isVerifying ? 'Verifying...' : isSubmitting ? 'Pairing...' : 'OK'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Loading Modal while Verifying or Pairing */}
      <Modal visible={busy} transparent animationType="fade">
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15, 23, 42, 0.5)',
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <View
            style={{
              backgroundColor: '#FFFFFF',
              paddingVertical: 26,
              paddingHorizontal: 32,
              borderRadius: 20,
              alignItems: 'center',
            }}
          >
            <ActivityIndicator size="large" color="#2563EB" />
            <Text
              style={{
                marginTop: 14,
                fontSize: 16,
                fontWeight: '700',
                color: '#0F172A',
              }}
            >
              {isVerifying ? 'Checking Code...' : 'Pairing Device...'}
            </Text>
            <Text style={{ marginTop: 4, fontSize: 13, color: '#64748B' }}>
              {isVerifying
                ? 'Fetching guardian account details'
                : 'Connecting with guardian in real time'}
            </Text>
          </View>
        </View>
      </Modal>

      {/* Guardian Confirmation Modal with Parent Gmail & Countdown */}
      <GuardianConfirmModal
        visible={confirmModalVisible}
        guardianEmail={previewGuardianContact}
        onConfirm={handleConfirmAndPair}
        onCancel={handleCancelConfirmation}
      />
    </SafeAreaView>
  );
}
