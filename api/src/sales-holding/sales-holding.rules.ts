/**
 * Sales & Holding (owner, 2027-01-02): the two reports management reads from Mango, as pages.
 *
 *   A. "Agency and sales report" - every room sold in the period, by project: the agency, the buyer
 *      and what kind of buyer, the room, the book and contract days, the contract price, the seller,
 *      and "Make new contract" when the room was sold again to the same buyer. Under it, per
 *      project, how many were new sales and how many were contracts made again.
 *   B. "Holding unit for all project" - every room on hold now, by project: building, unit, quota,
 *      Thai and foreign square metres, from and until, the customer, agency, seller, closer, what
 *      was paid and whether it is refundable. Under it, the holds of the period month by month and
 *      closer by closer: still active, booked, or cancelled.
 *
 * The owner's choices (2027-01-02): the sales are Mango's own (by book date, cancellations left
 * out, at the net price, as every other "sold" here), with the agency taken first from Mango's
 * report; the holds are the deal board's (Holding / Reservation, as the board and CRM 360 count
 * them); the refund kind is a choice kept on the deal; the page can show sales, holds or both.
 *
 * No I/O here: sales-holding.service.ts reads, this decides.
 */
import { BadRequestException } from '@nestjs/common';
import { bangkokToday, dayRangeFilter } from '../common/day-range';
import { sumMoney } from '../common/money';

// ── what the page shows ──────────────────────────────────────────────────────────────────────

export type SalesHoldingView = 'both' | 'sales' | 'holding';
export const SALES_HOLDING_VIEWS: readonly SalesHoldingView[] = ['both', 'sales', 'holding'];

/** Sales and holds together unless the page asks for one of them. */
export function viewOf(raw: unknown): SalesHoldingView {
  if (raw === undefined || raw === null || raw === '') return 'both';
  if (typeof raw === 'string' && (SALES_HOLDING_VIEWS as readonly string[]).includes(raw)) return raw as SalesHoldingView;
  throw new BadRequestException('Show sales, holding or both');
}

/**
 * The period asked for, or this month to today (Bangkok) when none is - the PDF the owner sent is
 * a month. A day that is not a day, or a range that runs backwards, is a 400, never an empty page.
 */
export function salesHoldingRange(from?: string | null, to?: string | null, today: string = bangkokToday()): {
  from: string; to: string; gte: Date; lt: Date;
} {
  const end = to || (from && from > today ? from : today);
  const start = from || `${end.slice(0, 7)}-01`;
  const days = dayRangeFilter(start, end, 'The report period');
  // a whole year or two is a report; ten years is a mistake that reads every row there is
  if (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`) > 3 * 366 * 86_400_000) {
    throw new BadRequestException('Choose a period of at most three years');
  }
  return { from: start, to: end, gte: days!.gte!, lt: days!.lt! };
}

// ── A. sales ─────────────────────────────────────────────────────────────────────────────────

/** Printed under the sales, so nobody has to guess which "sold" it is. */
export const SALES_BASIS =
  'Source: Mango. Sold = rooms booked in Mango in the period, by book date (a Bangkok day), cancellations left out, at the net contract price - '
  + 'the same figure as the Management Dashboard, the Manager Report and CRM 360. The agency and the kind of buyer come first from Mango\'s own '
  + '"Agency and sales report" (the copy in Agencies > Sales), then from our deal on the room, then from our customer with the same name. '
  + '"Make new contract" = the same buyer cancelled this room in Mango and it was sold to them again.';

export const REMADE_REMARK = 'Make new contract';
export const NO_AGENCY_FOUND = 'No agency found';

export type SaleAgencyFrom = 'mango_report' | 'deal' | 'customer';
export const SALE_AGENCY_FROM_LABEL: Record<SaleAgencyFrom, string> = {
  mango_report: "Mango's report",
  deal: 'Our deal',
  customer: 'Our customer (same name)',
};

/** Mango's words for the kind of buyer, in the report's own three, with English beside them. */
export function customerKindLabel(raw: string | null | undefined): string | null {
  const t = String(raw ?? '').trim();
  if (!t) return null;
  if (/ต่างชาติ|foreign/i.test(t)) return 'Foreign customer';
  if (/บริษัท|company|juristic/i.test(t)) return 'Thai company';
  if (/ไทย|thai/i.test(t)) return 'Thai customer';
  return t;
}

export interface SaleRow {
  id: string;
  project: string;
  /** Mango's building letter ("A", "B"): the report's Area column. */
  area: string | null;
  room: string;
  customer: string | null;
  customerKind: string | null;
  agency: string;
  agencyId: string | null;
  agencyFrom: SaleAgencyFrom | null;
  bookDate: string | null;
  contractDate: string | null;
  price: number;
  seller: string;
  /** "Make new contract", or null for a new sale. */
  remark: string | null;
  /** Mango's contract or book number. */
  number: string | null;
  /** Our deal on the room, which the row opens; null when there is none here. */
  dealId: string | null;
}

export interface SalesProject { project: string; rows: SaleRow[]; units: number; value: number }
export interface SalesSummaryLine { project: string; newSold: number; newSoldValue: number; remade: number; remadeValue: number }

/** The rooms grouped by project - the larger project first, as the report prints them - with each group's total. */
export function salesByProject(rows: readonly SaleRow[]): SalesProject[] {
  const groups = new Map<string, SaleRow[]>();
  for (const r of rows) groups.set(r.project, [...(groups.get(r.project) ?? []), r]);
  return [...groups.entries()]
    .map(([project, list]) => ({
      project,
      rows: [...list].sort((a, b) => String(a.bookDate ?? '').localeCompare(String(b.bookDate ?? '')) || a.room.localeCompare(b.room, 'en', { numeric: true })),
      units: list.length,
      value: sumMoney(list.map((r) => r.price)),
    }))
    .sort((a, b) => b.units - a.units || b.value - a.value || a.project.localeCompare(b.project));
}

/** The summary under the sales: per project, new sales and contracts made again, and the total line. */
export function salesSummary(projects: readonly SalesProject[]): { lines: SalesSummaryLine[]; total: SalesSummaryLine } {
  const lines = projects.map((p) => {
    const fresh = p.rows.filter((r) => !r.remark);
    const again = p.rows.filter((r) => r.remark);
    return {
      project: p.project,
      newSold: fresh.length, newSoldValue: sumMoney(fresh.map((r) => r.price)),
      remade: again.length, remadeValue: sumMoney(again.map((r) => r.price)),
    };
  });
  return {
    lines,
    total: {
      project: 'Total',
      newSold: lines.reduce((n, l) => n + l.newSold, 0), newSoldValue: sumMoney(lines.map((l) => l.newSoldValue)),
      remade: lines.reduce((n, l) => n + l.remade, 0), remadeValue: sumMoney(lines.map((l) => l.remadeValue)),
    },
  };
}

// ── B. holds ─────────────────────────────────────────────────────────────────────────────────

export const HOLDING_BASIS =
  'Source: the deal board. On hold = deals in Holding / Reservation now, as the board and CRM 360 count them. From = the day the deal went on hold '
  + '(its stage history), Until = the hold\'s finish date, Paid = the booking fee on the deal, Quota and size from the deal and its rooms. '
  + 'The summaries count every hold that began in the period: Booked = the deal moved on to a closed (won) stage, Cancelled = it left the hold any '
  + 'other way, Active = still on hold.';

/** Whether a hold's money comes back (owner, 2027-01-02): one choice on the deal, picked when it goes on hold. */
export const HOLD_REFUND_LABEL = {
  refundable: 'Refundable',
  non_refundable: 'Non refundable',
  block_unit: 'Block unit for booking',
} as const;
export type HoldRefund = keyof typeof HOLD_REFUND_LABEL;
export const HOLD_REFUNDS = Object.keys(HOLD_REFUND_LABEL) as HoldRefund[];

/** The refund choice from a form: a known kind, or null to clear it. Anything else is a 400. */
export function parseHoldRefund(raw: unknown): HoldRefund | null {
  if (raw === null || raw === '') return null;
  if (typeof raw === 'string' && (HOLD_REFUNDS as string[]).includes(raw)) return raw as HoldRefund;
  throw new BadRequestException('Choose Refundable, Non refundable or Block unit for booking');
}

export type QuotaSide = 'th' | 'fq';

/** Which square-metre column a hold's quota fills: Thai or foreign. Leasehold and the rest fill neither. */
export function quotaSideOf(quota: string | null | undefined): QuotaSide | null {
  const q = String(quota ?? '');
  if (/foreign/i.test(q)) return 'fq';
  if (/thai/i.test(q)) return 'th';
  return null;
}

/** The short word the report prints for a quota: "Thai", "Foreign", or the deal's own words. */
export function quotaLabel(quota: string | null | undefined): string | null {
  const side = quotaSideOf(quota);
  if (side === 'fq') return 'Foreign';
  if (side === 'th') return /company/i.test(String(quota)) ? 'Thai company' : 'Thai';
  return quota?.trim() || null;
}

/** A room's size from the unit list ("35.5", "35.5 sqm", "35,5 ตร.ม."), or null when it has none. */
export function sqmOf(size: string | null | undefined): number | null {
  const m = String(size ?? '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.').match(/\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface HoldRow {
  dealId: string;
  bookingNo: string | null;
  project: string;
  building: string | null;
  unit: string;
  quota: string | null;
  quotaSide: QuotaSide | null;
  sqm: number | null;
  from: string | null;
  until: string | null;
  expired: boolean;
  customer: string;
  agency: string;
  seller: string;
  closer: string;
  paid: number;
  refund: HoldRefund | null;
  /** The refund kind in words, then why it is still on hold. */
  remark: string | null;
  side: 'holding' | 'reservation' | 'unsorted';
}

export interface HoldProject { project: string; rows: HoldRow[]; thSqm: number; fqSqm: number; otherSqm: number; paid: number }

/** The holds grouped by project, each group's square metres by quota and what was paid. */
export function holdsByProject(rows: readonly HoldRow[]): HoldProject[] {
  const groups = new Map<string, HoldRow[]>();
  for (const r of rows) groups.set(r.project, [...(groups.get(r.project) ?? []), r]);
  const sqm = (list: HoldRow[], side: QuotaSide | null) => round2(list.filter((r) => r.quotaSide === side).reduce((n, r) => n + (r.sqm ?? 0), 0));
  return [...groups.entries()]
    .map(([project, list]) => ({
      project,
      rows: [...list].sort((a, b) => String(a.from ?? '').localeCompare(String(b.from ?? '')) || a.unit.localeCompare(b.unit, 'en', { numeric: true })),
      thSqm: sqm(list, 'th'), fqSqm: sqm(list, 'fq'), otherSqm: sqm(list, null),
      paid: sumMoney(list.map((r) => r.paid)),
    }))
    .sort((a, b) => b.rows.length - a.rows.length || a.project.localeCompare(b.project));
}

// ── the holds of a period, and how each ended ────────────────────────────────────────────────

export type HoldOutcome = 'active' | 'booked' | 'cancelled';
export const HOLD_OUTCOME_LABEL: Record<HoldOutcome, string> = { active: 'Active', booked: 'Booked', cancelled: 'Cancelled' };

/** One stay of a deal on hold: when it began, when it left and how. */
export interface HoldStay { enteredAt: Date; leftAt: Date | null; outcome: HoldOutcome; to: string | null }

/**
 * Every stay of one deal on hold, from its stage history (oldest first). A move from Holding to
 * Reservation is inside the hold, not a new one. A deal that began on hold (created there) starts its
 * first stay when it was created. A stay the history leaves open is settled by where the deal is now:
 * still on hold is Active; anywhere else, it left without the history saying so, and the stage it is
 * in now says how.
 */
export function holdStays(
  deal: { status: string; createdAt: Date },
  history: readonly { oldStage: string | null; newStage: string; changedAt: Date }[],
  hold: ReadonlySet<string>,
  won: ReadonlySet<string>,
): HoldStay[] {
  const rows = [...history].sort((a, b) => a.changedAt.getTime() - b.changedAt.getTime());
  const stays: HoldStay[] = [];
  const startedOnHold = rows.length ? !!rows[0].oldStage && hold.has(rows[0].oldStage) : hold.has(deal.status);
  let open: Date | null = startedOnHold ? deal.createdAt : null;
  for (const r of rows) {
    const onHold = hold.has(r.newStage);
    if (onHold && !open) open = r.changedAt;
    else if (!onHold && open) {
      stays.push({ enteredAt: open, leftAt: r.changedAt, outcome: won.has(r.newStage) ? 'booked' : 'cancelled', to: r.newStage });
      open = null;
    }
  }
  if (open) {
    if (hold.has(deal.status)) stays.push({ enteredAt: open, leftAt: null, outcome: 'active', to: null });
    else stays.push({ enteredAt: open, leftAt: null, outcome: won.has(deal.status) ? 'booked' : 'cancelled', to: deal.status });
  }
  return stays;
}

export interface OutcomeCounts { active: number; booked: number; cancelled: number; total: number }
const zero = (): OutcomeCounts => ({ active: 0, booked: 0, cancelled: 0, total: 0 });
const add = (c: OutcomeCounts, o: HoldOutcome) => { c[o]++; c.total++; };

/** A hold of the period, as the summaries count it and their lists show it. */
export interface PeriodHold {
  dealId: string;
  bookingNo: string | null;
  project: string;
  unit: string;
  customer: string;
  closerKey: string;
  closer: string;
  /** The Bangkok day it went on hold. */
  day: string;
  month: string;
  leftDay: string | null;
  outcome: HoldOutcome;
  /** The stage it left to, in words, when it left. */
  stage: string | null;
}

/** Every month of the period with its holds by outcome, a month with none shown as zeros. */
export function holdMonths(holds: readonly PeriodHold[], months: readonly string[]): Array<OutcomeCounts & { month: string }> {
  const by = new Map(months.map((m) => [m, zero()]));
  for (const h of holds) { const c = by.get(h.month); if (c) add(c, h.outcome); }
  return months.map((m) => ({ month: m, ...by.get(m)! }));
}

export const RESIGNED_KEY = 'resigned';
export const NO_CLOSER_KEY = 'no_closer';
export const NO_CLOSER = 'No closer on the deal';

/**
 * The holds by closer. Closers who have left are one line, "Resigned", naming them, as the owner's
 * report does; the rest most holds first.
 */
export function holdClosers(holds: readonly PeriodHold[]): Array<OutcomeCounts & { key: string; label: string; names: string[] }> {
  const by = new Map<string, OutcomeCounts & { key: string; label: string; names: string[] }>();
  for (const h of holds) {
    const key = h.closerKey;
    const line = by.get(key) ?? { key, label: key === RESIGNED_KEY ? 'Resigned' : h.closer, names: [], ...zero() };
    if (key === RESIGNED_KEY && !line.names.includes(h.closer)) line.names.push(h.closer);
    add(line, h.outcome);
    by.set(key, line);
  }
  const rank = (k: string) => (k === RESIGNED_KEY ? 2 : k === NO_CLOSER_KEY ? 1 : 0);
  return [...by.values()].sort((a, b) => rank(a.key) - rank(b.key) || b.total - a.total || a.label.localeCompare(b.label));
}

export function outcomeTotals(holds: readonly PeriodHold[]): OutcomeCounts {
  const c = zero();
  for (const h of holds) add(c, h.outcome);
  return c;
}
