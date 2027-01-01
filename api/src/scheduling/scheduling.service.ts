import { onAnyTaskWhere, onTaskWhere, peopleOnTask } from '../task/task-people.rules';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { SELLING_POSITIONS } from '../common/positions';
import { mainSellerRows } from '../assignment/agency-sellers.rules';
import type { Prisma } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import * as ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { parseDayUTC, requireDayUTC } from '../common/day-range';
import { businessDay, businessDayStart, businessInstantRange, businessInstants } from '../common/day-range';
import { appointmentKeys, officeVisitKeys, planKeys, taskKeys } from './sale-plan-keys.rules';
import { activityScope } from '../office-visit/activity-scope';
import { planCategory } from '../appointment/activity-category';
import { bangkokDay } from '../home/feed-describe.rules';
import { seenBy } from '../task/task-private.rules';

/** The same days as the instants they span in Bangkok, named so `ym()` can spread them. */
const instants = (gte: Date, lt: Date) => {
  const r = businessInstantRange({ gte, lt });
  return { instantGte: r.gte, instantLt: r.lt };
};
import { CatchCron } from '../common/catch-cron';
import { NOT_ALLOWED_MESSAGE, NOT_YOUR_TEAM_MESSAGE, WorkVisibilityService } from '../common/work-visibility';
import { CustomerSightService } from '../common/customer-sight';
import type { RequestUser } from '../common/current-user.decorator';
import { bangkokToday } from '../common/day-range';
import { readPlanConversations } from '../common/written-report';
import { PLAN_ROW_SELECT, planRow } from '../dashboard/plan-rows.rules';
import {
  COVERAGE_BUCKETS, SELLER_PERF_FIGURES, coverageBucket, sellerPerfWhere, windowDays, type CoverageBucket, type SellerPerfFigure,
} from './seller-performance.rules';
import {
  appointmentIsFor, buildCalendarDays, type AppointmentRow, type CalendarDayRow,
} from './calendar-merge.rules';
import { MGMT_TASKS } from '../management/management.service';
import { taskDaysOverdue } from '../task/task-overdue.rules';
import { physicalVisitWhere } from '../common/reporting-metrics';
import { keyedAsWhere } from '../common/activity-label';
import {
  PERSON_TASKS, managementTasksWhere, meetingsWhere, newAgencyTargetOf, orderTasks, showsManagementWork, showsPersonWork, viewerMayReadTasks,
} from './my-day-management.rules';

// Re-exported: these moved to calendar-merge.rules.ts when appointments joined the merge (FR11),
// and the old import path is what the existing calendar tests and callers use.
export { buildCalendarDays };
export type { CalendarDayRow };

// กฎธุรกิจ (ปรับได้ผ่าน env)
const RULES = {
  VISITS_PER_AGENCY: 2, // ต้องเยี่ยม ≥2 ครั้ง/เดือน
  NEW_AGENCY_TARGET: 2, // เซลส์เพิ่ม agency ใหม่ /เดือน
  WORK_DAYS: 24, // วันทำงาน/เดือน
  OFFICE_MIN_SALES: 1, // standby ออฟฟิศขั้นต่ำ/วัน
  OFFICE_MIN_CLOSER: 2,
  VISITS_PER_DAY: 3, // เยี่ยม 2-3 ร้าน/คน/วัน
  VISITS_PER_WEEK: 15, // เซลส์เยี่ยม 15 ร้าน/สัปดาห์
  AGENCIES_PER_SALES: 30, // เซลส์ละ 30 ร้านศักยภาพ
};

// เลขสัปดาห์ (bucket รายสัปดาห์จาก epoch — จันทร์เป็นต้นสัปดาห์)
function weekKey(d: Date): number {
  return Math.floor((d.getTime() / 86400000 + 3) / 7); // +3 ให้ขึ้นสัปดาห์วันจันทร์
}

@Injectable()
export class SchedulingService {
  private readonly logger = new Logger(SchedulingService.name);

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private visibility: WorkVisibilityService,
    // History drawer (owner, 2026-12-01): moving a plan here is the one visit-plan write of this
    // module. Optional so the specs that build this with fakes keep working.
    @Optional() private audit?: AuditService,
  ) {}

  /**
   * The window a figure is counted over.
   *
   * With no dates this is the whole month (year/month, defaulting to now) — the original behaviour.
   * With `from`/`to` it is that range instead, inclusive of both days (owner, 2026-10-02: the date
   * boxes on Seller Performance were on screen but never reached here, so the figures never moved).
   * `y`/`m` still come back because the monthly TARGETS are stored per month: a custom range takes
   * the targets of the month it starts in, which is the only month it can mean.
   *
   * TWO pairs come back, and picking the wrong one is the bug this shape exists to prevent
   * (owner, 2026-11-11):
   *
   *   `gte`/`lt`                 UTC midnights — for DATE-ONLY columns (`planDate`, `dueDate`,
   *                              `apptDate`, `workCalendar.date`). Those are stored at UTC midnight
   *                              with no instant attached, so the thing to compare them with is the
   *                              date itself. Most callers here want this and were already right.
   *   `instantGte`/`instantLt`   the real instants the same days span in Bangkok — for TIMESTAMP
   *                              columns (`createdAt`, `visitAt`, `updatedAt`). `newAgencyStatus`
   *                              was bounding `agency.createdAt` with the date-only pair, so an
   *                              agency added between 00:00 and 07:00 Bangkok counted towards the
   *                              PREVIOUS month — seven hours of every day filed under the wrong
   *                              month, silently, in a figure measured against a target.
   *
   * See `businessDay()` in common/day-range.ts, which draws the same distinction for today and
   * explains why using one for the other is invisible rather than loud.
   */
  private ym(year?: number, month?: number, from?: string, to?: string) {

    const f = parseDayUTC(from);
    const t = parseDayUTC(to);
    if (f && t && t >= f) {
      const lt = new Date(t.getTime() + 86400000); // `to` is inclusive
      return { y: f.getUTCFullYear(), m: f.getUTCMonth() + 1, gte: f, lt, ...instants(f, lt) };
    }
    const n = new Date();
    const y = year ?? n.getUTCFullYear();
    const m = month ?? n.getUTCMonth() + 1;
    const gte = new Date(Date.UTC(y, m - 1, 1));
    const lt = new Date(Date.UTC(y, m, 1));
    return { y, m, gte, lt, ...instants(gte, lt) };
  }

  /**
   * How many agencies each person is the MAIN seller of, among the assignments `where` picks (it picks
   * agencies, so every seller of each agency is read and the main seller is decided from all of them).
   */
  private async mainAgencyCounts(where: Prisma.AgencyAssignmentWhereInput): Promise<Map<string, number>> {
    const rows = await this.prisma.agencyAssignment.findMany({
      where,
      select: { agencyId: true, employeeId: true, role: true, isActive: true, assignedAt: true, employee: { select: { position: true } } },
    });
    const out = new Map<string, number>();
    for (const r of mainSellerRows(rows)) out.set(r.employeeId, (out.get(r.employeeId) ?? 0) + 1);
    return out;
  }

  // ===== กฎ 9 + 6: Team Dashboard =====
  async teamDashboard(year?: number, month?: number) {
    const { y, m, gte, lt } = this.ym(year, month);
    const teams = await this.prisma.team.findMany({
      where: { isActive: true },
      include: { members: { where: { isActive: true }, select: { id: true, position: true } } },
    });
    // นับเยี่ยมที่ทำแล้ว (done) เดือนนี้ ต่อเซลส์
    const doneByEmp = await this.prisma.visitPlan.groupBy({
      by: ['employeeId'],
      where: { ...physicalVisitWhere(), planDate: { gte, lt } },
      _count: { _all: true },
    });
    const doneMap = new Map(doneByEmp.map((d) => [d.employeeId, d._count._all]));
    // นับ agency ที่มอบหมายต่อเซลส์ - as MAIN seller (owner, 2026-12-22): the visit target is the main
    // seller's, so an agency two people look after is counted once, not twice.
    const assignMap = await this.mainAgencyCounts({ isActive: true });

    const rows = teams.map((t) => {
      const salesIds = t.members.filter((mb) => mb.position === 'sales').map((mb) => mb.id);
      const closerN = t.members.filter((mb) => mb.position === 'closer').length;
      const agencyN = salesIds.reduce((s, id) => s + (assignMap.get(id) || 0), 0);
      const visited = salesIds.reduce((s, id) => s + (doneMap.get(id) || 0), 0);
      const target = agencyN * RULES.VISITS_PER_AGENCY;
      return {
        teamId: t.id,
        code: t.code,
        name: t.name,
        zone: t.zone,
        sales: salesIds.length,
        closer: closerN,
        agencies: agencyN,
        visitTarget: target,
        visited,
        remaining: Math.max(0, target - visited),
        progressPct: target ? Math.round((visited / target) * 100) : 0,
      };
    });
    return { year: y, month: m, rules: RULES, teams: rows };
  }

  // ===== กฎ 2: coverage — agency เยี่ยมครบ 2x หรือยัง =====
  async coverageStatus(year?: number, month?: number) {
    const { y, m, gte, lt } = this.ym(year, month);
    const done = await this.prisma.visitPlan.groupBy({
      by: ['agencyId'],
      where: { ...physicalVisitWhere(), planDate: { gte, lt } },
      _count: { _all: true },
    });
    const totalAgencies = await this.prisma.agency.count({ where: { status: 'active' } });
    let two = 0,
      one = 0;
    for (const d of done) {
      if (d._count._all >= RULES.VISITS_PER_AGENCY) two++;
      else if (d._count._all === 1) one++;
    }
    const zero = totalAgencies - two - one;
    return {
      year: y,
      month: m,
      totalAgencies,
      pass: two, // ครบ ≥2
      partial: one, // เยี่ยม 1 ครั้ง (ขาดอีก 1)
      none: zero, // ยังไม่ถูกเยี่ยม (สำคัญสุด)
      coveragePct: totalAgencies ? Math.round((two / totalAgencies) * 100) : 0,
    };
  }

  // ===== กฎ 7: office presence — คนประจำออฟฟิศพอไหม =====
  async officeStatus(dateStr?: string) {
    const n = dateStr ? new Date(dateStr) : new Date();
    const date = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
    const schedules = await this.prisma.dailySchedule.findMany({
      where: { date, inOffice: true },
      include: { employee: { select: { id: true, name: true, position: true } } },
    });
    const inSales = schedules.filter((s) => s.employee.position === 'sales');
    const inCloser = schedules.filter((s) => s.employee.position === 'closer');
    const ok = inSales.length >= RULES.OFFICE_MIN_SALES && inCloser.length >= RULES.OFFICE_MIN_CLOSER;
    return {
      date: date.toISOString().slice(0, 10),
      need: { sales: RULES.OFFICE_MIN_SALES, closer: RULES.OFFICE_MIN_CLOSER },
      inOffice: {
        sales: inSales.map((s) => s.employee.name),
        closer: inCloser.map((s) => s.employee.name),
      },
      ok,
      warning: ok ? null : 'Not enough people in the office under the rule (minimum 1 sales + 2 closers)',
    };
  }

  // ===== กฎ 5: เซลส์เพิ่ม agency ใหม่ครบเป้าไหม =====
  async newAgencyStatus(year?: number, month?: number) {
    const { y, m, instantGte, instantLt } = this.ym(year, month);
    const sales = await this.prisma.employee.findMany({
      where: { position: 'sales', isActive: true },
      select: { id: true, name: true, code: true },
    });
    const added = await this.prisma.agency.groupBy({
      by: ['addedById'],
      // `createdAt` is a timestamp, so it takes the INSTANT pair. With the date-only pair an agency
      // added at 03:00 Bangkok on 1 November carried `created_at = 2026-10-31T20:00Z`, fell below a
      // `gte: 2026-11-01T00:00Z` bound, and counted towards October — against October's target,
      // which was already closed. Only the 00:00–07:00 Bangkok window is affected; the rest of the
      // day lands in the same month either way, which is why this has never looked wrong.
      where: { createdAt: { gte: instantGte, lt: instantLt }, addedById: { not: null } },
      _count: { _all: true },
    });
    const addedMap = new Map(added.map((a) => [a.addedById!, a._count._all]));
    const plans = await this.prisma.monthlyPlan.findMany({ where: { year: y, month: m } });
    const planMap = new Map(plans.map((p) => [p.employeeId, p.newAgencyTarget]));
    const rows = sales.map((s) => {
      const target = planMap.get(s.id) ?? RULES.NEW_AGENCY_TARGET;
      const actual = addedMap.get(s.id) || 0;
      return {
        employeeId: s.id,
        name: s.name,
        code: s.code,
        target,
        actual,
        remaining: Math.max(0, target - actual),
        ok: actual >= target,
      };
    });
    return { year: y, month: m, rows };
  }

  // ===== กฎ 4: agency พบเซลส์ ≥1/เดือน (ร้านที่ยังไม่พบ = แจ้งเตือน) =====
  async unmetAgencies(year?: number, month?: number, take = 50) {
    const { y, m, gte, lt } = this.ym(year, month);
    const metIds = await this.prisma.visitPlan.findMany({
      where: { status: 'done', planDate: { gte, lt } },
      select: { agencyId: true },
      distinct: ['agencyId'],
    });
    const met = new Set(metIds.map((x) => x.agencyId));
    const all = await this.prisma.agency.findMany({
      where: { status: 'active' },
      select: { id: true, code: true, name: true, zone: true },
      orderBy: { code: 'asc' },
    });
    const unmet = all.filter((a) => !met.has(a.id));
    return {
      year: y,
      month: m,
      metCount: met.size,
      unmetCount: unmet.length,
      sample: unmet.slice(0, take),
    };
  }

  // ===== แผนรายวัน (กฎ 8) =====
  async dailySchedules(dateStr: string, employeeId?: string) {
    const n = new Date(dateStr);
    const date = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
    return this.prisma.dailySchedule.findMany({
      where: { date, ...(employeeId ? { employeeId } : {}) },
      include: {
        employee: { select: { id: true, name: true, code: true, position: true } },
        items: { include: { agency: { select: { name: true, zone: true } } }, orderBy: { startTime: 'asc' } },
      },
      orderBy: { employee: { code: 'asc' } },
    });
  }

  // ตารางของฉัน (เซลส์/closer) — VisitPlan วันนี้ (เช็คอินได้) จัดลำดับ route + เป้าเดือน
  async myDay(
    userId: string,
    dateStr?: string,
    fromStr?: string,
    toStr?: string,
    role?: string,
    targetUserId?: string,
    activeRole?: string,
  ) {
    /**
     * Whose day is this? One shared rule — see common/work-visibility.ts.
     *
     * This used to be `['manager','super_admin','admin'].includes(role)` and then silently fall back
     * to the caller's own id. Two things were wrong with the fallback, beyond the closer being
     * locked out: a person who picked a colleague they may not view was shown THEIR OWN day under
     * that colleague's name, and a closer leading no team would have been shown the same thing. A
     * refusal that says why is the only honest answer to either.
     */
    const { userId: effectiveUserId, refusedReason } = await this.visibility.resolveTarget(
      { id: userId, role, activeRole },
      targetUserId,
    );
    // `user` = this person's roles, for the management sections (managementWork below)
    const emp = await this.prisma.employee.findUnique({
      where: { userId: effectiveUserId },
      include: { user: { select: { role: true, activeRole: true } } },
    });
    if (!emp) return { error: 'This account is not linked to an employee' };
    // Date RANGE (From–To). Default = yesterday → tomorrow. A legacy single `date` maps to a 1-day range.
    // `parseDayUTC` rather than `new Date(s)`: the round trip it does is what refuses '2026-02-30',
    // which plain parsing turns into 2 March and answers a range two days wider than the one asked
    // for. An unreadable day falls back to the default rather than reaching Prisma as Invalid Date,
    // which has no exception filter in front of it and surfaces as a bare 500.
    const dayUTC = (s?: string) => parseDayUTC(s);
    // The centre of the default window is the THAI date, not the UTC one: before 07:00 in Thailand
    // those are different days, and the calendar would open on yesterday.
    const todayUTC = businessDay().dateKey;
    const DAY = 86400000;
    const rangeFrom = dayUTC(fromStr) ?? dayUTC(dateStr) ?? new Date(todayUTC.getTime() - DAY);
    const rangeToDay = dayUTC(toStr) ?? dayUTC(dateStr) ?? new Date(todayUTC.getTime() + DAY);
    /**
     * The same two days as INSTANTS, for the timestamp columns below (owner, 2026-11-11).
     *
     * This used to be `rangeToDay + DAY - 1`, a 23:59:59.999 UTC boundary, and it was wrong twice
     * over. It was UTC, so an Office Visit written up at 06:30 Bangkok carried `updated_at` on the
     * previous UTC day and fell outside the range for the day the person did the work — which is
     * the exact complaint the comment below this says was fixed on 2026-10-27 ("I filled this in
     * and it doesn't appear anywhere"). That fix added `updatedAt` as a second way in; it did not
     * make either of them land on the right day for early-morning work. And `lte: …999` is the
     * boundary `day-range.ts` warns about: half-open `lt` is the shape that cannot lose anything.
     */
    const rangeInstants = {
      gte: businessDayStart(rangeFrom),
      lt: businessDayStart(new Date(rangeToDay.getTime() + DAY)),
    };
    const { y, m, gte, lt } = this.ym();
    const [plansInRange, standby, plan, doneCount, plannedCount, assigned, officeVisitRows] = await Promise.all([
      this.prisma.visitPlan.findMany({
        where: { employeeId: emp.id, planDate: { gte: rangeFrom, lte: rangeToDay } },
        include: {
          agency: { select: { name: true, zone: true, latitude: true, longitude: true, phone: true } },
          checkin: { select: { id: true, checkOutAt: true } },
        },
      }),
      this.prisma.dailySchedule.findUnique({ where: { employeeId_date: { employeeId: emp.id, date: todayUTC } } }),
      this.prisma.monthlyPlan.findUnique({ where: { employeeId_year_month: { employeeId: emp.id, year: y, month: m } } }),
      // "Visits this month" (2026-12-27): visits we made, keyed as a visit - the Seller Report's rule -
      // against the month's plans keyed as a visit; a call or a Matrix C / U / B tick is not a visit
      this.prisma.visitPlan.count({ where: { employeeId: emp.id, planDate: { gte, lt }, ...physicalVisitWhere() } }),
      this.prisma.visitPlan.count({ where: { employeeId: emp.id, planDate: { gte, lt }, AND: [keyedAsWhere(['visit'])] } }),
      this.prisma.agencyAssignment.count({ where: { employeeId: emp.id, isActive: true } }),
      // Office Visit Reports — visits assigned to this salesperson. PENDING ones always show
      // (outstanding to-dos); COMPLETED ones show as a record when the visit happened in the
      // From–To range **or when it was written up in that range**.
      //
      // That second clause is the fix for "I filled this in and it doesn't appear anywhere"
      // (owner, 2026-10-27). A pending visit shows here whatever its date, so people routinely open
      // one from days ago and write the report. The moment they pressed Save it became `completed`
      // and was judged only on `visitAt` — which is NOT today — so the row they had just filled in
      // vanished from the only page they were looking at. Nothing said it had saved, nothing was
      // left behind, and the obvious conclusion is that the typing went nowhere.
      //
      // `updatedAt` is the day somebody did the work, which is the question this list is actually
      // asking. Without it the report is only findable on /plans?tab=office, by someone who already
      // knows to doubt what they just saw.
      emp.userId
        ? this.prisma.officeVisit.findMany({
            where: {
              deletedAt: null,
              OR: [{ saleIds: { has: emp.userId } }, { saleId: emp.userId }],
              AND: [{
                OR: [
                  { status: { not: 'completed' } },
                  { status: 'completed', visitAt: rangeInstants },
                  { status: 'completed', updatedAt: rangeInstants },
                ],
              }],
            },
            select: { id: true, customerName: true, purpose: true, visitAt: true, agencyId: true, status: true },
            orderBy: { visitAt: 'desc' },
            take: 200,
          }).catch(() => [] as { id: string; customerName: string; purpose: string | null; visitAt: Date; agencyId: string | null; status: string }[])
        : Promise.resolve([] as { id: string; customerName: string; purpose: string | null; visitAt: Date; agencyId: string | null; status: string }[]),
    ]);
    const ovAgencyIds = [...new Set(officeVisitRows.map((o) => o.agencyId).filter(Boolean))] as string[];
    const ovAgencies = ovAgencyIds.length
      ? await this.prisma.agency.findMany({ where: { id: { in: ovAgencyIds } }, select: { id: true, name: true } })
      : [];
    const ovAgName = new Map(ovAgencies.map((a) => [a.id, a.name]));
    // pending first (need action), then completed records — each already newest-first from the query
    const officeVisits = officeVisitRows
      .map((o) => ({
        id: o.id,
        customerName: o.customerName,
        purpose: o.purpose ?? '',
        visitAt: o.visitAt.toISOString(),
        agencyName: o.agencyId ? ovAgName.get(o.agencyId) ?? null : null,
        status: o.status,
      }))
      .sort((a, b) => Number(a.status === 'completed') - Number(b.status === 'completed'));
    // Management Tasks and Meetings, for a person who runs the business rather than visits agencies
    // (2026-12-04) - see my-day-management.rules.ts. For somebody else's day that is not management's
    // (a manager picking a salesperson, 2027-01-01), that person's tasks and meetings as `personWork`.
    // Absent on a salesperson's own day.
    const work = await this.managementWork(
      emp, effectiveUserId, { id: userId, role, activeRole }, rangeFrom, rangeToDay, rangeInstants,
    );
    // route order (nearest-neighbor); show each plan's EXECUTION date (planDate), not a synthetic time slot
    const ordered = this.orderByRoute(plansInRange);
    const items = ordered.map((p) => ({
      visitPlanId: p.id,
      planDate: p.planDate ? p.planDate.toISOString().slice(0, 10) : null,
      agencyName: p.agency.name,
      zone: p.agency.zone,
      phone: p.agency.phone,
      status: p.status,
      checkedIn: !!p.checkin,
      checkedOut: !!p.checkin?.checkOutAt,
      workflowTemplate: p.workflowTemplate ?? null,
      // Call or text (2026-11-30): what was recorded, and what was planned. My Day labels a done
      // Call / Text plan "Called" or "Texted" from these, not "Called" for both.
      communicationType: p.communicationType ?? null,
      plannedCommunicationType: p.plannedCommunicationType ?? null,
      // the Activity Calendar's category (appointment/activity-category.ts), so the list can be filtered by it
      category: planCategory(p),
    }));
    return {
      employee: { id: emp.id, name: emp.name, code: emp.code, position: emp.position },
      // Set only when a ?saleId= was refused. The day below is then the CALLER's own, so the screen
      // has to say so — showing somebody else's name over your own numbers is the failure this
      // field exists to prevent.
      ...(refusedReason ? { refusedReason } : {}),
      from: rangeFrom.toISOString().slice(0, 10),
      to: rangeToDay.toISOString().slice(0, 10),
      inOffice: !!standby?.inOffice,
      visits: items,
      officeVisits,
      ...(work ? (work.management ? { management: work.lists } : { personWork: work.lists }) : {}),
      month: {
        year: y, month: m, assigned,
        visitTarget: plannedCount || plan?.visitTarget || assigned * RULES.VISITS_PER_AGENCY,
        visitDone: doneCount,
        // the plan's target, else the sales default for a salesperson only; null = no figure (2027-01-01)
        newAgencyTarget: newAgencyTargetOf(plan?.newAgencyTarget, emp.position, RULES.NEW_AGENCY_TARGET),
      },
    };
  }

  /**
   * A manager's Tasks and Meetings for My Day (`management: true`, the Management board's tasks), or
   * somebody else's day that is not management's (`management: false`, their tasks of any manual kind -
   * showsPersonWork), or null: a non-management person's own day.
   * `tasks` is null when the VIEWER could not open them (viewerMayReadTasks). Either query failing
   * leaves its list empty and logs why: the rest of the day must still load.
   */
  private async managementWork(
    emp: { id: string; position: string | null; user?: { role: string; activeRole: string } | null },
    targetUserId: string,
    viewer: { id: string; role?: string; activeRole?: string },
    firstDay: Date,
    lastDay: Date,
    doneIn: { gte: Date; lt: Date },
  ) {
    const management = showsManagementWork(emp.user, emp.position);
    if (!management && !showsPersonWork(management, viewer.id, targetUserId)) return null;
    const board = management ? MGMT_TASKS : PERSON_TASKS;
    const readTasks = viewerMayReadTasks(viewer, targetUserId);
    const failed = (what: string) => (e: unknown) => {
      this.logger.warn(`My Day ${what} for employee ${emp.id} failed: ${(e as Error)?.message ?? e}`);
      return [];
    };
    const seenTasks = await seenBy(this.prisma, viewer.id);
    const [tasks, meetings] = await Promise.all([
      readTasks
        ? this.prisma.task.findMany({
            where: { AND: [managementTasksWhere(emp.id, board, lastDay, doneIn), seenTasks] },
            select: { id: true, title: true, status: true, priority: true, dueDate: true, carryCount: true, customerName: true, projectName: true },
            take: 100,
          }).catch(failed('tasks'))
        : Promise.resolve(null),
      this.prisma.meeting.findMany({
        where: meetingsWhere(emp.id, targetUserId, firstDay, lastDay),
        select: { id: true, type: true, title: true, meetingDate: true, startTime: true },
        orderBy: [{ meetingDate: 'asc' }, { startTime: 'asc' }],
        take: 50,
      }).catch(failed('meetings')),
    ]);
    const today = businessDay().dateKey;
    return {
      management,
      lists: {
        tasks: tasks
          ? orderTasks(tasks, today).map((t) => ({
              id: t.id, title: t.title, status: t.status, priority: t.priority,
              dueDate: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : null,
              overdueDays: t.status === 'done' ? 0 : taskDaysOverdue(t, today),
              customerName: t.customerName, projectName: t.projectName,
            }))
          : null,
        meetings: meetings.map((m) => ({
          id: m.id, type: m.type, title: m.title,
          meetingDate: m.meetingDate.toISOString().slice(0, 10), startTime: m.startTime,
        })),
      },
    };
  }

  // จัดลำดับเดินทาง nearest-neighbor (ลดเวลาวิ่งรถ)
  private orderByRoute<T extends { agency: { latitude: number | null; longitude: number | null } }>(plans: T[]): T[] {
    const withGps = plans.filter((p) => p.agency.latitude != null && p.agency.longitude != null);
    const noGps = plans.filter((p) => p.agency.latitude == null);
    if (withGps.length <= 2) return [...withGps, ...noGps];
    const result: T[] = [];
    const pool = [...withGps];
    let cur = pool.shift()!;
    result.push(cur);
    const dist = (a: T, b: T) =>
      Math.hypot((a.agency.latitude! - b.agency.latitude!), (a.agency.longitude! - b.agency.longitude!));
    while (pool.length) {
      let bi = 0;
      for (let i = 1; i < pool.length; i++) if (dist(cur, pool[i]) < dist(cur, pool[bi])) bi = i;
      cur = pool.splice(bi, 1)[0];
      result.push(cur);
    }
    return [...result, ...noGps];
  }

  // จัดการทีม + พนักงาน (สำหรับหน้า admin)
  async createTeam(data: { name: string; zone?: string; code?: string; leaderId?: string }) {
    if (!data.name?.trim()) throw new BadRequestException('A team name is required');
    let code = (data.code || '').trim().toUpperCase();
    if (!code) {
      const n = await this.prisma.team.count();
      code = `TEAM-${String.fromCharCode(65 + (n % 26))}${n >= 26 ? Math.floor(n / 26) : ''}`;
      while (await this.prisma.team.findUnique({ where: { code } })) code = `TEAM-${Date.now().toString(36).slice(-4).toUpperCase()}`;
    }
    return this.prisma.team.create({ data: { name: data.name.trim(), code, zone: data.zone || null, leaderId: data.leaderId || null } });
  }

  async updateTeam(id: string, data: { name?: string; zone?: string; leaderId?: string | null }) {
    return this.prisma.team.update({
      where: { id },
      data: {
        ...(data.name ? { name: data.name.trim() } : {}),
        ...(data.zone !== undefined ? { zone: data.zone || null } : {}),
        ...(data.leaderId !== undefined ? { leaderId: data.leaderId || null } : {}),
      },
    });
  }

  async deleteTeam(id: string) {
    await this.prisma.employee.updateMany({ where: { teamId: id }, data: { teamId: null } });
    await this.prisma.team.delete({ where: { id } });
    return { ok: true };
  }

  /** id + name only - what a picker needs. See the note on the controller route. */
  teamOptions() {
    return this.prisma.team.findMany({
      orderBy: { code: 'asc' },
      select: { id: true, name: true },
    });
  }

  async teams() {
    return this.prisma.team.findMany({
      include: {
        members: {
          where: { isActive: true },
          select: { id: true, name: true, code: true, position: true },
          orderBy: { code: 'asc' },
        },
      },
      orderBy: { code: 'asc' },
    });
  }

  // ===== Seller Performance Dashboard (ตาม mockup) =====
  async sellerPerformance(employeeId?: string, year?: number, month?: number, from?: string, to?: string, employeeIds?: string[], agencyId?: string) {
    const win = this.ym(year, month, from, to);
    const { y, m, gte, lt } = win;
    // Every figure below is narrowed to one agency when one is searched for (2026-12-15, #47), with the
    // same `where`s the records behind the figures use (seller-performance.rules.ts).
    const agencyPicked = agencyId?.trim() || null;
    const where = sellerPerfWhere(win, agencyPicked);
    const sellers = await this.prisma.employee.findMany({
      where: { isActive: true, position: { in: [...SELLING_POSITIONS] as never } },
      select: { id: true, name: true, code: true, position: true, inTraining: true, team: { select: { name: true } }, user: { select: { photoUrl: true } } },
      orderBy: [{ position: 'asc' }, { code: 'asc' }],
    });
    if (!sellers.length) return { sellers: [], selected: null };
    const sel = sellers.find((s) => s.id === employeeId) ?? sellers.find((s) => s.position === 'sales') ?? sellers[0];

    // รวมตัวเลขทุกเซลส์ (leaderboard)
    const [doneByEmp, assignByEmp, addedByEmp, plans] = await Promise.all([
      this.prisma.visitPlan.groupBy({ by: ['employeeId'], where: where.visitsDone, _count: { _all: true } }),
      this.prisma.agencyAssignment.groupBy({ by: ['employeeId'], where: where.assigned, _count: { _all: true } }),
      // Timestamp column → the instant pair, same as `newAgencyStatus`. This is the leaderboard's
      // "agencies added" figure and the two were counting the same thing over different windows.
      this.prisma.agency.groupBy({ by: ['addedById'], where: where.added, _count: { _all: true } }),
      this.prisma.monthlyPlan.findMany({ where: { year: y, month: m } }),
    ]);
    const doneMap = new Map(doneByEmp.map((d) => [d.employeeId, d._count._all]));
    const assignMap = new Map(assignByEmp.map((a) => [a.employeeId, a._count._all]));
    // The visit target counts only the agencies a person is MAIN seller of (owner, 2026-12-22); the
    // agencies they look after, and their coverage, still count the co-seller's agencies too - a visit
    // by either person counts for the agency.
    const mainMap = await this.mainAgencyCounts(where.assigned);
    const addedMap = new Map(addedByEmp.map((a) => [a.addedById!, a._count._all]));
    const planMap = new Map(plans.map((p) => [p.employeeId, p]));

    const leaderboard = sellers
      .filter((s) => s.position === 'sales')
      .map((s) => ({
        employeeId: s.id,
        name: s.name,
        visitsDone: doneMap.get(s.id) || 0,
        agencies: assignMap.get(s.id) || 0,
        newAgencies: addedMap.get(s.id) || 0,
        me: s.id === sel.id,
      }))
      .sort((a, b) => b.visitsDone - a.visitsDone)
      .map((r, i) => ({ rank: i + 1, ...r }));

    // KPI ของคนที่เลือก
    const plan = planMap.get(sel.id);
    const visitsDone = doneMap.get(sel.id) || 0;
    const agencies = assignMap.get(sel.id) || 0;
    const visitTarget = plan?.visitTarget ?? (mainMap.get(sel.id) || 0) * RULES.VISITS_PER_AGENCY;
    const newAgencies = addedMap.get(sel.id) || 0;
    const newAgencyTarget = plan?.newAgencyTarget ?? RULES.NEW_AGENCY_TARGET;

    // coverage (pipeline) เฉพาะร้านของคนนี้
    const myAgencyIds = (
      await this.prisma.agencyAssignment.findMany({ where: { ...where.assigned, employeeId: sel.id }, select: { agencyId: true } })
    ).map((a) => a.agencyId);
    const doneByAgency = await this.prisma.visitPlan.groupBy({
      by: ['agencyId'],
      where: { agencyId: { in: myAgencyIds }, planDate: { gte, lt }, ...physicalVisitWhere() },
      _count: { _all: true },
    });
    let pass = 0, partial = 0;
    for (const d of doneByAgency) {
      const b = coverageBucket(d._count._all, RULES.VISITS_PER_AGENCY);
      if (b === 'pass') pass++;
      else if (b === 'partial') partial++;
    }
    const pipeline = { pass, partial, none: agencies - pass - partial, total: agencies };

    // The week strip. Normally this week; with a chosen range, the week the range starts in, so the
    // strip belongs to the period the rest of the page is showing.
    const now = new Date();
    const ref = gte > now || lt <= now ? gte : now;
    const dow = (ref.getUTCDay() + 6) % 7; // จ=0
    const monday = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate() - dow));
    const todayStr = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate())).toISOString().slice(0, 10);
    const weekDates = Array.from({ length: 6 }, (_, i) => new Date(monday.getTime() + i * 86400000));
    const weekPlans = await this.prisma.visitPlan.findMany({
      where: { employeeId: sel.id, planDate: { gte: weekDates[0], lte: weekDates[5] }, ...(agencyPicked ? { agencyId: agencyPicked } : {}) },
      include: { agency: { select: { name: true } } },
    });
    const plansByDate = new Map<string, typeof weekPlans>();
    for (const p of weekPlans) {
      const ds = p.planDate.toISOString().slice(0, 10);
      const arr = plansByDate.get(ds) ?? [];
      arr.push(p);
      plansByDate.set(ds, arr);
    }
    const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const week = weekDates.map((d, i) => {
      const ds = d.toISOString().slice(0, 10);
      const dayPlans = plansByDate.get(ds) ?? [];
      return {
        label: dayNames[i],
        date: ds.slice(8),
        today: ds === todayStr,
        inOffice: false,
        items: dayPlans.map((p) => ({
          name: p.agency.name,
          status: p.status === 'done' ? 'done' : ds < todayStr ? 'miss' : 'plan',
        })),
      };
    });

    /**
     * Several sellers side by side (owner, 2026-10-02 - stage 2).
     *
     * "See several sellers at once" is the single most repeated ask in management's document, and
     * this page could only ever show one. Everything above is untouched: the chosen seller's own
     * figures, the week strip and the leaderboard all behave exactly as before. This is an extra
     * block, empty unless someone asks for it, so nothing that reads this endpoint today changes.
     *
     * The targets are the same ones the single view uses - the seller's monthly plan if they have
     * one, otherwise the rule of two visits per agency - so a figure means the same thing whether
     * it is read here or on its own.
     */
    const compareIds = (employeeIds ?? []).filter((id) => sellers.some((s) => s.id === id));
    let compare: {
      employeeId: string; name: string; code: string; position: string; photoUrl: string | null;
      visitsDone: number; visitTarget: number; completionPct: number;
      agencies: number; newAgencies: number; newAgencyTarget: number;
    }[] = [];
    if (compareIds.length) {
      compare = compareIds.map((id) => {
        const s = sellers.find((x) => x.id === id)!;
        const p = planMap.get(id);
        const done = doneMap.get(id) || 0;
        const ags = assignMap.get(id) || 0;
        const target = p?.visitTarget ?? ags * RULES.VISITS_PER_AGENCY;
        return {
          employeeId: id, name: s.name, code: s.code, position: s.position,
          photoUrl: s.user?.photoUrl ?? null,
          visitsDone: done,
          visitTarget: target,
          completionPct: target ? Math.round((done / target) * 100) : 0,
          agencies: ags,
          newAgencies: addedMap.get(id) || 0,
          newAgencyTarget: p?.newAgencyTarget ?? RULES.NEW_AGENCY_TARGET,
        };
      });
    }

    return {
      sellers,
      selected: { id: sel.id, name: sel.name, code: sel.code, position: sel.position, inTraining: sel.inTraining, team: sel.team?.name ?? null },
      month: { year: y, month: m },
      kpis: {
        visitsDone,
        visitTarget,
        completionPct: visitTarget ? Math.round((visitsDone / visitTarget) * 100) : 0,
        agencies,
        newAgencies,
        newAgencyTarget,
      },
      pipeline,
      week,
      leaderboard,
      compare,
      /**
       * The days the figures counted (2026-12-15, #47): the range asked for, or the month when the
       * range was not a usable one, so the page can say which it was.
       */
      range: windowDays(win),
      /** The agency every figure is narrowed to, when one was searched for. */
      agency: agencyPicked
        ? (await this.prisma.agency.findUnique({ where: { id: agencyPicked }, select: { id: true, code: true, name: true } })) ?? { id: agencyPicked, code: '', name: 'Unknown agency' }
        : null,
    };
  }

  /**
   * The records behind one figure of Seller Performance (owner, 2026-12-15, #46 / #47: "clicking a
   * user or an activity should open the reports or records behind it"). Counted with the figure's own
   * `where` (seller-performance.rules.ts), in the same window and for the same agency, so a figure of
   * 7 opens 7 rows.
   *
   *   visits        the visits done, as the Dashboard lists plans - each opens the plan and its report
   *   new_agencies  the agencies the person added in the window
   *   coverage      the agencies assigned to them, each with its visits done in the window and its
   *                 place in the donut; `bucket` keeps one slice
   *
   * The agencies assigned are `GET /dashboard/seller-agencies`, which this does not repeat.
   *
   * Who may open them: the person's records are for whom the reader may see (common/customer-sight.ts):
   * management everybody, a team leader their team, anybody else their own. Somebody outside is
   * refused in words, never answered with an empty list that would contradict the figure.
   */
  async sellerPerformanceRecords(user: RequestUser, q: {
    employeeId?: string; figure?: string; bucket?: string; from?: string; to?: string; year?: number; month?: number; agencyId?: string;
  }) {
    const employeeId = q.employeeId?.trim();
    if (!employeeId) throw new BadRequestException('Choose the seller whose records to show.');
    const figure = q.figure as SellerPerfFigure;
    if (!(SELLER_PERF_FIGURES as readonly string[]).includes(figure)) {
      throw new BadRequestException(`The figure must be one of: ${SELLER_PERF_FIGURES.join(', ')}.`);
    }
    const bucket = q.bucket ? (q.bucket as CoverageBucket) : null;
    if (bucket && !(COVERAGE_BUCKETS as readonly string[]).includes(bucket)) {
      throw new BadRequestException(`The slice must be one of: ${COVERAGE_BUCKETS.join(', ')}.`);
    }
    const sight = await new CustomerSightService(this.prisma, this.visibility ?? new WorkVisibilityService(this.prisma)).sightFor(user, { deals: false });
    if (!sight.all && !sight.employeeIds.includes(employeeId)) {
      throw new ForbiddenException(sight.teamIds.length ? NOT_YOUR_TEAM_MESSAGE : NOT_ALLOWED_MESSAGE);
    }
    const win = this.ym(q.year, q.month, q.from, q.to);
    const agencyId = q.agencyId?.trim() || null;
    const where = sellerPerfWhere(win, agencyId);
    const range = windowDays(win);

    if (figure === 'visits') {
      const plans = await this.prisma.visitPlan.findMany({
        where: { ...where.visitsDone, employeeId },
        orderBy: [{ planDate: 'desc' }, { planTime: 'desc' }],
        select: PLAN_ROW_SELECT,
      });
      const talks = await readPlanConversations(this.prisma, plans.map((p) => p.id), (why) => this.logger.warn(`Conversation logs not read: ${why}`));
      const today = bangkokToday();
      return { figure, range, rows: plans.map((p) => planRow(p, talks.get(p.id), today)) };
    }

    if (figure === 'new_agencies') {
      const agencies = await this.prisma.agency.findMany({
        where: { ...where.added, addedById: employeeId },
        select: { id: true, code: true, name: true, status: true, zone: true, province: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      });
      return {
        figure, range,
        rows: agencies.map((a) => ({ agencyId: a.id, code: a.code, name: a.name, status: a.status, zone: a.zone, province: a.province, addedAt: a.createdAt.toISOString() })),
      };
    }

    // coverage: the donut's own count - the assigned agencies, and every done visit to them in the window
    const assigned = await this.prisma.agencyAssignment.findMany({
      where: { ...where.assigned, employeeId },
      select: { agency: { select: { id: true, code: true, name: true, zone: true, province: true } } },
    });
    const ids = [...new Set(assigned.map((a) => a.agency?.id).filter((x): x is string => !!x))];
    const done = ids.length ? await this.prisma.visitPlan.groupBy({
      by: ['agencyId'],
      where: { agencyId: { in: ids }, planDate: { gte: win.gte, lt: win.lt }, ...physicalVisitWhere() },
      _count: { _all: true },
    }) : [];
    const visitsOf = new Map(done.map((d) => [d.agencyId, d._count._all]));
    const seen = new Set<string>();
    const rows = assigned
      .filter((a) => a.agency && !seen.has(a.agency.id) && seen.add(a.agency.id))
      .map((a) => {
        const visits = visitsOf.get(a.agency!.id) ?? 0;
        return { agencyId: a.agency!.id, code: a.agency!.code, name: a.agency!.name, zone: a.agency!.zone, province: a.agency!.province, visits, bucket: coverageBucket(visits, RULES.VISITS_PER_AGENCY) };
      })
      .filter((r) => !bucket || r.bucket === bucket)
      .sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name));
    return { figure, range, bucket, visitsPerAgency: RULES.VISITS_PER_AGENCY, rows };
  }

  // ===== ปฏิทินรายเดือน — VisitPlan ต่อวัน (ดูตารางงานทั้งเดือน) =====
  /**
   * The appointments a calendar window shows (FR11).
   *
   * The seller filter is an EMPLOYEE id while an appointment points at USERS, so the employee's
   * `userId` is resolved first; an employee with no user account can hold no appointment, and gets
   * an empty list rather than everybody's.
   *
   * Membership is decided by `appointmentIsFor` in JS rather than by an OR in the query. The window
   * is a month at most and appointments are meetings, so the row count is small - and the rule that
   * says who an appointment belongs to then lives in exactly one place, where a test can reach it,
   * instead of being written once in SQL and once again for the tests to check.
   */
  private async appointmentsForCalendar(gte: Date, lt: Date, employeeId?: string): Promise<AppointmentRow[]> {
    let userId = '';
    if (employeeId) {
      const emp = await this.prisma.employee
        .findUnique({ where: { id: employeeId }, select: { userId: true } })
        .catch(() => null);
      userId = emp?.userId ?? '';
      if (!userId) return [];
    }
    const rows = await this.prisma.appointment.findMany({
      where: { apptDate: { gte, lt }, deletedAt: null },
      select: {
        id: true, apptDate: true, startTime: true, endTime: true, status: true, apptType: true,
        postponeCount: true, originalDate: true, customerName: true,
        saleId: true, closerId: true, coSaleIds: true, participantIds: true,
        agency: { select: { name: true } },
        sale: { select: { name: true } },
        closer: { select: { name: true } },
      },
      orderBy: [{ apptDate: 'asc' }, { startTime: 'asc' }],
    });
    return userId ? rows.filter((r) => appointmentIsFor(r, userId)) : rows;
  }

  async calendar(year?: number, month?: number, employeeId?: string, viewerId?: string) {
    const { y, m, gte, lt } = this.ym(year, month);
    const seenTasks = await seenBy(this.prisma, viewerId);
    const [plans, tasks, holidays, sales, appts] = await Promise.all([
      this.prisma.visitPlan.findMany({
        where: { planDate: { gte, lt }, ...(employeeId ? { employeeId } : {}) },
        include: { agency: { select: { name: true } }, employee: { select: { name: true } } },
        orderBy: { planDate: 'asc' },
      }),
      this.prisma.task.findMany({
        // everybody on the task, not only its lead (task-people.rules.ts)
        where: { dueDate: { gte, lt }, AND: [seenTasks], ...(employeeId ? onTaskWhere(employeeId) : {}) },
        include: { agency: { select: { name: true } }, assignedTo: { select: { name: true } } },
        orderBy: { dueDate: 'asc' },
      }),
      this.prisma.workCalendar.findMany({ where: { date: { gte, lt }, isHoliday: true }, select: { date: true } }),
      this.prisma.employee.findMany({ where: { position: 'sales', isActive: true }, select: { id: true, name: true }, orderBy: { code: 'asc' } }),
      this.appointmentsForCalendar(gte, lt, employeeId),
    ]);
    const days = buildCalendarDays(plans, tasks, appts);
    // วันหยุดราย user (ถ้าเลือกเซลส์)
    const empHolidays = employeeId
      ? (await this.prisma.employeeHoliday.findMany({ where: { employeeId, date: { gte, lt } }, select: { date: true } }))
          .map((h) => h.date.toISOString().slice(0, 10))
      : [];
    return {
      year: y,
      month: m,
      days,
      holidays: holidays.map((h) => h.date.toISOString().slice(0, 10)),
      empHolidays,
      sales,
    };
  }

  // ===== Sale Plan — resource grid: staff × day (visit plans + tasks + appointments) =====
  async salePlan(userId: string, role: string, fromStr: string, toStr: string) {
    const f = new Date(fromStr);
    const t = new Date(toStr);
    const gte = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), f.getUTCDate()));
    const lt = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 1));
    const iso = (d: Date) => d.toISOString().slice(0, 10);

    // RBAC: sales → เห็นเฉพาะแถวตัวเอง, closer → ทั้งทีม, manager/super_admin/admin → ทุกคน
    let empWhere: Record<string, unknown> = { isActive: true };
    if (role !== 'manager' && role !== 'super_admin' && role !== 'admin') {
      const me = await this.prisma.employee.findFirst({ where: { userId }, select: { id: true, teamId: true } });
      empWhere = role === 'closer' && me?.teamId
        ? { isActive: true, teamId: me.teamId }
        : { isActive: true, id: me?.id ?? '__none__' };
    }
    const staff = await this.prisma.employee.findMany({
      where: empWhere as never, select: { id: true, name: true, position: true, userId: true }, orderBy: { code: 'asc' },
    });
    const empIds = staff.map((s) => s.id);
    const userIds = staff.map((s) => s.userId).filter(Boolean) as string[];

    const ovRange = businessInstants({ gte, lt });
    const seenTasks = await seenBy(this.prisma, userId);
    const [plans, tasks, appts, assigns, officeVisits] = await Promise.all([
      this.prisma.visitPlan.findMany({
        where: { planDate: { gte, lt }, employeeId: { in: empIds } },
        include: { agency: { select: { name: true } }, report: { select: { id: true } } },
        orderBy: { planDate: 'asc' },
      }),
      this.prisma.task.findMany({
        where: { dueDate: { gte, lt }, AND: [seenTasks], ...onAnyTaskWhere(empIds) },
        include: { agency: { select: { name: true } } },
      }),
      this.prisma.appointment.findMany({
        // Sale Plan is agency planning, like the Matrix: gallery appointments (meetingMode set) stay out —
        // they show on My Day and the Dashboard instead, and a Direct Customer one has no agency row.
        where: { apptDate: { gte, lt }, saleId: { in: userIds }, deletedAt: null, meetingMode: null },
        include: { agency: { select: { name: true } } },
      }),
      // agency ที่แต่ละเซลดูแล (สร้าง sub-row ต่อ agency ตามไฟล์ Excel)
      this.prisma.agencyAssignment.findMany({
        where: { isActive: true, employeeId: { in: empIds } },
        select: {
          employeeId: true, agencyId: true,
          agency: {
            select: {
              name: true, phone: true, province: true, zone: true, address: true,
              locationLink: true, latitude: true, longitude: true,
            },
          },
        },
        orderBy: { agency: { name: 'asc' } },
      }),
      // An agency or a customer at our office (owner, 2026-12-05: Key Activity could not find
      // "office visit", "visit us" or "customer"). Filed under the first salesperson on it.
      this.prisma.officeVisit.findMany({
        where: {
          deletedAt: null, visitAt: ovRange,
          OR: [{ saleId: { in: userIds } }, { saleIds: { hasSome: userIds } }],
        },
        select: { id: true, visitAt: true, saleId: true, saleIds: true, agencyId: true, customerName: true, purpose: true, status: true },
      }).catch(() => [] as Array<{ id: string; visitAt: Date; saleId: string | null; saleIds: string[]; agencyId: string | null; customerName: string; purpose: string; status: string | null }>),
    ]);
    const empByUser = new Map(staff.filter((e) => e.userId).map((e) => [e.userId as string, e.id]));

    // agency ต่อเซล (พร้อมเบอร์โทร + location)
    const agenciesByEmp = new Map<string, any[]>();
    for (const a of assigns) {
      const ag = a.agency;
      const location = [ag?.zone, ag?.province].filter(Boolean).join(', ') || ag?.address || '';
      const mapLink = ag?.locationLink
        || (ag?.latitude != null && ag?.longitude != null ? `https://www.google.com/maps?q=${ag.latitude},${ag.longitude}` : '');
      const arr = agenciesByEmp.get(a.employeeId) ?? [];
      arr.push({ id: a.agencyId, name: ag?.name ?? '', phone: ag?.phone ?? '', location, mapLink });
      agenciesByEmp.set(a.employeeId, arr);
    }

    const activities: any[] = [];
    for (const p of plans) {
      const status = p.status === 'done' ? (p.report ? 'done' : 'pending_report') : (p.status ?? 'pending_plan');
      const keys = planKeys(p);
      activities.push({
        id: `vp-${p.id}`, employeeId: p.employeeId, agencyId: p.agencyId, date: iso(p.planDate), type: 'activity',
        title: p.actionType ?? 'Visit', keyActivity: keys[0], keys, customerName: p.agency?.name ?? '', status,
        searchText: [p.note, p.requestDetails, p.callNote].filter(Boolean).join(' '),
      });
    }
    const staffSet = new Set(empIds);
    for (const tk of tasks) {
      if (!tk.dueDate) continue;
      const keys = taskKeys(tk);
      // one entry in the row of each person on the task (a shared task is in everybody's plan)
      for (const who of peopleOnTask(tk, staffSet)) {
        activities.push({
          id: `tk-${tk.id}`, employeeId: who, agencyId: tk.agencyId ?? null, date: iso(tk.dueDate), type: 'task',
          title: tk.title, keyActivity: keys[0], keys, customerName: tk.agency?.name ?? tk.customerName ?? '', status: tk.status,
          searchText: [tk.description, tk.customerName].filter(Boolean).join(' '),
        });
      }
    }
    for (const a of appts) {
      const eid = a.saleId ? empByUser.get(a.saleId) : undefined;
      const keys = appointmentKeys(a);
      activities.push({
        id: `ap-${a.id}`, employeeId: eid ?? null, agencyId: a.agencyId ?? null, date: iso(a.apptDate), type: 'conversation',
        title: a.apptType ?? 'Appointment', keyActivity: keys[0], keys, customerName: a.agency?.name ?? '', status: a.status,
        searchText: [a.customerName, a.notes].filter(Boolean).join(' '),
      });
    }
    for (const o of officeVisits) {
      const seller = o.saleIds?.find((u) => empByUser.has(u)) ?? (o.saleId && empByUser.has(o.saleId) ? o.saleId : null);
      if (!seller) continue;
      const keys = officeVisitKeys(o, activityScope(o.purpose));
      activities.push({
        id: `ov-${o.id}`, employeeId: empByUser.get(seller) ?? null, agencyId: o.agencyId ?? null,
        date: bangkokDay(o.visitAt), type: 'activity',
        title: 'Office visit', keyActivity: keys[0], keys,
        customerName: o.customerName ?? '', status: o.status ?? 'done',
        searchText: o.customerName ?? '',
      });
    }

    const days: string[] = [];
    for (let d = new Date(gte); d < lt; d.setUTCDate(d.getUTCDate() + 1)) days.push(iso(new Date(d)));
    return {
      from: fromStr, to: toStr, days,
      staff: staff.map((s) => ({ id: s.id, name: s.name, position: s.position, agencies: agenciesByEmp.get(s.id) ?? [] })),
      activities,
    };
  }

  // แผน/กิจกรรมที่ค้างของเซล (ยังไม่เสร็จ/ยังไม่ยกเลิก) — ดึงมาลงช่องว่างในตาราง Sale Plan
  async pendingPlans(employeeId: string, agencyId?: string) {
    if (!employeeId) return [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const plans = await this.prisma.visitPlan.findMany({
      where: {
        employeeId,
        status: { notIn: ['done', 'cancelled'] },
        ...(agencyId ? { agencyId } : {}),
      },
      select: {
        id: true, agencyId: true, planDate: true, actionType: true, status: true,
        note: true, priority: true, requestDetails: true,
        agency: { select: { name: true, phone: true } },
      },
      orderBy: [{ planDate: 'asc' }],
      take: 300,
    });
    return plans.map((p) => ({
      id: p.id,
      agencyId: p.agencyId,
      agencyName: p.agency?.name ?? '',
      agencyPhone: p.agency?.phone ?? '',
      planDate: p.planDate ? p.planDate.toISOString().slice(0, 10) : null,
      actionType: p.actionType ?? 'visit',
      status: p.status,
      priority: p.priority,
      note: p.note ?? p.requestDetails ?? '',
      overdue: p.planDate ? p.planDate < today : false,
    }));
  }

  // ย้ายแผนที่ค้างมาลงวันที่ที่เลือก (คงร้านเดิม) — set planDate + status pending
  async movePlan(planId: string, date: string, userId?: string) {
    if (!planId || !date) throw new BadRequestException('planId and date are required');
    // The note and the stored day have to be the same day. `new Date('2026-02-30T00:00:00.000Z')` is
    // 2 March, so a plan moved to "30 February" landed in March while the note it wrote said
    // "ย้ายมาลง 2026-02-30" — a row on one day stamped with another, and no error to find it by.
    const planDate = requireDayUTC(date, 'date');
    const plan = await this.prisma.visitPlan.findUnique({ where: { id: planId } });
    if (!plan) throw new NotFoundException('Plan not found');
    const stamp = `[Moved to ${date}]`;
    const note = plan.note ? `${plan.note}\n${stamp}` : stamp;
    const moved = await this.prisma.visitPlan.update({
      where: { id: planId },
      data: { planDate, status: 'pending', note },
    });
    if (userId) {
      void this.audit?.log(userId, 'update', 'visit_plan', planId, {
        changes: ['planDate', 'status'], via: 'reschedule',
        before: { planDate: plan.planDate ? new Date(plan.planDate).toISOString().slice(0, 10) : null, status: plan.status },
        after: { planDate: date, status: 'pending' },
      })?.catch(() => {});
    }
    return moved;
  }

  // จับกิจกรรม → ประเภทในตารางสี P/C/V/U/B (ตามความหมาย legend ของไฟล์ต้นฉบับ)
  private saleMark(a: { type: string; status: string; title?: string; keyActivity?: string }): 'P' | 'C' | 'V' | 'U' | 'B' {
    const kw = `${a.title ?? ''} ${a.keyActivity ?? ''}`.toLowerCase();
    if (a.type === 'activity') return a.status === 'done' ? 'V' : 'P'; // visit plan: ทำแล้ว=เยี่ยม, ยังไม่ทำ=วางแผน
    if (a.type === 'task') return /call|โทร|line|phone|ติดต่อ/.test(kw) ? 'C' : 'P';
    // conversation / appointment
    if (/bring|พา|นำลูกค้า|customer|ลูกค้า/.test(kw)) return 'B';
    if (/visit us|gallery|มาหา|เข้ามา|office|สำนักงาน|แกลเลอร/.test(kw)) return 'U';
    if (/call|โทร|line|phone/.test(kw)) return 'C';
    return 'P';
  }

  // ===== Sale Plan → Excel ตามรูปแบบไฟล์ต้นฉบับ (1 sheet/เซล + ตารางปฏิทินระบายสี) =====
  async salePlanWorkbook(userId: string, role: string, fromStr: string, toStr: string): Promise<ExcelJS.Buffer> {
    const data = await this.salePlan(userId, role, fromStr, toStr);
    const days = data.days;
    const COLORS: Record<string, string> = { P: 'FF4472C4', C: 'FF7030A0', V: 'FF70AD47', U: 'FFFFC000', B: 'FFE91E63' };
    const SUBS = ['P', 'C', 'V', 'U', 'B'];
    const HEAD = 'FF2E75B6', DAYBG = 'FFD9E1F2';
    const legend: [string, string, string][] = [
      ['PLAN', COLORS.P, 'Mark BLUE when you plan an action'],
      ['CALL / LINE', COLORS.C, 'Mark PURPLE when call done'],
      ['VISIT AGENCY', COLORS.V, 'Mark GREEN when visited office'],
      ['VISIT US', COLORS.U, 'Mark YELLOW when agency came to gallery'],
      ['BRING CUSTOMER', COLORS.B, 'Mark PINK when agency brought customer'],
    ];
    const monthLabel = new Date(`${fromStr}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    const solid = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } });
    const thin = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } };

    // ชื่อร้านต่อ id (สำหรับ activity ที่ร้านไม่อยู่ในลิสต์ที่ดูแล)
    const agencyNameById = new Map<string, string>();
    for (const s of data.staff) for (const ag of (s as any).agencies ?? []) agencyNameById.set(ag.id, ag.name);
    for (const a of data.activities) if (a.agencyId && a.customerName) agencyNameById.set(a.agencyId, a.customerName);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Agency Care';
    const usedNames = new Set<string>();

    for (const s of data.staff) {
      const assigned: { id: string; name: string }[] = (s as any).agencies ?? [];
      const assignedIds = new Set(assigned.map((a) => a.id));
      const actedIds = new Set(
        data.activities.filter((a) => a.employeeId === s.id && a.agencyId).map((a) => a.agencyId as string),
      );
      const extra = [...actedIds].filter((id) => !assignedIds.has(id)).map((id) => ({ id, name: agencyNameById.get(id) ?? '(Other)' }));
      const rows = [...assigned, ...extra];
      if (!rows.length) continue; // ข้ามเซลที่ไม่มีร้าน

      let base = (s.name || 'staff').replace(/[[\]*?/\\:]/g, ' ').slice(0, 20).trim() || 'staff';
      let sheetName = `${base} - ${monthLabel}`.slice(0, 31);
      let k = 1;
      while (usedNames.has(sheetName)) sheetName = `${base} ${++k} - ${monthLabel}`.slice(0, 31);
      usedNames.add(sheetName);
      const ws = wb.addWorksheet(sheetName, { views: [{ state: 'frozen', xSplit: 2, ySplit: 7 }] });

      const lastCol = 4 + days.length * 5;

      // ── legend (rows 1-5): แถบสี merge A:B + คำอธิบาย italic ──
      legend.forEach((lg, i) => {
        const r = i + 1;
        ws.mergeCells(r, 1, r, 2);
        const c = ws.getCell(r, 1);
        c.value = lg[0]; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = solid(lg[1]);
        c.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
        const d = ws.getCell(r, 3); d.value = lg[2]; d.font = { italic: true, bold: true, size: 9 }; d.alignment = { vertical: 'middle' };
        ws.getRow(r).height = 16;
      });

      // ── title มุมขวาบน (Closer / Date) merge 2 แถว ──
      const tStart = Math.max(6, lastCol - 13);
      const tMid = Math.floor((tStart + lastCol) / 2);
      ws.mergeCells(1, tStart, 2, tMid);
      const ct = ws.getCell(1, tStart); ct.value = `Closer: ${s.name}`; ct.font = { bold: true, size: 14 }; ct.alignment = { horizontal: 'left', vertical: 'middle' };
      ws.mergeCells(1, tMid + 1, 2, lastCol);
      const cd = ws.getCell(1, tMid + 1); cd.value = `Date: ${fromStr} - ${toStr}`; cd.font = { bold: true, size: 14 }; cd.alignment = { horizontal: 'left', vertical: 'middle' };

      // ── header ซ้าย (#, AGENCY NAME, M, T) merge แนวตั้ง row 6-7 ──
      ([['#', 1], ['AGENCY NAME', 2], ['M', 3], ['T', 4]] as [string, number][]).forEach(([lbl, col]) => {
        ws.mergeCells(6, col, 7, col);
        const c = ws.getCell(6, col); c.value = lbl; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = solid(HEAD);
        c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      });
      // ── header วัน (row 6 merge 5 คอลัมน์) + P/C/V/U/B (row 7) ──
      days.forEach((d, i) => {
        const start = 5 + i * 5;
        ws.mergeCells(6, start, 6, start + 4);
        const c = ws.getCell(6, start);
        c.value = new Date(`${d}T00:00:00Z`).getUTCDate(); c.alignment = { horizontal: 'center', vertical: 'middle' }; c.font = { bold: true }; c.fill = solid(DAYBG);
        SUBS.forEach((sub, j) => {
          const cc = ws.getCell(7, start + j);
          cc.value = sub; cc.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 9 }; cc.fill = solid(COLORS[sub]); cc.alignment = { horizontal: 'center', vertical: 'middle' };
        });
      });
      ws.getRow(6).height = 18; ws.getRow(7).height = 16;

      // ── agency rows (8+) — ระบายสีตามกิจกรรม ──
      rows.forEach((ag, ri) => {
        const r = 8 + ri;
        const ic = ws.getCell(r, 1); ic.value = ri + 1; ic.alignment = { horizontal: 'center', vertical: 'middle' };
        const nc = ws.getCell(r, 2); nc.value = ag.name; nc.alignment = { vertical: 'middle', wrapText: true };
        ws.getRow(r).height = 30;
        days.forEach((d, i) => {
          const acts = data.activities.filter((a) => a.employeeId === s.id && a.agencyId === ag.id && a.date === d);
          if (!acts.length) return;
          // แต่ละประเภท (P/C/V/U/B): ถ้ามีกิจกรรมที่ทำแล้ว (ไป) = ✓, ถ้ายังไม่ทำ = ✗
          const doneByMark = new Map<string, boolean>();
          for (const a of acts) {
            const m = this.saleMark(a);
            doneByMark.set(m, (doneByMark.get(m) ?? false) || a.status === 'done');
          }
          doneByMark.forEach((done, m) => {
            const cell = ws.getCell(r, 5 + i * 5 + SUBS.indexOf(m));
            cell.fill = solid(COLORS[m]);
            cell.value = done ? '✓' : '✗';
            cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 16 };
            cell.alignment = { horizontal: 'center', vertical: 'middle' };
          });
        });
      });

      // ── ความกว้างคอลัมน์ + เส้นตาราง ──
      ws.getColumn(1).width = 5; ws.getColumn(2).width = 34; ws.getColumn(3).width = 5; ws.getColumn(4).width = 5;
      for (let c = 5; c <= lastCol; c++) ws.getColumn(c).width = 3.4;
      const lastRow = 7 + rows.length;
      for (let r = 6; r <= lastRow; r++) for (let c = 1; c <= lastCol; c++) ws.getCell(r, c).border = { top: thin, left: thin, right: thin, bottom: thin };
    }

    // เผื่อไม่มีเซลไหนมีร้านเลย — กัน workbook ว่าง
    if (!wb.worksheets.length) wb.addWorksheet('Sale Plan').getCell(1, 1).value = 'No data';
    return wb.xlsx.writeBuffer();
  }

  // ===== ปฏิทิน date range (ข้ามเดือนได้) =====
  async calendarRange(fromStr: string, toStr: string, employeeId?: string, viewerId?: string) {
    const seenTasks = await seenBy(this.prisma, viewerId);
    const f = new Date(fromStr);
    const t = new Date(toStr);
    const gte = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), f.getUTCDate()));
    const lt = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 1));

    const [plans, tasks, holidays, sales, appts] = await Promise.all([
      this.prisma.visitPlan.findMany({
        where: { planDate: { gte, lt }, ...(employeeId ? { employeeId } : {}) },
        include: { agency: { select: { name: true } }, employee: { select: { name: true } } },
        orderBy: { planDate: 'asc' },
      }),
      this.prisma.task.findMany({
        // everybody on the task, not only its lead (task-people.rules.ts)
        where: { dueDate: { gte, lt }, AND: [seenTasks], ...(employeeId ? onTaskWhere(employeeId) : {}) },
        include: { agency: { select: { name: true } }, assignedTo: { select: { name: true } } },
        orderBy: { dueDate: 'asc' },
      }),
      this.prisma.workCalendar.findMany({ where: { date: { gte, lt }, isHoliday: true }, select: { date: true } }),
      this.prisma.employee.findMany({ where: { position: 'sales', isActive: true }, select: { id: true, name: true }, orderBy: { code: 'asc' } }),
      this.appointmentsForCalendar(gte, lt, employeeId),
    ]);

    const days = buildCalendarDays(plans, tasks, appts);
    const empHolidays = employeeId
      ? (await this.prisma.employeeHoliday.findMany({ where: { employeeId, date: { gte, lt } }, select: { date: true } }))
          .map((h) => h.date.toISOString().slice(0, 10))
      : [];
    return {
      from: fromStr,
      to: toStr,
      days,
      holidays: holidays.map((h) => h.date.toISOString().slice(0, 10)),
      empHolidays,
      sales,
    };
  }

  // ===== วันหยุดราย user =====
  async toggleHoliday(employeeId: string, dateStr: string) {
    const n = new Date(dateStr);
    const date = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
    const existing = await this.prisma.employeeHoliday.findUnique({
      where: { employeeId_date: { employeeId, date } },
    });
    if (existing) {
      await this.prisma.employeeHoliday.delete({ where: { id: existing.id } });
      return { date: dateStr, holiday: false };
    }
    await this.prisma.employeeHoliday.create({ data: { employeeId, date } });
    return { date: dateStr, holiday: true };
  }

  // sales ดูปฏิทินตัวเอง
  async myCalendar(userId: string, year?: number, month?: number) {
    const emp = await this.prisma.employee.findUnique({ where: { userId } });
    if (!emp) return { error: 'This account is not linked to an employee', days: {}, holidays: [], empHolidays: [], sales: [] };
    const cal = await this.calendar(year, month, emp.id, userId);
    return { ...cal, self: { id: emp.id, name: emp.name } };
  }

  // sales ตั้งวันหยุดตัวเอง
  async toggleMyHoliday(userId: string, dateStr: string) {
    const emp = await this.prisma.employee.findUnique({ where: { userId } });
    if (!emp) throw new ForbiddenException('This account is not linked to an employee');
    return this.toggleHoliday(emp.id, dateStr);
  }

  // วันหยุดบริษัท (มีผลทุกคน)
  async toggleCompanyHoliday(dateStr: string, note?: string) {
    const n = new Date(dateStr);
    const date = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
    const existing = await this.prisma.workCalendar.findUnique({ where: { date } });
    const isHoliday = !(existing?.isHoliday ?? false);
    await this.prisma.workCalendar.upsert({
      where: { date },
      update: { isHoliday, note: isHoliday ? note ?? existing?.note ?? null : null },
      create: { date, isHoliday, note: isHoliday ? note ?? null : null },
    });
    return { date: dateStr, holiday: isHoliday };
  }

  async listHolidays(employeeId: string, year?: number, month?: number) {
    const { gte, lt } = this.ym(year, month);
    const rows = await this.prisma.employeeHoliday.findMany({
      where: { employeeId, date: { gte, lt } },
      orderBy: { date: 'asc' },
      select: { date: true },
    });
    return rows.map((r) => r.date.toISOString().slice(0, 10));
  }

  // ===== วันหยุดบริษัท — list รายเดือน =====
  async listCompanyHolidays(year?: number, month?: number) {
    const { y, m, gte, lt } = this.ym(year, month);
    const rows = await this.prisma.workCalendar.findMany({
      where: { date: { gte, lt }, isHoliday: true },
      orderBy: { date: 'asc' },
      select: { date: true, note: true },
    });
    return {
      year: y,
      month: m,
      holidays: rows.map((r) => ({ date: r.date.toISOString().slice(0, 10), note: r.note })),
    };
  }

  // ===== Monthly Targets — list all employees for a month =====
  async getTargets(year?: number, month?: number) {
    const { y, m } = this.ym(year, month);
    const employees = await this.prisma.employee.findMany({
      where: { isActive: true, position: { in: [...SELLING_POSITIONS] as never } },
      select: { id: true, name: true, code: true, position: true },
      orderBy: [{ position: 'asc' }, { code: 'asc' }],
    });
    const plans = await this.prisma.monthlyPlan.findMany({
      where: { year: y, month: m },
    });
    const planMap = new Map(plans.map((p) => [p.employeeId, p]));
    const rows = employees.map((e) => {
      const plan = planMap.get(e.id);
      return {
        employeeId: e.id,
        name: e.name,
        code: e.code,
        position: e.position,
        visitTarget: plan?.visitTarget ?? 0,
        newAgencyTarget: plan?.newAgencyTarget ?? RULES.NEW_AGENCY_TARGET,
      };
    });
    return { year: y, month: m, rows };
  }

  /**
   * ===== Monthly Targets — upsert one employee =====
   *
   * The KPI page and the Manager Report keep the same two targets in `kpi_targets`. Reading the KPI
   * page used to copy the plan over them every time, which undid a target set there; now a plan
   * reaches that row here, when it is saved, so the last target somebody saved is the one that stands.
   *
   * The page sends both figures although one cell was edited, so only a figure that differs from what
   * the page showed is carried over. Otherwise changing the new-agency target would also put the
   * plan's old visit target back. `updateMany` does nothing when the month has no KPI row yet; that
   * row starts from the plan when it is made.
   */
  async upsertTarget(employeeId: string, year: number, month: number, visitTarget: number, newAgencyTarget: number) {
    const where = { employeeId_year_month: { employeeId, year, month } };
    const before = await this.prisma.monthlyPlan.findUnique({ where, select: { visitTarget: true, newAgencyTarget: true } });
    const edited = {
      ...(visitTarget !== (before?.visitTarget ?? 0) && { visitTarget }),
      ...(newAgencyTarget !== (before?.newAgencyTarget ?? RULES.NEW_AGENCY_TARGET) && { newAgencyTarget }),
    };
    const period = `${year}-${String(month).padStart(2, '0')}`;
    const [plan] = await this.prisma.$transaction([
      this.prisma.monthlyPlan.upsert({
        where,
        update: { visitTarget, newAgencyTarget },
        create: { employeeId, year, month, visitTarget, newAgencyTarget },
      }),
      ...(Object.keys(edited).length ? [this.prisma.kpiTarget.updateMany({ where: { employeeId, period }, data: edited })] : []),
    ]);
    return plan;
  }

  // ความถี่เยี่ยม/เดือน ตาม tier ของ agency
  private tierFreq(tier: string, month: number): number {
    switch (tier) {
      case 'platinum': return 4;
      case 'gold': return 2;
      case 'silver': return 1;
      case 'bronze': return month % 2 === 0 ? 1 : 0; // 1 ครั้ง/2 เดือน
      case 'new': return 2;
      default: return 2;
    }
  }

  // ===== Auto-planning DISABLED by product decision =====
  // Sales create Visit Plans manually; the system must NOT auto-generate or auto-schedule plans.
  // These methods are kept as no-ops so any caller (manual endpoint or legacy cron) creates nothing.
  private readonly AUTO_PLAN_DISABLED = {
    ok: false, disabled: true, created: 0, updated: 0, skipped: 0,
    message: 'Auto-planning is disabled — Sales create Visit Plans manually.',
  };
  async generateMonth(_year?: number, _month?: number) {
    void _year; void _month;
    return this.AUTO_PLAN_DISABLED;
  }
  async generateFortnight(_fromStr?: string) {
    void _fromStr;
    return this.AUTO_PLAN_DISABLED;
  }

  private async _generate(gte: Date, lt: Date, scale: number, y: number, m: number) {
    const sales = await this.prisma.employee.findMany({
      where: { position: 'sales', isActive: true },
      include: { assignments: { where: { isActive: true }, select: { agencyId: true } } },
      orderBy: { code: 'asc' },
    });
    const closers = await this.prisma.employee.findMany({
      where: { position: 'closer', isActive: true },
      orderBy: { code: 'asc' },
    });
    const allEmpIds = [...sales, ...closers].map((e) => e.id);

    // วันทั้งหมดในช่วง = ทำงานทุกวัน ยกเว้น "วันหยุดบริษัท"
    const companyHol = new Set(
      (await this.prisma.workCalendar.findMany({ where: { date: { gte, lt }, isHoliday: true }, select: { date: true } }))
        .map((h) => h.date.getTime()),
    );
    const allDates: Date[] = [];
    for (let t = gte.getTime(); t < lt.getTime(); t += 86400000) {
      const d = new Date(t);
      if (!companyHol.has(d.getTime())) allDates.push(d);
    }
    if (!allDates.length) return { error: 'No working days in this period (all company holidays)' };

    // วันหยุดราย user
    const empHol = await this.prisma.employeeHoliday.findMany({
      where: { employeeId: { in: allEmpIds }, date: { gte, lt } },
      select: { employeeId: true, date: true },
    });
    const holByEmp = new Map<string, Set<number>>();
    for (const h of empHol) {
      if (!holByEmp.has(h.employeeId)) holByEmp.set(h.employeeId, new Set());
      holByEmp.get(h.employeeId)!.add(h.date.getTime());
    }
    const workdaysOf = (empId: string) => {
      const hol = holByEmp.get(empId);
      return hol ? allDates.filter((d) => !hol.has(d.getTime())) : allDates;
    };

    const activeAgencies = await this.prisma.agency.findMany({ where: { status: 'active' }, select: { id: true, tier: true, isFocus: true, latitude: true, longitude: true } });
    const tierMap = new Map(activeAgencies.map((a) => [a.id, a.tier]));
    const focusSet = new Set(activeAgencies.filter((a) => a.isFocus).map((a) => a.id)); // ร้าน priority — จัดก่อน
    // ร้านนอกจังหวัดชลบุรี (ตาม GPS) — ไม่นำเข้าตารางเยี่ยม
    const inChonburi = (lat: number | null, lng: number | null) =>
      lat == null || lng == null || (lat >= 12.3 && lat <= 13.6 && lng >= 100.7 && lng <= 102.0);
    const outsideChonburi = new Set(activeAgencies.filter((a) => !inChonburi(a.latitude, a.longitude)).map((a) => a.id));

    // ล้างแผนเดิม pending (เก็บที่ done) + DailySchedule
    await this.prisma.visitPlan.deleteMany({
      where: { employeeId: { in: allEmpIds }, status: 'pending', planDate: { gte, lt } },
    });
    await this.prisma.dailySchedule.deleteMany({ where: { date: { gte, lt }, employeeId: { in: allEmpIds } } });

    const visitPlans: { agencyId: string; employeeId: string; planDate: Date; note: string }[] = [];
    const standby: { employeeId: string; date: Date }[] = [];
    const coveredAgency = new Set<string>();
    let totalAgencies = 0;
    const weekCap = Math.round(RULES.VISITS_PER_WEEK * scale);

    for (let si = 0; si < sales.length; si++) {
      const s = sales[si];
      totalAgencies += s.assignments.length;
      const myDays = workdaysOf(s.id);
      // คิวเยี่ยมตาม tier — interleave เป็นรอบ
      const freqs = s.assignments
        .filter((a) => !outsideChonburi.has(a.agencyId)) // ตัดร้านนอกชลบุรีออกจากตาราง
        .map((a) => ({
          id: a.agencyId,
          f: Math.max(0, Math.round(this.tierFreq(tierMap.get(a.agencyId) ?? 'gold', m) * scale)),
        }));
      // ร้าน focus (priority) จัดก่อนในแต่ละรอบ → ได้คิววันเยี่ยมเร็วกว่า
      freqs.sort((a, b) => (focusSet.has(b.id) ? 1 : 0) - (focusSet.has(a.id) ? 1 : 0));
      const maxF = freqs.reduce((mx, a) => Math.max(mx, a.f), 0);
      const queue: string[] = [];
      for (let r = 0; r < maxF; r++) for (const a of freqs) if (r < a.f) queue.push(a.id);
      let qi = 0;
      const weekCount = new Map<number, number>();
      for (let di = 0; di < myDays.length; di++) {
        const date = myDays[di];
        if (di % sales.length === si) {
          standby.push({ employeeId: s.id, date }); // standby ประจำออฟฟิศ
          continue;
        }
        const wk = weekKey(date);
        const dayCap = Math.min(RULES.VISITS_PER_DAY, weekCap - (weekCount.get(wk) ?? 0)); // ≤15/สัปดาห์
        for (let v = 0; v < dayCap && qi < queue.length; v++) {
          const agencyId = queue[qi++];
          coveredAgency.add(agencyId);
          visitPlans.push({ agencyId, employeeId: s.id, planDate: date, note: 'AI auto-plan' });
          weekCount.set(wk, (weekCount.get(wk) ?? 0) + 1);
        }
      }
    }

    // closers: หมุนเวร 2 คน/วัน standby (ตามวันทำงานของแต่ละคน)
    for (let ci = 0; ci < closers.length; ci++) {
      const cDays = workdaysOf(closers[ci].id);
      for (let di = 0; di < cDays.length; di++) {
        const inOffice = (((ci - di) % closers.length) + closers.length) % closers.length < 2;
        if (inOffice) standby.push({ employeeId: closers[ci].id, date: cDays[di] });
      }
    }

    if (visitPlans.length) await this.prisma.visitPlan.createMany({ data: visitPlans });
    if (standby.length)
      await this.prisma.dailySchedule.createMany({
        data: standby.map((s) => ({ employeeId: s.employeeId, date: s.date, inOffice: true, status: 'planned' })),
        skipDuplicates: true,
      });

    return {
      year: y,
      month: m,
      workdays: allDates.length,
      sales: sales.length,
      closers: closers.length,
      scheduledVisits: visitPlans.length,
      agenciesAssigned: totalAgencies,
      agenciesScheduled: coveredAgency.size,
      shortfall: Math.max(0, totalAgencies - coveredAgency.size),
      note:
        totalAgencies > coveredAgency.size
          ? `⚠️ Visits scheduled for ${coveredAgency.size}/${totalAgencies} agencies — add sales staff or reduce agencies per person`
          : 'Every agency has a plan',
    };
  }

  // ===== Dashboard รายเดือน (ต่อเซลส์) =====
  async monthlyDashboard(year?: number, month?: number) {
    const { y, m, gte, lt } = this.ym(year, month);
    const sales = await this.prisma.employee.findMany({
      where: { position: 'sales', isActive: true },
      select: { id: true, name: true, code: true, inTraining: true, team: { select: { name: true } } },
      orderBy: { code: 'asc' },
    });
    const [planned, done, assign] = await Promise.all([
      this.prisma.visitPlan.groupBy({ by: ['employeeId'], where: { planDate: { gte, lt }, AND: [keyedAsWhere(['visit'])] }, _count: { _all: true } }),
      this.prisma.visitPlan.groupBy({ by: ['employeeId'], where: { planDate: { gte, lt }, ...physicalVisitWhere() }, _count: { _all: true } }),
      this.prisma.agencyAssignment.groupBy({ by: ['employeeId'], where: { isActive: true }, _count: { _all: true } }),
    ]);
    const pMap = new Map(planned.map((x) => [x.employeeId, x._count._all]));
    const dMap = new Map(done.map((x) => [x.employeeId, x._count._all]));
    const aMap = new Map(assign.map((x) => [x.employeeId, x._count._all]));
    const rows = sales.map((s) => {
      const target = pMap.get(s.id) || 0;
      const visited = dMap.get(s.id) || 0;
      const remaining = Math.max(0, target - visited);
      const pct = target ? Math.round((visited / target) * 100) : 0;
      const status = pct >= 90 ? 'green' : pct >= 50 ? 'yellow' : 'red';
      return {
        employeeId: s.id, name: s.name, code: s.code, team: s.team?.name ?? null, inTraining: s.inTraining,
        agencies: aMap.get(s.id) || 0, target, visited, remaining, pct, status,
      };
    });
    return { year: y, month: m, rows };
  }

  // ===== Manager real-time: เซลส์อยู่ไหนตอนนี้ =====
  async liveStatus() {
    const now = new Date();
    const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const sales = await this.prisma.employee.findMany({
      where: { position: { in: [...SELLING_POSITIONS] as never }, isActive: true },
      select: { id: true, name: true, position: true },
      orderBy: { code: 'asc' },
    });
    const todayPlans = await this.prisma.visitPlan.findMany({
      where: { planDate: startOfDay },
      include: {
        agency: { select: { name: true } },
        checkin: { select: { checkinAt: true, checkOutAt: true } },
      },
    });
    const byEmp = new Map<string, typeof todayPlans>();
    for (const p of todayPlans) {
      const arr = byEmp.get(p.employeeId) ?? [];
      arr.push(p);
      byEmp.set(p.employeeId, arr);
    }
    const rows = sales.map((s) => {
      const plans = byEmp.get(s.id) ?? [];
      const total = plans.length;
      const done = plans.filter((p) => p.status === 'done').length;
      const active = plans.find((p) => p.checkin && !p.checkin.checkOutAt);
      let state: string, detail: string;
      if (active) { state = 'green'; detail = `🟢 At ${active.agency.name}`; }
      else if (total === 0) { state = 'gray'; detail = 'No appointments today'; }
      else if (done >= total) { state = 'blue'; detail = `All done ${done}/${total}`; }
      else { state = 'yellow'; detail = `Visited ${done}/${total}`; }
      return { employeeId: s.id, name: s.name, position: s.position, state, detail, total, done };
    });
    return { at: now.toISOString(), rows };
  }

  // ===== Automation Engine (กฎ 3+10) — เปิดด้วย SCHEDULER_ENABLED=true =====
  private enabled() {
    return this.config.get('SCHEDULER_ENABLED') === 'true';
  }

  @Cron('0 1 * * *', { timeZone: 'Asia/Bangkok' }) // วางแผนราย 2 สัปดาห์ (วันที่ 1 และ 16)
  @CatchCron()
  async biweeklyAuto() {
    if (!this.enabled()) return;
    const now = new Date();
    if (now.getDate() === 1 || now.getDate() === 16) {
      const r = await this.generateFortnight();
      const cov = await this.coverageStatus();
      this.logger.log(
        `[day ${now.getDate()}] 2-week plan: ${JSON.stringify(r)} · coverage passed ${cov.pass}/${cov.totalAgencies}`,
      );
    }
  }

  @Cron('0 17 * * *', { timeZone: 'Asia/Bangkok' }) // 17:00 ตรวจ GPS/รูป + ปิดงานวัน
  @CatchCron()
  async eveningCheck() {
    if (!this.enabled()) return;
    const office = await this.officeStatus();
    if (!office.ok) this.logger.warn(`[17:00] ${office.warning}`);
    // ปิดงานวันนี้
    const n = new Date();
    const date = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
    await this.prisma.dailySchedule.updateMany({ where: { date }, data: { status: 'done' } });
  }
}
