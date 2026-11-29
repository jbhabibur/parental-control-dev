'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import apiClient from '@/lib/api';
import { useAppTheme } from '@/lib/theme';
import { ChildDevice } from '@/lib/types';
import PageHeader from '@/components/PageHeader';

export default function DeviceMetaPage() {
  const { id } = useParams<{ id: string }>();
  const { theme } = useAppTheme();

  const [device, setDevice] = useState<ChildDevice | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchMeta = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await apiClient.get('/parent/dashboard');
      const dev = (res.data?.data?.devices || []).find((d: ChildDevice) => d.id === id);
      setDevice(dev || null);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchMeta();
  }, [fetchMeta]);

  const rows = device
    ? [
        ['Device Name', device.deviceName],
        ['Model', device.deviceModel || 'Unknown'],
        ['OS Version', device.osVersion || 'Android'],
        ['Hardware ID', device.hardwareId],
        ['Status', device.isActive ? 'Online' : 'Offline'],
        ['Battery', device.batteryLevel != null ? `${device.batteryLevel}% (${device.isCharging ? 'Charging' : 'On Battery'})` : 'N/A'],
        ['Network', device.networkType || 'N/A'],
        ['Device Owner', device.isDeviceOwner ? 'Enabled' : 'Disabled'],
        ['Install Mode', device.installMode || 'BLOCK_ALL'],
        ['Uninstall Mode', device.uninstallMode || 'BLOCK_ALL'],
        ['Last Synced', device.lastSyncedAt ? new Date(device.lastSyncedAt).toLocaleString() : 'N/A'],
      ]
    : [];

  return (
    <div className="min-h-screen" style={{ backgroundColor: theme.screenBg }}>
      <PageHeader title="Device Information" syncing={loading} onRefresh={fetchMeta} />
      <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
        <div className="rounded-2xl border divide-y" style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}>
          {rows.map(([label, val]) => (
            <div key={label} className="flex items-center justify-between gap-4 p-4 text-sm">
              <span className="font-semibold" style={{ color: theme.textSecondary }}>{label}</span>
              <span className="font-bold text-right break-all" style={{ color: theme.textPrimary }}>{val}</span>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
