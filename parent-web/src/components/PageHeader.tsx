'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { useAppTheme } from '@/lib/theme';

export default function PageHeader({
  title,
  subtitle,
  backHref = '/dashboard',
  isSocketConnected = true,
  syncing = false,
  onRefresh,
  rightSlot,
}: {
  title: string;
  subtitle?: string;
  backHref?: string;
  isSocketConnected?: boolean;
  syncing?: boolean;
  onRefresh?: () => void;
  rightSlot?: React.ReactNode;
}) {
  const { theme } = useAppTheme();

  return (
    <header
      className="sticky top-0 z-30 border-b backdrop-blur-md"
      style={{
        backgroundColor: theme.cardBg,
        borderColor: theme.border,
      }}
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href={backHref}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition hover:opacity-80"
            style={{ borderColor: theme.border, color: theme.textPrimary }}
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0">
            <h1
              className="truncate text-base sm:text-lg font-extrabold"
              style={{ color: theme.textPrimary }}
            >
              {title}
            </h1>
            {subtitle && (
              <p className="truncate text-xs" style={{ color: theme.textSecondary }}>
                {subtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            className={`hidden sm:flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${
              syncing
                ? 'bg-blue-50 text-blue-700'
                : isSocketConnected
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-amber-50 text-amber-700'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                syncing
                  ? 'bg-blue-600 animate-pulse'
                  : isSocketConnected
                  ? 'bg-emerald-500'
                  : 'bg-amber-500'
              }`}
            />
            {syncing ? 'Syncing' : isSocketConnected ? 'Live' : 'Reconnecting'}
          </div>

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={syncing}
              className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition hover:opacity-80 disabled:opacity-50 cursor-pointer"
              style={{
                borderColor: theme.border,
                color: theme.textPrimary,
                backgroundColor: theme.primarySoft,
              }}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          )}
          {rightSlot}
        </div>
      </div>
    </header>
  );
}
