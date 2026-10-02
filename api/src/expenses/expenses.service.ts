import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OutboxService } from '../notification-outbox/outbox.service';
import { recipients, refKey } from '../notification-outbox/emit.rules';
import { decisionError, editError, expenseEvent, isExpenseManager, parseAmount } from './expenses.rules';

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
  ) {}

  private async employeeUserIds(employeeId: string | null | undefined): Promise<string[]> {
    return this.outbox.userIdsForEmployees([employeeId]);
  }

  /** Raising an expense tells the people who can approve it. */
  async create(actor: ExpenseActor, dto: {
    employeeId?: string; visitPlanId?: string; date?: string; category?: string;
    amount?: number | string; description?: string;
  }) {
    const employeeId = isExpenseManager(actor.role) ? (dto.employeeId ?? actor.employeeId) : actor.employeeId;
    if (!employeeId) throw new BadRequestException('This account has no staff profile, so it cannot raise an expense');
    const { value: amount, error } = parseAmount(dto.amount);
    if (error) throw new BadRequestException(error);

    const expense = await this.db.expenseReport.create({
      data: {
        employeeId,
        visitPlanId: dto.visitPlanId || null,
        date: dto.date ? new Date(dto.date) : new Date(),
        category: dto.category || 'other',
        amount: amount as number,
        description: dto.description || null,
        // status / approvedById / approvedAt are never taken from the request: a decision is made
        // through decide() alone.
      },
      include: { employee: { select: { name: true } } },
    });

    await this.notifySubmitted(expense, actor.userId).catch(() => undefined);
    return expense;
  }

  async update(actor: ExpenseActor, id: string, dto: {
    visitPlanId?: string; date?: string; category?: string; amount?: number | string; description?: string;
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
    if (dto.amount !== undefined) {
      const { value, error } = parseAmount(dto.amount);
      if (error) throw new BadRequestException(error);
      data.amount = value as number;
    }
    return this.db.expenseReport.update({ where: { id }, data });
  }

  /** The receipt. Stored privately, so the path is only ever reachable through the download proxy. */
  async attachReceipt(actor: ExpenseActor, id: string, path: string) {
    const before = await this.db.expenseReport.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Expense not found');
    const err = editError(actor.role, before.employeeId, actor.employeeId, before.status);
    if (err) throw new ForbiddenException(err);
    return this.db.expenseReport.update({ where: { id }, data: { receiptUrl: path } });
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
    const err = decisionError(actor.role, before.status, action);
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

    const owners = recipients(await this.employeeUserIds(updated.employeeId), actor.userId);
    const money = `฿${Number(updated.amount).toLocaleString()}`;
    await this.outbox.emit(expenseEvent(action), owners, {
      refId: refKey(updated.id, updated.status, updated.updatedAt.getTime()),
      link: '/expenses',
      title: `Expense ${updated.status}: ${money}`,
      body: `${updated.category}${updated.description ? ` — ${updated.description}` : ''}` +
        (action === 'reject' && note ? `\nReason: ${note}` : ''),
    }).catch(() => undefined);

    return updated;
  }

  private async notifySubmitted(
    expense: { id: string; amount: unknown; category: string; description: string | null; createdAt: Date; employee?: { name: string } | null },
    actorUserId: string,
  ) {
    const approvers = recipients(await this.outbox.managerUserIds(), actorUserId);
    if (!approvers.length) return;
    const money = `฿${Number(expense.amount).toLocaleString()}`;
    await this.outbox.emit('expense_submitted', approvers, {
      refId: refKey(expense.id, 'submitted', expense.createdAt.getTime()),
      link: '/approvals',
      title: `Expense waiting for approval: ${money}`,
      body: `${expense.employee?.name ?? 'A staff member'} — ${expense.category}` +
        (expense.description ? ` — ${expense.description}` : ''),
    });
  }
}
