import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { apiRequest } from '../lib/api';
import { formatDateTime, formatRelativeTime } from '../lib/format';
import { ChevronLeftIcon, RefreshIcon, SmartphoneIcon } from '../components/Icons';
import { Badge, Card, EmptyState, LoadingState, PageHeader } from '../components/UiPrimitives';

const APP_MODES = ['ALLOW_ALL', 'APPROVAL_REQUIRED', 'BLOCK_ALL'];

export default function DeviceDetail() {
  const { deviceId } = useParams();
  const navigate = useNavigate();
  const [device, setDevice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadDevice = useCallback(async () => {
    try {
      setError('');
      setLoading(true);
      const res = await apiRequest(`/admin/devices/${deviceId}`);
      setDevice(res.data);
    } catch (err) {
      setError(err.message || 'Failed to load device details.');
    } finally {
      setLoading(false);
    }
  }, [deviceId]);

  useEffect(() => {
    let active = true;
    apiRequest(`/admin/devices/${deviceId}`)
      .then((res) => {
        if (active) {
          setDevice(res.data);
          setError('');
        }
      })
      .catch((err) => {
        if (active) setError(err.message || 'Failed to load device details.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [deviceId]);

  const updateControls = async (patch, label) => {
    try {
      setSaving(true);
      setError('');
      setNotice('');
      const res = await apiRequest(`/admin/devices/${deviceId}/controls`, {
        method: 'PATCH',
        body: patch,
      });
      setDevice((prev) => (prev ? { ...prev, ...res.data } : prev));
      setNotice(label || 'Device policy updated.');
    } catch (err) {
      setError(err.message || 'Failed to update device policy.');
    } finally {
      setSaving(false);
    }
  };

  const handleUnbind = async () => {
    if (
      !window.confirm(
        'Unbind this device? Both the Child app and SafeBrowser will be force-logged out and returned to pairing.',
      )
    ) {
      return;
    }
    try {
      setSaving(true);
      setError('');
      await apiRequest(`/admin/devices/${deviceId}/unbind`, { method: 'POST' });
      navigate('/dashboard/devices', { replace: true });
    } catch (err) {
      setError(err.message || 'Failed to unbind device.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingState label="Inspecting child device..." />;

  if (!device) {
    return (
      <Card>
        <EmptyState
          icon={SmartphoneIcon}
          title="Device not found"
          description={error || 'The requested child device does not exist.'}
        />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={device.deviceName}
        description={`${device.deviceModel || 'Unknown Model'} · Android ${device.osVersion || '?'} · Hardware ID: ${device.hardwareId}`}
        actions={
          <>
            <Link
              to="/dashboard/devices"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <ChevronLeftIcon className="h-3.5 w-3.5" />
              Back to Devices
            </Link>
            <button
              type="button"
              onClick={loadDevice}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              Refresh
            </button>
          </>
        }
      />

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Summary & Remote Controls */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="p-5 lg:col-span-5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Device Telemetry & Owner
          </h3>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <dt className="text-slate-500 dark:text-slate-400">Binding State</dt>
              <dd className="mt-1">
                <Badge variant={device.isBound ? 'success' : 'neutral'}>
                  {device.isBound ? 'Bound' : 'Unbound'}
                </Badge>
              </dd>
            </div>
            <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <dt className="text-slate-500 dark:text-slate-400">Device Owner</dt>
              <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                {device.isDeviceOwner ? 'Enabled' : 'Standard'}
              </dd>
            </div>
            <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <dt className="text-slate-500 dark:text-slate-400">Battery & Network</dt>
              <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                {device.batteryLevel != null ? `${device.batteryLevel}%` : '--'}
                {device.isCharging ? ' (Charging)' : ''} · {device.networkType || 'N/A'}
              </dd>
            </div>
            <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <dt className="text-slate-500 dark:text-slate-400">Last Sync</dt>
              <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                {formatRelativeTime(device.lastSyncedAt)}
              </dd>
            </div>
            <div className="col-span-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <dt className="text-slate-500 dark:text-slate-400">Parent Account</dt>
              <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                {device.parent?.name || 'Parent'} ({device.parent?.email})
              </dd>
            </div>
            <div className="col-span-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <dt className="text-slate-500 dark:text-slate-400">Activity Counts</dt>
              <dd className="mt-1 text-slate-700 dark:text-slate-300">
                {device._count?.apps ?? 0} apps · {device._count?.notificationLogs ?? 0} notifications ·{' '}
                {device._count?.callLogs ?? 0} calls · {device._count?.smsLogs ?? 0} SMS ·{' '}
                {device._count?.galleryPhotos ?? 0} photos
              </dd>
            </div>
          </dl>
        </Card>

        <Card className="p-5 lg:col-span-7">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Administrative Device Controls
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Changes are saved to PostgreSQL and broadcast to connected devices over Socket.IO.
              </p>
            </div>
            {device.isBound && (
              <button
                type="button"
                disabled={saving}
                onClick={handleUnbind}
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300 cursor-pointer"
              >
                Unbind Device
              </button>
            )}
          </div>

          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[
              { key: 'isLocked', label: 'Device Screen Lock', desc: 'Force lock child device' },
              {
                key: 'isInternetBlocked',
                label: 'Block Internet Access',
                desc: 'Restrict network traffic',
              },
              {
                key: 'preventGalleryDelete',
                label: 'Protect Gallery Media',
                desc: 'Prevent photo deletion',
              },
              { key: 'isActive', label: 'Device Active', desc: 'Allow policy sync & heartbeat' },
            ].map((item) => {
              const active = Boolean(device[item.key]);
              return (
                <button
                  key={item.key}
                  type="button"
                  disabled={saving}
                  onClick={() =>
                    updateControls(
                      { [item.key]: !active },
                      `${item.label} ${!active ? 'enabled' : 'disabled'}.`,
                    )
                  }
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-left transition hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-800/40 dark:hover:border-indigo-500/50 cursor-pointer"
                >
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      {item.label}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.desc}</p>
                  </div>
                  <span
                    className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition ${
                      active ? 'bg-indigo-600 dark:bg-indigo-500' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                        active ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                App Install Policy
              </label>
              <select
                value={device.installMode}
                disabled={saving}
                onChange={(e) =>
                  updateControls({ installMode: e.target.value }, 'Install mode updated.')
                }
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {APP_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>

            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                App Uninstall Policy
              </label>
              <select
                value={device.uninstallMode}
                disabled={saving}
                onChange={(e) =>
                  updateControls({ uninstallMode: e.target.value }, 'Uninstall mode updated.')
                }
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {APP_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </Card>
      </div>

      {/* Installed Apps + Browsing History */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Tracked Applications ({device.apps?.length || 0})
            </h3>
          </div>
          {device.apps?.length ? (
            <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/80">
              {device.apps.map((app) => (
                <div key={app.id} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                      {app.appName}
                    </p>
                    <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {app.packageName}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    {app.isAlwaysAllowed && <Badge variant="success">Always Allowed</Badge>}
                    {app.isBlocked && <Badge variant="danger">Blocked</Badge>}
                    {!app.isInstalled && <Badge variant="neutral">Removed</Badge>}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState title="No synced apps" description="App inventory will appear after sync." />
          )}
        </Card>

        <Card>
          <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Recent Browsing Activity ({device.browsingHistory?.length || 0})
            </h3>
          </div>
          {device.browsingHistory?.length ? (
            <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/80">
              {device.browsingHistory.map((entry) => (
                <div key={entry.id} className="flex items-start justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                      {entry.domain}
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {entry.url}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {formatDateTime(entry.visitedAt)}
                    </p>
                  </div>
                  <Badge
                    variant={
                      entry.action === 'BLOCKED'
                        ? 'danger'
                        : entry.action === 'FLAGGED'
                        ? 'warning'
                        : 'success'
                    }
                  >
                    {entry.action}
                  </Badge>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              title="No browsing logs"
              description="SafeBrowser history will appear here."
            />
          )}
        </Card>
      </div>
    </div>
  );
}
