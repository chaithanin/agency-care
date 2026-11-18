import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { TASK_TEXT } from '../task/task-texts';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { PushService } from '../push/push.service';
import { stripSystemFields } from '../common/sanitize';

export interface WorkflowStep {
  title: string;
  description?: string;
  tag?: string;        // call/visit/orientation/customer/followup/followup_hold/...
  offsetDays?: number; // due date offset from the previous step (or from start for step 0)
  assigneeRole?: string;
  priority?: string;   // urgent / high(Priority) / medium(Regular) / follow_up — ถ้าไม่ระบุใช้ medium
}

@Injectable()
export class WorkflowService {
  private readonly logger = new Logger(WorkflowService.name);
  constructor(private prisma: PrismaService, private push: PushService, private gate: NotificationGate) {}

  // ── Templates ────────────────────────────────────────────────────────
  listTemplates(category?: string) {
    return this.prisma.workflowTemplate.findMany({
      where: { isActive: true, ...(category ? { category } : {}) },
      orderBy: { createdAt: 'desc' },
    });
  }

  createTemplate(userId: string, dto: { name: string; description?: string; category?: string; steps: WorkflowStep[] }) {
    return this.prisma.workflowTemplate.create({
      data: {
        name: dto.name,
        description: dto.description,
        category: dto.category,
        steps: (dto.steps ?? []) as any,
        createdById: userId,
      },
    });
  }

  updateTemplate(id: string, dto: Partial<{ name: string; description: string; category: string; steps: WorkflowStep[]; isActive: boolean }>) {
    return this.prisma.workflowTemplate.update({
      where: { id },
      data: { ...stripSystemFields(dto, ['createdById']), steps: dto.steps ? (dto.steps as any) : undefined },
    });
  }

  deleteTemplate(id: string) {
    return this.prisma.workflowTemplate.update({ where: { id }, data: { isActive: false } });
  }

  /**
   * ยกเลิก workflow ทั้งอัน — ลบเฉพาะงานที่ยังไม่เสร็จ
   * งานที่ทำเสร็จไปแล้วเก็บไว้ (ตัดสายจาก workflow เฉย ๆ) เพราะเป็นประวัติการทำงานจริง ไม่ควรลบทิ้ง
   */
  async deleteInstance(id: string) {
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
          select: { id: true, title: true, status: true, tag: true, dueDate: true, workflowInstanceId: true, workflowStep: true, doneAt: true },
          orderBy: { workflowStep: 'asc' },
        })
      : [];
    return instances.map((inst) => ({
      ...inst,
      tasks: tasks.filter((t) => t.workflowInstanceId === inst.id),
    }));
  }

  /**
   * Create a workflow instance from a template (or ad-hoc steps) and spawn the
   * first task. Subsequent tasks are auto-created as each step is completed.
   */
  async createInstance(userId: string, dto: {
    templateId?: string;
    name?: string;
    steps?: WorkflowStep[];
    entityType?: string;
    entityId?: string;
    assignedToId: string; // Employee id — เจ้าของหลัก
    assigneeIds?: string[]; // ผู้ร่วมทำคนอื่น ๆ (ถ้ามี)
    agencyId?: string;
  }) {
    let steps: WorkflowStep[] = dto.steps ?? [];
    let name = dto.name ?? 'Workflow';
    if (dto.templateId) {
      const tpl = await this.prisma.workflowTemplate.findUnique({ where: { id: dto.templateId } });
      if (!tpl) throw new NotFoundException('Template not found');
      steps = (tpl.steps as unknown as WorkflowStep[]) ?? [];
      name = dto.name ?? tpl.name;
    }
    if (!steps.length) throw new NotFoundException('Workflow has no steps');

    // เจ้าของหลักต้องอยู่ในรายชื่อผู้ร่วมทำเสมอ ไม่งั้น task ที่ spawn ออกมาจะไม่ถึงเขา
    const assigneeIds = [...new Set([dto.assignedToId, ...(dto.assigneeIds ?? [])])];

    const inst = await this.prisma.workflowInstance.create({
      data: {
        templateId: dto.templateId,
        name,
        entityType: dto.entityType,
        entityId: dto.entityId,
        assignedToId: dto.assignedToId,
        assigneeIds,
        steps: steps as never, // เก็บติดตัว instance เพื่อให้ step ถัดไปหาเจอแม้ไม่ได้มาจาก template
        status: 'active',
        currentStep: 0,
        totalSteps: steps.length,
        createdById: userId,
      },
    });

    await this.spawnStepTask(inst.id, 0, steps[0], {
      assignedToId: dto.assignedToId,
      assigneeIds,
      agencyId: dto.agencyId ?? (dto.entityType === 'agency' ? dto.entityId : undefined),
      createdById: userId,
      instanceName: name,
    });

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
    await this.spawnStepTask(instanceId, nextStep, steps[nextStep], {
      assignedToId: inst.assignedToId ?? prevTask?.assignedToId ?? '',
      // ต้องสืบทอดผู้ร่วมทำไปทุก step ไม่งั้นการแชร์จะหลุดหลังจบ step แรก
      assigneeIds: inst.assigneeIds?.length ? inst.assigneeIds : (prevTask?.assigneeIds ?? []),
      agencyId: prevTask?.agencyId ?? undefined,
      createdById: inst.createdById ?? undefined,
      instanceName: inst.name,
    });
    await this.prisma.workflowInstance.update({ where: { id: instanceId }, data: { currentStep: nextStep } });
  }

  // ── helpers ───────────────────────────────────────────────────────────
  private async spawnStepTask(
    instanceId: string,
    stepIdx: number,
    step: WorkflowStep,
    ctx: { assignedToId: string; assigneeIds?: string[]; agencyId?: string; createdById?: string; instanceName: string },
  ) {
    if (!ctx.assignedToId) return;
    const due = new Date();
    due.setDate(due.getDate() + (step.offsetDays ?? 0));
    // workflow ที่หลายคนร่วมทำ → task ของทุก step ต้องแชร์ให้ครบคนเดิม ไม่ใช่ตกกับเจ้าของหลักคนเดียว
    const assigneeIds = [...new Set([ctx.assignedToId, ...(ctx.assigneeIds ?? [])])];
    const task = await this.prisma.task.create({
      data: {
        title: step.title,
        description: step.description ?? TASK_TEXT.workflowStep(ctx.instanceName, stepIdx + 1),
        dueDate: due,
        priority: (step.priority as never) ?? 'medium',
        status: 'pending',
        type: 'auto',
        assignedToId: ctx.assignedToId,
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
      await this.notifyAssignee(empId, `งานใหม่: ${step.title}`, `จาก workflow "${ctx.instanceName}" (ขั้นที่ ${stepIdx + 1})`, task.id);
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
}
