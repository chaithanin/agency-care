/**
 * A request about an agency, sent to one or more staff - "New request" on Agency Approvals (owner,
 * 2026-12-08: "when we add new request the request disappears ... we need to be able to see all the
 * list of the request and see the status if it is done or pending, show the request in tasks, and
 * also in agency request"). Pure rules: no Prisma client, no Nest.
 *
 * The request has no table of its own. It IS the tasks it opened, one per person, so each person
 * finishes theirs and everybody sees who has not. Until 2026-12-08 nothing on those tasks said they
 * were a request, so no page could list them. Now each carries the pair every linked task carries:
 *
 *   sourceType  agency_team_request
 *   sourceId    <request id>:<employee id>      (unique together: one task per person per request)
 *
 * The source is PLAIN (task-link.rules.ts): it only says where the task came from, and the task
 * closes like any other.
 *
 * ── Requests made before the mark ────────────────────────────────────────────
 *
 * No record is rewritten. They are recognised when read: a hand-made task about an agency, with no
 * other origin, made between the day the button appeared and the release of this change. Tasks of
 * one request were made seconds apart by the same person with the same title, which is how they are
 * put back together. (Production on 2026-12-08: exactly one such task, the request the owner meant.)
 */
import type { Prisma } from '@prisma/client';
import { AGENCY_TEAM_REQUEST_SOURCE } from '../task-link/task-link.rules';
import { taskDaysOverdue } from './task-overdue.rules';

export { AGENCY_TEAM_REQUEST_SOURCE };

/** The button appeared on 2026-11-26; pages left open over this release stop sending unmarked ones by the second date. */
export const UNMARKED_FROM = new Date('2026-11-26T00:00:00+07:00');
export const UNMARKED_UNTIL = new Date('2026-12-15T00:00:00+07:00');

export const teamRequestSource = (requestId: string, employeeId: string) => ({
  sourceType: AGENCY_TEAM_REQUEST_SOURCE, sourceId: `${requestId}:${employeeId}`,
});

/** Every task that belongs to a request, as a Prisma filter. It is one `OR`: put it inside an `AND`. */
export const TEAM_REQUEST_WHERE = {
  OR: [
    { sourceType: AGENCY_TEAM_REQUEST_SOURCE },
    {
      sourceType: null, type: 'manual', agencyId: { not: null }, isRecurring: false,
      visitPlanId: null, dealId: null, customerLeadId: null, depositId: null, onboardingId: null,
      workflowInstanceId: null, helpRequestId: null,
      createdAt: { gte: UNMARKED_FROM, lt: UNMARKED_UNTIL },
    },
  ],
} satisfies Prisma.TaskWhereInput;

export interface TeamRequestTask {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  type?: string | null;
  tag?: string | null;
  priority?: string | null;
  dueDate?: Date | null;
  carryCount?: number | null;
  createdAt: Date;
  doneAt?: Date | null;
  reason?: string | null;
  createdById?: string | null;
  assignedToId: string;
  assigneeIds?: string[] | null;
  sourceType?: string | null;
  sourceId?: string | null;
  isRecurring?: boolean | null;
  agencyId?: string | null;
  visitPlanId?: string | null;
  dealId?: string | null;
  customerLeadId?: string | null;
  depositId?: string | null;
  onboardingId?: string | null;
  workflowInstanceId?: string | null;
  helpRequestId?: string | null;
}

/** TEAM_REQUEST_WHERE for a task already in hand. */
export function isTeamRequestTask(t: TeamRequestTask): boolean {
  if (t.sourceType) return t.sourceType === AGENCY_TEAM_REQUEST_SOURCE;
  return t.type === 'manual' && !!t.agencyId && !t.isRecurring
    && !t.visitPlanId && !t.dealId && !t.customerLeadId && !t.depositId && !t.onboardingId
    && !t.workflowInstanceId && !t.helpRequestId
    && t.createdAt >= UNMARKED_FROM && t.createdAt < UNMARKED_UNTIL;
}

/** Unmarked tasks of one request were sent in one go, with their files: a longer gap is another request. */
const SAME_SEND_MS = 10 * 60_000;

/** The tasks of each request together, by request id. Newest request first, its tasks oldest first. */
export function groupTeamRequests<T extends TeamRequestTask>(tasks: T[]): { id: string; tasks: T[] }[] {
  const out: { id: string; tasks: T[] }[] = [];
  const marked = new Map<string, { id: string; tasks: T[] }>();
  const lastLike = new Map<string, { id: string; tasks: T[] }>();
  const oldestFirst = [...tasks].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  for (const t of oldestFirst) {
    if (!isTeamRequestTask(t)) continue;
    const requestId = t.sourceType ? (t.sourceId ?? '').split(':')[0] : '';
    const like = JSON.stringify([t.agencyId, t.createdById ?? null, t.title]);
    let group = requestId ? marked.get(requestId) : lastLike.get(like);
    if (!requestId && group && t.createdAt.getTime() - group.tasks[group.tasks.length - 1].createdAt.getTime() > SAME_SEND_MS) group = undefined;
    if (group) { group.tasks.push(t); continue; }
    group = { id: requestId || t.id, tasks: [t] };
    out.push(group);
    if (requestId) marked.set(requestId, group); else lastLike.set(like, group);
  }
  return out.sort((a, b) => b.tasks[0].createdAt.getTime() - a.tasks[0].createdAt.getTime() || a.id.localeCompare(b.id));
}

export type TeamRequestStatus = 'pending' | 'in_progress' | 'done' | 'cancelled';

/**
 * Where the whole request stands. Somebody who cannot do it (cancelled) does not hold the others up:
 * the request is done when everybody still on it is done, and cancelled when nobody is left on it.
 */
export function teamRequestStatus(statuses: string[]): TeamRequestStatus {
  const live = statuses.filter((s) => s !== 'cancelled');
  if (!live.length) return 'cancelled';
  if (live.every((s) => s === 'done')) return 'done';
  return live.every((s) => s === 'pending' || s === 'overdue') ? 'pending' : 'in_progress';
}

/** The numbers and dates of one request, from its tasks. */
export function teamRequestProgress(tasks: TeamRequestTask[], today: string | Date) {
  const live = tasks.filter((t) => t.status !== 'cancelled');
  const open = live.filter((t) => t.status !== 'done');
  // what is still to come: the earliest date somebody has yet to meet
  const dates = (open.length ? open : tasks).map((t) => t.dueDate).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime());
  return {
    status: teamRequestStatus(tasks.map((t) => t.status)),
    done: live.length - open.length,
    total: live.length,
    dueDate: dates[0] ?? null,
    overdueDays: Math.max(0, ...open.map((t) => taskDaysOverdue(t, today))),
  };
}
