import { useCallback, useEffect, useState } from 'react';
import { API_BASE_URL, apiRequest } from '../lib/api';
import { formatDateTime, formatUptime } from '../lib/format';
import { ActivityIcon, RefreshIcon } from '../components/Icons';
import { Badge, Card, PageHeader, StatCard } from '../components/UiPrimitives';

export default function Health() {
  const [health, setHealth] = useState(null);
  const [latencyMs, setLatencyMs] = useState(null);
  const [checkedAt, setCheckedAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);

  const checkHealth = useCallback(async (signal) => {
    const start = performance.now();
    try {
      setLoading(true);
      setError('');
      const data = await apiRequest('/ggg', { signal, skipAuth: true });
      setLatencyMs(Math.round(performance.now() - start));
      setCheckedAt(new Date().toISOString());
      setHealth(data);
    } catch (err) {
      if (err.name !== 'AbortError') {
        setLatencyMs(null);
        setCheckedAt(new Date().toISOString());
        setError(err.message || 'Unable to reach API server.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    const runCheck = () => {
      const start = performance.now();
      apiRequest('/ggg', { signal: controller.signal, skipAuth: true })
        .then((data) => {
          setLatencyMs(Math.round(performance.now() - start));
          setCheckedAt(new Date().toISOString());
          setHealth(data);
          setError('');
        })
        .catch((err) => {
          if (err.name !== 'AbortError') {
            setLatencyMs(null);
            setCheckedAt(new Date().toISOString());
            setError(err.message || 'Unable to reach API server.');
          }
        })
        .finally(() => {
          setLoading(false);
        });
    };

    runCheck();

    if (!autoRefresh) return () => controller.abort();

    const intervalId = setInterval(runCheck, 10000);

    return () => {
      clearInterval(intervalId);
      controller.abort();
    };
  }, [autoRefresh]);

  const isHealthy = Boolean(health?.success) && !error;

  return (
    <div className="space-y-6">
      <PageHeader
        title="API & Server Health"
        description="Live backend liveness probe, response latency, and endpoint diagnostics."
        actions={
          <>
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                autoRefresh
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              Auto Refresh: {autoRefresh ? 'ON (10s)' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() => checkHealth()}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              <RefreshIcon className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Check Now
            </button>
          </>
        }
      />

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          Connection error: {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          label="Service Status"
          value={loading ? 'Checking...' : isHealthy ? health?.status || 'OK' : 'DOWN'}
          subtitle={health?.message || 'Health probe'}
          icon={ActivityIcon}
          tone={isHealthy ? 'emerald' : 'rose'}
        />
        <StatCard
          label="Round-Trip Latency"
          value={latencyMs != null ? `${latencyMs} ms` : '--'}
          subtitle={`Endpoint: ${API_BASE_URL}/ggg`}
          tone="indigo"
        />
        <StatCard
          label="Server Uptime"
          value={formatUptime(health?.uptimeSeconds)}
          subtitle={`Checked ${checkedAt ? formatDateTime(checkedAt) : '--'}`}
          tone="sky"
        />
      </div>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Raw Health Payload
            </h3>
            <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
              GET {API_BASE_URL}/ggg
            </p>
          </div>
          <Badge variant={isHealthy ? 'success' : 'danger'}>
            {isHealthy ? 'Healthy' : 'Unreachable'}
          </Badge>
        </div>
        <div className="p-5">
          <pre className="overflow-x-auto rounded-xl bg-slate-900 p-4 text-xs text-slate-100 dark:bg-slate-950">
            {JSON.stringify(health ?? { error: error || 'No response' }, null, 2)}
          </pre>
        </div>
      </Card>
    </div>
  );
}
