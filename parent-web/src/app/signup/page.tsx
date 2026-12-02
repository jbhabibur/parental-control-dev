'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Shield, Mail, Lock } from 'lucide-react';
import apiClient from '@/lib/api';

// Generate or retrieve a persistent device ID for the browser to satisfy backend hardwareId check
const getWebHardwareId = (): string => {
  if (typeof window === 'undefined') return 'web-ssr-fallback';
  let hwId = localStorage.getItem('web_parent_hardware_id');
  if (!hwId) {
    hwId = `web-${crypto.randomUUID()}`;
    localStorage.setItem('web_parent_hardware_id', hwId);
  }
  return hwId;
};

// Match exact backend password complexity validation
const isValidPassword = (password: string): boolean => {
  if (!password || password.length < 8) return false;

  const hasLetter = /[a-zA-Z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSymbol = /[^a-zA-Z0-9]/.test(password);

  const criteriaMet = [hasLetter, hasNumber, hasSymbol].filter(Boolean).length;
  return criteriaMet >= 2;
};

export default function SignUpPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail || !password || !confirmPassword) {
      setError('Email, password, and confirm password are required.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    if (!isValidPassword(password)) {
      setError(
        'Password must be at least 8 characters and contain at least two of: Letters, Numbers, and Symbols.'
      );
      return;
    }

    setLoading(true);
    try {
      await apiClient.post('/parent-auth/signup', {
        email: normalizedEmail,
        password,
        confirmPassword,
        hardwareId: getWebHardwareId(),
        deviceModel: typeof navigator !== 'undefined' ? navigator.userAgent : 'Web Browser',
      });

      router.push(`/verify-otp?email=${encodeURIComponent(normalizedEmail)}`);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Sign up failed. Please try again.');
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
          <h1 className="text-2xl font-extrabold text-slate-900">Create Parent Account</h1>
          <p className="text-sm text-slate-500 mt-1">
            Start protecting your family devices in minutes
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
                type="password"
                required
                minLength={8}
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Min 8 chars (letters, numbers/symbols)"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-4 py-3 text-sm text-slate-900 outline-none focus:border-[#3563F6] focus:bg-white transition"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
              Confirm Password
            </label>
            <div className="relative">
              <Lock className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your password"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-4 py-3 text-sm text-slate-900 outline-none focus:border-[#3563F6] focus:bg-white transition"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-[#3563F6] py-3.5 text-sm font-bold text-white shadow-md shadow-blue-500/25 hover:bg-blue-700 disabled:opacity-60 transition cursor-pointer"
          >
            {loading ? 'Sending OTP...' : 'Continue'}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-500">
          Already have an account?{' '}
          <Link href="/signin" className="font-bold text-[#3563F6] hover:underline">
            Sign In
          </Link>
        </p>
      </div>
    </div>
  );
}