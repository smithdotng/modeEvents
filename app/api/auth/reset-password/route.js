import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { connectDB } from '@/lib/mongodb';
import User from '@/models/User';
import { hashResetToken, looksLikeResetToken, MIN_PASSWORD_LENGTH } from '@/lib/passwordReset';

/**
 * GET  /api/auth/reset-password?token=…   → is this link still good?
 * POST /api/auth/reset-password { token, password }
 *
 * The GET exists so the page can say "this link has expired" before the person
 * types out a new password, rather than after.
 *
 * Here, unlike forgot-password, there is nothing to protect by being vague: a
 * token either verifies or it does not, and saying so leaks nothing about who
 * has an account.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const INVALID = 'This reset link is invalid or has expired. Request a new one.';

async function findByToken(token) {
  if (!looksLikeResetToken(token)) return null;
  await connectDB();
  return User.findOne({
    resetTokenHash: hashResetToken(token),
    resetTokenExpires: { $gt: new Date() },
  }).select('+resetTokenHash +resetTokenExpires +resetTokenSentAt');
}

export async function GET(req) {
  try {
    const token = new URL(req.url).searchParams.get('token');
    const user = await findByToken(token);
    if (!user) return NextResponse.json({ valid: false, error: INVALID }, { status: 400 });
    // The email is shown on the form so the person can see which account they
    // are about to change — they already proved they hold its inbox.
    return NextResponse.json({ valid: true, email: user.email, name: user.name });
  } catch (err) {
    console.error('[reset-password:check]', err);
    return NextResponse.json({ valid: false, error: 'Server error. Please try again.' }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const { token, password } = await req.json();

    if (!password || String(password).length < MIN_PASSWORD_LENGTH) {
      return NextResponse.json(
        { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` },
        { status: 400 }
      );
    }

    const user = await findByToken(token);
    if (!user) return NextResponse.json({ error: INVALID }, { status: 400 });

    user.password = await bcrypt.hash(String(password), 12);
    // Clearing the token is what makes the link single-use.
    user.resetTokenHash = undefined;
    user.resetTokenExpires = undefined;
    user.resetTokenSentAt = undefined;
    await user.save();

    return NextResponse.json({ message: 'Password updated. You can sign in now.' });
  } catch (err) {
    console.error('[reset-password]', err);
    return NextResponse.json({ error: 'Server error. Please try again.' }, { status: 500 });
  }
}
