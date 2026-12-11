import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { RequestUser } from '../common/current-user.decorator';
import { CustomerSightService } from '../common/customer-sight';
import { WorkVisibilityService, workVisibility } from '../common/work-visibility';
import { TEAM_REQUEST_WHERE, TeamRequestTask, isTeamRequestTask } from './agency-team-request.rules';

/**
 * Whose tasks a person sees — the list's rule, `GET /tasks/:id`'s and the calendar's (2026-12-10).
 *
 * ── What was wrong ─────────────────────────────────────────────────────────
 *
 * The list scoped two roles by name — `sales` and `closer` — and let every other role fall through
 * to every task in the company, with its customer and its agency: staff, read_only, hr, marketing,
 * support. The owner's rule of 2026-12-10 ("every seller can only see this customer and agency
 * list") leaves only managers unscoped, so the fall-through is gone.
 *
 * ── The rule ───────────────────────────────────────────────────────────────
 *
 *   manager, super_admin, admin   every task (unchanged)
 *   sales                         the tasks they are on (unchanged)
 *   closer                        the tasks they are on, and the agency requests they sent
 *                                 (owner, 2026-12-08). The closer ROLE no longer opens a team.
 *   every other role              the tasks they are on, and the ones they assigned to somebody
 *                                 (HR, Marketing and Support hand out work and must see it again)
 *   + the leader set on a team    that team's tasks too, whatever their role (Team.leaderId, read
 *                                 through the shared sight — common/customer-sight.ts)
 *
 * Private tasks are a separate rule (`task-private.rules.ts`) and are applied beside this one.
 */
export interface TaskScope {
  /** The caller's employee id; null for an account with no employee record. */
  me: string | null;
  userId: string;
  /** Teams this person leads (Team.leaderId). Empty for everybody else. */
  ledTeamIds: string[];
  /** The tasks they assigned to others count as theirs. Every role but sales. */
  created: boolean;
  /** The agency requests they sent count as theirs: a closer, or a team lead. */
  asked: boolean;
}

/** The roles that see every task. */
const MANAGEMENT = ['manager', 'super_admin', 'admin'];

/**
 * This person's task scope, or `null` for management. `requireEmployee` keeps the list's old answer
 * for a salesperson or closer with no employee record (a 403); the calendar passes `false` and gets
 * an empty scope instead.
 */
export async function taskScopeFor(
  prisma: PrismaService,
  user: RequestUser,
  opts: { requireEmployee?: boolean; sights?: CustomerSightService } = {},
): Promise<TaskScope | null> {
  if (MANAGEMENT.includes(user.role) || workVisibility(user) === 'company') return null;
  const emp = await prisma.employee.findUnique({ where: { userId: user.id }, select: { id: true } }).catch(() => null);
  const role = user.role as string;
  if (!emp && opts.requireEmployee !== false && (role === 'sales' || role === 'closer')) {
    throw new ForbiddenException('Employee record not found');
  }
  let ledTeamIds: string[] = [];
  if (emp) {
    const sights = opts.sights ?? new CustomerSightService(prisma, new WorkVisibilityService(prisma));
    const s = await sights.sightFor({ ...user, employeeId: emp.id }, { deals: false });
    ledTeamIds = s.all ? [] : s.teamIds;
  }
  return {
    me: emp?.id ?? null,
    userId: user.id,
    ledTeamIds,
    created: role !== 'sales',
    asked: role === 'closer' || ledTeamIds.length > 0,
  };
}

/** The scope as a `where`. Put it in an AND, so a filter's OR cannot replace it. */
export function taskScopeWhere(s: TaskScope): Prisma.TaskWhereInput {
  const or: Prisma.TaskWhereInput[] = [];
  if (s.me) or.push({ assignedToId: s.me }, { assigneeIds: { has: s.me } });
  if (s.ledTeamIds.length) or.push({ assignedTo: { teamId: { in: s.ledTeamIds } } });
  const mine = [s.me, s.userId].filter((x): x is string => !!x);
  if (s.created) or.push({ createdById: { in: mine } });
  if (s.asked && s.me) or.push({ createdById: s.me, AND: [TEAM_REQUEST_WHERE as Prisma.TaskWhereInput] });
  // nobody to match: an empty `in` matches nothing, which is the safe answer
  return or.length ? { OR: or } : { id: { in: [] } };
}

/** The same rule for one task already read. */
export function canSeeTask(s: TaskScope, task: TeamRequestTask & { assignedTo?: { teamId?: string | null } | null }): boolean {
  if (s.me && (task.assignedToId === s.me || (task.assigneeIds ?? []).includes(s.me))) return true;
  const team = task.assignedTo?.teamId;
  if (team && s.ledTeamIds.includes(team)) return true;
  const by = task.createdById;
  if (s.created && by && (by === s.me || by === s.userId)) return true;
  return s.asked && !!s.me && by === s.me && isTeamRequestTask(task);
}
