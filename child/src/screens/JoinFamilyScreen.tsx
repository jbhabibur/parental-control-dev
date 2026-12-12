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
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import apiClient from '../api/client';
import { getDevicePayload } from '../utils/deviceInfo';
import { clearChildSession } from '../storage/sessionStorage';
import {
  clearPendingBinding,
  getChildSession,
  saveChildSession,
  savePendingBinding,
} from '../utils/childSession';
import {
  RootStackParamList,
  ChildDeviceData,
} from '../navigation/AppNavigator';
import { useTheme } from '../theme/theme';
import { useLanguage } from '../i18n/LanguageContext';

const { InstalledAppsModule } = NativeModules;

// ==========================================
// 1. TYPES (Screen-Specific)
// ==========================================
type Props = NativeStackScreenProps<RootStackParamList, 'JoinFamily'>;
type TextInputInstance = React.ComponentRef<typeof TextInput>;

// ==========================================
// 2. SERVICE (API & Device Logic)
// ==========================================
// ==========================================
// 3. UI COMPONENT
// ==========================================
const JoinFamilyScreen: React.FC<Props> = ({ navigation }) => {
  const { theme } = useTheme();
  const { language, setLanguage, t, formatNumber } = useLanguage();

  const [digits, setDigits] = useState<string[]>(Array(9).fill(''));
  const [loading, setLoading] = useState<boolean>(false);
  const [pairedInfo, setPairedInfo] = useState<{
    child: ChildDeviceData;
    parentName: string;
  } | null>(null);
  const inputRefs = useRef<Array<TextInputInstance | null>>([]);
  const resetPromiseRef = useRef<Promise<any> | null>(null);

  const isBn = language === 'bn';

  const handleToggleLanguage = (): void => {
    setLanguage(isBn ? 'en' : 'bn');
  };

  // Safety net: whenever JoinFamily (unbound binding screen) is shown, ensure all protections & session are reset
  React.useEffect(() => {
    let active = true;

    const guardJoinFamilyRoute = async () => {
      try {
        const { hardwareId } = await getDevicePayload();
        const verifyRes = await apiClient.post('/device/verify-child', {
          hardwareId,
        });

        if (
          active &&
          verifyRes.data?.isPaired &&
          verifyRes.data?.role === 'CHILD' &&
          verifyRes.data?.child?.parentId &&
          verifyRes.data.child.isBound !== false
        ) {
          const boundChild = verifyRes.data.child as ChildDeviceData;
          const sessionToken =
            verifyRes.data.sessionToken || boundChild.sessionToken || '';
          if (sessionToken) {
            await saveChildSession(sessionToken, boundChild);
          }
          await clearPendingBinding();
          let missingRequiredPermission = false;
          try {
            const nativePermissions =
              await InstalledAppsModule?.checkPermissions?.();
            missingRequiredPermission =
              !nativePermissions?.canDrawOverlays ||
              !nativePermissions?.canAccessibility;
          } catch {}
          navigation.reset({
            index: 0,
            routes: missingRequiredPermission
              ? [
                {
                  name: 'PermissionWarning',
                  params: { child: boundChild },
                },
              ]
              : [{ name: 'ChildHome', params: { child: boundChild } }],
          });
          return;
        }
      } catch {
        // If verification fails, do not assume this device is unbound.
        // A locally saved bound session is handled below before clearing local state.
      }

      try {
        const localSession = await getChildSession();
        if (
          active &&
          localSession?.child?.parentId &&
          localSession.child.isBound !== false
        ) {
          navigation.reset({
            index: 0,
            routes: [
              {
                name: 'ChildHome',
                params: { child: localSession.child },
              },
            ],
          });
          return;
        }
      } catch {
        // Continue with unbound cleanup if no valid local bound session exists.
      }

      if (!active) return;
      clearPendingBinding().catch(() => null);
      resetPromiseRef.current = Promise.all([
        InstalledAppsModule?.releaseAllProtectionsOnUnbind?.().catch?.(() => null),
        clearChildSession().catch(() => null),
      ]);
    };

    guardJoinFamilyRoute();
    return () => {
      active = false;
    };
  }, [navigation]);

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
        isBn ? 'অসম্পূর্ণ কোড' : 'Incomplete Code',
        isBn
          ? `অনুগ্রহ করে ${formatNumber(9)} ডিজিটের সম্পূর্ণ বাইন্ডিং কোডটি লিখুন।`
          : `Please enter the full ${formatNumber(9)}-digit binding code from the parent app.`,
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
        if (resetPromiseRef.current) {
          await resetPromiseRef.current.catch(() => null);
        }
        const parentEmail = verifyRes.data?.parent?.email || '';
        const parentName =
          verifyRes.data?.parent?.name || t('parentDefaultLabel');
        await savePendingBinding({
          bindingCode: fullCode,
          parentEmail,
          parentName,
        });
        navigation.reset({
          index: 0,
          routes: [
            {
              name: 'ChildPermissions',
              params: {
                bindingCode: fullCode,
                parentEmail,
                parentName,
              },
            },
          ],
        });
      }
    } catch (error: any) {
      const message =
        error.response?.data?.message || t('bindingErrorFallbackMsg');
      Alert.alert(t('bindingErrorTitle'), message);
    } finally {
      setLoading(false);
    }
  };

  const handleHelpPress = (): void => {
    Alert.alert(
      isBn
        ? 'বাইন্ডিং কোড কোথায় পাবেন?'
        : 'Where to find the binding code?',
      isBn
        ? `অভিভাবকের ফোনে Parent App খুলে সাইন ইন করুন এবং "+ Add Child Device" চাপলে ${formatNumber(9)} ডিজিটের কোড পাবেন।`
        : `Open the Parent App on the guardian’s phone, sign in, and tap "+ Add Child Device" to generate a ${formatNumber(9)}-digit code.`,
    );
  };

  const renderDigitGroup = (startIndex: number) => (
    <View style={styles.digitGroup}>
      {[0, 1, 2].map(offset => {
        const idx = startIndex + offset;
        const hasValue = Boolean(digits[idx]);
        const displayDigit =
          hasValue && isBn ? formatNumber(Number(digits[idx])) : digits[idx];
        return (
          <TextInput
            key={idx}
            ref={ref => {
              inputRefs.current[idx] = ref;
            }}
            style={[
              styles.digitInput,
              {
                color: theme.textPrimary,
                borderBottomColor: hasValue ? theme.primary : theme.border,
              },
            ]}
            value={displayDigit}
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
    <SafeAreaView style={[styles.container, { backgroundColor: theme.screenBg }]}>
      <StatusBar barStyle={theme.statusBarStyle} />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flexOne}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {/* Top Bar with Language Toggle */}
          <View style={styles.topBar}>
            <TouchableOpacity
              style={[
                styles.langToggleBtn,
                {
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                },
              ]}
              onPress={handleToggleLanguage}
              activeOpacity={0.8}
            >
              <Text style={[styles.langToggleText, { color: theme.textPrimary }]}>
                {isBn ? 'EN' : 'বাংলা'}
              </Text>
              <View
                style={[styles.langBadge, { backgroundColor: theme.primarySoft }]}
              >
                <Text style={[styles.langBadgeText, { color: theme.primary }]}>
                  {isBn ? 'বাংলা' : 'EN'}
                </Text>
              </View>
            </TouchableOpacity>
          </View>

          {/* Center Illustration */}
          <View style={styles.illustrationWrapper}>
            <View
              style={[
                styles.illustrationCircle,
                { backgroundColor: theme.primarySoft },
              ]}
            >
              <View style={[styles.badgeLeft, { backgroundColor: theme.warning }]}>
                <Text style={styles.badgeText}>
                  {isBn ? 'যুক্ত!' : 'Join!'}
                </Text>
              </View>
              <Text style={styles.illustrationEmoji}>👨‍👩‍👧</Text>
              <View style={[styles.badgeRight, { backgroundColor: theme.primary }]}>
                <Text style={styles.badgeText}>
                  {isBn ? 'হাই' : 'Hi'}
                </Text>
              </View>
            </View>
          </View>

          {/* Title & Subtitle */}
          <Text style={[styles.title, { color: theme.textPrimary }]}>
            {isBn ? 'আপনার ফ্যামিলি গ্রুপে যুক্ত হন' : 'Join Your Family Group'}
          </Text>
          <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
            {isBn
              ? 'অভিভাবকের Parental Control অ্যাপ থেকে পাওয়া বাইন্ডিং কোডটি লিখুন'
              : "Enter the binding code from the guardian's Parental Control app"}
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
            <Text style={[styles.helpLinkText, { color: theme.primary }]}>
              {isBn
                ? 'বাইন্ডিং কোড কোথায় পাব?'
                : 'Where can I get the binding code?'}
            </Text>
          </TouchableOpacity>

          {/* Bottom OK Button */}
          <View style={styles.bottomSection}>
            <TouchableOpacity
              style={[
                styles.okButton,
                { backgroundColor: theme.primary },
                (!isCodeComplete || loading) && styles.okButtonDisabled,
              ]}
              onPress={handleSubmit}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.okButtonText}>
                  {isBn ? 'ঠিক আছে' : 'OK'}
                </Text>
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
          <View
            style={[
              styles.modalCard,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
                borderWidth: 1,
                maxWidth: 300,
                paddingVertical: 26,
              },
            ]}
          >
            <ActivityIndicator size="large" color={theme.primary} />
            <Text
              style={[
                styles.modalTitle,
                { color: theme.textPrimary, marginTop: 14 },
              ]}
            >
              {t('completingBindingTitle')}
            </Text>
            <Text style={[styles.modalSubtitle, { color: theme.textMuted }]}>
              {t('completingBindingSubtitle')}
            </Text>
          </View>
        </View>
      </Modal>

      {/* Device Added / Connected Modal */}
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
        <View style={styles.sheetBackdrop}>
          <View
            style={[
              styles.sheetCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <View style={[styles.sheetHandle, { backgroundColor: theme.border }]} />
            <View
              style={[
                styles.modalIconCircle,
                { backgroundColor: theme.successSoft },
              ]}
            >
              <Text style={styles.modalIconText}>✓</Text>
            </View>
            <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
              {isBn ? 'ডিভাইস সফলভাবে যুক্ত হয়েছে' : 'Device Added Successfully'}
            </Text>
            <Text style={[styles.modalSubtitle, { color: theme.textSecondary }]}>
              {`${t('linkedWithPrefix')} ${pairedInfo?.parentName || t('parentDefaultLabel')}`}
            </Text>

            <View
              style={[
                styles.modalInfoCard,
                {
                  backgroundColor: theme.cardBg,
                  borderColor: theme.border,
                },
              ]}
            >
              <View style={styles.modalInfoRow}>
                <Text style={[styles.modalInfoLabel, { color: theme.textMuted }]}>
                  {isBn ? 'ডিভাইসের নাম' : 'Device Name'}
                </Text>
                <Text style={[styles.modalInfoValue, { color: theme.textPrimary }]}>
                  {pairedInfo?.child.deviceName ||
                    (isBn ? 'চাইল্ড ডিভাইস' : 'Child Device')}
                </Text>
              </View>
              <View style={styles.modalInfoRow}>
                <Text style={[styles.modalInfoLabel, { color: theme.textMuted }]}>
                  {isBn ? 'মডেল' : 'Model'}
                </Text>
                <Text style={[styles.modalInfoValue, { color: theme.textPrimary }]}>
                  {pairedInfo?.child.deviceModel || 'Android'}
                </Text>
              </View>
              <View style={styles.modalInfoRow}>
                <Text style={[styles.modalInfoLabel, { color: theme.textMuted }]}>
                  {isBn ? 'স্ট্যাটাস' : 'Status'}
                </Text>
                <Text style={[styles.modalInfoValue, { color: theme.success }]}>
                  {t('statusGranted')}
                </Text>
              </View>
            </View>

            <TouchableOpacity
              style={[styles.modalContinueBtn, { backgroundColor: theme.primary }]}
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
              <Text style={styles.modalContinueText}>
                {t('completeSetupButton')}
              </Text>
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
  langToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    gap: 8,
  },
  langToggleText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  langBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  langBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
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
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    transform: [{ rotate: '-10deg' }],
  },
  badgeRight: {
    position: 'absolute',
    top: 16,
    right: -10,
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
    textAlign: 'center',
    marginBottom: 12,
  },
  subtitle: {
    fontSize: 14,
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
    fontSize: 24,
    fontWeight: '700',
    paddingVertical: 4,
  },
  helpLinkContainer: {
    alignSelf: 'flex-start',
    marginTop: 4,
  },
  helpLinkText: {
    fontSize: 13.5,
    fontWeight: '500',
  },
  bottomSection: {
    marginTop: 'auto',
    paddingTop: 40,
  },
  okButton: {
    borderRadius: 28,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  okButtonDisabled: {
    opacity: 0.6,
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
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: 1,
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: 28,
    alignItems: 'center',
  },
  sheetHandle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    marginBottom: 18,
  },
  modalIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  modalIconText: {
    fontSize: 30,
    fontWeight: '800',
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 6,
    textAlign: 'center',
  },
  modalSubtitle: {
    fontSize: 13.5,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 18,
  },
  modalInfoCard: {
    width: '100%',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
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
    fontWeight: '600',
  },
  modalInfoValue: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  modalContinueBtn: {
    width: '100%',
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