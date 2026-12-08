/**
 * One person's tasks over some days (owner, 2026-12-08: "see also our sellers task ... how many total
 * they have ... how many pending and how many completed, as of today or this week or yesterday, or by
 * month, or from this date to this date"). Pure rules, no Prisma client.
 *
 * A task belongs to the days asked for when:
 *
 *   completed   it was finished on one of them (the Bangkok day of `doneAt`);
 *   pending     it is still open and was waiting to be done on one of them: from the day it was first
 *               due until today when it is late, or only the day it is due when it is not;
 *   pending     it is open, has no due date, and today is one of the days: it is in hand now;
 *   cancelled   never.
 *
 * "First due" matters because the nightly job moves a late task's due date onto today and keeps the
 * days it was late in `carryCount` (task-overdue.rules.ts). Reading the due date alone, every late
 * task would belong to today and "Yesterday" would show nothing left undone.
 *
 * Overdue is a part of pending, not a third kind: total = pending + completed.
 */
import { isTaskOpen, taskDaysOverdue } from '../task/task-overdue.rules';

export type StaffTaskState = 'completed' | 'overdue' | 'pending';

export interface StaffTask {
  status: string;
  dueDate?: Date | null;
  carryCount?: number | null;
  doneAt?: Date | null;
}

const DAY = 86_400_000;
const keyOf = (d: Date) => d.toISOString().slice(0, 10);
const bangkokDay = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });

/** What this task is on these days ('YYYY-MM-DD', both included), or null when it is not theirs. */
export function staffTaskState(t: StaffTask, from: string, to: string, today: string): StaffTaskState | null {
  const within = (day: string) => day >= from && day <= to;
  if (t.status === 'done') {
    // a few old rows were closed without the moment: their due date is the best there is
    const day = t.doneAt ? bangkokDay(t.doneAt) : t.dueDate ? keyOf(t.dueDate) : null;
    return day && within(day) ? 'completed' : null;
  }
  if (!isTaskOpen(t.status)) return null;
  const late = taskDaysOverdue(t, today) > 0;
  const state = late ? 'overdue' : 'pending';
  if (!t.dueDate) return within(today) ? state : null;
  const due = keyOf(t.dueDate);
  const first = keyOf(new Date(t.dueDate.getTime() - Math.max(0, t.carryCount ?? 0) * DAY));
  const last = late && today > due ? today : due;
  return first <= to && last >= from ? state : null;
}

export interface StaffTaskCounts { total: number; pending: number; overdue: number; completed: number }

export const noTasks = (): StaffTaskCounts => ({ total: 0, pending: 0, overdue: 0, completed: 0 });

export function addTask(c: StaffTaskCounts, state: StaffTaskState) {
  c.total += 1;
  if (state === 'completed') c.completed += 1; else c.pending += 1;
  if (state === 'overdue') c.overdue += 1;
}

/** The lists a number opens. `pending` holds the overdue ones too, as the figure does. */
export const STAFF_TASK_LISTS = ['total', 'pending', 'overdue', 'completed'] as const;
export type StaffTaskList = (typeof STAFF_TASK_LISTS)[number];
export const inList = (state: StaffTaskState, list: StaffTaskList) =>
  list === 'total' || state === list || (list === 'pending' && state === 'overdue');
