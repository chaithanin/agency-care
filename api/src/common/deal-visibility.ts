import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from './current-user.decorator';

/**
 * Who may see which deal — the one rule, shared by Payments, Commission and Visits.
 *
 * The owner's decision, in their words: *a salesperson sees only their own deals, but where several
 * co-sales are on a deal they all see it, and so does the closer. Managers, admin and super admin
 * see everything.*
 *
 * This deliberately mirrors `DealsService.visibleOr()` rather than inventing a second rule — the
 * Payments, Commission and Visit pages must show exactly the set of deals the board already shows,
 * or the two disagree and nobody can tell which is right.
 *
 * Permissions are checked against `user.role`, never `activeRole`: an administrator often runs with
 * activeRole = 'sales' (the role switcher is a UI convenience), and reading that here would quietly
 * shrink what they are allowed to see.
 */

/** Sees every deal in the company. */
export const ALL_SEEING_ROLES = ['manager', 'admin', 'super_admin'];

/** External agency logins — no access to internal payment, commission or visit data at all. */
export const EXTERNAL_ROLES = ['agency_user'];

export function seesEveryDeal(user: RequestUser): boolean {
  return ALL_SEEING_ROLES.includes(user?.role);
}

/** `read_only` is treated exactly like sales: their own deals, and nothing they can change. */
export function assertInternal(user: RequestUser, what = 'this'): void {
  if (!user?.role || EXTERNAL_ROLES.includes(user.role)) {
    throw new ForbiddenException(`${what} is not available to agency accounts.`);
  }
}

/**
 * The OR-clause for "deals I can see" — my sale/closer/created deals, plus any lead I am assigned
 * to (lead assignments hold Employee ids, so both the employee id and the user id are matched,
 * exactly as the deals board does).
 */
export async function visibleDealOr(prisma: PrismaService, user: RequestUser): Promise<Record<string, unknown>[]> {
  const or: Record<string, unknown>[] = [
    { saleId: user.id },
    { closerId: user.id },
    { createdById: user.id },
  ];
  const ids = user.employeeId ? [user.employeeId, user.id] : [user.id];
  const leads = await prisma.customerLead.findMany({
    where: { OR: [{ ownerIds: { hasSome: ids } }, { closerIds: { hasSome: ids } }] },
    select: { id: true },
  }).catch(() => [] as { id: string }[]);
  if (leads.length) or.push({ leadId: { in: leads.map((l) => l.id) } });
  return or;
}

/** The ids of every deal this user may see. Used where a query cannot take an OR-clause. */
export async function visibleDealIds(prisma: PrismaService, user: RequestUser): Promise<string[]> {
  const deals = await prisma.booking.findMany({
    where: { deletedAt: null, OR: await visibleDealOr(prisma, user) },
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
    where: { id: dealId, deletedAt: null, OR: await visibleDealOr(prisma, user) },
    select: { id: true },
  });
  if (deal) return;
  const exists = await prisma.booking.findFirst({ where: { id: dealId, deletedAt: null }, select: { id: true } });
  throw exists
    ? new ForbiddenException('This is not one of your deals. Ask the deal owner or a manager if you need access.')
    : new NotFoundException('That deal no longer exists.');
}
