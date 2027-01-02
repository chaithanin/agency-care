import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { bangkokToday as bangkokDay, businessInstants } from '../common/day-range';
import { can } from '../common/role-access';
import { mayManageRecords } from '../common/mgmt-records-access';
import { ReadTally } from '../common/partial-read';
import type { RequestUser } from '../common/current-user.decorator';
import { HOLDING_DEAL_SELECT, HOLDING_STAGE_KEYS, holdingRow } from '../deals/holding-bucket.rules';
import { loadHoldingExtras } from '../deals/holding-extras';
import { monthsOf } from '../deals/sold-report.rules';
import { mangoConnected } from '../integrations/mango-re/mango-re.client';
import type { MangoSaleRow } from '../integrations/mango-re/mango-sales.rules';
import { soldRoomEvidence } from '../intelligence/sold-agency.reads';
import { dealsOfMangoRooms } from '../work-ledger/room-sales.service';
import { madeAgain } from '../work-ledger/room-sales.rules';
import {
  HOLDING_BASIS, HOLD_OUTCOME_LABEL, HOLD_REFUND_LABEL, NO_AGENCY_FOUND, NO_CLOSER, NO_CLOSER_KEY, REMADE_REMARK, RESIGNED_KEY, SALES_BASIS,
  customerKindLabel, holdClosers, holdMonths, holdStays, holdsByProject, outcomeTotals, quotaLabel, quotaSideOf, salesByProject, salesHoldingRange,
  salesSummary, sqmOf, viewOf, type HoldRefund, type HoldRow, type PeriodHold, type SaleAgencyFrom, type SaleRow,
} from './sales-holding.rules';

/** Guards on reads that are counted in memory, not working limits. */
const MANGO_GUARD = 50_000;
const DEAL_GUARD = 20_000;

/** Who reads these reports (owner, 2027-01-02): management, closers, and the Agency Support Manager / Businessman positions. */
export const SALES_HOLDING_ROLES = ['super_admin', 'admin', 'manager', 'closer'] as const;

const MANGO_SELECT = {
  maincode: true, docno: true, bookNumber: true, contractNumber: true, projectCode: true, projectName: true, unitCode: true, room: true,
  building: true, roomType: true, customerCode: true, customerName: true, saleCode: true, saleName: true, bookDate: true, contractDate: true,
  transferDate: true, cancelDate: true, cancelled: true, amount: true, discount: true, netAmount: true, syncedAt: true,
} as const;

const day = (d: Date | null | undefined) => (d ? bangkokDay(new Date(d)) : null);

/**
 * Sales & Holding (owner, 2027-01-02): Mango's "Agency and sales report" and the "Holding unit for
 * all project" report as one page, for any period. What is counted, and from where, is in
 * sales-holding.rules.ts; this reads it.
 */
@Injectable()
export class SalesHoldingService {
  private readonly logger = new Logger(SalesHoldingService.name);

  constructor(private readonly prisma: PrismaService) {}

  async assertMayRead(user: RequestUser) {
    if (can(user, SALES_HOLDING_ROLES)) return;
    if (await mayManageRecords(this.prisma as never, user)) return;
    throw new ForbiddenException('Sales & Holding is for management, closers and the Agency Support Manager');
  }

  async report(user: RequestUser, q: { from?: string; to?: string; view?: string }) {
    await this.assertMayRead(user);
    const view = viewOf(q.view);
    const period = salesHoldingRange(q.from, q.to);
    const today = bangkokDay();
    const reads = new ReadTally(this.logger, 'Sales & Holding');
    const instants = businessInstants({ gte: period.gte, lt: period.lt }) as { gte: Date; lt: Date };
    const [sales, holding] = await Promise.all([
      view === 'holding' ? null : this.sales(period, instants, reads),
      view === 'sales' ? null : this.holding(period, instants, today, reads),
    ]);
    return { from: period.from, to: period.to, today, view, sales, holding, ...reads.status };
  }

  // ── A. the rooms sold ──────────────────────────────────────────────────────────────────────
  private async sales(period: { from: string; to: string }, at: { gte: Date; lt: Date }, reads: ReadTally) {
    const imports = await this.prisma.agencySaleImport.findMany({
      orderBy: { createdAt: 'desc' }, select: { id: true, project: true, fileName: true, rowCount: true, uploadedByName: true, createdAt: true },
    }).catch(reads.emptyOn('the copies of Mango\'s sales report'));
    const seen = new Set<string>();
    const reportCopies = imports
      .filter((i) => (seen.has(i.project) ? false : (seen.add(i.project), true)))
      .map((i) => ({ project: i.project, fileName: i.fileName, rows: i.rowCount, by: i.uploadedByName, at: i.createdAt.toISOString() }));
    const base = { basis: SALES_BASIS, mango: { connected: mangoConnected(), rows: 0, syncedAt: null as string | null }, reportCopies };
    if (!base.mango.connected) return { ...base, projects: [], summary: salesSummary([]), total: { units: 0, value: 0 } };

    const every = (await this.prisma.mangoSale.findMany({ select: MANGO_SELECT, take: MANGO_GUARD })
      .catch(reads.emptyOn('the Mango sales'))) as unknown as Array<MangoSaleRow & { syncedAt: Date }>;
    const latest = every.reduce<Date | null>((m, r) => (!m || r.syncedAt > m ? r.syncedAt : m), null);
    const rooms = every.filter((r) => !r.cancelled && r.bookDate && r.bookDate >= at.gte && r.bookDate < at.lt);
    const withId = rooms.map((r) => ({ ...r, id: `${r.maincode}:${r.docno}` }));
    const [deals, evidence] = await Promise.all([
      dealsOfMangoRooms(this.prisma, every, rooms, reads),
      soldRoomEvidence(this.prisma, withId, every, period, reads),
    ]);
    const agencyIds = [...new Set([...evidence.values()].flatMap((e) => [e.customer?.agencyId, e.report?.agencyId]).filter(Boolean))] as string[];
    const agencyName = new Map((agencyIds.length
      ? await this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('the agency names'))
      : []).map((a) => [a.id, a.name]));
    const again = madeAgain(every);

    const rows: SaleRow[] = withId.map((r) => {
      const deal = deals.get(`${r.maincode}|${r.docno}`) ?? null;
      const ev = evidence.get(r.id);
      // Mango's own report first, then our deal on the room, then our customer with the buyer's name
      const hit: { id: string | null; name: string | null; from: SaleAgencyFrom } | null =
        ev?.report ? { id: ev.report.agencyId, name: ev.report.agencyName, from: 'mango_report' }
          : deal?.agencyId || deal?.agency ? { id: deal.agencyId, name: deal.agency, from: 'deal' }
            : ev?.customer ? { id: ev.customer.agencyId, name: ev.customer.agencyName, from: 'customer' }
              : null;
      const name = hit ? (hit.id ? agencyName.get(hit.id) ?? hit.name : hit.name) : null;
      const facts = ev?.reportRow ?? null;
      return {
        id: r.id,
        project: r.projectName || r.projectCode || '(no project on the record)',
        area: r.building?.trim() || null,
        room: r.room || r.unitCode || '—',
        customer: r.customerName,
        customerKind: customerKindLabel(facts?.customerType),
        agency: name?.trim() || NO_AGENCY_FOUND,
        agencyId: hit?.id ?? null,
        agencyFrom: name?.trim() ? hit!.from : null,
        bookDate: day(r.bookDate),
        contractDate: day(facts?.contractDate ?? r.contractDate),
        price: r.netAmount,
        seller: r.saleName?.trim() || facts?.saleStaff?.trim() || r.saleCode || 'No seller on the record',
        remark: again.has(`${r.maincode}|${r.docno}`) ? REMADE_REMARK : null,
        number: r.contractNumber || r.bookNumber || null,
        dealId: deal?.id ?? null,
      };
    });
    const projects = salesByProject(rows);
    const summary = salesSummary(projects);
    return {
      ...base,
      mango: { connected: true, rows: every.length, syncedAt: latest ? latest.toISOString() : null },
      projects, summary,
      total: { units: rows.length, value: summary.total.newSoldValue + summary.total.remadeValue },
    };
  }

  // ── B. the rooms on hold ───────────────────────────────────────────────────────────────────
  private async holding(period: { from: string; to: string }, at: { gte: Date; lt: Date }, today: string, reads: ReadTally) {
    const notLegacy = { deletedAt: null, dataScope: { not: 'legacy' } };
    const [now, stages, entered, left] = await Promise.all([
      this.prisma.booking.findMany({
        where: { ...notLegacy, status: { in: HOLDING_STAGE_KEYS } },
        select: { ...HOLDING_DEAL_SELECT, building: true, quotaCategory: true, bookingFee: true, expireDate: true, holdNote: true, holdRefund: true },
        take: DEAL_GUARD,
      }).catch(reads.emptyOn('the deals on hold')),
      this.prisma.dealStage.findMany({ select: { key: true, label: true, isWon: true } }).catch(reads.emptyOn('the deal stages')),
      this.prisma.leadStatusHistory.findMany({
        where: { newStage: { in: HOLDING_STAGE_KEYS }, changedAt: { gte: at.gte, lt: at.lt } }, select: { bookingId: true }, take: DEAL_GUARD,
      }).catch(reads.emptyOn('the stage history')),
      // a deal created on hold has no "went on hold" line; the day it left it does
      this.prisma.leadStatusHistory.findMany({
        where: { oldStage: { in: HOLDING_STAGE_KEYS }, changedAt: { gte: at.gte } }, select: { bookingId: true }, take: DEAL_GUARD,
      }).catch(reads.emptyOn('the stage history')),
    ]);
    const hold = new Set(HOLDING_STAGE_KEYS);
    const won = new Set(stages.filter((s) => s.isWon).map((s) => s.key));
    const stageLabel = new Map(stages.map((s) => [s.key, s.label]));

    // the deals whose stays may have begun in the period, and all their history
    const ids = [...new Set([...entered, ...left].map((h) => h.bookingId).concat(now.map((d) => d.id)))];
    const [periodDeals, history] = await Promise.all([
      ids.length
        ? this.prisma.booking.findMany({
          where: { ...notLegacy, id: { in: ids } },
          select: { id: true, bookingNo: true, status: true, createdAt: true, closerId: true, customerName: true, unit: true, projectName: true, projectId: true, interestedProjects: true, unitIds: true, unitId: true },
          take: DEAL_GUARD,
        }).catch(reads.emptyOn('the deals of the period\'s holds'))
        : [],
      ids.length
        ? this.prisma.leadStatusHistory.findMany({
          where: { bookingId: { in: ids } }, orderBy: { changedAt: 'asc' }, select: { bookingId: true, oldStage: true, newStage: true, changedAt: true },
        }).catch(reads.emptyOn('the stage history'))
        : [],
    ]);

    const everyDeal = [...now, ...periodDeals];
    const [extras, units, people, agencies] = await Promise.all([
      loadHoldingExtras(this.prisma as never, everyDeal),
      this.units(everyDeal, reads),
      this.people([...everyDeal.flatMap((d) => [d.closerId, 'saleId' in d ? d.saleId : null])].filter(Boolean) as string[], reads),
      this.agencyNames(now.map((d) => d.agencyId).filter(Boolean) as string[], reads),
    ]);
    const userName = new Map([...people].map(([id, p]) => [id, p.name]));

    // the rooms on hold now, as the owner's "Holding unit for all project" lists them
    const rows: HoldRow[] = [];
    for (const d of now) {
      const r = holdingRow(d, { user: userName, agency: agencies, project: extras.project, unit: extras.unit, enteredAt: extras.enteredAt });
      if (!r) continue;
      const mine = [...new Set([d.unitId, ...(d.unitIds ?? [])].filter(Boolean) as string[])].map((id) => units.get(id)).filter((u): u is NonNullable<typeof u> => !!u);
      const sizes = mine.map((u) => sqmOf(u.size)).filter((n): n is number => n != null);
      const until = day(d.expireDate);
      const refund = (d.holdRefund && d.holdRefund in HOLD_REFUND_LABEL ? d.holdRefund : null) as HoldRefund | null;
      rows.push({
        dealId: d.id, bookingNo: d.bookingNo ?? null, project: r.project,
        building: d.building?.trim() || mine[0]?.building || null,
        unit: r.room, quota: quotaLabel(d.quotaCategory), quotaSide: quotaSideOf(d.quotaCategory),
        sqm: sizes.length ? Math.round(sizes.reduce((n, s) => n + s, 0) * 100) / 100 : null,
        from: r.since ? day(new Date(r.since)) : null, until, expired: !!until && until < today,
        customer: r.customer, agency: r.agency === '—' && r.agent !== '—' ? r.agent : r.agency,
        seller: r.sale, closer: r.closer, paid: d.bookingFee ?? 0, refund,
        remark: [refund ? HOLD_REFUND_LABEL[refund] : null, d.holdNote?.trim() || null].filter(Boolean).join(' · ') || null,
        side: r.side,
      });
    }
    const projects = holdsByProject(rows);

    // every hold that began in the period, and how it ended
    const byDeal = new Map<string, Array<{ oldStage: string | null; newStage: string; changedAt: Date }>>();
    for (const h of history) byDeal.set(h.bookingId, [...(byDeal.get(h.bookingId) ?? []), h]);
    const held: PeriodHold[] = [];
    for (const d of periodDeals) {
      for (const s of holdStays(d, byDeal.get(d.id) ?? [], hold, won)) {
        if (s.enteredAt < at.gte || s.enteredAt >= at.lt) continue;
        const who = d.closerId ? people.get(d.closerId) : undefined;
        const rooms = [...new Set([d.unitId, ...(d.unitIds ?? [])].filter(Boolean) as string[])].map((id) => units.get(id)?.room).filter(Boolean);
        const enteredDay = day(s.enteredAt)!;
        held.push({
          dealId: d.id, bookingNo: d.bookingNo ?? null,
          project: d.projectName || (d.projectId ? extras.project.get(d.projectId) : null) || d.interestedProjects?.[0] || '—',
          unit: d.unit || rooms.join(', ') || '—',
          customer: d.customerName?.trim() || '—',
          closerKey: !d.closerId ? NO_CLOSER_KEY : who && !who.active ? RESIGNED_KEY : d.closerId,
          closer: !d.closerId ? NO_CLOSER : who?.name ?? 'Former staff member',
          day: enteredDay, month: enteredDay.slice(0, 7), leftDay: day(s.leftAt),
          outcome: s.outcome,
          stage: s.to ? stageLabel.get(s.to) ?? s.to : null,
        });
      }
    }
    held.sort((a, b) => a.day.localeCompare(b.day));
    return {
      basis: HOLDING_BASIS, asOf: today,
      projects,
      total: {
        units: rows.length,
        thSqm: Math.round(projects.reduce((n, p) => n + p.thSqm, 0) * 100) / 100,
        fqSqm: Math.round(projects.reduce((n, p) => n + p.fqSqm, 0) * 100) / 100,
        otherSqm: Math.round(projects.reduce((n, p) => n + p.otherSqm, 0) * 100) / 100,
        paid: Math.round(projects.reduce((n, p) => n + p.paid, 0) * 100) / 100,
      },
      outcomes: HOLD_OUTCOME_LABEL,
      months: holdMonths(held, monthsOf(period.from, period.to)),
      closers: holdClosers(held),
      totals: outcomeTotals(held),
      holds: held,
    };
  }

  private async units(deals: Array<{ unitId?: string | null; unitIds?: string[] | null }>, reads: ReadTally) {
    const ids = [...new Set(deals.flatMap((d) => [d.unitId, ...(d.unitIds ?? [])]).filter(Boolean))] as string[];
    const rows = ids.length
      ? await this.prisma.unit.findMany({ where: { id: { in: ids } }, select: { id: true, building: true, room: true, size: true } }).catch(reads.emptyOn('the rooms\' sizes'))
      : [];
    return new Map(rows.map((u) => [u.id, u]));
  }

  private async people(ids: string[], reads: ReadTally) {
    const unique = [...new Set(ids)];
    const rows = unique.length
      ? await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true, isActive: true } }).catch(reads.emptyOn('staff names'))
      : [];
    return new Map(rows.map((u) => [u.id, { name: u.name, active: u.isActive !== false }]));
  }

  private async agencyNames(ids: string[], reads: ReadTally) {
    const unique = [...new Set(ids)];
    const rows = unique.length
      ? await this.prisma.agency.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } }).catch(reads.emptyOn('the agency names'))
      : [];
    return new Map(rows.map((a) => [a.id, a.name]));
  }
}
