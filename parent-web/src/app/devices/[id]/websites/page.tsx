'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Trash2 } from 'lucide-react';
import apiClient from '@/lib/api';
import { connectParentSocket, getParentSocket } from '@/lib/socket';
import { useAppTheme } from '@/lib/theme';
import PageHeader from '@/components/PageHeader';

export default function WebsiteRestrictionsPage() {
  const { id } = useParams<{ id: string }>();
  const { theme } = useAppTheme();

  const [rules, setRules] = useState<any[]>([]);
  const [pendingRequests, setPendingRequests] = useState<any[]>([]);
  const [config, setConfig] = useState<any>({});
  const [domainInput, setDomainInput] = useState('');
  const [dohInput, setDohInput] = useState('');
  const [dotInput, setDotInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingDns, setTestingDns] = useState(false);
  const [isSocketConnected, setIsSocketConnected] = useState(false);

  const fetchPolicy = useCallback(async (silent = false) => {
    if (!id) return;
    if (!silent) setLoading(true);
    try {
      const res = await apiClient.get(`/safe-browsing/${id}/policy`);
      const d = res.data?.data;
      if (d) {
        if (d.config) {
          setConfig(d.config);
          setDohInput(d.config.dohEndpoint || '');
          setDotInput(d.config.dotHostname || '');
        }
        setRules(Array.isArray(d.rules) ? d.rules : []);
        setPendingRequests(Array.isArray(d.pendingRequests) ? d.pendingRequests : []);
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchPolicy();
    connectParentSocket();
    const sock = getParentSocket();
    setIsSocketConnected(sock.connected);
    const onConnect = () => setIsSocketConnected(true);
    const onDisconnect = () => setIsSocketConnected(false);
    const onUpdate = () => fetchPolicy(true);
    sock.on('connect', onConnect);
    sock.on('disconnect', onDisconnect);
    sock.on('parent:safe_browsing_updated', onUpdate);
    sock.on('parent:permission_request', onUpdate);
    sock.on('parent:permission_request_updated', onUpdate);
    return () => {
      sock.off('connect', onConnect);
      sock.off('disconnect', onDisconnect);
      sock.off('parent:safe_browsing_updated', onUpdate);
      sock.off('parent:permission_request', onUpdate);
      sock.off('parent:permission_request_updated', onUpdate);
    };
  }, [id, fetchPolicy]);

  const handleAddRule = async (ruleType: 'BLOCK' | 'ALLOW') => {
    if (!domainInput.trim()) return;
    setSaving(true);
    try {
      await apiClient.post(`/safe-browsing/${id}/rules`, {
        domain: domainInput.trim(),
        ruleType,
        category: 'CUSTOM',
      });
      setDomainInput('');
      await fetchPolicy(true);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    await apiClient.delete(`/safe-browsing/${id}/rules/${ruleId}`);
    await fetchPolicy(true);
  };

  const handleRespondReq = async (reqId: string, status: 'APPROVED' | 'REJECTED') => {
    await apiClient.post(`/device/permission-request/${reqId}/respond`, { status });
    await fetchPolicy(true);
  };

  const handleTestDns = async () => {
    if (!dohInput.trim()) return;
    setTestingDns(true);
    try {
      const res = await apiClient.post(`/safe-browsing/${id}/test-dns`, {
        dohEndpoint: dohInput.trim(),
      });
      alert(res.data?.message || 'Test complete');
    } finally {
      setTestingDns(false);
    }
  };

  const handleSaveDns = async () => {
    if (!dohInput.trim() && !dotInput.trim() && !config.dohEndpoint && !config.dotHostname) {
      alert('Please enter your ISP PowerDNS DoH Endpoint or Private DNS (DoT) Hostname.');
      return;
    }
    setSaving(true);
    try {
      await apiClient.patch(`/safe-browsing/${id}/config`, {
        dnsProvider: dohInput.trim() || dotInput.trim() ? 'POWERDNS_DOH' : 'SYSTEM_DEFAULT',
        dohEndpoint: dohInput.trim() || null,
        dotHostname: dotInput.trim() || null,
      });
      await fetchPolicy(true);
      alert('PowerDNS settings saved & synced!');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen" style={{ backgroundColor: theme.screenBg }}>
      <PageHeader
        title="Website Restrictions"
        subtitle="Custom Domain Rules & ISP PowerDNS"
        isSocketConnected={isSocketConnected}
        syncing={loading}
        onRefresh={() => fetchPolicy(false)}
      />
      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 space-y-5">
        {pendingRequests.length > 0 && (
          <div className="rounded-2xl border border-red-300 bg-red-50/60 p-5 space-y-3">
            <h2 className="text-sm font-extrabold text-red-700">
              🌐 Website Access Requests ({pendingRequests.length})
            </h2>
            {pendingRequests.map(req => (
              <div key={req.id} className="flex items-center justify-between gap-3 rounded-xl bg-white p-3 border border-red-100">
                <div>
                  <div className="text-sm font-bold text-slate-900">{req.packageName || req.appName}</div>
                  <div className="text-xs text-slate-500">{req.reason}</div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleRespondReq(req.id, 'APPROVED')}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRespondReq(req.id, 'REJECTED')}
                    className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="rounded-2xl border border-red-200 bg-red-50/40 p-4 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">🛡️ Default Prohibited Protection</h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Adult, Gambling, Malware &amp; Phishing domains are permanently blocked by default (requests disabled).
            </p>
          </div>
          <span className="rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-extrabold text-emerald-700 shrink-0">
            ALWAYS ON
          </span>
        </div>

        <div className="rounded-2xl border p-5 space-y-4" style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}>
          <h2 className="text-base font-extrabold" style={{ color: theme.textPrimary }}>
            Custom Domain Rules
          </h2>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={domainInput}
              onChange={e => setDomainInput(e.target.value)}
              placeholder="Enter domain (e.g. youtube.com or 1xbet.com)"
              className="flex-1 rounded-xl border px-3.5 py-2.5 text-sm outline-none"
              style={{ borderColor: theme.border, color: theme.textPrimary }}
            />
            <button
              type="button"
              disabled={saving}
              onClick={() => handleAddRule('BLOCK')}
              className="rounded-xl bg-red-600 px-4 py-2.5 text-xs font-bold text-white cursor-pointer"
            >
              🚫 Block Domain
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleAddRule('ALLOW')}
              className="rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white cursor-pointer"
            >
              ✅ Allow Domain
            </button>
          </div>

          <div className="divide-y" style={{ borderColor: theme.border }}>
            {rules.map(r => (
              <div key={r.id} className="flex items-center justify-between py-2.5">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
                      r.ruleType === 'BLOCK' ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-600'
                    }`}
                  >
                    {r.ruleType}
                  </span>
                  <span className="text-sm font-semibold" style={{ color: theme.textPrimary }}>
                    {r.domain}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteRule(r.id)}
                  className="text-red-500 hover:text-red-700 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border p-5 space-y-3" style={{ backgroundColor: theme.cardBg, borderColor: theme.border }}>
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold" style={{ color: theme.textPrimary }}>
              ⚡ ISP PowerDNS Connect
            </h2>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                config.dohEndpoint || config.dotHostname ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'
              }`}
            >
              {config.dohEndpoint || config.dotHostname ? 'CONNECTED' : 'OPTIONAL'}
            </span>
          </div>
          <input
            type="text"
            value={dohInput}
            onChange={e => setDohInput(e.target.value)}
            placeholder="https://dns.your-isp.net/dns-query"
            className="w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
            style={{ borderColor: theme.border, color: theme.textPrimary }}
          />
          <input
            type="text"
            value={dotInput}
            onChange={e => setDotInput(e.target.value)}
            placeholder="dns.your-isp.net (Android Private DNS)"
            className="w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
            style={{ borderColor: theme.border, color: theme.textPrimary }}
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={testingDns}
              onClick={handleTestDns}
              className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-bold text-blue-700 cursor-pointer"
            >
              {testingDns ? 'Testing...' : 'Test DoH'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveDns}
              className="flex-1 rounded-xl py-2.5 text-xs font-bold text-white cursor-pointer"
              style={{ backgroundColor: theme.primary }}
            >
              {saving ? 'Connecting...' : 'Save & Connect'}
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
