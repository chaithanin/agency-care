import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { NOT_YOUR_AGENCY, NOT_YOUR_CUSTOMER, agencySightWhere, leadInSight, leadSightWhere, type Sight } from '../common/customer-sight';

/**
 * Which deals a person may see (owner, 2026-12-10) - the deals board, Closed Deals, the deal report,
 * the Booking page and anything else that lists or opens a deal.
 *
 * It is the customer rule of `common/customer-sight.ts` applied to deals, not a rule of its own:
 *
 *   manager, admin, super_admin     every deal
 *   everyone else                   the deals they are on (sale, closer or creator), the deals of the
 *                                   customers in their sight (their own, as seller or closer, and the
 *                                   customers of any deal they are on), and - for the leader set on a
 *                                   team - the team's deals and customers
 *
 * The closer ROLE used to open every deal here (`isManager` counted it). It no longer does: a
 * closer sees what they close, plus their team if they lead one.
 */

export const NOT_YOUR_DEAL = 'This is not your deal. Ask a manager to add you to it.';

/** The deal fields the rule reads. */
export type DealKeys = { saleId: string | null; closerId: string | null; createdById: string | null; leadId: string | null };

/** Deals in sight, as a Booking `where`; `null` = no limit. Put it in an `AND`, never spread it. */
export async function dealSightWhere(prisma: PrismaService, s: Sight): Promise<Prisma.BookingWhereInput | null> {
  if (s.all) return null;
  const or: Prisma.BookingWhereInput[] = [
    { saleId: { in: s.userIds } },
    { closerId: { in: s.userIds } },
    { createdById: { in: s.userIds } },
  ];
  // Booking keeps only the scalar `leadId`, with no relation to filter through, so the customers in
  // sight are read first. The customers of their own deals are already in `dealLeadIds`.
  const leadWhere = leadSightWhere(s);
  const leads = leadWhere
    ? await prisma.customerLead.findMany({ where: leadWhere, select: { id: true } })
    : [];
  const leadIds = [...new Set([...s.dealLeadIds, ...leads.map((l) => l.id)])];
  if (leadIds.length) or.push({ leadId: { in: leadIds } });
  return { OR: or };
}

/** May the owner of this sight see this deal? One lead read at most, and none when the deal names them. */
export async function dealInSight(prisma: PrismaService, s: Sight, d: DealKeys): Promise<boolean> {
  if (s.all) return true;
  if ([d.saleId, d.closerId, d.createdById].some((id) => !!id && s.userIds.includes(id))) return true;
  if (!d.leadId) return false;
  if (s.dealLeadIds.includes(d.leadId)) return true;
  const lead = await prisma.customerLead
    .findUnique({ where: { id: d.leadId }, select: { id: true, ownerIds: true, closerIds: true, teamId: true, agencyId: true } })
    .catch(() => null);
  return !!lead && leadInSight(s, lead);
}

/** Refuse a deal outside the sight with 403. */
export async function assertDealInSight(prisma: PrismaService, s: Sight, d: DealKeys): Promise<void> {
  if (!(await dealInSight(prisma, s, d))) throw new ForbiddenException(NOT_YOUR_DEAL);
}

/**
 * Attaching a customer or an agency to a deal (owner, 2026-12-10).
 *
 * Being on a deal puts its customer and agency in your sight, so a deal must not be a way to reach
 * a customer or an agency you could not see before: a non-manager may attach only a customer already
 * in their sight, and only an agency already in their sight or the one that customer came with.
 * `before` is what the deal holds now - keeping it, or clearing it, is always allowed. A field left
 * `undefined` in `next` is not being changed.
 */
export async function assertMayAttach(
  prisma: PrismaService,
  s: Sight,
  next: { leadId?: string | null; agencyId?: string | null },
  before: { leadId?: string | null; agencyId?: string | null } = {},
): Promise<void> {
  if (s.all) return;
  const leadChanges = !!next.leadId && next.leadId !== before.leadId;
  const agencyChanges = !!next.agencyId && next.agencyId !== before.agencyId;
  if (!leadChanges && !agencyChanges) return;
  const leadId = next.leadId !== undefined ? next.leadId : before.leadId;
  const lead = leadId
    ? await prisma.customerLead.findUnique({
        where: { id: leadId },
        select: { id: true, ownerIds: true, closerIds: true, teamId: true, agencyId: true },
      })
    : null;
  if (leadChanges && (!lead || !leadInSight(s, lead))) throw new ForbiddenException(NOT_YOUR_CUSTOMER);
  if (agencyChanges && next.agencyId !== (lead?.agencyId ?? null)) {
    const where = agencySightWhere(s);
    const hit = await prisma.agency.findFirst({ where: { AND: [{ id: next.agencyId! }, where ?? {}] }, select: { id: true } });
    if (!hit) throw new ForbiddenException(NOT_YOUR_AGENCY);
  }
}
