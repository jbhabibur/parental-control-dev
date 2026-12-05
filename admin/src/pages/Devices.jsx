import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../lib/api';
import { formatRelativeTime } from '../lib/format';
import {
  BatteryIcon,
  LockIcon,
  RefreshIcon,
  SearchIcon,
  SmartphoneIcon,
  TrashIcon,
  UnlockIcon,
  WifiIcon,
  WifiOffIcon,
} from '../components/Icons';
import {
  Badge,
  Card,
  EmptyState,
  LoadingState,
  PageHeader,
  Pagination,
} from '../components/UiPrimitives';

const STATUS_FILTERS = [
  { key: 'ALL', label: 'All' },
  { key: 'BOUND', label: 'Bound' },
  { key: 'UNBOUND', label: 'Unbound' },
  { key: 'LOCKED', label: 'Locked' },
  { key: 'INTERNET_BLOCKED', label: 'Net Blocked' },
];

export default function Devices() {
  const [devices, setDevices] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [mutatingId, setMutatingId] = useState(null);
  const [registryLocks, setRegistryLocks] = useState([]);
  const [clearingRegistryId, setClearingRegistryId] = useState(null);
  const [error, setError] = useState('');

  const loadRegistry = useCallback(async () => {
    try {
      const res = await apiRequest('/admin/device-registry');
      setRegistryLocks(res.data || []);
    } catch {
      // Non-fatal
    }
  }, []);

  const loadDevices = useCallback(async () => {
    try {
      setError('');
      setLoading(true);
      const res = await apiRequest('/admin/devices', {
        params: { page, limit: 10, search: search.trim(), status },
      });
      setDevices(res.data || []);
      setPagination(res.pagination || null);
    } catch (err) {
      setError(err.message || 'Failed to load child devices.');
    } finally {
      setLoading(false);
    }
  }, [page, search, status]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadDevices();
      loadRegistry();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadDevices, loadRegistry]);

  const handleReleaseLock = async (lock) => {
    if (
      !window.confirm(
        `Release ${lock.role} hardware lock for "${lock.hardwareId}"? This allows the device to bind as either Parent or Child again.`,
      )
    ) {
      return;
    }
    try {
      setClearingRegistryId(lock.id);
      await apiRequest(`/admin/device-registry/${lock.id}`, { method: 'DELETE' });
      setRegistryLocks((prev) => prev.filter((item) => item.id !== lock.id));
    } catch (err) {
      setError(err.message || 'Failed to release hardware lock.');
    } finally {
      setClearingRegistryId(null);
    }
  };

  const toggleControl = async (device, field) => {
    try {
      setMutatingId(`${device.id}-${field}`);
      const nextValue = !device[field];
      await apiRequest(`/admin/devices/${device.id}/controls`, {
        method: 'PATCH',
        body: { [field]: nextValue },
      });
      setDevices((prev) =>
        prev.map((d) => (d.id === device.id ? { ...d, [field]: nextValue } : d)),
      );
    } catch (err) {
      setError(err.message || 'Failed to update device control.');
    } finally {
      setMutatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Child Devices"
        description="Monitor live device telemetry, lock status, network access, and inspect policies."
        actions={
          <button
            type="button"
            onClick={loadDevices}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
          >
            <RefreshIcon className="h-3.5 w-3.5" />
            Refresh
          </button>
        }
      />

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          {error}
        </div>
      )}

      <Card>
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 dark:border-slate-800 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1 lg:max-w-sm">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Search device name, model, hardware ID, parent..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-900"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {STATUS_FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setPage(1);
                  setStatus(item.key);
                }}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  status === item.key
                    ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <LoadingState label="Loading child devices..." />
        ) : devices.length === 0 ? (
          <EmptyState
            icon={SmartphoneIcon}
            title="No matching child devices"
            description="Adjust your filters or wait for families to bind a device."
          />
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3.5">Device</th>
                    <th className="px-5 py-3.5">Parent</th>
                    <th className="px-5 py-3.5">Status</th>
                    <th className="px-5 py-3.5">Telemetry</th>
                    <th className="px-5 py-3.5">Quick Controls</th>
                    <th className="px-5 py-3.5 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {devices.map((device) => (
                    <tr key={device.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="px-5 py-4">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {device.deviceName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {device.deviceModel || 'Android'} · OS {device.osVersion || '?'}
                        </p>
                      </td>
                      <td className="px-5 py-4">
                        <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                          {device.parent?.name || 'Parent'}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {device.parent?.email}
                        </p>
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex flex-wrap gap-1.5">
                          <Badge variant={device.isBound ? 'success' : 'neutral'}>
                            {device.isBound ? 'Bound' : 'Unbound'}
                          </Badge>
                          {device.isDeviceOwner && <Badge variant="info">Owner</Badge>}
                          {device.isLocked && <Badge variant="danger">Locked</Badge>}
                          {device.isInternetBlocked && <Badge variant="warning">Net Off</Badge>}
                        </div>
                      </td>
                      <td className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400">
                        <div className="flex items-center gap-2">
                          <BatteryIcon className="h-3.5 w-3.5" />
                          <span>
                            {device.batteryLevel != null ? `${device.batteryLevel}%` : '--'}
                            {device.isCharging ? ' ⚡' : ''}
                          </span>
                          <span>·</span>
                          <span>{device.networkType || 'N/A'}</span>
                        </div>
                        <p className="mt-1 text-[11px]">
                          Synced {formatRelativeTime(device.lastSyncedAt)}
                        </p>
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={mutatingId === `${device.id}-isLocked`}
                            onClick={() => toggleControl(device, 'isLocked')}
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                              device.isLocked
                                ? 'bg-rose-100 text-rose-700 hover:bg-rose-200 dark:bg-rose-500/20 dark:text-rose-300'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {device.isLocked ? (
                              <>
                                <UnlockIcon className="h-3.5 w-3.5" />
                                Unlock
                              </>
                            ) : (
                              <>
                                <LockIcon className="h-3.5 w-3.5" />
                                Lock
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={mutatingId === `${device.id}-isInternetBlocked`}
                            onClick={() => toggleControl(device, 'isInternetBlocked')}
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                              device.isInternetBlocked
                                ? 'bg-amber-100 text-amber-800 hover:bg-amber-200 dark:bg-amber-500/20 dark:text-amber-300'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {device.isInternetBlocked ? (
                              <>
                                <WifiIcon className="h-3.5 w-3.5" />
                                Allow Net
                              </>
                            ) : (
                              <>
                                <WifiOffIcon className="h-3.5 w-3.5" />
                                Block Net
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="px-5 py-4 text-right">
                        <Link
                          to={`/dashboard/devices/${device.id}`}
                          className="inline-flex items-center rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300 dark:hover:bg-indigo-500/25"
                        >
                          Inspect
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile & Tablet Cards */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800 lg:hidden">
              {devices.map((device) => (
                <div key={device.id} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900 dark:text-white">
                        {device.deviceName}
                      </p>
                      <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                        {device.deviceModel || 'Android'} · {device.parent?.email}
                      </p>
                    </div>
                    <Badge variant={device.isBound ? 'success' : 'neutral'}>
                      {device.isBound ? 'Bound' : 'Unbound'}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>Battery: {device.batteryLevel != null ? `${device.batteryLevel}%` : '--'}</span>
                    <span>·</span>
                    <span>Synced {formatRelativeTime(device.lastSyncedAt)}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleControl(device, 'isLocked')}
                      className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      {device.isLocked ? 'Unlock' : 'Lock'}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleControl(device, 'isInternetBlocked')}
                      className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      {device.isInternetBlocked ? 'Allow Net' : 'Block Net'}
                    </button>
                    <Link
                      to={`/dashboard/devices/${device.id}`}
                      className="ml-auto rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white dark:bg-indigo-500"
                    >
                      Inspect
                    </Link>
                  </div>
                </div>
              ))}
            </div>

            <Pagination pagination={pagination} onPageChange={setPage} />
          </>
        )}
      </Card>

      {/* Hardware Role Locks (DeviceRegistry) */}
      <Card>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Hardware Role Locks ({registryLocks.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              1-Device-1-Role registry. Release a lock here if a physical device needs to switch between Parent and Child roles.
            </p>
          </div>
          <button
            type="button"
            onClick={loadRegistry}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
          >
            <RefreshIcon className="h-3.5 w-3.5" />
            Sync
          </button>
        </div>
        {registryLocks.length === 0 ? (
          <div className="px-5 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No hardware role locks recorded.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {registryLocks.map((lock) => (
              <div
                key={lock.id}
                className="flex flex-col justify-between gap-3 px-5 py-3.5 sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-mono text-xs font-semibold text-slate-900 dark:text-white">
                      {lock.hardwareId}
                    </span>
                    <Badge variant={lock.role === 'PARENT' ? 'info' : 'success'}>
                      {lock.role}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {lock.deviceModel || 'Unknown model'} · Locked {formatRelativeTime(lock.updatedAt)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={clearingRegistryId === lock.id}
                  onClick={() => handleReleaseLock(lock)}
                  className="inline-flex w-fit items-center gap-1.5 rounded-xl bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:bg-rose-500/15 dark:text-rose-300 cursor-pointer"
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                  Release Lock
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
