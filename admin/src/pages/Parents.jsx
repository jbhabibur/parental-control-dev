import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../lib/api';
import { formatDateTime, formatRelativeTime } from '../lib/format';
import { RefreshIcon, SearchIcon, TrashIcon, UsersIcon } from '../components/Icons';
import {
  Badge,
  Card,
  EmptyState,
  LoadingState,
  PageHeader,
  Pagination,
} from '../components/UiPrimitives';

export default function Parents() {
  const [parents, setParents] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [search, setSearch] = useState('');
  const [provider, setProvider] = useState('ALL');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState(null);
  const [error, setError] = useState('');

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

  const handleDelete = async (parent) => {
    const confirmed = window.confirm(
      `Delete parent account "${parent.email}" and all ${parent._count?.devices ?? 0} linked child device(s)? This cannot be undone.`,
    );
    if (!confirmed) return;

    try {
      setDeletingId(parent.id);
      await apiRequest(`/admin/parents/${parent.id}`, { method: 'DELETE' });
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
        description="Search registered families, inspect linked child devices, and manage parent records."
        actions={
          <button
            type="button"
            onClick={loadParents}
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
        {/* Filter Bar */}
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
              placeholder="Search by parent name or email..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-900"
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
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  provider === item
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
                <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3.5">Parent</th>
                    <th className="px-5 py-3.5">Provider</th>
                    <th className="px-5 py-3.5">Linked Devices</th>
                    <th className="px-5 py-3.5">Last Login</th>
                    <th className="px-5 py-3.5">Joined</th>
                    <th className="px-5 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {parents.map((parent) => (
                    <tr key={parent.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="px-5 py-4">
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
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-indigo-500"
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
                      <td className="px-5 py-4 text-right">
                        <button
                          type="button"
                          disabled={deletingId === parent.id}
                          onClick={() => handleDelete(parent)}
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:text-rose-400 dark:hover:bg-rose-500/15 cursor-pointer"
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

            {/* Mobile Cards */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800 md:hidden">
              {parents.map((parent) => (
                <div key={parent.id} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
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

                  {parent.devices?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {parent.devices.map((d) => (
                        <Link
                          key={d.id}
                          to={`/dashboard/devices/${d.id}`}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          {d.deviceName}
                        </Link>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span>Last login: {formatRelativeTime(parent.lastLoginAt)}</span>
                    <button
                      type="button"
                      disabled={deletingId === parent.id}
                      onClick={() => handleDelete(parent)}
                      className="font-semibold text-rose-600 dark:text-rose-400"
                    >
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
    </div>
  );
}
