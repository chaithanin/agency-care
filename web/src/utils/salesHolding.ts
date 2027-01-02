/**
 * Sales & Holding (owner, 2027-01-02): the shapes GET /sales-holding answers with, and the small
 * rules the page draws them by. The figures themselves are decided on the server
 * (api/src/sales-holding/sales-holding.rules.ts); nothing here counts anything new.
 */
import { can, type RoleHolder } from '../auth/roleAccess';

export type SalesHoldingView = 'both' | 'sales' | 'holding';
export const VIEW_LABEL: Record<SalesHoldingView, string> = {
  both: 'Sales + Holding',
  sales: 'Sales only',
  holding: 'Holding only',
};

export type HoldOutcome = 'active' | 'booked' | 'cancelled';
export const OUTCOME_LABEL: Record<HoldOutcome, string> = { active: 'Active', booked: 'Booked', cancelled: 'Cancelled' };
export const OUTCOME_COLOR: Record<HoldOutcome, string> = { active: '#0369A1', booked: '#2E7D32', cancelled: '#B0593E' };
export const OUTCOMES: HoldOutcome[] = ['active', 'booked', 'cancelled'];

export interface SaleRow {
  id: string; project: string; area: string | null; room: string; customer: string | null; customerKind: string | null;
  agency: string; agencyId: string | null; agencyFrom: 'mango_report' | 'deal' | 'customer' | null;
  bookDate: string | null; contractDate: string | null; price: number; seller: string; remark: string | null;
  number: string | null; dealId: string | null;
}
export interface SalesProject { project: string; rows: SaleRow[]; units: number; value: number }
export interface SalesSummaryLine { project: string; newSold: number; newSoldValue: number; remade: number; remadeValue: number }
export interface SalesPart {
  basis: string;
  mango: { connected: boolean; rows: number; syncedAt: string | null };
  reportCopies: Array<{ project: string; fileName: string; rows: number; by: string | null; at: string }>;
  projects: SalesProject[];
  summary: { lines: SalesSummaryLine[]; total: SalesSummaryLine };
  total: { units: number; value: number };
}

/** The three refund kinds, as api/src/sales-holding/sales-holding.rules.ts HOLD_REFUND_LABEL names them. */
export const HOLD_REFUND_LABEL = {
  refundable: 'Refundable',
  non_refundable: 'Non refundable',
  block_unit: 'Block unit for booking',
} as const;
export type HoldRefund = keyof typeof HOLD_REFUND_LABEL;
export interface HoldRow {
  dealId: string; bookingNo: string | null; project: string; building: string | null; unit: string; quota: string | null;
  quotaSide: 'th' | 'fq' | null; sqm: number | null; from: string | null; until: string | null; expired: boolean;
  customer: string; agency: string; seller: string; closer: string; paid: number; refund: HoldRefund | null;
  remark: string | null; side: 'holding' | 'reservation' | 'unsorted';
}
export interface HoldProject { project: string; rows: HoldRow[]; thSqm: number; fqSqm: number; otherSqm: number; paid: number }
export interface OutcomeCounts { active: number; booked: number; cancelled: number; total: number }
export interface PeriodHold {
  dealId: string; bookingNo: string | null; project: string; unit: string; customer: string; closerKey: string; closer: string;
  day: string; month: string; leftDay: string | null; outcome: HoldOutcome; stage: string | null;
}
export interface HoldingPart {
  basis: string; asOf: string;
  projects: HoldProject[];
  total: { units: number; thSqm: number; fqSqm: number; otherSqm: number; paid: number };
  months: Array<OutcomeCounts & { month: string }>;
  closers: Array<OutcomeCounts & { key: string; label: string; names: string[] }>;
  totals: OutcomeCounts;
  holds: PeriodHold[];
}

export interface SalesHoldingData {
  from: string; to: string; today: string; view: SalesHoldingView;
  sales: SalesPart | null; holding: HoldingPart | null;
  incomplete: boolean; missing: string[];
}

export const RESIGNED_KEY = 'resigned';
export const NO_CLOSER_KEY = 'no_closer';

/** Where a sale's agency came from, in the words the row prints under it. */
export const AGENCY_FROM_LABEL: Record<NonNullable<SaleRow['agencyFrom']>, string> = {
  mango_report: "Mango's report",
  deal: 'Our deal',
  customer: 'Our customer (same name)',
};

/**
 * Who sees the tab: as the server lets in (sales-holding.service.ts `assertMayRead`) - management and
 * closers by role, the Agency Support Manager and the Businessman by position.
 */
export function seesSalesHolding(user: (RoleHolder & { employee?: { position?: string } | null }) | null | undefined): boolean {
  if (can(user, ['super_admin', 'admin', 'manager', 'closer'])) return true;
  return ['agency_support_manager', 'businessman'].includes(user?.employee?.position ?? '');
}

/** "Dec 2026" for a yyyy-mm month. */
export const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Square metres as the report prints them: up to two decimals, a blank for none. */
export const sqmText = (n: number | null | undefined) => (n == null || !n ? '' : n.toLocaleString('en-US', { maximumFractionDigits: 2 }));

/** A pie's slices: the outcomes with holds, each its colour. */
export function outcomePie(c: OutcomeCounts): Array<{ key: HoldOutcome; name: string; value: number; fill: string }> {
  return OUTCOMES.filter((k) => c[k] > 0).map((k) => ({ key: k, name: OUTCOME_LABEL[k], value: c[k], fill: OUTCOME_COLOR[k] }));
}

/** The share of a total, rounded, as the owner's pies print it ("53%"). */
export const shareOf = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');

/** What a click on a summary figure opens: the holds it counts. */
export interface HoldPick { title: string; month?: string; closer?: string; outcome?: HoldOutcome }
export function holdsPicked(holds: readonly PeriodHold[], pick: HoldPick): PeriodHold[] {
  return holds.filter((h) => (!pick.month || h.month === pick.month) && (!pick.closer || h.closerKey === pick.closer) && (!pick.outcome || h.outcome === pick.outcome));
}

/** The sales as CSV rows, in the report's own columns. */
export function salesCsv(part: SalesPart): { headers: string[]; rows: (string | number)[][] } {
  const headers = ['Project', 'No.', 'Sale (Agent)', 'Agency from', 'Customer Name', 'Customer kind', 'Area', 'Unit / Room', 'Book Date', 'Contract Date', 'Price by contract', 'Sale', 'Remark'];
  const rows = part.projects.flatMap((p) => p.rows.map((r, i) => [
    p.project, i + 1, r.agency, r.agencyFrom ? AGENCY_FROM_LABEL[r.agencyFrom] : '', r.customer ?? '', r.customerKind ?? '', r.area ?? '', r.room,
    r.bookDate ?? '', r.contractDate ?? '', r.price, r.seller, r.remark ?? '',
  ]));
  return { headers, rows };
}

/** The holds on hold now as CSV rows, in the report's own columns. */
export function holdsCsv(part: HoldingPart): { headers: string[]; rows: (string | number)[][] } {
  const headers = ['Project', 'No.', 'Building', 'Unit', 'Quota', 'TH SQM', 'FQ SQM', 'From', 'Until', 'Name of customer', 'Agency', 'Seller', 'Closer', 'Paid amount', 'Remark'];
  const rows = part.projects.flatMap((p) => p.rows.map((r, i) => [
    p.project, i + 1, r.building ?? '', r.unit, r.quota ?? '', r.quotaSide === 'th' ? r.sqm ?? '' : '', r.quotaSide === 'fq' ? r.sqm ?? '' : '',
    r.from ?? '', r.until ?? '', r.customer, r.agency, r.seller, r.closer, r.paid, r.remark ?? '',
  ]));
  return { headers, rows };
}
