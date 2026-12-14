"use client";

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, LockKeyhole, Mail, Monitor } from 'lucide-react';
import { BRAND } from '@/lib/brand';

export default function PosLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/auth/pos-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, rememberMe }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setError(data.error || 'Could not sign in to POS. Check your credentials and try again.');
        return;
      }
      router.replace('/pos');
    } catch {
      setError('Could not reach the sign-in server. Check your internet and try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-[radial-gradient(ellipse_at_top,#2a241a_0%,#14120E_60%)] p-4 text-white">
      <form onSubmit={submit} className="w-full max-w-md space-y-5 rounded-3xl border border-[#40382b] bg-[#201d18] p-7 shadow-2xl sm:p-9">
        <div className="text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#A18D6D] text-[#ffe27a]"><Monitor size={32} /></div>
          <span className="rounded-full border border-amber-700/60 bg-amber-950/40 px-3 py-1 text-xs font-black uppercase tracking-wide text-amber-400">POS Counter Login</span>
          <h1 className="mt-4 font-serif text-3xl font-bold">{BRAND.name}</h1>
          <p className="mt-1 text-sm text-blue-200/80">Use the same owner ID and password as Admin</p>
        </div>

        <label className="block space-y-2 text-sm font-bold">
          <span>Owner Email / Username</span>
          <span className="flex items-center gap-3 rounded-xl border border-[#514736] bg-[#14120E] px-4 py-3 focus-within:border-amber-400">
            <Mail size={18} className="shrink-0 text-gray-400" />
            <input aria-label="Owner Email / Username" autoComplete="username" type="text" value={email} onChange={e => setEmail(e.target.value)} className="min-w-0 flex-1 bg-transparent outline-none" required />
          </span>
        </label>

        <label className="block space-y-2 text-sm font-bold">
          <span>Master Security Password</span>
          <span className="flex items-center gap-3 rounded-xl border border-[#514736] bg-[#14120E] px-4 py-3 focus-within:border-amber-400">
            <LockKeyhole size={18} className="shrink-0 text-gray-400" />
            <input aria-label="Master Security Password" autoComplete="current-password" type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} className="min-w-0 flex-1 bg-transparent outline-none" required />
            <button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'} className="text-gray-400 hover:text-white">{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
          </span>
        </label>

        <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-200">
          <input type="checkbox" checked={rememberMe} onChange={e => setRememberMe(e.target.checked)} className="accent-amber-500" />
          Remember this device (30 Days)
        </label>

        {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-950/40 px-4 py-3 text-sm text-red-200">{error}</p>}
        <button type="submit" disabled={loading} className="w-full rounded-xl bg-amber-600 px-5 py-4 font-black uppercase tracking-wide text-white transition hover:bg-amber-500 disabled:cursor-wait disabled:opacity-60">
          {loading ? 'Signing in…' : 'Unlock POS'}
        </button>
        <p className="text-center text-xs text-gray-400">This sign-in unlocks POS only.</p>
      </form>
    </main>
  );
}
