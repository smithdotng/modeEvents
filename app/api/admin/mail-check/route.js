import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { isAdmin } from '@/lib/isAdmin';
import { verifyMail, sendMail, mailFrom } from '@/lib/mailer';

/**
 * GET  /api/admin/mail-check   → open a connection, log in, send nothing
 * POST /api/admin/mail-check   → send one test message to the admin
 *
 * Mail settings are the kind of thing that is either right or completely
 * silent, and the alternative to this route is finding out by sending a real
 * password reset to a real person. The check reports the host, port and
 * whether TLS is implicit — never the password.
 *
 * Admin only: the host and mailbox name are not something a guest organiser
 * needs to see.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!isAdmin(session?.user)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json(await verifyMail());
}

export async function POST() {
  const session = await getServerSession(authOptions);
  if (!isAdmin(session?.user)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const to = session.user.email;
  if (!to) return NextResponse.json({ error: 'Your account has no email address.' }, { status: 400 });

  try {
    await sendMail({
      to,
      subject: 'Mode Events — mail settings test',
      html: `
      <div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#1c2410">
        <div style="background:#2a3b19;padding:24px;border-radius:12px 12px 0 0;text-align:center">
          <p style="color:#7ab648;font-size:12px;letter-spacing:4px;margin:0 0 8px">MAIL TEST</p>
          <h1 style="color:#f2f1eb;margin:0;font-size:22px">It works</h1>
        </div>
        <div style="background:#f2f1eb;padding:32px;border:1px solid #c0bfb9;border-top:none;border-radius:0 0 12px 12px">
          <p style="margin:0 0 12px;line-height:1.7">
            This message was sent by your Mode Events site, so outgoing mail is
            working. Entry passes, broadcasts and password resets will go out
            through the same route.
          </p>
          <p style="margin:0;font-size:13px;color:#546048">Sent from ${mailFrom()}</p>
        </div>
      </div>`,
    });
    return NextResponse.json({ ok: true, to, from: mailFrom() });
  } catch (err) {
    console.error('[mail-check]', err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 502 });
  }
}
