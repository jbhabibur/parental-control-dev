import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
} from 'react';
import * as Keychain from 'react-native-keychain';

export type AppLanguage = 'en' | 'bn';

const TRANSLATIONS: Record<AppLanguage, Record<string, string>> = {
  en: {
    // HomeScreen & Dashboard keys
    todaysEvent: "Today's Event",
    todaysEventReport: "Today's Event Report",
    detailedEventReport: 'Detailed event report',
    totalScreenTimeToday: 'Total Apps Screen Time Today',
    totalAppsScreenTimeToday: 'Total Apps Screen Time Today',
    noAppUsageRecordedToday: 'No app usage recorded yet for today.',
    appsUsedCount: 'apps used',
    noAppUsageYet: 'No app usage recorded yet',
    topAppPrefix: 'Top:',
    remoteCamera: 'Remote\nCamera',
    screenMirroring: 'Screen\nMirroring',
    oneWayAudioSoon: 'One-Way\nAudio (Soon)',
    deviceAlerts: 'Device Alerts',
    deviceAlertsSubtitle: 'Real-time status & app access requests',
    activeCountSuffix: 'Active',
    deviceOn: 'Device On',
    deviceTurnedOnSuffix: 'has turned on',
    appAccessRequests: 'App Access Requests',
    latestPrefix: 'Latest:',
    moreSuffix: 'more',
    lastPrefix: 'Last:',
    noPendingRequests: 'No pending app access requests',
    activeTempAccess: 'Active Temp Access:',
    leftSuffix: 'left',
    screenTimeApps: 'Screen Time & Apps',
    plan: 'Plan',
    instantBlock: 'Instant Block',
    deviceCurrentlyLocked: 'Device is currently locked',
    tapToLockImmediately: 'Tap to lock child device immediately',
    downtimeAppLimits: 'Downtime & App Limits',
    appManagement: 'App Management',
    installUninstallProtection: 'Install & Uninstall Protection',
    installLabel: 'Install:',
    uninstallLabel: 'Uninstall:',
    allowAll: 'Allow All',
    blockAll: 'Block All',
    contentSafety: 'Content Safety',
    notificationMonitoring: 'Notification Monitoring',
    socialContentDetection: 'Social Content Detection',
    inappropriateImageDetection: 'Inappropriate Image Detection',
    screenCameraSnapshots: 'Screen & Camera Snapshots',
    callsSmsMonitoring: 'Calls & SMS Monitoring',
    safeBrowsing: 'Safe Browsing',
    protectedBadge: 'Protected',
    blockedLabel: 'Blocked',
    allowedLabel: 'Allowed',
    hitsBlockedLabel: 'Hits Blocked',
    requestsLabel: 'Requests',
    websiteRestrictions: 'Website Restrictions',
    browsingHistory: 'Browsing History',
    noBrowsingActivityYet: 'No browsing activity recorded yet',

    // Navigation & Tabs
    tabDevice: 'Device',
    tabLocation: 'Location',
    tabFamily: 'Family',
    tabMy: 'My',
    tabSettings: 'Settings',

    // Device Status & Header
    addChildDevice: '+ Add Child Device',
    noDevice: 'No Device',
    wifi: 'Wi-Fi',
    mobileData: 'Mobile Data',
    online: 'Online',
    offline: 'Offline',
    syncing: 'Syncing',
    syncingDots: 'Syncing...',
    live: 'Live',
    reconnecting: 'Reconnecting',
    switchChildDevice: 'Switch Child Device',
    backLabel: 'Back',
    closeLabel: 'Close',

    // Family & Empty States
    connectedChildren: 'Connected Children',
    loadingChildDevices: 'Loading child devices...',
    fetchingRealtimeStatus: 'Fetching real-time status & policies',
    noChildDevicesLinked: 'No child devices linked',
    tapAddChildHint: 'Tap "+ Add Child Device" to connect a child device.',
    androidDevice: 'Android Device',
    installedLabel: 'Installed:',
    uninstalledLabel: 'Uninstalled:',
    selectedLabel: 'Selected',
    selectLabel: 'Select',
    unbindLabel: 'Unbind',
    noChildLinkedYet: 'No child device linked yet',
    addChildAlertPrompt:
      'Add a child device to view device alerts and manage apps.',
    syncingParentDashboard: 'Syncing Parent Dashboard...',
    loadingRealtimeOverview:
      'Loading real-time screen time, alerts & device controls',
    tapForDeviceDetails: 'Tap for device details',

    // Settings, Theme & Language
    parentAccount: 'Parent Account',
    activeSession: 'Active Session',
    childSingular: 'Child',
    childrenPlural: 'Children',
    appearanceTheme: 'App Theme',
    chooseThemeSubtitle: 'Choose a color theme for your dashboard',
    activeBadge: 'Active',
    languageLabel: 'Language',
    switchLangSubtitle: 'Switch app display language',
    themeDefault: 'Default',
    themeLight: 'Light',
    themeDark: 'Dark',
    langEnglish: 'English',
    langBangla: 'বাংলা',
    realTimeSync: 'Real-Time Sync',
    liveSocketConnected: 'Live Socket Connected',
    reconnectingFallback: 'Reconnecting (Fallback Sync Active)',
    syncNow: 'Sync Now',
    signOut: 'Sign Out',

    // AddChildDeviceScreen keys
    addChildDeviceTitle: 'Add Child Device',
    bindingCodeBadge: 'BINDING CODE',
    linkChildsPhoneTitle: "Link Child's Phone",
    linkChildsPhoneSubtitle:
      'Open the Child App (or SafeBrowser if Child App is not installed) on your child’s device and enter this 9-digit code to pair it.',
    codeExpiresInPrefix: 'Code expires in',
    bindingCodeExpiredMsg:
      'This binding code has expired. Generate a new one.',
    newCodeButton: 'New Code',
    shareCodeButton: 'Share Code',
    shareBindingPrefix:
      'Use this 9-digit binding code to connect your child device:',
    howToConnectTitle: 'How to connect:',
    bindingStep1:
      "Install and open the Child App on your child's Android phone.",
    bindingStep2:
      'Enter the 9-digit binding code shown above and tap OK.',
    bindingStep3:
      'Grant the required permissions on the child device to start monitoring.',
    doneButton: 'Done',
    childDeviceDefault: 'Child Device',
    addedSuffix: 'Added!',
    linkingChildDeviceTitle: 'Linking Child Device...',
    loadingDashboardBeforeHomeMsg:
      'Loading Parent Dashboard data before opening Home...',
    waitChildSetupMsg:
      'Please wait while the child device completes setup.',
    failedGenerateCodeMsg:
      'Failed to generate binding code. Please try again.',
    errorTitle: 'Error',

    // ChildDeviceDetailsScreen keys
    childDeviceDetailsTitle: 'Device Details',
    ownerBadge: 'Owner',
    adminBadge: 'Admin',
    globalInstallUninstallProtection:
      'Global App Install & Uninstall Protection',
    manageLabel: 'Manage',
    protectionBannerHint:
      'Tap to configure global app install and uninstall protection modes (Block All or Allow All).',
    installedTabLabel: 'Installed',
    removedTabLabel: 'Removed',
    requestsTabLabel: 'Requests',
    noInstallUninstallRequestsYet: 'No Install / Uninstall Requests Yet',
    noRequestsEmptyHintPrefix:
      'When the child requests permission to install or uninstall an app on',
    noRequestsEmptyHintSuffix: ', it will appear here for your approval.',
    appInstallationFallback: 'App Installation',
    protectedAppFallback: 'Protected App',
    installPrefix: 'Install',
    uninstallPrefix: 'Uninstall',
    requestedPrefix: 'Requested',
    rejectButton: 'REJECT',
    approve15mWindow: 'APPROVE (15m Window)',
    approve10mWindow: 'APPROVE (10m Window)',
    searchAppPlaceholder: 'Search app name or package...',
    manageableAppsFilter: 'Manageable Apps',
    allFilterPrefix: 'All',
    coreSystemFilter: 'Core System',
    noMatchingAppsFound: 'No matching apps found',
    noAppsInCategory: 'No apps in this category',
    noUninstalledAppsRecorded: 'No uninstalled apps recorded',
    uninstalledEmptyHint:
      'Whenever the child removes an app from their device, it will appear here.',
    pullToSyncAppsHint:
      'Pull down to sync the latest app list from the child device.',
    removedBadgeLabel: 'Removed',
    coreBadgeLabel: 'Core',
    tempOpenBadgeLabel: 'Temp Open',
    allowedBadgeLabel: 'Allowed',
    protectedBadgeLabel: 'Protected',
    removedPrefix: 'Removed:',
    installActionLabel: 'Install',
    uninstallActionLabel: 'Uninstall',
    approvedWindowSuffix: 'Approved (Temporary Window)',
    requestRejectedSuffix: 'Request Rejected',
    tempWindowGrantedPrefix: 'Temporary',
    windowGrantedSuffix: 'window granted.',
    protectionEnforcedSuffix: 'protection remains enforced.',
    actionFailedTitle: 'Action Failed',
    couldNotProcessRequestMsg: 'Could not process request.',

    // SignUpScreen keys
    signUpTitle: 'Create an Account',
    alreadyHaveAccount: 'Already have an account?',
    signInLink: 'Sign in',
    emailLabel: 'Email',
    emailPlaceholder: 'Please enter email',
    passwordLabel: 'Password',
    passwordPlaceholder: 'Please enter password',
    passwordHint:
      'Must be at least 8 characters and contain at least two of: Letters, Numbers, and Symbols',
    confirmPasswordLabel: 'Confirm',
    confirmPasswordPlaceholder: 'Please enter password again',
    signUpButton: 'Sign up',
    googleButton: 'Google',
    termsPrefix: 'By signing up, you agree to the',
    termsOfService: 'Terms of Service',
    andText: 'and',
    privacyPolicy: 'Privacy Policy',
    missingFieldsTitle: 'Missing Fields',
    missingFieldsMsg: 'Please fill in all fields.',
    weakPasswordTitle: 'Weak Password',
    weakPasswordMsg:
      'Password must be at least 8 characters and contain at least two of: Letters, Numbers, and Symbols.',
    passwordMismatchTitle: 'Password Mismatch',
    passwordMismatchMsg: 'Passwords do not match.',
    signUpFailedTitle: 'Sign Up Failed',
    requestTimeoutMsg:
      'Request timed out. The server may be waking up—please try again.',
    networkErrorMsg: 'Network error: Cannot reach server.',
    serverErrorPrefix: 'Server error (HTTP',
    serverErrorSuffix: '). Please try again.',
    comingSoonTitle: 'Coming Soon',
    googleComingSoonMsg: 'Google Sign-Up will be enabled in the next update.',

    // SignInScreen keys
    signInTitle: 'Sign in',
    noAccountText: 'No account?',
    createOneLink: 'Create one!',
    forgotPasswordLink: 'Forgot password?',
    resetPasswordTitle: 'Reset Password',
    resetPasswordComingSoonMsg: 'Password reset feature coming soon.',
    signInButton: 'Sign in',
    orDivider: 'or',
    googleSignInComingSoonMsg:
      'Google Sign-In will be enabled in the next update.',
    missingEmailPasswordTitle: 'Missing Fields',
    missingEmailPasswordMsg: 'Please enter both email and password.',
    signInFailedTitle: 'Sign In Failed',
    unableToSignInMsg: 'Unable to sign in. Please try again.',
  },
  bn: {
    // HomeScreen & Dashboard keys
    todaysEvent: 'আজকের ইভেন্ট',
    todaysEventReport: 'আজকের ইভেন্ট রিপোর্ট',
    detailedEventReport: 'বিস্তারিত ইভেন্ট রিপোর্ট',
    totalScreenTimeToday: 'আজকের মোট অ্যাপ স্ক্রিন টাইম',
    totalAppsScreenTimeToday: 'আজকের মোট অ্যাপ স্ক্রিন টাইম',
    noAppUsageRecordedToday: 'আজ এখনও কোনো অ্যাপ ব্যবহার রেকর্ড হয়নি।',
    appsUsedCount: 'টি অ্যাপ ব্যবহৃত',
    noAppUsageYet: 'এখনো কোনো অ্যাপ ব্যবহারের তথ্য নেই',
    topAppPrefix: 'সবচেয়ে বেশি:',
    remoteCamera: 'রিমোট\nক্যামেরা',
    screenMirroring: 'স্ক্রিন\nমিররিং',
    oneWayAudioSoon: 'ওয়ান-ওয়ে\nঅডিও (শীঘ্রই)',
    deviceAlerts: 'ডিভাইস অ্যালার্ট',
    deviceAlertsSubtitle: 'রিয়েল-টাইম স্ট্যাটাস ও অ্যাপ অ্যাক্সেস রিকোয়েস্ট',
    activeCountSuffix: 'সক্রিয়',
    deviceOn: 'ডিভাইস চালু',
    deviceTurnedOnSuffix: 'ডিভাইসটি চালু হয়েছে',
    appAccessRequests: 'অ্যাপ অ্যাক্সেস রিকোয়েস্ট',
    latestPrefix: 'সর্বশেষ:',
    moreSuffix: 'টি আরও',
    lastPrefix: 'শেষ:',
    noPendingRequests: 'কোনো পেন্ডিং অ্যাপ অ্যাক্সেস রিকোয়েস্ট নেই',
    activeTempAccess: 'সক্রিয় অস্থায়ী অ্যাক্সেস:',
    leftSuffix: 'বাকি',
    screenTimeApps: 'স্ক্রিন টাইম ও অ্যাপস',
    plan: 'প্ল্যান',
    instantBlock: 'ইনস্ট্যান্ট ব্লক (PIN)',
    deviceCurrentlyLocked: 'ডিভাইসটি বর্তমানে লক করা আছে',
    tapToLockImmediately: 'চাইল্ড ডিভাইস দ্রুত লক করতে চাপুন',
    downtimeAppLimits: 'ডাউনটাইম ও অ্যাপ লিমিট',
    appManagement: 'অ্যাপ ম্যানেজমেন্ট',
    installUninstallProtection: 'ইনস্টল ও আনইনস্টল সুরক্ষা',
    installLabel: 'ইনস্টল:',
    uninstallLabel: 'আনইনস্টল:',
    allowAll: 'সব অনুমোদিত',
    blockAll: 'সব ব্লক',
    contentSafety: 'কনটেন্ট সেফটি',
    notificationMonitoring: 'নোটিফিকেশন মনিটরিং',
    socialContentDetection: 'সোশ্যাল কনটেন্ট ডিটেকশন',
    inappropriateImageDetection: 'অশ্লীল ছবি ডিটেকশন',
    screenCameraSnapshots: 'স্ক্রিন ও ক্যামেরা স্ন্যাপশট',
    callsSmsMonitoring: 'কল ও SMS মনিটরিং',
    safeBrowsing: 'সেফ ব্রাউজিং',
    protectedBadge: 'সুরক্ষিত',
    blockedLabel: 'ব্লকড',
    allowedLabel: 'অনুমোদিত',
    hitsBlockedLabel: 'হিট ব্লকড',
    requestsLabel: 'রিকোয়েস্ট',
    websiteRestrictions: 'ওয়েবসাইট রেস্ট্রিকশন',
    browsingHistory: 'ব্রাউজিং হিস্টোরি',
    noBrowsingActivityYet: 'এখনো কোনো ব্রাউজিং তথ্য নেই',

    // Navigation & Tabs
    tabDevice: 'ডিভাইস',
    tabLocation: 'লোকেশন',
    tabFamily: 'ফ্যামিলি',
    tabMy: 'আমার প্রোফাইল',
    tabSettings: 'সেটিংস',

    // Device Status & Header
    addChildDevice: '+ চাইল্ড ডিভাইস যোগ করুন',
    noDevice: 'কোনো ডিভাইস নেই',
    wifi: 'ওয়াই-ফাই',
    mobileData: 'মোবাইল ডেটা',
    online: 'অনলাইন',
    offline: 'অফলাইন',
    syncing: 'সিঙ্ক হচ্ছে',
    syncingDots: 'সিঙ্ক হচ্ছে...',
    live: 'লাইভ',
    reconnecting: 'পুনঃসংযোগ হচ্ছে',
    switchChildDevice: 'চাইল্ড ডিভাইস পরিবর্তন করুন',
    backLabel: 'ফিরে যান',
    closeLabel: 'বন্ধ করুন',

    // Family & Empty States
    connectedChildren: 'সংযুক্ত চাইল্ড ডিভাইস',
    loadingChildDevices: 'চাইল্ড ডিভাইস লোড হচ্ছে...',
    fetchingRealtimeStatus: 'রিয়েল-টাইম স্ট্যাটাস ও নীতিমালা আনা হচ্ছে',
    noChildDevicesLinked: 'কোনো চাইল্ড ডিভাইস যুক্ত নেই',
    tapAddChildHint:
      'চাইল্ড ডিভাইস যুক্ত করতে "+ চাইল্ড ডিভাইস যোগ করুন" চাপুন।',
    androidDevice: 'অ্যান্ড্রয়েড ডিভাইস',
    installedLabel: 'ইনস্টল করা:',
    uninstalledLabel: 'আনইনস্টল করা:',
    selectedLabel: 'নির্বাচিত',
    selectLabel: 'নির্বাচন করুন',
    unbindLabel: 'আনবাইন্ড',
    noChildLinkedYet: 'এখনো কোনো চাইল্ড ডিভাইস যুক্ত হয়নি',
    addChildAlertPrompt:
      'ডিভাইস অ্যালার্ট ও অ্যাপ পরিচালনা করতে চাইল্ড ডিভাইস যোগ করুন।',
    syncingParentDashboard: 'প্যারেন্ট ড্যাশবোর্ড সিঙ্ক হচ্ছে...',
    loadingRealtimeOverview:
      'রিয়েল-টাইম স্ক্রিন টাইম, অ্যালার্ট ও কন্ট্রোল লোড হচ্ছে',
    tapForDeviceDetails: 'ডিভাইসের বিস্তারিত দেখতে চাপুন',

    // Settings, Theme & Language
    parentAccount: 'প্যারেন্ট অ্যাকাউন্ট',
    activeSession: 'সক্রিয় সেশন',
    childSingular: 'চাইল্ড',
    childrenPlural: 'চাইল্ড',
    appearanceTheme: 'অ্যাপ থিম',
    chooseThemeSubtitle: 'ড্যাশবোর্ডের জন্য একটি কালার থিম বেছে নিন',
    activeBadge: 'সক্রিয়',
    languageLabel: 'ভাষা (Language)',
    switchLangSubtitle: 'অ্যাপের ভাষা পরিবর্তন করুন',
    themeDefault: 'ডিফল্ট',
    themeLight: 'লাইট',
    themeDark: 'ডার্ক',
    langEnglish: 'English',
    langBangla: 'বাংলা',
    realTimeSync: 'রিয়েল-টাইম সিঙ্ক',
    liveSocketConnected: 'লাইভ সকেট সংযুক্ত',
    reconnectingFallback: 'পুনঃসংযোগ হচ্ছে (ব্যাকআপ সিঙ্ক চালু)',
    syncNow: 'এখনই সিঙ্ক করুন',
    signOut: 'সাইন আউট',

    // AddChildDeviceScreen keys
    addChildDeviceTitle: 'চাইল্ড ডিভাইস যোগ করুন',
    bindingCodeBadge: 'বাইন্ডিং কোড',
    linkChildsPhoneTitle: 'চাইল্ডের ফোন যুক্ত করুন',
    linkChildsPhoneSubtitle:
      'আপনার সন্তানের ডিভাইসে Child App (অথবা Child App ইনস্টল না থাকলে SafeBrowser) খুলুন এবং পেয়ার করতে এই ৯-সংখ্যার কোডটি দিন।',
    codeExpiresInPrefix: 'কোডের মেয়াদ শেষ হবে',
    bindingCodeExpiredMsg:
      'এই বাইন্ডিং কোডটির মেয়াদ শেষ হয়ে গেছে। নতুন কোড তৈরি করুন।',
    newCodeButton: 'নতুন কোড',
    shareCodeButton: 'কোড শেয়ার করুন',
    shareBindingPrefix:
      'আপনার চাইল্ড ডিভাইস যুক্ত করতে এই ৯-সংখ্যার বাইন্ডিং কোডটি ব্যবহার করুন:',
    howToConnectTitle: 'কীভাবে সংযুক্ত করবেন:',
    bindingStep1:
      'আপনার সন্তানের অ্যান্ড্রয়েড ফোনে Child App ইনস্টল করে খুলুন।',
    bindingStep2:
      'উপরে দেখানো ৯-সংখ্যার বাইন্ডিং কোডটি লিখুন এবং OK চাপুন।',
    bindingStep3:
      'মনিটরিং শুরু করতে চাইল্ড ডিভাইসে প্রয়োজনীয় পারমিশনগুলো দিন।',
    doneButton: 'সম্পন্ন',
    childDeviceDefault: 'চাইল্ড ডিভাইস',
    addedSuffix: 'যুক্ত হয়েছে!',
    linkingChildDeviceTitle: 'চাইল্ড ডিভাইস যুক্ত হচ্ছে...',
    loadingDashboardBeforeHomeMsg:
      'হোম স্ক্রিন খোলার আগে প্যারেন্ট ড্যাশবোর্ডের তথ্য লোড হচ্ছে...',
    waitChildSetupMsg:
      'চাইল্ড ডিভাইসে সেটআপ সম্পন্ন হওয়া পর্যন্ত অনুগ্রহ করে অপেক্ষা করুন।',
    failedGenerateCodeMsg:
      'বাইন্ডিং কোড তৈরি করতে ব্যর্থ হয়েছে। আবার চেষ্টা করুন।',
    errorTitle: 'ত্রুটি',

    // ChildDeviceDetailsScreen keys
    childDeviceDetailsTitle: 'ডিভাইসের বিস্তারিত',
    ownerBadge: 'ওনার',
    adminBadge: 'অ্যাডমিন',
    globalInstallUninstallProtection:
      'গ্লোবাল অ্যাপ ইনস্টল ও আনইনস্টল সুরক্ষা',
    manageLabel: 'পরিচালনা',
    protectionBannerHint:
      'গ্লোবাল অ্যাপ ইনস্টল ও আনইনস্টল সুরক্ষা মোড (সব ব্লক বা সব অনুমোদিত) সেট করতে চাপুন।',
    installedTabLabel: 'ইনস্টল করা',
    removedTabLabel: 'অপসারিত',
    requestsTabLabel: 'রিকোয়েস্ট',
    noInstallUninstallRequestsYet: 'কোনো ইনস্টল / আনইনস্টল রিকোয়েস্ট নেই',
    noRequestsEmptyHintPrefix:
      'চাইল্ড যখন কোনো অ্যাপ ইনস্টল বা আনইনস্টল করার অনুমতি চাইবে',
    noRequestsEmptyHintSuffix:
      ', তখন আপনার অনুমোদনের জন্য তা এখানে দেখা যাবে।',
    appInstallationFallback: 'অ্যাপ ইনস্টলেশন',
    protectedAppFallback: 'সুরক্ষিত অ্যাপ',
    installPrefix: 'ইনস্টল',
    uninstallPrefix: 'আনইনস্টল',
    requestedPrefix: 'অনুরোধ করা হয়েছে',
    rejectButton: 'প্রত্যাখ্যান',
    approve15mWindow: 'অনুমোদন (১৫ মিনিট)',
    approve10mWindow: 'অনুমোদন (১০ মিনিট)',
    searchAppPlaceholder: 'অ্যাপের নাম বা প্যাকেজ খুঁজুন...',
    manageableAppsFilter: 'নিয়ন্ত্রণযোগ্য অ্যাপ',
    allFilterPrefix: 'সব',
    coreSystemFilter: 'কোর সিস্টেম',
    noMatchingAppsFound: 'কোনো মিলে যাওয়া অ্যাপ পাওয়া যায়নি',
    noAppsInCategory: 'এই ক্যাটাগরিতে কোনো অ্যাপ নেই',
    noUninstalledAppsRecorded: 'কোনো আনইনস্টল করা অ্যাপের তথ্য নেই',
    uninstalledEmptyHint:
      'চাইল্ড ডিভাইস থেকে কোনো অ্যাপ সরালে তা এখানে দেখা যাবে।',
    pullToSyncAppsHint:
      'চাইল্ড ডিভাইসের সর্বশেষ অ্যাপ তালিকা সিঙ্ক করতে নিচে টানুন।',
    removedBadgeLabel: 'অপসারিত',
    coreBadgeLabel: 'কোর',
    tempOpenBadgeLabel: 'সাময়িক খোলা',
    allowedBadgeLabel: 'অনুমোদিত',
    protectedBadgeLabel: 'সুরক্ষিত',
    removedPrefix: 'অপসারিত:',
    installActionLabel: 'ইনস্টল',
    uninstallActionLabel: 'আনইনস্টল',
    approvedWindowSuffix: 'অনুমোদিত (সাময়িক সময়)',
    requestRejectedSuffix: 'রিকোয়েস্ট প্রত্যাখ্যাত',
    tempWindowGrantedPrefix: 'সাময়িক',
    windowGrantedSuffix: 'সময়ের অনুমতি দেওয়া হয়েছে।',
    protectionEnforcedSuffix: 'সুরক্ষা বহাল রাখা হয়েছে।',
    actionFailedTitle: 'ব্যর্থ হয়েছে',
    couldNotProcessRequestMsg: 'রিকোয়েস্ট প্রসেস করা যায়নি।',

    // SignUpScreen keys
    signUpTitle: 'অ্যাকাউন্ট তৈরি করুন',
    alreadyHaveAccount: 'আগে থেকেই অ্যাকাউন্ট আছে?',
    signInLink: 'সাইন ইন',
    emailLabel: 'ইমেইল',
    emailPlaceholder: 'ইমেইল লিখুন',
    passwordLabel: 'পাসওয়ার্ড',
    passwordPlaceholder: 'পাসওয়ার্ড লিখুন',
    passwordHint:
      'কমপক্ষে ৮ অক্ষরের হতে হবে এবং অক্ষর, সংখ্যা ও সিম্বলের মধ্যে অন্তত ২টি থাকতে হবে',
    confirmPasswordLabel: 'পাসওয়ার্ড নিশ্চিত করুন',
    confirmPasswordPlaceholder: 'পাসওয়ার্ড আবার লিখুন',
    signUpButton: 'সাইন আপ',
    googleButton: 'গুগল',
    termsPrefix: 'সাইন আপ করার মাধ্যমে আপনি সম্মত হচ্ছেন',
    termsOfService: 'সেবার শর্তাবলী',
    andText: 'এবং',
    privacyPolicy: 'গোপনীয়তা নীতি',
    missingFieldsTitle: 'তথ্য অসম্পূর্ণ',
    missingFieldsMsg: 'অনুগ্রহ করে সবগুলো ঘর পূরণ করুন।',
    weakPasswordTitle: 'দুর্বল পাসওয়ার্ড',
    weakPasswordMsg:
      'পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে এবং অক্ষর, সংখ্যা ও সিম্বলের মধ্যে অন্তত ২টি থাকতে হবে।',
    passwordMismatchTitle: 'পাসওয়ার্ড মেলেনি',
    passwordMismatchMsg: 'উভয় পাসওয়ার্ড একই হতে হবে।',
    signUpFailedTitle: 'সাইন আপ ব্যর্থ হয়েছে',
    requestTimeoutMsg:
      'রিকোয়েস্ট টাইম আউট হয়েছে। সার্ভার চালু হতে সময় নিতে পারে—আবার চেষ্টা করুন।',
    networkErrorMsg: 'নেটওয়ার্ক সমস্যা: সার্ভারে সংযোগ করা যাচ্ছে না।',
    serverErrorPrefix: 'সার্ভার ত্রুটি (HTTP',
    serverErrorSuffix: ')। আবার চেষ্টা করুন।',
    comingSoonTitle: 'শীঘ্রই আসছে',
    googleComingSoonMsg: 'পরবর্তী আপডেটে গুগল সাইন-আপ যুক্ত করা হবে।',

    // SignInScreen keys
    signInTitle: 'সাইন ইন',
    noAccountText: 'কোনো অ্যাকাউন্ট নেই?',
    createOneLink: 'নতুন তৈরি করুন!',
    forgotPasswordLink: 'পাসওয়ার্ড ভুলে গেছেন?',
    resetPasswordTitle: 'পাসওয়ার্ড রিসেট',
    resetPasswordComingSoonMsg: 'পাসওয়ার্ড রিসেট ফিচার শীঘ্রই আসছে।',
    signInButton: 'সাইন ইন',
    orDivider: 'অথবা',
    googleSignInComingSoonMsg:
      'পরবর্তী আপডেটে গুগল সাইন-ইন যুক্ত করা হবে।',
    missingEmailPasswordTitle: 'তথ্য অসম্পূর্ণ',
    missingEmailPasswordMsg: 'অনুগ্রহ করে ইমেইল এবং পাসওয়ার্ড উভয়ই লিখুন।',
    signInFailedTitle: 'সাইন ইন ব্যর্থ হয়েছে',
    unableToSignInMsg: 'সাইন ইন করা যাচ্ছে না। অনুগ্রহ করে আবার চেষ্টা করুন।',
  },
};

const LANG_STORAGE_SERVICE = 'com.parentapp.language';

interface LanguageContextValue {
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  t: (key: string) => string;
  formatNumber: (value: number) => string;
  formatDuration: (minutes: number) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  language: 'en',
  setLanguage: () => { },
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
    Keychain.setGenericPassword('lang', lang, {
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

  return (
    <LanguageContext.Provider
      value={{ language, setLanguage, t, formatNumber, formatDuration }}
    >
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => useContext(LanguageContext);