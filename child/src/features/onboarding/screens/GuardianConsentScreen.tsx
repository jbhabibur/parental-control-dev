import React, { useState } from 'react';
import { View, Text, TouchableOpacity, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../../../types/navigation';
import { useAppContext } from '../../../providers/AppProvider';
import { TopMenuHeader } from '../components/TopMenuHeader';
import { styles } from '../styles/guardianConsentScreen.styles';

type Props = NativeStackScreenProps<RootStackParamList, 'GuardianConsent'>;

export default function GuardianConsentScreen({ navigation }: Props) {
  const [agreed, setAgreed] = useState(false);
  const { setConsentTimestamp } = useAppContext();

  const handleOpenPolicy = (title: string) => {
    Alert.alert(title, `Viewing ${title} for AirDroid Kids.`);
  };

  const handleAccept = () => {
    if (!agreed) {
      return;
    }
    setConsentTimestamp(new Date().toISOString());
    navigation.navigate('JoinFamilyGroup');
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <TopMenuHeader />

      <View style={styles.content}>
        <View style={styles.heroIllustration}>
          <View style={styles.bgOval} />
          <View style={styles.agreeBubble}>
            <Text style={styles.agreeBubbleText}>Agree</Text>
          </View>
          <View style={styles.kidLeft}>
            <View style={styles.kidLeftHead} />
            <View style={styles.kidLeftBody} />
          </View>
          <View style={styles.kidRight}>
            <View style={styles.kidRightHair} />
            <View style={styles.kidRightHead} />
            <View style={styles.kidRightBody} />
          </View>
          <View style={styles.greenShield}>
            <Text style={styles.checkMark}>✓</Text>
          </View>
        </View>

        <Text style={styles.title}>Guardian Consent</Text>

        <Text style={styles.description}>
          You confirm that, as the guardian or legal agent of the device, you
          have installed the App for your child, and agree and authorize our
          products to obtain the data and information of your child&apos;s
          device.
        </Text>

        <View style={styles.divider} />

        <View style={styles.checkboxRow}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setAgreed(prev => !prev)}
            style={[styles.checkbox, agreed && styles.checkboxChecked]}
          >
            {agreed && <Text style={styles.checkboxTick}>✓</Text>}
          </TouchableOpacity>

          <Text style={styles.agreementText}>
            I have read and agree to the{' '}
            <Text
              style={styles.linkText}
              onPress={() => handleOpenPolicy('Terms of Service')}
            >
              Terms of Service
            </Text>{' '}
            and the{' '}
            <Text
              style={styles.linkText}
              onPress={() => handleOpenPolicy('Privacy Policy')}
            >
              Privacy Policy
            </Text>
            .
          </Text>
        </View>
      </View>

      <View style={styles.footer}>
        <TouchableOpacity
          activeOpacity={0.85}
          disabled={!agreed}
          onPress={handleAccept}
          style={[
            styles.acceptButton,
            agreed ? styles.acceptButtonEnabled : styles.acceptButtonDisabled,
          ]}
        >
          <Text style={styles.acceptButtonText}>Accept</Text>
        </TouchableOpacity>

        <Text style={styles.disclaimerText}>
          By tapping &quot;Accept&quot;, you confirm that you are the legal
          guardian of this device&apos;s user and accept the stated terms.
        </Text>
      </View>
    </SafeAreaView>
  );
}
