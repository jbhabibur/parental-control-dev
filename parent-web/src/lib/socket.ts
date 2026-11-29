import { io, Socket } from 'socket.io-client';
import {
  getActiveServerUrl,
  onServerUrlChange,
  SERVER_URLS,
  setActiveServerUrl,
} from './api';
import { getStoredToken } from './auth';

let socketInstance: Socket | null = null;
let socketUrl: string | null = null;
let lastToken: string | null = null;
const triedSocketUrls = new Set<string>();

const createSocket = (url: string): Socket => {
  const sock = io(url, {
    transports: ['websocket', 'polling'],
    autoConnect: false,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  });

  sock.on('connect', () => {
    triedSocketUrls.clear();
  });

  sock.on('connect_error', () => {
    triedSocketUrls.add(url);
    const nextUrl = SERVER_URLS.find(candidate => !triedSocketUrls.has(candidate));
    if (nextUrl) {
      setActiveServerUrl(nextUrl);
    }
  });

  return sock;
};

onServerUrlChange(newUrl => {
  if (!socketInstance || socketUrl === newUrl) return;
  const wasActive = Boolean(lastToken);
  const token = lastToken || getStoredToken();
  socketInstance.disconnect();
  socketInstance = createSocket(newUrl);
  socketUrl = newUrl;
  if (wasActive && token) {
    socketInstance.auth = { role: 'PARENT', token };
    socketInstance.connect();
  }
});

export const getParentSocket = (): Socket => {
  const targetUrl = getActiveServerUrl();
  if (!socketInstance || socketUrl !== targetUrl) {
    if (socketInstance) {
      socketInstance.disconnect();
    }
    socketInstance = createSocket(targetUrl);
    socketUrl = targetUrl;
  }
  return socketInstance;
};

export const connectParentSocket = () => {
  const token = getStoredToken();
  if (!token) return;
  const sock = getParentSocket();
  if (sock.connected && lastToken === token) return;
  lastToken = token;
  sock.auth = { role: 'PARENT', token };
  if (sock.connected) {
    sock.disconnect();
  }
  sock.connect();
};

export const disconnectParentSocket = () => {
  lastToken = null;
  if (socketInstance?.connected) {
    socketInstance.disconnect();
  }
};
