import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LinkedTaskService, TaskSourceHandler } from '../task-link/linked-task.service';
import {
  PR_TASK_SOURCE, PR_TASK_TAG, actorAt, handOver, prTaskDescription, prTaskNote, prTaskReason, prTaskStep, prTaskTitle,
} from './pr-task-link.rules';

const APP_URL = () => process.env.APP_URL ?? 'https://agency.chaithanin.com';

export interface PrTaskRow {
  id: string; prNumber: string; title: string; status: string; createdById: string; approverId?: string | null;
  description?: string | null; department?: string | null; budgetTotal?: unknown; priority?: string | null; dueDate?: Date | null;
  rejectReason?: string | null; cancelReason?: string | null;
}

/**
 * The task side of a purchase request (owner, 2026-11-30) - the ONE place the task is written on the
 * PR's behalf. What it becomes is decided in pr-task-link.rules.ts.
 *
 *   PR created             -> openForPr      (PrService.create, and "Create task" for an older PR)
 *   PR status changed      -> onPrChanged    (PrService.changeStatus - the PR page, the Approval
 *                                             Center AND the task itself, one path)
 *   PR approver changed    -> onPrChanged    (PrService.update)
 *
 * The other direction - a task closed on the Management or Tasks page - is not here: it goes through
 * PrService.changeStatus, which is PrService's handler on LinkedTaskService.
 *
 * Every write is silent. The PR already tells its people (pr_submitted to the approver, pr_approved /
 * pr_rejected to the requester and the responsible person), and the task must not say it twice.
 */
@Injectable()
export class PrTaskLinkService {
  private readonly logger = new Logger(PrTaskLinkService.name);

  constructor(private prisma: PrismaService, private linked: LinkedTaskService) {}

  /** PrService hands the task side its rule here (on start-up). */
  register(handler: TaskSourceHandler) {
    this.linked.register(PR_TASK_SOURCE, handler);
  }

  taskOf(prId: string) {
    return this.linked.taskOf(PR_TASK_SOURCE, prId);
  }

  /**
   * Open the task for a PR. Idempotent. Held by whoever acts at the PR's step: the requester for a
   * draft, the approver once submitted. A login with no staff record cannot hold a task, so the next
   * person in line holds it (a requester with no staff record: the approver). Nobody at all -> no
   * task, a warning, and the PR is untouched.
   */
  async openForPr(pr: PrTaskRow) {
    const step = prTaskStep(pr.status);
    if (step.kind !== 'open') return null;
    const now = actorAt(pr);
    const [lead] = await this.linked.employeesFor([now, pr.approverId].filter(Boolean) as string[]);
    if (!lead) {
      this.logger.warn(`purchase request ${pr.id}: no management task - nobody who acts on it has a staff record`);
      return null;
    }
    const requester = await this.nameOf(pr.createdById);
    return this.linked.create(PR_TASK_SOURCE, pr.id, [lead], {
      title: prTaskTitle(pr),
      description: prTaskDescription(pr, { requester }, APP_URL()),
      priority: taskPriority(pr.priority),
      dueDate: pr.dueDate ?? null,
      tag: PR_TASK_TAG,
      // "assigned by" the person who raised it - which also lets them open the task
      createdById: pr.createdById,
    });
  }

  /**
   * The PR moved (status or approver): its task follows. Closes it when the PR was approved,
   * rejected or cancelled; hands it to the approver when it was submitted; reopens it when a rejected
   * PR is resubmitted. A PR with no task (made before this) is left alone - nothing is backfilled.
   */
  async onPrChanged(pr: PrTaskRow, actor: { id: string; name?: string | null }) {
    const task = await this.prisma.task.findUnique({ where: { sourceType_sourceId: { sourceType: PR_TASK_SOURCE, sourceId: pr.id } } });
    if (!task) return null;
    const step = prTaskStep(pr.status);
    const who = actor.name ?? (await this.nameOf(actor.id));

    if (step.kind === 'close') {
      if (step.to === 'cancelled' && task.status === 'done') {
        // approved, then cancelled while being bought: the approval stands; the thread says what happened
        if (pr.status === 'cancelled') await this.note(task.id, actor.id, prTaskNote(pr, who, { afterDone: true }));
        return task;
      }
      return this.linked.closeForRecord(PR_TASK_SOURCE, pr.id, step.to, {
        actorId: actor.id, note: prTaskNote(pr, who), reason: prTaskReason(pr),
      });
    }

    // open: the person at this step holds it
    const login = actorAt(pr);
    const [lead] = login ? await this.linked.employeesFor([login]) : [];
    const closed = task.status === 'done' || task.status === 'cancelled';
    const moves = !!lead && lead !== task.assignedToId;
    if (!closed && !moves) return task; // e.g. submitted -> waiting_approval: same person, nothing to say
    if (login && !lead) this.logger.warn(`purchase request ${pr.id}: task stays with its holder - the person at this step has no staff record`);
    const data: Record<string, unknown> = {};
    if (moves) Object.assign(data, handOver(task, lead));
    if (closed) Object.assign(data, { status: 'pending', doneAt: null, reason: null });
    const updated = await this.prisma.task.update({ where: { id: task.id }, data: data as never });
    const leadName = step.actor === 'approver' && pr.approverId ? await this.nameOf(pr.approverId) : null;
    await this.note(task.id, actor.id, step.actor === 'approver'
      ? prTaskNote(pr, who, { lead: leadName, reopened: closed })
      : `PR ${pr.prNumber} is back with ${await this.nameOf(pr.createdById) || 'its requester'}.`);
    return updated;
  }

  /** One line in the task's thread, written directly: the comment path notifies, and this must not. */
  private note(taskId: string, authorId: string, body: string) {
    return this.prisma.taskComment.create({ data: { taskId, authorId, body } }).catch(() => null);
  }

  private async nameOf(userId: string | null | undefined): Promise<string> {
    if (!userId) return '';
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } }).catch(() => null);
    return u?.name ?? '';
  }
}

/** A PR's priority as a task's - the same four words; anything else is medium. */
function taskPriority(p?: string | null): string {
  return p === 'low' || p === 'high' || p === 'urgent' ? p : 'medium';
}
