import { Platform } from 'react-native';
import DeviceInfo from 'react-native-device-info';
import { ChildAvatarKey } from '../../../types/navigation';
import { api, authStorage } from '../../../services/api';

export interface CompletePairingParams {
  pairingCode: string;
  consentTimestamp: string;
  profile?: {
    avatar: ChildAvatarKey;
    name: string;
    birthYear: number;
    birthMonth: string;
  };
}

export const devicePairingService = {
  // Verify pairing code and fetch parent Gmail/Phone before confirmation
  async verifyPairingCode(pairingCode: string) {
    const json = await api.post('/device-pairing/verify', { pairingCode });
    return json.data;
  },

  async completePairing(params: CompletePairingParams) {
    const deviceIdentifier = await DeviceInfo.getUniqueId();
    const systemVersion = DeviceInfo.getSystemVersion();
    const appVersion = DeviceInfo.getVersion();
    const modelName = await DeviceInfo.getDeviceName();

    const payload = {
      pairingCode: params.pairingCode,
      deviceIdentifier,
      deviceName: params.profile?.name || modelName || 'Child Device',
      platform: Platform.OS === 'ios' ? 'IOS' : 'ANDROID',
      osVersion: systemVersion || 'Unknown',
      appVersion: appVersion || '1.0.0',
      consentAccepted: true,
      consentTimestamp: params.consentTimestamp,
      ...(params.profile
        ? {
            childProfile: {
              name: params.profile.name,
              avatar: params.profile.avatar,
              birthYear: params.profile.birthYear,
              birthMonth: params.profile.birthMonth,
            },
          }
        : {}),
    };

    const json = await api.post('/device-pairing/complete', payload);
    const { accessToken, refreshToken, device } = json.data;

    await authStorage.setCredentials({
      accessToken,
      refreshToken,
      deviceId: device.id,
    });

    return json.data;
  },

  // Matches Backend: PUT /api/children/profile
  async updateChildProfile(profile: {
    avatar: ChildAvatarKey;
    name: string;
    birthYear: number;
    birthMonth: string;
  }) {
    const json = await api.put(
      '/children/profile',
      {
        name: profile.name,
        avatar: profile.avatar,
        birthYear: profile.birthYear,
        birthMonth: profile.birthMonth,
      },
      { requiresAuth: true },
    );
    return json.data;
  },

  async getBindingStatus() {
    const json = await api.get('/device-pairing/status', {
      requiresAuth: true,
    });
    return json.data;
  },

  async getStoredCredentials() {
    return authStorage.getCredentials();
  },
};
