import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { TASK_TEXT } from './task-texts';
import { Cron } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { Prisma, TaskType } from '@prisma/client';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { AGENCY_BULK_OMIT } from '../common/agency-bulk-omit';
import { BULK_TASK_MAX, CreateTaskDto, CreateTeamRequestDto, UpdateTaskDto } from './dto/task.dto';
import { pickClientOrigins } from './task-origin.rules';
import {
  dueChangeBody, dueChangeRecipients, dueChangeTitle, dueDateChanged,
} from './due-change.rules';
import { carryAfterRedate, overdueTaskWhere, taskDaysOverdue } from './task-overdue.rules';
import {
  AGENCY_TEAM_REQUEST_SOURCE, TEAM_REQUEST_WHERE, groupTeamRequests, isTeamRequestTask, teamRequestProgress, teamRequestSource,
} from './agency-team-request.rules';
import { WorkflowService } from '../workflow/workflow.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditQuietly } from '../audit/audit-changes';
import { MessagingService } from '../notification/messaging.service';
import { NotificationService } from '../notification/notification.service';
import { taskAssignedBody, taskAssignedTitle, taskLink } from '../notification/notify-templates';
import { CatchCron } from '../common/catch-cron';
import { bangkokTime } from './task-repeat.rules';
import { bangkokToday } from '../common/day-range';
import { SOON_MINUTES, bangkokAt, clockTime, minutesLeft, timeNoticeId, timeStep } from '../ring-hours/ring-hours.rules';
import { HelpTaskLinkService } from '../help-request/help-task-link.service';
import { LinkedTaskService } from '../task-link/linked-task.service';
import type {
  CHAT_MESSAGE_SOURCE, INBOX_CHAT_SOURCE, INBOX_MESSAGE_SOURCE, INBOX_REMINDER_SOURCE, RECORD_MESSAGE_SOURCE, WA_MESSAGE_SOURCE,
} from '../task-link/task-link.rules';
import { FOLLOW_UP_SOURCE } from '../seller-follow-up/seller-follow-up.rules';
import { SellerFollowUpService } from '../seller-follow-up/seller-follow-up.service';
import { canSeeTask, taskScopeFor } from './task-sight';
import { taskViewWhere, type TaskViewQuery } from './task-view';
import { TASK_KINDS, taskKind } from '../management/task-category.rules';
import { ADMIN_ROLES, can, isAboveSales } from '../common/role-access';
import {
  TaskActor, allowedStatuses, canChangeTask, fieldRefusal, managedIn, mayOpenTask, statusChangeRefusal,
} from './task-edit.rules';
import {
  TaskViewer, auditTitle, deletedTaskRecord, maySeeTask, privateChoice, privateOwnerAfter, privateOwnerFor, seenTaskWhere, taskViewer, visibilityOf,
} from './task-private.rules';
import { departmentForNewTask } from './task-department.rules';
import { needsFollowUpWhen, taskWhenProblem } from './task-due.rules';
import { SALES_SELF_ONLY, assignsOthersAsSales } from './task-people.rules';
import {
  completionOf, completionProblem, completionRefusal, readCompletion, reportText, stampCompletion, withCompletion, type CompletionInput, type CompletionReport,
} from './task-completion.rules';

/** May this person see this task? The list's rule, for one task — it lives in task-sight.ts. */
export { canSeeTask } from './task-sight';

/** The origin ids only server code may put on a task - see `TaskService.create`. */
export interface OwnedOrigin { dealId?: string; sourceType?: string; sourceId?: string; customerLeadId?: string }

/** The message a task is made from. Whoever calls has checked that the person may read it. */
export interface MessageOrigin {
  sourceType: typeof CHAT_MESSAGE_SOURCE | typeof WA_MESSAGE_SOURCE | typeof RECORD_MESSAGE_SOURCE
    | typeof INBOX_MESSAGE_SOURCE | typeof INBOX_CHAT_SOURCE | typeof INBOX_REMINDER_SOURCE;
  sourceId: string;
  /** The customer who wrote it, for a WhatsApp message. */
  customerLeadId?: string | null;
}

/** What a message shows about the task made from it. */
export interface MessageTask { id: string; status: string; canOpen: boolean }

@Injectable()
export class TaskService {
  private readonly logger = new Logger(TaskService.name);
  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private workflow: WorkflowService,
    private readonly audit: AuditService,
    private readonly messaging: MessagingService,
    private readonly notif: NotificationService,
    private readonly gate: NotificationGate,
    // last and optional-chained: older tests build this service positionally without it
    private readonly helpLink?: HelpTaskLinkService,
    // a task opened FOR a record (an approval request, ...) - task-link/linked-task.service.ts
    private readonly linked?: LinkedTaskService,
    // the follow-up of a report: its task and its activity share one day and time (seller-follow-up/)
    private readonly followUps?: SellerFollowUpService,
  ) {}

  /**
   * "Task assigned to you" — the owner's wording: description, who assigned it, who it is for,
   * the assignment date and the due date. Never notifies the person who did the assigning, and
   * never fails the task write.
   */
  /**
   * Tell everybody responsible that the deadline moved - except whoever moved it.
   *
   * In-app only and keyed, so it carries the admin switch like every other notification and does
   * not put a LINE message on somebody's phone for an edit they can see next time they open the
   * task.
   */
  private async notifyDueChange(
    before: { id: string; title: string; dueDate: Date | null; assignedToId: string | null; assigneeIds?: string[] | null },
    after: { dueDate: Date | null },
    user: RequestUser,
  ) {
    const actorEmp = await this.prisma.employee
      .findFirst({ where: { userId: user.id }, select: { id: true, name: true } })
      .catch(() => null);
    const ids = dueChangeRecipients(before, actorEmp?.id ?? null);
    if (!ids.length) return;
    const emps = await this.prisma.employee
      .findMany({ where: { id: { in: ids } }, select: { id: true, userId: true } })
      .catch(() => []);
    const body = dueChangeBody({
      title: before.title, before: before.dueDate, after: after.dueDate, byName: actorEmp?.name ?? null,
    });
    for (const e of emps) {
      if (!e.userId) continue;
      await this.notif
        .createInAppFor('task_due_changed', e.userId, dueChangeTitle, body, 'task_due_changed', taskLink(before.id))
        .catch(() => {});
    }
  }

  private async notifyAssignment(
    task: { id: string; title: string; description?: string | null; dueDate?: Date | null; createdAt?: Date },
    assigneeIds: string[],
    assignerEmployeeId: string,
  ) {
    const ids = [...new Set([...assigneeIds, assignerEmployeeId])].filter(Boolean);
    if (!ids.length) return;
    const emps = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, userId: true } }).catch(() => []);
    const byId = new Map(emps.map((e) => [e.id, e]));
    const body = taskAssignedBody({
      title: task.title,
      description: task.description,
      assignerName: byId.get(assignerEmployeeId)?.name ?? null,
      assigneeNames: assigneeIds.map((id) => byId.get(id)?.name),
      assignedAt: task.createdAt ?? new Date(),
      dueDate: task.dueDate ?? null,
    });
    for (const id of assigneeIds) {
      if (id === assignerEmployeeId) continue; // assigning to yourself needs no notification
      const userId = byId.get(id)?.userId;
      if (userId) await this.notif.createInAppFor('task_assigned', userId, taskAssignedTitle, body, 'task_assigned', taskLink(task.id)).catch(() => {});
    }
  }

  private async callerEmployee(userId: string) {
    const emp = await this.prisma.employee.findUnique({ where: { userId } });
    if (!emp) throw new ForbiddenException('Employee record not found');
    return emp;
  }

  /**
   * `owned` carries the origin ids that a REQUEST BODY may not set.
   *
   * `pickClientOrigins` deliberately accepts only lead, deposit and onboarding: a client that could
   * name a deal or a workflow instance could attach a task to somebody else's record. A task raised
   * from the deal dialog still has to carry `dealId`, or it never appears under "Related tasks" on
   * the deal it was raised from — so the deal flow passes it here, AFTER it has checked that the
   * caller may see that deal. This parameter is reachable only from server code; nothing maps a
   * request body onto it.
   */
  async create(user: RequestUser, dto: CreateTaskDto, owned: OwnedOrigin = {}) {
    // A task for a deal or a customer is a follow-up: it needs its day and time, from now on
    // (owner, 2026-12-09, 53.jpg; task-due.rules.ts). Asked before anything is looked up or written.
    if (needsFollowUpWhen({ dealId: owned.dealId, customerLeadId: owned.customerLeadId ?? pickClientOrigins(dto).customerLeadId })) {
      const why = taskWhenProblem(dto);
      if (why) throw new BadRequestException(why);
    }
    const callerEmp = await this.callerEmployee(user.id);
    const assignedToId = dto.assignedToId ?? callerEmp.id;

    // closer/sales can only assign to self or their team members - the rule is task-people.rules.ts
    if (assignsOthersAsSales(user, callerEmp.id, [assignedToId])) {
      throw new ForbiddenException(SALES_SELF_ONLY);
    }

    // งานชิ้นเดียวหลายคนรับผิดชอบร่วมกัน — assignedToId คือเจ้าของหลัก, assigneeIds รวมทุกคน (มีเจ้าของหลักด้วยเสมอ)
    const assigneeIds = [...new Set([assignedToId, ...(dto.assigneeIds ?? [])])];
    if (assignsOthersAsSales(user, callerEmp.id, assigneeIds)) {
      throw new ForbiddenException(SALES_SELF_ONLY);
    }

    const baseData = {
      title: dto.title,
      description: dto.description,
      priority: dto.priority ?? 'medium',
      type: dto.type ?? 'manual',
      assignedToId,
      assigneeIds,
      privateOwnerId: await privateOwnerFor(this.prisma, user, dto.visibility, { tag: dto.tag, sourceType: owned.sourceType }),
      agencyId: dto.agencyId,
      visitPlanId: dto.visitPlanId,
      createdById: callerEmp.id,
      tag: dto.tag,
      customerName: dto.customerName,
      // FR10 - the record this task was raised from. Only these three come from the client;
      // deal, visit, workflow and agency links are set by the flows that own them.
      ...pickClientOrigins(dto),
      // After the client's, so a body that somehow carried one of these cannot win over the flow
      // that is entitled to set it.
      ...owned,
      isRecurring: dto.isRecurring ?? false,
      recurringFreq: dto.recurringFreq,
      dueTime: dto.dueTime || null,
      recurringUntil: dto.recurringUntil ? new Date(dto.recurringUntil) : undefined,
      // #30 / #29 (owner, 2026-12-15): the department chosen, else the lead person's; the channel when known
      departmentId: await departmentForNewTask(this.prisma, assignedToId, dto.departmentId),
      ...(dto.channel ? { channel: dto.channel } : {}),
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
      await this.notifyAssignment(created, assigneeIds, callerEmp.id);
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
    // The people on a repeating task are told once, about the first one (owner, 2026-12-05) -
    // before, a recurring task arrived in nobody's notifications at all.
    const first = dates[0]
      ? await this.prisma.task.findFirst({
        where: { title: baseData.title, assignedToId, dueDate: dates[0], isRecurring: true },
        orderBy: { createdAt: 'desc' }, select: { id: true, title: true, description: true, dueDate: true, createdAt: true },
      }).catch(() => null)
      : null;
    if (first) {
      await this.notifyAssignment(
        { ...first, title: `${first.title} (every ${dto.recurringFreq === 'daily' ? 'day' : 'week'} until ${dto.recurringUntil}, ${dates.length} times)` },
        assigneeIds, callerEmp.id,
      );
    }
    await this.audit.log(user.id, 'create', 'task', undefined, {
      after: {
        title: auditTitle(baseData),
        tag: baseData.tag ?? undefined,
        assignedTo: assignedToId,
        dueDate: dates[0] ? dates[0].toISOString().slice(0, 10) : undefined,
      },
      recurringCount: dates.length,
    });
    return { created: dates.length };
  }

  /**
   * Make a message into a task (owner, 2026-12-07). One task per message: two people pressing the
   * button on the same line of a group chat would otherwise both be given the work. The second is
   * told, and their page then shows the first one's task on the message.
   *
   * Who may assign it to whom is `create`'s own rule, the same as for any other task. `customerLeadId`
   * comes from the message, never from the request.
   */
  async createFromMessage(user: RequestUser, dto: CreateTaskDto, from: MessageOrigin) {
    if (dto.isRecurring) throw new BadRequestException('A task made from a message cannot repeat');
    const key = { sourceType: from.sourceType, sourceId: from.sourceId };
    const taken = () => new ConflictException('This message already has a task');
    if (await this.prisma.task.findUnique({ where: { sourceType_sourceId: key }, select: { id: true } })) throw taken();
    const customer = from.customerLeadId
      ? await this.prisma.customerLead.findUnique({ where: { id: from.customerLeadId }, select: { id: true, name: true } })
      : null;
    try {
      return await this.create(
        user,
        { ...dto, type: 'manual' as CreateTaskDto['type'], customerName: customer?.name ?? dto.customerName },
        { ...key, ...(customer ? { customerLeadId: customer.id } : {}) },
      );
    } catch (e) {
      // two presses at once: the unique index on source_type + source_id settles it
      if ((e as { code?: string })?.code === 'P2002') throw taken();
      throw e;
    }
  }

  /**
   * Send a request about an agency to several people (agency-team-request.rules.ts). Each gets a task
   * of their own through `create`, so who may assign whom, the notification and the History are those
   * of every task. One person failing does not stop the others: the answer names who was not reached.
   *
   * Safe to send twice: a person who already has their task of this request gets no second one.
   */
  async createTeamRequest(user: RequestUser, dto: CreateTeamRequestDto) {
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('Say what you are asking for');
    const me = await this.callerEmployee(user.id);
    const ids = [...new Set(dto.assigneeIds)];
    const [agency, staff, sent] = await Promise.all([
      this.prisma.agency.findUnique({ where: { id: dto.agencyId }, select: { id: true } }),
      this.prisma.employee.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true } }),
      this.prisma.task.findMany({
        where: { sourceType: AGENCY_TEAM_REQUEST_SOURCE, sourceId: { startsWith: `${dto.requestId}:` } },
        select: { id: true, sourceId: true, createdById: true },
      }),
    ]);
    if (!agency) throw new NotFoundException('Agency not found');
    if (sent.some((t) => t.createdById !== me.id)) throw new ConflictException('This request belongs to somebody else');

    const tasks: { id: string; employeeId: string }[] = [];
    const failed: { employeeId: string; error: string }[] = [];
    let firstError: unknown;
    for (const employeeId of ids) {
      const source = teamRequestSource(dto.requestId, employeeId);
      const already = sent.find((t) => t.sourceId === source.sourceId);
      if (already) { tasks.push({ id: already.id, employeeId }); continue; }
      try {
        if (!staff.some((e) => e.id === employeeId)) throw new BadRequestException('This person is no longer active');
        const task = await this.create(user, {
          title, description: dto.description?.trim() || undefined, tag: dto.tag, priority: dto.priority,
          dueDate: dto.dueDate, agencyId: agency.id, assignedToId: employeeId,
        }, source);
        tasks.push({ id: (task as { id: string }).id, employeeId });
      } catch (e) {
        firstError ??= e;
        if (!(e instanceof HttpException)) this.logger.warn(`Agency request ${dto.requestId}: ${(e as Error)?.message ?? e}`);
        failed.push({ employeeId, error: e instanceof HttpException ? e.message : 'The task could not be created' });
      }
    }
    if (!tasks.length) throw firstError;
    return { id: dto.requestId, tasks, failed };
  }

  /**
   * Every request about an agency that this person may see, newest first, with where it stands and
   * who has done theirs. Seen by whoever may change one of its tasks (task-edit.rules.ts):
   * management, the people on it, whoever sent it, and the team leader of somebody on it.
   */
  async teamRequests(user: RequestUser) {
    const seen = seenTaskWhere(await taskViewer(this.prisma, user.id));
    const [rows, me] = await Promise.all([
      this.prisma.task.findMany({
        where: { AND: [TEAM_REQUEST_WHERE, seen] },
        orderBy: { createdAt: 'desc' },
        take: 2000,
        include: {
          assignedTo: { select: { id: true, name: true, teamId: true } },
          agency: { select: { id: true, name: true, code: true } },
        },
      }),
      this.actor(user),
    ]);
    const groups = groupTeamRequests(rows).filter((g) => g.tasks.some((t) => canChangeTask(user, me, t)));
    if (!groups.length) return [];
    const tasks = groups.flatMap((g) => g.tasks);
    const staffIds = [...new Set(tasks.flatMap((t) => [t.createdById, ...t.assigneeIds]).filter(Boolean) as string[])];
    const [staff, files] = await Promise.all([
      // `createdById` is an employee id here, a user id on tasks made elsewhere: look for either
      this.prisma.employee.findMany({ where: { OR: [{ id: { in: staffIds } }, { userId: { in: staffIds } }] }, select: { id: true, userId: true, name: true } }),
      this.prisma.attachment.groupBy({ by: ['entityId'], where: { entity: 'task', entityId: { in: tasks.map((t) => t.id) } }, _count: { _all: true } }),
    ]);
    // by either id, so the page can put each person's face beside their name (owner, 2026-12-28)
    const staffOf = new Map(staff.flatMap((e) => [[e.id, e], [e.userId, e]] as [string | null, (typeof staff)[number]][]));
    const filesOf = new Map(files.map((f) => [f.entityId, f._count._all]));
    const today = bangkokToday();
    return groups.map((g) => {
      const first = g.tasks[0];
      const asker = first.createdById ? staffOf.get(first.createdById) : undefined;
      return {
        id: g.id, title: first.title, details: first.description, tag: first.tag, priority: first.priority,
        agency: first.agency, createdAt: first.createdAt,
        askedBy: asker?.name ?? null,
        askedByEmployeeId: asker?.id ?? null,
        ...teamRequestProgress(g.tasks, today),
        // the same files are attached to each person's task, so they are counted once
        fileCount: Math.max(...g.tasks.map((t) => filesOf.get(t.id) ?? 0)),
        people: g.tasks.map((t) => {
          const others = t.assigneeIds.filter((id) => id !== t.assignedToId).map((id) => staffOf.get(id)).filter((e): e is NonNullable<typeof e> => !!e);
          const on = [{ name: t.assignedTo.name, employeeId: t.assignedTo.id }, ...others.map((e) => ({ name: e.name, employeeId: e.id }))];
          return {
            taskId: t.id, status: t.status, doneAt: t.doneAt, reason: t.status === 'cancelled' ? t.reason : null,
            overdueDays: taskDaysOverdue(t, today),
            name: on.map((p) => p.name).filter(Boolean).join(', '),
            staff: on,
            canOpen: mayOpenTask(user, me.employeeId, t),
          };
        }),
      };
    });
  }

  /**
   * The tasks made from these messages, by source id, for a chat to show on each message. Never
   * fails the conversation it is drawn on. `canOpen` says whether this person may open the task's
   * page: everybody in a chat sees that a line became a task, but only the people on it open it.
   */
  async tasksOfMessages(user: { id: string }, sourceType: string, sourceIds: string[]): Promise<Map<string, MessageTask>> {
    const out = new Map<string, MessageTask>();
    if (!sourceIds.length) return out;
    try {
      const rows = await this.prisma.task.findMany({
        where: { sourceType, sourceId: { in: sourceIds } },
        select: { id: true, status: true, sourceId: true, assignedToId: true, assigneeIds: true, createdById: true, privateOwnerId: true },
      });
      if (!rows.length) return out;
      const me = await this.prisma.user.findUnique({ where: { id: user.id }, select: { id: true, role: true, employee: { select: { id: true } } } });
      const viewer = await this.viewerFor(user, rows);
      for (const t of rows) {
        if (t.sourceId) out.set(t.sourceId, { id: t.id, status: t.status, canOpen: !!me && maySeeTask(viewer, t) && mayOpenTask(me, me.employee?.id ?? null, t) });
      }
    } catch (e) {
      this.logger.warn(`Tasks of messages: ${(e as Error).message}`);
    }
    return out;
  }

  /** The tasks about one customer, open ones first. The caller has checked access to the customer. */
  async ofCustomer(user: { id: string }, customerLeadId: string) {
    return this.shortList(user, { customerLeadId }, 200);
  }

  /** These tasks, for a page that shows them beside something else. The caller has checked access to that. */
  async byIds(user: { id: string }, ids: string[]) {
    return ids.length ? this.shortList(user, { id: { in: ids } }, 1000) : [];
  }

  private async shortList(user: { id: string }, where: Prisma.TaskWhereInput, take: number) {
    const all = await this.prisma.task.findMany({
      where,
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
      take,
      select: {
        id: true, title: true, status: true, dueDate: true, dueTime: true, priority: true, createdAt: true,
        assignedToId: true, assigneeIds: true, createdById: true, privateOwnerId: true,
      },
    });
    const viewer = await this.viewerFor(user, all);
    const rows = all.filter((t) => maySeeTask(viewer, t));
    if (!rows.length) return [];
    const ids = [...new Set(rows.flatMap((t) => [t.assignedToId, ...t.assigneeIds]))];
    const [people, me] = await Promise.all([
      this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
      this.prisma.user.findUnique({ where: { id: user.id }, select: { id: true, role: true, employee: { select: { id: true } } } }),
    ]);
    const name = new Map(people.map((p) => [p.id, p.name]));
    const closed = (s: string) => (s === 'done' || s === 'cancelled' ? 1 : 0);
    return rows
      .sort((a, b) => closed(a.status) - closed(b.status)) // stable: the due-date order stays within each half
      .map(({ assignedToId, assigneeIds, createdById, privateOwnerId, ...t }) => ({
        ...t,
        visibility: visibilityOf({ privateOwnerId }),
        people: [...new Set([assignedToId, ...assigneeIds])].map((id) => name.get(id)).filter(Boolean) as string[],
        canOpen: !!me && mayOpenTask(me, me.employee?.id ?? null, { assignedToId, assigneeIds, createdById }),
      }));
  }

  /** Who is looking, read only when one of these tasks is private: most are not. */
  private async viewerFor(user: { id: string }, tasks: { privateOwnerId?: string | null }[]): Promise<TaskViewer> {
    return taskViewer(this.prisma, tasks.some((t) => t.privateOwnerId) ? user.id : null);
  }

  /** A task kept private from this person is answered like one that does not exist. */
  private async assertSeen(user: { id: string }, task: Parameters<typeof maySeeTask>[1]) {
    if (!maySeeTask(await this.viewerFor(user, [task]), task)) throw new NotFoundException('Task not found');
  }

  /** What the task forms offer under "Who can see it", for this person. */
  async visibilityChoice(user: RequestUser) {
    const { allowed, manager, note } = await privateChoice(this.prisma, user);
    return { allowed, manager, note };
  }

  async list(user: RequestUser, params: {
    status?: string; assignedToId?: string; agencyId?: string;
    tag?: string; customerName?: string; from?: string; to?: string;
  }) {
    // Whose tasks and which filters: task-view.ts, the one copy the tiles above the list
    // (GET /tasks/summary) read too, so a figure and the list under it count the same tasks. It starts
    // from task-sight.ts (management sees every task, every other role is scoped - owner, 2026-12-10)
    // and the private-task rule; `?status=overdue` is the one definition of overdue (2026-12-01).
    // createdBy / people are not this route's: they belong to the tiles and the Assigned by me tab.
    const { where } = await taskViewWhere(this.prisma, user, {
      status: params.status, assignedToId: params.assignedToId, agencyId: params.agencyId, tag: params.tag,
      customerName: params.customerName, from: params.from, to: params.to,
    }, { withStatus: true });

    const rows = await this.prisma.task.findMany({
      where,
      orderBy: [{ dueDate: 'asc' }, { priority: 'asc' }, { createdAt: 'desc' }],
      include: {
        assignedTo: { select: { id: true, name: true, code: true, teamId: true } },
        agency: { select: { id: true, name: true } },
        // the activity's kind is part of the task's category (task-category.rules.ts)
        visitPlan: { select: { id: true, planDate: true, workflowTemplate: true, actionType: true, customerType: true } },
      },
    });
    // Each row says what this person may do with it, by the same rule PATCH /tasks/:id enforces
    // (task-edit.rules.ts), so the page offers only what the server will accept.
    const me = await this.actor(user);
    // Tasks opened for a record this person may decide (for an approval request: its approver), so
    // only they are offered Done / Cancelled on it.
    const decides = (await this.linked?.closableBy(rows, user).catch(() => null)) ?? new Set<string>();
    const sold = await this.soldDeals(rows);
    return rows.map((t) => {
      const canEdit = canChangeTask(user, me, t);
      // the word the task calendar shows, so the Tasks tab can be filtered by it (owner, 2026-12-15)
      const kind = taskKind({ ...t, dealWon: !!t.dealId && sold.has(t.dealId), plan: t.visitPlan });
      return {
        ...t, canEdit, allowedStatuses: canEdit ? allowedStatuses(t, { mayDecide: decides.has(t.id), manager: can(user, ADMIN_ROLES) }) : [], managedIn: managedIn(t), teamRequest: isTeamRequestTask(t), visibility: visibilityOf(t),
        category: { key: kind, label: TASK_KINDS[kind] },
      };
    });
  }

  /** The deals of these tasks that stand at a won stage, in two reads for the whole list. A failed read is "not sold". */
  private async soldDeals(rows: { dealId?: string | null }[]): Promise<Set<string>> {
    const ids = [...new Set(rows.map((t) => t.dealId).filter((v): v is string => !!v))];
    if (!ids.length) return new Set();
    try {
      const [deals, won] = await Promise.all([
        this.prisma.booking.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } }),
        this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } }),
      ]);
      const wonKeys = new Set(won.map((s) => s.key));
      return new Set(deals.filter((d) => wonKeys.has(d.status)).map((d) => d.id));
    } catch {
      return new Set();
    }
  }

  /**
   * One task, by the same rule the list uses to decide whose tasks a person sees (task-sight.ts).
   * Anybody else is told it does not exist, which is also the answer for an id that does not - a
   * guessed id is not confirmed.
   */
  async get(user: RequestUser, id: string) {
    const task = await this.prisma.task.findUnique({
      where: { id },
      include: {
        assignedTo: { select: { id: true, name: true, code: true, teamId: true, position: true } },
        agency: { select: { id: true, name: true, code: true } },
        visitPlan: { select: { id: true, planDate: true } },
      },
    });
    if (!task) throw new NotFoundException('Task not found');
    await this.assertSeen(user, task);
    const scope = await taskScopeFor(this.prisma, user);
    if (scope && !canSeeTask(scope, task)) throw new NotFoundException('Task not found');
    return task;
  }

  /** The caller's user id, employee id and team, for the edit rule. An account with no employee record is fine. */
  private async actor(user: RequestUser): Promise<TaskActor> {
    const emp = await this.prisma.employee
      .findFirst({ where: { userId: user.id }, select: { id: true, teamId: true } })
      .catch(() => null);
    return { userId: user.id, employeeId: emp?.id ?? null, teamId: emp?.teamId ?? null };
  }

  /**
   * Start a task for the person who is on it - what "Take inquiry" does (sales-support). It is the
   * person's own path: the same edit rule, History and notifications as pressing Start on the task.
   * It lives here, in the Tasks module, because only this module may call `update` (task-completion-report.spec.ts).
   */
  startMine(user: RequestUser, id: string) {
    return this.update(user, id, { status: 'in_progress' } as UpdateTaskDto);
  }

  /**
   * Edit a task or move its status (PATCH /tasks/:id). Who may, and to which status, is decided in
   * task-edit.rules.ts (owner, 2026-11-30). Before that, the only check was "a salesperson must be on
   * it": every other role could rewrite any task in the company, and any status could be written over
   * any other - including "done" over a Management task still waiting for its approval.
   */
  async update(user: RequestUser, id: string, dto: UpdateTaskDto) {
    const task = await this.prisma.task.findUnique({
      where: { id },
      include: { assignedTo: { select: { teamId: true } } },
    });
    if (!task) throw new NotFoundException('Task not found');
    await this.assertSeen(user, task);
    if (!canChangeTask(user, await this.actor(user), task)) {
      throw new ForbiddenException('You can change a task only if you are on it, created it, or manage it');
    }
    // The same status again is not a change: the calendar's quick edit sends the status on every
    // save, and re-sending "done" used to re-run everything that finishing a task sets off.
    const nextStatus = dto.status !== undefined && dto.status !== task.status ? dto.status : undefined;
    if (nextStatus) {
      const why = statusChangeRefusal(task, nextStatus, dto.reason, { manager: can(user, ADMIN_ROLES) });
      if (why) throw new BadRequestException(why);
    }
    // Done by a person carries a completion report: what happened and the result (owner, 2026-12-24;
    // task-completion.rules.ts). Asked here, before anything is written or any request is decided.
    // Opening a task or commenting on it never comes here, so neither can complete it.
    let completion: CompletionReport | null = null;
    if (nextStatus === 'done') {
      const why = completionRefusal(task, dto.completion);
      if (why) throw new BadRequestException(why);
      const written = dto.completion != null ? readCompletion(dto.completion) : null;
      if (written) completion = stampCompletion(written, user);
    }
    const mayReassign = isAboveSales(user);
    const fieldWhy = fieldRefusal(user, task, {
      dueDate: dto.dueDate !== undefined && dueDateChanged(task.dueDate, dto.dueDate),
      people: mayReassign && ((dto.assignedToId !== undefined && dto.assignedToId !== task.assignedToId) || dto.assigneeIds !== undefined),
      tag: dto.tag,
    });
    if (fieldWhy) throw new ForbiddenException(fieldWhy);
    const privateOwnerId = await privateOwnerAfter(this.prisma, user, dto.visibility, task);
    // A task opened FOR a record (an approval request, ...) is closed by that record's own rule:
    // closing it decides the record, through the record's own service, which closes the task itself.
    // Anybody that rule does not allow (for an approval: anyone but the approver) is refused here,
    // before anything is written (owner, 2026-11-30).
    const viaRecord = nextStatus && this.linked
      ? await this.linked.beforeTaskStatus(task, nextStatus, user, { note: dto.reason })
      : null;

    const data: Prisma.TaskUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.dueDate !== undefined) {
      data.dueDate = new Date(dto.dueDate);
      // a new due date starts the task again: the lateness carried by the roll-over belonged to the
      // old date, and keeping it would leave a task moved to next week "overdue" for ever
      Object.assign(data, carryAfterRedate(task.dueDate, data.dueDate as Date));
    }
    if (dto.priority !== undefined) data.priority = dto.priority;
    if (nextStatus && !viaRecord) {
      data.status = nextStatus;
      if (nextStatus === 'done') {
        data.doneAt = new Date();
        // Management closing a report-flow task itself is the approval (task-edit.rules.ts allowedStatuses)
        if (managedIn(task) === 'management') Object.assign(data, { approvedAt: new Date(), approvedById: user.id, rejectReason: null });
      }
      else if (task.status === 'done') data.doneAt = null; // reopened
      if (nextStatus === 'in_progress' && !task.startedAt) data.startedAt = new Date();
      // reopening a cancelled task drops the reason it was cancelled for
      if (task.status === 'cancelled') data.reason = null;
    }
    if (dto.assignedToId !== undefined && mayReassign) data.assignedTo = { connect: { id: dto.assignedToId } };
    if (dto.assigneeIds !== undefined && mayReassign) {
      // เจ้าของหลักต้องอยู่ในรายชื่อผู้รับผิดชอบเสมอ ไม่งั้นเขาจะมองไม่เห็นงานตัวเอง
      const owner = dto.assignedToId ?? task.assignedToId;
      data.assigneeIds = [...new Set([owner, ...dto.assigneeIds])];
    }
    if (dto.tag !== undefined) data.tag = dto.tag;
    if (dto.reason !== undefined && !viaRecord) data.reason = dto.reason.trim();
    // Kept with the task once the Done went through - also when a request's decision left it open
    // (an agency request handed on to its next stage's people): that report is the stage's decision,
    // and each stage's Done writes its own (owner, 2026-12-25; task-completion.rules.ts).
    if (completion) data.report = withCompletion(task.report, completion) as Prisma.InputJsonValue;
    if (dto.customerName !== undefined) data.customerName = dto.customerName;
    if (privateOwnerId !== undefined) data.privateOwnerId = privateOwnerId;
    if (dto.dueTime !== undefined) data.dueTime = dto.dueTime || null;
    // a new time or a new day is a new moment to be rung at - a follow-up has its own ring and is moved below
    const isFollowUp = task.sourceType === FOLLOW_UP_SOURCE;
    const newTime = dto.dueTime !== undefined && (dto.dueTime || null) !== (task.dueTime ?? null);
    if ((newTime || data.dueDate) && !isFollowUp) data.timeRemindedAt = null;
    const updated = await this.prisma.task.update({ where: { id }, data });
    if (isFollowUp && (newTime || (dto.dueDate !== undefined && dueDateChanged(task.dueDate, dto.dueDate)))) await this.followUps?.moveFromTask(updated);
    // A task opened for a help request moves its request (help-request/help-task-link.rules.ts).
    if (nextStatus) {
      await this.helpLink?.onTaskStatus(updated, user).catch((e) => this.logger.warn(`help request sync: ${(e as Error).message}`));
      if (!viaRecord) await this.linked?.afterTaskStatus(updated, user);
    }
    // whoever was just added to the task gets the same "assigned to you" notification - unless the
    // task's record moved it (an agency request handing its task to the next stage's people): the
    // record's own message already told them (owner, 2026-11-30: no duplicate notifications)
    const before = new Set([task.assignedToId, ...(task.assigneeIds ?? [])].filter(Boolean) as string[]);
    const after = [updated.assignedToId, ...(updated.assigneeIds ?? [])].filter(Boolean) as string[];
    const added = after.filter((id) => !before.has(id));
    if (added.length && !viaRecord) {
      const actorEmp = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } }).catch(() => null);
      await this.notifyAssignment(updated, added, actorEmp?.id ?? '');
    }
    // FR08 - the rescheduling itself. The overdue jobs already read dueDate at run time, so
    // future reminders followed a moved deadline; the person who has to do the work was the one
    // nobody told. Compared by day, because re-saving an unchanged form re-parses the same date.
    if (dto.dueDate !== undefined && dueDateChanged(task.dueDate, updated.dueDate)) {
      await this.notifyDueChange(task, updated, user).catch(() => {});
    }
    // The fields that REALLY changed, before and after (owner, 2026-12-01: History - "whom edit
    // information"). The calendar's quick edit re-sends every field on each save; listing them all
    // read as "changed everything". Same shape as every other edit: { changes, before, after }.
    const day = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);
    const diff = auditChanges(
      { ...task, dueDate: day(task.dueDate), assigneeIds: task.assigneeIds ?? [], visibility: visibilityOf(task), completion: completionOf(task.report)?.text ?? null },
      {
        visibility: privateOwnerId !== undefined ? visibilityOf({ privateOwnerId }) : undefined,
        title: dto.title, description: dto.description, priority: dto.priority, tag: dto.tag,
        reason: dto.reason, customerName: dto.customerName,
        // the History line says the report was written, with what it says (management/task-conversation.rules.ts)
        completion: completion ? reportText(completion) : undefined,
        dueDate: dto.dueDate !== undefined ? day(dto.dueDate) : undefined,
        dueTime: dto.dueTime !== undefined ? (dto.dueTime || null) : undefined,
        status: nextStatus,
        assignedToId: mayReassign ? dto.assignedToId : undefined,
        assigneeIds: mayReassign && dto.assigneeIds !== undefined ? updated.assigneeIds : undefined,
      },
      { lengthOnly: ['description'] },
    );
    if (diff.changes.length) {
      auditQuietly(() => this.audit.log(user.id, 'update', 'task', id, { title: updated.title ?? task.title, ...diff }));
    }
    // Phase 4.2: trigger auto follow-up when customer/holding task completed
    if (nextStatus === 'done' && task.agencyId && ['customer', 'holding', 'agency_brings_client'].includes(task.tag ?? '')) {
      this.autoFollowUpOnCustomerHolding(id, task.agencyId, task.assignedToId).catch(() => {});
    }
    // Workflow auto-chain: completing a workflow step spawns the next step's task
    if (nextStatus === 'done' && task.workflowInstanceId != null && task.workflowStep != null) {
      this.workflow.advanceOnTaskDone(task.workflowInstanceId, task.workflowStep).catch(() => {});
    }
    // A main task counts a cancelled sub-task as finished (workflow/workflow-subtasks.rules.ts). A
    // workflow run step by step is left as it was: settleSubtasks does nothing for it.
    if (nextStatus === 'cancelled' && task.workflowInstanceId != null) {
      const instanceId = task.workflowInstanceId;
      Promise.resolve().then(() => this.workflow.settleSubtasks(instanceId)).catch(() => {});
    }
    return updated;
  }

  /**
   * Close or cancel several tasks at once (requested 2026-12-03: "ปิด / ยกเลิก task ทีละหลายรายการ"
   * on Tasks & Reminders, which held about 800 open tasks that could only be closed one by one).
   *
   * Deliberately NOT one `updateMany`. Each task goes through `update()` - the PATCH /tasks/:id path -
   * one after another, so every rule and every consequence is exactly what clicking that task's
   * button does: who may change it, which moves its status allows (a Management-flow task is closed
   * by its approval, not here), the reason a cancel needs, a task opened for a request moving that
   * request by the request's own rule, the audit entry, the follow-up a finished customer task
   * spawns. A second, faster copy of those rules is the thing that would drift.
   *
   * A task that is refused does not stop the rest: the answer says how many changed and lists the
   * ones that did not, with the reason each was given.
   */
  async bulkStatus(user: RequestUser, dto: { ids: string[]; status: 'done' | 'cancelled'; reason?: string; completion?: unknown }) {
    if (dto.status !== 'done' && dto.status !== 'cancelled') throw new BadRequestException('Choose Done or Cancelled');
    const ids = [...new Set((dto.ids ?? []).filter((x) => typeof x === 'string' && x.trim()))];
    if (!ids.length) throw new BadRequestException('Choose at least one task');
    if (ids.length > BULK_TASK_MAX) throw new BadRequestException(`Up to ${BULK_TASK_MAX} tasks at a time`);
    const reason = (dto.reason ?? '').trim();
    // Said once, before anything is written - not once per task after half of them changed.
    if (dto.status === 'cancelled' && !reason) throw new BadRequestException('Please give a reason for cancelling.');
    // Done: one completion report, written on every task closed. A report that would be refused is
    // refused once, here. None at all goes to each task's own rule, which lets through a task that
    // already has its report and says, per task, what the others are missing.
    let completion: CompletionInput | undefined;
    if (dto.status === 'done' && dto.completion != null) {
      const why = completionProblem(dto.completion);
      if (why) throw new BadRequestException(why);
      completion = readCompletion(dto.completion)!;
    }

    const changed: string[] = [];
    const refused: { id: string; title: string | null; reason: string }[] = [];
    for (const id of ids) {
      try {
        await this.update(user, id, {
          status: dto.status, ...(dto.status === 'cancelled' ? { reason } : {}), ...(completion ? { completion } : {}),
        } as UpdateTaskDto);
        changed.push(id);
      } catch (e) {
        const status = (e as { getStatus?: () => number }).getStatus?.();
        // A 4xx is the rule's own answer, worth showing. Anything else is not the person's to read.
        const why = status && status < 500 ? (e as Error).message : 'Could not change this task';
        refused.push({ id, title: null, reason: why });
      }
    }
    if (refused.length) {
      const titles = await this.prisma.task.findMany({
        where: { id: { in: refused.map((r) => r.id) }, AND: [seenTaskWhere(await taskViewer(this.prisma, user.id))] }, select: { id: true, title: true },
      });
      const byId = new Map(titles.map((x) => [x.id, x.title]));
      for (const r of refused) r.title = byId.get(r.id) ?? null;
    }
    return { status: dto.status, asked: ids.length, changed: changed.length, refused };
  }

  async delete(user: RequestUser, id: string) {
    const task = await this.prisma.task.findUnique({ where: { id } });
    if (!task) throw new NotFoundException('Task not found');
    await this.assertSeen(user, task);
    if (user.activeRole === 'sales') {
      const emp = await this.callerEmployee(user.id);
      if (task.assignedToId !== emp.id && !(task.assigneeIds ?? []).includes(emp.id)) throw new ForbiddenException('This is not your task');
      if (task.type !== 'manual') throw new ForbiddenException('Only Manual Tasks can be deleted');
    }
    const deleted = await this.prisma.task.delete({ where: { id } });
    await this.audit.log(user.id, 'delete', 'task', id, deletedTaskRecord(task));
    return deleted;
  }

  /**
   * The four tiles above My Day & Tasks (owner, 2027-01-01: "follow what's on screen").
   *
   * They used to count by role alone: every task in the company for a manager, HR or Marketing, a
   * closer's whole team, whatever the list under them showed - the Pending 1358 over one person's day.
   * Now they count the tasks of the view on screen, by the view's own rule (task-view.ts), which is
   * the list's: whose tasks this person may see (task-sight.ts) and the private-task rule first, then
   * the view's filters - the person on it, the due days, the type, the customer, or `createdBy=me` and
   * `people` for the Assigned by me tab. No parameter ever widens it. With none it is the list's
   * default: a manager's is still the company's, a salesperson's is still their own.
   *
   * `overdue` (= `late`) is the one definition (task-overdue.rules.ts) and is PART of the open work,
   * never extra: `open` is every task not done or cancelled, so "late of open" adds up. `total` is the
   * four statuses it always added up (2026-12-01), kept for older callers.
   */
  async summary(user: RequestUser, params: TaskViewQuery = {}) {
    const { where } = await taskViewWhere(this.prisma, user, { ...params, status: undefined }, { withStatus: false });
    const of = (extra: Prisma.TaskWhereInput) => this.prisma.task.count({ where: { AND: [where, extra] } });
    const [pending, inProgress, waiting, done, overdueStatus, cancelled, open, overdue] = await Promise.all([
      of({ status: 'pending' }),
      of({ status: 'in_progress' }),
      of({ status: { in: ['waiting', 'submitted'] } }),
      of({ status: 'done' }),
      of({ status: 'overdue' }),
      of({ status: 'cancelled' }),
      of({ status: { notIn: ['done', 'cancelled'] } }),
      of(overdueTaskWhere(bangkokToday())),
    ]);
    return {
      pending, inProgress, done, overdue, total: pending + inProgress + done + overdueStatus,
      open, waiting, cancelled, late: overdue,
    };
  }

  // Auto-create follow-up task after visit checkout
  async autoCreateAfterVisit(visitPlanId: string, employeeId: string, agencyId: string) {
    const threeDaysLater = new Date();
    threeDaysLater.setDate(threeDaysLater.getDate() + 3);
    await this.prisma.task.create({
      data: {
        title: 'Sales follow-up',
        description: TASK_TEXT.visitFollowUp,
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
      { title: `[Auto Follow-up 1] Call ${agency.name}`, dueDate: addDays(3) },
      { title: `[Auto Follow-up 2] Call ${agency.name}`, dueDate: addDays(7) },
      { title: `[Auto Follow-up 3] Closing call ${agency.name}`, dueDate: addDays(14) },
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
      omit: AGENCY_BULK_OMIT,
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
            title: `⚠️ Urgent: schedule a visit ${ag.name}`,
            description: TASK_TEXT.noVisit45Days,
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

  /**
   * Cron: roll unfinished overdue tasks onto today and age them (every night 00:05 Bangkok).
   *
   * This had never run. Its first line was `if (this.config.get('NOTIFY_ENABLED') !== 'true')
   * return;`, and NOTIFY_ENABLED is not set in production — it cannot be, because deploy.ps1's
   * `--set-env-vars` replaces the whole set and the variable is not in it. The owner replaced that
   * flag with the Notification Center switches on 2026-09-22; `registry.ts` says in as many words
   * that the jobs needing it "were never set", and every other job was moved off it. This one was
   * missed, and it is not even a notification: it sends nothing, it maintains data.
   *
   * What the silence cost: `carry_count` is only ever written here, so it has always been 0 — and
   * its two readers are an aging label. `TasksPage` renders a colour-graded "N days overdue" chip
   * from it and the task digest appends "· overdue Nd"; neither has ever appeared for anybody.
   *
   * Since 2026-12-01 `carry_count` is half of the one definition of overdue (task-overdue.rules.ts):
   * this job moves a late task's due date onto today, so every reader asks for `carryCount > 0 OR
   * dueDate < today` - asking only `dueDate < today` is how the Overdue counters all read 0.
   *
   * There is no switch now. A job that moves no message does not belong behind a message switch —
   * that was the bug — and it logs what it did, because a job that reports nothing is how this hid.
   */
  @Cron('5 0 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async markOverdueCron() {
    const rolled = await this.rollOverdueTasks();
    this.logger.log(
      `markOverdueCron: rolled ${rolled.inProgress + rolled.pending} task(s) onto ${rolled.today} `
      + `(in_progress ${rolled.inProgress}, pending ${rolled.pending})`,
    );
  }

  /**
   * Split out so it can be run by hand or from a test without waiting for midnight.
   *
   * Raw SQL for one reason: the carry is the REAL gap in days, which `updateMany` cannot express.
   * `+ 1` a night is right only if the job ran every night — on the first run after fourteen months
   * of not running, a task sixty days late would be labelled "1 day overdue", which is a fresh lie
   * in place of a missing one. `GREATEST(1, today - due_date)` is `+1` in the steady state, because
   * a task rolled last night is exactly one day behind, and the true age when it is not.
   *
   * `bangkokToday()` and not the server's UTC date: this fires at 00:05 Bangkok, which is 17:05 UTC
   * the PREVIOUS day, so the old code would have rolled every task onto yesterday.
   */
  async rollOverdueTasks(today: string = bangkokToday()) {
    const AGE = `COALESCE("carry_count", 0) + GREATEST(1, ($1::date - "due_date"))`;
    // in_progress keeps its status — somebody is working on it
    const inProgress = await this.prisma.$executeRawUnsafe(
      `UPDATE "tasks" SET "due_date" = $1::date, "carry_count" = ${AGE}
        WHERE "status" = 'in_progress' AND "due_date" < $1::date`,
      today,
    );
    const pending = await this.prisma.$executeRawUnsafe(
      `UPDATE "tasks" SET "due_date" = $1::date, "carry_count" = ${AGE}, "status" = 'pending'
        WHERE "status" IN ('pending', 'overdue') AND "due_date" < $1::date`,
      today,
    );
    return { today, inProgress, pending };
  }

  // AI auto-assignment DISABLED — no business rule defined yet, and the auto-created tasks confused
  // users about where they came from. The weekly @Cron is removed so no AI tasks are ever
  // auto-assigned. (createAiTasksForStaleAgencies remains only for the — now unused — manual endpoint.)
  async aiTaskCron() {
    return; // disabled
  }

  /**
   * The digest, twice on the first day something is late (owner, 2026-10-05).
   *
   * One list per person, never one message per task. The afternoon send was added when the owner
   * settled the pace: the original ask was every two hours from the moment a task went overdue,
   * which is five messages a day each, and the predictable answer to that is muting the system.
   */
  @Cron('0 9,14 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async dailyTaskReminderCron() {
    // the Notification Center switch replaces NOTIFY_ENABLED (owner, 2026-09-22); it starts off
    if (!(await this.gate.isOn('task_overdue_daily'))) return;
    await this.sendDailyTaskReminders();
  }

  /**
   * The repeated reminder, for work that has been ignored for more than a day (owner, 2026-10-05).
   *
   * Every two hours inside working hours, and ONLY for tasks at least two days past their due date —
   * day one is the digest's job, and sending both would be the volume the pace was designed to
   * avoid. Its own switch, so this half can be turned off without losing the daily list.
   */
  /**
   * The time set on a task has come (owner, 2026-12-05): everybody on it is rung, once. Every five
   * minutes in the working day; a task is rung when its day is today, its time has passed, it is
   * still open and it was not rung already - so a run that was missed is made up by the next one
   * rather than lost. Since 2027-01-02 also 30 minutes before it (ringTasksBeforeTheirTime). Either
   * outside the person's ringing hours is in the bell without a sound, and the 09:00 ring counts it.
   */
  @Cron('*/5 7-21 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async taskTimeCron() {
    if (!(await this.gate.isOn('task_time_reminder'))) return;
    await this.ringTasksAtTheirTime();
    await this.ringTasksBeforeTheirTime();
  }

  /**
   * 30 minutes before the time set on a task (owner, 2027-01-02: "On assign + 30 min before + at the
   * time"): everybody on it, once. Only a task that existed 30 minutes before its time - one given ten
   * minutes before was rung when it was given. No column: each reminder's notice has an id made of the
   * task, its day and time and the person (ring-hours.rules.ts timeNoticeId), so it is written once,
   * and a task moved to another time is reminded again at the new one. Returns how many were sent.
   */
  async ringTasksBeforeTheirTime(now: Date = new Date()): Promise<number> {
    const ymd = bangkokToday(now);
    const from = bangkokTime(now);
    const to = bangkokTime(new Date(now.getTime() + SOON_MINUTES * 60_000));
    const due = await this.prisma.task.findMany({
      where: {
        dueDate: new Date(`${ymd}T00:00:00.000Z`), dueTime: to > from ? { gt: from, lte: to } : { gt: from }, timeRemindedAt: null,
        status: { notIn: ['done', 'cancelled'] },
      },
      select: { id: true, title: true, dueTime: true, createdAt: true, assignedToId: true, assigneeIds: true },
      take: 200,
    });
    const owed: { id: string; userId: string; taskId: string; title: string; time: string; minutes: number }[] = [];
    for (const t of due) {
      const time = clockTime(t.dueTime);
      if (!time) continue;
      const dueAt = bangkokAt(ymd, time);
      if (timeStep(dueAt, now, t.createdAt) !== 'soon') continue;
      const ids = [...new Set([t.assignedToId, ...(t.assigneeIds ?? [])].filter(Boolean))];
      const emps = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { userId: true } }).catch(() => []);
      for (const userId of new Set(emps.map((e) => e.userId).filter(Boolean) as string[])) {
        owed.push({ id: timeNoticeId('soon', 'task', t.id, ymd, time, userId), userId, taskId: t.id, title: t.title, time, minutes: minutesLeft(dueAt, now) });
      }
    }
    if (!owed.length) return 0;
    const sent = new Set((await this.prisma.inAppNotification.findMany({ where: { id: { in: owed.map((o) => o.id) } }, select: { id: true } })).map((n) => n.id));
    let n = 0;
    for (const o of owed) {
      if (sent.has(o.id)) continue;
      const made = await this.notif.createInAppFor('task_time_reminder', o.userId, `⏰ In ${o.minutes} minutes, at ${o.time} — ${o.title}`,
        'A reminder 30 minutes before the time set on this task.', 'task_remind', taskLink(o.taskId), undefined, { id: o.id }).catch(() => null);
      if (made) n++;
    }
    return n;
  }

  /** Split out so it can be run by hand or from a test. Returns how many tasks were rung. */
  async ringTasksAtTheirTime(now: Date = new Date()): Promise<number> {
    const today = new Date(`${bangkokToday(now)}T00:00:00.000Z`);
    const due = await this.prisma.task.findMany({
      where: {
        dueDate: today, dueTime: { not: null, lte: bangkokTime(now) }, timeRemindedAt: null,
        status: { notIn: ['done', 'cancelled'] },
      },
      select: { id: true, title: true, dueTime: true, assignedToId: true, assigneeIds: true },
      take: 200,
    });
    for (const t of due) {
      // claimed first, so two runs never ring the same task twice
      const claimed = await this.prisma.task.updateMany({ where: { id: t.id, timeRemindedAt: null }, data: { timeRemindedAt: now } });
      if (!claimed.count) continue;
      const ids = [...new Set([t.assignedToId, ...(t.assigneeIds ?? [])].filter(Boolean))];
      const emps = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { userId: true } }).catch(() => []);
      for (const userId of new Set(emps.map((e) => e.userId).filter(Boolean) as string[])) {
        await this.notif.createInAppFor('task_time_reminder', userId, `⏰ It is ${t.dueTime} — ${t.title}`, 'The time set on this task has come.', 'task_remind', taskLink(t.id)).catch(() => {});
      }
    }
    return due.length;
  }

  @Cron('0 9,11,13,15,17 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async overdueEscalationCron() {
    if (!(await this.gate.isOn('task_overdue_escalation'))) return;
    await this.sendOverdueEscalation();
  }

  /**
   * One message per person listing the work they have let run more than a day late.
   *
   * It reuses the digest's shape deliberately: a person with four such tasks gets one message, not
   * four. The pace is what escalates, not the number of messages per send.
   */
  async sendOverdueEscalation(dateStr?: string, preview = false) {
    const today = dateStr ?? new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
    // At least two days late, by the one definition (task-overdue.rules.ts). This used to ask for a
    // due date two days back - and the nightly roll-over moves every late task's due date onto
    // today, so it found nothing: the lateness is in `carryCount` (owner, 2026-12-01).
    const rows = await this.prisma.task.findMany({
      where: {
        status: { in: ['pending', 'in_progress', 'overdue'] },
        AND: [overdueTaskWhere(today)],
      },
      select: {
        id: true, title: true, priority: true, dueDate: true, carryCount: true, status: true,
        assignedToId: true, assigneeIds: true,
        agency: { select: { name: true } },
      },
      take: 2000,
    });
    const tasks = rows.filter((t) => taskDaysOverdue(t, today) >= 2);
    if (!tasks.length) return { people: 0, tasks: 0 };

    // A task can be shared, so it is listed for everyone responsible — same rule as the digest.
    const byEmployee = new Map<string, typeof tasks>();
    for (const t of tasks) {
      const people = t.assigneeIds?.length ? t.assigneeIds : [t.assignedToId];
      for (const empId of new Set(people)) {
        byEmployee.set(empId, [...(byEmployee.get(empId) ?? []), t]);
      }
    }
    const emps = await this.prisma.employee.findMany({
      where: { id: { in: [...byEmployee.keys()] }, isActive: true },
      select: { id: true, name: true, userId: true },
    });

    let sent = 0;
    for (const emp of emps) {
      const list = byEmployee.get(emp.id) ?? [];
      if (!list.length || !emp.userId) continue;
      const lines = list
        .slice(0, 10)
        .map((t) => `• ${t.title}${t.agency?.name ? ` — ${t.agency.name}` : ''} (${taskDaysOverdue(t, today)}d late)`);
      const more = list.length > 10 ? `\n…and ${list.length - 10} more` : '';
      const body = `${list.length} task${list.length > 1 ? 's' : ''} more than a day late:\n${lines.join('\n')}${more}`;
      if (!preview) {
        // Same route the daily digest uses, under its own key so the switch is separate.
        await this.notif
          .createInAppFor('task_overdue_escalation', emp.userId, `⏰ ${list.length} task(s) more than a day late`, body, 'task_reminder', '/tasks?status=overdue')
          .catch(() => undefined);   // one person's channel failing must not stop the rest
      }
      sent++;
    }
    return { people: sent, tasks: tasks.length };
  }

  /**
   * งานที่ยังไม่เสร็จและถึงกำหนดแล้ว → เตือนผู้รับผิดชอบ "ทุกคน" ของงานนั้น
   * ต้องยิงตาม assigneeIds ไม่ใช่ assignedToId อย่างเดียว ไม่งั้นคนที่ถูกแชร์งานจะไม่เคยถูกเตือนเลย
   */
  async sendDailyTaskReminders(dateStr?: string, preview = false) {
    const day = dateStr ?? new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
    const endOfDay = new Date(`${day}T23:59:59.999Z`);

    const tasks = await this.prisma.task.findMany({
      where: {
        status: { in: ['pending', 'in_progress', 'overdue'] },
        dueDate: { lte: endOfDay },
      },
      select: {
        id: true, title: true, priority: true, dueDate: true, carryCount: true, status: true,
        assignedToId: true, assigneeIds: true,
        agency: { select: { name: true } },
      },
      take: 2000,
    });
    if (!tasks.length) return { people: 0, tasks: 0 };

    // งานหนึ่งใบอาจมีหลายคนรับผิดชอบ → จัดกลุ่มเป็นรายคน
    const byEmployee = new Map<string, typeof tasks>();
    for (const t of tasks) {
      const people = t.assigneeIds?.length ? t.assigneeIds : [t.assignedToId];
      for (const empId of new Set(people)) {
        byEmployee.set(empId, [...(byEmployee.get(empId) ?? []), t]);
      }
    }

    const emps = await this.prisma.employee.findMany({
      where: { id: { in: [...byEmployee.keys()], }, isActive: true },
      select: { id: true, name: true, userId: true },
    });

    const RANK: Record<string, number> = { urgent: 0, high: 1, medium: 2, follow_up: 3, low: 4 };
    const LABEL: Record<string, string> = { urgent: '🔴 Urgent', high: '🟠 Priority', medium: '🔵 Regular', follow_up: '🟣 Follow up', low: '⚪ Low' };
    let sent = 0;
    const previewRows: { name: string; tasks: number; sharedTasks: number; topPriority: string }[] = [];

    for (const emp of emps) {
      const list = (byEmployee.get(emp.id) ?? []).sort(
        (a, b) => (RANK[a.priority] ?? 9) - (RANK[b.priority] ?? 9),
      );
      if (!list.length) continue;

      const lines = list.slice(0, 10).map((t) => {
        // one definition: carried days + days past the due date (task-overdue.rules.ts)
        const late = taskDaysOverdue(t, day);
        return `${LABEL[t.priority] ?? ''} ${t.title}${t.agency ? ` — ${t.agency.name}` : ''}${late > 0 ? ` ⚠️ overdue ${late}d` : ''}`;
      });
      const more = list.length > 10 ? `\n…and ${list.length - 10} more` : '';
      const text = `⏰ Your open tasks (${list.length})\n${lines.join('\n')}${more}\n👉 ${this.config.get('APP_URL') ?? 'https://agency.chaithanin.com'}/tasks`;

      // preview = ดูว่าใครจะโดนเตือนบ้าง โดยไม่ส่งข้อความจริง (ใช้ตรวจก่อนเปิดใช้งาน)
      if (preview) {
        previewRows.push({
          name: emp.name,
          tasks: list.length,
          sharedTasks: list.filter((t) => (t.assigneeIds?.length ?? 0) > 1).length,
          topPriority: list[0]?.priority ?? '',
        });
        sent++;
        continue;
      }

      if (emp.userId) {
        await this.notif.createInAppFor('task_overdue_daily', emp.userId, `⏰ ${list.length} overdue task(s)`, lines.slice(0, 3).join('\n'), 'task_reminder', '/tasks?status=overdue').catch(() => {});
      }
      await this.messaging.notifyEmployeeFor('task_overdue_daily', emp.id, text).catch(() => {});
      sent++;
    }
    if (preview) return { preview: true, day, people: sent, tasks: tasks.length, rows: previewRows };
    this.logger.log(`Daily task reminder → ${sent} employee(s), ${tasks.length} unfinished task(s)`);
    return { people: sent, tasks: tasks.length };
  }
}
