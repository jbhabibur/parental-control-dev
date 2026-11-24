import { ChildAppItem } from '../types/app.types';

export type RootStackParamList = {
  Splash: undefined;
  Onboarding: undefined;
  SignIn: undefined;
  SignUp: undefined;
  Login: undefined;
  Register: undefined;
  OtpVerification: {
    target: string;
    channel: 'email' | 'whatsapp';
    email?: string;
    phone?: string;
    availableChannels?: ('email' | 'whatsapp')[];
  };
  BindChildDevice: { isInitialSetup?: boolean } | undefined;
  Home: undefined;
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
