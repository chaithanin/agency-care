/**
 * The daily report of the managers (owner, 2026-12-10, on the Management page: "a Make report button
 * beside Assign a new task: what each manager is doing now, the meetings of today, and their calls and
 * texts; we must be able to print it").
 *
 * Pure rules. Every figure is one the app already counts somewhere else, read the same way:
 *   tasks      the board's tasks (MGMT_TASKS), by the day each thing happened to them
 *   meetings   company meetings they attend (Meeting.attendeeIds) and appointments on their calendar
 *              (scheduling/calendar-merge.rules.ts `appointmentIsFor`)
 *   calls, texts, agency and office visits   the Dashboard's "Total Salespeople Activity Today"
 *              (dashboard/activity-today.rules.ts), per person
 *   last seen  the newest thing they did in the app (the audit log)
 */
import type { Prisma } from '@prisma/client';
import { BUSINESS_TIME_ZONE, businessInstants, dayRangeFilter, isDayString } from '../common/day-range';
import { CLOSED_TASK_STATUSES } from '../task/task-overdue.rules';
import { dueWhere, firstDueDay } from './task-board.rules';

export interface ReportDay {
  ymd: string;
  /** For DATE columns (meetingDate, apptDate, dueDate). */
  keys: { gte: Date; lt: Date };
  /** For TIMESTAMP columns: the Bangkok day as instants. */
  at: { gte: Date; lt: Date };
  /** "Doing now" is only true of today. */
  isToday: boolean;
}

/** The day asked for, today when none was; null when it is not a real day or is still to come. */
export function reportDay(day: string | undefined, today: string): ReportDay | null {
  const ymd = day?.trim() || today;
  if (!isDayString(ymd) || ymd > today) return null;
  const keys = dayRangeFilter(ymd, ymd, 'The day') as { gte: Date; lt: Date };
  return { ymd, keys, at: businessInstants(keys) as { gte: Date; lt: Date }, isToday: ymd === today };
}

/** What happened to a task that day; a task with none of them is not in the report. */
export type TaskMark = 'in_progress' | 'started' | 'submitted' | 'done' | 'due';
export const TASK_MARK_LABEL: Record<TaskMark, string> = {
  in_progress: 'Working on it', started: 'Started', submitted: 'Handed in for approval', done: 'Finished', due: 'Due, not finished',
};

export interface MarkedTask {
  status: string; dueDate: Date | null; carryCount: number | null;
  doneAt: Date | null; submittedAt: Date | null; startedAt: Date | null;
}

const within = (d: Date | null, r: { gte: Date; lt: Date }) => !!d && d >= r.gte && d < r.lt;

export function marksOf(t: MarkedTask, day: ReportDay): TaskMark[] {
  const marks: TaskMark[] = [];
  // what they are on now is a fact of today only: last Tuesday's report cannot say what was open then
  if (day.isToday && t.status === 'in_progress') marks.push('in_progress');
  if (within(t.startedAt, day.at)) marks.push('started');
  if (within(t.submittedAt, day.at)) marks.push('submitted');
  if (t.status === 'done' && within(t.doneAt, day.at)) marks.push('done');
  if (firstDueDay(t) === day.ymd && !(CLOSED_TASK_STATUSES as readonly string[]).includes(t.status)) marks.push('due');
  return marks;
}

/** The database's side of `marksOf`: every task it may hold, and a few more. */
export function markedWhere(day: ReportDay): Prisma.TaskWhereInput {
  return {
    OR: [
      ...(day.isToday ? [{ status: 'in_progress' as const }] : []),
      { startedAt: day.at },
      { submittedAt: day.at },
      { status: 'done', doneAt: day.at },
      { AND: [{ status: { notIn: [...CLOSED_TASK_STATUSES] as never } }, dueWhere(day.keys)] },
    ],
  };
}

/** "14:05", Bangkok. */
export const bangkokTime = (d: Date | null | undefined) =>
  (d ? d.toLocaleTimeString('en-GB', { timeZone: BUSINESS_TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: false }) : null);

/** The meetings of the day in the order they happen; one with no time last. */
export function byTime<T extends { time: string | null }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (a.time ?? '99:99').localeCompare(b.time ?? '99:99'));
}
