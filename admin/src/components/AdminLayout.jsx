import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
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
  SearchIcon,
  SettingsIcon,
  ShieldIcon,
  SmartphoneIcon,
  UsersIcon,
} from './Icons';

const PRIMARY_NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: DashboardIcon, end: true },
  { to: '/dashboard/parents', label: 'Parents', icon: UsersIcon },
  { to: '/dashboard/devices', label: 'Child Devices', icon: SmartphoneIcon },
  { to: '/dashboard/browsing', label: 'Safe Browsing', icon: GlobeIcon },
];

const SECONDARY_NAV = [
  { to: '/dashboard/requests', label: 'Requests', icon: BellIcon },
  { to: '/dashboard/audit-logs', label: 'Audit Logs', icon: ClipboardListIcon },
  { to: '/dashboard/health', label: 'API Health', icon: ActivityIcon },
  { to: '/dashboard/settings', label: 'Settings', icon: SettingsIcon },
];

export default function AdminLayout() {
  const { admin, logout } = useAuth();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const handleGlobalSearch = (e) => {
    e.preventDefault();
    const q = globalSearch.trim();
    if (!q) return;
    if (q.includes('@') || q.toLowerCase().includes('parent')) {
      navigate(`/dashboard/parents?search=${encodeURIComponent(q)}`);
    } else {
      navigate(`/dashboard/devices?search=${encodeURIComponent(q)}`);
    }
  };

  const renderBrand = (showClose = false) => (
    <div className="flex items-center justify-between px-5 pt-6 pb-5">
      <Link to="/dashboard" className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#F37021] text-white shadow-[0_6px_16px_rgba(243,112,33,0.28)]">
          <ShieldIcon className="h-5 w-5" />
        </div>
        <div className="leading-tight">
          <p className="text-[17px] font-bold tracking-tight text-slate-900 dark:text-white">
            Safeguard
          </p>
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Powered by AGC-TECH
          </p>
        </div>
      </Link>
      {showClose && (
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close navigation menu"
          className="rounded-full p-1.5 text-slate-500 hover:bg-white/60 dark:text-slate-400 dark:hover:bg-white/10 cursor-pointer"
        >
          <CloseIcon className="h-5 w-5" />
        </button>
      )}
    </div>
  );

  const renderNavItem = (item, onNavigate) => {
    const Icon = item.icon;
    return (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.end}
        onClick={onNavigate}
        className={({ isActive }) =>
          `group flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-[13.5px] font-medium transition ${isActive
            ? 'bg-white text-slate-900 shadow-[0_2px_10px_rgba(15,23,42,0.06)] dark:bg-white/10 dark:text-white dark:shadow-none'
            : 'text-slate-600 hover:bg-white/55 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white'
          }`
        }
      >
        {({ isActive }) => (
          <>
            <Icon
              className={`h-[18px] w-[18px] shrink-0 transition ${isActive
                ? 'text-[#F37021] dark:text-[#FF8C42]'
                : 'text-slate-500 group-hover:text-slate-800 dark:text-slate-400 dark:group-hover:text-slate-200'
                }`}
            />
            <span className="flex-1 truncate">{item.label}</span>
          </>
        )}
      </NavLink>
    );
  };

  const renderNavLinks = (onNavigate) => (
    <div className="flex flex-1 flex-col justify-between overflow-y-auto px-3.5 py-2">
      <nav className="space-y-1.5">
        {PRIMARY_NAV.map((item) => renderNavItem(item, onNavigate))}
      </nav>

      <div className="mt-6 space-y-1.5 pt-4 border-t border-black/5 dark:border-white/5">
        {SECONDARY_NAV.map((item) => renderNavItem(item, onNavigate))}
      </div>
    </div>
  );

  const renderSidebarFooter = () => (
    <div className="p-3.5">
      <div className="flex items-center gap-3 rounded-2xl bg-white/80 p-2.5 shadow-[0_2px_8px_rgba(15,23,42,0.04)] backdrop-blur-xs dark:bg-white/5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#F37021] to-[#F59E0B] text-xs font-bold text-white">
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
          className="rounded-full p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-400 cursor-pointer"
        >
          <LogOutIcon className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#ECE9E3] text-slate-900 dark:bg-[#0F1115] dark:text-slate-100 lg:p-3">
      <div className="mx-auto flex min-h-[calc(100vh-1.5rem)] max-w-[1600px] overflow-hidden bg-[#FAFAFC] shadow-[0_20px_60px_rgba(15,23,42,0.08)] dark:bg-[#171920] lg:rounded-[28px] lg:border lg:border-white/80 dark:lg:border-white/10">
        {/* Mobile Sidebar Drawer */}
        {sidebarOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-slate-950/45 backdrop-blur-xs"
              onClick={() => setSidebarOpen(false)}
            />
            <aside className="wb-sidebar-surface relative z-10 flex w-72 max-w-[85vw] flex-col">
              {renderBrand(true)}
              {renderNavLinks(() => setSidebarOpen(false))}
              {renderSidebarFooter()}
            </aside>
          </div>
        )}

        {/* Desktop Sidebar */}
        <aside className="wb-sidebar-surface hidden w-64 shrink-0 flex-col lg:flex">
          {renderBrand(false)}
          {renderNavLinks()}
          {renderSidebarFooter()}
        </aside>

        {/* Main Panel */}
        <div className="flex min-w-0 flex-1 flex-col bg-[#FAFAFC] dark:bg-[#171920]">
          <header className="sticky top-0 z-20 flex h-[72px] items-center justify-between gap-4 border-b border-slate-200/70 bg-[#FAFAFC]/90 px-4 backdrop-blur-md dark:border-white/5 dark:bg-[#171920]/90 sm:px-7">
            <div className="flex flex-1 items-center gap-3">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open navigation menu"
                className="rounded-full border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:bg-[#1F222A] dark:text-slate-300 lg:hidden cursor-pointer"
              >
                <MenuIcon className="h-5 w-5" />
              </button>

              <form onSubmit={handleGlobalSearch} className="relative w-full max-w-md">
                <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder="Search parents, child devices, logs..."
                  className="w-full rounded-full border border-transparent bg-[#EFEFF3] py-2 pl-10 pr-4 text-[13px] text-slate-800 placeholder:text-slate-400 transition focus:border-[#F37021]/40 focus:bg-white focus:outline-none dark:bg-white/5 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-[#1F222A]"
                />
              </form>
            </div>

            <div className="flex items-center gap-2.5">
              <span className="hidden items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/80 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300 md:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Live
              </span>

              <Link
                to="/dashboard/requests"
                title="Permission Requests"
                aria-label="Permission Requests"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E5E7EB] bg-white text-slate-600 shadow-xs transition hover:bg-slate-50 dark:border-white/10 dark:bg-[#1F222A] dark:text-slate-300 dark:hover:bg-white/10"
              >
                <BellIcon className="h-4 w-4" />
              </Link>

              <ThemeToggle compact />

              <button
                type="button"
                onClick={handleLogout}
                className="hidden items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-white px-3.5 py-2 text-xs font-semibold text-rose-600 shadow-xs transition hover:bg-rose-50 dark:border-white/10 dark:bg-[#1F222A] dark:text-rose-400 dark:hover:bg-rose-500/15 sm:inline-flex cursor-pointer"
              >
                <LogOutIcon className="h-3.5 w-3.5" />
                Logout
              </button>
            </div>
          </header>

          <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-7">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
