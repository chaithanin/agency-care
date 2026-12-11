import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from './current-user.decorator';
import { workVisibility } from './work-visibility';
import { sightService } from './sight-ids';
import { dealInSight, dealSightWhere } from '../deals/deal-sight';

/**
 * Who may see which deal, for Payments, Commission, Visits, hold follow-ups and the home week card.
 *
 * This file used to hold a rule of its own (a seller's own deals plus the customers they are seller
 * or closer of) and said it "mirrors the deals board". On 2026-12-10 the board moved to the shared
 * sight (deals/deal-sight.ts over common/customer-sight.ts) and this file did not, so a team leader
 * saw the team's deals on the board and was refused their payments, commission and holding
 * follow-ups. It now ASKS the board's rule instead of copying it (owner, 2026-12-10: "every seller can
 * only see this customer and agency list, only if we add him to deals he can see and join
 * activities"; the leader set on a team also sees the team's):
 *
 *   manager, admin, super_admin     every deal (either role, as the board: `workVisibility`)
 *   everyone else                   the board's `dealSightWhere` - the deals they are on, the deals of
 *                                   the customers in their sight, and for the leader set on a team
 *                                   (Team.leaderId) the team's
 *   agency_user                     refused outright, before any rule is asked (`assertInternal`)
 *
 * The closer ROLE is not company-wide here and never was; Online Sale reads its own here too (its
 * company-wide view is the Online Leads page and the online inbox only).
 */

/** External agency logins — no access to internal payment, commission or visit data at all. */
export const EXTERNAL_ROLES = ['agency_user'];

/** Sees every deal in the company: the board's test (`DealsService.isManager`), on either role. */
export function seesEveryDeal(user: RequestUser): boolean {
  return workVisibility(user) === 'company';
}

/** `read_only` is treated exactly like sales: their own deals, and nothing they can change. */
export function assertInternal(user: RequestUser, what = 'this'): void {
  if (!user?.role || EXTERNAL_ROLES.includes(user.role)) {
    throw new ForbiddenException(`${what} is not available to agency accounts.`);
  }
}

/**
 * The deals this person may see, as a Booking `where` for an `AND` (never spread it); `null` = every
 * deal. The board's own rule, read through its own helper, so the two cannot drift apart again.
 */
export async function visibleDealWhere(prisma: PrismaService, user: RequestUser): Promise<Prisma.BookingWhereInput | null> {
  if (seesEveryDeal(user)) return null;
  return dealSightWhere(prisma, await sightService(prisma).sightFor(user));
}

/** The ids of every deal this user may see. Used where a query cannot take a `where`. */
export async function visibleDealIds(prisma: PrismaService, user: RequestUser): Promise<string[]> {
  const inSight = await visibleDealWhere(prisma, user);
  const deals = await prisma.booking.findMany({
    where: { deletedAt: null, ...(inSight ? { AND: [inSight] } : {}) },
    select: { id: true },
  });
  return deals.map((d) => d.id);
}

/**
 * Refuse a deal the user has no business seeing. Says "no longer exists" for a deal that is gone and
 * "not one of your deals" for one that exists but is someone else's — two different problems, and a
 * person can act on the difference.
 */
export async function assertCanSeeDeal(prisma: PrismaService, user: RequestUser, dealId: string): Promise<void> {
  assertInternal(user, 'This deal');
  if (seesEveryDeal(user)) return;
  const deal = await prisma.booking.findFirst({
    where: { id: dealId, deletedAt: null },
    select: { id: true, saleId: true, closerId: true, createdById: true, leadId: true },
  });
  if (!deal) throw new NotFoundException('That deal no longer exists.');
  // on the deal themselves: theirs at every level, and no sight to read
  if ([deal.saleId, deal.closerId, deal.createdById].includes(user.id)) return;
  if (await dealInSight(prisma, await sightService(prisma).sightFor(user), deal)) return;
  throw new ForbiddenException('This is not one of your deals. Ask the deal owner or a manager if you need access.');
}
