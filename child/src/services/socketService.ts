import { io, Socket } from 'socket.io-client';
import * as Keychain from 'react-native-keychain';
import { SERVER_URL } from '@env';
import apiClient from '../api/client';

// Derive socket URL from Axios base URL first, falling back to root .env SERVER_URL.
const resolveSocketUrl = (): string => {
  const apiBase = apiClient?.defaults?.baseURL;
  if (typeof apiBase === 'string' && apiBase.trim().length > 0) {
    return apiBase.replace(/\/api\/?$/, '');
  }
  return SERVER_URL;
};

const SOCKET_URL = resolveSocketUrl();

export const socket: Socket = io(SOCKET_URL, {
  transports: ['polling', 'websocket'],
  autoConnect: false,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
});

socket.on('connect_error', err => {
  console.warn('[CHILD SOCKET] Connection error:', err.message);
});

let currentAuthHardwareId: string | null = null;
let currentSessionToken: string | null = null;

// Connect the child socket once per hardware ID and authenticate the session.
export const connectChildSocket = async (hardwareId: string): Promise<void> => {
  if (!hardwareId) return;

  let sessionToken = '';
  try {
    const credentials = await Keychain.getGenericPassword({
      service: 'child_device_session_v1',
    });
    if (credentials && credentials.password) {
      const session = JSON.parse(credentials.password);
      sessionToken = String(session?.sessionToken || '');
    }
  } catch (error) {
    console.warn('[CHILD SOCKET] Could not read the stored session token:', error);
    return;
  }

  if (!sessionToken) return;
  if (
    socket.connected &&
    currentAuthHardwareId === hardwareId &&
    currentSessionToken === sessionToken
  ) {
    return;
  }

  if (
    socket.connected &&
    (currentAuthHardwareId !== hardwareId ||
      currentSessionToken !== sessionToken)
  ) {
    socket.disconnect();
  }

  currentAuthHardwareId = hardwareId;
  currentSessionToken = sessionToken;
  socket.auth = { role: 'CHILD', hardwareId, sessionToken };

  if (!socket.connected) {
    socket.connect();
  }
};

export const disconnectChildSocket = (): void => {
  currentAuthHardwareId = null;
  currentSessionToken = null;
  if (socket.connected) {
    socket.disconnect();
  }
};