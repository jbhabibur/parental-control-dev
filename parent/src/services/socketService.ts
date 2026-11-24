import { io, Socket } from 'socket.io-client';
import * as Keychain from 'react-native-keychain';

const SOCKET_URL = 'http://localhost:5000';

export const socket: Socket = io(SOCKET_URL, {
  transports: ['websocket', 'polling'],
  autoConnect: false,
});

export const connectParentSocket = async (): Promise<void> => {
  const credentials = await Keychain.getGenericPassword();
  const token = credentials ? credentials.password : '';

  socket.auth = { role: 'PARENT', token };
  if (!socket.connected) {
    socket.connect();
  }
};
