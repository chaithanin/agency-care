/**
 * Who handed out the work on a Home feed card (owner, 2026-12-15: each task or activity card should
 * show who assigned it, or that it was auto-assigned). The cards showed only the person doing it.
 *
 * Read only from what the records already keep; nothing is guessed:
 *
 *   a task       `type` says how it was made: `ai` (the AI planner), `auto` (made by the system:
 *                a deal's follow-up, a meeting reminder, a request's task ...), or `manual`. A manual
 *                task names its maker in `createdById`, a User id or an Employee id depending on the
 *                screen that made it (task-private.rules.ts). No maker on a manual task: nothing.
 *   a plan       the same answer as the Visits page's "Planned by" (office-visit/visit-photos.rules.ts
 *   (and its     plannedByOf): `visit_plans.created_by_id` (2026-12-12 on), else the user on the plan's
 *   report and   History "create" row, else "System" for the plans the generators write (yearly
 *   check-in)    auto-assign, the AI auto-plan). Anything else - most plans made before 12 December -
 *                says nothing rather than a guess.
 *
 * Somebody who handed the work to themselves reads "Self-assigned". A maker whose name can no longer
 * be found (the account is gone) says nothing too: an id is not a name.
 */
import { plannedByOf } from '../office-visit/visit-photos.rules';

export type AssignedHow = 'person' | 'self' | 'auto' | 'ai';

export interface AssignedBy {
  how: AssignedHow;
  /** The words on the card: "Assigned by Somchai", "Self-assigned", "Auto-assigned", "Assigned by AI". */
  label: string;
  /** The person, when it was one. */
  name: string | null;
  photo: string | null;
}

/** A person by any id they are kept under (User or Employee): their name and face. */
export interface Face { name: string; photoUrl: string | null }

const AUTO: AssignedBy = { how: 'auto', label: 'Auto-assigned', name: null, photo: null };
const AI: AssignedBy = { how: 'ai', label: 'Assigned by AI', name: null, photo: null };

function byPerson(id: string, self: boolean, who: ReadonlyMap<string, Face>): AssignedBy | null {
  if (self) return { how: 'self', label: 'Self-assigned', name: who.get(id)?.name ?? null, photo: who.get(id)?.photoUrl ?? null };
  const face = who.get(id);
  if (!face?.name?.trim()) return null;
  return { how: 'person', label: `Assigned by ${face.name.trim()}`, name: face.name.trim(), photo: face.photoUrl ?? null };
}

export interface TaskAssignFacts {
  type?: string | null;
  createdById?: string | null;
  /** The lead person on it: an Employee id. */
  assignedToId?: string | null;
  /** That person's User id, when they have a login. */
  assigneeUserId?: string | null;
}

export function taskAssignedBy(t: TaskAssignFacts, who: ReadonlyMap<string, Face>): AssignedBy | null {
  if (t.type === 'ai') return AI;
  if (t.type === 'auto') return AUTO;
  const by = t.createdById?.trim();
  if (!by) return null;
  const self = by === t.assignedToId || (!!t.assigneeUserId && by === t.assigneeUserId);
  return byPerson(by, self, who);
}

export interface PlanAssignFacts {
  createdById?: string | null;
  note?: string | null;
  /** The plan owner's User id, when they have a login. */
  ownerUserId?: string | null;
}

/** `historyUserId`: the user on the plan's History "create" row, read only for a plan with no `createdById`. */
export function planAssignedBy(p: PlanAssignFacts, historyUserId: string | null | undefined, who: ReadonlyMap<string, Face>): AssignedBy | null {
  const b = plannedByOf(p, historyUserId);
  if (!b) return null;
  if (b.kind === 'system') return AUTO;
  return byPerson(b.userId, !!p.ownerUserId && b.userId === p.ownerUserId, who);
}

/** What the feed must look up to answer for one card; kept on the card until it is answered. */
export type AssignSource =
  | ({ kind: 'task' } & TaskAssignFacts)
  | ({ kind: 'plan'; planId: string } & PlanAssignFacts);

/** The ids to resolve to names: every task maker, and every plan maker the plan itself names. */
export function assignPeopleIds(sources: AssignSource[], history: ReadonlyMap<string, string>): string[] {
  const ids = new Set<string>();
  for (const s of sources) {
    if (s.kind === 'task') {
      if (s.type !== 'ai' && s.type !== 'auto' && s.createdById) ids.add(s.createdById);
    } else {
      const id = s.createdById || history.get(s.planId);
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

/** The plans whose maker only their History can tell: no `createdById` on the plan. */
export const plansNeedingHistory = (sources: AssignSource[]): string[] =>
  [...new Set(sources.flatMap((s) => (s.kind === 'plan' && !s.createdById ? [s.planId] : [])))];

export function assignedByOf(s: AssignSource, history: ReadonlyMap<string, string>, who: ReadonlyMap<string, Face>): AssignedBy | null {
  return s.kind === 'task' ? taskAssignedBy(s, who) : planAssignedBy(s, history.get(s.planId), who);
}
