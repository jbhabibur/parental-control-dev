'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import apiClient from '@/lib/api';
import { connectParentSocket, getParentSocket } from '@/lib/socket';
import { useAppTheme } from '@/lib/theme';
import PageHeader from '@/components/PageHeader';

const formatDurationFromSeconds = (totalSecs: number) => {
  const safe = Math.max(0, Math.round(totalSecs || 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return s > 0 ? `${h}h ${m}m ${s}s` : `${h}h ${m}m`;
  if (m > 0) return s > 0 ? `${m}m ${s}s` : `${m}m`;
  return `${s}s`;
};

export default function AppDetailUsagePage() {
  const { id, pkg } = useParams<{ id: string; pkg: string }>();
  const searchParams = useSearchParams();
  const decodedPkg = decodeURIComponent(pkg || '');
  const appName = searchParams.get('name') || decodedPkg;
  const { theme } = useAppTheme();

  const [range, setRange] = useState<'TODAY' | 'YESTERDAY' | '7D' | '30D'>('TODAY');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [isSocketConnected, setIsSocketConnected] = useState(false);

  const fetchUsage = useCallback(async (silent = false) => {
    if (!id || !decodedPkg) return;
    if (!silent) setLoading(true);
    try {
      const today = new Date();
      if (range === 'YESTERDAY') today.setDate(today.getDate() - 1);
      const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const res = await apiClient.get(
        `/app-management/${id}/usage/${encodeURIComponent(decodedPkg)}`,
        { params: { date: dateStr, range } },
      );
      if (res.data?.data) setData(res.data.data);
    } finally {
      setLoading(false);
    }
  }, [id, decodedPkg, range]);

  useEffect(() => {
    fetchUsage();
    connectParentSocket();
    const sock = getParentSocket();
    setIsSocketConnected(sock.connected);
    const onConnect = () => setIsSocketConnected(true);
    const onDisconnect = () => setIsSocketConnected(false);
    const onUsageSynced = (p: any) => {
      if (p?.deviceId === id && range === 'TODAY') {
        fetchUsage(true);
      }
    };
    sock.on('connect', onConnect);
    sock.on('disconnect', onDisconnect);
    sock.on('parent:usage_synced', onUsageSynced);
    return () => {
      sock.off('connect', onConnect);
      sock.off('disconnect', onDisconnect);
      sock.off('parent:usage_synced', onUsageSynced);
    };
  }, [id, range, fetchUsage]);

  return (
    <div className="min-h-screen" style={{ backgroundColor: theme.screenBg }}>
      <PageHeader
        title={appName}
        subtitle={decodedPkg}
        backHref={`/devices/${id}/apps`}
        isSocketConnected={isSocketConnected}
        syncing={loading}
        onRefresh={() => fetchUsage(false)}
      />
      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 space-y-5">
        <div className="flex gap-2">
          {(['TODAY', 'YESTERDAY', '7D', '30D'] as const).map(r => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className="rounded-xl border px-4 py-2 text-xs font-bold cursor-pointer"
              style={{
                backgroundColor: range === r ? theme.primary : theme.cardBg,
                borderColor: range === r ? theme.primary : theme.border,
                color: range === r ? '#FFFFFF' : theme.textPrimary,
              }}
            >
              {r}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-2xl border p-4" style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}>
            <div className="text-xs font-bold" style={{ color: theme.textSecondary }}>Total Usage</div>
            <div className="mt-1 text-2xl font-extrabold" style={{ color: theme.primary }}>
              {formatDurationFromSeconds(data?.totalSeconds ?? (data?.totalMinutes ?? 0) * 60)}
            </div>
          </div>
          <div className="rounded-2xl border p-4" style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}>
            <div className="text-xs font-bold" style={{ color: theme.textSecondary }}>Sessions</div>
            <div className="mt-1 text-2xl font-extrabold" style={{ color: theme.textPrimary }}>
              {data?.launchCount ?? 0}
            </div>
          </div>
          <div className="rounded-2xl border p-4" style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}>
            <div className="text-xs font-bold" style={{ color: theme.textSecondary }}>Daily Average</div>
            <div className="mt-1 text-2xl font-extrabold" style={{ color: theme.textPrimary }}>
              {data?.dailyAverageMinutes ?? 0}m
            </div>
          </div>
        </div>

        <div className="rounded-2xl border p-5" style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}>
          <h2 className="text-sm font-extrabold mb-3" style={{ color: theme.textPrimary }}>
            Usage Timeline Sessions ({(data?.sessions || []).length})
          </h2>
          {(data?.sessions || []).length === 0 ? (
            <p className="text-sm" style={{ color: theme.textSecondary }}>No usage sessions recorded for this period.</p>
          ) : (
            <div className="divide-y" style={{ borderColor: theme.border }}>
              {data.sessions.map((s: any) => (
                <div key={s.id} className="flex items-center justify-between py-2.5 text-sm">
                  <span style={{ color: theme.textSecondary }}>
                    {s.startTime} → {s.endTime}
                  </span>
                  <span className="font-bold" style={{ color: theme.primary }}>
                    {s.durationSeconds != null
                      ? formatDurationFromSeconds(s.durationSeconds)
                      : `${s.durationMinutes}m`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
