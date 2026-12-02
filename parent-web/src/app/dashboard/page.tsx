'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bell,
  Plus,
  Smartphone,
  Users,
  Settings,
  Lock,
  Unlock,
  Clock,
  Package,
  Shield,
  Phone,
  Globe,
  History,
  Battery,
  BatteryCharging,
  Wifi,
  Signal,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  LogOut,
  Trash2,
  X,
  Copy,
  Check,
} from 'lucide-react';
import apiClient from '@/lib/api';
import { clearStoredSession, getStoredParent, getStoredToken, isTokenExpired } from '@/lib/auth';
import { connectParentSocket, disconnectParentSocket, getParentSocket } from '@/lib/socket';
import { useLanguage } from '@/lib/i18n';
import { DASHBOARD_THEMES, useAppTheme } from '@/lib/theme';
import { ChildDevice, ThemeKey } from '@/lib/types';

const formatDurationFromSeconds = (totalSecs: number) => {
  const safe = Math.max(0, Math.round(totalSecs || 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return s > 0 ? `${h}h ${m}m ${s}s` : `${h}h ${m}m`;
  if (m > 0) return s > 0 ? `${m}m ${s}s` : `${m}m`;
  return `${s}s`;
};

export default function DashboardPage() {
  const router = useRouter();
  const { themeKey, theme, setThemeKey } = useAppTheme();
  const { language, setLanguage, t } = useLanguage();

  const [parent, setParent] = useState<any>(null);
  const [devices, setDevices] = useState<ChildDevice[]>([]);
  const [selectedChildId, setSelectedChildId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'device' | 'family' | 'settings'>('device');
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [isSocketConnected, setIsSocketConnected] = useState(false);

  // PIN Lock Modal
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [togglingLock, setTogglingLock] = useState(false);

  // Add Child Modal
  const [addChildOpen, setAddChildOpen] = useState(false);
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // Unbind state
  const [unbindingId, setUnbindingId] = useState<string | null>(null);

  const isFetchingRef = useRef(false);

  const loadDashboard = useCallback(async (silent = false) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    if (!silent) setSyncing(true);
    try {
      const res = await apiClient.get('/parent/dashboard');
      const list: ChildDevice[] = res.data?.data?.devices || [];
      setDevices(list);
      setSelectedChildId(prev => (prev && list.some(d => d.id === prev) ? prev : list[0]?.id ?? null));
    } catch {
      // handled by interceptor if 401
    } finally {
      isFetchingRef.current = false;
      setLoading(false);
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    const token = getStoredToken();
    if (!token || isTokenExpired(token)) {
      clearStoredSession();
      router.replace('/signin');
      return;
    }
    setParent(getStoredParent());
    loadDashboard(false);
  }, [router, loadDashboard]);

  // Real-time Socket.IO
  useEffect(() => {
    connectParentSocket();
    const sock = getParentSocket();
    setIsSocketConnected(sock.connected);

    const onConnect = () => {
      setIsSocketConnected(true);
      loadDashboard(true);
    };
    const onDisconnect = () => setIsSocketConnected(false);

    const onFamilySync = (payload: { devices?: ChildDevice[] }) => {
      if (Array.isArray(payload?.devices)) setDevices(payload.devices);
    };

    const onAppsUpdated = (payload: any) => {
      if (!payload?.deviceId) return;
      setDevices(prev =>
        prev.map(d =>
          d.id === payload.deviceId
            ? {
                ...d,
                appSummary: payload.appSummary ?? d.appSummary,
                installedApps: payload.installedApps ?? d.installedApps,
                uninstalledApps: payload.uninstalledApps ?? d.uninstalledApps,
                blockedPackages: payload.blockedPackages ?? d.blockedPackages,
                allowedPackages: payload.allowedPackages ?? d.allowedPackages,
                alwaysAllowedPackages: payload.alwaysAllowedPackages ?? d.alwaysAllowedPackages,
                appLimitRules: payload.appLimitRules ?? d.appLimitRules,
              }
            : d,
        ),
      );
    };

    const onUsageSynced = (payload: any) => {
      if (!payload?.deviceId) return;
      setDevices(prev =>
        prev.map(d =>
          d.id === payload.deviceId
            ? {
                ...d,
                todayUsageByPackage: {
                  ...(d.todayUsageByPackage || {}),
                  ...(payload.todayUsageByPackage || {}),
                },
                todayUsageSecondsByPackage: {
                  ...(d.todayUsageSecondsByPackage || {}),
                  ...(payload.todayUsageSecondsByPackage || {}),
                },
              }
            : d,
        ),
      );
    };

    const onDeviceStatus = (payload: { deviceId: string; isActive: boolean }) => {
      setDevices(prev =>
        prev.map(d => (d.id === payload.deviceId ? { ...d, isActive: payload.isActive } : d)),
      );
    };

    const onTelemetry = (payload: any) => {
      if (!payload?.deviceId) return;
      setDevices(prev =>
        prev.map(d =>
          d.id === payload.deviceId
            ? {
                ...d,
                batteryLevel: payload.batteryLevel ?? d.batteryLevel,
                isCharging: payload.isCharging ?? d.isCharging,
                networkType: payload.networkType ?? d.networkType,
                lastSyncedAt: payload.lastSyncedAt ?? d.lastSyncedAt,
                isActive: true,
              }
            : d,
        ),
      );
    };

    const onDeviceLock = (payload: any) => {
      if (!payload?.deviceId) return;
      setDevices(prev =>
        prev.map(d =>
          d.id === payload.deviceId
            ? {
                ...d,
                isLocked: typeof payload.isLocked === 'boolean' ? payload.isLocked : d.isLocked,
                lockPin: payload.lockPin !== undefined ? payload.lockPin : d.lockPin,
              }
            : d,
        ),
      );
    };

    const onSafeBrowsingUpdated = (payload: any) => {
      if (!payload?.deviceId) return;
      setDevices(prev =>
        prev.map(d =>
          d.id === payload.deviceId
            ? { ...d, safeBrowsingSummary: { ...(d.safeBrowsingSummary || ({} as any)), ...payload } }
            : d,
        ),
      );
    };

    const onSafeBrowsingHistory = (payload: any) => {
      if (!payload?.deviceId || !payload?.entry) return;
      setDevices(prev =>
        prev.map(d => {
          if (d.id !== payload.deviceId) return d;
          const prevSum = d.safeBrowsingSummary || ({} as any);
          return {
            ...d,
            safeBrowsingSummary: {
              ...prevSum,
              totalHistoryCount: (prevSum.totalHistoryCount || 0) + 1,
              blockedHistoryCount:
                (prevSum.blockedHistoryCount || 0) + (payload.entry.action === 'BLOCKED' ? 1 : 0),
              lastVisitedDomain: payload.entry.domain || prevSum.lastVisitedDomain,
              lastVisitedAction: payload.entry.action || prevSum.lastVisitedAction,
            },
          };
        }),
      );
    };

    const onPermissionRequest = (payload: any) => {
      const targetId = payload?.device?.id || payload?.request?.childDeviceId;
      const req = payload?.request;
      if (!targetId || !req) return;
      setDevices(prev =>
        prev.map(d => {
          if (d.id !== targetId) return d;
          const list = d.permissionRequests || [];
          const next = list.some(r => r.id === req.id)
            ? list.map(r => (r.id === req.id ? req : r))
            : [req, ...list];
          const pendingCount = next.filter(r => r.status === 'PENDING').length;
          const webPendingCount = next.filter(
            r => r.type === 'WEBSITE_ACCESS' && r.status === 'PENDING',
          ).length;
          return {
            ...d,
            permissionRequests: next,
            alertSummary: {
              ...d.alertSummary,
              unreadCount: pendingCount + (d.isActive ? 1 : 0),
              pendingRequestsCount: pendingCount,
            },
            ...(req.type === 'WEBSITE_ACCESS' && d.safeBrowsingSummary
              ? {
                  safeBrowsingSummary: {
                    ...d.safeBrowsingSummary,
                    pendingRequestsCount: webPendingCount,
                  },
                }
              : {}),
          };
        }),
      );
    };

    const onDeviceBound = () => loadDashboard(true);
    const onDeviceUnbound = (payload: { deviceId?: string }) => {
      if (payload?.deviceId) {
        setDevices(prev => prev.filter(d => d.id !== payload.deviceId));
      }
    };

    sock.on('connect', onConnect);
    sock.on('disconnect', onDisconnect);
    sock.on('family:sync', onFamilySync);
    sock.on('parent:apps_updated', onAppsUpdated);
    sock.on('parent:usage_synced', onUsageSynced);
    sock.on('device:status', onDeviceStatus);
    sock.on('parent:telemetry_updated', onTelemetry);
    sock.on('parent:device_lock_updated', onDeviceLock);
    sock.on('parent:safe_browsing_updated', onSafeBrowsingUpdated);
    sock.on('safe_browsing:history_logged', onSafeBrowsingHistory);
    sock.on('parent:permission_request', onPermissionRequest);
    sock.on('parent:permission_request_updated', onPermissionRequest);
    sock.on('parent:device_bound', onDeviceBound);
    sock.on('parent:device_unbound', onDeviceUnbound);

    return () => {
      sock.off('connect', onConnect);
      sock.off('disconnect', onDisconnect);
      sock.off('family:sync', onFamilySync);
      sock.off('parent:apps_updated', onAppsUpdated);
      sock.off('parent:usage_synced', onUsageSynced);
      sock.off('device:status', onDeviceStatus);
      sock.off('parent:telemetry_updated', onTelemetry);
      sock.off('parent:device_lock_updated', onDeviceLock);
      sock.off('parent:safe_browsing_updated', onSafeBrowsingUpdated);
      sock.off('safe_browsing:history_logged', onSafeBrowsingHistory);
      sock.off('parent:permission_request', onPermissionRequest);
      sock.off('parent:permission_request_updated', onPermissionRequest);
      sock.off('parent:device_bound', onDeviceBound);
      sock.off('parent:device_unbound', onDeviceUnbound);
    };
  }, [loadDashboard]);

  const selectedChild = useMemo(
    () => devices.find(d => d.id === selectedChildId) || devices[0],
    [devices, selectedChildId],
  );

  const screenTimeSummary = useMemo(() => {
    const secMap = selectedChild?.todayUsageSecondsByPackage || {};
    const minMap = selectedChild?.todayUsageByPackage || {};
    const keys = Array.from(new Set([...Object.keys(secMap), ...Object.keys(minMap)]));
    const entries = keys
      .map(pkg => ({
        pkg,
        secs: typeof secMap[pkg] === 'number' ? secMap[pkg] : (Number(minMap[pkg]) || 0) * 60,
      }))
      .filter(e => e.secs > 0)
      .sort((a, b) => b.secs - a.secs);
    const totalSecs = entries.reduce((sum, e) => sum + e.secs, 0);
    const top = entries[0];
    const topApp = top
      ? (selectedChild?.installedApps || []).find(a => a.packageName === top.pkg)
      : null;
    return {
      totalFormatted: formatDurationFromSeconds(totalSecs),
      activeAppsCount: entries.length,
      topAppName: topApp?.appName || top?.pkg || null,
      topAppFormatted: top ? formatDurationFromSeconds(top.secs) : null,
    };
  }, [selectedChild]);

  const pendingRequests = useMemo(
    () => (selectedChild?.permissionRequests || []).filter(r => r.status === 'PENDING'),
    [selectedChild],
  );

  const handleGeneratePairingCode = async () => {
    setAddChildOpen(true);
    setGeneratingCode(true);
    setPairingCode(null);
    try {
      const res = await apiClient.post('/binding/generate', {
        parentHardwareId: 'web-parent-portal',
      });
      setPairingCode(res.data?.code || res.data?.data?.code || null);
    } catch {
      setPairingCode(null);
    } finally {
      setGeneratingCode(false);
    }
  };

  const handleLockWithPin = async () => {
    if (!selectedChild || !/^\d{4,6}$/.test(pinInput.trim())) return;
    setTogglingLock(true);
    try {
      await apiClient.post(`/device/${selectedChild.id}/remote-controls`, {
        isLocked: true,
        lockPin: pinInput.trim(),
      });
      setDevices(prev =>
        prev.map(d =>
          d.id === selectedChild.id ? { ...d, isLocked: true, lockPin: pinInput.trim() } : d,
        ),
      );
      setPinModalOpen(false);
    } finally {
      setTogglingLock(false);
    }
  };

  const handleUnlockDevice = async () => {
    if (!selectedChild) return;
    setTogglingLock(true);
    try {
      await apiClient.post(`/device/${selectedChild.id}/remote-controls`, {
        isLocked: false,
      });
      setDevices(prev =>
        prev.map(d => (d.id === selectedChild.id ? { ...d, isLocked: false } : d)),
      );
      setPinModalOpen(false);
    } finally {
      setTogglingLock(false);
    }
  };

  const handleUnbind = async (child: ChildDevice) => {
    if (!confirm(`Unbind "${child.deviceName}" from your family?`)) return;
    setUnbindingId(child.id);
    try {
      await apiClient.delete(`/device/${child.id}/unbind`);
      setDevices(prev => prev.filter(d => d.id !== child.id));
    } finally {
      setUnbindingId(null);
    }
  };

  const handleLogout = async () => {
    try {
      await apiClient.post('/parent-auth/signout');
    } catch {
      // Proceed with local logout even if network is unavailable
    }
    disconnectParentSocket();
    clearStoredSession();
    router.replace('/signin');
  };

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: theme.screenBg }}>
      {/* Top Navbar */}
      <header
        className="sticky top-0 z-30 shadow-sm"
        style={{ backgroundColor: theme.primary, color: '#FFFFFF' }}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Child Selector */}
          <div className="relative">
            <button
              type="button"
              onClick={() => devices.length > 0 && setDropdownOpen(!dropdownOpen)}
              className="flex items-center gap-2.5 rounded-2xl bg-white/15 px-3 py-2 text-left hover:bg-white/20 transition cursor-pointer"
            >
              <div className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-white/20">
                <Smartphone className="h-5 w-5 text-white" />
                <span
                  className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white ${
                    selectedChild?.isActive ? 'bg-emerald-400' : 'bg-slate-400'
                  }`}
                />
              </div>
              <div>
                <div className="flex items-center gap-1.5 text-sm font-extrabold">
                  <span>{selectedChild?.deviceName || 'Parent Portal'}</span>
                  {devices.length > 1 && <ChevronDown className="h-4 w-4 opacity-80" />}
                </div>
                <div className="flex items-center gap-2 text-[11px] text-white/85">
                  <span>{selectedChild?.isActive ? 'Online' : 'Offline'}</span>
                  {selectedChild?.batteryLevel != null && (
                    <span className="flex items-center gap-0.5">
                      {selectedChild.isCharging ? (
                        <BatteryCharging className="h-3 w-3" />
                      ) : (
                        <Battery className="h-3 w-3" />
                      )}
                      {selectedChild.batteryLevel}%
                    </span>
                  )}
                  {selectedChild?.networkType && (
                    <span className="hidden sm:inline-flex items-center gap-0.5">
                      {selectedChild.networkType === 'WIFI' ? (
                        <Wifi className="h-3 w-3" />
                      ) : (
                        <Signal className="h-3 w-3" />
                      )}
                      {selectedChild.networkType}
                    </span>
                  )}
                </div>
              </div>
            </button>

            {dropdownOpen && devices.length > 0 && (
              <div
                className="absolute left-0 mt-2 w-64 rounded-2xl border p-2 shadow-xl z-40"
                style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
              >
                {devices.map(d => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setSelectedChildId(d.id);
                      setDropdownOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition cursor-pointer"
                    style={{
                      backgroundColor: d.id === selectedChild?.id ? theme.primarySoft : 'transparent',
                      color: theme.textPrimary,
                    }}
                  >
                    <span className="truncate">{d.deviceName}</span>
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        d.isActive ? 'bg-emerald-500' : 'bg-slate-400'
                      }`}
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Desktop Navigation Tabs */}
          <nav className="hidden md:flex items-center gap-1 rounded-2xl bg-white/15 p-1">
            {(
              [
                { key: 'device', label: t('tabDevice'), icon: Smartphone },
                { key: 'family', label: t('tabFamily'), icon: Users },
                { key: 'settings', label: t('tabSettings'), icon: Settings },
              ] as const
            ).map(tab => {
              const Icon = tab.icon;
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition cursor-pointer ${
                    active ? 'bg-white text-slate-900 shadow-sm' : 'text-white/90 hover:bg-white/10'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Right Live Status + Actions */}
          <div className="flex items-center gap-2">
            <div className="hidden sm:flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold">
              <span
                className={`h-2 w-2 rounded-full ${
                  syncing
                    ? 'bg-white animate-ping'
                    : isSocketConnected
                    ? 'bg-emerald-300'
                    : 'bg-amber-300'
                }`}
              />
              {syncing ? 'Syncing' : isSocketConnected ? 'Live' : 'Reconnecting'}
            </div>

            <button
              type="button"
              onClick={() => loadDashboard(false)}
              title="Refresh Dashboard"
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 transition cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            </button>

            {selectedChild && (
              <Link
                href={`/devices/${selectedChild.id}/alerts`}
                className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 transition"
              >
                <Bell className="h-4 w-4" />
                {pendingRequests.length > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[10px] font-extrabold">
                    {pendingRequests.length}
                  </span>
                )}
              </Link>
            )}

            <button
              type="button"
              onClick={handleGeneratePairingCode}
              className="flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-extrabold text-slate-900 shadow-sm hover:opacity-90 transition cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">Add Child</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-24 md:pb-10 sm:px-6">
        {activeTab === 'settings' ? (
          <div className="mx-auto max-w-2xl space-y-5">
            {/* Account Card */}
            <div
              className="rounded-2xl border p-5 flex items-center justify-between gap-4"
              style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
            >
              <div className="flex items-center gap-4">
                <div
                  className="flex h-12 w-12 items-center justify-center rounded-full text-lg font-extrabold"
                  style={{
                    backgroundColor: theme.primarySoft,
                    color: theme.primary,
                    border: `2px solid ${theme.primary}`,
                  }}
                >
                  {(parent?.name?.[0] || parent?.email?.[0] || 'P').toUpperCase()}
                </div>
                <div>
                  <h2 className="text-base font-extrabold" style={{ color: theme.textPrimary }}>
                    {parent?.name || 'Parent Account'}
                  </h2>
                  <p className="text-xs" style={{ color: theme.textSecondary }}>
                    {parent?.email || 'Active Session'}
                  </p>
                  <div className="mt-1.5 flex items-center gap-2">
                    <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-600">
                      Active Session
                    </span>
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                      style={{ backgroundColor: theme.primarySoft, color: theme.primary }}
                    >
                      {devices.length} {devices.length === 1 ? 'Child' : 'Children'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* 2x2 Theme Grid */}
            <div
              className="rounded-2xl border p-5"
              style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
            >
              <h3 className="text-sm font-extrabold" style={{ color: theme.textPrimary }}>
                {t('appearanceTheme')}
              </h3>
              <p className="text-xs mb-4" style={{ color: theme.textSecondary }}>
                Choose a dashboard color theme
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(Object.keys(DASHBOARD_THEMES) as ThemeKey[]).map(key => {
                  const item = DASHBOARD_THEMES[key];
                  const active = themeKey === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setThemeKey(key)}
                      className="rounded-xl border p-3.5 text-left transition cursor-pointer"
                      style={{
                        borderColor: active ? item.primary : theme.border,
                        backgroundColor: active ? theme.primarySoft : 'transparent',
                      }}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <span
                          className="h-6 w-6 rounded-full border-2 border-white shadow"
                          style={{ backgroundColor: item.primary }}
                        />
                        {active && (
                          <span
                            className="rounded-full px-2 py-0.5 text-[10px] font-extrabold text-white"
                            style={{ backgroundColor: item.primary }}
                          >
                            Active
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-bold" style={{ color: theme.textPrimary }}>
                        {item.name}
                      </div>
                      <div className="text-xs mt-0.5" style={{ color: theme.textSecondary }}>
                        {item.subtitle}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Language Card */}
            <div
              className="rounded-2xl border p-5"
              style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
            >
              <h3 className="text-sm font-extrabold mb-3" style={{ color: theme.textPrimary }}>
                {t('languageLabel')}
              </h3>
              <div className="grid grid-cols-2 gap-3">
                {(['en', 'bn'] as const).map(lang => {
                  const active = language === lang;
                  return (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setLanguage(lang)}
                      className="rounded-xl border py-2.5 text-sm font-bold transition cursor-pointer"
                      style={{
                        backgroundColor: active ? theme.primary : theme.primarySoft,
                        borderColor: active ? theme.primary : theme.border,
                        color: active ? '#FFFFFF' : theme.textPrimary,
                      }}
                    >
                      {lang === 'en' ? `🇺🇸 ${t('langEnglish')}` : `🇧🇩 ${t('langBangla')}`}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sign Out */}
            <button
              type="button"
              onClick={handleLogout}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-red-200 bg-red-500/10 py-3.5 text-sm font-extrabold text-red-600 hover:bg-red-500/15 transition cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
              {t('signOut')}
            </button>
          </div>
        ) : activeTab === 'family' ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-extrabold" style={{ color: theme.textPrimary }}>
                Connected Children ({devices.length})
              </h2>
              <button
                type="button"
                onClick={handleGeneratePairingCode}
                className="rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
                style={{ backgroundColor: theme.primary }}
              >
                {t('addChildDevice')}
              </button>
            </div>

            {devices.length === 0 ? (
              <div
                className="rounded-2xl border p-8 text-center"
                style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
              >
                <p className="text-base font-bold" style={{ color: theme.textPrimary }}>
                  No child devices linked yet
                </p>
                <p className="text-sm mt-1" style={{ color: theme.textSecondary }}>
                  Click &quot;+ Add Child Device&quot; to pair your child&apos;s Android phone.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {devices.map(child => {
                  const isSel = child.id === selectedChild?.id;
                  return (
                    <div
                      key={child.id}
                      className="rounded-2xl border p-5 flex items-center justify-between gap-4"
                      style={{
                        backgroundColor: theme.cardBg,
                        borderColor: isSel ? theme.primary : theme.border,
                      }}
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2.5 w-2.5 rounded-full ${
                              child.isActive ? 'bg-emerald-500' : 'bg-slate-400'
                            }`}
                          />
                          <h3 className="font-extrabold text-base" style={{ color: theme.textPrimary }}>
                            {child.deviceName}
                          </h3>
                        </div>
                        <p className="text-xs mt-1" style={{ color: theme.textSecondary }}>
                          {child.deviceModel || 'Android Device'} • {child.osVersion || 'Android'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedChildId(child.id);
                            setActiveTab('device');
                          }}
                          className="rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer"
                          style={{
                            backgroundColor: isSel ? theme.primary : theme.primarySoft,
                            color: isSel ? '#FFFFFF' : theme.primary,
                          }}
                        >
                          {isSel ? 'Selected' : 'Select'}
                        </button>
                        <button
                          type="button"
                          disabled={unbindingId === child.id}
                          onClick={() => handleUnbind(child)}
                          className="rounded-xl bg-red-50 px-3 py-1.5 text-xs font-bold text-red-600 hover:bg-red-100 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : loading && devices.length === 0 ? (
          <div
            className="rounded-3xl border p-10 text-center"
            style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
          >
            <div
              className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-t-transparent"
              style={{ borderColor: theme.primary, borderTopColor: 'transparent' }}
            />
            <p className="mt-4 text-base font-bold" style={{ color: theme.textPrimary }}>
              Syncing Parent Dashboard...
            </p>
            <p className="mt-1 text-sm" style={{ color: theme.textSecondary }}>
              Loading real-time screen time, alerts &amp; device controls
            </p>
          </div>
        ) : !selectedChild ? (
          <div
            className="rounded-3xl border p-10 text-center"
            style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
          >
            <p className="text-lg font-extrabold" style={{ color: theme.textPrimary }}>
              No child device linked yet
            </p>
            <p className="mt-1 text-sm" style={{ color: theme.textSecondary }}>
              Add a child device to view device alerts and manage apps.
            </p>
            <button
              type="button"
              onClick={handleGeneratePairingCode}
              className="mt-5 rounded-xl px-5 py-3 text-sm font-bold text-white cursor-pointer"
              style={{ backgroundColor: theme.primary }}
            >
              {t('addChildDevice')}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left Column: Summary, Screen Time & Alerts */}
            <div className="lg:col-span-5 space-y-5">
              {/* Device Overview Card */}
              <div
                className="rounded-2xl border p-5"
                style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        selectedChild.isActive
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${
                          selectedChild.isActive ? 'bg-emerald-500' : 'bg-slate-400'
                        }`}
                      />
                      {selectedChild.isActive ? 'Online' : 'Offline'}
                    </span>
                    <h2 className="mt-2 text-xl font-extrabold" style={{ color: theme.textPrimary }}>
                      {selectedChild.deviceName}
                    </h2>
                    <p className="text-xs" style={{ color: theme.textSecondary }}>
                      {selectedChild.deviceModel || 'Android Device'} •{' '}
                      {selectedChild.isDeviceOwner ? 'Device Owner Protected' : 'Standard Mode'}
                    </p>
                  </div>
                  <Link
                    href={`/devices/${selectedChild.id}/meta`}
                    className="rounded-xl px-3 py-1.5 text-xs font-bold"
                    style={{ backgroundColor: theme.primarySoft, color: theme.primary }}
                  >
                    Device Info
                  </Link>
                </div>

                {/* Today's Screen Time */}
                <div
                  className="mt-4 rounded-xl p-4"
                  style={{ backgroundColor: theme.primarySoft }}
                >
                  <div className="text-xs font-bold" style={{ color: theme.textSecondary }}>
                    {t('totalScreenTimeToday')}
                  </div>
                  <div className="mt-1 flex items-baseline justify-between">
                    <span className="text-2xl font-extrabold" style={{ color: theme.primary }}>
                      {screenTimeSummary.totalFormatted}
                    </span>
                    <span className="text-xs font-semibold" style={{ color: theme.textSecondary }}>
                      {screenTimeSummary.activeAppsCount} apps used
                    </span>
                  </div>
                  {screenTimeSummary.topAppName && (
                    <div className="mt-1 text-xs font-medium" style={{ color: theme.textSecondary }}>
                      Top: <strong style={{ color: theme.textPrimary }}>{screenTimeSummary.topAppName}</strong> (
                      {screenTimeSummary.topAppFormatted})
                    </div>
                  )}
                </div>
              </div>

              {/* Device Alerts Card */}
              <Link
                href={`/devices/${selectedChild.id}/alerts`}
                className="block rounded-2xl border p-5 transition hover:shadow-md"
                style={{
                  backgroundColor: theme.cardBg,
                  borderColor: pendingRequests.length > 0 ? '#EF4444' : theme.border,
                }}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-50 text-red-600">
                      <Bell className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-extrabold" style={{ color: theme.textPrimary }}>
                        {t('deviceAlerts')}
                      </h3>
                      <p className="text-xs" style={{ color: theme.textSecondary }}>
                        {pendingRequests.length > 0
                          ? `${pendingRequests.length} pending request(s) waiting`
                          : 'No pending permission requests'}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-5 w-5" style={{ color: theme.textSecondary }} />
                </div>
              </Link>
            </div>

            {/* Right Column: Controls, Content Safety & Safe Browsing */}
            <div className="lg:col-span-7 space-y-5">
              {/* Screen Time & Apps */}
              <div
                className="rounded-2xl border p-5"
                style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
              >
                <h3 className="text-sm font-extrabold mb-3" style={{ color: theme.textPrimary }}>
                  {t('screenTimeApps')}
                </h3>
                <div className="divide-y" style={{ borderColor: theme.border }}>
                  <button
                    type="button"
                    onClick={() => {
                      setPinInput(selectedChild.lockPin || '');
                      setPinModalOpen(true);
                    }}
                    className="flex w-full items-center justify-between py-3 text-left cursor-pointer hover:opacity-80"
                  >
                    <div className="flex items-center gap-3">
                      {selectedChild.isLocked ? (
                        <Lock className="h-5 w-5 text-red-600" />
                      ) : (
                        <Unlock className="h-5 w-5 text-emerald-600" />
                      )}
                      <div>
                        <div className="text-sm font-bold" style={{ color: theme.textPrimary }}>
                          {t('instantBlock')}
                        </div>
                        <div className="text-xs" style={{ color: theme.textSecondary }}>
                          {selectedChild.isLocked ? 'Device is Locked 🔒' : 'Tap to lock device with PIN'}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                        selectedChild.isLocked
                          ? 'bg-red-50 text-red-600'
                          : 'bg-emerald-50 text-emerald-600'
                      }`}
                    >
                      {selectedChild.isLocked ? 'Locked' : 'Unlocked'}
                    </span>
                  </button>

                  <Link
                    href={`/devices/${selectedChild.id}/limits`}
                    className="flex items-center justify-between py-3 hover:opacity-80"
                  >
                    <div className="flex items-center gap-3">
                      <Clock className="h-5 w-5 text-blue-600" />
                      <div>
                        <div className="text-sm font-bold" style={{ color: theme.textPrimary }}>
                          {t('downtimeAppLimits')}
                        </div>
                        <div className="text-xs" style={{ color: theme.textSecondary }}>
                          {(selectedChild.appLimitRules || []).length} active rules
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4" style={{ color: theme.textSecondary }} />
                  </Link>

                  <Link
                    href={`/devices/${selectedChild.id}/apps`}
                    className="flex items-center justify-between py-3 hover:opacity-80"
                  >
                    <div className="flex items-center gap-3">
                      <Package className="h-5 w-5 text-indigo-600" />
                      <div>
                        <div className="text-sm font-bold" style={{ color: theme.textPrimary }}>
                          {t('appManagement')}
                        </div>
                        <div className="text-xs" style={{ color: theme.textSecondary }}>
                          {selectedChild.appSummary?.installed ?? 0} installed •{' '}
                          {selectedChild.appSummary?.blocked ?? 0} blocked
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4" style={{ color: theme.textSecondary }} />
                  </Link>

                  <Link
                    href={`/devices/${selectedChild.id}/install-protection`}
                    className="flex items-center justify-between py-3 hover:opacity-80"
                  >
                    <div className="flex items-center gap-3">
                      <Shield className="h-5 w-5 text-amber-600" />
                      <div>
                        <div className="text-sm font-bold" style={{ color: theme.textPrimary }}>
                          {t('installUninstallProtection')}
                        </div>
                        <div className="text-xs" style={{ color: theme.textSecondary }}>
                          Install: {selectedChild.installMode || 'BLOCK_ALL'} • Uninstall:{' '}
                          {selectedChild.uninstallMode || 'BLOCK_ALL'}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4" style={{ color: theme.textSecondary }} />
                  </Link>
                </div>
              </div>

              {/* Content Safety */}
              <div
                className="rounded-2xl border p-5"
                style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
              >
                <h3 className="text-sm font-extrabold mb-2" style={{ color: theme.textPrimary }}>
                  {t('contentSafety')}
                </h3>
                <Link
                  href={`/devices/${selectedChild.id}/calls-sms`}
                  className="flex items-center justify-between py-2 hover:opacity-80"
                >
                  <div className="flex items-center gap-3">
                    <Phone className="h-5 w-5 text-red-600" />
                    <span className="text-sm font-bold" style={{ color: theme.textPrimary }}>
                      {t('callsSmsMonitoring')}
                    </span>
                  </div>
                  <ChevronRight className="h-4 w-4" style={{ color: theme.textSecondary }} />
                </Link>
              </div>

              {/* Safe Browsing */}
              <div
                className="rounded-2xl border p-5"
                style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
              >
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-extrabold" style={{ color: theme.textPrimary }}>
                    {t('safeBrowsing')}
                  </h3>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                    Protected
                  </span>
                </div>

                {/* Live 4-stat strip */}
                <div
                  className="grid grid-cols-4 gap-2 rounded-xl border p-3 text-center mb-3"
                  style={{ borderColor: theme.border }}
                >
                  <div>
                    <div className="text-base font-extrabold text-red-600">
                      {selectedChild.safeBrowsingSummary?.blockedDomainsCount ?? 0}
                    </div>
                    <div className="text-[11px]" style={{ color: theme.textSecondary }}>
                      Blocked
                    </div>
                  </div>
                  <div>
                    <div className="text-base font-extrabold text-emerald-600">
                      {selectedChild.safeBrowsingSummary?.allowedDomainsCount ?? 0}
                    </div>
                    <div className="text-[11px]" style={{ color: theme.textSecondary }}>
                      Allowed
                    </div>
                  </div>
                  <div>
                    <div className="text-base font-extrabold text-amber-600">
                      {selectedChild.safeBrowsingSummary?.blockedHistoryCount ?? 0}
                    </div>
                    <div className="text-[11px]" style={{ color: theme.textSecondary }}>
                      Hits Blocked
                    </div>
                  </div>
                  <div>
                    <div className="text-base font-extrabold text-blue-600">
                      {selectedChild.safeBrowsingSummary?.pendingRequestsCount ?? 0}
                    </div>
                    <div className="text-[11px]" style={{ color: theme.textSecondary }}>
                      Requests
                    </div>
                  </div>
                </div>

                <div className="divide-y" style={{ borderColor: theme.border }}>
                  <Link
                    href={`/devices/${selectedChild.id}/websites`}
                    className="flex items-center justify-between py-2.5 hover:opacity-80"
                  >
                    <div className="flex items-center gap-3">
                      <Globe className="h-5 w-5 text-blue-600" />
                      <span className="text-sm font-bold" style={{ color: theme.textPrimary }}>
                        {t('websiteRestrictions')}
                      </span>
                    </div>
                    <ChevronRight className="h-4 w-4" style={{ color: theme.textSecondary }} />
                  </Link>
                  <Link
                    href={`/devices/${selectedChild.id}/history`}
                    className="flex items-center justify-between py-2.5 hover:opacity-80"
                  >
                    <div className="flex items-center gap-3">
                      <History className="h-5 w-5 text-purple-600" />
                      <span className="text-sm font-bold" style={{ color: theme.textPrimary }}>
                        {t('browsingHistory')}
                      </span>
                    </div>
                    <ChevronRight className="h-4 w-4" style={{ color: theme.textSecondary }} />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Mobile Bottom Tab Bar */}
      <nav
        className="fixed bottom-0 left-0 right-0 z-30 flex md:hidden border-t"
        style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
      >
        {(
          [
            { key: 'device', label: t('tabDevice'), icon: Smartphone },
            { key: 'family', label: t('tabFamily'), icon: Users },
            { key: 'settings', label: t('tabSettings'), icon: Settings },
          ] as const
        ).map(tab => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className="flex flex-1 flex-col items-center justify-center py-2.5 text-xs font-bold cursor-pointer"
              style={{ color: active ? theme.primary : theme.textSecondary }}
            >
              <Icon className="h-5 w-5 mb-0.5" />
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* PIN Lock Modal */}
      {pinModalOpen && selectedChild && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            className="w-full max-w-sm rounded-3xl p-6 shadow-2xl"
            style={{ backgroundColor: theme.cardBg }}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-extrabold" style={{ color: theme.textPrimary }}>
                {selectedChild.isLocked ? 'Unlock Child Device' : 'Lock Device with PIN'}
              </h3>
              <button
                type="button"
                onClick={() => setPinModalOpen(false)}
                className="cursor-pointer"
                style={{ color: theme.textSecondary }}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={pinInput}
              onChange={e => setPinInput(e.target.value.replace(/\D/g, ''))}
              placeholder="Enter 4-6 digit PIN"
              className="w-full rounded-xl border px-4 py-3 text-center text-xl font-extrabold tracking-widest outline-none"
              style={{ borderColor: theme.border, color: theme.textPrimary }}
            />
            <div className="mt-4 flex gap-2">
              {selectedChild.isLocked && (
                <button
                  type="button"
                  disabled={togglingLock}
                  onClick={handleUnlockDevice}
                  className="flex-1 rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white cursor-pointer"
                >
                  Unlock
                </button>
              )}
              <button
                type="button"
                disabled={togglingLock || pinInput.length < 4}
                onClick={handleLockWithPin}
                className="flex-1 rounded-xl py-3 text-sm font-bold text-white disabled:opacity-50 cursor-pointer"
                style={{ backgroundColor: theme.primary }}
              >
                {togglingLock ? 'Saving...' : selectedChild.isLocked ? 'Update PIN' : 'Lock Now'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Child Pairing Modal */}
      {addChildOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            className="w-full max-w-sm rounded-3xl p-6 text-center shadow-2xl"
            style={{ backgroundColor: theme.cardBg }}
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-extrabold" style={{ color: theme.textPrimary }}>
                Pair Child Device
              </h3>
              <button
                type="button"
                onClick={() => setAddChildOpen(false)}
                className="cursor-pointer"
                style={{ color: theme.textSecondary }}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs mb-4" style={{ color: theme.textSecondary }}>
              Enter this pairing code inside the Child App&apos;s Join Family screen:
            </p>
            {generatingCode ? (
              <div className="py-6 text-sm font-bold" style={{ color: theme.primary }}>
                Generating code...
              </div>
            ) : pairingCode ? (
              <div
                className="flex items-center justify-center gap-3 rounded-2xl border py-4 px-5"
                style={{ borderColor: theme.border, backgroundColor: theme.primarySoft }}
              >
                <span className="text-3xl font-black tracking-[0.25em]" style={{ color: theme.primary }}>
                  {pairingCode}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(pairingCode);
                    setCopiedCode(true);
                    setTimeout(() => setCopiedCode(false), 1500);
                  }}
                  className="cursor-pointer"
                  style={{ color: theme.primary }}
                >
                  {copiedCode ? <Check className="h-5 w-5" /> : <Copy className="h-5 w-5" />}
                </button>
              </div>
            ) : (
              <p className="py-4 text-sm text-red-600">Could not generate pairing code.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
