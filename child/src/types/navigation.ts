export type ChildAvatarKey =
  | 'grapes'
  | 'apple'
  | 'pineapple'
  | 'pear'
  | 'orange'
  | 'carrot'
  | 'eggplant'
  | 'custom_photo';

export interface ChildProfileData {
  avatar: ChildAvatarKey;
  name: string;
  birthYear: number;
  birthMonth: string;
}

export interface BoundParentInfo {
  id: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  bindingMessage?: string;
}

export type RootStackParamList = {
  Splash: undefined;
  GuardianConsent: undefined;
  JoinFamilyGroup: undefined;
  EditChildProfile:
    | {
        guardianEmail?: string;
        bindingCode?: string;
        consentTimestamp?: string;
        pairedData?: any;
        alreadyPaired?: boolean;
      }
    | undefined;
  Permissions:
    | {
        parentContact?: string;
        bindingMessage?: string;
        profile?: ChildProfileData;
      }
    | undefined;
  Home:
    | {
        guardianEmail?: string;
        profile?: ChildProfileData;
      }
    | undefined;
};
