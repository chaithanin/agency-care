import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LinkedTaskService } from '../task-link/linked-task.service';
import {
  APPROVAL_TASK_SOURCE, APPROVAL_TASK_TAG, taskDescriptionFor, taskNoteForDecision, taskStatusForDecision, taskTitleFor,
} from './approval-task-link.rules';

const APP_URL = () => process.env.APP_URL ?? 'https://agency.chaithanin.com';

interface RequestRow {
  id: string; title: string; detail?: string | null; category?: string | null; status: string;
  requesterId: string; approverId: string; ccUserIds?: string[] | null; decisionNote?: string | null;
}

/**
 * The task side of a general approval request (owner, 2026-11-30) - the ONE place the task is
 * written on the request's behalf. What it becomes is decided in approval-task-link.rules.ts.
 *
 *   request created  -> openTaskFor  (approvals: ApprovalRequestService.create)
 *   request decided  -> onRequestDecided  (approvals: ApprovalRequestService.decide - from the
 *                                          Approval Center AND from the task, one path)
 *
 * The other direction - a task closed on the Management page - is not here: it goes through the
 * request's own decide(), which is ApprovalRequestService's handler on LinkedTaskService.
 *
 * Both writes are silent. Opening the task tells nobody: the approver was just told about the
 * request, and the tagged people were just told they were tagged. Closing it tells nobody: the
 * decision's own message went to the requester and everybody tagged, and the approver made it.
 */
@Injectable()
export class ApprovalTaskLinkService {
  private readonly logger = new Logger(ApprovalTaskLinkService.name);

  constructor(private prisma: PrismaService, private linked: LinkedTaskService) {}

  taskOf(requestId: string) {
    return this.linked.taskOf(APPROVAL_TASK_SOURCE, requestId);
  }

  tasksOf(requestIds: string[]) {
    return this.linked.tasksOf(APPROVAL_TASK_SOURCE, requestIds);
  }

  /**
   * Open the task for a request. Idempotent. The approver holds it; the people tagged are on it too.
   *
   * The approver is a LOGIN and a task is held by a STAFF record. An approver with no staff record
   * gets no task (null): handing it to anybody else would put a decision on the list of someone who
   * cannot make it. The request itself is untouched and still decided in the Approval Center.
   * Tagged people with no staff record are simply not on the task; they were still told.
   */
  async openTaskFor(r: RequestRow) {
    const [lead] = await this.linked.employeesFor([r.approverId]);
    if (!lead) {
      this.logger.warn(`approval request ${r.id}: no management task - the approver has no staff record`);
      return null;
    }
    const tagged = (await this.linked.employeesFor(r.ccUserIds ?? [])).filter((e) => e !== lead);
    const users = await this.prisma.user.findMany({
      where: { id: { in: [r.requesterId, ...(r.ccUserIds ?? [])] } }, select: { id: true, name: true },
    }).catch(() => [] as { id: string; name: string }[]);
    const name = (id: string) => users.find((u) => u.id === id)?.name ?? '';
    return this.linked.create(APPROVAL_TASK_SOURCE, r.id, [lead, ...tagged], {
      title: taskTitleFor(r),
      description: taskDescriptionFor(r, { requester: name(r.requesterId), tagged: (r.ccUserIds ?? []).map(name).filter(Boolean) }, APP_URL()),
      priority: 'medium',
      tag: APPROVAL_TASK_TAG,
      // "assigned by" the person who asked - which also lets them open the task (view only)
      createdById: r.requesterId,
    });
  }

  /** The request was decided: close its task, silently. A no-op when it has none or it is closed already. */
  async onRequestDecided(r: RequestRow, actor: { id: string; name?: string | null }) {
    const next = taskStatusForDecision(r.status);
    if (!next) return null;
    return this.linked.closeForRecord(APPROVAL_TASK_SOURCE, r.id, next, {
      actorId: actor.id,
      note: taskNoteForDecision(r.status, actor.name ?? '', r.decisionNote),
      reason: next === 'cancelled' ? `Approval request rejected${r.decisionNote?.trim() ? `: ${r.decisionNote.trim()}` : ''}` : null,
    });
  }
}
