import { useTheme } from '../context/theme';
import { MoonIcon, SunIcon } from './Icons';

export default function ThemeToggle({ compact = false, className = '' }) {
  const { isDark, toggleTheme } = useTheme();

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Switch to day mode' : 'Switch to night mode'}
      title={isDark ? 'Switch to Day Mode' : 'Switch to Night Mode'}
      className={`inline-flex items-center justify-center gap-2 rounded-full border border-[#E5E7EB] bg-white text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 dark:border-white/10 dark:bg-[#1F222A] dark:text-slate-200 dark:hover:bg-white/10 cursor-pointer ${
        compact ? 'h-9 w-9 p-0' : 'px-3.5 py-2'
      } ${className}`}
    >
      {isDark ? (
        <SunIcon className="h-4 w-4 text-[#FF8C42]" />
      ) : (
        <MoonIcon className="h-4 w-4 text-slate-700" />
      )}
      {!compact && <span>{isDark ? 'Day' : 'Night'}</span>}
    </button>
  );
}
