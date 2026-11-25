import * as Keychain from 'react-native-keychain';
import { ChildDeviceData } from '../navigation/AppNavigator';

const SESSION_SERVICE = 'child_device_session_v1';

export interface StoredChildSession {
  sessionToken: string;
  child: ChildDeviceData;
}

export const saveChildSession = async (
  sessionToken: string,
  child: ChildDeviceData,
): Promise<void> => {
  await Keychain.setGenericPassword(
    'child_session',
    JSON.stringify({ sessionToken, child }),
    { service: SESSION_SERVICE },
  );
};

export const getChildSession = async (): Promise<StoredChildSession | null> => {
  try {
    const credentials = await Keychain.getGenericPassword({
      service: SESSION_SERVICE,
    });
    if (credentials && credentials.password) {
      return JSON.parse(credentials.password) as StoredChildSession;
    }
  } catch {}
  return null;
};

export const clearChildSession = async (): Promise<void> => {
  try {
    await Keychain.resetGenericPassword({ service: SESSION_SERVICE });
  } catch {}
};
