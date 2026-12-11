import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SETTLED_PLAN_STATUS } from '../common/overdue-plan';
import { businessDay, businessDayStart } from '../common/day-range';
import { ASSIGNER_POSITIONS } from '../common/positions';
import { workVisibility } from '../common/work-visibility';
import { isWorked } from '../common/activity-progress';
import {
  CLEAR_ENTITY, CLEAR_RULES, UNDO_ENTITY, chunks, clearReason, defaultCutoff, groupBy, isOnlineLead,
  leadVerdict, onlineSaleIds, planVerdict, resolveCutoff, writtenReason,
  type ClearPart, type ClearedLead, type ClearedPlan, type Cutoff,
} from './overdue-clear.rules';

/**
 * Clear old overdue work - the manager's action behind "Clear old overdue..." on the Plans page.
 * The rule (what is cleared, what is left alone for online sales) is in overdue-clear.rules.ts.
 *
 * preview  reads, writes nothing.
 * apply    cancels the old plans and empties the old follow-up dates, in transactions of
 *          CHUNK (200) rows; each transaction also writes the audit record of its rows, so a row
 *          is never changed without the record that can put it back.
 * undo     puts back the most recent clear, row by row, only where the row is as the clear left it.
 *
 * "As the clear left it" is checked in the WHERE of every undo update, on two things:
 *   - `updatedAt` still equals the stamp the clear gave every row it changed (the clear sets it
 *     explicitly, so it is the same instant on all of them). Any later save through the app moves
 *     `updatedAt` (Prisma's @updatedAt), so a row somebody touched since no longer matches;
 *   - the field still holds what the clear wrote: a plan is still Cancelled with the clear's reason,
 *     a lead's next follow-up is still empty.
 * A row that fails either is skipped and counted as skipped, never overwritten.
 */
export const MANAGERS_ONLY = 'Only a manager can clear old overdue work';

const TX = { maxWait: 10_000, timeout: 60_000 };

type Who = { id: string; name?: string | null; role?: string | null; activeRole?: string | null };

export interface Tally { id: string; name: string; count: number }

/** Count rows per seller, the most first. */
function tally<T>(rows: readonly T[], keyOf: (r: T) => { id: string; name: string }): Tally[] {
  const map = new Map<string, Tally>();
  for (const r of rows) {
    const k = keyOf(r);
    const t = map.get(k.id);
    if (t) t.count += 1;
    else map.set(k.id, { ...k, count: 1 });
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

const ymdOf = (d: Date) => d.toISOString().slice(0, 10);

@Injectable()
export class OverdueClearService {
  constructor(private prisma: PrismaService) {}

  /** Company-level sight only: managers, admins, super admins (common/work-visibility.ts). */
  private assertManager(user: Who | null | undefined) {
    if (workVisibility(user) !== 'company') throw new ForbiddenException(MANAGERS_ONLY);
  }

  /** Every overdue plan and lead before the cutoff, each with its verdict. Reads only. */
  private async scope(cutoff: Cutoff) {
    const employees = await this.prisma.employee.findMany({
      where: { position: { in: [...ASSIGNER_POSITIONS] as never } },
      select: { id: true, position: true },
    });
    const onlineSaleEmployeeIds = onlineSaleIds(employees);
    const plans = await this.prisma.visitPlan.findMany({
      where: { planDate: { lt: cutoff.dateKey }, status: { notIn: [...SETTLED_PLAN_STATUS] as never } },
      select: {
        id: true, planDate: true, status: true, employeeId: true, customerType: true,
        communicationType: true, checkin: { select: { id: true } }, report: { select: { id: true } },
        employee: { select: { name: true } }, agency: { select: { name: true } },
      },
      orderBy: [{ planDate: 'asc' }, { id: 'asc' }],
    });
    const onlineLeadPlanIds = await this.plansOfOnlineLeads(plans.map((p) => p.id));
    const leads = await this.prisma.customerLead.findMany({
      where: { status: 'active', nextFollowUpAt: { lt: cutoff.instant } },
      select: { id: true, name: true, status: true, nextFollowUpAt: true, leadType: true, ownerIds: true, ownerName: true },
      orderBy: [{ nextFollowUpAt: 'asc' }, { id: 'asc' }],
    });
    const ctx = { cutoff, onlineSaleEmployeeIds, onlineLeadPlanIds };
    return {
      plans: plans.map((p) => ({ ...p, verdict: planVerdict(p, ctx) })),
      leads: leads.map((l) => ({ ...l, verdict: leadVerdict(l, ctx) })),
    };
  }

  /**
   * The plans tied to an ONLINE lead. A plan has no lead column; a task, a conversation log or a
   * help request raised on the plan can name one (`visitPlanId` + `customerLeadId`).
   */
  private async plansOfOnlineLeads(planIds: string[]): Promise<Set<string>> {
    const links: { visitPlanId: string | null; customerLeadId: string | null }[] = [];
    for (const ids of chunks(planIds, 1000)) {
      const where = { visitPlanId: { in: ids }, customerLeadId: { not: null } };
      const select = { visitPlanId: true, customerLeadId: true } as const;
      links.push(...(await this.prisma.task.findMany({ where, select })));
      links.push(...(await this.prisma.conversationLog.findMany({ where, select })));
      links.push(...(await this.prisma.helpRequest.findMany({ where, select })));
    }
    const leadIds = [...new Set(links.map((l) => l.customerLeadId).filter((x): x is string => !!x))];
    const online = new Set<string>();
    for (const ids of chunks(leadIds, 1000)) {
      const rows = await this.prisma.customerLead.findMany({ where: { id: { in: ids } }, select: { id: true, leadType: true } });
      for (const r of rows) if (isOnlineLead(r)) online.add(r.id);
    }
    return new Set(links.filter((l) => l.visitPlanId && l.customerLeadId && online.has(l.customerLeadId)).map((l) => l.visitPlanId as string));
  }

  /** What a clear at this cutoff would do, split by seller, and what it would leave alone. Writes nothing. */
  async preview(user: Who, cutoffParam?: unknown) {
    this.assertManager(user);
    const cutoff = resolveCutoff(cutoffParam);
    const { plans, leads } = await this.scope(cutoff);
    const todayKey = businessDay().dateKey;
    const [newerPlans, newerLeads] = await Promise.all([
      this.prisma.visitPlan.count({ where: { planDate: { gte: cutoff.dateKey, lt: todayKey }, status: { notIn: [...SETTLED_PLAN_STATUS] as never } } }),
      this.prisma.customerLead.count({ where: { status: 'active', nextFollowUpAt: { gte: cutoff.instant, lt: businessDayStart(todayKey) } } }),
    ]);
    const clearPlans = plans.filter((p) => p.verdict === 'clear');
    const clearLeads = leads.filter((l) => l.verdict === 'clear');
    const ownerIds = [...new Set(clearLeads.map((l) => l.ownerIds?.[0]).filter((x): x is string => !!x))];
    const owners = ownerIds.length
      ? await this.prisma.employee.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } })
      : [];
    const nameOf = new Map(owners.map((o) => [o.id, o.name]));
    const leadSeller = (l: (typeof clearLeads)[number]) => {
      const id = l.ownerIds?.[0];
      if (id) return { id, name: nameOf.get(id) ?? 'Unknown employee' };
      return l.ownerName?.trim() ? { id: `name:${l.ownerName.trim()}`, name: l.ownerName.trim() } : { id: 'none', name: 'No owner' };
    };
    const count = (list: { verdict: string }[], v: string) => list.filter((x) => x.verdict === v).length;
    return {
      cutoff: cutoff.ymd,
      defaultCutoff: defaultCutoff(),
      today: cutoff.today,
      reason: clearReason(cutoff.ymd, user.name, cutoff.today),
      rules: CLEAR_RULES,
      plans: {
        count: clearPlans.length,
        bySeller: tally(clearPlans, (p) => ({ id: p.employeeId, name: p.employee?.name ?? 'Unknown employee' })),
        sample: clearPlans.slice(0, 5).map((p) => ({
          id: p.id, planDate: ymdOf(p.planDate), status: p.status, seller: p.employee?.name ?? null, agency: p.agency?.name ?? null,
        })),
      },
      leads: {
        count: clearLeads.length,
        bySeller: tally(clearLeads, leadSeller),
        sample: clearLeads.slice(0, 5).map((l) => ({
          id: l.id, name: l.name, nextFollowUpAt: l.nextFollowUpAt?.toISOString() ?? null, seller: leadSeller(l).name,
        })),
      },
      leftAlone: {
        onlineSalePlans: count(plans, 'online_sale_plan'),
        onlineCustomerPlans: count(plans, 'online_customer_plan'),
        onlineLeadPlans: count(plans, 'online_lead_plan'),
        workedPlans: count(plans, 'worked_plan'),
        onlineLeads: count(leads, 'online_lead'),
        onlineSaleLeads: count(leads, 'online_sale_lead'),
        newerPlans,
        newerLeads,
      },
      lastClear: await this.lastClear(),
    };
  }

  /** Cancel the old plans and empty the old follow-up dates. Every change is recorded for undo. */
  async apply(user: Who, body?: { cutoff?: unknown } | null) {
    this.assertManager(user);
    const cutoff = resolveCutoff(body?.cutoff);
    const { plans, leads } = await this.scope(cutoff);
    const planIds = plans.filter((p) => p.verdict === 'clear').map((p) => p.id);
    const leadIds = leads.filter((l) => l.verdict === 'clear').map((l) => l.id);
    if (!planIds.length && !leadIds.length) return { batchId: null, cutoff: cutoff.ymd, plans: 0, leads: 0 };

    const batchId = randomUUID();
    // One instant for every row: the mark undo looks for. Set explicitly, so it is not "now" per row.
    const stamp = new Date();
    const by = user.name?.trim() || null;
    const reason = clearReason(cutoff.ymd, by, cutoff.today);
    const settled = [...SETTLED_PLAN_STATUS] as never;
    const base = { batchId, cutoff: cutoff.ymd, stamp: stamp.toISOString(), by, reason };
    let part = 0;
    let planCount = 0;
    let leadCount = 0;

    for (const ids of chunks(planIds)) {
      part += 1;
      const n = part;
      planCount += await this.prisma.$transaction(async (tx) => {
        // read again inside the transaction: what is recorded is what is overwritten, and a plan
        // checked in or reported since the preview is still left alone
        const rows = (await tx.visitPlan.findMany({
          where: { id: { in: ids }, planDate: { lt: cutoff.dateKey }, status: { notIn: settled } },
          select: {
            id: true, status: true, checkinSkippedReason: true,
            communicationType: true, checkin: { select: { id: true } }, report: { select: { id: true } },
          },
        })).filter((r) => !isWorked(r));
        for (const g of groupBy(rows, (r) => JSON.stringify([r.status, r.checkinSkippedReason]))) {
          const { status, checkinSkippedReason: previous } = g[0];
          await tx.visitPlan.updateMany({
            where: { id: { in: g.map((r) => r.id) }, status, checkinSkippedReason: previous },
            data: { status: 'cancelled', checkinSkippedReason: writtenReason(previous, reason), updatedAt: stamp },
          });
        }
        const changed = new Set((await tx.visitPlan.findMany({ where: { id: { in: ids }, updatedAt: stamp }, select: { id: true } })).map((r) => r.id));
        const items: ClearedPlan[] = rows.filter((r) => changed.has(r.id)).map((r) => ({
          id: r.id, status: r.status, reason: r.checkinSkippedReason, written: writtenReason(r.checkinSkippedReason, reason),
        }));
        if (items.length) {
          const meta: ClearPart = { ...base, kind: 'plans', part: n, note: `${items.length} plans closed`, plans: items };
          await tx.auditLog.create({ data: { userId: user.id, action: 'update', entity: CLEAR_ENTITY, entityId: batchId, metadata: meta as never } });
        }
        return items.length;
      }, TX);
    }

    for (const ids of chunks(leadIds)) {
      part += 1;
      const n = part;
      leadCount += await this.prisma.$transaction(async (tx) => {
        const rows = await tx.customerLead.findMany({
          where: { id: { in: ids }, status: 'active', nextFollowUpAt: { lt: cutoff.instant } },
          select: { id: true, nextFollowUpAt: true },
        });
        // grouped on the date itself, so the WHERE checks each row still has the date being recorded
        for (const g of groupBy(rows, (r) => r.nextFollowUpAt?.toISOString() ?? '')) {
          await tx.customerLead.updateMany({
            where: { id: { in: g.map((r) => r.id) }, status: 'active', nextFollowUpAt: g[0].nextFollowUpAt },
            data: { nextFollowUpAt: null, updatedAt: stamp },
          });
        }
        const changed = new Set((await tx.customerLead.findMany({ where: { id: { in: ids }, updatedAt: stamp }, select: { id: true } })).map((r) => r.id));
        const items: ClearedLead[] = rows.filter((r) => changed.has(r.id)).map((r) => ({
          id: r.id, nextFollowUpAt: r.nextFollowUpAt?.toISOString() ?? null,
        }));
        if (items.length) {
          const meta: ClearPart = { ...base, kind: 'leads', part: n, note: `${items.length} lead follow-up dates cleared`, leads: items };
          await tx.auditLog.create({ data: { userId: user.id, action: 'update', entity: CLEAR_ENTITY, entityId: batchId, metadata: meta as never } });
        }
        return items.length;
      }, TX);
    }

    return { batchId, cutoff: cutoff.ymd, plans: planCount, leads: leadCount, reason };
  }

  /** The most recent clear, as the dialog shows it; null when there has been none. */
  async lastClear() {
    const batchId = await this.latestBatchId();
    if (!batchId) return null;
    const c = await this.loadClear(batchId);
    if (!c) return null;
    return {
      batchId, at: c.at, by: c.by, cutoff: c.cutoff, plans: c.plans.length, leads: c.leads.length,
      undone: c.undone,
    };
  }

  private async latestBatchId(): Promise<string | null> {
    const row = await this.prisma.auditLog.findFirst({
      where: { entity: CLEAR_ENTITY }, orderBy: { createdAt: 'desc' }, select: { entityId: true },
    });
    return row?.entityId ?? null;
  }

  /** All the audit records of one clear, put back together, and its undo if it has had one. */
  private async loadClear(batchId: string) {
    const rows = await this.prisma.auditLog.findMany({
      where: { entity: CLEAR_ENTITY, entityId: batchId }, orderBy: { createdAt: 'asc' }, select: { metadata: true, createdAt: true },
    });
    const parts = rows.map((r) => r.metadata as unknown as ClearPart).filter((m) => m && typeof m === 'object');
    if (!parts.length) return null;
    const undo = await this.prisma.auditLog.findFirst({
      where: { entity: UNDO_ENTITY, entityId: batchId }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, metadata: true },
    });
    const u = (undo?.metadata ?? null) as Record<string, unknown> | null;
    return {
      at: rows[0].createdAt,
      by: parts[0].by ?? null,
      cutoff: parts[0].cutoff,
      stamp: parts[0].stamp,
      plans: parts.flatMap((p) => p.plans ?? []),
      leads: parts.flatMap((p) => p.leads ?? []),
      undone: undo ? {
        at: undo.createdAt, by: (u?.by as string | null) ?? null,
        restoredPlans: Number(u?.restoredPlans ?? 0), skippedPlans: Number(u?.skippedPlans ?? 0),
        restoredLeads: Number(u?.restoredLeads ?? 0), skippedLeads: Number(u?.skippedLeads ?? 0),
      } : null,
    };
  }

  /**
   * Put the most recent clear back - only that one, only once, and only on rows nobody has changed
   * since (see the note at the top of this class for how that is told).
   */
  async undo(user: Who, body?: { batchId?: unknown } | null) {
    this.assertManager(user);
    const batchId = typeof body?.batchId === 'string' ? body.batchId.trim() : '';
    if (!batchId) throw new BadRequestException('Say which clear to undo.');
    const latest = await this.latestBatchId();
    if (!latest) throw new NotFoundException('There is no clear to undo.');
    if (latest !== batchId) throw new BadRequestException('Only the most recent clear can be undone.');
    const clear = await this.loadClear(batchId);
    if (!clear) throw new NotFoundException('There is no clear to undo.');
    if (clear.undone) throw new BadRequestException('This clear has already been undone.');
    const stamp = new Date(clear.stamp);
    if (Number.isNaN(stamp.getTime())) throw new BadRequestException('This clear has no record of when it ran, so it cannot be undone safely.');

    let restoredPlans = 0;
    const planGroups = groupBy(clear.plans, (p) => JSON.stringify([p.status, p.reason, p.written]));
    for (const batch of chunks(planGroups, 100)) {
      restoredPlans += await this.prisma.$transaction(async (tx) => {
        let n = 0;
        for (const g of batch) {
          const { status, reason, written } = g[0];
          for (const ids of chunks(g.map((p) => p.id), 1000)) {
            const r = await tx.visitPlan.updateMany({
              where: { id: { in: ids }, status: 'cancelled', checkinSkippedReason: written, updatedAt: stamp },
              data: { status: status as never, checkinSkippedReason: reason },
            });
            n += r.count;
          }
        }
        return n;
      }, TX);
    }

    let restoredLeads = 0;
    const leadGroups = groupBy(clear.leads, (l) => l.nextFollowUpAt ?? '');
    for (const batch of chunks(leadGroups, 100)) {
      restoredLeads += await this.prisma.$transaction(async (tx) => {
        let n = 0;
        for (const g of batch) {
          const was = g[0].nextFollowUpAt ? new Date(g[0].nextFollowUpAt) : null;
          for (const ids of chunks(g.map((l) => l.id), 1000)) {
            const r = await tx.customerLead.updateMany({
              where: { id: { in: ids }, nextFollowUpAt: null, updatedAt: stamp },
              data: { nextFollowUpAt: was },
            });
            n += r.count;
          }
        }
        return n;
      }, TX);
    }

    const result = {
      batchId,
      restoredPlans, skippedPlans: clear.plans.length - restoredPlans,
      restoredLeads, skippedLeads: clear.leads.length - restoredLeads,
    };
    const by = user.name?.trim() || null;
    await this.prisma.auditLog.create({
      data: {
        userId: user.id, action: 'restore', entity: UNDO_ENTITY, entityId: batchId,
        metadata: { ...result, by, note: `${restoredPlans} plans and ${restoredLeads} lead follow-up dates put back` } as never,
      },
    });
    return result;
  }
}
