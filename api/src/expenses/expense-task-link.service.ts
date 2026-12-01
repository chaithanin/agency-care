import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LinkedTaskService } from '../task-link/linked-task.service';
import {
  EXPENSE_TASK_SOURCE, EXPENSE_TASK_TAG, deciderLogins, taskDescriptionFor, taskNoteForDecision,
  taskStatusForDecision, taskTitleFor,
} from './expense-task-link.rules';
import { PoolPerson, loadParties, loadTopTier } from './expense-parties';
import { eligibleApprover } from './expenses.rules';

const APP_URL = () => process.env.APP_URL ?? 'https://agency.chaithanin.com';

/** The fields of a claim this file reads. */
export interface ClaimRow {
  id: string; employeeId: string; status: string; amount: unknown; currency?: string | null;
  category?: string | null; purpose?: string | null; description?: string | null;
  approverId?: string | null; note?: string | null;
}

/**
 * The task side of an expense claim (owner, 2026-11-30) - the ONE place the task is written on the
 * claim's behalf. What it becomes is decided in expense-task-link.rules.ts.
 *
 *   claim submitted       -> openExpenseTask     (ExpensesService.create, not a draft; .submit)
 *   approver changed      -> onClaimChanged      (ExpensesService.update while pending)
 *   claim decided         -> onClaimDecided      (ExpensesService.decide - from the Expenses page,
 *                                                 the Approval Center AND the task: one path)
 *   claim deleted         -> onClaimRemoved      (ExpensesService.remove)
 *
 * The other direction - a task closed on the Management or Tasks page - is not here: it goes through
 * ExpensesService.decide(), which is ExpensesService's handler on LinkedTaskService.
 *
 * Every write here is silent. Opening the task tells nobody: the approvers were just told by
 * `expense_submitted`. Closing it tells nobody: the decision's own message went to the claimant.
 */
@Injectable()
export class ExpenseTaskLinkService {
  private readonly logger = new Logger(ExpenseTaskLinkService.name);

  constructor(private prisma: PrismaService, private linked: LinkedTaskService) {}

  taskOf(expenseId: string) {
    return this.linked.taskOf(EXPENSE_TASK_SOURCE, expenseId);
  }

  tasksOf(expenseIds: string[]) {
    return this.linked.tasksOf(EXPENSE_TASK_SOURCE, expenseIds);
  }

  /** The staff records that hold the claim's task, lead first, and the names the task text needs. */
  private async peopleFor(e: ClaimRow, senderId: string | null) {
    const claimant = await this.prisma.employee.findUnique({
      where: { id: e.employeeId },
      select: {
        name: true, userId: true,
        reportsTo: { select: { userId: true, user: { select: { role: true, additionalRoles: true } } } },
      },
    }).catch(() => null);
    // Who over whom (owner, 2026-12-01): the claimant's login and the named approver's, and the same
    // pool notifySubmitted tells - one loader, one rule (expense-parties.ts).
    const parties = await loadParties(this.prisma as never, e);
    const pool = await loadTopTier(this.prisma as never).catch(() => [] as PoolPerson[]);
    const boss = claimant?.reportsTo?.userId
      ? { id: claimant.reportsTo.userId, role: claimant.reportsTo.user?.role ?? null, additionalRoles: claimant.reportsTo.user?.additionalRoles ?? [] }
      : null;
    const logins = deciderLogins(e, { pool, parties, boss, senderId });
    const people = (await this.linked.employeesFor(logins)).slice(0, 20);
    // the task names the approver only while they may decide it; otherwise it is "any manager"
    const namedStands = !!e.approverId && eligibleApprover(parties.named, parties.requester);
    const approver = namedStands
      ? (await this.prisma.user.findUnique({ where: { id: e.approverId! }, select: { name: true } }).catch(() => null))?.name ?? null
      : null;
    return { people, claimant: claimant?.name ?? '', approver };
  }

  /**
   * Open the task for a submitted claim. Idempotent. `senderId` is the login that sent it for
   * approval: "assigned by" them, and left off the people, as the notification leaves them out.
   *
   * Nobody who may decide it has a staff record -> no task (null), and a warning: handing it to
   * anybody else would put a decision on the list of someone who cannot make it. The claim itself is
   * untouched and still decided on the Expenses page and in the Approval Center.
   */
  async openExpenseTask(e: ClaimRow, senderId: string | null) {
    if (e.status !== 'pending') return null;
    const existing = await this.linked.taskOf(EXPENSE_TASK_SOURCE, e.id);
    if (existing) return existing;
    const { people, claimant, approver } = await this.peopleFor(e, senderId);
    if (!people.length) {
      this.logger.warn(`expense ${e.id}: no management task - nobody who may decide it has a staff record`);
      return null;
    }
    return this.linked.create(EXPENSE_TASK_SOURCE, e.id, people, {
      title: taskTitleFor(e, claimant),
      description: taskDescriptionFor(e, { claimant, approver }, APP_URL()),
      priority: 'medium',
      tag: EXPENSE_TASK_TAG,
      createdById: senderId,
    });
  }

  /**
   * A pending claim was changed. Its task keeps up: a new approver takes the lead (the same task, so
   * its thread and history stay), and a new amount retitles it. Silent, like everything here; one
   * line in the task's thread says who holds it now. A claim with no task gets none (no backfill).
   */
  async onClaimChanged(before: ClaimRow, after: ClaimRow, actor: { id: string; name?: string | null }) {
    if (after.status !== 'pending') return null;
    const task = await this.prisma.task.findUnique({ where: { sourceType_sourceId: { sourceType: EXPENSE_TASK_SOURCE, sourceId: after.id } } });
    if (!task || task.status === 'done' || task.status === 'cancelled') return null;
    const { people, claimant, approver } = await this.peopleFor(after, task.createdById ?? null);
    const data: Record<string, unknown> = {
      title: taskTitleFor(after, claimant),
      description: taskDescriptionFor(after, { claimant, approver }, APP_URL()),
    };
    const approverMoved = (before.approverId ?? null) !== (after.approverId ?? null);
    if (approverMoved) {
      if (!people.length) {
        this.logger.warn(`expense ${after.id}: approver changed to someone with no staff record - the task keeps its people`);
      } else {
        data.assignedToId = people[0];
        data.assigneeIds = people;
      }
    }
    const updated = await this.prisma.task.update({ where: { id: task.id }, data: data as never });
    if (approverMoved && people.length) {
      await this.prisma.taskComment.create({
        data: { taskId: task.id, authorId: actor.id, body: `${actor.name || 'Someone'} changed the approver to ${approver ?? 'any manager'}.` },
      }).catch(() => null);
    }
    return updated;
  }

  /** The claim was decided: close its task, silently. A no-op when it has none or it is closed already. */
  async onClaimDecided(e: ClaimRow, actor: { id: string; name?: string | null }) {
    const next = taskStatusForDecision(e.status);
    if (!next) return null;
    return this.linked.closeForRecord(EXPENSE_TASK_SOURCE, e.id, next, {
      actorId: actor.id,
      note: taskNoteForDecision(e.status, actor.name ?? '', e.note),
      reason: next === 'cancelled' ? `Expense claim rejected${e.note?.trim() ? `: ${e.note.trim()}` : ''}` : null,
    });
  }

  /** The claim was deleted (its owner withdrew it): its task is cancelled, saying so. */
  async onClaimRemoved(e: { id: string }, actor: { id: string; name?: string | null }) {
    const who = actor.name || 'Its owner';
    return this.linked.closeForRecord(EXPENSE_TASK_SOURCE, e.id, 'cancelled', {
      actorId: actor.id,
      note: `${who} deleted the expense claim. This task is cancelled.`,
      reason: `Expense claim deleted by ${who}`,
    });
  }
}
