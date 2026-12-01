import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditQuietly, readBefore } from '../audit/audit-changes';
import { TASK_TEXT } from '../task/task-texts';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { PushService } from '../push/push.service';
import { LineService } from '../notification/line.service';
import { stripSystemFields } from '../common/sanitize';
import { cleanStepOwner, holdsRole, pickStepOwners, stepRole } from './workflow-step-owner.rules';

export interface WorkflowStep {
  title: string;
  description?: string;
  tag?: string;        // call/visit/orientation/customer/followup/followup_hold/...
  offsetDays?: number; // due date offset from the previous step (or from start for step 0)
  /** 'role' = people holding assigneeRole; missing/'tagged' = the staff tagged at start. See workflow-step-owner.rules.ts */
  owner?: 'tagged' | 'role';
  assigneeRole?: string;
  priority?: string;   // urgent / high(Priority) / medium(Regular) / follow_up — ถ้าไม่ระบุใช้ medium
}

/**
 * What a workflow can be FOR (owner, 2026-11-18: "set it up under customer, staff, agency").
 * The ids are of different kinds: a customer is a CustomerLead id, a staff member an EMPLOYEE id,
 * an agency an Agency id. Other entity types already in use (appointment, deal, general) are kept
 * as they were and not looked up.
 */
export const SUBJECT_TYPES = ['customer', 'employee', 'agency'] as const;

export interface StartWorkflowDto {
  templateId?: string;
  name?: string;
  steps?: WorkflowStep[];
  entityType?: string;
  entityId?: string;
  assignedToId?: string; // Employee id — เจ้าของหลัก (defaults to the first tagged staff member)
  assigneeIds?: string[]; // Employee ids — the staff tagged to follow this workflow
  agencyId?: string; // the agency taking part: its tasks carry agencyId → its Tasks tab
}

/**
 * The text the agency receives on LINE. It goes outside the company, so it says only what the agency
 * needs: that a workflow with them has started, and who will follow up. The sample on the
 * Notification Center card is this text.
 */
export function agencyTaggedText(agencyName: string | null | undefined, workflowName: string, ownerName: string | null | undefined): string {
  const hello = agencyName?.trim() ? `Hello ${agencyName.trim()}, ` : 'Hello, ';
  const who = ownerName?.trim() || 'Our team';
  return `${hello}Chaithanin has started "${workflowName}" with you. ${who} will follow up with you on the next steps.`;
}

@Injectable()
export class WorkflowService {
  private readonly logger = new Logger(WorkflowService.name);
  constructor(
    private prisma: PrismaService,
    private push: PushService,
    private gate: NotificationGate,
    private line: LineService,
    // Optional so the specs that build this service by hand keep working. History (2026-12-01):
    // templates and started/cancelled workflows are written to the shared audit log.
    @Optional() private audit?: AuditService,
  ) {}

  // ── Templates ────────────────────────────────────────────────────────
  listTemplates(category?: string) {
    return this.prisma.workflowTemplate.findMany({
      where: { isActive: true, ...(category ? { category } : {}) },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createTemplate(userId: string, dto: { name: string; description?: string; category?: string; steps: WorkflowStep[] }, via?: string) {
    const tpl = await this.prisma.workflowTemplate.create({
      data: {
        name: dto.name,
        description: dto.description,
        category: dto.category,
        steps: (dto.steps ?? []).map(cleanStepOwner) as any,
        createdById: userId,
      },
    });
    auditQuietly(() => this.audit?.log(userId, 'create', 'workflow_template', tpl.id, {
      name: tpl.name, category: tpl.category ?? null, steps: (dto.steps ?? []).length, ...(via ? { via } : {}),
    }));
    return tpl;
  }

  async updateTemplate(id: string, dto: Partial<{ name: string; description: string; category: string; steps: WorkflowStep[]; isActive: boolean }>, actorId?: string) {
    const before = await readBefore(() => this.prisma.workflowTemplate.findUnique({ where: { id } }));
    const updated = await this.prisma.workflowTemplate.update({
      where: { id },
      data: { ...stripSystemFields(dto, ['createdById']), steps: dto.steps ? (dto.steps.map(cleanStepOwner) as any) : undefined },
    });
    // Steps are recorded by count and by their titles' total - the history says "the steps changed",
    // it is not a copy of the template.
    const stepCount = (v: unknown) => (Array.isArray(v) ? v.length : 0);
    const diff = auditChanges(
      { ...(before ?? {}), steps: before ? `${stepCount(before.steps)} steps` : null },
      { name: dto.name, description: dto.description, category: dto.category, isActive: dto.isActive,
        steps: dto.steps ? `${dto.steps.length} steps` : undefined },
    );
    // A re-saved template whose steps were edited but kept their number still changed.
    if (dto.steps && before && !diff.changes.includes('steps') && JSON.stringify(before.steps) !== JSON.stringify(updated.steps)) {
      diff.changes.push('steps');
      diff.before.steps = `${stepCount(before.steps)} steps`;
      diff.after.steps = `${dto.steps.length} steps (edited)`;
    }
    if (diff.changes.length) {
      auditQuietly(() => this.audit?.log(actorId, 'update', 'workflow_template', id, { name: updated.name, ...diff }));
    }
    return updated;
  }

  async deleteTemplate(id: string, actorId?: string) {
    const row = await this.prisma.workflowTemplate.update({ where: { id }, data: { isActive: false } });
    auditQuietly(() => this.audit?.log(actorId, 'delete', 'workflow_template', id, { name: row.name, soft: true }));
    return row;
  }

  /**
   * Keep a running (or finished) workflow's steps as a new template, so the same steps can be run
   * again under other staff. Works for a workflow started without a template (ad-hoc steps) too:
   * its steps live on the instance. Nobody tagged on the instance is copied — a template names no
   * person.
   */
  async saveInstanceAsTemplate(userId: string, id: string, dto: { name?: string; description?: string; category?: string }) {
    const inst = await this.prisma.workflowInstance.findUnique({ where: { id } });
    if (!inst) throw new NotFoundException('Workflow not found');
    let steps: WorkflowStep[] = (inst.steps as unknown as WorkflowStep[]) ?? [];
    if (!steps.length && inst.templateId) {
      const tpl = await this.prisma.workflowTemplate.findUnique({ where: { id: inst.templateId } });
      steps = (tpl?.steps as unknown as WorkflowStep[]) ?? [];
    }
    if (!steps.length) throw new BadRequestException('This workflow has no steps to save');
    // the template's category follows what the workflow was for, where a category of that name exists
    const fromSubject = inst.entityType === 'agency' || inst.entityType === 'customer' ? inst.entityType : 'general';
    return this.createTemplate(userId, {
      name: dto.name?.trim() || inst.name,
      description: dto.description,
      category: dto.category || fromSubject,
      steps,
    }, 'saved from a running workflow');
  }

  /**
   * ยกเลิก workflow ทั้งอัน — ลบเฉพาะงานที่ยังไม่เสร็จ
   * งานที่ทำเสร็จไปแล้วเก็บไว้ (ตัดสายจาก workflow เฉย ๆ) เพราะเป็นประวัติการทำงานจริง ไม่ควรลบทิ้ง
   */
  async deleteInstance(id: string, actorId?: string) {
    const inst = await this.prisma.workflowInstance.findUnique({ where: { id } });
    if (!inst) throw new NotFoundException('Workflow not found');
    const removed = await this.prisma.task.deleteMany({
      where: { workflowInstanceId: id, status: { not: 'done' } },
    });
    const kept = await this.prisma.task.updateMany({
      where: { workflowInstanceId: id, status: 'done' },
      data: { workflowInstanceId: null, workflowStep: null },
    });
    await this.prisma.workflowInstance.delete({ where: { id } });
    auditQuietly(() => this.audit?.log(actorId, 'delete', 'workflow_instance', id, {
      name: inst.name, removedTasks: removed.count, keptCompletedTasks: kept.count,
    }));
    this.logger.log(
      `Workflow ${id} deleted — removed ${removed.count} unfinished task(s), kept ${kept.count} completed`,
    );
    return { ok: true, removedTasks: removed.count, keptCompletedTasks: kept.count };
  }

  // ── Instances ────────────────────────────────────────────────────────
  async listInstances(params: { entityType?: string; entityId?: string; assignedToId?: string; status?: string }) {
    const instances = await this.prisma.workflowInstance.findMany({
      where: {
        ...(params.entityType ? { entityType: params.entityType } : {}),
        ...(params.entityId ? { entityId: params.entityId } : {}),
        // "workflow ของคนนี้" = เจ้าของหลัก หรือเป็นผู้ร่วมทำ
        ...(params.assignedToId
          ? { OR: [{ assignedToId: params.assignedToId }, { assigneeIds: { has: params.assignedToId } }] }
          : {}),
        ...(params.status ? { status: params.status } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    // attach tasks per instance
    const ids = instances.map((i) => i.id);
    const tasks = ids.length
      ? await this.prisma.task.findMany({
          where: { workflowInstanceId: { in: ids } },
          select: {
            id: true, title: true, status: true, tag: true, dueDate: true, workflowInstanceId: true, workflowStep: true, doneAt: true,
            assignedToId: true, assigneeIds: true, agencyId: true,
          },
          orderBy: { workflowStep: 'asc' },
        })
      : [];

    // What each workflow is for, and the agency taking part — one query per kind, not per row.
    const idsOf = (type: string) => [...new Set(instances.filter((i) => i.entityType === type && i.entityId).map((i) => i.entityId!))];
    const agencyOf = (i: { agencyId?: string | null; entityType: string | null; entityId: string | null }) =>
      i.agencyId ?? (i.entityType === 'agency' ? i.entityId : null);
    const agencyIds = [...new Set(instances.map(agencyOf).filter((x): x is string => !!x))];
    const customerIds = idsOf('customer').filter((x) => !x.startsWith('ag:'));
    const employeeIds = idsOf('employee');
    const [leads, emps, agencies] = await Promise.all([
      customerIds.length ? this.prisma.customerLead.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true } }) : [],
      employeeIds.length ? this.prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, name: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true, code: true } }) : [],
    ]);
    const leadName = new Map(leads.map((l) => [l.id, l.name]));
    const empName = new Map(emps.map((e) => [e.id, e.name]));
    const agencyById = new Map(agencies.map((a) => [a.id, a]));

    return instances.map((inst) => {
      const type = inst.entityType ?? null;
      const sid = inst.entityId ?? null;
      const subjectName = !sid ? null
        : type === 'customer' ? leadName.get(sid) ?? null
        : type === 'employee' ? empName.get(sid) ?? null
        : type === 'agency' ? agencyById.get(sid)?.name ?? null
        : null;
      const aId = agencyOf(inst);
      return {
        ...inst,
        subject: type && (SUBJECT_TYPES as readonly string[]).includes(type) && sid ? { type, id: sid, name: subjectName } : null,
        agency: aId ? agencyById.get(aId) ?? { id: aId, name: null, code: null } : null,
        tasks: tasks.filter((t) => t.workflowInstanceId === inst.id),
      };
    });
  }

  /**
   * Create a workflow instance from a template (or ad-hoc steps) and spawn the
   * first task. Subsequent tasks are auto-created as each step is completed.
   *
   * The staff tagged here (assignedToId + assigneeIds, Employee ids) are who "the tagged staff" means
   * for this run — the template names nobody, so the same template runs under different staff.
   */
  async createInstance(userId: string, dto: StartWorkflowDto) {
    // เจ้าของหลักต้องอยู่ในรายชื่อผู้ร่วมทำเสมอ ไม่งั้น task ที่ spawn ออกมาจะไม่ถึงเขา
    const tagged = [...new Set([dto.assignedToId, ...(dto.assigneeIds ?? [])].filter((x): x is string => !!x && typeof x === 'string'))];
    if (!tagged.length) throw new BadRequestException('Tag at least one staff member to follow this workflow');
    const primary = tagged[0];

    let steps: WorkflowStep[] = (dto.steps ?? []).map(cleanStepOwner);
    let name = dto.name ?? 'Workflow';
    if (dto.templateId) {
      const tpl = await this.prisma.workflowTemplate.findUnique({ where: { id: dto.templateId } });
      if (!tpl) throw new NotFoundException('Template not found');
      steps = (tpl.steps as unknown as WorkflowStep[]) ?? [];
      name = dto.name ?? tpl.name;
    }
    if (!steps.length) throw new NotFoundException('Workflow has no steps');

    // Tagged ids must be EMPLOYEE ids. A user id here would create tasks nobody ever sees.
    const found = await this.prisma.employee.findMany({ where: { id: { in: tagged } }, select: { id: true } });
    const known = new Set(found.map((e) => e.id));
    const unknown = tagged.filter((id) => !known.has(id));
    if (unknown.length) throw new BadRequestException(`Unknown staff: ${unknown.join(', ')}`);

    await this.checkSubject(dto.entityType, dto.entityId);
    const agencyId = dto.agencyId ?? (dto.entityType === 'agency' ? dto.entityId : undefined);
    if (agencyId && agencyId !== dto.entityId) {
      const ag = await this.prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
      if (!ag) throw new BadRequestException('Agency not found');
    }

    const inst = await this.prisma.workflowInstance.create({
      data: {
        templateId: dto.templateId,
        name,
        entityType: dto.entityType,
        entityId: dto.entityId,
        agencyId: agencyId ?? null,
        assignedToId: primary,
        assigneeIds: tagged,
        steps: steps as never, // เก็บติดตัว instance เพื่อให้ step ถัดไปหาเจอแม้ไม่ได้มาจาก template
        status: 'active',
        currentStep: 0,
        totalSteps: steps.length,
        createdById: userId,
      },
    });

    await this.spawnStepTask(inst.id, 0, steps[0], {
      owners: await this.resolveStepOwners(steps[0], tagged),
      agencyId,
      createdById: userId,
      instanceName: name,
    });
    auditQuietly(() => this.audit?.log(userId, 'create', 'workflow_instance', inst.id, {
      name, steps: steps.length, templateId: dto.templateId ?? null, entityType: dto.entityType ?? null, entityId: dto.entityId ?? null,
      assigneeIds: tagged,
    }));
    await this.notifyTagged(tagged, name, userId);
    await this.notifyAgency(agencyId, name, primary);

    return this.getInstance(inst.id);
  }

  async getInstance(id: string) {
    const inst = await this.prisma.workflowInstance.findUnique({ where: { id } });
    if (!inst) throw new NotFoundException('Workflow not found');
    const tasks = await this.prisma.task.findMany({
      where: { workflowInstanceId: id },
      orderBy: { workflowStep: 'asc' },
    });
    return { ...inst, tasks };
  }

  /** Called when a workflow-linked task is marked done → advance to next step. */
  async advanceOnTaskDone(instanceId: string, completedStep: number) {
    const inst = await this.prisma.workflowInstance.findUnique({ where: { id: instanceId } });
    if (!inst || inst.status !== 'active') return;
    // step ของ instance มาก่อน — workflow ที่สร้าง step เองไม่มี template ให้อ่าน
    // ของเดิมอ่านจาก template อย่างเดียว ทำให้ workflow แบบ ad-hoc ปิดตัวเองทิ้ง step ที่เหลือหายหมด
    let steps: WorkflowStep[] = (inst.steps as unknown as WorkflowStep[]) ?? [];
    if (!steps.length && inst.templateId) {
      const tpl = await this.prisma.workflowTemplate.findUnique({ where: { id: inst.templateId } });
      steps = (tpl?.steps as unknown as WorkflowStep[]) ?? [];
    }
    const nextStep = completedStep + 1;
    if (!steps.length || nextStep >= inst.totalSteps) {
      await this.prisma.workflowInstance.update({ where: { id: instanceId }, data: { status: 'done', currentStep: inst.totalSteps } });
      return;
    }
    // find the assignee from the just-completed task
    const prevTask = await this.prisma.task.findFirst({ where: { workflowInstanceId: instanceId, workflowStep: completedStep } });
    const primary = inst.assignedToId ?? prevTask?.assignedToId ?? '';
    // ต้องสืบทอดผู้ร่วมทำไปทุก step ไม่งั้นการแชร์จะหลุดหลังจบ step แรก
    const others = inst.assigneeIds?.length ? inst.assigneeIds : (prevTask?.assigneeIds ?? []);
    const tagged = [...new Set([primary, ...others].filter(Boolean))];
    await this.spawnStepTask(instanceId, nextStep, steps[nextStep], {
      owners: await this.resolveStepOwners(steps[nextStep], tagged),
      // the instance's own agency first; a workflow started before 2026-11-18 has none and keeps
      // reading it from the previous step's task, as it always did
      agencyId: inst.agencyId ?? prevTask?.agencyId ?? undefined,
      createdById: inst.createdById ?? undefined,
      instanceName: inst.name,
    });
    await this.prisma.workflowInstance.update({ where: { id: instanceId }, data: { currentStep: nextStep } });
  }

  // ── helpers ───────────────────────────────────────────────────────────

  /** A customer / staff / agency subject must exist; other entity types are not looked up. */
  private async checkSubject(entityType?: string, entityId?: string) {
    if (!entityId || !entityType) return;
    const where = { where: { id: entityId }, select: { id: true } };
    const hit =
      entityType === 'customer' ? (entityId.startsWith('ag:') ? true : await this.prisma.customerLead.findUnique(where))
      : entityType === 'employee' ? await this.prisma.employee.findUnique(where)
      : entityType === 'agency' ? await this.prisma.agency.findUnique(where)
      : true;
    if (!hit) throw new BadRequestException(`${entityType === 'employee' ? 'Staff member' : entityType === 'agency' ? 'Agency' : 'Customer'} not found`);
  }

  /** Employee ids that own this step — rule in workflow-step-owner.rules.ts. */
  private async resolveStepOwners(step: WorkflowStep | undefined, tagged: string[]): Promise<string[]> {
    const role = stepRole(step);
    if (!role) return tagged; // the tagged staff — no lookup, exactly as before
    const rows = await this.prisma.employee.findMany({
      where: { id: { in: tagged } },
      select: { id: true, user: { select: { role: true, activeRole: true, additionalRoles: true } } },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const taggedRows = tagged.map((id) => byId.get(id) ?? { id, user: null });
    // only look further than the tagged staff when none of them holds the role
    const holders = taggedRows.some((r) => holdsRole(r.user, role)) ? [] : await this.prisma.employee.findMany({
      where: {
        isActive: true,
        user: { isActive: true, OR: [{ role: role as never }, { activeRole: role as never }, { additionalRoles: { has: role } }] },
      },
      select: { id: true },
      orderBy: { code: 'asc' },
    });
    return pickStepOwners(step, taggedRows, holders);
  }

  private async spawnStepTask(
    instanceId: string,
    stepIdx: number,
    step: WorkflowStep,
    ctx: { owners: string[]; agencyId?: string; createdById?: string; instanceName: string },
  ) {
    // workflow ที่หลายคนร่วมทำ → task ของทุก step ต้องแชร์ให้ครบคนเดิม ไม่ใช่ตกกับเจ้าของหลักคนเดียว
    const assigneeIds = [...new Set(ctx.owners.filter(Boolean))];
    if (!assigneeIds.length) return;
    const due = new Date();
    due.setDate(due.getDate() + (step.offsetDays ?? 0));
    const task = await this.prisma.task.create({
      data: {
        title: step.title,
        description: step.description ?? TASK_TEXT.workflowStep(ctx.instanceName, stepIdx + 1),
        dueDate: due,
        priority: (step.priority as never) ?? 'medium',
        status: 'pending',
        type: 'auto',
        assignedToId: assigneeIds[0],
        assigneeIds,
        agencyId: ctx.agencyId,
        tag: step.tag,
        createdById: ctx.createdById,
        workflowInstanceId: instanceId,
        workflowStep: stepIdx,
      },
    });
    // แจ้งผู้ร่วมทำทุกคน ไม่ใช่แค่เจ้าของหลัก
    for (const empId of assigneeIds) {
      // The task id travels with the notification so the person can reschedule it from the bell
      // without hunting for it in the list (#36).
      await this.notifyAssignee(empId, `New task: ${step.title}`, `From workflow "${ctx.instanceName}" (step ${stepIdx + 1})`, task.id);
    }
    return task;
  }

  private async notifyAssignee(employeeId: string, title: string, body: string, taskId?: string) {
    try {
      const emp = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { userId: true } });
      // "Task Assigned to Me" + the In-app master switch (Notification Center)
      if (emp?.userId && (await this.gate.isOn('task_assigned')) && (await this.gate.channelOn('in_app'))) {
        await this.prisma.inAppNotification.create({
          data: {
            userId: emp.userId, title, body, type: 'task_due', link: '/task',
            // Only set when this notification really is about ONE task. A notification with no
            // refId offers no per-record action, which is right for a digest of several.
            ...(taskId ? { refType: 'task', refId: taskId } : {}),
          },
        });
        this.push.sendToUser(emp.userId, { title, body, link: '/task', tag: 'task_due', requireInteraction: true }).catch(() => {});
      }
    } catch (e) {
      this.logger.warn(`notifyAssignee failed: ${(e as Error).message}`);
    }
  }

  /**
   * "Tagged on a Workflow" — each tagged staff member, once, when the workflow starts. In-app only.
   * The person who started it is not told about their own action.
   */
  private async notifyTagged(tagged: string[], instanceName: string, starterUserId: string) {
    try {
      if (!tagged.length) return;
      if (!(await this.gate.isOn('workflow_tagged')) || !(await this.gate.channelOn('in_app'))) return;
      const emps = await this.prisma.employee.findMany({ where: { id: { in: tagged } }, select: { id: true, userId: true } });
      const title = `You were tagged on workflow "${instanceName}"`;
      const body = 'You follow this workflow. Its steps arrive as tasks.';
      for (const userId of [...new Set(emps.map((e) => e.userId).filter((u): u is string => !!u && u !== starterUserId))]) {
        await this.prisma.inAppNotification.create({ data: { userId, title, body, type: 'workflow_tagged', link: '/workflows' } });
        this.push.sendToUser(userId, { title, body, link: '/workflows', tag: 'workflow_tagged' }).catch(() => {});
      }
    } catch (e) {
      this.logger.warn(`notifyTagged failed: ${(e as Error).message}`);
    }
  }

  /**
   * "Agency Tagged on a Workflow" — the agency taking part (the instance's agencyId: the agency
   * picked as taking part, or the agency the workflow is for), once, when the workflow starts.
   *
   * It reaches the agency the way the system already does: Agency.lineUserId, which the agency
   * links itself by sending its bind code to the LINE bot (the same address Broadcast and the agency
   * LINE bot use). An agency that never linked LINE is not reached and nothing else is tried.
   * The switch is Off until the owner has read the text — this goes outside the company.
   */
  private async notifyAgency(agencyId: string | undefined, instanceName: string, mainOwnerId: string) {
    try {
      if (!agencyId) return;
      // switch 'workflow_agency_tagged' (registry.ts, "To Agencies") is Off by default
      if (!(await this.gate.isOn('workflow_agency_tagged'))) return;
      const ag = await this.prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true, name: true, lineUserId: true } });
      if (!ag?.lineUserId) return;
      const owner = await this.prisma.employee.findUnique({ where: { id: mainOwnerId }, select: { name: true } });
      // pushTextFor asks the same switch again, and the LINE master switch is asked inside LineService
      await this.line.pushTextFor('workflow_agency_tagged', ag.lineUserId, agencyTaggedText(ag.name, instanceName, owner?.name));
    } catch (e) {
      this.logger.warn(`notifyAgency failed: ${(e as Error).message}`);
    }
  }
}
