/**
 * Holding reports (spec section 11), phase 5 — pure rules.
 *
 * ── Why the definitions are the deliverable ──────────────────────────────────
 *
 * These six figures get reported upward, and a conversion rate with a quietly different numerator
 * is worse than no conversion rate: nobody can tell by looking. So every definition is written
 * here, in one place, with a test that states it in words. Where the spec names a figure without
 * defining it - "successful closings", "customer responses", "conversion rate", "refund processing
 * time" - the definition taken is written down beside it, so a disagreement is a conversation about
 * a sentence rather than an argument about a number.
 *
 * ── The three traps in figures like these ────────────────────────────────────
 *
 * 1. Dividing by zero. A seller with no holdings has NO conversion rate, not 0% - those mean
 *    different things to whoever reads the league table. Every rate here returns null rather than
 *    0, NaN or Infinity.
 * 2. Counting one thing twice. A holding with both a seller and a closer belongs to one row in the
 *    seller report and one in the closer report, never two in either.
 * 3. Counting what is not there yet. An expired holding is not "on hold", and an approved refund
 *    that has not been paid is outstanding money, not refunded money.
 *
 * No Prisma and no I/O here: the service hands these the rows.
 */

import { daysRemaining, isLive } from './holding.rules';
import { isComplete, isOverdue } from './follow-up.rules';

export interface ReportFollowUp {
  kind: string;
  dueDay: string;
  result?: string | null;
  probability?: number | null;
}

export interface ReportRefund {
  status: string;
  requestedAt: Date;
  requestedAmount?: number | null;
  approvedAmount?: number | null;
  paidAt?: Date | null;
  resolution?: string | null;
  refundableAtRequest: boolean;
}

export interface ReportHolding {
  id: string;
  holdingNo: string;
  project: string;
  building?: string | null;
  room: string;
  status: string;
  expiresAt: Date | null;
  holdingAmount?: number | null;
  refundable: boolean;
  sellerId?: string | null;
  closerId?: string | null;
  managerId?: string | null;
  agencyId?: string | null;
  agentName?: string | null;
  followUps: ReportFollowUp[];
  refunds: ReportRefund[];
}

/**
 * A rate, or null when there is nothing to divide by.
 *
 * Returned as a percentage with one decimal, because a league table of integers hides the
 * difference between 3/10 and 1/3.
 */
export function rate(part: number, whole: number): number | null {
  if (!whole) return null;
  return Math.round((part / whole) * 1000) / 10;
}

// ── the definitions, in one place ───────────────────────────────────────────

/** CLOSED is the only successful end for a holding: the unit was sold to that customer. */
export const isClosed = (h: ReportHolding) => h.status === 'closed';

/** Cancelled by somebody, as opposed to having run out on its own. */
export const isCancelled = (h: ReportHolding) => h.status === 'cancelled';

/** Ran out with no decision. */
export const isExpired = (h: ReportHolding, now: Date) =>
  h.status === 'expired' || (h.status === 'active' && !isLive(h.status, h.expiresAt, now));

/** A follow-up with an outcome written is completed (section 4's own rule). */
export const completedFollowUps = (h: ReportHolding) =>
  h.followUps.filter((f) => isComplete({ kind: f.kind as never, dueDay: f.dueDay, result: f.result })).length;

export const overdueFollowUps = (h: ReportHolding, today: string) =>
  h.followUps.filter((f) => isOverdue({ kind: f.kind as never, dueDay: f.dueDay, result: f.result }, today)).length;

/**
 * "Customer responses" is not defined in the spec. Taken here as: follow-ups where the customer
 * actually said something - a recorded probability or feedback means a conversation happened,
 * where a result alone can be "no answer".
 */
export const customerResponses = (h: ReportHolding) =>
  h.followUps.filter((f) => f.probability !== null && f.probability !== undefined).length;

/** A refund request exists at all, whatever became of it. */
export const hasRefundRequest = (h: ReportHolding) => h.refunds.length > 0;

// ── 1. Holding overview (grouped) ───────────────────────────────────────────

export interface OverviewGroup {
  key: string;
  label: string;
  holdings: number;
  live: number;
  amount: number;
  closed: number;
  cancelled: number;
  expired: number;
  refundRequests: number;
}

export type GroupBy = 'project' | 'room' | 'seller' | 'closer' | 'agency';

const groupKeyOf = (h: ReportHolding, by: GroupBy): string => {
  if (by === 'project') return h.project || '(no project)';
  if (by === 'room') return `${h.project} ${h.room}`.trim();
  if (by === 'seller') return h.sellerId ?? '(unassigned)';
  if (by === 'closer') return h.closerId ?? '(no closer)';
  return h.agencyId ?? '(direct)';
};

/**
 * Group the holdings, counting each one ONCE in its group.
 *
 * An unassigned holding gets its own labelled row rather than being dropped, so the group totals
 * add up to the list - the mistake that makes a report disagree with the page it came from.
 */
export function overview(rows: ReportHolding[], by: GroupBy, now: Date): OverviewGroup[] {
  const map = new Map<string, OverviewGroup>();
  for (const h of rows) {
    const key = groupKeyOf(h, by);
    const g = map.get(key) ?? {
      key, label: key, holdings: 0, live: 0, amount: 0, closed: 0, cancelled: 0, expired: 0, refundRequests: 0,
    };
    g.holdings += 1;
    if (isLive(h.status, h.expiresAt, now)) { g.live += 1; g.amount += h.holdingAmount ?? 0; }
    if (isClosed(h)) g.closed += 1;
    if (isCancelled(h)) g.cancelled += 1;
    if (isExpired(h, now)) g.expired += 1;
    if (hasRefundRequest(h)) g.refundRequests += 1;
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => b.holdings - a.holdings || a.label.localeCompare(b.label));
}

// ── 2 and 3. Seller and closer performance ──────────────────────────────────

export interface PersonRow {
  employeeId: string;
  holdings: number;
  live: number;
  followUpsCompleted: number;
  followUpsOverdue: number;
  customerResponses: number;
  closed: number;
  cancelled: number;
  expired: number;
  refundRequests: number;
  /** closed / holdings, as a percentage. Null when they hold nothing. */
  conversionRate: number | null;
}

function personRows(
  rows: ReportHolding[],
  pick: (h: ReportHolding) => string | null | undefined,
  now: Date,
  today: string,
): PersonRow[] {
  const map = new Map<string, PersonRow>();
  for (const h of rows) {
    const id = pick(h);
    if (!id) continue; // a holding with no closer belongs in no closer's row
    const r = map.get(id) ?? {
      employeeId: id, holdings: 0, live: 0, followUpsCompleted: 0, followUpsOverdue: 0,
      customerResponses: 0, closed: 0, cancelled: 0, expired: 0, refundRequests: 0, conversionRate: null,
    };
    r.holdings += 1;
    if (isLive(h.status, h.expiresAt, now)) r.live += 1;
    r.followUpsCompleted += completedFollowUps(h);
    r.followUpsOverdue += overdueFollowUps(h, today);
    r.customerResponses += customerResponses(h);
    if (isClosed(h)) r.closed += 1;
    if (isCancelled(h)) r.cancelled += 1;
    if (isExpired(h, now)) r.expired += 1;
    if (hasRefundRequest(h)) r.refundRequests += 1;
    map.set(id, r);
  }
  for (const r of map.values()) r.conversionRate = rate(r.closed, r.holdings);
  return [...map.values()].sort((a, b) => b.holdings - a.holdings);
}

export const sellerPerformance = (rows: ReportHolding[], now: Date, today: string) =>
  personRows(rows, (h) => h.sellerId, now, today);

/** The closer report counts units ASSIGNED for closing, so a holding with no closer is not in it. */
export const closerPerformance = (rows: ReportHolding[], now: Date, today: string) =>
  personRows(rows, (h) => h.closerId, now, today);

// ── 4. Agency report ────────────────────────────────────────────────────────

export interface AgencyRow {
  agencyId: string;
  agentName: string | null;
  holdings: number;
  amount: number;
  closed: number;
  cancelled: number;
  refundRequests: number;
  refundsApproved: number;
  refundsRejected: number;
  conversionRate: number | null;
}

export function agencyReport(rows: ReportHolding[], now: Date): AgencyRow[] {
  const map = new Map<string, AgencyRow>();
  for (const h of rows) {
    const id = h.agencyId ?? '(direct)';
    const key = `${id}::${h.agentName ?? ''}`;
    const r = map.get(key) ?? {
      agencyId: id, agentName: h.agentName ?? null, holdings: 0, amount: 0,
      closed: 0, cancelled: 0, refundRequests: 0, refundsApproved: 0, refundsRejected: 0, conversionRate: null,
    };
    r.holdings += 1;
    // The money counted here is what was taken, live or not: an agency's total is what it brought
    // in, and dropping an expired holding would understate it.
    r.amount += h.holdingAmount ?? 0;
    if (isClosed(h)) r.closed += 1;
    if (isCancelled(h)) r.cancelled += 1;
    if (hasRefundRequest(h)) r.refundRequests += 1;
    r.refundsApproved += h.refunds.filter((x) => x.status === 'approved' || x.status === 'refunded').length;
    r.refundsRejected += h.refunds.filter((x) => x.status === 'rejected').length;
    map.set(key, r);
  }
  for (const r of map.values()) r.conversionRate = rate(r.closed, r.holdings);
  return [...map.values()].sort((a, b) => b.holdings - a.holdings);
}

// ── 5. Refund report ────────────────────────────────────────────────────────

export interface RefundReport {
  refundableAmount: number;
  nonRefundableAmount: number;
  awaitingReview: number;
  approved: number;
  rejected: number;
  completed: number;
  /** Approved but not yet paid — money the company owes right now. */
  outstandingAmount: number;
  refundedAmount: number;
  /** Request to payment, in days, averaged over the completed ones only. Null when none are. */
  averageProcessingDays: number | null;
  longestOpenDays: number | null;
}

export function refundReport(rows: ReportHolding[], now: Date): RefundReport {
  const out: RefundReport = {
    refundableAmount: 0, nonRefundableAmount: 0, awaitingReview: 0, approved: 0, rejected: 0,
    completed: 0, outstandingAmount: 0, refundedAmount: 0, averageProcessingDays: null, longestOpenDays: null,
  };
  const processingDays: number[] = [];
  let longestOpen: number | null = null;

  for (const h of rows) {
    const amount = h.holdingAmount ?? 0;
    if (h.refundable) out.refundableAmount += amount; else out.nonRefundableAmount += amount;

    for (const r of h.refunds) {
      if (r.status === 'requested' || r.status === 'under_review') {
        out.awaitingReview += 1;
        const open = Math.floor((now.getTime() - new Date(r.requestedAt).getTime()) / 86400000);
        longestOpen = longestOpen === null ? open : Math.max(longestOpen, open);
      }
      if (r.status === 'approved') {
        out.approved += 1;
        // approved and unpaid: owed, not refunded
        out.outstandingAmount += r.approvedAmount ?? 0;
      }
      if (r.status === 'rejected') out.rejected += 1;
      if (r.status === 'refunded') {
        out.completed += 1;
        out.refundedAmount += r.approvedAmount ?? 0;
        if (r.paidAt) {
          processingDays.push(Math.max(0, Math.floor(
            (new Date(r.paidAt).getTime() - new Date(r.requestedAt).getTime()) / 86400000,
          )));
        }
      }
    }
  }
  if (processingDays.length) {
    out.averageProcessingDays = Math.round((processingDays.reduce((a, b) => a + b, 0) / processingDays.length) * 10) / 10;
  }
  out.longestOpenDays = longestOpen;
  return out;
}

// ── 6. Expiry and follow-up report ──────────────────────────────────────────

export interface ExpiryRow {
  id: string;
  holdingNo: string;
  project: string;
  room: string;
  daysRemaining: number | null;
  overdueFollowUps: number;
  needsManager: boolean;
  reason: string;
}

/**
 * The list a manager works from: what is about to go, what has gone, and what has been left alone.
 *
 * `needsManager` is the spec's "holdings requiring manager intervention", taken as: an open refund
 * request, two or more missed follow-ups, or already expired with no decision recorded. The reason
 * is carried on the row, because a flag with no reason is a flag somebody ignores.
 */
export function expiryReport(rows: ReportHolding[], now: Date, today: string): ExpiryRow[] {
  const out: ExpiryRow[] = [];
  for (const h of rows) {
    const left = daysRemaining(h.expiresAt, now);
    const missed = overdueFollowUps(h, today);
    const openRefund = h.refunds.some((r) => r.status === 'requested' || r.status === 'under_review');
    const expired = isExpired(h, now);
    const live = isLive(h.status, h.expiresAt, now);

    const reasons: string[] = [];
    if (openRefund) reasons.push('a refund is waiting on a decision');
    if (missed >= 2) reasons.push(`${missed} follow-ups with no outcome`);
    if (expired) reasons.push('expired with no decision recorded');
    if (live && left !== null && left <= 3) reasons.push(left === 0 ? 'last day' : `${left} days left`);

    if (!reasons.length) continue;
    out.push({
      id: h.id, holdingNo: h.holdingNo, project: h.project, room: h.room,
      daysRemaining: left, overdueFollowUps: missed,
      needsManager: openRefund || missed >= 2 || expired,
      reason: reasons.join('; '),
    });
  }
  return out.sort((a, b) => (a.daysRemaining ?? -9999) - (b.daysRemaining ?? -9999));
}

export const REPORT_NAMES = [
  'overview', 'seller', 'closer', 'agency', 'refund', 'expiry',
] as const;
export type ReportName = (typeof REPORT_NAMES)[number];

export function isReportName(v: unknown): v is ReportName {
  return typeof v === 'string' && (REPORT_NAMES as readonly string[]).includes(v);
}
