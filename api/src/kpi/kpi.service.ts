import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { physicalVisitWhere } from '../common/reporting-metrics'
import { keyedAsWhere } from '../common/activity-label'
import { OFF_PLAN_STATUSES } from '../common/activity-progress';
import { businessInstantRange, monthRangeUTC } from '../common/day-range';
import { FIELD_VISIT_POSITIONS } from '../common/positions';
import { TARGET_KEYS, cleanTarget, monthEndOf } from '../manager-report/manager-report.rules';
import { maySeeTask, taskViewer } from '../task/task-private.rules';
import { WorkKind, WorkSum, byPerson, newestFirst, sumOf } from '../work-ledger/work-ledger.rules';
import { WorkLedgerService } from '../work-ledger/work-ledger.service';
import { NOT_YOUR_AGENCY, type CustomerSightService } from '../common/customer-sight';
import type { RequestUser } from '../common/current-user.decorator';
import { assertPersonInSight, sightServiceFor } from '../report/report-sight';

/**
 * The KPI figures and the work each one counts (2026-12-08: "this data is not correct, not synced, need
 * to map the correct information"). Calls, orientations, customers and holds were counted from finished
 * TASKS by their tag, and sales from a table nothing writes any more, so a seller's real work read as 0.
 * They now come from the work ledger, the same list the Seller Report and Agency Performance count.
 */
export const KPI_FIGURES = {
  visit: ['visit_agency'],
  call: ['call_agency'],
  text: ['text_agency'],
  call_or_text: ['call_or_text'],
  visit_us: ['agency_visits_us'],
  orientation: ['orientation'],
  customer: ['have_customer'],
  old_customer: ['old_customer'],
  followup_hold: ['holding'],
  sales: ['sold'],
} as const satisfies Record<string, readonly WorkKind[]>;
/** Work done with an agency or a customer: everything but the rooms held and sold. */
const ACTIVITY_KINDS: WorkKind[] = [
  'visit_agency', 'call_agency', 'text_agency', 'call_or_text', 'agency_visits_us', 'agency_called_us', 'agency_texted_us',
  'have_customer', 'old_customer', 'orientation', 'new_agency',
];

/**
 * The visits that were to be made: not cancelled or moved, and keyed as a visit (2026-12-27, the
 * topic the plan was keyed in with - common/activity-label `keyedAs`): not a call or a text, not a
 * Visit Us / Bring Customer / event plan, not a report without a visit.
 */
const plannedVisitsWhere = () => ({
  status: { notIn: OFF_PLAN_STATUSES as never },
  ...keyedAsWhere(['visit']),
});

@Injectable()
export class KpiService {
  /**
   * The period as a half-open UTC range, or a 400.
   *
   * Falling back to some arbitrary month for a malformed `period` would answer with a report full
   * of zeros, which reads as "this person did nothing" rather than "you asked for something that is
   * not a month". The frontend only ever sends yyyy-mm.
   */
  private monthRange(period: string) {
    const r = monthRangeUTC(period);
    if (!r) throw new BadRequestException(`"${period}" is not a month — use yyyy-mm, for example 2026-10`);
    return r;
  }

  constructor(private prisma: PrismaService, private ledger: WorkLedgerService) {}

  /** The shared rule (common/customer-sight.ts), built lazily: tests construct this service by hand. */
  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= sightServiceFor(this.prisma));
  }

  /**
   * Whose KPI a person may read (owner, 2026-12-10): anybody's for a manager, their team's for the
   * leader set on a team (Team.leaderId), their own for everybody else. The routes took any id, so a
   * salesperson could open a colleague's records - agencies, customers, rooms - by changing the URL.
   */
  async assertMayView(user: RequestUser, employeeId: string): Promise<void> {
    assertPersonInSight(await this.sight.sightFor(user, { deals: false }), employeeId);
  }

  /** The employees whose rows a team summary shows: `null` = everybody. */
  async peopleFor(user: RequestUser): Promise<string[] | null> {
    const s = await this.sight.sightFor(user, { deals: false });
    return s.all ? null : s.employeeIds;
  }

  /** An agency's KPI is the agency's own figures: only for an agency in sight. */
  async assertAgency(user: RequestUser, agencyId: string): Promise<void> {
    if (!(await this.sight.canSeeAgency(user, agencyId))) throw new ForbiddenException(NOT_YOUR_AGENCY);
  }

  /** The month's work of everyone, read once: per person, and how many activities each has. */
  private async monthWork(period: string) {
    const { items, people } = await this.ledger.load({ from: `${period}-01`, to: monthEndOf(`${period}-01`) })
    const { by } = byPerson(items, new Set(people.map((p) => p.id)))
    const activities = new Map<string, number>()
    for (const i of items) {
      if (i.kinds.some((k) => ACTIVITY_KINDS.includes(k))) for (const p of i.people) activities.set(p, (activities.get(p) ?? 0) + 1)
    }
    return { by, activities, total: sumOf(items) }
  }

  /**
   * The visit and new-agency targets of the month's plan (Scheduling, Monthly Targets), or null when
   * nobody made one. They are only the STARTING values of a KPI row: once the row exists, its targets
   * change when somebody saves one, never because somebody looked.
   */
  private async planTargets(employeeId: string, period: string) {
    const [year, month] = period.split('-').map(Number)
    return this.prisma.monthlyPlan.findUnique({
      where: { employeeId_year_month: { employeeId, year, month } },
      select: { visitTarget: true, newAgencyTarget: true },
    })
  }

  // Get or compute KPI for a single employee in a period
  async getEmployeeKpi(employeeId: string, period: string, work?: { by: Map<string, WorkSum>; activities: Map<string, number> }) {
    // Half-open and UTC, from the shared helper: `lte` on the old midnight end date dropped every
    // task and agency recorded after midnight on the last day of the month out of that month.
    const { start, endExclusive } = this.monthRange(period);
    // `doneAt` and an agency's `createdAt` are timestamps and take the Bangkok instants of the same
    // month (owner, 2026-11-19).
    const monthAt = businessInstantRange({ gte: start, lt: endExclusive });
    const [{ by, activities }, had, followupActual, newAgencyActual] = await Promise.all([
      work ?? this.monthWork(period),
      this.prisma.kpiTarget.findUnique({ where: { employeeId_period: { employeeId, period } }, select: { id: true } }),
      this.prisma.task.count({ where: { assignedToId: employeeId, status: 'done', doneAt: monthAt } }),
      this.prisma.agency.count({ where: { addedById: employeeId, createdAt: monthAt } }),
    ])
    const mine = by.get(employeeId) ?? sumOf([])
    const figure = (f: keyof typeof KPI_FIGURES) => KPI_FIGURES[f].reduce((n, k) => n + mine.counts[k], 0)
    const visitActual = figure('visit')
    const salesActual = mine.soldValue

    // The plan only fills a row that does not exist yet.
    const plan = had ? null : await this.planTargets(employeeId, period)

    // Upsert KpiTarget with actuals. `update` writes no target: it used to copy the Monthly Plan's
    // over the row on every read, so a visit target set in the Manager Report or on the KPI page
    // itself was gone the next time anyone opened the KPI page (2026-12-07). A plan saved later
    // reaches the row from SchedulingService.upsertTarget.
    const kpi = await this.prisma.kpiTarget.upsert({
      where: { employeeId_period: { employeeId, period } },
      create: {
        employeeId, period,
        visitTarget: plan?.visitTarget ?? 24,
        newAgencyTarget: plan?.newAgencyTarget ?? 2,
        visitActual, newAgencyActual,
        salesActual, followupActual,
        lastCalcAt: new Date(),
      },
      update: {
        visitActual, newAgencyActual,
        salesActual, followupActual,
        lastCalcAt: new Date(),
      },
      include: { employee: { select: { name: true, code: true, position: true } } },
    })

    const visitRate = kpi.visitTarget ? Math.round((visitActual / kpi.visitTarget) * 100) : 0
    const newAgRate = kpi.newAgencyTarget ? Math.round((newAgencyActual / kpi.newAgencyTarget) * 100) : 0

    return {
      ...kpi,
      visitActual, newAgencyActual, salesActual, followupActual,
      callCount: figure('call'), textCount: figure('text'), callOrTextCount: figure('call_or_text'), visitUsCount: figure('visit_us'),
      orientationCount: figure('orientation'), customerCount: figure('customer'), oldCustomerCount: figure('old_customer'),
      holdingCount: figure('followup_hold'), soldCount: figure('sales'),
      completedActivityActual: activities.get(employeeId) ?? 0, reportsMissing: mine.reportsMissing,
      visitRate, newAgencyRate: newAgRate,
      overallRate: Math.round((visitRate + newAgRate) / 2),
    }
  }

  /**
   * ตั้งเป้า KPI ให้ seller — period = "YYYY-MM". actual คำนวณเองตอนอ่าน จึงตั้งแค่ target
   *
   * The call target joined the visit and sales targets on 2026-12-05 (Manager Report). Each value is
   * read by `cleanTarget`: a whole non-negative number (sales keeps two decimals), null or '' clears
   * it, and anything else - a negative, a word - is ignored rather than saved as NaN, which Prisma
   * refused with a 500.
   *
   * A row created here starts from the month's plan, as one created by a read does. Without that, a
   * seller given only a call target would have no visit target, although their plan has one.
   */
  async setTarget(employeeId: string, period: string, dto: Partial<Record<(typeof TARGET_KEYS)[number], unknown>>) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new BadRequestException('period must be in YYYY-MM format');
    const emp = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true } });
    if (!emp) throw new NotFoundException('Employee not found');
    const data: Record<string, number | null> = {};
    for (const k of TARGET_KEYS) {
      const v = cleanTarget(k, dto?.[k]);
      if (v !== undefined) data[k] = v;
    }
    const plan = await this.planTargets(employeeId, period);
    return this.prisma.kpiTarget.upsert({
      where: { employeeId_period: { employeeId, period } },
      create: { employeeId, period, ...(plan ?? {}), ...data },
      update: data,
    });
  }

  /** ตั้งเป้าให้หลายคนพร้อมกัน (สเปก: for each seller or few sellers) */
  async setTargetBulk(employeeIds: string[], period: string, dto: any) {
    let n = 0;
    for (const id of employeeIds) { await this.setTarget(id, period, dto).catch(() => {}); n++; }
    return { updated: n };
  }

  // Get KPI for all employees in a period (team summary)
  async getTeamKpi(period: string, teamId?: string, only?: string[] | null) {
    const employees = await this.prisma.employee.findMany({
      // include closers too — they do field visits and belong to the team summary
      // `only`: the people the reader may see (owner, 2026-12-10); null/undefined = everybody
      where: {
        isActive: true, position: { in: [...FIELD_VISIT_POSITIONS] as never }, ...(teamId ? { teamId } : {}),
        ...(only ? { id: { in: only } } : {}),
      },
      select: { id: true, name: true, code: true, teamId: true },
    })

    const work = await this.monthWork(period)
    const results = await Promise.all(
      employees.map(e => this.getEmployeeKpi(e.id, period, work).catch(() => null))
    )
    return results.filter(Boolean)
  }

  // Closer KPI: team coverage + team completion rate
  async getCloserKpi(closerId: string, period: string) {
    const closer = await this.prisma.employee.findUnique({
      where: { id: closerId },
      include: { team: { include: { members: { where: { position: 'sales', isActive: true } } } } },
    })
    if (!closer?.team) return null

    const teamIds = closer.team.members.map(m => m.id)
    // Half-open and UTC, from the shared helper: `lte` on the old midnight end date dropped every
    // task and agency recorded after midnight on the last day of the month out of that month.
    const { start: startDate, endExclusive } = this.monthRange(period);
    // `planDate` is `@db.Date` and keeps the keys above; `doneAt` and an agency's `createdAt` are
    // timestamps and take the Bangkok instants of the same month (owner, 2026-11-19).
    const monthAt = businessInstantRange({ gte: startDate, lt: endExclusive });

    const [totalAssigned, completed, newAgencies] = await Promise.all([
      // The visits planned, of which the next line counts the ones made. Until 2026-12-08 it was every
      // plan, with calls and cancelled ones, so a team that made every visit did not reach 100%.
      this.prisma.visitPlan.count({
        where: { employeeId: { in: teamIds }, planDate: { gte: startDate, lt: endExclusive }, ...plannedVisitsWhere() },
      }),
      // #reporting-R2 — a visit made is not a Call/Text (history-preserving; legacy null still counts).
      this.prisma.visitPlan.count({
        where: { employeeId: { in: teamIds }, planDate: { gte: startDate, lt: endExclusive }, ...physicalVisitWhere() },
      }),
      this.prisma.agency.count({
        where: { addedById: { in: teamIds }, createdAt: monthAt },
      }),
    ])

    return {
      closerId, period, teamName: closer.team.name,
      teamSize: teamIds.length,
      totalAssigned, completed, newAgencies,
      completionRate: totalAssigned ? Math.round((completed / totalAssigned) * 100) : 0,
    }
  }

  // Agency KPI (engagement score)
  async getAgencyKpi(agencyId: string) {
    const [visits30, visits90, leads, tasks] = await Promise.all([
      this.prisma.visitPlan.count({
        // visits we made, keyed as a visit (2026-12-27, the Seller Report's rule); every worked plan before
        where: { agencyId, planDate: { gte: new Date(Date.now() - 30 * 86400000) }, ...physicalVisitWhere() },
      }),
      this.prisma.visitPlan.count({
        where: { agencyId, planDate: { gte: new Date(Date.now() - 90 * 86400000) }, ...physicalVisitWhere() },
      }),
      this.prisma.visitReport.aggregate({
        where: { visitPlan: { agencyId } },
        _sum: { newLeads: true },
      }).then(r => r._sum.newLeads ?? 0),
      this.prisma.task.count({
        where: { agencyId, status: { in: ['done', 'in_progress'] } },
      }),
    ])

    const agency = await this.prisma.agency.findUnique({
      where: { id: agencyId }, select: { name: true, level: true, agencyScore: true, agencyScoreNum: true },
    })

    return {
      agencyId, agencyName: agency?.name, level: agency?.level,
      visits30d: visits30, visits90d: visits90, totalLeads: leads, totalTasks: tasks,
      engagementScore: Math.min(100, visits30 * 20 + visits90 * 5 + leads * 3),
    }
  }

  // Org KPI summary
  async getOrgKpi(period: string) {
    // Half-open and UTC, from the shared helper: `lte` on the old midnight end date dropped every
    // task and agency recorded after midnight on the last day of the month out of that month.
    // Only `planDate` (@db.Date) is bounded here, so the keys are the whole answer.
    const { start: startDate, endExclusive } = this.monthRange(period);

    const [totalVisits, completedVisits, totalAgencies, activeAgencies, work] = await Promise.all([
      this.prisma.visitPlan.count({ where: { planDate: { gte: startDate, lt: endExclusive }, ...plannedVisitsWhere() } }),
      // #reporting-R2 — a visit made is not a Call/Text (legacy null still counts).
      this.prisma.visitPlan.count({ where: { planDate: { gte: startDate, lt: endExclusive }, ...physicalVisitWhere() } }),
      this.prisma.agency.count(),
      this.prisma.agency.count({ where: { status: 'active' } }),
      this.monthWork(period),
    ])
    // Rooms sold in Mango, the figure of CRM 360's Deals Closed and the Manager Report
    const totalSales = work.total.soldValue

    return {
      period,
      totalVisits, completedVisits,
      completionRate: totalVisits ? Math.round((completedVisits / totalVisits) * 100) : 0,
      totalAgencies, activeAgencies,
      coverageRate: totalAgencies ? Math.round((activeAgencies / totalAgencies) * 100) : 0,
      totalSales, soldUnits: work.total.counts.sold,
    }
  }

  // Drill-down: รายการกิจกรรมจริงเบื้องหลังตัวเลข KPI (คลิกตัวเลข → ดู records)
  async getActivities(employeeId: string, period: string, type: string, viewerId?: string) {
    const { start, endExclusive } = this.monthRange(period);
    const monthAt = businessInstantRange({ gte: start, lt: endExclusive });

    if (type in KPI_FIGURES || type === 'report_missing') {
      // the very items the figure counted, with what the seller wrote
      const kinds = KPI_FIGURES[type as keyof typeof KPI_FIGURES] as readonly WorkKind[] | undefined
      const ledger = await this.ledger.load({ from: `${period}-01`, to: monthEndOf(`${period}-01`) }, true)
      const mine = ledger.items.filter((i) => i.people.includes(employeeId) && (kinds ? i.kinds.some((k) => kinds.includes(k)) : i.reportState === 'missing')).sort(newestFirst)
      return (await this.ledger.describe(mine, ledger)).map((r) => ({
        date: r.date, agency: r.agency ?? r.customer ?? '', code: r.agencyCode ?? '', detail: r.written ?? '', status: r.kinds[0], what: r.what.join(' · '),
        customer: r.agency ? r.customer : null, project: r.project, room: r.room, size: r.size, value: r.value,
        reportState: r.reportState, source: r.source, recordId: r.recordId, bookingId: r.bookingId, leadId: r.leadId, agencyId: r.agencyId,
      }))
    }
    if (type === 'newAgency') {
      const rows = await this.prisma.agency.findMany({
        where: { addedById: employeeId, createdAt: monthAt },
        select: { id: true, code: true, name: true, createdAt: true, province: true }, orderBy: { createdAt: 'desc' }, take: 500,
      })
      return rows.map(r => ({ date: r.createdAt, agency: r.name, code: r.code, detail: r.province ?? '', status: 'new', agencyId: r.id }))
    }
    if (type === 'followup') {
      // every task finished in the month: what the figure counts. The list used to hold only the tasks
      // tagged Follow-up, so it was shorter than its own number.
      const rows = await this.prisma.task.findMany({
        where: { assignedToId: employeeId, status: 'done', doneAt: monthAt },
        include: { agency: { select: { code: true, name: true } } },
        orderBy: { doneAt: 'desc' }, take: 500,
      })
      // Kept in the list, so it still adds up to the figure that opened it, but without its words.
      const viewer = await taskViewer(this.prisma, rows.some(r => r.privateOwnerId) ? viewerId : null)
      return rows.map(r => maySeeTask(viewer, r)
        ? { date: r.doneAt, agency: r.agency?.name ?? '', code: r.agency?.code ?? '', detail: r.title, status: 'done' }
        : { date: r.doneAt, agency: '', code: '', detail: 'Private task', status: 'done' })
    }
    return []
  }
}
