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
  const [filter, setFilter] = useState<'ALL' | 'ALLOWED' | 'BLOCKED' | 'FLAGGED'>('ALL');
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
    const onPolicyUpdated = () => fetchHistory(true);
    sock.on('connect', onConnect);
    sock.on('disconnect', onDisconnect);
    sock.on('safe_browsing:history_logged', onLogged);
    sock.on('parent:safe_browsing_updated', onPolicyUpdated);
    return () => {
      sock.off('connect', onConnect);
      sock.off('disconnect', onDisconnect);
      sock.off('safe_browsing:history_logged', onLogged);
      sock.off('parent:safe_browsing_updated', onPolicyUpdated);
    };
  }, [id, fetchHistory]);

  const handleToggleRule = async (domain: string, action: 'ALLOW' | 'BLOCK' | 'FLAG', historyId?: string) => {
    const ruleType = action === 'ALLOW' ? 'ALLOW' : 'BLOCK';
    const category = action === 'FLAG' ? 'FLAGGED' : 'CUSTOM';
    const cleanTarget = domain.trim().toLowerCase().replace(/^www\./, '');
    try {
      await apiClient.post(`/safe-browsing/${id}/rules`, {
        domain,
        ruleType,
        category,
        historyId,
      });
      const nextAction = action === 'FLAG' ? 'FLAGGED' : action === 'ALLOW' ? 'ALLOWED' : 'BLOCKED';
      setHistory(prev =>
        prev.map(e => {
          const entryDomain = (e.domain || '').trim().toLowerCase().replace(/^www\./, '');
          const isMatch =
            e.id === historyId ||
            entryDomain === cleanTarget ||
            entryDomain.endsWith(`.${cleanTarget}`);
          return isMatch ? { ...e, action: nextAction, category } : e;
        }),
      );
      await fetchHistory(true);
    } catch (err: any) {
      alert(err?.response?.data?.message || 'Could not update domain rule.');
    }
  };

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
          {(['ALL', 'BLOCKED', 'ALLOWED', 'FLAGGED'] as const).map(f => (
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
            history.map(item => {
              const isBlocked = item.action === 'BLOCKED';
              const isFlagged = item.action === 'FLAGGED';
              return (
                <div key={item.id} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold" style={{ color: theme.textPrimary }}>
                        {item.domain || item.url}
                      </div>
                      <div className="truncate text-xs" style={{ color: theme.textSecondary }}>
                        {item.url}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.category === 'POWERDNS_RPZ' && (
                        <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[10px] font-extrabold text-blue-700">
                          PowerDNS
                        </span>
                      )}
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
                          isBlocked
                            ? 'bg-red-50 text-red-600'
                            : isFlagged
                            ? 'bg-amber-50 text-amber-600'
                            : 'bg-emerald-50 text-emerald-600'
                        }`}
                      >
                        {item.action}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold" style={{ color: theme.textSecondary }}>
                      {item.browserApp === 'com.safebrowser' ? '🛡️ SafeBrowser' : `🌐 ${item.browserApp}`}
                      {' • '}
                      {new Date(item.visitedAt).toLocaleTimeString()}
                    </span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleRule(item.domain, 'ALLOW', item.id)}
                        className="rounded-lg bg-emerald-50 px-2.5 py-1 text-[11px] font-extrabold text-emerald-700 cursor-pointer hover:bg-emerald-100"
                      >
                        Allow
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleRule(item.domain, 'BLOCK', item.id)}
                        className="rounded-lg bg-red-50 px-2.5 py-1 text-[11px] font-extrabold text-red-600 cursor-pointer hover:bg-red-100"
                      >
                        Block
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleRule(item.domain, 'FLAG', item.id)}
                        className="rounded-lg bg-amber-50 px-2.5 py-1 text-[11px] font-extrabold text-amber-700 cursor-pointer hover:bg-amber-100"
                      >
                        Flag
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </main>
    </div>
  );
}
