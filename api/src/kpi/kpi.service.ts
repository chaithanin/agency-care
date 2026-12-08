import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { physicalVisitWhere, callTextWhere, completedActivityWhere } from '../common/reporting-metrics'
import { businessInstantRange, monthRangeUTC } from '../common/day-range';
import { FIELD_VISIT_POSITIONS } from '../common/positions';
import { PLAN_WRITTEN_SELECT, planWritten, readPlanConversations } from '../common/written-report';
import { TARGET_KEYS, cleanTarget } from '../manager-report/manager-report.rules';
import { maySeeTask, taskViewer } from '../task/task-private.rules';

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

  constructor(private prisma: PrismaService) {}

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
  async getEmployeeKpi(employeeId: string, period: string) {
    // Half-open and UTC, from the shared helper: `lte` on the old midnight end date dropped every
    // task and agency recorded after midnight on the last day of the month out of that month.
    const { start: startDate, endExclusive } = this.monthRange(period);
    // `planDate` is `@db.Date` and keeps the keys above; `doneAt` and an agency's `createdAt` are
    // timestamps and take the Bangkok instants of the same month (owner, 2026-11-19).
    const monthAt = businessInstantRange({ gte: startDate, lt: endExclusive });

    // Get or create KpiTarget record
    let kpi = await this.prisma.kpiTarget.findUnique({
      where: { employeeId_period: { employeeId, period } },
      include: { employee: { select: { name: true, code: true, position: true } } },
    })

    // Calculate actuals from real data
    const taskWhere = { assignedToId: employeeId, status: 'done' as const, doneAt: monthAt };
    const [visitActual, callTextActual, completedActivityActual, followupActual, salesActual, callCount, orientationCount, customerCount, holdingCount, followupCustomerCount] = await Promise.all([
      // #reporting-R2 — "Visited" = physical visit, history-preserving: done AND NOT Call/Text, with
      // legacy workflowTemplate=NULL STILL counted. Call/Text (call_appointment) is carved out so a
      // completed remote contact never inflates the physical Visited number.
      this.prisma.visitPlan.count({
        where: { employeeId, planDate: { gte: startDate, lt: endExclusive }, ...physicalVisitWhere() },
      }),
      // #reporting-R2 — separate Call/Text metric: done AND workflowTemplate='call_appointment'.
      this.prisma.visitPlan.count({
        where: { employeeId, planDate: { gte: startDate, lt: endExclusive }, ...callTextWhere() },
      }),
      // #reporting-R2 — generic "Completed Activities" umbrella: any done VisitPlan (incl. legacy null).
      this.prisma.visitPlan.count({
        where: { employeeId, planDate: { gte: startDate, lt: endExclusive }, ...completedActivityWhere() },
      }),
      // Completed tasks this period
      this.prisma.task.count({ where: taskWhere }),
      // Sales amount this period (from SalesActivity)
      this.prisma.salesActivity.aggregate({
        where: { visitPlan: { employeeId, planDate: { gte: startDate, lt: endExclusive } } },
        _sum: { amount: true },
      }).then(r => r._sum.amount ?? 0),
      // Activity breakdown by tag
      this.prisma.task.count({ where: { ...taskWhere, tag: 'call' } }),
      this.prisma.task.count({ where: { ...taskWhere, tag: 'orientation' } }),
      this.prisma.task.count({ where: { ...taskWhere, tag: 'customer' } }),
      this.prisma.task.count({ where: { ...taskWhere, tag: 'followup_hold' } }),
      this.prisma.task.count({ where: { ...taskWhere, tag: 'followup' } }),
    ])

    // New agencies added this period (by this employee)
    const newAgencyActual = await this.prisma.agency.count({
      where: { addedById: employeeId,
        createdAt: monthAt },
    })

    // The plan only fills a row that does not exist yet.
    const plan = kpi ? null : await this.planTargets(employeeId, period)

    // Upsert KpiTarget with actuals. `update` writes no target: it used to copy the Monthly Plan's
    // over the row on every read, so a visit target set in the Manager Report or on the KPI page
    // itself was gone the next time anyone opened the KPI page (2026-12-07). A plan saved later
    // reaches the row from SchedulingService.upsertTarget.
    kpi = await this.prisma.kpiTarget.upsert({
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
      // #reporting-R2 — additive metrics; do NOT replace visitActual ("Visited").
      callTextActual, completedActivityActual,
      callCount, orientationCount, customerCount, holdingCount, followupCustomerCount,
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
  async getTeamKpi(period: string, teamId?: string) {
    const employees = await this.prisma.employee.findMany({
      // include closers too — they do field visits and belong to the team summary
      where: { isActive: true, position: { in: [...FIELD_VISIT_POSITIONS] as never }, ...(teamId ? { teamId } : {}) },
      select: { id: true, name: true, code: true, teamId: true },
    })

    const results = await Promise.all(
      employees.map(e => this.getEmployeeKpi(e.id, period).catch(() => null))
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
      // Denominator unchanged (R2 §F — no completion-rate/denominator change).
      this.prisma.visitPlan.count({
        where: { employeeId: { in: teamIds }, planDate: { gte: startDate, lt: endExclusive } },
      }),
      // #reporting-R2 — visit-oriented "completed" carves out Call/Text (history-preserving; legacy
      // null still counts). Denominator (totalAssigned) intentionally left unchanged.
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
        where: { agencyId, status: 'done',
          planDate: { gte: new Date(Date.now() - 30 * 86400000) } },
      }),
      this.prisma.visitPlan.count({
        where: { agencyId, status: 'done',
          planDate: { gte: new Date(Date.now() - 90 * 86400000) } },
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

    const [totalVisits, completedVisits, totalAgencies, activeAgencies, totalSales] = await Promise.all([
      // Denominator unchanged (R2 §F).
      this.prisma.visitPlan.count({ where: { planDate: { gte: startDate, lt: endExclusive } } }),
      // #reporting-R2 — visit-oriented "completed" carves out Call/Text (legacy null still counts).
      this.prisma.visitPlan.count({ where: { planDate: { gte: startDate, lt: endExclusive }, ...physicalVisitWhere() } }),
      this.prisma.agency.count(),
      this.prisma.agency.count({ where: { status: 'active' } }),
      this.prisma.salesActivity.aggregate({
        where: { visitPlan: { planDate: { gte: startDate, lt: endExclusive } } },
        _sum: { amount: true },
      }).then(r => r._sum.amount ?? 0),
    ])

    return {
      period,
      totalVisits, completedVisits,
      completionRate: totalVisits ? Math.round((completedVisits / totalVisits) * 100) : 0,
      totalAgencies, activeAgencies,
      coverageRate: totalAgencies ? Math.round((activeAgencies / totalAgencies) * 100) : 0,
      totalSales,
    }
  }

  // Drill-down: รายการกิจกรรมจริงเบื้องหลังตัวเลข KPI (คลิกตัวเลข → ดู records)
  async getActivities(employeeId: string, period: string, type: string, viewerId?: string) {
    // Half-open and UTC, from the shared helper: `lte` on the old midnight end date dropped every
    // task and agency recorded after midnight on the last day of the month out of that month.
    const { start: startDate, endExclusive } = this.monthRange(period);
    // `planDate` is `@db.Date` and keeps the keys above; `doneAt` and an agency's `createdAt` are
    // timestamps and take the Bangkok instants of the same month (owner, 2026-11-19).
    const monthAt = businessInstantRange({ gte: startDate, lt: endExclusive });

    if (type === 'visit') {
      // #reporting-R2 — the "Visited" drill lists physical visits only (Call/Text carved out; legacy
      // null preserved), matching the carved Visited count above.
      const rows = await this.prisma.visitPlan.findMany({
        where: { employeeId, planDate: { gte: startDate, lt: endExclusive }, ...physicalVisitWhere() },
        include: { agency: { select: { code: true, name: true } }, report: PLAN_WRITTEN_SELECT.report },
        orderBy: { planDate: 'desc' }, take: 500,
      })
      const talks = await readPlanConversations(this.prisma, rows.map((r) => r.id));
      return rows.map(r => ({ date: r.planDate, agency: r.agency?.name ?? '', code: r.agency?.code ?? '', detail: planWritten(r, talks.get(r.id)) ?? '', status: r.status }))
    }
    if (type === 'newAgency') {
      const rows = await this.prisma.agency.findMany({
        where: { addedById: employeeId, createdAt: monthAt },
        select: { code: true, name: true, createdAt: true, province: true }, orderBy: { createdAt: 'desc' }, take: 500,
      })
      return rows.map(r => ({ date: r.createdAt, agency: r.name, code: r.code, detail: r.province ?? '', status: 'new' }))
    }
    if (type === 'sales') {
      const rows = await this.prisma.salesActivity.findMany({
        where: { visitPlan: { employeeId, planDate: { gte: startDate, lt: endExclusive } } },
        include: { visitPlan: { include: { agency: { select: { code: true, name: true } } } }, product: { select: { name: true } } },
        orderBy: { createdAt: 'desc' }, take: 500,
      })
      return rows.map(r => ({ date: r.createdAt, agency: r.visitPlan?.agency?.name ?? '', code: r.visitPlan?.agency?.code ?? '', detail: `${r.product?.name ?? ''} x${r.qtySold} = ${r.amount}`, status: 'sale' }))
    }
    // task tags: call / orientation / customer / followup_hold / followup
    const tag = ['call', 'orientation', 'customer', 'followup_hold', 'followup'].includes(type) ? type : null
    if (tag) {
      const rows = await this.prisma.task.findMany({
        where: { assignedToId: employeeId, status: 'done', doneAt: monthAt, tag },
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
