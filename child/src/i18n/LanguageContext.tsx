import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import * as Keychain from 'react-native-keychain';

export type AppLanguage = 'en' | 'bn';

const TRANSLATIONS: Record<AppLanguage, Record<string, string>> = {
  en: {
    protectedByParent: 'Protected by Parent',
    online: 'Online',
    offline: 'Offline',
    allApps: 'All Apps',
    blocked: 'Blocked',
    alwaysAllowed: 'Always Allowed',
    limited: 'Limited',
    safeCore: 'Safe Core',
    searchApps: 'Search installed apps...',
    themeDefault: 'Default',
    themeLight: 'Light',
    themeDark: 'Dark',
    langEnglish: 'English',
    langBangla: 'বাংলা',
    requestUninstall: 'Request Uninstall',
    uninstallNow: 'Uninstall Now',
    locked: 'Locked',
    permissions: 'Permissions',
  },
  bn: {
    protectedByParent: 'Parent দ্বারা সুরক্ষিত',
    online: 'অনলাইন',
    offline: 'অফলাইন',
    allApps: 'সব অ্যাপ',
    blocked: 'ব্লক করা',
    alwaysAllowed: 'সবসময় অনুমোদিত',
    limited: 'সময় সীমিত',
    safeCore: 'সিস্টেম অ্যাপ',
    searchApps: 'অ্যাপ খুঁজুন...',
    themeDefault: 'ডিফল্ট',
    themeLight: 'লাইট',
    themeDark: 'ডার্ক',
    langEnglish: 'English',
    langBangla: 'বাংলা',
    requestUninstall: 'আনইনস্টল রিকোয়েস্ট',
    uninstallNow: 'আনইনস্টল করুন',
    locked: 'লকড',
    permissions: 'পারমিশন',
  },
};

const LANG_STORAGE_SERVICE = 'com.childapp.language';

interface LanguageContextValue {
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  t: (key: string) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  language: 'en',
  setLanguage: () => {},
  t: (key: string) => TRANSLATIONS.en[key] || key,
});

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<AppLanguage>('en');

  useEffect(() => {
    Keychain.getGenericPassword({ service: LANG_STORAGE_SERVICE })
      .then(creds => {
        if (creds && (creds.password === 'en' || creds.password === 'bn')) {
          setLanguageState(creds.password);
        }
      })
      .catch(() => null);
  }, []);

  const setLanguage = useCallback((lang: AppLanguage) => {
    setLanguageState(lang);
    Keychain.setGenericPassword('lang', lang, {
      service: LANG_STORAGE_SERVICE,
    }).catch(() => null);
  }, []);

  const t = useCallback(
    (key: string) => TRANSLATIONS[language]?.[key] || TRANSLATIONS.en[key] || key,
    [language],
  );

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => useContext(LanguageContext);
