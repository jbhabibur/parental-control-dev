import React, { useCallback, useEffect, useState } from 'react';
import {
  BackHandler,
  NativeModules,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import apiClient from '../api/client';
import { saveChildSession } from '../utils/childSession';
import { getDevicePayload } from '../utils/deviceInfo';
import {
  ChildDeviceData,
  RootStackParamList,
} from '../navigation/AppNavigator';
import { useTheme } from '../theme/theme';
import { useLanguage } from '../i18n/LanguageContext';

const { InstalledAppsModule } = NativeModules;

type Props = NativeStackScreenProps<
  RootStackParamList,
  'PermissionWarning'
>;

const PermissionWarningScreen: React.FC<Props> = ({ route, navigation }) => {
  const { child } = route.params;
  const { theme } = useTheme();
  const { t } = useLanguage();
  const [missingOverlay, setMissingOverlay] = useState(true);
  const [missingAccessibility, setMissingAccessibility] = useState(true);

  const refreshPermissions = useCallback(async () => {
    try {
      const status = await InstalledAppsModule?.checkPermissions?.();
      const overlayMissing = !status?.canDrawOverlays;
      const accessibilityMissing = !status?.canAccessibility;
      setMissingOverlay(overlayMissing);
      setMissingAccessibility(accessibilityMissing);

      if (!overlayMissing && !accessibilityMissing) {
        const deviceInfo = await getDevicePayload();
        const verifyRes = await apiClient.post('/device/verify-child', {
          hardwareId: deviceInfo.hardwareId,
        });
        if (verifyRes.data?.isPaired && verifyRes.data?.child) {
          const boundChild = verifyRes.data.child as ChildDeviceData;
          const token =
            verifyRes.data.sessionToken || boundChild.sessionToken || '';
          if (token) {
            await saveChildSession(token, boundChild);
          }
          navigation.reset({
            index: 0,
            routes: [{ name: 'ChildHome', params: { child: boundChild } }],
          });
        }
      }
    } catch {}
  }, [navigation]);

  useEffect(() => {
    refreshPermissions();
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => true,
    );
    return () => subscription.remove();
  }, [refreshPermissions]);

  const missingNames = [
    missingOverlay ? t('overlayTitle') : null,
    missingAccessibility ? t('accessibilityTitle') : null,
  ].filter(Boolean);

  const openPermissionSetup = () => {
    const missingIndex = missingOverlay ? 0 : missingAccessibility ? 1 : -1;
    navigation.reset({
      index: 0,
      routes: [
        {
          name: 'ChildPermissions',
          params: {
            child,
            initialStepIndex: missingIndex,
          },
        },
      ],
    });
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: theme.screenBg }]}
    >
      <StatusBar barStyle={theme.statusBarStyle} />
      <View style={styles.content}>
        <View style={[styles.iconBox, { backgroundColor: theme.dangerSoft }]}>
          <Text style={[styles.icon, { color: theme.danger }]}>!</Text>
        </View>
        <Text style={[styles.title, { color: theme.textPrimary }]}>
          {t('requiredPermMissingTitle')}
        </Text>
        <Text style={[styles.message, { color: theme.textSecondary }]}>
          {t('requiredPermMissingPrefix')}{' '}
          {missingNames.join(', ')}{' '}
          {t('requiredPermMissingSuffix')}
        </Text>
        <TouchableOpacity
          style={[styles.primaryButton, { backgroundColor: theme.primary }]}
          onPress={openPermissionSetup}
        >
          <Text style={styles.primaryButtonText}>
            {t('goToStepButton')}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.secondaryButton, { borderColor: theme.border }]}
          onPress={refreshPermissions}
        >
          <Text style={[styles.secondaryButtonText, { color: theme.textPrimary }]}>
            {t('statusPending')}
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  iconBox: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  icon: { fontSize: 42, fontWeight: '800' },
  title: { fontSize: 24, fontWeight: '800', marginBottom: 10 },
  message: {
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 24,
  },
  primaryButton: {
    width: '100%',
    borderRadius: 12,
    paddingVertical: 15,
    alignItems: 'center',
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  secondaryButton: {
    width: '100%',
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 10,
  },
  secondaryButtonText: { fontSize: 15, fontWeight: '700' },
});

export default PermissionWarningScreen;
