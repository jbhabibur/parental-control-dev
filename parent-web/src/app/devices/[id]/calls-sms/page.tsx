'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import apiClient from '@/lib/api';
import { connectParentSocket, getParentSocket } from '@/lib/socket';
import { useAppTheme } from '@/lib/theme';
import PageHeader from '@/components/PageHeader';

export default function CallsSmsMonitoringPage() {
  const { id } = useParams<{ id: string }>();
  const { theme } = useAppTheme();

  const [tab, setTab] = useState<'CALLS' | 'SMS'>('CALLS');
  const [calls, setCalls] = useState<any[]>([]);
  const [sms, setSms] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isSocketConnected, setIsSocketConnected] = useState(false);

  const fetchData = useCallback(async (silent = false) => {
    if (!id) return;
    if (!silent) setLoading(true);
    try {
      const res = await apiClient.get(`/content-safety/${id}/calls-sms`);
      const d = res.data?.data;
      if (d) {
        setCalls(Array.isArray(d.calls) ? d.calls : []);
        setSms(Array.isArray(d.sms) ? d.sms : []);
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchData();
    connectParentSocket();
    const sock = getParentSocket();
    setIsSocketConnected(sock.connected);
    const onConnect = () => setIsSocketConnected(true);
    const onDisconnect = () => setIsSocketConnected(false);
    sock.on('connect', onConnect);
    sock.on('disconnect', onDisconnect);
    return () => {
      sock.off('connect', onConnect);
      sock.off('disconnect', onDisconnect);
    };
  }, [id, fetchData]);

  const list = tab === 'CALLS' ? calls : sms;

  return (
    <div className="min-h-screen" style={{ backgroundColor: theme.screenBg }}>
      <PageHeader
        title="Calls & SMS Monitoring"
        subtitle={`${calls.length} calls • ${sms.length} messages`}
        isSocketConnected={isSocketConnected}
        syncing={loading}
        onRefresh={() => fetchData(false)}
      />
      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 space-y-4">
        <div className="flex gap-2">
          {(['CALLS', 'SMS'] as const).map(tKey => (
            <button
              key={tKey}
              type="button"
              onClick={() => setTab(tKey)}
              className="rounded-xl border px-4 py-2 text-xs font-bold cursor-pointer"
              style={{
                backgroundColor: tab === tKey ? theme.primary : theme.cardBg,
                borderColor: tab === tKey ? theme.primary : theme.border,
                color: tab === tKey ? '#FFFFFF' : theme.textPrimary,
              }}
            >
              {tKey === 'CALLS' ? `Call Logs (${calls.length})` : `SMS Messages (${sms.length})`}
            </button>
          ))}
        </div>

        <div className="rounded-2xl border divide-y" style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}>
          {list.length === 0 ? (
            <div className="p-8 text-center text-sm" style={{ color: theme.textSecondary }}>
              No {tab.toLowerCase()} synced yet.
            </div>
          ) : (
            list.map((item, idx) => (
              <div key={item.id || idx} className="p-4 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-bold" style={{ color: theme.textPrimary }}>
                    {item.contactName || item.phoneNumber || item.address || 'Unknown'}
                  </div>
                  {item.body && (
                    <p className="text-xs mt-1 line-clamp-2" style={{ color: theme.textSecondary }}>
                      {item.body}
                    </p>
                  )}
                  <div className="text-[11px] mt-1" style={{ color: theme.textSecondary }}>
                    {item.callType || item.type || ''} •{' '}
                    {item.timestamp ? new Date(item.timestamp).toLocaleString() : ''}
                  </div>
                </div>
                {item.durationSeconds != null && (
                  <span className="text-xs font-bold shrink-0" style={{ color: theme.primary }}>
                    {item.durationSeconds}s
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      </main>
    </div>
  );
}
