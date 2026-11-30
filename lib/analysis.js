// Extension included so this module runs under plain Node for its tests as
// well as through the bundler.
import { getFormFields, CORE_KEYS, formatAnswer } from './formFields.js';

/**
 * Attendance analysis.
 *
 * The questions an organiser actually asks after an event are "how many came"
 * and "who came from where" — and the second one is answered by whatever the
 * RSVP form happened to ask. So nothing here is hardcoded to a particular
 * question: any field with a fixed set of options gets broken down.
 *
 * Pure functions over the attendee list the page already has, so this adds no
 * queries and the numbers always match the table above them.
 */

/** Question types with a known set of answers — the ones worth counting. */
const OPTION_TYPES = ['select', 'radio', 'checkbox'];

const NOT_SPECIFIED = 'Not specified';

/**
 * One attendee's answers to a question, always as a list.
 *
 * A checkbox question yields several; everything else yields one. An attendee
 * who skipped it yields none, which is different from answering "none" and is
 * counted separately.
 */
export function answerValues(attendee, fieldKey) {
  const r = (attendee.responses || []).find(x => x.fieldKey === fieldKey);
  if (!r) return [];
  const v = r.value;
  if (Array.isArray(v)) return v.map(s => String(s).trim()).filter(Boolean);
  if (v === null || v === undefined) return [];
  const s = String(v).trim();
  return s ? [s] : [];
}

export function attendanceSummary(attendees) {
  const registered = attendees.length;
  const present = attendees.filter(a => a.checkedIn).length;
  return {
    registered,
    present,
    absent: registered - present,
    rate: registered ? Math.round((present / registered) * 100) : 0,
  };
}

/**
 * Count attendance across one grouping.
 *
 * `valuesOf` returns the buckets an attendee belongs to. `declared` seeds rows
 * that must appear even with nobody in them: a church on the invitation list
 * that sent no one is the most useful row on the page, and it only exists if
 * the empty options are kept.
 */
export function groupedAttendance(attendees, { valuesOf, declared = [] }) {
  const rows = new Map();
  const row = name => {
    if (!rows.has(name)) rows.set(name, { option: name, registered: 0, present: 0, absent: 0, rate: 0 });
    return rows.get(name);
  };

  declared.forEach(d => row(String(d)));

  let blankPresent = 0;
  let blankAbsent = 0;

  for (const a of attendees) {
    const values = valuesOf(a);
    if (!values.length) {
      if (a.checkedIn) blankPresent++; else blankAbsent++;
      continue;
    }
    // An attendee who ticked three boxes counts once in each, so these
    // columns can add up to more than the headcount. The caller says so.
    for (const v of values) {
      const r = row(v);
      r.registered++;
      if (a.checkedIn) r.present++; else r.absent++;
    }
  }

  if (blankPresent + blankAbsent > 0) {
    const r = row(NOT_SPECIFIED);
    r.registered += blankPresent + blankAbsent;
    r.present += blankPresent;
    r.absent += blankAbsent;
  }

  const out = [...rows.values()].map(r => ({
    ...r,
    rate: r.registered ? Math.round((r.present / r.registered) * 100) : 0,
  }));

  // Biggest groups first; alphabetical within a tie. "Not specified" sits at
  // the bottom whatever its size — it is bookkeeping, not a finding.
  out.sort((a, b) => {
    if ((a.option === NOT_SPECIFIED) !== (b.option === NOT_SPECIFIED)) {
      return a.option === NOT_SPECIFIED ? 1 : -1;
    }
    return b.registered - a.registered || a.option.localeCompare(b.option);
  });
  return out;
}

/**
 * Every grouping worth showing for this event.
 *
 * Option-based questions from the form, plus any that were asked and later
 * removed but still have answers on file — those answers are still real
 * attendance data. Registration date comes last: it is how a batch of
 * delegates entered in one go shows up as its own cohort, which is what
 * explains a low turnout from one group.
 */
export function buildAnalyses(event, attendees) {
  // With nobody registered there is nothing to say, and a table of options at
  // zero reads as a bug rather than a finding.
  if (!attendees?.length) return [];

  const formFields = event ? getFormFields(event) : [];
  const analyses = [];
  const seen = new Set();

  for (const f of formFields) {
    if (CORE_KEYS.includes(f.key)) continue;
    if (!OPTION_TYPES.includes(f.type)) continue;
    seen.add(f.key);
    analyses.push({
      key: f.key,
      label: f.label || f.key,
      multi: f.type === 'checkbox',
      rows: groupedAttendance(attendees, {
        valuesOf: a => answerValues(a, f.key),
        declared: f.options || [],
      }),
    });
  }

  // Questions no longer on the form, but answered by people who are still on
  // the list. Their options are gone, so the rows come from the answers.
  const retired = new Map();
  for (const a of attendees) {
    for (const r of a.responses || []) {
      if (seen.has(r.fieldKey)) continue;
      if (!OPTION_TYPES.includes(r.type)) continue;
      if (!retired.has(r.fieldKey)) retired.set(r.fieldKey, r);
    }
  }
  for (const [key, sample] of retired) {
    analyses.push({
      key,
      label: `${sample.label || key} (removed from form)`,
      multi: sample.type === 'checkbox',
      rows: groupedAttendance(attendees, { valuesOf: a => answerValues(a, key) }),
    });
  }

  if (attendees.length) {
    analyses.push({
      key: '__registered_on',
      label: 'Registration date',
      multi: false,
      note: 'Delegates entered in one batch share a date, so a low rate on one row usually points at a group that was signed up for rather than by themselves.',
      rows: groupedAttendance(attendees, {
        valuesOf: a => (a.createdAt ? [registrationDay(a.createdAt)] : []),
      }),
    });
  }

  return analyses;
}

/** The day someone registered, in the event timezone the rest of the app uses. */
export function registrationDay(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return NOT_SPECIFIED;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    day: '2-digit', month: 'short', year: 'numeric',
  }).format(d);
}

/** Rows for a full attendee CSV, honouring whatever subset is passed in. */
export function attendeeRows(attendees, customFields) {
  const header = [
    'Name', 'Email', 'Phone', 'Ticket Code', 'Checked In', 'Registered',
    ...customFields.map(f => f.label),
  ];
  const body = attendees.map(a => [
    a.name,
    a.email || '',
    a.phone || '',
    a.ticketCode,
    a.checkedIn ? 'Yes' : 'No',
    a.createdAt ? new Date(a.createdAt).toLocaleString('en-GB') : '',
    ...customFields.map(f => formatAnswer((a.responses || []).find(r => r.fieldKey === f.key))),
  ]);
  return [header, ...body];
}

/** Rows for one breakdown table. */
export function breakdownRows(analysis) {
  return [
    [analysis.label, 'Registered', 'Present', 'Absent', 'Attendance %'],
    ...analysis.rows.map(r => [r.option, r.registered, r.present, r.absent, `${r.rate}%`]),
  ];
}
