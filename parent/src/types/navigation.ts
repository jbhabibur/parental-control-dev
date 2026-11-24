import type { ChildAppItem } from './app.types';

export type RootStackParamList = {
  Splash: undefined;
  Onboarding: undefined;

  Login: undefined;
  Register: undefined;

  OtpVerification: {
    target: string;
    channel: 'email' | 'whatsapp';
    email?: string;
    phone?: string;
    availableChannels?: {
      email: boolean;
      whatsapp: boolean;
    };
  };

  Home: undefined;
  BindChildDevice: { isInitialSetup: boolean };
  AppManagement: undefined;

  AppUsageDetail: { app: ChildAppItem };
  MissingPermissions: undefined;
  AppLimits: { app?: ChildAppItem } | undefined;

  ChooseApps: {
    selectedIds?: string[];
    selectionMode?: 'single' | 'multiple';
    onConfirm?: (ids: string[]) => void;
  };
};
