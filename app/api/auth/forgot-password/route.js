import { NextResponse } from 'next/server';
import { connectDB } from '@/lib/mongodb';
import { sendMail, mailProblem } from '@/lib/mailer';
import User from '@/models/User';
import {
  createResetToken,
  resetEmail,
  RESEND_COOLDOWN_MS,
  RESET_TOKEN_TTL_MS,
} from '@/lib/passwordReset';

/**
 * POST /api/auth/forgot-password   { email }
 *
 * Emails a one-hour, single-use reset link.
 *
 * The response is deliberately identical whether or not the address has an
 * account. Anything else turns this endpoint into a way to test which email
 * addresses are registered here, which is worth more to an attacker than it
 * sounds: it tells them whose password is worth guessing.
 *
 * The one thing we do report honestly is mail not being configured. That is a
 * fact about this deployment, not about any account, and silently swallowing
 * it would leave the organiser staring at a success message while no email was
 * ever sent.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Same reasoning as the ticket sender: take the origin from the request so the
// link points at whatever domain the person is actually using. NEXTAUTH_URL is
// often left on a default deployment URL.
function originFrom(req) {
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  const proto = req.headers.get('x-forwarded-proto') || 'https';
  if (host) return `${proto}://${host}`;
  return (process.env.NEXTAUTH_URL || 'http://localhost:3000').replace(/\/$/, '');
}

const GENERIC = {
  message: 'If an account exists for that email, a reset link is on its way. Check your inbox and your spam folder.',
};

export async function POST(req) {
  try {
    const { email } = await req.json();

    if (!email || !/^\S+@\S+\.\S+$/.test(String(email))) {
      return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
    }

    const problem = mailProblem();
    if (problem) {
      console.error('[forgot-password] cannot send:', problem);
      return NextResponse.json(
        { error: 'Password reset email is not configured on this site. Contact the administrator.' },
        { status: 500 }
      );
    }

    await connectDB();

    const user = await User.findOne({ email: String(email).toLowerCase().trim() })
      .select('+resetTokenHash +resetTokenExpires +resetTokenSentAt');

    // No account: stop here, but answer exactly as if there were one.
    if (!user) return NextResponse.json(GENERIC);

    // Don't let this be used to flood somebody's inbox. Still the generic reply.
    if (user.resetTokenSentAt && Date.now() - user.resetTokenSentAt.getTime() < RESEND_COOLDOWN_MS) {
      return NextResponse.json(GENERIC);
    }

    const { token, tokenHash, expires } = createResetToken();
    user.resetTokenHash = tokenHash;
    user.resetTokenExpires = expires;
    user.resetTokenSentAt = new Date();
    await user.save({ validateBeforeSave: false });

    const resetUrl = `${originFrom(req)}/reset-password?token=${token}`;

    try {
      await sendMail({
        to: user.email,
        subject: 'Reset your Mode Events password',
        html: resetEmail({
          name: user.name,
          resetUrl,
          expiresInMinutes: Math.round(RESET_TOKEN_TTL_MS / 60000),
        }),
      });
    } catch (mailErr) {
      // The token is already stored, so clear it rather than leave a live
      // reset token nobody received. resetTokenSentAt stays, so a failing mail
      // provider still gets paced by the cooldown instead of hammered.
      user.resetTokenHash = undefined;
      user.resetTokenExpires = undefined;
      await user.save({ validateBeforeSave: false });
      console.error('[forgot-password] send failed', mailErr);
      return NextResponse.json(
        { error: 'Could not send the reset email. Please try again in a moment.' },
        { status: 502 }
      );
    }

    return NextResponse.json(GENERIC);
  } catch (err) {
    console.error('[forgot-password]', err);
    return NextResponse.json({ error: 'Server error. Please try again.' }, { status: 500 });
  }
}
