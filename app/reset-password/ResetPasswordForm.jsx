'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

/**
 * The token arrives as a prop from the server component, so this never reads
 * the query string itself — which keeps it out of a Suspense boundary and out
 * of the prerender.
 *
 * On mount it asks the server whether the link is still good, so an expired
 * link says so before the person picks a password.
 */
export default function ResetPasswordForm({ token }) {
  const router = useRouter();
  const [state, setState] = useState('checking');   // checking | ready | invalid | done
  const [account, setAccount] = useState(null);
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }));

  useEffect(() => {
    if (!token) { setState('invalid'); setError('This link is missing its reset token.'); return; }
    let live = true;
    (async () => {
      try {
        const res = await fetch(`/api/auth/reset-password?token=${encodeURIComponent(token)}`);
        const data = await res.json();
        if (!live) return;
        if (data.valid) { setAccount(data); setState('ready'); }
        else { setError(data.error || 'This reset link is no longer valid.'); setState('invalid'); }
      } catch {
        if (live) { setError('Could not check this link. Please try again.'); setState('invalid'); }
      }
    })();
    return () => { live = false; };
  }, [token]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (form.password !== form.confirm) { setError('The two passwords do not match.'); return; }
    setLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password: form.password }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || 'Something went wrong.'); setLoading(false); return; }
      setState('done');
      setTimeout(() => router.push('/login'), 2500);
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md">

        <div className="text-center mb-8">
          <Link href="/" className="text-3xl">⬛</Link>
          <h1 className="text-2xl font-extrabold text-[#1c2410] mt-3">
            {state === 'done' ? 'Password updated' : 'Set a new password'}
          </h1>
          {state === 'ready' && account?.email && (
            <p className="text-[#546048] mt-1 text-sm">for {account.email}</p>
          )}
        </div>

        <div className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl p-8">

          {state === 'checking' && (
            <p className="text-center text-sm text-[#546048] py-4">Checking your link…</p>
          )}

          {state === 'invalid' && (
            <div className="space-y-5 text-center">
              <p className="text-4xl">⏳</p>
              <p className="text-sm text-[#546048] leading-relaxed">{error}</p>
              <Link
                href="/forgot-password"
                className="block w-full py-3 rounded-xl font-bold text-white bg-gradient-to-r from-[#2a3b19] to-[#1e2d12] hover:opacity-90 transition-opacity"
              >
                Request a new link
              </Link>
              <Link href="/login" className="block text-sm text-[#2a3b19] hover:underline font-semibold">
                Back to sign in
              </Link>
            </div>
          )}

          {state === 'done' && (
            <div className="space-y-5 text-center">
              <p className="text-4xl">✓</p>
              <p className="text-sm text-[#546048] leading-relaxed">
                Your password has been changed. Taking you to the sign-in page…
              </p>
              <Link
                href="/login"
                className="block w-full py-3 rounded-xl font-bold text-white bg-gradient-to-r from-[#2a3b19] to-[#1e2d12] hover:opacity-90 transition-opacity"
              >
                Sign in
              </Link>
            </div>
          )}

          {state === 'ready' && (
            <form onSubmit={handleSubmit} className="flex flex-col gap-5">
              <div>
                <label>New password</label>
                <input
                  type="password"
                  placeholder="At least 6 characters"
                  value={form.password}
                  onChange={set('password')}
                  required
                  minLength={6}
                  autoComplete="new-password"
                  autoFocus
                />
              </div>

              <div>
                <label>Confirm new password</label>
                <input
                  type="password"
                  placeholder="Type it again"
                  value={form.confirm}
                  onChange={set('confirm')}
                  required
                  minLength={6}
                  autoComplete="new-password"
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
                {loading ? 'Saving…' : 'Save new password'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
