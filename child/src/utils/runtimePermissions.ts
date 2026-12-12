import {
  Alert,
  Linking,
  PermissionsAndroid,
  Platform,
} from 'react-native';
import * as Keychain from 'react-native-keychain';

const REQUESTED_PERMISSIONS_SERVICE = 'child_permission_prompt_history_v1';

export type AndroidPermission =
  (typeof PermissionsAndroid.PERMISSIONS)[keyof typeof PermissionsAndroid.PERMISSIONS];

export interface PermissionPromptCopy {
  settingsTitle: string;
  settingsMessage: string;
  rationaleTitle: string;
  rationaleMessage: string;
  cancel: string;
  continue: string;
  openSettings: string;
}

type PermissionHistory = Record<string, 'denied' | 'never_ask_again'>;

const getRequestedPermissionHistory = async (): Promise<PermissionHistory> => {
  try {
    const credentials = await Keychain.getGenericPassword({
      service: REQUESTED_PERMISSIONS_SERVICE,
    });
    if (!credentials || !credentials.password) return {};
    const parsed: unknown = JSON.parse(credentials.password);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const history: PermissionHistory = {};
    for (const [permission, status] of Object.entries(parsed)) {
      if (status === 'denied' || status === 'never_ask_again') {
        history[permission] = status;
      }
    }
    return history;
  } catch (error) {
    console.warn('[Child Permissions] Could not read request history:', error);
    return {};
  }
};

const saveRequestedPermissionHistory = async (
  history: PermissionHistory,
): Promise<void> => {
  try {
    await Keychain.setGenericPassword(
      'requested_permissions',
      JSON.stringify(history),
      { service: REQUESTED_PERMISSIONS_SERVICE },
    );
  } catch (error) {
    console.warn('[Child Permissions] Could not save request history:', error);
  }
};

export const requestAndroidPermissions = async (
  permissions: AndroidPermission[],
  copy: PermissionPromptCopy,
): Promise<boolean> => {
  if (Platform.OS !== 'android') return false;

  const missingPermissions = await Promise.all(
    permissions.map(async permission =>
      (await PermissionsAndroid.check(permission)) ? null : permission,
    ),
  ).then(missing => missing.filter((permission): permission is AndroidPermission =>
    permission !== null,
  ));
  if (missingPermissions.length === 0) return true;

  const requestedBefore = await getRequestedPermissionHistory();
  const blocked = missingPermissions.some(
    permission => requestedBefore[permission] === 'never_ask_again',
  );

  if (blocked) {
    Alert.alert(copy.settingsTitle, copy.settingsMessage, [
      { text: copy.cancel, style: 'cancel' },
      {
        text: copy.openSettings,
        onPress: () => {
          Linking.openSettings().catch(error =>
            console.warn('[Child Permissions] Could not open Settings:', error),
          );
        },
      },
    ]);
    return false;
  }

  const showRationale =
    missingPermissions.some(permission => requestedBefore[permission] === 'denied');
  if (showRationale) {
    const shouldContinue = await new Promise<boolean>(resolve => {
      Alert.alert(
        copy.rationaleTitle,
        copy.rationaleMessage,
        [
          {
            text: copy.cancel,
            style: 'cancel',
            onPress: () => resolve(false),
          },
          {
            text: copy.continue,
            onPress: () => resolve(true),
          },
        ],
        { cancelable: false },
      );
    });
    if (!shouldContinue) return false;
  }

  const nextHistory = { ...requestedBefore };
  const results = await PermissionsAndroid.requestMultiple(missingPermissions);
  for (const permission of missingPermissions) {
    const status = results[permission];
    if (status === PermissionsAndroid.RESULTS.DENIED) {
      nextHistory[permission] = 'denied';
    } else if (status === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
      nextHistory[permission] = 'never_ask_again';
    } else {
      delete nextHistory[permission];
    }
  }
  await saveRequestedPermissionHistory(nextHistory);
  return missingPermissions.every(
    permission => results[permission] === PermissionsAndroid.RESULTS.GRANTED,
  );
};
