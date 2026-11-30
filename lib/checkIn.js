/**
 * When the door is open.
 *
 * Check-in closes 12 hours after the event ends. That is long enough to cover
 * a queue running late, a programme that overran, and the tidying-up a
 * organiser does the same evening — but it stops a stray scan days later
 * quietly landing in the attendance figures.
 *
 * Once closed, nobody's status can change: the scanner refuses tickets and the
 * check-in buttons on the guest list are disabled. An organiser who still
 * needs to correct the record reopens check-in first, which is a deliberate
 * act rather than an accident.
 *
 * The override works both ways — reopen a closed event, or close one early.
 */

export const CHECKIN_GRACE_MS = 12 * 60 * 60 * 1000;
export const CHECKIN_GRACE_LABEL = '12 hours';

/**
 * Africa/Lagos: UTC+1 all year, no daylight saving. The app formats every
 * event time in this zone, so the arithmetic below can use a fixed offset.
 * If this app ever serves events in a zone that observes DST, this needs a
 * real timezone library rather than a constant.
 */
const TZ_OFFSET_MS = 60 * 60 * 1000;

const asDate = v => (v instanceof Date ? v : new Date(v));

/**
 * When the event is over.
 *
 * With an end time, that is the end time. Without one all we know is when it
 * started, so the event is treated as running until the end of its own day —
 * better than guessing a duration and shutting the door on a programme still
 * in progress.
 */
export function eventEndsAt(event) {
  if (event?.endDate) return asDate(event.endDate);
  if (!event?.date) return null;

  const start = asDate(event.date);
  if (Number.isNaN(start.getTime())) return null;

  // Shift into local wall-clock, truncate to the day, step forward one day,
  // then shift back to real time.
  const local = new Date(start.getTime() + TZ_OFFSET_MS);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() + 24 * 60 * 60 * 1000 - TZ_OFFSET_MS);
}

/** The moment check-in stops, grace included. Null when the event has no usable date. */
export function checkInClosesAt(event) {
  const endsAt = eventEndsAt(event);
  if (!endsAt || Number.isNaN(endsAt.getTime())) return null;
  return new Date(endsAt.getTime() + CHECKIN_GRACE_MS);
}

/**
 * Whether anyone's check-in status may change right now, and why.
 *
 * reason is for the message shown at the door and on the guest list:
 *   'schedule'  — inside the normal window
 *   'reopened'  — the organiser reopened it after the close time
 *   'ended'     — past the close time
 *   'manual'    — the organiser closed it early
 *   'cancelled' — the event itself is cancelled
 *   'no-date'   — the event has no valid date; nothing to enforce
 */
export function checkInWindow(event, now = new Date()) {
  const endsAt = eventEndsAt(event);
  const closesAt = checkInClosesAt(event);
  const mode = event?.checkInOverride || 'auto';
  const base = { mode, endsAt, closesAt };

  if (event?.status === 'cancelled') {
    return { ...base, open: false, reason: 'cancelled' };
  }
  if (mode === 'closed') {
    return { ...base, open: false, reason: 'manual' };
  }
  if (mode === 'open') {
    // Only worth calling "reopened" once the schedule would have closed it.
    const past = closesAt ? asDate(now) >= closesAt : false;
    return { ...base, open: true, reason: past ? 'reopened' : 'schedule' };
  }
  if (!closesAt) {
    return { ...base, open: true, reason: 'no-date' };
  }
  return asDate(now) < closesAt
    ? { ...base, open: true, reason: 'schedule' }
    : { ...base, open: false, reason: 'ended' };
}

const fmt = d =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    weekday: 'short', day: 'numeric', month: 'short',
    hour: '2-digit', minute: '2-digit', hour12: true,
  }).format(asDate(d));

/** One sentence for the door, and for the API's refusal. */
export function checkInMessage(window_) {
  switch (window_.reason) {
    case 'cancelled':
      return 'This event has been cancelled, so check-in is closed.';
    case 'manual':
      return 'Check-in has been closed by the organiser.';
    case 'ended':
      return window_.closesAt
        ? `Check-in closed at ${fmt(window_.closesAt)}, ${CHECKIN_GRACE_LABEL} after the event ended.`
        : 'Check-in is closed because the event has ended.';
    case 'reopened':
      return 'Check-in was reopened by the organiser.';
    default:
      return window_.closesAt ? `Check-in is open until ${fmt(window_.closesAt)}.` : 'Check-in is open.';
  }
}
