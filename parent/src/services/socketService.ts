import { io, Socket } from 'socket.io-client';
import * as Keychain from 'react-native-keychain';
import apiClient from '../api/client';

// Derive socket URL from apiClient baseURL when available, falling back to localhost:5000
const resolveSocketUrl = (): string => {
  const apiBase = apiClient?.defaults?.baseURL;
  if (typeof apiBase === 'string' && apiBase.trim().length > 0) {
    return apiBase.replace(/\/api\/?$/, '');
  }
  return 'http://localhost:5000';
};

const SOCKET_URL = resolveSocketUrl();

export const socket: Socket = io(SOCKET_URL, {
  transports: ['websocket', 'polling'],
  autoConnect: false,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
});

socket.on('connect_error', err => {
  console.warn('[SOCKET] Parent connection error:', err.message);
});

let currentParentToken: string | null = null;

export const connectParentSocket = async (): Promise<void> => {
  const credentials = await Keychain.getGenericPassword();
  const token = credentials ? credentials.password : '';
  if (!token) return;

  if (socket.connected && currentParentToken === token) {
    return;
  }

  currentParentToken = token;
  socket.auth = {
    role: 'PARENT',
    token,
  };

  if (socket.connected) {
    socket.disconnect();
  }

  socket.connect();
};

export const disconnectParentSocket = (): void => {
  currentParentToken = null;
  if (socket.connected) {
    socket.disconnect();
  }
};
