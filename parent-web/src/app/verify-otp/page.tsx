'use client';

import React, { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import apiClient from '@/lib/api';
import { setStoredSession } from '@/lib/auth';

function VerifyOtpInner() {
  const router = useRouter();
  const params = useSearchParams();
  const email = params.get('email') || '';

  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (!email || otp.trim().length < 4) {
      setError('Enter the 6-digit OTP sent to your email.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiClient.post('/parent-auth/verify-otp', {
        email,
        otp: otp.trim(),
      });
      const token = res.data?.token || res.data?.data?.token;
      const parent = res.data?.parent || res.data?.data?.parent;
      if (token) {
        setStoredSession(token, parent);
        router.replace('/dashboard');
      } else {
        router.replace('/signin');
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (!email || resending) return;
    setResending(true);
    setError(null);
    setMessage(null);
    try {
      await apiClient.post('/parent-auth/resend-otp', { email });
      setMessage('A fresh OTP has been sent to your email.');
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Could not resend OTP.');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 via-blue-50/40 to-indigo-50 p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-6 sm:p-8 shadow-xl shadow-slate-200/70 border border-slate-100">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="h-14 w-14 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-lg shadow-emerald-500/25 mb-4">
            <ShieldCheck className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900">Verify Email OTP</h1>
          <p className="text-sm text-slate-500 mt-1">
            Enter the 6-digit code sent to <span className="font-semibold text-slate-700">{email}</span>
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm font-medium text-red-700">
            {error}
          </div>
        )}
        {message && (
          <div className="mb-4 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm font-medium text-emerald-700">
            {message}
          </div>
        )}

        <form onSubmit={handleVerify} className="space-y-4">
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={otp}
            onChange={e => setOtp(e.target.value.replace(/\D/g, ''))}
            placeholder="000000"
            className="w-full text-center tracking-[0.5em] text-2xl font-extrabold rounded-xl border border-slate-200 bg-slate-50 py-3.5 text-slate-900 outline-none focus:border-[#3563F6] focus:bg-white transition"
          />
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-[#3563F6] py-3.5 text-sm font-bold text-white shadow-md shadow-blue-500/25 hover:bg-blue-700 disabled:opacity-60 transition cursor-pointer"
          >
            {loading ? 'Verifying...' : 'Verify & Continue'}
          </button>
        </form>

        <button
          type="button"
          onClick={handleResend}
          disabled={resending}
          className="mt-4 w-full text-center text-sm font-semibold text-[#3563F6] hover:underline disabled:opacity-50 cursor-pointer"
        >
          {resending ? 'Resending...' : 'Resend OTP'}
        </button>
      </div>
    </div>
  );
}

export default function VerifyOtpPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F3F5FA]" />}>
      <VerifyOtpInner />
    </Suspense>
  );
}
