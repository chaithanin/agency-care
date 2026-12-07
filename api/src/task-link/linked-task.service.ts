import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PLAIN_SOURCES, closeTaskData, isClosing, orderedEmployeeIds, sourceOf } from './task-link.rules';

/** Whoever is acting. A login. */
export interface LinkedTaskActor { id: string; name?: string | null; role?: string | null; activeRole?: string | null; additionalRoles?: string[] }

/** The task row as the task side has it - only what a handler needs. */
export interface LinkedTaskRow {
  id: string;
  status: string;
  title?: string;
  sourceType?: string | null;
  sourceId?: string | null;
  assignedToId?: string | null;
  assigneeIds?: string[] | null;
  startedAt?: Date | null;
}

/** What the task page shows about the record the task belongs to. */
export interface TaskSourceView {
  type: string;
  id: string;
  /** "Approval request" - what the record is. */
  label: string;
  title: string;
  status: string;
  /** Where the record opens, relative, for the web router. */
  path: string;
  /** May the person looking decide the record from the task page. */
  canDecide: boolean;
  /** Who decides it, by name. */
  decider?: string | null;
  /** The note written with the decision, once there is one. */
  decisionNote?: string | null;
  /** The attachments entity the record's files live under, when the viewer may read them. */
  filesEntity?: string | null;
  /**
   * Optional, for a record that moves through STAGES (an agency request): its stage in its own
   * words, shown instead of the generic status; what approving from the task does when it does not
   * simply close the task; and a line shown instead of "waiting for the approver".
   */
  stageLabel?: string | null;
  afterApprove?: string | null;
  hint?: string | null;
}

/**
 * One kind of record that owns tasks. Registered by that record's own service on start-up.
 */
export interface TaskSourceHandler {
  /**
   * A linked task is about to move to `next`. Return the task row when the handler moved it itself
   * (for example: the record was decided through its own service, and that closed the task); return
   * null to let the caller write the status as usual; throw to refuse the move.
   */
  beforeTaskStatus(task: LinkedTaskRow, next: string, actor: LinkedTaskActor, opts: { note?: string | null }): Promise<LinkedTaskRow | null>;
  /** The caller wrote a new status on a linked task. Optional: a record may not care. */
  afterTaskStatus?(task: LinkedTaskRow, actor: LinkedTaskActor): Promise<void>;
  /** What the task page shows about the record. */
  describe(task: LinkedTaskRow, viewer: LinkedTaskActor): Promise<TaskSourceView | null>;
  /**
   * Of these tasks (all of this kind), the ids whose record this person may decide - so a list
   * offers Done / Cancelled only to them. Optional: without it nobody is offered them.
   */
  closableBy?(tasks: LinkedTaskRow[], viewer: LinkedTaskActor): Promise<Set<string>>;
}

/**
 * The generic half of "a record opens a Management task and the two stay in step" (owner,
 * 2026-11-30). The record's own service creates the task here and registers a handler; every writer
 * of a task's status calls `beforeTaskStatus` before its write and `afterTaskStatus` after it:
 *
 *   management.service.ts  start · setWaiting · submit · approve · reject
 *   task.service.ts        PATCH /tasks/:id with a status
 *
 * Writes made here on a record's behalf go straight to the task table and notify nobody, so a sync
 * can never set off another sync, and the record's own message is the only one people get.
 */
@Injectable()
export class LinkedTaskService {
  private readonly logger = new Logger(LinkedTaskService.name);
  private readonly handlers = new Map<string, TaskSourceHandler>();

  constructor(private prisma: PrismaService) {}

  register(type: string, handler: TaskSourceHandler) {
    this.handlers.set(type, handler);
  }

  /**
   * Before a status write. Null = go ahead and write it. Fails CLOSED: a task that belongs to a kind
   * of record nobody registered cannot be closed from the task side, because closing it is that
   * record's decision and nothing here knows who may make it. A PLAIN source (a message, a meeting
   * reminder) has no decision behind it, so its task closes like any other.
   */
  async beforeTaskStatus(task: LinkedTaskRow, next: string, actor: LinkedTaskActor, opts: { note?: string | null } = {}): Promise<LinkedTaskRow | null> {
    const src = sourceOf(task);
    if (!src || PLAIN_SOURCES.includes(src.type)) return null;
    const h = this.handlers.get(src.type);
    if (!h) {
      if (isClosing(next)) throw new ForbiddenException('This task can only be closed from the record it was opened for');
      return null;
    }
    return h.beforeTaskStatus(task, next, actor, opts);
  }

  /** After a status write. Never fails the write that already happened. */
  async afterTaskStatus(task: LinkedTaskRow, actor: LinkedTaskActor): Promise<void> {
    const src = sourceOf(task);
    const h = src ? this.handlers.get(src.type) : undefined;
    if (!h?.afterTaskStatus) return;
    await h.afterTaskStatus(task, actor).catch((e) => this.logger.warn(`${src!.type} sync: ${(e as Error).message}`));
  }

  /** What the task page shows about the task's record, or null. */
  async describe(task: LinkedTaskRow, viewer: LinkedTaskActor): Promise<TaskSourceView | null> {
    const src = sourceOf(task);
    const h = src ? this.handlers.get(src.type) : undefined;
    if (!h) return null;
    return h.describe(task, viewer).catch(() => null);
  }

  /** Of a list of tasks, the ids this person may close because they may decide its record. One query per kind. */
  async closableBy(tasks: LinkedTaskRow[], viewer: LinkedTaskActor): Promise<Set<string>> {
    const out = new Set<string>();
    const byType = new Map<string, LinkedTaskRow[]>();
    for (const t of tasks) {
      const src = sourceOf(t);
      if (src) byType.set(src.type, [...(byType.get(src.type) ?? []), t]);
    }
    for (const [type, rows] of byType) {
      const h = this.handlers.get(type);
      if (!h?.closableBy) continue;
      const ids = await h.closableBy(rows, viewer).catch(() => new Set<string>());
      ids.forEach((id) => out.add(id));
    }
    return out;
  }

  /** The task opened for a record, or null. */
  async taskOf(type: string, id: string) {
    return this.prisma.task.findUnique({
      where: { sourceType_sourceId: { sourceType: type, sourceId: id } },
      select: { id: true, title: true, status: true },
    }).catch(() => null);
  }

  /** The tasks opened for several records of one kind, by record id - one query for a list page. */
  async tasksOf(type: string, ids: string[]): Promise<Map<string, { id: string; title: string; status: string }>> {
    const out = new Map<string, { id: string; title: string; status: string }>();
    if (!ids.length) return out;
    const rows = await this.prisma.task.findMany({
      where: { sourceType: type, sourceId: { in: ids } },
      select: { id: true, title: true, status: true, sourceId: true },
    }).catch(() => [] as { id: string; title: string; status: string; sourceId: string | null }[]);
    for (const r of rows) if (r.sourceId) out.set(r.sourceId, { id: r.id, title: r.title, status: r.status });
    return out;
  }

  /** Employee ids for logins, in the order given; logins with no active staff record are skipped. */
  async employeesFor(userIds: string[]): Promise<string[]> {
    const ids = [...new Set(userIds.filter(Boolean))];
    if (!ids.length) return [];
    const emps = await this.prisma.employee.findMany({
      where: { userId: { in: ids }, isActive: true },
      select: { id: true, userId: true },
      orderBy: { name: 'asc' },
    });
    return orderedEmployeeIds(ids, emps);
  }

  /** The logins of everybody on a task. */
  async loginsOf(t: { assignedToId?: string | null; assigneeIds?: string[] | null }): Promise<string[]> {
    const ids = [...new Set([t.assignedToId, ...(t.assigneeIds ?? [])].filter(Boolean) as string[])];
    if (!ids.length) return [];
    const rows = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { userId: true } }).catch(() => []);
    return [...new Set(rows.map((r) => r.userId).filter(Boolean) as string[])];
  }

  /**
   * Open the task for a record. Idempotent: a record that already has one gets that one back, and
   * two creates racing are settled by the unique index. Silent - the record's own message already
   * told these people. `people` are EMPLOYEE ids, lead first.
   */
  async create(type: string, id: string, people: string[], data: Record<string, unknown>) {
    const key = { sourceType_sourceId: { sourceType: type, sourceId: id } };
    const existing = await this.prisma.task.findUnique({ where: key });
    if (existing) return existing;
    if (!people.length) return null;
    try {
      return await this.prisma.task.create({
        data: {
          status: 'pending', type: 'auto', checklist: [] as never,
          ...data,
          assignedToId: people[0],
          assigneeIds: people.slice(0, 20),
          sourceType: type,
          sourceId: id,
        } as never,
      });
    } catch (e) {
      const again = await this.prisma.task.findUnique({ where: key }).catch(() => null);
      if (again) return again;
      throw e;
    }
  }

  /**
   * Close a task because its record was decided. Silent: one line in the task's own thread says why
   * (written directly - the comment path notifies, and this must not). A no-op when the task is
   * already there.
   */
  async closeForRecord(type: string, id: string, next: 'done' | 'cancelled', opts: { actorId: string; note: string; reason?: string | null }) {
    const task = await this.prisma.task.findUnique({ where: { sourceType_sourceId: { sourceType: type, sourceId: id } } });
    if (!task || task.status === next) return task ?? null;
    const updated = await this.prisma.task.update({ where: { id: task.id }, data: closeTaskData(next, task, opts.reason) as never });
    await this.prisma.taskComment.create({ data: { taskId: task.id, authorId: opts.actorId, body: opts.note } }).catch(() => null);
    return updated;
  }
}
