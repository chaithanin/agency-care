/**
 * The management workbook: one file with the headline figures and what each counts, the projects,
 * the agency and salesperson scorecards, the sales by month and what is on hold, each sheet with a
 * totals row. Cells are written as values, never formulas (a name typed "=HYPERLINK(...)" stays
 * text), as events/reports.service.ts `toXlsx` does.
 */
import ExcelJS from 'exceljs';
import { round2 } from '../common/money';
import { FILTER_KEYS, TASK_STATE_LABEL, TASK_STATES, type OverviewAnswer } from './intelligence.contract';
import { FIGURE_INFO, recordsOf } from './intelligence.records';
import { COLUMNS, holdRow, totalsOf, type Col } from './intelligence.rows';
import type { Dataset } from './intelligence.figures';

type Cell = string | number | null | undefined;

const cellOf = (v: unknown): Cell => (v == null ? '' : typeof v === 'number' ? v : Array.isArray(v) ? v.join(', ') : String(v));

/** A sheet of columns and rows, a totals row under it, and the percent columns shown as percents. */
function sheet(wb: ExcelJS.Workbook, name: string, cols: readonly Col[], rows: readonly Record<string, unknown>[], totalsLabel = 'Total') {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = cols.map((c) => ({ header: c.label, key: c.key, width: Math.min(48, Math.max(12, c.label.length + 2)) }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows) ws.addRow(Object.fromEntries(cols.map((c) => [c.key, cellOf(r[c.key])])));
  const sums = totalsOf(cols, rows.map((cells, i) => ({ id: String(i), entity: 'project', cells: cells as Record<string, string | number | null>, to: null, agencyId: null, agencyName: null, sellerId: null, leadId: null, dealId: null, taskId: null, chat: null })));
  if (rows.length && Object.keys(sums).length) {
    const total = ws.addRow(Object.fromEntries(cols.map((c, i) => [c.key, i === 0 ? `${totalsLabel} (${rows.length})` : sums[c.key] ?? ''])));
    total.font = { bold: true };
  }
  cols.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (c.kind === 'percent') col.numFmt = '0.0%';
    if (c.kind === 'money') col.numFmt = '#,##0.00';
  });
  return ws;
}

const cellsOf = (ds: Dataset, figure: Parameters<typeof recordsOf>[1]) => {
  const list = recordsOf(ds, figure, null);
  return { cols: list.columns, rows: list.rows.map((r) => r.cells) };
};

/** The whole workbook for the figures on the page. */
export async function summaryWorkbook(ds: Dataset, o: OverviewAnswer): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Agency Care';
  wb.created = new Date();
  const h = o.headline;

  // ── Summary ──
  const ws = wb.addWorksheet('Summary', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { header: 'Figure', key: 'figure', width: 34 }, { header: 'Value', key: 'value', width: 14 }, { header: 'Amount (฿)', key: 'amount', width: 18 },
    { header: 'What it counts', key: 'counts', width: 120 },
  ];
  ws.getRow(1).font = { bold: true };
  const add = (figure: string, value: Cell, amount: Cell, counts: string) => ws.addRow({ figure, value, amount: amount ?? '', counts });
  add('Period', `${o.range.from} to ${o.range.to}`, null, `Made ${o.range.today}. Sees: ${o.sees === 'company' ? 'the whole company' : o.sees === 'team' ? 'the team' : 'own work only'}.`);
  add('Agencies contacted', h.agenciesContacted.value, null, FIGURE_INFO.agencies_contacted.counts);
  add('Calls and messages', h.communications.value, null, FIGURE_INFO.communications.counts);
  add('Calls', h.calls.value, null, FIGURE_INFO.calls.counts);
  add('Messages', h.texts.value, null, FIGURE_INFO.texts.counts);
  add('Calls this week', h.callsThisWeek.value, null, 'Calls from the Monday of this week to today, every filter but the dates applied.');
  add('Calls this month', h.callsThisMonth.value, null, 'Calls from the 1st of this month to today, every filter but the dates applied.');
  add('Follow-ups open', o.communication.followUps.open.value, null, FIGURE_INFO.follow_ups.counts);
  add('Follow-ups done', o.communication.followUps.done.value, null, '');
  add('Follow-ups overdue', o.communication.followUps.overdue.value, null, '');
  add('Our visits to agencies', h.visits.value, null, FIGURE_INFO.visits.counts);
  add('Agencies at our office', h.visitedUs.value, null, FIGURE_INFO.visited_us.counts);
  add('Customers introduced by agencies', h.customers.value, null, FIGURE_INFO.customers.counts);
  add('Enquiries', h.enquiries.value, null, FIGURE_INFO.enquiries.counts);
  add('Conversion', h.conversion.rate == null ? '' : `${round2(h.conversion.rate * 100)}%`, null, `${h.conversion.bought} of ${h.conversion.customers} enquiries in the period bought.`);
  add('Reservations (now)', h.reservations.value, h.reservations.amount, FIGURE_INFO.reservations.counts);
  add('Holdings (now)', h.holdings.value, h.holdings.amount, FIGURE_INFO.holdings.counts);
  add('Holds expiring within 7 days', o.holdings.expiringSoon.value, null, 'Holdings and reservations whose hold-until date is today or in the next 7 days.');
  add('Holds past their hold date', o.holdings.expired.value, null, 'Holdings and reservations whose hold-until date is before today.');
  add('Units sold', h.sales.value, h.sales.amount, FIGURE_INFO.sales.counts);
  add('Won deals', h.sales.deals, null, 'The won deals behind the units (a deal can be several units).');
  add('Average price per unit', h.sales.avgPrice ?? '', null, 'Sales value divided by the units of the sales (rentals left out).');
  add('Rooms sold in Mango', h.mango.value, h.mango.amount, h.mango.connected ? FIGURE_INFO.mango_sales.counts : 'Mango is not connected.');
  for (const s of TASK_STATES) add(`Tasks: ${TASK_STATE_LABEL[s]}`, h.tasks[s].value, null, s === 'pending' ? FIGURE_INFO.tasks.counts : '');
  add('Customer journey: cohort', o.journey.cohort, null, FIGURE_INFO.journey.counts);
  for (const step of o.journey.steps) add(`  ${step.label}`, step.value, null, '');
  add('Agency scorecard', ds.agencies.length, null, FIGURE_INFO.agencies.counts);
  for (const c of o.agencies.classes) add(`  ${c.label}`, c.value, null, '');
  ws.addRow({});
  const filters = ws.addRow({ figure: 'Filters used' });
  filters.font = { bold: true };
  const used = FILTER_KEYS.filter((k) => k !== 'from' && k !== 'to');
  const shown: Record<string, string> = {
    agencyId: ds.filters.agencyIds.map((id) => ds.agencies.find((a) => a.id === id)?.name ?? id).join(', '),
    sellerId: ds.filters.sellerIds.map((id) => ds.people.find((p) => p.id === id)?.name ?? id).join(', '),
    teamId: ds.filters.teamIds.map((id) => o.choices.teams.find((t) => t.id === id)?.name ?? id).join(', '),
    project: ds.filters.projects.join(', '), building: ds.filters.buildings.join(', '), unit: ds.filters.units.join(', '),
    customer: ds.filters.customers.join(', '), activity: ds.filters.activities.join(', '), channel: ds.filters.channels.join(', '),
    customerStatus: ds.filters.customerStatuses.join(', '), reservationStatus: ds.filters.reservationStatuses.join(', '),
    saleStatus: ds.filters.saleStatuses.join(', '), q: ds.filters.q ?? '',
  };
  let any = false;
  for (const k of used) if (shown[k]) { add(k, shown[k], null, ''); any = true; }
  if (!any) add('None', 'Everything in sight', null, '');
  ws.addRow({});
  const notesRow = ws.addRow({ figure: 'Notes' });
  notesRow.font = { bold: true };
  for (const n of o.notes) add('', '', null, n);
  ws.getColumn(3).numFmt = '#,##0.00';
  ws.getColumn(4).alignment = { wrapText: true, vertical: 'top' };

  // ── the tables ──
  const projects = cellsOf(ds, 'projects');
  sheet(wb, 'Projects', projects.cols, projects.rows);
  const agencies = cellsOf(ds, 'agencies');
  sheet(wb, 'Agencies', agencies.cols, agencies.rows);
  const sellers = cellsOf(ds, 'sellers');
  sheet(wb, 'Salespeople', sellers.cols, sellers.rows);

  const monthCols: Col[] = [
    { key: 'month', label: 'Month', kind: 'text' }, { key: 'units', label: 'Units sold', kind: 'number' },
    { key: 'value', label: 'Sales value (฿)', kind: 'money' },
    { key: 'mango', label: 'Of them in Mango', kind: 'number' }, { key: 'mangoValue', label: 'Mango value (฿)', kind: 'money' },
    { key: 'deal', label: 'Of them on the deal board only', kind: 'number' }, { key: 'dealValue', label: 'Deal board only value (฿)', kind: 'money' },
  ];
  sheet(wb, 'Sales by month', monthCols, o.sales.byMonth.map((m) => ({
    month: m.label, units: m.value, value: m.extra?.value ?? 0, mango: m.extra?.mango ?? 0, mangoValue: m.extra?.mangoValue ?? 0,
    deal: m.extra?.deal ?? 0, dealValue: m.extra?.dealValue ?? 0,
  })));

  // both sides of the Holding / Reservation stage, soonest hold-until date first
  const holds = [...ds.holds].sort((a, b) => (a.expiry ?? '9999').localeCompare(b.expiry ?? '9999') || b.value - a.value || a.id.localeCompare(b.id));
  sheet(wb, 'Holdings', COLUMNS.hold, holds.map((x) => holdRow(x).cells));

  return Buffer.from(await wb.xlsx.writeBuffer());
}
