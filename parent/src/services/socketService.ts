import { io, Socket } from 'socket.io-client';
import * as Keychain from 'react-native-keychain';
import apiClient from '../api/client';
import { SERVER_URL } from '../config/server';
import {
  getTokenSessionId,
  isSocketAuthError,
  triggerSessionExpired,
} from './authSession';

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
  console.warn('[SOCKET] Parent connection error:', err.message);
  // Token expired / invalid -> global logout flow (loading + redirect to SignIn)
  if (isSocketAuthError(err?.message)) {
    triggerSessionExpired('SOCKET_AUTH');
  }
});

let currentParentToken: string | null = null;

socket.on('parent:session_revoked', (payload: { activeSessionId?: string }) => {
  const activeSid = payload?.activeSessionId;
  const mySid = getTokenSessionId(currentParentToken);
  if (!activeSid || mySid !== activeSid) {
    currentParentToken = null;
    if (socket.connected) {
      socket.disconnect();
    }
    triggerSessionExpired('SOCKET_AUTH');
  }
});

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
