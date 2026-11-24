import React from 'react';
import {
  SafeAreaView,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import { MOCK_MISSING_PERMISSIONS } from '../data/mockPermissions';

export const MissingPermissionsScreen = ({ navigation }: any) => {
  const missingPermissions = MOCK_MISSING_PERMISSIONS.filter(
    permission => !permission.isGranted,
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Icon name="arrow-back" size={24} color="#111827" />
        </TouchableOpacity>

        <Text style={styles.headerTitle}>Missing Permissions</Text>

        <View style={{ width: 24 }} />
      </View>

      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.description}>
          The following permissions need attention on the child's device.
        </Text>

        {missingPermissions.map(permission => (
          <View key={permission.id} style={styles.permissionCard}>
            <View style={styles.iconContainer}>
              <Icon
                name={permission.iconName as any}
                size={24}
                color="#D97706"
              />
            </View>

            <View style={styles.permissionInfo}>
              <Text style={styles.permissionTitle}>
                {permission.title}
              </Text>

              <Text style={styles.permissionDescription}>
                {permission.description}
              </Text>
            </View>

            <Icon
              name="alert-circle-outline"
              size={22}
              color="#D97706"
            />
          </View>
        ))}

        {missingPermissions.length === 0 && (
          <Text style={styles.completedText}>
            All permissions have been granted.
          </Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

export default MissingPermissionsScreen;

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F5F6F8',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 16,
    backgroundColor: '#FFFFFF',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
  },
  container: {
    padding: 16,
  },
  description: {
    fontSize: 14,
    color: '#6B7280',
    marginBottom: 18,
    lineHeight: 21,
  },
  permissionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
  },
  iconContainer: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  permissionInfo: {
    flex: 1,
    marginRight: 10,
  },
  permissionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#111827',
    marginBottom: 5,
  },
  permissionDescription: {
    fontSize: 12,
    color: '#6B7280',
    lineHeight: 18,
  },
  completedText: {
    textAlign: 'center',
    color: '#15803D',
    fontSize: 15,
    marginTop: 30,
  },
});
