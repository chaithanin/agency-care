import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../notification-outbox/outbox.service';
import { RequestUser } from '../common/current-user.decorator';
import { bangkokToday, endOfDayExclusive, parseDayUTC } from '../common/day-range';
import {
  HoldingActor, daysRemaining, effectiveStatus, expiryAfterLastDay, expiryOf, extensionError, holdDurationError,
  isHoldingManager, isLive, lastDayOf, summarise, visibilityFilter,
} from './holding.rules';
import {
  ClosingSchedule, isComplete, isContactMethod, isOverdue, planClosingFollowUps, scheduleError,
  shouldCreateRecurring,
} from './follow-up.rules';
import {
  ReportHolding, agencyReport, closerPerformance, expiryReport, isReportName, overview,
  refundReport, sellerPerformance,
} from './reports.rules';
import { holdingPeople, idsToResolve } from './holding-people.rules';

/**
 * Holding Unit Management — phase 1: the record, the period, the list and the dashboard.
 *
 * What is deliberately NOT here yet, so the phases are honest rather than half-built everywhere:
 * the three closing follow-ups, the two-day recurring seller task, the refund workflow with the
 * manager meeting, and the five reports. Phase 1 is the record those all hang off; shipping it
 * first means the follow-ups and the refund steps attach to something real.
 *
 * `Unit.status` is left alone. A holding says who holds a unit and until when; whether the unit is
 * available is the inventory's answer, and writing both would create two sources of truth about the
 * same unit.
 */
@Injectable()
export class HoldingService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private outbox: OutboxService,
  ) {}

  async actorOf(user: RequestUser): Promise<HoldingActor> {
    const emp = await this.prisma.employee
      .findFirst({ where: { userId: user.id }, select: { id: true } })
      .catch(() => null);
    return { userId: user.id, role: user.role, employeeId: emp?.id ?? null };
  }

  private async genHoldingNo(): Promise<string> {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    const prefix = `HU-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
    const count = await this.prisma.holdingUnit.count({ where: { holdingNo: { startsWith: prefix } } });
    return `${prefix}-${p(count + 1)}`;
  }

  /**
   * Names for the ids on a set of holdings — two queries, whatever the number of rows.
   *
   * Phase 1 showed `sellerId` in the Seller column, which was visibly unfinished rather than
   * quietly wrong, and that was the right trade at the time. This is the finish: the name travels
   * WITH the row, and `null` when no employee carries that id any more, so the page can fall back
   * to the id instead of printing an empty cell for a holding whose seller has left.
   */
  private async nameMaps(rows: Record<string, unknown>[]) {
    const id = (row: Record<string, unknown>, field: string) => {
      const v = row[field];
      return typeof v === 'string' && v ? v : null;
    };
    const employeeIds = [...new Set(rows.flatMap((r) => [id(r, 'sellerId'), id(r, 'closerId'), id(r, 'managerId')]).filter(Boolean) as string[])];
    const agencyIds = [...new Set(rows.map((r) => id(r, 'agencyId')).filter(Boolean) as string[])];
    const [emps, ags] = await Promise.all([
      employeeIds.length
        ? this.prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, name: true } }).catch(() => [])
        : Promise.resolve([] as { id: string; name: string }[]),
      agencyIds.length
        ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }).catch(() => [])
        : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    return {
      employee: new Map(emps.map((e) => [e.id, e.name])),
      agency: new Map(ags.map((a) => [a.id, a.name])),
    };
  }

  /** The four names a holding row carries, added beside the ids rather than replacing them. */
  private named<T extends Record<string, unknown>>(
    row: T,
    maps: { employee: Map<string, string>; agency: Map<string, string> },
  ) {
    const look = (kind: 'employee' | 'agency', field: string) => {
      const v = row[field];
      return typeof v === 'string' && v ? maps[kind].get(v) ?? null : null;
    };
    return {
      ...row,
      sellerName: look('employee', 'sellerId'),
      closerName: look('employee', 'closerId'),
      managerName: look('employee', 'managerId'),
      agencyName: look('agency', 'agencyId'),
    };
  }

  /** The shape every list and detail returns: the stored row plus what the dates mean today. */
  private shape(row: Record<string, unknown>, now: Date) {
    const expiresAt = row.expiresAt as Date | null;
    return {
      ...row,
      effectiveStatus: effectiveStatus(String(row.status ?? 'active'), expiresAt, now),
      daysRemaining: daysRemaining(expiresAt, now),
      lastDay: row.startDate && row.holdDays
        ? lastDayOf(row.startDate as Date, Number(row.holdDays))
        : null,
    };
  }

  async create(actor: HoldingActor, dto: {
    project: string; room: string; buyerName: string;
    building?: string; unitId?: string; unitSize?: string; sellingPrice?: number;
    bookingId?: string; customerLeadId?: string;
    buyerPhone?: string; buyerEmail?: string; buyerNote?: string;
    quotationNo?: string; quotationDate?: string; quotationAmount?: number;
    agencyId?: string; agencyContact?: string; agentName?: string; agentPhone?: string; agentEmail?: string;
    sellerId?: string; closerId?: string; managerId?: string;
    startDate: string; holdDays: number; durationReason?: string;
    holdingAmount?: number; paidAt?: string; paymentMethod?: string; paymentRef?: string;
    refundable?: boolean; refundTerms?: string;
  }) {
    if (visibilityFilter(actor) === 'none') throw new ForbiddenException('Holdings are not available to agency accounts');
    for (const [field, value] of [['project', dto.project], ['room', dto.room], ['buyerName', dto.buyerName]]) {
      if (!String(value ?? '').trim()) throw new BadRequestException(`${field} is required`);
    }
    const durationProblem = holdDurationError(Number(dto.holdDays), {
      byManager: isHoldingManager(actor), reason: dto.durationReason,
    });
    if (durationProblem) throw new BadRequestException(durationProblem);

    const start = parseDayUTC(dto.startDate);
    if (!start) throw new BadRequestException('The start date is not a date');
    const expiresAt = expiryOf(dto.startDate, Number(dto.holdDays));
    if (!expiresAt) throw new BadRequestException('The holding period could not be worked out');

    // The deal this holding was raised from, when there is one. It supplies two things: the
    // holding amount, and who the holding belongs to.
    const deal = dto.bookingId
      ? await this.prisma.booking
        .findUnique({ where: { id: dto.bookingId }, select: { bookingFee: true, saleId: true, closerId: true } })
        .catch(() => null)
      : null;

    // Prefilled from the deal, stored separately: the refund workflow must never rewrite the
    // booking's own fee (assumption 2 in holding.rules.ts).
    const holdingAmount = dto.holdingAmount ?? deal?.bookingFee ?? null;

    // Seller, closer and manager are EMPLOYEE ids here; a deal's are USER ids. Whatever arrives is
    // resolved to an employee before it is stored - see holding-people.rules.ts for what went
    // wrong when it was not.
    const wanted = idsToResolve(dto, deal);
    const staff = wanted.length
      ? await this.prisma.employee.findMany({
          where: { OR: [{ id: { in: wanted } }, { userId: { in: wanted } }] },
          select: { id: true, userId: true },
        })
      : [];
    const people = holdingPeople(dto, deal, staff, actor.employeeId);

    const created = await this.prisma.holdingUnit.create({
      data: {
        holdingNo: await this.genHoldingNo(),
        project: dto.project.trim(), room: dto.room.trim(), building: dto.building ?? null,
        unitId: dto.unitId ?? null, unitSize: dto.unitSize ?? null, sellingPrice: dto.sellingPrice ?? null,
        bookingId: dto.bookingId ?? null, customerLeadId: dto.customerLeadId ?? null,
        buyerName: dto.buyerName.trim(), buyerPhone: dto.buyerPhone ?? null,
        buyerEmail: dto.buyerEmail ?? null, buyerNote: dto.buyerNote ?? null,
        quotationNo: dto.quotationNo ?? null,
        quotationDate: dto.quotationDate ? parseDayUTC(dto.quotationDate) ?? null : null,
        quotationAmount: dto.quotationAmount ?? null,
        agencyId: dto.agencyId ?? null, agencyContact: dto.agencyContact ?? null,
        agentName: dto.agentName ?? null, agentPhone: dto.agentPhone ?? null, agentEmail: dto.agentEmail ?? null,
        sellerId: people.sellerId,
        closerId: people.closerId, managerId: people.managerId,
        createdById: actor.employeeId ?? null,
        startDate: start, holdDays: Number(dto.holdDays), expiresAt,
        durationReason: dto.durationReason ?? null,
        holdingAmount, paidAt: dto.paidAt ? parseDayUTC(dto.paidAt) ?? null : null,
        paymentMethod: dto.paymentMethod ?? null, paymentRef: dto.paymentRef ?? null,
        refundable: dto.refundable ?? true, refundTerms: dto.refundTerms ?? null,
      },
    });
    // Section 4's three closing follow-ups, planned from the period the holding was given. They
    // are rows from the start rather than created later by a job, so a seller can see the plan the
    // moment the holding exists - and so the recurring schedule has something to yield to.
    await this.planFollowUps(created.id, created.startDate, created.holdDays, people.sellerId)
      .catch(() => {});
    // `holding_assigned` (section 13). The switch for this has existed since phase 3 with nothing
    // sending it, which is worse than no switch: somebody turns it off and believes they changed
    // something. The seller and the Closer are told, never the person who just typed it in - they
    // know, and a notification about your own click is noise that teaches people to ignore the rest.
    await this.notifyAssigned(actor, created).catch(() => {});
    await this.audit.log(actor.userId, 'create', 'holding_unit', created.id, {
      holdingNo: created.holdingNo, project: created.project, room: created.room,
      holdDays: created.holdDays, expiresAt: created.expiresAt,
    }).catch(() => {});
    const shaped = this.shape(created as never, new Date());
    return this.named(shaped, await this.nameMaps([shaped]));
  }

  /**
   * Tell the seller and the Closer that a unit is being held for their customer.
   *
   * In-app only, as the registry says: this fires the moment a holding is typed in, usually with
   * the seller in the room, so it is a record to come back to rather than something to interrupt a
   * phone with. The refId is the holding, so a retried create cannot send it twice.
   */
  private async notifyAssigned(actor: HoldingActor, h: {
    id: string; holdingNo: string; project: string; room: string; buyerName: string;
    sellerId: string | null; closerId: string | null; startDate: Date; holdDays: number;
  }): Promise<number> {
    const to = await this.outbox.userIdsForEmployees([h.sellerId, h.closerId]);
    const recipients = to.filter((userId) => userId !== actor.userId);
    if (!recipients.length) return 0;
    // The same `lastDayOf` the list and the reminders use, so "held until" is the same day there.
    const lastDay = lastDayOf(h.startDate, h.holdDays);
    return this.outbox.emit('holding_assigned', recipients, {
      refId: `holding-assigned:${h.id}`,
      link: '/holdings',
      title: `${h.project} ${h.room} is on hold for ${h.buyerName}`,
      body: `${h.holdingNo} · held until ${lastDay ?? ''}\nThe follow-ups are already planned — recording what happens is what completes each one.`,
    });
  }

  /**
   * Plan the three closing follow-ups for a holding (section 4).
   *
   * Idempotent on purpose: the unique index on (holding, kind, due day) means a second call cannot
   * create a second row for the same day, so this can be re-run after a schedule change without
   * checking first. A schedule the rules refuse plans nothing rather than planning something odd.
   */
  async planFollowUps(
    holdingId: string,
    startDate: Date,
    holdDays: number,
    sellerId: string | null,
    schedule?: ClosingSchedule,
  ) {
    const startDay = startDate.toISOString().slice(0, 10);
    if (schedule && scheduleError(schedule, holdDays)) {
      throw new BadRequestException(scheduleError(schedule, holdDays) as string);
    }
    const planned = planClosingFollowUps(startDay, holdDays, schedule);
    for (const f of planned) {
      await this.prisma.holdingFollowUp.create({
        data: {
          holdingId, kind: 'closing', no: f.no,
          dueDay: new Date(`${f.dueDay}T00:00:00.000Z`), sellerId,
        },
      }).catch(() => undefined); // the unique index is the guard; a repeat is not an error
    }
    return this.listFollowUps(holdingId);
  }

  listFollowUps(holdingId: string) {
    return this.prisma.holdingFollowUp.findMany({
      where: { holdingId }, orderBy: [{ dueDay: 'asc' }],
    });
  }

  /**
   * Record what happened on a follow-up — which is what completes it (section 4: "must not mark a
   * follow-up as completed until the seller records the outcome").
   *
   * So `result` is required here. Everything else is optional, because a seller who rang and got
   * no answer still has an outcome to record, and refusing the save for a missing probability would
   * teach them to type anything into it.
   */
  async recordFollowUp(actor: HoldingActor, id: string, dto: {
    result: string; method?: string; customerFeedback?: string; probability?: number;
    nextAction?: string; nextActionDue?: string; note?: string;
  }) {
    if (visibilityFilter(actor) === 'none') throw new ForbiddenException('Holdings are not available to agency accounts');
    if (!dto.result?.trim()) throw new BadRequestException('Record what happened before completing a follow-up');
    if (dto.method && !isContactMethod(dto.method)) throw new BadRequestException('That is not a contact method');
    if (dto.probability !== undefined && dto.probability !== null
      && (!Number.isInteger(dto.probability) || dto.probability < 0 || dto.probability > 100)) {
      throw new BadRequestException('The closing probability is a whole number between 0 and 100');
    }
    const row = await this.prisma.holdingFollowUp.findUnique({ where: { id }, include: { holding: true } });
    if (!row) throw new NotFoundException('Follow-up not found');
    if (visibilityFilter(actor) === 'own') {
      const mine = actor.employeeId ?? '__none__';
      if (row.holding.sellerId !== mine && row.holding.closerId !== mine) {
        throw new ForbiddenException('This is not your holding');
      }
    }
    const updated = await this.prisma.holdingFollowUp.update({
      where: { id },
      data: {
        result: dto.result.trim(), method: dto.method ?? row.method,
        customerFeedback: dto.customerFeedback ?? row.customerFeedback,
        probability: dto.probability ?? row.probability,
        nextAction: dto.nextAction ?? row.nextAction,
        nextActionDue: dto.nextActionDue ? parseDayUTC(dto.nextActionDue) ?? null : row.nextActionDue,
        note: dto.note ?? row.note,
        completedAt: new Date(), completedById: actor.employeeId ?? null,
      },
    });
    await this.audit.log(actor.userId, 'update', 'holding_follow_up', id, {
      holdingId: row.holdingId, kind: row.kind, no: row.no, probability: updated.probability,
    }).catch(() => {});
    return updated;
  }

  /**
   * Create today's recurring follow-up for a holding, if one is due and nothing else covers it.
   *
   * The decision is `shouldCreateRecurring` in the rules; this only supplies the facts. Returns the
   * row it made, or null - and null is the normal answer on most days.
   */
  async ensureRecurringFollowUp(holdingId: string, day: string, now = new Date()) {
    const holding = await this.prisma.holdingUnit.findUnique({
      where: { id: holdingId },
      include: { followUps: true },
    });
    if (!holding) return null;
    const existing = holding.followUps.map((f) => ({
      kind: f.kind as 'closing' | 'recurring',
      dueDay: f.dueDay.toISOString().slice(0, 10),
      result: f.result,
      completedAt: f.completedAt,
    }));
    if (!shouldCreateRecurring({ day, live: isLive(holding.status, holding.expiresAt, now), existing })) {
      return null;
    }
    return this.prisma.holdingFollowUp.create({
      data: {
        holdingId, kind: 'recurring', dueDay: new Date(`${day}T00:00:00.000Z`),
        sellerId: holding.sellerId,
      },
    }).catch(() => null); // the unique index settles a race between two runs
  }

  /** Follow-ups that are late, for the reminder job and for a manager's list. */
  async overdueFollowUps(today: string) {
    const rows = await this.prisma.holdingFollowUp.findMany({
      where: { result: null, dueDay: { lt: new Date(`${today}T00:00:00.000Z`) } },
      include: { holding: true },
      orderBy: { dueDay: 'asc' },
    });
    return rows.filter((r) => isOverdue(
      { kind: r.kind as 'closing' | 'recurring', dueDay: r.dueDay.toISOString().slice(0, 10), result: r.result },
      today,
    ));
  }

  /**
   * The list, filtered by what the caller may see.
   *
   * A seller sees the holdings they are the seller or the closer on - not "everything in their
   * project", because a holding carries a buyer's phone number and a quotation. A manager sees all.
   * An agency account sees none and is told so rather than handed an empty list.
   */
  async list(actor: HoldingActor, q: {
    status?: string; project?: string; building?: string; room?: string;
    sellerId?: string; closerId?: string; managerId?: string; agencyId?: string;
    refundStatus?: string; refundable?: string;
    from?: string; to?: string; expiringInDays?: string; search?: string;
  } = {}) {
    const scope = visibilityFilter(actor);
    if (scope === 'none') throw new ForbiddenException('Holdings are not available to agency accounts');

    const where: Record<string, unknown> = {};
    if (scope === 'own') {
      const mine = actor.employeeId ?? '__none__';
      where.OR = [{ sellerId: mine }, { closerId: mine }];
    }
    if (q.status) where.status = q.status;
    if (q.project) where.project = q.project;
    if (q.building) where.building = q.building;
    if (q.room) where.room = { contains: q.room, mode: 'insensitive' };
    if (q.sellerId) where.sellerId = q.sellerId;
    if (q.closerId) where.closerId = q.closerId;
    if (q.managerId) where.managerId = q.managerId;
    if (q.agencyId) where.agencyId = q.agencyId;
    if (q.refundStatus) where.refundStatus = q.refundStatus;
    if (q.refundable === 'true' || q.refundable === 'false') where.refundable = q.refundable === 'true';

    // Half-open on the start date, through the helper, so the last day of a range is never dropped.
    const from = parseDayUTC(q.from);
    const to = endOfDayExclusive(q.to);
    if (from || to) where.startDate = { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) };

    if (q.search?.trim()) {
      const s = q.search.trim();
      const search = [
        { buyerName: { contains: s, mode: 'insensitive' } },
        { buyerPhone: { contains: s } },
        { buyerEmail: { contains: s, mode: 'insensitive' } },
        { holdingNo: { contains: s, mode: 'insensitive' } },
        { room: { contains: s, mode: 'insensitive' } },
      ];
      where.AND = [...(where.AND as unknown[] ?? []), { OR: search }];
    }

    const rows = await this.prisma.holdingUnit.findMany({
      where, orderBy: [{ expiresAt: 'asc' }], include: { extensions: { orderBy: { createdAt: 'desc' } } },
    });
    const now = new Date();
    let shaped = rows.map((r) => this.shape(r as never, now));

    // "Expiring within N days" is counted from the rows, after the effective status is known: a
    // holding that already ran out is not expiring, and one stored as active but past its expiry is.
    const within = Number(q.expiringInDays);
    if (Number.isFinite(within) && within >= 0) {
      shaped = shaped.filter((r) => r.effectiveStatus === 'active' && r.daysRemaining !== null && r.daysRemaining <= within);
    }
    // Names last, over the rows that survived the filter - no point resolving a name for a row
    // nobody is going to see.
    const maps = await this.nameMaps(shaped);
    return shaped.map((r) => this.named(r, maps));
  }

  async get(actor: HoldingActor, id: string) {
    const scope = visibilityFilter(actor);
    if (scope === 'none') throw new ForbiddenException('Holdings are not available to agency accounts');
    const row = await this.prisma.holdingUnit.findUnique({
      where: { id }, include: { extensions: { orderBy: { createdAt: 'desc' } } },
    });
    if (!row) throw new NotFoundException('Holding not found');
    if (scope === 'own') {
      const mine = actor.employeeId ?? '__none__';
      if (row.sellerId !== mine && row.closerId !== mine) throw new ForbiddenException('This is not your holding');
    }
    const shaped = this.shape(row as never, new Date());
    return this.named(shaped, await this.nameMaps([shaped]));
  }

  /**
   * The six reports of section 11, over the rows the caller may see.
   *
   * One query, six aggregations: a report that fetched its own rows could disagree with the list
   * and with the other reports, which is the way a set of figures loses its audience. The
   * aggregation itself is in reports.rules.ts, where the definitions are written down.
   */
  async report(actor: HoldingActor, name: string, q: { project?: string; from?: string; to?: string; groupBy?: string } = {}) {
    if (!isReportName(name)) throw new BadRequestException('There is no such report');
    const scope = visibilityFilter(actor);
    if (scope === 'none') throw new ForbiddenException('Holdings are not available to agency accounts');

    const where: Record<string, unknown> = {};
    if (scope === 'own') {
      const mine = actor.employeeId ?? '__none__';
      where.OR = [{ sellerId: mine }, { closerId: mine }];
    }
    if (q.project) where.project = q.project;
    const from = parseDayUTC(q.from);
    const to = endOfDayExclusive(q.to);
    if (from || to) where.startDate = { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) };

    const rows = await this.prisma.holdingUnit.findMany({
      where,
      include: { followUps: true, refunds: true },
      orderBy: { startDate: 'desc' },
    });
    const now = new Date();
    const today = bangkokToday(now);
    const shaped: ReportHolding[] = rows.map((h) => ({
      id: h.id, holdingNo: h.holdingNo, project: h.project, building: h.building, room: h.room,
      status: h.status, expiresAt: h.expiresAt, holdingAmount: h.holdingAmount, refundable: h.refundable,
      sellerId: h.sellerId, closerId: h.closerId, managerId: h.managerId,
      agencyId: h.agencyId, agentName: h.agentName,
      followUps: h.followUps.map((f) => ({
        kind: f.kind, dueDay: f.dueDay.toISOString().slice(0, 10), result: f.result, probability: f.probability,
      })),
      refunds: h.refunds.map((r) => ({
        status: r.status, requestedAt: r.requestedAt, requestedAmount: r.requestedAmount,
        approvedAmount: r.approvedAmount, paidAt: r.paidAt, resolution: r.resolution,
        refundableAtRequest: r.refundableAtRequest,
      })),
    }));

    // Names for the reports that group BY a person or an agency. The aggregation stays pure and
    // keyed on ids - two sellers can share a first name, and an id is what joins back to the list -
    // so the name is decoration added here, after the arithmetic.
    const maps = await this.nameMaps(shaped.map((h) => ({ ...h })));
    // One rule for the whole report set: `name` is the name when we have one and the id when we do
    // not, never blank. A row for a seller who has left still has to be findable, and an empty
    // first column would hide a figure instead of explaining it.
    const label = (kind: 'employee' | 'agency', id?: string | null) =>
      (id ? maps[kind].get(id) ?? id : '');

    switch (name) {
      case 'overview': {
        const by = (['project', 'room', 'seller', 'closer', 'agency'] as const)
          .find((g) => g === q.groupBy) ?? 'project';
        const person = by === 'seller' || by === 'closer';
        const grouped = overview(shaped, by, now).map((r) => (
          person || by === 'agency'
            ? { ...r, label: label(by === 'agency' ? 'agency' : 'employee', r.key) || r.label }
            : r
        ));
        return { report: name, groupBy: by, rows: grouped, holdings: shaped.length };
      }
      case 'seller':
        return {
          report: name, holdings: shaped.length,
          rows: sellerPerformance(shaped, now, today).map((r) => ({ ...r, name: label('employee', r.employeeId) })),
        };
      case 'closer':
        return {
          report: name, holdings: shaped.length,
          rows: closerPerformance(shaped, now, today).map((r) => ({ ...r, name: label('employee', r.employeeId) })),
        };
      case 'agency':
        return {
          report: name, holdings: shaped.length,
          rows: agencyReport(shaped, now).map((r) => ({ ...r, name: label('agency', r.agencyId) })),
        };
      case 'refund':
        return { report: name, totals: refundReport(shaped, now), holdings: shaped.length };
      default:
        return { report: name, rows: expiryReport(shaped, now, today), holdings: shaped.length };
    }
  }

  /** The dashboard cards (section 8), counted from the rows the caller may see. */
  async summary(actor: HoldingActor, q: { project?: string } = {}) {
    const rows = await this.list(actor, { project: q.project });
    return summarise(rows as never, new Date());
  }

  /**
   * Extend the deadline: a manager only, forwards only, with a reason - and the old expiry is kept
   * as a row rather than overwritten, which is what section 6's "change history" asks for.
   */
  async extend(actor: HoldingActor, id: string, dto: { newLastDay: string; reason: string }) {
    if (!isHoldingManager(actor)) throw new ForbiddenException('Only a manager may extend a holding');
    const row = await this.prisma.holdingUnit.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Holding not found');

    const problem = extensionError({
      currentExpiry: row.expiresAt, newLastDay: dto.newLastDay,
      byManager: true, reason: dto.reason,
    });
    if (problem) throw new BadRequestException(problem);
    // the same Bangkok-midnight rule a new holding gets (holding.rules expiryAfterLastDay)
    const nextExpiry = expiryAfterLastDay(dto.newLastDay);
    if (!nextExpiry) throw new BadRequestException('The new last day is not a date');

    const [updated] = await this.prisma.$transaction([
      this.prisma.holdingUnit.update({
        where: { id },
        data: { expiresAt: nextExpiry, status: 'active' },
      }),
      this.prisma.holdingExtension.create({
        data: {
          holdingId: id, fromExpiry: row.expiresAt, toExpiry: nextExpiry,
          reason: dto.reason.trim(), approvedById: actor.employeeId ?? null,
        },
      }),
    ]);
    await this.audit.log(actor.userId, 'update', 'holding_unit', id, {
      action: 'extend', from: row.expiresAt, to: nextExpiry, reason: dto.reason,
    }).catch(() => {});
    return this.shape(updated as never, new Date());
  }

  /**
   * Record how the holding ended (section 6's "final decision").
   *
   * `refund_requested` is NOT settable here: that belongs to the refund workflow in a later phase,
   * which has to capture the customer's reason and notify a manager. Accepting it here would let a
   * refund be recorded with none of that.
   */
  async decide(actor: HoldingActor, id: string, dto: { decision: string; note?: string }) {
    const allowed = ['closed', 'cancelled', 'expired'];
    if (!allowed.includes(dto.decision)) {
      throw new BadRequestException(`The decision must be one of: ${allowed.join(', ')}`);
    }
    const row = await this.prisma.holdingUnit.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Holding not found');
    if (visibilityFilter(actor) === 'own') {
      const mine = actor.employeeId ?? '__none__';
      if (row.sellerId !== mine && row.closerId !== mine) throw new ForbiddenException('This is not your holding');
    }
    if (dto.decision === 'cancelled' && !dto.note?.trim()) {
      throw new BadRequestException('Cancelling a holding needs a reason');
    }
    const updated = await this.prisma.holdingUnit.update({
      where: { id },
      data: { status: dto.decision, finalDecisionAt: new Date(), buyerNote: dto.note ?? row.buyerNote },
    });
    await this.audit.log(actor.userId, 'update', 'holding_unit', id, {
      action: 'final_decision', decision: dto.decision, note: dto.note ?? null,
    }).catch(() => {});
    return this.shape(updated as never, new Date());
  }
}
