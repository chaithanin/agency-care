import { ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WorkVisibilityService, type EmployeeHolder } from './work-visibility';
import type { RoleHolder } from './role-access';

/**
 * Which customers and agencies a person may see (owner, 2026-12-10: "every seller can only see
 * this customer and agency list, only if we add him to deals he can see and join activities").
 *
 * The owner's answers the same day settle the edges:
 *
 *   company  manager, super_admin, admin           every customer and every agency
 *   team     closer — the team lead, by role or    their team's customers and agencies, and their
 *            position (common/work-visibility.ts)  own ("only team leaders keep team access")
 *   self     everyone else: sales, online sale     their own
 *
 * "Their own" is a customer whose seller (`ownerIds`) or closer (`closerIds`) they are, and an
 * agency assigned to them (an active `AgencyAssignment`). At every level it also takes in the
 * customer and the agency of each deal they were added to — the deal's sale, closer or creator —
 * because that is what adding somebody to a deal is for: to see it and work it.
 *
 * Agency profiles follow the same rule ("own agencies only", replacing the 2026-12-09 decision that
 * kept every profile open). Online Sale still sees every online lead, but only on the Online Leads
 * page, which keeps its own rule (online-sale/online-sale.rules.ts).
 *
 * The level comes from `WorkVisibilityService`, the one ladder the rest of the app already uses for
 * "whose work may I see", so a closer's team here is the same team My Day and the Matrix show them.
 */
export type Sight =
  | { all: true }
  | {
      all: false;
      /** Employee ids whose customers and agencies are in view: themselves, or their team. */
      employeeIds: string[];
      /** The same people as User ids — deals and closers are kept by User id. */
      userIds: string[];
      /** Teams a team lead leads or belongs to; empty for everybody else. */
      teamIds: string[];
      /** Customers and agencies of the deals these people are on. */
      dealLeadIds: string[];
      dealAgencyIds: string[];
    };

/** A deal-heavy seller has a few hundred; this only stops a runaway read. */
const DEAL_CAP = 5000;

export const NOT_YOUR_CUSTOMER = 'This customer is not yours. Ask a manager to add you to its deal.';
export const NOT_YOUR_AGENCY = 'This agency is not yours. Ask a manager to assign it to you or add you to its deal.';

/** Customers in sight, as a `where`; `null` = no limit. */
export function leadSightWhere(s: Sight): Prisma.CustomerLeadWhereInput | null {
  if (s.all) return null;
  const or: Prisma.CustomerLeadWhereInput[] = [];
  if (s.employeeIds.length) {
    or.push({ ownerIds: { hasSome: s.employeeIds } });
    // a closer is kept by Employee id; a few old rows hold the User id, as deals.service reads them
    or.push({ closerIds: { hasSome: [...s.employeeIds, ...s.userIds] } });
  } else {
    or.push({ closerIds: { hasSome: s.userIds } });
  }
  if (s.teamIds.length) or.push({ teamId: { in: s.teamIds } });
  if (s.dealLeadIds.length) or.push({ id: { in: s.dealLeadIds } });
  return { OR: or };
}

/** Agencies in sight, as a `where`; `null` = no limit. */
export function agencySightWhere(s: Sight): Prisma.AgencyWhereInput | null {
  if (s.all) return null;
  const or: Prisma.AgencyWhereInput[] = [];
  if (s.employeeIds.length) or.push({ assignments: { some: { isActive: true, employeeId: { in: s.employeeIds } } } });
  if (s.dealAgencyIds.length) or.push({ id: { in: s.dealAgencyIds } });
  // nobody to match: an empty `in` matches nothing, which is the safe answer
  return or.length ? { OR: or } : { id: { in: [] } };
}

/** Is this customer row in sight? For rows already read, so no second query. */
export function leadInSight(
  s: Sight,
  lead: { id: string; ownerIds?: string[] | null; closerIds?: string[] | null; teamId?: string | null },
): boolean {
  if (s.all) return true;
  const owners = lead.ownerIds ?? [];
  const closers = lead.closerIds ?? [];
  if (owners.some((id) => s.employeeIds.includes(id))) return true;
  if (closers.some((id) => s.employeeIds.includes(id) || s.userIds.includes(id))) return true;
  if (lead.teamId && s.teamIds.includes(lead.teamId)) return true;
  return s.dealLeadIds.includes(lead.id);
}

@Injectable()
export class CustomerSightService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: WorkVisibilityService,
  ) {}

  /**
   * This person's sight. One employee lookup and one deal read for a seller; nothing for a manager.
   * `deals: false` skips the deal read, for a caller that must not count deals (changing a customer
   * takes being its seller, closer or team lead; being on its deal lets you open it, not change it).
   */
  async sightFor(user: RoleHolder & EmployeeHolder, opts: { deals?: boolean } = {}): Promise<Sight> {
    const level = await this.visibility.levelFor(user);
    if (level === 'company') return { all: true };

    const me = await this.visibility.employeeIdFor(user);
    let employeeIds = me ? [me] : [];
    let userIds = [user.id];
    let teamIds: string[] = [];
    if (level === 'team') {
      // `null` = a lead with no team set: their own, as work-visibility does
      const team = await this.visibility.teamEmployeeIds(user);
      if (team) employeeIds = team;
      const users = await this.visibility.teamScope(user.id);
      if (users) userIds = users;
      teamIds = me ? await this.visibility.teamIdsOf(me) : [];
    }

    const deals = opts.deals === false ? [] : await this.prisma.booking.findMany({
      where: {
        deletedAt: null,
        OR: [{ saleId: { in: userIds } }, { closerId: { in: userIds } }, { createdById: { in: userIds } }],
      },
      select: { leadId: true, agencyId: true },
      take: DEAL_CAP,
    });
    const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];
    return {
      all: false,
      employeeIds,
      userIds,
      teamIds,
      dealLeadIds: uniq(deals.map((d) => d.leadId)),
      dealAgencyIds: uniq(deals.map((d) => d.agencyId)),
    };
  }

  /** May this person open this customer? */
  async canSeeLead(user: RoleHolder & EmployeeHolder, leadId: string): Promise<boolean> {
    const s = await this.sightFor(user);
    if (s.all) return true;
    const lead = await this.prisma.customerLead.findUnique({
      where: { id: leadId },
      select: { id: true, ownerIds: true, closerIds: true, teamId: true },
    });
    return !!lead && leadInSight(s, lead);
  }

  /** May this person open this agency? */
  async canSeeAgency(user: RoleHolder & EmployeeHolder, agencyId: string): Promise<boolean> {
    const s = await this.sightFor(user);
    if (s.all) return true;
    const where = agencySightWhere(s);
    const hit = await this.prisma.agency.findFirst({ where: { AND: [{ id: agencyId }, where ?? {}] }, select: { id: true } });
    return !!hit;
  }

  async assertAgency(user: RoleHolder & EmployeeHolder, agencyId: string): Promise<void> {
    if (!(await this.canSeeAgency(user, agencyId))) throw new ForbiddenException(NOT_YOUR_AGENCY);
  }
}
