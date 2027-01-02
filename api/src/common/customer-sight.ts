import { ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WorkVisibilityService, workVisibility, type EmployeeHolder } from './work-visibility';
import type { RoleHolder } from './role-access';
import { SUPPORT_MANAGER_POSITIONS } from './positions';

/**
 * Which customers and agencies a person may see (owner, 2026-12-10: "every seller can only see
 * this customer and agency list, only if we add him to deals he can see and join activities").
 *
 * The owner's answers the same day settle the edges:
 *
 *   company  manager, super_admin, admin           every customer and every agency
 *   team     the leader set on a team              that team's customers and agencies, and their
 *            (Team.leaderId), whatever their role  own ("only team leaders keep team access")
 *   self     everyone else: sales, closer,         their own
 *            online sale
 *
 * "Their own" is a customer whose seller (`ownerIds`) or closer (`closerIds`) they are, and an
 * agency assigned to them (an active `AgencyAssignment`). Since 2026-12-22 (owner: two people look
 * after one agency, a main seller and a co-seller, and the co-seller sees and works its customers)
 * it is also every customer OF an agency they share with another seller, whoever the customer's
 * seller is - without changing that seller. An agency with one seller is as before: its seller sees
 * their own customers there, not other sellers'. At every level it also takes in the
 * customer and the agency of each deal they were added to — the deal's sale, closer or creator —
 * because that is what adding somebody to a deal is for: to see it and work it.
 *
 * Agency profiles follow the same rule ("own agencies only", replacing the 2026-12-09 decision that
 * kept every profile open). Online Sale still sees every online lead, but only on the Online Leads
 * page, which keeps its own rule (online-sale/online-sale.rules.ts).
 *
 * "Company" is `workVisibility` (common/work-visibility.ts), the roles every other gate uses. The
 * team step is NOT that ladder's closer-by-role: the closer role used to open every deal, booking
 * and agency in several modules; it now opens what a closer is on, and a team only if they lead one.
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
      /**
       * Agencies these people share with another seller (main and co-seller): their customers are in
       * sight too. Optional so a sight built by hand without it simply leaves that path out.
       */
      agencyIds?: string[];
    };

/** A deal-heavy seller has a few hundred; this only stops a runaway read. */
const DEAL_CAP = 5000;

/**
 * The teams an employee LEADS - the leader set on the team (Team.leaderId), active teams only, whatever
 * the leader's role - and those teams' active members. The one way a leader's people are read: the
 * sight below, and My duties' "Team" in the Content Planner (owner, 2027-01-02: "the people I lead").
 */
export async function ledTeamOf(prisma: Pick<PrismaService, 'team' | 'employee'>, employeeId: string): Promise<{ teamIds: string[]; members: { id: string; userId: string | null }[] }> {
  const led = await prisma.team.findMany({ where: { leaderId: employeeId, isActive: true }, select: { id: true } });
  if (!led.length) return { teamIds: [], members: [] };
  const teamIds = led.map((t) => t.id);
  const members = await prisma.employee.findMany({
    where: { teamId: { in: teamIds }, isActive: true },
    select: { id: true, userId: true },
  });
  return { teamIds, members };
}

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
  if (s.agencyIds?.length) or.push({ agencyId: { in: s.agencyIds } });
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
  lead: { id: string; ownerIds?: string[] | null; closerIds?: string[] | null; teamId?: string | null; agencyId?: string | null },
): boolean {
  if (s.all) return true;
  const owners = lead.ownerIds ?? [];
  const closers = lead.closerIds ?? [];
  if (owners.some((id) => s.employeeIds.includes(id))) return true;
  if (closers.some((id) => s.employeeIds.includes(id) || s.userIds.includes(id))) return true;
  if (lead.teamId && s.teamIds.includes(lead.teamId)) return true;
  // a customer of an agency assigned to them (main or co-seller, 2026-12-22)
  if (lead.agencyId && s.agencyIds?.includes(lead.agencyId)) return true;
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
    if (workVisibility(user) === 'company') return { all: true };

    const me = await this.visibility.employeeIdFor(user);
    let employeeIds = me ? [me] : [];
    let userIds = [user.id];
    let teamIds: string[] = [];
    if (me) {
      // The leader SET ON THE TEAM (Team.leaderId), whatever their role — the owner's words were
      // "the team leader set on the team". The closer role alone no longer opens a team, and a
      // closer's own deals are theirs through the deal like anybody's.
      const led = await ledTeamOf(this.prisma, me);
      if (led.teamIds.length) {
        teamIds = led.teamIds;
        const members = led.members;
        employeeIds = [...new Set([me, ...members.map((m) => m.id)])];
        userIds = [...new Set([user.id, ...members.map((m) => m.userId).filter((x): x is string => !!x)])];
      }
    }

    // The agencies these people share with another seller - main and co-seller: their customers are
    // in sight. Another SELLER: a support manager's row on the agency does not count. It only ever
    // adds to the sight, so if it cannot be read the sight is what it was before 2026-12-22.
    const assigned: { agencyId: string }[] = employeeIds.length
      ? await Promise.resolve().then(() => this.prisma.agencyAssignment.findMany({
        where: {
          isActive: true,
          employeeId: { in: employeeIds },
          agency: {
            assignments: {
              some: {
                isActive: true,
                employeeId: { notIn: employeeIds },
                employee: { position: { notIn: [...SUPPORT_MANAGER_POSITIONS] as never } },
              },
            },
          },
        },
        select: { agencyId: true },
      })).catch(() => [])
      : [];
    const deals = opts.deals === false ? [] : await this.prisma.booking.findMany({
      where: {
        deletedAt: null,
        OR: [{ saleId: { in: userIds } }, { closerId: { in: userIds } }, { createdById: { in: userIds } }],
      },
      select: { leadId: true, agencyId: true },
      take: DEAL_CAP,
    });
    const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];
    const shared = uniq(assigned.map((a) => a.agencyId));
    return {
      all: false,
      employeeIds,
      userIds,
      teamIds,
      dealLeadIds: uniq(deals.map((d) => d.leadId)),
      dealAgencyIds: uniq(deals.map((d) => d.agencyId)),
      // only when there are some, so a sight without shared agencies reads exactly as before
      ...(shared.length ? { agencyIds: shared } : {}),
    };
  }

  /** May this person open this customer? */
  async canSeeLead(user: RoleHolder & EmployeeHolder, leadId: string): Promise<boolean> {
    const s = await this.sightFor(user);
    if (s.all) return true;
    const lead = await this.prisma.customerLead.findUnique({
      where: { id: leadId },
      select: { id: true, ownerIds: true, closerIds: true, teamId: true, agencyId: true },
    });
    return !!lead && leadInSight(s, lead);
  }

  /** May this person open this agency? */
  /**
   * May this person open this agency? `deals: false` asks whether they may CHANGE it: being on one of
   * its deals lets you open it, as for a customer, not edit it.
   */
  async canSeeAgency(user: RoleHolder & EmployeeHolder, agencyId: string, opts: { deals?: boolean } = {}): Promise<boolean> {
    const s = await this.sightFor(user, opts);
    if (s.all) return true;
    const where = agencySightWhere(s);
    const hit = await this.prisma.agency.findFirst({ where: { AND: [{ id: agencyId }, where ?? {}] }, select: { id: true } });
    return !!hit;
  }

  async assertAgency(user: RoleHolder & EmployeeHolder, agencyId: string, opts: { deals?: boolean } = {}): Promise<void> {
    if (!(await this.canSeeAgency(user, agencyId, opts))) throw new ForbiddenException(NOT_YOUR_AGENCY);
  }
}
