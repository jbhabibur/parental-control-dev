import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../lib/api';
import { formatRelativeTime, formatUptime } from '../lib/format';
import {
  ActivityIcon,
  BellIcon,
  ClipboardListIcon,
  GlobeIcon,
  LockIcon,
  RefreshIcon,
  SmartphoneIcon,
  UsersIcon,
} from '../components/Icons';
import {
  Badge,
  Card,
  EmptyState,
  LoadingState,
  PageHeader,
  StatCard,
} from '../components/UiPrimitives';

export default function Dashboard() {
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const loadOverview = useCallback(async (isRefresh = false) => {
    try {
      setError('');
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      const res = await apiRequest('/admin/overview');
      setOverview(res.data);
    } catch (err) {
      setError(err.message || 'Failed to load dashboard overview.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    apiRequest('/admin/overview')
      .then((res) => {
        if (active) {
          setOverview(res.data);
          setError('');
        }
      })
      .catch((err) => {
        if (active) setError(err.message || 'Failed to load dashboard overview.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const counts = overview?.counts || {};
  const system = overview?.system || {};

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Overview"
        description="Real-time snapshot of families, managed child devices, safety rules, and backend health."
        actions={
          <button
            type="button"
            onClick={() => loadOverview(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
          >
            <RefreshIcon className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        }
      />

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading platform telemetry..." />
      ) : (
        <>
          {/* KPI Grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <StatCard
              label="Total Parents"
              value={counts.totalParents ?? 0}
              subtitle={`${counts.totalAdmins ?? 0} admin operators`}
              icon={UsersIcon}
              tone="indigo"
            />
            <StatCard
              label="Child Devices"
              value={`${counts.boundDevices ?? 0} / ${counts.totalDevices ?? 0}`}
              subtitle={`${counts.deviceOwnerCount ?? 0} Device Owner enrolled`}
              icon={SmartphoneIcon}
              tone="sky"
            />
            <StatCard
              label="Restricted Devices"
              value={(counts.lockedDevices ?? 0) + (counts.internetBlockedDevices ?? 0)}
              subtitle={`${counts.lockedDevices ?? 0} locked · ${counts.internetBlockedDevices ?? 0} net blocked`}
              icon={LockIcon}
              tone="rose"
            />
            <StatCard
              label="Pending Requests"
              value={counts.pendingRequests ?? 0}
              subtitle={`${counts.activeRemoteSessions ?? 0} active remote sessions`}
              icon={BellIcon}
              tone="amber"
            />
            <StatCard
              label="Safe Browsing Blocks"
              value={counts.browsingBlockedCount ?? 0}
              subtitle={`${counts.blockedWebsites ?? 0} active domain block rules`}
              icon={GlobeIcon}
              tone="emerald"
            />
            <StatCard
              label="Database & API"
              value={system.dbLatencyMs != null ? `${system.dbLatencyMs} ms` : '--'}
              subtitle={`Uptime ${formatUptime(system.uptimeSeconds)} · ${system.nodeVersion || 'Node'}`}
              icon={ActivityIcon}
              tone="indigo"
            />
          </div>

          {/* Two-column operational grid */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            {/* Recent Child Devices */}
            <Card className="xl:col-span-7">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Recent Child Devices
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Latest synced devices and active restrictions
                  </p>
                </div>
                <Link
                  to="/dashboard/devices"
                  className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  View all
                </Link>
              </div>

              {overview?.recentDevices?.length ? (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {overview.recentDevices.map((device) => (
                    <Link
                      key={device.id}
                      to={`/dashboard/devices/${device.id}`}
                      className="flex flex-col justify-between gap-3 px-5 py-3.5 transition hover:bg-slate-50 dark:hover:bg-slate-800/40 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                            {device.deviceName}
                          </p>
                          <Badge variant={device.isBound ? 'success' : 'neutral'}>
                            {device.isBound ? 'Bound' : 'Unbound'}
                          </Badge>
                          {device.isLocked && <Badge variant="danger">Locked</Badge>}
                          {device.isInternetBlocked && <Badge variant="warning">No Net</Badge>}
                        </div>
                        <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                          {device.deviceModel || 'Unknown model'} · Parent:{' '}
                          {device.parent?.name || device.parent?.email || 'N/A'}
                        </p>
                      </div>
                      <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                        <span>
                          {device.batteryLevel != null ? `${device.batteryLevel}%` : '--'}
                        </span>
                        <span className="whitespace-nowrap">
                          {formatRelativeTime(device.lastSyncedAt)}
                        </span>
                      </div>
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={SmartphoneIcon}
                  title="No child devices registered yet"
                  description="Child devices appear here as soon as parents pair them."
                />
              )}
            </Card>

            {/* Recent Permission Requests */}
            <Card className="xl:col-span-5">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Permission Requests
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Recent install, access, and website approvals
                  </p>
                </div>
                <Link
                  to="/dashboard/requests"
                  className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  Manage
                </Link>
              </div>

              {overview?.recentPermissionRequests?.length ? (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {overview.recentPermissionRequests.map((req) => (
                    <div key={req.id} className="flex items-start justify-between gap-3 px-5 py-3.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900 dark:text-white">
                          {req.appName || req.packageName || req.type.replace(/_/g, ' ')}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                          {req.childDevice?.deviceName} · {req.type.replace(/_/g, ' ')}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <Badge
                          variant={
                            req.status === 'APPROVED'
                              ? 'success'
                              : req.status === 'REJECTED'
                              ? 'danger'
                              : req.status === 'PENDING'
                              ? 'warning'
                              : 'neutral'
                          }
                        >
                          {req.status}
                        </Badge>
                        <span className="text-[11px] text-slate-400">
                          {formatRelativeTime(req.createdAt)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={BellIcon}
                  title="No permission requests"
                  description="Child requests for app installs or websites will appear here."
                />
              )}
            </Card>
          </div>

          {/* Bottom Row: Recent Parents + Audit Feed */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Newest Parent Accounts
                </h3>
                <Link
                  to="/dashboard/parents"
                  className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  All parents
                </Link>
              </div>
              {overview?.recentParents?.length ? (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {overview.recentParents.map((parent) => (
                    <div key={parent.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900 dark:text-white">
                          {parent.name || 'Unnamed Parent'}
                        </p>
                        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                          {parent.email}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Badge variant="info">{parent._count?.devices ?? 0} devices</Badge>
                        <Badge variant="neutral">{parent.authProvider}</Badge>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={UsersIcon}
                  title="No parent accounts yet"
                  description="Registered parent accounts will show up here."
                />
              )}
            </Card>

            <Card>
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Recent Admin Audit Trail
                </h3>
                <Link
                  to="/dashboard/audit-logs"
                  className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  Full log
                </Link>
              </div>
              {overview?.recentAuditLogs?.length ? (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {overview.recentAuditLogs.map((log) => (
                    <div key={log.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {log.action.replace(/_/g, ' ')}
                        </p>
                        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                          by {log.admin?.name || log.admin?.email || 'System'}
                          {log.targetType ? ` · ${log.targetType}` : ''}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs text-slate-400">
                        {formatRelativeTime(log.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={ClipboardListIcon}
                  title="No admin actions logged yet"
                  description="All administrative events are automatically audited."
                />
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
