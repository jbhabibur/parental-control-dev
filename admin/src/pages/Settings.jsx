import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/auth';
import { useTheme } from '../context/theme';
import { apiRequest } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { MoonIcon, SunIcon } from '../components/Icons';
import { Badge, Card, LoadingState, PageHeader } from '../components/UiPrimitives';

export default function Settings() {
  const { admin, setAdmin } = useAuth();
  const { theme, setTheme } = useTheme();

  const [name, setName] = useState(admin?.name || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [team, setTeam] = useState([]);
  const [teamLoading, setTeamLoading] = useState(true);

  const loadTeam = useCallback(async () => {
    try {
      setTeamLoading(true);
      const res = await apiRequest('/admin/team');
      setTeam(res.data || []);
    } catch {
      setTeam([]);
    } finally {
      setTeamLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    apiRequest('/admin/team')
      .then((res) => {
        if (active) setTeam(res.data || []);
      })
      .catch(() => {
        if (active) setTeam([]);
      })
      .finally(() => {
        if (active) setTeamLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const payload = { name };
      if (newPassword) {
        payload.currentPassword = currentPassword;
        payload.newPassword = newPassword;
      }
      const res = await apiRequest('/admin/auth/profile', {
        method: 'PATCH',
        body: payload,
      });
      setAdmin(res.data);
      setCurrentPassword('');
      setNewPassword('');
      setMessage('Profile updated successfully.');
      loadTeam();
    } catch (err) {
      setError(err.message || 'Failed to update profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleMember = async (member) => {
    try {
      setError('');
      const res = await apiRequest(`/admin/team/${member.id}`, {
        method: 'PATCH',
        body: { isActive: !member.isActive },
      });
      setTeam((prev) => prev.map((m) => (m.id === member.id ? { ...m, ...res.data } : m)));
    } catch (err) {
      setError(err.message || 'Unable to update team member.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings & Team"
        description="Manage your admin profile, shared day/night appearance, and admin operator roles."
      />

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          {message}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Profile Form */}
        <Card className="p-5 lg:col-span-6">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Your Admin Profile
          </h3>
          <form onSubmit={handleSaveProfile} className="mt-4 space-y-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Full Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Email (read-only)
              </label>
              <input
                type="email"
                disabled
                value={admin?.email || ''}
                className="w-full rounded-xl border border-slate-200 bg-slate-100 px-3.5 py-2 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Current Password
                </label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  New Password
                </label>
                <input
                  type="password"
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min 8 characters"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 dark:bg-indigo-500 dark:hover:bg-indigo-600 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </form>
        </Card>

        {/* Shared Theme Card */}
        <Card className="p-5 lg:col-span-6">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Shared Appearance (Day & Night Mode)
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Your selected theme is shared across Login, Register, and every Dashboard screen.
          </p>

          <div className="mt-5 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setTheme('light')}
              className={`flex items-center gap-3 rounded-2xl border p-4 text-left transition cursor-pointer ${
                theme === 'light'
                  ? 'border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-500/20 dark:border-indigo-400'
                  : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/40'
              }`}
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-600">
                <SunIcon className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">Day Mode</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">Clean light surface</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setTheme('dark')}
              className={`flex items-center gap-3 rounded-2xl border p-4 text-left transition cursor-pointer ${
                theme === 'dark'
                  ? 'border-indigo-500 bg-indigo-500/10 ring-2 ring-indigo-500/25'
                  : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/40'
              }`}
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-800 text-indigo-300">
                <MoonIcon className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">Night Mode</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">Low-glare dark UI</p>
              </div>
            </button>
          </div>
        </Card>
      </div>

      {/* Admin Team List */}
      <Card>
        <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Admin Operators ({team.length})
          </h3>
        </div>
        {teamLoading ? (
          <LoadingState label="Loading admin team..." />
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {team.map((member) => (
              <div
                key={member.id}
                className="flex flex-col justify-between gap-3 px-5 py-4 sm:flex-row sm:items-center"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {member.name}
                    </p>
                    <Badge variant={member.role === 'SUPER_ADMIN' ? 'info' : 'neutral'}>
                      {member.role}
                    </Badge>
                    <Badge variant={member.isActive ? 'success' : 'danger'}>
                      {member.isActive ? 'Active' : 'Disabled'}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {member.email} · {member._count?.auditLogs ?? 0} audit events · Last login:{' '}
                    {formatDateTime(member.lastLoginAt)}
                  </p>
                </div>

                {admin?.role === 'SUPER_ADMIN' && member.id !== admin.id && (
                  <button
                    type="button"
                    onClick={() => handleToggleMember(member)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                      member.isActive
                        ? 'bg-rose-50 text-rose-700 hover:bg-rose-100 dark:bg-rose-500/15 dark:text-rose-300'
                        : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300'
                    }`}
                  >
                    {member.isActive ? 'Deactivate' : 'Activate'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
