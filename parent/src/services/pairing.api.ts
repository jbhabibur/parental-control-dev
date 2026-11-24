import { api } from './api';

export interface PairingCodeData {
  pairingCode: string;
  qrPayload: string;
  expiresAt: string;
}

export interface PairingCodeResponse {
  success: boolean;
  message: string;
  data: PairingCodeData;
}

export interface BoundChildDevice {
  id: string;
  name: string;
  avatar?: string | null;
  birthYear?: number | null;
  birthMonth?: string | null;
  device: {
    id: string;
    deviceName: string;
    platform: 'ANDROID' | 'IOS';
    status: string;
    lastSeenAt?: string;
    consentAccepted?: boolean;
    consentTimestamp?: string;
    createdAt?: string;
  };
}

export const pairingApi = {
  generateCode: () =>
    api.post<PairingCodeResponse>(
      '/device-pairing/generate',
      {},
      { requiresAuth: true },
    ),

  recreateCode: () =>
    api.post<PairingCodeResponse>(
      '/device-pairing/recreate',
      {},
      { requiresAuth: true },
    ),

  getBoundDevices: () =>
    api.get<{ success: boolean; data: BoundChildDevice[] }>(
      '/device-pairing/parent/devices',
      { requiresAuth: true },
    ),
};
