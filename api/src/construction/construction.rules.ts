/**
 * Construction Schedule workflow (Baseline v1.0 · module 1) — pure functions.
 *
 * Upcoming / Due / Overdue are DERIVED from the due date + deadline time + now,
 * never stored. A round may still be submitted after the deadline (not locked);
 * the days-late figure is computed at submit time. All decidable without a DB.
 */

export const FREQUENCIES = ['weekly', 'semi_monthly', 'monthly', 'custom'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export type ReviewStatus = 'pending' | 'submitted' | 'under_review' | 'approved';

/** What the user sees. Only `pending` fans out into Upcoming / Due / Overdue. */
export type DisplayStatus = 'upcoming' | 'due' | 'overdue' | 'submitted' | 'under_review' | 'approved';

export function isFrequency(v: unknown): v is Frequency {
  return typeof v === 'string' && (FREQUENCIES as readonly string[]).includes(v);
}

/** Combine a due date (midnight) with an HH:mm deadline into the actual cut-off instant. */
export function deadlineInstant(dueDate: Date, deadlineTime: string): Date {
  const [h, m] = deadlineTime.split(':').map((n) => parseInt(n, 10));
  const d = new Date(dueDate);
  d.setHours(Number.isFinite(h) ? h : 17, Number.isFinite(m) ? m : 0, 0, 0);
  return d;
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
  // same calendar day as the due date but before the deadline → Due
  const sameDay = now.getFullYear() === dueDate.getFullYear()
    && now.getMonth() === dueDate.getMonth()
    && now.getDate() === dueDate.getDate();
  if (sameDay || now.getTime() >= new Date(dueDate).setHours(0, 0, 0, 0)) return 'due';
  return 'upcoming';
}

/** The next round's due date from the previous one, by frequency. Not the 1st/16th. */
export function nextDueDate(from: Date, frequency: Frequency): Date {
  const d = new Date(from);
  switch (frequency) {
    case 'weekly': d.setDate(d.getDate() + 7); break;
    case 'monthly': d.setMonth(d.getMonth() + 1); break;
    case 'semi_monthly': d.setDate(d.getDate() + 15); break; // roughly twice a month, editable after
    case 'custom': d.setDate(d.getDate() + 15); break; // caller overrides the date for custom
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
