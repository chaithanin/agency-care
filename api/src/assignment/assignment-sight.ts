import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { RoleHolder } from '../common/role-access';
import { WorkVisibilityService, type EmployeeHolder } from '../common/work-visibility';
import { agencySightWhere } from '../common/customer-sight';
import { sightService } from '../common/sight-ids';
import {
  ASSIGN_TAKEN, UNASSIGN_NOT_YOURS, agenciesRefused, agencyAssignable, assigneeRefusal, managesAssignments,
} from './assignment.rules';

/**
 * The checks of `assignment.rules.ts` against the database, for every route that writes an agency
 * assignment: `POST/DELETE /assignments` and `/auto-assign/apply|set-exact`. Each refuses before
 * anything is written, and does nothing for a manager.
 *
 * "Theirs to change" is the shared agency sight without the deals (common/customer-sight.ts,
 * `deals: false`) - the same question `PATCH /agencies/:id` asks.
 */

type Caller = RoleHolder & EmployeeHolder;
const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];

/** Of these agencies, the ids this person may change (assigned to them, or to the team they lead). */
async function agenciesTheyMayChange(prisma: PrismaService, user: Caller, agencyIds: string[]): Promise<Set<string>> {
  const where = agencySightWhere(await sightService(prisma).sightFor(user, { deals: false }));
  const rows = await prisma.agency.findMany({
    where: { AND: [{ id: { in: agencyIds } }, where ?? {}] },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

/**
 * The agencies a non-manager may act on in the assignment tools - theirs to change, or with no
 * active seller yet - as a `where`; `null` for a manager (every agency). The same set
 * `assertMayAssign` lets through, so Quick Auto-Assign proposes and lists nothing it would refuse.
 */
export async function assignableAgencyWhere(prisma: PrismaService, user: Caller): Promise<Prisma.AgencyWhereInput | null> {
  if (managesAssignments(user)) return null;
  const mine = agencySightWhere(await sightService(prisma).sightFor(user, { deals: false }));
  return { OR: [...(mine ? [mine] : []), { assignments: { none: { isActive: true } } }] };
}

async function namesOf(prisma: PrismaService, ids: string[]): Promise<string[]> {
  const rows = await prisma.agency.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  const name = new Map(rows.map((r) => [r.id, r.name]));
  return ids.map((id) => name.get(id) ?? id);
}

/**
 * May this person give these agencies to these people? `assignees` are checked even with no pair:
 * set-exact with an empty list still decides that person's agencies.
 */
export async function assertMayAssign(
  prisma: PrismaService,
  user: Caller,
  pairs: { agencyId: string; employeeId: string }[],
  assignees: string[] = [],
): Promise<void> {
  if (managesAssignments(user)) return;
  const employeeIds = uniq([...pairs.map((p) => p.employeeId), ...assignees]);
  const [me, people] = await Promise.all([
    new WorkVisibilityService(prisma).employeeIdFor(user),
    employeeIds.length
      ? prisma.employee.findMany({
        where: { id: { in: employeeIds } },
        select: { id: true, userId: true, name: true, isActive: true, position: true },
      })
      : Promise.resolve([]),
  ]);
  const byId = new Map(people.map((p) => [p.id, p]));
  for (const id of employeeIds) {
    const refused = assigneeRefusal(byId.get(id) ?? null, { userId: user.id, employeeId: me });
    if (refused) throw refused;
  }

  const agencyIds = uniq(pairs.map((p) => p.agencyId));
  if (!agencyIds.length) return;
  const mine = await agenciesTheyMayChange(prisma, user, agencyIds);
  const others = agencyIds.filter((id) => !mine.has(id));
  if (!others.length) return;
  const held = new Set((await prisma.agencyAssignment.findMany({
    where: { agencyId: { in: others }, isActive: true },
    select: { agencyId: true },
  })).map((a) => a.agencyId));
  const refused = others.filter((id) => !agencyAssignable({ inSight: false, hasSeller: held.has(id) }));
  if (!refused.length) return;
  throw new ForbiddenException(
    agencyIds.length === 1 ? ASSIGN_TAKEN : agenciesRefused('assign', await namesOf(prisma, refused), agencyIds.length),
  );
}

/** May this person take sellers off these agencies? Only off agencies that are theirs to change. */
export async function assertMayUnassign(prisma: PrismaService, user: Caller, agencyIds: string[]): Promise<void> {
  if (managesAssignments(user)) return;
  const ids = uniq(agencyIds);
  if (!ids.length) return;
  const mine = await agenciesTheyMayChange(prisma, user, ids);
  const others = ids.filter((id) => !mine.has(id));
  if (!others.length) return;
  throw new ForbiddenException(
    ids.length === 1 ? UNASSIGN_NOT_YOURS : agenciesRefused('unassign', await namesOf(prisma, others), ids.length),
  );
}
