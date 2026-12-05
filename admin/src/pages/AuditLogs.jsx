import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { ClipboardListIcon, RefreshIcon } from '../components/Icons';
import {
  Badge,
  Card,
  EmptyState,
  LoadingState,
  PageHeader,
  Pagination,
} from '../components/UiPrimitives';

export default function AuditLogs() {
  const [logs, setLogs] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadLogs = useCallback(async () => {
    try {
      setError('');
      setLoading(true);
      const res = await apiRequest('/admin/audit-logs', { params: { page, limit: 15 } });
      setLogs(res.data || []);
      setPagination(res.pagination || null);
    } catch (err) {
      setError(err.message || 'Failed to load audit logs.');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    let active = true;
    apiRequest('/admin/audit-logs', { params: { page, limit: 15 } })
      .then((res) => {
        if (active) {
          setLogs(res.data || []);
          setPagination(res.pagination || null);
          setError('');
        }
      })
      .catch((err) => {
        if (active) setError(err.message || 'Failed to load audit logs.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admin Audit Trail"
        description="Immutable security log of administrative logins, policy overrides, and account changes."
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
        {loading ? (
          <LoadingState label="Loading audit logs..." />
        ) : logs.length === 0 ? (
          <EmptyState
            icon={ClipboardListIcon}
            title="No audit events yet"
            description="Administrative operations will be recorded here automatically."
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3.5">Action</th>
                    <th className="px-5 py-3.5">Operator</th>
                    <th className="px-5 py-3.5">Target</th>
                    <th className="px-5 py-3.5">Details</th>
                    <th className="px-5 py-3.5">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {logs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="px-5 py-3.5">
                        <Badge variant="info">{log.action.replace(/_/g, ' ')}</Badge>
                      </td>
                      <td className="px-5 py-3.5 text-xs">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {log.admin?.name || 'Admin'}
                        </p>
                        <p className="text-slate-500 dark:text-slate-400">{log.admin?.email}</p>
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs text-slate-600 dark:text-slate-300">
                        {log.targetType || 'SYSTEM'}
                        {log.targetId ? ` · ${log.targetId.slice(0, 8)}...` : ''}
                      </td>
                      <td className="max-w-xs truncate px-5 py-3.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {log.details ? JSON.stringify(log.details) : '--'}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-xs text-slate-500 dark:text-slate-400">
                        {formatDateTime(log.createdAt)}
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
