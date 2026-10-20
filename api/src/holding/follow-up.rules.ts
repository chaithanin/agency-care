/**
 * Holding follow-ups (spec sections 4 and 5), phase 3 — pure rules.
 *
 * ── The one rule the spec singles out ────────────────────────────────────────
 *
 * Section 5 ends with: "The recurring two-day seller follow-up schedule must work alongside the
 * three main closing follow-ups without creating duplicate tasks." That sentence is the whole
 * difficulty of this phase, so it is a rule with its own tests rather than a condition buried in a
 * scheduler.
 *
 * Two schedules run over the same holding: three CLOSING follow-ups tied to the holding period, and
 * a RECURRING one every two days. Left alone they collide - a 7-day hold would put the day-3
 * recurring call on the same day as closing follow-up 2, and the seller would get two tasks for one
 * phone call. So the recurring schedule YIELDS: if a closing follow-up is already due on a day, no
 * recurring task is made for it. The closing one is the more important of the two (it has a
 * probability and a next action attached), and a seller ringing the customer answers both.
 *
 * ── What "complete" means ────────────────────────────────────────────────────
 *
 * Section 4: "The system must not mark a follow-up as completed until the seller records the
 * outcome." So completion is not a date being reached or a task being ticked - it is a RESULT being
 * written. `isComplete` is the only place that decides it.
 *
 * No Prisma and no I/O here.
 */

import { parseDayUTC } from '../common/day-range';

export type FollowUpKind = 'closing' | 'recurring';

/** How the seller made contact (section 4). */
export const CONTACT_METHODS = ['phone', 'line', 'email', 'in_person', 'other'] as const;
export type ContactMethod = (typeof CONTACT_METHODS)[number];

export function isContactMethod(v: unknown): v is ContactMethod {
  return typeof v === 'string' && (CONTACT_METHODS as readonly string[]).includes(v);
}

/** Every two days, while the holding is live (section 5). */
export const RECURRING_EVERY_DAYS = 2;

/**
 * Where the three closing follow-ups fall inside the holding period, as a fraction of it.
 *
 * Defaults, which section 4 says an administrator or manager may configure: the first follow-up
 * lands the day after the holding starts ("initial follow-up after the holding record is created"),
 * the second at the middle, and the third the day before the deadline ("final follow-up before the
 * holding expiry deadline"). Expressed as offsets from the start so a 7-day and a 14-day hold both
 * get a sensible spread without a table of special cases.
 */
export interface ClosingSchedule {
  /** Days after the start date for follow-up 1, 2 and 3. */
  offsets: [number, number, number];
}

export function defaultClosingSchedule(holdDays: number): ClosingSchedule {
  const middle = Math.max(2, Math.round(holdDays / 2));
  const last = Math.max(middle + 1, holdDays - 1);
  return { offsets: [1, middle, last] };
}

/**
 * Is a configured schedule usable for this holding?
 *
 * Refuses what would quietly do nothing: an offset past the deadline schedules a follow-up for
 * after the holding has gone, and offsets out of order would number them 1, 2, 3 while they happen
 * 2, 1, 3.
 */
export function scheduleError(schedule: ClosingSchedule, holdDays: number): string | null {
  const [a, b, c] = schedule.offsets;
  if (![a, b, c].every((n) => Number.isInteger(n) && n >= 0)) return 'Each follow-up day must be a whole number of days from the start';
  if (!(a < b && b < c)) return 'The three follow-ups must be in order';
  if (c > holdDays - 1) return `The last follow-up must fall inside the holding period (day ${holdDays} at the latest)`;
  return null;
}

const addDays = (day: string, n: number): string => {
  const d = parseDayUTC(day);
  if (!d) return day;
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export interface PlannedFollowUp {
  no: 1 | 2 | 3;
  kind: 'closing';
  dueDay: string;
}

/** The three closing follow-ups for a holding, as days. */
export function planClosingFollowUps(
  startDay: string,
  holdDays: number,
  schedule: ClosingSchedule = defaultClosingSchedule(holdDays),
): PlannedFollowUp[] {
  if (scheduleError(schedule, holdDays)) return [];
  return schedule.offsets.map((offset, i) => ({
    no: (i + 1) as 1 | 2 | 3,
    kind: 'closing' as const,
    dueDay: addDays(startDay, offset),
  }));
}

export interface ExistingFollowUp {
  kind: FollowUpKind;
  dueDay: string;
  completedAt?: Date | string | null;
  result?: string | null;
}

/**
 * Section 4's completion rule: a follow-up is done when the seller has written what happened.
 *
 * A date in the past is not completion, and neither is a task marked done elsewhere. Only a result
 * counts - that is what the spec asks for, and it is the difference between "we called them" and
 * "the calendar says we should have".
 */
export function isComplete(f: ExistingFollowUp): boolean {
  return !!f.result?.trim();
}

/**
 * Should a recurring follow-up be created for this day?
 *
 * The answer is no when:
 *   · the holding is not live (nothing to chase);
 *   · a CLOSING follow-up is already due that day - the seller rings once and records it there;
 *   · a recurring one already exists for that day - the scheduler may run twice;
 *   · an earlier recurring one is still open - stacking up unanswered calls is noise, not pressure.
 */
export function shouldCreateRecurring(input: {
  day: string;
  live: boolean;
  existing: ExistingFollowUp[];
}): boolean {
  if (!input.live) return false;
  const sameDay = input.existing.filter((f) => f.dueDay === input.day);
  if (sameDay.some((f) => f.kind === 'closing')) return false;
  if (sameDay.some((f) => f.kind === 'recurring')) return false;
  const openRecurring = input.existing.filter((f) => f.kind === 'recurring' && !isComplete(f));
  return openRecurring.length === 0;
}

/**
 * The days a recurring follow-up would fall on, between the start and the deadline.
 *
 * Every two days from the day after the start. The closing days are removed here as well, so a
 * caller that wants to show the plan sees the same answer the scheduler will give - one rule, not
 * two that drift.
 */
export function recurringDays(startDay: string, holdDays: number, schedule?: ClosingSchedule): string[] {
  const closing = new Set(planClosingFollowUps(startDay, holdDays, schedule).map((f) => f.dueDay));
  const out: string[] = [];
  for (let d = RECURRING_EVERY_DAYS; d <= holdDays - 1; d += RECURRING_EVERY_DAYS) {
    const day = addDays(startDay, d);
    if (!closing.has(day)) out.push(day);
  }
  return out;
}

/** Is a follow-up late? Only an incomplete one can be, and only after its day has passed. */
export function isOverdue(f: ExistingFollowUp, today: string): boolean {
  return !isComplete(f) && f.dueDay < today;
}

/**
 * When a holding needs a manager's attention (section 5: "escalate records with no customer
 * response or low closing probability").
 *
 * Both halves are needed, because they are different problems: nobody answering is a contact
 * problem, and a low probability after contact is a deal problem. The thresholds are deliberately
 * blunt - two missed follow-ups, or a probability at or under 20 after a real conversation.
 */
export const LOW_PROBABILITY = 20;
export const MISSED_BEFORE_ESCALATION = 2;

export function escalationReason(input: {
  followUps: ExistingFollowUp[];
  today: string;
  latestProbability?: number | null;
}): string | null {
  const missed = input.followUps.filter((f) => isOverdue(f, input.today)).length;
  if (missed >= MISSED_BEFORE_ESCALATION) {
    return `${missed} follow-ups have passed with no outcome recorded`;
  }
  const p = input.latestProbability;
  if (p !== null && p !== undefined && p <= LOW_PROBABILITY) {
    return `The closing probability is ${p}%`;
  }
  return null;
}

/**
 * The notification keys this phase actually emits.
 *
 * Section 13 lists eleven, and six of them belong to the refund workflow, which is phase 4. They
 * are NOT registered here: a switch in Settings that can never fire is worse than an honest gap -
 * the same reasoning that kept a mention notification out of FR08.
 */
export const HOLDING_NOTIFICATION_KEYS = [
  'holding_assigned',
  'holding_followup_due',
  'holding_followup_overdue',
  'holding_expiring',
  'holding_expired',
  'holding_escalation',
] as const;

/**
 * The refund workflow's keys arrived with phase 4 and live in refund.rules.ts
 * (`REFUND_NOTIFICATION_KEYS`).
 *
 * This list used to sit here naming six keys that nothing emitted yet, so the gap was visible. It
 * turned out to be FIVE, not six: the workflow needs one "decided" message carrying the outcome
 * rather than separate approved and rejected ones, and what the spec called "refund decision
 * pending" became a nudge that only starts after three days, because a reminder with no limit is
 * wallpaper. The names are therefore not the ones predicted here, which is the usual reason not to
 * register a key before something emits it.

/** Days before the deadline that the "expiring soon" notice goes out (section 6: configurable). */
export const EXPIRY_WARN_DAYS = [3, 1];

export function shouldWarnExpiry(daysRemaining: number | null): boolean {
  return daysRemaining !== null && EXPIRY_WARN_DAYS.includes(daysRemaining);
}
