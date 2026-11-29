export type AppManagementMode = 'ALLOW_ALL' | 'APPROVAL_REQUIRED' | 'BLOCK_ALL';
export type ThemeKey = 'ocean' | 'emerald' | 'sunset' | 'midnight';

export interface AppItem {
  id: string;
  packageName: string;
  appName: string;
  isSystemApp: boolean;
  isEmergencyApp?: boolean;
  isInstalled: boolean;
  isBlocked?: boolean;
  isAlwaysAllowed?: boolean;
  appIconUrl?: string | null;
  temporaryUnlockUntil?: string | null;
  uninstallUnlockUntil?: string | null;
  installedAt?: string | null;
  uninstalledAt?: string | null;
}

export interface PermissionRequestItem {
  id: string;
  childDeviceId: string;
  type: 'APP_ACCESS' | 'APP_INSTALL' | 'APP_UNINSTALL' | 'WEBSITE_ACCESS';
  packageName: string | null;
  appName: string | null;
  appIconUrl?: string | null;
  reason: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'COMPLETED';
  approvalType?: 'TEMPORARY' | 'PERMANENT' | null;
  approvedDurationMinutes?: number | null;
  expiresAt?: string | null;
  createdAt: string;
}

export interface SafeBrowsingSummary {
  safeSearchEnabled: boolean;
  externalBrowserProtection: boolean;
  blockExternalBrowsers: boolean;
  blockIncognitoAndDoh: boolean;
  blockVpnsAndProxies: boolean;
  dohConfigured: boolean;
  dotConfigured: boolean;
  blockedDomainsCount: number;
  allowedDomainsCount: number;
  totalHistoryCount: number;
  blockedHistoryCount: number;
  pendingRequestsCount: number;
  lastVisitedDomain?: string | null;
  lastVisitedAction?: 'ALLOWED' | 'BLOCKED' | 'FLAGGED' | null;
  lastVisitedAt?: string | null;
}

export interface ChildDevice {
  id: string;
  hardwareId: string;
  deviceName: string;
  deviceModel: string | null;
  isActive: boolean;
  isLocked?: boolean;
  lockPin?: string | null;
  isInternetBlocked?: boolean;
  preventGalleryDelete?: boolean;
  allowAppInstall?: boolean;
  allowUninstall?: boolean;
  installMode?: AppManagementMode;
  uninstallMode?: AppManagementMode;
  isDeviceOwner?: boolean;
  batteryLevel?: number | null;
  isCharging?: boolean;
  networkType?: string | null;
  osVersion?: string | null;
  lastSyncedAt?: string | null;
  createdAt?: string;
  appSummary?: {
    total: number;
    installed: number;
    uninstalled: number;
    blocked?: number;
    alwaysAllowed?: number;
    limited?: number;
    temporarilyUnlocked?: number;
    uninstallUnlocked?: number;
  };
  installedApps?: AppItem[];
  uninstalledApps?: AppItem[];
  blockedPackages?: string[];
  allowedPackages?: string[];
  alwaysAllowedPackages?: string[];
  temporarilyUnlockedPackages?: string[];
  temporaryUnlocks?: Record<string, number>;
  uninstallUnlockedPackages?: string[];
  uninstallUnlocks?: Record<string, number>;
  appLimitRules?: any[];
  todayUsageByPackage?: Record<string, number>;
  todayUsageSecondsByPackage?: Record<string, number>;
  permissionRequests?: PermissionRequestItem[];
  alertSummary?: {
    unreadCount: number;
    pendingRequestsCount?: number;
    missingPermissionsCount?: number;
    deviceOnCount?: number;
  };
  safeBrowsingSummary?: SafeBrowsingSummary;
}

export interface ParentUser {
  id: string;
  email: string;
  name?: string | null;
  devices?: ChildDevice[];
}
