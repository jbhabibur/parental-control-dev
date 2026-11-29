import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import * as Keychain from 'react-native-keychain';

export type AppLanguage = 'en' | 'bn';

const TRANSLATIONS: Record<AppLanguage, Record<string, string>> = {
  en: {
    safeBrowserTitle: 'SafeBrowser',
    searchOrEnterUrl: 'Search or enter website URL...',
    blockedTitle: 'Website Blocked by Parent',
    requestAccess: 'Request Parent Approval',
    goBackSafe: 'Go Back to Safety',
    safeSearchActive: 'SafeSearch Active',
    themeDefault: 'Default',
    themeLight: 'Light',
    themeDark: 'Dark',
    langEnglish: 'English',
    langBangla: 'বাংলা',
  },
  bn: {
    safeBrowserTitle: 'সেফ ব্রাউজার',
    searchOrEnterUrl: 'সার্চ করুন অথবা ওয়েবসাইট লিংক দিন...',
    blockedTitle: 'Parent দ্বারা ওয়েবসাইটটি ব্লক করা',
    requestAccess: 'Parent-এর অনুমতি চান',
    goBackSafe: 'নিরাপদ পেজে ফিরে যান',
    safeSearchActive: 'সেফ-সার্চ চালু আছে',
    themeDefault: 'ডিফল্ট',
    themeLight: 'লাইট',
    themeDark: 'ডার্ক',
    langEnglish: 'English',
    langBangla: 'বাংলা',
  },
};

const LANG_STORAGE_SERVICE = 'com.safebrowser.language';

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
