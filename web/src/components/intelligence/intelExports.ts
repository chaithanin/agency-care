import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ddmmyy } from '../../utils/exportName';
import { openDataReport } from '../../utils/pageExport';
import { formatMoney } from '../../utils/format';
import {
  AGENCY_CLASS_LABEL, JOURNEY_LABEL, TASK_STATES, TASK_STATE_LABEL, type OverviewAnswer, type RecordsAnswer,
} from '../../api/intelligence';
import { amountOf, cellText, extraOf, isSummed, monthLabel, pct } from './intelModel';

/**
 * The Management Dashboard on paper: the whole page as a PDF report (jspdf-autotable, the house
 * style of utils/exportAgencyPdf.ts - real text, not a screenshot) or a printout, and the records
 * behind one figure the same two ways. The Excel and CSV files are written by the server
 * (GET /intelligence/export).
 *
 * Money is printed in full here, not as ฿1.2M: a printout is read and quoted.
 */

const HEAD: [number, number, number] = [30, 58, 95];

/**
 * Thai letters. jsPDF's built-in fonts cannot draw them and the app ships its Thai font (Sarabun)
 * only as woff2, which jsPDF cannot read - so a report with Thai text is not written as a jsPDF
 * file (it would print boxes): the caller opens the printout instead, where the browser draws Thai
 * in the app's font and "Save as PDF" makes the file.
 */
const THAI = /[\u0E00-\u0E7F]/;
export function hasThai(rows: readonly (readonly string[])[], ...more: readonly string[]): boolean {
  return more.some((s) => THAI.test(s)) || rows.some((r) => r.some((c) => THAI.test(c)));
}

/** What a PDF button did: wrote the file, or found Thai text and left it to the printout. */
export type PdfOutcome = 'saved' | 'thai';
const n = (v: number | null | undefined) => (v ? v.toLocaleString('en-US') : '0');
const m = (v: number | null | undefined) => (v ? formatMoney(v) : '-');

/** The records as a table: a number per row, the answer's columns, and a totals line. */
export function recordsTable(a: RecordsAnswer): { head: string[]; body: string[][] } {
  const head = ['No.', ...a.columns.map((c) => c.label)];
  const body = a.rows.map((r, i) => [String(i + 1), ...a.columns.map((c) => cellText(r.cells[c.key], c.kind))]);
  const summed = a.columns.some((c) => isSummed(c.kind) && typeof a.totals[c.key] === 'number');
  if (summed) {
    body.push(['', ...a.columns.map((c, j) => (isSummed(c.kind) && typeof a.totals[c.key] === 'number'
      ? cellText(a.totals[c.key], c.kind)
      : j === 0 ? `Total of ${n(a.total)}` : ''))]);
  }
  return { head, body };
}

interface Part { title: string; note?: string; head: string[]; body: string[][] }

/** The page as tables, in the order the page shows them. One builder for the PDF and the printout. */
export function overviewParts(d: OverviewAnswer): Part[] {
  const h = d.headline;
  const parts: Part[] = [];
  parts.push({
    title: 'Headline figures',
    head: ['Figure', 'Value', 'Detail'],
    body: [
      ['Agencies contacted', n(h.agenciesContacted.value), 'Agencies with a call, a text or a visit'],
      ['Communications', n(h.communications.value), `${n(h.calls.value)} calls, ${n(h.texts.value)} texts`],
      ['Calls this week / this month', `${n(h.callsThisWeek.value)} / ${n(h.callsThisMonth.value)}`, 'Phone calls only'],
      ['Visits to agencies', n(h.visits.value), 'Our salespeople at an agency'],
      ['Agencies visited our office / showroom', n(h.visitedUs.value), ''],
      ['Customers introduced by agencies', n(h.customers.value), 'Each customer once'],
      ['Enquiries (customers registered)', n(h.enquiries.value), 'With or without an agency'],
      ['Reservations on the board', n(h.reservations.value), m(h.reservations.amount)],
      ['Holdings on the board', n(h.holdings.value), m(h.holdings.amount)],
      ['Units sold - Deal board (won deals)', n(h.sales.value), `${n(h.sales.deals)} deals, ${m(h.sales.amount)}${h.sales.avgPrice ? `, average ${m(h.sales.avgPrice)}` : ''}`],
      ['Units sold - Mango contracts (official, no agency)', h.mango.connected ? n(h.mango.value) : 'Not connected', h.mango.connected ? m(h.mango.amount) : ''],
      ['Conversion', pct(h.conversion.rate), `${n(h.conversion.bought)} of ${n(h.conversion.customers)} customers registered bought`],
      ...TASK_STATES.map((s) => [`Tasks: ${TASK_STATE_LABEL[s]}`, n(h.tasks[s].value), '']),
    ],
  });
  const attention = d.attention.filter((a) => a.count > 0);
  if (attention.length) parts.push({ title: 'Needs attention', head: ['What', 'Count'], body: attention.map((a) => [a.label, n(a.count)]) });
  if (d.projects.length) {
    parts.push({
      title: 'Projects compared',
      head: ['Project', 'Enquiries', 'Customers', 'Showroom', 'Reservations', 'Holdings', 'Sold', 'Sales value', 'Holding value', 'Reservation value'],
      body: d.projects.map((p) => [p.project, n(p.enquiries), n(p.customers), n(p.showroom), n(p.reservations), n(p.holdings), n(p.sales), m(p.salesValue), m(p.holdingValue), m(p.reservationValue)]),
    });
  }
  if (d.agencies.rows.length) {
    const rows = [...d.agencies.rows].sort((a, b) => a.rank - b.rank).slice(0, 100);
    parts.push({
      title: 'Agency scorecard',
      note: `${d.agencies.basis}${d.agencies.rows.length > rows.length ? ` The first ${rows.length} of ${n(d.agencies.rows.length)} are printed.` : ''}`,
      head: ['Rank', 'Agency', 'Salespeople', 'Score', 'Comms', 'Meetings', 'Customers', 'Showroom', 'Reserv.', 'Holdings', 'Sold', 'Sales value', 'Conversion', 'Last activity', 'Class'],
      body: rows.map((r) => [String(r.rank), `${r.name}${r.code ? ` (${r.code})` : ''}`, r.sellers.join(', '), String(r.score), n(r.communications), n(r.meetings), n(r.customers), n(r.customersVisited),
        n(r.reservations), n(r.holdings), n(r.sales), m(r.salesValue), pct(r.conversion), r.lastActivity ? cellText(r.lastActivity, 'date') : '-', r.classes.map((c) => AGENCY_CLASS_LABEL[c]).join(', ')]),
    });
  }
  if (d.sellers.rows.length) {
    parts.push({
      title: 'Salesperson scorecard',
      head: ['Salesperson', 'Team', 'Agencies', 'Contacted', 'Calls', 'Texts', 'Visits', 'Visited us', 'Customers', 'Follow-ups', 'Reserv.', 'Holdings', 'Sold', 'Sales value', 'Tasks done', 'Pending', 'Overdue', 'Completion'],
      body: d.sellers.rows.map((s) => [s.name, s.team ?? '', n(s.agenciesAssigned), n(s.agenciesContacted), n(s.calls), n(s.texts), n(s.visits), n(s.visitedUs), n(s.customers), n(s.followUps),
        n(s.reservations), n(s.holdings), n(s.sales), m(s.salesValue), n(s.tasksCompleted), n(s.tasksPending), n(s.tasksOverdue), pct(s.completionRate)]),
    });
  }
  if (d.sales.byMonth.length) {
    parts.push({
      title: 'Sales by month',
      note: 'Deal board (won deals) and Mango contracts (official, no agency) are two different records of a sale and will not agree.',
      head: ['Month', 'Deal board units', 'Deal board value', 'Mango units', 'Mango value'],
      body: d.sales.byMonth.map((b) => [monthLabel(b.key), n(b.value), m(amountOf(b)), n(extraOf(b, 'mango')), m(extraOf(b, 'mangoValue'))]),
    });
  }
  if (d.journey.steps.length) {
    parts.push({
      title: 'Customer journey',
      note: `${n(d.journey.cohort)} customers in the journey.`,
      head: ['Step', 'Customers'],
      body: d.journey.steps.map((s) => [JOURNEY_LABEL[s.step], n(s.value)]),
    });
  }
  return parts;
}

interface Meta { title: string; range: string; sees: string; filters: string; asOf: string }

/** The whole dashboard as a PDF report, a section a table. */
export function exportOverviewPdf(d: OverviewAnswer, meta: Meta, filename = 'management-dashboard'): PdfOutcome {
  const parts = overviewParts(d);
  if (hasThai(parts.flatMap((p) => p.body), meta.title, meta.filters, ...d.notes, ...parts.map((p) => p.note ?? ''))) return 'thai';
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageH = doc.internal.pageSize.getHeight();
  doc.setFillColor(...HEAD);
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 3, 'F');
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(meta.title, 10, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(75, 85, 99);
  doc.text(`${meta.range} · ${meta.sees} · as of ${meta.asOf}`, 10, 19);
  let y = 24;
  if (meta.filters) {
    const lines = doc.splitTextToSize(`Filters: ${meta.filters}`, 277);
    doc.text(lines, 10, y);
    y += lines.length * 4.2;
  }
  if (d.notes.length) {
    const lines = doc.splitTextToSize(`Data notes: ${d.notes.join(' ')}`, 277);
    doc.text(lines, 10, y);
    y += lines.length * 4.2;
  }
  doc.setTextColor(0, 0, 0);
  for (const part of parts) {
    if (y > pageH - 30) { doc.addPage(); y = 14; }
    doc.setFontSize(11.5);
    doc.setFont('helvetica', 'bold');
    doc.text(part.title, 10, y + 4);
    doc.setFont('helvetica', 'normal');
    y += 6;
    if (part.note) {
      doc.setFontSize(8);
      doc.setTextColor(107, 114, 128);
      const lines = doc.splitTextToSize(part.note, 277);
      doc.text(lines, 10, y + 3);
      doc.setTextColor(0, 0, 0);
      y += lines.length * 3.6 + 1;
    }
    autoTable(doc, {
      startY: y + 1,
      head: [part.head],
      body: part.body,
      margin: { left: 10, right: 10 },
      styles: { fontSize: 7, cellPadding: 1.3, overflow: 'linebreak', valign: 'middle', lineColor: [225, 228, 232], lineWidth: 0.1 },
      headStyles: { fillColor: HEAD, textColor: 255, fontStyle: 'bold', fontSize: 7 },
      alternateRowStyles: { fillColor: [247, 249, 251] },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 7;
  }
  pageNumbers(doc);
  doc.save(`${filename}-${ddmmyy()}.pdf`);
  return 'saved';
}

/** The records behind one figure as a PDF. */
export function exportRecordsPdf(a: RecordsAnswer, subtitle: string, filename = 'management-records'): PdfOutcome {
  const { head, body } = recordsTable(a);
  if (hasThai(body, a.title, a.counts, subtitle, ...head)) return 'thai';
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  doc.setFontSize(14);
  doc.text(a.title, 10, 12);
  doc.setFontSize(9);
  doc.setTextColor(107, 114, 128);
  const lines = doc.splitTextToSize(`${subtitle} · ${n(a.total)} record${a.total === 1 ? '' : 's'}${a.rows.length < a.total ? `, the first ${n(a.rows.length)} printed` : ''} · ${new Date().toLocaleDateString('en-GB')}. ${a.counts}`, 277);
  doc.text(lines, 10, 17.5);
  doc.setTextColor(0, 0, 0);
  const totals = body.length > a.rows.length;
  autoTable(doc, {
    startY: 17.5 + lines.length * 4 + 1,
    head: [head],
    body,
    margin: { left: 10, right: 10 },
    styles: { fontSize: 7, cellPadding: 1.3, overflow: 'linebreak', valign: 'middle', lineColor: [225, 228, 232], lineWidth: 0.1 },
    headStyles: { fillColor: HEAD, textColor: 255, fontStyle: 'bold', fontSize: 7 },
    alternateRowStyles: { fillColor: [247, 249, 251] },
    didParseCell: (cell) => {
      if (totals && cell.section === 'body' && cell.row.index === body.length - 1) { cell.cell.styles.fontStyle = 'bold'; cell.cell.styles.fillColor = [232, 240, 254]; }
    },
  });
  pageNumbers(doc);
  doc.save(`${filename}-${ddmmyy()}.pdf`);
  return 'saved';
}

/** Said when a PDF button opened the printout because the report has Thai text. */
export const THAI_PDF_NOTE = 'This report has Thai text, which a downloaded PDF cannot draw, so the printable report opened: choose Save as PDF there.';

/** The records behind one figure, printed (and saved as PDF from the print dialog: Thai names print here). */
export function printRecords(a: RecordsAnswer, subtitle: string) {
  const { head, body } = recordsTable(a);
  return openDataReport(`${a.title} - ${subtitle}`, head, body);
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The whole dashboard printed: every section a table, in the app's Thai/English font. */
export function printOverview(d: OverviewAnswer, meta: Meta): { ok: boolean; reason?: string } {
  const cell = 'padding:4px 7px;border:1px solid #cbd5e1;font-size:11px;vertical-align:top;';
  const parts = overviewParts(d).map((p) => `
    <h2 style="font-size:15px;margin:18px 0 4px;color:#1e3a5f">${esc(p.title)}</h2>
    ${p.note ? `<div style="font-size:11px;color:#64748b;margin-bottom:6px">${esc(p.note)}</div>` : ''}
    <table style="width:100%;border-collapse:collapse;page-break-inside:auto">
      <thead><tr>${p.head.map((x) => `<th style="${cell}background:#1e3a5f;color:#fff;text-align:left;white-space:nowrap">${esc(x)}</th>`).join('')}</tr></thead>
      <tbody>${p.body.map((r, i) => `<tr style="background:${i % 2 ? '#f8fafc' : '#fff'}">${r.map((x) => `<td style="${cell}">${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>${esc(meta.title)}</title>
    <style>* { font-family: 'Sarabun', Arial, sans-serif; box-sizing: border-box; } body { margin: 0; padding: 16px 20px; color: #0f172a; }
    @media print { @page { size: A4 landscape; margin: 8mm; } body { padding: 0; } .no-print { display: none; } h2 { page-break-after: avoid; } }</style>
  </head><body>
    <div style="border-bottom:3px solid #1d4ed8;padding-bottom:8px;margin-bottom:6px">
      <div style="font-size:20px;font-weight:800;color:#1d4ed8">${esc(meta.title)}</div>
      <div style="font-size:13px;color:#475569;margin-top:2px">${esc(meta.range)} · ${esc(meta.sees)} · as of ${esc(meta.asOf)}</div>
      ${meta.filters ? `<div style="font-size:12px;color:#475569;margin-top:2px">Filters: ${esc(meta.filters)}</div>` : ''}
      ${d.notes.length ? `<div style="font-size:12px;color:#475569;margin-top:2px">Data notes: ${esc(d.notes.join(' '))}</div>` : ''}
    </div>
    ${parts}
    <div class="no-print" style="margin-top:20px;text-align:center">
      <button onclick="window.print()" style="padding:10px 32px;background:#1d4ed8;color:#fff;border:none;border-radius:6px;font-size:14px;cursor:pointer">Print / Save as PDF</button>
    </div>
    <script>window.addEventListener('load',function(){setTimeout(function(){try{window.focus();window.print();}catch(e){}},500);});</script>
  </body></html>`;
  const w = window.open('', '_blank', 'width=1150,height=800');
  if (!w) return { ok: false, reason: 'popup' };
  w.document.open();
  w.document.write(html);
  w.document.close();
  return { ok: true };
}

function pageNumbers(doc: jsPDF) {
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(`Agency Care · Management Dashboard · page ${i} of ${pages}`, 10, doc.internal.pageSize.getHeight() - 5);
  }
  doc.setTextColor(0, 0, 0);
}
