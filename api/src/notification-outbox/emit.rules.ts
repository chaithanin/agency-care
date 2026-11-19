/**
 * When a module event becomes a notification, and for whom (Baseline v1.0 · module 8 wiring).
 * Pure functions — no DB — so every decision is unit-tested.
 *
 * refId is the dedup key together with (event, target user): a repeat of the same
 * occurrence is swallowed by the outbox's unique index, a genuinely new occurrence
 * (resubmission, new version, new due date) carries a different refId.
 */
import { DisplayStatus, ReviewStatus, deadlineInstant, displayStatus, dueDayStart } from '../construction/construction.rules';

/** Unique, non-empty user ids, never including the person who caused the event. */
export function recipients(ids: (string | null | undefined)[], actorUserId?: string | null): string[] {
  const out = new Set<string>();
  for (const id of ids) if (id && id !== actorUserId) out.add(id);
  return [...out];
}

export function refKey(...parts: (string | number | null | undefined)[]): string {
  return parts.map((p) => (p === null || p === undefined ? '' : String(p))).join(':');
}

// ── Inventory / PR ────────────────────────────────────────────
export type PrEvent = 'pr_submitted' | 'pr_approved' | 'pr_rejected';

/** The PR event a status change raises, or null. Re-saving the same status raises nothing. */
export function prStatusEvent(from: string, to: string): PrEvent | null {
  if (from === to) return null;
  if (to === 'submitted' || to === 'waiting_approval') {
    // submitted → waiting_approval is one submission moving along, not a second one
    return from === 'submitted' || from === 'waiting_approval' ? null : 'pr_submitted';
  }
  if (to === 'approved') return 'pr_approved';
  if (to === 'rejected') return 'pr_rejected';
  return null;
}

/** Stock is "low" only at the moment it crosses the reorder point, not on every later move. */
export function crossedLow(prevTotal: number, newTotal: number, reorderPoint: number): boolean {
  return reorderPoint > 0 && prevTotal > reorderPoint && newTotal <= reorderPoint;
}

// ── Construction ──────────────────────────────────────────────
export type ConstructionReminder = 'construction_upcoming' | 'construction_due' | 'construction_overdue';

const DAY = 86_400_000;

/**
 * Which reminder a pending round should raise right now, or null.
 * - upcoming: only inside the schedule's remind-before window
 * - due: on the due day, before the deadline
 * - overdue: once the deadline is at least remind-after days behind (0 = straight away)
 * Uses the same displayStatus as the screen, so a reminder never contradicts the badge.
 */
export function constructionReminder(
  round: { reviewStatus: string; dueDate: Date },
  schedule: { deadlineTime: string; remindBeforeDays: number; remindAfterDays: number; isActive: boolean },
  now: Date,
): ConstructionReminder | null {
  if (!schedule.isActive) return null;
  const status: DisplayStatus = displayStatus(round.reviewStatus as ReviewStatus, round.dueDate, schedule.deadlineTime, now);
  if (status === 'due') return 'construction_due';
  if (status === 'upcoming') {
    const dayStart = dueDayStart(round.dueDate).getTime(); // the due day as it begins in Bangkok
    const daysAhead = Math.ceil((dayStart - now.getTime()) / DAY);
    return daysAhead <= Math.max(0, schedule.remindBeforeDays) ? 'construction_upcoming' : null;
  }
  if (status === 'overdue') {
    const late = now.getTime() - deadlineInstant(round.dueDate, schedule.deadlineTime).getTime();
    return late >= Math.max(0, schedule.remindAfterDays) * DAY ? 'construction_overdue' : null;
  }
  return null;
}

/** A due date moved by the admin is a new occurrence — it gets its own reminders. */
export function constructionRef(roundId: string, dueDate: Date): string {
  return refKey(roundId, dueDate.toISOString().slice(0, 10));
}

// ── Training ──────────────────────────────────────────────────
export function attemptEvent(passed: boolean): 'attempt_passed' | 'attempt_failed' {
  return passed ? 'attempt_passed' : 'attempt_failed';
}
