import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import * as Keychain from 'react-native-keychain';

export type AppLanguage = 'en' | 'bn';

const TRANSLATIONS: Record<AppLanguage, Record<string, string>> = {
  en: {
    todaysEvent: "Today's Event",
    detailedEventReport: 'Detailed event report',
    totalScreenTimeToday: 'Total Apps Screen Time Today',
    remoteCamera: 'Remote\nCamera',
    screenMirroring: 'Screen\nMirroring',
    oneWayAudioSoon: 'One-Way\nAudio (Soon)',
    deviceAlerts: 'Device Alerts',
    screenTimeApps: 'Screen Time & Apps',
    plan: 'Plan',
    instantBlock: 'Instant Block',
    downtimeAppLimits: 'Downtime & App Limits',
    appManagement: 'App Management',
    installUninstallProtection: 'Install & Uninstall Protection',
    contentSafety: 'Content Safety',
    notificationMonitoring: 'Notification Monitoring',
    socialContentDetection: 'Social Content Detection',
    inappropriateImageDetection: 'Inappropriate Image Detection',
    screenCameraSnapshots: 'Screen & Camera Snapshots',
    callsSmsMonitoring: 'Calls & SMS Monitoring',
    safeBrowsing: 'Safe Browsing',
    websiteRestrictions: 'Website Restrictions',
    browsingHistory: 'Browsing History',
    tabDevice: 'Device',
    tabLocation: 'Location',
    tabFamily: 'Family',
    tabMy: 'My',
    appearanceTheme: 'App Theme',
    languageLabel: 'Language',
    themeDefault: 'Default',
    themeLight: 'Light',
    themeDark: 'Dark',
    langEnglish: 'English',
    langBangla: 'বাংলা',
    addChildDevice: '+ Add Child Device',
    signOut: 'Sign Out',
  },
  bn: {
    todaysEvent: 'আজকের ইভেন্ট',
    detailedEventReport: 'বিস্তারিত ইভেন্ট রিপোর্ট',
    totalScreenTimeToday: 'আজকের মোট অ্যাপ স্ক্রিন টাইম',
    remoteCamera: 'রিমোট\nক্যামেরা',
    screenMirroring: 'স্ক্রিন\nমিররিং',
    oneWayAudioSoon: 'ওয়ান-ওয়ে\nঅডিও (শীঘ্রই)',
    deviceAlerts: 'ডিভাইস অ্যালার্ট',
    screenTimeApps: 'স্ক্রিন টাইম ও অ্যাপস',
    plan: 'প্ল্যান',
    instantBlock: 'ইনস্ট্যান্ট ব্লক (PIN)',
    downtimeAppLimits: 'ডাউনটাইম ও অ্যাপ লিমিট',
    appManagement: 'অ্যাপ ম্যানেজমেন্ট',
    installUninstallProtection: 'ইনস্টল ও আনইনস্টল সুরক্ষা',
    contentSafety: 'কনটেন্ট সেফটি',
    notificationMonitoring: 'নোটিফিকেশন মনিটরিং',
    socialContentDetection: 'সোশ্যাল কনটেন্ট ডিটেকশন',
    inappropriateImageDetection: 'অশ্লীল ছবি ডিটেকশন',
    screenCameraSnapshots: 'স্ক্রিন ও ক্যামেরা স্ন্যাপশট',
    callsSmsMonitoring: 'কল ও SMS মনিটরিং',
    safeBrowsing: 'সেফ ব্রাউজিং',
    websiteRestrictions: 'ওয়েবসাইট রেস্ট্রিকশন',
    browsingHistory: 'ব্রাউজিং হিস্টোরি',
    tabDevice: 'ডিভাইস',
    tabLocation: 'লোকেশন',
    tabFamily: 'ফ্যামিলি',
    tabMy: 'আমার প্রোফাইল',
    appearanceTheme: 'অ্যাপ থিম',
    languageLabel: 'ভাষা (Language)',
    themeDefault: 'ডিফল্ট',
    themeLight: 'লাইট',
    themeDark: 'ডার্ক',
    langEnglish: 'English',
    langBangla: 'বাংলা',
    addChildDevice: '+ চাইল্ড ডিভাইস যোগ করুন',
    signOut: 'সাইন আউট',
  },
};

const LANG_STORAGE_SERVICE = 'com.parentapp.language';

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
