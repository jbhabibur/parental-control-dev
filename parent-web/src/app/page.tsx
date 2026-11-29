'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getStoredToken, isTokenExpired, clearStoredSession } from '@/lib/auth';

export default function RootPage() {
  const router = useRouter();

  useEffect(() => {
    const token = getStoredToken();
    if (token && !isTokenExpired(token)) {
      router.replace('/dashboard');
    } else {
      clearStoredSession();
      router.replace('/signin');
    }
  }, [router]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F3F5FA]">
      <div className="flex flex-col items-center gap-3">
        <div className="h-9 w-9 animate-spin rounded-full border-4 border-[#3563F6] border-t-transparent" />
        <p className="text-sm font-medium text-slate-500">Loading Parent Portal...</p>
      </div>
    </div>
  );
}
