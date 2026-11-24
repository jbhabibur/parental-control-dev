import { io, Socket } from 'socket.io-client';

const SOCKET_URL = 'http://localhost:5000';

export const socket: Socket = io(SOCKET_URL, {
  transports: ['websocket', 'polling'],
  autoConnect: false,
});

export const connectChildSocket = (hardwareId: string): void => {
  socket.auth = { role: 'CHILD', hardwareId };
  if (!socket.connected) {
    socket.connect();
  }
};
