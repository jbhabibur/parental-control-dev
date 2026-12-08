import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../lib/api';
import { formatRelativeTime, formatUptime } from '../lib/format';
import {
  ActivityIcon,
  BatteryIcon,
  BellIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  GlobeIcon,
  LockIcon,
  RefreshIcon,
  ShieldIcon,
  SmartphoneIcon,
  TrashIcon,
  UsersIcon,
} from '../components/Icons';
import {
  Badge,
  Card,
  ConfirmModal,
  EmptyState,
  LoadingState,
  PageHeader,
  StatCard,
} from '../components/UiPrimitives';

function TelemetryAreaChart({ counts }) {
  const points = useMemo(() => {
    const raw = [
      { label: 'Parents', value: counts.totalParents ?? 0 },
      { label: 'Bound', value: counts.boundDevices ?? 0 },
      { label: 'Active', value: counts.activeDevices ?? 0 },
      { label: 'Owner', value: counts.deviceOwnerCount ?? 0 },
      { label: 'Rules', value: counts.blockedWebsites ?? 0 },
      { label: 'Blocked', value: counts.browsingBlockedCount ?? 0 },
    ];
    const maxVal = Math.max(10, ...raw.map((p) => p.value));
    const width = 640;
    const height = 190;
    const padX = 28;
    const padTop = 36;
    const padBottom = 26;
    const usableW = width - padX * 2;
    const usableH = height - padTop - padBottom;

    const coords = raw.map((item, i) => {
      const x = padX + (i / (raw.length - 1)) * usableW;
      const ratio = item.value / maxVal;
      const y = padTop + usableH - ratio * usableH * 0.85;
      return { ...item, x, y };
    });

    const buildSmoothPath = (pts) => {
      if (pts.length === 0) return '';
      let d = `M ${pts[0].x} ${pts[0].y}`;
      for (let i = 0; i < pts.length - 1; i += 1) {
        const p0 = pts[i];
        const p1 = pts[i + 1];
        const cx = (p0.x + p1.x) / 2;
        d += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
      }
      return d;
    };

    const linePath = buildSmoothPath(coords);
    const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${height - padBottom} L ${coords[0].x} ${height - padBottom} Z`;

    const baselineCoords = coords.map((c, idx) => ({
      x: c.x,
      y: Math.max(padTop + 12, Math.min(height - padBottom - 10, c.y - 24 + (idx % 2 === 0 ? -8 : 12))),
    }));
    const baselinePath = buildSmoothPath(baselineCoords);

    const peak = coords.reduce((best, cur) => (cur.y < best.y ? cur : best), coords[0]);

    return { coords, linePath, areaPath, baselineCoords, baselinePath, peak, width, height };
  }, [counts]);

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${points.width} ${points.height}`}
        className="h-52 w-full overflow-visible"
        role="img"
        aria-label="Platform safety and device metrics chart"
      >
        <defs>
          <linearGradient id="wbAreaFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#6EA0F6" stopOpacity="0.38" />
            <stop offset="100%" stopColor="#DCE8FA" stopOpacity="0.03" />
          </linearGradient>
        </defs>

        {[46, 86, 126, 164].map((y) => (
          <line
            key={y}
            x1="20"
            y1={y}
            x2={points.width - 20}
            y2={y}
            stroke="currentColor"
            strokeOpacity="0.07"
            strokeDasharray="3 3"
          />
        ))}

        <path
          d={points.baselinePath}
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.16"
          strokeWidth="1.5"
        />

        <path d={points.areaPath} fill="url(#wbAreaFill)" />
        <path
          d={points.linePath}
          fill="none"
          stroke="#4F86E8"
          strokeWidth="2.5"
          strokeLinecap="round"
        />

        {points.peak && (
          <line
            x1={points.peak.x}
            y1={points.peak.y}
            x2={points.peak.x}
            y2={points.height - 26}
            stroke="#F37021"
            strokeOpacity="0.35"
            strokeDasharray="3 3"
          />
        )}

        {points.baselineCoords.map((pt, idx) => (
          <circle
            key={points.coords[idx].label}
            cx={pt.x}
            cy={pt.y}
            r="3.5"
            className="fill-slate-900 dark:fill-white"
          />
        ))}

        {points.peak && (
          <g transform={`translate(${points.peak.x}, ${Math.max(18, points.peak.y - 26)})`}>
            <rect x="-34" y="-12" width="68" height="24" rx="12" fill="#F37021" />
            <text x="0" y="4" textAnchor="middle" fill="#FFFFFF" fontSize="11" fontWeight="600">
              Optimal
            </text>
          </g>
        )}

        {points.coords.map((pt) => (
          <text
            key={pt.label}
            x={pt.x}
            y={points.height - 6}
            textAnchor="middle"
            className="fill-slate-400 text-[11px] font-medium dark:fill-slate-500"
          >
            {pt.label} ({pt.value})
          </text>
        ))}
      </svg>
    </div>
  );
}

export default function Dashboard() {
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [expandedParents, setExpandedParents] = useState({});
  const [confirmParent, setConfirmParent] = useState(null);
  const [confirmDevice, setConfirmDevice] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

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

  const toggleExpand = (parentId) => {
    setExpandedParents((prev) => ({
      ...prev,
      [parentId]: !prev[parentId],
    }));
  };

  const handleDeleteParent = async () => {
    if (!confirmParent) return;
    try {
      setDeleting(true);
      setError('');
      setNotice('');
      const res = await apiRequest(`/admin/parents/${confirmParent.id}`, { method: 'DELETE' });
      setNotice(
        res?.message ||
          `Deleted parent "${confirmParent.email}" and all connected child devices.`,
      );
      setConfirmParent(null);
      await loadOverview(true);
    } catch (err) {
      setError(err.message || 'Failed to delete parent account.');
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteDevice = async () => {
    if (!confirmDevice) return;
    try {
      setDeleting(true);
      setError('');
      setNotice('');
      const res = await apiRequest(`/admin/devices/${confirmDevice.id}`, { method: 'DELETE' });
      setNotice(res?.message || `Deleted child device "${confirmDevice.deviceName}".`);
      setConfirmDevice(null);
      await loadOverview(true);
    } catch (err) {
      setError(err.message || 'Failed to delete child device.');
    } finally {
      setDeleting(false);
    }
  };

  const counts = overview?.counts || {};
  const system = overview?.system || {};
  const parents = overview?.recentParents || [];
  const totalDevices = counts.totalDevices ?? 0;
  const boundDevices = counts.boundDevices ?? 0;
  const boundRate = totalDevices > 0 ? Math.round((boundDevices / totalDevices) * 100) : 100;
  const todayLabel = new Date().toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard Overview"
        description="Real-time insights for safer, smarter family protection."
        actions={
          <>
            <span className="inline-flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-xs font-medium text-slate-600 shadow-xs dark:border-white/10 dark:bg-[#1F222A] dark:text-slate-300">
              {todayLabel}
            </span>
            <button
              type="button"
              onClick={() => loadOverview(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-2 rounded-full bg-[#111315] px-5 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-black disabled:opacity-60 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200 cursor-pointer"
            >
              <RefreshIcon className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh Data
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

      {loading ? (
        <LoadingState label="Loading platform telemetry..." />
      ) : (
        <>
          {/* Wattbank-style Hero Bento Grid */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            {/* Left Stack: 2 KPI Cards + Signature Sunset Promo Card */}
            <div className="flex flex-col gap-4 xl:col-span-4">
              <StatCard
                label="Total Parents"
                value={counts.totalParents ?? 0}
                unit="accounts"
                trend={`${counts.totalAdmins ?? 0} admins`}
                trendTone="positive"
                subtitle="registered operators"
                icon={UsersIcon}
                tone="orange"
              />

              <StatCard
                label="Child Devices"
                value={boundDevices}
                unit={`/ ${totalDevices} total`}
                trend={`${boundRate}%`}
                trendTone="positive"
                subtitle={`${counts.deviceOwnerCount ?? 0} Device Owner enrolled`}
                icon={SmartphoneIcon}
                tone="sky"
              />

              <div className="wb-promo-gradient relative flex flex-1 flex-col justify-between overflow-hidden rounded-[24px] p-6 text-slate-900 shadow-[0_8px_24px_rgba(243,112,33,0.14)] dark:text-white">
                <div className="inline-flex w-fit items-center gap-1.5 rounded-full bg-white/60 px-3 py-1 text-[11px] font-semibold text-slate-800 backdrop-blur-xs dark:bg-black/30 dark:text-white">
                  <ShieldIcon className="h-3.5 w-3.5 text-[#F37021]" />
                  <span>Protection status · Live data</span>
                </div>

                <div className="mt-5">
                  <p className="text-2xl font-bold leading-snug tracking-tight sm:text-[26px]">
                    Your network is{' '}
                    <span className="italic font-semibold">{boundRate}% protected</span>
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                    Expand any parent row to view and manage all connected child devices directly.
                  </p>
                </div>

                <div className="mt-5 flex flex-wrap gap-2">
                  <Link
                    to="/dashboard/parents"
                    className="inline-flex items-center rounded-full bg-[#F37021] px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-[#e06216]"
                  >
                    Manage all parents
                  </Link>
                  <Link
                    to="/dashboard/browsing"
                    className="inline-flex items-center rounded-full bg-white/75 px-4 py-2 text-xs font-semibold text-slate-800 transition hover:bg-white dark:bg-white/15 dark:text-white dark:hover:bg-white/25"
                  >
                    Safe browsing
                  </Link>
                </div>
              </div>
            </div>

            {/* Right Stack: Area Chart + Unified Expandable Parents & Connected Children */}
            <div className="flex flex-col gap-5 xl:col-span-8">
              <Card className="p-5 sm:p-6">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Safety &amp; Telemetry Distribution
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Live distribution across registered families, bound devices, and SafeBrowser rules
                    </p>
                  </div>
                  <Badge variant="warning">Live Metrics</Badge>
                </div>

                <TelemetryAreaChart counts={counts} />
              </Card>

              {/* Unified Parents & Connected Children Dropdown Section */}
              <Card className="flex-1 overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-white/10">
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Parents &amp; Connected Children
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Click any parent to expand and view their connected child devices
                    </p>
                  </div>
                  <Link
                    to="/dashboard/parents"
                    className="text-xs font-semibold text-slate-700 transition hover:text-[#F37021] dark:text-slate-300 dark:hover:text-[#FF8C42]"
                  >
                    view all
                  </Link>
                </div>

                {parents.length ? (
                  <div className="divide-y divide-slate-100 dark:divide-white/5">
                    {parents.map((parent) => {
                      const isExpanded = Boolean(expandedParents[parent.id]);
                      const childCount = parent.devices?.length ?? parent._count?.devices ?? 0;

                      return (
                        <div key={parent.id} className="transition">
                          {/* Parent Row (Expandable Trigger) */}
                          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 hover:bg-slate-50/70 dark:hover:bg-white/5">
                            <button
                              type="button"
                              onClick={() => toggleExpand(parent.id)}
                              aria-expanded={isExpanded}
                              className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                            >
                              <span
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition-transform duration-200 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 ${
                                  isExpanded ? 'rotate-90 border-[#F37021] text-[#F37021]' : ''
                                }`}
                              >
                                <ChevronRightIcon className="h-3.5 w-3.5" />
                              </span>
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                                  {parent.name || 'Unnamed Parent'}
                                </p>
                                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                                  {parent.email}
                                </p>
                              </div>
                            </button>

                            <div className="flex items-center gap-2 shrink-0">
                              <Badge variant={parent.authProvider === 'GOOGLE' ? 'info' : 'neutral'}>
                                {parent.authProvider}
                              </Badge>
                              <button
                                type="button"
                                onClick={() => toggleExpand(parent.id)}
                                className="inline-flex items-center gap-1.5 rounded-full bg-[#FFF2E8] px-3 py-1 text-xs font-semibold text-[#F37021] transition hover:bg-[#ffe5d2] dark:bg-[#F37021]/15 dark:text-[#FF8C42] cursor-pointer"
                              >
                                <SmartphoneIcon className="h-3.5 w-3.5" />
                                {childCount} {childCount === 1 ? 'Child' : 'Children'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmParent(parent)}
                                title="Delete parent & connected children"
                                className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 cursor-pointer"
                              >
                                <TrashIcon className="h-3.5 w-3.5" />
                                Delete
                              </button>
                            </div>
                          </div>

                          {/* Dropdown Panel: Connected Child Devices */}
                          {isExpanded && (
                            <div className="border-t border-slate-100 bg-[#FAFAFC] px-6 py-3 dark:border-white/5 dark:bg-[#14161B]/60">
                              {parent.devices?.length ? (
                                <div className="space-y-2 pl-4 sm:pl-9">
                                  {parent.devices.map((device) => (
                                    <div
                                      key={device.id}
                                      className="flex flex-col justify-between gap-2 rounded-2xl border border-[#ECEEF2] bg-white px-4 py-3 shadow-2xs dark:border-white/10 dark:bg-[#1F222A] sm:flex-row sm:items-center"
                                    >
                                      <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                                            {device.deviceName}
                                          </p>
                                          <Badge variant={device.isBound ? 'success' : 'neutral'}>
                                            {device.isBound ? 'Bound' : 'Unbound'}
                                          </Badge>
                                          {device.isLocked && <Badge variant="danger">Locked</Badge>}
                                          {device.isInternetBlocked && (
                                            <Badge variant="warning">No Net</Badge>
                                          )}
                                        </div>
                                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                          <span>{device.deviceModel || 'Android'}</span>
                                          <span>·</span>
                                          <span className="inline-flex items-center gap-1">
                                            <BatteryIcon className="h-3 w-3" />
                                            {device.batteryLevel != null ? `${device.batteryLevel}%` : '--'}
                                            {device.isCharging ? ' ⚡' : ''}
                                          </span>
                                          <span>·</span>
                                          <span>Synced {formatRelativeTime(device.lastSyncedAt)}</span>
                                        </div>
                                      </div>

                                      <div className="flex items-center gap-2 shrink-0">
                                        <Link
                                          to={`/dashboard/devices/${device.id}`}
                                          className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 transition hover:border-[#F37021] hover:text-[#F37021] dark:border-white/10 dark:bg-white/5 dark:text-slate-200"
                                        >
                                          Inspect
                                        </Link>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDevice(device)}
                                          className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 dark:bg-rose-500/15 dark:text-rose-300 cursor-pointer"
                                        >
                                          <TrashIcon className="h-3 w-3" />
                                          Delete
                                        </button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <p className="pl-4 text-xs text-slate-400 sm:pl-9">
                                  No child devices connected to this parent.
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <EmptyState
                    icon={UsersIcon}
                    title="No parents registered"
                    description="Registered parents and their connected child devices will appear here."
                  />
                )}
              </Card>
            </div>
          </div>

          {/* Secondary Operational KPI Row */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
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
              subtitle={`Uptime ${formatUptime(system.uptimeSeconds)}`}
              icon={ActivityIcon}
              tone="indigo"
            />
          </div>

          {/* Recent Admin Audit Trail */}
          <Card>
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-white/10">
              <div className="flex items-center gap-2">
                <ClipboardListIcon className="h-4 w-4 text-[#F37021]" />
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Recent Admin Audit Trail
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Latest administrative actions &amp; deletions
                  </p>
                </div>
              </div>
              <Link
                to="/dashboard/audit-logs"
                className="text-xs font-semibold text-slate-700 transition hover:text-[#F37021] dark:text-slate-300"
              >
                view all
              </Link>
            </div>

            {overview?.recentAuditLogs?.length ? (
              <div className="divide-y divide-slate-100 dark:divide-white/5">
                {overview.recentAuditLogs.slice(0, 5).map((log) => (
                  <div
                    key={log.id}
                    className="flex flex-col justify-between gap-1 px-6 py-3 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {log.action.replaceAll('_', ' ')}
                      </p>
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {log.admin?.email || 'System'} · {log.targetType}
                      </p>
                    </div>
                    <span className="text-[11px] text-slate-400 shrink-0">
                      {formatRelativeTime(log.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                icon={ClipboardListIcon}
                title="No audit events yet"
                description="Admin actions such as deletions and policy changes are recorded here."
              />
            )}
          </Card>
        </>
      )}

      <ConfirmModal
        open={Boolean(confirmParent)}
        title="Delete Parent Account?"
        description={
          confirmParent
            ? `You are about to permanently delete "${confirmParent.name || confirmParent.email}" (${confirmParent.email}).`
            : ''
        }
        warning={
          confirmParent
            ? `Cascade Warning: Deleting this parent will also permanently delete all ${
                confirmParent.devices?.length ?? confirmParent._count?.devices ?? 0
              } connected child device(s), revoke active Parent & SafeBrowser sessions, and clear hardware locks.`
            : ''
        }
        confirmLabel="Delete Parent & Children"
        busy={deleting}
        onConfirm={handleDeleteParent}
        onCancel={() => setConfirmParent(null)}
      />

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
        busy={deleting}
        onConfirm={handleDeleteDevice}
        onCancel={() => setConfirmDevice(null)}
      />
    </div>
  );
}
