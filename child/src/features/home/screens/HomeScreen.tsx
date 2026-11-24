import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../../../types/navigation';
import { useAppContext } from '../../../providers/AppProvider';
import { styles } from '../styles/homeScreen.styles';

type Props = NativeStackScreenProps<RootStackParamList, 'Home'>;

export default function HomeScreen({ navigation, route }: Props) {
  const {
    guardianEmail: contextEmail,
    childProfile: contextProfile,
    boundParent,
  } = useAppContext();

  const guardianEmail =
    route.params?.guardianEmail ||
    boundParent?.email ||
    boundParent?.phone ||
    contextEmail ||
    'Bound Parent';

  const profile = route.params?.profile ||
    contextProfile || {
      name: 'Child Device',
      avatar: 'grapes' as const,
      birthYear: 2019,
      birthMonth: 'January',
    };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <View style={styles.statusPill}>
          <View style={styles.statusDot} />
          <Text style={styles.statusText}>Protected &amp; Linked</Text>
        </View>

        <Text style={styles.heading}>AirDroid Kids Home</Text>
        <Text style={styles.subText}>
          Child profile setup completed successfully.
        </Text>

        <View style={styles.card}>
          <Text style={styles.cardLabel}>Child Name</Text>
          <Text style={styles.cardValue}>{profile.name}</Text>

          <Text style={styles.cardLabel}>Selected Avatar</Text>
          <Text style={styles.cardValue}>{profile.avatar}</Text>

          <Text style={styles.cardLabel}>Date of Birth</Text>
          <Text style={styles.cardValue}>
            {profile.birthMonth} {profile.birthYear}
          </Text>

          <Text style={styles.cardLabel}>Guardian Account</Text>
          <Text style={styles.cardValue}>{guardianEmail}</Text>
        </View>

        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() =>
            navigation.navigate('EditChildProfile', {
              guardianEmail,
            })
          }
          style={styles.secondaryButton}
        >
          <Text style={styles.secondaryButtonText}>Edit Child Profile</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}
