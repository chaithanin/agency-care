import {
  Controller, Get, Post, Patch, Delete, Body, Param, Query,
  UseGuards, NotFoundException, ForbiddenException, BadRequestException,
} from '@nestjs/common';
import { JwtAuthGuard, CurrentUser, Roles, ExportOnly } from '../auth/guards';
import { isSupportManagerPosition } from '../common/positions';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AuditService } from '../audit/audit.service';
import { AgencyMatrixService } from '../agency-matrix/agency-matrix.service';
import { ACTIVITY_META, matrixColor, planMatrixLetter } from '../agency-matrix/matrix-letters.rules';
import { planCardsFor } from './plan-card';
import { bangkokToday, businessDayStart, dayStringOr } from '../common/day-range';
import {
  activityCategoryKeys, activityCategoryOf, appointmentCategory, appointmentCategoryWhere, planCategory, planCategoryWhere,
} from './activity-category';
import { REPORT_ONLY_KEYS, isReportOnlyType } from '../common/report-types';
import { planWrittenContains, searchWords } from '../common/written-report';
import {
  appointmentStatusWhere, overdueBefore, overviewStatusOf, planIsOverdue, planStatusWhere,
} from './overview-filters';
import { seenBy } from '../task/task-private.rules';

/** `saleIds` (and `closerIds`) as the page sends it - a comma list of user ids - cleaned, at most 20. */
export function overviewSellerIds(raw: string | undefined | null): string[] {
  return [...new Set(String(raw ?? '').split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 20);
}
import { WorkVisibilityService } from '../common/work-visibility';
import type { RequestUser } from '../common/current-user.decorator';
import {
  AppointmentKeys, AppointmentSight, HIDDEN_CUSTOMER_LABEL, appointmentInSight, appointmentReadOr, appointmentSightFor,
  appointmentsFor, maskAppointment, officeVisitSightWhere, visitPlanSightWhere,
} from './appointment-access';
import { taskScopeFor, taskScopeWhere } from '../task/task-sight';
import { MeetingLogService } from './meeting-log.service';
import { nextPlanColor, nextPlanOnCalendar, nextPlanStatusLabel, NEXT_PLAN_DEFAULT_STATUS } from '../office-visit/next-plan.rules';

// สี event ของ task ตาม priority (ตรงกับ PRIORITY_OPTIONS ฝั่ง web)
function taskPriorityColor(priority?: string): string {
  const map: Record<string, string> = {
    urgent: '#DC2626', high: '#EA580C', medium: '#0284C7', follow_up: '#7C3AED', low: '#64748B',
  };
  return map[priority ?? 'medium'] ?? '#0284C7';
}

function apptColor(apptType: string, meetingType?: string): string {
  // สีตรงกับ Matrix (V เขียว · C ม่วง · B ชมพู) - read from the Matrix's own table, so the two cannot
  // drift: V was a second green (#16A34A) here while the Matrix drew #70AD47 (owner, 2026-12-15).
  if (apptType === 'site_visit') return ACTIVITY_META.visit.color;
  if (apptType === 'call') return ACTIVITY_META.call.color;
  if (apptType === 'bring_customer') return ACTIVITY_META.bring_customer.color;
  // gallery appointments store their meeting mode in apptType
  if (apptType === 'marina_office') return '#0F766E';
  if (apptType === 'online_meeting') return '#0369A1';
  if (apptType === 'project_visit') return '#B45309';
  const map: Record<string, string> = {
    training: '#D97706', contract: '#DC2626',
    marketing: '#7C3AED', campaign: '#9333EA',
    follow_up: '#EA580C', complaint: '#BE123C',
  };
  return map[meetingType ?? ''] ?? '#2563EB';
}

/** The most plan cards one request reads: a busy calendar day, many times over. */
export const PLAN_CARDS_MAX = 200;

// #all-appointments — valid VisitPlan.status (VisitStatus enum) members. A status filter that is NOT
// one of these (e.g. the Appointment-only checked_in/completed/no_show) can never match a VisitPlan,
// so applying it to the plan query would throw (Prisma invalid-enum) and silently drop ALL plan rows.
const VISIT_STATUS_VALUES = new Set([
  'pending', 'waiting_confirmation', 'confirmed', 'rescheduled', 'on_route', 'done', 'postponed', 'cancelled',
]);

@UseGuards(JwtAuthGuard)
@Controller('appointments')
export class AppointmentController {
  constructor(
    private readonly db: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly audit: AuditService,
    private readonly matrix: AgencyMatrixService,
    /** The one place that decides whose work a person may see — see common/work-visibility.ts. */
    private readonly visibility: WorkVisibilityService,
    /** The Meeting Log tab — every source, scoped and Bangkok-dated; see meeting-log.service.ts. */
    private readonly meetingLog: MeetingLogService,
  ) {}

  /**
   * The actions on this controller belong to appointments from the old U/V/C/B form. A gallery
   * appointment (meetingMode set) has its own endpoints under /gallery-appointments, which record
   * every change and never touch the Agency Matrix — so it is refused here rather than half-handled.
   */
  private async legacyOnly(id: string) {
    const appt = await this.db.appointment.findFirst({ where: { id, deletedAt: null } });
    if (!appt) throw new NotFoundException('Appointment not found');
    if (appt.meetingMode) {
      throw new BadRequestException('This is a gallery appointment. Open it from the Appointments page to change it.');
    }
    return appt;
  }

  /**
   * The caller's appointment sight (appointment-access.ts, owner 2026-12-10).
   *
   * The controller sits behind `JwtAuthGuard`, so a request always carries a user. Only an in-process
   * caller — the specs that drive these handlers directly — arrives without one, and gets no limit,
   * which is what those specs were written against.
   */
  private sightOf(user?: RequestUser | null): Promise<AppointmentSight> {
    return user ? appointmentSightFor(this.db, user) : Promise.resolve({ all: true });
  }

  /**
   * Rows of the All Appointments list and its export, as this person may see them. The list keeps
   * its own scope (own old-form rows, every gallery slot); a gallery appointment of somebody else's
   * customer comes back as a slot with the customer blanked. The sight is read only when such a row
   * is on the page — most pages hold none.
   */
  private async maskForeignSlots<T extends AppointmentKeys & { meetingMode?: string | null }>(user: RequestUser, rows: T[]): Promise<T[]> {
    const own = (r: T) => [r.saleId, r.closerId, r.createdById].includes(user.id) || (r.coSaleIds ?? []).includes(user.id);
    if (!rows.some((r) => r.meetingMode && !own(r))) return rows;
    return appointmentsFor(await this.sightOf(user), rows);
  }

  /**
   * A search on the customer's name or the agency, for a non-manager, matches only rows whose
   * customer they may see: their own, and old-form rows (which the ownership clause already holds
   * to their own). Otherwise typing a name would find another seller's gallery appointment and
   * confirm that customer has one, even with the name blanked on the row (2026-12-10).
   */
  private searchClause(search: string, userId: string, isAdmin: boolean): Record<string, unknown> {
    const has = { contains: search, mode: 'insensitive' };
    const identity = [{ agency: { name: has } }, { contactPerson: has }, { customerName: has }];
    const openTo = [{ meetingMode: null }, { saleId: userId }, { closerId: userId }, { createdById: userId }, { coSaleIds: { has: userId } }];
    return { OR: [{ apptNo: has }, ...(isAdmin ? identity : [{ AND: [{ OR: openTo }, { OR: identity }] }])] };
  }

  private async genApptNo(): Promise<string> {
    const d = new Date();
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const prefix = `APT-${ymd}-`;
    const count = await this.db.appointment.count({ where: { apptNo: { startsWith: prefix } } });
    return `${prefix}${String(count + 1).padStart(3, '0')}`;
  }

  /**
   * Overview counts (owner, 2026-10-26: "extend it to the same range as the calendar").
   *
   * It counted TODAY only, while the Calendar tab beside it showed a month - so the two halves of
   * one page described different periods and the cards were labelled for a day. It now counts
   * whatever range it is given and REPORTS that range back, so the page can label the cards with
   * the period they actually cover instead of saying "today" over a month's figures.
   *
   * With no range it still means today, which is what every existing caller gets.
   */
  @Get('dashboard')
  async dashboard(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('saleIds') saleIds?: string,
    @Query('closerIds') closerIds?: string,
    @Query('categories') categories?: string,
    @Query('status') status?: string,
    @CurrentUser() user?: RequestUser,
  ) {
    // Whose appointments and plans (owner, 2026-12-10): this listed every appointment, visit plan
    // and customer in the company to any signed-in account. Now management sees all; everyone else
    // what is in their sight (appointment-access.ts), plus every gallery slot with somebody else's
    // customer blanked — the counts include those slots, which carry no names.
    const sight = await this.sightOf(user);
    // apptDate / planDate เป็น @db.Date (เก็บเที่ยงคืน UTC) — Postgres จะ cast ขอบเวลาเป็น DATE ก่อนเทียบ
    // ขอบแบบ +07:00 จึงกลายเป็น 2026-07-15 ถึง 2026-07-16 = คร่อม 2 วัน ทำให้งานเมื่อวานปนเข้ามา
    // ต้องใช้ขอบ UTC ของวันเดียวกัน และคิด "วันนี้" ตามเวลาไทย ไม่ใช่ UTC (ก่อน 07:00 ไทย วันที่ UTC ยังเป็นเมื่อวาน)
    const bkkToday = bangkokToday();
    // Named for what they are, not for "today": this file already carries the lesson that a
    // variable called `today` holding a month is how nobody notices the page changed meaning.
    const fromDay = dayStringOr(from, bkkToday);
    const toDay = dayStringOr(to, bkkToday);
    const rangeStart = new Date(`${fromDay}T00:00:00.000Z`);
    const rangeEnd = new Date(`${toDay}T23:59:59.999Z`);
    // Sellers (owner, 2026-11-18: "search by day and by sales"). The Calendar tab's rule: an
    // appointment belongs to its `saleId`, a visit plan to its employee's user. Applied to every
    // count AND to the list, so a figure and the rows it opens describe the same people.
    const sellers = overviewSellerIds(saleIds);
    // Closers, Category and Status (owner, 2026-11-18: "search by category, pending, completed,
    // overdue ... by seller or a few sellers, or closer"). Each is applied to EVERY count below and
    // to the list, the same way the sellers are - so a clicked figure still lists exactly its count.
    //   closers   Appointment.closerId is a USER id, like saleId. A visit plan has no closer, so
    //             with closers chosen no visit plan can match and the plans query is skipped.
    //   category  one list for the whole page - appointment/activity-category.ts
    //   status    the figures' own sorting rule; OVERDUE is defined in appointment/overview-filters.ts
    const closers = overviewSellerIds(closerIds);
    const cats = activityCategoryKeys(categories);
    const statusFilter = overviewStatusOf(status);
    const overdueFrom = overdueBefore(bkkToday);
    const apptCategory = appointmentCategoryWhere(cats);
    const apptAnd = [apptCategory, appointmentStatusWhere(statusFilter, overdueFrom)].filter((w): w is Record<string, unknown> => !!w);
    const readOr = appointmentReadOr(sight);
    if (readOr) apptAnd.push({ OR: readOr });
    const appt = {
      apptDate: { gte: rangeStart, lte: rangeEnd },
      deletedAt: null,
      ...(sellers.length ? { saleId: { in: sellers } } : {}),
      ...(closers.length ? { closerId: { in: closers } } : {}),
      ...(apptAnd.length ? { AND: apptAnd } : {}),
    };
    const apptOverdue = { ...appt, AND: [...apptAnd, appointmentStatusWhere('overdue', overdueFrom)!] };
    // A category no appointment can have (Customer Visit, Task ...) counts nothing - not everything.
    const apptsCan = apptCategory !== false;
    const countAppts = (where: Record<string, unknown>) => (apptsCan ? this.db.appointment.count({ where }) : Promise.resolve(0));
    const planCategoryClause = planCategoryWhere(cats);
    const planStatusClause = planStatusWhere(statusFilter, overdueFrom);
    const plansCan = !closers.length && planCategoryClause !== false && planStatusClause !== false;
    const planAnd = [planCategoryClause, planStatusClause, visitPlanSightWhere(sight)].filter((w): w is Record<string, unknown> => !!w);

    const [total, confirmed, pending, cancelled, completed, noShow, overdueAppts, apptInRange, plansInRange] = await Promise.all([
      countAppts(appt),
      countAppts({ ...appt, status: 'confirmed' }),
      countAppts({ ...appt, status: 'pending' }),
      countAppts({ ...appt, status: 'cancelled' }),
      countAppts({ ...appt, status: 'completed' }),
      countAppts({ ...appt, status: 'no_show' }),
      countAppts(apptOverdue),
      !apptsCan ? Promise.resolve([] as any[]) : this.db.appointment.findMany({
        where: appt,
        orderBy: { startTime: 'asc' },
        include: {
          agency: { select: { id: true, name: true, code: true, phone: true } },
          sale: { select: { id: true, name: true } },
          closer: { select: { id: true, name: true } },
          createdBy: { select: { id: true, name: true } },
          // The meeting report, shown in full on the Overview list (owner, 2026-12-10).
          report: { select: { purpose: true, attendees: true, result: true, nextAction: true, remarks: true, nextApptDate: true, createdAt: true } },
        },
      }),
      // Site-visit plans for today ("+ Add Plan") — reflected on this dashboard too.
      //
      // #acal1 (12 Sep 2026) replaced this query with `Promise.resolve([])`, which left the page
      // reading one table. Restored on the owner's instruction, 2026-10-26: the team records its
      // work as visit plans and office visits, so an appointments-only calendar is an empty one.
      !plansCan ? Promise.resolve([] as any[]) : this.db.visitPlan.findMany({
        where: {
          planDate: { gte: rangeStart, lte: rangeEnd },
          ...(sellers.length ? { employee: { userId: { in: sellers } } } : {}),
          ...(planAnd.length ? { AND: planAnd } : {}),
        },
        include: {
          agency: { select: { id: true, name: true, code: true, phone: true } },
          employee: { select: { id: true, name: true, user: { select: { id: true, name: true } } } },
          // What was written about the activity (owner, 2026-12-10: "add full data of this
          // activities texts and information" on the Overview list) - the report's own text.
          report: { select: { summary: true, conversation: true, problems: true, actionPlan: true, interestLevel: true, nextVisitDate: true, recipientName: true, createdAt: true } },
          // When it was done (owner, 2026-12-10: "add time of activities"): a plan with no planned
          // time still has the moment the seller checked in or made the call.
          checkin: { select: { checkinAt: true, checkOutAt: true } },
        },
      }).catch(() => [] as any[]),
    ]);

    // The plan's card (owner, 2026-12-15): who made it and when, the agency's logo and note, the topic
    // planned and the last one talked about - plan-card.ts, a few queries for the whole list.
    const cards = await planCardsFor(this.db as never, sight, plansInRange as any[]);
    const planItems = (plansInRange as any[]).map((p) => ({
      id: p.id,
      sourceType: 'site_visit' as const,
      apptNo: `PLAN-${String(p.id).slice(-6).toUpperCase()}`,
      status: p.status,
      apptType: 'site_visit',
      meetingType: p.actionType ?? 'visit',
      workflowTemplate: p.workflowTemplate ?? null,
      category: planCategory(p),
      // The Agency Matrix letter and its colour, so the Overview paints a plan as the Matrix does.
      matrixLetter: planMatrixLetter(p),
      color: matrixColor(planMatrixLetter(p)),
      planCard: cards.get(p.id) ?? null,
      apptDate: p.planDate,
      startTime: null,
      endTime: null,
      agency: p.agency,
      sale: p.employee?.user ? { id: p.employee.user.id, name: p.employee.user.name } : undefined,
      employeeId: p.employeeId ?? null,
      // The plan's own words, shown in full on the Overview list. `planTime` is a bare "HH:MM"
      // (Bangkok) - see the VisitPlan model - so it is sent as it is, never turned into an instant.
      planTime: p.planTime ?? null,
      planNote: p.note ?? null,
      planPurposes: Array.isArray(p.purpose) ? p.purpose : [],
      requestDetails: p.requestDetails ?? null,
      priority: p.priority ?? null,
      // What was RECORDED (the call or text happened) and what was PLANNED are kept apart: the
      // Overview shows the plan and the report as two sections.
      communicationType: p.communicationType ?? null,
      plannedCommunicationType: p.plannedCommunicationType ?? null,
      communicationPlatform: p.communicationPlatform === 'Others' ? (p.communicationPlatformOther || 'Other') : (p.communicationPlatform ?? null),
      communicationAt: p.communicationAt ?? null,
      checkInAt: p.checkin?.checkinAt ?? null,
      checkOutAt: p.checkin?.checkOutAt ?? null,
      outcome: p.outcome ?? null,
      outcomeNote: p.outcomeNote ?? null,
      cancelNote: p.checkinSkippedReason ?? null,
      nextActionType: p.nextActionType ?? null,
      nextActionAt: p.nextActionAt ?? null,
      planReport: p.report ?? null,
    }));

    // fold plan statuses into the same buckets (done→completed, cancelled→cancelled, else pending)
    const planDone = planItems.filter((p) => p.status === 'done').length;
    const planCancelled = planItems.filter((p) => p.status === 'cancelled').length;
    const planPending = planItems.length - planDone - planCancelled;
    const planOverdue = planItems.filter((p) => planIsOverdue({ status: p.status, planDate: p.apptDate }, bkkToday)).length;

    return {
      total: total + planItems.length,
      confirmed,
      pending: pending + planPending,
      cancelled: cancelled + planCancelled,
      completed: completed + planDone,
      noShow,
      // Overdue overlaps the others (an overdue item is also pending or confirmed), so it is not
      // part of any sum - it is its own figure. `today` is sent so the page sorts with the
      // server's Bangkok day, not the browser's clock.
      overdue: overdueAppts + planOverdue,
      today: bkkToday,
      // `todayItems` keeps its name so no caller breaks; `range` is what says what it covers.
      todayItems: [
        ...appointmentsFor(sight, apptInRange as any[]).map((a) => ({ ...a, sourceType: 'appointment' as const, category: appointmentCategory(a) })),
        ...planItems,
      ],
      range: { from: fromDay, to: toDay, isToday: fromDay === bkkToday && toDay === bkkToday },
      saleIds: sellers,
      closerIds: closers,
      categories: cats,
      status: statusFilter,
    };
  }

  @Get('calendar')
  async calendar(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('search') search?: string,
    @Query('saleId') saleId?: string,
    @Query('saleIds') saleIds?: string,
    @Query('meetingType') meetingType?: string,
    /** Comma list of activity categories (appointment/activity-category.ts); empty = every category. */
    @Query('categories') categories?: string,
    @CurrentUser('id') viewerId?: string,
    @CurrentUser() user?: RequestUser,
  ) {
    try {
      const seenTasks = await seenBy(this.db, viewerId);
      // Whose work (owner, 2026-12-10). Every source below was read for the whole company, for any
      // signed-in account. Each now takes the caller's sight (appointment-access.ts): management
      // everything; everyone else their own, a team lead's team, and the activities of their
      // customers and agencies — plus every gallery slot, with somebody else's customer blanked.
      // Tasks follow the task list's own rule (task/task-sight.ts).
      const sight = await this.sightOf(user);
      const apptSight = appointmentReadOr(sight);
      const planSight = visitPlanSightWhere(sight);
      const ovSight = officeVisitSightWhere(sight);
      const taskScope = user ? await taskScopeFor(this.db, user, { requireEmployee: false }) : null;
      const cats = activityCategoryKeys(categories);
      // The page sends `saleIds` as a comma list and this route only ever read `saleId`, so
      // picking sellers on the Calendar tab changed nothing at all - a filter that fails
      // silently. Both are accepted; an empty set means no seller filter.
      const saleIdSet = new Set(
        [...(saleIds ? saleIds.split(',') : []), saleId].map((x) => x?.trim()).filter(Boolean) as string[],
      );
      const sellerMismatch = (id: string | null | undefined) => saleIdSet.size > 0 && !(id && saleIdSet.has(id));
      const fromDate = from ? new Date(from) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
      const toDate = to ? new Date(to) : new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0);
      const toDateEnd = new Date(toDate);
      toDateEnd.setHours(23, 59, 59);

      // Restored on the owner's instruction, 2026-10-26.
      //
      // #acal1 (12 Sep 2026) fed visits, office visits and tasks in as `Promise.resolve([])` — the
      // merge logic below stayed, so the code reads as though four sources arrive and three of them
      // were always empty. The calendar therefore showed nothing unless an Appointment row existed,
      // while the work this company actually records lives in visit plans and office visits.
      //
      // A FIFTH source joined them on 2026-11-17, on the owner's report that "the next plan doesn't
      // show in any calendar activity". It did not: `office_visits.next_visit_date` was written by
      // the dialog and read by nothing — no calendar, no My Day, no plan list — and the column was
      // never once used as a date filter anywhere in the API. The visit appeared on the day it
      // HAPPENED (`visitAt`); the day it pointed at existed nowhere.
      //
      // These are a different set of rows from `officeVisits` above: a visit held in October can
      // carry a next plan in November, and a November visit can point past the end of the range.
      // The two queries therefore overlap only by accident, which is why the name maps below are
      // built from both.
      const [appts, visits, officeVisits, tasks, nextPlans] = await Promise.all([
        this.db.appointment.findMany({
          where: { apptDate: { gte: fromDate, lte: toDateEnd }, status: { not: 'cancelled' }, deletedAt: null, ...(apptSight ? { AND: [{ OR: apptSight }] } : {}) },
          include: {
            agency: { select: { id: true, name: true } },
            sale: { select: { id: true, name: true } },
            closer: { select: { id: true, name: true } },
          },
          orderBy: { startTime: 'asc' },
        }),
        this.db.visitPlan.findMany({
          where: { planDate: { gte: fromDate, lte: toDateEnd }, ...(planSight ? { AND: [planSight] } : {}) },
          include: {
            agency: { select: { id: true, name: true } },
            employee: { include: { user: { select: { id: true, name: true } } } },
          },
          // No `.catch` here, unlike the two below and unlike the original: visit plans are the
          // calendar's main source now, and swallowing their failure would reproduce the very
          // symptom this change fixes. It reaches the client as an error because the handler's
          // outer catch now rethrows — it used to `return []`, which made this distinction
          // meaningless, so both halves had to change together.
          orderBy: { planDate: 'asc' },
        }),
        this.db.officeVisit.findMany({
          // `visitAt` is a timestamp, so the calendar's days are its Bangkok instants (owner, 2026-11-19).
          where: {
            deletedAt: null, visitAt: { gte: businessDayStart(fromDate), lt: businessDayStart(new Date(toDate.getTime() + 86_400_000)) },
            ...(ovSight ? { AND: [ovSight] } : {}),
          },
          orderBy: { visitAt: 'asc' },
        }).catch(() => [] as any[]),
        // Tasks due in the range — they have to be clickable on the calendar
        this.db.task.findMany({
          where: { dueDate: { gte: fromDate, lte: toDateEnd }, status: { notIn: ['cancelled'] as never }, AND: [seenTasks, ...(taskScope ? [taskScopeWhere(taskScope)] : [])] },
          include: { agency: { select: { id: true, name: true } }, assignedTo: { select: { userId: true, name: true } } },
          orderBy: { dueDate: 'asc' },
        }).catch(() => [] as any[]),
        // Next plans falling in the range. `next_visit_date` is `@db.Date`, so it is stored at UTC
        // midnight and takes the same gte/lte midnight pair as `apptDate` and `planDate` above —
        // NOT the Bangkok instant pair the timestamp columns need (see common/day-range.ts).
        this.db.officeVisit.findMany({
          where: { deletedAt: null, nextVisitDate: { gte: fromDate, lte: toDateEnd }, ...(ovSight ? { AND: [ovSight] } : {}) },
          select: {
            id: true, customerName: true, agencyId: true, saleId: true, visitAt: true,
            nextVisitDate: true, nextPlanStatus: true, nextAction: true, purpose: true,
          },
          orderBy: { nextVisitDate: 'asc' },
        }).catch(() => [] as {
          id: string; customerName: string; agencyId: string | null; saleId: string | null; visitAt: Date;
          nextVisitDate: Date | null; nextPlanStatus: string | null; nextAction: string | null; purpose: string;
        }[]),
      ]);

      // resolve ชื่อ agency + sale ของ office visit (ไม่มี FK)
      // Both office-visit sets feed these maps: a next plan whose own visit is outside the range
      // would otherwise lose its agency and seller names, and so also escape the seller filter.
      const ovRows = [...officeVisits, ...nextPlans];
      const ovAgIds = [...new Set(ovRows.map((o) => o.agencyId).filter(Boolean) as string[])];
      const ovSaleIds = [...new Set(ovRows.map((o) => o.saleId).filter(Boolean) as string[])];
      const [ovAgs, ovSales] = await Promise.all([
        ovAgIds.length ? this.db.agency.findMany({ where: { id: { in: ovAgIds } }, select: { id: true, name: true } }) : [],
        ovSaleIds.length ? this.db.user.findMany({ where: { id: { in: ovSaleIds } }, select: { id: true, name: true } }) : [],
      ]);
      const ovAgMap = new Map(ovAgs.map((a) => [a.id, a.name]));
      const ovSaleMap = new Map(ovSales.map((u) => [u.id, u.name]));

      // Filter in code (more reliable than complex Prisma filters). A gallery slot outside the
      // caller's sight is blanked first, so a search cannot find it by the customer's name.
      const filteredAppts = appointmentsFor(sight, appts).filter(a => {
        if (sellerMismatch(a.saleId)) return false;
        if (meetingType && a.meetingType !== meetingType) return false;
        if (search) {
          // a Direct Customer appointment has no agency — match the customer as well
          const hay = `${a.agency?.name ?? ''} ${a.customerName ?? ''} ${a.contactPerson ?? ''}`.toLowerCase();
          if (!hay.includes(search.toLowerCase())) return false;
        }
        return true;
      });

      const filteredVisits = visits.filter(v => {
        // frontend ส่ง saleId เป็น User id — visit ผูกกับ employee.userId (ไม่ใช่ employeeId)
        if (sellerMismatch(v.employee?.userId)) return false;
        if (search && !v.agency.name.toLowerCase().includes(search.toLowerCase())) return false;
        return true;
      });

      const filteredOffice = officeVisits.filter((o) => {
        if (sellerMismatch(o.saleId)) return false;
        if (search) {
          const hay = `${o.customerName ?? ''} ${o.agencyId ? ovAgMap.get(o.agencyId) ?? '' : ''}`.toLowerCase();
          if (!hay.includes(search.toLowerCase())) return false;
        }
        return true;
      });

      // A cancelled plan is dropped, the same way a cancelled appointment and a cancelled visit
      // plan are dropped above; `done` is kept, because the calendar shows completed work too.
      // The status is tested through the shared rule rather than compared here, so the registry in
      // next-plan.rules.ts stays the only place that knows what the four words are.
      // A next plan that became an activity or a task (seller-follow-up/, 2026-12-08) is on the calendar
      // as that one already; showing the plan as well would be the same follow-up twice.
      const placed = nextPlans.length
        ? new Set((await this.db.sellerFollowUp.findMany({
          where: { originType: 'office_visit', originId: { in: nextPlans.map((o) => o.id) }, OR: [{ planId: { not: null } }, { taskId: { not: null } }] },
          select: { originId: true },
        })).map((f) => f.originId))
        : new Set<string>();
      const filteredNextPlans = nextPlans.filter((o) => {
        if (!nextPlanOnCalendar(o) || placed.has(o.id)) return false;
        if (sellerMismatch(o.saleId)) return false;
        if (search) {
          const hay = `${o.customerName ?? ''} ${o.agencyId ? ovAgMap.get(o.agencyId) ?? '' : ''} ${o.nextAction ?? ''}`.toLowerCase();
          if (!hay.includes(search.toLowerCase())) return false;
        }
        return true;
      });

      // สี event ตามประเภทการเข้าพบ (Office Visit)
      const ovColor: Record<string, string> = {
        walk_in: '#0EA5E9', appointment: '#2563EB', payment: '#059669',
        document: '#7C3AED', inspection: '#D97706', other: '#64748B',
      };

      const toBKKDate = (dt: Date) =>
        dt.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
      const toBKKTime = (dt: Date) =>
        dt.toLocaleTimeString('sv-SE', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });

      const events = [
        ...filteredAppts.map(a => ({
        id: a.id,
        sourceType: 'appointment',
        title: (a as { identityHidden?: boolean }).identityHidden
          ? HIDDEN_CUSTOMER_LABEL
          : a.agency?.name ?? a.customerName ?? a.contactPerson ?? 'Direct customer',
        identityHidden: (a as { identityHidden?: boolean }).identityHidden ?? false,
        date: toBKKDate(a.apptDate),
        startTime: toBKKTime(a.startTime),
        endTime: toBKKTime(a.endTime),
        status: a.status,
        apptType: a.apptType,
        meetingType: a.meetingType,
        meetingMode: a.meetingMode, // set = gallery appointment (opens its own dialog)
        agencyId: a.agencyId,
        agencyName: a.agency?.name ?? null,
        customerName: a.customerName,
        saleId: a.saleId,
        saleName: a.sale?.name,
        closerId: a.closerId,
        closerName: a.closer?.name,
        color: apptColor(a.apptType, a.meetingType),
        apptNo: a.apptNo,
        meetingRoom: a.meetingRoom,
        })),
        ...filteredVisits
          .filter(v => v.status !== 'cancelled')
          .map(v => ({
            id: v.id,
            sourceType: 'site_visit',
            title: v.agency.name,
            date: toBKKDate(v.planDate),
            startTime: undefined,
            endTime: undefined,
            status: v.status,
            apptType: 'site_visit',
            meetingType: v.actionType ?? undefined,
            agencyId: v.agencyId,
            agencyName: v.agency.name,
            saleId: v.employee?.userId,
            saleName: v.employee?.user?.name,
            // the seller's photo is looked up by either id; a seller with no login has only this one
            employeeId: v.employeeId,
            // Painted as the Agency Matrix paints the same plan (owner, 2026-12-15): P blue until it
            // is done, then V green, C purple, U yellow, B pink... Every plan used to be one green.
            matrixLetter: planMatrixLetter(v),
            color: matrixColor(planMatrixLetter(v)),
          })),
        ...filteredOffice.map((o) => ({
          id: o.id,
          sourceType: 'office_visit',
          title: o.customerName || (o.agencyId ? ovAgMap.get(o.agencyId) : '') || 'Walk-in',
          date: toBKKDate(o.visitAt),
          startTime: toBKKTime(o.visitAt),
          endTime: undefined as string | undefined,
          status: o.status,
          apptType: 'office_visit',
          meetingType: o.purpose,
          purpose: o.purpose,
          agencyId: o.agencyId ?? undefined,
          agencyName: o.agencyId ? ovAgMap.get(o.agencyId) : undefined,
          customerName: o.customerName,
          saleId: o.saleId ?? undefined,
          saleName: o.saleId ? ovSaleMap.get(o.saleId) : undefined,
          photoCount: Array.isArray(o.photos) ? o.photos.length : 0,
          color: ovColor[o.purpose] ?? '#0EA5E9',
        })),
        // Tasks — สีตาม priority; คลิกเปิด quick-edit ในปฏิทิน
        ...tasks
          .filter((tk) => {
            // The same seller rule as every other source: this read `saleId` only, so picking
            // sellers (the page sends `saleIds`) left every task on the calendar. Task.assignedTo
            // is an EMPLOYEE; its userId is what the page's seller ids are.
            if (sellerMismatch(tk.assignedTo?.userId)) return false;
            if (search) {
              const hay = `${tk.title ?? ''} ${tk.agency?.name ?? ''} ${tk.customerName ?? ''}`.toLowerCase();
              if (!hay.includes(search.toLowerCase())) return false;
            }
            return true;
          })
          .map((tk) => ({
            id: tk.id,
            sourceType: 'task',
            title: `📋 ${tk.title}`,
            date: toBKKDate(tk.dueDate as Date),
            startTime: undefined as string | undefined,
            endTime: undefined as string | undefined,
            status: tk.status,
            apptType: 'task',
            meetingType: tk.tag ?? undefined,
            agencyId: tk.agencyId ?? undefined,
            agencyName: tk.agency?.name,
            saleId: tk.assignedTo?.userId ?? undefined,
            saleName: tk.assignedTo?.name,
            color: taskPriorityColor((tk as { priority?: string }).priority),
          })),
        // Next plans — the follow-up the sale wrote on an office visit, shown on the day it is DUE.
        //
        // The id is prefixed. Without that an office visit inside the range would emit two events
        // carrying the SAME id — one on the day it happened, one on the day it points at — which
        // collides as a React key and makes "which one did I click" undecidable. `visitId` carries
        // the real id for opening the visit; nothing should route on the prefixed one.
        ...filteredNextPlans.map((o) => ({
          id: `np:${o.id}`,
          visitId: o.id,
          sourceType: 'next_plan',
          title: `🔁 ${o.customerName || (o.agencyId ? ovAgMap.get(o.agencyId) : '') || 'Next plan'}`,
          date: toBKKDate(o.nextVisitDate as Date),
          // No start time: nobody enters one. It is an all-day item, like a visit plan or a task.
          startTime: undefined as string | undefined,
          endTime: undefined as string | undefined,
          status: o.nextPlanStatus ?? NEXT_PLAN_DEFAULT_STATUS,
          statusLabel: nextPlanStatusLabel(o.nextPlanStatus ?? NEXT_PLAN_DEFAULT_STATUS),
          apptType: 'next_plan',
          meetingType: o.purpose,
          agencyId: o.agencyId ?? undefined,
          agencyName: o.agencyId ? ovAgMap.get(o.agencyId) : undefined,
          customerName: o.customerName,
          saleId: o.saleId ?? undefined,
          saleName: o.saleId ? ovSaleMap.get(o.saleId) : undefined,
          // What the plan actually says, so the calendar is readable without opening the visit.
          nextAction: o.nextAction ?? undefined,
          // Where the plan was written, so "a follow-up from which visit?" has an answer on screen.
          plannedOn: toBKKDate(o.visitAt),
          color: nextPlanColor(o.nextPlanStatus),
        })),
      ];
      // Every event says what category it is in, by the page's one rule - and the Category filter
      // (owner, 2026-11-18: "show all categories here") is honoured here, where it used to be ignored.
      const visitPlanById = new Map(filteredVisits.map((v) => [v.id, v]));
      const categorised = events.map((e) => ({
        ...e,
        category: activityCategoryOf(e.sourceType === 'site_visit'
          ? { sourceType: e.sourceType, workflowTemplate: visitPlanById.get(e.id)?.workflowTemplate, actionType: visitPlanById.get(e.id)?.actionType }
          : (e as { sourceType: string; meetingMode?: string | null; apptType?: string; meetingType?: string | null })),
      }));
      return cats.length ? categorised.filter((e) => (cats as string[]).includes(e.category)) : categorised;
    } catch (error) {
      // This used to `return []`, which turned ANY failure in here into an empty calendar — the
      // exact shape of the complaint that started this change ("no data on any tab"), with the
      // cause only in the server log where nobody looks. The page already has an error state
      // (`setEventsError` → LoadError), so the honest answer is to let it have one: an empty
      // calendar must mean an empty period and nothing else.
      console.error('Calendar endpoint error:', error);
      throw error;
    }
  }

  /**
   * The cards of the plans on one calendar day, or in one plan's dialog (owner, 2026-12-15: "the plan
   * card should show the agency history, notes, files, logo, last topic, planned topic, and who made
   * the plan and when") - the light part, appointment/plan-card.ts.
   *
   * Its own route rather than more fields on /calendar: a month can hold hundreds of plans and the
   * calendar only draws a chip for each, so a card is read when somebody opens one. The agency's
   * history and the plan's files are heavier still and come from their own routes, when asked for.
   *
   * Only plans in the caller's sight are answered (the calendar's own rule). An id outside it is not
   * refused, it is simply not in the answer - so the route cannot confirm that a plan exists.
   * Declared before `@Get(':id')`, which would otherwise take "plan-cards" for an appointment id.
   */
  @Get('plan-cards')
  async planCards(@Query('ids') ids?: string, @CurrentUser() user?: RequestUser) {
    const list = [...new Set(String(ids ?? '').split(',').map((s) => s.trim()).filter(Boolean))].slice(0, PLAN_CARDS_MAX);
    if (!list.length) return { cards: {} };
    const sight = await this.sightOf(user);
    const planSight = visitPlanSightWhere(sight);
    const plans = await this.db.visitPlan.findMany({
      where: { id: { in: list }, ...(planSight ? { AND: [planSight] } : {}) },
      select: {
        id: true, agencyId: true, planDate: true, createdById: true, createdAt: true,
        purpose: true, actionType: true, requestDetails: true, note: true,
      },
    });
    const cards = await planCardsFor(this.db as never, sight, plans);
    return { cards: Object.fromEntries(cards) };
  }

  @Get()
  async list(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('limit') limit = '50',
    @Query('offset') offset = '0',
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('agencyId') agencyId?: string,
    @Query('saleId') saleId?: string,
    /** Several sellers at once, comma separated (owner, 2026-10-02). `saleId` is unchanged. */
    @Query('saleIds') saleIds?: string,
    @Query('category') category?: string,
    @CurrentUser() user?: RequestUser,
  ) {
    const isAdmin = ['manager', 'super_admin', 'admin'].includes(role);
    const saleIdList = (saleIds ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20);
    const take = Math.min(parseInt(limit) || 50, 200);
    const skip = parseInt(offset) || 0;
    // #all-appointments — fetch a page-bounded slice from EACH source. The merged page [skip, skip+take)
    // is always contained in the union of the top (skip+take) of each source (both are ordered by the
    // same key), so this is exact (no missing/duplicate rows) and removes the old silent 500-row cap.
    const fetchTo = skip + take;

    // #all-appointments — Bangkok-safe inclusive date bounds (apptDate/planDate are @db.Date), following
    // the dashboard() convention: a whole BKK day = [YYYY-MM-DDT00:00:00.000Z, YYYY-MM-DDT23:59:59.999Z].
    const fromBound = from ? new Date(`${from}T00:00:00.000Z`) : undefined;
    const toBound = to ? new Date(`${to}T23:59:59.999Z`) : undefined;

    // #all-appointments — management "Category" = workflow family, keyed on VisitPlan.workflowTemplate
    // (routine_visit → Visit Agency, call_appointment → Call/Text). Never actionType / meetingType.
    // A guided Category shows workflow rows only → plain Appointment rows are suppressed for it.
    const guidedCategory = category === 'routine_visit' || category === 'call_appointment';
    // Any other `category` is a comma list of the page's ONE category list (owner, 2026-11-18;
    // appointment/activity-category.ts) - the same categories the calendar and the overview filter
    // by. The two workflow keys above keep their old meaning for any caller still sending them.
    const cats = guidedCategory ? [] : activityCategoryKeys(category);
    const apptCategory = appointmentCategoryWhere(cats);
    const planCategoryClause = planCategoryWhere(cats);

    // ── Appointment rows ─────────────────────────────────────────────────────────
    // #all-appointments-security — ownership, seller and search are SEPARATE AND clauses (each may hold
    // its own OR). Search/seller can NEVER replace the non-admin ownership scope (the old bug); a
    // non-admin's saleId filter can only ever intersect their own records.
    const apptWhere: any = { deletedAt: null };
    const apptAnd: any[] = [];
    // Gallery appointments are visible to all staff (anyone may receive the customer); old ones keep
    // the ownership scope.
    if (!isAdmin) apptAnd.push({ OR: [{ saleId: userId }, { closerId: userId }, { createdById: userId }, { meetingMode: { not: null } }] });
    if (saleId) apptAnd.push({ saleId });
    // Several sellers (owner, 2026-10-02): its own AND clause, so a non-admin's own ownership scope
    // above still applies and this can only narrow within it.
    if (saleIdList.length) apptAnd.push({ saleId: { in: saleIdList } });
    if (search) apptAnd.push(this.searchClause(search, userId, isAdmin));
    // Category: its own AND clause too, so it can only narrow within the ownership scope.
    if (apptCategory) apptAnd.push(apptCategory);
    if (status) apptWhere.status = status; // Appointment.status is a free String — its own vocabulary
    if (agencyId) apptWhere.agencyId = agencyId;
    if (fromBound || toBound) apptWhere.apptDate = { ...(fromBound ? { gte: fromBound } : {}), ...(toBound ? { lte: toBound } : {}) };
    if (apptAnd.length) apptWhere.AND = apptAnd;

    // ── VisitPlan rows (site-visit + call/text) ──────────────────────────────────
    // #all-appointments — shared secure filter builder (also used by the Phase 2 report export). A
    // guided Category restricts to that workflowTemplate; "All" imposes no template restriction here.
    const { where: planWhere, planStatusValid } = this.buildGuidedPlanWhere(userId, isAdmin, {
      saleId, saleIds: saleIdList, search, status, agencyId, fromBound, toBound,
      workflowTemplate: guidedCategory ? category : undefined,
    });
    if (planCategoryClause) planWhere.AND = [...(planWhere.AND ?? []), planCategoryClause];

    // Restored on the owner's instruction, 2026-10-26. #acal1 replaced both of these with the
    // constants `true` and `false`, which left `planWhere` and the visitPlan query below computed
    // and then never used — a dead branch that reads like working code.
    // A category that no row of a kind can be in (`false`) skips that kind, rather than listing all of it.
    const includeAppts = !guidedCategory && apptCategory !== false;   // a guided Category means workflow rows only
    const includePlans = planStatusValid && planCategoryClause !== false; // an Appointment-only status can match no plan

    const [apptTotal, planTotal, appts, plans] = await Promise.all([
      includeAppts ? this.db.appointment.count({ where: apptWhere }) : Promise.resolve(0),
      includePlans ? this.db.visitPlan.count({ where: planWhere }) : Promise.resolve(0),
      includeAppts ? this.db.appointment.findMany({
        where: apptWhere,
        orderBy: [{ apptDate: 'desc' }, { id: 'desc' }],
        take: fetchTo,
        include: {
          agency: { select: { id: true, name: true, code: true } },
          sale: { select: { id: true, name: true } },
          closer: { select: { id: true, name: true } },
          report: { select: { id: true, interestScore: true } },
        },
      }) : Promise.resolve([] as any[]),
      includePlans ? this.db.visitPlan.findMany({
        where: planWhere,
        orderBy: [{ planDate: 'desc' }, { id: 'desc' }],
        take: fetchTo,
        include: {
          agency: { select: { id: true, name: true, code: true } },
          employee: { select: { id: true, name: true, user: { select: { id: true, name: true } } } },
        },
      }).catch(() => [] as any[]) : Promise.resolve([] as any[]),
    ]);

    // Map site-visit plans into the appointment row shape (sourceType tells them apart)
    const planItems = (plans as any[]).map((p) => ({
      id: p.id,
      sourceType: 'site_visit' as const,
      apptNo: `PLAN-${String(p.id).slice(-6).toUpperCase()}`,
      status: p.status,
      apptType: 'site_visit',
      meetingType: p.actionType ?? 'visit',
      workflowTemplate: p.workflowTemplate ?? null, // #all-appointments — canonical Category discriminator
      category: planCategory(p),
      // the Agency Matrix letter and colour, as on the calendar and the Overview (owner, 2026-12-15)
      matrixLetter: planMatrixLetter(p),
      color: matrixColor(planMatrixLetter(p)),
      apptDate: p.planDate,
      startTime: null,
      endTime: null,
      agency: p.agency,
      sale: p.employee?.user ? { id: p.employee.user.id, name: p.employee.user.name } : (p.employee ? { id: p.employee.id, name: p.employee.name } : undefined),
      closer: undefined,
      notes: p.note ?? undefined,
      purpose: p.requestDetails ?? undefined,
      report: undefined,
    }));

    // somebody else's customer on a gallery slot is blanked (appointment-access.ts, 2026-12-10)
    const shown = isAdmin ? (appts as any[]) : await this.maskForeignSlots(user ?? ({ id: userId, role, activeRole: role } as RequestUser), appts as any[]);
    const apptItems = shown.map((a) => ({ ...a, sourceType: 'appointment' as const, workflowTemplate: null, category: appointmentCategory(a) }));

    // #all-appointments — deterministic newest-first union order (apptDate desc, then id desc) matching
    // each source's orderBy, so a page slice never drops or duplicates a boundary row.
    const merged = [...apptItems, ...planItems].sort((x: any, y: any) => {
      const d = new Date(y.apptDate).getTime() - new Date(x.apptDate).getTime();
      return d !== 0 ? d : String(y.id).localeCompare(String(x.id));
    });

    return { total: apptTotal + planTotal, items: merged.slice(skip, skip + take) };
  }

  // #all-appointments — the ONE secure VisitPlan filter builder shared by the All Appointments list
  // (Phase 1) and the management report export (Phase 2), so screen and PDF apply identical semantics:
  // ownership AND seller AND search (each an AND clause — search/seller can never replace ownership),
  // status only when it is a valid VisitStatus, agency, scheduled-date bounds, and an optional
  // workflowTemplate restriction (a single template, or { in: [...] } for guided-only exports).
  private buildGuidedPlanWhere(
    userId: string,
    isAdmin: boolean,
    o: {
      saleId?: string; saleIds?: string[]; employeeId?: string; employeeIds?: string[]; search?: string; searchReports?: boolean; status?: string; agencyId?: string;
      fromBound?: Date; toBound?: Date; workflowTemplate?: string | { in: string[] };
    },
  ): { where: any; planStatusValid: boolean } {
    const planStatusValid = !o.status || VISIT_STATUS_VALUES.has(o.status);
    const where: any = {};
    const and: any[] = [];
    if (!isAdmin) and.push({ employee: { userId } });          // ownership (never replaced)
    if (o.saleId) and.push({ employee: { userId: o.saleId } }); // seller (by User id) — intersects ownership
    // Several sellers (owner, 2026-10-02). Same AND list, so for a non-admin it intersects the
    // ownership clause above exactly as the single one does.
    if (o.saleIds?.length) and.push({ employee: { userId: { in: o.saleIds } } });
    if (o.employeeId) and.push({ employeeId: o.employeeId });   // seller (by Employee id) — used by the Activity Plan tab export
    // Several sellers at once (owner, 2026-10-02). Pushed onto the same AND list, so for a
    // non-admin it intersects the ownership clause above rather than replacing it: asking for a
    // list of ids can never widen who you may see. It exists so that an export matches the screen
    // when several sellers are picked, instead of quietly returning everyone.
    if (o.employeeIds?.length) and.push({ employeeId: { in: o.employeeIds } });
    if (o.search && !o.searchReports) and.push({ agency: { name: { contains: o.search, mode: 'insensitive' } } });
    // The Activity Plan export searches what its page searches - names and what the seller wrote, every
    // word - or the file would hold other rows than the list it was exported from (2026-12-08).
    if (o.searchReports) {
      for (const w of searchWords(o.search)) {
        const has = { contains: w, mode: 'insensitive' as const };
        and.push({ OR: [
          { agency: { name: has } }, { agency: { code: has } }, { agency: { phone: has } },
          { employee: { name: has } }, { employee: { code: has } }, { actionType: has }, ...planWrittenContains(w),
        ] });
      }
    }
    if (o.status && planStatusValid) where.status = o.status;
    if (o.agencyId) where.agencyId = o.agencyId;
    if (o.workflowTemplate) where.workflowTemplate = o.workflowTemplate;
    if (o.fromBound || o.toBound) where.planDate = { ...(o.fromBound ? { gte: o.fromBound } : {}), ...(o.toBound ? { lte: o.toBound } : {}) };
    if (and.length) where.AND = and;
    return { where, planStatusValid };
  }

  // #all-appointments-report (Phase 2) — management PDF dataset. Uses the SAME secure filter semantics
  // as the All Appointments list, restricted to the two GUIDED workflow families only (routine_visit /
  // call_appointment) — plain Appointment rows are never included. Bounded to a required date range of
  // at most 3 months (validated, never silently truncated). Returns structured report-template fields.
  @ExportOnly()
  @Get('report-export')
  async reportExport(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('saleId') saleId?: string,
    @Query('agencyId') agencyId?: string,
    @Query('category') category?: string,
    @Query('employeeId') employeeId?: string,
    /** Several sellers, comma separated (owner, 2026-10-02) — keeps the export matching the screen. */
    @Query('employeeIds') employeeIds?: string,
  ) {
    if (!from || !to) throw new BadRequestException('Select a From and To date (max 3 months) to export.');
    const fromBound = new Date(`${from}T00:00:00.000Z`);
    const toBound = new Date(`${to}T23:59:59.999Z`);
    if (isNaN(fromBound.getTime()) || isNaN(toBound.getTime())) throw new BadRequestException('Invalid date range.');
    if (toBound < fromBound) throw new BadRequestException('The To date is before the From date.');
    const maxTo = new Date(fromBound);
    maxTo.setUTCMonth(maxTo.getUTCMonth() + 3);
    if (toBound > maxTo) throw new BadRequestException('The export date range cannot exceed 3 months.');

    const isAdmin = ['manager', 'super_admin', 'admin'].includes(role);
    // The report-only types (2026-12-08) are corrections of those same rows - a Call filed as Old
    // Customer must not drop out of the report it was corrected for - so "All" includes them.
    // Guided-only: a specific guided Category → that template; "All" → both guided templates. Plain
    // Appointment rows are excluded by construction (this endpoint never queries the Appointment table).
    const workflowTemplate: string | { in: string[] } =
      category === 'routine_visit' || category === 'call_appointment' || isReportOnlyType(category)
        ? category
        : { in: ['routine_visit', 'call_appointment', ...REPORT_ONLY_KEYS] };
    const { where, planStatusValid } = this.buildGuidedPlanWhere(userId, isAdmin, {
      saleId, employeeId,
      employeeIds: (employeeIds ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20),
      search, searchReports: true, status, agencyId, fromBound, toBound, workflowTemplate,
    });
    // An Appointment-only status (e.g. completed/no_show) can never match a guided VisitPlan → no rows.
    if (!planStatusValid) return { from, to, rows: [] as any[] };

    const plans = await this.db.visitPlan.findMany({
      where,
      orderBy: [{ planDate: 'desc' }, { id: 'desc' }],
      include: {
        agency: { select: { id: true, name: true, code: true } },
        employee: { select: { id: true, name: true, user: { select: { id: true, name: true } } } },
        report: { select: { summary: true, conversation: true, problems: true } },
        // #activity-report-time — the real clock for a Visit Agency row.
        checkin: { select: { checkinAt: true, checkOutAt: true } },
      },
    });

    const rows = (plans as any[]).map((p) => ({
      id: p.id,                                           // not printed: Activity Plan exports the rows it shows
      date: p.planDate,                                   // Date — scheduled/activity date (planDate)
      // #activity-report-time (owner: "+ ADD Time") — the scheduled time, and the real one.
      // They are two columns, not one, because a plan at 10:00 that ran at 14:20 is the fact the
      // report exists to show; collapsing them into a single "Time" would hide it.
      planTime: p.planTime ?? null,                       // Time — scheduled, "HH:MM"
      // Actual — a check-in/check-out window for a visit, a single stamp for a call or text. Null
      // for anything recorded before this shipped; the client prints "—" rather than guessing.
      actualFrom: p.checkin?.checkinAt ?? p.communicationAt ?? null,
      actualTo: p.checkin?.checkOutAt ?? null,
      salesperson: p.employee?.user?.name ?? p.employee?.name ?? null, // Salesperson
      agency: p.agency ? { name: p.agency.name, code: p.agency.code } : null, // Agency
      workflowTemplate: p.workflowTemplate ?? null,       // Category discriminator (labelled on the client)
      // Call OR Text (2026-12-08): the Category column names the one it was
      communicationType: p.communicationType ?? null,
      plannedCommunicationType: p.plannedCommunicationType ?? null,
      // #activity-report-time (owner: "* ONLINE customer") — already captured on every plan as
      // "Online Customer" / "Agency with Online Customer" / …, and until now shown nowhere on the
      // report. No new field: the report simply stopped dropping it.
      customerType: p.customerType ?? null,               // Customer Type — VisitPlan.customerType
      planNote: p.note ?? null,                           // Plan Note — VisitPlan.note (Planning Notes)
      discussion: p.report?.summary ?? null,              // Discussion — VisitReport.summary
      resultNextAction: p.report?.conversation ?? null,   // Result / Next Action — VisitReport.conversation (free text)
      issue: p.report?.problems ?? null,                  // Issue — VisitReport.problems
      nextAction: p.nextActionType ?? null,               // Next Action — structured VisitPlan.nextActionType
      due: p.nextActionAt ?? null,                        // Due — VisitPlan.nextActionAt
      status: p.status,                                   // Status — VisitPlan.status (latest lifecycle status)
    }));
    return { from, to, rows };
  }

  // #acal1 — Appointments PDF/CSV dataset for the All Appointments page. Actual Appointment rows only
  // (never VisitPlan / guided workflows — those export from Activity Plan). Same secure filter semantics
  // as the list, bounded to a required date range of at most 3 months.
  @ExportOnly()
  @Get('appointment-export')
  async appointmentExport(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('saleId') saleId?: string,
    @Query('agencyId') agencyId?: string,
    @CurrentUser() user?: RequestUser,
  ) {
    if (!from || !to) throw new BadRequestException('Select a From and To date (max 3 months) to export.');
    const fromBound = new Date(`${from}T00:00:00.000Z`);
    const toBound = new Date(`${to}T23:59:59.999Z`);
    if (isNaN(fromBound.getTime()) || isNaN(toBound.getTime())) throw new BadRequestException('Invalid date range.');
    if (toBound < fromBound) throw new BadRequestException('The To date is before the From date.');
    const maxTo = new Date(fromBound);
    maxTo.setUTCMonth(maxTo.getUTCMonth() + 3);
    if (toBound > maxTo) throw new BadRequestException('The export date range cannot exceed 3 months.');

    const isAdmin = ['manager', 'super_admin', 'admin'].includes(role);
    const where: any = { deletedAt: null };
    const and: any[] = [];
    if (!isAdmin) and.push({ OR: [{ saleId: userId }, { closerId: userId }, { createdById: userId }, { meetingMode: { not: null } }] });
    if (saleId) and.push({ saleId });
    if (search) and.push(this.searchClause(search, userId, isAdmin));
    if (status) where.status = status;
    if (agencyId) where.agencyId = agencyId;
    where.apptDate = { gte: fromBound, lte: toBound };
    if (and.length) where.AND = and;

    const found = await this.db.appointment.findMany({
      where,
      orderBy: [{ apptDate: 'desc' }, { id: 'desc' }],
      include: {
        agency: { select: { name: true, code: true } },
        sale: { select: { name: true } },
        closer: { select: { name: true } },
      },
    });
    // the same blanking as the list it is exported from (2026-12-10)
    const appts = isAdmin ? found : await this.maskForeignSlots(user ?? ({ id: userId, role, activeRole: role } as RequestUser), found);
    const rows = (appts as any[]).map((a) => ({
      date: a.apptDate,
      startTime: a.startTime,
      endTime: a.endTime,
      salesperson: a.sale?.name ?? null,
      closer: a.closer?.name ?? null,
      agency: a.agency ? { name: a.agency.name, code: a.agency.code } : null,
      apptType: a.apptType ?? null,
      meetingType: a.meetingType ?? null,
      meetingMode: a.meetingMode ?? null,
      source: a.source ?? null,
      contactPerson: a.contactPerson ?? null,
      contactPhone: a.contactPhone ?? null,
      location: a.meetingRoom || a.projectName || null,
      customer: a.customerName ?? null,
      purpose: a.purpose ?? null,
      status: a.status,
    }));
    return { from, to, rows };
  }

  // The old U/V/C/B form — hidden from the web since Gallery Appointments, kept for old clients.
  // It always needs an agency (it writes to the Agency Matrix); gallery bookings use /gallery-appointments.
  @Post()
  async create(@CurrentUser('id') userId: string, @Body() dto: any) {
    if (typeof dto?.agencyId !== 'string' || !dto.agencyId.trim()) {
      throw new BadRequestException('Choose the agency for this appointment');
    }
    const apptNo = await this.genApptNo();
    const created = await this.db.appointment.create({
      data: {
        apptNo,
        agencyId: dto.agencyId,
        contactPerson: dto.contactPerson || null,
        contactPhone: dto.contactPhone || null,
        saleId: dto.saleId || userId,
        closerId: dto.closerId || null,
        createdById: userId,
        apptType: dto.apptType || 'showroom',
        meetingType: dto.meetingType || 'project_presentation',
        meetingRoom: dto.meetingRoom || null,
        locationId: dto.locationId || null,
        projectId: dto.projectId || null,
        projectName: dto.projectName || null,
        customerName: dto.customerName || null,
        apptDate: new Date(dto.apptDate),
        startTime: new Date(dto.startTime),
        endTime: new Date(dto.endTime),
        purpose: dto.purpose || null,
        status: 'pending',
        participantIds: dto.participantIds || [],
        notes: dto.notes || null,
      },
      include: {
        agency: { select: { id: true, name: true, code: true } },
        sale: { select: { id: true, name: true } },
        closer: { select: { id: true, name: true } },
      },
    });
    // Rule 1 — สร้างนัด → Matrix ติ๊ก P (C/V/U ว่าง)
    await this.matrix.syncFromAppointment(userId, created, 'create').catch(() => {});
    this.realtime.emitChange('appointments', { agencyId: created.agencyId });
    void this.audit.log(userId, 'create', 'appointment', created.id, {
      apptNo: created.apptNo,
      agencyId: created.agencyId,
      apptDate: created.apptDate?.toISOString(),
      status: created.status,
    });
    return created;
  }

  // Meeting Log (2026-11-18) — every recorded meeting or contact: appointment meeting reports, done
  // visit plans (site visits, calls / texts) and office visits. The sources, the scope ladder and
  // the Bangkok day all live in meeting-log.service.ts; this method only delegates.
  @Get('meeting-logs')
  async meetingLogs(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('search') search?: string,
    @Query('type') type?: string,
  ) {
    return this.meetingLog.list(user, { from, to, search, type });
  }

  /**
   * One appointment, scoped by who is asking (2026-11-11).
   *
   * This took no caller at all until today — no `@CurrentUser`, no `@Roles`, only the
   * controller-level `JwtAuthGuard` — and returned the report, the attachments and the agency's
   * phone number to any signed-in account that could name an id. Nothing linked to it until #323
   * gave it a caller, which is why it went unnoticed.
   *
   * The rule is `appointmentReadOr`, the SAME ladder My Day and the Dashboard list by. See that
   * file for why the `@Patch(':id')` rule below would have been the wrong one to copy: it is about
   * writing, it is narrower than the lists that link here, and using it would have turned a row a
   * closer can see into a dead link.
   *
   * Applied as a WHERE rather than a throw after the fetch, so an appointment the caller may not
   * see is indistinguishable from one that does not exist. A 403 here would confirm the id is
   * real, which is the one fact an id-guesser is after.
   */
  @Get(':id')
  async findOne(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    const sight = await this.sightOf(user);
    const visible = appointmentReadOr(sight);
    const appt = await this.db.appointment.findFirst({
      where: { id, deletedAt: null, ...(visible ? { OR: visible } : {}) },
      include: {
        agency: { select: { id: true, name: true, code: true, phone: true } },
        sale: { select: { id: true, name: true } },
        closer: { select: { id: true, name: true } },
        createdBy: { select: { id: true, name: true } },
        report: true,
        attachments: true,
      },
    });
    if (!appt) throw new NotFoundException('Appointment not found');
    // a gallery slot of somebody else's customer opens, blanked (2026-12-10)
    return appointmentInSight(sight, appt) ? appt : maskAppointment(appt);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: any,
  ) {
    const appt = await this.legacyOnly(id);
    const isAdmin = ['manager', 'super_admin', 'admin'].includes(role);
    if (!isAdmin && appt.createdById !== userId && appt.saleId !== userId) throw new ForbiddenException();

    // ตัดฟิลด์ UI-only / read-only ที่ไม่ใช่คอลัมน์ Appointment ออก (กัน Prisma โยน Unknown argument)
    // — plus every gallery column: this endpoint must never turn an old appointment into a gallery one.
    const {
      apptNo: _no, createdById: _cb, id: _id, agencyName: _an, saleName: _sn, closerName: _cn,
      agency: _ag, sale: _sa, closer: _cl, report: _rp, attachments: _at, createdAt: _ca, updatedAt: _ua,
      meetingMode: _mm, source: _src, directChannel: _dc, onlineChannel: _oc, leadId: _li, bringsCustomer: _bc,
      customerKind: _ck, purposes: _pu, projectIds: _pi, coSaleIds: _cs, originalDate: _od, originalStartTime: _ost,
      postponeCount: _pc, events: _ev, deletedAt: _da, deletedById: _dbi, deleteReason: _dr,
      ...data
    } = dto;
    // an old appointment always has an agency; '' would also break the foreign key
    if (data.agencyId !== undefined && (typeof data.agencyId !== 'string' || !data.agencyId.trim())) {
      throw new BadRequestException('Choose the agency for this appointment');
    }
    const updated = await this.db.appointment.update({
      where: { id },
      data: {
        ...data,
        apptDate: data.apptDate ? new Date(data.apptDate) : undefined,
        startTime: data.startTime ? new Date(data.startTime) : undefined,
        endTime: data.endTime ? new Date(data.endTime) : undefined,
        // แตะเฉพาะเมื่อส่งมาจริง — เดิมเป็น `data.saleId || null` ทำให้ PATCH ที่ไม่ได้ส่ง saleId
        // (เช่น เลื่อนเวลา) ล้างเซลส์ผู้รับผิดชอบทิ้งทั้งที่ไม่ได้ตั้งใจ
        saleId: data.saleId !== undefined ? (data.saleId || null) : undefined,
        closerId: data.closerId !== undefined ? (data.closerId || null) : undefined,
      },
      include: {
        agency: { select: { id: true, name: true } },
        sale: { select: { id: true, name: true } },
        closer: { select: { id: true, name: true } },
      },
    });
    // Rule 3 — แก้วัน/เวลา/ประเภท/agency = เป็นแผนใหม่ → reset workflow เหลือ P (ต้องโทรยืนยันใหม่)
    // จงใจไม่รวม note/purpose/ห้อง: แก้รายละเอียดเล็กน้อยไม่ควรล้างงานที่ทำไปแล้ว
    const resetFields = ['apptDate', 'startTime', 'endTime', 'apptType', 'agencyId'];
    if (Object.keys(data).some((k) => resetFields.includes(k))) {
      let synced = updated;
      // นัดที่ปิดไปแล้วแต่ถูกเลื่อน/เปลี่ยนประเภท = แผนใหม่ → ถอยสถานะกลับเป็น pending
      // ไม่งั้น Matrix จะ synth V/U จากนัดที่ยัง completed อยู่ ทำให้ reset ไม่เห็นผล
      if (['completed', 'checked_in'].includes(updated.status)) {
        synced = await this.db.appointment.update({
          where: { id },
          data: { status: 'pending', checkInAt: null, checkOutAt: null },
          include: { agency: { select: { id: true, name: true } }, sale: { select: { id: true, name: true } }, closer: { select: { id: true, name: true } } },
        });
      }
      await this.matrix.syncFromAppointment(userId, synced, 'edit').catch(() => {});
    }
    this.realtime.emitChange('appointments', { agencyId: updated.agencyId });
    void this.audit.log(userId, 'update', 'appointment', updated.id, {
      changes: Object.keys(data),
    });
    return updated;
  }

  @Post(':id/confirm')
  @Roles('manager', 'super_admin', 'admin', 'closer')
  async confirm(@Param('id') id: string, @CurrentUser('id') userId: string) {
    await this.legacyOnly(id);
    const r = await this.db.appointment.update({
      where: { id },
      data: { status: 'confirmed', confirmedById: userId, confirmedAt: new Date() },
    });
    this.realtime.emitChange('appointments');
    void this.audit.log(userId, 'update', 'appointment', id, { changes: ['status'], status: 'confirmed' });
    return r;
  }

  @Post(':id/check-in')
  async checkIn(@Param('id') id: string, @CurrentUser('id') userId: string, @Body() dto: any) {
    await this.legacyOnly(id);
    const r = await this.db.appointment.update({
      where: { id },
      data: {
        status: 'checked_in',
        checkInAt: new Date(),
        receptionName: dto.receptionName || null,
        meetingRoomActual: dto.meetingRoomActual || null,
        notes: dto.notes || null,
      },
    });
    this.realtime.emitChange('appointments');
    void this.audit.log(userId, 'update', 'appointment', id, { changes: ['status'], status: 'checked_in' });
    return r;
  }

  @Post(':id/complete')
  async complete(@Param('id') id: string, @CurrentUser('id') userId: string) {
    await this.legacyOnly(id);
    const r = await this.db.appointment.update({
      where: { id },
      data: { status: 'completed', checkOutAt: new Date() },
    });
    // Rule 2 — นัดสำเร็จ → P ✓ C ✓ + (V ถ้า site_visit / U ถ้าเข้ามาหาเรา) ✓ และล้างอีกฝั่ง (Rule 4)
    await this.matrix.syncFromAppointment(userId, r, 'status').catch(() => {});
    this.realtime.emitChange('appointments');
    void this.audit.log(userId, 'update', 'appointment', id, { changes: ['status'], status: 'completed' });
    return r;
  }

  @Post(':id/no-show')
  @Roles('manager', 'super_admin', 'admin', 'closer')
  async noShow(@Param('id') id: string, @CurrentUser('id') userId: string, @Body() dto: any) {
    await this.legacyOnly(id);
    const r = await this.db.appointment.update({
      where: { id },
      data: { status: 'no_show', notes: dto.notes || null },
    });
    this.realtime.emitChange('appointments');
    void this.audit.log(userId, 'update', 'appointment', id, { changes: ['status'], status: 'no_show' });
    return r;
  }

  @Post(':id/cancel')
  async cancel(
    @Param('id') id: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: any,
  ) {
    const appt = await this.legacyOnly(id);
    const canCancel = ['manager', 'super_admin', 'admin', 'closer'].includes(role)
      || appt.createdById === userId || appt.saleId === userId;
    if (!canCancel) throw new ForbiddenException();
    const reason = typeof dto?.reason === 'string' ? dto.reason.trim() : '';
    if (!reason) throw new BadRequestException('Give a reason for the cancellation.');
    const r = await this.db.appointment.update({
      where: { id },
      data: { status: 'cancelled', cancelReason: reason.slice(0, 1000) },
    });
    this.realtime.emitChange('appointments', { agencyId: appt.agencyId });
    void this.audit.log(userId, 'update', 'appointment', id, {
      changes: ['status'], status: 'cancelled', reason,
    });
    return r;
  }

  @Post(':id/report')
  async submitReport(@Param('id') id: string, @CurrentUser('id') userId: string, @Body() dto: any) {
    const { appointmentId: _a, id: _id, createdById: _cb, createdAt: _ca, updatedAt: _ua, ...fields } = dto;
    const existing = await this.db.meetingReport.findUnique({ where: { appointmentId: id } });
    const saved = existing
      ? await this.db.meetingReport.update({ where: { appointmentId: id }, data: { ...fields, updatedAt: new Date() } })
      : await this.db.meetingReport.create({ data: { ...fields, appointmentId: id, createdById: userId } });
    // History (owner, 2026-12-01): the meeting report's field NAMES - its text stays on the report.
    void this.audit.log(userId, 'update', 'appointment', id, {
      changes: ['meetingReport', ...Object.keys(fields)], note: existing ? 'meeting report edited' : 'meeting report added',
    })?.catch(() => {});
    return saved;
  }

  // ลบงาน — Agency Support Manager ขึ้นไป (role manager/admin/super_admin หรือ position=agency_support_manager)
  // เป็น soft delete: เก็บแถวไว้เป็นหลักฐานว่าใครลบเมื่อไหร่ แต่ซ่อนจากทุกหน้าและทุกรายงาน
  // (agency_support_manager เป็น "ตำแหน่ง" ไม่ใช่ role จึง gate ด้วย @Roles ไม่ได้ ต้องเช็คในโค้ด)
  @Delete(':id')
  async remove(
    @Param('id') id: string,
    @CurrentUser() user: { id: string; role?: string },
    @Query('reason') reason?: string,
  ) {
    let allowed = ['manager', 'super_admin', 'admin'].includes(user.role ?? '');
    if (!allowed) {
      const emp = await this.db.employee.findFirst({ where: { userId: user.id }, select: { position: true } });
      allowed = isSupportManagerPosition(emp?.position);
    }
    if (!allowed) throw new ForbiddenException('Only Agency Support Manager and above can delete appointments');

    const appt = await this.db.appointment.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true, apptNo: true, apptDate: true, status: true, apptType: true, customerName: true,
        agency: { select: { name: true } }, sale: { select: { name: true } },
      },
    });
    if (!appt) throw new NotFoundException('Appointment not found');

    await this.db.appointment.update({
      where: { id },
      data: { deletedAt: new Date(), deletedById: user.id, deleteReason: reason ?? null },
    });
    this.realtime.emitChange('appointments');
    // เก็บ snapshot ไว้ใน audit เพราะแถวจะถูกซ่อนจากทุก query หลังจากนี้
    void this.audit.log(user.id, 'delete', 'appointment', id, {
      reason: reason ?? null,
      before: {
        apptNo: appt.apptNo, agency: appt.agency?.name, sale: appt.sale?.name,
        customer: appt.customerName, apptType: appt.apptType,
        apptDate: appt.apptDate?.toISOString().slice(0, 10), status: appt.status,
      },
    });
    return { ok: true, deleted: appt.apptNo };
  }
}
