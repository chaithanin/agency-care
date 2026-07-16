import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { Prisma, TaskType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { CreateTaskDto, UpdateTaskDto } from './dto/task.dto';
import { WorkflowService } from '../workflow/workflow.service';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class TaskService {
  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private workflow: WorkflowService,
    private readonly audit: AuditService,
  ) {}

  private async callerEmployee(userId: string) {
    const emp = await this.prisma.employee.findUnique({ where: { userId } });
    if (!emp) throw new ForbiddenException('ไม่พบข้อมูลพนักงาน');
    return emp;
  }

  async create(user: RequestUser, dto: CreateTaskDto) {
    const callerEmp = await this.callerEmployee(user.id);
    const assignedToId = dto.assignedToId ?? callerEmp.id;

    // closer/sales can only assign to self or their team members
    if (user.activeRole === 'sales' && assignedToId !== callerEmp.id) {
      throw new ForbiddenException('เซลส์สร้างงานให้ตัวเองเท่านั้น');
    }

    // งานชิ้นเดียวหลายคนรับผิดชอบร่วมกัน — assignedToId คือเจ้าของหลัก, assigneeIds รวมทุกคน (มีเจ้าของหลักด้วยเสมอ)
    const assigneeIds = [...new Set([assignedToId, ...(dto.assigneeIds ?? [])])];
    if (user.activeRole === 'sales' && assigneeIds.some((id) => id !== callerEmp.id)) {
      throw new ForbiddenException('เซลส์สร้างงานให้ตัวเองเท่านั้น');
    }

    const baseData = {
      title: dto.title,
      description: dto.description,
      priority: dto.priority ?? 'medium',
      type: dto.type ?? 'manual',
      assignedToId,
      assigneeIds,
      agencyId: dto.agencyId,
      visitPlanId: dto.visitPlanId,
      createdById: callerEmp.id,
      tag: dto.tag,
      customerName: dto.customerName,
      isRecurring: dto.isRecurring ?? false,
      recurringFreq: dto.recurringFreq,
      recurringUntil: dto.recurringUntil ? new Date(dto.recurringUntil) : undefined,
    };

    if (!dto.isRecurring || !dto.recurringFreq || !dto.dueDate || !dto.recurringUntil) {
      const created = await this.prisma.task.create({
        data: { ...baseData, dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined },
        include: { assignedTo: { select: { id: true, name: true } }, agency: { select: { id: true, name: true } } },
      });
      await this.audit.log(user.id, 'create', 'task', created.id, {
        after: {
          title: created.title,
          tag: created.tag ?? undefined,
          assignedTo: created.assignedToId,
          dueDate: created.dueDate ? created.dueDate.toISOString().slice(0, 10) : undefined,
        },
      });
      return created;
    }

    const dates: Date[] = [];
    const until = new Date(dto.recurringUntil);
    let cur = new Date(dto.dueDate);
    while (cur <= until) {
      dates.push(new Date(cur));
      if (dto.recurringFreq === 'daily') cur.setDate(cur.getDate() + 1);
      else cur.setDate(cur.getDate() + 7);
    }
    await this.prisma.task.createMany({ data: dates.map((d) => ({ ...baseData, dueDate: d })) });
    await this.audit.log(user.id, 'create', 'task', undefined, {
      after: {
        title: baseData.title,
        tag: baseData.tag ?? undefined,
        assignedTo: assignedToId,
        dueDate: dates[0] ? dates[0].toISOString().slice(0, 10) : undefined,
      },
      recurringCount: dates.length,
    });
    return { created: dates.length };
  }

  async list(user: RequestUser, params: {
    status?: string; assignedToId?: string; agencyId?: string;
    tag?: string; customerName?: string; from?: string; to?: string;
  }) {
    const where: Prisma.TaskWhereInput = {};

    // งานชิ้นเดียวมีได้หลายผู้รับผิดชอบ — "เกี่ยวข้องกับคนนี้" = เจ้าของหลัก หรืออยู่ใน assigneeIds
    const involves = (empId: string): Prisma.TaskWhereInput => ({
      OR: [{ assignedToId: empId }, { assigneeIds: { has: empId } }],
    });
    // เก็บเงื่อนไขเป็น AND — ถ้าเขียน where.OR ทับกัน ขอบเขตสิทธิ์จะถูกล้างโดยตัวกรอง
    const and: Prisma.TaskWhereInput[] = [];

    // RBAC ใช้ role จริง (ไม่ใช่ activeRole) — manager/super_admin/admin เห็นทุก task เสมอ
    if (user.role === 'sales') {
      const emp = await this.callerEmployee(user.id);
      and.push(involves(emp.id));
    } else if (user.role === 'closer') {
      const emp = await this.callerEmployee(user.id);
      if (emp.teamId) where.assignedTo = { teamId: emp.teamId };
      else and.push(involves(emp.id));
    }

    if (params.status) where.status = params.status as any;
    if (params.assignedToId && user.role !== 'sales') and.push(involves(params.assignedToId));
    if (and.length) where.AND = and;
    if (params.agencyId) where.agencyId = params.agencyId;
    if (params.tag) where.tag = params.tag;
    if (params.customerName) where.customerName = { contains: params.customerName, mode: 'insensitive' };
    if (params.from || params.to) {
      where.dueDate = {};
      if (params.from) (where.dueDate as Prisma.DateTimeFilter).gte = new Date(params.from);
      if (params.to) (where.dueDate as Prisma.DateTimeFilter).lte = new Date(params.to);
    }

    return this.prisma.task.findMany({
      where,
      orderBy: [{ dueDate: 'asc' }, { priority: 'asc' }, { createdAt: 'desc' }],
      include: {
        assignedTo: { select: { id: true, name: true, code: true } },
        agency: { select: { id: true, name: true } },
        visitPlan: { select: { id: true, planDate: true } },
      },
    });
  }

  async update(user: RequestUser, id: string, dto: UpdateTaskDto) {
    const task = await this.prisma.task.findUnique({ where: { id } });
    if (!task) throw new NotFoundException('ไม่พบงาน');
    if (user.activeRole === 'sales') {
      const emp = await this.callerEmployee(user.id);
      if (task.assignedToId !== emp.id && !(task.assigneeIds ?? []).includes(emp.id)) throw new ForbiddenException('ไม่ใช่งานของคุณ');
    }
    const data: Prisma.TaskUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.dueDate !== undefined) data.dueDate = new Date(dto.dueDate);
    if (dto.priority !== undefined) data.priority = dto.priority;
    if (dto.status !== undefined) {
      data.status = dto.status;
      if (dto.status === 'done') data.doneAt = new Date();
    }
    if (dto.assignedToId !== undefined && user.activeRole !== 'sales') data.assignedTo = { connect: { id: dto.assignedToId } };
    if (dto.assigneeIds !== undefined && user.activeRole !== 'sales') {
      // เจ้าของหลักต้องอยู่ในรายชื่อผู้รับผิดชอบเสมอ ไม่งั้นเขาจะมองไม่เห็นงานตัวเอง
      const owner = dto.assignedToId ?? task.assignedToId;
      data.assigneeIds = [...new Set([owner, ...dto.assigneeIds])];
    }
    if (dto.tag !== undefined) data.tag = dto.tag;
    if (dto.reason !== undefined) data.reason = dto.reason;
    if (dto.customerName !== undefined) data.customerName = dto.customerName;
    const updated = await this.prisma.task.update({ where: { id }, data });
    const changes: Record<string, unknown> = {};
    if (dto.title !== undefined) changes.title = dto.title;
    if (dto.description !== undefined) changes.description = dto.description;
    if (dto.dueDate !== undefined) changes.dueDate = new Date(dto.dueDate).toISOString().slice(0, 10);
    if (dto.priority !== undefined) changes.priority = dto.priority;
    if (dto.status !== undefined) changes.status = dto.status;
    if (dto.assignedToId !== undefined && user.activeRole !== 'sales') changes.assignedTo = dto.assignedToId;
    if (dto.tag !== undefined) changes.tag = dto.tag;
    if (dto.reason !== undefined) changes.reason = dto.reason;
    if (dto.customerName !== undefined) changes.customerName = dto.customerName;
    await this.audit.log(user.id, 'update', 'task', id, { changes, before: { title: task.title } });
    // Phase 4.2: trigger auto follow-up when customer/holding task completed
    if (dto.status === 'done' && task.agencyId && ['customer', 'holding', 'agency_brings_client'].includes(task.tag ?? '')) {
      this.autoFollowUpOnCustomerHolding(id, task.agencyId, task.assignedToId).catch(() => {});
    }
    // Workflow auto-chain: completing a workflow step spawns the next step's task
    if (dto.status === 'done' && task.workflowInstanceId != null && task.workflowStep != null) {
      this.workflow.advanceOnTaskDone(task.workflowInstanceId, task.workflowStep).catch(() => {});
    }
    return updated;
  }

  async delete(user: RequestUser, id: string) {
    const task = await this.prisma.task.findUnique({ where: { id } });
    if (!task) throw new NotFoundException('ไม่พบงาน');
    if (user.activeRole === 'sales') {
      const emp = await this.callerEmployee(user.id);
      if (task.assignedToId !== emp.id && !(task.assigneeIds ?? []).includes(emp.id)) throw new ForbiddenException('ไม่ใช่งานของคุณ');
      if (task.type !== 'manual') throw new ForbiddenException('ลบได้เฉพาะ Manual Task');
    }
    const deleted = await this.prisma.task.delete({ where: { id } });
    await this.audit.log(user.id, 'delete', 'task', id, { before: { title: task.title } });
    return deleted;
  }

  // Dashboard summary by role
  async summary(user: RequestUser) {
    let where: Prisma.TaskWhereInput = {};
    if (user.activeRole === 'sales') {
      const emp = await this.callerEmployee(user.id);
      where = { assignedToId: emp.id };
    } else if (user.activeRole === 'closer') {
      const emp = await this.callerEmployee(user.id);
      where = emp.teamId ? { assignedTo: { teamId: emp.teamId } } : { assignedToId: emp.id };
    }

    const [pending, inProgress, done, overdue] = await Promise.all([
      this.prisma.task.count({ where: { ...where, status: 'pending' } }),
      this.prisma.task.count({ where: { ...where, status: 'in_progress' } }),
      this.prisma.task.count({ where: { ...where, status: 'done' } }),
      this.prisma.task.count({ where: { ...where, status: 'overdue' } }),
    ]);
    return { pending, inProgress, done, overdue, total: pending + inProgress + done + overdue };
  }

  // Auto-create follow-up task after visit checkout
  async autoCreateAfterVisit(visitPlanId: string, employeeId: string, agencyId: string) {
    const threeDaysLater = new Date();
    threeDaysLater.setDate(threeDaysLater.getDate() + 3);
    await this.prisma.task.create({
      data: {
        title: 'ติดตามผลการขาย',
        description: 'ติดตามผลหลังเข้าเยี่ยม ภายใน 3 วัน',
        dueDate: threeDaysLater,
        priority: 'medium',
        type: 'auto' as TaskType,
        status: 'pending',
        assignedToId: employeeId,
        agencyId,
        visitPlanId,
      },
    });
  }

  // Phase 4.2: Auto 3x follow-up when customer/holding KPI task is completed and not yet sold
  async autoFollowUpOnCustomerHolding(taskId: string, agencyId: string, assignedToId: string | null) {
    if (!agencyId || !assignedToId) return;
    const agency = await this.prisma.agency.findUnique({
      where: { id: agencyId },
      select: { automationPaused: true, name: true, commissions: { select: { type: true }, take: 1, where: { type: 'commission' } } },
    });
    if (!agency || agency.automationPaused) return;
    if (agency.commissions.length > 0) return; // already sold
    const now = new Date();
    const addDays = (d: number) => { const dt = new Date(now); dt.setDate(dt.getDate() + d); return dt; };
    const followups = [
      { title: `[Auto Follow-up 1] โทรติดตาม ${agency.name}`, dueDate: addDays(3) },
      { title: `[Auto Follow-up 2] โทรติดตาม ${agency.name}`, dueDate: addDays(7) },
      { title: `[Auto Follow-up 3] โทรปิดการขาย ${agency.name}`, dueDate: addDays(14) },
    ];
    await this.prisma.task.createMany({
      data: followups.map((f) => ({
        title: f.title,
        tag: 'call',
        dueDate: f.dueDate,
        priority: 'high' as const,
        status: 'pending',
        type: 'auto' as TaskType,
        agencyId,
        assignedToId,
      })),
      skipDuplicates: true,
    });
  }

  // AI task: agency not visited in 45+ days
  async createAiTasksForStaleAgencies() {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 45);

    const staleAgencies = await this.prisma.agency.findMany({
      where: {
        status: 'active',
        OR: [
          { lastVisitAt: { lt: cutoff } },
          { lastVisitAt: null },
        ],
        assignments: { some: { isActive: true } },
      },
      include: {
        assignments: { where: { isActive: true }, select: { employeeId: true } },
        visitPlans: {
          where: { status: 'done', planDate: { gte: cutoff } },
          select: { id: true },
          take: 1,
        },
      },
      take: 50,
    });

    let created = 0;
    for (const ag of staleAgencies) {
      if (ag.visitPlans.length > 0) continue; // visited recently via plan
      for (const asgn of ag.assignments) {
        const exists = await this.prisma.task.findFirst({
          where: {
            agencyId: ag.id,
            assignedToId: asgn.employeeId,
            type: 'ai',
            status: { in: ['pending', 'in_progress'] },
          },
        });
        if (exists) continue;
        await this.prisma.task.create({
          data: {
            title: `⚠️ เร่งด่วน: นัดเยี่ยม ${ag.name}`,
            description: `Agency นี้ไม่ได้ถูกเข้าเยี่ยมมากกว่า 45 วัน แนะนำให้เข้าเยี่ยมภายในสัปดาห์นี้`,
            dueDate: (() => { const d = new Date(); d.setDate(d.getDate() + 7); return d; })(),
            priority: 'high',
            type: 'ai',
            assignedToId: asgn.employeeId,
            agencyId: ag.id,
          },
        });
        created++;
      }
    }
    return { created };
  }

  // Cron: mark overdue tasks (every night 00:05)
  @Cron('5 0 * * *', { timeZone: 'Asia/Bangkok' })
  async markOverdueCron() {
    if (this.config.get('NOTIFY_ENABLED') !== 'true') return;
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    // Auto roll-over: งานที่ยังไม่เสร็จ (pending/in_progress/overdue) เลยกำหนด → เลื่อนมาวันนี้ + นับวันค้าง (carry_count)
    // งานที่กำลังทำอยู่คงสถานะ in_progress ไว้
    await this.prisma.task.updateMany({
      where: { status: 'in_progress', dueDate: { lt: today } },
      data: { dueDate: today, carryCount: { increment: 1 } },
    });
    await this.prisma.task.updateMany({
      where: { status: { in: ['pending', 'overdue'] }, dueDate: { lt: today } },
      data: { dueDate: today, carryCount: { increment: 1 }, status: 'pending' },
    });
  }

  // Cron: weekly AI task generation (every Monday 07:00)
  @Cron('0 7 * * 1', { timeZone: 'Asia/Bangkok' })
  async aiTaskCron() {
    if (this.config.get('AI_TASK_ENABLED') !== 'true') return;
    await this.createAiTasksForStaleAgencies();
  }
}
