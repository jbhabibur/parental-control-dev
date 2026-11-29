'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Search, Shield, Ban, CheckCircle, Clock } from 'lucide-react';
import apiClient from '@/lib/api';
import { connectParentSocket, getParentSocket } from '@/lib/socket';
import { useAppTheme } from '@/lib/theme';
import { AppItem } from '@/lib/types';
import PageHeader from '@/components/PageHeader';

export default function AppManagementPage() {
  const { id } = useParams<{ id: string }>();
  const { theme } = useAppTheme();

  const [apps, setApps] = useState<AppItem[]>([]);
  const [blockedPkgs, setBlockedPkgs] = useState<string[]>([]);
  const [alwaysAllowedPkgs, setAlwaysAllowedPkgs] = useState<string[]>([]);
  const [limitedPkgs, setLimitedPkgs] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'ALL' | 'BLOCKED' | 'ALWAYS' | 'LIMITED'>('ALL');
  const [loading, setLoading] = useState(true);
  const [updatingPkg, setUpdatingPkg] = useState<string | null>(null);
  const [isSocketConnected, setIsSocketConnected] = useState(false);

  const fetchApps = useCallback(async (silent = false) => {
    if (!id) return;
    if (!silent) setLoading(true);
    try {
      const res = await apiClient.get(`/app-management/${id}`);
      const d = res.data?.data;
      if (d) {
        setApps(Array.isArray(d.apps) ? d.apps : []);
        setBlockedPkgs(Array.isArray(d.blockedPackages) ? d.blockedPackages : []);
        setAlwaysAllowedPkgs(Array.isArray(d.alwaysAllowedPackages) ? d.alwaysAllowedPackages : []);
        setLimitedPkgs(Array.isArray(d.limitedPackages) ? d.limitedPackages : []);
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchApps();
    connectParentSocket();
    const sock = getParentSocket();
    setIsSocketConnected(sock.connected);
    const onConnect = () => setIsSocketConnected(true);
    const onDisconnect = () => setIsSocketConnected(false);
    const onAppsUpdated = (p: any) => {
      if (p?.deviceId !== id) return;
      if (Array.isArray(p.installedApps)) setApps(p.installedApps);
      if (Array.isArray(p.blockedPackages)) setBlockedPkgs(p.blockedPackages);
      if (Array.isArray(p.alwaysAllowedPackages)) setAlwaysAllowedPkgs(p.alwaysAllowedPackages);
      if (Array.isArray(p.limitedPackages)) setLimitedPkgs(p.limitedPackages);
    };
    sock.on('connect', onConnect);
    sock.on('disconnect', onDisconnect);
    sock.on('parent:apps_updated', onAppsUpdated);
    return () => {
      sock.off('connect', onConnect);
      sock.off('disconnect', onDisconnect);
      sock.off('parent:apps_updated', onAppsUpdated);
    };
  }, [id, fetchApps]);

  const handleAction = async (pkg: string, action: 'BLOCK' | 'UNBLOCK' | 'ADD_ALWAYS_ALLOWED' | 'REMOVE_ALWAYS_ALLOWED') => {
    setUpdatingPkg(pkg);
    try {
      await apiClient.patch(`/app-management/${id}/app/${encodeURIComponent(pkg)}/policy`, { action });
      await fetchApps(true);
    } finally {
      setUpdatingPkg(null);
    }
  };

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return apps
      .filter(a => !a.isSystemApp)
      .filter(a => {
        if (filter === 'BLOCKED') return blockedPkgs.includes(a.packageName);
        if (filter === 'ALWAYS') return alwaysAllowedPkgs.includes(a.packageName);
        if (filter === 'LIMITED') return limitedPkgs.includes(a.packageName);
        return true;
      })
      .filter(a => !q || a.appName.toLowerCase().includes(q) || a.packageName.toLowerCase().includes(q));
  }, [apps, search, filter, blockedPkgs, alwaysAllowedPkgs, limitedPkgs]);

  return (
    <div className="min-h-screen" style={{ backgroundColor: theme.screenBg }}>
      <PageHeader
        title="App Management"
        subtitle={`${apps.filter(a => !a.isSystemApp).length} user apps`}
        isSocketConnected={isSocketConnected}
        syncing={loading}
        onRefresh={() => fetchApps(false)}
      />
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search apps by name or package..."
              className="w-full rounded-xl border pl-10 pr-4 py-2.5 text-sm outline-none"
              style={{ backgroundColor: theme.cardBg, borderColor: theme.border, color: theme.textPrimary }}
            />
          </div>
          <div className="flex gap-2 overflow-x-auto">
            {(['ALL', 'BLOCKED', 'ALWAYS', 'LIMITED'] as const).map(f => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className="rounded-xl border px-3.5 py-2 text-xs font-bold shrink-0 cursor-pointer"
                style={{
                  backgroundColor: filter === f ? theme.primary : theme.cardBg,
                  borderColor: filter === f ? theme.primary : theme.border,
                  color: filter === f ? '#FFFFFF' : theme.textPrimary,
                }}
              >
                {f === 'ALL' ? 'All' : f === 'BLOCKED' ? 'Blocked' : f === 'ALWAYS' ? 'Always Allowed' : 'Limited'}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredApps.map(app => {
            const isBlocked = blockedPkgs.includes(app.packageName);
            const isAlways = alwaysAllowedPkgs.includes(app.packageName);
            const isLimited = limitedPkgs.includes(app.packageName);
            const busy = updatingPkg === app.packageName;
            return (
              <div
                key={app.packageName}
                className="rounded-2xl border p-4 flex items-center justify-between gap-3"
                style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
              >
                <Link
                  href={`/devices/${id}/usage/${encodeURIComponent(app.packageName)}?name=${encodeURIComponent(app.appName)}`}
                  className="flex items-center gap-3 min-w-0 flex-1 hover:opacity-80"
                >
                  {app.appIconUrl ? (
                    <img
                      src={app.appIconUrl.startsWith('http') ? app.appIconUrl : `data:image/png;base64,${app.appIconUrl}`}
                      alt={app.appName}
                      className="h-10 w-10 rounded-xl object-cover shrink-0"
                    />
                  ) : (
                    <div
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-extrabold"
                      style={{ backgroundColor: theme.primarySoft, color: theme.primary }}
                    >
                      {app.appName.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold" style={{ color: theme.textPrimary }}>
                      {app.appName}
                    </div>
                    <div className="truncate text-[11px]" style={{ color: theme.textSecondary }}>
                      {app.packageName}
                    </div>
                    <div className="mt-1 flex gap-1.5">
                      {isAlways && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                          <CheckCircle className="h-3 w-3" /> Always Allowed
                        </span>
                      )}
                      {isBlocked && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700">
                          <Ban className="h-3 w-3" /> Blocked
                        </span>
                      )}
                      {isLimited && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700">
                          <Clock className="h-3 w-3" /> Limited
                        </span>
                      )}
                    </div>
                  </div>
                </Link>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleAction(app.packageName, isAlways ? 'REMOVE_ALWAYS_ALLOWED' : 'ADD_ALWAYS_ALLOWED')}
                    className="rounded-xl border px-2.5 py-1.5 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                    style={{
                      borderColor: theme.border,
                      backgroundColor: isAlways ? '#DCFCE7' : theme.primarySoft,
                      color: isAlways ? '#15803D' : theme.primary,
                    }}
                    title="Always Allowed"
                  >
                    <Shield className="h-3.5 w-3.5" />
                  </button>
                  {!isAlways && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleAction(app.packageName, isBlocked ? 'UNBLOCK' : 'BLOCK')}
                      className={`rounded-xl px-3 py-1.5 text-xs font-bold text-white cursor-pointer disabled:opacity-50 ${
                        isBlocked ? 'bg-emerald-600' : 'bg-red-600'
                      }`}
                    >
                      {busy ? '...' : isBlocked ? 'Unblock' : 'Block'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </main>
    </div>
  );
}
