/**
 * My task plan in the order it has to be done. A `.ts` file of its own so a test can reach it: the
 * api suite's jest does not resolve `.tsx`.
 */
import { shiftYmd } from '../../utils/today';

export interface PlanTask { dueDate?: string | null; overdueDays: number }

const GROUPS = [
  ['overdue', 'Overdue'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['week', 'Later this week'],
  ['later', 'After this week'], ['none', 'No due date'],
] as const;
export type PlanGroupKey = (typeof GROUPS)[number][0];

/** The Sunday that ends this week: weeks start on Monday, as in every report. */
const weekEnd = (today: string) => shiftYmd(today, (7 - new Date(`${today}T00:00:00Z`).getUTCDay()) % 7);

export function planGroupOf(t: PlanTask, today: string): PlanGroupKey {
  // first: the nightly job moves a late task's due date onto today, and `overdueDays` remembers
  if (t.overdueDays > 0) return 'overdue';
  const due = t.dueDate?.slice(0, 10);
  if (!due) return 'none';
  if (due <= today) return 'today';
  if (due === shiftYmd(today, 1)) return 'tomorrow';
  return due <= weekEnd(today) ? 'week' : 'later';
}

/** The groups that have tasks, each in the order the server sent them. */
export function planGroups<T extends PlanTask>(tasks: T[], today: string): { key: PlanGroupKey; label: string; tasks: T[] }[] {
  return GROUPS
    .map(([key, label]) => ({ key, label, tasks: tasks.filter((t) => planGroupOf(t, today) === key) }))
    .filter((g) => g.tasks.length > 0);
}
