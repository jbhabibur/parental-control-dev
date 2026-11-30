import { io, Socket } from 'socket.io-client';
import { SERVER_URL } from './api';
import { clearStoredSession, getStoredToken } from './auth';

const getJwtSessionId = (token: string | null): string | null => {
  if (!token) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload?.sid === 'string' ? payload.sid : null;
  } catch {
    return null;
  }
};

const handleRevokedWebSession = (sock: Socket) => {
  lastToken = null;
  clearStoredSession();
  if (sock.connected) {
    sock.disconnect();
  }
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/signin')) {
    window.location.href = '/signin?reason=session_revoked';
  }
};

let socketInstance: Socket | null = null;
let lastToken: string | null = null;

const createSocket = (url: string): Socket => {
  const sock = io(url, {
    transports: ['websocket', 'polling'],
    autoConnect: false,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  });

  sock.on('parent:session_revoked', (payload: { activeSessionId?: string }) => {
    const activeSid = payload?.activeSessionId;
    const mySid = getJwtSessionId(lastToken || getStoredToken());
    if (!activeSid || mySid !== activeSid) {
      handleRevokedWebSession(sock);
    }
  });

  sock.on('connect_error', err => {
    const msg = (err?.message || '').toLowerCase();
    if (
      msg.includes('session revoked') ||
      msg.includes('access token expired') ||
      msg.includes('invalid access token') ||
      msg.includes('parent account not found')
    ) {
      handleRevokedWebSession(sock);
    }
  });

  return sock;
};

export const getParentSocket = (): Socket => {
  if (!socketInstance) {
    socketInstance = createSocket(SERVER_URL);
  }
  return socketInstance;
};

export const connectParentSocket = () => {
  const token = getStoredToken();
  if (!token || !SERVER_URL) return;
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
