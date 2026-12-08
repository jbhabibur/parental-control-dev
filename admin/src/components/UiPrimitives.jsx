import { useState } from 'react';
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, EyeIcon, EyeOffIcon } from './Icons';

const BADGE_VARIANTS = {
  neutral:
    'bg-slate-100 text-slate-700 ring-slate-200/80 dark:bg-white/10 dark:text-slate-300 dark:ring-white/10',
  success:
    'bg-emerald-50 text-emerald-700 ring-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/25',
  warning:
    'bg-orange-50 text-orange-700 ring-orange-200/80 dark:bg-orange-500/15 dark:text-orange-300 dark:ring-orange-500/25',
  danger:
    'bg-rose-50 text-rose-700 ring-rose-200/80 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/25',
  info:
    'bg-sky-50 text-sky-700 ring-sky-200/80 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-500/25',
};

export function Badge({ children, variant = 'neutral', className = '' }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${
        BADGE_VARIANTS[variant] || BADGE_VARIANTS.neutral
      } ${className}`}
    >
      {children}
    </span>
  );
}

export function StatCard({ label, value, unit, subtitle, trend, trendTone = 'positive', icon: Icon, tone = 'orange' }) {
  const toneClasses = {
    orange:
      'bg-[#FFF2E8] text-[#F37021] dark:bg-[#F37021]/15 dark:text-[#FF8C42]',
    indigo:
      'bg-[#EAF1FD] text-[#4F86E8] dark:bg-[#4F86E8]/15 dark:text-sky-300',
    emerald:
      'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300',
    amber:
      'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300',
    rose:
      'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300',
    sky:
      'bg-[#EAF1FD] text-[#4F86E8] dark:bg-sky-500/15 dark:text-sky-300',
  };

  const trendColors = {
    positive: 'text-emerald-600 dark:text-emerald-400',
    warning: 'text-[#F37021] dark:text-[#FF8C42]',
    danger: 'text-rose-600 dark:text-rose-400',
    neutral: 'text-slate-500 dark:text-slate-400',
  };

  return (
    <div className="rounded-[22px] border border-[#ECEEF2] bg-white p-5 shadow-[0_2px_12px_rgba(15,23,42,0.03)] transition hover:border-slate-300/80 dark:border-white/10 dark:bg-[#1F222A] dark:hover:border-white/20">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-slate-600 dark:text-slate-400">
            {label}
          </p>
          <div className="mt-2.5 flex items-baseline gap-1.5">
            <p className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              {value}
            </p>
            {unit && (
              <span className="text-sm font-medium text-slate-500 dark:text-slate-400">
                {unit}
              </span>
            )}
          </div>
          {(trend || subtitle) && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
              {trend && (
                <span className={`font-semibold ${trendColors[trendTone] || trendColors.neutral}`}>
                  {trend}
                </span>
              )}
              {subtitle && (
                <span className="truncate text-slate-500 dark:text-slate-400">
                  {subtitle}
                </span>
              )}
            </div>
          )}
        </div>
        {Icon && (
          <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${toneClasses[tone] || toneClasses.orange}`}>
            <Icon className="h-5 w-5" />
          </div>
        )}
      </div>
    </div>
  );
}

export function PageHeader({ title, description, actions }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-[26px]">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}

export function Card({ children, className = '' }) {
  return (
    <div
      className={`rounded-[22px] border border-[#ECEEF2] bg-white shadow-[0_2px_12px_rgba(15,23,42,0.03)] dark:border-white/10 dark:bg-[#1F222A] ${className}`}
    >
      {children}
    </div>
  );
}

export function Pagination({ pagination, onPageChange }) {
  if (!pagination || pagination.totalPages <= 1) return null;
  const { page, totalPages, total } = pagination;

  return (
    <div className="flex flex-col items-center justify-between gap-3 border-t border-slate-100 px-5 py-3.5 text-xs text-slate-600 dark:border-white/10 dark:text-slate-400 sm:flex-row">
      <span>
        Page <strong className="text-slate-900 dark:text-slate-200">{page}</strong> of{' '}
        <strong className="text-slate-900 dark:text-slate-200">{totalPages}</strong> ·{' '}
        {total} total records
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10 cursor-pointer"
        >
          <ChevronLeftIcon className="h-3.5 w-3.5" />
          Prev
        </button>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10 cursor-pointer"
        >
          Next
          <ChevronRightIcon className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function EmptyState({ title, description, icon: Icon }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      {Icon && (
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F4F5F7] text-slate-400 dark:bg-white/5 dark:text-slate-500">
          <Icon className="h-6 w-6" />
        </div>
      )}
      <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">{title}</p>
      {description && (
        <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">{description}</p>
      )}
    </div>
  );
}

export function LoadingState({ label = 'Loading data...' }) {
  return (
    <div className="flex items-center justify-center gap-3 py-14 text-sm text-slate-500 dark:text-slate-400">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#F37021] border-t-transparent dark:border-[#FF8C42]" />
      <span>{label}</span>
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  description,
  warning,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  busy = false,
  tone = 'danger',
  onConfirm,
  onCancel,
}) {
  if (!open) return null;

  const confirmStyles =
    tone === 'danger'
      ? 'bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-500 dark:hover:bg-rose-600'
      : 'bg-[#111315] text-white hover:bg-black dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-950/45 backdrop-blur-xs"
        onClick={busy ? undefined : onCancel}
      />
      <div className="relative z-10 w-full max-w-md rounded-[24px] border border-[#ECEEF2] bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-[#1F222A]">
        <div className="flex items-start justify-between gap-4">
          <h3 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
            {title}
          </h3>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close modal"
            className="rounded-full p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-200 cursor-pointer"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        {description && (
          <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            {description}
          </p>
        )}

        {warning && (
          <div className="mt-4 rounded-2xl border border-rose-200/80 bg-rose-50/90 px-4 py-3 text-xs font-medium leading-relaxed text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/10 dark:text-rose-300">
            {warning}
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10 cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold shadow-xs transition disabled:opacity-60 cursor-pointer ${confirmStyles}`}
          >
            {busy ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function PasswordInput({ className = '', ...props }) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <input
        {...props}
        type={visible ? 'text' : 'password'}
        className={`pr-11 ${className}`}
      />
      <button
        type="button"
        onClick={() => setVisible((prev) => !prev)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        title={visible ? 'Hide password' : 'Show password'}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-200 cursor-pointer"
      >
        {visible ? <EyeOffIcon className="h-4 w-4" /> : <EyeIcon className="h-4 w-4" />}
      </button>
    </div>
  );
}
