'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';

export type AppLanguage = 'en' | 'bn';

const TRANSLATIONS: Record<AppLanguage, Record<string, string>> = {
  en: {
    todaysEvent: "Today's Event",
    detailedEventReport: 'Detailed event report',
    totalScreenTimeToday: 'Total Apps Screen Time Today',
    deviceAlerts: 'Device Alerts',
    screenTimeApps: 'Screen Time & Apps',
    instantBlock: 'Instant Block',
    downtimeAppLimits: 'Downtime & App Limits',
    appManagement: 'App Management',
    installUninstallProtection: 'Install & Uninstall Protection',
    contentSafety: 'Content Safety',
    callsSmsMonitoring: 'Calls & SMS Monitoring',
    safeBrowsing: 'Safe Browsing',
    websiteRestrictions: 'Website Restrictions',
    browsingHistory: 'Browsing History',
    tabDevice: 'Device',
    tabFamily: 'Family',
    tabSettings: 'Settings',
    appearanceTheme: 'App Theme',
    languageLabel: 'Language',
    langEnglish: 'English',
    langBangla: 'বাংলা',
    addChildDevice: '+ Add Child Device',
    signOut: 'Sign Out',
  },
  bn: {
    todaysEvent: 'আজকের ইভেন্ট',
    detailedEventReport: 'বিস্তারিত ইভেন্ট রিপোর্ট',
    totalScreenTimeToday: 'আজকের মোট অ্যাপ স্ক্রিন টাইম',
    deviceAlerts: 'ডিভাইস অ্যালার্ট',
    screenTimeApps: 'স্ক্রিন টাইম ও অ্যাপস',
    instantBlock: 'ইনস্ট্যান্ট ব্লক (PIN)',
    downtimeAppLimits: 'ডাউনটাইম ও অ্যাপ লিমিট',
    appManagement: 'অ্যাপ ম্যানেজমেন্ট',
    installUninstallProtection: 'ইনস্টল ও আনইনস্টল সুরক্ষা',
    contentSafety: 'কনটেন্ট সেফটি',
    callsSmsMonitoring: 'কল ও SMS মনিটরিং',
    safeBrowsing: 'সেফ ব্রাউজিং',
    websiteRestrictions: 'ওয়েবসাইট রেস্ট্রিকশন',
    browsingHistory: 'ব্রাউজিং হিস্টোরি',
    tabDevice: 'ডিভাইস',
    tabFamily: 'ফ্যামিলি',
    tabSettings: 'সেটিংস',
    appearanceTheme: 'অ্যাপ থিম',
    languageLabel: 'ভাষা (Language)',
    langEnglish: 'English',
    langBangla: 'বাংলা',
    addChildDevice: '+ চাইল্ড ডিভাইস যোগ করুন',
    signOut: 'সাইন আউট',
  },
};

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

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<AppLanguage>('en');

  useEffect(() => {
    const saved = localStorage.getItem('parent_web_language');
    if (saved === 'en' || saved === 'bn') {
      setLanguageState(saved);
    }
  }, []);

  const setLanguage = useCallback((lang: AppLanguage) => {
    setLanguageState(lang);
    localStorage.setItem('parent_web_language', lang);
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
}

export const useLanguage = () => useContext(LanguageContext);
