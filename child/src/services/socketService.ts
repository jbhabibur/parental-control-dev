import { io, Socket } from 'socket.io-client';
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

// Connect the child socket once per hardware ID and authenticate the session.
export const connectChildSocket = (hardwareId: string): void => {
  if (!hardwareId) return;

  if (socket.connected && currentAuthHardwareId === hardwareId) {
    return;
  }

  if (socket.connected && currentAuthHardwareId !== hardwareId) {
    socket.disconnect();
  }

  currentAuthHardwareId = hardwareId;
  socket.auth = { role: 'CHILD', hardwareId };

  if (!socket.connected) {
    socket.connect();
  }
};

export const disconnectChildSocket = (): void => {
  currentAuthHardwareId = null;
  if (socket.connected) {
    socket.disconnect();
  }
};