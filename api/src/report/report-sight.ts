import { ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { CustomerSightService, agencySightWhere, leadSightWhere, type Sight } from '../common/customer-sight';
import { NOT_ALLOWED_MESSAGE, NOT_YOUR_TEAM_MESSAGE, WorkVisibilityService } from '../common/work-visibility';

/**
 * The reports and the KPI pages under the owner's rule of 2026-12-10 ("every seller can only see this
 * customer and agency list, only if we add him to deals he can see and join activities").
 *
 * The rule itself is `common/customer-sight.ts`; nothing here decides who sees what. These helpers only
 * turn a `Sight` into the shapes a report reads by — people, agency ids, customer ids — so that the
 * report and KPI services do not each write their own copy of it.
 *
 *   managers        every person, every agency, every customer (unchanged)
 *   a team leader   themselves and the team they lead (Team.leaderId)
 *   everyone else   themselves — the closer role included; it no longer means "the team"
 */

/** Built lazily: the report and KPI services are constructed by hand in tests, with positional args. */
export function sightServiceFor(prisma: PrismaService): CustomerSightService {
  return new CustomerSightService(prisma, new WorkVisibilityService(prisma));
}

/** Whose rows a report shows: `null` = everybody. Employee ids and the same people's User ids. */
export type PeopleScope = { employeeIds: string[]; userIds: string[] } | null;

export function peopleOf(s: Sight): PeopleScope {
  return s.all ? null : { employeeIds: s.employeeIds, userIds: s.userIds };
}

/**
 * Refuse a request for somebody this person may not look at. Managers may look at anybody; a team
 * leader at their team; everybody else at themselves. The refusal says which of those it was.
 */
export function assertPersonInSight(s: Sight, employeeId: string | null | undefined): void {
  if (s.all) return;
  if (employeeId && s.employeeIds.includes(employeeId)) return;
  throw new ForbiddenException(s.teamIds.length ? NOT_YOUR_TEAM_MESSAGE : NOT_ALLOWED_MESSAGE);
}

/** Which of these customers are in sight (one query over a bounded set). Everything, for a manager. */
export async function leadsInSight(prisma: PrismaService, s: Sight, candidates: (string | null | undefined)[]): Promise<Set<string>> {
  const ids = [...new Set(candidates.filter((x): x is string => !!x))];
  if (s.all) return new Set(ids);
  if (!ids.length) return new Set();
  const where = leadSightWhere(s);
  const rows = await prisma.customerLead.findMany({ where: { AND: [{ id: { in: ids } }, where ?? {}] }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

/** Which of these agencies are in sight (one query over a bounded set). Everything, for a manager. */
export async function agenciesInSight(prisma: PrismaService, s: Sight, candidates: (string | null | undefined)[]): Promise<Set<string>> {
  const ids = [...new Set(candidates.filter((x): x is string => !!x))];
  if (s.all) return new Set(ids);
  if (!ids.length) return new Set();
  const where = agencySightWhere(s);
  const rows = await prisma.agency.findMany({ where: { AND: [{ id: { in: ids } }, where ?? {}] }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

/** A deal (or office visit) one of these people is on, by its User-id columns. */
export function onIt(
  people: NonNullable<PeopleScope>,
  row: { saleId?: string | null; closerId?: string | null; createdById?: string | null; saleIds?: string[] | null },
): boolean {
  const u = people.userIds;
  return [row.saleId, row.closerId, row.createdById].some((id) => !!id && u.includes(id))
    || (row.saleIds ?? []).some((id) => u.includes(id));
}

