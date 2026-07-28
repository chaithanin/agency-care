import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';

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
    const lead = await this.prisma.customerLead.findUnique({ where: { id: leadId }, select: { name: true, ownerIds: true, closerIds: true } });
    if (!lead) return;
    await this.addTimeline('lead', leadId, 'lead_created', `Lead created: ${lead.name}`, { actorId, actorName: payload.actorName as string | undefined });

    // notify assigned sales + closer
    const assignedIds = [...new Set([...(lead.ownerIds ?? []), ...((lead as { closerIds?: string[] }).closerIds ?? [])])];
    if (assignedIds.length) {
      const emps = await this.prisma.employee.findMany({ where: { id: { in: assignedIds }, userId: { not: null } }, select: { userId: true } });
      for (const e of emps) if (e.userId) await this.notify.createInApp(e.userId, '🆕 New lead assigned to you', lead.name, 'lead_assigned', `/customers/${leadId}`).catch(() => {});
    }
    // notify managers
    const mgrs = await this.prisma.user.findMany({ where: { role: { in: ['manager', 'super_admin', 'admin'] as never }, isActive: true }, select: { id: true } });
    for (const m of mgrs) await this.notify.createInApp(m.id, '🆕 New lead created', lead.name, 'lead_created', `/customers/${leadId}`).catch(() => {});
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
    // idempotent — อย่าสร้าง auto call-task ซ้ำถ้ายังเปิดค้างอยู่
    const dup = await this.prisma.task.findFirst({
      where: { tag: 'auto_call', assignedToId: ownerEmpId, customerName: lead!.name, status: { in: ['pending', 'in_progress'] as never } },
      select: { id: true },
    });
    if (dup) return;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const task = await this.prisma.task.create({
      data: {
        title: `Call customer: ${lead!.name}`,
        assignedToId: ownerEmpId, assigneeIds: [ownerEmpId],
        priority: 'high' as never, status: 'pending' as never, tag: 'auto_call',
        dueDate: today, customerName: lead!.name, createdById: actorId ?? null,
      },
    }).catch(() => null);
    if (task) {
      await this.addTimeline('lead', leadId, 'assigned', 'Auto task created: Call customer (High · due today)', { actorId });
      const emp = await this.prisma.employee.findUnique({ where: { id: ownerEmpId }, select: { userId: true } });
      if (emp?.userId) await this.notify.createInApp(emp.userId, '📞 Call customer today', lead!.name, 'task_assigned', `/management/tasks/${task.id}`).catch(() => {});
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
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const tmr = new Date(today); tmr.setDate(tmr.getDate() + 1);
    const planWhere = (extra: Record<string, unknown> = {}) => ({ ...extra, ...(empId ? { employeeId: empId } : {}) });
    const leadWhere = (extra: Record<string, unknown> = {}) => ({ status: 'active', ...extra, ...(empId ? { ownerIds: { has: empId } } : {}) });
    const [todayVisits, completedToday, todayFollowUp, overdueFollowUp, tomorrowFollowUp] = await Promise.all([
      this.prisma.visitPlan.count({ where: planWhere({ planDate: { gte: today, lt: tmr } }) as never }),
      this.prisma.visitPlan.count({ where: planWhere({ planDate: { gte: today, lt: tmr }, status: 'done' }) as never }),
      this.prisma.customerLead.count({ where: leadWhere({ nextFollowUpAt: { gte: today, lt: tmr } }) as never }),
      this.prisma.customerLead.count({ where: leadWhere({ nextFollowUpAt: { lt: today } }) as never }),
      this.prisma.customerLead.count({ where: leadWhere({ nextFollowUpAt: { gte: tmr, lt: new Date(tmr.getTime() + 86400000) } }) as never }),
    ]);
    return { todayVisits, completedToday, todayFollowUp, overdueFollowUp, tomorrowFollowUp };
  }

  // ── read APIs ──
  listTimeline(entity: string, entityId: string) {
    return this.prisma.dealTimeline.findMany({ where: { entity, entityId }, orderBy: { createdAt: 'asc' }, take: 500 });
  }
  listEvents(limit = 100) {
    return this.prisma.workflowEvent.findMany({ orderBy: { createdAt: 'desc' }, take: Math.min(500, limit) });
  }
}
