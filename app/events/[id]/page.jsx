'use client';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import BroadcastModal from '@/components/BroadcastModal';
import MessageModal from '@/components/MessageModal';
import SendTicketsModal from '@/components/SendTicketsModal';
import EditEventPanel from '@/components/EditEventPanel';
import { getFormFields, formatAnswer, CORE_KEYS } from '@/lib/formFields';
import { checkInWindow, checkInMessage } from '@/lib/checkIn';
import { buildAnalyses, attendanceSummary, attendeeRows, breakdownRows } from '@/lib/analysis';
import { buildWorkbook } from '@/lib/workbook';
import BreakdownTable from '@/components/BreakdownTable';

// CSV cells: escape embedded quotes so answers with punctuation survive Excel.
const csvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;

/** Turn rows into a file the browser downloads. */
function downloadRows(rows, filename) {
  const blob = new Blob([rows.map(r => r.map(csvCell).join(',')).join('\n')], {
    type: 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

const STATUS_FILTERS = [
  { id: 'all',     label: 'Everyone' },
  { id: 'present', label: '✓ Checked in' },
  { id: 'absent',  label: 'Absent' },
];

// Renders one custom answer inside the host's expanded attendee row.
function AnswerValue({ response: r }) {
  if (r.type === 'images' && Array.isArray(r.value) && r.value.length) {
    return (
      <div className="flex flex-wrap gap-2 mt-1">
        {r.value.map((img, i) => {
          const src = img.url || img.dataURL;
          if (!src) return null;
          return (
            <a
              key={i}
              href={src}
              // Hosted images open in a new tab; inline ones download directly.
              {...(img.url
                ? { target: '_blank', rel: 'noopener noreferrer' }
                : { download: img.name || `image-${i + 1}.jpg` })}
              title={img.name || `Image ${i + 1}`}
              className="block"
            >
              <img
                src={src}
                alt={img.name || `Image ${i + 1}`}
                className="w-16 h-16 object-cover rounded-lg border border-[#c0bfb9] hover:border-[#2a3b19] transition-colors"
              />
            </a>
          );
        })}
      </div>
    );
  }
  if (r.type === 'file' && r.value?.dataURL) {
    return (
      <a
        href={r.value.dataURL}
        download={r.value.name || 'attachment'}
        className="text-[#2a3b19] font-semibold hover:underline"
      >
        ⬇ {r.value.name || 'Download file'}
      </a>
    );
  }
  return <>{formatAnswer(r) || '—'}</>;
}

/**
 * Explains a closed door, and offers the way back through it.
 *
 * Module scope, not nested in the page component: a component declared inside
 * another component's body is rebuilt on every render, which remounts its
 * subtree and throws away focus. That is the bug this project started with.
 *
 * Renders nothing while check-in is simply open on schedule — there is no news
 * then.
 */
function CheckInNotice({ window_, onSet, busy, error }) {
  const closed = !window_.open;
  const reopened = window_.open && window_.reason === 'reopened';
  if (!closed && !reopened && !error) return null;

  const cancelled = window_.reason === 'cancelled';

  return (
    <div
      className={`rounded-2xl p-5 border ${
        closed ? 'bg-[#f2f1eb] border-[#c08b19]/50' : 'bg-[#7ab648]/10 border-[#7ab648]/40'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-extrabold text-[#1c2410] flex items-center gap-2">
            <span>{closed ? '🔒' : '🔓'}</span>
            {closed ? 'Check-in is closed' : 'Check-in was reopened'}
          </p>
          <p className="text-sm text-[#546048] mt-1 leading-relaxed">
            {checkInMessage(window_)}
            {closed && !cancelled && ' Reopen it if you still need to correct the record.'}
            {reopened && ' It will stay open until you close it.'}
          </p>
          {error && <p className="text-sm text-red-500 mt-2">{error}</p>}
        </div>

        {/* A cancelled event is not reopened from here — uncancel it first. */}
        {!cancelled && (
          <button
            onClick={() => onSet(closed ? 'open' : 'auto')}
            disabled={busy}
            className="px-4 py-2 rounded-xl text-sm font-bold border border-[#2a3b19] text-[#2a3b19] hover:bg-[#2a3b19] hover:text-white transition-all disabled:opacity-40 disabled:cursor-not-allowed flex-shrink-0"
          >
            {busy ? 'Saving…' : closed ? 'Reopen check-in' : 'Close check-in'}
          </button>
        )}
      </div>
    </div>
  );
}

// Dynamically import scanner (uses camera/jsQR — no SSR needed)
const QRScanner = dynamic(() => import('@/components/QRScanner'), { ssr: false });

const TABS = [
  { id: 'overview',  label: 'Overview' },
  { id: 'attendees', label: 'Attendees' },
  { id: 'scan',      label: '📷 Scanner' },
  { id: 'analysis',  label: '📊 Analysis' },
  { id: 'message',   label: '✉️ Message' },
  { id: 'avatars',   label: 'Cards' },
];

export default function ManageEventPage() {
  const { id } = useParams();
  const [event, setEvent] = useState(null);
  const [attendees, setAttendees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('overview');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');   // all | present | absent
  const [exporting, setExporting] = useState('');      // filename being built
  const [exportError, setExportError] = useState('');

  // Modals + edit mode
  const [showBroadcast, setShowBroadcast] = useState(false);
  const [messageTarget, setMessageTarget] = useState(null);
  const [ticketTargets, setTicketTargets] = useState(null); // attendees to send passes to
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState({}); // attendeeId → show custom answers

  // Check-in closes on its own 12 hours after the event ends. `now` ticks so a
  // page left open at the door stops offering buttons the server will refuse.
  const [now, setNow] = useState(() => new Date());
  const [checkInBusy, setCheckInBusy] = useState(false);
  const [checkInError, setCheckInError] = useState('');

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    Promise.all([
      fetch(`/api/events/${id}`).then(r => r.json()),
      fetch(`/api/events/${id}/attendees`).then(r => r.json()),
    ]).then(([ev, att]) => {
      setEvent(ev.event);
      setAttendees(att.attendees || []);
      setLoading(false);
    });
  }, [id]);

  // Custom questions to show as extra columns: the ones currently on the form,
  // plus any that guests answered before the form was edited.
  const customFields = useMemo(() => {
    const current = event
      ? getFormFields(event).filter(f => !CORE_KEYS.includes(f.key))
      : [];
    const seen = new Set(current.map(f => f.key));
    const retired = [];
    for (const a of attendees) {
      for (const r of a.responses || []) {
        if (!seen.has(r.fieldKey)) {
          seen.add(r.fieldKey);
          retired.push({ key: r.fieldKey, label: `${r.label} (removed)`, type: r.type });
        }
      }
    }
    return [...current, ...retired];
  }, [event, attendees]);

  const checkIn = useMemo(() => checkInWindow(event, now), [event, now]);

  async function toggleCheckin(attendeeId, current) {
    setCheckInError('');
    const res = await fetch(`/api/events/${id}/attendees`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ attendeeId, checkedIn: !current }),
    });
    const data = await res.json();
    if (!res.ok) {
      // Most likely check-in closed while this page was open.
      setCheckInError(data.error || 'Could not update check-in.');
      if (data.checkInClosed) setNow(new Date());
      return;
    }
    setAttendees(prev => prev.map(a => a._id === attendeeId ? { ...a, checkedIn: data.attendee.checkedIn } : a));
  }

  // Reopen check-in after it has closed, or close it early.
  async function setCheckInOverride(mode) {
    setCheckInBusy(true); setCheckInError('');
    try {
      const res = await fetch(`/api/events/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checkInOverride: mode }),
      });
      const data = await res.json();
      if (!res.ok) setCheckInError(data.error || 'Could not change check-in.');
      else { setEvent(data.event); setNow(new Date()); }
    } catch (e) {
      setCheckInError(e.message);
    }
    setCheckInBusy(false);
  }

  // Called by QRScanner when a ticket is successfully checked in
  function handleScanCheckin(updatedAttendee) {
    setAttendees(prev => prev.map(a =>
      a._id === updatedAttendee._id ? { ...a, checkedIn: true } : a
    ));
  }

  // Exports exactly what the table is showing — the search box and the
  // checked-in filter both narrow it — so the file always matches what was on
  // screen when it was asked for.
  function downloadCSV() {
    const suffix = status === 'all' ? '' : `-${status}`;
    downloadRows(attendeeRows(filtered, customFields), `attendees-${event?.uniqueCode}${suffix}.csv`);
  }

  /**
   * The Excel version: colour-coded and marked mode-events.space.
   *
   * The spreadsheet library is a megabyte, so it is fetched on the click
   * rather than on page load — hence the wait state.
   */
  async function downloadExcel({ rows, heading, analyses: sheets = [], filename }) {
    setExporting(filename);
    setExportError('');
    try {
      const buffer = await buildWorkbook({
        event,
        attendees: rows,
        customFields,
        analyses: sheets,
        heading,
      });
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setExportError(`Could not build the spreadsheet: ${e.message}`);
    }
    setExporting('');
  }

  const publicURL = typeof window !== 'undefined' ? `${window.location.origin}/e/${event?.uniqueCode}` : '';
  const q = search.trim().toLowerCase();
  const matchesSearch = !q ? attendees : attendees.filter(a =>
    a.name.toLowerCase().includes(q) ||
    a.email.toLowerCase().includes(q) ||
    a.ticketCode.toLowerCase().includes(q) ||
    (a.responses || []).some(r => formatAnswer(r).toLowerCase().includes(q))
  );
  const filtered = status === 'all'
    ? matchesSearch
    : matchesSearch.filter(a => (status === 'present' ? a.checkedIn : !a.checkedIn));

  const checkedIn = attendees.filter(a => a.checkedIn).length;
  const analyses = useMemo(() => buildAnalyses(event, attendees), [event, attendees]);
  const summary = useMemo(() => attendanceSummary(attendees), [attendees]);

  if (loading) return (
    <div className="max-w-5xl mx-auto px-4 py-10 space-y-4">
      <div className="h-8 w-64 bg-[#f2f1eb] rounded-xl animate-pulse" />
      <div className="h-48 bg-[#f2f1eb] rounded-2xl animate-pulse" />
    </div>
  );

  if (!event) return <div className="text-center py-20 text-[#546048]">Event not found.</div>;

  return (
    <div className="max-w-5xl mx-auto px-4 py-10">

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-8">
        <div>
          <Link href="/events" className="text-sm text-[#546048] hover:text-[#2a3b19] mb-2 inline-flex items-center gap-1">
            ← My Events
          </Link>
          <h1 className="text-2xl font-extrabold text-[#1c2410]">{event.title}</h1>
          <p className="text-[#546048] text-sm mt-1">
            {new Date(event.date).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            {event.venue && ` · ${event.venue}`}
          </p>
        </div>
        <Link
          href={`/e/${event.uniqueCode}`}
          target="_blank"
          className="px-5 py-2.5 rounded-xl font-bold text-sm border border-[#2a3b19] text-[#2a3b19] hover:bg-[#2a3b19] hover:text-white transition-all whitespace-nowrap"
        >
          View public page ↗
        </Link>
      </div>

      {/* Share box */}
      <div className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl p-5 mb-6">
        <p className="text-xs font-bold text-[#546048] uppercase tracking-widest mb-3">Invite link</p>
        <div className="flex gap-3 flex-wrap">
          <div className="flex-1 min-w-0 flex items-center gap-2 bg-[#e8e7e1] rounded-xl px-4 py-2 border border-[#c0bfb9]">
            <span className="text-sm font-mono text-[#2a3b19] font-bold flex-shrink-0">{event.uniqueCode}</span>
            <span className="text-[#546048] text-xs truncate hidden sm:block">{publicURL}</span>
          </div>
          <button
            onClick={() => navigator.clipboard.writeText(publicURL)}
            className="px-4 py-2 rounded-xl text-sm font-bold bg-[#2a3b19] text-white hover:opacity-90 transition-opacity whitespace-nowrap"
          >
            Copy link
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
        {[
          { label: 'Total RSVPs', value: attendees.length, color: 'text-[#1c2410]' },
          { label: 'Checked in', value: checkedIn, color: 'text-[#7ab648]' },
          { label: 'Remaining', value: attendees.length - checkedIn, color: 'text-[#546048]' },
          { label: 'With photos', value: attendees.filter(a => a.photo).length, color: 'text-[#2a3b19]' },
        ].map(s => (
          <div key={s.label} className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-xl p-4">
            <p className="text-xs text-[#546048] mb-1">{s.label}</p>
            <p className={`text-3xl font-extrabold ${s.color}`}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex gap-1.5 mb-6 flex-wrap">
        {TABS.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 rounded-xl text-sm font-bold transition-all ${
              tab === t.id
                ? 'bg-[#2a3b19] text-white'
                : 'bg-[#f2f1eb] border border-[#c0bfb9] text-[#546048] hover:text-[#2a3b19] hover:border-[#2a3b19]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ── Overview ── */}
      {tab === 'overview' && (
        <div className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl p-6">
          {editing ? (
            <EditEventPanel
              event={event}
              onSave={updated => { setEvent(updated); setEditing(false); }}
              onCancel={() => setEditing(false)}
            />
          ) : (
            <div className="space-y-5">
              {/* Edit button */}
              <div className="flex justify-end">
                <button
                  onClick={() => setEditing(true)}
                  className="px-4 py-2 rounded-xl text-sm font-bold border border-[#c0bfb9] text-[#546048] hover:border-[#2a3b19] hover:text-[#2a3b19] transition-all"
                >
                  ✏️ Edit details
                </button>
              </div>

              {event.description ? (
                <p className="text-[#546048] leading-relaxed">{event.description}</p>
              ) : (
                <p className="text-[#c0bfb9] text-sm italic">No description yet — click Edit details to add one.</p>
              )}

              {event.address && <p className="text-sm text-[#546048]">📍 {event.address}</p>}

              {/* Registration form summary */}
              <div>
                <p className="text-xs font-bold text-[#546048] uppercase tracking-widest mb-2">Registration form</p>
                <ol className="space-y-1">
                  {getFormFields(event).map((f, i) => (
                    <li key={f.key} className="text-sm text-[#546048]">
                      <span className="text-[#c0bfb9] mr-2">{i + 1}.</span>
                      <span className="text-[#1c2410] font-semibold">{f.label}</span>
                      {f.required && <span className="text-red-500"> *</span>}
                      <span className="text-xs"> · {f.type}</span>
                    </li>
                  ))}
                </ol>
                <p className="text-xs text-[#546048] mt-2 italic">
                  Click Edit details to change what guests are asked.
                </p>
              </div>

              {event.coverImage && (
                <div>
                  <p className="text-xs font-bold text-[#546048] uppercase tracking-widest mb-2">Cover image</p>
                  <img src={event.coverImage} alt="cover" className="w-full rounded-xl object-cover aspect-square max-w-sm" />
                </div>
              )}

              {event.frameImage ? (
                <div>
                  <p className="text-xs font-bold text-[#546048] uppercase tracking-widest mb-2">Avatar frame</p>
                  <img src={event.frameImage} alt="frame" className="w-48 rounded-xl border border-[#c0bfb9]" />
                  {event.frameZone?.w > 0 && (
                    <p className="text-xs text-[#546048] mt-1">
                      Zone: {event.frameZone.w.toFixed(0)}% × {event.frameZone.h.toFixed(0)}%
                      at ({event.frameZone.x.toFixed(0)}%, {event.frameZone.y.toFixed(0)}%)
                      · {event.frameZone.shape || 'rect'}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-[#c0bfb9] text-sm italic">No avatar frame yet — click Edit details to upload one.</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Attendees ── */}
      {tab === 'attendees' && (
        <div className="space-y-4">
          {/* Why the check-in buttons below are greyed out, and how to undo that */}
          <CheckInNotice
            window_={checkIn}
            onSet={setCheckInOverride}
            busy={checkInBusy}
            error={checkInError}
          />

          {/* Who to show. The table, the count, the export and the pass
              sender all follow this, so "the absentees" is one click. */}
          <div className="flex gap-2 flex-wrap">
            {STATUS_FILTERS.map(f => {
              const n = f.id === 'all' ? attendees.length
                : f.id === 'present' ? checkedIn
                : attendees.length - checkedIn;
              return (
                <button
                  key={f.id}
                  onClick={() => setStatus(f.id)}
                  className={`px-4 py-1.5 rounded-lg text-sm font-semibold transition-all ${
                    status === f.id
                      ? 'bg-[#2a3b19] text-white'
                      : 'border border-[#c0bfb9] text-[#546048] hover:border-[#2a3b19] hover:text-[#2a3b19]'
                  }`}
                >
                  {f.label} ({n})
                </button>
              );
            })}
          </div>

          <div className="flex gap-3 flex-wrap">
            <input
              placeholder="Search name, email, ticket or answers…"
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="flex-1 min-w-48"
            />
            <button
              onClick={() => downloadExcel({
                rows: filtered,
                heading: STATUS_FILTERS.find(f => f.id === status)?.label || 'Guest list',
                filename: `attendees-${event?.uniqueCode}${status === 'all' ? '' : `-${status}`}.xlsx`,
              })}
              disabled={filtered.length === 0 || !!exporting}
              title={
                status === 'present' ? 'Colour-coded Excel file of the guests who checked in'
                  : status === 'absent' ? 'Colour-coded Excel file of the guests who did not turn up'
                  : 'Colour-coded Excel file of the whole guest list'
              }
              className="px-4 py-2 rounded-xl text-sm font-bold border border-[#2a3b19] text-[#2a3b19] hover:bg-[#2a3b19] hover:text-white transition-all whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {exporting ? 'Building…' : `⬇ Excel${status === 'all' ? '' : ` (${filtered.length})`}`}
            </button>
            <button
              onClick={downloadCSV}
              disabled={filtered.length === 0}
              title="Plain CSV — no colour, for importing elsewhere"
              className="px-4 py-2 rounded-xl text-sm font-bold border border-[#c0bfb9] text-[#546048] hover:text-[#2a3b19] hover:border-[#2a3b19] transition-all whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
            >
              ⬇ CSV
            </button>
            <button
              onClick={() => setTicketTargets(filtered)}
              disabled={filtered.length === 0}
              title={search ? 'Sends passes to the attendees matching your search' : 'Sends every attendee their QR pass'}
              className="px-4 py-2 rounded-xl text-sm font-bold border border-[#2a3b19] text-[#2a3b19] hover:bg-[#2a3b19] hover:text-white transition-all whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
            >
              🎟 Send passes{search && filtered.length !== attendees.length ? ` (${filtered.length})` : ''}
            </button>
            <button
              onClick={() => setShowBroadcast(true)}
              className="px-4 py-2 rounded-xl text-sm font-bold bg-[#2a3b19] text-white hover:opacity-90 transition-opacity whitespace-nowrap"
            >
              📣 Broadcast
            </button>
          </div>

          {filtered.length === 0 ? (
            <div className="text-center py-16 text-[#546048]">
              {attendees.length === 0 ? 'No RSVPs yet.' : 'No results found.'}
            </div>
          ) : (
            <div className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl overflow-hidden">
              {/* Desktop table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[#c0bfb9] bg-[#e8e7e1]">
                      {['Name', 'Email', 'Phone', 'Ticket', 'Reg.', 'Check-in', 'Actions'].map(h => (
                        <th key={h} className="text-left px-4 py-3 text-xs font-bold text-[#546048] uppercase tracking-widest first:pl-5">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map(a => (
                      <Fragment key={a._id}>
                      <tr className="border-b border-[#c0bfb9] last:border-0 hover:bg-[#e8e7e1] transition-colors">
                        <td className="px-4 py-3 font-semibold text-[#1c2410] pl-5 whitespace-nowrap">
                          {a.responses?.length > 0 && (
                            <button
                              onClick={() => setExpanded(m => ({ ...m, [a._id]: !m[a._id] }))}
                              title={expanded[a._id] ? 'Hide answers' : `Show ${a.responses.length} answer${a.responses.length > 1 ? 's' : ''}`}
                              className="mr-2 text-xs text-[#546048] hover:text-[#2a3b19]"
                            >
                              {expanded[a._id] ? '▾' : '▸'}
                            </button>
                          )}
                          {a.name}
                        </td>
                        <td className="px-4 py-3 text-[#546048] max-w-[200px] truncate">{a.email}</td>
                        <td className="px-4 py-3 text-[#546048] whitespace-nowrap">{a.phone || '—'}</td>
                        <td className="px-4 py-3 font-mono text-xs text-[#2a3b19] whitespace-nowrap">{a.ticketCode}</td>
                        <td className="px-4 py-3 text-xs text-[#546048] whitespace-nowrap">
                          {new Date(a.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            onClick={() => toggleCheckin(a._id, a.checkedIn)}
                            disabled={!checkIn.open}
                            title={checkIn.open ? undefined : checkInMessage(checkIn)}
                            className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all whitespace-nowrap disabled:cursor-not-allowed ${
                              a.checkedIn
                                ? 'bg-[#7ab648]/20 text-[#7ab648] border border-[#7ab648]/30'
                                : 'bg-[#e8e7e1] text-[#546048] border border-[#c0bfb9] hover:border-[#7ab648]/50'
                            } ${checkIn.open ? '' : 'opacity-50 hover:border-[#c0bfb9]'}`}
                          >
                            {a.checkedIn ? '✓ Checked in' : 'Mark in'}
                          </button>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex gap-1.5">
                            <button
                              onClick={() => setTicketTargets([a])}
                              title={`Send ${a.name} their QR pass`}
                              className="px-3 py-1.5 rounded-lg text-xs font-bold border border-[#2a3b19] text-[#2a3b19] hover:bg-[#2a3b19] hover:text-white transition-all whitespace-nowrap"
                            >
                              🎟 Pass
                            </button>
                            <button
                              onClick={() => setMessageTarget(a)}
                              title="Send message"
                              className="px-3 py-1.5 rounded-lg text-xs font-bold border border-[#c0bfb9] text-[#546048] hover:text-[#2a3b19] hover:border-[#2a3b19] transition-all whitespace-nowrap"
                            >
                              ✉️ Message
                            </button>
                          </div>
                        </td>
                      </tr>
                      {expanded[a._id] && a.responses?.length > 0 && (
                        <tr className="border-b border-[#c0bfb9] bg-[#e8e7e1]/60">
                          <td colSpan={7} className="px-5 py-4">
                            <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-2">
                              {a.responses.map(r => (
                                <div key={r.fieldKey}>
                                  <dt className="text-xs font-bold text-[#546048] uppercase tracking-wide">{r.label}</dt>
                                  <dd className="text-sm text-[#1c2410] break-words">
                                    <AnswerValue response={r} />
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile cards */}
              <div className="md:hidden divide-y divide-[#c0bfb9]">
                {filtered.map(a => (
                  <div key={a._id} className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-[#1c2410] truncate">{a.name}</p>
                        <p className="text-xs text-[#546048] truncate">{a.email}</p>
                        {a.phone && <p className="text-xs text-[#546048]">{a.phone}</p>}
                      </div>
                      <span className={`flex-shrink-0 px-2 py-1 rounded-full text-xs font-bold ${
                        a.checkedIn ? 'bg-[#7ab648]/20 text-[#7ab648]' : 'bg-[#e8e7e1] text-[#546048]'
                      }`}>
                        {a.checkedIn ? '✓ In' : 'Pending'}
                      </span>
                    </div>
                    <p className="font-mono text-xs text-[#2a3b19]">{a.ticketCode}</p>

                    {a.responses?.length > 0 && (
                      <div className="pt-1">
                        <button
                          onClick={() => setExpanded(m => ({ ...m, [a._id]: !m[a._id] }))}
                          className="text-xs font-bold text-[#2a3b19] hover:underline"
                        >
                          {expanded[a._id] ? '▾ Hide answers' : `▸ ${a.responses.length} answer${a.responses.length > 1 ? 's' : ''}`}
                        </button>
                        {expanded[a._id] && (
                          <dl className="mt-2 space-y-2 bg-[#e8e7e1] rounded-xl p-3">
                            {a.responses.map(r => (
                              <div key={r.fieldKey}>
                                <dt className="text-[0.7rem] font-bold text-[#546048] uppercase tracking-wide">{r.label}</dt>
                                <dd className="text-sm text-[#1c2410] break-words">
                                  <AnswerValue response={r} />
                                </dd>
                              </div>
                            ))}
                          </dl>
                        )}
                      </div>
                    )}

                    <div className="flex gap-2 pt-1">
                      <button
                        onClick={() => toggleCheckin(a._id, a.checkedIn)}
                        disabled={!checkIn.open}
                        title={checkIn.open ? undefined : checkInMessage(checkIn)}
                        className="flex-1 py-2 rounded-lg text-xs font-bold border border-[#c0bfb9] text-[#546048] hover:border-[#7ab648] transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-[#c0bfb9]"
                      >
                        {a.checkedIn ? 'Undo check-in' : 'Check in'}
                      </button>
                      <button
                        onClick={() => setTicketTargets([a])}
                        className="flex-1 py-2 rounded-lg text-xs font-bold border border-[#2a3b19] text-[#2a3b19] hover:bg-[#2a3b19] hover:text-white transition-all"
                      >
                        🎟 Pass
                      </button>
                      <button
                        onClick={() => setMessageTarget(a)}
                        className="flex-1 py-2 rounded-lg text-xs font-bold border border-[#c0bfb9] text-[#546048] hover:border-[#2a3b19] transition-all"
                      >
                        ✉️ Message
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="text-xs text-[#546048] text-right">
            {filtered.length} of {attendees.length} attendees
          </p>
        </div>
      )}

      {/* ── QR Scanner ── */}
      {tab === 'scan' && (
        <div className="space-y-4">
          <div className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl p-5">
            <h2 className="font-extrabold text-[#1c2410] mb-1">QR Check-in Scanner</h2>
            <p className="text-sm text-[#546048]">
              {checkIn.open
                ? 'Scan attendees’ QR tickets to check them in. The guest list updates automatically.'
                : checkInMessage(checkIn)}
            </p>
          </div>

          <CheckInNotice
            window_={checkIn}
            onSet={setCheckInOverride}
            busy={checkInBusy}
            error={checkInError}
          />

          {checkIn.open && <QRScanner eventId={id} onCheckin={handleScanCheckin} />}

          {/* Recent check-ins */}
          {attendees.filter(a => a.checkedIn).length > 0 && (
            <div className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl overflow-hidden mt-6">
              <div className="px-5 py-3 border-b border-[#c0bfb9] bg-[#e8e7e1]">
                <p className="text-xs font-bold text-[#546048] uppercase tracking-widest">
                  Checked in · {checkedIn} of {attendees.length}
                </p>
              </div>
              <div className="divide-y divide-[#c0bfb9] max-h-72 overflow-y-auto">
                {attendees.filter(a => a.checkedIn).map(a => (
                  <div key={a._id} className="px-5 py-3 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-semibold text-[#1c2410]">{a.name}</p>
                      <p className="text-xs font-mono text-[#546048]">{a.ticketCode}</p>
                    </div>
                    <span className="text-[#7ab648] text-lg">✓</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Analysis ── */}
      {tab === 'analysis' && (
        <div className="space-y-4">
          <div className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl p-5">
            <h2 className="font-extrabold text-[#1c2410] mb-1">Attendance</h2>
            <p className="text-sm text-[#546048]">
              Who registered, who turned up, and how that splits across the
              questions your form asked.
            </p>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              { label: 'Registered', value: summary.registered, color: 'text-[#1c2410]' },
              { label: 'Turned up',  value: summary.present,    color: 'text-[#7ab648]' },
              { label: 'Absent',     value: summary.absent,     color: 'text-[#546048]' },
              { label: 'Turnout',    value: `${summary.rate}%`, color: 'text-[#2a3b19]' },
            ].map(s => (
              <div key={s.label} className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl p-5">
                <div className={`text-3xl font-extrabold ${s.color}`}>{s.value}</div>
                <div className="text-xs text-[#546048] font-semibold uppercase tracking-wider mt-1">
                  {s.label}
                </div>
              </div>
            ))}
          </div>

          {attendees.length > 0 && (
            <div className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap gap-3 items-center">
                <div className="mr-auto min-w-0">
                  <p className="font-bold text-[#1c2410]">Attendance report</p>
                  <p className="text-xs text-[#546048] mt-0.5">
                    Colour-coded Excel, marked mode-events.space — the guest
                    list plus every breakdown on this page, one sheet each.
                  </p>
                </div>
                <button
                  onClick={() => downloadExcel({
                    rows: attendees,
                    heading: 'Full guest list',
                    analyses,
                    filename: `attendance-report-${event?.uniqueCode}.xlsx`,
                  })}
                  disabled={!!exporting}
                  className="px-4 py-2 rounded-xl text-sm font-bold bg-[#2a3b19] text-white hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {exporting ? 'Building…' : '⬇ Excel report'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2 items-center border-t border-[#c0bfb9] pt-3">
                <p className="text-sm text-[#546048] mr-auto">Just the guest list</p>
                {[
                  { id: 'present', label: 'Checked in', rows: attendees.filter(a => a.checkedIn), n: summary.present },
                  { id: 'absent',  label: 'Absent',     rows: attendees.filter(a => !a.checkedIn), n: summary.absent },
                ].map(b => (
                  <button
                    key={b.id}
                    onClick={() => downloadExcel({
                      rows: b.rows,
                      heading: b.label,
                      filename: `${b.id}-${event?.uniqueCode}.xlsx`,
                    })}
                    disabled={b.n === 0 || !!exporting}
                    className="px-4 py-2 rounded-xl text-sm font-bold border border-[#c0bfb9] text-[#546048] hover:border-[#2a3b19] hover:text-[#2a3b19] transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    ⬇ {b.label} ({b.n})
                  </button>
                ))}
              </div>

              {exportError && (
                <p className="text-sm text-red-500 bg-red-500/10 border border-red-500/30 rounded-xl px-4 py-2">
                  {exportError}
                </p>
              )}
            </div>
          )}

          {analyses.map(a => (
            <BreakdownTable
              key={a.key}
              analysis={a}
              onDownload={() => downloadRows(breakdownRows(a), `${a.key}-attendance-${event?.uniqueCode}.csv`)}
            />
          ))}

          {attendees.length === 0 && (
            <div className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl p-8 text-center">
              <p className="text-3xl mb-2">📊</p>
              <p className="text-sm text-[#546048]">
                Nothing to analyse yet — this will fill in as people register.
              </p>
            </div>
          )}

          {attendees.length > 0 && analyses.length === 0 && (
            <div className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl p-5">
              <p className="text-sm text-[#546048] leading-relaxed">
                Your form has no multiple-choice questions, so there is nothing
                to break the turnout down by. Add a dropdown, radio or checkbox
                question — a church, a branch, a ticket type — and the breakdown
                appears here.
              </p>
            </div>
          )}
        </div>
      )}

      {/* ── Message / Broadcast ── */}
      {tab === 'message' && (
        <div className="space-y-4">
          <div className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl p-5">
            <h2 className="font-extrabold text-[#1c2410] mb-1">Message Attendees</h2>
            <p className="text-sm text-[#546048]">
              Send an email or WhatsApp message to all {attendees.length} attendees, or pick someone specific from the Attendees tab.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            {/* Broadcast card */}
            <button
              onClick={() => setShowBroadcast(true)}
              disabled={attendees.length === 0}
              className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl p-6 text-left hover:border-[#2a3b19] transition-all disabled:opacity-40 disabled:cursor-not-allowed group"
            >
              <div className="text-3xl mb-3">📣</div>
              <h3 className="font-extrabold text-[#1c2410] mb-1 group-hover:text-[#2a3b19] transition-colors">Broadcast to all</h3>
              <p className="text-sm text-[#546048]">
                Send an email or WhatsApp to all {attendees.length} attendees at once.
              </p>
            </button>

            {/* Individual — nudge to Attendees tab */}
            <button
              onClick={() => setTab('attendees')}
              className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-2xl p-6 text-left hover:border-[#2a3b19] transition-all group"
            >
              <div className="text-3xl mb-3">👤</div>
              <h3 className="font-extrabold text-[#1c2410] mb-1 group-hover:text-[#2a3b19] transition-colors">Individual message</h3>
              <p className="text-sm text-[#546048]">
                Go to the Attendees tab and click ✉️ Message next to any guest.
              </p>
            </button>
          </div>

          {attendees.length === 0 && (
            <p className="text-center text-sm text-[#546048] py-4">No attendees yet — share your event link to get RSVPs.</p>
          )}
        </div>
      )}

      {/* ── Avatars / Cards ── */}
      {tab === 'avatars' && (
        <div>
          {attendees.filter(a => a.compositeImage).length === 0 ? (
            <div className="text-center py-16 text-[#546048]">
              <p className="text-4xl mb-3">🖼</p>
              <p>No avatar cards yet. They appear here once guests upload photos during RSVP.</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              {attendees.filter(a => a.compositeImage).map(a => (
                <div key={a._id} className="bg-[#f2f1eb] border border-[#c0bfb9] rounded-xl overflow-hidden hover:border-[#2a3b19] transition-all">
                  <img src={a.compositeImage} alt={a.name} className="w-full object-cover aspect-square" />
                  <div className="p-3 space-y-1">
                    <p className="text-xs font-semibold text-[#1c2410] truncate">{a.name}</p>
                    <div className="flex gap-2">
                      <a
                        href={a.compositeImage}
                        download={`${a.name.replace(/\s+/g, '-')}-card.png`}
                        className="text-xs text-[#2a3b19] font-semibold hover:underline"
                      >
                        ⬇ Download
                      </a>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      {showBroadcast && (
        <BroadcastModal
          eventId={id}
          eventTitle={event.title}
          attendeeCount={attendees.length}
          onClose={() => setShowBroadcast(false)}
        />
      )}
      {messageTarget && (
        <MessageModal
          eventId={id}
          eventTitle={event.title}
          attendee={messageTarget}
          onClose={() => setMessageTarget(null)}
        />
      )}
      {ticketTargets && ticketTargets.length > 0 && (
        <SendTicketsModal
          eventId={id}
          eventTitle={event.title}
          attendees={ticketTargets}
          onClose={() => setTicketTargets(null)}
        />
      )}
    </div>
  );
}
