'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Shield, Mail, Lock, Eye, EyeOff } from 'lucide-react';
import apiClient from '@/lib/api';
import { setStoredSession } from '@/lib/auth';

const getWebHardwareId = () => {
  if (typeof window === 'undefined') return 'web-ssr';
  let hw = localStorage.getItem('web_parent_hardware_id');
  if (!hw) {
    hw = `web-${crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now()}`;
    localStorage.setItem('web_parent_hardware_id', hw);
  }
  return hw;
};

export default function SignInPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('reason') === 'session_revoked') {
        setError('Your session ended because this parent account signed in from another device.');
      }
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError('Please enter both email and password.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiClient.post('/parent-auth/signin', {
        email: email.trim().toLowerCase(),
        password,
        hardwareId: getWebHardwareId(),
        deviceModel: 'Web Browser',
      });
      const token = res.data?.token || res.data?.data?.token;
      const parent = res.data?.parent || res.data?.data?.parent || res.data?.user;
      if (!token) {
        setError('Invalid response from server.');
        return;
      }
      setStoredSession(token, parent);
      router.replace('/dashboard');
    } catch (err: any) {
      setError(
        err?.response?.data?.message || 'Sign in failed. Please check your credentials.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 via-blue-50/40 to-indigo-50 p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-6 sm:p-8 shadow-xl shadow-slate-200/70 border border-slate-100">
        <div className="flex flex-col items-center text-center mb-7">
          <div className="h-14 w-14 rounded-2xl bg-[#3563F6] text-white flex items-center justify-center shadow-lg shadow-blue-500/30 mb-4">
            <Shield className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900">Parent Sign In</h1>
          <p className="text-sm text-slate-500 mt-1">
            Monitor &amp; protect your child devices in real time
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm font-medium text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
              Email Address
            </label>
            <div className="relative">
              <Mail className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
              <input
                type="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="parent@example.com"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-4 py-3 text-sm text-slate-900 outline-none focus:border-[#3563F6] focus:bg-white transition"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
              Password
            </label>
            <div className="relative">
              <Lock className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
              <input
                type={showPass ? 'text' : 'password'}
                required
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-11 py-3 text-sm text-slate-900 outline-none focus:border-[#3563F6] focus:bg-white transition"
              />
              <button
                type="button"
                onClick={() => setShowPass(!showPass)}
                className="absolute right-3 top-3 text-slate-400 hover:text-slate-600"
              >
                {showPass ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-[#3563F6] py-3.5 text-sm font-bold text-white shadow-md shadow-blue-500/25 hover:bg-blue-700 disabled:opacity-60 transition cursor-pointer"
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-500">
          Don&apos;t have a parent account?{' '}
          <Link href="/signup" className="font-bold text-[#3563F6] hover:underline">
            Create Account
          </Link>
        </p>
      </div>
    </div>
  );
}
