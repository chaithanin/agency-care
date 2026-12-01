import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LinkedTaskService } from '../task-link/linked-task.service';
import { TOP_TIER_ROLES } from '../common/approver-rank';
import { mayDecideLeave, RANK_FIELDS } from './leave-approval.rules';
import {
  fallbackLeaveDeciders, LEAVE_TASK_SOURCE, LEAVE_TASK_TAG, LeaveDeciderCandidate, pickLeaveDecider, taskDescriptionFor, taskNoteForLeave,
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

const PERSON = { id: true, name: true, isActive: true, reportsToId: true, user: { select: { ...RANK_FIELDS, isActive: true } } } as const;

/** How far up a supervisor line to look for somebody who may decide. */
const LINE_DEPTH = 5;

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
   * Who holds the task - only people who CAN decide this leave under the one rule (owner,
   * 2026-12-01): the requester's supervisor, else their team's leader, else whoever is above them
   * in the line, else the managers (see the rules file). `people` is empty only when nobody at all
   * can decide it.
   */
  async deciderFor(employeeId: string): Promise<{
    requester: { id: string; name: string; userId: string | null };
    lead: LeaveDeciderCandidate | null;
    people: LeaveDeciderCandidate[];
  } | null> {
    const emp = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, name: true, userId: true, reportsToId: true, teamId: true, user: { select: RANK_FIELDS } },
    });
    if (!emp) return null;
    const requester = { employeeId: emp.id, userId: emp.userId };
    // the leave's own rule, for THIS requester: graded by every role their login holds
    const login = emp.user ?? (emp.userId ? { id: emp.userId } : null);
    const mayDecide = (u: NonNullable<LeaveDeciderCandidate['user']>) => mayDecideLeave(u, login);

    const seen = new Map<string, (LeaveDeciderCandidate & { reportsToId?: string | null }) | null>();
    const person = async (id: string | null | undefined) => {
      if (!id) return null;
      if (seen.has(id)) return seen.get(id) ?? null;
      const e = await this.prisma.employee.findUnique({ where: { id }, select: PERSON }).catch(() => null);
      const c = e ? { employeeId: e.id, name: e.name, isActive: e.isActive, user: e.user ?? null, reportsToId: e.reportsToId } : null;
      seen.set(id, c);
      return c;
    };
    /** The people above `from`, nearest first; a loop in the data ends the walk. */
    const above = async (from: { employeeId: string; reportsToId?: string | null } | null) => {
      const out: LeaveDeciderCandidate[] = [];
      const been = new Set<string>([emp.id, ...(from ? [from.employeeId] : [])]);
      let next = from?.reportsToId;
      for (let i = 0; next && i < LINE_DEPTH && !been.has(next); i++) {
        been.add(next);
        const c = await person(next);
        if (!c) break;
        out.push(c);
        next = c.reportsToId;
      }
      return out;
    };

    const supervisor = await person(emp.reportsToId);
    const team = emp.teamId
      ? await this.prisma.team.findUnique({ where: { id: emp.teamId }, select: { leaderId: true } }).catch(() => null)
      : null;
    const leader = await person(team?.leaderId);
    const line = [supervisor, leader, ...(await above(supervisor)), ...(await above(leader))];
    const lead = pickLeaveDecider(requester, line, mayDecide);
    let people = lead ? [lead] : [];
    if (!lead) {
      // nobody in the line: the top tier, read once - the rule then picks who of them may decide
      const pool = await this.prisma.employee.findMany({
        where: {
          isActive: true,
          user: { isActive: true, OR: [{ role: { in: [...TOP_TIER_ROLES] } }, { additionalRoles: { hasSome: [...TOP_TIER_ROLES] } }] },
        },
        select: PERSON,
        take: 200,
      }).catch(() => []);
      people = fallbackLeaveDeciders(requester, pool.map((e) => ({ employeeId: e.id, name: e.name, isActive: e.isActive, user: e.user ?? null })), mayDecide);
    }
    return { requester: { id: emp.id, name: emp.name, userId: emp.userId ?? null }, lead: people[0] ?? null, people };
  }

  /**
   * Open the task for a leave. Idempotent. Held only by people who can decide it - handing it to
   * someone who cannot would put a decision on a list it can never leave. Nothing is opened when
   * nobody at all can decide it. The leave itself is untouched either way.
   */
  async openLeaveTask(l: LeaveRow) {
    const who = await this.deciderFor(l.employeeId);
    if (!who?.people.length) {
      this.logger.warn(`leave ${l.id}: no management task - nobody active may approve this leave`);
      return null;
    }
    return this.linked.create(LEAVE_TASK_SOURCE, l.id, who.people.map((p) => p.employeeId), {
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
