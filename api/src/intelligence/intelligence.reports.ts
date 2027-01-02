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
import type { DealTalks, LeadBrief } from '../common/lead-brief';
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

/** The newest of what was written on a deal itself, and how many entries; null when nothing is. */
export function dealReportOf(talks: DealTalks | undefined, max = Infinity): RowReport | null {
  const newest = talks?.discussed[0];
  if (!newest) return null;
  return { ...newest, text: Number.isFinite(max) ? shortenReport(newest.text, max) : newest.text, total: talks!.discussedTotal };
}

/**
 * The rows whose report may come from their deal's own notes (owner, 2026-12-30): a deal or Mango-room
 * row that names no customer. Only the deal ids are picked here; common/lead-brief.ts `readDealTalks`
 * then keeps the deals that have no customer at all, so a customer hidden from the reader stays hidden.
 */
export function dealReportIds(rows: readonly IntelRow[]): string[] {
  return [...new Set(rows.filter((r) => !r.leadId && r.dealId && (r.entity === 'deal' || r.entity === 'mango')).map((r) => r.dealId as string))];
}

/**
 * The rows with their customer's newest report. A row naming no customer (a deal with nobody on it, a
 * Mango room we could not match) has none, unless its deal has no customer at all and something is
 * written on the deal itself (`dealTalks`, read by `readDealTalks` for `dealReportIds`). `max` shortens
 * the words on the page; the file keeps them whole.
 */
export function withReports(
  rows: readonly IntelRow[], briefs: ReadonlyMap<string, LeadBrief>, max = Infinity, dealTalks: ReadonlyMap<string, DealTalks> = new Map(),
): IntelRow[] {
  const fromDeal = new Set(dealReportIds(rows));
  return rows.map((r) => {
    const report = r.leadId
      ? rowReportOf(briefs.get(r.leadId), max)
      : r.dealId && fromDeal.has(r.dealId) ? dealReportOf(dealTalks.get(r.dealId), max) : null;
    return { ...r, report, cells: { ...r.cells, [REPORT_COLUMN]: report ? reportLine(report) : null } };
  });
}

export const REPORTS_UNREAD = 'The latest reports could not be read just now. The rows are complete; press Refresh to try the reports again.';
