import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LinkedTaskService } from '../task-link/linked-task.service';
import { canApproveLeave } from './leave-approval.rules';
import {
  LEAVE_TASK_SOURCE, LEAVE_TASK_TAG, LeaveDeciderCandidate, pickLeaveDecider, taskDescriptionFor, taskNoteForLeave,
  taskReasonForLeave, taskStatusForLeave, taskTitleFor,
} from './leave-task-link.rules';

const APP_URL = () => process.env.APP_URL ?? 'https://agency.chaithanin.com';

export interface LeaveRow {
  id: string;
  employeeId: string;
  leaveType: string;
  startDate: Date;
  endDate: Date;
  days: number;
  status: string;
  rejectedReason?: string | null;
}

const PERSON = { id: true, isActive: true, user: { select: { id: true, role: true, isActive: true } } } as const;

/**
 * The task side of a leave request (owner, 2026-11-30) - the ONE place the task is written on the
 * leave's behalf. What it becomes is decided in leave-task-link.rules.ts.
 *
 *   leave created              -> openLeaveTask   (LeaveService.create)
 *   leave approved / rejected  -> onLeaveChanged  (LeaveService.approve / reject - the Leave page,
 *                                                  the Approval Center AND the task, one path each)
 *   leave withdrawn            -> onLeaveChanged  (LeaveService.cancel)
 *
 * Both writes are silent. The Leave module tells nobody about a new or decided leave today, and
 * the task does not start: opening it is no "task assigned" message, closing it is one line in the
 * task's own thread.
 */
@Injectable()
export class LeaveTaskLinkService {
  private readonly logger = new Logger(LeaveTaskLinkService.name);

  constructor(private prisma: PrismaService, private linked: LinkedTaskService) {}

  taskOf(leaveId: string) {
    return this.linked.taskOf(LEAVE_TASK_SOURCE, leaveId);
  }

  tasksOf(leaveIds: string[]) {
    return this.linked.tasksOf(LEAVE_TASK_SOURCE, leaveIds);
  }

  /**
   * Who holds the task: the requester's supervisor, else their team's leader - the first of the
   * two who can decide a leave. Null when neither can (see the rules file).
   */
  async deciderFor(employeeId: string): Promise<{ requester: { id: string; name: string; userId: string | null }; lead: LeaveDeciderCandidate | null } | null> {
    const emp = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, name: true, userId: true, reportsToId: true, teamId: true },
    });
    if (!emp) return null;
    const person = async (id: string | null | undefined): Promise<LeaveDeciderCandidate | null> => {
      if (!id) return null;
      const e = await this.prisma.employee.findUnique({ where: { id }, select: PERSON }).catch(() => null);
      return e ? { employeeId: e.id, isActive: e.isActive, user: e.user ?? null } : null;
    };
    const supervisor = await person(emp.reportsToId);
    const team = emp.teamId
      ? await this.prisma.team.findUnique({ where: { id: emp.teamId }, select: { leaderId: true } }).catch(() => null)
      : null;
    const leader = await person(team?.leaderId);
    return {
      requester: { id: emp.id, name: emp.name, userId: emp.userId ?? null },
      lead: pickLeaveDecider({ employeeId: emp.id, userId: emp.userId }, [supervisor, leader], canApproveLeave),
    };
  }

  /**
   * Open the task for a leave. Idempotent. Nothing is opened when nobody in the requester's line
   * can decide it - handing it to someone who cannot would put a decision on a list it can never
   * leave. The leave itself is untouched either way.
   */
  async openLeaveTask(l: LeaveRow) {
    const who = await this.deciderFor(l.employeeId);
    if (!who?.lead) {
      this.logger.warn(`leave ${l.id}: no management task - neither the supervisor nor the team leader of the requester can approve leave`);
      return null;
    }
    return this.linked.create(LEAVE_TASK_SOURCE, l.id, [who.lead.employeeId], {
      title: taskTitleFor(l, who.requester.name),
      description: taskDescriptionFor(l, who.requester.name, APP_URL()),
      priority: 'medium',
      tag: LEAVE_TASK_TAG,
      // "assigned by" the person on leave, which lets them open the task (view only)
      createdById: who.requester.userId,
    });
  }

  /** The leave was decided or withdrawn: close its task, silently. A no-op without a task, or while pending. */
  async onLeaveChanged(l: LeaveRow, actor: { id: string; name?: string | null }) {
    const next = taskStatusForLeave(l.status);
    if (!next) return null;
    return this.linked.closeForRecord(LEAVE_TASK_SOURCE, l.id, next, {
      actorId: actor.id,
      note: taskNoteForLeave(l.status, actor.name ?? '', l.rejectedReason),
      reason: taskReasonForLeave(l.status, l.rejectedReason),
    });
  }
}
