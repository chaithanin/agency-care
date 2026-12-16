import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RequestUser } from '../common/current-user.decorator';
import { assertCanSeeDeal, assertInternal, visibleDealWhere } from '../common/deal-visibility';
import {
  BuiltRow,
  DealPaymentStatus,
  PlanItem,
  ScheduleStatus,
  bangkokToday,
  buildSchedule,
  dealPaymentStatusOf,
  dayStart,
  fmtMoney,
  netPaid,
  paymentError,
  reversalError,
  round2,
  scheduleStatus,
  summarise,
} from './payment.rules';

/** One validated master-plan line, shaped exactly as the table stores it. */
type CleanItem = {
  seq: number;
  label: string;
  kind: string;
  amountType: string;
  amount: number | null;
  percent: number | null;
  dueBasis: string;
  dueOffsetDays: number;
  dueOffsetMonths: number;
  dueDate: Date | null;
  repeat: number;
  repeatEveryMonths: number;
  note: string | null;
};

/**
 * Phase 2 · Financial — customer payments on a deal.
 *
 * Three rules are enforced here and nowhere else, so the API is safe on its own:
 *   · what a row has been paid is the SUM of its transactions — no total is ever written;
 *   · nothing is ever deleted — money that goes back out is a reversal row with a reason;
 *   · a deal's plan is a SNAPSHOT — editing the master afterwards cannot reach a live contract.
 *
 * Agency deposits (AgencyDeposit / DepositTransaction, the /deposits page) are a different thing
 * entirely: money an agency places with the company. Nothing here reads or writes them.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private realtime: RealtimeGateway,
  ) {}

  /** Recording money is Finance's job — a manager or an administrator. Everyone else may look. */
  private assertFinance(user: RequestUser, what = 'record payments') {
    const allowed = ['manager', 'admin', 'super_admin'];
    if (!allowed.includes(user.role)) {
      throw new ForbiddenException(`Only a manager or an administrator can ${what}.`);
    }
  }

  // ── Payment plan masters ──────────────────────────────────────────────────

  async listMasters(projectId?: string, includeInactive = false) {
    const where: Record<string, unknown> = {};
    if (projectId) where.projectId = projectId;
    if (!includeInactive) where.isActive = true;
    const plans = await this.prisma.paymentPlanMaster.findMany({
      where,
      orderBy: [{ projectId: 'asc' }, { name: 'asc' }],
      include: { items: { orderBy: { seq: 'asc' } } },
    });
    const projectIds = [...new Set(plans.map((p) => p.projectId))];
    const projects = projectIds.length
      ? await this.prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } })
      : [];
    const names = new Map(projects.map((p) => [p.id, p.name]));
    return plans.map((p) => ({ ...p, projectName: names.get(p.projectId) ?? null }));
  }

  async getMaster(id: string) {
    const plan = await this.prisma.paymentPlanMaster.findUnique({
      where: { id },
      include: { items: { orderBy: { seq: 'asc' } } },
    });
    if (!plan) throw new NotFoundException('That payment plan no longer exists.');
    return plan;
  }

  async createMaster(user: RequestUser, dto: any) {
    this.assertFinance(user, 'edit payment plans');
    const projectId = String(dto?.projectId ?? '').trim();
    const name = String(dto?.name ?? '').trim();
    if (!projectId) throw new BadRequestException('Please choose the project this plan belongs to.');
    if (!name) throw new BadRequestException('Please give the plan a name.');
    const items = this.cleanItems(dto?.items);
    const plan = await this.prisma.paymentPlanMaster.create({
      data: {
        projectId,
        name,
        description: dto?.description ?? null,
        createdById: user.id,
        items: { create: items },
      },
      include: { items: { orderBy: { seq: 'asc' } } },
    });
    await this.audit.log(user.id, 'create', 'payment_plan_master', plan.id, { after: { name, projectId, items: items.length } });
    return plan;
  }

  /**
   * Editing a master changes the master and nothing else. Every deal that already has this plan
   * keeps the snapshot it was given — that is the point of the snapshot, and it is why this method
   * never touches deal_payment_schedules.
   */
  async updateMaster(user: RequestUser, id: string, dto: any) {
    this.assertFinance(user, 'edit payment plans');
    await this.getMaster(id);
    const data: Record<string, unknown> = {};
    if (dto?.name !== undefined) data.name = String(dto.name).trim();
    if (dto?.description !== undefined) data.description = dto.description ?? null;
    if (dto?.isActive !== undefined) data.isActive = !!dto.isActive;

    const items = dto?.items === undefined ? null : this.cleanItems(dto.items);
    const plan = await this.prisma.$transaction(async (tx) => {
      if (Object.keys(data).length) await tx.paymentPlanMaster.update({ where: { id }, data });
      if (items) {
        await tx.paymentPlanMasterItem.deleteMany({ where: { planId: id } });
        for (const item of items) await tx.paymentPlanMasterItem.create({ data: { ...item, planId: id } });
      }
      return tx.paymentPlanMaster.findUnique({ where: { id }, include: { items: { orderBy: { seq: 'asc' } } } });
    });
    await this.audit.log(user.id, 'update', 'payment_plan_master', id, { after: { ...data, items: items?.length } });
    return plan;
  }

  /** Plans are retired, never deleted — a snapshot may still name this one. */
  async deactivateMaster(user: RequestUser, id: string) {
    this.assertFinance(user, 'edit payment plans');
    await this.getMaster(id);
    await this.prisma.paymentPlanMaster.update({ where: { id }, data: { isActive: false } });
    await this.audit.log(user.id, 'update', 'payment_plan_master', id, { after: { isActive: false } });
    return { ok: true };
  }

  private cleanItems(raw: any): CleanItem[] {
    const list = Array.isArray(raw) ? raw : [];
    return list.map((it: any, i: number) => {
      const label = String(it?.label ?? '').trim();
      if (!label) throw new BadRequestException(`Line ${i + 1} needs a name.`);
      const amountType = ['fixed', 'percent', 'remaining'].includes(it?.amountType) ? it.amountType : 'fixed';
      if (amountType === 'fixed' && !(Number(it?.amount) > 0)) {
        throw new BadRequestException(`${label}: please give an amount greater than zero.`);
      }
      if (amountType === 'percent' && !(Number(it?.percent) > 0)) {
        throw new BadRequestException(`${label}: please give a percentage greater than zero.`);
      }
      return {
        seq: Number(it?.seq ?? i + 1),
        label,
        kind: String(it?.kind ?? 'installment'),
        amountType,
        amount: amountType === 'fixed' ? round2(Number(it.amount)) : null,
        percent: amountType === 'percent' ? Number(it.percent) : null,
        dueBasis: it?.dueBasis === 'fixed_date' ? 'fixed_date' : 'anchor',
        dueOffsetDays: Number(it?.dueOffsetDays ?? 0),
        dueOffsetMonths: Number(it?.dueOffsetMonths ?? 0),
        dueDate: it?.dueDate ? dayStart(it.dueDate) : null,
        repeat: Math.max(Number(it?.repeat ?? 1), 1),
        repeatEveryMonths: Math.max(Number(it?.repeatEveryMonths ?? 1), 1),
        note: it?.note ?? null,
      };
    });
  }

  // ── One deal ──────────────────────────────────────────────────────────────

  private async loadDeal(dealId: string) {
    const deal = await this.prisma.booking.findFirst({
      where: { id: dealId, deletedAt: null },
      select: {
        id: true, bookingNo: true, dealName: true, customerName: true, projectId: true, projectName: true,
        sellingPrice: true, discount: true, contractDate: true, bookingDate: true, status: true,
        saleId: true, closerId: true,
      },
    });
    if (!deal) throw new NotFoundException('That deal no longer exists.');
    return deal;
  }

  /** The Payment tab: the tiles, the schedule with each row's computed status, and its transactions. */
  async deal(dealId: string, user?: RequestUser) {
    // A deal's money is visible to the people on that deal — its sale, every co-sale, the closer —
    // and to managers. Passing no user is an internal call from a method that already checked.
    if (user) await assertCanSeeDeal(this.prisma, user, dealId);
    const deal = await this.loadDeal(dealId);
    const [snapshot, rows] = await Promise.all([
      this.prisma.dealPaymentPlanSnapshot.findUnique({ where: { bookingId: dealId } }),
      this.prisma.dealPaymentSchedule.findMany({
        where: { bookingId: dealId },
        orderBy: { seq: 'asc' },
        include: { transactions: { orderBy: [{ paidAt: 'asc' }, { createdAt: 'asc' }] } },
      }),
    ]);
    const today = bangkokToday();
    const userIds = [...new Set(rows.flatMap((r) => r.transactions.map((t) => t.createdById)).filter(Boolean))] as string[];
    const users = userIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [];
    const names = new Map(users.map((u) => [u.id, u.name]));

    const schedule = rows.map((r) => ({
      id: r.id,
      seq: r.seq,
      label: r.label,
      kind: r.kind,
      dueDate: r.dueDate,
      amount: round2(r.amount),
      paid: netPaid(r.transactions),
      outstanding: round2(Math.max(r.amount - netPaid(r.transactions), 0)),
      status: scheduleStatus(r, today),
      note: r.note,
      cancelledAt: r.cancelledAt,
      cancelReason: r.cancelReason,
      transactions: r.transactions.map((t) => ({
        id: t.id,
        kind: t.kind,
        amount: round2(t.amount),
        paidAt: t.paidAt,
        method: t.method,
        referenceNo: t.referenceNo,
        receiptPath: t.receiptPath,
        remark: t.remark,
        reason: t.reason,
        reversalOfId: t.reversalOfId,
        createdByName: t.createdById ? names.get(t.createdById) ?? null : null,
        createdAt: t.createdAt,
      })),
    }));

    const summary = summarise(rows, today);
    return {
      deal: {
        id: deal.id,
        bookingNo: deal.bookingNo,
        dealName: deal.dealName,
        customerName: deal.customerName,
        projectId: deal.projectId,
        projectName: deal.projectName,
        contractValue: this.contractValue(deal),
        contractDate: deal.contractDate,
        bookingDate: deal.bookingDate,
      },
      plan: snapshot ? { id: snapshot.id, name: snapshot.planName, takenAt: snapshot.createdAt } : null,
      summary: { ...summary, status: this.dealPaymentStatus(schedule, summary) },
      schedule,
    };
  }

  /** The house definition everywhere else in the app: selling price less discount. */
  private contractValue(deal: { sellingPrice: number | null; discount: number | null }): number {
    return round2((deal.sellingPrice ?? 0) - (deal.discount ?? 0));
  }

  /** One word for the whole deal, derived from the rows — never stored (payment.rules `dealPaymentStatusOf`). */
  private dealPaymentStatus(
    schedule: { status: ScheduleStatus }[],
    summary: { total: number; paid: number; outstanding: number; overdue: number },
  ): DealPaymentStatus {
    return dealPaymentStatusOf(schedule, summary);
  }

  /** The masters a deal can choose from — its own project first, then anything else still active. */
  async planOptions(dealId: string, user?: RequestUser) {
    if (user) await assertCanSeeDeal(this.prisma, user, dealId);
    const deal = await this.loadDeal(dealId);
    const plans = await this.listMasters(undefined, false);
    return {
      contractValue: this.contractValue(deal),
      suggestedAnchorDate: deal.contractDate ?? deal.bookingDate ?? null,
      hasPlan: !!(await this.prisma.dealPaymentPlanSnapshot.findUnique({ where: { bookingId: dealId }, select: { id: true } })),
      plans: plans
        .map((p) => ({ ...p, sameProject: !!deal.projectId && p.projectId === deal.projectId }))
        .sort((a, b) => Number(b.sameProject) - Number(a.sameProject)),
    };
  }

  /**
   * Attach a plan to a deal: copy it into a snapshot and lay out the rows, once, in one transaction.
   * The snapshot is what the customer agreed to; the master is free to change tomorrow.
   */
  async attachPlan(user: RequestUser, dealId: string, dto: any) {
    this.assertFinance(user, 'set up a payment schedule');
    const deal = await this.loadDeal(dealId);
    const existing = await this.prisma.dealPaymentPlanSnapshot.findUnique({ where: { bookingId: dealId } });
    if (existing) {
      throw new BadRequestException(
        `This deal already follows "${existing.planName}". A plan is taken once and never replaced — add or cancel individual items instead.`,
      );
    }
    const plan = await this.getMaster(String(dto?.planId ?? ''));
    if (!plan.items.length) throw new BadRequestException(`"${plan.name}" has no payment items yet.`);

    const contractValue = dto?.contractValue !== undefined && dto?.contractValue !== null
      ? round2(Number(dto.contractValue))
      : this.contractValue(deal);
    if (!(contractValue > 0)) {
      throw new BadRequestException('This deal has no contract value yet — set the selling price first, or type the value to schedule against.');
    }
    const anchorDate = dto?.anchorDate ? dayStart(dto.anchorDate) : (deal.contractDate ?? deal.bookingDate ?? null);
    const built = buildSchedule(plan.items as unknown as PlanItem[], { anchorDate, contractValue });

    const last = await this.prisma.dealPaymentSchedule.findFirst({
      where: { bookingId: dealId }, orderBy: { seq: 'desc' }, select: { seq: true },
    });
    const offset = last?.seq ?? 0;

    const result = await this.prisma.$transaction(async (tx) => {
      const snapshot = await tx.dealPaymentPlanSnapshot.create({
        data: {
          bookingId: dealId,
          planId: plan.id,
          planName: plan.name,
          items: {
            contractValue,
            anchorDate: anchorDate ? anchorDate.toISOString().slice(0, 10) : null,
            takenFrom: { id: plan.id, name: plan.name, projectId: plan.projectId },
            items: plan.items,
          } as any,
          createdById: user.id,
        },
      });
      for (const row of built) {
        await tx.dealPaymentSchedule.create({
          data: {
            bookingId: dealId,
            snapshotId: snapshot.id,
            seq: offset + row.seq,
            label: row.label,
            kind: row.kind,
            dueDate: row.dueDate,
            amount: row.amount,
            note: row.note,
            createdById: user.id,
          },
        });
      }
      return snapshot;
    });

    await this.audit.log(user.id, 'create', 'deal_payment_plan', dealId, {
      after: { plan: plan.name, rows: built.length, contractValue },
    });
    this.realtime.emitChange('deals');
    this.logger.log(`Payment plan "${plan.name}" attached to deal ${deal.bookingNo}: ${built.length} rows`);
    return { snapshotId: result.id, rows: built.length };
  }

  /** A one-off milestone — a deposit on a deal with no master plan, a late agreed extra. */
  async addRow(user: RequestUser, dealId: string, dto: any) {
    this.assertFinance(user, 'set up a payment schedule');
    await this.loadDeal(dealId);
    const label = String(dto?.label ?? '').trim();
    const amount = round2(Number(dto?.amount));
    if (!label) throw new BadRequestException('Please name this payment item.');
    if (!(amount > 0)) throw new BadRequestException('The amount must be greater than zero.');
    const last = await this.prisma.dealPaymentSchedule.findFirst({
      where: { bookingId: dealId }, orderBy: { seq: 'desc' }, select: { seq: true },
    });
    const row = await this.prisma.dealPaymentSchedule.create({
      data: {
        bookingId: dealId,
        seq: (last?.seq ?? 0) + 1,
        label,
        kind: String(dto?.kind ?? 'other'),
        dueDate: dto?.dueDate ? dayStart(dto.dueDate) : null,
        amount,
        note: dto?.note ?? null,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'create', 'deal_payment_schedule', row.id, { after: { label, amount } });
    return this.deal(dealId);
  }

  /** Cancelling is how a row goes away — it is never deleted, and never while money sits on it. */
  async cancelRow(user: RequestUser, rowId: string, reason?: string) {
    this.assertFinance(user, 'change a payment schedule');
    const row = await this.prisma.dealPaymentSchedule.findUnique({
      where: { id: rowId }, include: { transactions: true },
    });
    if (!row) throw new NotFoundException('That payment item no longer exists.');
    if (row.cancelledAt) throw new BadRequestException('That payment item is already cancelled.');
    if (!String(reason ?? '').trim()) throw new BadRequestException('Please give the reason for cancelling this item.');
    if (netPaid(row.transactions) > 0) {
      throw new BadRequestException(
        `${fmtMoney(netPaid(row.transactions))} has been paid against this item. Reverse the payment first, then cancel it.`,
      );
    }
    await this.prisma.dealPaymentSchedule.update({
      where: { id: rowId },
      data: { cancelledAt: new Date(), cancelledById: user.id, cancelReason: String(reason).trim() },
    });
    await this.audit.log(user.id, 'update', 'deal_payment_schedule', rowId, { after: { cancelled: true, reason } });
    return this.deal(row.bookingId);
  }

  /**
   * Record one payment. The four checks from the Payment sheet live in `paymentError` and run here,
   * on the server, whatever the browser sent. The receipt has already been put in the private bucket
   * by the controller — only its object path arrives here.
   */
  async record(user: RequestUser, dealId: string, dto: any, receiptPath?: string | null) {
    this.assertFinance(user);
    await this.loadDeal(dealId);
    const row = await this.prisma.dealPaymentSchedule.findUnique({
      where: { id: String(dto?.scheduleId ?? '') }, include: { transactions: true },
    });
    if (!row || row.bookingId !== dealId) throw new NotFoundException('That payment item is not on this deal.');

    const amount = round2(Number(dto?.amount));
    const paidAt = dto?.paidAt ? dayStart(dto.paidAt) : bangkokToday();
    const problem = paymentError({
      amount,
      paidAt,
      dueAmount: row.amount,
      paidToDate: netPaid(row.transactions),
      cancelled: !!row.cancelledAt,
      today: bangkokToday(),
      allowOverpayment: false, // OPEN_DECISIONS §2 — overpayment is rejected until someone decides otherwise
    });
    if (problem) throw new BadRequestException(problem);

    const tx = await this.prisma.dealPaymentTransaction.create({
      data: {
        scheduleId: row.id,
        bookingId: dealId,
        kind: 'payment',
        amount,
        paidAt,
        method: dto?.method ?? null,
        referenceNo: dto?.referenceNo ?? null,
        receiptPath: receiptPath ?? null,
        remark: dto?.remark ?? null,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'create', 'deal_payment_transaction', tx.id, {
      after: { deal: dealId, item: row.label, amount, paidAt: paidAt.toISOString().slice(0, 10) },
    });
    this.realtime.emitChange('deals');
    return this.deal(dealId);
  }

  /**
   * Money going back out. Never an edit and never a delete: a new row that carries its own reason,
   * so the original payment and the reversal both stay on the record.
   */
  async reverse(user: RequestUser, txId: string, dto: any) {
    this.assertFinance(user, 'reverse a payment');
    const original = await this.prisma.dealPaymentTransaction.findUnique({ where: { id: txId } });
    const reason = String(dto?.reason ?? '').trim();
    const problem = reversalError(original, reason);
    if (problem) throw new BadRequestException(problem);

    const already = await this.prisma.dealPaymentTransaction.aggregate({
      where: { reversalOfId: txId }, _sum: { amount: true },
    });
    const reversedSoFar = round2(already._sum.amount ?? 0);
    const left = round2(original!.amount - reversedSoFar);
    const amount = dto?.amount !== undefined && dto?.amount !== null ? round2(Number(dto.amount)) : left;
    if (!(amount > 0)) throw new BadRequestException('The reversal must be greater than zero.');
    if (amount > left) {
      throw new BadRequestException(`That payment has ${fmtMoney(left)} left to reverse.`);
    }

    const tx = await this.prisma.dealPaymentTransaction.create({
      data: {
        scheduleId: original!.scheduleId,
        bookingId: original!.bookingId,
        kind: 'reversal',
        amount,
        paidAt: dto?.paidAt ? dayStart(dto.paidAt) : bangkokToday(),
        method: original!.method,
        referenceNo: original!.referenceNo,
        reason,
        reversalOfId: original!.id,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'create', 'deal_payment_reversal', tx.id, {
      after: { reversalOf: txId, amount, reason },
    });
    this.realtime.emitChange('deals');
    return this.deal(original!.bookingId);
  }

  /** Refuse a deal this person may not see — used by the receipt proxy before it streams a file. */
  async assertCanSee(user: RequestUser, dealId: string): Promise<void> {
    await assertCanSeeDeal(this.prisma, user, dealId);
  }

  /** Confirm a receipt path really belongs to this deal before anything is streamed back. */
  async receiptBelongsToDeal(dealId: string, path: string): Promise<boolean> {
    if (!path) return false;
    const hit = await this.prisma.dealPaymentTransaction.findFirst({
      where: { bookingId: dealId, receiptPath: path }, select: { id: true },
    });
    return !!hit;
  }

  /** Rows the reminder job has to look at: due, not settled, not cancelled. */
  async rowsForReminders(from: Date, to: Date) {
    return this.prisma.dealPaymentSchedule.findMany({
      where: { cancelledAt: null, dueDate: { gte: from, lte: to } },
      include: { transactions: true },
      orderBy: { dueDate: 'asc' },
    });
  }

  /** Shared by the Payments page and the deal tab so both report the same figures. */
  buildRow(row: { amount: number; transactions: { kind: string; amount: number }[] }): { paid: number; outstanding: number } {
    const paid = netPaid(row.transactions);
    return { paid, outstanding: round2(Math.max(row.amount - paid, 0)) };
  }

  /** Every deal with money outstanding — the Payments page list, scoped to what the reader may see. */
  async outstanding(user: RequestUser, params: { q?: string; status?: string; projectId?: string } = {}) {
    assertInternal(user, 'Payments');
    const rows = await this.prisma.dealPaymentSchedule.findMany({
      where: { cancelledAt: null },
      include: { transactions: true },
      orderBy: { dueDate: 'asc' },
    });
    const byDeal = new Map<string, typeof rows>();
    for (const r of rows) {
      const list = byDeal.get(r.bookingId) ?? [];
      list.push(r);
      byDeal.set(r.bookingId, list);
    }
    if (!byDeal.size) return [];
    // a seller sees the deals here that the board shows them (owner, 2026-12-10: deals/deal-sight.ts)
    const inSight = await visibleDealWhere(this.prisma, user);
    const deals = await this.prisma.booking.findMany({
      where: {
        id: { in: [...byDeal.keys()] },
        deletedAt: null,
        ...(params.projectId ? { projectId: params.projectId } : {}),
        ...(inSight ? { AND: [inSight] } : {}),
      },
      select: { id: true, bookingNo: true, dealName: true, customerName: true, projectName: true, saleId: true, status: true },
    });
    // The seller of each deal, by name, for the page's Seller filter (#40). Only the deals already in
    // sight are named, so the filter narrows this list and never reaches past it. A name that cannot
    // be read leaves the seller unnamed; the list still comes back.
    const saleIds = [...new Set(deals.map((d) => d.saleId).filter(Boolean) as string[])];
    const sellers: { id: string; name: string | null }[] = saleIds.length
      ? await Promise.resolve()
        .then(() => this.prisma.user.findMany({ where: { id: { in: saleIds } }, select: { id: true, name: true } }))
        .catch(() => [])
      : [];
    const sellerName = new Map(sellers.map((u) => [u.id, u.name]));
    const today = bangkokToday();
    const out = deals.map((d) => {
      const list = byDeal.get(d.id) ?? [];
      const summary = summarise(list, today);
      const next = list
        .filter((r) => r.dueDate && scheduleStatus(r, today) !== 'paid')
        .sort((a, b) => (a.dueDate!.getTime() - b.dueDate!.getTime()))[0];
      return {
        dealId: d.id,
        bookingNo: d.bookingNo,
        dealName: d.dealName,
        customerName: d.customerName,
        projectName: d.projectName,
        sellerId: d.saleId ?? null,
        sellerName: d.saleId ? sellerName.get(d.saleId) ?? null : null,
        stage: d.status,
        ...summary,
        status: this.dealPaymentStatus(list.map((r) => ({ status: scheduleStatus(r, today) })), summary),
        nextDue: next ? { label: next.label, dueDate: next.dueDate, amount: round2(next.amount) } : null,
      };
    });
    const q = String(params.q ?? '').trim().toLowerCase();
    return out
      .filter((d) => (params.status ? d.status === params.status : true))
      .filter((d) => (q ? `${d.bookingNo} ${d.dealName ?? ''} ${d.customerName ?? ''}`.toLowerCase().includes(q) : true))
      .sort((a, b) => b.overdue - a.overdue || b.outstanding - a.outstanding);
  }
}

export type { BuiltRow };
