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

  // ── WF2: Deal auto-created → timeline ──
  private async onDealCreated(dealId: string, payload: Record<string, unknown>, actorId?: string) {
    const name = (payload.dealName as string) || (payload.customerName as string) || dealId;
    await this.addTimeline('deal', dealId, 'deal_created', `Deal created automatically: ${name}`, { actorId, meta: payload });
    if (payload.leadId) await this.addTimeline('lead', payload.leadId as string, 'deal_created', `Deal created (Open · New Lead)`, { actorId });
  }

  // ── read APIs ──
  listTimeline(entity: string, entityId: string) {
    return this.prisma.dealTimeline.findMany({ where: { entity, entityId }, orderBy: { createdAt: 'asc' }, take: 500 });
  }
  listEvents(limit = 100) {
    return this.prisma.workflowEvent.findMany({ orderBy: { createdAt: 'desc' }, take: Math.min(500, limit) });
  }
}
