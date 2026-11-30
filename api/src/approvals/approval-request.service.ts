import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MessagingService } from '../notification/messaging.service';
import { NotificationService } from '../notification/notification.service';
import { AuditService } from '../audit/audit.service';
import { LinkedTaskActor, LinkedTaskRow, LinkedTaskService, TaskSourceView } from '../task-link/linked-task.service';
import { canAttachToRequest, canDecideRequest, canSeeRequest, cleanTagged } from './approval-request.rules';
import { APPROVAL_TASK_SOURCE, approvalRequestPath, decisionForTaskStatus, taskStatusForDecision } from './approval-task-link.rules';
import { ApprovalTaskLinkService } from './approval-task-link.service';

const APP_URL = () => process.env.APP_URL ?? 'https://agency.chaithanin.com';

interface Actor { id: string; name?: string | null }

/**
 * The general approval request ("New Approval Request" in the Approval Center) - its own service.
 *
 * Until 2026-11-30 this lived inside ApprovalsController. It moved here because a request can now
 * be decided from a second door, the Management task it opens, and "decided" has to mean the same
 * thing from both: the same rule (only the approver), the same messages to the requester and the
 * people tagged, the same audit line, the same task closed. Both doors call decide().
 */
@Injectable()
export class ApprovalRequestService implements OnModuleInit {
  private readonly logger = new Logger(ApprovalRequestService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly messaging: MessagingService,
    private readonly notif: NotificationService,
    private readonly audit: AuditService,
    private readonly link: ApprovalTaskLinkService,
    private readonly linked: LinkedTaskService,
  ) {}

  /** The task side asks this service before it closes a request's task. */
  onModuleInit() {
    this.linked.register(APPROVAL_TASK_SOURCE, {
      beforeTaskStatus: (task, next, actor, opts) => this.beforeTaskStatus(task, next, actor, opts.note),
      describe: (task, viewer) => this.describe(task, viewer),
      closableBy: (tasks, viewer) => this.closableBy(tasks, viewer),
    });
  }

  /** Of these tasks, the ones whose request is still pending and addressed to this person. */
  async closableBy(tasks: LinkedTaskRow[], viewer: LinkedTaskActor): Promise<Set<string>> {
    const ids = tasks.map((t) => t.sourceId).filter(Boolean) as string[];
    if (!ids.length) return new Set();
    const mine = await this.db.approvalRequest.findMany({
      where: { id: { in: ids }, approverId: viewer.id, status: 'pending' }, select: { id: true },
    });
    const open = new Set(mine.map((r) => r.id));
    return new Set(tasks.filter((t) => t.sourceId && open.has(t.sourceId)).map((t) => t.id));
  }

  /** A new request: saved, the approver and the tagged told, and its Management task opened. */
  async create(user: Actor, body: { title: string; detail?: string; category?: string; approverId: string; ccUserIds?: unknown; attachments?: unknown[] }) {
    if (!body?.title?.trim() || !body.approverId) throw new BadRequestException('A title and an approver are required');
    // Tagged people (2026-11-18): told about the request now and told its outcome later. Only
    // people who can sign in - a tag on an account that cannot would notify nobody, silently.
    const asked = cleanTagged(body.ccUserIds, { requesterId: user.id, approverId: body.approverId });
    const live = asked.length
      ? await this.db.user.findMany({ where: { id: { in: asked }, isActive: true }, select: { id: true } })
      : [];
    const liveIds = new Set(live.map((u) => u.id));
    const ccUserIds = asked.filter((id) => liveIds.has(id));
    const created = await this.db.approvalRequest.create({
      data: {
        title: body.title.trim(), detail: body.detail ?? null, category: body.category ?? null,
        requesterId: user.id, approverId: body.approverId, ccUserIds,
        attachments: (body.attachments ?? []) as never,
      },
    });
    // into the History drawer on Approvals (owner, 2026-11-30), like the decision below
    void Promise.resolve(this.audit.log(user.id, 'create', 'approval_request', created.id, { after: { title: created.title } })).catch(() => {});
    // แจ้งผู้อนุมัติ + ลิงก์เข้า queue ของเขา
    const emp = await this.db.employee.findFirst({ where: { userId: body.approverId }, select: { id: true } }).catch(() => null);
    if (emp) {
      await this.messaging.notifyEmployeeFor('approval_requested', emp.id,
        `📋 New approval request\n${body.title}\nPlease review and approve\n👉 ${APP_URL()}/approvals`).catch(() => {});
    }
    await this.notif.createInAppFor('approval_requested', body.approverId, '📋 New Approval Request', body.title, 'approval', '/approvals').catch(() => {});
    const requester = (await this.userNames([user.id])).get(user.id) || 'Someone';
    for (const who of ccUserIds) {
      await this.tell('approval_tagged', who, `🏷️ ${requester} tagged you on a request`, created.title);
    }
    // The Management task (owner, 2026-11-30). Silent, and never the reason a request fails to save.
    await this.link.openTaskFor(created).catch((e) => this.logger.warn(`approval request ${created.id}: task not created - ${(e as Error).message}`));
    return created;
  }

  /**
   * Approve or reject. The one path for both doors - the Approval Center and the Management task.
   * Only the approver decides, and only a request still pending: deciding twice would tell the
   * requester two different outcomes.
   */
  async decide(actor: Actor, id: string, action: 'approve' | 'reject', note?: string | null, via: 'approval_center' | 'management_task' = 'approval_center') {
    if (action !== 'approve' && action !== 'reject') throw new BadRequestException('action must be approve or reject');
    const r = await this.db.approvalRequest.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Request not found');
    if (!canDecideRequest(actor.id, r)) throw new ForbiddenException('Not your request to approve');
    if (r.status !== 'pending') throw new BadRequestException(`This request was already ${r.status}`);
    const decided = await this.db.approvalRequest.update({
      where: { id },
      data: { status: action === 'approve' ? 'approved' : 'rejected', decisionNote: note?.trim() || null, decidedAt: new Date() },
    });
    // The requester and everybody tagged hear the outcome - being told is what tagging is for.
    const outcome = action === 'approve' ? 'Approved' : 'Rejected';
    for (const who of [r.requesterId, ...(r.ccUserIds ?? [])]) {
      await this.tell('approval_request_decided', who, `${outcome}: ${r.title}`,
        note?.trim() ? `Note: ${note.trim()}` : `The request was ${outcome.toLowerCase()}.`);
    }
    void Promise.resolve(this.audit.log(actor.id, 'update', 'approval_request', id, { status: decided.status, via })).catch(() => {});
    // Its task closes with it - straight to the task table, so this never comes back here.
    await this.link.onRequestDecided(decided, { id: actor.id, name: actor.name ?? (await this.userNames([actor.id])).get(actor.id) })
      .catch((e) => this.logger.warn(`approval request ${id}: task not closed - ${(e as Error).message}`));
    return decided;
  }

  /**
   * Somebody is moving the request's task. Closing it is the request's decision, so it is made here
   * through decide() - by the approver only. Anything short of closing is the approver's own
   * business on the task (start, waiting) and the request stays pending.
   */
  async beforeTaskStatus(task: LinkedTaskRow, next: string, actor: LinkedTaskActor, note?: string | null): Promise<LinkedTaskRow | null> {
    const action = decisionForTaskStatus(next);
    if (!action || !task.sourceId) return null;
    const r = await this.db.approvalRequest.findUnique({ where: { id: task.sourceId } });
    if (!r) return null; // the request is gone; the task is just a task now
    if (r.status !== 'pending') {
      // Already decided. Closing the task the same way only brings it into line; the other way is refused.
      if (taskStatusForDecision(r.status) === next) {
        return (await this.link.onRequestDecided(r, actor)) ?? null;
      }
      throw new BadRequestException(`This approval request was already ${r.status}, so its task cannot be ${next === 'done' ? 'completed' : 'cancelled'}`);
    }
    if (!canDecideRequest(actor.id, r)) {
      throw new ForbiddenException('Only the approver of this request can approve or reject it');
    }
    await this.decide(actor, r.id, action, note, 'management_task');
    return this.db.task.findUnique({ where: { id: task.id } });
  }

  /** What the task page shows about its request. */
  async describe(task: LinkedTaskRow, viewer: LinkedTaskActor): Promise<TaskSourceView | null> {
    if (!task.sourceId) return null;
    const r = await this.db.approvalRequest.findUnique({ where: { id: task.sourceId } });
    if (!r) return null;
    const approver = (await this.userNames([r.approverId])).get(r.approverId) ?? null;
    return {
      type: APPROVAL_TASK_SOURCE, id: r.id, label: 'Approval request', title: r.title, status: r.status,
      path: approvalRequestPath(r.id),
      canDecide: r.status === 'pending' && canDecideRequest(viewer.id, r),
      decider: approver,
      decisionNote: r.decisionNote ?? null,
      // the request's files, read where they live - only for the people on the request
      filesEntity: canSeeRequest(viewer.id, r) ? 'approval_request' : null,
    };
  }

  /** One request, for the people on it - what the link from the task opens. */
  async detail(user: Actor, id: string) {
    const r = await this.db.approvalRequest.findUnique({ where: { id } });
    // somebody not on it is told it does not exist - a request is between its people
    if (!r || !canSeeRequest(user.id, r)) throw new NotFoundException('Request not found');
    const names = await this.userNames([r.requesterId, r.approverId, ...(r.ccUserIds ?? [])]);
    return {
      ...r,
      mine: r.requesterId === user.id ? 'requester' : r.approverId === user.id ? 'approver' : 'tagged',
      requesterName: names.get(r.requesterId) ?? '',
      approverName: names.get(r.approverId) ?? '',
      tagged: (r.ccUserIds ?? []).map((tid) => ({ id: tid, name: names.get(tid) ?? '' })),
      canDecide: r.status === 'pending' && canDecideRequest(user.id, r),
      canAttach: canAttachToRequest(user.id, r),
      linkedTask: await this.link.taskOf(r.id),
    };
  }

  /**
   * Open the task for a request made before tasks were (nothing is backfilled). The requester or the
   * approver - the two people who act on a request - and only while it is still pending.
   */
  async createTaskFor(user: Actor, id: string) {
    const r = await this.db.approvalRequest.findUnique({ where: { id } });
    if (!r || !canSeeRequest(user.id, r)) throw new NotFoundException('Request not found');
    if (!canAttachToRequest(user.id, r)) throw new ForbiddenException('Only the requester or the approver can open its task');
    if (r.status !== 'pending') throw new BadRequestException(`This request was already ${r.status}`);
    const task = await this.link.openTaskFor(r);
    if (!task) throw new BadRequestException('The approver has no staff record, so nobody can hold a task for this request');
    return { id: task.id, title: task.title, status: task.status };
  }

  /** The tasks of several requests, by request id - for the Center's lists. */
  tasksOf(ids: string[]) {
    return this.link.tasksOf(ids);
  }

  /** Display names for a set of logins. */
  async userNames(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map();
    const users = await this.db.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } }).catch(() => []);
    return new Map(users.map((u) => [u.id, u.name]));
  }

  /**
   * One person told about a request: in the app, and on LINE when they have a staff record to
   * reach them by. Never fatal - the request is saved whatever a channel does.
   */
  private async tell(key: string, userId: string, title: string, body: string) {
    const link = '/approvals?view=mine';
    const emp = await this.db.employee.findFirst({ where: { userId }, select: { id: true } }).catch(() => null);
    if (emp) await this.messaging.notifyEmployeeFor(key, emp.id, `${title}\n${body}\n👉 ${APP_URL()}${link}`).catch(() => {});
    await this.notif.createInAppFor(key, userId, title, body, 'approval', link).catch(() => {});
  }
}
