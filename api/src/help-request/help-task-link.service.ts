import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationService } from '../notification/notification.service';
import { MessagingService } from '../notification/messaging.service';
import { bangkokToday } from '../common/day-range';
import {
  HELP_TASK_TAG, TASK_STATUS_FOR_REQUEST, helpRequestPath, requestStatusForTask, taskDescriptionFor,
  taskNoteForRequest, taskPriorityFor, taskStatusForRequest, taskTitleFor,
} from './help-task-link.rules';

const APP_URL = process.env.APP_URL ?? 'https://agency.chaithanin.com';

/** A task holds at most this many people (the same cap ManagementService.assign enforces). */
const MAX_PEOPLE = 20;

interface Actor { id: string; name?: string | null }

interface RequestRow {
  id: string; requestNo: string; subject: string; description?: string | null; priority: string;
  status: string; requesterId: string; recipientType: string; recipientUserId?: string | null;
  recipientTeamId?: string | null; acceptedById?: string | null; rejectReason?: string | null;
  slaDueAt?: Date | null;
}

/**
 * The ONE place a help request and its management task are written to on each other's behalf
 * (owner, 2026-11-30). What each side becomes is decided in help-task-link.rules.ts.
 *
 * Every writer of either status calls in here once after its own write:
 *   help request  create · accept · reject · updateStatus           (help-request.service.ts)
 *   task          start · setWaiting · submit · approve · reject     (management.service.ts)
 *                 PATCH /tasks/:id with a status                     (task.service.ts)
 * The overdue roll-over (task.service.ts rollOverdueTasks) only moves `overdue` back to `pending`
 * and a request has no status for that, so it is deliberately not one of them.
 *
 * It writes the other side directly, never through the other side's service, so a sync cannot
 * trigger another sync.
 *
 * Notifications: the help request already tells its recipients when it is created, and the task is
 * given to those same people, so opening the task tells nobody. Moving the task because the request
 * moved tells nobody either - the request's own message already went out. The only message sent
 * here is to the REQUESTER when work on the task moved their request, because nothing else would tell
 * them, and not when they are on the task or did it themselves.
 */
@Injectable()
export class HelpTaskLinkService {
  private readonly logger = new Logger(HelpTaskLinkService.name);

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private realtime: RealtimeGateway,
    private notif: NotificationService,
    private messaging: MessagingService,
  ) {}

  /** The task opened for a request, or null. */
  async taskOf(requestId: string) {
    return this.prisma.task.findUnique({
      where: { helpRequestId: requestId },
      select: { id: true, title: true, status: true },
    }).catch(() => null);
  }

  /** The request a task was opened for, or null. */
  async requestOf(task: { helpRequestId?: string | null }) {
    if (!task.helpRequestId) return null;
    const r = await this.prisma.helpRequest.findUnique({
      where: { id: task.helpRequestId },
      select: { id: true, requestNo: true, status: true },
    }).catch(() => null);
    return r ? { ...r, path: helpRequestPath(r.id) } : null;
  }

  /**
   * The employees who handle a request, lead first.
   *
   * Whoever accepted it, once someone has. Before that, the people it was SENT to - the same people
   * the request notified - because a task must have a lead (`assignedToId` is required) and "the
   * people who were asked" is the least surprising answer. The lead is the named person for a
   * request sent to one user, the team leader for one sent to a team, and the first by name for one
   * sent to a role. People without an active employee record cannot hold a task and are skipped.
   */
  private async peopleFor(req: RequestRow, recipientUserIds: string[]): Promise<string[]> {
    if (req.acceptedById) {
      const e = await this.prisma.employee.findFirst({ where: { userId: req.acceptedById, isActive: true }, select: { id: true } });
      if (e) return [e.id];
    }
    if (!recipientUserIds.length) return [];
    const emps = await this.prisma.employee.findMany({
      where: { userId: { in: recipientUserIds }, isActive: true },
      select: { id: true, userId: true },
      orderBy: { name: 'asc' },
    });
    const seen = new Set<string>();
    const ids = emps.filter((e) => !seen.has(e.userId!) && seen.add(e.userId!)).map((e) => e.id);
    let lead: string | undefined;
    if (req.recipientType === 'user' && req.recipientUserId) {
      lead = emps.find((e) => e.userId === req.recipientUserId)?.id;
    } else if (req.recipientType === 'team' && req.recipientTeamId) {
      const team = await this.prisma.team.findUnique({ where: { id: req.recipientTeamId }, select: { leaderId: true } }).catch(() => null);
      if (team?.leaderId && ids.includes(team.leaderId)) lead = team.leaderId;
    }
    return (lead ? [lead, ...ids.filter((x) => x !== lead)] : ids).slice(0, MAX_PEOPLE);
  }

  /**
   * Open the task for a request. Idempotent: a request that already has one gets that one back.
   *
   * `fallbackLead` is for the manager's "Create task" button on an older request: when nobody the
   * request went to can hold a task, the manager who pressed it becomes the lead. The automatic
   * create has no such person and records on the request why there is no task instead.
   */
  async createForRequest(req: RequestRow, recipientUserIds: string[], fallbackLead?: Actor) {
    const existing = await this.prisma.task.findUnique({ where: { helpRequestId: req.id } });
    if (existing) return existing;

    let people = await this.peopleFor(req, recipientUserIds);
    if (!people.length && fallbackLead) {
      const e = await this.prisma.employee.findFirst({ where: { userId: fallbackLead.id }, select: { id: true } });
      if (e) people = [e.id];
    }
    if (!people.length) {
      await this.event(req.id, fallbackLead?.id, 'task', 'No management task was created: none of the people this request went to has an employee record.');
      this.logger.warn(`help request ${req.requestNo}: no linked task - no recipient has an employee record`);
      return null;
    }

    const status = TASK_STATUS_FOR_REQUEST[req.status] ?? 'pending';
    try {
      const task = await this.prisma.task.create({
        data: {
          title: taskTitleFor(req),
          description: taskDescriptionFor(req, APP_URL),
          assignedToId: people[0],
          assigneeIds: people,
          // the day the request's response time runs out, in Bangkok - so it sits on the calendar
          dueDate: req.slaDueAt ? new Date(bangkokToday(new Date(req.slaDueAt))) : null,
          priority: taskPriorityFor(req.priority) as never,
          status: status as never,
          ...(status === 'in_progress' ? { startedAt: new Date() } : {}),
          type: 'auto',
          tag: HELP_TASK_TAG,
          // the person who asked for help is who the task is "assigned by"
          createdById: req.requesterId,
          checklist: [] as never,
          helpRequestId: req.id,
        },
      });
      await this.event(req.id, fallbackLead?.id, 'task', `Management task created: ${task.title}`);
      return task;
    } catch (e) {
      // two creates racing: the unique index let one through, and that one is the task
      const again = await this.prisma.task.findUnique({ where: { helpRequestId: req.id } }).catch(() => null);
      if (again) return again;
      throw e;
    }
  }

  /**
   * The request moved; bring its task along. Silent: the request's own message already went out.
   * When someone accepts, the task becomes theirs alone - it was on everybody the request was sent
   * to only because nobody had taken it yet.
   */
  async onRequestStatus(req: RequestRow, actor: Actor) {
    const task = await this.prisma.task.findUnique({ where: { helpRequestId: req.id } });
    if (!task) return null;
    const next = taskStatusForRequest(req.status, task.status);

    const data: Record<string, unknown> = {};
    if (req.status === 'accepted' && req.acceptedById) {
      const e = await this.prisma.employee.findFirst({ where: { userId: req.acceptedById, isActive: true }, select: { id: true } });
      if (e && (task.assignedToId !== e.id || task.assigneeIds.length !== 1)) {
        data.assignedToId = e.id; data.assigneeIds = [e.id];
      }
    }
    if (next) {
      data.status = next;
      if (next === 'done') data.doneAt = new Date();
      else if (task.status === 'done') data.doneAt = null;
      if (next === 'in_progress' && !task.startedAt) data.startedAt = new Date();
      if (next === 'cancelled') data.reason = req.status === 'rejected' ? `Help request rejected${req.rejectReason ? `: ${req.rejectReason}` : ''}` : 'Help request cancelled';
    }
    if (!Object.keys(data).length) return null;

    const updated = await this.prisma.task.update({ where: { id: task.id }, data: data as never });
    if (next) {
      // a line in the task's own thread, so the task page says why it moved - written directly,
      // because TaskComment's normal path notifies, and this must not
      await this.prisma.taskComment.create({
        data: { taskId: task.id, authorId: actor.id, body: taskNoteForRequest(req.requestNo, req.status, actor.name ?? '', req.rejectReason) },
      }).catch(() => null);
    }
    return updated;
  }

  /**
   * The task moved; move its request if the move means something to the request (see the rules).
   * The requester is told, because nothing else would - unless they are on the task or did it.
   */
  async onTaskStatus(task: { id: string; status: string; helpRequestId?: string | null; title?: string; assignedToId?: string | null; assigneeIds?: string[] | null }, actor: Actor) {
    if (!task.helpRequestId) return null;
    const req = await this.prisma.helpRequest.findUnique({ where: { id: task.helpRequestId } });
    if (!req) return null;
    const next = requestStatusForTask(task.status, req.status);
    if (!next) return null;

    const now = new Date();
    const updated = await this.prisma.helpRequest.update({
      where: { id: req.id },
      data: next === 'completed'
        ? { status: 'completed', completedAt: now }
        : { status: 'accepted', acceptedById: actor.id, acceptedAt: now },
    });
    const who = actor.name || 'Someone';
    await this.event(req.id, actor.id, next,
      next === 'completed' ? `${who} completed the management task, so this request is Done` : `${who} started the management task, so this request is accepted`);
    void this.audit.log(actor.id, 'update', 'help_request', req.id, { changes: ['status'], status: next, via: 'management_task', taskId: task.id });

    const onTask = await this.loginsOf(task);
    if (req.requesterId !== actor.id && !onTask.includes(req.requesterId)) {
      const title = next === 'completed' ? '🎉 Help Request Completed' : '✅ Help Request Accepted';
      const body = next === 'completed' ? `${req.subject} → completed` : `${who} accepted your request: ${req.subject}`;
      const link = helpRequestPath(req.id);
      await this.notif.createInAppFor('help_request_updates', req.requesterId, title, body, 'help_request', link).catch(() => {});
      const emp = await this.prisma.employee.findFirst({ where: { userId: req.requesterId }, select: { id: true } }).catch(() => null);
      if (emp) await this.messaging.notifyEmployeeFor('help_request_updates', emp.id, `${title}\n${body}\n👉 ${APP_URL}${link}`).catch(() => {});
    }
    this.realtime.emitChange('help_requests', { id: req.id });
    return updated;
  }

  private async loginsOf(t: { assignedToId?: string | null; assigneeIds?: string[] | null }): Promise<string[]> {
    const ids = [...new Set([t.assignedToId, ...(t.assigneeIds ?? [])].filter(Boolean) as string[])];
    if (!ids.length) return [];
    const rows = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { userId: true } }).catch(() => []);
    return rows.map((r) => r.userId).filter(Boolean) as string[];
  }

  private event(requestId: string, actorId: string | undefined, type: string, message: string) {
    return this.prisma.helpRequestEvent.create({ data: { requestId, actorId: actorId ?? null, type, message } }).catch(() => null);
  }
}
