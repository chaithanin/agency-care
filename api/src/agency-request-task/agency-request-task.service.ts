import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LinkedTaskService } from '../task-link/linked-task.service';
import { SUPPORT_POSITIONS } from '../inventory/inventory.permissions';
import { ADMIN_ROLES } from '../common/role-access';
import {
  AGENCY_REQUEST_TASK_TAG, AgencyRequestKind, endNote, endReason, handoverData, handoverNote, orderHolders,
  StageHolders, stepOf, taskDescriptionFor, taskEndFor, taskTitleFor,
} from './agency-request-task.rules';

const APP_URL = () => process.env.APP_URL ?? 'https://agency.chaithanin.com';

/** What this needs of a request - either kind. */
export interface AgencyRequestRow {
  id: string;
  requestNo: string;
  agencyId: string;
  stage: string;
  createdById?: string | null;
  /** Material: when it is needed by - the task's due date. */
  neededBy?: Date | null;
  /** What was asked, in a line: the items for materials, the campaign for advertising. */
  summary?: string | null;
}

interface Actor { id: string; name?: string | null }

/**
 * The task side of an agency request (owner, 2026-11-30) - the ONE place the task is written on the
 * request's behalf. What it becomes is decided in agency-request-task.rules.ts.
 *
 *   submitted        -> onSubmitted     open the task (or reopen it, for a material request sent again)
 *   moved a stage    -> onStageChanged  hand it to the next stage's people, or close it at the end
 *
 * Both are called by the request's own service after its own write - from the Agency Requests page
 * AND from the task, one path. The other direction (a task closed on the Management page) goes
 * through the request's own methods: the handler each service registers with LinkedTaskService.
 *
 * Every write here is silent and goes straight to the task table: the request's own message is the
 * only one people get, and nothing here can set off another sync.
 */
@Injectable()
export class AgencyRequestTaskLinkService {
  private readonly logger = new Logger(AgencyRequestTaskLinkService.name);

  constructor(private prisma: PrismaService, private linked: LinkedTaskService) {}

  taskOf(kind: AgencyRequestKind, id: string) {
    return this.linked.taskOf(kind, id);
  }

  tasksOf(kind: AgencyRequestKind, ids: string[]) {
    return this.linked.tasksOf(kind, ids);
  }

  /**
   * The STAFF records of the people who act at this stage, lead first - the people the module tells
   * at that stage. Managers: every active manager / admin login (the module's `notifyMgr` /
   * `managerIds`). Fulfilment: the Agency Support positions (`fulfilmentIds`), or the managers when
   * there are none - they may deliver too. Logins with no staff record cannot hold a task.
   */
  async holdersFor(holders: StageHolders): Promise<string[]> {
    if (holders === 'fulfilment') {
      const support = await this.prisma.employee.findMany({
        where: { position: { in: SUPPORT_POSITIONS as never }, isActive: true, userId: { not: null } },
        select: { id: true, name: true },
      }).catch(() => [] as { id: string; name: string }[]);
      if (support.length) return orderHolders(support);
    }
    const managers = await this.prisma.user.findMany({
      where: { role: { in: [...ADMIN_ROLES] as never }, isActive: true }, select: { id: true, name: true, role: true },
    }).catch(() => [] as { id: string; name: string; role: string }[]);
    return this.linked.employeesFor(orderHolders(managers));
  }

  private async agencyName(agencyId: string): Promise<string | null> {
    const a = await this.prisma.agency.findUnique({ where: { id: agencyId }, select: { name: true } }).catch(() => null);
    return a?.name ?? null;
  }

  /**
   * The request was submitted: open its task, held by the people who act at the first stage.
   * Idempotent. A material request sent again after a rejection gets its own task back, reopened
   * and handed to the managers again. Nobody to hold it (no manager has a staff record): no task,
   * and the request goes on as it always did.
   */
  async onSubmitted(kind: AgencyRequestKind, r: AgencyRequestRow, actor: Actor) {
    const step = stepOf(kind, r.stage);
    if (!step) return null;
    const existing = await this.prisma.task.findUnique({ where: { sourceType_sourceId: { sourceType: kind, sourceId: r.id } } });
    if (existing) return this.handOver(kind, r, existing, actor, `${actor.name || 'Someone'} submitted the request again.`);
    const people = await this.holdersFor(step.holders);
    if (!people.length) {
      this.logger.warn(`${kind} ${r.id}: no management task - nobody who acts at "${r.stage}" has a staff record`);
      return null;
    }
    const agency = await this.agencyName(r.agencyId);
    const requester = r.createdById
      ? (await this.prisma.user.findUnique({ where: { id: r.createdById }, select: { name: true } }).catch(() => null))?.name
      : null;
    return this.linked.create(kind, r.id, people, {
      title: taskTitleFor(kind, r, agency),
      description: taskDescriptionFor(kind, r, { summary: r.summary, requester, agency }, APP_URL()),
      priority: 'medium',
      tag: AGENCY_REQUEST_TASK_TAG,
      dueDate: r.neededBy ?? null,
      // "assigned by" the person who asked - which also lets them open the task (view only)
      createdById: r.createdById ?? null,
    });
  }

  /**
   * The request moved from `from` to its stage now. At the end, its task closes (done, or cancelled
   * with the reason); in between, the task is handed to the next stage's people. A request with no
   * task (made before tasks were) gets none - nothing is backfilled.
   */
  async onStageChanged(kind: AgencyRequestKind, r: AgencyRequestRow, from: string, actor: Actor, note?: string | null) {
    if (from === r.stage) return null;
    const end = taskEndFor(kind, r.stage);
    if (end) {
      return this.linked.closeForRecord(kind, r.id, end, {
        actorId: actor.id,
        note: endNote(kind, r.stage, actor.name ?? '', note),
        reason: end === 'cancelled' ? endReason(kind, r.stage, note) : null,
      });
    }
    const task = await this.prisma.task.findUnique({ where: { sourceType_sourceId: { sourceType: kind, sourceId: r.id } } });
    if (!task) return null;
    return this.handOver(kind, r, task, actor, handoverNote(kind, from, r.stage, actor.name ?? '', note));
  }

  /** The task, re-titled for the stage and held by its people, starting again for them; one line in its thread. */
  private async handOver(kind: AgencyRequestKind, r: AgencyRequestRow, task: { id: string }, actor: Actor, line: string) {
    const step = stepOf(kind, r.stage);
    if (!step) return null;
    // nobody for the next stage has a staff record: the task keeps its people rather than go to nobody
    const people = await this.holdersFor(step.holders);
    const title = taskTitleFor(kind, r, await this.agencyName(r.agencyId));
    const updated = await this.prisma.task.update({ where: { id: task.id }, data: handoverData(title, people) as never });
    await this.prisma.taskComment.create({ data: { taskId: task.id, authorId: actor.id, body: line } }).catch(() => null);
    return updated;
  }
}
