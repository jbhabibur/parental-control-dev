import { io, Socket } from 'socket.io-client';
import { SOCKET_BASE_URL } from './api';

export interface PairedDeviceEventPayload {
  success: boolean;
  message: string;
  child: {
    id: string;
    name: string;
    avatar?: string | null;
    birthYear?: number | null;
    birthMonth?: string | null;
  };
  device: {
    id: string;
    deviceName: string;
    platform: 'ANDROID' | 'IOS';
    status: string;
    lastSeenAt?: string;
    consentAccepted?: boolean;
    consentTimestamp?: string;
  };
  guardianEmail?: string | null;
  guardianPhone?: string | null;
  pairedAt: string;
}

export interface DeviceStatusEventPayload {
  deviceId: string;
  childId: string;
  status: 'ACTIVE' | 'OFFLINE' | 'LOCKED' | 'PAUSED';
  lastSeenAt: string;
}

class SocketService {
  private socket: Socket | null = null;

  connect(accessToken: string): Socket {
    if (this.socket?.connected) {
      return this.socket;
    }

    if (this.socket) {
      this.socket.disconnect();
    }

    this.socket = io(SOCKET_BASE_URL, {
      auth: { token: accessToken },
      transports: ['polling', 'websocket'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 2000,
    });

    this.socket.on('connect', () => {
      console.log('[SOCKET] Connected:', this.socket?.id);
    });

    this.socket.on('connect_error', err => {
      console.warn('[SOCKET] Connection error:', err.message);
    });

    return this.socket;
  }

  getSocket(): Socket | null {
    return this.socket;
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }
}

export const socketService = new SocketService();
