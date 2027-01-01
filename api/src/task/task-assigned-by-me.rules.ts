import type { Prisma } from '@prisma/client';
import { isTaskOpen, taskDaysOverdue, type OverdueTaskFields } from './task-overdue.rules';
import { onAnyTaskWhere, peopleOnTask } from './task-people.rules';

/**
 * "Assigned by me" (owner, 2027-01-01): "another category - the tasks I added for other people. I can
 * choose all or one by one, I can see which people I assigned, and what status each one is at, so I
 * can control from here whether they follow it or not."
 *
 * ── Which tasks ────────────────────────────────────────────────────────────
 *
 * Every task I made for somebody else (the owner's choice, 2027-01-01):
 *   + Add Task on My Day & Tasks       POST /tasks              createdById = my EMPLOYEE id
 *   Management -> Assign               POST /management/tasks   createdById = my USER id
 *   a request about an agency I sent   createTeamRequest        createdById = my EMPLOYEE id
 * so `createdById` is matched against BOTH of my ids - it holds one kind or the other, with no
 * relation to say which (the same rule as task-sight.ts and ManagementService.loadCreators).
 *
 * Left out:
 *   - what the system or the AI made (`type` auto | ai): nobody handed that work to anyone;
 *   - a task whose only person is me: I did not give it to anybody.
 * A task I share with others (me + Ben) is in: Ben was given work.
 *
 * ── Counting ───────────────────────────────────────────────────────────────
 *
 * A shared task has ONE status for everybody on it. In the person chips it counts once for each
 * person on it (it is in each one's list); in the totals it counts once. `late` is part of `open`,
 * never extra (task-overdue.rules.ts), and a cancelled task is in neither.
 *
 * Pure rules; AssignedByMeService and TaskService.summary read the same `where`.
 */

/** Who is asking: their login and, when they have one, their employee record. */
export interface Assigner {
  userId: string;
  employeeId: string | null;
}

/** Both of my ids, each once: `createdById` holds one or the other. */
export function assignerIds(me: Assigner): string[] {
  return [...new Set([me.employeeId, me.userId].filter((x): x is string => !!x))];
}

/** The task kinds a person hands out. `auto` and `ai` are the system's. */
export const ASSIGNED_TYPES = ['manual'] as const;

/**
 * Every task I made for somebody else, as a `where`. It carries its own AND, so put it beside the
 * scope and the private-task rule, never in place of them: this only ever narrows.
 */
export function assignedByMeWhere(me: Assigner): Prisma.TaskWhereInput {
  const and: Prisma.TaskWhereInput[] = [
    { createdById: { in: assignerIds(me) } },
    { type: { in: [...ASSIGNED_TYPES] } },
  ];
  // "only me": I lead it and nobody else is on it. Without an employee record I am on no task.
  if (me.employeeId) {
    and.push({
      NOT: { assignedToId: me.employeeId, OR: [{ assigneeIds: { isEmpty: true } }, { assigneeIds: { equals: [me.employeeId] } }] },
    });
  }
  return { AND: and };
}

export interface AssignedTaskFacts {
  createdById?: string | null;
  type?: string | null;
  assignedToId?: string | null;
  assigneeIds?: string[] | null;
}

/** The people I gave this task to: everybody on it but me, the lead first. */
export function othersOn(t: AssignedTaskFacts, me: Assigner): string[] {
  return peopleOnTask(t).filter((id) => id !== me.employeeId);
}

/** The same rule as `assignedByMeWhere`, for one task already read. */
export function isAssignedByMe(me: Assigner, t: AssignedTaskFacts): boolean {
  if (!t.createdById || !assignerIds(me).includes(t.createdById)) return false;
  if (!(ASSIGNED_TYPES as readonly string[]).includes(t.type ?? '')) return false;
  return othersOn(t, me).length > 0;
}

/** At most this many people can be chosen at once. */
export const MAX_PEOPLE = 100;

/**
 * `?people=e1,e2` from the address: employee ids, each once, in the order given. Anything that is not
 * an id is dropped. It can only ever NARROW a list: it is put in an AND beside everything else.
 */
export function readPeople(raw: unknown): string[] {
  if (raw == null) return [];
  const parts = (Array.isArray(raw) ? raw : [raw]).flatMap((s) => (typeof s === 'string' ? s.split(',') : []));
  return [...new Set(parts.map((s) => s.trim()).filter((s) => /^[A-Za-z0-9_-]{1,64}$/.test(s)))].slice(0, MAX_PEOPLE);
}

/** The tasks any of these people is on, or nothing to add when none is chosen. */
export function peopleWhere(ids: string[]): Prisma.TaskWhereInput | null {
  return ids.length ? onAnyTaskWhere(ids) : null;
}

/**
 * `?createdBy=` takes one value, `me`. Anything else is refused rather than ignored: ignoring it would
 * answer a question about somebody else's tasks with a count of every task this person may see.
 */
export const CREATED_BY_ONLY_ME = "createdBy takes only 'me'";
export function readCreatedBy(raw: unknown): { me: boolean; error?: string } {
  if (raw == null || raw === '') return { me: false };
  if (raw === 'me') return { me: true };
  return { me: false, error: CREATED_BY_ONLY_ME };
}

/** The status choices of the tab. '' = everything but cancelled, the default. */
export const ASSIGNED_STATUSES = ['', 'open', 'pending', 'in_progress', 'late', 'done', 'cancelled', 'all'] as const;
export type AssignedStatus = (typeof ASSIGNED_STATUSES)[number];
export function readAssignedStatus(raw: unknown): AssignedStatus | null {
  const s = typeof raw === 'string' ? raw : raw == null ? '' : null;
  return s !== null && (ASSIGNED_STATUSES as readonly string[]).includes(s) ? (s as AssignedStatus) : null;
}

type StatusFacts = OverdueTaskFields & { status: string };

export function matchesAssignedStatus(t: StatusFacts, status: AssignedStatus, today: string | Date): boolean {
  switch (status) {
    case '': return t.status !== 'cancelled';
    case 'all': return true;
    case 'open': return isTaskOpen(t.status);
    case 'late': return taskDaysOverdue(t, today) > 0;
    default: return t.status === status;
  }
}

export interface Counts { open: number; late: number; done: number; cancelled: number }
export interface PersonCounts extends Counts { employeeId: string }
export interface AssignedTotals extends Counts { pending: number; inProgress: number; waiting: number; total: number }

const zero = (): Counts => ({ open: 0, late: 0, done: 0, cancelled: 0 });

function add(c: Counts, t: StatusFacts, today: string | Date) {
  if (t.status === 'cancelled') c.cancelled += 1;
  else if (t.status === 'done') c.done += 1;
  else if (isTaskOpen(t.status)) {
    c.open += 1;
    if (taskDaysOverdue(t, today) > 0) c.late += 1;
  }
}

/**
 * The person chips and the totals. A shared task counts once for each person on it (me left out) and
 * once in the totals. `total` is every task but the cancelled ones: open + done.
 */
export function countAssigned<T extends StatusFacts & AssignedTaskFacts>(
  rows: T[], me: Assigner, today: string | Date,
): { people: PersonCounts[]; totals: AssignedTotals } {
  const per = new Map<string, Counts>();
  const totals: AssignedTotals = { ...zero(), pending: 0, inProgress: 0, waiting: 0, total: 0 };
  for (const t of rows) {
    add(totals, t, today);
    if (t.status === 'pending') totals.pending += 1;
    if (t.status === 'in_progress') totals.inProgress += 1;
    if (t.status === 'waiting' || t.status === 'submitted') totals.waiting += 1;
    for (const id of othersOn(t, me)) {
      if (!per.has(id)) per.set(id, zero());
      add(per.get(id)!, t, today);
    }
  }
  totals.total = totals.open + totals.done;
  // most open work first, then most late, then most done: who needs following up is on the left
  const people = [...per.entries()].map(([employeeId, c]) => ({ employeeId, ...c }))
    .sort((a, b) => b.open - a.open || b.late - a.late || b.done - a.done || a.employeeId.localeCompare(b.employeeId));
  return { people, totals };
}

interface OrderFacts extends StatusFacts { doneAt?: Date | string | null; updatedAt?: Date | string | null; createdAt?: Date | string | null }
const time = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : 0);

/**
 * Late first (most days late on top), then the rest of the open work by due day (undated last), then
 * what was finished, newest first; cancelled last.
 */
export function orderAssigned<T extends OrderFacts>(rows: T[], today: string | Date): T[] {
  const rank = (t: T) => (t.status === 'cancelled' ? 3 : t.status === 'done' ? 2 : taskDaysOverdue(t, today) > 0 ? 0 : 1);
  const due = (t: T) => (t.dueDate ? time(t.dueDate) : Number.MAX_SAFE_INTEGER);
  return [...rows].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r) return r;
    if (rank(a) === 0) return taskDaysOverdue(b, today) - taskDaysOverdue(a, today) || due(a) - due(b);
    if (rank(a) === 1) return due(a) - due(b) || time(b.createdAt) - time(a.createdAt);
    return time(b.doneAt ?? b.updatedAt) - time(a.doneAt ?? a.updatedAt);
  });
}

/** Something one of the people on a task did on it: wrote in its chat, or changed it. */
export interface UpdateMark { at: Date; byUserId: string; what: 'wrote' | 'changed' }

/**
 * When THEY last did something on the task - not me: my own reminder or my new due day is not their
 * answer. The newest mark written by one of the logins of the people I gave it to; null = nothing yet.
 */
export function theirLastUpdate(marks: UpdateMark[], theirLogins: ReadonlySet<string>): UpdateMark | null {
  let best: UpdateMark | null = null;
  for (const m of marks) {
    if (!theirLogins.has(m.byUserId)) continue;
    if (!best || m.at.getTime() > best.at.getTime()) best = m;
  }
  return best;
}

/** The longest list the tab draws at once; the counts above it are of everything found. */
export const ASSIGNED_LIST_MAX = 300;
/** Tasks read for the counts. Far above what one person hands out; the page says when it is reached. */
export const ASSIGNED_COUNT_MAX = 5000;
