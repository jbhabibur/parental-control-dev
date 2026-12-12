import * as Keychain from 'react-native-keychain';

const SESSION_SERVICE = 'safebrowser_child_session_v1';

export interface SafeBrowserSession {
  safeBrowserToken: string;
  childId: string;
  hardwareId: string;
}

export const saveSafeBrowserSession = async (
  session: SafeBrowserSession,
): Promise<void> => {
  await Keychain.setGenericPassword(
    'safebrowser_session',
    JSON.stringify(session),
    { service: SESSION_SERVICE },
  );
};

export const getSafeBrowserSession =
  async (): Promise<SafeBrowserSession | null> => {
    try {
      const credentials = await Keychain.getGenericPassword({
        service: SESSION_SERVICE,
      });
      if (!credentials || !credentials.password) return null;

      const session = JSON.parse(credentials.password) as SafeBrowserSession;
      if (
        !session.safeBrowserToken ||
        !session.childId ||
        !session.hardwareId
      ) {
        return null;
      }
      return session;
    } catch (error) {
      console.warn('[SafeBrowser] Could not read the stored session:', error);
      return null;
    }
  };

export const clearSafeBrowserSession = async (): Promise<void> => {
  try {
    await Keychain.resetGenericPassword({ service: SESSION_SERVICE });
  } catch (error) {
    console.warn('[SafeBrowser] Could not clear the stored session:', error);
  }
};
