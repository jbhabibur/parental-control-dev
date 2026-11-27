import { io, Socket } from 'socket.io-client';
import apiClient from '../api/client';
import { SERVER_URL } from '../config/server';

const resolveSocketUrl = (): string => {
  const apiBase = apiClient?.defaults?.baseURL;
  if (typeof apiBase === 'string' && apiBase.trim().length > 0) {
    return apiBase.replace(/\/api\/?$/, '');
  }
  return SERVER_URL;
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
  console.warn('[SOCKET] SafeBrowser connection error:', err.message);
});

let currentHardwareId: string | null = null;

export const connectSafeBrowserSocket = (hardwareId: string): void => {
  if (!hardwareId) return;
  if (socket.connected && currentHardwareId === hardwareId) {
    return;
  }
  currentHardwareId = hardwareId;
  socket.auth = {
    role: 'CHILD',
    hardwareId,
  };
  if (socket.connected) {
    socket.disconnect();
  }
  socket.connect();
};
