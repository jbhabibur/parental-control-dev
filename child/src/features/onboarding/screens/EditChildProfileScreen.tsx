import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Modal,
  FlatList,
  Alert,
  ToastAndroid,
  Platform,
  Animated,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ChildAvatarKey, RootStackParamList } from '../../../types/navigation';
import { useAppContext } from '../../../providers/AppProvider';
import { useCompletePairing } from '../hooks/useCompletePairing';
import { devicePairingService } from '../services/devicePairing.service';
import { TopMenuHeader } from '../components/TopMenuHeader';
import { styles } from '../styles/editChildProfileScreen.styles';

type Props = NativeStackScreenProps<RootStackParamList, 'EditChildProfile'>;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const YEARS = Array.from({ length: 20 }, (_, i) => 2025 - i);

const AVATAR_ITEMS: {
  key: ChildAvatarKey;
  bg: string;
  bodyColor: string;
}[] = [
  { key: 'grapes', bg: '#DDF2FA', bodyColor: '#6C47D6' },
  { key: 'apple', bg: '#E6DDF7', bodyColor: '#F24C7C' },
  { key: 'pineapple', bg: '#DDF2E4', bodyColor: '#F5D528' },
  { key: 'pear', bg: '#FBEBC4', bodyColor: '#98CC2A' },
  { key: 'orange', bg: '#E1F0C8', bodyColor: '#F59B1A' },
  { key: 'carrot', bg: '#FAD9BC', bodyColor: '#F26B2B' },
  { key: 'eggplant', bg: '#DCE2FA', bodyColor: '#6E44D9' },
  { key: 'custom_photo', bg: '#E8EEF9', bodyColor: '#4675F5' },
];

export default function EditChildProfileScreen({ navigation, route }: Props) {
  const { setChildProfile, bindingCode, consentTimestamp, boundParent } =
    useAppContext();
  const { isSubmitting, submitPairing } = useCompletePairing();

  const [selectedAvatar, setSelectedAvatar] =
    useState<ChildAvatarKey>('grapes');
  const [childName, setChildName] = useState('Xiaomi 23021RAAEG');
  const [birthYear, setBirthYear] = useState<number>(2019);
  const [birthMonth, setBirthMonth] = useState<string>('January');
  const [pickerType, setPickerType] = useState<'year' | 'month' | null>(null);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const calculatedAge = useMemo(() => {
    const now = new Date();
    const monthIndex = MONTHS.indexOf(birthMonth);
    let age = now.getFullYear() - birthYear;
    if (monthIndex > now.getMonth()) {
      age -= 1;
    }
    return Math.max(0, age);
  }, [birthYear, birthMonth]);

  const resolvedParentContact =
    boundParent?.email ||
    boundParent?.phone ||
    route.params?.pairedData?.parent?.email ||
    route.params?.pairedData?.parent?.phone ||
    route.params?.pairedData?.guardianEmail ||
    'Parent';

  const showToastAndNavigate = (profile: any) => {
    const msg = 'Profile updated successfully!';

    if (Platform.OS === 'android') {
      ToastAndroid.show(msg, ToastAndroid.SHORT);
    }
    setToastMessage(msg);

    // Brief 900ms toast visibility then navigate directly to Permissions
    setTimeout(() => {
      setToastMessage(null);
      navigation.reset({
        index: 0,
        routes: [
          {
            name: 'Permissions',
            params: {
              parentContact: resolvedParentContact,
              bindingMessage:
                boundParent?.bindingMessage ||
                route.params?.pairedData?.bindingMessage,
              profile,
            },
          },
        ],
      });
    }, 900);
  };

  const handleDone = async () => {
    const trimmedName = childName.trim() || 'Child Device';
    const profile = {
      avatar: selectedAvatar,
      name: trimmedName,
      birthYear,
      birthMonth,
    };

    // Case 1: Already paired in JoinFamilyGroupScreen -> Call PUT /children/profile
    if (route.params?.alreadyPaired) {
      try {
        setIsSavingProfile(true);
        await devicePairingService.updateChildProfile(profile);
        setChildProfile(profile);
        showToastAndNavigate(profile);
      } catch (error: any) {
        Alert.alert(
          'Profile Update Error',
          error?.message || 'Could not update child profile.',
        );
      } finally {
        setIsSavingProfile(false);
      }
      return;
    }

    // Case 2: Fallback direct flow
    submitPairing(
      {
        pairingCode: route.params?.bindingCode || bindingCode,
        consentTimestamp: consentTimestamp || new Date().toISOString(),
        profile,
      },
      () => {
        setChildProfile(profile);
        showToastAndNavigate(profile);
      },
    );
  };

  const busy = isSubmitting || isSavingProfile;

  return (
    <SafeAreaView style={styles.safeArea}>
      <TopMenuHeader />

      {/* Cross-platform Floating Toast Banner */}
      {toastMessage && (
        <Animated.View
          style={{
            position: 'absolute',
            bottom: 92,
            alignSelf: 'center',
            backgroundColor: '#16A34A',
            paddingHorizontal: 18,
            paddingVertical: 11,
            borderRadius: 24,
            zIndex: 999,
            elevation: 8,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 13.5 }}>
            ✓ {toastMessage}
          </Text>
        </Animated.View>
      )}

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.screenTitle}>Edit Child&apos;s Profile</Text>

        <Text style={styles.sectionLabel}>Avatar</Text>
        <View style={styles.avatarGrid}>
          {AVATAR_ITEMS.map(item => {
            const isSelected = selectedAvatar === item.key;
            return (
              <TouchableOpacity
                key={item.key}
                activeOpacity={0.8}
                onPress={() => setSelectedAvatar(item.key)}
                style={[
                  styles.avatarTile,
                  { backgroundColor: item.bg },
                  isSelected && styles.avatarTileSelected,
                ]}
              >
                {item.key === 'custom_photo' ? (
                  <View style={styles.cameraBadge}>
                    <Text style={styles.cameraIcon}>📷</Text>
                    <View style={styles.plusCircle}>
                      <Text style={styles.plusText}>+</Text>
                    </View>
                  </View>
                ) : (
                  <View
                    style={[
                      styles.fruitCharacter,
                      { backgroundColor: item.bodyColor },
                    ]}
                  >
                    <View style={styles.eyesRow}>
                      <View style={styles.eyeWhite}>
                        <View style={styles.pupil} />
                      </View>
                      <View style={styles.eyeWhite}>
                        <View style={styles.pupil} />
                      </View>
                    </View>
                    <View style={styles.smile} />
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={styles.sectionLabel}>Child&apos;s Name</Text>
        <View style={styles.inputBox}>
          <TextInput
            value={childName}
            onChangeText={setChildName}
            placeholder="Enter child's name"
            placeholderTextColor="#9CA2AC"
            style={styles.nameInput}
          />
          {childName.length > 0 && (
            <TouchableOpacity
              onPress={() => setChildName('')}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={styles.clearButton}
            >
              <Text style={styles.clearIcon}>✕</Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.dobHeaderRow}>
          <Text style={styles.sectionLabelInline}>Date of birth</Text>
          <Text style={styles.ageText}>({calculatedAge} years old)</Text>
        </View>

        <View style={styles.dropdownRow}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setPickerType('year')}
            style={styles.dropdownBox}
          >
            <Text style={styles.dropdownValue}>{birthYear}</Text>
            <Text style={styles.caret}>▼</Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setPickerType('month')}
            style={styles.dropdownBox}
          >
            <Text style={styles.dropdownValue}>{birthMonth}</Text>
            <Text style={styles.caret}>▼</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <TouchableOpacity
          activeOpacity={0.85}
          disabled={busy}
          onPress={handleDone}
          style={[styles.doneButton, busy && { opacity: 0.6 }]}
        >
          <Text style={styles.doneButtonText}>
            {busy ? 'Saving...' : 'Done'}
          </Text>
        </TouchableOpacity>
      </View>

      <Modal
        visible={pickerType !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPickerType(null)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setPickerType(null)}
          style={styles.pickerBackdrop}
        >
          <View style={styles.pickerSheet}>
            <Text style={styles.pickerTitle}>
              {pickerType === 'year'
                ? 'Select Birth Year'
                : 'Select Birth Month'}
            </Text>
            <FlatList
              data={pickerType === 'year' ? YEARS.map(String) : MONTHS}
              keyExtractor={item => item}
              style={styles.pickerList}
              renderItem={({ item }) => (
                <TouchableOpacity
                  onPress={() => {
                    if (pickerType === 'year') {
                      setBirthYear(Number(item));
                    } else {
                      setBirthMonth(item);
                    }
                    setPickerType(null);
                  }}
                  style={styles.pickerItem}
                >
                  <Text style={styles.pickerItemText}>{item}</Text>
                </TouchableOpacity>
              )}
            />
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}
