import React, { createContext, useContext, useEffect, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import {
  QueryClient,
  QueryClientProvider,
  focusManager,
} from '@tanstack/react-query';
import { authStorage, type AuthSession } from '../services/api';
import { type UserProfile } from '../services/auth.api';
import {
  socketService,
  type PairedDeviceEventPayload,
} from '../services/socket';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 2,
      staleTime: 1000 * 60 * 5,
      gcTime: 1000 * 60 * 30,
    },
    mutations: {
      retry: 0,
    },
  },
});

function onAppStateChange(status: AppStateStatus) {
  focusManager.setFocused(status === 'active');
}

interface AuthContextValue {
  user: UserProfile | null;
  isLoadingSession: boolean;
  isAuthenticated: boolean;
  latestBoundDevice: PairedDeviceEventPayload | null;
  clearLatestBoundDevice: () => void;
  setSession: (session: AuthSession) => Promise<void>;
  clearSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

type AppProviderProps = {
  children: React.ReactNode;
};

export function AppProvider({ children }: AppProviderProps) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoadingSession, setIsLoadingSession] = useState(true);
  const [latestBoundDevice, setLatestBoundDevice] =
    useState<PairedDeviceEventPayload | null>(null);

  const attachSocketListeners = (accessToken: string) => {
    const socket = socketService.connect(accessToken);

    socket.off('device:paired');
    socket.on('device:paired', (payload: PairedDeviceEventPayload) => {
      setLatestBoundDevice(payload);
      queryClient.invalidateQueries({ queryKey: ['bound-devices'] });
    });

    socket.off('family:sync');
    socket.on('family:sync', () => {
      queryClient.invalidateQueries({ queryKey: ['bound-devices'] });
    });

    socket.off('device:status');
    socket.on('device:status', () => {
      queryClient.invalidateQueries({ queryKey: ['bound-devices'] });
    });
  };

  useEffect(() => {
    const subscription = AppState.addEventListener('change', onAppStateChange);
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    let isMounted = true;

    const bootstrapSession = async () => {
      try {
        const [token, savedUser] = await Promise.all([
          authStorage.getAccessToken(),
          authStorage.getUser<UserProfile>(),
        ]);

        if (isMounted && token && savedUser) {
          setUser(savedUser);
          attachSocketListeners(token);
        }
      } finally {
        if (isMounted) {
          setIsLoadingSession(false);
        }
      }
    };

    bootstrapSession();

    return () => {
      isMounted = false;
      socketService.disconnect();
    };
  }, []);

  const setSession = async (session: AuthSession) => {
    await authStorage.saveSession(session);
    setUser(session.user);
    attachSocketListeners(session.accessToken);
  };

  const clearSession = async () => {
    socketService.disconnect();
    await authStorage.clearSession();
    setUser(null);
    setLatestBoundDevice(null);
    queryClient.clear();
  };

  return (
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{
          user,
          isLoadingSession,
          isAuthenticated: Boolean(user),
          latestBoundDevice,
          clearLatestBoundDevice: () => setLatestBoundDevice(null),
          setSession,
          clearSession,
        }}
      >
        {children}
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AppProvider');
  }
  return context;
}
