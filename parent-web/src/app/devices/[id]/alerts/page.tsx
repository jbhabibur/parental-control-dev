'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import apiClient from '@/lib/api';
import { connectParentSocket, getParentSocket } from '@/lib/socket';
import { useAppTheme } from '@/lib/theme';
import PageHeader from '@/components/PageHeader';

export default function DeviceAlertsPage() {
  const { id } = useParams<{ id: string }>();
  const { theme } = useAppTheme();

  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [tempMinutes, setTempMinutes] = useState<1 | 15 | 30 | 60 | 120>(15);
  const [isSocketConnected, setIsSocketConnected] = useState(false);

  const fetchAlerts = useCallback(async (silent = false) => {
    if (!id) return;
    if (!silent) setLoading(true);
    try {
      const res = await apiClient.get(`/device/permission-requests/${id}`);
      setRequests(Array.isArray(res.data?.requests) ? res.data.requests : []);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchAlerts();
    connectParentSocket();
    const sock = getParentSocket();
    setIsSocketConnected(sock.connected);
    const onConnect = () => setIsSocketConnected(true);
    const onDisconnect = () => setIsSocketConnected(false);
    const onReq = () => fetchAlerts(true);
    sock.on('connect', onConnect);
    sock.on('disconnect', onDisconnect);
    sock.on('parent:permission_request', onReq);
    sock.on('parent:permission_request_updated', onReq);
    return () => {
      sock.off('connect', onConnect);
      sock.off('disconnect', onDisconnect);
      sock.off('parent:permission_request', onReq);
      sock.off('parent:permission_request_updated', onReq);
    };
  }, [id, fetchAlerts]);

  const handleRespond = async (
    reqId: string,
    status: 'APPROVED' | 'REJECTED',
    approvalType: 'TEMPORARY' | 'PERMANENT' = 'TEMPORARY',
  ) => {
    setRespondingId(reqId);
    try {
      await apiClient.post(`/device/permission-request/${reqId}/respond`, {
        status,
        approvalType: status === 'APPROVED' ? approvalType : undefined,
        durationMinutes: status === 'APPROVED' && approvalType === 'TEMPORARY' ? tempMinutes : undefined,
      });
      await fetchAlerts(true);
    } finally {
      setRespondingId(null);
    }
  };

  return (
    <div className="min-h-screen" style={{ backgroundColor: theme.screenBg }}>
      <PageHeader
        title="Device Alerts & Requests"
        subtitle={`${requests.filter(r => r.status === 'PENDING').length} pending`}
        isSocketConnected={isSocketConnected}
        syncing={loading}
        onRefresh={() => fetchAlerts(false)}
      />
      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 space-y-4">
        <div
          className="rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3"
          style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}
        >
          <span className="text-xs font-bold" style={{ color: theme.textSecondary }}>
            Default Temporary Approval Duration:
          </span>
          <div className="flex gap-1.5">
            {([1, 15, 30, 60, 120] as const).map(m => (
              <button
                key={m}
                type="button"
                onClick={() => setTempMinutes(m)}
                className="rounded-lg border px-3 py-1 text-xs font-bold cursor-pointer"
                style={{
                  backgroundColor: tempMinutes === m ? theme.primary : theme.primarySoft,
                  borderColor: theme.border,
                  color: tempMinutes === m ? '#FFFFFF' : theme.primary,
                }}
              >
                {m}m
              </button>
            ))}
          </div>
        </div>

        {requests.length === 0 ? (
          <div
            className="rounded-2xl border p-8 text-center text-sm"
            style={{ backgroundColor: theme.cardBg, borderColor: theme.border, color: theme.textSecondary }}
          >
            No permission requests yet.
          </div>
        ) : (
          requests.map(r => (
            <div
              key={r.id}
              className="rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              style={{
                backgroundColor: theme.cardBg,
                borderColor: r.status === 'PENDING' ? '#EF4444' : theme.border,
              }}
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-extrabold" style={{ color: theme.textPrimary }}>
                    {r.type} • {r.appName || r.packageName}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      r.status === 'PENDING'
                        ? 'bg-amber-50 text-amber-700'
                        : r.status === 'APPROVED'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {r.status}
                  </span>
                </div>
                <p className="text-xs mt-1" style={{ color: theme.textSecondary }}>
                  {r.reason}
                </p>
              </div>
              {r.status === 'PENDING' && (
                <div className="flex flex-wrap gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={respondingId === r.id}
                    onClick={() => handleRespond(r.id, 'APPROVED', 'TEMPORARY')}
                    className="rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                  >
                    Approve {tempMinutes}m
                  </button>
                  <button
                    type="button"
                    disabled={respondingId === r.id}
                    onClick={() => handleRespond(r.id, 'APPROVED', 'PERMANENT')}
                    className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                  >
                    Always Allow
                  </button>
                  <button
                    type="button"
                    disabled={respondingId === r.id}
                    onClick={() => handleRespond(r.id, 'REJECTED')}
                    className="rounded-xl bg-red-600 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                  >
                    Reject
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </main>
    </div>
  );
}
