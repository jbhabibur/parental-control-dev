'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Trash2, Plus } from 'lucide-react';
import apiClient from '@/lib/api';
import { connectParentSocket, getParentSocket } from '@/lib/socket';
import { useAppTheme } from '@/lib/theme';
import { AppItem } from '@/lib/types';
import PageHeader from '@/components/PageHeader';

export default function AppLimitsPage() {
  const { id } = useParams<{ id: string }>();
  const { theme } = useAppTheme();

  const [rules, setRules] = useState<any[]>([]);
  const [apps, setApps] = useState<AppItem[]>([]);
  const [blockedPkgs, setBlockedPkgs] = useState<string[]>([]);
  const [alwaysPkgs, setAlwaysPkgs] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isSocketConnected, setIsSocketConnected] = useState(false);

  const [remark, setRemark] = useState('');
  const [limitType, setLimitType] = useState<'TOTAL_TIME' | 'INDIVIDUAL_TIME' | 'DOWNTIME'>('TOTAL_TIME');
  const [totalMinutes, setTotalMinutes] = useState(60);
  const [downtimeStart, setDowntimeStart] = useState('10:00 PM');
  const [downtimeEnd, setDowntimeEnd] = useState('07:00 AM');
  const [selectedPkgs, setSelectedPkgs] = useState<string[]>([]);

  const fetchLimits = useCallback(async (silent = false) => {
    if (!id) return;
    if (!silent) setLoading(true);
    try {
      const res = await apiClient.get(`/app-management/${id}/limits`);
      const d = res.data?.data;
      if (d) {
        setRules(Array.isArray(d.rules) ? d.rules : []);
        setApps(Array.isArray(d.installedApps) ? d.installedApps.filter((a: AppItem) => !a.isSystemApp) : []);
        setBlockedPkgs(Array.isArray(d.blockedPackages) ? d.blockedPackages : []);
        setAlwaysPkgs(Array.isArray(d.alwaysAllowedPackages) ? d.alwaysAllowedPackages : []);
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchLimits();
    connectParentSocket();
    const sock = getParentSocket();
    setIsSocketConnected(sock.connected);
    const onConnect = () => setIsSocketConnected(true);
    const onDisconnect = () => setIsSocketConnected(false);
    const onUpdate = (p: any) => {
      if (!p?.deviceId || p.deviceId === id) fetchLimits(true);
    };
    sock.on('connect', onConnect);
    sock.on('disconnect', onDisconnect);
    sock.on('parent:apps_updated', onUpdate);
    sock.on('APP_LIMIT_UPSERTED', onUpdate);
    sock.on('APP_LIMIT_DELETED', onUpdate);
    return () => {
      sock.off('connect', onConnect);
      sock.off('disconnect', onDisconnect);
      sock.off('parent:apps_updated', onUpdate);
      sock.off('APP_LIMIT_UPSERTED', onUpdate);
      sock.off('APP_LIMIT_DELETED', onUpdate);
    };
  }, [id, fetchLimits]);

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedPkgs.length === 0) return;
    setSaving(true);
    try {
      await apiClient.post(`/app-management/${id}/limits`, {
        remark: remark.trim() || `${limitType} Rule`,
        limitType,
        dayPreset: 'EVERY_DAY',
        customDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        totalMinutes,
        individualLimits: Object.fromEntries(selectedPkgs.map(p => [p, totalMinutes])),
        downtimeStart,
        downtimeEnd,
        targetPackages: selectedPkgs,
        isActive: true,
      });
      setRemark('');
      setSelectedPkgs([]);
      await fetchLimits(true);
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (rule: any) => {
    await apiClient.patch(`/app-management/${id}/limits/${rule.id}/toggle`, {
      isActive: rule.isActive === false,
    });
    await fetchLimits(true);
  };

  const handleDelete = async (ruleId: string) => {
    await apiClient.delete(`/app-management/${id}/limits/${ruleId}`);
    await fetchLimits(true);
  };

  const eligibleApps = apps.filter(
    a => !blockedPkgs.includes(a.packageName) && !alwaysPkgs.includes(a.packageName),
  );

  return (
    <div className="min-h-screen" style={{ backgroundColor: theme.screenBg }}>
      <PageHeader
        title="App Limits & Schedules"
        subtitle={`${rules.length} configured rules`}
        isSocketConnected={isSocketConnected}
        syncing={loading}
        onRefresh={() => fetchLimits(false)}
      />
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Create Rule Form */}
        <form
          onSubmit={handleSaveRule}
          className="lg:col-span-5 rounded-2xl border p-5 space-y-4 h-fit"
          style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
        >
          <h2 className="text-base font-extrabold" style={{ color: theme.textPrimary }}>
            Create New Limit Rule
          </h2>
          <input
            type="text"
            value={remark}
            onChange={e => setRemark(e.target.value)}
            placeholder="Rule name (e.g. Study Time)"
            className="w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
            style={{ borderColor: theme.border, color: theme.textPrimary }}
          />
          <div className="grid grid-cols-3 gap-2">
            {(['TOTAL_TIME', 'INDIVIDUAL_TIME', 'DOWNTIME'] as const).map(lt => (
              <button
                key={lt}
                type="button"
                onClick={() => setLimitType(lt)}
                className="rounded-xl border py-2 text-xs font-bold cursor-pointer"
                style={{
                  backgroundColor: limitType === lt ? theme.primary : 'transparent',
                  borderColor: limitType === lt ? theme.primary : theme.border,
                  color: limitType === lt ? '#FFFFFF' : theme.textPrimary,
                }}
              >
                {lt === 'TOTAL_TIME' ? 'Total' : lt === 'INDIVIDUAL_TIME' ? 'Per App' : 'Downtime'}
              </button>
            ))}
          </div>

          {limitType !== 'DOWNTIME' ? (
            <div>
              <label className="block text-xs font-bold mb-1.5" style={{ color: theme.textSecondary }}>
                Daily Limit (Minutes)
              </label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {[1, 15, 30, 60, 120].map(m => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setTotalMinutes(m)}
                    className="rounded-lg border px-2.5 py-1 text-xs font-bold cursor-pointer"
                    style={{
                      backgroundColor: totalMinutes === m ? theme.primary : theme.primarySoft,
                      borderColor: theme.border,
                      color: totalMinutes === m ? '#FFFFFF' : theme.primary,
                    }}
                  >
                    {m}m
                  </button>
                ))}
              </div>
              <input
                type="number"
                min={1}
                max={1440}
                value={totalMinutes}
                onChange={e => setTotalMinutes(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-xl border px-3.5 py-2 text-sm outline-none"
                style={{ borderColor: theme.border, color: theme.textPrimary }}
              />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                value={downtimeStart}
                onChange={e => setDowntimeStart(e.target.value)}
                placeholder="10:00 PM"
                className="rounded-xl border px-3 py-2 text-sm outline-none"
                style={{ borderColor: theme.border, color: theme.textPrimary }}
              />
              <input
                type="text"
                value={downtimeEnd}
                onChange={e => setDowntimeEnd(e.target.value)}
                placeholder="07:00 AM"
                className="rounded-xl border px-3 py-2 text-sm outline-none"
                style={{ borderColor: theme.border, color: theme.textPrimary }}
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-bold mb-1.5" style={{ color: theme.textSecondary }}>
              Select Eligible Apps ({selectedPkgs.length} selected)
            </label>
            <div className="max-h-52 overflow-y-auto space-y-1 rounded-xl border p-2" style={{ borderColor: theme.border }}>
              {eligibleApps.map(app => {
                const checked = selectedPkgs.includes(app.packageName);
                return (
                  <label
                    key={app.packageName}
                    className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs font-semibold cursor-pointer hover:bg-slate-50"
                    style={{ color: theme.textPrimary }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedPkgs(prev =>
                          checked ? prev.filter(p => p !== app.packageName) : [...prev, app.packageName],
                        )
                      }
                    />
                    <span className="truncate">{app.appName}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={saving || selectedPkgs.length === 0}
            className="flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold text-white disabled:opacity-50 cursor-pointer"
            style={{ backgroundColor: theme.primary }}
          >
            <Plus className="h-4 w-4" />
            {saving ? 'Saving Rule...' : 'Save Limit Rule'}
          </button>
        </form>

        {/* Active Rules List */}
        <div className="lg:col-span-7 space-y-3">
          {rules.length === 0 ? (
            <div
              className="rounded-2xl border p-8 text-center text-sm"
              style={{ backgroundColor: theme.cardBg, borderColor: theme.border, color: theme.textSecondary }}
            >
              No app limit rules configured yet.
            </div>
          ) : (
            rules.map(rule => (
              <div
                key={rule.id}
                className="rounded-2xl border p-4 flex items-center justify-between gap-4"
                style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
              >
                <div>
                  <h3 className="text-sm font-extrabold" style={{ color: theme.textPrimary }}>
                    {rule.remark || rule.limitType}
                  </h3>
                  <p className="text-xs mt-0.5" style={{ color: theme.textSecondary }}>
                    {rule.limitType === 'DOWNTIME'
                      ? `Downtime: ${rule.downtimeStart} – ${rule.downtimeEnd}`
                      : `${rule.limitType} • ${rule.totalMinutes}m`}{' '}
                    • {(rule.targetPackages || []).length} apps
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggle(rule)}
                    className={`rounded-full px-3 py-1 text-xs font-bold cursor-pointer ${
                      rule.isActive !== false ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {rule.isActive !== false ? 'Active' : 'Paused'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(rule.id)}
                    className="rounded-xl bg-red-50 p-2 text-red-600 hover:bg-red-100 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </main>
    </div>
  );
}
