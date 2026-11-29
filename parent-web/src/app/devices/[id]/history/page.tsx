'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import apiClient from '@/lib/api';
import { connectParentSocket, getParentSocket } from '@/lib/socket';
import { useAppTheme } from '@/lib/theme';
import PageHeader from '@/components/PageHeader';

export default function BrowsingHistoryPage() {
  const { id } = useParams<{ id: string }>();
  const { theme } = useAppTheme();

  const [history, setHistory] = useState<any[]>([]);
  const [filter, setFilter] = useState<'ALL' | 'ALLOWED' | 'BLOCKED'>('ALL');
  const [loading, setLoading] = useState(true);
  const [isSocketConnected, setIsSocketConnected] = useState(false);

  const fetchHistory = useCallback(async (silent = false) => {
    if (!id) return;
    if (!silent) setLoading(true);
    try {
      const res = await apiClient.get(`/safe-browsing/${id}/history`, {
        params: filter === 'ALL' ? {} : { action: filter },
      });
      setHistory(Array.isArray(res.data?.data) ? res.data.data : []);
    } finally {
      setLoading(false);
    }
  }, [id, filter]);

  useEffect(() => {
    fetchHistory();
    connectParentSocket();
    const sock = getParentSocket();
    setIsSocketConnected(sock.connected);
    const onConnect = () => setIsSocketConnected(true);
    const onDisconnect = () => setIsSocketConnected(false);
    const onLogged = (p: any) => {
      if (p?.deviceId === id) fetchHistory(true);
    };
    sock.on('connect', onConnect);
    sock.on('disconnect', onDisconnect);
    sock.on('safe_browsing:history_logged', onLogged);
    return () => {
      sock.off('connect', onConnect);
      sock.off('disconnect', onDisconnect);
      sock.off('safe_browsing:history_logged', onLogged);
    };
  }, [id, fetchHistory]);

  return (
    <div className="min-h-screen" style={{ backgroundColor: theme.screenBg }}>
      <PageHeader
        title="Browsing History"
        subtitle={`${history.length} entries`}
        isSocketConnected={isSocketConnected}
        syncing={loading}
        onRefresh={() => fetchHistory(false)}
      />
      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 space-y-4">
        <div className="flex gap-2">
          {(['ALL', 'BLOCKED', 'ALLOWED'] as const).map(f => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className="rounded-xl border px-4 py-2 text-xs font-bold cursor-pointer"
              style={{
                backgroundColor: filter === f ? theme.primary : theme.cardBg,
                borderColor: filter === f ? theme.primary : theme.border,
                color: filter === f ? '#FFFFFF' : theme.textPrimary,
              }}
            >
              {f}
            </button>
          ))}
        </div>

        <div className="rounded-2xl border divide-y" style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}>
          {history.length === 0 ? (
            <div className="p-8 text-center text-sm" style={{ color: theme.textSecondary }}>
              No browsing history recorded yet.
            </div>
          ) : (
            history.map(item => (
              <div key={item.id} className="flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold" style={{ color: theme.textPrimary }}>
                    {item.domain || item.url}
                  </div>
                  <div className="truncate text-xs" style={{ color: theme.textSecondary }}>
                    {item.url}
                  </div>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold shrink-0 ${
                    item.action === 'BLOCKED'
                      ? 'bg-red-50 text-red-600'
                      : 'bg-emerald-50 text-emerald-600'
                  }`}
                >
                  {item.action}
                </span>
              </div>
            ))
          )}
        </div>
      </main>
    </div>
  );
}
