import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../lib/api';
import { formatDateTime, formatRelativeTime } from '../lib/format';
import { RefreshIcon, SearchIcon, TrashIcon, UsersIcon } from '../components/Icons';
import {
  Badge,
  Card,
  ConfirmModal,
  EmptyState,
  LoadingState,
  PageHeader,
  Pagination,
} from '../components/UiPrimitives';

export default function Parents() {
  const [searchParams] = useSearchParams();
  const urlSearch = searchParams.get('search') || '';
  const [prevUrlSearch, setPrevUrlSearch] = useState(urlSearch);
  const [parents, setParents] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [search, setSearch] = useState(urlSearch);
  const [provider, setProvider] = useState('ALL');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmTarget, setConfirmTarget] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  if (urlSearch !== prevUrlSearch) {
    setPrevUrlSearch(urlSearch);
    setSearch(urlSearch);
    setPage(1);
  }

  const loadParents = useCallback(async () => {
    try {
      setError('');
      setLoading(true);
      const res = await apiRequest('/admin/parents', {
        params: { page, limit: 10, search: search.trim(), provider },
      });
      setParents(res.data || []);
      setPagination(res.pagination || null);
    } catch (err) {
      setError(err.message || 'Failed to load parent accounts.');
    } finally {
      setLoading(false);
    }
  }, [page, search, provider]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadParents();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadParents]);

  const handleConfirmDelete = async () => {
    if (!confirmTarget) return;
    const parent = confirmTarget;
    try {
      setError('');
      setNotice('');
      setDeletingId(parent.id);
      const res = await apiRequest(`/admin/parents/${parent.id}`, { method: 'DELETE' });
      setNotice(
        res?.message ||
          `Deleted parent "${parent.email}" and all connected child devices.`,
      );
      setConfirmTarget(null);
      await loadParents();
    } catch (err) {
      setError(err.message || 'Failed to delete parent account.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Parent Accounts"
        description="Search registered families, inspect connected child devices, and remove parent accounts."
        actions={
          <button
            type="button"
            onClick={loadParents}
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
        {/* Filter Bar */}
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 dark:border-white/10 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-sm">
            <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Search by parent name or email..."
              className="w-full rounded-full border border-transparent bg-[#EFEFF3] py-2 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#F37021]/40 focus:bg-white focus:outline-none dark:bg-white/5 dark:text-slate-100 dark:focus:bg-[#14161B]"
            />
          </div>

          <div className="flex items-center gap-2">
            {['ALL', 'LOCAL', 'GOOGLE'].map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setPage(1);
                  setProvider(item);
                }}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  provider === item
                    ? 'bg-[#111315] text-white dark:bg-white dark:text-slate-900'
                    : 'bg-[#F4F5F7] text-slate-600 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10'
                }`}
              >
                {item}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <LoadingState label="Loading parent accounts..." />
        ) : parents.length === 0 ? (
          <EmptyState
            icon={UsersIcon}
            title="No parent accounts found"
            description="Try adjusting your search query or auth provider filter."
          />
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:border-white/10 dark:text-slate-500">
                  <tr>
                    <th className="px-6 py-3.5">Parent</th>
                    <th className="px-5 py-3.5">Provider</th>
                    <th className="px-5 py-3.5">Connected Children</th>
                    <th className="px-5 py-3.5">Last Login</th>
                    <th className="px-5 py-3.5">Joined</th>
                    <th className="px-6 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {parents.map((parent) => (
                    <tr key={parent.id} className="transition hover:bg-slate-50/70 dark:hover:bg-white/5">
                      <td className="px-6 py-4">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {parent.name || 'Unnamed Parent'}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">{parent.email}</p>
                      </td>
                      <td className="px-5 py-4">
                        <Badge variant={parent.authProvider === 'GOOGLE' ? 'info' : 'neutral'}>
                          {parent.authProvider}
                        </Badge>
                      </td>
                      <td className="px-5 py-4">
                        {parent.devices?.length ? (
                          <div className="flex flex-wrap gap-1.5">
                            {parent.devices.map((d) => (
                              <Link
                                key={d.id}
                                to={`/dashboard/devices/${d.id}`}
                                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-[#FAFAFC] px-2.5 py-0.5 text-xs font-medium text-slate-700 transition hover:border-[#F37021] hover:text-[#F37021] dark:border-white/10 dark:bg-white/5 dark:text-slate-200"
                              >
                                {d.deviceName}
                                {d.isLocked && <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />}
                              </Link>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">No devices</span>
                        )}
                      </td>
                      <td className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400">
                        {formatRelativeTime(parent.lastLoginAt)}
                      </td>
                      <td className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400">
                        {formatDateTime(parent.createdAt)}
                      </td>
                      <td className="px-6 py-4 text-right">
                        <button
                          type="button"
                          disabled={deletingId === parent.id}
                          onClick={() => setConfirmTarget(parent)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3.5 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20 cursor-pointer"
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                          {deletingId === parent.id ? 'Deleting...' : 'Delete'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="divide-y divide-slate-100 dark:divide-white/5 md:hidden">
              {parents.map((parent) => (
                <div key={parent.id} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900 dark:text-white">
                        {parent.name || 'Unnamed Parent'}
                      </p>
                      <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                        {parent.email}
                      </p>
                    </div>
                    <Badge variant={parent.authProvider === 'GOOGLE' ? 'info' : 'neutral'}>
                      {parent.authProvider}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {parent.devices?.length ? (
                      parent.devices.map((d) => (
                        <Link
                          key={d.id}
                          to={`/dashboard/devices/${d.id}`}
                          className="rounded-full border border-slate-200 bg-[#FAFAFC] px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-200"
                        >
                          {d.deviceName}
                        </Link>
                      ))
                    ) : (
                      <span className="text-xs text-slate-400">No connected child devices</span>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Last login: {formatRelativeTime(parent.lastLoginAt)}
                    </span>
                    <button
                      type="button"
                      disabled={deletingId === parent.id}
                      onClick={() => setConfirmTarget(parent)}
                      className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300 cursor-pointer"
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

      <ConfirmModal
        open={Boolean(confirmTarget)}
        title="Delete Parent Account?"
        description={
          confirmTarget
            ? `You are about to permanently delete "${confirmTarget.name || confirmTarget.email}" (${confirmTarget.email}).`
            : ''
        }
        warning={
          confirmTarget
            ? `Cascade Warning: Deleting this parent will also permanently delete all ${
                confirmTarget._count?.devices ?? confirmTarget.devices?.length ?? 0
              } connected child device(s), revoke active Parent & SafeBrowser sessions, and clear hardware locks.`
            : ''
        }
        confirmLabel="Delete Parent & Children"
        busy={Boolean(deletingId)}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmTarget(null)}
      />
    </div>
  );
}
