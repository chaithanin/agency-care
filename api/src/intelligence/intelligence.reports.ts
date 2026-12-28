/**
 * The "Latest report" column of the Management Dashboard's lists (owner, 2026-12-27: "show the report
 * data keyed by sales person, here and in every place in this page, we need to see the data of the
 * customer in the report"; chosen: the newest report on every row, every report when it is pressed,
 * and every kind of report).
 *
 * A report is what a salesperson keyed in about the customer, wherever it was keyed in - a note or a
 * contact on the customer, a conversation log, an office visit, a phone call's summary, a meeting
 * report, a follow-up or a hold note on one of the customer's deals, the note made at registration.
 * They are read by common/lead-brief.ts, the reader the Manager Report and Online Sale already show as
 * "what was discussed", so the three pages cannot tell a manager different stories. It also keeps a
 * customer outside the reader's sight to itself (a restricted brief carries no report).
 *
 * Pure: the service reads the briefs, this puts them on the rows.
 */
import type { LeadBrief } from '../common/lead-brief';
import { shortenReport } from '../deals/seller-report';
import type { CustomerTalk, IntelRow, RowReport } from './intelligence.contract';

/** The column's key, on every list whose rows name a customer (intelligence.rows.ts COLUMNS). */
export const REPORT_COLUMN = 'lastReport';

/** Characters of a report on the page; pressing it shows them all, and the file keeps them whole. */
export const REPORT_TEXT_MAX = 400;

export const hasReportColumn = (cols: ReadonlyArray<{ key: string }>) => cols.some((c) => c.key === REPORT_COLUMN);

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' });

/** The report in one line, for the file and for searching: "27 Dec 2026 · Aleksei · Phone call: wants a 2-bed". */
export function reportLine(r: CustomerTalk): string {
  const when = Number.isNaN(Date.parse(r.at)) ? '' : day.format(new Date(r.at));
  return `${[when, r.by, r.how].filter(Boolean).join(' · ')}: ${r.text.replace(/\s*\n\s*/g, ' / ')}`;
}

/** The newest report of one customer and how many there are; null when nothing is written, or the reader may not read them. */
export function rowReportOf(brief: LeadBrief | undefined, max = Infinity): RowReport | null {
  const newest = brief && !brief.restricted ? brief.discussed[0] : undefined;
  if (!newest) return null;
  return { ...newest, text: Number.isFinite(max) ? shortenReport(newest.text, max) : newest.text, total: brief!.discussedTotal };
}

/**
 * The rows with their customer's newest report. A row naming no customer (a deal with nobody on it, a
 * Mango room we could not match) has none. `max` shortens the words on the page; the file keeps them whole.
 */
export function withReports(rows: readonly IntelRow[], briefs: ReadonlyMap<string, LeadBrief>, max = Infinity): IntelRow[] {
  return rows.map((r) => {
    const report = r.leadId ? rowReportOf(briefs.get(r.leadId), max) : null;
    return { ...r, report, cells: { ...r.cells, [REPORT_COLUMN]: report ? reportLine(report) : null } };
  });
}

export const REPORTS_UNREAD = 'The latest reports could not be read just now. The rows are complete; press Refresh to try the reports again.';
