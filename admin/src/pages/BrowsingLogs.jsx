import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { GlobeIcon, RefreshIcon, SearchIcon } from '../components/Icons';
import {
  Badge,
  Card,
  EmptyState,
  LoadingState,
  PageHeader,
  Pagination,
} from '../components/UiPrimitives';

const ACTIONS = ['ALL', 'BLOCKED', 'FLAGGED', 'ALLOWED'];

export default function BrowsingLogs() {
  const [logs, setLogs] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [action, setAction] = useState('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadLogs = useCallback(async () => {
    try {
      setError('');
      setLoading(true);
      const res = await apiRequest('/admin/browsing-logs', {
        params: { page, limit: 15, action, search: search.trim() },
      });
      setLogs(res.data || []);
      setPagination(res.pagination || null);
    } catch (err) {
      setError(err.message || 'Failed to load browsing logs.');
    } finally {
      setLoading(false);
    }
  }, [page, action, search]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadLogs();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadLogs]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Safe Browsing Logs"
        description="Inspect allowed, flagged, and blocked DNS/URL events across all child devices."
        actions={
          <button
            type="button"
            onClick={loadLogs}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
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
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-sm">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Filter by domain, URL, or page title..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-900"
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
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  action === item
                    ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                {item}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <LoadingState label="Loading browsing logs..." />
        ) : logs.length === 0 ? (
          <EmptyState
            icon={GlobeIcon}
            title="No browsing logs recorded"
            description="DNS and SafeBrowser events will appear here when children browse."
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3.5">Domain & URL</th>
                    <th className="px-5 py-3.5">Device</th>
                    <th className="px-5 py-3.5">Action</th>
                    <th className="px-5 py-3.5">Category / Reason</th>
                    <th className="px-5 py-3.5">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {logs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="max-w-xs px-5 py-3.5">
                        <p className="truncate font-semibold text-slate-900 dark:text-white">
                          {log.domain}
                        </p>
                        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                          {log.url}
                        </p>
                      </td>
                      <td className="px-5 py-3.5 text-xs">
                        <p className="font-medium text-slate-800 dark:text-slate-200">
                          {log.childDevice?.deviceName}
                        </p>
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
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination pagination={pagination} onPageChange={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
