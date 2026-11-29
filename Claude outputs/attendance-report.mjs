/**
 * Attendance report by church for the Leadership Summit.
 *
 *   node scripts/attendance-report.mjs                 # the Summit, by title
 *   node scripts/attendance-report.mjs EVT-EK4VEW      # a specific event
 *   node scripts/attendance-report.mjs --csv           # also write a CSV
 *
 * Prints, per church: the pastor, how many registered, how many actually
 * checked in, and whether a pastor from that church was present.
 */

import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';

const __dir = dirname(fileURLToPath(import.meta.url));

try {
  readFileSync(resolve(__dir, '..', '.env.local'), 'utf8')
    .split('\n')
    .forEach(line => {
      const t = line.trim();
      if (!t || t.startsWith('#')) return;
      const eq = t.indexOf('=');
      if (eq === -1) return;
      const k = t.slice(0, eq).trim();
      if (!process.env[k]) process.env[k] = t.slice(eq + 1).trim();
    });
} catch { /* rely on the environment */ }

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('❌  MONGODB_URI is not set. Check .env.local.');
  process.exit(1);
}

const WANT_CSV = process.argv.includes('--csv');
const EVENT_TITLE = 'The Kingdom and Prevailing Prayers';

/*
 * Group pastors, taken from the December ROR distribution plan.
 * This is reference data, not something the database holds — correct any
 * name here and re-run.
 */
const PASTORS = {
  'CE JIWA':          'Pastor Abraham David',
  'CE KUDURU':        'Bro Lawrence Adepoju',
  'CE SUBURBAN':      'Hon Oses Eromosele',
  'CE DAWAKI 3':      'Bro Michael Okoroafor',
  'CE LIFE CAMP':     'Pastor Destiny Ukwuasoma',
  'CE ASOKORO':       'Dr Jessy Atongo',
  'CE PAIPE':         'Bro Joshua Abeiku',
  'CE KAGINI 3':      'Bro Praise Inyion',
  'CE KUBWA 2':       'Pastor Paul Ujor',
  'CE LIGHTWAY GIRI': 'Pastor Paul Npue',
  'CE DEI DEI 3':     'Pastor Oluwagbenga Oduye',
  'CE CBD 2':         'Deacon Efosa Odaro',
  'CE KADO':          'Pastor Stanley Ebosie',
  'CE FULLNESS':      'Pastor Favour Stephen',
};

const Event = mongoose.models.Event || mongoose.model('Event',
  new mongoose.Schema({}, { strict: false, collection: 'events' }));
const Attendee = mongoose.models.Attendee || mongoose.model('Attendee',
  new mongoose.Schema({}, { strict: false, collection: 'attendees' }));

/** Pull one answer out of an attendee's stored responses. */
function answer(att, key) {
  const r = (att.responses || []).find(x => x.fieldKey === key);
  return r ? r.value : undefined;
}

function positionsOf(att) {
  const v = answer(att, 'position');
  if (Array.isArray(v)) return v;
  return v ? [String(v)] : [];
}

const pad = (s, n) => String(s ?? '').padEnd(n).slice(0, n);

async function main() {
  await mongoose.connect(uri);

  const codeArg = process.argv.find(a => /^EVT-/i.test(a));
  const event = codeArg
    ? await Event.findOne({ uniqueCode: codeArg.toUpperCase() }).lean()
    : await Event.findOne({ title: EVENT_TITLE }).lean();

  if (!event) {
    console.error('❌  Event not found. Pass its code, e.g. EVT-EK4VEW');
    await mongoose.disconnect();
    process.exit(1);
  }

  const attendees = await Attendee.find({ eventId: event._id }).lean();

  console.log(`\n${event.title}`);
  console.log(`${event.uniqueCode} · ${new Intl.DateTimeFormat('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos',
  }).format(new Date(event.date))}`);
  console.log(`Report generated ${new Date().toLocaleString('en-GB', { timeZone: 'Africa/Lagos' })}\n`);

  // ── Group by church ─────────────────────────────────────────────────────
  const rows = new Map();
  const ensure = c => {
    if (!rows.has(c)) rows.set(c, { church: c, registered: 0, checkedIn: 0, pastors: [] });
    return rows.get(c);
  };
  // Every church on the form appears, even with nobody registered — a zero is
  // a finding, not an absence of data.
  const formChurches = (event.formFields || []).find(f => f.key === 'church')?.options || [];
  formChurches.forEach(ensure);

  for (const a of attendees) {
    const church = answer(a, 'church') || '(no church given)';
    const row = ensure(church);
    row.registered++;
    if (a.checkedIn) row.checkedIn++;
    if (positionsOf(a).some(p => /pastor/i.test(p))) {
      row.pastors.push({ name: a.name, checkedIn: !!a.checkedIn });
    }
  }

  const all = [...rows.values()].sort((x, y) =>
    y.checkedIn - x.checkedIn || y.registered - x.registered || x.church.localeCompare(y.church));

  // ── Table ───────────────────────────────────────────────────────────────
  const H = `${pad('CHURCH', 18)} ${pad('PASTOR', 26)} ${pad('REG', 5)} ${pad('PRESENT', 8)} ${pad('%', 5)} PASTOR THERE`;
  console.log(H);
  console.log('─'.repeat(H.length));

  let tReg = 0, tIn = 0;
  for (const r of all) {
    tReg += r.registered;
    tIn += r.checkedIn;
    const pct = r.registered ? Math.round((r.checkedIn / r.registered) * 100) + '%' : '—';
    const presentPastor = r.pastors.find(p => p.checkedIn);
    const flag = presentPastor ? 'Y' : (r.pastors.length ? 'N (reg only)' : 'N');
    console.log(
      `${pad(r.church, 18)} ${pad(PASTORS[r.church] || '—', 26)} ${pad(r.registered, 5)} ${pad(r.checkedIn, 8)} ${pad(pct, 5)} ${flag}`
    );
  }
  console.log('─'.repeat(H.length));
  console.log(`${pad('TOTAL', 18)} ${pad('', 26)} ${pad(tReg, 5)} ${pad(tIn, 8)} ${pad(tReg ? Math.round(tIn / tReg * 100) + '%' : '—', 5)}`);

  // ── Honesty about what the numbers can and cannot show ──────────────────
  const anyCheckedIn = tIn > 0;
  console.log('');
  if (!anyCheckedIn) {
    console.log('⚠️   Nobody is marked checked in, so "PRESENT" is 0 across the board.');
    console.log('    These are registrations only. Attendance is whatever was recorded');
    console.log('    at the door — by the QR scanner or the "Mark in" button.');
  }
  const pastorsRegistered = all.reduce((n, r) => n + r.pastors.length, 0);
  if (pastorsRegistered === 0) {
    console.log('⚠️   No attendee is recorded with the position "Pastor", so PASTOR THERE');
    console.log('    reads N everywhere. It reflects who registered as a Pastor and was');
    console.log('    checked in — a pastor who attended without registering cannot show.');
  }
  const noChurch = rows.get('(no church given)');
  if (noChurch?.registered) {
    console.log(`⚠️   ${noChurch.registered} attendee(s) have no church recorded.`);
  }

  // ── Who the pastors were, where known ───────────────────────────────────
  const withPastors = all.filter(r => r.pastors.length);
  if (withPastors.length) {
    console.log('\nRegistered as Pastor:');
    withPastors.forEach(r => r.pastors.forEach(p =>
      console.log(`   ${pad(r.church, 18)} ${pad(p.name, 28)} ${p.checkedIn ? 'checked in' : 'did not check in'}`)));
  }

  if (WANT_CSV) {
    const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['Church', 'Pastor', 'Registered', 'Present', 'Attendance %', 'Pastor Present']
      .map(cell).join(',')];
    for (const r of all) {
      lines.push([
        r.church,
        PASTORS[r.church] || '',
        r.registered,
        r.checkedIn,
        r.registered ? Math.round(r.checkedIn / r.registered * 100) + '%' : '',
        r.pastors.find(p => p.checkedIn) ? 'Y' : 'N',
      ].map(cell).join(','));
    }
    lines.push([ 'TOTAL', '', tReg, tIn, tReg ? Math.round(tIn / tReg * 100) + '%' : '', '' ].map(cell).join(','));
    const out = resolve(__dir, '..', `attendance-${event.uniqueCode}.csv`);
    writeFileSync(out, lines.join('\n'));
    console.log(`\n📄  CSV written to ${out}`);
  }

  await mongoose.disconnect();
  process.exit(0);
}

main().catch(err => {
  console.error('❌  Failed:', err.message);
  process.exit(1);
});
