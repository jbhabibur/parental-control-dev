import { useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/auth';
import { getInitials } from '../lib/format';
import ThemeToggle from './ThemeToggle';
import {
  ActivityIcon,
  BellIcon,
  ClipboardListIcon,
  CloseIcon,
  DashboardIcon,
  GlobeIcon,
  LogOutIcon,
  MenuIcon,
  SettingsIcon,
  ShieldIcon,
  SmartphoneIcon,
  UsersIcon,
} from './Icons';

const NAV_GROUPS = [
  {
    label: 'Core',
    items: [
      { to: '/dashboard', label: 'Overview', icon: DashboardIcon, end: true },
      { to: '/dashboard/parents', label: 'Parents', icon: UsersIcon },
      { to: '/dashboard/devices', label: 'Child Devices', icon: SmartphoneIcon },
    ],
  },
  {
    label: 'Safety & Moderation',
    items: [
      { to: '/dashboard/requests', label: 'Requests', icon: BellIcon },
      { to: '/dashboard/browsing', label: 'Browsing Logs', icon: GlobeIcon },
      { to: '/dashboard/audit-logs', label: 'Audit Logs', icon: ClipboardListIcon },
    ],
  },
  {
    label: 'System',
    items: [
      { to: '/dashboard/health', label: 'API Health', icon: ActivityIcon },
      { to: '/dashboard/settings', label: 'Settings & Team', icon: SettingsIcon },
    ],
  },
];

const ROUTE_TITLES = [
  { prefix: '/dashboard/parents', title: 'Parent Accounts' },
  { prefix: '/dashboard/devices/', title: 'Device Inspector' },
  { prefix: '/dashboard/devices', title: 'Child Devices' },
  { prefix: '/dashboard/requests', title: 'Permission Requests' },
  { prefix: '/dashboard/browsing', title: 'Safe Browsing Logs' },
  { prefix: '/dashboard/audit-logs', title: 'Admin Audit Trail' },
  { prefix: '/dashboard/health', title: 'API & Server Health' },
  { prefix: '/dashboard/settings', title: 'Settings & Team' },
  { prefix: '/dashboard', title: 'System Overview' },
];

export default function AdminLayout() {
  const { admin, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const currentTitle =
    ROUTE_TITLES.find((item) => location.pathname.startsWith(item.prefix))?.title ||
    'Admin Console';

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const renderNavLinks = (onNavigate) => (
    <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
      {NAV_GROUPS.map((group) => (
        <div key={group.label}>
          <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {group.label}
          </p>
          <div className="space-y-1">
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                      isActive
                        ? 'bg-indigo-600 text-white shadow-xs dark:bg-indigo-500'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/80 dark:hover:text-white'
                    }`
                  }
                >
                  <Icon className="h-[18px] w-[18px] shrink-0" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  const renderBrand = (showClose = false) => (
    <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs dark:bg-indigo-500">
          <ShieldIcon className="h-5 w-5" />
        </div>
        <div className="leading-tight">
          <p className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">
            ShieldOps
          </p>
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Parental Control
          </p>
        </div>
      </div>
      {showClose && (
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close navigation menu"
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
        >
          <CloseIcon className="h-5 w-5" />
        </button>
      )}
    </div>
  );

  const renderSidebarFooter = () => (
    <div className="border-t border-slate-200 p-4 dark:border-slate-800">
      <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-2.5 dark:bg-slate-800/60">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-xs font-bold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
          {getInitials(admin?.name, admin?.email)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
            {admin?.name || 'Admin'}
          </p>
          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
            {admin?.role?.replace('_', ' ') || 'ADMIN'}
          </p>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          title="Sign out"
          aria-label="Sign out"
          className="rounded-lg p-1.5 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-500/15 dark:hover:text-rose-400 cursor-pointer"
        >
          <LogOutIcon className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Mobile Sidebar Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            {renderBrand(true)}
            {renderNavLinks(() => setSidebarOpen(false))}
            {renderSidebarFooter()}
          </aside>
        </div>
      )}

      {/* Desktop Fixed Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:flex">
        {renderBrand(false)}
        {renderNavLinks()}
        {renderSidebarFooter()}
      </aside>

      {/* Main Column */}
      <div className="flex min-h-screen flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200/90 bg-white/85 px-4 backdrop-blur-md dark:border-slate-800/90 dark:bg-slate-900/85 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden cursor-pointer"
            >
              <MenuIcon className="h-5 w-5" />
            </button>
            <div>
              <p className="text-xs font-medium text-slate-400 dark:text-slate-500">
                Admin Console
              </p>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white sm:text-base">
                {currentTitle}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="hidden items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/25 sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Live
            </span>
            <ThemeToggle />
            <button
              type="button"
              onClick={handleLogout}
              className="hidden items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 dark:border-slate-700 dark:bg-slate-800 dark:text-rose-400 dark:hover:bg-rose-500/15 sm:inline-flex cursor-pointer"
            >
              <LogOutIcon className="h-3.5 w-3.5" />
              Logout
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
