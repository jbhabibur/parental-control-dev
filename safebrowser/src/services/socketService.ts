import { io, Socket } from 'socket.io-client';
import apiClient from '../api/client';
import { SERVER_URL } from '@env';

const resolveSocketUrl = (): string => {
  const apiBase = apiClient?.defaults?.baseURL;
  if (typeof apiBase === 'string' && apiBase.trim().length > 0) {
    return apiBase.trim().replace(/\/api\/?$/, '');
  }
  return String(SERVER_URL || '').trim().replace(/\/api\/?$/, '');
};

const createSocketInstance = (url: string): Socket => {
  const instance = io(url, {
    transports: ['polling', 'websocket'],
    autoConnect: false,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  });

  instance.on('connect', () => {
    console.log('[SOCKET][SafeBrowser] Connected successfully:', {
      socketId: instance.id,
      url,
      transport: instance.io.engine?.transport?.name,
    });
  });

  instance.on('disconnect', reason => {
    console.log('[SOCKET][SafeBrowser] Disconnected:', reason);
  });

  instance.on('connect_error', err => {
    console.warn('[SOCKET][SafeBrowser] Connection error:', {
      message: err.message,
      url,
    });
  });

  instance.onAny((eventName, ...args) => {
    console.log('[SOCKET][SafeBrowser] Event received:', eventName, args);
  });

  return instance;
};

let activeUrl = resolveSocketUrl();
let currentHardwareId: string | null = null;
let currentSafeBrowserToken: string | null = null;

export let socket: Socket = createSocketInstance(activeUrl);

export const connectSafeBrowserSocket = (
  hardwareId: string,
  safeBrowserToken: string,
): void => {
  const cleanId = String(hardwareId || '').trim();
  const cleanToken = String(safeBrowserToken || '').trim();
  if (!cleanId || !cleanToken) return;

  const latestUrl = resolveSocketUrl();

  if (latestUrl && latestUrl !== activeUrl) {
    activeUrl = latestUrl;
    socket.removeAllListeners();
    socket.disconnect();
    socket = createSocketInstance(latestUrl);
    currentHardwareId = null;
    currentSafeBrowserToken = null;
  }

  socket.auth = {
    role: 'SAFE_BROWSER',
    hardwareId: cleanId,
    safeBrowserToken: cleanToken,
  };

  if (
    socket.connected &&
    currentHardwareId === cleanId &&
    currentSafeBrowserToken === cleanToken
  ) {
    return;
  }

  currentHardwareId = cleanId;
  currentSafeBrowserToken = cleanToken;

  if (socket.connected) {
    socket.disconnect();
  }

  console.log('[SOCKET][SafeBrowser] Connecting to:', activeUrl, {
    hardwareId: cleanId,
  });
  socket.connect();
};