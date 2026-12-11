import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { WorkVisibilityService } from './work-visibility';
import { CustomerSightService, agencySightWhere, leadSightWhere, type Sight } from './customer-sight';

/**
 * The customers and agencies in a person's sight as plain ids, for the tables that keep a customer or
 * an agency as a bare id with no relation to filter through: office visits, deals, conversation
 * notes, LINE roles, customer records, the Home feed's sources (owner, 2026-12-10 —
 * common/customer-sight.ts). The ids are read THROUGH `leadSightWhere` and `agencySightWhere`, so
 * the rule itself is still decided in one place; this file only turns it into lists and the few
 * `where`s that need them.
 */
export type SightIds =
  | { all: true }
  | {
      all: false;
      leadIds: string[];
      agencyIds: string[];
      /** The same people as the sight: themselves, or the team they lead. */
      userIds: string[];
      employeeIds: string[];
    };

/** A team lead's customers can run to a few thousand; this only stops a runaway read. */
const ID_CAP = 20000;

export async function sightIds(prisma: Pick<PrismaService, 'customerLead' | 'agency'>, s: Sight): Promise<SightIds> {
  if (s.all) return { all: true };
  const [leads, agencies] = await Promise.all([
    prisma.customerLead.findMany({ where: leadSightWhere(s) ?? {}, select: { id: true }, take: ID_CAP }),
    prisma.agency.findMany({ where: agencySightWhere(s) ?? {}, select: { id: true }, take: ID_CAP }),
  ]);
  return {
    all: false,
    leadIds: leads.map((l) => l.id),
    agencyIds: agencies.map((a) => a.id),
    userIds: s.userIds,
    employeeIds: s.employeeIds,
  };
}

/**
 * A deal in sight: one they are on (sale, closer or creator — User ids), or one whose customer is in
 * sight. An agency in sight does NOT open its deals by itself: another seller's deal at your agency
 * names another seller's customer. `null` = no limit.
 */
export function dealSightWhere(ids: SightIds): Prisma.BookingWhereInput | null {
  if (ids.all) return null;
  return {
    OR: [
      { saleId: { in: ids.userIds } },
      { closerId: { in: ids.userIds } },
      { createdById: { in: ids.userIds } },
      ...(ids.leadIds.length ? [{ leadId: { in: ids.leadIds } }] : []),
    ],
  };
}

/**
 * An office visit in sight: one they are on (sale, co-sale or creator), one about a customer in
 * sight, or an agency visit to an agency in sight that names no customer. A visit about another
 * seller's customer is not opened by the agency that brought them. `null` = no limit.
 */
export function officeVisitSightWhere(ids: SightIds): Prisma.OfficeVisitWhereInput | null {
  if (ids.all) return null;
  return {
    OR: [
      { saleId: { in: ids.userIds } },
      { saleIds: { hasSome: ids.userIds } },
      { createdById: { in: ids.userIds } },
      ...(ids.leadIds.length ? [{ leadId: { in: ids.leadIds } }] : []),
      ...(ids.agencyIds.length ? [{ AND: [{ leadId: null }, { agencyId: { in: ids.agencyIds } }] }] : []),
    ],
  };
}

/**
 * The shared `CustomerSightService` for a service that is also built by hand in specs with positional
 * arguments, so it cannot take one more constructor argument without breaking them.
 */
export function sightService(prisma: PrismaService): CustomerSightService {
  return new CustomerSightService(prisma, new WorkVisibilityService(prisma));
}
