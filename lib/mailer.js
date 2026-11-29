/**
 * Email transport.
 *
 * Everything in the app that sends mail goes through here, so there is one
 * place that knows how mail leaves this server.
 *
 * SMTP is the transport when SMTP_HOST is set. Resend stays as a fallback for
 * a deployment that has not been given SMTP settings yet, so the site keeps
 * sending while the switch is made rather than going quiet.
 *
 * Env vars:
 *   SMTP_HOST            mail.yourdomain.com
 *   SMTP_PORT            465 (implicit TLS) or 587 (STARTTLS). Default 587.
 *   SMTP_USER            usually the full mailbox address
 *   SMTP_PASS            that mailbox's password
 *   SMTP_SECURE          optional override; inferred from the port otherwise
 *   SMTP_MAX_PER_SECOND  optional throttle, default 3
 *   MAIL_FROM            "Mode Events <events@yourdomain.com>"
 *
 * MAIL_FROM falls back to RESEND_FROM_EMAIL and then to SMTP_USER. Most mail
 * hosts refuse to send a From: that is not the mailbox you authenticated as,
 * so SMTP_USER is the safe last resort rather than a generic address.
 */

const DEFAULT_FROM = 'Mode Events <onboarding@resend.dev>';

/** Connection pools must outlive one request, so they hang off the global like the Mongo connection. */
let cached = global.__modeMailer;
if (!cached) cached = global.__modeMailer = { transporter: null, signature: null };

function truthy(value) {
  return /^(1|true|yes|on)$/i.test(String(value ?? '').trim());
}

export function smtpConfig() {
  const host = process.env.SMTP_HOST?.trim();
  if (!host) return null;

  const port = Number(process.env.SMTP_PORT) || 587;
  return {
    host,
    port,
    // 465 is TLS from the first byte. 587 and 25 open in the clear and upgrade
    // with STARTTLS, which nodemailer does on its own when secure is false.
    secure: process.env.SMTP_SECURE ? truthy(process.env.SMTP_SECURE) : port === 465,
    user: process.env.SMTP_USER?.trim() || '',
    pass: process.env.SMTP_PASS || '',
    maxPerSecond: Number(process.env.SMTP_MAX_PER_SECOND) || 3,
  };
}

/** 'smtp' | 'resend' | null */
export function mailTransport() {
  if (smtpConfig()) return 'smtp';
  if (process.env.RESEND_API_KEY) return 'resend';
  return null;
}

export function mailFrom() {
  const explicit = process.env.MAIL_FROM?.trim() || process.env.RESEND_FROM_EMAIL?.trim();
  if (explicit) return explicit;
  const smtp = smtpConfig();
  if (smtp?.user && /^\S+@\S+\.\S+$/.test(smtp.user)) return `Mode Events <${smtp.user}>`;
  return DEFAULT_FROM;
}

/** A sentence to show the organiser when mail cannot be sent at all, or null. */
export function mailProblem() {
  const smtp = smtpConfig();
  if (smtp) {
    if (!smtp.host) return 'SMTP_HOST is empty.';
    if (smtp.user && !smtp.pass) return 'SMTP_USER is set but SMTP_PASS is missing.';
    return null;
  }
  if (process.env.RESEND_API_KEY) return null;
  return 'Email is not configured on this site — set SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASS.';
}

async function getTransporter() {
  const cfg = smtpConfig();
  if (!cfg) throw new Error('SMTP is not configured.');

  // Rebuild the pool if the settings changed under us. The password is in the
  // signature as a digest, not in the clear: a pool that has already
  // authenticated would otherwise keep working after the credentials changed,
  // and the settings check would report a password that no longer works as
  // good.
  const crypto = await import('crypto');
  const passDigest = crypto.createHash('sha256').update(cfg.pass).digest('hex').slice(0, 12);
  const signature = `${cfg.host}:${cfg.port}:${cfg.secure}:${cfg.user}:${passDigest}:${cfg.maxPerSecond}`;
  if (cached.transporter && cached.signature === signature) return cached.transporter;
  if (cached.transporter) {
    try { cached.transporter.close(); } catch { /* already gone */ }
  }

  const nodemailer = (await import('nodemailer')).default;
  cached.transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,

    // Reuse connections across a run of messages: opening a TLS session per
    // email is the slowest part of SMTP and this route has a request timeout
    // to stay inside.
    pool: true,
    maxConnections: 3,
    maxMessages: 50,

    // Shared mail hosts throttle, and some drop the connection rather than
    // queue. Pace sends so a long list does not trip that.
    rateDelta: 1000,
    rateLimit: cfg.maxPerSecond,

    // Defaults here are minutes long. A serverless function does not have
    // minutes, so fail fast enough to report something useful.
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });

  cached.signature = signature;
  return cached.transporter;
}

function normalize(message) {
  const to = Array.isArray(message.to) ? message.to.filter(Boolean) : message.to;
  const bcc = Array.isArray(message.bcc) ? message.bcc.filter(Boolean) : message.bcc;
  return {
    from: message.from || mailFrom(),
    to,
    bcc,
    subject: message.subject,
    html: message.html,
    text: message.text,
    replyTo: message.replyTo,
  };
}

/**
 * Send one message. Throws on failure, so callers decide what to report.
 * `to` may be an array; `bcc` keeps a mailing list from seeing itself.
 */
export async function sendMail(message) {
  const msg = normalize(message);
  if (!msg.to && !msg.bcc) throw new Error('No recipient.');

  const transport = mailTransport();
  if (transport === 'smtp') {
    const transporter = await getTransporter();
    const info = await transporter.sendMail(msg);
    // A host can accept a message for some recipients and reject others. That
    // is not an exception, so it has to be checked for explicitly.
    if (info.rejected?.length) {
      throw new Error(`Rejected by the mail server: ${info.rejected.join(', ')}`);
    }
    return { id: info.messageId };
  }

  if (transport === 'resend') {
    const { Resend } = await import('resend');
    const resend = new Resend(process.env.RESEND_API_KEY);
    const res = await resend.emails.send({
      from: msg.from,
      to: msg.to || msg.bcc,
      bcc: msg.to ? msg.bcc : undefined,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      reply_to: msg.replyTo,
    });
    if (res?.error) throw new Error(res.error.message || String(res.error));
    return { id: res?.data?.id };
  }

  throw new Error(mailProblem() || 'Email is not configured.');
}

/**
 * Send many personalised messages.
 *
 * SMTP has no bulk endpoint — every message is its own conversation with the
 * server — so a long list takes real time. `budgetMs` stops the run before the
 * hosting platform kills the request mid-flight, and anything not attempted
 * comes back in `remaining` so the caller can pick up where it stopped
 * instead of silently dropping people.
 *
 * Each message may carry a `meta` value, echoed back in errors and remaining
 * so the caller can map a result to whoever it belonged to.
 */
export async function sendMails(messages, { budgetMs = 45000, concurrency = 3 } = {}) {
  const deadline = Date.now() + budgetMs;
  const errors = [];
  const remaining = [];
  let sent = 0;

  const queue = [...messages];
  let stopped = false;

  async function worker() {
    while (queue.length) {
      if (stopped || Date.now() >= deadline) {
        stopped = true;
        return;
      }
      const message = queue.shift();
      try {
        await sendMail(message);
        sent++;
      } catch (err) {
        errors.push({
          meta: message.meta,
          to: Array.isArray(message.to) ? message.to.join(', ') : message.to,
          error: err.message,
        });
      }
    }
  }

  const transport = mailTransport();
  // Resend is an HTTP API and rate-limits per second; SMTP is a pooled socket.
  // Either way a small number of workers in flight is the right shape.
  const lanes = transport === 'smtp' ? concurrency : 1;
  await Promise.all(Array.from({ length: Math.min(lanes, Math.max(messages.length, 1)) }, worker));

  // Whatever the workers did not get to.
  remaining.push(...queue.map(m => m.meta));

  return { sent, errors, remaining, transport, timedOut: stopped && remaining.length > 0 };
}

/** Open a connection and authenticate, without sending anything. For the settings check. */
export async function verifyMail() {
  const transport = mailTransport();
  if (!transport) return { ok: false, transport: null, from: null, error: mailProblem() };

  if (transport === 'resend') {
    return { ok: true, transport, from: mailFrom(), note: 'Resend API key present; not test-sent.' };
  }

  const cfg = smtpConfig();
  try {
    const transporter = await getTransporter();
    await transporter.verify();
    return {
      ok: true,
      transport,
      from: mailFrom(),
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
    };
  } catch (err) {
    return {
      ok: false,
      transport,
      from: mailFrom(),
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      error: err.message,
    };
  }
}
