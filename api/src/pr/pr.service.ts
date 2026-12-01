import { Injectable, NotFoundException, ForbiddenException, BadRequestException, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryService } from '../inventory/inventory.service';
import {
  PR_APPROVER_ROLES, type PrPerson, canApprovePr, checkReject, isEditable, mayBeNamedApprover, planReceipts,
  prDecisionRefusal, shouldPostStock,
} from './pr-workflow';
import { personTier } from '../common/approver-rank';
import { itemCodesOf, lineNamesOf, parseAgencyId, sumQty } from './pr-list.rules';
import { type PrItemInput, itemRow, itemsChanged, itemsToWrite, prUpdateData } from './pr-update.rules';
import { OutboxService } from '../notification-outbox/outbox.service';
import { prStatusEvent, recipients, refKey } from '../notification-outbox/emit.rules';
import { businessDay, businessInstants, dayRangeFilter } from '../common/day-range';
import type { LinkedTaskActor, LinkedTaskRow, TaskSourceView } from '../task-link/linked-task.service';
import { PrTaskLinkService, type PrTaskRow } from './pr-task-link.service';
import {
  PR_TASK_SOURCE, awaitsDecision, canDecidePrFromTask, prDecisionForTaskStatus, prPath, prTaskStep, sourceStatusFor,
} from './pr-task-link.rules';

export type PrStatus =
  | 'draft' | 'submitted' | 'waiting_approval' | 'approved'
  | 'purchasing' | 'ordered' | 'received' | 'completed' | 'cancelled' | 'rejected';

export type PrPriority = 'low' | 'medium' | 'high' | 'urgent';

const OPEN_STATUSES: PrStatus[] = ['submitted', 'waiting_approval', 'approved', 'purchasing', 'ordered', 'received'];
const CLOSED_STATUSES: PrStatus[] = ['completed', 'cancelled'];

export interface CreatePrDto {
  department: string;
  prType: string;
  priority?: PrPriority;
  title: string;
  description?: string;
  note?: string;
  budgetTotal?: number;
  dueDate?: string;
  responsibleId?: string;
  approverId?: string;
  /** Optional - the agency this purchase is for. '' or null means none. */
  agencyId?: string | null;
  items?: { name: string; detail?: string; qty: number; unit?: string; budget?: number; neededBy?: string; stockLocationId?: string; itemCode?: string | null }[];
  checklistLabels?: string[];
}

export interface UpdatePrDto {
  department?: string;
  prType?: string;
  priority?: PrPriority;
  title?: string;
  description?: string;
  note?: string;
  budgetTotal?: number;
  dueDate?: string;
  responsibleId?: string;
  approverId?: string;
  /** undefined leaves it; '' or null clears it; an id must be a real agency. */
  agencyId?: string | null;
}

@Injectable()
export class PrService implements OnModuleInit {
  private readonly logger = new Logger(PrService.name);

  constructor(
    private prisma: PrismaService,
    private inventory: InventoryService,
    private outbox: OutboxService,
    // Optional and last: older tests build this service positionally without it. The PR keeps its
    // own activity trail (prActivity) for the PR page; this copy is what the company-wide History
    // drawer reads, so a PR shows up in "who did what last" beside every other module (2026-11-30).
    @Optional() private audit?: AuditService,
    // the Management task each new PR opens (owner, 2026-11-30) - optional for the same reason
    @Optional() private taskLink?: PrTaskLinkService,
  ) {}

  /** The task side asks this service before it closes a PR's Management task (owner, 2026-11-30). */
  onModuleInit() {
    this.taskLink?.register({
      beforeTaskStatus: (task, next, actor, opts) => this.beforeTaskStatus(task, next, actor, opts.note),
      describe: (task, viewer) => this.describeForTask(task, viewer),
      closableBy: (tasks, viewer) => this.closableBy(tasks, viewer),
    });
  }

  /** The PR's number and title, so the History line names the PR and not just "a purchase request". */
  private auditSubject(pr: { prNumber?: string | null; title?: string | null } | null | undefined) {
    return [pr?.prNumber, pr?.title].filter(Boolean).join(' ') || null;
  }

  // ============================================================
  // PR Number generation
  // ============================================================

  private async nextPrNumber(): Promise<string> {
    const year = new Date().getFullYear();
    const seq = await this.prisma.$transaction(async (tx) => {
      const current = await tx.prSequence.findUnique({ where: { id: 'singleton' } });
      const lastSeq = current?.year === year ? (current?.lastSeq ?? 0) : 0;
      const nextSeq = lastSeq + 1;
      await tx.prSequence.upsert({
        where: { id: 'singleton' },
        update: { lastSeq: nextSeq, year },
        create: { id: 'singleton', lastSeq: nextSeq, year },
      });
      return nextSeq;
    });
    return `PR-${year}-${String(seq).padStart(5, '0')}`;
  }

  // ============================================================
  // CRUD
  // ============================================================

  /**
   * The agency a create/update named, checked to exist. Refused before anything is written, so a
   * bad id never burns a PR number or half-saves an edit.
   */
  private async resolveAgencyId(v: unknown): Promise<string | null | undefined> {
    const parsed = parseAgencyId(v);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    if (!parsed.value) return parsed.value;
    const agency = await this.prisma.agency.findUnique({ where: { id: parsed.value }, select: { id: true } });
    if (!agency) throw new BadRequestException('Agency not found');
    return agency.id;
  }

  async create(userId: string, dto: CreatePrDto) {
    const agencyId = await this.resolveAgencyId(dto.agencyId);
    // the approver named must be able to approve THIS requester's PR (owner, 2026-12-01)
    await this.checkNamedApprover(dto.approverId, userId);
    const prNumber = await this.nextPrNumber();
    const DEFAULT_CHECKLISTS = [
      'Request quotation', 'Awaiting approval', 'Order', 'Receive goods', 'Check documents',
    ];
    const checklistLabels = dto.checklistLabels?.length ? dto.checklistLabels : DEFAULT_CHECKLISTS;

    const pr = await this.prisma.purchaseRequest.create({
      data: {
        prNumber,
        createdById: userId,
        department: dto.department,
        prType: dto.prType,
        priority: dto.priority ?? 'medium',
        title: dto.title,
        description: dto.description,
        note: dto.note,
        budgetTotal: dto.budgetTotal,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        responsibleId: dto.responsibleId ?? null,
        approverId: dto.approverId ?? null,
        agencyId: agencyId ?? null,
        items: dto.items?.length
          ? { create: dto.items.map((i) => itemRow(i) as never) }
          : undefined,
        checklists: {
          create: checklistLabels.map((label, i) => ({ label, sortOrder: i })),
        },
        activities: {
          create: { userId, action: 'created', newValue: 'draft' },
        },
      },
      include: this._include(),
    });
    void this.audit?.log(userId, 'create', 'purchase_request', pr.id, { after: { title: this.auditSubject(pr) } });
    // Its Management task (owner, 2026-11-30): silent, and never the reason a PR fails to save.
    await this.taskLink?.openForPr(pr as PrTaskRow)
      .catch((e) => this.logger.warn(`PR ${pr.id}: task not created - ${(e as Error).message}`));
    return pr;
  }

  async findAll(filters: {
    userId: string;
    userRole: string;
    employeeId?: string;
    status?: string;
    priority?: string;
    department?: string;
    from?: string;
    to?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const { userRole, userId, employeeId, status, priority, department, from, to, search, page = 1, limit = 50 } = filters;
    const where: Record<string, unknown> = {};

    // Role-based visibility
    if (userRole === 'sales') {
      // Sales sees only PRs they created OR are responsible for
      where.OR = [
        { createdById: userId },
        { responsible: { userId } },
      ];
    }
    // manager/super_admin/admin/closer see all (with optional filters)

    if (status) where.status = status;
    if (priority) where.priority = priority;
    if (department) where.department = department;
    // `createdAt` is a timestamp: the From–To days as Bangkok instants (2026-11-28).
    const created = businessInstants(dayRangeFilter(from, to));
    if (created) where.createdAt = created;
    if (search) {
      const orSearch = [
        { prNumber: { contains: search, mode: 'insensitive' as const } },
        { title: { contains: search, mode: 'insensitive' as const } },
        { department: { contains: search, mode: 'insensitive' as const } },
      ];
      if (where.OR) {
        // combine visibility + search
        where.AND = [{ OR: where.OR as object[] }, { OR: orSearch }];
        delete where.OR;
      } else {
        where.OR = orSearch;
      }
    }

    const [total, items] = await Promise.all([
      this.prisma.purchaseRequest.count({ where }),
      this.prisma.purchaseRequest.findMany({
        where,
        include: {
          createdBy: { select: { id: true, name: true } },
          responsible: { select: { id: true, name: true, code: true } },
          approver: { select: { id: true, name: true } },
          _count: { select: { items: true, comments: true, attachments: true } },
          // only what the quantity and item-code columns need, in line order
          items: { select: { name: true, qty: true, itemCode: true }, orderBy: { id: 'asc' } },
        },
        orderBy: [{ priority: 'asc' }, { createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return { total, page, limit, items: await this.withListColumns(items) };
  }

  /**
   * The list columns the owner asked for on 2026-11-18 - quantity, item codes and agency name -
   * for a whole page at once: one stock-item lookup and one agency lookup, never one per row.
   * The lines themselves are dropped from the answer; the list shows their sum and codes only.
   */
  private async withListColumns<T extends { agencyId: string | null; items: { name: string; qty: unknown; itemCode?: string | null }[] }>(rows: T[]) {
    const names = lineNamesOf(rows);
    const agencyIds = [...new Set(rows.map((r) => r.agencyId).filter((x): x is string => !!x))];
    const [stock, agencies] = await Promise.all([
      names.length
        ? this.prisma.posmItem.findMany({ where: { OR: [{ code: { in: names } }, { name: { in: names } }] }, select: { code: true, name: true } })
        : Promise.resolve([] as { code: string; name: string }[]),
      agencyIds.length
        ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } })
        : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    const agencyName = new Map(agencies.map((a) => [a.id, a.name]));
    return rows.map(({ items, ...row }) => ({
      ...row,
      quantity: sumQty(items),
      itemCodes: itemCodesOf(items, stock),
      agencyName: row.agencyId ? agencyName.get(row.agencyId) ?? null : null,
    }));
  }

  /**
   * Who a PR can be sent to for approval (owner, 2026-11-19: "let sales pick the approver"). The
   * form used to read the admin-only user list, so for a salesperson the Approver dropdown was empty.
   * Active accounts holding an approver role - as their role or as a role they can switch to.
   * Id and name only, open to every signed-in user.
   *
   * And only people who may approve THIS requester's PR (owner, 2026-12-01): never the requester,
   * never a closer for a closer's or a manager's PR, another manager for a manager's. The requester
   * is the caller (a new PR) or, with `prId`, the person who raised that PR (an edit).
   */
  async approverOptions(callerId?: string | null, prId?: string | null) {
    const roles = [...PR_APPROVER_ROLES];
    let requesterId = callerId ?? null;
    if (prId) {
      const pr = await this.prisma.purchaseRequest.findUnique({ where: { id: prId }, select: { createdById: true } });
      if (!pr) throw new NotFoundException('PR not found');
      requesterId = pr.createdById;
    }
    const [rows, requester] = await Promise.all([
      this.prisma.user.findMany({
        where: { isActive: true, OR: [{ role: { in: roles as never } }, { additionalRoles: { hasSome: roles } }] },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, role: true, activeRole: true, additionalRoles: true },
      }),
      requesterId ? this.requesterOf(requesterId) : Promise.resolve(null),
    ]);
    return (rows as (PrPerson & { id: string; name: string })[])
      .filter((u) => !requester || mayBeNamedApprover(u, requester))
      .map((u) => ({ id: u.id, name: u.name }));
  }

  /** Logins with every role they hold, by id - for the rank rule (common/approver-rank.ts). */
  private async people(ids: (string | null | undefined)[]): Promise<Map<string, PrPerson & { id: string; name?: string; isActive?: boolean }>> {
    const unique = [...new Set(ids.filter(Boolean))] as string[];
    if (!unique.length) return new Map();
    const rows = await this.prisma.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true, isActive: true, role: true, activeRole: true, additionalRoles: true },
    });
    return new Map((rows as (PrPerson & { id: string; name?: string; isActive?: boolean })[]).map((u) => [u.id, u]));
  }

  /** The person who raised a PR (createdById is a LOGIN), with their roles. */
  private async requesterOf(createdById: string): Promise<PrPerson> {
    return (await this.people([createdById])).get(createdById) ?? { id: createdById };
  }

  /**
   * Why this person may not move this PR to approved / rejected / cancelled, or null - the ONE check
   * of every door (the PR page, the Approval Center, the Management task). prDecisionRefusal reads
   * the requester's roles only for an approver deciding somebody else's PR, so they are looked up
   * only then.
   */
  private async decisionRefusal(actor: PrPerson, pr: { createdById: string }, next: string): Promise<string | null> {
    const needsRank = !!actor.id && actor.id !== pr.createdById && canApprovePr(actor);
    const requester = needsRank ? await this.requesterOf(pr.createdById) : { id: pr.createdById };
    return prDecisionRefusal(actor, requester, next);
  }

  /**
   * The approver named on a PR, if they can decide it today - otherwise null, and the PR is routed as
   * one with no approver named: the top tier is told and may decide (except the requester), and the
   * task stays with its holder. That is what an OLDER PR addressed to someone the rank rule now
   * refuses gets (nothing is rewritten). Never the reason a status change fails: if the lookup does,
   * the named approver stands, as before.
   */
  private async namedApproverWhoCanDecide(pr: { approverId?: string | null; createdById: string }): Promise<string | null> {
    if (!pr.approverId) return null;
    try {
      const who = await this.people([pr.approverId, pr.createdById]);
      const approver = who.get(pr.approverId);
      if (!approver) return pr.approverId;
      if (approver.isActive === false) return null;
      return mayBeNamedApprover(approver, who.get(pr.createdById) ?? { id: pr.createdById }) ? pr.approverId : null;
    } catch (e) {
      this.logger.warn(`PR approver check skipped - ${(e as Error).message}`);
      return pr.approverId;
    }
  }

  /** Refuse naming somebody who could not approve this requester's PR. */
  private async checkNamedApprover(approverId: string | null | undefined, requesterId: string) {
    if (!approverId) return;
    if (approverId === requesterId) {
      throw new BadRequestException('You cannot name yourself as the approver - pick someone more senior');
    }
    const who = await this.people([approverId, requesterId]);
    const approver = who.get(approverId);
    if (!approver || approver.isActive === false) throw new BadRequestException('Pick an approver from the list');
    if (!canApprovePr(approver)) throw new BadRequestException(`${approver.name ?? 'This person'} cannot approve purchase requests`);
    const refusal = prDecisionRefusal(approver, who.get(requesterId) ?? { id: requesterId }, 'approved');
    if (refusal) throw new BadRequestException(`${approver.name ?? 'This person'} cannot approve this PR - ${refusal}`);
  }

  async findOne(
    id: string, userId: string, userRole: string,
    /** every role the viewer holds; without it only `userRole` counts */
    holder?: { role?: string | null; activeRole?: string | null; additionalRoles?: readonly string[] | null },
  ) {
    const pr = await this.prisma.purchaseRequest.findUnique({
      where: { id },
      include: this._include(),
    });
    if (!pr) throw new NotFoundException('PR not found');
    if (userRole === 'sales') {
      const isOwner = pr.createdById === userId;
      const isResp = pr.responsible?.userId === userId;
      if (!isOwner && !isResp) throw new ForbiddenException('You do not have permission to view this PR');
    }
    // the Management task it opened, so the PR page links to it (owner, 2026-11-30)
    const linkedTask = (await this.taskLink?.taskOf(pr.id).catch(() => null)) ?? null;
    // What this viewer may decide (owner, 2026-12-01), so the page offers only those statuses and
    // says why an approver is refused instead of letting the API refuse after the click.
    const viewer = { ...(holder ?? { role: userRole }), id: userId };
    const refusal = await this.decisionRefusal(viewer, pr, 'approved');
    const decision = {
      canApprove: refusal === null,
      canCancel: (await this.decisionRefusal(viewer, pr, 'cancelled')) === null,
      // the reason, for somebody who holds an approver role and is still refused (not for sales)
      refusal: refusal && canApprovePr(viewer) ? refusal : null,
    };
    return { ...pr, linkedTask, decision };
  }

  async update(id: string, userId: string, userRole: string, dto: UpdatePrDto) {
    const pr = await this.prisma.purchaseRequest.findUniqueOrThrow({ where: { id }, include: { items: { orderBy: { id: 'asc' } } } });
    if (userRole === 'sales') {
      if (pr.createdById !== userId) throw new ForbiddenException('You do not have permission to edit');
      // a rejected PR is editable again so it can be fixed and resubmitted (module 2)
      if (!isEditable(pr.status)) throw new ForbiddenException('Cannot edit an approved PR');
    }
    // Item lines (see pr-update.rules.ts): replaced while the PR is editable; after that the
    // form still sends them, so the same lines are fine and different lines are refused - stock
    // is received against them.
    const sentItems = (dto as { items?: unknown }).items;
    let items: Record<string, unknown> | undefined;
    if (sentItems !== undefined) {
      if (!Array.isArray(sentItems)) throw new BadRequestException('items must be a list');
      if (isEditable(pr.status)) {
        const w = itemsToWrite(sentItems as PrItemInput[]);
        if ('error' in w) throw new BadRequestException(w.error);
        items = { deleteMany: {}, create: w.rows };
      } else if (itemsChanged(pr.items as unknown as PrItemInput[], (sentItems as PrItemInput[]).filter((i) => (i.name ?? '').trim()))) {
        throw new BadRequestException('Item lines cannot change once the PR is approved');
      }
    }
    // Re-sending the agency already on the PR is not a change and is not re-checked, so an edit to
    // the title never fails because that agency was removed since.
    const agencyId = dto.agencyId !== undefined && dto.agencyId === pr.agencyId
      ? undefined
      : await this.resolveAgencyId(dto.agencyId);
    // A NEW approver must be able to approve the requester's PR (owner, 2026-12-01). Re-sending the
    // one already on the PR is not re-checked, so an older PR still saves its other edits.
    if (dto.approverId && dto.approverId !== pr.approverId) await this.checkNamedApprover(dto.approverId, pr.createdById);
    const updated = await this.prisma.purchaseRequest.update({
      where: { id },
      data: {
        // only the listed fields - never the whole body (pr-update.rules.ts)
        ...prUpdateData(dto as unknown as Record<string, unknown>),
        agencyId,
        ...(items ? { items } : {}),
        activities: { create: { userId, action: 'edit', note: 'PR details updated' } },
      },
      include: this._include(),
    });
    void this.audit?.log(userId, 'update', 'purchase_request', id, {
      after: { title: this.auditSubject(updated) },
      changes: Object.keys(prUpdateData(dto as unknown as Record<string, unknown>)).concat(items ? ['items'] : []),
    });
    // A new approver while the PR waits for one: its Management task moves to them.
    if (dto.approverId !== undefined && (updated.approverId ?? null) !== (pr.approverId ?? null)) {
      await this.taskLink?.onPrChanged(updated as PrTaskRow, { id: userId })
        .catch((e) => this.logger.warn(`PR ${id}: task not moved - ${(e as Error).message}`));
    }
    return updated;
  }

  async changeStatus(
    id: string, userId: string, userRole: string, newStatus: PrStatus, note?: string,
    /** every role the caller holds; without it only `userRole` counts (callers that predate it) */
    holder?: { role?: string | null; activeRole?: string | null; additionalRoles?: readonly string[] | null },
  ) {
    const pr = await this.prisma.purchaseRequest.findUniqueOrThrow({ where: { id }, include: { items: true } });

    // Validate role for status change
    if (newStatus === 'waiting_approval' || newStatus === 'submitted') {
      if (userRole === 'sales' && pr.createdById !== userId) throw new ForbiddenException();
    }
    // Approve / reject / cancel: an approver role (canApprovePr) and, since 2026-12-01, the shared
    // rank rule over the person who raised it - never your own PR (you may still cancel it), a closer
    // only for people below a closer, a manager's PR by another manager. Before anything is written.
    if (['approved', 'rejected', 'cancelled'].includes(newStatus)) {
      const refusal = await this.decisionRefusal({ ...(holder ?? { role: userRole }), id: userId }, pr, newStatus);
      if (refusal) throw new ForbiddenException(refusal);
    }
    // Reject requires a reason — enforced here, not just in the form
    if (newStatus === 'rejected') {
      const check = checkReject(note);
      if (!check.ok) throw new BadRequestException(check.error);
    }

    const isClosing = CLOSED_STATUSES.includes(newStatus);
    const postStock = shouldPostStock(pr.status, newStatus, pr.receivedAt);
    const updated = await this.prisma.purchaseRequest.update({
      where: { id },
      data: {
        status: newStatus,
        approvedAt: newStatus === 'approved' ? new Date() : undefined,
        closedAt: isClosing ? new Date() : undefined,
        cancelReason: newStatus === 'cancelled' ? note : undefined,
        rejectReason: newStatus === 'rejected' ? (note ?? null) : undefined,
        rejectedAt: newStatus === 'rejected' ? new Date() : undefined,
        receivedAt: postStock ? new Date() : undefined,
        activities: {
          create: { userId, action: 'status_change', oldValue: pr.status, newValue: newStatus, note },
        },
      },
      include: this._include(),
    });

    // On receipt: post a `receive` stock transaction for each item into its location.
    // The system computes the stock movement — no one edits balances by hand.
    if (postStock) await this.postReceipts(pr.id, userId, userRole, pr.items).catch((e) => {
      // never lose the status change if a receipt line is malformed — log it as an activity
      this.prisma.prActivity.create({ data: { prId: pr.id, userId, action: 'edit', note: `Stock receipt warning: ${(e as Error).message.slice(0, 160)}` } }).catch(() => {});
    });

    void this.audit?.log(userId, newStatus === 'approved' ? 'approve' : 'update', 'purchase_request', id, {
      after: { title: this.auditSubject(updated), status: newStatus },
      before: { status: pr.status },
      changes: ['status'],
      ...(newStatus === 'rejected' || newStatus === 'cancelled' ? { reason: note ?? null } : {}),
    });
    // Sent for approval: told / handed to the named approver only if they can decide it (owner,
    // 2026-12-01); otherwise as a PR with no approver named - the top tier, never the requester.
    const approverId = awaitsDecision(newStatus) ? await this.namedApproverWhoCanDecide(updated) : updated.approverId;
    await this.notifyStatusChange({ ...pr, approverId }, newStatus, userId, note, postStock);
    // Its Management task follows - straight to the task table, so this never comes back here.
    // The one path for the PR page, the Approval Center and the task itself.
    await this.taskLink?.onPrChanged({ ...updated, approverId } as PrTaskRow, { id: userId })
      .catch((e) => this.logger.warn(`PR ${id}: task not updated - ${(e as Error).message}`));
    return updated;
  }

  // ============================================================
  // The linked Management task (owner, 2026-11-30) - pr-task-link.rules.ts
  // ============================================================

  /**
   * Somebody is moving a PR's task. Closing it is the PR's approval decision, so it is made here
   * through changeStatus() - the same checks, activity row, notifications and task close as the PR
   * page - by an approver who did not raise the PR. Anything short of closing (start, waiting) is the
   * holder's own business on the task and the PR does not move.
   */
  async beforeTaskStatus(task: LinkedTaskRow, next: string, actor: LinkedTaskActor, note?: string | null): Promise<LinkedTaskRow | null> {
    const decision = prDecisionForTaskStatus(next);
    if (!decision || !task.sourceId) return null;
    const pr = await this.prisma.purchaseRequest.findUnique({ where: { id: task.sourceId } });
    if (!pr) return null; // the PR is gone; the task is just a task now
    if (!awaitsDecision(pr.status)) {
      const step = prTaskStep(pr.status);
      // Already decided the same way: closing the task only brings it into line.
      if (step.kind === 'close' && step.to === next) {
        return ((await this.taskLink?.onPrChanged(pr as PrTaskRow, actor)) ?? null) as LinkedTaskRow | null;
      }
      if (pr.status === 'draft') {
        throw new BadRequestException(`PR ${pr.prNumber} has not been submitted yet - submit it on the PR page first`);
      }
      throw new BadRequestException(`PR ${pr.prNumber} was already ${pr.status.replace(/_/g, ' ')}, so its task cannot be ${next === 'done' ? 'completed' : 'cancelled'}`);
    }
    // the PR page's own check (decisionRefusal), with the shared rule's words (owner, 2026-12-01)
    const refusal = await this.decisionRefusal(actor, pr, decision);
    if (refusal) throw new ForbiddenException(refusal);
    await this.changeStatus(pr.id, actor.id, actor.activeRole ?? actor.role ?? '', decision, note ?? undefined, actor);
    return this.prisma.task.findUnique({ where: { id: task.id } }) as Promise<LinkedTaskRow | null>;
  }

  /** What the task page shows about its PR. */
  async describeForTask(task: LinkedTaskRow, viewer: LinkedTaskActor): Promise<TaskSourceView | null> {
    if (!task.sourceId) return null;
    const pr = await this.prisma.purchaseRequest.findUnique({
      where: { id: task.sourceId }, include: { approver: { select: { name: true } } },
    });
    if (!pr) return null;
    const requester = await this.requesterOf(pr.createdById);
    const named = await this.namedApproverWhoCanDecide(pr);
    return {
      type: PR_TASK_SOURCE, id: pr.id, label: 'Purchase request', title: `${pr.prNumber} ${pr.title}`,
      status: sourceStatusFor(pr.status), path: prPath(pr.id),
      canDecide: canDecidePrFromTask(viewer, pr, requester),
      // the named approver only if they can decide it; a manager's own PR goes to ANOTHER manager
      decider: (named && pr.approver?.name) || (personTier(requester) === 3 ? 'another manager' : 'a manager'),
      decisionNote: pr.status === 'rejected' ? pr.rejectReason ?? null : pr.status === 'cancelled' ? pr.cancelReason ?? null : null,
      // PR files live in their own table, shown on the PR page
      filesEntity: null,
    };
  }

  /** Of these tasks, the ones whose PR waits for approval and which this person may decide. */
  async closableBy(tasks: LinkedTaskRow[], viewer: LinkedTaskActor): Promise<Set<string>> {
    const ids = tasks.map((t) => t.sourceId).filter(Boolean) as string[];
    if (!ids.length) return new Set();
    const prs = await this.prisma.purchaseRequest.findMany({
      where: { id: { in: ids }, status: { in: ['submitted', 'waiting_approval'] } },
      select: { id: true, status: true, createdById: true },
    });
    const who = await this.people(prs.map((p) => p.createdById));
    const open = new Set(prs.filter((p) => canDecidePrFromTask(viewer, p, who.get(p.createdById) ?? { id: p.createdById })).map((p) => p.id));
    return new Set(tasks.filter((t) => t.sourceId && open.has(t.sourceId)).map((t) => t.id));
  }

  /**
   * Open the task for a PR raised before tasks were (nothing is backfilled). Its requester, its
   * approver, or anyone who may approve PRs - while it is still a draft or waiting for approval.
   */
  async createTaskFor(user: { id: string; role?: string | null; activeRole?: string | null; additionalRoles?: string[] }, id: string) {
    const pr = await this.prisma.purchaseRequest.findUnique({ where: { id } });
    if (!pr) throw new NotFoundException('PR not found');
    if (pr.createdById !== user.id && pr.approverId !== user.id && !canApprovePr(user)) {
      throw new ForbiddenException('Only the requester or an approver can open its task');
    }
    if (prTaskStep(pr.status).kind !== 'open') throw new BadRequestException(`This PR was already ${pr.status.replace(/_/g, ' ')}`);
    const task = await this.taskLink?.openForPr({ ...pr, approverId: await this.namedApproverWhoCanDecide(pr) } as PrTaskRow);
    if (!task) throw new BadRequestException('Nobody who acts on this PR has a staff record, so nobody can hold a task for it');
    return { id: task.id, title: task.title, status: task.status };
  }

  /**
   * Module 8 events for a PR status change: submitted → the approver (managers if none),
   * approved / rejected / received → the requester and the responsible person.
   * The ref carries the PR's previous updatedAt, so a double-click is one notification
   * while a genuine resubmission after a rejection is a new one.
   */
  private async notifyStatusChange(
    pr: { id: string; prNumber: string; title: string; status: string; createdById: string; responsibleId: string | null; approverId: string | null; updatedAt: Date },
    newStatus: PrStatus, actorUserId: string, note: string | undefined, postedStock: boolean,
  ) {
    const link = `/pr/${pr.id}`;
    const occurrence = refKey(pr.id, newStatus, pr.updatedAt.getTime());
    const event = prStatusEvent(pr.status, newStatus);
    const owners = async () => recipients([pr.createdById, ...(await this.outbox.userIdsForEmployees([pr.responsibleId]))], actorUserId);

    if (event === 'pr_submitted') {
      // no approver named (or one who cannot decide it): the top tier - minus the requester, who may
      // not approve their own PR (owner, 2026-12-01)
      const approvers = pr.approverId ? [pr.approverId] : (await this.outbox.managerUserIds()).filter((id) => id !== pr.createdById);
      await this.outbox.emit(event, recipients(approvers, actorUserId), {
        refId: occurrence, link, title: `PR ${pr.prNumber} submitted`, body: `${pr.title} is waiting for approval.`,
      });
    } else if (event === 'pr_approved') {
      await this.outbox.emit(event, await owners(), {
        refId: occurrence, link, title: `PR ${pr.prNumber} approved`, body: pr.title,
      });
    } else if (event === 'pr_rejected') {
      await this.outbox.emit(event, await owners(), {
        refId: occurrence, link, title: `PR ${pr.prNumber} rejected`, body: `${pr.title}\nReason: ${note ?? ''}`,
      });
    }
    if (postedStock) {
      await this.outbox.emit('stock_received', await owners(), {
        refId: refKey(pr.id, 'received'), link, title: `PR ${pr.prNumber} received into stock`, body: pr.title,
      });
    }
  }

  /** Turn each PR line with a location into a receive transaction through the inventory ledger. */
  private async postReceipts(prId: string, userId: string, userRole: string, items: { id: string; stockLocationId: string | null; qty: unknown; name: string; itemCode?: string | null }[]) {
    const plan = planReceipts(items.map((i) => ({ itemId: i.id, stockLocationId: i.stockLocationId, qty: Number(i.qty) })));
    const actor = await this.inventory.actorOf({ id: userId, role: userRole });
    for (const line of plan.postable) {
      const item = items.find((i) => i.id === line.prItemId)!;
      // The line's own item code names the stock item when it is a stock code. Otherwise (no code,
      // or a supplier's part number) the old rule: the free-text name matches a code or a name.
      const posm = (item.itemCode
        ? await this.prisma.posmItem.findFirst({ where: { code: item.itemCode }, select: { id: true } })
        : null)
        ?? await this.prisma.posmItem.findFirst({ where: { OR: [{ code: item.name }, { name: item.name }] }, select: { id: true } });
      if (!posm) { plan.skipped.push({ prItemId: line.prItemId, reason: 'no matching stock item' }); continue; }
      await this.inventory.post(actor, {
        itemId: posm.id, locationId: line.stockLocationId, type: 'receive', qty: line.qty,
        refType: 'pr', refId: prId, note: `Received from ${prId}`,
      }, { skipPermission: true });
    }
    if (plan.skipped.length) {
      await this.prisma.prActivity.create({
        data: { prId, userId, action: 'edit', note: `${plan.skipped.length} line(s) not added to stock (no location / no matching item / qty)` },
      }).catch(() => {});
    }
  }

  async addComment(prId: string, userId: string, message: string) {
    const [comment] = await Promise.all([
      this.prisma.prComment.create({
        data: { prId, userId, message },
        include: { user: { select: { id: true, name: true } } },
      }),
      this.prisma.prActivity.create({
        data: { prId, userId, action: 'comment', note: message.slice(0, 100) },
      }),
    ]);
    // FR08 "notify on ... replies". A comment on a PR used to reach nobody: it was written into
    // the thread and the activity log, and whoever needed to read it had to happen to open the
    // PR again. The requester, the responsible person and the approver hear about it; the person
    // who wrote it does not.
    await this.notifyComment(prId, userId, message).catch(() => {});
    return comment;
  }

  private async notifyComment(prId: string, actorUserId: string, message: string) {
    const pr = await this.prisma.purchaseRequest.findUnique({
      where: { id: prId },
      select: { id: true, prNumber: true, title: true, createdById: true, responsibleId: true, approverId: true },
    });
    if (!pr) return;
    const to = recipients(
      [pr.createdById, pr.approverId, ...(await this.outbox.userIdsForEmployees([pr.responsibleId]))].filter(Boolean) as string[],
      actorUserId,
    );
    if (!to.length) return;
    await this.outbox.emit('pr_comment', to, {
      // The comment's own moment, so a second comment is a second notification while a retry of
      // the same one is not.
      refId: refKey(pr.id, 'comment', Date.now()),
      link: `/pr/${pr.id}`,
      title: `New comment on PR ${pr.prNumber}`,
      body: `${pr.title}
${message.slice(0, 200)}`,
    });
  }

  async toggleChecklist(prId: string, checklistId: string, userId: string, isDone: boolean) {
    return this.prisma.prChecklist.update({
      where: { id: checklistId },
      data: { isDone, doneAt: isDone ? new Date() : null, doneById: isDone ? userId : null },
    });
  }

  async addItem(prId: string, userId: string, data: PrItemInput) {
    // Only the line's own columns: the body used to be spread in whole, so a "prId" in it put the
    // line on another request.
    const row = itemRow(data);
    if (!row.name) throw new BadRequestException('Enter the item name');
    if (!(Number(row.qty) > 0)) throw new BadRequestException(`Enter a quantity greater than 0 for "${row.name}"`);
    const [item] = await Promise.all([
      this.prisma.prItem.create({ data: { ...(row as object), prId } as never }),
      this.prisma.prActivity.create({ data: { prId, userId, action: 'edit', note: `Item added: ${data.name}` } }),
    ]);
    return item;
  }

  async removeItem(prId: string, itemId: string, userId: string) {
    const item = await this.prisma.prItem.findFirstOrThrow({ where: { id: itemId, prId } });
    await Promise.all([
      this.prisma.prItem.delete({ where: { id: itemId } }),
      this.prisma.prActivity.create({ data: { prId, userId, action: 'edit', note: `Item removed: ${item.name}` } }),
    ]);
    return { ok: true };
  }

  async addAttachment(prId: string, userId: string, data: { fileName: string; fileUrl: string; fileSize?: number; mimeType?: string }) {
    const [att] = await Promise.all([
      this.prisma.prAttachment.create({ data: { prId, uploadedById: userId, ...data } }),
      this.prisma.prActivity.create({ data: { prId, userId, action: 'attachment', note: `Uploaded: ${data.fileName}` } }),
    ]);
    return att;
  }

  async deleteAttachment(prId: string, attId: string, userId: string, userRole: string) {
    const att = await this.prisma.prAttachment.findFirstOrThrow({ where: { id: attId, prId } });
    if (att.uploadedById !== userId && !['manager', 'super_admin', 'admin'].includes(userRole)) throw new ForbiddenException();
    await this.prisma.prAttachment.delete({ where: { id: attId } });
    return { ok: true };
  }

  // ============================================================
  // Dashboard stats
  // ============================================================

  async dashboard(userRole: string, userId: string) {
    const where: Record<string, unknown> = {};
    if (userRole === 'sales') {
      where.OR = [{ createdById: userId }, { responsible: { userId } }];
    }

    /**
     * Bangkok's day (2026-11-28). `dueDate` is a `@db.Date`, so it is compared with today's date
     * key: `lt: new Date()` made a PR overdue on its own due date, from the first second of it.
     * `closedAt` is a timestamp, compared with the instant today began in Bangkok — server-local
     * midnight is UTC on Cloud Run, which dropped what was closed between 00:00 and 06:59.
     */
    const today = businessDay();
    const [total, open, overdue, completedToday, byStatus, byPriority, byDepartment, byResponsible, avgClosingDays] =
      await Promise.all([
        this.prisma.purchaseRequest.count({ where }),
        this.prisma.purchaseRequest.count({ where: { ...where, status: { in: OPEN_STATUSES } } }),
        this.prisma.purchaseRequest.count({ where: { ...where, status: { in: OPEN_STATUSES }, dueDate: { lt: today.dateKey } } }),
        this.prisma.purchaseRequest.count({ where: { ...where, status: 'completed', closedAt: { gte: today.start } } }),
        this.prisma.purchaseRequest.groupBy({ by: ['status'], where, _count: { _all: true } }),
        this.prisma.purchaseRequest.groupBy({ by: ['priority'], where, _count: { _all: true } }),
        this.prisma.purchaseRequest.groupBy({ by: ['department'], where, _count: { _all: true }, orderBy: { _count: { id: 'desc' } }, take: 10 }),
        this.prisma.purchaseRequest.groupBy({ by: ['responsibleId'], where: { ...where, responsibleId: { not: null } }, _count: { _all: true }, orderBy: { _count: { id: 'desc' } }, take: 10 }),
        this.prisma.$queryRaw<[{ avg_days: number }]>`
          SELECT ROUND(AVG(EXTRACT(EPOCH FROM (closed_at - created_at)) / 86400), 1) as avg_days
          FROM purchase_requests
          WHERE status = 'completed' AND closed_at IS NOT NULL
        `,
      ]);

    // Enrich responsible by name
    const respIds = byResponsible.map((r) => r.responsibleId).filter(Boolean) as string[];
    const emps = respIds.length
      ? await this.prisma.employee.findMany({ where: { id: { in: respIds } }, select: { id: true, name: true } })
      : [];
    const empMap = new Map(emps.map((e) => [e.id, e.name]));

    return {
      total,
      open,
      overdue,
      completedToday,
      avgClosingDays: Number(avgClosingDays[0]?.avg_days ?? 0),
      byStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all })),
      byPriority: byPriority.map((r) => ({ priority: r.priority, count: r._count._all })),
      byDepartment: byDepartment.map((r) => ({ department: r.department, count: r._count._all })),
      byResponsible: byResponsible.map((r) => ({ name: empMap.get(r.responsibleId ?? '') ?? r.responsibleId, count: r._count._all })),
    };
  }

  // ============================================================
  // Notification helpers
  // ============================================================

  /** PR ที่เปิดอยู่ และยังไม่ปิด — จัดกลุ่มตามผู้รับผิดชอบ */
  async getOpenPrsByEmployee() {
    const prs = await this.prisma.purchaseRequest.findMany({
      where: { status: { in: OPEN_STATUSES } },
      include: {
        responsible: { select: { id: true, name: true, lineUserId: true, userId: true, teamId: true } },
        createdBy: { select: { id: true, name: true } },
      },
    });
    const map = new Map<string, { employeeId: string; name: string; lineUserId: string | null; userId: string | null; teamId: string | null; prs: { prNumber: string; daysOpen: number; dueDate: Date | null }[] }>();
    const now = Date.now();
    for (const pr of prs) {
      if (!pr.responsible) continue;
      const key = pr.responsible.id;
      const entry = map.get(key) ?? { employeeId: key, name: pr.responsible.name, lineUserId: pr.responsible.lineUserId, userId: pr.responsible.userId, teamId: pr.responsible.teamId, prs: [] };
      entry.prs.push({ prNumber: pr.prNumber, daysOpen: Math.floor((now - pr.createdAt.getTime()) / 86400000), dueDate: pr.dueDate });
      map.set(key, entry);
    }
    return [...map.values()];
  }

  // ============================================================
  // Export CSV
  // ============================================================

  async exportData(filters: { status?: string; from?: string; to?: string }) {
    const where: Record<string, unknown> = {};
    if (filters.status) where.status = filters.status;
    const created = businessInstants(dayRangeFilter(filters.from, filters.to)); // timestamp, Bangkok day
    if (created) where.createdAt = created;
    const rows = await this.prisma.purchaseRequest.findMany({
      where,
      include: {
        createdBy: { select: { name: true } },
        responsible: { select: { name: true } },
        approver: { select: { name: true } },
        _count: { select: { items: true, attachments: true } },
        items: { select: { name: true, qty: true, itemCode: true }, orderBy: { id: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
    });
    // the CSV carries the same columns as the list, worked out the same way
    return this.withListColumns(rows);
  }

  private _include() {
    return {
      createdBy: { select: { id: true, name: true } },
      responsible: { select: { id: true, name: true, code: true, lineUserId: true, userId: true } },
      approver: { select: { id: true, name: true } },
      items: true,
      comments: {
        include: { user: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'asc' as const },
      },
      activities: {
        include: { user: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'asc' as const },
      },
      checklists: { orderBy: { sortOrder: 'asc' as const } },
      attachments: true,
    };
  }
}
