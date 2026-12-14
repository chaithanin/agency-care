import type { PrismaService } from '../prisma/prisma.service';
import { CustomerSightService } from '../common/customer-sight';
import { WorkVisibilityService, type EmployeeHolder } from '../common/work-visibility';
import type { RoleHolder } from '../common/role-access';
import { isExternalRole, planAccess, type PlanForAccess, type VisitActor } from './visit-access';

/**
 * The team step of the visit rule, for every place that asks it (owner, 2026-12-10: the leader set on
 * a team works on that team's plans, whatever their role).
 *
 * visit-access.ts is pure and takes the team as `ledEmployeeIds`. Reading that team needs the
 * database, and the visit page, its files panel and its conversation each did it - or did not.
 * The page did. The files panel and the conversation never passed the team, so a team leader opened
 * a member's plan and was then refused its files and its chat. That refusal is the same drift
 * visit-access.ts was written to end. This file is the one way to read the team, so the callers
 * cannot disagree about it again.
 */

/** A sight service for a caller that does not have one injected: the specs build these services by hand. */
export function sightServiceFor(prisma: PrismaService): CustomerSightService {
  return new CustomerSightService(prisma, new WorkVisibilityService(prisma));
}

/**
 * The employees of the teams this person LEADS (Team.leaderId), themselves included. Empty when they
 * lead none, and for management, who see every plan without one. Deals are not read: a team is
 * people, not customers.
 */
export async function ledEmployeeIdsOf(sights: CustomerSightService, user: RoleHolder & EmployeeHolder): Promise<string[]> {
  const s = await sights.sightFor(user, { deals: false });
  return !s.all && s.teamIds.length ? s.employeeIds : [];
}

/**
 * Does leading a team open this plan when the person's own claim did not? Ask it only after
 * `planAccess` without the team has said no, so the usual request, a person's own plan, costs no
 * team read. `led` is called at most once here. A caller that checks many plans for one person
 * passes a loader that remembers the answer.
 */
export async function teamOpensPlan(
  actor: VisitActor, plan: PlanForAccess, mode: 'read' | 'write', led: () => Promise<readonly string[]>,
): Promise<boolean> {
  // An agency account is refused before any team counts, and a plan with no owner is in no team.
  if (isExternalRole(actor.role) || !plan.employeeId) return false;
  const access = planAccess({ ...actor, ledEmployeeIds: await led() }, plan);
  return mode === 'read' ? access.read : access.write;
}
