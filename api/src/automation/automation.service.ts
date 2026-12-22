import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { leadAssignedTitle, leadCreatedTitle, leadLink, leadNoticeBody, taskAssignedBody, taskLink } from '../notification/notify-templates';
import { markFirstContact } from '../online-sale/first-contact';
import { SETTLED_PLAN_STATUS } from '../common/overdue-plan';
import { businessDay, businessDayStart } from '../common/day-range';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import type { RequestUser } from '../common/current-user.decorator';
import { CustomerSightService, NOT_YOUR_CUSTOMER, leadInSight } from '../common/customer-sight';
import { sightService } from '../common/sight-ids';

/**
 * Workflow Automation Engine — core.
 * emit(event) → persist (outbox/audit = WF13) → dispatch handlers (idempotent, best-effort)
 * → append timeline (WF10) + notifications (WF12). ห้าม throw กลับเข้า business flow.
 */
@Injectable()
export class WorkflowService {
  private readonly logger = new Logger('WorkflowEngine');
  constructor(private prisma: PrismaService, private notify: NotificationService) {}

  /** จุดเข้าเดียวของ engine — ยิง domain event */
  async emit(type: string, entity: string, entityId: string, payload?: Record<string, unknown>, actorId?: string) {
    let evId: string | undefined;
    try {
      const ev = await this.prisma.workflowEvent.create({
        data: { type, entity, entityId, payload: (payload ?? undefined) as never, actorId: actorId ?? null, status: 'pending' },
      });
      evId = ev.id;
      await this.dispatch(type, entityId, payload ?? {}, actorId);
      await this.prisma.workflowEvent.update({ where: { id: ev.id }, data: { status: 'done' } });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      this.logger.error(`workflow ${type} failed: ${msg}`);
      if (evId) await this.prisma.workflowEvent.update({ where: { id: evId }, data: { status: 'error', error: msg.slice(0, 300) } }).catch(() => {});
    }
  }

  private async dispatch(type: string, entityId: string, payload: Record<string, unknown>, actorId?: string) {
    switch (type) {
      case 'lead.created': return this.onLeadCreated(entityId, payload, actorId);
      case 'deal.created': return this.onDealCreated(entityId, payload, actorId);
      case 'activity.logged': return this.onActivityLogged(entityId, payload, actorId);
      case 'lead.closed': return this.onLeadClosed(entityId, payload, actorId);
      case 'lead.reopened': return this.onLeadReopened(entityId, payload, actorId);
      default: return;
    }
  }

  /** append-only timeline entry */
  async addTimeline(entity: string, entityId: string, type: string, message: string, opts?: { actorId?: string; actorName?: string; meta?: Record<string, unknown> }) {
    await this.prisma.dealTimeline.create({
      data: {
        entity, entityId, type, message,
        actorId: opts?.actorId ?? null, actorName: opts?.actorName ?? null,
        meta: (opts?.meta ?? undefined) as never,
      },
    }).catch(() => {});
  }

  // ── WF1: New Lead → timeline + notify sales + notify manager ──
  private async onLeadCreated(leadId: string, payload: Record<string, unknown>, actorId?: string) {
    const lead = await this.prisma.customerLead.findUnique({ where: { id: leadId }, select: { name: true, ownerIds: true, closerIds: true, createdAt: true } });
    if (!lead) return;
    await this.addTimeline('lead', leadId, 'lead_created', `Lead created: ${lead.name}`, { actorId, actorName: payload.actorName as string | undefined });

    // who it is for — names go in the notification body so nobody has to open the lead to see it
    const ownerIds = lead.ownerIds ?? [];
    const closerIds = (lead as { closerIds?: string[] }).closerIds ?? [];
    const assignedIds = [...new Set([...ownerIds, ...closerIds])];
    const people = assignedIds.length
      ? await this.prisma.employee.findMany({ where: { id: { in: assignedIds } }, select: { id: true, name: true, userId: true } }).catch(() => [])
      : [];
    const nameOf = new Map(people.map((p) => [p.id, p.name]));
    const body = leadNoticeBody({
      leadName: lead.name,
      salesNames: ownerIds.map((id) => nameOf.get(id)),
      closerNames: closerIds.map((id) => nameOf.get(id)),
      createdAt: lead.createdAt,
      createdByName: (payload.actorName as string | undefined) ?? null,
    });
    const link = leadLink(leadId);

    // notify assigned sales + closer
    for (const p of people) {
      if (p.userId) await this.notify.createInAppFor('lead_assigned', p.userId, leadAssignedTitle, body, 'lead_assigned', link).catch(() => {});
    }
    // notify managers
    const mgrs = await this.prisma.user.findMany({ where: { role: { in: ['manager', 'super_admin', 'admin'] as never }, isActive: true }, select: { id: true } });
    for (const m of mgrs) await this.notify.createInAppFor('lead_created', m.id, leadCreatedTitle, body, 'lead_created', link).catch(() => {});
  }

  // ── WF2: Deal auto-created → timeline ── + WF3: Day-0 auto task ──
  private async onDealCreated(dealId: string, payload: Record<string, unknown>, actorId?: string) {
    const name = (payload.dealName as string) || (payload.customerName as string) || dealId;
    await this.addTimeline('deal', dealId, 'deal_created', `Deal created automatically: ${name}`, { actorId, meta: payload });
    const leadId = payload.leadId as string | undefined;
    if (leadId) await this.addTimeline('lead', leadId, 'deal_created', 'Deal created (Open · New Lead)', { actorId });

    // WF3 — Day 0: "Call customer" task, High priority, due today, for the assigned sales
    if (!leadId) return;
    const lead = await this.prisma.customerLead.findUnique({ where: { id: leadId }, select: { name: true, ownerIds: true } });
    const ownerEmpId = lead?.ownerIds?.[0];
    if (!ownerEmpId) return;
    // One live follow-up task per deal (owner, 2026-12-09, 53.jpg): an online deal's 3-day follow-up
    // has already given it one, due today, to the same seller (deals/online-follow-up.rules.ts).
    const followUp = await this.prisma.task.findFirst({ where: { dealId, type: 'auto', status: { notIn: ['done', 'cancelled'] as never } }, select: { id: true } }).catch(() => null);
    if (followUp) return;
    // idempotent — อย่าสร้าง auto call-task ซ้ำถ้ายังเปิดค้างอยู่
    const dup = await this.prisma.task.findFirst({
      where: { tag: 'auto_call', assignedToId: ownerEmpId, customerName: lead!.name, status: { in: ['pending', 'in_progress'] as never } },
      select: { id: true },
    });
    if (dup) return;
    // Bangkok's date (2026-11-28): server midnight is UTC, so a lead assigned before 07:00 got a
    // task due yesterday — overdue the moment it was made.
    const today = businessDay().dateKey;
    const task = await this.prisma.task.create({
      data: {
        title: `Call customer: ${lead!.name}`,
        assignedToId: ownerEmpId, assigneeIds: [ownerEmpId],
        priority: 'high' as never, status: 'pending' as never, tag: 'auto_call',
        dueDate: today, customerName: lead!.name, createdById: actorId ?? null,
        customerLeadId: leadId, // the lead's first planned step: without it the lead's own lists cannot find it
      },
    }).catch(() => null);
    if (task) {
      await this.addTimeline('lead', leadId, 'assigned', 'Auto task created: Call customer (High · due today)', { actorId });
      const emp = await this.prisma.employee.findUnique({ where: { id: ownerEmpId }, select: { name: true, userId: true } });
      if (emp?.userId) {
        const taskBody = taskAssignedBody({
          title: task.title, description: `Follow up on the new lead ${lead!.name}.`,
          assignerName: 'Agency Care (automatic)', assigneeNames: [emp.name],
          assignedAt: task.createdAt, dueDate: task.dueDate,
        });
        await this.notify.createInAppFor('deal_call_task', emp.userId, '📞 Call customer today', taskBody, 'task_assigned', taskLink(task.id)).catch(() => {});
      }
    }
  }

  // ── WF4: activity logged → timeline + update lead follow-up ──
  private async onActivityLogged(leadId: string, payload: Record<string, unknown>, actorId?: string) {
    const channel = String(payload.channel ?? 'Other');
    const tlType = ({ Call: 'call', Email: 'email', Social: 'line', SMS: 'line', LINE: 'line' } as Record<string, string>)[channel] ?? 'meeting';
    const outcome = payload.outcome ? ` — ${payload.outcome}` : '';
    await this.addTimeline('lead', leadId, tlType, `${channel}${outcome}`, { actorId, actorName: payload.actorName as string | undefined });
    const followUp = payload.followUpDate ? new Date(payload.followUpDate as string) : null;
    await this.prisma.customerLead.update({
      where: { id: leadId },
      data: { lastContactedAt: new Date(), ...(followUp && !isNaN(followUp.getTime()) ? { nextFollowUpAt: followUp } : {}) },
    }).catch(() => {});
    // an activity with the customer is an answer: Online Sale's 1-hour target stops here too
    await markFirstContact(this.prisma, leadId);
  }

  // ── WF7: Lead Closed / Lost → timeline + notify owners & managers, cancel open auto-tasks ──
  private async onLeadClosed(leadId: string, payload: Record<string, unknown>, actorId?: string) {
    const name = String(payload.name ?? leadId);
    const reason = payload.reason ? ` — ${String(payload.reason)}` : '';
    const status = String(payload.status ?? 'closed');
    await this.addTimeline('lead', leadId, 'closed', `Lead ${status}${reason}`, { actorId });
    // Cancel any still-open auto-generated tasks for this customer (no point chasing a lost lead).
    await this.prisma.task.updateMany({
      where: { customerName: name, tag: { in: ['auto_call', 'followup'] }, status: { in: ['pending', 'in_progress', 'waiting'] as never } },
      data: { status: 'cancelled' as never, reason: `Lead ${status}` },
    }).catch(() => {});
    // Notify owners + managers
    const lead = await this.prisma.customerLead.findUnique({ where: { id: leadId }, select: { ownerIds: true, closerIds: true } });
    const ids = [...new Set([...((lead?.ownerIds ?? []) as string[]), ...(((lead as { closerIds?: string[] })?.closerIds ?? []) as string[])])];
    if (ids.length) {
      const emps = await this.prisma.employee.findMany({ where: { id: { in: ids }, userId: { not: null } }, select: { userId: true } });
      for (const e of emps) if (e.userId) await this.notify.createInAppFor('lead_status_changed', e.userId, '🔒 Lead closed', `${name}${reason}`, 'lead_closed', `/customers/${leadId}`).catch(() => {});
    }
    const mgrs = await this.prisma.user.findMany({ where: { role: { in: ['manager', 'super_admin', 'admin'] as never }, isActive: true }, select: { id: true } });
    for (const m of mgrs) await this.notify.createInAppFor('lead_status_changed', m.id, '🔒 Lead closed', `${name} (${status})${reason}`, 'lead_closed', `/customers/${leadId}`).catch(() => {});
  }

  // ── WF8: Lead Reopened → timeline + notify; flag if reopened within 90 days of close ──
  private async onLeadReopened(leadId: string, payload: Record<string, unknown>, actorId?: string) {
    const name = String(payload.name ?? leadId);
    const within90 = payload.within90 === true;
    const days = payload.daysSinceClose;
    const note = days !== null && days !== undefined ? ` (closed ${days} day${days === 1 ? '' : 's'} ago)` : '';
    await this.addTimeline('lead', leadId, 'reopened', `Lead reopened${note}${within90 ? ' — within 90 days' : ''}`, { actorId });
    const lead = await this.prisma.customerLead.findUnique({ where: { id: leadId }, select: { ownerIds: true } });
    const ids = (lead?.ownerIds ?? []) as string[];
    if (ids.length) {
      const emps = await this.prisma.employee.findMany({ where: { id: { in: ids }, userId: { not: null } }, select: { userId: true } });
      for (const e of emps) if (e.userId) await this.notify.createInAppFor('lead_status_changed', e.userId, '🔓 Lead reopened', `${name}${note}`, 'lead_reopened', `/customers/${leadId}`).catch(() => {});
    }
    // Reopened-within-90-days is a signal worth a manager's eye.
    if (within90) {
      const mgrs = await this.prisma.user.findMany({ where: { role: { in: ['manager', 'super_admin', 'admin'] as never }, isActive: true }, select: { id: true } });
      for (const m of mgrs) await this.notify.createInAppFor('lead_status_changed', m.id, '🔓 Lead reopened within 90 days', `${name}${note}`, 'lead_reopened', `/customers/${leadId}`).catch(() => {});
    }
  }

  // ── Dashboard (WF14) — today's visits + follow-up, role-scoped ──
  async dashboard(user: { id: string; role?: string; activeRole?: string }) {
    const role = user.role ?? user.activeRole ?? '';
    const isMgr = ['manager', 'super_admin', 'admin'].includes(role);
    let empId: string | undefined;
    if (!isMgr) {
      const e = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } }).catch(() => null);
      empId = e?.id ?? '__none__';
    }
    // Today in Bangkok (owner, 2026-11-19): `today`/`tmr` are date KEYS for `planDate` (@db.Date);
    // `nextFollowUpAt` is a timestamp and takes the instants those days begin at.
    const today = businessDay().dateKey;
    const tmr = new Date(today.getTime() + 86_400_000);
    const planWhere = (extra: Record<string, unknown> = {}) => ({ ...extra, ...(empId ? { employeeId: empId } : {}) });
    const leadWhere = (extra: Record<string, unknown> = {}) => ({ status: 'active', ...extra, ...(empId ? { ownerIds: { has: empId } } : {}) });
    // WF14 pipeline funnel — lead lifecycle, role-scoped (managers see all)
    const leadScope: Record<string, unknown> = empId ? { ownerIds: { has: empId } } : {};
    // ดีลที่ลบแล้ว + legacy ต้องไม่ถูกนับ ไม่งั้น funnel ไม่ตรงกับบอร์ดและรายงาน Lead Status
    const bookingBase = { deletedAt: null, dataScope: { not: 'legacy' } };
    const bookingScope: Record<string, unknown> = empId
      ? { ...bookingBase, OR: [{ saleId: user.id }, { closerId: user.id }, { createdById: user.id }] }
      : { ...bookingBase };
    const [todayVisits, completedToday, todayFollowUp, overdueFollowUp, tomorrowFollowUp, overduePlans,
      fLeads, fActive, fContacted, fDeals, fWon, fLost] = await Promise.all([
      this.prisma.visitPlan.count({ where: planWhere({ planDate: { gte: today, lt: tmr } }) as never }),
      this.prisma.visitPlan.count({ where: planWhere({ planDate: { gte: today, lt: tmr }, status: 'done' }) as never }),
      this.prisma.customerLead.count({ where: leadWhere({ nextFollowUpAt: { gte: businessDayStart(today), lt: businessDayStart(tmr) } }) as never }),
      this.prisma.customerLead.count({ where: leadWhere({ nextFollowUpAt: { lt: businessDayStart(today) } }) as never }),
      this.prisma.customerLead.count({ where: leadWhere({ nextFollowUpAt: { gte: businessDayStart(tmr), lt: businessDayStart(new Date(tmr.getTime() + 86400000)) } }) as never }),
      // PLANS past their date and not finished with. `overdueFollowUp` above counts customer LEADS
      // whose next follow-up has passed — a different thing, which is why it read 1,272 over a
      // table of 28 plans. Same rule as the per-row age in visit.service.listPlans.
      this.prisma.visitPlan.count({
        where: planWhere({ planDate: { lt: today }, status: { notIn: SETTLED_PLAN_STATUS as never } }) as never,
      }),
      this.prisma.customerLead.count({ where: leadScope as never }),
      this.prisma.customerLead.count({ where: { ...leadScope, status: 'active' } as never }),
      this.prisma.customerLead.count({ where: { ...leadScope, status: 'active', lastContactedAt: { not: null } } as never }),
      this.prisma.booking.count({ where: bookingScope as never }),
      this.prisma.customerLead.count({ where: { ...leadScope, status: { in: ['closed', 'ended'] } } as never }),
      this.prisma.customerLead.count({ where: { ...leadScope, status: 'lost' } as never }),
    ]);
    const funnel = { leads: fLeads, active: fActive, contacted: fContacted, deals: fDeals, won: fWon, lost: fLost };
    return { todayVisits, completedToday, todayFollowUp, overdueFollowUp, tomorrowFollowUp, overduePlans, funnel };
  }

  // ── read APIs ──
  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= sightService(this.prisma));
  }

  /**
   * The timeline of one lead or deal — for whoever may see it (owner, 2026-12-10 —
   * common/customer-sight.ts). A manager reads any. Anyone else: a lead in their sight; a deal they
   * are on, or whose customer is in their sight. It used to read any lead's timeline for anybody.
   */
  async listTimeline(entity: string, entityId: string, user: RequestUser) {
    const sight = await this.sight.sightFor(user);
    if (!sight.all) {
      let ok = false;
      if (entity === 'lead') {
        const lead = await this.prisma.customerLead.findUnique({ where: { id: entityId }, select: { id: true, ownerIds: true, closerIds: true, teamId: true, agencyId: true } });
        ok = !!lead && leadInSight(sight, lead);
      } else if (entity === 'deal') {
        const deal = await this.prisma.booking.findUnique({ where: { id: entityId }, select: { saleId: true, closerId: true, createdById: true, leadId: true } });
        const lead = deal?.leadId
          ? await this.prisma.customerLead.findUnique({ where: { id: deal.leadId }, select: { id: true, ownerIds: true, closerIds: true, teamId: true, agencyId: true } })
          : null;
        ok = !!deal && ([deal.saleId, deal.closerId, deal.createdById].some((id) => !!id && sight.userIds.includes(id)) || (!!lead && leadInSight(sight, lead)));
      }
      if (!ok) throw new ForbiddenException(NOT_YOUR_CUSTOMER);
    }
    return this.prisma.dealTimeline.findMany({ where: { entity, entityId }, orderBy: { createdAt: 'asc' }, take: 500 });
  }
  listEvents(limit = 100) {
    return this.prisma.workflowEvent.findMany({ orderBy: { createdAt: 'desc' }, take: Math.min(500, limit) });
  }
}
