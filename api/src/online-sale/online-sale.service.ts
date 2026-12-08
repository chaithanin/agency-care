import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash } from 'crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../notification-outbox/outbox.service';
import { CatchCron } from '../common/catch-cron';
import { businessDay, businessInstants, dayRangeFilter } from '../common/day-range';
import { isSellingPosition, ASSIGNER_POSITIONS, SELLING_POSITIONS } from '../common/positions';
import type { RequestUser } from '../common/current-user.decorator';
import { originOf, originWhere } from '../customer-lead/origin.rules';
import { CLOSED_LEAD_STATES } from '../customer-lead/lead-status';
import { CustomerLeadService } from '../customer-lead/customer-lead.service';
import {
  ESCALATE_AFTER_MINUTES, ONLINE_BASE, QUEUE_VIEWS, QueueView, canUseOnlineSale, responseStats, viewWhere,
} from './online-sale.rules';

const PAGE = 50;
/** The dashboard reads at most this many leads; it says so when it hits it. */
const SUMMARY_CAP = 20_000;
/** One assignment message per seller per action, however many leads it carried. */
const ASSIGN_EVENT = 'lead_assigned';
export const DUE_EVENT = 'online_lead_response_due';
export const OVERDUE_EVENT = 'online_lead_overdue';

/**
 * Online Sale, phase 1 (owner, 2026-11-27). The queue of online leads, bulk assignment (the seller
 * is told), the dashboard, and the 15-minute job that reminds about the 1-hour first answer and
 * tells managers when it slips. Contacts are recorded by CustomerLeadService.recordContact.
 *
 * Who: managers, admins and super admins by role, Online Sale staff by POSITION — checked here,
 * in each method, because RolesGuard lets managers past any list and an Online Sale holds role
 * `sales` like every field seller (who keeps seeing only their own leads).
 */
@Injectable()
export class OnlineSaleService {
  private readonly logger = new Logger(OnlineSaleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly customers: CustomerLeadService,
  ) {}

  /** Refuses anybody who may not use Online Sale. The Unified Inbox asks it too. */
  async viewer(user: RequestUser) {
    const emp = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true, position: true, name: true } }).catch(() => null);
    if (!canUseOnlineSale(user, emp?.position)) throw new ForbiddenException('Online Sale is for Online Sale staff and managers');
    return { employeeId: emp?.id ?? null, name: emp?.name ?? null };
  }

  /** May this person open Online Sale? The menu asks; the answer is the same rule every route uses. */
  async access(user: RequestUser) {
    const emp = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { position: true } }).catch(() => null);
    return { allowed: canUseOnlineSale(user, emp?.position) };
  }

  async queue(user: RequestUser, q: { view?: string; origin?: string; search?: string; page?: string }) {
    const me = await this.viewer(user);
    const view: QueueView = (QUEUE_VIEWS as string[]).includes(q.view ?? '') ? (q.view as QueueView) : 'unassigned';
    const now = new Date();
    const ctx = { employeeId: me.employeeId, now, endOfToday: businessDay(now).endExclusive };
    const and: Prisma.CustomerLeadWhereInput[] = [ONLINE_BASE];
    const origin = originWhere((q.origin ?? '').split(',').filter(Boolean));
    if (origin) and.push(origin);
    const s = (q.search ?? '').trim();
    if (s) and.push({ OR: [
      { name: { contains: s, mode: 'insensitive' } }, { email: { contains: s, mode: 'insensitive' } },
      { phone: { contains: s } }, { mobile: { contains: s } }, { source: { contains: s, mode: 'insensitive' } },
    ] });
    const base: Prisma.CustomerLeadWhereInput = { AND: and };
    const page = Math.max(1, Math.min(200, Number(q.page) || 1));

    const [rows, total, counts] = await Promise.all([
      this.prisma.customerLead.findMany({
        where: { AND: [base, viewWhere(view, ctx)] },
        // waiting the longest for a first answer first, then the newest
        orderBy: [{ responseDueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
        skip: (page - 1) * PAGE, take: PAGE,
        select: {
          id: true, name: true, phone: true, mobile: true, email: true, source: true, onlineChannel: true, dataSource: true,
          status: true, ownerIds: true, createdAt: true, originalCreatedAt: true, responseDueAt: true, firstContactedAt: true,
          lastContactedAt: true, nextFollowUpAt: true, interestedIn: true,
        },
      }),
      this.prisma.customerLead.count({ where: { AND: [base, viewWhere(view, ctx)] } }),
      Promise.all(QUEUE_VIEWS.map((v) => this.prisma.customerLead.count({ where: { AND: [base, viewWhere(v, ctx)] } }))),
    ]);
    const ownerIds = [...new Set(rows.flatMap((r) => r.ownerIds ?? []))];
    const owners = ownerIds.length ? await this.prisma.employee.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } }) : [];
    const ownerName = new Map(owners.map((o) => [o.id, o.name]));
    return {
      view, page, pageSize: PAGE, total,
      counts: Object.fromEntries(QUEUE_VIEWS.map((v, i) => [v, counts[i]])),
      items: rows.map((r) => ({
        ...r,
        origin: originOf(r.dataSource, r.onlineChannel),
        owners: (r.ownerIds ?? []).map((id) => ({ id, name: ownerName.get(id) ?? null })),
        late: !r.firstContactedAt && !!r.responseDueAt && r.responseDueAt.getTime() < now.getTime(),
      })),
    };
  }

  /** The people a lead may be given to: active sellers (Sales, Closer, Online Sale). */
  async sellers(user: RequestUser) {
    await this.viewer(user);
    const emps = await this.prisma.employee.findMany({
      where: { isActive: true, position: { in: [...SELLING_POSITIONS] as never } },
      select: { id: true, name: true, position: true, userId: true },
      orderBy: { name: 'asc' },
    });
    return emps.map((e) => ({ id: e.id, name: e.name, position: e.position, canBeTold: !!e.userId }));
  }

  /**
   * Give online leads to one seller. Only ONLINE leads (this is not a back door to reassigning the
   * whole customer book), only to an active seller. The seller is told once per action — a list of
   * names, not one LINE message per lead — through `lead_assigned` (its own switch, LINE by default).
   */
  async assign(user: RequestUser, body: { leadIds?: unknown; employeeId?: unknown }) {
    const me = await this.viewer(user);
    const ids = Array.isArray(body?.leadIds) ? [...new Set(body.leadIds.filter((x): x is string => typeof x === 'string' && !!x))] : [];
    if (!ids.length) throw new BadRequestException('Choose at least one lead');
    if (ids.length > 500) throw new BadRequestException('At most 500 leads at a time');
    const employeeId = typeof body?.employeeId === 'string' ? body.employeeId : '';
    const seller = employeeId ? await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true, name: true, isActive: true, position: true, userId: true } }) : null;
    if (!seller || !seller.isActive || !isSellingPosition(seller.position)) throw new BadRequestException('Choose an active Sales, Closer or Online Sale person');

    const leads = await this.prisma.customerLead.findMany({ where: { id: { in: ids }, ...ONLINE_BASE }, select: { id: true, name: true, ownerIds: true } });
    if (leads.length !== ids.length) throw new BadRequestException('Only online leads can be assigned here');
    const changed = leads.filter((l) => !(l.ownerIds?.length === 1 && l.ownerIds[0] === seller.id));
    // Through the customer's own update, one lead at a time — the SAME path as reassigning on the
    // customer page (review, 2026-11-27): it moves the lead's deals to the new seller and writes the
    // per-lead "assign" entry the deal timeline shows. A bulk write here skipped both.
    for (const l of changed) await this.customers.update(l.id, { ownerIds: [seller.id] }, user as never);

    let told = 0;
    if (changed.length && seller.userId) {
      const names = changed.slice(0, 10).map((l) => `• ${l.name}`).join('\n');
      const more = changed.length > 10 ? `\n… and ${changed.length - 10} more` : '';
      told = await this.outbox.emit(ASSIGN_EVENT, [seller.userId], {
        refId: `online-assign:${seller.id}:${Date.now()}`,
        title: changed.length === 1 ? 'An online lead was assigned to you' : `${changed.length} online leads were assigned to you`,
        body: `${names}${more}\nAssigned by ${me.name ?? 'Online Sale'}. Answer within 1 hour.`,
        link: changed.length === 1 ? `/customers/${changed[0].id}` : '/online-sale?view=mine',
      });
    }
    return { assigned: changed.length, unchanged: leads.length - changed.length, seller: { id: seller.id, name: seller.name }, told: told > 0 };
  }

  /** The dashboard: per source and day, the backlog, first-response, and what the leads became. */
  async summary(user: RequestUser, q: { from?: string; to?: string }) {
    await this.viewer(user);
    const now = new Date();
    const asked = businessInstants(dayRangeFilter(q.from, q.to)) ?? {};
    // a range always has a start (only `to=` used to read every online lead there is)
    const range = { ...asked, gte: asked.gte ?? new Date((asked.lt ?? now).getTime() - 30 * 86_400_000) };
    // When a lead ARRIVED is when the customer reached out (Zoho's own date for the November
    // import), not the day it was copied in — or 26 Nov reads as one huge day (review, 2026-11-27).
    const leads = await this.prisma.customerLead.findMany({
      where: { ...ONLINE_BASE, OR: [{ originalCreatedAt: range }, { originalCreatedAt: null, createdAt: range }] },
      select: { id: true, createdAt: true, originalCreatedAt: true, dataSource: true, onlineChannel: true, responseDueAt: true, firstContactedAt: true, ownerIds: true },
      take: SUMMARY_CAP,
    });
    const ids = leads.map((l) => l.id);
    const [viewings, deals, unassignedNow] = await Promise.all([
      // a cancelled or missed appointment is not a viewing; a cancelled or legacy deal is not a deal
      ids.length ? this.prisma.appointment.findMany({ where: { leadId: { in: ids }, deletedAt: null, status: { notIn: ['cancelled', 'no_show'] } }, select: { leadId: true }, distinct: ['leadId'] }).catch(() => []) : [],
      ids.length ? this.prisma.booking.findMany({ where: { leadId: { in: ids }, deletedAt: null, status: { not: 'cancelled' }, NOT: { dataScope: 'legacy' } }, select: { leadId: true }, distinct: ['leadId'] }).catch(() => []) : [],
      this.prisma.customerLead.count({ where: { AND: [ONLINE_BASE, viewWhere('unassigned', { employeeId: null, now, endOfToday: now })] } }),
    ]);
    const viewed = new Set(viewings.map((v) => v.leadId));
    const dealt = new Set(deals.map((d) => d.leadId));

    const byOrigin: Record<string, { leads: number; assigned: number; viewing: number; deal: number }> = {};
    const byDay: Record<string, Record<string, number>> = {};
    for (const l of leads) {
      const o = originOf(l.dataSource, l.onlineChannel);
      const row = (byOrigin[o] ??= { leads: 0, assigned: 0, viewing: 0, deal: 0 });
      row.leads++;
      if (l.ownerIds?.length) row.assigned++;
      if (viewed.has(l.id)) row.viewing++;
      if (dealt.has(l.id)) row.deal++;
      const day = businessDay(l.originalCreatedAt ?? l.createdAt).ymd;
      (byDay[day] ??= {})[o] = (byDay[day]?.[o] ?? 0) + 1;
    }
    return {
      from: range.gte, to: (range as { lt?: Date }).lt ?? null,
      total: leads.length,
      capped: leads.length >= SUMMARY_CAP,
      unassignedNow,
      response: responseStats(leads, now),
      byOrigin,
      byDay: Object.entries(byDay).sort(([a], [b]) => a.localeCompare(b)).map(([day, v]) => ({ day, ...v })),
      viewing: viewed.size,
      deal: dealt.size,
    };
  }

  // ─── the 1-hour target: remind, then escalate ────────────────────────────────────────────

  /**
   * Every 15 minutes, 08:00–20:45 Bangkok. A lead whose first-answer target has come is reminded
   * ONCE — to its seller, or to Online Sale staff while nobody has it. An hour past the target,
   * managers AND Online Sale staff are told ONCE (Online Sale added by the owner, 2026-11-28: they
   * are the ones who hand the lead on). Each person gets one message per run listing the leads.
   */
  @Cron('*/15 8-20 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron({ everySeconds: 900 })
  async scheduledReminders() {
    if (process.env.ONLINE_SALE_REMINDERS_DISABLED === 'true') return;
    if (!this.prisma.migrationsDone) return;
    await this.remind(new Date());
  }

  async remind(now: Date) {
    // still owed a first answer: online, not legacy, not closed / ended / lost
    const waiting = { ...ONLINE_BASE, firstContactedAt: null, NOT: { status: { in: [...CLOSED_LEAD_STATES] } } } as Prisma.CustomerLeadWhereInput;
    const due = await this.prisma.customerLead.findMany({
      where: { ...waiting, responseDueAt: { lte: now }, responseAlertedAt: null },
      select: { id: true, name: true, ownerIds: true }, take: 500,
    });
    let reminded = 0;
    const told = new Set<string>();
    // only people who can act on it: an active employee with an active login (review, 2026-11-27)
    const reachable = async (where: Prisma.EmployeeWhereInput) => this.prisma.employee.findMany({
      where: { ...where, isActive: true, userId: { not: null }, user: { isActive: true } }, select: { id: true, userId: true },
    });
    const onlineSaleStaff = async () => reachable({ position: { in: [...ASSIGNER_POSITIONS] as never } });
    if (due.length) {
      const byUser = new Map<string, { id: string; name: string }[]>();
      const owned = due.filter((l) => l.ownerIds?.length);
      const ownerEmps = owned.length ? await reachable({ id: { in: [...new Set(owned.flatMap((l) => l.ownerIds))] } }) : [];
      const userOf = new Map(ownerEmps.map((e) => [e.id, e.userId!]));
      // a lead whose owners are all gone goes to Online Sale staff, like one nobody has
      const unowned = due.filter((l) => !l.ownerIds?.some((e) => userOf.has(e)));
      for (const l of owned) for (const e of l.ownerIds) { const u = userOf.get(e); if (u) byUser.set(u, [...(byUser.get(u) ?? []), l]); }
      if (unowned.length) {
        for (const s of await onlineSaleStaff()) byUser.set(s.userId!, [...(byUser.get(s.userId!) ?? []), ...unowned]);
      }
      for (const [userId, list] of byUser) {
        const sent = await this.outbox.emit(DUE_EVENT, [userId], {
          // the same leads to the same person always share a ref, so a run repeated after a crash dedups
          refId: `online-due:${refOf(list)}`,
          title: list.length === 1 ? 'An online lead is waiting for its first answer' : `${list.length} online leads are waiting for their first answer`,
          body: `${list.slice(0, 10).map((l) => `• ${l.name}`).join('\n')}${list.length > 10 ? `\n… and ${list.length - 10} more` : ''}\nThe 1-hour target has come.`,
          link: '/online-sale?view=overdue',
        });
        reminded += sent;
        if (sent) for (const l of list) told.add(l.id);
      }
      // marked only where somebody was actually told; the rest are tried again next run (and the
      // managers' escalation an hour later catches them either way)
      if (told.size) await this.prisma.customerLead.updateMany({ where: { id: { in: [...told] } }, data: { responseAlertedAt: now } });
      const nobody = due.length - told.size;
      if (nobody) this.logger.warn(`Online Sale: ${nobody} due online lead(s) had nobody to remind (no active seller or Online Sale staff with a login)`);
    }

    const late = await this.prisma.customerLead.findMany({
      where: { ...waiting, responseDueAt: { lte: new Date(now.getTime() - ESCALATE_AFTER_MINUTES * 60_000) }, responseEscalatedAt: null },
      select: { id: true, name: true }, take: 500,
    });
    let escalated = 0;
    if (late.length) {
      // managers and Online Sale staff, each once even if they are both
      const to = [...new Set([...(await this.outbox.managerUserIds()), ...(await onlineSaleStaff()).map((e) => e.userId!)])];
      escalated = await this.outbox.emit(OVERDUE_EVENT, to, {
        refId: `online-overdue:${refOf(late)}`,
        title: `${late.length} online ${late.length === 1 ? 'lead is' : 'leads are'} still unanswered an hour past the 1-hour target`,
        body: `${late.slice(0, 10).map((l) => `• ${l.name}`).join('\n')}${late.length > 10 ? `\n… and ${late.length - 10} more` : ''}`,
        link: '/online-sale?view=overdue',
      });
      if (escalated) await this.prisma.customerLead.updateMany({ where: { id: { in: late.map((l) => l.id) } }, data: { responseEscalatedAt: now } });
    }
    if (due.length || late.length) this.logger.log(`Online Sale reminders: ${due.length} due (${reminded} sent), ${late.length} escalated (${escalated} sent)`);
    return { due: due.length, reminded, late: late.length, escalated };
  }
}

/** A short, stable reference for a set of leads (sorted ids, hashed). */
function refOf(leads: { id: string }[]): string {
  return createHash('sha1').update(leads.map((l) => l.id).sort().join(',')).digest('hex').slice(0, 16);
}
