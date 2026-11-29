import crypto from 'crypto';

/**
 * Password reset tokens.
 *
 * The raw token goes in the email link and is never stored. What the database
 * holds is a SHA-256 hash of it, so a leaked database dump cannot be used to
 * reset anybody's password — the attacker would still need the original token,
 * which only ever existed in that one email.
 *
 * SHA-256 rather than bcrypt here on purpose: the token is 256 bits of
 * randomness, so there is nothing to brute-force, and a fast hash lets us look
 * the token up by index instead of comparing against every row.
 */

export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;   // link is good for one hour
export const RESEND_COOLDOWN_MS = 60 * 1000;        // one email a minute per account
export const MIN_PASSWORD_LENGTH = 6;               // matches the register route

export function createResetToken() {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, tokenHash: hashResetToken(token), expires: new Date(Date.now() + RESET_TOKEN_TTL_MS) };
}

export function hashResetToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** Rejects anything that is not shaped like one of our tokens, before it reaches the database. */
export function looksLikeResetToken(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{40,50}$/.test(token);
}

export function resetEmail({ name, resetUrl, expiresInMinutes = 60 }) {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  return `
  <div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#1c2410">
    <div style="background:#2a3b19;padding:24px;border-radius:12px 12px 0 0;text-align:center">
      <p style="color:#7ab648;font-size:12px;letter-spacing:4px;margin:0 0 8px">PASSWORD RESET</p>
      <h1 style="color:#f2f1eb;margin:0;font-size:22px">Mode Events</h1>
    </div>
    <div style="background:#f2f1eb;padding:32px;border:1px solid #c0bfb9;border-top:none;border-radius:0 0 12px 12px">
      <p style="margin:0 0 20px">Hi ${esc(name || 'there')},</p>
      <p style="margin:0 0 24px;line-height:1.7">
        Someone asked to reset the password on this account. If that was you,
        use the button below to choose a new one.
      </p>

      <p style="text-align:center;margin:0 0 24px">
        <a href="${resetUrl}"
           style="background:#2a3b19;color:#f2f1eb;text-decoration:none;padding:12px 28px;border-radius:10px;font-weight:bold;display:inline-block">
          Choose a new password
        </a>
      </p>

      <p style="margin:0 0 20px;font-size:14px;color:#546048;line-height:1.7">
        This link works once and expires in ${expiresInMinutes} minutes. If the
        button does not work, paste this into your browser:
      </p>
      <p style="margin:0 0 24px;font-size:12px;word-break:break-all;color:#2a3b19">${resetUrl}</p>

      <div style="border-top:1px solid #c0bfb9;padding-top:16px;font-size:12px;color:#888;line-height:1.7">
        <p style="margin:0">
          If you did not ask for this, you can ignore this email — your password
          has not changed and nobody can get in without this link.
        </p>
      </div>
    </div>
  </div>`;
}
