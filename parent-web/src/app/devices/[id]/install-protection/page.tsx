'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import apiClient from '@/lib/api';
import { connectParentSocket, getParentSocket } from '@/lib/socket';
import { useAppTheme } from '@/lib/theme';
import { AppManagementMode } from '@/lib/types';
import PageHeader from '@/components/PageHeader';

const MODES: Array<{ key: AppManagementMode; label: string; desc: string }> = [
  { key: 'ALLOW_ALL', label: 'Allow All', desc: 'Child can proceed without parent approval.' },
  { key: 'APPROVAL_REQUIRED', label: 'Approval Required', desc: 'Child must request temporary parent approval.' },
  { key: 'BLOCK_ALL', label: 'Strict Block', desc: 'Strictly blocked at OS & Accessibility levels.' },
];

export default function InstallProtectionPage() {
  const { id } = useParams<{ id: string }>();
  const { theme } = useAppTheme();

  const [installMode, setInstallMode] = useState<AppManagementMode>('BLOCK_ALL');
  const [uninstallMode, setUninstallMode] = useState<AppManagementMode>('BLOCK_ALL');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isSocketConnected, setIsSocketConnected] = useState(false);

  const fetchModes = useCallback(async (silent = false) => {
    if (!id) return;
    if (!silent) setLoading(true);
    try {
      const res = await apiClient.get('/parent/dashboard');
      const dev = (res.data?.data?.devices || []).find((d: any) => d.id === id);
      if (dev) {
        setInstallMode(dev.installMode || 'BLOCK_ALL');
        setUninstallMode(dev.uninstallMode || 'BLOCK_ALL');
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchModes();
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
  }, [id, fetchModes]);

  const updateModes = async (nextInstall: AppManagementMode, nextUninstall: AppManagementMode) => {
    setInstallMode(nextInstall);
    setUninstallMode(nextUninstall);
    setSaving(true);
    try {
      await apiClient.patch(`/app-management/${id}/protection-modes`, {
        installMode: nextInstall,
        uninstallMode: nextUninstall,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen" style={{ backgroundColor: theme.screenBg }}>
      <PageHeader
        title="Install & Uninstall Protection"
        isSocketConnected={isSocketConnected}
        syncing={loading || saving}
        onRefresh={() => fetchModes(false)}
      />
      <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6 space-y-6">
        <div className="rounded-2xl border p-5 space-y-3" style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}>
          <h2 className="text-base font-extrabold" style={{ color: theme.textPrimary }}>
            App Installation Mode
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {MODES.map(m => {
              const active = installMode === m.key;
              return (
                <button
                  key={m.key}
                  type="button"
                  disabled={saving}
                  onClick={() => updateModes(m.key, uninstallMode)}
                  className="rounded-xl border p-3.5 text-left cursor-pointer"
                  style={{
                    borderColor: active ? theme.primary : theme.border,
                    backgroundColor: active ? theme.primarySoft : 'transparent',
                  }}
                >
                  <div className="text-sm font-bold" style={{ color: theme.textPrimary }}>{m.label}</div>
                  <div className="text-xs mt-1" style={{ color: theme.textSecondary }}>{m.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="rounded-2xl border p-5 space-y-3" style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}>
          <h2 className="text-base font-extrabold" style={{ color: theme.textPrimary }}>
            App Uninstallation Mode
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {MODES.map(m => {
              const active = uninstallMode === m.key;
              return (
                <button
                  key={m.key}
                  type="button"
                  disabled={saving}
                  onClick={() => updateModes(installMode, m.key)}
                  className="rounded-xl border p-3.5 text-left cursor-pointer"
                  style={{
                    borderColor: active ? theme.primary : theme.border,
                    backgroundColor: active ? theme.primarySoft : 'transparent',
                  }}
                >
                  <div className="text-sm font-bold" style={{ color: theme.textPrimary }}>{m.label}</div>
                  <div className="text-xs mt-1" style={{ color: theme.textSecondary }}>{m.desc}</div>
                </button>
              );
            })}
          </div>
        </div>
      </main>
    </div>
  );
}
