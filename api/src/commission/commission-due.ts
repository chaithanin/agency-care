import { bangkokToday } from '../common/day-range';

/**
 * When the agency's commission falls due (owner's rule, 2026-10-05).
 *
 * "When we add a booking sold unit we will mark the contract date. One week after the contract date
 * is the commission payment we need to pay the agency."
 *
 * So the due date is DERIVED, never stored. The contract date is the fact somebody types in; the due
 * date follows from it. Storing it would mean a corrected contract date leaves a stale due date
 * behind, and nobody would know which of the two to believe.
 *
 * It only applies to what is actually owed to the agency. A seller's or closer's commission is paid
 * through payroll on its own cycle, and an entry that was cancelled, rejected or already paid is not
 * waiting on anybody.
 */

export const COMMISSION_DUE_DAYS = 7;

/** Entries that never come due: already settled, or withdrawn. */
const SETTLED = ['paid', 'cancelled', 'rejected', 'reversed'];

/** Who the rule is about. Cash bonus rides along with the commission to the same agency. */
const AGENCY_SIDE = ['agency', 'agent', 'referral'];

export type DueState = 'not_due' | 'due' | 'overdue' | 'paid' | 'no_contract_date' | 'not_applicable';

export interface DueInfo {
  /** ISO date (YYYY-MM-DD), or null when it cannot be worked out. */
  dueDate: string | null;
  state: DueState;
  /** Positive once the due date has passed; null when there is no due date. */
  daysOverdue: number | null;
}

/** The day `days` after a contract date, as a plain date with no time of day in it. */
export function dueDateFrom(contractDate: Date | string | null | undefined, days = COMMISSION_DUE_DAYS): string | null {
  if (!contractDate) return null;
  const d = new Date(contractDate);
  if (Number.isNaN(d.getTime())) return null;
  // Built in UTC so the answer does not shift by a day depending on where the server runs.
  const due = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days));
  return due.toISOString().slice(0, 10);
}

/** Whole days between two plain dates, counting forward from `due` to `today`. */
function daysPast(due: string, today: string): number {
  const a = Date.parse(`${due}T00:00:00.000Z`);
  const b = Date.parse(`${today}T00:00:00.000Z`);
  return Math.round((b - a) / 86400000);
}

export function commissionDue(
  entry: { recipientType: string; status: string; paidAt?: Date | string | null },
  contractDate: Date | string | null | undefined,
  // Bangkok's today, not UTC's. With UTC, a commission became overdue at 07:00 Thai time rather
  // than at midnight, and disagreed with the agreement-expiry check sitting beside it on the same
  // screen for those seven hours.
  today: string = bangkokToday(),
): DueInfo {
  if (!AGENCY_SIDE.includes(entry.recipientType)) {
    return { dueDate: null, state: 'not_applicable', daysOverdue: null };
  }
  const dueDate = dueDateFrom(contractDate);
  if (entry.status === 'paid' || entry.paidAt) {
    // Still worth showing the date it had been due by, so a late payment reads as late.
    return { dueDate, state: 'paid', daysOverdue: null };
  }
  if (SETTLED.includes(entry.status)) {
    return { dueDate, state: 'not_applicable', daysOverdue: null };
  }
  if (!dueDate) {
    // The deal has no contract date, so the rule cannot be applied. Said plainly rather than
    // guessed at from the booking date, which is a different thing.
    return { dueDate: null, state: 'no_contract_date', daysOverdue: null };
  }
  const past = daysPast(dueDate, today);
  if (past > 0) return { dueDate, state: 'overdue', daysOverdue: past };
  if (past === 0) return { dueDate, state: 'due', daysOverdue: 0 };
  return { dueDate, state: 'not_due', daysOverdue: null };
}
