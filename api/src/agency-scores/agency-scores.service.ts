import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AgencyService } from '../agency/agency.service';
import { masterWhere, type MasterFigures, type MasterRecordKind } from '../agency/agency-master.rules';
import {
  asOfDay, bangkokDayOf, calendarDayOf, daysBetween, instantIn, dateOnlyIn, periodDays, previousPeriod, rangePeriod, upToEndOf,
  type MasterPeriod,
} from '../agency/master-period.rules';
import { totalsByAgency, totalsFor, type CommissionGroup } from '../agency/commission-totals';
import {
  ACTIVITY_TAG_LABELS, MONTHLY_TARGETS, SCORE_WEIGHTS, activityTagsOf, openPlanWhere, scoreAgency, scoreExplained, scoringMonths,
  targetFor, type ActivityPart, type ActivityTag, type Grade, type PeriodActivity,
} from './agency-score.rules';
import { SELLER_BASIS, sellerPerformance, smartFindings, type ScoredAgency } from './agency-score-insights.rules';
import { loadRecordHistory, type HistoryOf } from './record-history';
import type { RequestUser } from '../common/current-user.decorator';

/** An agency the master figures leave out did nothing that is counted: zeros, not unknown. */
const NONE: MasterFigures = {
  unitsSold: 0, dealsWon: 0, salesValue: 0, rentalValue: 0, rentalDeals: 0, projects: [], lastSale: null, undatedWon: 0,
  visitsWeMade: 0, lastVisitWeMade: null, callsWeMade: 0, callTextActivities: 0, phoneCalls: 0, theyVisitedUs: 0,
  customersBrought: 0, lastContact: null, lastVisit: null, lastCall: null, lastText: null, lastActivity: null,
};

const activityOf = (f: MasterFigures): PeriodActivity => ({
  visits: f.visitsWeMade, calls: f.callsWeMade, customers: f.customersBrought, units: f.unitsSold,
});

const countMap = (groups: { agencyId: string | null; _count: { _all: number } }[]) =>
  new Map(groups.filter((g) => g.agencyId).map((g) => [g.agencyId as string, g._count._all]));

/** Upserts per round trip when a month's scores are saved. */
const SAVE_CHUNK = 200;

/**
 * Agencies → Scores (owner, 2026-12-10): the Agency Report, the Score Ranking and the Score List,
 * one answer for the three tabs.
 *
 * Every figure is a Master Agency figure (`AgencyService.masterStats`, agency-master.rules) for the
 * chosen period, so it is the number the agency's page and the All Agencies list give for the same
 * period; the score is agency-score.rules on those figures, worked out on every read. Nothing is
 * written by reading. The stored monthly scores (`agency_scores`) are kept only for the pages that
 * read their history - AI Health and AI Risk - and are saved by `saveMonth` with this same rule.
 */
@Injectable()
export class AgencyScoresService {
  constructor(private readonly db: PrismaService, private readonly agencies: AgencyService) {}

  /**
   * `scope` is the caller's sight (common/customer-sight.ts, `null` = every agency): only those
   * agencies are listed, and the totals, seller rows and findings are made from the listed ones.
   */
  async overview(period: MasterPeriod | null, now: Date = new Date(), scope: Prisma.AgencyWhereInput | null = null) {
    const before = previousPeriod(period);
    const upTo = upToEndOf(period);
    const asOf = asOfDay(period, now);
    const w = masterWhere({ not: null }, period);
    const [current, previous, upToEnd, texts, openPlans, firstPlan, firstDeal, firstLead, assignments, commissions, reports] = await Promise.all([
      this.agencies.masterStats(period),
      before ? this.agencies.masterStats(before) : Promise.resolve(null),
      upTo ? this.agencies.masterStats(upTo) : Promise.resolve(null),
      // the Message tag: Call / Text activities recorded as a text - the calls figure's own rows
      this.db.visitPlan.groupBy({ by: ['agencyId'], where: { AND: [w.callText, { communicationType: 'text' }] }, _count: { _all: true } }),
      this.db.visitPlan.groupBy({ by: ['agencyId'], where: openPlanWhere(period), _count: { _all: true } }),
      // the first day anything was recorded: the years to offer, and what All years is scored over
      this.db.visitPlan.aggregate({ _min: { planDate: true } }),
      this.db.booking.aggregate({ where: { agencyId: { not: null }, deletedAt: null }, _min: { soldAt: true, contractDate: true, bookingDate: true } }),
      this.db.customerLead.aggregate({ where: { agencyId: { not: null } }, _min: { createdAt: true } }),
      this.db.agencyAssignment.findMany({
        where: { isActive: true },
        select: { agencyId: true, employee: { select: { id: true, name: true, userId: true } } },
        orderBy: { assignedAt: 'asc' },
      }),
      this.db.agencyCommission.groupBy({ by: ['agencyId', 'type'], where: dateOnlyIn('periodDate', period), _sum: { amount: true } }),
      // the latest written report per agency up to the period's end (the newest 4,000, as before)
      this.db.visitReport.findMany({
        where: { summary: { not: null }, ...instantIn('createdAt', upTo) },
        select: { summary: true, createdAt: true, visitPlan: { select: { agencyId: true, employee: { select: { id: true, name: true, userId: true } } } } },
        orderBy: { createdAt: 'desc' },
        take: 4000,
      }),
    ]);

    // Every active agency, and any other agency that did something in the period.
    const withFigures = Object.keys(current.agencies);
    const listed: Prisma.AgencyWhereInput = { OR: [{ status: 'active' }, ...(withFigures.length ? [{ id: { in: withFigures } }] : [])] };
    const agencies = await this.db.agency.findMany({
      where: scope ? { AND: [listed, scope] } : listed,
      select: {
        id: true, code: true, name: true, status: true, level: true, tier: true, agencyType: true, nationality: true,
        province: true, zone: true, managerName: true, numSalesAgents: true, paidAds: true, sellsOurProjects: true,
        advertisesOurProjects: true, mainProjects: true, tags: true, isFocus: true,
      },
      orderBy: { name: 'asc' },
    });

    const firstDay = [
      calendarDayOf(firstPlan._min?.planDate), bangkokDayOf(firstDeal._min?.soldAt), calendarDayOf(firstDeal._min?.contractDate),
      calendarDayOf(firstDeal._min?.bookingDate), bangkokDayOf(firstLead._min?.createdAt),
    ].filter((d): d is string => !!d).sort()[0] ?? null;
    // The days the period covers (All years: since the first record), and the months its targets count.
    const days = periodDays(period) ?? Math.max(1, (daysBetween(firstDay, asOf) ?? 0) + 1);
    const months = scoringMonths(period, firstDay, asOf);
    const thisYear = Number(asOf.slice(0, 4));
    const firstYear = firstDay ? Math.min(Number(firstDay.slice(0, 4)), thisYear) : thisYear;

    const sellersOf = new Map<string, ScoredAgency['sellers']>();
    for (const a of assignments) {
      if (!a.employee) continue;
      sellersOf.set(a.agencyId, [...(sellersOf.get(a.agencyId) ?? []), { employeeId: a.employee.id, userId: a.employee.userId, name: a.employee.name }]);
    }
    const textsBy = countMap(texts);
    const openBy = countMap(openPlans);
    const commissionBy = totalsByAgency(commissions as unknown as CommissionGroup[]);
    const lastReportBy = new Map<string, { summary: string; date: string | null; by: { employeeId: string; userId: string | null; name: string } | null }>();
    for (const r of reports) {
      const id = r.visitPlan?.agencyId;
      if (!id || lastReportBy.has(id) || !r.summary) continue;
      const e = r.visitPlan?.employee;
      lastReportBy.set(id, { summary: r.summary, date: bangkokDayOf(r.createdAt), by: e ? { employeeId: e.id, userId: e.userId, name: e.name } : null });
    }

    const scored = agencies.map((a) => {
      const f = current.agencies[a.id] ?? NONE;
      const p = previous ? previous.agencies[a.id] ?? NONE : null;
      // "when did we last hear from them" and "did they ever sell" look back to the start, not just this period
      const u = upToEnd ? upToEnd.agencies[a.id] ?? NONE : f;
      const daysSinceContact = daysBetween(u.lastContact?.date, asOf);
      const score = scoreAgency({
        current: activityOf(f), previous: p ? activityOf(p) : null, periodMonths: months, daysSinceContact, soldBefore: u.unitsSold > 0,
      });
      const tags: ActivityTag[] = activityTagsOf(f, textsBy.get(a.id) ?? 0, openBy.get(a.id) ?? 0);
      const c = totalsFor(commissionBy, a.id);
      const row: ScoredAgency = {
        id: a.id, name: a.name, code: a.code, sellers: sellersOf.get(a.id) ?? [],
        current: { ...activityOf(f), visitedUs: f.theyVisitedUs, salesValue: f.salesValue },
        previous: p ? activityOf(p) : null,
        lastContact: u.lastContact,
        daysSinceContact,
        unitsUpToEnd: u.unitsSold,
        score,
      };
      return {
        row,
        out: {
          id: a.id, code: a.code, name: a.name, active: a.status === 'active',
          level: a.level, tier: a.tier, agencyType: a.agencyType, nationality: a.nationality ?? '',
          province: a.province ?? '', zone: a.zone ?? '', agencyManager: a.managerName ?? '', numSalesAgents: a.numSalesAgents,
          paidAds: a.paidAds === true, sellsOurProjects: a.sellsOurProjects === true, advertisesOurProjects: a.advertisesOurProjects === true,
          profileProjects: a.mainProjects ?? [], profileTags: a.tags ?? '',
          // on the Focus List (the star the Focus List and this page set) - units sold decide it
          isFocus: a.isFocus === true,
          sellers: row.sellers,
          figures: {
            units: f.unitsSold, dealsWon: f.dealsWon, salesValue: f.salesValue, rentalValue: f.rentalValue, projects: f.projects,
            lastSale: f.lastSale, visits: f.visitsWeMade, lastVisit: f.lastVisitWeMade, calls: f.callsWeMade,
            callText: f.callTextActivities, phoneCalls: f.phoneCalls, texts: textsBy.get(a.id) ?? 0, openPlans: openBy.get(a.id) ?? 0,
            visitedUs: f.theyVisitedUs, customers: f.customersBrought,
          },
          previous: row.previous,
          lastContact: u.lastContact,
          daysSinceContact,
          unitsUpToEnd: u.unitsSold,
          tags,
          score,
          commission: { commission: c.totalCommission, bonus: c.totalBonus },
          lastReport: lastReportBy.get(a.id) ?? null,
        },
      };
    });

    const rows = scored.map((s) => s.row);
    const out = scored.map((s) => s.out);
    const grades: Record<Grade, number> = { A: 0, B: 0, C: 0, D: 0 };
    for (const r of rows) grades[r.score.grade]++;
    const sum = (k: keyof ScoredAgency['current']) => rows.reduce((n, r) => n + r.current[k], 0);

    return {
      period: period ? { label: period.label, windows: period.windows, kind: period.kind } : null,
      previousPeriod: before ? { label: before.label, windows: before.windows } : null,
      asOf,
      periodDays: days,
      periodMonths: Math.round(months * 100) / 100,
      // what earns each activity its full points over this period, so the page can show the sum by hand
      periodTargets: Object.fromEntries(
        (Object.keys(MONTHLY_TARGETS) as ActivityPart[]).map((k) => [k, Math.round(targetFor(k, months) * 100) / 100]),
      ) as Record<ActivityPart, number>,
      years: Array.from({ length: thisYear - firstYear + 1 }, (_, i) => firstYear + i),
      undatedWonLeftOut: current.undatedWonLeftOut,
      totals: {
        agencies: rows.length,
        withActivity: rows.filter((r) => r.current.visits + r.current.calls + r.current.customers + r.current.units + r.current.visitedUs > 0).length,
        units: sum('units'), salesValue: sum('salesValue'), customers: sum('customers'), visits: sum('visits'), calls: sum('calls'),
        visitedUs: sum('visitedUs'), grades,
      },
      agencies: out,
      sellers: sellerPerformance(rows),
      unassignedAgencies: rows.filter((r) => !r.sellers.length).length,
      findings: smartFindings(rows),
      explained: scoreExplained(),
      tagLabels: ACTIVITY_TAG_LABELS,
      basis: { ...current.basis, sellers: SELLER_BASIS },
    };
  }

  /** The records behind one figure of one agency, over the same period (AgencyService.masterRecords). */
  records(agencyId: string, kind: MasterRecordKind, period: MasterPeriod | null) {
    return this.agencies.masterRecords(agencyId, kind, period);
  }

  /**
   * The records behind one of the totals at the top of the page: every agency's, or only those in the
   * caller's sight (`scope`, as in `overview`), so the list holds what the total counted.
   */
  async allRecords(kind: MasterRecordKind, period: MasterPeriod | null, scope: Prisma.AgencyWhereInput | null = null) {
    if (!scope) return this.agencies.masterRecords({ not: null }, kind, period);
    const mine = await this.db.agency.findMany({ where: scope, select: { id: true } });
    return this.agencies.masterRecords({ in: mine.map((a) => a.id) }, kind, period);
  }

  /** What happened with a customer or on a deal, and who did it as seller or closer (record-history.ts). */
  history(user: RequestUser, of: HistoryOf) {
    return loadRecordHistory(this.db, user, of);
  }

  /**
   * Save one month's scores for every active agency, with the rule above (the "Save month's scores"
   * button; it was "AI Calculate", which scored visit plans only).
   *
   * Only AI Health and AI Risk read these rows - they average an agency's last months - so the page
   * itself never needs this. The stored columns are 0-100 each: visit = visits + calls, sales =
   * customers + units, growth (empty when not measured), risk = the risk level, overall = the score.
   */
  async saveMonth(month: number, year: number, userId: string) {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const mm = String(month).padStart(2, '0');
    const period = rangePeriod(`${year}-${mm}-01`, `${year}-${mm}-${String(last).padStart(2, '0')}`);
    const { agencies } = await this.overview(period);
    const rows = agencies.filter((a) => a.active).map((a) => {
      const p = a.score.parts;
      const W = SCORE_WEIGHTS;
      const data = {
        visitScore: Math.round((100 * ((p.visits ?? 0) + (p.calls ?? 0))) / (W.visits + W.calls)),
        salesScore: Math.round((100 * ((p.customers ?? 0) + (p.units ?? 0))) / (W.customers + W.units)),
        growthScore: p.growth === null ? null : Math.round((100 * p.growth) / W.growth),
        riskScore: a.score.risk.level,
        overallScore: a.score.total,
        grade: a.score.grade,
      };
      return { agencyId: a.id, data };
    });
    for (let i = 0; i < rows.length; i += SAVE_CHUNK) {
      await this.db.$transaction(rows.slice(i, i + SAVE_CHUNK).map((r) => this.db.agencyScore.upsert({
        where: { agencyId_year_month: { agencyId: r.agencyId, year, month } },
        create: { agencyId: r.agencyId, month, year, ...r.data, createdById: userId },
        update: r.data,
      })));
    }
    return { calculated: rows.length, period: period.label };
  }
}
