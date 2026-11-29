'use client';
import { useEffect, useState } from 'react';

/**
 * Shows whether outgoing mail actually works, on the admin dashboard.
 *
 * Mail settings fail silently: a wrong port or password looks exactly like a
 * quiet evening. The alternative to this panel is finding out when a guest
 * says they never got their pass, so the check runs on load and a test send is
 * one click away.
 */
export default function MailStatus() {
  const [state, setState] = useState(null);   // null = loading
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState(null);

  useEffect(() => {
    let live = true;
    fetch('/api/admin/mail-check')
      .then(r => r.json())
      .then(d => { if (live) setState(d); })
      .catch(e => { if (live) setState({ ok: false, error: e.message }); });
    return () => { live = false; };
  }, []);

  async function sendTest() {
    setTesting(true); setTest(null);
    try {
      const res = await fetch('/api/admin/mail-check', { method: 'POST' });
      const data = await res.json();
      setTest(res.ok ? { ok: true, to: data.to } : { ok: false, error: data.error });
    } catch (e) {
      setTest({ ok: false, error: e.message });
    }
    setTesting(false);
  }

  if (!state) {
    return (
      <div className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl p-5">
        <p className="text-sm text-[#546048]">Checking mail settings…</p>
      </div>
    );
  }

  const good = state.ok;

  return (
    <div className={`bg-[#f2f1eb] border rounded-2xl p-5 ${good ? 'border-[#c0bfb9]' : 'border-red-500/40'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-lg">{good ? '✉️' : '⚠️'}</span>
            <h2 className="font-extrabold text-[#1c2410]">
              {good ? 'Outgoing mail is working' : 'Outgoing mail is not working'}
            </h2>
          </div>

          <p className="text-xs text-[#546048] mt-1.5 leading-relaxed">
            {state.transport === 'smtp' && (
              <>SMTP · {state.host}:{state.port} · {state.secure ? 'TLS' : 'STARTTLS'}</>
            )}
            {state.transport === 'resend' && <>Resend API (SMTP not configured)</>}
            {!state.transport && <>No mail transport configured</>}
            {state.from && <> · from {state.from}</>}
          </p>

          {state.error && (
            <p className="text-xs text-red-500 mt-2 leading-relaxed break-words">{state.error}</p>
          )}
        </div>

        <button
          onClick={sendTest}
          disabled={testing || !state.transport}
          className="px-4 py-2 rounded-xl text-sm font-bold border border-[#c0bfb9] text-[#546048] hover:border-[#2a3b19] hover:text-[#2a3b19] transition-all disabled:opacity-40 disabled:cursor-not-allowed flex-shrink-0"
        >
          {testing ? 'Sending…' : 'Send me a test'}
        </button>
      </div>

      {test && (
        <p className={`text-xs mt-3 ${test.ok ? 'text-[#2a3b19]' : 'text-red-500'}`}>
          {test.ok ? `✓ Test sent to ${test.to} — check your inbox.` : test.error}
        </p>
      )}
    </div>
  );
}
