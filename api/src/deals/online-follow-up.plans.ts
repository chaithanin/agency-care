import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { bangkokToday } from '../common/day-range';
import { isOnlinePipelineDeal } from '../online-sale/online-summary.rules';
import { PLAN_ACTION, planFollowUpAt, planStartOf } from './online-follow-up.rules';

/**
 * Starting and reading the 3-day follow-up of an online deal (online-follow-up.rules.ts). The start is
 * a row of the deal's History; nothing new is stored on the deal itself.
 */

/** What `syncFollowUpTask` needs of a deal whose plan just started. */
export interface StartedDeal {
  id: string; nextFollowUpAt: Date | null; saleId: string | null; agencyId: string | null; customerName: string | null; bookingNo: string | null;
}

/**
 * Start the plan of each of these deals that is an open online-pipeline deal with a customer and a
 * seller. `sellerMustOwnCustomer`: only when the seller is one of the customer's assigned sellers (a
 * deal made by Lead Registration takes whoever registered the lead when nobody is assigned - that
 * person is not the seller who follows the customer up).
 *
 * Writes the History row, and moves the Next follow-up to day 1 when it is not already on it. Returns
 * the deals started; the caller moves their follow-up task.
 */
export async function startPlans(
  prisma: PrismaService, audit: AuditService, userId: string, dealIds: string[],
  opts: { sellerMustOwnCustomer?: boolean; now?: Date } = {},
): Promise<StartedDeal[]> {
  const ids = [...new Set(dealIds.filter(Boolean))];
  if (!ids.length) return [];
  const now = opts.now ?? new Date();
  const [deals, open] = await Promise.all([
    prisma.booking.findMany({
      where: { id: { in: ids }, deletedAt: null, saleId: { not: null }, leadId: { not: null } },
      select: { id: true, status: true, agencyId: true, customerSource: true, leadId: true, saleId: true, nextFollowUpAt: true, customerName: true, bookingNo: true },
    }),
    prisma.dealStage.findMany({ where: { isWon: false, isLost: false }, select: { key: true } }),
  ]);
  const openKeys = new Set(open.map((s) => s.key));
  const live = deals.filter((d) => openKeys.has(d.status));
  if (!live.length) return [];
  const leads = await prisma.customerLead.findMany({
    where: { id: { in: [...new Set(live.map((d) => d.leadId!))] } }, select: { id: true, leadType: true, ownerIds: true },
  });
  const lead = new Map(leads.map((l) => [l.id, l]));
  let owners = new Map<string, string>();
  if (opts.sellerMustOwnCustomer) {
    const emps = await prisma.employee.findMany({ where: { userId: { in: [...new Set(live.map((d) => d.saleId!))] } }, select: { id: true, userId: true } });
    owners = new Map(emps.filter((e) => e.userId).map((e) => [e.userId!, e.id]));
  }

  const start = bangkokToday(now);
  const started: StartedDeal[] = [];
  for (const d of live) {
    if (!isOnlinePipelineDeal(d, (id) => lead.get(id)?.leadType === 'online')) continue;
    if (opts.sellerMustOwnCustomer && !(lead.get(d.leadId!)?.ownerIds ?? []).includes(owners.get(d.saleId!) ?? '')) continue;
    const at = planFollowUpAt(d.nextFollowUpAt, now);
    if (at) await prisma.booking.update({ where: { id: d.id }, data: { nextFollowUpAt: at } });
    await audit.log(userId, 'update', 'deal', d.id, {
      action: PLAN_ACTION, start, sellerId: d.saleId,
      ...(at ? { changes: ['nextFollowUpAt'], before: { nextFollowUpAt: d.nextFollowUpAt }, after: { nextFollowUpAt: at } } : {}),
    });
    started.push({ id: d.id, nextFollowUpAt: at ?? d.nextFollowUpAt, saleId: d.saleId, agencyId: d.agencyId, customerName: d.customerName, bookingNo: d.bookingNo });
  }
  return started;
}

/** The newest plan of each deal: its day 1 and the seller it was started for. */
export async function plansOf(prisma: PrismaService, dealIds: string[], since?: Date): Promise<Map<string, { start: string; sellerId: string | null }>> {
  const out = new Map<string, { start: string; sellerId: string | null }>();
  if (!dealIds.length) return out;
  const rows = await prisma.auditLog.findMany({
    where: {
      entity: 'deal', entityId: { in: dealIds }, action: 'update',
      metadata: { path: ['action'], equals: PLAN_ACTION },
      ...(since ? { createdAt: { gte: since } } : {}),
    },
    orderBy: { createdAt: 'desc' }, select: { entityId: true, metadata: true },
  });
  for (const r of rows) {
    const p = planStartOf(r.metadata);
    if (r.entityId && p && !out.has(r.entityId)) out.set(r.entityId, p);
  }
  return out;
}

/** The plans started since `since`, newest per deal: the ones that can still be running. */
export async function recentPlans(prisma: PrismaService, since: Date): Promise<Map<string, { start: string; sellerId: string | null }>> {
  const out = new Map<string, { start: string; sellerId: string | null }>();
  const rows = await prisma.auditLog.findMany({
    where: { entity: 'deal', action: 'update', createdAt: { gte: since }, metadata: { path: ['action'], equals: PLAN_ACTION } },
    orderBy: { createdAt: 'desc' }, select: { entityId: true, metadata: true }, take: 5000,
  });
  for (const r of rows) {
    const p = planStartOf(r.metadata);
    if (r.entityId && p && !out.has(r.entityId)) out.set(r.entityId, p);
  }
  return out;
}
