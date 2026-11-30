import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { OutboxService } from '../notification-outbox/outbox.service';
import { recipients, refKey } from '../notification-outbox/emit.rules';
import {
  ExpenseDecisionAction, decisionError, editError, expenseEvent, isExpenseManager, isRevision,
  parseAmount, parseCurrency, submitError,
} from './expenses.rules';

export interface ExpenseActor {
  userId: string;
  role?: string | null;
  employeeId?: string | null;
}

/**
 * Expenses (owner, 2026-10-02).
 *
 * The decision lives here, not in the two controllers that offer it — the Expenses page and the
 * Approval Centre both decide the same expense, and before this only the Expenses page wrote the
 * reason while neither told anybody. One place now, so a decision always notifies.
 */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly db: PrismaService,
    private readonly outbox: OutboxService,
    // Optional and last: tests build this service positionally without it.
    @Optional() private readonly audit?: AuditService,
  ) {}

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

    return rows.map((r) => ({
      ...r,
      agencyName: r.agencyId ? aMap.get(r.agencyId) ?? null : null,
      departmentName: r.departmentId ? dMap.get(r.departmentId) ?? null : null,
      approverName: r.approverId ? uMap.get(r.approverId) ?? null : null,
    }));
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
    return updated;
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
    const err = decisionError(actor.role, before.status, action, {
      approverId: before.approverId, userId: actor.userId,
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

    return updated;
  }

  /** ฿ only for baht; any other currency is printed as its code, never as the wrong symbol. */
  private money(amount: unknown, currency?: string | null): string {
    const n = Number(amount).toLocaleString();
    const c = (currency ?? 'THB').toUpperCase();
    return c === 'THB' ? `฿${n}` : `${n} ${c}`;
  }

  private async notifySubmitted(
    expense: {
      id: string; amount: unknown; category: string; description: string | null; createdAt: Date;
      currency?: string | null; approverId?: string | null; employee?: { name: string } | null;
    },
    actorUserId: string,
  ) {
    // A named approver is told instead of every manager. Naming one and then telling everybody
    // means nobody is responsible for looking, which is the state this requirement was asked for.
    const pool = expense.approverId ? [expense.approverId] : await this.outbox.managerUserIds();
    const approvers = recipients(pool, actorUserId);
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
