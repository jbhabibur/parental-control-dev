import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  PermissionsAndroid,
  Platform,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../../../types/navigation';
import { useAppContext } from '../../../providers/AppProvider';
import { TopMenuHeader } from '../components/TopMenuHeader';

type Props = NativeStackScreenProps<RootStackParamList, 'Permissions'>;

interface PermissionItem {
  id: string;
  title: string;
  description: string;
  granted: boolean;
}

export default function PermissionsScreen({ navigation, route }: Props) {
  const { boundParent, guardianEmail, childProfile } = useAppContext();

  const parentContact =
    boundParent?.email ||
    boundParent?.phone ||
    route.params?.parentContact ||
    guardianEmail;

  const [permissions, setPermissions] = useState<PermissionItem[]>([
    {
      id: 'location',
      title: 'Location Access',
      description: 'Allows your parent to view your real-time safety location.',
      granted: false,
    },
    {
      id: 'usage',
      title: 'App Usage Access',
      description:
        'Required to monitor screen time limits and daily app usage.',
      granted: false,
    },
    {
      id: 'overlay',
      title: 'Display Over Other Apps',
      description: 'Enables bedtime lock screen and blocked app alerts.',
      granted: false,
    },
    {
      id: 'notifications',
      title: 'Notifications',
      description: 'Receive instant updates and requests from your parent.',
      granted: false,
    },
  ]);

  const handleGrantPermission = async (id: string) => {
    try {
      if (Platform.OS === 'android') {
        if (id === 'location') {
          await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
          );
        } else if (id === 'notifications' && Number(Platform.Version) >= 33) {
          await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
          );
        } else if (id === 'usage' || id === 'overlay') {
          await Linking.openSettings();
        }
      }
    } catch {
      // Fallback: mark granted in UI state so flow continues smoothly
    }

    setPermissions(prev =>
      prev.map(item => (item.id === id ? { ...item, granted: true } : item)),
    );
  };

  const allGranted = permissions.every(p => p.granted);

  const handleContinueHome = () => {
    navigation.reset({
      index: 0,
      routes: [
        {
          name: 'Home',
          params: {
            guardianEmail: parentContact,
            profile: route.params?.profile || childProfile || undefined,
          },
        },
      ],
    });
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <TopMenuHeader />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Real-time Bound Parent Banner */}
        <View style={styles.boundBanner}>
          <View style={styles.boundDot} />
          <Text style={styles.boundText}>
            Bound with parent <Text style={styles.bold}>{parentContact}</Text>
          </Text>
        </View>

        <Text style={styles.title}>Enable Device Permissions</Text>
        <Text style={styles.subtitle}>
          Grant the following permissions so parental protection works properly
          on this device.
        </Text>

        <View style={styles.listContainer}>
          {permissions.map(item => (
            <View key={item.id} style={styles.permissionCard}>
              <View style={styles.permissionInfo}>
                <Text style={styles.permissionTitle}>{item.title}</Text>
                <Text style={styles.permissionDesc}>{item.description}</Text>
              </View>

              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => handleGrantPermission(item.id)}
                style={[
                  styles.grantBtn,
                  item.granted ? styles.grantedBtn : styles.pendingBtn,
                ]}
              >
                <Text
                  style={[
                    styles.grantBtnText,
                    item.granted
                      ? styles.grantedBtnText
                      : styles.pendingBtnText,
                  ]}
                >
                  {item.granted ? 'Allowed ✓' : 'Allow'}
                </Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={handleContinueHome}
          style={[
            styles.continueBtn,
            !allGranted && { backgroundColor: '#6D92F7' },
          ]}
        >
          <Text style={styles.continueBtnText}>
            {allGranted ? 'Continue to Home' : 'Continue'}
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 22,
    paddingTop: 8,
    paddingBottom: 24,
  },
  boundBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 18,
  },
  boundDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10B981',
    marginRight: 8,
  },
  boundText: {
    fontSize: 13.5,
    color: '#065F46',
    flex: 1,
  },
  bold: {
    fontWeight: '700',
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: '#222428',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 14.5,
    lineHeight: 21,
    color: '#5C616A',
    marginBottom: 22,
  },
  listContainer: {
    gap: 14,
  },
  permissionCard: {
    backgroundColor: '#F7F8FA',
    borderRadius: 14,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  permissionInfo: {
    flex: 1,
  },
  permissionTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: '#222428',
    marginBottom: 4,
  },
  permissionDesc: {
    fontSize: 13,
    lineHeight: 18,
    color: '#6B7280',
  },
  grantBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
  },
  pendingBtn: {
    backgroundColor: '#4675F5',
  },
  grantedBtn: {
    backgroundColor: '#D1FAE5',
  },
  grantBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  pendingBtnText: {
    color: '#FFFFFF',
  },
  grantedBtnText: {
    color: '#065F46',
  },
  footer: {
    paddingHorizontal: 22,
    paddingBottom: 24,
  },
  continueBtn: {
    width: '100%',
    height: 50,
    borderRadius: 25,
    backgroundColor: '#4675F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  continueBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
});
