/**
 * Branded, colour-coded Excel exports.
 *
 * A CSV is plain text — it cannot carry colour, and it cannot carry a mark
 * saying where it came from. These reports get passed around and projected in
 * meetings, so they are built as real workbooks instead: the turnout is
 * readable at a glance, and every sheet and printed page says mode-events.space.
 *
 * ExcelJS is loaded only when somebody actually exports, so a megabyte of
 * spreadsheet library stays out of the page load.
 */

import { formatAnswer } from './formFields.js';

export const BRAND = {
  dark:    'FF2A3B19',   // header bands
  cream:   'FFF2F1EB',   // header text
  green:   'FF7AB648',   // accent
  muted:   'FF546048',
  rule:    'FFC0BFB9',
  present: 'FFE4F0D4',   // row tint: turned up
  absent:  'FFF6ECD8',   // row tint: did not
  zero:    'FFEDECE6',   // row tint: nobody registered
  good:    'FF2E7D32',   // turnout text
  fair:    'FF9A6B00',
  poor:    'FFB3261E',
};

export const SITE = 'mode-events.space';

/** Turnout colour bands. Deliberately coarse — three states someone can read across a room. */
export function rateColour(rate, registered) {
  if (!registered) return BRAND.muted;
  if (rate >= 75) return BRAND.good;
  if (rate >= 40) return BRAND.fair;
  return BRAND.poor;
}

const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

/**
 * The mark. Excel has no "watermark" as such — what it has is a page footer,
 * which is what prints on every page — so the provenance goes in three places:
 * a title block at the top of each sheet, the printed footer, and the file's
 * own properties.
 */
function brandSheet(sheet, { title, subtitle, columns }) {
  const span = Math.max(columns, 2);

  sheet.mergeCells(1, 1, 1, span);
  const t = sheet.getCell(1, 1);
  t.value = title;
  t.font = { bold: true, size: 14, color: { argb: BRAND.cream } };
  t.fill = fill(BRAND.dark);
  t.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(1).height = 28;

  sheet.mergeCells(2, 1, 2, span);
  const s = sheet.getCell(2, 1);
  s.value = subtitle;
  s.font = { size: 10, color: { argb: BRAND.cream } };
  s.fill = fill(BRAND.dark);
  s.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(2).height = 18;

  sheet.mergeCells(3, 1, 3, span);
  const m = sheet.getCell(3, 1);
  m.value = SITE;
  m.font = { size: 10, bold: true, color: { argb: BRAND.green } };
  m.fill = fill(BRAND.dark);
  m.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(3).height = 18;

  // Printed on every page, which is the closest Excel gets to a watermark.
  sheet.headerFooter.oddFooter = `&L${SITE}&C&P of &N&R${title.replace(/&/g, '&&')}`;
  sheet.headerFooter.evenFooter = sheet.headerFooter.oddFooter;
}

function headerRow(sheet, rowIndex, labels) {
  const row = sheet.getRow(rowIndex);
  labels.forEach((label, i) => {
    const c = row.getCell(i + 1);
    c.value = label;
    c.font = { bold: true, size: 10, color: { argb: BRAND.cream } };
    c.fill = fill(BRAND.dark);
    c.alignment = { vertical: 'middle', wrapText: true };
    c.border = { bottom: { style: 'thin', color: { argb: BRAND.rule } } };
  });
  row.height = 22;
  return row;
}

const thinRule = { bottom: { style: 'hair', color: { argb: BRAND.rule } } };

/** The guest list: one row each, tinted by whether they turned up. */
function addGuestSheet(wb, { event, attendees, customFields, heading }) {
  const sheet = wb.addWorksheet('Guests', {
    views: [{ state: 'frozen', ySplit: 5 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  const labels = ['Name', 'Email', 'Phone', 'Ticket', 'Attendance', 'Registered',
    ...customFields.map(f => f.label)];

  brandSheet(sheet, {
    title: event?.title || 'Event',
    subtitle: `${heading} · ${attendees.length} ${attendees.length === 1 ? 'guest' : 'guests'} · exported ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`,
    columns: labels.length,
  });

  headerRow(sheet, 5, labels);

  attendees.forEach((a, i) => {
    const row = sheet.getRow(6 + i);
    const values = [
      a.name,
      a.email || '',
      a.phone || '',
      a.ticketCode || '',
      a.checkedIn ? 'Checked in' : 'Absent',
      a.createdAt ? new Date(a.createdAt) : '',
      ...customFields.map(f => formatAnswer((a.responses || []).find(r => r.fieldKey === f.key))),
    ];
    values.forEach((v, c) => {
      const cell = row.getCell(c + 1);
      cell.value = v;
      cell.fill = fill(a.checkedIn ? BRAND.present : BRAND.absent);
      cell.border = thinRule;
      cell.alignment = { vertical: 'top', wrapText: c >= 6 };
      if (v instanceof Date) cell.numFmt = 'dd mmm yyyy hh:mm';
    });
    // The one column people scan for.
    const status = row.getCell(5);
    status.font = { bold: true, color: { argb: a.checkedIn ? BRAND.good : BRAND.fair } };
  });

  sheet.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5 + attendees.length, column: labels.length } };
  autoWidth(sheet, labels, 5);
  return sheet;
}

/** One breakdown per sheet, with the turnout coloured by how good it is. */
function addBreakdownSheet(wb, analysis, event) {
  const sheet = wb.addWorksheet(sheetName(wb, analysis.label), {
    views: [{ state: 'frozen', ySplit: 5 }],
    pageSetup: { fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  const labels = [analysis.label, 'Registered', 'Present', 'Absent', 'Turnout'];
  const notes = [
    analysis.multi ? 'People could pick more than one, so these add up to more than the guest list.' : '',
    analysis.note || '',
  ].filter(Boolean).join(' ');

  brandSheet(sheet, {
    title: event?.title || 'Event',
    subtitle: `Attendance by ${analysis.label}${notes ? ` · ${notes}` : ''}`,
    columns: labels.length,
  });

  headerRow(sheet, 5, labels);

  analysis.rows.forEach((r, i) => {
    const row = sheet.getRow(6 + i);
    const empty = r.registered === 0;
    const cells = [r.option, r.registered, r.present, r.absent, empty ? null : r.rate / 100];

    cells.forEach((v, c) => {
      const cell = row.getCell(c + 1);
      cell.value = v;
      cell.fill = fill(empty ? BRAND.zero : BRAND.cream);
      cell.border = thinRule;
    });

    row.getCell(1).font = { bold: !empty, color: { argb: empty ? BRAND.muted : BRAND.dark } };
    row.getCell(3).font = { bold: true, color: { argb: BRAND.dark } };

    const turnout = row.getCell(5);
    if (empty) {
      turnout.value = 'sent nobody';
      turnout.font = { italic: true, color: { argb: BRAND.muted } };
    } else {
      turnout.numFmt = '0%';
      turnout.font = { bold: true, color: { argb: rateColour(r.rate, r.registered) } };
    }
    turnout.alignment = { horizontal: 'right' };
  });

  autoWidth(sheet, labels, 5);
  return sheet;
}

/** Column widths from the longest thing in each column, within reason. */
function autoWidth(sheet, labels, headerRowIndex) {
  labels.forEach((label, i) => {
    let widest = String(label).length;
    sheet.getColumn(i + 1).eachCell({ includeEmpty: false }, (cell, rowNumber) => {
      if (rowNumber <= headerRowIndex) return;
      const v = cell.value;
      const text = v instanceof Date ? 'dd mmm yyyy hh:mm' : String(v ?? '');
      widest = Math.max(widest, Math.min(text.length, 48));
    });
    sheet.getColumn(i + 1).width = Math.min(Math.max(widest + 3, 10), 50);
  });
}

/** Excel sheet names: 31 chars, no []:*?/\ , and unique within the workbook. */
function sheetName(wb, label) {
  const base = String(label || 'Sheet').replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 28) || 'Sheet';
  let name = base;
  let n = 2;
  while (wb.worksheets.some(s => s.name.toLowerCase() === name.toLowerCase())) {
    name = `${base.slice(0, 28 - String(n).length)} ${n}`;
    n++;
  }
  return name;
}

/**
 * Build the workbook. `analyses` is optional: without it this is just the
 * guest list, which is what the Attendees tab exports.
 *
 * Returns an ArrayBuffer ready to hand to the browser.
 */
export async function buildWorkbook({ event, attendees, customFields, analyses = [], heading = 'Guest list' }) {
  // Browser build: the default entry pulls in Node streams, which do not
  // belong in a page bundle.
  const ExcelJS = (await import('exceljs/dist/exceljs.min.js')).default;

  const wb = new ExcelJS.Workbook();
  wb.creator = `Mode Events (${SITE})`;
  wb.lastModifiedBy = `Mode Events (${SITE})`;
  wb.company = SITE;
  wb.created = new Date();
  wb.description = `${event?.title || 'Event'} — attendance export from ${SITE}`;

  addGuestSheet(wb, { event, attendees, customFields, heading });
  analyses.forEach(a => addBreakdownSheet(wb, a, event));

  return wb.xlsx.writeBuffer();
}
