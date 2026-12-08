import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { BellIcon, CheckIcon, CloseIcon, RefreshIcon } from '../components/Icons';
import {
  Badge,
  Card,
  EmptyState,
  LoadingState,
  PageHeader,
  Pagination,
} from '../components/UiPrimitives';

const STATUS_OPTIONS = ['ALL', 'PENDING', 'APPROVED', 'REJECTED', 'EXPIRED'];

export default function Requests() {
  const [requests, setRequests] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [actingId, setActingId] = useState(null);
  const [error, setError] = useState('');

  const loadRequests = useCallback(async () => {
    try {
      setError('');
      setLoading(true);
      const res = await apiRequest('/admin/requests', {
        params: { page, limit: 12, status },
      });
      setRequests(res.data || []);
      setPagination(res.pagination || null);
    } catch (err) {
      setError(err.message || 'Failed to load permission requests.');
    } finally {
      setLoading(false);
    }
  }, [page, status]);

  useEffect(() => {
    let active = true;
    apiRequest('/admin/requests', { params: { page, limit: 12, status } })
      .then((res) => {
        if (active) {
          setRequests(res.data || []);
          setPagination(res.pagination || null);
          setError('');
        }
      })
      .catch((err) => {
        if (active) setError(err.message || 'Failed to load permission requests.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, status]);

  const handleModerate = async (requestId, nextStatus) => {
    try {
      setActingId(requestId);
      setError('');
      await apiRequest(`/admin/requests/${requestId}`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      setRequests((prev) =>
        prev.map((r) => (r.id === requestId ? { ...r, status: nextStatus } : r)),
      );
    } catch (err) {
      setError(err.message || 'Failed to update permission request.');
    } finally {
      setActingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Permission Requests"
        description="Review and moderate child app-install, uninstall, and website access requests."
        actions={
          <button
            type="button"
            onClick={loadRequests}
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
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-4 dark:border-slate-800">
          {STATUS_OPTIONS.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => {
                setPage(1);
                setStatus(item);
              }}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                status === item
                  ? 'bg-[#111315] text-white dark:bg-white dark:text-slate-900'
                  : 'bg-[#F4F5F7] text-slate-600 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10'
              }`}
            >
              {item}
            </button>
          ))}
        </div>

        {loading ? (
          <LoadingState label="Loading permission requests..." />
        ) : requests.length === 0 ? (
          <EmptyState
            icon={BellIcon}
            title="No permission requests"
            description="No requests match the selected status filter."
          />
        ) : (
          <>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {requests.map((req) => (
                <div
                  key={req.id}
                  className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center sm:px-5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">
                        {req.appName || req.packageName || 'Permission Request'}
                      </span>
                      <Badge variant="info">{req.type.replace(/_/g, ' ')}</Badge>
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
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Device: <strong className="text-slate-700 dark:text-slate-300">{req.childDevice?.deviceName}</strong> · Parent:{' '}
                      {req.childDevice?.parent?.email} · {formatDateTime(req.createdAt)}
                    </p>
                    {req.reason && (
                      <p className="text-xs italic text-slate-600 dark:text-slate-400">
                        “{req.reason}”
                      </p>
                    )}
                  </div>

                  {req.status === 'PENDING' && (
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        disabled={actingId === req.id}
                        onClick={() => handleModerate(req.id, 'APPROVED')}
                        className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckIcon className="h-3.5 w-3.5" />
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={actingId === req.id}
                        onClick={() => handleModerate(req.id, 'REJECTED')}
                        className="inline-flex items-center gap-1 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                      >
                        <CloseIcon className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <Pagination pagination={pagination} onPageChange={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
