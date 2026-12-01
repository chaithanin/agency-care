/**
 * When a task is overdue, and by how many days (owner, 2026-12-01).
 *
 * The browser's copy of api/src/task/task-overdue.rules.ts - the same rule, word for word, and a
 * test (api/test/task/overdue-one-definition.spec.ts) runs both over the same cases so they cannot
 * drift apart.
 *
 * Why it is not just `dueDate < today`: every night at 00:05 Bangkok the server rolls each unfinished
 * late task's due date ONTO TODAY and adds the days it was late to `carryCount`. A late task
 * therefore always looks "due today"; its lateness is in `carryCount`.
 *
 *   overdue       open (not done, not cancelled)  AND  (carryCount > 0  OR  dueDate < today)
 *   days overdue  carryCount + max(0, today - dueDate)
 *
 * and a task whose STATUS is `overdue` is overdue too, by at least a day.
 */

export interface OverdueTaskFields {
  status?: string | null;
  dueDate?: string | null;
  carryCount?: number | null;
}

const CLOSED = ['done', 'cancelled'];

export function isTaskOpen(status: string | null | undefined): boolean {
  return !!status && !CLOSED.includes(status);
}

/** Whole days from `due` to `today`, both yyyy-mm-dd; negative before it is due. */
function dayGap(due: string, today: string): number {
  const a = Date.parse(`${due.slice(0, 10)}T00:00:00.000Z`);
  const b = Date.parse(`${today.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86400000);
}

/** 0 = not overdue. `today` is the business day, yyyy-mm-dd (utils/today.ts businessToday()). */
export function taskDaysOverdue(t: OverdueTaskFields, today: string): number {
  if (!isTaskOpen(t.status)) return 0;
  const carry = Math.max(0, Number(t.carryCount ?? 0) || 0);
  const gap = t.dueDate ? dayGap(String(t.dueDate), today) : 0;
  const days = carry + Math.max(0, gap);
  return days === 0 && t.status === 'overdue' ? 1 : days;
}

export function isTaskOverdue(t: OverdueTaskFields, today: string): boolean {
  return taskDaysOverdue(t, today) > 0;
}
