import { whenProblem } from '../seller-follow-up/seller-follow-up.rules';

/**
 * A task for a deal or a customer is a follow-up, and a follow-up has a day and a time (owner,
 * 2026-12-09, 53.jpg: "a task cannot be made without a follow-up date").
 *
 * Before this, Add Task on a deal had no time field and the date could be left empty: the task then
 * sat in the task list only, on no calendar, and rang nobody. A task for a deal or a customer now
 * needs both, from this minute on (Bangkok time). Other tasks (an agency, a deposit, your own plan)
 * keep the date optional, as before. Pure: no Prisma, no Nest.
 */

export interface TaskWhenAsk { dueDate?: unknown; dueTime?: unknown }

/** The links that make a task a follow-up of a deal or a customer. */
export interface TaskLinks { dealId?: string | null; customerLeadId?: string | null }

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString() : '');

/** Must this task have its follow-up day and time? */
export const needsFollowUpWhen = (links: TaskLinks): boolean => !!(links.dealId || links.customerLeadId);

/** What is wrong with the day and time of a deal's or customer's task, in words the seller can act on, or null. */
export function taskWhenProblem(ask: TaskWhenAsk, now: Date = new Date()): string | null {
  const date = text(ask.dueDate).slice(0, 10);
  const time = text(ask.dueTime);
  const missing = [...(date ? [] : ['the date']), ...(time ? [] : ['the time'])];
  if (missing.length) return `A task for a deal or a customer needs its follow-up date and time. Still missing: ${missing.join(', ')}.`;
  return whenProblem(date, time, now, 'now');
}

/** The same rule for the deal's own Next follow-up: an instant, refused only when it is earlier than this minute. */
export function nextFollowUpProblem(at: Date | null, now: Date = new Date()): string | null {
  if (!at) return null;
  if (Number.isNaN(at.getTime())) return 'The next follow-up is not a real date and time.';
  if (at.getTime() < Math.floor(now.getTime() / 60_000) * 60_000) return 'The next follow-up must be now or later (Bangkok time), not in the past.';
  return null;
}

/** Two instants the same to the minute: the deal dialog sends the follow-up back at minute precision on every save. */
export const sameMinute = (a: Date | null | undefined, b: Date | null | undefined): boolean =>
  (a ? Math.floor(a.getTime() / 60_000) : null) === (b ? Math.floor(b.getTime() / 60_000) : null);

/**
 * Whose a deal's follow-up task is: the first of `userIds` (the deal's seller, then the person saving)
 * that has an employee record. The order is the caller's, never the database's.
 */
export function followUpOwner<E extends { userId: string | null }>(userIds: string[], employees: E[]): E | null {
  for (const id of userIds) {
    const e = employees.find((x) => x.userId === id);
    if (e) return e;
  }
  return null;
}
