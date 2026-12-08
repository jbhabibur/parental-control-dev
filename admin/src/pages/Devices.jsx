import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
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
  ConfirmModal,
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
  const [searchParams] = useSearchParams();
  const urlSearch = searchParams.get('search') || '';
  const [prevUrlSearch, setPrevUrlSearch] = useState(urlSearch);
  const [devices, setDevices] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [search, setSearch] = useState(urlSearch);
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [mutatingId, setMutatingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmDevice, setConfirmDevice] = useState(null);
  const [registryLocks, setRegistryLocks] = useState([]);
  const [clearingRegistryId, setClearingRegistryId] = useState(null);
  const [confirmLock, setConfirmLock] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  if (urlSearch !== prevUrlSearch) {
    setPrevUrlSearch(urlSearch);
    setSearch(urlSearch);
    setPage(1);
  }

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

  const handleConfirmDeleteDevice = async () => {
    if (!confirmDevice) return;
    try {
      setError('');
      setNotice('');
      setDeletingId(confirmDevice.id);
      const res = await apiRequest(`/admin/devices/${confirmDevice.id}`, { method: 'DELETE' });
      setNotice(res?.message || `Deleted child device "${confirmDevice.deviceName}".`);
      setConfirmDevice(null);
      await Promise.all([loadDevices(), loadRegistry()]);
    } catch (err) {
      setError(err.message || 'Failed to delete child device.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleConfirmReleaseLock = async () => {
    if (!confirmLock) return;
    try {
      setClearingRegistryId(confirmLock.id);
      await apiRequest(`/admin/device-registry/${confirmLock.id}`, { method: 'DELETE' });
      setRegistryLocks((prev) => prev.filter((item) => item.id !== confirmLock.id));
      setNotice(`Released ${confirmLock.role} hardware lock for ${confirmLock.hardwareId}.`);
      setConfirmLock(null);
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
        description="Monitor live device telemetry, toggle restrictions, inspect policies, or delete child devices."
        actions={
          <button
            type="button"
            onClick={() => {
              loadDevices();
              loadRegistry();
            }}
            className="inline-flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 dark:border-white/10 dark:bg-[#1F222A] dark:text-slate-200 dark:hover:bg-white/10 cursor-pointer"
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

      {notice && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          {notice}
        </div>
      )}

      <Card>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 dark:border-white/10 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1 lg:max-w-sm">
            <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Search device name, model, hardware ID, parent..."
              className="w-full rounded-full border border-transparent bg-[#EFEFF3] py-2 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#F37021]/40 focus:bg-white focus:outline-none dark:bg-white/5 dark:text-slate-100 dark:focus:bg-[#14161B]"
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
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  status === item.key
                    ? 'bg-[#111315] text-white dark:bg-white dark:text-slate-900'
                    : 'bg-[#F4F5F7] text-slate-600 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10'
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
                <thead className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:border-white/10 dark:text-slate-500">
                  <tr>
                    <th className="px-6 py-3.5">Device</th>
                    <th className="px-5 py-3.5">Parent</th>
                    <th className="px-5 py-3.5">Status</th>
                    <th className="px-5 py-3.5">Telemetry</th>
                    <th className="px-5 py-3.5">Quick Controls</th>
                    <th className="px-6 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {devices.map((device) => (
                    <tr key={device.id} className="transition hover:bg-slate-50/70 dark:hover:bg-white/5">
                      <td className="px-6 py-4">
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
                          {device.isInternetBlocked && <Badge variant="warning">No Net</Badge>}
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
                            className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                              device.isLocked
                                ? 'bg-rose-100 text-rose-700 hover:bg-rose-200 dark:bg-rose-500/20 dark:text-rose-300'
                                : 'bg-[#F4F5F7] text-slate-700 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-300'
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
                            className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                              device.isInternetBlocked
                                ? 'bg-orange-100 text-orange-800 hover:bg-orange-200 dark:bg-orange-500/20 dark:text-orange-300'
                                : 'bg-[#F4F5F7] text-slate-700 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-300'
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
                      <td className="px-6 py-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            to={`/dashboard/devices/${device.id}`}
                            className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-[#F37021] hover:text-[#F37021] dark:border-white/10 dark:bg-white/5 dark:text-slate-200"
                          >
                            Inspect
                          </Link>
                          <button
                            type="button"
                            disabled={deletingId === device.id}
                            onClick={() => setConfirmDevice(device)}
                            className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20 cursor-pointer"
                          >
                            <TrashIcon className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile & Tablet Cards */}
            <div className="divide-y divide-slate-100 dark:divide-white/5 lg:hidden">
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
                      className="rounded-full bg-[#F4F5F7] px-3 py-1.5 text-xs font-semibold text-slate-700 dark:bg-white/5 dark:text-slate-200"
                    >
                      {device.isLocked ? 'Unlock' : 'Lock'}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleControl(device, 'isInternetBlocked')}
                      className="rounded-full bg-[#F4F5F7] px-3 py-1.5 text-xs font-semibold text-slate-700 dark:bg-white/5 dark:text-slate-200"
                    >
                      {device.isInternetBlocked ? 'Allow Net' : 'Block Net'}
                    </button>
                    <Link
                      to={`/dashboard/devices/${device.id}`}
                      className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-200"
                    >
                      Inspect
                    </Link>
                    <button
                      type="button"
                      onClick={() => setConfirmDevice(device)}
                      className="ml-auto inline-flex items-center gap-1 rounded-full bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                    >
                      <TrashIcon className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <Pagination pagination={pagination} onPageChange={setPage} />
          </>
        )}
      </Card>

      {/* Hardware Role Registry Locks */}
      <Card>
        <div className="flex flex-col gap-2 border-b border-slate-100 p-5 dark:border-white/10 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Hardware Role Locks ({registryLocks.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Hardware IDs permanently locked to Parent or Child role. Release a lock to let a device re-register under a different role.
            </p>
          </div>
          <button
            type="button"
            onClick={loadRegistry}
            className="inline-flex items-center gap-1.5 self-start rounded-full border border-[#E5E7EB] bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 cursor-pointer"
          >
            <RefreshIcon className="h-3.5 w-3.5" />
            Refresh Locks
          </button>
        </div>

        {registryLocks.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No active hardware role locks found.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-white/5">
            {registryLocks.map((lock) => (
              <div
                key={lock.id}
                className="flex flex-col justify-between gap-2 px-5 py-3.5 sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Badge variant={lock.role === 'PARENT' ? 'info' : 'warning'}>
                      {lock.role}
                    </Badge>
                    <p className="truncate font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {lock.hardwareId}
                    </p>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Locked {formatRelativeTime(lock.lockedAt)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={clearingRegistryId === lock.id}
                  onClick={() => setConfirmLock(lock)}
                  className="inline-flex items-center gap-1.5 self-start rounded-full border border-rose-200 bg-rose-50 px-3.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 sm:self-auto cursor-pointer"
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                  {clearingRegistryId === lock.id ? 'Releasing...' : 'Release Lock'}
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <ConfirmModal
        open={Boolean(confirmDevice)}
        title="Delete Child Device?"
        description={
          confirmDevice
            ? `Permanently delete "${confirmDevice.deviceName}" (${confirmDevice.deviceModel || 'Android'})?`
            : ''
        }
        warning="This will remove the child device record, revoke active Child & SafeBrowser sessions, and clear its hardware lock."
        confirmLabel="Delete Child Device"
        busy={Boolean(deletingId)}
        onConfirm={handleConfirmDeleteDevice}
        onCancel={() => setConfirmDevice(null)}
      />

      <ConfirmModal
        open={Boolean(confirmLock)}
        title="Release Hardware Lock?"
        description={
          confirmLock
            ? `Release ${confirmLock.role} hardware lock for "${confirmLock.hardwareId}"?`
            : ''
        }
        warning="The device will be allowed to register again as either a Parent or Child device."
        confirmLabel="Release Lock"
        busy={Boolean(clearingRegistryId)}
        onConfirm={handleConfirmReleaseLock}
        onCancel={() => setConfirmLock(null)}
      />
    </div>
  );
}
