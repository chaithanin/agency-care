import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, recordAudit } from '../audit/audit-record';
import { readAppSetting, writeAppSetting } from '../common/app-settings';
import { assertInternal } from '../common/deal-visibility';
import { canManageNotifications } from '../notification-outbox/channels';
import type { RequestUser } from '../common/current-user.decorator';
import {
  PLAN_CREATED_RECIPIENTS_KEY, type PlanBrief, type PlanVia, cleanRecipients, notifyWhom, planCreatedMessage, readRecipients,
} from './plan-created.rules';

/** A plan as the creating path already holds it; names are looked up when the path did not read them. */
export interface PlannedPlan {
  id?: string | null;
  agencyId: string;
  employeeId: string;
  planDate: Date | string;
  actionType?: string | null;
  workflowTemplate?: string | null;
  plannedCommunicationType?: string | null;
  agencyName?: string | null;
  employeeName?: string | null;
}

/** Who entered the plans. A path with no person (a scheduled job) passes nobody and nothing is sent. */
export interface PlanActor { id: string; name?: string | null }

/**
 * "A seller enters a plan": the people chosen in the Notification Center are told, once per save
 * (plan-created.rules.ts). Called by VisitService (createPlan, bulk) and AgencyMatrixService (a mark
 * that makes a plan), always AFTER the plan is written and never awaited by them: a notification that
 * fails, or a recipients list that cannot be read, never fails or slows the plan.
 */
@Injectable()
export class PlanCreatedService {
  private readonly logger = new Logger(PlanCreatedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotificationService,
    @Optional() private readonly gate?: NotificationGate,
    @Optional() private readonly audit?: AuditService,
  ) {}

  /** The chosen people, as saved; nobody when nothing was saved yet. */
  async recipientIds(): Promise<string[]> {
    const row = await readAppSetting(this.prisma, PLAN_CREATED_RECIPIENTS_KEY);
    return readRecipients(row?.value);
  }

  /**
   * Tell the chosen people about plans one person just entered. Returns how many were told; never
   * throws. `total` is how many were really written when the path knows it (a bulk plan skips the
   * ones that already existed).
   */
  async planned(actor: PlanActor | null | undefined, plans: PlannedPlan[], opts: { via: PlanVia; total?: number }): Promise<number> {
    try {
      if (!actor?.id || !plans.length || opts.total === 0) return 0;
      // the switch first: off means not even the list is read
      if (this.gate && !(await this.gate.isOn('plan_created'))) return 0;
      const wanted = notifyWhom(await this.recipientIds(), actor.id);
      if (!wanted.length) return 0;
      // somebody who left since they were chosen is skipped, not told
      const active = new Set((await this.prisma.user.findMany({ where: { id: { in: wanted }, isActive: true }, select: { id: true } })).map((u) => u.id));
      const to = wanted.filter((id) => active.has(id));
      if (!to.length) return 0;

      const briefs = await this.briefs(plans);
      const creatorName = actor.name?.trim()
        || (await this.prisma.user.findUnique({ where: { id: actor.id }, select: { name: true } }).catch(() => null))?.name
        || 'Somebody';
      const msg = planCreatedMessage({ creatorName, plans: briefs, total: opts.total, via: opts.via });
      if (!msg) return 0;

      let told = 0;
      for (const userId of to) {
        // the bell, the live toast and the phone push together; the switch and the In-app channel are asked again inside
        const n = await this.notify.createInAppFor('plan_created', userId, `🗓️ ${msg.title}`, msg.body, 'plan_created', msg.link, { tag: msg.tag })
          .catch((e: Error) => { this.logger.warn(`Plan notification to ${userId} not sent: ${e.message}`); return null; });
        if (n) told++;
      }
      return told;
    } catch (e) {
      this.logger.warn(`Plan notification skipped: ${(e as Error).message}`);
      return 0;
    }
  }

  /** The agency and seller names the message needs, read once for all the plans. */
  private async briefs(plans: PlannedPlan[]): Promise<PlanBrief[]> {
    const agencyIds = [...new Set(plans.filter((p) => !p.agencyName).map((p) => p.agencyId))];
    const employeeIds = [...new Set(plans.filter((p) => !p.employeeName).map((p) => p.employeeId))];
    const [agencies, employees] = await Promise.all([
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      employeeIds.length ? this.prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, name: true } }) : [],
    ]);
    const agencyName = new Map(agencies.map((a) => [a.id, a.name]));
    const employeeName = new Map(employees.map((e) => [e.id, e.name]));
    return plans.map((p) => ({
      id: p.id ?? null,
      agencyName: p.agencyName ?? agencyName.get(p.agencyId) ?? null,
      sellerName: p.employeeName ?? employeeName.get(p.employeeId) ?? null,
      planDate: p.planDate,
      actionType: p.actionType ?? null,
      workflowTemplate: p.workflowTemplate ?? null,
      plannedCommunicationType: p.plannedCommunicationType ?? null,
    }));
  }

  // ─── the list, on the Notification Center page ─────────────────────────────────────────────

  /** The chosen people with their names, and whether this reader may change them. */
  async settings(user: RequestUser) {
    assertInternal(user, 'Notifications');
    const row = await readAppSetting(this.prisma, PLAN_CREATED_RECIPIENTS_KEY);
    const ids = readRecipients(row?.value);
    const [people, by] = await Promise.all([
      ids.length ? this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, isActive: true } }) : [],
      row?.updatedById ? this.prisma.user.findUnique({ where: { id: row.updatedById }, select: { name: true } }) : null,
    ]);
    const byId = new Map(people.map((p) => [p.id, p]));
    return {
      userIds: ids,
      people: ids.map((id) => ({ id, name: byId.get(id)?.name ?? null, active: !!byId.get(id)?.isActive })),
      version: row ? row.updatedAt.toISOString() : 'default',
      updatedAt: row?.updatedAt ?? null,
      updatedBy: by?.name ?? null,
      canEdit: canManageNotifications(user.role),
    };
  }

  /** Save the list. The same people who may switch notifications on and off (canManageNotifications). */
  async save(user: RequestUser, body: { userIds?: unknown; version?: unknown }) {
    assertInternal(user, 'Notifications');
    if (!canManageNotifications(user.role)) throw new ForbiddenException('Only an administrator, super admin or manager can choose who is told about new plans.');
    const before = await readAppSetting(this.prisma, PLAN_CREATED_RECIPIENTS_KEY);
    const version = before ? before.updatedAt.toISOString() : 'default';
    if (body?.version !== undefined && String(body.version) !== version) {
      throw new ConflictException('Somebody changed this list since you opened it. Reload the page to see what they saved.');
    }
    const asked = Array.isArray(body?.userIds) ? body.userIds.filter((x): x is string => typeof x === 'string') : [];
    const active = asked.length
      ? await this.prisma.user.findMany({ where: { id: { in: asked }, isActive: true }, select: { id: true, name: true } })
      : [];
    const clean = cleanRecipients(body, new Set(active.map((u) => u.id)));
    if ('error' in clean) throw new BadRequestException(clean.error);
    const at = await writeAppSetting(this.prisma, PLAN_CREATED_RECIPIENTS_KEY, { userIds: clean.userIds }, user.id);

    // History names the people, not their ids
    const beforeIds = readRecipients(before?.value);
    const named = beforeIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: beforeIds } }, select: { id: true, name: true } })
      : [];
    const names = new Map([...named, ...active].map((u) => [u.id, u.name]));
    const words = (ids: string[]) => ({ recipients: ids.map((id) => names.get(id) ?? id).sort().join(', ') || 'nobody' });
    recordAudit(this.audit, user.id, 'update', 'notification_setting', PLAN_CREATED_RECIPIENTS_KEY, {
      ...auditChanges(before ? words(beforeIds) : null, words(clean.userIds), undefined, { name: 'New plan entered: who is told' }),
    });
    return { userIds: clean.userIds, version: at.toISOString() };
  }
}
