import * as Keychain from 'react-native-keychain';
import { ChildDeviceData } from '../navigation/AppNavigator';

const SESSION_SERVICE = 'child_device_session_v1';
const PENDING_BINDING_SERVICE = 'child_pending_binding_v1';
const PENDING_BINDING_MAX_AGE_MS = 30 * 60 * 1000;

export interface StoredChildSession {
  sessionToken: string;
  child: ChildDeviceData;
}

export interface PendingBindingData {
  bindingCode: string;
  parentEmail?: string;
  parentName?: string;
  savedAt: number;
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

export const savePendingBinding = async (data: {
  bindingCode: string;
  parentEmail?: string;
  parentName?: string;
}): Promise<void> => {
  try {
    await Keychain.setGenericPassword(
      'pending_binding',
      JSON.stringify({
        bindingCode: data.bindingCode,
        parentEmail: data.parentEmail || '',
        parentName: data.parentName || '',
        savedAt: Date.now(),
      }),
      { service: PENDING_BINDING_SERVICE },
    );
  } catch {}
};

export const getPendingBinding = async (): Promise<PendingBindingData | null> => {
  try {
    const credentials = await Keychain.getGenericPassword({
      service: PENDING_BINDING_SERVICE,
    });
    if (credentials && credentials.password) {
      const parsed = JSON.parse(credentials.password) as PendingBindingData;
      if (
        parsed?.bindingCode &&
        parsed?.savedAt &&
        Date.now() - parsed.savedAt < PENDING_BINDING_MAX_AGE_MS
      ) {
        return parsed;
      }
      await clearPendingBinding();
    }
  } catch {}
  return null;
};

export const clearPendingBinding = async (): Promise<void> => {
  try {
    await Keychain.resetGenericPassword({ service: PENDING_BINDING_SERVICE });
  } catch {}
};
