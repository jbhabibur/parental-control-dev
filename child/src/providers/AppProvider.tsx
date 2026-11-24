import React, { createContext, useContext, useEffect, useState } from 'react';
import { BoundParentInfo, ChildProfileData } from '../types/navigation';
import { authStorage } from '../services/api';
import { socketManager } from '../services/socket';

interface AppContextValue {
  guardianEmail: string;
  setGuardianEmail: (email: string) => void;
  boundParent: BoundParentInfo | null;
  setBoundParent: (parent: BoundParentInfo | null) => void;
  bindingCode: string;
  setBindingCode: (code: string) => void;
  consentTimestamp: string | null;
  setConsentTimestamp: (timestamp: string | null) => void;
  childProfile: ChildProfileData | null;
  setChildProfile: (profile: ChildProfileData) => void;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [guardianEmail, setGuardianEmail] = useState('');
  const [boundParent, setBoundParent] = useState<BoundParentInfo | null>(null);
  const [bindingCode, setBindingCode] = useState('');
  const [consentTimestamp, setConsentTimestamp] = useState<string | null>(null);
  const [childProfile, setChildProfile] = useState<ChildProfileData | null>(
    null,
  );

  // Reconnect socket automatically if child device is already paired
  useEffect(() => {
    const initSocket = async () => {
      const creds = await authStorage.getCredentials();
      if (creds?.accessToken) {
        const socket = socketManager.connect(creds.accessToken);

        socket.on('parent:bound', payload => {
          if (payload?.parent) {
            const contact = payload.parent.email || payload.parent.phone || '';
            setGuardianEmail(contact);
            setBoundParent({
              ...payload.parent,
              bindingMessage: payload.message,
            });
          }
        });
      }
    };

    initSocket();

    return () => {
      socketManager.disconnect();
    };
  }, []);

  return (
    <AppContext.Provider
      value={{
        guardianEmail,
        setGuardianEmail,
        boundParent,
        setBoundParent,
        bindingCode,
        setBindingCode,
        consentTimestamp,
        setConsentTimestamp,
        childProfile,
        setChildProfile,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useAppContext = (): AppContextValue => {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useAppContext must be used inside AppProvider');
  }
  return ctx;
};
