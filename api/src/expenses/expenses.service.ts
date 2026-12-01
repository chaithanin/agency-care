import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { OutboxService } from '../notification-outbox/outbox.service';
import { recipients, refKey } from '../notification-outbox/emit.rules';
import { effectiveRole } from '../common/role-access';
import { LinkedTaskActor, LinkedTaskRow, LinkedTaskService, TaskSourceView } from '../task-link/linked-task.service';
import {
  ExpenseDecisionAction, claimDecisionError, editError, eligibleApprover, expenseEvent, isExpenseManager, isRevision,
  namedApproverError, parseAmount, parseCurrency, submitError,
} from './expenses.rules';
import { claimApprovers, loadClaimParties, loadParties, loadTopTier } from './expense-parties';
import {
  EXPENSE_TASK_SOURCE, decisionForTaskStatus, expenseClaimPath, expenseMoney, mayDecideClaim, taskStatusForDecision,
} from './expense-task-link.rules';
import { ExpenseTaskLinkService } from './expense-task-link.service';

export interface ExpenseActor {
  userId: string;
  /** the role this door reads for "approves expenses at all" */
  role?: string | null;
  employeeId?: string | null;
  /** every other role the person holds - read by the rank rule only (owner, 2026-12-01) */
  activeRole?: string | null;
  additionalRoles?: readonly string[] | null;
}

/** The person deciding, with every role they hold, for the rank rule. */
const deciderOf = (a: ExpenseActor) => ({
  id: a.userId, role: a.role ?? null, activeRole: a.activeRole ?? null, additionalRoles: a.additionalRoles ?? [],
});

/**
 * Expenses (owner, 2026-10-02).
 *
 * The decision lives here, not in the two controllers that offer it — the Expenses page and the
 * Approval Centre both decide the same expense, and before this only the Expenses page wrote the
 * reason while neither told anybody. One place now, so a decision always notifies.
 */
@Injectable()
export class ExpensesService implements OnModuleInit {
  private readonly logger = new Logger(ExpensesService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly outbox: OutboxService,
    // Optional and last: tests build this service positionally without it.
    @Optional() private readonly audit?: AuditService,
    // The Management task each submitted claim opens (owner, 2026-11-30). After `audit` and
    // optional-chained: the older specs build this service positionally without them.
    @Optional() private readonly link?: ExpenseTaskLinkService,
    @Optional() private readonly linked?: LinkedTaskService,
  ) {}

  /** The task side asks this service before it closes a claim's task (expense-task-link.rules.ts). */
  onModuleInit() {
    this.linked?.register(EXPENSE_TASK_SOURCE, {
      beforeTaskStatus: (task, next, actor, opts) => this.beforeTaskStatus(task, next, actor, opts.note),
      describe: (task, viewer) => this.describeForTask(task, viewer),
      closableBy: (tasks, viewer) => this.closableBy(tasks, viewer),
    });
  }

  /**
   * The company-wide History drawer reads the audit log (owner, 2026-11-30: "who edited
   * information or added new information"). `expenseDecision` stays the claim's own approval
   * trail; this is the same event in the shared running list. Fire-and-forget, never fails the
   * action - AuditService swallows its own errors.
   */
  private audited(
    actor: ExpenseActor, action: 'create' | 'update' | 'delete' | 'approve', id: string,
    row: { amount?: unknown; currency?: string | null; employee?: { name?: string | null } | null } | null,
    extra: Record<string, unknown> = {},
  ) {
    const who = row?.employee?.name ?? null;
    const money = row && row.amount !== undefined && row.amount !== null ? this.money(row.amount, row.currency) : null;
    void this.audit?.log(actor.userId, action, 'expense', id, {
      after: { name: [who, money].filter(Boolean).join(' ') || null },
      ...extra,
    });
  }

  private async employeeUserIds(employeeId: string | null | undefined): Promise<string[]> {
    return this.outbox.userIdsForEmployees([employeeId]);
  }

  /**
   * The list, with the FR25 names resolved beside their ids.
   *
   * `agencyId`, `departmentId` and `approverId` are plain columns with no foreign key — a removed
   * agency must not take a financial record with it — so the names are looked up here, three
   * queries however many rows there are, and arrive as `null` when nothing carries that id any
   * more. The page then shows the id rather than an empty cell.
   */
  async list(actor: ExpenseActor, q: {
    employeeId?: string; status?: string; agencyId?: string; departmentId?: string; approverId?: string;
    where?: Record<string, unknown>;
  }) {
    // Sales see their own; everyone else may ask for one person or all.
    const empId = isExpenseManager(actor.role) ? q.employeeId : actor.employeeId;
    const rows = await this.db.expenseReport.findMany({
      where: {
        ...(empId ? { employeeId: empId } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.agencyId ? { agencyId: q.agencyId } : {}),
        ...(q.departmentId ? { departmentId: q.departmentId } : {}),
        ...(q.approverId ? { approverId: q.approverId } : {}),
        ...(q.where ?? {}),
      },
      include: {
        employee: { select: { id: true, name: true, code: true } },
        approvedBy: { select: { id: true, name: true } },
      },
      orderBy: { date: 'desc' },
    });

    const ids = (field: 'agencyId' | 'departmentId' | 'approverId') =>
      [...new Set(rows.map((r) => r[field]).filter(Boolean) as string[])];
    const agencyIds = ids('agencyId');
    const deptIds = ids('departmentId');
    const approverIds = ids('approverId');

    const [agencies, departments, approvers] = await Promise.all([
      agencyIds.length
        ? this.db.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }).catch(() => [])
        : Promise.resolve([] as { id: string; name: string }[]),
      deptIds.length
        ? this.db.department.findMany({ where: { id: { in: deptIds } }, select: { id: true, name: true } }).catch(() => [])
        : Promise.resolve([] as { id: string; name: string }[]),
      approverIds.length
        ? this.db.user.findMany({ where: { id: { in: approverIds } }, select: { id: true, name: true } }).catch(() => [])
        : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    const aMap = new Map(agencies.map((a) => [a.id, a.name]));
    const dMap = new Map(departments.map((d) => [d.id, d.name]));
    const uMap = new Map(approvers.map((u) => [u.id, u.name]));

    // the Management task each claim opened, if any - one query for the page (owner, 2026-11-30)
    const tasks = (await this.link?.tasksOf(rows.map((r) => r.id)).catch(() => null)) ?? new Map();
    // Approve / Reject only where the server would accept them (owner, 2026-12-01: who over whom)
    const decidable = await this.decidableIds(actor, rows);

    return rows.map((r) => ({
      ...r,
      agencyName: r.agencyId ? aMap.get(r.agencyId) ?? null : null,
      departmentName: r.departmentId ? dMap.get(r.departmentId) ?? null : null,
      approverName: r.approverId ? uMap.get(r.approverId) ?? null : null,
      linkedTask: tasks.get(r.id) ?? null,
      canDecide: decidable.has(r.id),
    }));
  }

  /**
   * Of these claims, the ones this person may decide through THIS door (`actor.role` is the role the
   * door reads) - the decision's own rule, so a button is never offered that the server refuses.
   * Used by the Expenses list and the Approval Center queue.
   */
  async decidableIds(
    actor: ExpenseActor,
    claims: { id: string; status: string; employeeId: string; approverId?: string | null }[],
  ): Promise<Set<string>> {
    const open = claims.filter((c) => c.status === 'pending');
    if (!open.length || !isExpenseManager(actor.role)) return new Set();
    const partiesOf = await loadClaimParties(this.db, open);
    const decider = deciderOf(actor);
    return new Set(open.filter((c) => claimDecisionError({
      role: actor.role, decider, claim: c, action: 'approve', parties: partiesOf(c),
    }) === null).map((c) => c.id));
  }

  /**
   * A named approver must be someone who may decide a claim for this claimant (owner, 2026-12-01):
   * never the claimant, never someone too junior. Refused before anything is written.
   */
  private async assertNamedApprover(employeeId: string, approverId: string | null | undefined) {
    if (!approverId) return;
    const parties = await loadParties(this.db, { employeeId, approverId });
    const err = namedApproverError(parties.named, parties.requester);
    if (err) throw new BadRequestException(err);
  }

  /**
   * Raising an expense tells the people who can approve it — unless it is saved as a draft, which
   * tells nobody. A draft is a claim the filer has not finished, and interrupting an approver about
   * one is how an approver learns to stop looking (FR25, assumption 1).
   */
  async create(actor: ExpenseActor, dto: {
    employeeId?: string; visitPlanId?: string; date?: string; category?: string;
    amount?: number | string; description?: string;
    agencyId?: string; purpose?: string; departmentId?: string; currency?: string; approverId?: string;
    draft?: boolean;
  }) {
    const employeeId = isExpenseManager(actor.role) ? (dto.employeeId ?? actor.employeeId) : actor.employeeId;
    if (!employeeId) throw new BadRequestException('This account has no staff profile, so it cannot raise an expense');
    const { value: amount, error } = parseAmount(dto.amount);
    if (error) throw new BadRequestException(error);
    const { value: currency, error: ccyError } = parseCurrency(dto.currency);
    if (ccyError) throw new BadRequestException(ccyError);

    await this.assertNamedApprover(employeeId, dto.approverId);

    const draft = dto.draft === true;
    const expense = await this.db.expenseReport.create({
      data: {
        employeeId,
        visitPlanId: dto.visitPlanId || null,
        date: dto.date ? new Date(dto.date) : new Date(),
        category: dto.category || 'other',
        amount: amount as number,
        description: dto.description || null,
        agencyId: dto.agencyId || null,
        purpose: dto.purpose || null,
        departmentId: dto.departmentId || null,
        currency,
        approverId: dto.approverId || null,
        status: draft ? 'draft' : 'pending',
        submittedAt: draft ? null : new Date(),
        // approvedById / approvedAt are never taken from the request: a decision is made through
        // decide() alone.
      },
      include: { employee: { select: { name: true } } },
    });

    this.audited(actor, 'create', expense.id, expense, { note: draft ? 'saved as a draft' : 'submitted' });
    if (draft) return expense;
    await this.logDecision(expense.id, 'submit', actor.userId, null, expense.amount, 'pending');
    await this.notifySubmitted(expense, actor.userId).catch(() => undefined);
    await this.openTask(expense, actor.userId);
    return expense;
  }

  /**
   * Draft → submitted (FR25). The attachment check lives here rather than on save, because a photo
   * usually arrives after the figure does, and refusing to SAVE a claim without one would push
   * people back to writing the figure on paper.
   */
  async submit(actor: ExpenseActor, id: string) {
    const before = await this.db.expenseReport.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Expense not found');

    const attachments = await this.evidenceCount(before.id, before.receiptUrl);
    const err = submitError({
      role: actor.role,
      ownerEmployeeId: before.employeeId,
      userEmployeeId: actor.employeeId,
      status: before.status,
      attachments,
      category: before.category,
    });
    if (err) throw new ForbiddenException(err);

    const updated = await this.db.expenseReport.update({
      where: { id },
      data: { status: 'pending', submittedAt: new Date() },
      include: { employee: { select: { name: true } } },
    });
    await this.logDecision(id, 'submit', actor.userId, null, updated.amount, 'pending');
    this.audited(actor, 'update', id, updated, { note: 'submitted' });
    await this.notifySubmitted(updated, actor.userId).catch(() => undefined);
    await this.openTask(updated, actor.userId);
    return updated;
  }

  /**
   * The Management task of a claim just sent for approval (owner, 2026-11-30). Silent - the
   * approvers were just told - and never the reason a claim fails to save.
   */
  private async openTask(e: Parameters<ExpenseTaskLinkService['openExpenseTask']>[0], senderId: string) {
    await this.link?.openExpenseTask(e, senderId)
      .catch((err) => this.logger.warn(`expense ${e.id}: task not created - ${(err as Error).message}`));
  }

  /** Everything an approver can look at: the receipt field plus the shared file box. */
  private async evidenceCount(expenseId: string, receiptUrl: string | null): Promise<number> {
    // `?.` because a bare unit test hands this service a database double with only the models that
    // test needs, and counting evidence must never be the reason a submit cannot be tested.
    const files = (await this.db.attachment
      ?.count({ where: { entity: 'expense', entityId: expenseId } })
      .catch(() => 0)) ?? 0;
    return files + (receiptUrl ? 1 : 0);
  }

  /**
   * One row of approval history. Never fails the action it describes: a claim that was approved
   * but whose history row did not save is a reporting problem, while a refused approval over a
   * logging failure is somebody's afternoon.
   */
  private async logDecision(
    expenseId: string,
    action: ExpenseDecisionAction,
    byId: string | null,
    note: string | null,
    amountAt: unknown,
    statusAfter: string,
  ) {
    // `?.` for the same reason as `evidenceCount`: a history row is worth less than the action it
    // describes, so neither a database error nor a test double without this model may break one.
    await this.db.expenseDecision?.create({
      data: {
        expenseId,
        action,
        byId: byId || null,
        note: note || null,
        amountAt: amountAt === null || amountAt === undefined ? null : (amountAt as never),
        statusAfter,
      },
    }).catch(() => undefined);
  }

  /** The approval history of one claim, oldest first — it reads as a story that way. */
  async history(actor: ExpenseActor, id: string) {
    const e = await this.db.expenseReport.findUnique({ where: { id }, select: { employeeId: true } });
    if (!e) throw new NotFoundException('Expense not found');
    const mine = !!actor.employeeId && actor.employeeId === e.employeeId;
    if (!isExpenseManager(actor.role) && !mine) throw new ForbiddenException('Not your expense');
    return this.db.expenseDecision.findMany({
      where: { expenseId: id },
      orderBy: { createdAt: 'asc' },
    });
  }

  /**
   * Deleting a claim, which until now anyone signed in could do to any id.
   *
   * `DELETE /expenses/:id` went straight to `prisma.expenseReport.delete` from the controller: no
   * actor, no ownership check, no status check — on a controller whose only guard is
   * `JwtAuthGuard`. Beside it, `update` has always refused to let a seller touch their own claim
   * once it was approved or rejected. So the weaker of two rules decided the stronger question:
   * you could not CHANGE an approved claim, and could DESTROY it.
   *
   * It destroys more than the row. `ExpenseDecision.expense` is `onDelete: Cascade`, so the
   * approval history goes with it — the record of who approved what, for how much.
   *
   * Two rules now, and both are the shared ones:
   *   - `editError` for who: your own, or an expense manager's to manage.
   *   - and a decided claim cannot be deleted AT ALL. `update` turns a change to a decided claim
   *     into a logged revision precisely so an approved amount cannot move without a trace;
   *     deleting it leaves no trace to write on. Revise it instead.
   *
   * That second rule takes a power admins technically had, which is worth saying out loud — but
   * they had it because nothing checked, not because anyone decided they should.
   */
  async remove(actor: ExpenseActor, id: string) {
    const before = await this.db.expenseReport.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Expense not found');

    const err = editError(actor.role, before.employeeId, actor.employeeId, before.status);
    if (err) throw new ForbiddenException(err);

    if (isRevision(before.status)) {
      throw new ForbiddenException(
        `This expense was already ${before.status}. Deleting it would take its approval history `
        + 'with it — change the amount or details instead, which is recorded as a revision.',
      );
    }

    const gone = await this.db.expenseReport.delete({ where: { id } });
    this.audited(actor, 'delete', id, before, { before: { status: before.status } });
    // Deleting a draft or a pending claim is how its owner withdraws it: its task is cancelled with it.
    await this.link?.onClaimRemoved(before, { id: actor.userId, name: await this.nameOf(actor.userId) })
      .catch((e) => this.logger.warn(`expense ${id}: task not cancelled - ${(e as Error).message}`));
    return gone;
  }

  async update(actor: ExpenseActor, id: string, dto: {
    visitPlanId?: string; date?: string; category?: string; amount?: number | string; description?: string;
    agencyId?: string; purpose?: string; departmentId?: string; currency?: string; approverId?: string;
  }) {
    const before = await this.db.expenseReport.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Expense not found');
    const err = editError(actor.role, before.employeeId, actor.employeeId, before.status);
    if (err) throw new ForbiddenException(err);
    if (dto.approverId && dto.approverId !== before.approverId) await this.assertNamedApprover(before.employeeId, dto.approverId);

    const data: Record<string, unknown> = {};
    if (dto.visitPlanId !== undefined) data.visitPlanId = dto.visitPlanId || null;
    if (dto.date !== undefined && dto.date) data.date = new Date(dto.date);
    if (dto.category !== undefined) data.category = dto.category || 'other';
    if (dto.description !== undefined) data.description = dto.description || null;
    if (dto.agencyId !== undefined) data.agencyId = dto.agencyId || null;
    if (dto.purpose !== undefined) data.purpose = dto.purpose || null;
    if (dto.departmentId !== undefined) data.departmentId = dto.departmentId || null;
    if (dto.approverId !== undefined) data.approverId = dto.approverId || null;
    if (dto.currency !== undefined) {
      const { value, error } = parseCurrency(dto.currency);
      if (error) throw new BadRequestException(error);
      data.currency = value;
    }
    if (dto.amount !== undefined) {
      const { value, error } = parseAmount(dto.amount);
      if (error) throw new BadRequestException(error);
      data.amount = value as number;
    }
    const updated = await this.db.expenseReport.update({ where: { id }, data });
    this.audited(actor, 'update', id, updated, { changes: Object.keys(data) });
    // Editing a DECIDED claim is a revision (assumption 3): the earlier approval stays exactly as
    // it was, and this row says what changed and what the amount became, so "approved ฿4,000"
    // cannot quietly turn into "approved ฿40,000".
    if (isRevision(before.status)) {
      const changed = Object.keys(data).join(', ') || 'nothing';
      await this.logDecision(
        id, 'revise', actor.userId,
        `Changed after being ${before.status}: ${changed}`,
        updated.amount, updated.status,
      );
    }
    // A pending claim's task follows a new approver or amount (expense-task-link.service.ts).
    if (updated.status === 'pending') {
      await this.link?.onClaimChanged(before, updated, { id: actor.userId, name: await this.nameOf(actor.userId) })
        .catch((e) => this.logger.warn(`expense ${id}: task not updated - ${(e as Error).message}`));
    }
    return updated;
  }

  /** The receipt. Stored privately, so the path is only ever reachable through the download proxy. */
  async attachReceipt(actor: ExpenseActor, id: string, path: string) {
    const before = await this.db.expenseReport.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Expense not found');
    const err = editError(actor.role, before.employeeId, actor.employeeId, before.status);
    if (err) throw new ForbiddenException(err);
    const updated = await this.db.expenseReport.update({ where: { id }, data: { receiptUrl: path } });
    // The path is private storage; the audit row records only that a receipt was attached.
    this.audited(actor, 'update', id, updated, { note: 'receipt attached' });
    return updated;
  }

  /** The stored path of a receipt, for the download proxy. Managers and the owner only. */
  async receiptPathOf(actor: ExpenseActor, id: string): Promise<string> {
    const e = await this.db.expenseReport.findUnique({ where: { id }, select: { receiptUrl: true, employeeId: true } });
    if (!e?.receiptUrl) throw new NotFoundException('This expense has no receipt');
    const mine = !!actor.employeeId && actor.employeeId === e.employeeId;
    if (!isExpenseManager(actor.role) && !mine) throw new ForbiddenException('Not your expense');
    return e.receiptUrl;
  }

  /**
   * Approve or reject. Both the Expenses page and the Approval Centre come through here, so the
   * reason is always written and the person who raised it is always told.
   */
  async decide(actor: ExpenseActor, id: string, action: 'approve' | 'reject', note?: string) {
    const before = await this.db.expenseReport.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Expense not found');
    // the role, the status, who over whom (the shared rank rule) and the named approver - one rule
    const err = claimDecisionError({
      role: actor.role, decider: deciderOf(actor), claim: before, action,
      parties: await loadParties(this.db, before),
    });
    if (err) throw new ForbiddenException(err);
    if (action === 'reject' && !note?.trim()) {
      throw new BadRequestException('Please give the reason this expense was rejected');
    }

    const updated = await this.db.expenseReport.update({
      where: { id },
      data: {
        status: action === 'approve' ? 'approved' : 'rejected',
        approvedById: actor.userId,
        approvedAt: new Date(),
        note: note?.trim() || before.note,
      },
      include: { employee: { select: { name: true } } },
    });

    await this.logDecision(id, action, actor.userId, note?.trim() || null, updated.amount, updated.status);
    this.audited(actor, action === 'approve' ? 'approve' : 'update', id, updated,
      action === 'reject' ? { note: 'rejected', reason: note?.trim() || null } : {});

    const owners = recipients(await this.employeeUserIds(updated.employeeId), actor.userId);
    const money = this.money(updated.amount, updated.currency);
    await this.outbox.emit(expenseEvent(action), owners, {
      refId: refKey(updated.id, updated.status, updated.updatedAt.getTime()),
      link: '/expenses',
      title: `Expense ${updated.status}: ${money}`,
      body: `${updated.category}${updated.description ? ` — ${updated.description}` : ''}` +
        (action === 'reject' && note ? `\nReason: ${note}` : ''),
    }).catch(() => undefined);

    // Its Management task closes with it - straight to the task table, so this never comes back here.
    await this.link?.onClaimDecided(updated, { id: actor.userId, name: await this.nameOf(actor.userId) })
      .catch((e) => this.logger.warn(`expense ${id}: task not closed - ${(e as Error).message}`));

    return updated;
  }

  /**
   * Somebody is moving a claim's task. Closing it IS the claim's decision, so it is made here through
   * decide() - the expense rule decides who (claimDecisionError), exactly as on the Expenses page and in
   * the Approval Center. Anything short of closing (start, waiting) leaves the claim pending.
   */
  async beforeTaskStatus(task: LinkedTaskRow, next: string, actor: LinkedTaskActor, note?: string | null): Promise<LinkedTaskRow | null> {
    const action = decisionForTaskStatus(next);
    if (!action || !task.sourceId) return null;
    const e = await this.db.expenseReport.findUnique({ where: { id: task.sourceId } });
    if (!e) return null; // the claim is gone; the task is just a task now
    if (e.status !== 'pending') {
      // Already decided. Closing the task the same way only brings it into line; the other way is refused.
      if (taskStatusForDecision(e.status) === next) return (await this.link?.onClaimDecided(e, actor)) ?? null;
      throw new BadRequestException(`This expense was already ${e.status}, so its task cannot be ${next === 'done' ? 'completed' : 'cancelled'}`);
    }
    // the more privileged of the two roles, as the Approval Center reads it
    await this.decide({
      userId: actor.id, role: effectiveRole(actor), employeeId: null,
      activeRole: actor.activeRole ?? null, additionalRoles: actor.additionalRoles ?? [],
    }, e.id, action, note ?? undefined);
    return this.db.task.findUnique({ where: { id: task.id } });
  }

  /** What the task page shows about its claim. Not the receipt itself: a link to the claim, where it is. */
  async describeForTask(task: LinkedTaskRow, viewer: LinkedTaskActor): Promise<TaskSourceView | null> {
    if (!task.sourceId) return null;
    const e = await this.db.expenseReport.findUnique({
      where: { id: task.sourceId }, include: { employee: { select: { name: true, userId: true } } },
    });
    if (!e) return null;
    const parties = await loadParties(this.db, e);
    // a named approver who may not decide it (their own claim, or too junior) is not shown as the decider
    const namedStands = !!e.approverId && eligibleApprover(parties.named, parties.requester);
    const approver = e.approverId && namedStands ? await this.nameOf(e.approverId) : null;
    const decidedBy = e.approvedById ? await this.nameOf(e.approvedById) : null;
    const mine = !!e.employee?.userId && e.employee.userId === viewer.id;
    return {
      type: EXPENSE_TASK_SOURCE, id: e.id, label: 'Expense claim',
      title: `${expenseMoney(e.amount, e.currency)} ${e.category} - ${e.employee?.name ?? ''}`.trim(),
      status: e.status,
      path: expenseClaimPath(e.id),
      canDecide: mayDecideClaim(viewer, e, parties),
      decider: e.status === 'pending' ? (approver ?? 'any manager') : (decidedBy ?? approver),
      decisionNote: e.status === 'pending' ? null : e.note ?? null,
      // the claim's own file box, read where it lives - for its owner and the people who manage expenses
      filesEntity: mine || isExpenseManager(effectiveRole(viewer)) ? 'expense' : null,
    };
  }

  /** Of these tasks, the ones whose claim is still pending and this person may decide. */
  async closableBy(tasks: LinkedTaskRow[], viewer: LinkedTaskActor): Promise<Set<string>> {
    const ids = tasks.map((t) => t.sourceId).filter(Boolean) as string[];
    if (!ids.length) return new Set();
    const open = await this.db.expenseReport.findMany({
      where: { id: { in: ids }, status: 'pending' }, select: { id: true, status: true, approverId: true, employeeId: true },
    });
    if (!open.length) return new Set();
    const partiesOf = await loadClaimParties(this.db, open);
    const mayDecide = new Set(open.filter((e) => mayDecideClaim(viewer, e, partiesOf(e))).map((e) => e.id));
    return new Set(tasks.filter((t) => t.sourceId && mayDecide.has(t.sourceId)).map((t) => t.id));
  }

  /**
   * Open the task of a claim sent before tasks were (nothing is backfilled). Its owner, or someone
   * who may decide it - and only while it is still pending.
   */
  async createTaskFor(actor: ExpenseActor, id: string) {
    const e = await this.db.expenseReport.findUnique({ where: { id } });
    if (!e) throw new NotFoundException('Expense not found');
    const mine = !!actor.employeeId && actor.employeeId === e.employeeId;
    if (!mine && !mayDecideClaim(
      { id: actor.userId, role: actor.role, activeRole: actor.activeRole, additionalRoles: actor.additionalRoles },
      e, await loadParties(this.db, e),
    )) {
      throw new ForbiddenException('Only the owner of this expense or someone who may decide it can open its task');
    }
    if (e.status !== 'pending') {
      throw new BadRequestException(e.status === 'draft' ? 'Send this expense for approval first' : `This expense was already ${e.status}`);
    }
    if (!this.link) throw new BadRequestException('Tasks are not available');
    const task = await this.link.openExpenseTask(e, actor.userId);
    if (!task) throw new BadRequestException('Nobody who may decide this expense has a staff record, so nobody can hold a task for it');
    return { id: task.id, title: task.title, status: task.status };
  }

  private async nameOf(userId: string): Promise<string | null> {
    const u = await this.db.user?.findUnique({ where: { id: userId }, select: { name: true } }).catch(() => null);
    return u?.name ?? null;
  }

  /** ฿ only for baht; any other currency is printed as its code, never as the wrong symbol. */
  // (expense-task-link.rules.ts `expenseMoney` writes the same for the task title; fr25.spec pins this one)
  private money(amount: unknown, currency?: string | null): string {
    const n = Number(amount).toLocaleString();
    const c = (currency ?? 'THB').toUpperCase();
    return c === 'THB' ? `฿${n}` : `${n} ${c}`;
  }

  private async notifySubmitted(
    expense: {
      id: string; amount: unknown; category: string; description: string | null; createdAt: Date;
      currency?: string | null; approverId?: string | null; employeeId: string; employee?: { name: string } | null;
    },
    actorUserId: string,
  ) {
    // A named approver is told instead of every manager. Naming one and then telling everybody
    // means nobody is responsible for looking, which is the state this requirement was asked for.
    // Told only while they may decide it (owner, 2026-12-01) - otherwise every top-tier person the
    // rank rule lets decide it, never the claimant: a manager's claim goes to ANOTHER manager. The
    // same people the claim's task is given to (expense-task-link.rules.ts deciderLogins).
    const parties = await loadParties(this.db, expense);
    const pool = await loadTopTier(this.db);
    const approvers = recipients(claimApprovers(expense, { pool, parties, senderId: actorUserId }), actorUserId);
    if (!approvers.length) return;
    const money = this.money(expense.amount, expense.currency);
    await this.outbox.emit('expense_submitted', approvers, {
      refId: refKey(expense.id, 'submitted', expense.createdAt.getTime()),
      link: '/approvals',
      title: `Expense waiting for approval: ${money}`,
      body: `${expense.employee?.name ?? 'A staff member'} — ${expense.category}` +
        (expense.description ? ` — ${expense.description}` : ''),
    });
  }
}
