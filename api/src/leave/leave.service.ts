import { BadRequestException, Injectable, Logger, NotFoundException, ForbiddenException, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { dayRangeFilter } from '../common/day-range';
import { LinkedTaskActor, LinkedTaskRow, LinkedTaskService, TaskSourceView } from '../task-link/linked-task.service';
import { RankedPerson } from '../common/approver-rank';
import {
  canApproveLeave, LEAVE_REQUESTER as REQUESTER, leaveDecisionError, mayDecideLeave, NOT_A_LEAVE_APPROVER, requesterOf, WithRequester,
} from './leave-approval.rules';
import { LeaveRow, LeaveTaskLinkService } from './leave-task-link.service';
import { decisionForTaskStatus, LEAVE_TASK_SOURCE, leaveRequestPath, leaveSpan, leaveTypeLabel, taskStatusForLeave } from './leave-task-link.rules';

/** Whoever decides a leave: their login and every role they hold - the request user as it comes. */
export type LeaveActor = RankedPerson & { id: string };

export interface CreateLeaveDto {
  leaveType: string;
  startDate: string; // ISO date
  endDate: string;
  days: number;
  reason?: string;
}

@Injectable()
export class LeaveService implements OnModuleInit {
  private readonly logger = new Logger(LeaveService.name);

  constructor(
    private prisma: PrismaService,
    // Optional and last: the tests build this service positionally with a fake Prisma alone.
    // Every write below goes into the shared audit log, so the History drawer on the Leave page
    // can show who asked, approved, rejected or cancelled (owner, 2026-11-30).
    @Optional() private audit?: AuditService,
    // The leave's Management task (owner, 2026-11-30). Optional, after audit, for the same reason.
    @Optional() private readonly link?: LeaveTaskLinkService,
    @Optional() private readonly linked?: LinkedTaskService,
  ) {}

  /** The task side asks this service before it closes a leave's task. */
  onModuleInit() {
    this.linked?.register(LEAVE_TASK_SOURCE, {
      beforeTaskStatus: (task, next, actor, opts) => this.beforeTaskStatus(task, next, actor, opts.note),
      describe: (task, viewer) => this.describe(task, viewer),
      closableBy: (tasks, viewer) => this.closableBy(tasks, viewer),
    });
  }

  /** Fire-and-forget: AuditService swallows its own failures, so a leave is never lost to it. */
  private logged<T extends { id: string }>(
    userId: string | undefined, action: 'create' | 'update' | 'approve', row: T, meta: Record<string, unknown>,
  ): T {
    void this.audit?.log(userId, action, 'leave_request', row.id, meta);
    return row;
  }

  private calcDays(start: string, end: string): number {
    const s = new Date(start).getTime();
    const e = new Date(end).getTime();
    return Math.max(1, Math.round((e - s) / 86400000) + 1);
  }

  async create(employeeId: string, dto: CreateLeaveDto, actorUserId?: string) {
    const days = dto.days || this.calcDays(dto.startDate, dto.endDate);
    const row = await this.prisma.leaveRequest.create({
      data: {
        employeeId,
        leaveType: dto.leaveType,
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
        days,
        reason: dto.reason,
        status: 'pending',
      },
      include: { employee: { select: { id: true, name: true, code: true } } },
    });
    // Its Management task, for the requester's supervisor (owner, 2026-11-30). Silent, and never
    // the reason a leave fails to save.
    await this.link?.openLeaveTask(row as LeaveRow)
      .catch((e) => this.logger.warn(`leave ${row.id}: task not created - ${(e as Error).message}`));
    return this.logged(actorUserId, 'create', row, {
      after: { name: row.employee?.name, leaveType: row.leaveType, days: row.days },
    });
  }

  /**
   * The Leave page's list. With the `viewer`, each row also says whether that person may decide it
   * (`canDecide` - the one rule, so the page offers Approve / Reject exactly where the API accepts
   * them) and whether it is their own (`mine` - where the page offers Cancel instead).
   */
  async list(filters: { employeeId?: string; status?: string; month?: string }, viewer?: LeaveActor & { employeeId?: string | null }) {
    const where: any = {};
    if (filters.employeeId) where.employeeId = filters.employeeId;
    if (filters.status) where.status = filters.status;
    if (filters.month) {
      const [year, mon] = filters.month.split('-').map(Number);
      where.startDate = {
        gte: new Date(year, mon - 1, 1),
        lt: new Date(year, mon, 1),
      };
    }
    const rows = await this.prisma.leaveRequest.findMany({
      where,
      include: {
        employee: { select: { id: true, name: true, code: true, position: true, ...REQUESTER } },
        approvedBy: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    // each leave's Management task, so the Leave page links to it - one query for the page
    const tasks = this.link ? await this.link.tasksOf(rows.map((r) => r.id)).catch(() => null) : null;
    return rows.map((r) => {
      // the requester's login and roles are read for the rule, not handed to the page
      const { userId: _u, user: _r, ...employee } = (r.employee ?? {}) as Record<string, unknown>;
      const out: Record<string, unknown> = {
        ...r,
        employee: r.employee ? employee : r.employee,
        canDecide: !!viewer && r.status === 'pending' && mayDecideLeave(viewer, requesterOf(r as WithRequester)),
        mine: !!viewer?.employeeId && r.employeeId === viewer.employeeId,
      };
      if (tasks) out.linkedTask = tasks.get(r.id) ?? null;
      return out;
    });
  }

  /**
   * Approve. The one path for every door - the Leave page, the Approval Center and the leave's
   * Management task - so an approved leave is the same thing whichever was used: marked approved
   * (what the dashboards, the team workload and the staff calendar read as "on leave"), audited,
   * and its task completed.
   *
   * And the one place the rule is applied (owner, 2026-12-01): every door hands over the person
   * acting, with their roles, and this refuses - before anything is written - anyone who may not
   * decide THIS leave: not in the top tier, or the person on leave themself.
   */
  async approve(id: string, actor: LeaveActor) {
    await this.decidable(id, actor, 'approved');
    const approvedById = actor.id;
    const row = await this.prisma.leaveRequest.update({
      where: { id },
      data: { status: 'approved', approvedById, approvedAt: new Date() },
      include: { employee: { select: { id: true, name: true, code: true } } },
    });
    await this.closeTask(row, approvedById);
    return this.logged(approvedById, 'approve', row, { name: row.employee?.name });
  }

  async reject(id: string, actor: LeaveActor, reason?: string) {
    await this.decidable(id, actor, 'rejected');
    const approvedById = actor.id;
    const row = await this.prisma.leaveRequest.update({
      where: { id },
      data: { status: 'rejected', approvedById, approvedAt: new Date(), rejectedReason: reason },
      include: { employee: { select: { id: true, name: true, code: true } } },
    });
    await this.closeTask(row, approvedById);
    return this.logged(approvedById, 'update', row, { name: row.employee?.name, note: 'rejected', reason: reason ?? null });
  }

  /**
   * The leave, when this person may decide it now. Who first - a non-approver learns nothing about
   * the leave, not even whether it exists - then the leave, then whose it is, then whether it is
   * still open. Refusals carry the rule's own words.
   */
  private async decidable(id: string, actor: LeaveActor, verb: 'approved' | 'rejected') {
    if (!actor?.id || !canApproveLeave(actor)) throw new ForbiddenException(NOT_A_LEAVE_APPROVER);
    const req = await this.prisma.leaveRequest.findUnique({ where: { id }, include: { employee: { select: REQUESTER } } });
    if (!req) throw new NotFoundException('Leave request not found');
    const why = leaveDecisionError(actor, requesterOf(req as WithRequester));
    if (why) throw new ForbiddenException(why);
    if (req.status !== 'pending') throw new ForbiddenException(`Only pending requests can be ${verb}`);
    return req;
  }

  async cancel(id: string, employeeId: string, actorUserId?: string) {
    const req = await this.prisma.leaveRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Leave request not found');
    if (req.employeeId !== employeeId) throw new ForbiddenException('Cannot cancel others\' requests');
    if (req.status === 'approved') throw new ForbiddenException('Cannot cancel approved requests');
    const row = await this.prisma.leaveRequest.update({
      where: { id },
      data: { status: 'cancelled' },
    });
    // withdrawn: its task is cancelled too, written as the requester's
    if (this.link) {
      const by = actorUserId
        ?? (await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { userId: true } }).catch(() => null))?.userId;
      if (by) await this.closeTask(row, by);
    }
    return this.logged(actorUserId, 'update', row, { note: 'cancelled' });
  }

  /** The leave moved: its task follows, straight to the task table, so this never comes back here. */
  private async closeTask(l: LeaveRow, actorId: string) {
    if (!this.link) return;
    const name = (await this.prisma.user.findUnique({ where: { id: actorId }, select: { name: true } }).catch(() => null))?.name ?? '';
    await this.link.onLeaveChanged(l, { id: actorId, name })
      .catch((e) => this.logger.warn(`leave ${l.id}: task not closed - ${(e as Error).message}`));
  }

  // ── The leave's Management task (owner, 2026-11-30) ─────────────────────────

  /** A leave with the login of the person on leave - the self-decision check needs it. */
  private leaveForTask(id: string) {
    return this.prisma.leaveRequest.findUnique({
      where: { id },
      include: { employee: { select: { id: true, name: true, ...REQUESTER } }, approvedBy: { select: { id: true, name: true } } },
    });
  }

  /**
   * Somebody is moving a leave's task. Closing it is the leave's decision, so it is made here
   * through approve() / reject() - by the top tier, never by the person on leave (the one rule,
   * leave-approval.rules.ts). Anything short of closing is the task holder's own business and the
   * leave stays pending.
   */
  async beforeTaskStatus(task: LinkedTaskRow, next: string, actor: LinkedTaskActor, note?: string | null): Promise<LinkedTaskRow | null> {
    const action = decisionForTaskStatus(next);
    if (!action || !task.sourceId) return null;
    const l = await this.leaveForTask(task.sourceId);
    if (!l) return null; // the leave is gone; the task is just a task now
    if (l.status !== 'pending') {
      // Already decided or withdrawn. Closing the task the same way only brings it into line.
      if (taskStatusForLeave(l.status) === next) return (await this.link?.onLeaveChanged(l, actor)) ?? null;
      throw new BadRequestException(`This leave request was already ${l.status}, so its task cannot be ${next === 'done' ? 'completed' : 'cancelled'}`);
    }
    const why = leaveDecisionError(actor, requesterOf(l as WithRequester));
    if (why) throw new ForbiddenException(why);
    if (action === 'approve') await this.approve(l.id, actor);
    else await this.reject(l.id, actor, note?.trim() || undefined);
    return this.prisma.task.findUnique({ where: { id: task.id } });
  }

  /** What the task page shows about its leave: only what the leave list shows - no reason, no files. */
  async describe(task: LinkedTaskRow, viewer: LinkedTaskActor): Promise<TaskSourceView | null> {
    if (!task.sourceId) return null;
    const l = await this.leaveForTask(task.sourceId);
    if (!l) return null;
    let decider: string | null = l.approvedBy?.name ?? null;
    if (!decider && l.status === 'pending' && task.assignedToId) {
      decider = (await this.prisma.employee.findUnique({ where: { id: task.assignedToId }, select: { name: true } }).catch(() => null))?.name ?? null;
    }
    return {
      type: LEAVE_TASK_SOURCE, id: l.id, label: 'Leave request',
      title: `${l.employee?.name ?? 'Staff'} - ${leaveTypeLabel(l.leaveType)}, ${leaveSpan(l)}`,
      status: l.status,
      path: leaveRequestPath(l.id),
      canDecide: l.status === 'pending' && mayDecideLeave(viewer, requesterOf(l as WithRequester)),
      decider,
      decisionNote: l.status === 'rejected' ? l.rejectedReason ?? null : null,
      // NOT the leave's files: a medical certificate stays on the leave, behind its own rule
      filesEntity: null,
    };
  }

  /** Of these tasks, the ones whose leave is still pending and this person may decide. */
  async closableBy(tasks: LinkedTaskRow[], viewer: LinkedTaskActor): Promise<Set<string>> {
    if (!canApproveLeave(viewer)) return new Set();
    const ids = tasks.map((t) => t.sourceId).filter(Boolean) as string[];
    if (!ids.length) return new Set();
    const open = await this.prisma.leaveRequest.findMany({
      where: { id: { in: ids }, status: 'pending' },
      select: { id: true, employee: { select: REQUESTER } },
    });
    const mine = new Set(open.filter((l) => mayDecideLeave(viewer, requesterOf(l as WithRequester))).map((l) => l.id));
    return new Set(tasks.filter((t) => t.sourceId && mine.has(t.sourceId)).map((t) => t.id));
  }

  /**
   * The Leave History tab's data (owner, 2026-10-30).
   *
   * The page has called `GET /leave/history` since it was built and no such route existed, so the
   * tab has only ever shown a load error. Found by sweeping every API path the web calls against
   * every route the controllers declare — the same class as the Employee Details dialog.
   *
   * ## Approved only
   *
   * `HistoryRecord` on the page carries no status field, so a row cannot say what it is. Including
   * pending or rejected requests would therefore print a refused request as leave that was taken.
   * The pending ones are visible on the Requests tab, which does show status.
   *
   * ## The range is on the leave, not on the request
   *
   * A leave spanning the end of the range still counts: the filter asks for leaves that OVERLAP
   * [from, to] — `startDate < to+1day AND endDate >= from` — rather than ones that start inside it.
   * `to` is taken as the whole of its day, because `lte` on a bare date silently drops everything
   * recorded on the last day of the range.
   */
  async history(filters: { employeeId?: string; dateFrom?: string; dateTo?: string; leaveType?: string }) {
    const where: Record<string, unknown> = { status: 'approved' };
    if (filters.employeeId) where.employeeId = filters.employeeId;
    if (filters.leaveType) where.leaveType = filters.leaveType;
    // An OVERLAP, so the two bounds go on opposite columns — but both still have to be real days.
    // Built by hand here first, which left the holes `dayRangeFilter` exists to close: `?dateTo=x`
    // was a 500 out of Prisma, and `?dateTo=2026-02-30` quietly became 2 March.
    const asked = dayRangeFilter(filters.dateFrom, filters.dateTo, 'The leave date range');
    if (asked?.gte) where.endDate = { gte: asked.gte };
    if (asked?.lt) where.startDate = { lt: asked.lt };

    const rows = await this.prisma.leaveRequest.findMany({
      where,
      include: { employee: { select: { id: true, name: true, code: true } } },
      orderBy: { startDate: 'desc' },
      take: 1000,
    });

    // Summed from the SAME rows the page lists, so the tiles and the table can never disagree —
    // and `take` is above any realistic count for a filtered range rather than a cap the totals
    // are quietly computed from.
    const sum = (list: typeof rows) => list.reduce((n, r) => n + (r.days || 0), 0);
    return {
      rows: rows.map((r) => ({
        id: r.id,
        employee: r.employee,
        leaveType: r.leaveType,
        date: r.startDate,
        endDate: r.endDate,
        count: r.days,
        reason: r.reason,
      })),
      summary: {
        totalOffDays: sum(rows),
        sickDaysUsed: sum(rows.filter((r) => r.leaveType === 'sick')),
        // No `warningsCount`. There is no warnings table in this schema — the page's third tile
        // was reading a number that has never existed, and it is removed rather than filled with
        // a zero that would read as "no warnings" instead of "nobody records warnings".
      },
      truncated: rows.length >= 1000,
    };
  }

  async summary(month: string) {
    const [year, mon] = month.split('-').map(Number);
    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        status: 'approved',
        startDate: { gte: new Date(year, mon - 1, 1), lt: new Date(year, mon, 1) },
      },
      include: { employee: { select: { id: true, name: true, code: true } } },
    });
    return rows;
  }
}
