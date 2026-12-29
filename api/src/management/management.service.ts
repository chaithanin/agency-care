import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { auditChanges } from '../audit/audit-changes';
import { SUPPORT_MANAGER_POSITIONS } from '../common/positions';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { taskAssignedBody, taskAssignedTitle, taskLink } from '../notification/notify-templates';
import { StorageService, UploadFile } from '../storage/storage.service';
import { RequestUser } from '../common/current-user.decorator';
import { ChatOrigin, originOf } from '../task/task-origin.rules';
import { INBOX_SOURCES, chatMessageOf } from '../task-link/task-link.rules';
import { canUseOnlineSale } from '../online-sale/online-sale.rules';
import { Prisma, TaskStatus } from '@prisma/client';
import { HelpTaskLinkService } from '../help-request/help-task-link.service';
import { HELP_TASK_TAG } from '../help-request/help-task-link.rules';
import { LinkedTaskService } from '../task-link/linked-task.service';
import { APPROVAL_TASK_TAG } from '../approvals/approval-task-link.rules';
import { PR_TASK_TAG } from '../pr/pr-task-link.rules';
import { AGENCY_REQUEST_TASK_TAG } from '../agency-request-task/agency-request-task.rules';
import { EXPENSE_TASK_TAG } from '../expenses/expense-task-link.rules';
import { LEAVE_TASK_TAG } from '../leave/leave-task-link.rules';
import { ONBOARDING_TASK_TAG } from '../agency-onboarding/onboarding-work.rules';
import { carryAfterRedate, isTaskOverdue, overdueTaskWhere, taskDaysOverdue } from '../task/task-overdue.rules';
import { allowedStatuses, canChangeTask, managedIn, mayOpenTask } from '../task/task-edit.rules';
import { DECIDE_WITH_REPORT, completionOf, completionRefusal, decidesRequest, readCompletion, reportText, stampCompletion, withCompletion } from '../task/task-completion.rules';
import { TEAM_REQUEST_WHERE, isTeamRequestTask } from '../task/agency-team-request.rules';
import { NOT_PRIVATE, maySeeTask, maySetVisibility, cannotBePrivate, privateOwnerFor, seenBy, taskViewer, visibilityOf } from '../task/task-private.rules';
import { describeTaskEvent, followUpCount, waitingForReply } from './task-conversation.rules';
import { TASK_CATEGORIES } from './task-categories';
import { workersOf } from './task-quick.rules';
import { describeRepeat, normaliseTime, repeatDates, type RepeatRule } from '../task/task-repeat.rules';
import { conversationOfTask, type TaskForChat } from '../record-chat/conversation';
import { readChannel } from '../common/activity-channel';
import { departmentForNewTask } from '../task/task-department.rules';
import { keptAs, linesOf, type Conversation } from '../record-chat/record-chat.rules';
import { FOLLOW_UP_SOURCE } from '../seller-follow-up/seller-follow-up.rules';
import { SellerFollowUpService } from '../seller-follow-up/seller-follow-up.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

// The categories live in their own file so the task rules can read them without importing this
// service (and this service can use the task rules): see task-categories.ts.
export { TASK_CATEGORIES } from './task-categories';

// `overdue` is a status too (an older one, which the nightly roll-over turns back into `pending`):
// a task in it is open work, so it is counted in hand like the others (owner, 2026-12-01).
const OPEN: TaskStatus[] = ['pending', 'in_progress', 'waiting', 'submitted', 'overdue'] as TaskStatus[];

/**
 * Due today and NOT already late. The nightly roll-over moves every late task's due date onto today
 * (carrying its lateness in `carryCount`), so "due today" alone would count Monday's late work as
 * today's work as well as overdue. Today = fresh work for today; Overdue = task-overdue.rules.ts.
 */
const dueTodayWhere = (today: Date) => ({ status: { in: OPEN.filter((x) => x !== 'overdue') }, dueDate: today, carryCount: 0 });

// Option A — the Management board shows ONLY tasks assigned through this module: the manager-assign
// category tags plus the auto-spawned follow-up chain ('followup'). System-generated tasks created by
// other modules (auto_call, office_visit, …) are EXCLUDED so the KPIs, "Needs your attention" list and
// task list reflect real manager-assigned work — not the company-wide Sales-automation backlog.
// Help requests are on it too (owner, 2026-11-30: "if someone makes a help request, it needs to show
// also in management task") - each one opens a task tagged HELP_TASK_TAG. So are general approval
// requests ("every time someone requests approval it needs to be copied to management task").
export const MGMT_TAGS: string[] = [...TASK_CATEGORIES.map((c) => c.key), 'followup', HELP_TASK_TAG, APPROVAL_TASK_TAG, PR_TASK_TAG,
  EXPENSE_TASK_TAG, // a submitted expense claim (owner, 2026-11-30)
  LEAVE_TASK_TAG, // a new leave request (owner, 2026-11-30)
  AGENCY_REQUEST_TASK_TAG, // a submitted advertising or material request (owner, 2026-11-30)
  ONBOARDING_TASK_TAG, // an onboarding's plan, and a question to its seller from its chat (owner, 2026-12-10)
];
/**
 * The tasks on the board: those tags, and requests about an agency sent to staff (owner, 2026-12-08:
 * "need to show the request in tasks"). Those keep the type their sender chose, so they are known by
 * their source, not by a tag. One `AND` entry, so a caller's own `OR` can sit beside it.
 * Exported for My Day and the Manager Report, which show the same tasks as this board.
 */
export const MGMT_TASKS = { OR: [{ tag: { in: MGMT_TAGS } }, TEAM_REQUEST_WHERE] } satisfies Prisma.TaskWhereInput;
/** The board as one person sees it: without the tasks kept private from them (task-private.rules.ts). */
const boardOf = (seen: Prisma.TaskWhereInput) => ({ AND: [MGMT_TASKS, seen] });

/**
 * Everyone responsible for a task (owner, 2026-11-30: "add another person - a few people on the same
 * task"). `assignedToId` is the lead and is always set; `assigneeIds` holds everybody, lead included,
 * but older rows and other writers may leave it empty - so the two are always read together.
 */
export function peopleOn(t: { assignedToId?: string | null; assigneeIds?: string[] | null }): string[] {
  return [...new Set([t.assignedToId, ...(t.assigneeIds ?? [])].filter(Boolean) as string[])];
}

/**
 * A read that may not take the action down with it: a rejected query, or (in a test, or a client
 * built without that table) a missing delegate, which throws before a `.catch` could see it.
 */
const soft = <T>(run: () => Promise<T>, fallback: T): Promise<T> => Promise.resolve().then(run).catch(() => fallback);

const PRIVATE_MESSAGE = 'This task is private to the person who made it and the manager above them';

/** A task is someone's when they are the lead OR one of the people on it. */
const onTask = (empId: string) => ({ OR: [{ assignedToId: empId }, { assigneeIds: { has: empId } }] });

@Injectable()
export class ManagementService {
  constructor(
    private prisma: PrismaService,
    private notify: NotificationService,
    private storage: StorageService,
    // last and optional-chained: older tests build this service positionally without it
    private helpLink?: HelpTaskLinkService,
    // a task opened FOR a record (an approval request, ...) - task-link/linked-task.service.ts
    private linked?: LinkedTaskService,
    // Same reason. Management tasks are Task rows, so they go into the audit log as `task`, the
    // entity the Tasks module already writes - one History for a task, whichever page changed it
    // (owner, 2026-11-30: "who edited information or added new information").
    @Optional() private audit?: AuditService,
    // the follow-up of a report: its task and its activity share one day and time (seller-follow-up/)
    private followUps?: SellerFollowUpService,
    // a line written here shows at once on the chats that are open (record-chat/)
    @Optional() private realtime?: RealtimeGateway,
  ) {}

  /** Fire-and-forget into the shared audit log; never fails the action it describes. */
  private audited(
    user: RequestUser, action: 'create' | 'update' | 'approve', task: { id?: string; title?: string | null } | null | undefined,
    extra: Record<string, unknown> = {},
  ) {
    if (!task?.id) return;
    void this.audit?.log(user.id, action, 'task', task.id, { after: { title: task.title ?? null }, ...extra });
  }

  /** A task opened for a help request moves its request (help-request/help-task-link.rules.ts). */
  private async synced<T extends { id: string; status: string; helpRequestId?: string | null }>(updated: T, user: RequestUser): Promise<T> {
    await this.helpLink?.onTaskStatus(updated, user).catch(() => null);
    await this.linked?.afterTaskStatus(updated, user);
    return updated;
  }

  /**
   * Before any status write: a task opened FOR a record is closed by that record's own rule. For an
   * approval request, closing the task IS deciding the request - the approver only, through the
   * request's own service, which then closes the task itself (returned here). Null = write as usual.
   * Throws when the person may not make the move.
   */
  private viaRecord(t: { id: string; status: string; sourceType?: string | null; sourceId?: string | null }, next: string, user: RequestUser, note?: string) {
    return this.linked ? this.linked.beforeTaskStatus(t, next, user, { note }) : Promise.resolve(null);
  }

  /** Upload a report photo/attachment → { url, name } (Sales attaches evidence to a task report). */
  async uploadAttachment(file: UploadFile) {
    const url = await this.storage.save(file, 'tasks');
    return { url, name: file.originalname };
  }

  private today(): Date {
    return new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }));
  }
  private addDays(d: Date, n: number) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }

  private isManager(user: RequestUser) {
    return ['manager', 'super_admin', 'admin'].includes(user.role ?? user.activeRole ?? '');
  }
  private async myEmployeeId(user: RequestUser) {
    const e = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } });
    return e?.id ?? null;
  }

  // ── 1. Dashboard ─────────────────────────────────────────────────────────
  async dashboard(user?: RequestUser) {
    const today = this.today();
    const seen = await seenBy(this.prisma, user?.id);
    const ON_BOARD = boardOf(seen);
    const in2 = this.addDays(today, 2);
    const notClosed = { status: { in: OPEN } };

    const [todayCount, dueSoon, overdue, awaiting] = await Promise.all([
      this.prisma.task.count({ where: { ...ON_BOARD, ...dueTodayWhere(today) } }),
      this.prisma.task.count({ where: { ...ON_BOARD, ...notClosed, dueDate: { gt: today, lte: in2 } } }),
      // the one definition of overdue - the Team cards and the list behind this number use it too
      this.prisma.task.count({ where: { ...ON_BOARD, ...overdueTaskWhere(today) } }),
      this.prisma.task.count({ where: { ...ON_BOARD, status: 'submitted' } }),
    ]);

    // งานที่ต้องจัดการด่วน = เกินกำหนด + รออนุมัติ
    // Rolled tasks all sit on today's date, so the due date no longer says which is latest: read a
    // wider set and put the most days overdue first.
    const urgentRaw = await this.prisma.task.findMany({
      where: { ...ON_BOARD, OR: [overdueTaskWhere(today), { status: 'submitted' }] },
      include: { assignedTo: { select: { name: true } } },
      orderBy: [{ dueDate: 'asc' }],
      take: 200,
    });
    const urgent = urgentRaw.map((t) => this.shape(t, today))
      .sort((a, b) => b.overdueDays - a.overdueDays)
      .slice(0, 12);

    return { date: today.toISOString().slice(0, 10), kpi: { today: todayCount, dueSoon, overdue, awaiting }, urgent, team: await this.team(seen) };
  }

  private shape(t: any, today: Date, creators?: { name: Map<string, string>; pos: Map<string, string> }) {
    // carryCount + days past the due date, 0 for done/cancelled (task-overdue.rules.ts)
    const overdueDays = taskDaysOverdue(t, today);
    return {
      id: t.id, title: t.title, status: t.status, priority: t.priority,
      visibility: visibilityOf(t),
      assignee: t.assignedTo?.name ?? null,
      // the lead plus everyone else on a shared task - the list shows "Lead +2"
      assigneeCount: peopleOn(t).length,
      assigneePosition: t.assignedTo?.jobPosition?.name ?? this.posLabel(t.assignedTo?.position) ?? null,
      // ใครเป็นคน assign งานนี้ (createdById → user + ตำแหน่ง)
      assignedBy: t.createdById ? (creators?.name.get(t.createdById) ?? null) : null,
      assignedByPosition: t.createdById ? (creators?.pos.get(t.createdById) ?? null) : null,
      dueDate: t.dueDate,
      projectName: t.projectName, unitNo: t.unitNo, customerName: t.customerName,
      agencyName: t.agency?.name ?? null,
      teamRequest: isTeamRequestTask(t),
      overdueDays: overdueDays > 0 ? overdueDays : 0,
      submittedAt: t.submittedAt,
      // #29 / #30 (owner, 2026-12-15): how it was done, and the department it is for - null on older tasks
      channel: t.channel ?? null, departmentId: t.departmentId ?? null,
    };
  }

  private posLabel(p?: string | null): string | null {
    if (!p) return null;
    return String(p).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  /** The logins of everybody on a task - who hears about it. People with no login are skipped. */
  private async loginsOf(t: { assignedToId?: string | null; assigneeIds?: string[] | null }): Promise<string[]> {
    const ids = peopleOn(t);
    if (!ids.length) return [];
    try {
      const rows = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { userId: true } });
      return [...new Set(rows.map((r) => r.userId).filter(Boolean) as string[])];
    } catch {
      return []; // telling people is best-effort; the action itself has already happened
    }
  }

  // ดึงชื่อ + ตำแหน่ง ของผู้ assign แบบ batch. `createdById` is a user id on tasks assigned here and an
  // EMPLOYEE id on tasks made through /tasks (agency requests), so both are looked up.
  private async loadCreators(createdByIds: (string | null | undefined)[]) {
    const ids = [...new Set(createdByIds.filter(Boolean))] as string[];
    const name = new Map<string, string>();
    const pos = new Map<string, string>();
    if (!ids.length) return { name, pos };
    const [users, emps] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
      this.prisma.employee.findMany({ where: { OR: [{ userId: { in: ids } }, { id: { in: ids } }] }, select: { id: true, name: true, userId: true, position: true, jobPosition: { select: { name: true } } } }),
    ]);
    for (const u of users) name.set(u.id, u.name);
    for (const e of emps) {
      const position = e.jobPosition?.name ?? this.posLabel(e.position) ?? '';
      if (e.userId) pos.set(e.userId, position);
      if (ids.includes(e.id)) { name.set(e.id, e.name); pos.set(e.id, position); }
    }
    return { name, pos };
  }

  // ── 2. Team workload ─────────────────────────────────────────────────────
  async teamFor(user: RequestUser) { return this.team(await seenBy(this.prisma, user.id)); }

  /** `seen`: the tasks the person looking may see; without it, the ones that are not private. */
  async team(seen: Prisma.TaskWhereInput = NOT_PRIVATE) {
    const today = this.today();
    // Management board = คนจากแผนก Management เท่านั้น (ไม่รวมทีม Sales)
    // departmentId ยังไม่ถูกตั้งในข้อมูลเดิม → รองรับทั้ง department=Management และตำแหน่งระดับบริหาร
    const mgmtDept = await this.prisma.department
      .findFirst({ where: { code: 'MANAGEMENT' }, select: { id: true } })
      .catch(() => null);
    const emps = await this.prisma.employee.findMany({
      where: {
        isActive: true,
        OR: [
          ...(mgmtDept ? [{ departmentId: mgmtDept.id }] : []),
          { position: { in: [...SUPPORT_MANAGER_POSITIONS] as never } },
        ],
      },
      select: { id: true, name: true, position: true, userId: true, photoUrl: true,
        user: { select: { photoUrl: true } } },
      orderBy: { name: 'asc' },
    });
    if (!emps.length) return [];
    const ids = emps.map((e) => e.id);
    const [tasks, leaves] = await Promise.all([
      this.prisma.task.findMany({
        where: { ...boardOf(seen), status: { in: OPEN }, OR: [{ assignedToId: { in: ids } }, { assigneeIds: { hasSome: ids } }] },
        select: { assignedToId: true, assigneeIds: true, status: true, dueDate: true, carryCount: true },
      }),
      this.prisma.leaveRequest.findMany({
        where: { employeeId: { in: ids }, status: 'approved', startDate: { lte: today }, endDate: { gte: today } },
        select: { employeeId: true },
      }).catch(() => [] as { employeeId: string }[]),
    ]);
    const onLeave = new Set(leaves.map((l) => l.employeeId));
    return emps.map((e) => {
      const mine = tasks.filter((t) => peopleOn(t).includes(e.id));
      const active = mine.length;
      // the same rules as dueTodayWhere / overdueTaskWhere, so a number and the list it opens agree
      const overdueOf = (t: (typeof mine)[number]) => isTaskOverdue(t, today);
      const todayCount = mine.filter((t) => !overdueOf(t) && t.dueDate && new Date(t.dueDate).getTime() === today.getTime()).length;
      const overdue = mine.filter(overdueOf).length;
      const waiting = mine.filter((t) => t.status === 'waiting').length;
      const workload = onLeave.has(e.id) ? 'on_leave'
        : active === 0 ? 'available' : active <= 3 ? 'normal' : active <= 6 ? 'busy' : 'overloaded';
      return { employeeId: e.id, name: e.name, position: e.position ?? '', userId: e.userId,
        // รูปเก็บอยู่ที่ User เป็นหลัก Employee.photoUrl ยังว่าง
        photoUrl: e.photoUrl || e.user?.photoUrl || null,
        active, today: todayCount, overdue, waiting, workload };
    });
  }

  // ── 3. Task list ─────────────────────────────────────────────────────────
  async list(user: RequestUser, filter = 'all', search = '', employeeId = '') {
    const today = this.today();
    // Option A — the Management task list is scoped to manager-assigned tasks (see MGMT_TASKS).
    const where: any = {};
    const and: any[] = [MGMT_TASKS, await seenBy(this.prisma, user.id)];
    if (!this.isManager(user)) {
      const empId = await this.myEmployeeId(user);
      and.push(empId ? onTask(empId) : { assignedToId: '__none__' });
    }
    // One person's tasks - a number on a Team card opens them (owner, 2026-12-01). An EMPLOYEE id,
    // matched as lead OR one of the people on it, the same way team() counts them. Narrows only:
    // somebody who is not a manager still sees no more than their own tasks.
    if (employeeId.trim()) and.push(onTask(employeeId.trim()));
    // today / overdue / waiting / open are the four numbers on a Team card, counted the same way
    if (filter === 'today') Object.assign(where, dueTodayWhere(today));
    // overdue carries its own OR (carryCount / dueDate), so it goes in AND, next to a search's OR
    else if (filter === 'overdue') and.push(overdueTaskWhere(today));
    else if (filter === 'waiting') where.status = 'waiting';
    else if (filter === 'open') where.status = { in: OPEN };
    else if (filter === 'awaiting') where.status = 'submitted';
    else if (filter === 'done') where.status = 'done';
    else where.status = { notIn: ['cancelled'] };
    // requests about an agency sent to staff (Agency Approvals, "New request"), whatever their type
    if (filter === 'requests') and.push(TEAM_REQUEST_WHERE);
    where.AND = and;

    if (search.trim()) {
      const q = search.trim();
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { customerName: { contains: q, mode: 'insensitive' } },
        { agency: { name: { contains: q, mode: 'insensitive' } } },
        { projectName: { contains: q, mode: 'insensitive' } },
        { unitNo: { contains: q, mode: 'insensitive' } },
        { assignedTo: { name: { contains: q, mode: 'insensitive' } } },
      ];
    }
    const rows = await this.prisma.task.findMany({
      where,
      include: { assignedTo: { select: { name: true, position: true, jobPosition: { select: { name: true } } } }, agency: { select: { name: true } } },
      // requests newest first: the one just sent may have no due date, which sorts last
      orderBy: filter === 'requests' ? [{ createdAt: 'desc' }] : [{ dueDate: 'asc' }, { createdAt: 'desc' }], take: 300,
    });
    const creators = await this.loadCreators(rows.map((r) => r.createdById));
    const shaped = rows.map((t) => this.shape(t, today, creators));
    // the overdue list: most days late first (rolled tasks all share today's date)
    return filter === 'overdue' ? shaped.sort((a, b) => b.overdueDays - a.overdueDays) : shaped;
  }

  /** These tasks as the lists show them, in the order given. The caller has checked who may see them. */
  async rowsById(ids: string[]) {
    if (!ids.length) return [];
    const rows = await this.prisma.task.findMany({
      where: { id: { in: ids } },
      include: { assignedTo: { select: { name: true, position: true, jobPosition: { select: { name: true } } } }, agency: { select: { name: true } } },
    });
    const creators = await this.loadCreators(rows.map((r) => r.createdById));
    const today = this.today();
    const at = new Map(ids.map((id, i) => [id, i]));
    return rows.sort((a, b) => at.get(a.id)! - at.get(b.id)!)
      .map((t) => ({ ...this.shape(t, today, creators), doneAt: t.doneAt, reason: t.reason }));
  }

  /** งานของฉัน — เรียงตามสเปก: เกินกำหนด → เร่งด่วน → วันนี้ → พรุ่งนี้ → อื่น ๆ */
  async myTasks(user: RequestUser) {
    const empId = await this.myEmployeeId(user);
    if (!empId) return [];
    const today = this.today();
    const rows = await this.prisma.task.findMany({
      where: { ...onTask(empId), status: { in: OPEN } },
      include: { assignedTo: { select: { name: true, position: true, jobPosition: { select: { name: true } } } }, agency: { select: { name: true } } },
      take: 300,
    });
    const creators = await this.loadCreators(rows.map((r) => r.createdById));
    const rank = (t: any) => {
      if (isTaskOverdue(t, today)) return 0;                              // เกินกำหนด
      if (t.priority === 'urgent') return 1;                               // เร่งด่วน
      if (t.dueDate && new Date(t.dueDate).getTime() === today.getTime()) return 2; // วันนี้
      if (t.dueDate && new Date(t.dueDate).getTime() === this.addDays(today, 1).getTime()) return 3;
      return 4;
    };
    return rows.sort((a, b) => rank(a) - rank(b) || (new Date(a.dueDate ?? 0).getTime() - new Date(b.dueDate ?? 0).getTime()))
      .map((t) => this.shape(t, today, creators));
  }

  async get(user: RequestUser, id: string) {
    const t = await this.prisma.task.findUnique({
      where: { id },
      include: {
        assignedTo: { select: { id: true, name: true, position: true, teamId: true, departmentId: true, jobPosition: { select: { name: true } } } },
        agency: { select: { name: true } },
      },
    });
    if (!t) throw new NotFoundException('Task not found');
    await this.assertTaskAccess(user, t, 'view');
    // the department it is for: its own, else its lead person's - the same reading as the filter (task-department.rules.ts)
    const deptId = t.departmentId ?? t.assignedTo?.departmentId ?? null;
    const dept = deptId ? await soft(() => this.prisma.department.findUnique({ where: { id: deptId }, select: { id: true, name: true } }), null) : null;
    const today = this.today();
    const creators = await this.loadCreators([t.createdById]);
    const ids = peopleOn(t);
    const people = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, userId: true } });
    const assignees = ids.map((id) => {
      const p = people.find((x) => x.id === id);
      return { id, name: p?.name ?? null, userId: p?.userId ?? null };
    });
    const talk = await this.talkAbout(t, assignees.map((a) => a.userId).filter(Boolean) as string[]);
    return {
      ...this.shape(t, today, creators),
      assignees,
      ...talk,
      createdById: t.createdById,
      dueDateRaw: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : null,
      dueTime: t.dueTime ?? null, isRecurring: t.isRecurring, recurringFreq: t.recurringFreq,
      recurringUntil: t.recurringUntil ? t.recurringUntil.toISOString().slice(0, 10) : null,
      customerLeadId: t.customerLeadId, agencyId: t.agencyId, dealId: t.dealId,
      customer: await this.customerOf(t),
      // what this person may do from the task page: edit its details, and move it to which status
      // (the Tasks module's own rules - task-edit.rules.ts - so both pages refuse the same things)
      canEdit: canChangeTask(user, await this.actorOf(user), t as never),
      ...(await this.visibilityFor(user, t)),
      nextStatuses: allowedStatuses(t as never, { manager: this.isManager(user) }),
      // false for a General or auto-made task: nothing to report, the person on it just completes it
      reportFlow: managedIn(t as never) === 'management',
      description: t.description, checklist: (t.checklist as any) ?? [], report: (t.report as any) ?? null, agencyName: t.agency?.name ?? null,
      assigneeId: t.assignedTo?.id,
      assigneePosition: t.assignedTo?.jobPosition?.name ?? this.posLabel(t.assignedTo?.position),
      rejectReason: t.rejectReason, startedAt: t.startedAt, approvedAt: t.approvedAt,
      createdAt: t.createdAt, tag: t.tag,
      department: dept ? { id: dept.id, name: dept.name, fromLead: !t.departmentId } : null,
      // FR10: "the task links back to the originating customer/record". Computed on the server
      // from the one ranking in task-origin.rules, so the page does not re-decide which of the
      // links a task carries is the one it came from.
      origin: (await this.chatOrigin(user, t)) ?? originOf(t),
      // the help request this task was opened for, if any: "From help request HR-00069"
      helpRequest: (await this.helpLink?.requestOf(t)) ?? null,
      // the record this task was opened for (an approval request, ...), and whether the person
      // looking may decide it from here
      source: (await this.linked?.describe(t, user)) ?? null,
    };
  }

  /** Who sees the task, in words for its page: whose it is kept for, and whether this person may change it. */
  private async visibilityFor(user: RequestUser, t: Parameters<typeof maySetVisibility>[1] & Parameters<typeof cannotBePrivate>[0]) {
    const ownerId = t.privateOwnerId;
    const [viewer, owner] = await Promise.all([
      taskViewer(this.prisma, user.id),
      ownerId
        ? soft(() => this.prisma.employee.findUnique({ where: { id: ownerId }, select: { name: true, reportsTo: { select: { name: true } } } }), null)
        : null,
    ]);
    return {
      privateTo: ownerId ? [owner?.name, owner?.reportsTo?.name].filter(Boolean) as string[] : [],
      canSetVisibility: maySetVisibility(viewer, t) && !cannotBePrivate(t),
    };
  }

  /**
   * The chat message a task was made from, as a link - for the people in that conversation only.
   * Somebody given the task from outside it gets the text in the task's details, not a link that
   * would be refused.
   */
  private async chatOrigin(user: RequestUser, t: { id?: string; sourceType?: string | null; sourceId?: string | null }): Promise<ChatOrigin | null> {
    const from = chatMessageOf(t);
    if (!from) return this.inboxOrigin(user, t);
    const inIt = await soft(() => this.prisma.chatMember.count({
      where: { conversationId: from.conversationId, userId: user.id, leftAt: null, conversation: { archivedAt: null } },
    }), 0);
    return inIt ? { kind: 'message', id: from.messageId, path: `/chat/${from.conversationId}`, label: 'Chat message' } : null;
  }

  /** The Unified Inbox chat a task was made from, for the people who can open the Inbox. */
  private async inboxOrigin(user: RequestUser, t: { id?: string; sourceType?: string | null }): Promise<ChatOrigin | null> {
    if (!t.id || !INBOX_SOURCES.includes(t.sourceType ?? '')) return null;
    const link = await soft(() => this.prisma.inboxTaskLink.findFirst({ where: { taskId: t.id }, select: { conversationId: true, messageId: true } }), null);
    if (!link) return null;
    const emp = await soft(() => this.prisma.employee.findFirst({ where: { userId: user.id }, select: { position: true } }), null);
    if (!canUseOnlineSale(user, emp?.position)) return null;
    return { kind: 'message', id: link.messageId ?? link.conversationId, path: `/online-sale/inbox?chat=${link.conversationId}${link.messageId ? `&message=${link.messageId}` : ''}`, label: 'Unified Inbox' };
  }

  // ── 4. Assign ────────────────────────────────────────────────────────────
  async assign(user: RequestUser, dto: {
    category?: string; title?: string; assignedToId: string; dueDate?: string;
    priority?: string; projectName?: string; unitNo?: string; customerName?: string;
    description?: string; agencyId?: string; checklist?: string[];
    /** Everyone else on the task (EMPLOYEE ids). The lead is `assignedToId`. */
    assigneeIds?: string[];
    /** Bangkok "HH:mm" it is for; its people are rung then (owner, 2026-12-05). */
    dueTime?: string;
    /** Repeats: one task per day it falls on, from dueDate (task/task-repeat.rules.ts). */
    repeat?: RepeatRule | null;
    /** 'private': only the assigner, the manager above them and the people on it (task/task-private.rules.ts). */
    visibility?: string;
    /** People → Master department; none: the lead person's (task/task-department.rules.ts). */
    departmentId?: string;
    /** message | call | meet, when already known (common/activity-channel.ts). Asked again in the report. */
    channel?: string;
  }) {
    if (!this.isManager(user) && (user.role ?? user.activeRole) !== 'closer') {
      // Agency Support, Agency Support Manager and Businessman (by position) may assign - Businessman is
      // Agency Support Manager in every way (common/positions.ts), and Meetings turns action items into tasks
      const emp = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { position: true } }).catch(() => null);
      if (!['agency_support', ...SUPPORT_MANAGER_POSITIONS].includes(emp?.position ?? '')) {
        throw new ForbiddenException('Only Management, Team Leader, or Agency Support can assign tasks');
      }
    }
    if (!dto.assignedToId) throw new BadRequestException('Please choose who is responsible');
    const cat = TASK_CATEGORIES.find((c) => c.key === dto.category) ?? TASK_CATEGORIES[TASK_CATEGORIES.length - 1];
    const title = (dto.title || cat.title).trim();
    if (!title) throw new BadRequestException('Please enter the task title');

    const ids = peopleOn({ assignedToId: dto.assignedToId, assigneeIds: Array.isArray(dto.assigneeIds) ? dto.assigneeIds.map(String) : [] });
    if (ids.length > 20) throw new BadRequestException('A task can have at most 20 people');
    const people = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, userId: true } });
    const missing = ids.filter((id) => !people.some((p) => p.id === id));
    if (missing.length) throw new NotFoundException(missing.includes(dto.assignedToId) ? 'Employee not found' : 'One of the people chosen was not found');
    const description = typeof dto.description === 'string' && dto.description.trim() ? dto.description.trim().slice(0, 8000) : null;
    const channel = readChannel(dto.channel);
    if (channel.error) throw new BadRequestException(channel.error);
    const departmentId = await departmentForNewTask(this.prisma, dto.assignedToId, dto.departmentId);

    const checklist = (dto.checklist?.length ? dto.checklist : cat.checklist).map((text) => ({ text, done: false }));
    const dueTime = dto.dueTime ? normaliseTime(dto.dueTime) : null;
    if (dto.dueTime && !dueTime) throw new BadRequestException('The time is not a time of day (use HH:mm)');
    // the days a repeating task falls on - checked before anything is written
    let dates: string[] = [];
    if (dto.repeat) {
      if (!dto.dueDate) throw new BadRequestException('Choose the first day');
      try { dates = repeatDates(String(dto.dueDate).slice(0, 10), dto.repeat); } catch (e) { throw new BadRequestException((e as Error).message); }
    }
    const data = {
      title, description,
      privateOwnerId: await privateOwnerFor(this.prisma, user, dto.visibility),
      assignedToId: dto.assignedToId, assigneeIds: ids,
      priority: (['urgent', 'high', 'medium'].includes(dto.priority ?? '') ? dto.priority : 'medium') as never,
      status: 'pending' as const, type: 'manual' as const, tag: cat.key,
      projectName: dto.projectName ?? null, unitNo: dto.unitNo ?? null, customerName: dto.customerName ?? null,
      agencyId: dto.agencyId ?? null, createdById: user.id,
      checklist: checklist as never,
      dueTime, departmentId, channel: channel.channel ?? null,
      ...(dto.repeat ? {
        isRecurring: true, recurringFreq: dto.repeat.freq === 'days' ? `days:${(dto.repeat.days ?? []).join(',')}` : dto.repeat.freq,
        recurringUntil: new Date(dto.repeat.until),
      } : {}),
    };
    const task = await this.prisma.task.create({
      data: { ...data, dueDate: dates[0] ? new Date(dates[0]) : dto.dueDate ? new Date(dto.dueDate) : null },
    });
    // the other days of a repeating task: the same task, one per day, each its own to finish
    if (dates.length > 1) {
      await this.prisma.task.createMany({ data: dates.slice(1).map((d) => ({ ...data, dueDate: new Date(d) })) });
    }
    this.audited(user, 'create', task, { via: 'management', ...(dates.length > 1 ? { repeats: dates.length } : {}) });
    // Everyone on it is told, each once; the names list says who else shares it.
    const ordered = ids.map((id) => people.find((p) => p.id === id)!);
    if (ordered.some((p) => p.userId)) {
      const assigner = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { name: true } }).catch(() => null);
      const body = taskAssignedBody({
        title: dto.repeat && dates.length ? `${title} (${describeRepeat(dto.repeat, dates.length)})` : title,
        description: dueTime ? `At ${dueTime}${description ? ` — ${description}` : ''}` : description,
        assignerName: assigner?.name ?? null, assigneeNames: ordered.map((p) => p.name),
        assignedAt: task.createdAt, dueDate: task.dueDate,
      });
      for (const uid of new Set(ordered.map((p) => p.userId).filter(Boolean) as string[])) {
        await this.notify.createInAppFor('management_task_flow', uid, taskAssignedTitle, body, 'task_assigned', taskLink(task.id)).catch(() => {});
      }
    }
    return task;
  }

  // ── 5. Work flow ─────────────────────────────────────────────────────────
  /**
   * The task an action is about. One kept private from this person is refused here, before the
   * action's own rule: those let management through (task/task-private.rules.ts).
   */
  private async load(user: RequestUser, id: string) {
    const t = await this.prisma.task.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Task not found');
    if (!(await this.seesPrivate(user, t))) throw new ForbiddenException(PRIVATE_MESSAGE);
    return t;
  }

  private async seesPrivate(user: RequestUser, t: Parameters<typeof maySeeTask>[1]) {
    return !t.privateOwnerId || maySeeTask(await taskViewer(this.prisma, user.id), t);
  }

  /**
   * สิทธิ์เข้าถึง Task ระดับ record:
   *   - Management (manager/super_admin/admin) → ทำได้ทุกอย่าง
   *   - ผู้รับผิดชอบงาน (assignee) → เริ่ม/พัก/ส่ง/ติ๊ก checklist/ดู ได้
   *   - ผู้สร้างงาน → ดูได้ (view เท่านั้น)
   *   - อื่น ๆ → Forbidden
   */
  /** The conversation a task belongs to: its activity's, when it was made from one (record-chat/). */
  private conversation(t: TaskForChat): Promise<Conversation> {
    return soft(() => conversationOfTask(this.prisma, t), { type: 'task', id: t.id });
  }

  /**
   * The conversation on a task.
   *
   * Read is gated by the same `assertTaskAccess(view)` the detail page uses - one rule about who
   * may see a task, not a second one about who may see what is said on it.
   */
  async comments(user: RequestUser, taskId: string) {
    const t = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!t) throw new NotFoundException('Task not found');
    await this.assertTaskAccess(user, t, 'view');
    const rows = await this.prisma.taskComment.findMany({
      where: linesOf(await this.conversation(t), taskId), orderBy: { createdAt: 'asc' }, take: 500,
    });
    const ids = new Set<string>();
    for (const r of rows) { ids.add(r.authorId); for (const m of r.mentionIds ?? []) ids.add(m); }
    const authors = await this.prisma.user.findMany({
      where: { id: { in: [...ids] } }, select: { id: true, name: true },
    });
    const byId = new Map(authors.map((a) => [a.id, a.name]));
    return rows.map((r) => ({
      id: r.id, body: r.body, reminder: r.reminder, createdAt: r.createdAt,
      authorId: r.authorId, authorName: byId.get(r.authorId) ?? null,
      mine: r.authorId === user.id,
      // the people named with @, so the page can show who a line was for
      mentions: (r.mentionIds ?? []).map((id) => ({ id, name: byId.get(id) ?? null })),
    }));
  }

  /**
   * Say something on a task, and tell the people who are not the one saying it.
   *
   * Everyone already in the thread is told, not only the assignee: a manager who asked a question
   * yesterday wants the answer, and would otherwise have to keep reopening the page to find it.
   * The author is never notified about their own words.
   */
  async addComment(user: RequestUser, taskId: string, body: string, opts: { reminder?: boolean; mentions?: unknown } = {}) {
    const text = (body ?? '').trim();
    if (!text) throw new BadRequestException('Write something first');
    if (text.length > 4000) throw new BadRequestException('That is too long for one comment');
    // People named with @ (owner, 2026-12-05). Only real, active logins are kept: an id the page
    // made up, or somebody who has left, is dropped rather than notified or stored.
    const asked = Array.isArray(opts.mentions) ? [...new Set(opts.mentions.map(String).filter(Boolean))] : [];
    if (asked.length > 20) throw new BadRequestException('You can name at most 20 people in one comment');
    const mentionIds = asked.length
      ? (await soft(() => this.prisma.user.findMany({ where: { id: { in: asked }, isActive: true }, select: { id: true } }), [] as Array<{ id: string }>))
        .map((u) => u.id).filter((id) => id !== user.id)
      : [];
    const t = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: { assignedTo: { select: { userId: true, name: true } } },
    });
    if (!t) throw new NotFoundException('Task not found');
    await this.assertTaskAccess(user, t, 'view');

    const talk = await this.conversation(t);
    const created = await this.prisma.taskComment.create({
      data: { ...keptAs(talk, { type: 'task', id: taskId }), authorId: user.id, body: text, reminder: !!opts.reminder, mentionIds },
    });
    // That a comment was written, not what it says - the thread is where the words live.
    this.audited(user, 'update', t, { note: opts.reminder ? 'sent a reminder' : 'commented' });

    // The assignee, plus anybody who has already spoken here. A Set because the two overlap as
    // soon as the assignee replies, and nobody should be told twice.
    const spoken = await this.prisma.taskComment.findMany({
      where: { taskId }, select: { authorId: true }, distinct: ['authorId'], take: 50,
    });
    const audience = new Set<string>(spoken.map((s) => s.authorId));
    if (t.assignedTo?.userId) audience.add(t.assignedTo.userId);
    for (const uid of await this.loginsOf(t)) audience.add(uid);
    audience.delete(user.id);

    const title = opts.reminder ? '⏰ Reminder on a task' : '💬 Comment on a task';
    const preview = text.length > 140 ? `${text.slice(0, 140)}…` : text;
    const link = `/management/tasks/${taskId}`;
    // Somebody named with @ is told once, as being asked, whether or not they were in the thread.
    for (const userId of mentionIds) {
      audience.delete(userId);
      await this.notify
        .createInAppFor('task_mention', userId, `📣 ${user.name ?? 'Somebody'} needs your answer on a task`, `${t.title} — ${preview}`, 'task_mention', link)
        .catch(() => {});
    }
    // both ring on the receiving screen (owner, 2026-12-08: "every time someone comments ... ring")
    for (const userId of audience) {
      await this.notify
        .createInAppFor('task_nudge', userId, title, `${t.title} — ${preview}`, opts.reminder ? 'task_remind' : 'task_comment', link)
        .catch(() => {});
    }
    this.realtime?.emitChange('record_chat', { rootType: talk.type, rootId: talk.id });
    return { ...created, authorName: user.name ?? null, mine: true, notified: audience.size + mentionIds.length };
  }

  /**
   * Nudge whoever the task belongs to.
   *
   * Written into the thread rather than sent and forgotten. A reminder nobody can see afterwards
   * gets sent again by the next person who wonders, and the assignee has no way to show that they
   * already answered it.
   *
   * A closed task cannot be nudged: there is nothing left to ask for, and the notification would
   * read as a mistake.
   */
  async remind(user: RequestUser, taskId: string, note?: string) {
    const t = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!t) throw new NotFoundException('Task not found');
    if (t.status === 'done' || t.status === 'cancelled') {
      throw new BadRequestException('This task is already closed');
    }
    const text = (note ?? '').trim();
    return this.addComment(user, taskId, text || 'Please update this task.', { reminder: true });
  }

  /**
   * The conversation in numbers, for the task's header: how many times it was chased, how many
   * messages, and who still owes an answer (task-conversation.rules.ts).
   */
  private async talkAbout(t: TaskForChat & { status: string; createdById?: string | null }, onTaskUsers: string[]) {
    // the whole conversation: an answer given on the activity's page answers here too
    const where = linesOf(await this.conversation(t), t.id);
    const lines = await soft(() => this.prisma.taskComment
      .findMany({ where, select: { taskId: true, authorId: true, createdAt: true, reminder: true, mentionIds: true }, orderBy: { createdAt: 'desc' }, take: 500 }),
    [] as Array<{ taskId: string | null; authorId: string; createdAt: Date; reminder: boolean; mentionIds: string[] }>);
    const reminders = lines.filter((l) => l.reminder && l.taskId === t.id); // another task's are not this one's
    const owed = waitingForReply(lines, onTaskUsers, t.createdById ?? null, t.status === 'done' || t.status === 'cancelled');
    const names = owed.length
      ? await soft(() => this.prisma.user.findMany({ where: { id: { in: owed.map((o) => o.userId) } }, select: { id: true, name: true } }), [] as Array<{ id: string; name: string }>)
      : [];
    return {
      followUps: followUpCount(reminders),
      commentCount: lines.length,
      lastReminderAt: reminders.reduce<Date | null>((a, l) => (!a || l.createdAt > a ? l.createdAt : a), null),
      waitingFor: owed.map((o) => ({ ...o, name: names.find((n) => n.id === o.userId)?.name ?? null })),
    };
  }

  /** The customer or agency the task is about, with what is needed to call them. Best-effort. */
  private async customerOf(t: { customerLeadId?: string | null; agencyId?: string | null; customerName?: string | null }) {
    if (t.customerLeadId) {
      const leadId = t.customerLeadId;
      const c = await soft(() => this.prisma.customerLead
        .findUnique({ where: { id: leadId }, select: { id: true, name: true, phone: true, email: true, status: true, reportStatus: true, source: true, nationality: true } }), null);
      if (c) return { kind: 'customer' as const, ...c, path: `/customers/${c.id}` };
    }
    if (t.agencyId) {
      const agencyId = t.agencyId;
      const a = await soft(() => this.prisma.agency
        .findUnique({ where: { id: agencyId }, select: { id: true, name: true, code: true, phone: true, email: true, contactName: true, lineId: true } }), null);
      if (a) return { kind: 'agency' as const, ...a, path: `/agencies/${a.id}` };
    }
    return t.customerName ? { kind: 'name' as const, name: t.customerName } : null;
  }

  private async actorOf(user: RequestUser) {
    const emp = await soft(() => this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true, teamId: true } }), null);
    return { userId: user.id, employeeId: emp?.id ?? null, teamId: emp?.teamId ?? null };
  }

  /**
   * Everything that happened to a task, oldest first, with who and when (owner, 2026-12-05: "the
   * history with date and time"). Read from the audit log both task pages write to, under the same
   * read rule as the task. A task created by a path that never logged its creation still opens with
   * when it was made.
   */
  async history(user: RequestUser, taskId: string) {
    const t = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!t) throw new NotFoundException('Task not found');
    await this.assertTaskAccess(user, t, 'view');
    const logs = await soft(() => this.prisma.auditLog
      .findMany({ where: { entity: 'task', entityId: taskId }, orderBy: { createdAt: 'asc' }, take: 300, select: { id: true, userId: true, action: true, metadata: true, createdAt: true } }),
    [] as Array<{ id: string; userId: string | null; action: string; metadata: unknown; createdAt: Date }>);
    const userIds = [...new Set([t.createdById, ...logs.map((l) => l.userId)].filter(Boolean) as string[])];
    const users = userIds.length
      ? await soft(() => this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }), [] as Array<{ id: string; name: string }>)
      : [];
    const who = new Map(users.map((u) => [u.id, u.name]));
    // employee ids the edits mention (who it was given to), as names
    const empIds = new Set<string>();
    for (const l of logs) {
      const after = ((l.metadata ?? {}) as { after?: Record<string, unknown> }).after ?? {};
      if (typeof after.assignedToId === 'string') empIds.add(after.assignedToId);
      if (Array.isArray(after.assigneeIds)) for (const id of after.assigneeIds) empIds.add(String(id));
    }
    const emps = empIds.size
      ? await soft(() => this.prisma.employee.findMany({ where: { id: { in: [...empIds] } }, select: { id: true, name: true } }), [] as Array<{ id: string; name: string }>)
      : [];
    const empNames = new Map(emps.map((e) => [e.id, e.name]));
    const rows = logs.map((l) => ({
      id: l.id, at: l.createdAt, userId: l.userId, who: l.userId ? who.get(l.userId) ?? null : null,
      what: describeTaskEvent(String(l.action), l.metadata as Record<string, unknown> | null, empNames),
    }));
    if (!logs.some((l) => l.action === 'create')) {
      rows.unshift({
        id: 'created', at: t.createdAt, userId: t.createdById,
        who: t.createdById ? who.get(t.createdById) ?? null : null, what: 'Created the task',
      });
    }
    return rows;
  }

  /** May this person open this task? The detail page's own rule, for the chat of the task (record-chat/). */
  async mayOpen(
    user: RequestUser,
    task: { id?: string; assignedToId?: string | null; assigneeIds?: string[] | null; createdById?: string | null; privateOwnerId?: string | null },
  ): Promise<boolean> {
    try {
      await this.assertTaskAccess(user, task, 'view');
      return true;
    } catch (e) {
      if (e instanceof ForbiddenException) return false;
      throw e;
    }
  }

  private async assertTaskAccess(
    user: RequestUser,
    task: { id?: string; assignedToId?: string | null; assigneeIds?: string[] | null; createdById?: string | null; privateOwnerId?: string | null },
    action: 'view' | 'act',
  ) {
    const seen = await this.seesPrivate(user, task);
    if (seen && this.isManager(user)) return;
    // the manager above them may be a team leader, whom the role rule does not let in
    if (seen && task.privateOwnerId && action === 'view') return;
    const empId = await this.myEmployeeId(user);
    // the quick buttons on the lists ask the same rule (task-quick.rules.ts)
    if (empId && workersOf(task).includes(empId)) return;
    // whoever made it, by either id: the Tasks page and the Add task dialog write an employee id
    if (seen && action === 'view' && mayOpenTask(user, empId, task)) return;
    if (seen && action === 'view' && await this.leadsTheirTeam(user, task.assignedToId)) return;
    // Named with @ in the conversation: asked a question, so they may read the task and answer it
    // (comments are written under 'view'). Not 'act' - being asked is not being given the work.
    if (action === 'view' && task.id) {
      const taskId = task.id;
      const asked = await soft(() => this.prisma.taskComment.count({ where: { taskId, mentionIds: { has: user.id } } }), 0);
      if (asked > 0) return;
    }
    if (!seen) throw new ForbiddenException(PRIVATE_MESSAGE);
    throw new ForbiddenException(
      action === 'view' ? 'You do not have access to this task' : 'You can only act on tasks assigned to you',
    );
  }

  /** A team leader reads their team's tasks here, as on the Tasks page (TaskService.get). */
  private async leadsTheirTeam(user: RequestUser, assignedToId?: string | null): Promise<boolean> {
    if (user.role !== 'closer' || !assignedToId) return false;
    const [me, lead] = await Promise.all([
      this.actorOf(user),
      soft(() => this.prisma.employee.findUnique({ where: { id: assignedToId }, select: { teamId: true } }), null),
    ]);
    return !!me.teamId && lead?.teamId === me.teamId;
  }

  async start(user: RequestUser, id: string) {
    const t = await this.load(user, id);
    await this.assertTaskAccess(user, t, 'act');
    const handled = await this.viaRecord(t, 'in_progress', user);
    if (handled) return handled;
    const updated = await this.prisma.task.update({ where: { id }, data: { status: 'in_progress', startedAt: new Date(), rejectReason: null } });
    this.audited(user, 'update', updated, { before: { status: t.status }, after: { title: t.title, status: 'in_progress' }, changes: ['status'] });
    return this.synced(updated, user);
  }

  async setWaiting(user: RequestUser, id: string, reason?: string) {
    const t = await this.load(user, id);
    await this.assertTaskAccess(user, t, 'act');
    const handled = await this.viaRecord(t, 'waiting', user, reason);
    if (handled) return handled;
    const updated = await this.prisma.task.update({ where: { id }, data: { status: 'waiting', reason: reason ?? null } });
    this.audited(user, 'update', updated, {
      before: { status: t.status }, after: { title: t.title, status: 'waiting' }, changes: ['status'], ...(reason ? { reason } : {}),
    });
    return this.synced(updated, user);
  }

  /** Sales บันทึกรายงานการทำงาน (ก่อน submit) */
  async saveReport(user: RequestUser, id: string, report: Record<string, unknown>) {
    const t = await this.load(user, id);
    await this.assertTaskAccess(user, t, 'act');
    // the channel (#29) is the task's own column, not a line of the report. The completion report is
    // written only with a Done (task/task-completion.rules.ts) - never planted here to skip it.
    const { channel: sent, completion: _completion, ...rest } = report;
    const channel = readChannel(sent);
    if (channel.error) throw new BadRequestException(channel.error);
    const cur = (t.report as Record<string, unknown>) ?? {};
    const updated = await this.prisma.task.update({
      where: { id }, data: { report: { ...cur, ...rest } as never, ...(channel.channel !== undefined ? { channel: channel.channel } : {}) },
    });
    this.audited(user, 'update', t, { note: 'saved the work report' });
    return updated;
  }

  async submit(user: RequestUser, id: string) {
    const t = await this.load(user, id);
    await this.assertTaskAccess(user, t, 'act');
    // Step 3 — บังคับข้อมูลก่อนส่งตรวจ (คุณภาพงาน)
    const r = (t.report as Record<string, any>) ?? {};
    const missing: string[] = [];
    if (!String(r.discussionSummary ?? '').trim()) missing.push('Discussion Summary');
    if (!String(r.customerFeedback ?? '').trim()) missing.push('Customer Feedback');
    if (!String(r.visitResult ?? '').trim()) missing.push('Visit Result');
    if (!r.nextFollowUpDate) missing.push('Next Follow-up Date');
    if (!(Array.isArray(r.tags) && r.tags.length)) missing.push('at least 1 Tag');
    // #29 (owner, 2026-12-15): every report says how it was done - asked from now on, so a report
    // handed in before keeps none and reads "not recorded"
    if (!t.channel) missing.push('Channel (message, call or meet)');
    if (missing.length) throw new BadRequestException(`Please complete before submitting: ${missing.join(', ')}`);
    const handled = await this.viaRecord(t, 'submitted', user);
    if (handled) return handled;
    const updated = await this.prisma.task.update({ where: { id }, data: { status: 'submitted', submittedAt: new Date() } });
    this.audited(user, 'update', t, { before: { status: t.status }, after: { title: t.title, status: 'submitted' }, changes: ['status'] });
    // แจ้ง Management ว่ามีงานรออนุมัติ
    const mgrs = await this.approversOf(t);
    const who = await this.prisma.employee.findUnique({ where: { id: t.assignedToId }, select: { name: true } });
    for (const m of mgrs) {
      await this.notify.createInAppFor('management_task_flow', m.id, '🟣 Task waiting for approval',
        `${who?.name ?? ''} submitted: ${t.title}`, 'task_submitted', `/management/tasks/${id}`).catch(() => {});
    }
    return this.synced(updated, user);
  }

  /**
   * The logins told that a task waits for approval: every manager - or, for a private one, whoever
   * keeps it private and the manager above them.
   */
  private async approversOf(t: { privateOwnerId?: string | null }): Promise<{ id: string }[]> {
    if (!t.privateOwnerId) {
      return this.prisma.user.findMany({ where: { role: { in: ['manager', 'super_admin', 'admin'] as never }, isActive: true }, select: { id: true } });
    }
    const owner = await this.prisma.employee.findUnique({
      where: { id: t.privateOwnerId }, select: { userId: true, reportsTo: { select: { userId: true } } },
    });
    return [...new Set([owner?.userId, owner?.reportsTo?.userId].filter(Boolean) as string[])].map((id) => ({ id }));
  }

  async approve(user: RequestUser, id: string) {
    // A task opened for an approval request is approved by that request's APPROVER (who need not be
    // Management), and by nobody else - not even Management (owner, 2026-11-30).
    const t = await this.load(user, id);
    // a request's Done carries its completion report (owner, 2026-12-25), and this call carries none:
    // the task page decides it through decideRecord below, with the report
    if (decidesRequest(t)) throw new BadRequestException(DECIDE_WITH_REPORT);
    const handled = await this.viaRecord(t, 'done', user);
    if (handled) return handled;
    if (!this.isManager(user)) throw new ForbiddenException('Only Management can approve');
    const updated = await this.prisma.task.update({
      where: { id }, data: { status: 'done', doneAt: new Date(), approvedAt: new Date(), approvedById: user.id, rejectReason: null },
    });
    this.audited(user, 'approve', t);
    for (const uid of await this.loginsOf(t)) {
      await this.notify.createInAppFor('management_task_flow', uid, '✅ Task approved', `${t.title} — approved and closed`, 'task_approved', `/management/tasks/${id}`).catch(() => {});
    }
    // Auto-create the next follow-up activity from the approved report (if a date was set).
    await this.spawnNextFollowUp(t, user).catch(() => {});
    return this.synced(updated, user);
  }

  /**
   * Decide the record a task was opened for, from the task page (owner, 2026-11-30). Approve closes
   * the task as done, reject cancels it - both through the record's own service and its own rule
   * (for an approval request: its approver only), which is where the 403 for anybody else comes from.
   *
   * Approve is the task's Done, so it carries the completion report - what happened and the result
   * (owner, 2026-12-25: "Require it too"; task/task-completion.rules.ts). It is judged before anything
   * is decided, and kept on the task once the decision went through - also when an agency request
   * moved on to its next stage and the task stays open. Reject carries its reason, as before.
   */
  async decideRecord(user: RequestUser, id: string, action: string, note?: string, sent?: unknown) {
    if (action !== 'approve' && action !== 'reject') throw new BadRequestException('action must be approve or reject');
    const t = await this.load(user, id);
    if (!t.sourceType || !t.sourceId) throw new BadRequestException('This task was not opened for a request');
    const approve = action === 'approve';
    if (approve) {
      const why = completionRefusal(t, sent);
      if (why) throw new BadRequestException(why);
    }
    const written = approve && sent != null ? readCompletion(sent) : null;
    const handled = await this.viaRecord(t, approve ? 'done' : 'cancelled', user, note?.trim() || undefined);
    if (!handled) throw new BadRequestException('Nothing to decide on this task');
    if (!written) return handled;
    const completion = stampCompletion(written, user);
    const report = withCompletion(t.report, completion) as Prisma.InputJsonValue;
    await this.prisma.task.update({ where: { id }, data: { report } });
    // the History line says the report was written, with what it says (task-conversation.rules.ts)
    this.audited(user, 'update', t, {
      changes: ['completion'], before: { completion: completionOf(t.report)?.text ?? null },
      after: { title: t.title ?? null, completion: reportText(completion) },
    });
    return { ...handled, report };
  }

  /**
   * On approval, if the report carried a Next Follow-up Date, open a follow-up Task
   * for the same assignee carrying the customer/deal/agency context. Idempotent per
   * (assignee + dueDate + source task) so re-approval never duplicates.
   */
  private async spawnNextFollowUp(t: any, approver: RequestUser) {
    const r = (t.report as Record<string, any>) ?? {};
    const raw = r.nextFollowUpDate;
    if (!raw) return;
    const due = new Date(raw);
    if (isNaN(due.getTime())) return;
    const title = `Follow-up: ${t.customerName || t.title}`;
    const existing = await this.prisma.task.findFirst({
      where: { assignedToId: t.assignedToId, tag: 'followup', dueDate: due, title, status: { in: ['pending', 'in_progress', 'waiting'] } },
      select: { id: true },
    });
    if (existing) return;
    const created = await this.prisma.task.create({
      data: {
        title,
        description: r.visitResult ? `Continue from: ${String(r.visitResult).slice(0, 300)}` : null,
        dueDate: due,
        priority: 'medium',
        status: 'pending',
        type: 'manual',
        tag: 'followup',
        assignedToId: t.assignedToId,
        assigneeIds: peopleOn(t),
        agencyId: t.agencyId ?? null,
        dealId: t.dealId ?? null,
        customerName: t.customerName ?? null,
        projectName: t.projectName ?? null,
        unitNo: t.unitNo ?? null,
        privateOwnerId: t.privateOwnerId ?? null, // the follow-up of a private task is private too
        createdById: approver.id,
      },
    });
    this.audited(approver, 'create', created, { via: 'next_follow_up' });
    const emp = await this.prisma.employee.findUnique({ where: { id: t.assignedToId }, select: { userId: true } });
    if (emp?.userId) {
      await this.notify.createInAppFor('management_task_flow', emp.userId, '🔁 Next follow-up scheduled',
        `${title} — due ${due.toISOString().slice(0, 10)}`, 'task_followup', `/management/tasks/${created.id}`).catch(() => {});
    }
    return created;
  }

  async reject(user: RequestUser, id: string, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('Please give a reason so the team knows what to fix');
    // On a task opened for an approval request, "reject" rejects the request - its approver only -
    // and the task is cancelled with it, rather than sent back for revision (owner, 2026-11-30).
    const t = await this.load(user, id);
    const handled = await this.viaRecord(t, 'cancelled', user, reason.trim());
    if (handled) return handled;
    if (!this.isManager(user)) throw new ForbiddenException('Only Management can send a task back');
    const updated = await this.prisma.task.update({
      where: { id }, data: { status: 'in_progress', rejectReason: reason.trim(), submittedAt: null },
    });
    this.audited(user, 'update', t, { note: 'sent back for revision', reason: reason.trim() });
    for (const uid of await this.loginsOf(t)) {
      await this.notify.createInAppFor('management_task_flow', uid, '↩️ Task sent back for revision', `${t.title} — ${reason.trim()}`, 'task_rejected', `/management/tasks/${id}`).catch(() => {});
    }
    return this.synced(updated, user);
  }

  async toggleChecklist(user: RequestUser, id: string, index: number) {
    const t = await this.load(user, id);
    await this.assertTaskAccess(user, t, 'act');
    const list = Array.isArray(t.checklist) ? [...(t.checklist as any[])] : [];
    if (!list[index]) throw new BadRequestException('Checklist item not found');
    list[index] = { ...list[index], done: !list[index].done };
    const updated = await this.prisma.task.update({ where: { id }, data: { checklist: list as never } });
    this.audited(user, 'update', t, { note: `${list[index].done ? 'ticked' : 'unticked'} a checklist item` });
    return updated;
  }

  /** เปลี่ยนผู้รับผิดชอบ / วันกำหนดเสร็จ (Management) */
  async reassign(user: RequestUser, id: string, dto: { assignedToId?: string; dueDate?: string; assigneeIds?: string[] }) {
    if (!this.isManager(user)) throw new ForbiddenException('Only Management can change this');
    const t = await this.load(user, id);
    const data: any = {};
    // A new lead replaces the old lead only; the others on the task stay. `assigneeIds`, when sent,
    // is the whole list of everybody else.
    const lead = dto.assignedToId || t.assignedToId;
    const others = Array.isArray(dto.assigneeIds) ? dto.assigneeIds.map(String) : peopleOn(t).filter((x) => x !== t.assignedToId);
    const nextIds = peopleOn({ assignedToId: lead, assigneeIds: others });
    if (nextIds.length > 20) throw new BadRequestException('A task can have at most 20 people');
    if (dto.assignedToId || Array.isArray(dto.assigneeIds)) {
      const found = await this.prisma.employee.count({ where: { id: { in: nextIds } } });
      if (found !== nextIds.length) throw new NotFoundException('One of the people chosen was not found');
      data.assignedToId = lead; data.assigneeIds = nextIds;
    }
    const added = nextIds.filter((x) => x !== t.assignedToId && !peopleOn(t).includes(x) && x !== dto.assignedToId);
    if (dto.dueDate !== undefined) {
      data.dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
      // a new due date starts the task again: the carried lateness belonged to the old one
      Object.assign(data, carryAfterRedate(t.dueDate, data.dueDate));
    }
    const updated = await this.prisma.task.update({ where: { id }, data });
    if (t.sourceType === FOLLOW_UP_SOURCE && data.dueDate && new Date(t.dueDate ?? 0).getTime() !== data.dueDate.getTime()) await this.followUps?.moveFromTask(updated);
    // Who now holds it and when it is due, before and after - not just the names of the fields.
    const day = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);
    const diff = auditChanges(
      { assignedToId: t.assignedToId, assigneeIds: peopleOn(t), dueDate: day(t.dueDate) },
      { assignedToId: data.assignedToId, assigneeIds: data.assigneeIds, dueDate: 'dueDate' in data ? day(data.dueDate) : undefined },
    );
    if (diff.changes.length) this.audited(user, 'update', t, { ...diff, after: { title: t.title ?? null, ...diff.after } });
    if (dto.assignedToId && dto.assignedToId !== t.assignedToId) {
      const [emp, assigner] = await Promise.all([
        this.prisma.employee.findUnique({ where: { id: dto.assignedToId }, select: { name: true, userId: true } }),
        this.prisma.employee.findFirst({ where: { userId: user.id }, select: { name: true } }).catch(() => null),
      ]);
      if (emp?.userId) {
        const body = taskAssignedBody({
          title: t.title, description: t.description,
          assignerName: assigner?.name ?? null, assigneeNames: [emp.name],
          assignedAt: new Date(), dueDate: updated.dueDate,
        });
        await this.notify.createInAppFor('management_task_flow', emp.userId, '📋 Task transferred to you', body, 'task_assigned', taskLink(id)).catch(() => {});
      }
    }
    // People newly put on the task are told the same way as at assignment.
    if (added.length) {
      const [rows, assigner] = await Promise.all([
        this.prisma.employee.findMany({ where: { id: { in: nextIds } }, select: { id: true, name: true, userId: true } }),
        this.prisma.employee.findFirst({ where: { userId: user.id }, select: { name: true } }).catch(() => null),
      ]);
      const body = taskAssignedBody({
        title: t.title, description: t.description,
        assignerName: assigner?.name ?? null, assigneeNames: nextIds.map((x) => rows.find((r) => r.id === x)?.name ?? '').filter(Boolean),
        assignedAt: new Date(), dueDate: updated.dueDate,
      });
      for (const r of rows.filter((r) => added.includes(r.id) && r.userId)) {
        await this.notify.createInAppFor('management_task_flow', r.userId!, taskAssignedTitle, body, 'task_assigned', taskLink(id)).catch(() => {});
      }
    }
    return updated;
  }

  categories() { return TASK_CATEGORIES.map(({ key, label, checklist }) => ({ key, label, checklist })); }
}
