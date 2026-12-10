/**
 * The Management board searched, dated, and shown as a list, a calendar or a pipeline (owner,
 * 2026-12-08: "add search box that we can search anything ... search from this date to this date, and
 * also view as calendar view, every person is different color ... can view also as pipeline").
 * Pure rules, no Prisma client.
 *
 * A task's DAY, for the dates above the list and for the calendar, is the day it was first due. The
 * nightly job moves a late task's due date onto today and keeps the days it was late in `carryCount`
 * (task/task-overdue.rules.ts): read from the due date alone, every late task would sit on today.
 * A task with no due date has no day: it is on the list and the pipeline, and on no calendar.
 */
import type { Prisma } from '@prisma/client';
import { CLOSED_TASK_STATUSES, overdueTaskWhere, taskDaysOverdue } from '../task/task-overdue.rules';
import { TEAM_REQUEST_WHERE } from '../task/agency-team-request.rules';

const DAY = 86_400_000;
const keyOf = (d: Date) => d.toISOString().slice(0, 10);

export interface BoardTask {
  id: string;
  status: string;
  dueDate: Date | null;
  carryCount: number | null;
  doneAt: Date | null;
  createdAt: Date;
}

/** The day a task was first due, 'YYYY-MM-DD'. */
export function firstDueDay(t: { dueDate?: Date | null; carryCount?: number | null }): string | null {
  return t.dueDate ? keyOf(new Date(t.dueDate.getTime() - Math.max(0, t.carryCount ?? 0) * DAY)) : null;
}

/** Days asked for; either end may be open. */
export interface DaySpan { from?: string; to?: string }
export const inDays = (day: string | null, s: DaySpan) =>
  !s.from && !s.to ? true : !!day && (!s.from || day >= s.from) && (!s.to || day <= s.to);

/**
 * What the database can say about those days: it keeps every task `inDays` wants, and a few more. A
 * late task carries a later date than the one it was first due on, so its end is left open.
 */
export function dueWhere(range: { gte?: Date; lt?: Date }): Prisma.TaskWhereInput {
  return {
    OR: [
      { carryCount: 0, dueDate: range },
      { carryCount: { gt: 0 }, dueDate: range.gte ? { gte: range.gte } : { not: null } },
    ],
  };
}

// ── The filters of the list ─────────────────────────────────────────────────

export const BOARD_FILTERS = ['all', 'today', 'overdue', 'waiting', 'open', 'awaiting', 'done', 'requests'] as const;
export type BoardFilter = (typeof BOARD_FILTERS)[number];
export const isBoardFilter = (v: string): v is BoardFilter => (BOARD_FILTERS as readonly string[]).includes(v);

/** The filter as the database can narrow it; `inFilter` then decides today and overdue. */
export function filterWhere(filter: BoardFilter): Prisma.TaskWhereInput {
  switch (filter) {
    case 'waiting': return { status: 'waiting' };
    case 'awaiting': return { status: 'submitted' };
    case 'done': return { status: 'done' };
    case 'today': case 'overdue': case 'open': return { status: { notIn: [...CLOSED_TASK_STATUSES] } };
    case 'requests': return { AND: [{ status: { not: 'cancelled' } }, TEAM_REQUEST_WHERE] };
    default: return { status: { not: 'cancelled' } };
  }
}

/** The same meaning as the numbers on Home and Team: today is fresh work for today, not a late task moved onto it. */
export function inFilter(t: BoardTask, filter: BoardFilter, today: string): boolean {
  const late = taskDaysOverdue(t, today) > 0;
  if (filter === 'overdue') return late;
  if (filter === 'today') return !late && !!t.dueDate && keyOf(t.dueDate) === today;
  return true;
}

// ── Order ───────────────────────────────────────────────────────────────────

/** What is late first, the longest on top; then what is due next; then no date; then the newest finished. */
export function boardOrder(today: string) {
  const rank = (t: BoardTask) => (t.status === 'done' || t.status === 'cancelled' ? 3 : taskDaysOverdue(t, today) > 0 ? 0 : t.dueDate ? 1 : 2);
  return (a: BoardTask, b: BoardTask) => {
    const r = rank(a);
    if (r !== rank(b)) return r - rank(b);
    const by = r === 0 ? taskDaysOverdue(b, today) - taskDaysOverdue(a, today)
      : r === 1 ? a.dueDate!.getTime() - b.dueDate!.getTime()
        : r === 2 ? b.createdAt.getTime() - a.createdAt.getTime()
          : (b.doneAt ?? b.createdAt).getTime() - (a.doneAt ?? a.createdAt).getTime();
    return by || a.id.localeCompare(b.id);
  };
}

// ── Pipeline ────────────────────────────────────────────────────────────────

/** `overdue` is an older status, for work nobody started: it stands in the first column with its delay. */
export const PIPELINE = [
  { key: 'pending', label: 'Not started', statuses: ['pending', 'overdue'] },
  { key: 'in_progress', label: 'In progress', statuses: ['in_progress'] },
  { key: 'waiting', label: 'Waiting for info', statuses: ['waiting'] },
  { key: 'submitted', label: 'Waiting for approval', statuses: ['submitted'] },
  { key: 'done', label: 'Completed', statuses: ['done'] },
] as const;

export const columnOf = (status: string) => PIPELINE.find((c) => (c.statuses as readonly string[]).includes(status))?.key ?? null;

// ── Search ──────────────────────────────────────────────────────────────────

/** Words on a row that are not stored as text. */
const STATUS_WORDS: Record<string, string> = {
  pending: 'not started', in_progress: 'in progress', waiting: 'waiting for info', submitted: 'waiting for approval',
  done: 'completed', overdue: 'not started overdue',
};
const PRIORITY_WORDS: Record<string, string> = { urgent: 'urgent', high: 'important' };
const keysWith = (words: Record<string, string>, w: string) => Object.keys(words).filter((k) => words[k].includes(w));

export interface WordHits {
  employeeIds: string[];
  userIds: string[];
  /** Tasks with the word in a comment or in the report handed in. */
  taskIds: string[];
}

/**
 * One word of a search, looked for in everything the row shows. A search is one of these per word,
 * all of them inside an `AND`, next to the rules on who may see the task.
 */
export function taskWordWhere(word: string, hits: WordHits, today: string): Prisma.TaskWhereInput {
  const w = word.toLowerCase();
  const has = { contains: word, mode: 'insensitive' as const };
  const statuses = keysWith(STATUS_WORDS, w);
  const priorities = keysWith(PRIORITY_WORDS, w);
  const people = [...hits.employeeIds, ...hits.userIds];
  return {
    OR: [
      { title: has }, { description: has }, { customerName: has }, { projectName: has }, { unitNo: has },
      { agency: { name: has } },
      ...(hits.employeeIds.length ? [{ assignedToId: { in: hits.employeeIds } }, { assigneeIds: { hasSome: hits.employeeIds } }] : []),
      // a user id or an employee id, depending on the page that made the task
      ...(people.length ? [{ createdById: { in: people } }] : []),
      ...(hits.taskIds.length ? [{ id: { in: hits.taskIds } }] : []),
      ...(statuses.length ? [{ status: { in: statuses as never } }] : []),
      ...(priorities.length ? [{ priority: { in: priorities as never } }] : []),
      ...(w.length > 2 && ['delayed', 'overdue'].some((x) => x.includes(w)) ? [overdueTaskWhere(today)] : []),
      ...('agency request'.includes(w) ? [TEAM_REQUEST_WHERE] : []),
      ...('private'.includes(w) ? [{ privateOwnerId: { not: null } }] : []),
    ],
  };
}

/**
 * The people a whole search names (owner, 2026-12-10, on All tasks: "if I choose a person or search,
 * it needs to show only the tasks of that person; now it shows all tasks").
 *
 * Read word by word, a name also found the tasks that person only GAVE to somebody else, and every
 * task whose title, comment or report mentions it - a list that reads as "everybody's". So when every
 * word of the search is a whole word of one person's name or nickname, or their staff code, the search
 * IS that person: their tasks, as the faces beside the list choose them (task-people.rules.ts). Two
 * people answering the same words (two Anns) are both kept.
 *
 * Whole words only, so that "call" still finds the calls and not Callum, and their position is not
 * read: "sales" names a job, not a person. Anything else typed with the name ("ann lagoon") is the
 * ordinary search, word by word, as before.
 */
export function namedPeople(
  staff: { employeeId: string | null; name: string; nickname: string | null; code: string | null }[], words: string[],
): string[] {
  if (!words.length) return [];
  const wordsOf = (p: (typeof staff)[number]) => new Set([
    ...`${p.name} ${p.nickname ?? ''}`.toLowerCase().split(/[\s.,()/_-]+/), (p.code ?? '').toLowerCase(),
  ].filter(Boolean));
  return [...new Set(staff
    .filter((p) => !!p.employeeId && words.every((w) => wordsOf(p).has(w.toLowerCase())))
    .map((p) => p.employeeId as string))];
}

/** A word for ILIKE, its own % and _ taken literally. */
export const likeWord = (word: string) => `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// ── What was written on it ──────────────────────────────────────────────────

/** The boxes of the report handed in with a task that hold words. Searched and shown alike. */
export const REPORT_BOXES = [
  ['discussionSummary', 'Summary'], ['customerFeedback', 'Customer feedback'], ['visitResult', 'Result'], ['managerComment', 'Manager'],
] as const;

export function taskReportText(report: unknown): string | null {
  if (!report || typeof report !== 'object') return null;
  const lines = REPORT_BOXES.flatMap(([key, label]) => {
    const v = (report as Record<string, unknown>)[key];
    return typeof v === 'string' && v.trim() ? [`${label}: ${v.trim()}`] : [];
  });
  return lines.length ? lines.join('\n') : null;
}

export interface LastWritten { kind: 'comment' | 'report'; text: string; at: Date | null; byId: string | null; byName: string | null; byPhoto: string | null }

/** The newest of the two: somebody's comment, or the report handed in. */
export function lastWritten(comment: LastWritten | null, report: LastWritten | null): LastWritten | null {
  if (!comment || !report) return comment ?? report;
  return (report.at?.getTime() ?? 0) >= (comment.at?.getTime() ?? 0) ? report : comment;
}
