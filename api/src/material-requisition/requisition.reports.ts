/**
 * Pure helpers of the requisition reports (phase P8): what a spreadsheet cell may hold and which dates a report may cover.
 * No database and no workbook here, so the rules can be tested without either.
 */

/** A report covers at most this many days: a year's requests fit, "everything ever" does not. */
export const MAX_REPORT_DAYS = 366;
export const MAX_REPORT_ROWS = 20_000;

export type ReportKind = 'requests' | 'lines' | 'payments' | 'handovers';
export const REPORT_KINDS: readonly ReportKind[] = ['requests', 'lines', 'payments', 'handovers'];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Both dates are calendar days (YYYY-MM-DD); `to` is included. Without them: the last 30 days. */
export function checkRange(from: unknown, to: unknown, now = new Date()): { ok: true; from: string; to: string } | { ok: false; error: string } {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const valid = (v: string) => DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && day(new Date(`${v}T00:00:00Z`)) === v;
  const end = typeof to === 'string' && to ? to : day(now);
  const start = typeof from === 'string' && from ? from : day(new Date(Date.parse(`${end}T00:00:00Z`) - 29 * 86_400_000));
  if (!valid(start) || !valid(end)) return { ok: false, error: 'Dates must be real days written YYYY-MM-DD' };
  if (start > end) return { ok: false, error: 'The start date is after the end date' };
  const days = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000 + 1;
  if (days > MAX_REPORT_DAYS) return { ok: false, error: `A report covers at most ${MAX_REPORT_DAYS} days` };
  return { ok: true, from: start, to: end };
}

export const isReportKind = (v: unknown): v is ReportKind => typeof v === 'string' && (REPORT_KINDS as readonly string[]).includes(v);

/**
 * Text that somebody typed (an agency's name, a purpose, a payment reference) must never be read by a spreadsheet as a
 * formula. A cell whose text starts with = + - @ (or a tab or carriage return, which some programs skip before looking)
 * is put in front of a single quote, the same way Excel itself marks "this is text". Numbers are written as numbers,
 * not through here. Control characters are dropped, and the length is capped (a cell holds 32,767 characters).
 */
export function safeCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  // eslint-disable-next-line no-control-regex
  const s = String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, 5000);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

/** A decimal string from the database as a number a spreadsheet can add up; empty when there is none. */
export function moneyCell(v: unknown): number | '' {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : '';
}
