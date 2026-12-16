/**
 * A main task with titled sub-tasks (owner, 2026-12-15, feedback #12).
 *
 * A workflow runs its steps one after another: a step's task is created when the previous one is
 * done, on a day counted from then, for the staff tagged on the workflow. A main task is the other
 * way round: every sub-task is created at once, each on its OWN date (and time, if given) for its
 * OWN person, so each one sits in that person's My Day, calendars and reminders from the start.
 *
 * Nothing new is stored: a main task is a WorkflowInstance (its name is the main task's title) and
 * its sub-tasks are its steps, kept in the same `steps` JSON with three more fields each:
 *
 *   dueDate     'YYYY-MM-DD', the day the sub-task is for (Bangkok calendar day)
 *   dueTime     'HH:mm', optional, Bangkok wall clock; the person is rung then (Task.dueTime)
 *   assigneeId  the EMPLOYEE id of the person doing it
 *
 * A workflow is a main task when EVERY step carries a date and a person. Only the `subtasks` field
 * of the start request writes them: a template and the old `steps` field have the three fields
 * taken off (`withoutSubtaskFields`), so a workflow started the old way can never become one by
 * accident and runs exactly as before. Pure: no Prisma, no Nest.
 */

import { fmtDate } from '../notification/notify-templates';

export const SUBTASK_MAX = 30;
export const SUBTASK_TITLE_MAX = 200;
export const SUBTASK_DESCRIPTION_MAX = 2000;
export const SUBTASK_PRIORITIES = ['urgent', 'high', 'medium', 'follow_up', 'low'] as const;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Acting as sales, a person gives sub-tasks only to themselves (owner, 2026-12-16) - the rule of every
 * task, `assignsOthersAsSales` in task/task-people.rules.ts. Managers, admins, super admins and
 * closers may give them to anyone, as they may any task. A workflow run step by step is not affected.
 */
export const SUBTASKS_SELF_ONLY = 'Sales can only give sub-tasks to themselves. Choose yourself as the person of every sub-task.';

/** The step fields only a sub-task has. */
export const SUBTASK_FIELDS = ['dueDate', 'dueTime', 'assigneeId'] as const;

export interface SubtaskStep {
  title: string;
  dueDate: string;
  dueTime?: string;
  assigneeId: string;
  tag?: string;
  description?: string;
  priority?: string;
}

/** A calendar day that exists: 2026-02-30 is not one. */
export function isRealDay(v: unknown): v is string {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export const isClockTime = (v: unknown): v is string => typeof v === 'string' && TIME_RE.test(v);

/** Is this step a sub-task: its own day and its own person. */
export function isSubtaskStep(step: unknown): boolean {
  const s = step as Partial<SubtaskStep> | null | undefined;
  return !!s && typeof s.assigneeId === 'string' && !!s.assigneeId && isRealDay(s.dueDate);
}

/** A main task: every step is a sub-task. A workflow with no steps, or any step without both, is not. */
export function isSubtaskPlan(steps: unknown): boolean {
  return Array.isArray(steps) && steps.length > 0 && steps.every(isSubtaskStep);
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/**
 * The sub-tasks of a start request, checked and cleaned, or the first thing wrong with them in words
 * the person can act on. `today` is the Bangkok calendar day: a sub-task may be for today or later.
 */
export function readSubtasks(input: unknown, today: string): { steps: SubtaskStep[]; error?: undefined } | { steps?: undefined; error: string } {
  if (!Array.isArray(input) || !input.length) return { error: 'Add at least one sub-task' };
  if (input.length > SUBTASK_MAX) return { error: `A main task can have up to ${SUBTASK_MAX} sub-tasks` };
  const steps: SubtaskStep[] = [];
  for (let i = 0; i < input.length; i++) {
    const raw = (input[i] ?? {}) as Record<string, unknown>;
    const n = `Sub-task ${i + 1}`;
    const title = str(raw.title);
    if (!title) return { error: `${n} needs a title` };
    if (title.length > SUBTASK_TITLE_MAX) return { error: `${n}: the title can be up to ${SUBTASK_TITLE_MAX} characters` };
    const dueDate = str(raw.dueDate);
    if (!dueDate) return { error: `${n} ("${title}") needs a date` };
    if (!isRealDay(dueDate)) return { error: `${n} ("${title}"): the date is not a real day` };
    if (dueDate < today) return { error: `${n} ("${title}"): the date cannot be in the past` };
    const dueTime = str(raw.dueTime);
    if (dueTime && !isClockTime(dueTime)) return { error: `${n} ("${title}"): the time must be HH:mm` };
    const assigneeId = str(raw.assigneeId);
    if (!assigneeId) return { error: `${n} ("${title}") needs a person` };
    const description = str(raw.description);
    if (description.length > SUBTASK_DESCRIPTION_MAX) return { error: `${n}: the description can be up to ${SUBTASK_DESCRIPTION_MAX} characters` };
    const priority = str(raw.priority);
    if (priority && !(SUBTASK_PRIORITIES as readonly string[]).includes(priority)) return { error: `${n}: unknown priority` };
    const tag = str(raw.tag);
    steps.push({
      title, dueDate, assigneeId,
      ...(dueTime ? { dueTime } : {}),
      ...(tag ? { tag } : {}),
      ...(description ? { description } : {}),
      ...(priority ? { priority } : {}),
    });
  }
  return { steps };
}

/**
 * A step with the sub-task fields taken off. A template names no person and no day, and the old
 * `steps` field of a start request never made sub-tasks - see the header.
 */
export function withoutSubtaskFields<T extends object>(step: T): T {
  const out = { ...(step as Record<string, unknown>) };
  for (const k of SUBTASK_FIELDS) delete out[k];
  return out as T;
}

const DAY_MS = 86_400_000;
const dayNumber = (ymd: string) => Math.round(new Date(`${ymd}T00:00:00.000Z`).getTime() / DAY_MS);

/**
 * A main task's sub-tasks as template steps ("Save as template"): nobody and no date on them, and
 * each one's distance in days from the one before (the first from the day the main task was made)
 * as its `offsetDays`, so running the template again keeps the same spacing. Never negative.
 */
export function subtasksAsTemplateSteps<T extends object>(steps: T[], startedOn: string): T[] {
  let prev = isRealDay(startedOn) ? startedOn : null;
  return steps.map((s) => {
    const due = (s as Partial<SubtaskStep>).dueDate;
    const offsetDays = prev && isRealDay(due) ? Math.max(0, dayNumber(due) - dayNumber(prev)) : 0;
    if (isRealDay(due)) prev = due;
    return { ...withoutSubtaskFields(s), offsetDays } as T;
  });
}

/**
 * Where a main task stands from its sub-tasks' statuses. A sub-task is finished when it is done or
 * cancelled; the main task is finished when all of them are - done if any was done, cancelled if
 * every one was cancelled.
 */
export function subtaskProgress(statuses: string[], total: number): { finished: number; status: 'active' | 'done' | 'cancelled' } {
  const done = statuses.filter((s) => s === 'done').length;
  const finished = done + statuses.filter((s) => s === 'cancelled').length;
  const all = total > 0 && finished >= total;
  return { finished: Math.min(finished, total), status: !all ? 'active' : done ? 'done' : 'cancelled' };
}

/** The line under a sub-task's notification: which main task, and when it is due ("20 Dec 2026 10:00"). */
export function subtaskNoticeBody(mainTitle: string, step: Pick<SubtaskStep, 'dueDate' | 'dueTime'>): string {
  return `Sub-task of "${mainTitle}" · due ${fmtDate(step.dueDate)}${step.dueTime ? ` ${step.dueTime}` : ''}`;
}
