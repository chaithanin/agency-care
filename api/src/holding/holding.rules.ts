/**
 * Holding Unit Management — the rules, as pure functions (spec of 2026-10-14, phase 1).
 *
 * ── Three assumptions, stated because nobody answered the questions ──────────
 *
 * The spec was handed over without answers to the three structural questions, and the owner asked
 * for the work to go ahead. These are the answers I took, each chosen to be the easiest to undo if
 * it turns out to be wrong:
 *
 * 1. A HOLDING IS ITS OWN RECORD, not a state of a Booking. A booking already carries
 *    `subStatus = 'holding'`, but it cannot carry a start date, an expiry, an extension history
 *    with an approver, three scheduled follow-ups, or a refund that needs a manager meeting. The
 *    holding record points AT a booking (`bookingId`, optional) and at a unit, and nothing about
 *    Booking changes. Undoing this means dropping a table nothing else depends on.
 *
 * 2. THE HOLDING AMOUNT IS ITS OWN FIELD, prefilled from `Booking.bookingFee` when a holding is
 *    created from a deal but stored separately. The refund workflow writes refund amounts and
 *    statuses; if it wrote into the booking's fee, a refund would rewrite the deal's own money and
 *    the booking would stop meaning what it meant.
 *
 * 3. `agency_user` DOES NOT SEE THIS. The spec's own section 12 says agencies see only what policy
 *    permits and "no internal management notes or confidential refund approvals by default", and in
 *    this system an agency account reaches no internal page at all. Widening that is a decision,
 *    not a default.
 *
 * THE UNIT INVENTORY STAYS THE AUTHORITY on whether a unit is available: `Unit.status`
 * (available/reserved/booked/sold) is not duplicated here. A holding record says a customer is
 * holding it and until when; it never answers "is this unit free" on its own, which is how two
 * sources of truth start disagreeing.
 *
 * No Prisma and no I/O in this file.
 */

import { endOfDayExclusive, parseDayUTC, bangkokToday, businessDayStart } from '../common/day-range';

// ── durations ────────────────────────────────────────────────────────────────

/** The two durations the spec names, plus a custom one a manager may authorise. */
export const STANDARD_HOLD_DAYS = [7, 14];
export const MAX_CUSTOM_HOLD_DAYS = 90;

export type HoldingStatus =
  | 'active' | 'closed' | 'extended' | 'cancelled' | 'refund_requested' | 'expired';

/** The decision the spec asks to be recorded at the end of a holding (section 6). */
export const FINAL_DECISIONS: HoldingStatus[] = ['closed', 'extended', 'cancelled', 'refund_requested', 'expired'];

export const REFUND_STATUSES = [
  'not_requested', 'requested', 'under_review', 'approved', 'rejected', 'refunded',
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export function isRefundStatus(v: unknown): v is RefundStatus {
  return typeof v === 'string' && (REFUND_STATUSES as readonly string[]).includes(v);
}

/**
 * A custom duration needs a manager, and a sane number of days.
 *
 * Returns the error to show, or null. 7 and 14 are the standard durations and need nobody's
 * permission; anything else is the manager's call, and the reason is recorded with it.
 */
export function holdDurationError(days: number, opts: { byManager: boolean; reason?: string }): string | null {
  if (!Number.isInteger(days) || days <= 0) return 'The holding duration must be a whole number of days';
  if (STANDARD_HOLD_DAYS.includes(days)) return null;
  if (!opts.byManager) return `Only a manager may set a holding of ${days} days; the standard durations are 7 and 14`;
  if (days > MAX_CUSTOM_HOLD_DAYS) return `A holding cannot run longer than ${MAX_CUSTOM_HOLD_DAYS} days`;
  if (!opts.reason?.trim()) return 'A custom holding duration needs a reason';
  return null;
}

// ── expiry ───────────────────────────────────────────────────────────────────

/**
 * The expiry date, from the start date and the duration.
 *
 * Day 1 is the start day itself, so a 7-day hold that starts on the 1st expires at the END of the
 * 7th - not the 8th. The holding is live for the whole of its last day, which is what "7 days" means
 * to the customer who was told it.
 *
 * Returns a half-open instant: the moment the holding stops being live. Compared with
 * `endOfDayExclusive` from common/day-range, the helper this project already uses, because a
 * midnight `lte` is what made date ranges drop their last day before.
 */
/**
 * The moment a holding whose last live day is `lastDay` stops being live: midnight in BANGKOK at
 * the end of that day (owner, 2026-11-19). It used to be midnight UTC, which is 07:00 the next
 * morning in Bangkok - every holding ran seven hours past the day it was promised for.
 */
export function expiryAfterLastDay(lastDay: string): Date | null {
  const utcNext = endOfDayExclusive(lastDay);
  return utcNext ? businessDayStart(utcNext) : null;
}

/**
 * The last day a stored expiry is live, as a Bangkok calendar day.
 *
 * Holdings stored before 2026-11-19 end at UTC midnight; those stored since end at Bangkok midnight
 * (17:00 UTC). Bangkok has no daylight saving, so UTC midnight is never a Bangkok midnight and the
 * instant itself says which rule wrote it - a row nobody migrated still reads its own last day.
 */
export function lastLiveDay(expiry: Date): string {
  const before = new Date(expiry.getTime() - 1);
  const utcMidnight = expiry.getUTCHours() === 0 && expiry.getUTCMinutes() === 0
    && expiry.getUTCSeconds() === 0 && expiry.getUTCMilliseconds() === 0;
  return utcMidnight ? before.toISOString().slice(0, 10) : bangkokToday(before);
}

export function expiryOf(startDate: Date | string, days: number): Date | null {
  // `parseDayUTC` and `endOfDayExclusive` both speak day STRINGS and return undefined on bad
  // input, so the conversion happens here rather than being guessed at each call site.
  const startDay = startDate instanceof Date ? startDate.toISOString().slice(0, 10) : startDate;
  const start = parseDayUTC(startDay);
  if (!start || !Number.isInteger(days) || days <= 0) return null;
  const lastDay = new Date(start.getTime());
  lastDay.setUTCDate(lastDay.getUTCDate() + days - 1);
  return expiryAfterLastDay(lastDay.toISOString().slice(0, 10));
}

/** The last day the holding is live, as a date, for display. */
export function lastDayOf(startDate: Date | string, days: number): string | null {
  const end = expiryOf(startDate, days);
  if (!end) return null;
  const last = new Date(end.getTime() - 1);
  return last.toISOString().slice(0, 10);
}

/**
 * Days left, counting the day it is now as one of them.
 *
 * 0 means "today is the last day" - still live, and the thing a seller needs to act on. A negative
 * number means it has run out, and by how much. Null when there is no expiry to count to.
 */
export function daysRemaining(expiry: Date | null | undefined, now: Date): number | null {
  if (!expiry) return null;
  // both as Bangkok calendar days (owner, 2026-11-19)
  const today = parseDayUTC(bangkokToday(now));
  const last = parseDayUTC(lastLiveDay(expiry));
  if (!today || !last) return null;
  return Math.round((last.getTime() - today.getTime()) / 86400000);
}

/** Has it run out? Decided by the instant, not by the day count, so a part-day is still live. */
export function hasExpired(expiry: Date | null | undefined, now: Date): boolean {
  return !!expiry && now.getTime() >= expiry.getTime();
}

/**
 * What the row should say, which is NOT always what is stored.
 *
 * A holding stored as `active` whose expiry has passed is expired in fact, and a list that still
 * calls it active is a list somebody will act on wrongly. The stored status is left alone - a
 * scheduled job is what writes `expired` - but what is DISPLAYED tells the truth meanwhile.
 */
export function effectiveStatus(
  stored: string,
  expiry: Date | null | undefined,
  now: Date,
): HoldingStatus {
  if (stored === 'active' && hasExpired(expiry, now)) return 'expired';
  return (stored as HoldingStatus) ?? 'active';
}

/** Is this holding still taking up a unit? Only an active, unexpired one is. */
export function isLive(stored: string, expiry: Date | null | undefined, now: Date): boolean {
  return effectiveStatus(stored, expiry, now) === 'active';
}

// ── extension ────────────────────────────────────────────────────────────────

export interface ExtensionInput {
  currentExpiry: Date | null;
  newLastDay: string;
  byManager: boolean;
  reason?: string;
}

/**
 * Extending the deadline: a manager only, forwards only, with a reason.
 *
 * Moving an expiry EARLIER is not an extension - it takes time away from a customer who was
 * promised it, and the spec has Cancel for that. So it is refused here rather than quietly
 * accepted under the wrong name.
 */
export function extensionError(input: ExtensionInput): string | null {
  if (!input.byManager) return 'Only a manager may extend a holding';
  const next = parseDayUTC(input.newLastDay);
  if (!next) return 'The new last day is not a date';
  if (!input.reason?.trim()) return 'An extension needs a reason';
  const nextEnd = expiryAfterLastDay(input.newLastDay);
  if (!nextEnd) return 'The new last day is not a date';
  if (input.currentExpiry && nextEnd.getTime() <= input.currentExpiry.getTime()) {
    return 'The new deadline must be later than the current one; use Cancel to end a holding early';
  }
  if (nextEnd.getTime() - (input.currentExpiry?.getTime() ?? nextEnd.getTime()) > MAX_CUSTOM_HOLD_DAYS * 86400000) {
    return `An extension cannot add more than ${MAX_CUSTOM_HOLD_DAYS} days at once`;
  }
  return null;
}

// ── the dashboard figures (section 8) ────────────────────────────────────────

export interface HoldingRowForSummary {
  status: string;
  expiresAt: Date | null;
  holdingAmount: number | null;
  refundable: boolean;
  refundStatus: string;
  refundAmount: number | null;
}

export interface HoldingSummary {
  onHold: number;
  holdingAmount: number;
  refundableAmount: number;
  nonRefundableAmount: number;
  expiringIn3Days: number;
  expiringIn7Days: number;
  refundRequests: number;
  pendingManagerReview: number;
  refundedAmount: number;
}

/**
 * The summary cards, counted from the rows themselves (section 8: "all summary figures must be
 * calculated from the underlying records").
 *
 * "On hold" counts only what is LIVE - an expired holding is not holding anything, and counting it
 * would overstate both the number and the money. "Expiring in 3 days" includes today (0 days left),
 * because today is the last chance to act on it, and a holding that has already run out is not
 * "expiring" any more.
 */
export function summarise(rows: HoldingRowForSummary[], now: Date): HoldingSummary {
  const out: HoldingSummary = {
    onHold: 0, holdingAmount: 0, refundableAmount: 0, nonRefundableAmount: 0,
    expiringIn3Days: 0, expiringIn7Days: 0, refundRequests: 0, pendingManagerReview: 0, refundedAmount: 0,
  };
  for (const r of rows) {
    const live = isLive(r.status, r.expiresAt, now);
    const amount = r.holdingAmount ?? 0;
    if (live) {
      out.onHold += 1;
      out.holdingAmount += amount;
      if (r.refundable) out.refundableAmount += amount; else out.nonRefundableAmount += amount;
      const left = daysRemaining(r.expiresAt, now);
      if (left !== null && left >= 0) {
        if (left <= 3) out.expiringIn3Days += 1;
        if (left <= 7) out.expiringIn7Days += 1;
      }
    }
    // Refund figures count whatever happened, live or not: a refund on a holding that has since
    // expired is still a refund the company owes or paid.
    if (r.refundStatus !== 'not_requested') out.refundRequests += 1;
    if (r.refundStatus === 'requested' || r.refundStatus === 'under_review') out.pendingManagerReview += 1;
    if (r.refundStatus === 'refunded') out.refundedAmount += r.refundAmount ?? 0;
  }
  return out;
}

// ── who may do what (section 12) ─────────────────────────────────────────────

export const HOLDING_MANAGER_ROLES = ['admin', 'super_admin', 'manager'];

export interface HoldingActor {
  userId: string;
  role?: string;
  employeeId?: string | null;
}

export const isHoldingManager = (a: HoldingActor) => !!a.role && HOLDING_MANAGER_ROLES.includes(a.role);

/**
 * An agency account sees none of this.
 *
 * The spec's section 12 gives agencies "only the information explicitly permitted by company
 * policy" and no refund approvals by default, and in this system an agency account reaches no
 * internal page at all. So the default is no, and opening it is a decision somebody has to make.
 */
export const isExternal = (a: HoldingActor) => a.role === 'agency_user';

export function canViewHoldings(a: HoldingActor): boolean {
  return !isExternal(a);
}

/** A seller sees their own; a closer sees what they are closing; a manager sees everything. */
export function visibilityFilter(a: HoldingActor): 'all' | 'own' | 'none' {
  if (isExternal(a)) return 'none';
  if (isHoldingManager(a)) return 'all';
  return 'own';
}

export function assertCanExtend(a: HoldingActor): void {
  if (!isHoldingManager(a)) throw new Error('Only a manager may extend a holding');
}
