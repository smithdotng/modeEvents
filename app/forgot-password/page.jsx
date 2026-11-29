'use client';
import { useState } from 'react';
import Link from 'next/link';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(''); setLoading(true);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error || 'Something went wrong.');
      else setSent(data.message);
    } catch (err) {
      setError(err.message);
    }
    setLoading(false);
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md">

        <div className="text-center mb-8">
          <Link href="/" className="text-3xl">⬛</Link>
          <h1 className="text-2xl font-extrabold text-[#1c2410] mt-3">Forgot your password?</h1>
          <p className="text-[#546048] mt-1 text-sm">
            Enter your email and we&apos;ll send you a link to set a new one.
          </p>
        </div>

        <div className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl p-8">
          {sent ? (
            <div className="space-y-5 text-center">
              <p className="text-4xl">✉️</p>
              <p className="text-sm text-[#546048] leading-relaxed">{sent}</p>
              <p className="text-xs text-[#546048]">
                The link works once and expires in an hour.
              </p>
              <Link
                href="/login"
                className="block w-full py-3 rounded-xl font-bold text-white bg-gradient-to-r from-[#2a3b19] to-[#1e2d12] hover:opacity-90 transition-opacity"
              >
                Back to sign in
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="flex flex-col gap-5">
              <div>
                <label>Email address</label>
                <input
                  type="email"
                  placeholder="jane@example.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                  autoFocus
                />
              </div>

              {error && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-lg px-4 py-3 text-red-500 text-sm">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl font-bold text-white bg-gradient-to-r from-[#2a3b19] to-[#1e2d12] hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed mt-1"
              >
                {loading ? 'Sending…' : 'Send reset link'}
              </button>
            </form>
          )}

          {!sent && (
            <p className="text-center text-sm text-[#546048] mt-6">
              Remembered it?{' '}
              <Link href="/login" className="text-[#2a3b19] hover:underline font-semibold">
                Sign in
              </Link>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
