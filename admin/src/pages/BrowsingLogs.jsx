import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../lib/api';
import { formatDateTime, formatRelativeTime } from '../lib/format';
import {
  evaluateUrlPolicy,
  loadOfflineCache,
  saveOfflineCache,
} from '../lib/safeBrowsingFilter';
import {
  GlobeIcon,
  LockIcon,
  RefreshIcon,
  SearchIcon,
  ShieldIcon,
  TrashIcon,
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

const ACTIONS = ['ALL', 'BLOCKED', 'FLAGGED', 'ALLOWED'];
const TABS = [
  { key: 'logs', label: 'Violation Alerts & Logs' },
  { key: 'rules', label: 'Policy Rules & Sync' },
  { key: 'simulator', label: 'Filter & SafeSearch Test' },
];

export default function BrowsingLogs() {
  const [activeTab, setActiveTab] = useState('logs');

  // Logs state
  const [logs, setLogs] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [action, setAction] = useState('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [liveSync, setLiveSync] = useState(true);

  // Rules & devices state
  const [rules, setRules] = useState([]);
  const [devices, setDevices] = useState([]);
  const [loadingRules, setLoadingRules] = useState(true);
  const [ruleFilterDevice, setRuleFilterDevice] = useState('');
  const [ruleSearch, setRuleSearch] = useState('');
  const [newRuleDevice, setNewRuleDevice] = useState('');
  const [newRuleDomain, setNewRuleDomain] = useState('');
  const [newRuleType, setNewRuleType] = useState('BLOCK');
  const [newRuleCategory, setNewRuleCategory] = useState('CUSTOM');
  const [savingRule, setSavingRule] = useState(false);

  // Simulator state
  const [simUrl, setSimUrl] = useState('https://www.google.com/search?q=science+homework');
  const [simDeviceId, setSimDeviceId] = useState('');
  const [simSafeSearch, setSimSafeSearch] = useState(true);

  // Feedback & offline cache state
  const [offlineFallback, setOfflineFallback] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmClearLogs, setConfirmClearLogs] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);

  const loadLogs = useCallback(async ({ silent = false } = {}) => {
    try {
      if (!silent) setLoadingLogs(true);
      const res = await apiRequest('/admin/browsing-logs', {
        params: { page, limit: 15, action, search: search.trim() },
      });
      const data = res.data || [];
      setLogs(data);
      setPagination(res.pagination || null);
      saveOfflineCache('logs', data);
      setOfflineFallback(null);
      setError('');
    } catch (err) {
      const cached = loadOfflineCache('logs');
      if (cached?.data) {
        setLogs(cached.data);
        setOfflineFallback(cached.savedAt);
        setError('');
      } else {
        setError(err.message || 'Failed to load browsing logs.');
      }
    } finally {
      if (!silent) setLoadingLogs(false);
    }
  }, [page, action, search]);

  const loadRules = useCallback(async () => {
    try {
      setLoadingRules(true);
      const res = await apiRequest('/admin/safe-browsing/rules', {
        params: {
          childDeviceId: ruleFilterDevice || undefined,
          search: ruleSearch.trim() || undefined,
        },
      });
      const nextRules = res.data?.rules || [];
      const nextDevices = res.data?.devices || [];
      setRules(nextRules);
      setDevices(nextDevices);
      setNewRuleDevice((prev) => prev || nextDevices[0]?.id || '');
      saveOfflineCache('rules', { rules: nextRules, devices: nextDevices });
      setOfflineFallback(null);
    } catch (err) {
      const cached = loadOfflineCache('rules');
      if (cached?.data) {
        setRules(cached.data.rules || []);
        setDevices(cached.data.devices || []);
        setOfflineFallback(cached.savedAt);
      } else {
        setError(err.message || 'Failed to load Safe Browsing rules.');
      }
    } finally {
      setLoadingRules(false);
    }
  }, [ruleFilterDevice, ruleSearch]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadLogs();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadLogs]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadRules();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadRules]);

  // Real-time 10s polling when Live Sync is active on Violation Alerts tab
  useEffect(() => {
    if (!liveSync || activeTab !== 'logs') return undefined;
    const interval = setInterval(() => {
      loadLogs({ silent: true });
    }, 10000);
    return () => clearInterval(interval);
  }, [liveSync, activeTab, loadLogs]);

  const handleDeleteLog = async (logId) => {
    try {
      setError('');
      await apiRequest(`/admin/browsing-logs/${logId}`, { method: 'DELETE' });
      setLogs((prev) => prev.filter((item) => item.id !== logId));
    } catch (err) {
      setError(err.message || 'Failed to delete browsing log.');
    }
  };

  const handleClearFilteredLogs = async () => {
    try {
      setClearingLogs(true);
      setError('');
      const res = await apiRequest('/admin/browsing-logs', {
        method: 'DELETE',
        params: { action },
      });
      setNotice(res?.message || 'Cleared browsing logs.');
      setConfirmClearLogs(false);
      await loadLogs();
    } catch (err) {
      setError(err.message || 'Failed to clear browsing logs.');
    } finally {
      setClearingLogs(false);
    }
  };

  const handleLockDevice = async (deviceId, deviceName) => {
    try {
      setError('');
      setNotice('');
      await apiRequest(`/admin/devices/${deviceId}/controls`, {
        method: 'PATCH',
        body: { isLocked: true },
      });
      setNotice(`Locked "${deviceName || 'Child Device'}" following policy violation.`);
      await loadLogs({ silent: true });
    } catch (err) {
      setError(err.message || 'Failed to lock child device.');
    }
  };

  const handleCreateRule = async (e) => {
    e.preventDefault();
    if (!newRuleDevice || !newRuleDomain.trim()) return;
    try {
      setSavingRule(true);
      setError('');
      setNotice('');
      const res = await apiRequest('/admin/safe-browsing/rules', {
        method: 'POST',
        body: {
          childDeviceId: newRuleDevice,
          domain: newRuleDomain.trim(),
          ruleType: newRuleType,
          category: newRuleCategory,
          isActive: true,
        },
      });
      setNotice(res?.message || 'Policy rule saved and synced.');
      setNewRuleDomain('');
      await loadRules();
    } catch (err) {
      setError(err.message || 'Failed to save Safe Browsing rule.');
    } finally {
      setSavingRule(false);
    }
  };

  const handleToggleRule = async (rule) => {
    try {
      setError('');
      await apiRequest(`/admin/safe-browsing/rules/${rule.id}`, {
        method: 'PATCH',
        body: { isActive: !rule.isActive },
      });
      setRules((prev) =>
        prev.map((r) => (r.id === rule.id ? { ...r, isActive: !r.isActive } : r)),
      );
      setNotice(`Synced rule "${rule.domain}" (${!rule.isActive ? 'Enabled' : 'Paused'}).`);
    } catch (err) {
      setError(err.message || 'Failed to update rule.');
    }
  };

  const handleDeleteRule = async (rule) => {
    try {
      setError('');
      await apiRequest(`/admin/safe-browsing/rules/${rule.id}`, { method: 'DELETE' });
      setRules((prev) => prev.filter((r) => r.id !== rule.id));
      setNotice(`Removed rule "${rule.domain}" and synced policy.`);
    } catch (err) {
      setError(err.message || 'Failed to delete rule.');
    }
  };

  const simulatorResult = useMemo(() => {
    const scopedRules = simDeviceId
      ? rules.filter((r) => r.childDeviceId === simDeviceId)
      : rules;
    return evaluateUrlPolicy(simUrl, {
      rules: scopedRules,
      safeSearchEnabled: simSafeSearch,
    });
  }, [simUrl, simDeviceId, simSafeSearch, rules]);

  const blockedCount = logs.filter((l) => l.action === 'BLOCKED').length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Safe Browsing & Policy Console"
        description="Monitor real-time violation alerts, sync domain/keyword rules, and test SafeSearch filtering."
        actions={
          <>
            <button
              type="button"
              onClick={() => setLiveSync((prev) => !prev)}
              className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold transition cursor-pointer ${
                liveSync
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
                  : 'border-[#E5E7EB] bg-white text-slate-600 dark:border-white/10 dark:bg-[#1F222A] dark:text-slate-300'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  liveSync ? 'animate-pulse bg-emerald-500' : 'bg-slate-400'
                }`}
              />
              {liveSync ? 'Live Sync On' : 'Live Sync Paused'}
            </button>

            <button
              type="button"
              onClick={() => {
                loadLogs();
                loadRules();
              }}
              className="inline-flex items-center gap-2 rounded-full bg-[#111315] px-5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-black dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200 cursor-pointer"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              Sync Now
            </button>
          </>
        }
      />

      {offlineFallback && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          Offline Cache Fallback active — showing locally cached Safe Browsing data from{' '}
          {formatRelativeTime(offlineFallback)}.
        </div>
      )}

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

      {/* Wattbank Tab Switcher */}
      <div className="flex flex-wrap items-center gap-2">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition cursor-pointer ${
              activeTab === tab.key
                ? 'bg-[#111315] text-white shadow-xs dark:bg-white dark:text-slate-900'
                : 'border border-[#E5E7EB] bg-white text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:bg-[#1F222A] dark:text-slate-300'
            }`}
          >
            <span>{tab.label}</span>
            {tab.key === 'logs' && blockedCount > 0 && (
              <span className="rounded-full bg-[#F37021] px-1.5 py-0.5 text-[10px] font-bold text-white">
                {blockedCount}
              </span>
            )}
            {tab.key === 'rules' && (
              <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-white/15 dark:text-slate-200">
                {rules.length}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* TAB 1: VIOLATION ALERTS & LOGS */}
      {activeTab === 'logs' && (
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
                placeholder="Filter by domain, URL, or page title..."
                className="w-full rounded-full border border-transparent bg-[#EFEFF3] py-2 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#F37021]/40 focus:bg-white focus:outline-none dark:bg-white/5 dark:text-slate-100 dark:focus:bg-[#14161B]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {ACTIONS.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => {
                    setPage(1);
                    setAction(item);
                  }}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    action === item
                      ? 'bg-[#111315] text-white dark:bg-white dark:text-slate-900'
                      : 'bg-[#F4F5F7] text-slate-600 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10'
                  }`}
                >
                  {item}
                </button>
              ))}
              {logs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmClearLogs(true)}
                  className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-3.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 cursor-pointer"
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                  Clear
                </button>
              )}
            </div>
          </div>

          {loadingLogs ? (
            <LoadingState label="Loading browsing logs..." />
          ) : logs.length === 0 ? (
            <EmptyState
              icon={GlobeIcon}
              title="No browsing logs recorded"
              description="Allowed visits and blocked violation alerts will appear here in real time."
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:border-white/10 dark:text-slate-500">
                    <tr>
                      <th className="px-6 py-3.5">Domain &amp; URL</th>
                      <th className="px-5 py-3.5">Child Device</th>
                      <th className="px-5 py-3.5">Status</th>
                      <th className="px-5 py-3.5">Reason / Category</th>
                      <th className="px-5 py-3.5">Timestamp</th>
                      <th className="px-6 py-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {logs.map((log) => (
                      <tr key={log.id} className="transition hover:bg-slate-50/70 dark:hover:bg-white/5">
                        <td className="max-w-xs px-6 py-3.5">
                          <p className="truncate font-semibold text-slate-900 dark:text-white">
                            {log.domain}
                          </p>
                          <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                            {log.url}
                          </p>
                        </td>
                        <td className="px-5 py-3.5 text-xs">
                          <Link
                            to={`/dashboard/devices/${log.childDevice?.id}`}
                            className="font-semibold text-slate-800 hover:text-[#F37021] dark:text-slate-200"
                          >
                            {log.childDevice?.deviceName || 'Child Device'}
                          </Link>
                          <p className="text-slate-500 dark:text-slate-400">
                            {log.childDevice?.parent?.email}
                          </p>
                        </td>
                        <td className="px-5 py-3.5">
                          <Badge
                            variant={
                              log.action === 'BLOCKED'
                                ? 'danger'
                                : log.action === 'FLAGGED'
                                ? 'warning'
                                : 'success'
                            }
                          >
                            {log.action}
                          </Badge>
                        </td>
                        <td className="px-5 py-3.5 text-xs text-slate-500 dark:text-slate-400">
                          {log.blockReason || log.category || 'General'}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3.5 text-xs text-slate-500 dark:text-slate-400">
                          {formatDateTime(log.visitedAt)}
                        </td>
                        <td className="px-6 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {log.action === 'BLOCKED' && log.childDevice?.id && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleLockDevice(log.childDevice.id, log.childDevice.deviceName)
                                }
                                title="Lock child device"
                                className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-300 cursor-pointer"
                              >
                                <LockIcon className="h-3 w-3" />
                                Lock
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteLog(log.id)}
                              title="Delete log"
                              className="inline-flex items-center rounded-full p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-400 cursor-pointer"
                            >
                              <TrashIcon className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination pagination={pagination} onPageChange={setPage} />
            </>
          )}
        </Card>
      )}

      {/* TAB 2: POLICY RULES & SYNC */}
      {activeTab === 'rules' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <Card className="p-5 sm:p-6 xl:col-span-4">
            <div className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[#FFF2E8] text-[#F37021] dark:bg-[#F37021]/15">
                <ShieldIcon className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Add &amp; Sync Policy Rule
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Pushes real-time `policy_updated` to SafeBrowser
                </p>
              </div>
            </div>

            <form onSubmit={handleCreateRule} className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  Target Child Device
                </label>
                <select
                  value={newRuleDevice}
                  onChange={(e) => setNewRuleDevice(e.target.value)}
                  required
                  className="w-full rounded-2xl border border-slate-200 bg-[#FAFAFC] px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#F37021] focus:outline-none dark:border-white/10 dark:bg-[#14161B] dark:text-slate-100"
                >
                  {devices.length === 0 && <option value="">No child devices found</option>}
                  {devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.deviceName} ({d.parent?.email || 'No parent'})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                    Rule Type
                  </label>
                  <select
                    value={newRuleType}
                    onChange={(e) => setNewRuleType(e.target.value)}
                    className="w-full rounded-2xl border border-slate-200 bg-[#FAFAFC] px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#F37021] focus:outline-none dark:border-white/10 dark:bg-[#14161B] dark:text-slate-100"
                  >
                    <option value="BLOCK">BLOCK</option>
                    <option value="ALLOW">ALLOW</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                    Category
                  </label>
                  <select
                    value={newRuleCategory}
                    onChange={(e) => setNewRuleCategory(e.target.value)}
                    className="w-full rounded-2xl border border-slate-200 bg-[#FAFAFC] px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#F37021] focus:outline-none dark:border-white/10 dark:bg-[#14161B] dark:text-slate-100"
                  >
                    <option value="CUSTOM">Domain</option>
                    <option value="KEYWORD">Blocked Keyword</option>
                    <option value="ADULT">Adult</option>
                    <option value="SOCIAL">Social Media</option>
                    <option value="GAMING">Gaming</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  {newRuleCategory === 'KEYWORD' ? 'Keyword' : 'Domain Name'}
                </label>
                <input
                  type="text"
                  required
                  value={newRuleDomain}
                  onChange={(e) => setNewRuleDomain(e.target.value)}
                  placeholder={newRuleCategory === 'KEYWORD' ? 'e.g. gambling' : 'e.g. example.com'}
                  className="w-full rounded-2xl border border-slate-200 bg-[#FAFAFC] px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#F37021] focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#14161B] dark:text-slate-100"
                />
              </div>

              <button
                type="submit"
                disabled={savingRule || !newRuleDevice}
                className="w-full rounded-full bg-[#F37021] py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#e06216] disabled:opacity-50 cursor-pointer"
              >
                {savingRule ? 'Syncing Rule...' : 'Save & Sync Rule'}
              </button>
            </form>
          </Card>

          <Card className="xl:col-span-8">
            <div className="flex flex-col gap-3 border-b border-slate-100 p-4 dark:border-white/10 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 sm:max-w-xs">
                <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={ruleSearch}
                  onChange={(e) => setRuleSearch(e.target.value)}
                  placeholder="Search rules or keywords..."
                  className="w-full rounded-full border border-transparent bg-[#EFEFF3] py-2 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#F37021]/40 focus:bg-white focus:outline-none dark:bg-white/5 dark:text-slate-100"
                />
              </div>

              <select
                value={ruleFilterDevice}
                onChange={(e) => setRuleFilterDevice(e.target.value)}
                className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 dark:border-white/10 dark:bg-[#14161B] dark:text-slate-200"
              >
                <option value="">All Child Devices</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.deviceName}
                  </option>
                ))}
              </select>
            </div>

            {loadingRules ? (
              <LoadingState label="Loading Safe Browsing policy rules..." />
            ) : rules.length === 0 ? (
              <EmptyState
                icon={ShieldIcon}
                title="No policy rules configured"
                description="Add a blocked domain, allowlist entry, or keyword rule on the left."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:border-white/10 dark:text-slate-500">
                    <tr>
                      <th className="px-6 py-3">Domain / Keyword</th>
                      <th className="px-4 py-3">Child Device</th>
                      <th className="px-4 py-3">Rule</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-6 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {rules.map((rule) => (
                      <tr key={rule.id} className="hover:bg-slate-50/70 dark:hover:bg-white/5">
                        <td className="px-6 py-3.5">
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {rule.domain}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {rule.category || 'CUSTOM'}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-700 dark:text-slate-300">
                          {rule.childDevice?.deviceName || 'Device'}
                        </td>
                        <td className="px-4 py-3.5">
                          <Badge variant={rule.ruleType === 'ALLOW' ? 'success' : 'danger'}>
                            {rule.ruleType}
                          </Badge>
                        </td>
                        <td className="px-4 py-3.5">
                          <button
                            type="button"
                            onClick={() => handleToggleRule(rule)}
                            className={`rounded-full px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                              rule.isActive
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                                : 'bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-400'
                            }`}
                          >
                            {rule.isActive ? 'Active' : 'Paused'}
                          </button>
                        </td>
                        <td className="px-6 py-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteRule(rule)}
                            className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:bg-rose-500/15 dark:text-rose-300 cursor-pointer"
                          >
                            <TrashIcon className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 3: REAL-TIME FILTER & SAFESEARCH SIMULATOR */}
      {activeTab === 'simulator' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <Card className="p-6 xl:col-span-6">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Real-Time URL Filter &amp; SafeSearch Inspector
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Test how the SafeBrowser engine evaluates domains, blocked keywords, raw IPs, non-HTTP schemes, and SafeSearch query enforcement.
            </p>

            <div className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  Test URL
                </label>
                <input
                  type="text"
                  value={simUrl}
                  onChange={(e) => setSimUrl(e.target.value)}
                  placeholder="https://www.google.com/search?q=..."
                  className="w-full rounded-2xl border border-slate-200 bg-[#FAFAFC] px-4 py-2.5 text-sm text-slate-900 focus:border-[#F37021] focus:bg-white focus:outline-none dark:border-white/10 dark:bg-[#14161B] dark:text-slate-100"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                {[
                  'https://www.google.com/search?q=homework',
                  'https://www.bing.com/search?q=science',
                  'https://duckduckgo.com/?q=books',
                  'http://192.168.1.1/login',
                  'ftp://files.example.org',
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setSimUrl(sample)}
                    className="rounded-full bg-[#F4F5F7] px-3 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-300 cursor-pointer"
                  >
                    {sample}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                    Policy Scope
                  </label>
                  <select
                    value={simDeviceId}
                    onChange={(e) => setSimDeviceId(e.target.value)}
                    className="w-full rounded-2xl border border-slate-200 bg-[#FAFAFC] px-3.5 py-2.5 text-sm text-slate-900 dark:border-white/10 dark:bg-[#14161B] dark:text-slate-100"
                  >
                    <option value="">All Active Rules ({rules.length})</option>
                    {devices.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.deviceName}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() => setSimSafeSearch((prev) => !prev)}
                    className={`flex w-full items-center justify-between rounded-2xl border px-4 py-2.5 text-xs font-semibold transition cursor-pointer ${
                      simSafeSearch
                        ? 'border-[#F37021] bg-[#FFF5EE] text-[#F37021] dark:bg-[#F37021]/10'
                        : 'border-slate-200 bg-[#FAFAFC] text-slate-600 dark:border-white/10 dark:bg-[#14161B] dark:text-slate-300'
                    }`}
                  >
                    <span>Enforce SafeSearch</span>
                    <span>{simSafeSearch ? 'ON' : 'OFF'}</span>
                  </button>
                </div>
              </div>
            </div>
          </Card>

          <Card className="flex flex-col justify-between p-6 xl:col-span-6">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Evaluation Result
                </span>
                <Badge variant={simulatorResult.allowed ? 'success' : 'danger'}>
                  {simulatorResult.allowed ? 'ALLOWED' : 'BLOCKED BY PARENTAL CONTROL'}
                </Badge>
              </div>

              <div
                className={`mt-4 rounded-[20px] border p-5 ${
                  simulatorResult.allowed
                    ? 'border-emerald-200/80 bg-emerald-50/70 dark:border-emerald-500/25 dark:bg-emerald-500/10'
                    : 'border-rose-200/80 bg-rose-50/70 dark:border-rose-500/25 dark:bg-rose-500/10'
                }`}
              >
                <p className="text-base font-bold text-slate-900 dark:text-white">
                  {simulatorResult.allowed
                    ? 'Request Permitted'
                    : 'Blocked by Parental Control'}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {simulatorResult.message}
                </p>

                {simulatorResult.safeSearchEngine && (
                  <p className="mt-3 inline-flex rounded-full bg-white/80 px-3 py-1 text-[11px] font-semibold text-[#F37021] dark:bg-black/30">
                    {simulatorResult.safeSearchEngine}
                  </p>
                )}
              </div>

              {simulatorResult.finalUrl && (
                <div className="mt-4">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Final Resolved URL
                  </p>
                  <p className="mt-1 break-all rounded-2xl bg-[#F4F5F7] p-3 font-mono text-xs text-slate-800 dark:bg-white/5 dark:text-slate-200">
                    {simulatorResult.finalUrl}
                  </p>
                </div>
              )}
            </div>

            <div className="mt-5 border-t border-slate-100 pt-4 text-[11px] text-slate-500 dark:border-white/10 dark:text-slate-400">
              Checks applied: Non-HTTP/HTTPS scheme block · Raw IPv4/IPv6 block · Explicit allowlist · Domain blacklist · Keyword filter · Google/Bing/DuckDuckGo SafeSearch enforcement.
            </div>
          </Card>
        </div>
      )}

      <ConfirmModal
        open={confirmClearLogs}
        title="Clear Browsing Logs?"
        description={`This will permanently delete ${action === 'ALL' ? 'all' : action} browsing history and violation log entries.`}
        confirmLabel="Clear Logs"
        busy={clearingLogs}
        onConfirm={handleClearFilteredLogs}
        onCancel={() => setConfirmClearLogs(false)}
      />
    </div>
  );
}
