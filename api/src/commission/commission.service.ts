import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RequestUser } from '../common/current-user.decorator';
import { assertCanSeeDeal, assertInternal, seesEveryDeal } from '../common/deal-visibility';
import { commissionDue } from './commission-due';
import {
  ACTION_TARGET,
  BasisType,
  CommissionAction,
  FINANCE_ROLES,
  PromotionLine,
  REVIEW_ROLES,
  RecipientType,
  actionError,
  basisAmount,
  buildPromotionBreakdown,
  defaultBasisFor,
  editError,
  entryAmount,
  isRecalculable,
  adjustError,
  allowedActions,
  isEditable,
  netPrice,
  reducesBasisForType,
  round2,
  salePrice,
  snapshotIsStale,
  totals,
  summarise,
} from './commission.rules';
import { RENTAL_COMMISSION_PCT, isRental } from '../deals/deal-kind';
import { businessInstants, dayRangeFilter } from '../common/day-range';

/**
 * Phase 3 · Commission — per-deal entries, the approval chain and payment tracking.
 *
 * What this service refuses to do is as important as what it does:
 *   · it never treats an undecided promotion flag as "no" — an undecided line is excluded and the
 *     deal is flagged, because assuming false quietly inflates every basis;
 *   · it never moves an approved entry on its own. A price change recalculates the unapproved ones
 *     and leaves the rest alone, to be corrected by an explicit adjustment;
 *   · it never deletes. Cancelled and Reversed are statuses, and every move writes an event row
 *     plus the five facts the brief asks for into `audit_logs`.
 *
 * `agency_commissions` (the monthly total per agency) and `bookings.commission_pct` are untouched.
 */
@Injectable()
export class CommissionService {
  private readonly logger = new Logger(CommissionService.name);

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private realtime: RealtimeGateway,
  ) {}

  private canReview(user: RequestUser) {
    return REVIEW_ROLES.includes(user.role) || FINANCE_ROLES.includes(user.role);
  }

  private assertReview(user: RequestUser, what = 'change a commission entry') {
    if (!this.canReview(user)) throw new ForbiddenException(`Only a manager or an administrator can ${what}.`);
  }

  // ── The deal behind the entries ───────────────────────────────────────────

  private async loadDeal(dealId: string) {
    const deal = await this.prisma.booking.findFirst({
      where: { id: dealId, deletedAt: null },
      select: {
        id: true, bookingNo: true, dealName: true, customerName: true, projectName: true, projectId: true,
        sellingPrice: true, discount: true, promotionValue: true, promotionValueItems: true,
        cashback: true, cashBonus: true, promotion: true, commissionPct: true,
        // A2 — the `rental_contract` basis is charged on monthly x months
        dealType: true, rentMonthly: true, rentMonths: true,
        agencyId: true, agencyStaffId: true, saleId: true, closerId: true, status: true, soldAt: true,
      },
    });
    if (!deal) throw new NotFoundException('That deal no longer exists.');
    return deal;
  }

  private money(deal: {
    sellingPrice: number | null; discount: number | null; promotionValue: number | null;
    dealType?: string | null; rentMonthly?: number | null; rentMonths?: number | null;
  }) {
    return {
      sellingPrice: deal.sellingPrice, discount: deal.discount, promotionValue: deal.promotionValue,
      // carried so `basisAmount('rental_contract', …)` can reach the lease (A2)
      dealType: deal.dealType ?? null, rentMonthly: deal.rentMonthly ?? null, rentMonths: deal.rentMonths ?? null,
    };
  }

  private storedItems(deal: { promotionValueItems: unknown }): PromotionLine[] {
    const raw = deal.promotionValueItems;
    return Array.isArray(raw) ? (raw as PromotionLine[]) : [];
  }

  // ── Promotion value — the breakdown the basis depends on ──────────────────

  /**
   * The lines a person is asked about: the deal's own cashback and cash bonus, plus any agency
   * promotion running for this agency. Each carries the answer recorded on the promotion master —
   * and `null` where nobody has answered yet, which the UI must ask about rather than assume.
   */
  async promotionContext(dealId: string, user?: RequestUser) {
    if (user) await assertCanSeeDeal(this.prisma, user, dealId);
    const deal = await this.loadDeal(dealId);
    const promos = deal.agencyId
      ? await this.prisma.agencyPromotion.findMany({
          where: { agencyId: deal.agencyId, status: { in: ['published', 'approved', 'active'] as never } },
          select: { id: true, title: true, promotionType: true, reducesCommissionBasis: true, promotionNumber: true, stackable: true },
          orderBy: { startDate: 'desc' },
          take: 20,
        }).catch(() => [])
      : [];

    const stored = this.storedItems(deal);
    const storedAmount = (source: string) => stored.find((i) => i.source === source)?.amount;
    const storedDecision = (source: string) => stored.find((i) => i.source === source)?.reducesBasis;

    const candidates: (Omit<PromotionLine, 'included' | 'reason'>)[] = [
      {
        source: 'deal.cashback',
        label: 'Cashback',
        amount: round2(deal.cashback ?? 0),
        reducesBasis: storedDecision('deal.cashback') ?? true, // money back to the customer
        promotionId: null,
        promotionType: 'cash_back',
      },
      // The deal's Cash Bonus is NOT a line here any more (owner, 2026-09-24): it is paid to the agency on
      // top of its commission, as its own entry, and never comes out of the basis.
      ...promos.map((p) => ({
        source: `agency_promotion:${p.id}`,
        label: `${p.title}${p.promotionNumber ? ` (${p.promotionNumber})` : ''}`,
        amount: round2(storedAmount(`agency_promotion:${p.id}`) ?? 0),
        // the master's own answer wins; falling back to what the TYPE settles, and null when nobody has decided
        reducesBasis: p.reducesCommissionBasis ?? reducesBasisForType(p.promotionType),
        promotionId: p.id,
        promotionType: p.promotionType,
        // promotions do not stack (A6) unless this promotion is the deliberate exception
        stackable: p.stackable ?? false,
      })),
    ];

    const preview = buildPromotionBreakdown(candidates);
    return {
      deal: {
        id: deal.id, bookingNo: deal.bookingNo, customerName: deal.customerName,
        sellingPrice: round2(deal.sellingPrice ?? 0), discount: round2(deal.discount ?? 0),
        promotion: deal.promotion,
      },
      saved: {
        promotionValue: deal.promotionValue,
        items: stored,
        isStale: snapshotIsStale(stored, { cashback: deal.cashback, cashBonus: deal.cashBonus }),
        neverReviewed: stored.some((i) => i.source === 'backfill'),
      },
      preview,
      netPriceIfSaved: netPrice({ ...this.money(deal), promotionValue: preview.total }),
    };
  }

  /**
   * Save the breakdown onto the deal. This is the ONLY way `promotion_value` moves: it is a
   * snapshot, never recomputed at read time, so editing `cashback` later does not shift a deal's
   * basis behind anyone's back — someone re-derives it here and the audit log records that they did.
   */
  async savePromotionValue(user: RequestUser, dealId: string, body: any) {
    this.assertReview(user, 'set the promotion value');
    const deal = await this.loadDeal(dealId);
    const lines = Array.isArray(body?.items) ? body.items : [];
    if (!lines.length) throw new BadRequestException('Please include at least one line, even if it is zero.');

    // Promotion type and `stackable` decide which lines displace which (A6), so they are re-read
    // from the promotion master rather than taken from the request: a payload that named the wrong
    // type could otherwise dodge best-of and get two promotions of one kind into the basis.
    const promotionIds = lines
      .map((l: any) => l?.promotionId)
      .filter((v: unknown): v is string => typeof v === 'string' && v.length > 0);
    const ids: string[] = [...new Set<string>(promotionIds)];
    const masters = ids.length
      ? await this.prisma.agencyPromotion.findMany({
          where: { id: { in: ids } },
          select: { id: true, promotionType: true, stackable: true },
        }).catch(() => [] as { id: string; promotionType: string; stackable: boolean }[])
      : [];
    const masterOf = new Map(masters.map((m) => [m.id, m]));

    const breakdown = buildPromotionBreakdown(lines.map((l: any) => {
      const master = typeof l?.promotionId === 'string' ? masterOf.get(l.promotionId) : undefined;
      return {
        source: String(l?.source ?? 'manual'),
        label: String(l?.label ?? 'Promotion'),
        amount: round2(Number(l?.amount) || 0),
        reducesBasis: l?.reducesBasis === true ? true : l?.reducesBasis === false ? false : null,
        promotionId: l?.promotionId ?? null,
        promotionType: master?.promotionType ?? l?.promotionType ?? null,
        stackable: master?.stackable ?? false,
      };
    }));

    const before = { promotionValue: deal.promotionValue, items: this.storedItems(deal) };
    await this.prisma.booking.update({
      where: { id: dealId },
      data: { promotionValue: breakdown.total, promotionValueItems: breakdown.items as never },
    });

    // the answers people gave are recorded on the promotion master too, so the next deal does not ask again
    for (const line of breakdown.items) {
      if (line.promotionId && line.reducesBasis !== null) {
        await this.prisma.agencyPromotion.update({
          where: { id: line.promotionId },
          data: { reducesCommissionBasis: line.reducesBasis },
        }).catch(() => {});
      }
    }

    await this.audit.log(user.id, 'update', 'deal_promotion_value', dealId, {
      changes: ['promotionValue'],
      before,
      after: { promotionValue: breakdown.total, items: breakdown.items },
      remark: String(body?.reason ?? 'Promotion value re-derived'),
    });

    // the basis moved, so every entry that may still move follows it
    const recalculated = await this.recalculate(dealId, user, 'Promotion value changed');
    this.realtime.emitChange('deals', { id: dealId });
    return {
      promotionValue: breakdown.total,
      undecided: breakdown.undecided.length,
      displaced: breakdown.displaced.length, // beaten by a better offer — promotions do not stack
      recalculated,
    };
  }

  /** Answer the flag once, on the promotion master itself. */
  async setPromotionFlag(user: RequestUser, kind: 'agency' | 'promotion', id: string, reduces: boolean | null, reason?: string) {
    this.assertReview(user, 'answer a promotion question');
    if (kind === 'agency') {
      await this.prisma.agencyPromotion.update({ where: { id }, data: { reducesCommissionBasis: reduces } });
    } else {
      await this.prisma.promotion.update({ where: { id }, data: { reducesCommissionBasis: reduces } });
    }
    await this.audit.log(user.id, 'update', kind === 'agency' ? 'agency_promotion' : 'promotion', id, {
      changes: ['reducesCommissionBasis'],
      after: { reducesCommissionBasis: reduces },
      remark: reason ?? 'Answered: does this promotion reduce the commission basis?',
    });
    return { ok: true };
  }

  // ── Entries ───────────────────────────────────────────────────────────────

  /** Everything the Commission panel needs: the basis, the entries, the totals and what is missing. */
  async deal(dealId: string, user?: RequestUser) {
    // On a deal they can see, Sales may read every entry on it — including the agency's and the
    // closer's amounts — but only read. The cross-deal list below is a different matter.
    if (user) await assertCanSeeDeal(this.prisma, user, dealId);
    const deal = await this.loadDeal(dealId);
    const entries = await this.prisma.dealCommission.findMany({
      where: { bookingId: dealId },
      orderBy: [{ isAdjustment: 'asc' }, { calculatedAt: 'asc' }],
    });
    const stored = this.storedItems(deal);
    const undecided = stored.filter((i) => i.reducesBasis === null && i.amount > 0);

    const role = user?.role ?? '';
    const live = (e: { status: string; isAdjustment: boolean }) => !['cancelled', 'rejected', 'reversed'].includes(e.status);
    const bonusOnLines = round2(entries.filter((e) => e.lineKind === 'cash_bonus' && live(e)).reduce((s, e) => s + e.amount, 0));
    const bonusOnDeal = round2(deal.cashBonus ?? 0);

    return {
      permissions: {
        canAdd: REVIEW_ROLES.includes(role) || FINANCE_ROLES.includes(role),
      },
      cashBonus: {
        onDeal: bonusOnDeal,
        onLines: bonusOnLines,
        // only worth saying once the deal has entries — before that, the line is created at Sold
        mismatch: entries.length > 0 && bonusOnDeal !== bonusOnLines,
      },
      deal: {
        id: deal.id,
        bookingNo: deal.bookingNo,
        dealName: deal.dealName,
        customerName: deal.customerName,
        projectName: deal.projectName,
        stage: deal.status,
        soldAt: deal.soldAt,
        commissionPct: deal.commissionPct, // the old single value — shown, never used to calculate
      },
      basis: {
        salePrice: salePrice(this.money(deal)),
        discount: round2(deal.discount ?? 0),
        promotionValue: deal.promotionValue,
        promotionValueAssumed: stored.some((i) => i.source === 'backfill'),
        promotionItems: stored,
        promotionUndecided: undecided,
        promotionStale: snapshotIsStale(stored, { cashback: deal.cashback, cashBonus: deal.cashBonus }),
        netPrice: netPrice(this.money(deal)),
      },
      entries: entries.map((e) => ({
        ...e,
        actions: allowedActions(e, role),
        canEdit: isEditable(e.status) && (REVIEW_ROLES.includes(role) || FINANCE_ROLES.includes(role)),
        canAdjust: adjustError(e, role) === null,
      })),
      totals: totals(entries),
    };
  }

  /** The recipients this deal actually has, with a starting rate where one is already recorded. */
  async suggestions(dealId: string, user?: RequestUser) {
    if (user) await assertCanSeeDeal(this.prisma, user, dealId);
    const deal = await this.loadDeal(dealId);
    // Owner, 2026-09-24: staff commission (seller, closer) is worked out outside the system, so it is
    // no longer suggested. Existing staff entries stay on the record; they can still be added by hand.
    const [agency, agent, existing] = await Promise.all([
      deal.agencyId ? this.prisma.agency.findUnique({ where: { id: deal.agencyId }, select: { id: true, name: true } }) : null,
      deal.agencyStaffId ? this.prisma.agencyStaff.findUnique({ where: { id: deal.agencyStaffId }, select: { id: true, name: true } }) : null,
      this.prisma.dealCommission.findMany({
        where: { bookingId: dealId, status: { notIn: ['cancelled', 'rejected', 'reversed'] }, isAdjustment: false },
        select: { recipientType: true, recipientId: true, lineKind: true },
      }),
    ]);
    const taken = new Set(existing.map((e) => `${e.recipientType}:${e.recipientId ?? ''}:${e.lineKind}`));
    type Row = {
      recipientType: RecipientType; recipientId: string; recipientName: string; ratePct: number | null;
      lineKind: 'commission' | 'cash_bonus'; basisType: BasisType; fixedAmount: number | null;
    };
    const rows: Row[] = [];
    if (agency) {
      // A2 — a rental has no sale price, so there is no Net Price to charge on: the basis is the
      // whole lease. The RATE is unchanged at the agency's own percentage, because one month of a
      // twelve-month lease is 8.33% and the agency rate is already 8% (see deals/deal-kind.ts).
      rows.push({ recipientType: 'agency', recipientId: agency.id, recipientName: agency.name,
        ratePct: deal.commissionPct ?? (isRental(deal) ? RENTAL_COMMISSION_PCT : null),
        lineKind: 'commission', basisType: defaultBasisFor('agency', deal.dealType), fixedAmount: null });
      if ((deal.cashBonus ?? 0) > 0) {
        rows.push({ recipientType: 'agency', recipientId: agency.id, recipientName: agency.name, ratePct: null,
          lineKind: 'cash_bonus', basisType: 'custom', fixedAmount: round2(deal.cashBonus ?? 0) });
      }
    }
    if (agent) {
      rows.push({ recipientType: 'agent', recipientId: agent.id, recipientName: agent.name, ratePct: null,
        lineKind: 'commission', basisType: defaultBasisFor('agent', deal.dealType), fixedAmount: null });
    }
    return rows
      .filter((r) => !taken.has(`${r.recipientType}:${r.recipientId}:${r.lineKind}`))
      .map((r) => ({ ...r, alreadyAdded: false }));
  }

  /** The agency entry an agent's percentage runs on — the live one, never a cancelled leftover. */
  private async agencyEntryAmount(dealId: string): Promise<{ id: string; amount: number } | null> {
    const row = await this.prisma.dealCommission.findFirst({
      where: { bookingId: dealId, recipientType: 'agency', lineKind: 'commission', isAdjustment: false, status: { notIn: ['cancelled', 'rejected', 'reversed'] } },
      orderBy: { calculatedAt: 'asc' },
      select: { id: true, amount: true },
    });
    return row ?? null;
  }

  private async computeAmount(
    dealId: string,
    deal: { sellingPrice: number | null; discount: number | null; promotionValue: number | null },
    input: { basisType: BasisType; ratePct?: number | null; fixedAmount?: number | null; customAmount?: number | null },
  ) {
    const parent = input.basisType === 'agency_commission' ? await this.agencyEntryAmount(dealId) : null;
    const basis = basisAmount(input.basisType, {
      deal,
      agencyCommission: parent?.amount ?? 0,
      customAmount: input.customAmount ?? input.fixedAmount ?? 0,
    });
    return {
      parentId: parent?.id ?? null,
      basisAmount: basis,
      amount: entryAmount({ basisAmount: basis, ratePct: input.ratePct, fixedAmount: input.fixedAmount }),
    };
  }

  /** Add one entry, or several at once from the suggestions. Everything starts in Calculated. */
  async addEntries(user: RequestUser, dealId: string, body: any) {
    this.assertReview(user, 'add a commission entry');
    const deal = await this.loadDeal(dealId);
    const rows = Array.isArray(body?.entries) ? body.entries : [body];
    if (!rows.length) throw new BadRequestException('Please add at least one entry.');

    const created: string[] = [];
    for (const r of rows) {
      const recipientName = String(r?.recipientName ?? '').trim();
      if (!recipientName) throw new BadRequestException('Every entry needs a recipient.');
      const lineKind = r?.lineKind === 'cash_bonus' ? 'cash_bonus' : 'commission';
      if (lineKind === 'cash_bonus' && r?.recipientType !== 'agency') {
        throw new BadRequestException('A Cash Bonus is paid to the agency.');
      }
      // A Cash Bonus is a fixed amount, on top — never a rate on a basis.
      const basisType = (lineKind === 'cash_bonus' ? 'custom'
        : ['sale_price', 'net_price', 'agency_commission', 'custom'].includes(r?.basisType) ? r.basisType : 'net_price') as BasisType;
      const ratePct = lineKind === 'cash_bonus' || r?.ratePct === '' || r?.ratePct == null ? null : Number(r.ratePct);
      const fixedAmount = r?.fixedAmount === '' || r?.fixedAmount == null ? null : Number(r.fixedAmount);
      if (ratePct == null && fixedAmount == null) {
        throw new BadRequestException(`${recipientName}: give a rate, or a fixed amount.`);
      }
      if (ratePct != null && !(ratePct > 0)) throw new BadRequestException(`${recipientName}: the rate must be greater than zero.`);
      if (fixedAmount != null && !(fixedAmount > 0)) throw new BadRequestException(`${recipientName}: the amount must be greater than zero.`);
      if (basisType === 'agency_commission' && !(await this.agencyEntryAmount(dealId))) {
        throw new BadRequestException(`${recipientName}: there is no agency commission on this deal yet for a percentage to run on.`);
      }

      const calc = await this.computeAmount(dealId, this.money(deal), {
        basisType, ratePct, fixedAmount, customAmount: r?.customAmount,
      });
      const entry = await this.prisma.dealCommission.create({
        data: {
          bookingId: dealId,
          recipientType: String(r?.recipientType ?? 'referral'),
          recipientId: r?.recipientId ?? null,
          recipientName,
          basisType,
          basisAmount: calc.basisAmount,
          ratePct,
          fixedAmount,
          amount: calc.amount,
          parentId: calc.parentId,
          lineKind,
          note: r?.note ?? null,
          createdById: user.id,
        },
      });
      await this.event(entry.id, dealId, 'created', user, { toStatus: 'calculated', newAmount: entry.amount });
      created.push(entry.id);
    }

    await this.audit.log(user.id, 'create', 'deal_commission', dealId, {
      after: { entries: created.length },
      remark: 'Commission entries added',
    });
    this.realtime.emitChange('deals', { id: dealId });
    return this.deal(dealId);
  }

  /** Change a rate, a basis or a note — only while the entry can still move. */
  async updateEntry(user: RequestUser, entryId: string, body: any) {
    const entry = await this.prisma.dealCommission.findUnique({ where: { id: entryId } });
    if (!entry) throw new NotFoundException('That commission entry no longer exists.');
    const refusal = editError(entry, user.role);
    if (refusal) throw new ForbiddenException(refusal);

    const deal = await this.loadDeal(entry.bookingId);
    const basisType = (body?.basisType ?? entry.basisType) as BasisType;
    const ratePct = body?.ratePct === undefined ? entry.ratePct : (body.ratePct === '' || body.ratePct == null ? null : Number(body.ratePct));
    const fixedAmount = body?.fixedAmount === undefined ? entry.fixedAmount : (body.fixedAmount === '' || body.fixedAmount == null ? null : Number(body.fixedAmount));
    if (ratePct == null && fixedAmount == null) throw new BadRequestException('Give a rate, or a fixed amount.');

    const calc = await this.computeAmount(entry.bookingId, this.money(deal), { basisType, ratePct, fixedAmount });
    const updated = await this.prisma.dealCommission.update({
      where: { id: entryId },
      data: {
        basisType, ratePct, fixedAmount,
        basisAmount: calc.basisAmount,
        amount: calc.amount,
        parentId: calc.parentId,
        note: body?.note === undefined ? entry.note : body.note,
      },
    });
    await this.event(entryId, entry.bookingId, 'edited', user, {
      oldAmount: entry.amount, newAmount: updated.amount, reason: body?.reason ?? null,
    });
    await this.audit.log(user.id, 'update', 'deal_commission', entryId, {
      changes: ['amount'],
      before: { amount: entry.amount, ratePct: entry.ratePct, basisType: entry.basisType },
      after: { amount: updated.amount, ratePct, basisType },
      remark: body?.reason ?? 'Commission entry edited',
    });
    // an agent's percentage runs on the agency entry, so it follows when that changes
    if (entry.recipientType === 'agency') await this.recalculate(entry.bookingId, user, 'Agency commission changed');
    this.realtime.emitChange('deals', { id: entry.bookingId });
    return this.deal(entry.bookingId);
  }

  /**
   * Move an entry through the chain. Every refusal comes from `actionError`, so the API answers the
   * same way wherever it is called from, and every move writes an event plus an audit entry.
   */
  async act(user: RequestUser, entryId: string, action: CommissionAction, body: any) {
    const entry = await this.prisma.dealCommission.findUnique({ where: { id: entryId } });
    if (!entry) throw new NotFoundException('That commission entry no longer exists.');
    const reason = body?.reason ? String(body.reason).trim() : null;
    const refusal = actionError(action, entry, { role: user.role, reason });
    if (refusal) throw new ForbiddenException(refusal);

    const to = action === 'release' ? 'calculated' : ACTION_TARGET[action]!;
    const data: Record<string, unknown> = { status: to };
    if (action === 'submit') data.submittedAt = new Date();
    if (action === 'approve') { data.approvedById = user.id; data.approvedAt = new Date(); }
    if (action === 'pay') {
      data.paidAt = body?.paidAt ? new Date(body.paidAt) : new Date();
      data.paymentRef = body?.paymentRef ?? null;
    }

    const updated = await this.prisma.dealCommission.update({ where: { id: entryId }, data });
    await this.event(entryId, entry.bookingId, action, user, { fromStatus: entry.status, toStatus: to, reason });
    await this.audit.log(user.id, 'update', 'deal_commission', entryId, {
      changes: ['status'],
      before: { status: entry.status, amount: entry.amount },
      after: { status: to, amount: updated.amount },
      remark: reason ?? `Commission ${action}`,
    });
    this.realtime.emitChange('deals', { id: entry.bookingId });
    return this.deal(entry.bookingId);
  }

  /**
   * An approved entry is committed, so a correction is a NEW entry carrying the difference — the
   * original stays exactly as it was approved. Nothing is edited and nothing is deleted.
   */
  async adjust(user: RequestUser, entryId: string, body: any) {
    const entry = await this.prisma.dealCommission.findUnique({ where: { id: entryId } });
    if (!entry) throw new NotFoundException('That commission entry no longer exists.');
    // Owner, 2026-09-24: once submitted an entry is locked; a change is an adjustment — amount, reason,
    // who and when — which starts as a Draft and goes through approval like any entry.
    const refusal = adjustError(entry, user.role);
    if (refusal) throw new ForbiddenException(refusal);
    const reason = String(body?.reason ?? '').trim();
    if (!reason) throw new BadRequestException('Please give the reason for the adjustment.');

    const target = body?.newAmount != null ? round2(Number(body.newAmount)) : null;
    const delta = target != null ? round2(target - entry.amount) : round2(Number(body?.amount) || 0);
    if (!delta) throw new BadRequestException('An adjustment of zero changes nothing.');

    const adjustment = await this.prisma.dealCommission.create({
      data: {
        bookingId: entry.bookingId,
        recipientType: entry.recipientType,
        recipientId: entry.recipientId,
        recipientName: entry.recipientName,
        basisType: 'custom',
        basisAmount: Math.abs(delta),
        fixedAmount: delta,
        amount: delta,
        status: 'calculated',
        isAdjustment: true,
        adjustmentOfId: entry.id,
        lineKind: entry.lineKind,
        note: reason,
        createdById: user.id,
      },
    });
    await this.event(adjustment.id, entry.bookingId, 'adjusted', user, {
      oldAmount: entry.amount, newAmount: delta, reason, toStatus: 'calculated',
    });
    await this.event(entry.id, entry.bookingId, 'adjusted', user, {
      oldAmount: entry.amount, newAmount: round2(entry.amount + delta), reason,
    });
    await this.audit.log(user.id, 'create', 'deal_commission_adjustment', adjustment.id, {
      after: { adjustmentOf: entry.id, delta },
      remark: reason,
    });
    this.realtime.emitChange('deals', { id: entry.bookingId });
    return this.deal(entry.bookingId);
  }

  /**
   * The sale price, the discount or the promotion value moved. Entries that can still move follow;
   * entries at or past approval do NOT — they are corrected with an adjustment, by a person.
   * Returns how many changed, so the caller can say so.
   */
  async recalculate(dealId: string, user: RequestUser | null, reason: string): Promise<number> {
    const deal = await this.prisma.booking.findUnique({
      where: { id: dealId },
      select: { sellingPrice: true, discount: true, promotionValue: true },
    });
    if (!deal) return 0;
    const entries = await this.prisma.dealCommission.findMany({ where: { bookingId: dealId } });
    if (!entries.length) return 0;

    // the agency entry first: an agent's percentage runs on it
    const ordered = [...entries].sort((a, b) => Number(b.recipientType === 'agency') - Number(a.recipientType === 'agency'));
    let changed = 0;
    for (const entry of ordered) {
      if (!isRecalculable(entry.status) || entry.isAdjustment) continue;
      const calc = await this.computeAmount(dealId, deal, {
        basisType: entry.basisType as BasisType,
        ratePct: entry.ratePct,
        fixedAmount: entry.fixedAmount,
      });
      if (calc.amount === entry.amount && calc.basisAmount === entry.basisAmount) continue;
      await this.prisma.dealCommission.update({
        where: { id: entry.id },
        data: { basisAmount: calc.basisAmount, amount: calc.amount, parentId: calc.parentId },
      });
      await this.event(entry.id, dealId, 'recalculated', user, {
        oldAmount: entry.amount, newAmount: calc.amount, reason,
      });
      await this.audit.log(user?.id ?? undefined, 'update', 'deal_commission', entry.id, {
        changes: ['amount'],
        before: { amount: entry.amount, basisAmount: entry.basisAmount },
        after: { amount: calc.amount, basisAmount: calc.basisAmount },
        remark: `Recalculated — ${reason}`,
      });
      changed++;
    }
    if (changed) {
      this.logger.log(`Commission recalculated on deal ${dealId}: ${changed} entr${changed === 1 ? 'y' : 'ies'} (${reason})`);
      this.realtime.emitChange('deals', { id: dealId });
    }
    return changed;
  }

  /**
   * Called when a deal becomes a Sold Deal. It creates the entries it can be sure of — the agency
   * rate already recorded on the deal — and nothing else: a rate nobody has stated is asked for in
   * the panel rather than invented here. Entries start in Calculated and DO NOT advance on their
   * own (OPEN_DECISIONS §1 is still open), so nothing can be paid early.
   */
  async onDealSold(dealId: string, user: RequestUser): Promise<number> {
    const existing = await this.prisma.dealCommission.count({ where: { bookingId: dealId } });
    if (existing) return 0;
    const deal = await this.loadDeal(dealId);
    if (!deal.agencyId) return 0;
    const agency = await this.prisma.agency.findUnique({ where: { id: deal.agencyId }, select: { name: true } });
    if (!agency) return 0;
    if (!(deal.commissionPct != null && deal.commissionPct > 0)) {
      return this.createCashBonusLine(dealId, deal, agency.name, user);
    }

    const calc = await this.computeAmount(dealId, this.money(deal), { basisType: 'net_price', ratePct: deal.commissionPct });
    const entry = await this.prisma.dealCommission.create({
      data: {
        bookingId: dealId,
        recipientType: 'agency',
        recipientId: deal.agencyId,
        recipientName: agency.name,
        basisType: 'net_price', // owner, 2026-09-24: agency commission is on the Net Price
        basisAmount: calc.basisAmount,
        ratePct: deal.commissionPct,
        amount: calc.amount,
        note: 'Created when the deal was converted to a Sold Deal, from the rate on the deal.',
        createdById: user.id,
      },
    });
    await this.event(entry.id, dealId, 'created', user, { toStatus: 'calculated', newAmount: entry.amount });
    this.logger.log(`Commission entry created for sold deal ${deal.bookingNo}`);
    return 1 + (await this.createCashBonusLine(dealId, deal, agency.name, user));
  }

  /** The agency's Cash Bonus as its own Draft line, when the deal has one. Returns 1 if created. */
  private async createCashBonusLine(
    dealId: string,
    deal: { agencyId: string | null; cashBonus: number | null },
    agencyName: string,
    user: RequestUser | null,
  ): Promise<number> {
    const amount = round2(deal.cashBonus ?? 0);
    if (!deal.agencyId || !(amount > 0)) return 0;
    const entry = await this.prisma.dealCommission.create({
      data: {
        bookingId: dealId,
        recipientType: 'agency',
        recipientId: deal.agencyId,
        recipientName: agencyName,
        basisType: 'custom',
        basisAmount: amount,
        fixedAmount: amount,
        amount,
        lineKind: 'cash_bonus',
        note: "Cash Bonus — paid to the agency on top of its commission, from the deal's Cash Bonus.",
        createdById: user?.id ?? null,
      },
    });
    await this.event(entry.id, dealId, 'created', user, { toStatus: 'calculated', newAmount: amount });
    return 1;
  }

  /**
   * The deal's Cash Bonus was changed. A Draft bonus line follows it (a zero bonus cancels the Draft);
   * a submitted or approved line is locked and is left alone — the panel shows the difference so a
   * person can issue an adjustment. A deal with no entries yet gets its line when it is sold.
   */
  async syncCashBonus(dealId: string, user: RequestUser | null): Promise<'updated' | 'created' | 'cancelled' | 'locked' | 'none'> {
    const deal = await this.loadDeal(dealId);
    const amount = round2(deal.cashBonus ?? 0);
    const entries = await this.prisma.dealCommission.findMany({ where: { bookingId: dealId } });
    if (!entries.length) return 'none';
    const lines = entries.filter((e) => e.lineKind === 'cash_bonus' && !e.isAdjustment && !['cancelled', 'rejected', 'reversed'].includes(e.status));
    if (!lines.length) {
      if (!(amount > 0) || !deal.agencyId) return 'none';
      const agency = await this.prisma.agency.findUnique({ where: { id: deal.agencyId }, select: { name: true } });
      if (!agency) return 'none';
      await this.createCashBonusLine(dealId, deal, agency.name, user);
      this.realtime.emitChange('deals', { id: dealId });
      return 'created';
    }
    const draft = lines.find((e) => e.status === 'calculated');
    if (!draft) return 'locked';
    if (round2(draft.amount) === amount) return 'none';
    if (!(amount > 0)) {
      await this.prisma.dealCommission.update({ where: { id: draft.id }, data: { status: 'cancelled' } });
      await this.event(draft.id, dealId, 'cancel', user, { fromStatus: 'calculated', toStatus: 'cancelled', reason: 'Cash Bonus removed from the deal' });
      this.realtime.emitChange('deals', { id: dealId });
      return 'cancelled';
    }
    await this.prisma.dealCommission.update({
      where: { id: draft.id },
      data: { fixedAmount: amount, basisAmount: amount, amount },
    });
    await this.event(draft.id, dealId, 'recalculated', user, { oldAmount: draft.amount, newAmount: amount, reason: 'Cash Bonus on the deal changed' });
    await this.audit.log(user?.id ?? undefined, 'update', 'deal_commission', draft.id, {
      changes: ['amount'], before: { amount: draft.amount }, after: { amount }, remark: 'Cash Bonus on the deal changed',
    });
    this.realtime.emitChange('deals', { id: dealId });
    return 'updated';
  }

  private async event(
    commissionId: string,
    bookingId: string,
    action: string,
    user: RequestUser | null,
    d: { fromStatus?: string | null; toStatus?: string | null; oldAmount?: number | null; newAmount?: number | null; reason?: string | null } = {},
  ) {
    await this.prisma.dealCommissionEvent.create({
      data: {
        commissionId,
        bookingId,
        action,
        fromStatus: d.fromStatus ?? null,
        toStatus: d.toStatus ?? null,
        oldAmount: d.oldAmount ?? null,
        newAmount: d.newAmount ?? null,
        reason: d.reason ?? null,
        actorId: user?.id ?? null,
        actorName: user?.name ?? 'System',
      },
    }).catch((e) => this.logger.warn(`commission event not written: ${(e as Error).message}`));
  }

  /** One entry's history, newest first. */
  async history(entryId: string) {
    return this.prisma.dealCommissionEvent.findMany({
      where: { commissionId: entryId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  // ── Across deals ──────────────────────────────────────────────────────────

  /**
   * The Commission page. Deleted deals and legacy imports are filtered OUT from the start
   * (CODE_AUDIT §4) — a total that counts a deleted deal is worse than no total at all.
   */
  async list(user: RequestUser, params: {
    q?: string; status?: string; recipientType?: string; from?: string; to?: string;
    // PR 4 — the summary's filters
    project?: string; agencyId?: string; agencyType?: string; lineKind?: string;
  } = {}) {
    // Every recipient's amount across every deal is a management figure, so this page is
    // manager/admin/super_admin only. A salesperson reads the entries on their own deals instead.
    assertInternal(user, 'Commission');
    if (!seesEveryDeal(user)) {
      throw new ForbiddenException('The Commission list is for managers and administrators. You can see the commission on each of your own deals.');
    }
    const where: Record<string, unknown> = {};
    if (params.status) where.status = params.status;
    if (params.recipientType) where.recipientType = params.recipientType;
    if (params.lineKind === 'commission' || params.lineKind === 'cash_bonus') where.lineKind = params.lineKind;
    const calculated = businessInstants(dayRangeFilter(params.from, params.to)); // calculatedAt is a timestamp
    if (calculated) where.calculatedAt = calculated;
    const entries = await this.prisma.dealCommission.findMany({ where, orderBy: { calculatedAt: 'desc' }, take: 2000 });
    if (!entries.length) return { rows: [], totals: totals([]), summary: summarise([]), options: { projects: [], agencies: [] } };

    const deals = await this.prisma.booking.findMany({
      where: {
        id: { in: [...new Set(entries.map((e) => e.bookingId))] },
        deletedAt: null,
        dataScope: { not: 'legacy' },
      },
      // contractDate (owner, 2026-10-05): the agency's commission falls due a week after it.
      select: { id: true, bookingNo: true, dealName: true, customerName: true, projectName: true, sellingPrice: true, agencyId: true, contractDate: true },
    });
    const byId = new Map(deals.map((d) => [d.id, d]));
    const live = entries.filter((e) => byId.has(e.bookingId));

    // The deal's agency (and its type) — every line on a deal is grouped under the agency that brought it.
    const agencyIds = [...new Set(deals.map((d) => d.agencyId).filter(Boolean) as string[])];
    const agencies = agencyIds.length
      ? await this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true, agencyType: true } })
      : [];
    const agencyById = new Map(agencies.map((a) => [a.id, a]));

    const q = String(params.q ?? '').trim().toLowerCase();
    const joined = live
      .map((e) => {
        const d = byId.get(e.bookingId)!;
        const a = d.agencyId ? agencyById.get(d.agencyId) : undefined;
        // When this one falls due, worked out from the deal's contract date rather than stored,
        // so correcting the contract date corrects the due date with it.
        const due = commissionDue(e, d.contractDate);
        return {
          ...e,
          bookingNo: d.bookingNo,
          dealName: d.dealName,
          customerName: d.customerName,
          projectName: d.projectName,
          agencyId: d.agencyId ?? null,
          agencyName: a?.name ?? null,
          agencyType: a?.agencyType ?? null,
          contractDate: d.contractDate ? d.contractDate.toISOString().slice(0, 10) : null,
          dueDate: due.dueDate,
          dueState: due.state,
          daysOverdue: due.daysOverdue,
        };
      })
      .filter((r) => (q ? `${r.recipientName} ${r.bookingNo} ${r.customerName ?? ''} ${r.dealName ?? ''}`.toLowerCase().includes(q) : true));

    // The project / agency choices come from what the other filters left, before these two narrow it.
    const options = {
      projects: [...new Set(joined.map((r) => r.projectName).filter(Boolean) as string[])].sort(),
      agencies: [...new Map(joined.filter((r) => r.agencyId).map((r) => [r.agencyId!, { id: r.agencyId!, name: r.agencyName ?? '—' }])).values()]
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
    const rows = joined.filter((r) =>
      (!params.project || r.projectName === params.project) &&
      (!params.agencyId || r.agencyId === params.agencyId) &&
      (!params.agencyType || (params.agencyType === 'none' ? !r.agencyType : r.agencyType === params.agencyType)));

    return { rows, totals: totals(rows), summary: summarise(rows), options };
  }
}
