import Config from 'react-native-config';
import { io, Socket } from 'socket.io-client';

const SOCKET_URL = Config.SOCKET_URL || 'http://10.121.173.136:5000';

class SocketManager {
  private socket: Socket | null = null;

  connect(accessToken: string): Socket {
    if (this.socket) {
      this.socket.disconnect();
    }

    this.socket = io(SOCKET_URL, {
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

export const socketManager = new SocketManager();
