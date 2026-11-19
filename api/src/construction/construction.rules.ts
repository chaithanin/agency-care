/**
 * Construction Schedule workflow (Baseline v1.0 · module 1) — pure functions.
 *
 * Upcoming / Due / Overdue are DERIVED from the due date + deadline time + now,
 * never stored. A round may still be submitted after the deadline (not locked);
 * the days-late figure is computed at submit time. All decidable without a DB.
 */

import { bangkokToday, businessDayStart } from '../common/day-range';

export const FREQUENCIES = ['weekly', 'semi_monthly', 'monthly', 'custom'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export type ReviewStatus = 'pending' | 'submitted' | 'under_review' | 'approved';

/** What the user sees. Only `pending` fans out into Upcoming / Due / Overdue. */
export type DisplayStatus = 'upcoming' | 'due' | 'overdue' | 'submitted' | 'under_review' | 'approved';

/**
 * Bangkok time (owner, 2026-11-19). `dueDate` is a `@db.Date` key (UTC midnight of the calendar
 * day) and the deadline is an HH:mm on that day IN BANGKOK. These used to be local-clock setters
 * (`setHours`), which on the server (UTC) made "17:00" mean 17:00 UTC = midnight in Bangkok - a
 * round turned Overdue seven hours late. Every date below is worked out from the key and the
 * Bangkok day start, so the answer is the same whatever clock the process runs on.
 */
const keyOf = (d: Date): Date => new Date(`${new Date(d).toISOString().slice(0, 10)}T00:00:00.000Z`);
const ymdOf = (d: Date): string => new Date(d).toISOString().slice(0, 10);

/** When the due day begins in Bangkok. */
export function dueDayStart(dueDate: Date): Date {
  return businessDayStart(keyOf(dueDate));
}

export function isFrequency(v: unknown): v is Frequency {
  return typeof v === 'string' && (FREQUENCIES as readonly string[]).includes(v);
}

/** The due day's HH:mm in Bangkok, as an instant - the actual cut-off. */
export function deadlineInstant(dueDate: Date, deadlineTime: string): Date {
  const [h, m] = deadlineTime.split(':').map((n) => parseInt(n, 10));
  const minutes = (Number.isFinite(h) ? h : 17) * 60 + (Number.isFinite(m) ? m : 0);
  return new Date(dueDayStart(dueDate).getTime() + minutes * 60_000);
}

/** Whole days a submission is late (0 if on time or not yet submitted). */
export function daysLate(dueDate: Date, deadlineTime: string, submittedAt: Date | null): number {
  if (!submittedAt) return 0;
  const cut = deadlineInstant(dueDate, deadlineTime).getTime();
  const late = submittedAt.getTime() - cut;
  return late <= 0 ? 0 : Math.ceil(late / 86_400_000);
}

/**
 * The status shown for a round. Once submitted it follows the review lifecycle;
 * while still pending it is Upcoming (before the day), Due (the day, before the
 * deadline) or Overdue (past the deadline). Overdue is thus a calculation, not a
 * column — the moment the deadline passes it flips on its own.
 */
export function displayStatus(
  reviewStatus: ReviewStatus,
  dueDate: Date,
  deadlineTime: string,
  now: Date = new Date(),
): DisplayStatus {
  if (reviewStatus === 'submitted') return 'submitted';
  if (reviewStatus === 'under_review') return 'under_review';
  if (reviewStatus === 'approved') return 'approved';
  // pending → derive
  const cut = deadlineInstant(dueDate, deadlineTime);
  if (now.getTime() > cut.getTime()) return 'overdue';
  // the due day in Bangkok, before the deadline → Due
  const sameDay = bangkokToday(now) === ymdOf(dueDate);
  if (sameDay || now.getTime() >= dueDayStart(dueDate).getTime()) return 'due';
  return 'upcoming';
}

/** The next round's due date from the previous one, by frequency. Not the 1st/16th. */
export function nextDueDate(from: Date, frequency: Frequency): Date {
  const d = new Date(from);
  switch (frequency) {
    // UTC setters: the due date is a UTC-midnight key, so this is calendar arithmetic on the key
    case 'weekly': d.setUTCDate(d.getUTCDate() + 7); break;
    case 'monthly': d.setUTCMonth(d.getUTCMonth() + 1); break;
    case 'semi_monthly': d.setUTCDate(d.getUTCDate() + 15); break; // roughly twice a month, editable after
    case 'custom': d.setUTCDate(d.getUTCDate() + 15); break; // caller overrides the date for custom
  }
  return d;
}

export interface TransitionCheck { ok: boolean; error?: string }

/** Legal review transitions. Submit is allowed from pending even when overdue. */
export function canTransition(from: ReviewStatus, to: ReviewStatus): TransitionCheck {
  const legal: Record<ReviewStatus, ReviewStatus[]> = {
    pending: ['submitted'],
    submitted: ['under_review', 'pending'], // reviewer can start review, or bounce back
    under_review: ['approved', 'pending'], // approve, or send back for changes
    approved: [],
  };
  if (!legal[from]?.includes(to)) return { ok: false, error: `Cannot move a round from ${from} to ${to}` };
  return { ok: true };
}
