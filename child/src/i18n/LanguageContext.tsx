import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
} from 'react';
import * as Keychain from 'react-native-keychain';

export type AppLanguage = 'en' | 'bn';

const TRANSLATIONS: Record<AppLanguage, Record<string, string>> = {
  en: {
    stepPrefix: 'Step',
    ofWord: 'of',
    requiredBadge: 'Required',
    optionalBadge: 'Optional',
    statusGranted: 'Enabled',
    statusPending: 'Not Enabled',
    openSettingsButton: 'Open Settings',
    nextButton: 'Next',
    skipForNowButton: 'Skip for now',
    completeSetupButton: 'Complete Setup',
    permissionSettingsTitle: 'Permission blocked',
    permissionSettingsMessage:
      'Android will not show this permission prompt again. You can enable it in app Settings.',
    permissionRationaleTitle: 'Permission needed for this feature',
    permissionRationaleMessage:
      'Allow this access only if you want to use the related family safety feature.',
    cancelButton: 'Cancel',
    continueButton: 'Continue',

    overlayBadge: 'Required',
    overlayTitle: 'Display Over Other Apps',
    overlaySubtitle:
      'Shows the block screen when restricted apps or limits are active.',
    overlayContent:
      'Open Settings, find Parental Control Child, and turn ON "Allow display over other apps".',

    accessibilityBadge: 'Required',
    accessibilityTitle: 'Accessibility Service',
    accessibilitySubtitle:
      'Detects active apps in real time to enforce parent rules.',
    accessibilityContent:
      'Open Settings, go to Downloaded Apps or Installed Services, and turn ON Parental Control Child.',

    usageStatsBadge: 'Optional',
    usageStatsTitle: 'App Usage Access',
    usageStatsSubtitle: 'Tracks daily screen time and per-app usage.',
    usageStatsContent:
      'Open Settings, select this app under Usage Access, and allow usage access.',

    batteryBadge: 'Optional',
    batteryTitle: 'Unrestricted Battery',
    batterySubtitle: 'Keeps background sync active without interruption.',
    batteryContent:
      'Open Settings and choose Allow for unrestricted battery usage.',

    notificationsBadge: 'Optional',
    notificationsTitle: 'Notifications',
    notificationsSubtitle: 'Shows protection status and parent alerts.',
    notificationsContent:
      'Open Settings or allow notifications in the system prompt.',

    cameraBadge: 'Optional',
    cameraTitle: 'Camera',
    cameraSubtitle: 'Supports remote camera safety checks.',
    cameraContent:
      'Open Settings or allow camera access in the system prompt.',

    locationBadge: 'Optional',
    locationTitle: 'Location',
    locationSubtitle: 'Shares live location and safety alerts with parent.',
    locationContent:
      'Open Settings or allow location access in the system prompt.',

    callLogBadge: 'Optional',
    callLogTitle: 'Call Logs',
    callLogSubtitle: 'Syncs call logs to parent in real time.',
    callLogContent:
      'Open Settings or allow call logs and contacts in the system prompt.',

    smsBadge: 'Optional',
    smsTitle: 'SMS Messages',
    smsSubtitle: 'Syncs SMS messages to parent in real time.',
    smsContent: 'Open Settings or allow SMS access in the system prompt.',

    adminBadge: 'Optional',
    adminTitle: 'Device Administrator',
    adminSubtitle: 'Prevents unauthorized removal and supports remote lock.',
    adminContent:
      'Open Settings and activate this device administrator app.',

    requiredPermMissingTitle: 'Permission Required',
    requiredPermMissingPrefix: 'Please enable',
    requiredPermMissingSuffix: 'before continuing.',
    goToStepButton: 'Go to Step',
    bindingErrorTitle: 'Binding Error',
    bindingErrorFallbackMsg:
      'Could not complete final binding. Please try again.',
    completingBindingTitle: 'Completing Binding...',
    completingBindingSubtitle:
      'Linking this device with your parent account.',
    parentDefaultLabel: 'Parent',
    addedSuffix: 'added',
    linkedWithPrefix: 'Linked with parent:',
    continueToHomeButton: 'Continue to Home',
  },
  bn: {
    stepPrefix: 'ধাপ',
    ofWord: 'এর',
    requiredBadge: 'আবশ্যক',
    optionalBadge: 'ঐচ্ছিক',
    statusGranted: 'চালু আছে',
    statusPending: 'চালু নেই',
    openSettingsButton: 'Open Settings',
    nextButton: 'Next',
    skipForNowButton: 'এখন বাদ দিন',
    completeSetupButton: 'Complete Setup',
    permissionSettingsTitle: 'অনুমতি বন্ধ আছে',
    permissionSettingsMessage:
      'Android আর এই অনুমতির prompt দেখাবে না। App Settings থেকে চালু করতে পারবেন।',
    permissionRationaleTitle: 'এই ফিচারের জন্য অনুমতি দরকার',
    permissionRationaleMessage:
      'সংশ্লিষ্ট family safety feature ব্যবহার করতে চাইলে তবেই এই access দিন।',
    cancelButton: 'বাতিল',
    continueButton: 'চালিয়ে যান',

    overlayBadge: 'আবশ্যক',
    overlayTitle: 'Display Over Other Apps',
    overlaySubtitle:
      'সীমাবদ্ধ অ্যাপ বা সময়সীমা চালু হলে ব্লক স্ক্রিন দেখায়।',
    overlayContent:
      'Open Settings চাপুন, Parental Control Child খুঁজুন এবং "Allow display over other apps" চালু করুন।',

    accessibilityBadge: 'আবশ্যক',
    accessibilityTitle: 'Accessibility Service',
    accessibilitySubtitle:
      'রিয়েল টাইমে সক্রিয় অ্যাপ শনাক্ত করে প্যারেন্টের নিয়ম মানায়।',
    accessibilityContent:
      'Open Settings চাপুন, Downloaded Apps বা Installed Services-এ গিয়ে Parental Control Child চালু করুন।',

    usageStatsBadge: 'ঐচ্ছিক',
    usageStatsTitle: 'App Usage Access',
    usageStatsSubtitle: 'দৈনিক স্ক্রিন টাইম ও অ্যাপ ব্যবহারের হিসাব রাখে।',
    usageStatsContent:
      'Open Settings চাপুন, Usage Access থেকে এই অ্যাপ বেছে নিয়ে অনুমতি দিন।',

    batteryBadge: 'ঐচ্ছিক',
    batteryTitle: 'Unrestricted Battery',
    batterySubtitle: 'ব্যাকগ্রাউন্ড সিঙ্ক সচল রাখতে সহায়তা করে।',
    batteryContent:
      'Open Settings চাপুন এবং unrestricted battery-এর জন্য Allow নির্বাচন করুন।',

    notificationsBadge: 'ঐচ্ছিক',
    notificationsTitle: 'Notifications',
    notificationsSubtitle: 'সুরক্ষা স্ট্যাটাস ও প্যারেন্ট অ্যালার্ট দেখায়।',
    notificationsContent:
      'Open Settings চাপুন অথবা সিস্টেম প্রম্পটে নোটিফিকেশন অনুমতি দিন।',

    cameraBadge: 'ঐচ্ছিক',
    cameraTitle: 'Camera',
    cameraSubtitle: 'রিমোট ক্যামেরা সেফটি চেকিংয়ে সহায়তা করে।',
    cameraContent:
      'Open Settings চাপুন অথবা সিস্টেম প্রম্পটে ক্যামেরা অনুমতি দিন।',

    locationBadge: 'ঐচ্ছিক',
    locationTitle: 'Location',
    locationSubtitle: 'লাইভ লোকেশন ও সেফটি অ্যালার্ট প্যারেন্টে পাঠায়।',
    locationContent:
      'Open Settings চাপুন অথবা সিস্টেম প্রম্পটে লোকেশন অনুমতি দিন।',

    callLogBadge: 'ঐচ্ছিক',
    callLogTitle: 'Call Logs',
    callLogSubtitle: 'কল লগ রিয়েল টাইমে প্যারেন্টে সিঙ্ক করে।',
    callLogContent:
      'Open Settings চাপুন অথবা সিস্টেম প্রম্পটে Call Logs ও Contacts অনুমতি দিন।',

    smsBadge: 'ঐচ্ছিক',
    smsTitle: 'SMS Messages',
    smsSubtitle: 'SMS মেসেজ রিয়েল টাইমে প্যারেন্টে সিঙ্ক করে।',
    smsContent:
      'Open Settings চাপুন অথবা সিস্টেম প্রম্পটে SMS অনুমতি দিন।',

    adminBadge: 'ঐচ্ছিক',
    adminTitle: 'Device Administrator',
    adminSubtitle: 'রিমোট লক ও সুরক্ষা বজায় রাখতে সহায়তা করে।',
    adminContent:
      'Open Settings চাপুন এবং এই Device Administrator অ্যাপটি সক্রিয় করুন।',

    requiredPermMissingTitle: 'পারমিশন প্রয়োজন',
    requiredPermMissingPrefix: 'এগিয়ে যাওয়ার আগে অনুগ্রহ করে',
    requiredPermMissingSuffix: 'চালু করুন।',
    goToStepButton: 'ধাপে যান',
    bindingErrorTitle: 'বাইন্ডিং ত্রুটি',
    bindingErrorFallbackMsg:
      'চূড়ান্ত বাইন্ডিং সম্পন্ন করা যায়নি। আবার চেষ্টা করুন।',
    completingBindingTitle: 'বাইন্ডিং সম্পন্ন হচ্ছে...',
    completingBindingSubtitle:
      'আপনার ডিভাইসটি প্যারেন্ট অ্যাকাউন্টের সাথে যুক্ত হচ্ছে।',
    parentDefaultLabel: 'প্যারেন্ট',
    addedSuffix: 'যুক্ত হয়েছে',
    linkedWithPrefix: 'প্যারেন্টের সাথে যুক্ত হয়েছে:',
    continueToHomeButton: 'Continue to Home',
  },
};

const LANG_STORAGE_SERVICE = 'com.childapp.language';

interface LanguageContextValue {
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  t: (key: string) => string;
  formatNumber: (value: number) => string;
  formatDuration: (minutes: number) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  language: 'en',
  setLanguage: () => {},
  t: (key: string) => TRANSLATIONS.en[key] || key,
  formatNumber: (value: number) => String(Math.max(0, Math.round(value || 0))),
  formatDuration: (minutes: number) => {
    const safe = Math.max(0, Math.round(minutes || 0));
    const h = Math.floor(safe / 60);
    const m = safe % 60;
    if (h > 0 && m > 0) return `${h}h ${m}m`;
    if (h > 0) return `${h}h 0m`;
    return `${m}m`;
  },
});

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [language, setLanguageState] = useState<AppLanguage>('en');

  useEffect(() => {
    Keychain.getGenericPassword({ service: LANG_STORAGE_SERVICE })
      .then(creds => {
        if (!creds) return;
        if (creds.password === 'en' || creds.password === 'bn') {
          setLanguageState(creds.password);
        }
      })
      .catch(() => null);
  }, []);

  const setLanguage = useCallback((lang: AppLanguage) => {
    setLanguageState(lang);
    Keychain.setGenericPassword('child_lang', lang, {
      service: LANG_STORAGE_SERVICE,
    }).catch(() => null);
  }, []);

  const t = useCallback(
    (key: string) =>
      TRANSLATIONS[language]?.[key] || TRANSLATIONS.en[key] || key,
    [language],
  );

  const formatNumber = useCallback(
    (value: number) => {
      const safe = Math.max(0, Math.round(value || 0));
      if (language === 'bn') {
        return safe.toLocaleString('bn-BD');
      }
      return String(safe);
    },
    [language],
  );

  const formatDuration = useCallback(
    (minutes: number) => {
      const safe = Math.max(0, Math.round(minutes || 0));
      const h = Math.floor(safe / 60);
      const m = safe % 60;
      const hStr = formatNumber(h);
      const mStr = formatNumber(m);

      if (language === 'bn') {
        if (h > 0 && m > 0) return `${hStr}ঘ ${mStr}মি`;
        if (h > 0) return `${hStr}ঘ ০মি`;
        return `${mStr}মি`;
      }

      if (h > 0 && m > 0) return `${hStr}h ${mStr}m`;
      if (h > 0) return `${hStr}h 0m`;
      return `${mStr}m`;
    },
    [language, formatNumber],
  );

  const value = useMemo<LanguageContextValue>(
    () => ({ language, setLanguage, t, formatNumber, formatDuration }),
    [language, setLanguage, t, formatNumber, formatDuration],
  );

  return (
    <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
  );
};

export const useLanguage = () => useContext(LanguageContext);