import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { mainSellerId } from '../assignment/agency-sellers.rules';
import { SELLING_POSITIONS, FIELD_VISIT_POSITIONS } from '../common/positions';
import { PrismaService } from '../prisma/prisma.service';
import { RoomSalesService } from '../work-ledger/room-sales.service';
import { ReadTally } from '../common/partial-read';
import { RequestUser } from '../common/current-user.decorator';
import { bangkokToday, businessDayStart, businessInstants, dayRangeFilter, endOfDayExclusive } from '../common/day-range';
import { overdueTaskWhere } from '../task/task-overdue.rules';
import { AGENCY_FILES_OMIT } from '../common/agency-bulk-omit';
import {
  physicalVisitWhere, isPhysicalVisitDone, isKeyedCallTextDone, isVisitAgencyDone,
} from '../common/reporting-metrics';
import { keyedAs } from '../common/activity-label';
import { reportOnlyType } from '../common/report-types';
import { OFFICE_VISIT_WRITTEN_SELECT, PLAN_WRITTEN_SELECT, officeVisitWritten, planWritten, withoutSystemTags } from '../common/written-report';
import {
  SALES_LIST_BASIS, bySeller, salesListRow, salesListTotals, sortSalesList,
} from './sales-list.rules';
import { broughtACustomer } from '../common/agency-brought';
import { reportsFor } from '../visit/visit-attendees.rules';
import { mangoConnected } from '../integrations/mango-re/mango-re.client';
import {
  CTN_BOOKED, SALE_AGENCY_BASIS, buildRows, roomsByAgency, summaryOf,
} from './sale-agency-status.rules';
import { AGENCY_ACTIVITY_BASIS, agencyActivityRows } from './agency-activity.rules';
import {
  PERIOD_SNAPSHOT_BASIS, PeriodSnapshot, SnapshotFigure, closedFromMango, closedTally, customerIdentity,
  customerTally, customerVisits, roomsGoneCount,
} from './period-snapshot.rules';
import {
  HOLDING_DEAL_SELECT, HOLDING_STAGE_KEYS, HoldingRow, holdingRow, holdingSummary, sortHoldingRows,
} from '../deals/holding-bucket.rules';
import { loadHoldingExtras } from '../deals/holding-extras';
import { MangoSaleRow, cancelledIn, soldIn, totals as mangoTotals } from '../integrations/mango-re/mango-sales.rules';
import { readMangoFreshness } from '../integrations/mango-re/mango-sales.service';
import { ADMIN_OR_CLOSER_ROLES, can } from '../common/role-access';
import { agencySightWhere, type CustomerSightService, type Sight } from '../common/customer-sight';
import {
  PeopleScope, agenciesInSight, assertPersonInSight, leadsInSight, onIt, peopleOf, sightServiceFor,
} from './report-sight';
import {
  SELLER_DASHBOARD_BASIS, agencyCustomerRows, agentsBroughtRows, callPerformanceRows,
  planVsActualRows, projectSalesRows, sellerIdsOf,
} from './seller-dashboard.rules';

/**
 * The exclusive end of a yyyy-mm-dd, so the last day of a range counts in full (2026-10-06).
 *
 * `new Date('2026-10-31')` is MIDNIGHT. Against a date-only column like `planDate` that includes the
 * whole day, which is why `lte` was fine there. Against a real timestamp it is not: an office visit
 * at 14:00 on 31 October is after midnight on 31 October, so `lte: midnight` excluded it and the
 * report showed a smaller number for its own last day. Same for a task's `doneAt` and a lead's
 * `createdAt`.
 *
 * The `??` keeps TODAY's behaviour for a malformed date - an Invalid Date that Prisma rejects -
 * rather than quietly widening the range to unbounded, which is what `lt: undefined` would do. It
 * does not make these endpoints validate their input; that is a separate change.
 */
const dayAfter = (iso: string) => endOfDayExclusive(iso) ?? new Date(new Date(iso).getTime() + 86_400_000);

/**
 * The same From–To days, as the INSTANTS they span in Bangkok — for TIMESTAMP columns only
 * (owner, 2026-11-16, continuing #327).
 *
 * Every range in this file was built from UTC midnights and handed to both kinds of column. That is
 * right for a `@db.Date` column, which stores a calendar day with no instant attached, and seven
 * hours wrong for a timestamp: Bangkok is UTC+7, so anything recorded between 00:00 and 06:59 local
 * carries a UTC timestamp on the PREVIOUS day and was counted against the day before. Silently —
 * the row exists, it is simply in the wrong bucket, and no total ever looked short.
 *
 * Half-open already, and that part was correct: `dayAfter` is the next midnight, not `lte` on one.
 * Only the zone moves.
 *
 * ⚠️ Not every bound in a method wants this. `planDate`, `apptDate`, `bookingDate`, `depositDate`,
 * `periodDate`, `dailySchedule.date` and `holdingUnit.startDate` are all `@db.Date` and must keep
 * the midnight pair — bounding a calendar day by 17:00Z instants is the same bug pointing the other
 * way. Each call site below says which kind it is feeding.
 */
export const businessRange = (from: string, to: string) => ({
  gte: businessDayStart(new Date(from)),
  lt: businessDayStart(dayAfter(to)),
});

const ACT_LABEL: Record<string, string> = {
  visit_agency: 'Visit Agency Office',
  agency_brings_client: 'AG Bring Customer',
  training: 'Internal Training',
  other: 'Other',
};


/**
 * How a staff name is looked up in the photo directory: trimmed, inner spaces collapsed, case
 * ignored. The web's `useStaffPhotos` applies the same rule (web/src/hooks/useStaffPhotos.ts).
 */
export function staffNameKey(name: string | null | undefined): string {
  return (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

@Injectable()
export class ReportService {
  private readonly logger = new Logger(ReportService.name);
  constructor(private prisma: PrismaService, private rooms: RoomSalesService) {}

  /**
   * Who has a face, keyed by staff id and by login id (owner, 2026-10-02 - stage 2).
   *
   * Management asked for the staff photo beside the name in every report. It was on Seller
   * Performance alone, and this service returned no photo at all. The alternative was threading a
   * photo through the eight row-builders below, each of which constructs its rows in a slightly
   * different way; one missed builder would have left a face off a table and nobody would notice.
   *
   * So the photos come once, as a directory the reports look up by the id they already carry. A
   * report that does not carry an id gets no photo rather than a guessed one - putting the wrong
   * face beside a name is worse than showing initials.
   *
   * The login photo wins over the staff-record photo, because that is the one people keep current
   * and the one Seller Performance has always shown.
   */
  async staffPhotos(): Promise<{ byEmployee: Record<string, string>; byUser: Record<string, string>; byName: Record<string, string> }> {
    const [emps, users] = await Promise.all([
      this.prisma.employee.findMany({
        select: { id: true, userId: true, name: true, photoUrl: true, user: { select: { name: true, photoUrl: true } } },
      }),
      this.prisma.user.findMany({ select: { id: true, name: true, photoUrl: true } }),
    ]);
    const byEmployee: Record<string, string> = {};
    const byUser: Record<string, string> = {};
    // Who answers to each name, as a set of PEOPLE - a staff record and its login are one person.
    const people = new Map<string, Set<string>>();
    const faceOf = new Map<string, string>();
    const answersTo = (person: string, ...names: (string | null | undefined)[]) => {
      for (const n of names) {
        const k = staffNameKey(n);
        if (!k) continue;
        if (!people.has(k)) people.set(k, new Set());
        people.get(k)!.add(person);
      }
    };
    const withStaffRecord = new Set<string>();
    for (const e of emps) {
      if (e.userId) withStaffRecord.add(e.userId);
      answersTo(`e:${e.id}`, e.name, e.user?.name);
      // The login's photo first, then the staff record's. A login photo that is an empty string is
      // no photo: `??` let it hide the staff record's (2026-12-15, Dashboard faces).
      const url = [e.user?.photoUrl, e.photoUrl].map((u) => (u ?? '').trim()).find(Boolean) ?? '';
      if (!url) continue;
      faceOf.set(`e:${e.id}`, url);
      byEmployee[e.id] = url;
      if (e.userId) byUser[e.userId] = url;
    }
    // A login with no staff record (an admin, a manager) still has a face, and still has a name.
    for (const u of users) {
      if (withStaffRecord.has(u.id)) continue;
      answersTo(`u:${u.id}`, u.name);
      const url = (u.photoUrl ?? '').trim();
      if (!url) continue;
      faceOf.set(`u:${u.id}`, url);
      byUser[u.id] = url;
    }
    // By name only where the name is ONE person's: two people called the same get initials, never
    // each other's face.
    const byName: Record<string, string> = {};
    for (const [k, who] of people) {
      if (who.size !== 1) continue;
      const url = faceOf.get([...who][0]);
      if (url) byName[k] = url;
    }
    return { byEmployee, byUser, byName };
  }

  /** The shared rule (common/customer-sight.ts), built lazily: tests construct this service by hand. */
  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= sightServiceFor(this.prisma));
  }

  /**
   * Whose rows a report shows (owner, 2026-12-10): `null` = everybody.
   *
   * It was `activeRole === 'sales'` alone, so staff, read_only, hr and closers read every seller's
   * activity. Now everybody who is not a manager sees themselves, and a team leader (Team.leaderId)
   * their team — the closer role no longer opens anything on its own.
   *
   * A manager whose switcher says "sales" keeps the view they had: their own rows. That is a VIEW
   * (role-access.ts), not a grant, and nothing about it changed.
   */
  private async peopleScope(user: RequestUser, known?: Sight): Promise<PeopleScope> {
    const s = known ?? await this.sight.sightFor(user, { deals: false });
    if (!s.all) return peopleOf(s);
    if (user.activeRole !== 'sales') return null;
    const emp = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } });
    return { employeeIds: emp ? [emp.id] : [], userIds: [user.id] };
  }

  /** The login ids of these employees, for the rows kept by User id (appointments, deals, office visits). */
  private async userIdsOf(employeeIds: string[]): Promise<string[]> {
    const rows = await this.prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { userId: true } });
    return rows.map((r) => r.userId).filter((x): x is string => !!x);
  }

  /**
   * The rows of a deal (or an office visit) in sight: one these people are on - its sale, closer or
   * creator, or one of its sellers - or about a customer in sight. Every row for a manager.
   */
  private async dealsInSight<T extends {
    saleId?: string | null; closerId?: string | null; createdById?: string | null; saleIds?: string[] | null; leadId?: string | null;
  }>(sight: Sight, rows: T[]): Promise<T[]> {
    const people = peopleOf(sight);
    if (!people) return rows;
    const leads = await leadsInSight(this.prisma, sight, rows.map((r) => r.leadId));
    return rows.filter((r) => onIt(people, r) || (!!r.leadId && leads.has(r.leadId)));
  }

  /** The people scope as a `where` over an employee-keyed row (visit plans, matrix marks). */
  private async roleFilter(user: RequestUser): Promise<{ employeeId?: { in: string[] } }> {
    const scope = await this.peopleScope(user);
    return scope ? { employeeId: { in: scope.employeeIds } } : {};
  }

  // ── Report 1: Weekly Activity Summary ──────────────────────────────────────
  async weeklyActivity(user: RequestUser, from: string, to: string) {
    // Each read below may fail without blanking the report, but it is recorded: these rows are
    // summed into the figures people read, and a failed query used to become a zero in them.
    const reads = new ReadTally(this.logger, 'Weekly activity');
    const scope = await this.peopleScope(user);
    const rf = scope ? { employeeId: { in: scope.employeeIds } } : {};
    const plans = await this.prisma.visitPlan.findMany({
      where: {
        planDate: { gte: new Date(from), lte: new Date(to) },
        ...rf,
      },
      include: {
        employee: { select: { id: true, code: true, name: true } },
        report: { select: { visitType: true, purposes: true, newLeads: true } },
        checkin: { select: { id: true } },
      },
    });

    type EmpRow = {
      id: string; code: string; name: string;
      visit_agency: number; agency_brings_client: number;
      training: number; other: number;
      call: number; orientation: number; customer: number; holding: number; followupCustomer: number;
      walkIn: number;
      total: number; completed: number; withReport: number; leads: number;
      // Planned vs Actual — 2 มิติ: ทำตามแผนหรือไม่ (plan status) และผลการเข้าพบ (outcome)
      planned: number; missed: number; rescheduled: number; cancelled: number;
      agencyClosed: number; visitedSuccessfully: number;
      // #reporting-R2 — additive template lenses derived from raw workflowTemplate. These do NOT change
      // the 9 legacy canonPlanKey columns, `completed`, `planned`, or any completion %.
      visitAgency: number; callText: number; completedActivities: number;
    };

    // "พลาด" = เลยวันนัดแล้วแต่ยังไม่ปิดงาน และไม่ได้ยกเลิก/เลื่อน
    const todayStr = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
    const isMissed = (p: { planDate: Date; status: string }) =>
      p.planDate.toISOString().slice(0, 10) < todayStr
      && !['done', 'cancelled', 'rescheduled', 'postponed'].includes(p.status);

    // แปลง actionType (เก็บได้ทั้ง key เช่น 'visit_agency' และ label เช่น 'Visit Agency Office')
    // → หมวดมาตรฐาน 1 ใน 9 คอลัมน์รายงาน
    const canonPlanKey = (
      at: string | null | undefined, vt: string | null | undefined, hasTrain: boolean, tpl?: string | null,
    ): keyof Pick<EmpRow, 'visit_agency' | 'agency_brings_client' | 'training' | 'other' | 'call' | 'orientation' | 'customer' | 'holding' | 'followupCustomer'> => {
      // a report type chosen on the report says its own column (2026-12-08, common/report-types.ts)
      const own = reportOnlyType(tpl);
      if (own) return own.column;
      if (vt === 'agency_brings_client') return 'agency_brings_client';
      if (hasTrain) return 'training';
      if (vt === 'visit_agency') return 'visit_agency';
      const s = (at ?? '').toString().toLowerCase().trim();
      if (!s) return 'visit_agency';
      if (/bring.*customer|agency_brings_client|bring_customer/.test(s)) return 'agency_brings_client';
      if (/orientation/.test(s)) return 'orientation';
      if (/\bcall\b|line/.test(s)) return 'call';
      if (/internal.*training|training/.test(s)) return 'training';
      if (/holding/.test(s)) return 'holding';
      if (/follow.?up/.test(s)) return 'followupCustomer';
      if (/old.*customer|meet.*customer|customer/.test(s)) return 'customer';
      if (/delivery|event|launch|rental|sign|agreement|other|visit.*us/.test(s)) return 'other';
      return 'visit_agency'; // visit / visit_agency / ทั่วไป = เข้าเยี่ยม Agency
    };

    const empMap = new Map<string, EmpRow>();

    for (const p of plans) {
      const e = p.employee;
      if (!empMap.has(e.id)) {
        empMap.set(e.id, {
          id: e.id, code: e.code, name: e.name,
          visit_agency: 0, agency_brings_client: 0, training: 0, other: 0,
          call: 0, orientation: 0, customer: 0, holding: 0, followupCustomer: 0, walkIn: 0,
          total: 0, completed: 0, withReport: 0, leads: 0,
          planned: 0, missed: 0, rescheduled: 0, cancelled: 0,
          agencyClosed: 0, visitedSuccessfully: 0,
          visitAgency: 0, callText: 0, completedActivities: 0, // #reporting-R2 (additive)
        });
      }
      const row = empMap.get(e.id)!;
      row.total++;
      row.planned++;   // ทุกแผนในช่วง = สิ่งที่วางแผนไว้

      if (p.status === 'done') {
        row.completed++;   // ทำตามแผนแล้ว (ไม่ว่าผลจะเป็นอย่างไร) — generic completed (UNCHANGED, feeds Completion %)
        row.completedActivities++; // #reporting-R2 — additive umbrella (== completed; explicit for the new card)
        // #reporting-R2 — physical "Visited Successfully" excludes Call/Text (call_appointment); legacy
        // workflowTemplate=NULL is preserved. Call/Text is tallied separately and NEVER enters the
        // physical visitedSuccessfully / agencyClosed split. `completed`/Completion % are untouched.
        // 2026-12-27: by the topic it was keyed in with (common/activity-label `keyedAs`), as the Seller
        // Report counts it - a Matrix C tick's plan or a LINE follow-up is a call / text, a Visit Us or
        // event plan is not a visit. A report type without a visit (2026-12-08) is neither.
        if (keyedAs(p, ['call', 'line'])) {
          row.callText++;
        } else if (keyedAs(p, ['visit'])) {
          // "Visit Agency" stays the strict lens: plans made with the Visit Agency template
          if (isVisitAgencyDone(p)) row.visitAgency++;
          if (p.outcome === 'agency_closed') row.agencyClosed++;
          else row.visitedSuccessfully++;
        }
      }
      if (p.status === 'rescheduled' || p.status === 'postponed') row.rescheduled++;
      if (p.status === 'cancelled') row.cancelled++;
      if (isMissed(p)) row.missed++;

      if (p.report) {
        row.withReport++;
        row.leads += p.report.newLeads ?? 0;
      }

      // จัดหมวดกิจกรรม: report.visitType/purposes เป็นหลัก, ไม่มีรายงาน → actionType (รองรับทั้ง key + label)
      const hasTrain = (p.report?.purposes ?? []).includes('training');
      row[canonPlanKey(p.actionType, p.report?.visitType, hasTrain, p.workflowTemplate)]++;
    }

    // รวม sales/closer ที่ active ทุกคน (แม้ 0 กิจกรรม) — sale ที่เพิ่งสร้าง/ยังไม่มีงานก็โผล่ในรายงาน
    // (เคารพ role filter: ถ้า sales ดูของตัวเอง จะได้เฉพาะตัวเอง)
    const activeEmps = await this.prisma.employee.findMany({
      where: {
        isActive: true,
        // Field-visit positions: this report's rows are visit plans and their activity types, so an
        // Online Sale would appear as a permanent row of zeros (see common/positions.ts)
        position: { in: [...FIELD_VISIT_POSITIONS] as never },
        ...(scope ? { id: { in: scope.employeeIds } } : {}),
      },
      select: { id: true, code: true, name: true },
    });
    for (const e of activeEmps) {
      if (!empMap.has(e.id)) {
        empMap.set(e.id, {
          id: e.id, code: e.code, name: e.name,
          visit_agency: 0, agency_brings_client: 0, training: 0, other: 0,
          call: 0, orientation: 0, customer: 0, holding: 0, followupCustomer: 0, walkIn: 0,
          total: 0, completed: 0, withReport: 0, leads: 0,
          planned: 0, missed: 0, rescheduled: 0, cancelled: 0,
          agencyClosed: 0, visitedSuccessfully: 0,
          visitAgency: 0, callText: 0, completedActivities: 0, // #reporting-R2 (additive)
        });
      }
    }

    // Walk-in / Office visits per employee (sale records a customer coming to the office)
    const ovis = await this.prisma.officeVisit.findMany({
      // `visitAt` is a timestamp -> the instant pair.
      where: { deletedAt: null, visitAt: businessRange(from, to) },
      select: { saleId: true },
    }).catch(reads.emptyOn('office visits'));
    const ovSaleIds = [...new Set((ovis as any[]).map((o) => o.saleId).filter(Boolean) as string[])];
    if (ovSaleIds.length) {
      const emps = await this.prisma.employee.findMany({
        where: { userId: { in: ovSaleIds } },
        select: { id: true, code: true, name: true, userId: true },
      });
      const userToEmp = new Map(emps.map((e) => [e.userId as string, e]));
      for (const o of ovis as any[]) {
        const emp = o.saleId ? userToEmp.get(o.saleId) : undefined;
        if (!emp) continue;
        if (scope && !scope.employeeIds.includes(emp.id)) continue; // whose rows this person sees
        if (!empMap.has(emp.id)) {
          empMap.set(emp.id, {
            id: emp.id, code: emp.code, name: emp.name,
            visit_agency: 0, agency_brings_client: 0, training: 0, other: 0,
            call: 0, orientation: 0, customer: 0, holding: 0, followupCustomer: 0, walkIn: 0,
            total: 0, completed: 0, withReport: 0, leads: 0,
            planned: 0, missed: 0, rescheduled: 0, cancelled: 0,
            agencyClosed: 0, visitedSuccessfully: 0,
            visitAgency: 0, callText: 0, completedActivities: 0, // #reporting-R2 (additive)
          });
        }
        empMap.get(emp.id)!.walkIn++;
      }
    }

    // Task activity breakdown for the period
    const tasks = await this.prisma.task.findMany({
      where: {
        status: 'done',
        doneAt: businessRange(from, to),   // timestamp
        ...(scope ? { assignedToId: { in: scope.employeeIds } } : {}),
      },
      select: { assignedToId: true, tag: true },
    });
    // Overdue = still open and late by the one definition (task-overdue.rules.ts), counted in the
    // period it FELL DUE in. It asked for `status = 'overdue'`, which the nightly roll-over turns
    // back into `pending` - so this column was always 0 (owner, 2026-12-01). The roll-over also moves
    // the due date onto today and keeps the days in `carryCount`, so the day it was first due is
    // `dueDate - carryCount` (a re-dated task starts again from its new date: its carry is reset).
    const fromDay = String(from).slice(0, 10);
    const toDay = String(to).slice(0, 10);
    const overdueTasks = (await this.prisma.task.findMany({
      where: {
        ...overdueTaskWhere(bangkokToday()),
        ...(scope ? { assignedToId: { in: scope.employeeIds } } : {}),
      },
      select: { assignedToId: true, dueDate: true, carryCount: true },
    })).filter((t) => {
      if (!t.dueDate) return false;
      const firstDue = new Date(t.dueDate.getTime() - (t.carryCount ?? 0) * 86400000).toISOString().slice(0, 10);
      return firstDue >= fromDay && firstDue <= toDay;
    });

    const taskCounts = new Map<string, { call: number; orientation: number; customer: number; holding: number; followupCustomer: number; overdue: number }>();
    const emptyTaskCounts = () => ({ call: 0, orientation: 0, customer: 0, holding: 0, followupCustomer: 0, overdue: 0 });
    for (const tk of tasks) {
      if (!taskCounts.has(tk.assignedToId)) taskCounts.set(tk.assignedToId, emptyTaskCounts());
      const c = taskCounts.get(tk.assignedToId)!;
      if (tk.tag === 'call') c.call++;
      else if (tk.tag === 'orientation') c.orientation++;
      else if (tk.tag === 'customer') c.customer++;
      else if (tk.tag === 'followup_hold') c.holding++;
      else if (tk.tag === 'followup') c.followupCustomer++;
    }
    for (const tk of overdueTasks) {
      if (!taskCounts.has(tk.assignedToId)) taskCounts.set(tk.assignedToId, emptyTaskCounts());
      taskCounts.get(tk.assignedToId)!.overdue++;
    }

    // รวมยอดจากแผน (plan actionType) + งาน (task tag) เข้าด้วยกัน (บวก ไม่ทับ)
    const rows = [...empMap.values()].map((r) => {
      const tc = taskCounts.get(r.id) ?? emptyTaskCounts();
      return {
        ...r,
        call: r.call + tc.call,
        orientation: r.orientation + tc.orientation,
        customer: r.customer + tc.customer,
        holding: r.holding + tc.holding,
        followupCustomer: r.followupCustomer + tc.followupCustomer,
        overdue: tc.overdue,
      };
    }).sort((a, b) => b.total - a.total);

    const grand = rows.reduce(
      (acc, r) => ({
        visit_agency: acc.visit_agency + r.visit_agency,
        agency_brings_client: acc.agency_brings_client + r.agency_brings_client,
        training: acc.training + r.training,
        other: acc.other + r.other,
        total: acc.total + r.total,
        completed: acc.completed + r.completed,
        withReport: acc.withReport + r.withReport,
        leads: acc.leads + r.leads,
        call: acc.call + r.call,
        orientation: acc.orientation + r.orientation,
        customer: acc.customer + r.customer,
        holding: acc.holding + r.holding,
        followupCustomer: acc.followupCustomer + r.followupCustomer,
        walkIn: acc.walkIn + (r.walkIn ?? 0),
        overdue: acc.overdue + r.overdue,
      }),
      { visit_agency: 0, agency_brings_client: 0, training: 0, other: 0, total: 0, completed: 0, withReport: 0, leads: 0, call: 0, orientation: 0, customer: 0, holding: 0, followupCustomer: 0, walkIn: 0, overdue: 0 },
    );

    // ── Planned vs Actual: เติม % ต่อคน (Plan Completion Rate = Completed ÷ Planned) ──
    const pct = (done: number, plan: number) => (plan > 0 ? Math.round((done / plan) * 100) : 0);
    const rowsWithPct = rows.map((r) => ({ ...r, completionPct: pct(r.completed, r.planned) }));

    // ── Activity Breakdown: แยกตามประเภทกิจกรรม (planned/completed/pending/cancelled/missed) ──
    type BreakRow = { key: string; label: string; planned: number; completed: number; pending: number; cancelled: number; missed: number };
    const breakMap = new Map<string, BreakRow>();
    for (const p of plans) {
      const hasTrain = (p.report?.purposes ?? []).includes('training');
      const key = canonPlanKey(p.actionType, p.report?.visitType, hasTrain, p.workflowTemplate);
      if (!breakMap.has(key)) {
        breakMap.set(key, { key, label: (ACT_LABEL as Record<string, string>)[key] ?? key, planned: 0, completed: 0, pending: 0, cancelled: 0, missed: 0 });
      }
      const b = breakMap.get(key)!;
      b.planned++;
      if (p.status === 'done') b.completed++;
      else if (p.status === 'cancelled') b.cancelled++;
      else if (isMissed(p)) b.missed++;
      else b.pending++;   // ยังไม่ถึงกำหนด/รอดำเนินการ
    }
    const breakdown = [...breakMap.values()].sort((a, b) => b.planned - a.planned);

    // ── KPI: แยก Agency Closed ออกจาก Completed และ Missed ให้สะท้อนความจริง ──
    const kpi = {
      planned: grand.total,
      completed: grand.completed,                                              // ทำตามแผน (รวม agency closed)
      visitedSuccessfully: rowsWithPct.reduce((s, r) => s + r.visitedSuccessfully, 0),
      agencyClosed: rowsWithPct.reduce((s, r) => s + r.agencyClosed, 0),
      missed: rowsWithPct.reduce((s, r) => s + r.missed, 0),
      rescheduled: rowsWithPct.reduce((s, r) => s + r.rescheduled, 0),
      cancelled: rowsWithPct.reduce((s, r) => s + r.cancelled, 0),
      completionPct: pct(grand.completed, grand.total),
      // #reporting-R2 — additive template lenses (do NOT feed completionPct or the 9 legacy columns).
      visitAgency: rowsWithPct.reduce((s, r) => s + r.visitAgency, 0),
      callText: rowsWithPct.reduce((s, r) => s + r.callText, 0),
      completedActivities: rowsWithPct.reduce((s, r) => s + r.completedActivities, 0),
    };

    return { from, to, rows: rowsWithPct, grand, actLabels: ACT_LABEL, breakdown, kpi, ...reads.status };
  }

  // ── Sale Activity Report: รายละเอียดกิจกรรมแบบ log (visit + showroom) ────────
  async activityDetail(user: RequestUser, from: string, to: string, employeeId?: string) {
    const reads = new ReadTally(this.logger, 'Activity detail');
    // Whose activity (owner, 2026-12-10). `employeeId` used to override the role filter outright, so
    // any account could read any seller's log - customers, contacts, phones - by naming them. It is
    // honoured only for somebody this person may look at, and refused otherwise.
    const sight = await this.sight.sightFor(user, { deals: false });
    if (employeeId) assertPersonInSight(sight, employeeId);
    const scope = await this.peopleScope(user, sight);
    // a named person narrows a scoped reader to that one person; a manager keeps the old reading
    const people: PeopleScope = scope && employeeId
      ? { employeeIds: [employeeId], userIds: await this.userIdsOf([employeeId]) }
      : scope;
    const rf = people ? { employeeId: { in: people.employeeIds } } : {};
    const byUsers = (u: string[]) => ({ OR: [{ saleId: { in: u } }, { closerId: { in: u } }, { createdById: { in: u } }] });
    // `fromD`/`toD` are the calendar-day pair, for `planDate`, `apptDate`, `dailySchedule.date`,
    // `bookingDate` and `depositDate` — all `@db.Date`, all correct as midnights.
    const fromD = new Date(from);
    const toD = new Date(to);
    // `visitAt` and `createdAt` are timestamps and take the Bangkok instants instead. One method,
    // two kinds of column, which is exactly how the seven-hour gap survived here unnoticed.
    const tsRange = businessRange(from, to);

    // field visits
    const plans = await this.prisma.visitPlan.findMany({
      where: {
        planDate: { gte: fromD, lte: toD },
        ...(employeeId ? { employeeId } : rf),
      },
      include: {
        employee: { select: { id: true, name: true } },
        agency: { select: { name: true, managerName: true, phone: true } },
        // every block shown on the Site Visit page must reach the report
        report: { select: { summary: true, conversation: true, actionPlan: true, problems: true, interestLevel: true, purposes: true, newLeads: true, visitType: true, nextVisitDate: true } },
        checkin: {
          select: {
            contactName: true, contactPosition: true, contactPhone: true, checkinAt: true, checkOutAt: true,
            durationMinutes: true, gpsStatus: true, distanceMeters: true, _count: { select: { photos: true } },
          },
        },
        _count: { select: { workPhotos: true } },
      },
      orderBy: { planDate: 'asc' },
    });

    // Conversation logs written on the Site Visit page (latest per visit)
    const planIds = plans.map((p) => p.id);
    const convLogs = planIds.length
      ? await this.prisma.conversationLog.findMany({
          where: { visitPlanId: { in: planIds } },
          orderBy: { createdAt: 'desc' },
          select: { visitPlanId: true, topic: true, details: true, result: true, nextAction: true, customerNeeds: true },
        }).catch(reads.emptyOn('the conversation logs'))
      : [];
    const convByPlan = new Map<string, any>();
    for (const c of convLogs as any[]) if (c.visitPlanId && !convByPlan.has(c.visitPlanId)) convByPlan.set(c.visitPlanId, c);

    // showroom appointments (sale is a User; role-scope by sale = current user for sales)
    const appts = await this.prisma.appointment.findMany({
      where: {
        apptDate: { gte: fromD, lte: toD },
        deletedAt: null,   // งานที่ถูกลบต้องไม่นับในรายงาน
        // the appointments these people are on: seller, closer, booked it, or co-sell it
        ...(people ? { OR: [...byUsers(people.userIds).OR, { coSaleIds: { hasSome: people.userIds } }] } : {}),
      },
      include: {
        agency: { select: { name: true, managerName: true, phone: true } },
        sale: { select: { id: true, name: true } },
        report: { select: { topics: true, remarks: true, salesOpportunity: true } },
      },
      orderBy: { apptDate: 'asc' },
    });

    const fmtT = (d?: Date | null) => (d ? new Date(d).toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' }) : '');

    type Row = {
      createdAt: string; activityDate: string; employeeName: string;
      keyActivity: string; subject: string; customer: string;
      contactName: string; phone: string; note: string; activityReport: string; status: string;
      tags: string[];
    };

    // Follow-up flags (NEED ANS / NEED CONTRACT / REPORT) live on the matrix marks — attach to matching visit rows
    const markRows = await this.prisma.agencyActivityMark.findMany({
      where: { date: { gte: fromD, lte: toD }, ...(employeeId ? { employeeId } : rf) },
      select: { agencyId: true, employeeId: true, date: true, tags: true },
    }).catch(reads.emptyOn('the follow-up flags'));
    const tagMap = new Map<string, string[]>();
    for (const m of markRows as any[]) {
      if (!m.tags?.length) continue;
      const key = `${m.agencyId}|${m.employeeId}|${new Date(m.date).toISOString().slice(0, 10)}`;
      tagMap.set(key, [...new Set([...(tagMap.get(key) ?? []), ...m.tags])]);
    }

    // Remove internal tags so the Note column shows real content
    const cleanNote = withoutSystemTags;

    const visitRows: Row[] = plans.map((p) => {
      const ck = p.checkin as any;
      const conv = convByPlan.get(p.id);
      const photoCount = (ck?._count?.photos ?? 0) + ((p as any)._count?.workPhotos ?? 0);

      // Every Site Visit block → the report: report → conversation log → check-in facts
      // `conversation` is the form's required "Result / Next Action"; it was missing here until 2026-12-08
      const reportParts = [p.report?.summary, p.report?.conversation, p.report?.actionPlan, p.report?.problems].filter(Boolean);
      const convParts = conv
        ? [conv.topic && `Talk: ${conv.topic}`, conv.details, conv.customerNeeds && `Needs: ${conv.customerNeeds}`,
           conv.result && `Result: ${conv.result}`, conv.nextAction && `Next: ${conv.nextAction}`].filter(Boolean)
        : [];
      const checkinParts = ck
        ? [ck.checkinAt ? `Checked in ${fmtT(ck.checkinAt)}` : '',
           ck.checkOutAt ? `out ${fmtT(ck.checkOutAt)}` : '',
           ck.contactName ? `Met ${ck.contactName}${ck.contactPosition ? ` (${ck.contactPosition})` : ''}` : '',
           ck.durationMinutes ? `${ck.durationMinutes} min on site` : '',
           ck.gpsStatus ? `GPS ${ck.gpsStatus}${ck.distanceMeters != null ? ` ${ck.distanceMeters}m` : ''}` : ''].filter(Boolean)
        : [];
      const extraParts = [
        (p.report?.purposes ?? []).length ? `Purpose: ${(p.report!.purposes as string[]).join(', ')}` : '',
        p.report?.interestLevel ? `Interest: ${p.report.interestLevel}` : '',
        p.report?.newLeads ? `${p.report.newLeads} lead(s)` : '',
        p.report?.nextVisitDate ? `Next visit ${new Date(p.report.nextVisitDate).toISOString().slice(0, 10)}` : '',
        photoCount ? `${photoCount} photo(s)` : '',
      ].filter(Boolean);

      const activityReport = [
        reportParts.join(' | '),
        convParts.join(' · '),
        checkinParts.join(' · '),
        extraParts.join(' · '),
      ].filter(Boolean).join(' — ');

      return {
        createdAt: p.createdAt.toISOString(),
        activityDate: p.planDate.toISOString(),
        employeeName: p.employee?.name ?? '',
        keyActivity: reportOnlyType(p.workflowTemplate)?.label ?? p.actionType ?? 'visit',
        subject: p.requestDetails ?? '',
        customer: p.agency?.name ?? '',
        contactName: ck?.contactName || p.agency?.managerName || '',
        phone: ck?.contactPhone || p.agency?.phone || '',
        note: cleanNote(p.note) || cleanNote(p.callNote) || '',
        activityReport,
        status: p.status,
        tags: tagMap.get(`${p.agencyId}|${p.employeeId}|${p.planDate.toISOString().slice(0, 10)}`) ?? [],
      };
    });

    const apptRows: Row[] = appts.map((a) => ({
      createdAt: a.createdAt.toISOString(),
      activityDate: `${a.apptDate.toISOString().slice(0, 10)}T00:00:00Z`,
      employeeName: a.sale?.name ?? '',
      keyActivity: a.meetingType || a.apptType || 'showroom',
      subject: a.purpose ?? '',
      customer: a.agency?.name ?? a.customerName ?? '',
      contactName: a.contactPerson ?? a.agency?.managerName ?? '',
      phone: a.contactPhone ?? a.agency?.phone ?? '',
      note: a.notes ?? '',
      activityReport: [a.report?.topics, a.report?.salesOpportunity, a.report?.remarks].filter(Boolean).join(' | '),
      status: `${a.status}${fmtT(a.startTime) ? ` (${fmtT(a.startTime)})` : ''}`,
      tags: [],
    }));

    // Office / walk-in visits (customer comes to office) — recorded by sale/closer, must appear in the report
    const officeVisits = await this.prisma.officeVisit.findMany({
      where: {
        deletedAt: null,
        visitAt: tsRange,
        ...(people ? { OR: [{ saleId: { in: people.userIds } }, { saleIds: { hasSome: people.userIds } }] } : {}),
      },
      orderBy: { visitAt: 'asc' },
    }).catch(reads.emptyOn('office visits'));
    const ovSaleIds = [...new Set(officeVisits.map((o) => o.saleId).filter(Boolean) as string[])];
    const ovSales = ovSaleIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: ovSaleIds } }, select: { id: true, name: true } })
      : [];
    const ovSaleMap = new Map(ovSales.map((u) => [u.id, u.name]));
    const OV_PURPOSE: Record<string, string> = {
      walk_in: 'Walk-in', appointment: 'Appointment', payment: 'Payment',
      document: 'Document signing', inspection: 'Inspection', other: 'Other',
    };
    const officeRows: Row[] = officeVisits.map((o) => {
      const photoCount = Array.isArray(o.photos) ? (o.photos as unknown[]).length : 0;
      return {
        createdAt: o.createdAt.toISOString(),
        activityDate: new Date(o.visitAt).toISOString(),
        employeeName: (o.saleId ? ovSaleMap.get(o.saleId) : '') ?? '',
        keyActivity: 'walk_in',
        subject: `Office visit — ${OV_PURPOSE[o.purpose] ?? o.purpose}`,
        customer: o.customerName ?? '',
        contactName: o.customerName ?? '',
        phone: o.customerPhone ?? '',
        note: o.note ?? '',
        activityReport: [o.result, o.nextAction && `Next: ${o.nextAction}`, o.feedback && `Feedback: ${o.feedback}`, photoCount ? `${photoCount} photo(s)` : '']
          .filter(Boolean).join(' · '),
        status: o.status,
        tags: [],
      };
    });

    // Bookings (unit reservations recorded by sale) — must appear in the activity report
    const bookings = await this.prisma.booking.findMany({
      where: {
        // ดีลที่ลบแล้ว + legacy ต้องไม่เข้ารายงาน (ให้ตรงกับ /deals และ crm360)
        deletedAt: null,
        dataScope: { not: 'legacy' },
        OR: [
          { bookingDate: { gte: fromD, lte: toD } },
          { AND: [{ bookingDate: null }, { createdAt: tsRange }] },
        ],
        // the deals these people are on (sale, closer or creator): its own AND, beside the date OR
        ...(people ? { AND: [byUsers(people.userIds)] } : {}),
      },
      orderBy: { createdAt: 'asc' },
    }).catch(reads.emptyOn('deals'));
    const bSaleIds = [...new Set((bookings as any[]).map((b) => b.saleId).filter(Boolean) as string[])];
    const bSales = bSaleIds.length ? await this.prisma.user.findMany({ where: { id: { in: bSaleIds } }, select: { id: true, name: true } }) : [];
    const bSaleMap = new Map(bSales.map((u) => [u.id, u.name]));
    const bAgencyIds = [...new Set((bookings as any[]).map((b) => b.agencyId).filter(Boolean) as string[])];
    const bAgencies = bAgencyIds.length ? await this.prisma.agency.findMany({ where: { id: { in: bAgencyIds } }, select: { id: true, name: true } }) : [];
    const bAgencyMap = new Map(bAgencies.map((a) => [a.id, a.name]));
    const bookingRows: Row[] = (bookings as any[]).map((b) => ({
      createdAt: b.createdAt.toISOString(),
      activityDate: new Date(b.bookingDate ?? b.createdAt).toISOString(),
      employeeName: (b.saleId ? bSaleMap.get(b.saleId) : '') ?? '',
      keyActivity: 'booking',
      subject: [b.projectName, b.unit && `Unit ${b.unit}`].filter(Boolean).join(' · ') || b.bookingNo,
      customer: b.customerName || (b.agencyId ? bAgencyMap.get(b.agencyId) : '') || '',
      contactName: b.customerName || '',
      phone: '',
      note: b.note ?? '',
      activityReport: [b.sellingPrice ? `Price THB ${Number(b.sellingPrice).toLocaleString()}` : '', b.bookingFee ? `Fee THB ${Number(b.bookingFee).toLocaleString()}` : '', b.paymentMethod].filter(Boolean).join(' · '),
      status: b.status,
      tags: [],
    }));

    // Deposits (booking money) — recorded against a lead/agency
    const deposits = await this.prisma.agencyDeposit.findMany({
      where: {
        OR: [
          { depositDate: { gte: fromD, lte: toD } },
          { AND: [{ depositDate: null }, { createdAt: tsRange }] },
        ],
      },
      include: { lead: { select: { agencyName: true } } },
      orderBy: { createdAt: 'asc' },
    }).catch(reads.emptyOn('deposits'));
    // Attribute a deposit to the seller who manages that agency (best effort, by agency name)
    const depAgencyNames = [...new Set((deposits as any[]).map((d) => d.lead?.agencyName).filter(Boolean) as string[])];
    const depAgencies = depAgencyNames.length
      ? await this.prisma.agency.findMany({
          where: { name: { in: depAgencyNames } },
          select: { name: true, assignments: { where: { isActive: true }, select: { employeeId: true, employee: { select: { name: true } } } } },
        })
      : [];
    const depSellerByAgency = new Map(depAgencies.map((a) => [a.name, a.assignments.map((x) => x.employee.name).join(', ')]));
    let depositRows: Row[] = (deposits as any[]).map((d) => ({
      createdAt: d.createdAt.toISOString(),
      activityDate: new Date(d.depositDate ?? d.createdAt).toISOString(),
      employeeName: depSellerByAgency.get(d.lead?.agencyName) ?? '',
      keyActivity: 'deposit',
      subject: d.lead?.agencyName ?? '',
      customer: d.lead?.agencyName ?? '',
      contactName: '',
      phone: '',
      note: d.refundReason ?? '',
      activityReport: [`THB ${Number(d.depositAmount).toLocaleString()}`, d.paymentMethod, d.agreementNo && `Agreement ${d.agreementNo}`].filter(Boolean).join(' · '),
      status: d.depositStatus,
      tags: [],
    }));
    // A scoped reader sees the deposits of the agencies assigned to the people they see. It matched
    // on the seller's NAME inside a joined string before, which let "Ann" read "Anna"'s deposits.
    if (people) {
      const mine = new Set(depAgencies.filter((a) => a.assignments.some((x) => people.employeeIds.includes(x.employeeId))).map((a) => a.name));
      depositRows = depositRows.filter((r) => mine.has(r.subject));
    }

    const rows = [...visitRows, ...apptRows, ...officeRows, ...bookingRows, ...depositRows].sort((x, y) => (x.activityDate < y.activityDate ? -1 : x.activityDate > y.activityDate ? 1 : 0));
    return { from, to, rows, ...reads.status };
  }

  // ── Report 2: Monthly Submission Log ───────────────────────────────────────
  async monthlySubmission(user: RequestUser, year: number, month: number) {
    const rf = await this.roleFilter(user);
    const start = new Date(year, month - 1, 1);
    const end = new Date(year, month, 0); // last day of month

    const plans = await this.prisma.visitPlan.findMany({
      where: { planDate: { gte: start, lte: end }, ...rf },
      include: {
        employee: { select: { id: true, code: true, name: true } },
        report: { select: { id: true, newLeads: true, createdAt: true } },
        checkin: { select: { id: true } },
      },
      orderBy: { planDate: 'asc' },
    });

    type EmpSub = {
      id: string; code: string; name: string;
      planned: number; completed: number; withReport: number; leads: number;
      submissionRate: number;
      dailyLog: { date: string; planned: number; completed: number; submitted: boolean; leads: number }[];
    };

    const empMap = new Map<string, EmpSub>();

    for (const p of plans) {
      const e = p.employee;
      if (!empMap.has(e.id)) {
        empMap.set(e.id, {
          id: e.id, code: e.code, name: e.name,
          planned: 0, completed: 0, withReport: 0, leads: 0,
          submissionRate: 0, dailyLog: [],
        });
      }
      const row = empMap.get(e.id)!;
      row.planned++;
      if (p.status === 'done') row.completed++;
      if (p.report) { row.withReport++; row.leads += p.report.newLeads ?? 0; }

      const dateStr = p.planDate.toISOString().slice(0, 10);
      let day = row.dailyLog.find((d) => d.date === dateStr);
      if (!day) { day = { date: dateStr, planned: 0, completed: 0, submitted: false, leads: 0 }; row.dailyLog.push(day); }
      day.planned++;
      if (p.status === 'done') day.completed++;
      if (p.report) { day.submitted = true; day.leads += p.report.newLeads ?? 0; }
    }

    const rows = [...empMap.values()].map((r) => ({
      ...r,
      submissionRate: r.completed > 0 ? Math.round((r.withReport / r.completed) * 100) : 0,
    }));

    return { year, month, rows };
  }

  // ── Report 4: Agency Activity Report (per-agency comprehensive summary) ───
  async agencyActivity(user: RequestUser, from: string, to: string, employeeId?: string) {
    // The agencies this person may see (owner, 2026-12-10): every agency for a manager, their own and
    // their deals' for everybody else, a team leader's team's too. It listed every agency, with its
    // contacts and the Agency Info Form, to anybody. `employeeId` is honoured only for somebody this
    // person may look at.
    const sight = await this.sight.sightFor(user);
    if (employeeId) assertPersonInSight(sight, employeeId);
    const inSight = agencySightWhere(sight);
    const agencies = await this.prisma.agency.findMany({
      // Current sellers only (2026-12-10). An ended assignment stays in the table with
      // isActive = false, and this report read it as current: a seller who had handed an agency on
      // was still listed against it, and "Assigned to" here disagreed with the agency's own page.
      where: {
        AND: [
          employeeId ? { assignments: { some: { employeeId, isActive: true } } } : {},
          inSight ?? {},
        ],
      },
      // `profileData` stays: nine columns of this report are built out of it, below. Only the file
      // and photo lists go — AGENCY_FILES_OMIT, not AGENCY_BULK_OMIT.
      omit: AGENCY_FILES_OMIT,
      include: {
        assignments: {
          where: { isActive: true },
          include: { employee: { select: { name: true, code: true } } },
          orderBy: { assignedAt: 'asc' },
          take: 5,
        },
        visitPlans: {
          where: { planDate: { gte: new Date(from), lte: new Date(to) } },
          include: {
            employee: { select: { name: true } },
            report: { select: { visitType: true, newLeads: true, interestLevel: true, createdAt: true } },
          },
          orderBy: { planDate: 'desc' },
        },
      },
      orderBy: { name: 'asc' },
    });

    // POSM totals per agency
    const posmRows = await this.prisma.posmTransaction.findMany({
      where: { createdAt: businessRange(from, to) },   // timestamp
      include: {
        posmItem: { select: { name: true, unit: true } },
        visitPlan: { select: { agencyId: true } },
      },
    });
    const posmByAgency = new Map<string, { name: string; qty: number; unit: string }[]>();
    for (const t of posmRows) {
      const aid = t.visitPlan.agencyId;
      if (!posmByAgency.has(aid)) posmByAgency.set(aid, []);
      const list = posmByAgency.get(aid)!;
      const existing = list.find((x) => x.name === t.posmItem.name);
      if (existing) existing.qty += t.quantity;
      else list.push({ name: t.posmItem.name, qty: t.quantity, unit: t.posmItem.unit });
    }

    return agencies.map((a) => {
      const profile = (a.profileData ?? {}) as Record<string, unknown>;
      const completed = a.visitPlans.filter((p) => p.status === 'done');
      const lastPlan = a.visitPlans[0];
      const leads = completed.reduce((s, p) => s + (p.report?.newLeads ?? 0), 0);
      const lastReportPlan = completed.find((p) => p.report);
      const lastReportDate = lastReportPlan?.report?.createdAt?.toISOString().slice(0, 10) ?? null;
      const materials = posmByAgency.get(a.id) ?? [];

      return {
        id: a.id, code: a.code, name: a.name, zone: a.zone, province: a.province,
        grade: a.gradeRelationship,
        assignedTo: a.assignments.map((as) => as.employee.name).join(', '),
        // Contact
        phone: a.phone, email: a.email,
        contactPerson: a.ownerName ?? a.managerName,
        staffCount: profile.staffCount ?? null,
        // Visit stats
        totalVisits: a.visitPlans.length,
        completedVisits: completed.length,
        lastVisitDate: lastPlan?.planDate?.toISOString().slice(0, 10) ?? null,
        lastVisitBy: lastPlan?.employee?.name ?? null,
        lastReportDate,
        leads,
        // From profileData (Agency Info Form)
        bringCustomers: (profile.bringCustomers as string) ?? '',
        lastSaleDate: (profile.lastSaleDate as string) ?? '',
        hadOrientation: (profile.hadOrientation as string) ?? '',
        hasOrganicSocial: (profile.hasOrganicSocial as string) ?? '',
        hasPaidSocial: (profile.hasPaidSocial as string) ?? '',
        organicPlatforms: profile.organicPlatforms ?? null,
        paidPlatforms: profile.paidPlatforms ?? null,
        websiteUrl: a.website ?? '',
        socialProjects: (profile.socialProjects as string[]) ?? [],
        // Materials
        materials,
        totalMaterials: materials.reduce((s, m) => s + m.qty, 0),
        // Remarks
        remark: a.remark ?? '',
      };
    });
  }

  // ── Report 5: Daily Visit Tracker (Employee × Day matrix) ─────────────────
  async dailyTracker(user: RequestUser, year: number, month: number, half: 1 | 2) {
    // Whose rows (owner, 2026-12-10): everybody for a manager, a team leader's team, otherwise self.
    const scope = peopleOf(await this.sight.sightFor(user, { deals: false }));
    const inScope = (id: string) => !scope || scope.employeeIds.includes(id);
    const DAILY_TARGET = 3;
    const startDay = half === 1 ? 1 : 16;
    const endDayNum = half === 1 ? 15 : new Date(year, month, 0).getDate();
    const start = new Date(year, month - 1, startDay);
    const end = new Date(year, month - 1, endDayNum, 23, 59, 59);

    // Holidays in period
    const holidays = await this.prisma.workCalendar.findMany({
      where: { date: { gte: start, lte: end }, isHoliday: true },
      select: { date: true },
    });
    const holidaySet = new Set(holidays.map((h) => h.date.toISOString().slice(0, 10)));

    // Build date list (Mon-Sat, exclude holidays)
    const dates: string[] = [];
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const dow = d.getDay(); // 0=Sun
      const ds = d.toISOString().slice(0, 10);
      if (dow !== 0 && !holidaySet.has(ds)) dates.push(ds);
    }
    const workingDays = dates.length;
    const periodTarget = workingDays * DAILY_TARGET;

    // Completed PHYSICAL visits in period.
    // #reporting-R2 — Daily Visit Tracker counts physical visits toward the visit target; Call/Text
    // (call_appointment) is carved out at the query level so a completed remote contact can never
    // satisfy a physical Visit target. Legacy workflowTemplate=NULL rows are preserved (still counted).
    const plans = await this.prisma.visitPlan.findMany({
      // A scoped reader: the plans of the people they see, or that one of them attended. Wrapped in
      // its own AND, because `physicalVisitWhere()` brings an AND of its own that a spread would replace.
      where: scope
        ? { AND: [
          { planDate: { gte: start, lte: end }, ...physicalVisitWhere() },
          { OR: [{ employeeId: { in: scope.employeeIds } }, { attendees: { some: { employeeId: { in: scope.employeeIds } } } }] },
        ] }
        : { planDate: { gte: start, lte: end }, ...physicalVisitWhere() },
      include: {
        employee: {
          select: { id: true, name: true, code: true, position: true, team: { select: { name: true } } },
        },
        // the owner's 5 October rule: a visit two people attended appears in both their rows
        attendees: {
          select: {
            employeeId: true,
            employee: { select: { id: true, name: true, code: true, team: { select: { name: true } } } },
          },
        },
      },
    });

    type EmpRow = {
      id: string; name: string; code: string; team: string | null;
      daily: Record<string, number>; total: number; target: number;
    };
    const empMap = new Map<string, EmpRow>();

    for (const p of plans) {
      const ds = p.planDate.toISOString().slice(0, 10);
      // The plan's salesperson and everyone else who attended. This grid is a per-person record of
      // who was out on which day, so somebody who spent the day on a colleague's visit belongs in
      // it — they showed as having done nothing before. The daily target is per person and this is
      // not summed into a company figure anywhere, so there is nothing here to double-count.
      const people = [
        { id: p.employee.id, name: p.employee.name, code: p.employee.code, team: (p.employee as any).team?.name ?? null },
        ...(p.attendees ?? [])
          .filter((a) => a.employee && a.employeeId !== p.employeeId)
          .map((a) => ({ id: a.employee!.id, name: a.employee!.name, code: a.employee!.code, team: (a.employee as any).team?.name ?? null })),
      ];
      for (const e of people) {
        if (!inScope(e.id)) continue; // a colleague outside this person's sight who shared the visit
        if (!empMap.has(e.id)) {
          empMap.set(e.id, { id: e.id, name: e.name, code: e.code, team: e.team, daily: {}, total: 0, target: periodTarget });
        }
        const row = empMap.get(e.id)!;
        row.daily[ds] = (row.daily[ds] ?? 0) + 1;
        row.total++;
      }
    }

    // Include all active sales employees (even zero visits) — field-visit positions only, since a
    // zero here means "visited nobody" and an Online Sale was never going to
    const allSales = await this.prisma.employee.findMany({
      where: { isActive: true, position: { in: [...FIELD_VISIT_POSITIONS] as never }, ...(scope ? { id: { in: scope.employeeIds } } : {}) },
      include: { team: { select: { name: true } } },
      orderBy: { name: 'asc' },
    });
    for (const e of allSales) {
      if (!empMap.has(e.id)) {
        empMap.set(e.id, { id: e.id, name: e.name, code: e.code, team: e.team?.name ?? null, daily: {}, total: 0, target: periodTarget });
      }
    }

    const rows = [...empMap.values()].sort((a, b) => b.total - a.total);

    // Grand totals
    const grandDaily: Record<string, number> = {};
    let grandTotal = 0;
    for (const r of rows) {
      for (const [date, cnt] of Object.entries(r.daily)) {
        grandDaily[date] = (grandDaily[date] ?? 0) + cnt;
        grandTotal += cnt;
      }
    }

    return {
      year, month, half, dates, workingDays, dailyTarget: DAILY_TARGET,
      periodTarget, rows,
      grand: { daily: grandDaily, total: grandTotal, target: periodTarget * rows.length },
    };
  }

  // ── Daily tracker: detail for one employee on one day (balloon popover) ──────
  async dailyTrackerDetail(user: RequestUser, employeeId: string, date: string) {
    // One person's visits with their agencies: only somebody this person may look at (owner,
    // 2026-12-10). Refused out loud rather than answered empty, so a cell never reads "no visits"
    // for a reason that is really a permission.
    assertPersonInSight(await this.sight.sightFor(user, { deals: false }), employeeId);
    const day = new Date(date + 'T00:00:00');
    const start = new Date(day); start.setHours(0, 0, 0, 0);
    const end = new Date(day); end.setHours(23, 59, 59, 999);

    // #reporting-R2 — Daily Visit Tracker detail lists physical visits only, matching the carved
    // tracker count (Call/Text carved out; legacy null preserved).
    const plans = await this.prisma.visitPlan.findMany({
      where: { employeeId, planDate: { gte: start, lte: end }, ...physicalVisitWhere() },
      include: {
        agency: { select: { id: true, name: true, code: true, zone: true } },
        report: { select: { ...PLAN_WRITTEN_SELECT.report.select, visitType: true, purposes: true, interestLevel: true, newLeads: true } },
        checkin: { select: { checkinAt: true, checkOutAt: true, durationMinutes: true, distanceMeters: true } },
      },
      orderBy: { planDate: 'asc' },
    });

    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId }, select: { name: true, code: true },
    });

    return {
      employee: employee?.name ?? '',
      date,
      count: plans.length,
      visits: plans.map((p) => ({
        agencyId: p.agency?.id ?? null,
        agencyName: p.agency?.name ?? '',
        agencyCode: p.agency?.code ?? '',
        zone: p.agency?.zone ?? null,
        visitType: p.report?.visitType ?? null,
        purposes: p.report?.purposes ?? [],
        summary: planWritten(p),
        interestLevel: p.report?.interestLevel ?? null,
        newLeads: p.report?.newLeads ?? 0,
        checkinAt: p.checkin?.checkinAt ?? null,
        durationMinutes: p.checkin?.durationMinutes ?? null,
      })),
    };
  }

  // ── Report 6: Seller Performance Dashboard ────────────────────────────────
  async sellerPerformanceDashboard(user: RequestUser, from: string, to: string, visitTarget = 2, ohTarget = 2, callTarget = 7) {
    // Whose work (owner, 2026-12-10). This route is open to closers, and it read every seller, every
    // agency and every closed deal for them as for a manager. A closer now sees themselves, and their
    // team only if they lead one (Team.leaderId); every list below is read through the same people.
    const sight = await this.sight.sightFor(user);
    const scope = peopleOf(sight);
    const E = scope?.employeeIds ?? [];
    const U = scope?.userIds ?? [];
    const agenciesSeen = agencySightWhere(sight);
    const gte = new Date(from);
    const lte = new Date(to);
    // `planDate` and `periodDate` are date-only columns stored at midnight, and `lte` includes
    // their whole day — they keep `gte`/`lte` above. `doneAt`, `visitAt`, `stageChangedAt` and
    // `startedAt` are real timestamps and take the Bangkok instants.
    const tsRange = businessRange(from, to);

    // All sales employees.
    //
    // `userId` matters: this map is keyed by EMPLOYEE id, but a deal records `Booking.saleId`, which
    // is a USER id. Crediting a closed deal without that bridge keys every lookup on the wrong side
    // and shows 0 for everyone — the silent-zero shape this codebase keeps producing.
    const salesEmployees = await this.prisma.employee.findMany({
      where: { position: 'sales', isActive: true, ...(scope ? { id: { in: E } } : {}) },
      select: { id: true, code: true, name: true, userId: true },
      orderBy: { name: 'asc' },
    });
    const empIdByUserId = new Map(
      salesEmployees.filter((e) => e.userId).map((e) => [e.userId!, e.id]),
    );
    const nameByUserId = new Map(
      salesEmployees.filter((e) => e.userId).map((e) => [e.userId!, e.name]),
    );
    const nameByEmpId = new Map(salesEmployees.map((e) => [e.id, e.name]));

    // All visit plans in period.
    //
    // `attendees` matters: the owner decided on 5 October that a visit attended by two people stays
    // ONE visit appearing in TWO people's reports. The rule and its helpers have existed in
    // visit-attendees.rules.ts since then and nothing outside that file ever called them, so every
    // per-person figure here credited only the plan's own salesperson and a manager who joined a
    // visit showed as having done nothing.
    const plans = await this.prisma.visitPlan.findMany({
      where: {
        planDate: { gte, lte },
        ...(scope ? { OR: [{ employeeId: { in: E } }, { attendees: { some: { employeeId: { in: E } } } }] } : {}),
      },
      include: {
        employee: { select: { id: true } },
        agency: { select: { id: true, name: true } },
        report: { select: { visitType: true, newLeads: true } },
        checkin: { select: { id: true } }, // a visit checked in was made (common/activity-progress.ts)
        attendees: { select: { employeeId: true } },
      },
    });

    // Tasks completed in period for call/orientation/customer/holding
    const tasks = await this.prisma.task.findMany({
      where: {
        status: 'done',
        doneAt: tsRange,
        tag: { in: ['call', 'orientation', 'customer', 'followup_hold'] },
        ...(scope ? { assignedToId: { in: E } } : {}),
      },
      select: { assignedToId: true, tag: true },
    });

    // Agency commission (deal values)
    const commissions = await this.prisma.agencyCommission.findMany({
      where: { periodDate: { gte, lte }, ...(agenciesSeen ? { agency: agenciesSeen } : {}) },
      include: { agency: { select: { id: true, name: true, assignments: { select: { employeeId: true, isActive: true, role: true, assignedAt: true, employee: { select: { position: true } } } } } } },
    });

    // Total agencies count
    const totalAgencies = await this.prisma.agency.count({ where: { status: 'active', ...(agenciesSeen ? { AND: [agenciesSeen] } : {}) } });

    // ── the six blocks the page has always asked for and never received ────────────────────────
    //
    // `visitAt`, `stageChangedAt` and `startedAt` are real timestamps, so each range ends at the
    // exclusive next midnight. Ending them at `lte: midnight` drops everything that happened during
    // the last day of the range — the boundary bug already swept out of this file once.
    const wonKeys = (await this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } }))
      .map((s) => s.key);

    const [officeVisits, wonBookings, calls] = await Promise.all([
      this.prisma.officeVisit.findMany({
        where: {
          visitAt: tsRange, deletedAt: null,
          ...(scope ? { OR: [{ saleId: { in: U } }, { saleIds: { hasSome: U } }] } : {}),
        },
        select: { agencyId: true, broughtCustomer: true, saleId: true, saleIds: true },
      }),
      this.prisma.booking.findMany({
        where: {
          deletedAt: null,
          status: { in: wonKeys.length ? wonKeys : ['completed'] },
          stageChangedAt: tsRange,
        },
        take: 3000,
      }).then((rows) => this.dealsInSight(sight, rows)),
      // rows with no `startedAt` carry no time, so they cannot be placed in a period at all
      this.prisma.callHistory.findMany({
        where: { startedAt: tsRange, ...(scope ? { employeeId: { in: E } } : {}) },
        select: { employeeId: true, direction: true, status: true, toNumber: true, fromNumber: true, startedAt: true },
      }),
    ]);

    const agencyIds = [...new Set(officeVisits.map((v) => v.agencyId).filter(Boolean))] as string[];
    const agencyNames = agencyIds.length
      ? await this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } })
      : [];
    const agencyNameById = new Map(agencyNames.map((a) => [a.id, a.name]));

    const agenciesWithCustomers = agencyCustomerRows(
      officeVisits,
      (id) => agencyNameById.get(id),
      (uid) => nameByUserId.get(uid),
    );
    const totalAgencyCustomers = agenciesWithCustomers.reduce((n, a) => n + a.customerCount, 0);

    // Closed deals are read through the sales-list row so this screen, Closed Deals and the sales
    // list all answer "what was sold" from one definition and one valuation.
    const dealUserIds = [...new Set(wonBookings.flatMap((b) => [b.saleId, b.closerId]).filter(Boolean))] as string[];
    const dealAgencyIds = [...new Set(wonBookings.map((b) => b.agencyId).filter(Boolean))] as string[];
    const [dealUsers, dealAgencies] = await Promise.all([
      dealUserIds.length
        ? this.prisma.user.findMany({ where: { id: { in: dealUserIds } }, select: { id: true, name: true } })
        : Promise.resolve([] as { id: string; name: string }[]),
      dealAgencyIds.length
        ? this.prisma.agency.findMany({ where: { id: { in: dealAgencyIds } }, select: { id: true, name: true } })
        : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    const dealNames = {
      user: new Map(dealUsers.map((u) => [u.id, u.name])),
      agency: new Map(dealAgencies.map((a) => [a.id, a.name])),
    };
    const dealRows = wonBookings.map((b) => salesListRow(b as never, dealNames));
    const projectSales = projectSalesRows(dealRows);

    // Build per-seller maps
    const sellerMap = new Map<string, {
      id: string; code: string; name: string;
      visits: number; callText: number; ohCount: number; calls: number; orientation: number; customer: number; holding: number;
      deals: number; dealValue: number; leads: number;
      closedDeals: number; closedValue: number; closedUnits: number;
      agencyCustomers: number;
      agenciesBrought: string[];
    }>(
      salesEmployees.map((e) => [e.id, {
        id: e.id, code: e.code, name: e.name,
        visits: 0, callText: 0, ohCount: 0, calls: 0, orientation: 0, customer: 0, holding: 0,
        deals: 0, dealValue: 0, leads: 0,
        closedDeals: 0, closedValue: 0, closedUnits: 0,
        agencyCustomers: 0,
        agenciesBrought: [],
      }])
    );

    // The company's own figures are counted from DISTINCT PLANS, collected here while the
    // per-person columns are filled. Summing the per-person columns instead would double-count
    // every visit somebody else attended — which is the half of the owner's 5 October rule that is
    // easy to miss: "per-person figures include what you attended; company totals count the plan
    // once, however many people were there."
    const companyPlans = { visits: new Set<string>(), callText: new Set<string>(), oh: new Set<string>() };

    for (const p of plans) {
      // the plan's salesperson plus everyone else recorded as having attended, owner first, never
      // listed twice — `reportsFor` is the rule, not a copy of it
      const people = reportsFor(p.employeeId, p.attendees ?? []);
      const credited = people.map((id) => sellerMap.get(id)).filter(Boolean);
      if (!credited.length) continue;

      // #reporting-R2 — "Total Visits" / visit achievement / perf score count PHYSICAL visits only
      // (Call/Text carved out, legacy null preserved). Call/Text gets its own separate count and does
      // NOT touch the visit target/score. The Task.tag-based `calls` stream below is left untouched.
      const physical = isPhysicalVisitDone(p);
      const callText = isKeyedCallTextDone(p);
      const brought = p.report?.visitType === 'agency_brings_client';
      if (physical) companyPlans.visits.add(p.id);
      if (callText) companyPlans.callText.add(p.id);
      if (brought) companyPlans.oh.add(p.id);

      for (const s of credited) {
        if (physical) s!.visits++;
        if (callText) s!.callText++;
        if (brought) {
          s!.ohCount++;
          if (!s!.agenciesBrought.includes(p.agency.name)) s!.agenciesBrought.push(p.agency.name);
        }
      }

      // New leads stay with the salesperson who recorded them, NOT with everyone who was in the
      // room. A lead is a thing one person entered; crediting it to two people would make the
      // company's lead count depend on how many colleagues came along.
      const owner = sellerMap.get(p.employeeId);
      if (owner) owner.leads += p.report?.newLeads ?? 0;
    }

    for (const tk of tasks) {
      const s = sellerMap.get(tk.assignedToId);
      if (!s) continue;
      if (tk.tag === 'call') s.calls++;
      else if (tk.tag === 'orientation') s.orientation++;
      else if (tk.tag === 'customer') s.customer++;
      else if (tk.tag === 'followup_hold') s.holding++;
    }

    // Office visits the agency brought a customer to, credited to everyone the visit was assigned
    // to — `saleIds`, not `saleId` alone, or the second person on a visit is erased.
    for (const v of officeVisits) {
      if (!broughtACustomer(v)) continue;
      for (const uid of sellerIdsOf(v)) {
        const s = sellerMap.get(empIdByUserId.get(uid) ?? '');
        if (s) s.agencyCustomers++;
      }
    }

    // What each seller actually CLOSED, from the closed-won rows.
    //
    // This is the figure the seller table was missing. The `deals`/`dealValue` pair below is
    // commission POSTED in the period, recorded by hand against an agency — a seller who closed
    // three deals this month shows nothing there unless somebody entered a commission row for their
    // agency AND that agency still lists them as its active assignment. Three conditions, none of
    // them "did they close a deal". Both figures are now returned, each under its own name.
    let unassignedClosedDeals = 0;
    let unassignedClosedValue = 0;
    for (const r of dealRows) {
      const empId = r.sellerId ? empIdByUserId.get(r.sellerId) : undefined;
      const s = empId ? sellerMap.get(empId) : undefined;
      if (s) {
        s.closedDeals++;
        s.closedValue += r.value || 0;
        s.closedUnits += r.units || 0;
      } else {
        // a sale with nobody on the payroll credited: shown, never dropped
        unassignedClosedDeals++;
        unassignedClosedValue += r.value || 0;
      }
    }

    let totalDealValue = 0;
    let totalDeals = 0;
    let unpostedCommissionValue = 0;
    let unpostedCommissionRows = 0;
    for (const c of commissions) {
      // The agency's MAIN seller (owner, 2026-12-22: the main seller gets the commission); it used to
      // be whichever active row came first, which could be a co-seller or a support manager.
      const assignedEmpId = mainSellerId(c.agency.assignments) ?? undefined;
      const s = assignedEmpId ? sellerMap.get(assignedEmpId) : undefined;
      if (s) {
        s.dealValue += Number(c.amount);
        if (c.type === 'commission') s.deals++;
      } else {
        // The agency has no active assignment, or holds someone who is not an active salesperson.
        // This used to vanish: the amount still landed in `totalDealValue`, so the headline card
        // was larger than the sum of the column beneath it with nothing to say why.
        unpostedCommissionValue += Number(c.amount);
        if (c.type === 'commission') unpostedCommissionRows++;
      }
      totalDealValue += Number(c.amount);
      if (c.type === 'commission') totalDeals++;
    }

    const sellers = [...sellerMap.values()].map((s) => {
      const visitAch = visitTarget > 0 ? Math.round((s.visits / visitTarget) * 100) : 0;
      const ohAch = ohTarget > 0 ? Math.round((s.ohCount / ohTarget) * 100) : 0;
      const status = visitAch >= 100 && ohAch >= 100 ? 'Met' : visitAch >= 50 || ohAch >= 50 ? 'Partial' : 'Missed';
      const perfScore = Math.round((visitAch + ohAch) / 200 * 100) / 100;
      return { ...s, visitTarget, ohTarget, callTarget, visitAch, ohAch, status, perfScore };
    });

    // DISTINCT PLANS, not the sum of the columns. These used to be `sellers.reduce(...)`, which was
    // right only while a visit could belong to exactly one person; now that a visit appears in every
    // attendee's figures, summing would report two visits where one happened. `calls` comes from
    // Task rows, which are genuinely one per person, so it still sums.
    const grandVisits = companyPlans.visits.size;
    const grandOh = companyPlans.oh.size;
    const grandCalls = sellers.reduce((s, r) => s + r.calls, 0);
    const grandCallText = companyPlans.callText.size; // #reporting-R2

    return {
      from, to,
      sellers: sellers.sort((a, b) => b.perfScore - a.perfScore),
      totals: {
        totalAgencies, totalDeals, totalDealValue, grandVisits, grandOh, grandCalls, grandCallText,
        totalAgencyCustomers,
        // deals CLOSED in the period — a different question from commission posted, see the basis
        totalClosedDeals: dealRows.length,
        totalClosedValue: dealRows.reduce((n, r) => n + (r.value || 0), 0),
        totalClosedUnits: dealRows.reduce((n, r) => n + (r.units || 0), 0),
        // the parts that belong to nobody on the list, so the columns can be reconciled with the cards
        unassignedClosedDeals, unassignedClosedValue,
        unpostedCommissionRows, unpostedCommissionValue,
      },
      agenciesWithCustomers,
      projectSales,
      agentsBrought: agentsBroughtRows([...sellerMap.values()]),
      callPerformance: callPerformanceRows(calls, (id) => nameByEmpId.get(id)),
      planVsActual: planVsActualRows(plans, (id) => nameByEmpId.get(id)),
      basis: SELLER_DASHBOARD_BASIS,
    };
  }

  /**
   * Sale Status (owner, 2026-10-26): how many agencies each salesperson looks after, and what each
   * of those agencies has actually booked — answered from all three sources at once, because the
   * owner asked to see them side by side rather than pick one.
   *
   * Every counting rule lives in sale-agency-status.rules.ts, where it is written down. This method
   * only reads the rows and hands them over.
   *
   * 2026-12-08 ("not correct data, need to sync"): the CTN column read the events Booking was to push
   * to us. None has ever arrived, so every agency showed 0 rooms and "With a booking" was 0 of 1,000.
   * It now reads the rooms from Booking itself; the stored events are used only where Booking cannot
   * be read. Mango's sales take their agency from our deal on the room, or from the room in Booking.
   */
  async saleAgencyStatus(user: RequestUser, q: { saleId?: string; from?: string; to?: string } = {}) {
    // Every read that can fail goes through the tally, so a short figure says it is short rather
    // than showing a zero. This file's own guard enforces that — it caught the bare swallow I first
    // wrote here, which is exactly the silent zero this report must not produce. (The guard is a
    // text search over this file, so naming the forbidden form in a comment trips it too, which it
    // also did. Hence the words rather than the code.)
    const reads = new ReadTally(this.logger, 'Sale status');
    const isManager = ['admin', 'super_admin', 'manager'].includes(user.role);
    // A salesperson sees their own book and nobody else's. The scope is decided HERE, from the
    // token, never from a `saleId` the page sent — that is the whole of this endpoint's security.
    const ownScope = !isManager ? (user.employeeId ?? '__none__') : null;

    // Everything bounded here is a timestamp, so the whole range is the Bangkok instant pair. One end
    // may be left open. No dates is everything up to now.
    const asked = businessInstants(dayRangeFilter(q.from?.trim() || undefined, q.to?.trim() || undefined, 'The sale status dates'));
    const instants = { gte: asked?.gte ?? new Date(0), lt: asked?.lt ?? new Date(Date.now() + 86_400_000) };
    const within = (at: string | null) => !asked || (!!at && new Date(at) >= instants.gte && new Date(at) < instants.lt);

    const [sellers, assignments, agencies, stages] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          isActive: true,
          // Selling positions: Sale Status is about who owns agencies and what they sold, and an
          // Online Sale can be assigned agencies like anyone else
          position: { in: [...SELLING_POSITIONS] as never },
          ...(ownScope ? { id: ownScope } : {}),
          ...(isManager && q.saleId ? { id: q.saleId } : {}),
        },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.agencyAssignment.findMany({ select: { agencyId: true, employeeId: true, isActive: true } }),
      this.prisma.agency.findMany({ select: { id: true, code: true, name: true, status: true } }),
      this.prisma.dealStage.findMany({ select: { key: true, label: true, isWon: true, isLost: true } }),
    ]);

    const stage = new Map(stages.map((s) => [s.key, s]));
    const agencyIds = new Set(
      assignments.filter((a) => a.isActive && sellers.some((s) => s.id === a.employeeId)).map((a) => a.agencyId),
    );
    const range = { from: q.from?.trim() || null, to: q.to?.trim() || null };
    if (!agencyIds.size) {
      return {
        rows: [], summary: summaryOf([]), basis: SALE_AGENCY_BASIS, range, mangoAvailable: false,
        sources: { booking: { connected: false, error: null as string | null, readAt: null as string | null }, mangoSyncedAt: null as string | null }, ...reads.status,
      };
    }
    const ids = [...agencyIds];

    const [live, deals] = await Promise.all([
      this.rooms.load(instants, reads, { moves: false }),
      this.prisma.booking.findMany({
        where: { agencyId: { in: ids }, deletedAt: null, ...(asked ? { stageChangedAt: instants } : {}) },
        take: 10000,
      }),
    ]);
    const bookingRead = live.booking.connected && !live.booking.error;
    const events = bookingRead
      ? live.taken.filter((r) => r.agencyId && within(r.since))
        .map((r) => ({ agencyId: r.agencyId, project: r.project, roomCode: [r.building, r.room].filter(Boolean).join(' '), toStatus: r.state === 'sold' ? CTN_BOOKED : r.status ?? r.state, occurredAt: r.since ?? new Date(0).toISOString() }))
      : await this.prisma.bookingEvent.findMany({
        // units only: the table also keeps the agencies' own activity, and a quotation for a room
        // that is already booked would replace its status with nothing
        where: { type: 'booking.status_changed', agencyId: { in: ids }, occurredAt: instants },
        select: { agencyId: true, project: true, roomCode: true, toStatus: true, occurredAt: true },
        take: 20000,
      }).catch(reads.emptyOn('the CTN booking events'));

    const names = { user: new Map<string, string>(), agency: new Map<string, string>() };
    const dealRows = deals.map((d) => salesListRow(d as never, names));
    const mango = live.sold.filter((r) => r.agencyId).map((r) => ({
      agencyId: r.agencyId as string, units: r.units, value: r.value ?? 0, at: r.date, cancelled: false,
    }));

    const rows = buildRows({
      sellers,
      agencies: agencies.filter((a) => agencyIds.has(a.id)),
      assignments,
      rooms: roomsByAgency(events as never),
      deals: deals.map((d, i) => ({
        agencyId: d.agencyId,
        status: d.status,
        isWon: !!stage.get(d.status)?.isWon,
        isLost: !!stage.get(d.status)?.isLost,
        value: dealRows[i].value,
        units: dealRows[i].units,
        at: d.stageChangedAt ? new Date(d.stageChangedAt).toISOString() : null,
        stageLabel: stage.get(d.status)?.label ?? d.status,
      })),
      mango,
    });

    return {
      rows,
      summary: summaryOf(rows),
      basis: SALE_AGENCY_BASIS,
      range,
      // Said out loud: with no Mango rows the Mango column is empty for a reason that has nothing
      // to do with these agencies, exactly as on Closed Deals.
      mangoAvailable: live.mangoOn && live.mango.length > 0,
      sources: {
        booking: live.booking, mangoSyncedAt: live.mangoSyncedAt,
        /** Mango sales of the period whose room is on no deal and no agency: they are in no row above. */
        mangoWithoutAgency: live.sold.length - mango.length, mangoSold: live.sold.length,
      },
      ...reads.status,
    };
  }

  /**
   * Per-agency activity for the agencies list (owner, 2026-10-26): who brings customers, who sells.
   *
   * The list was master data only, so neither question could be asked of it. Both answers are read
   * from the existing rules — `broughtACustomer` for a customer, a closed-won `SalesListRow` for a
   * sale — so this page cannot disagree with CRM 360 or Closed Deals.
   */
  async agencyContribution(user: RequestUser, from: string, to: string) {
    // Rows for the agencies this person may see (owner, 2026-12-10), so the list's columns cannot name
    // an agency the list itself does not show them.
    const sight = await this.sight.sightFor(user);
    // `visitAt` and `stageChangedAt` are timestamps; nothing date-only is bounded here.
    const tsRange = businessRange(from, to);

    const wonKeys = (await this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } }))
      .map((s) => s.key);

    const [visits, wonBookings] = await Promise.all([
      this.prisma.officeVisit.findMany({
        where: { visitAt: tsRange, deletedAt: null, agencyId: { not: null } },
        select: { agencyId: true, broughtCustomer: true, visitAt: true },
      }),
      this.prisma.booking.findMany({
        where: {
          deletedAt: null,
          agencyId: { not: null },
          status: { in: wonKeys.length ? wonKeys : ['completed'] },
          stageChangedAt: tsRange,
        },
        take: 5000,
      }),
    ]);

    const seen = await agenciesInSight(this.prisma, sight, [...visits.map((v) => v.agencyId), ...wonBookings.map((b) => b.agencyId)]);
    const mine = <T extends { agencyId: string | null }>(rows: T[]) => rows.filter((r) => !!r.agencyId && seen.has(r.agencyId));
    const names = { user: new Map<string, string>(), agency: new Map<string, string>() };
    return {
      from, to,
      rows: agencyActivityRows(mine(visits), mine(wonBookings).map((b) => salesListRow(b as never, names))),
      basis: AGENCY_ACTIVITY_BASIS,
    };
  }

  /**
   * The three figures every report carries (owner, 2026-10-26): how many customers this period, how
   * many deals closed, how much is on hold.
   *
   * One endpoint, one set of definitions, drawn by one component on every report page. Each page
   * counting for itself is how a manager ends up with two answers to one question, and the rules
   * for all three already existed — this method only reads them.
   */
  async periodSnapshot(from: string, to: string): Promise<PeriodSnapshot> {
    // Every bound here is a TIMESTAMP — `visitAt`, `stageChangedAt`, Mango's `bookDate` (stored as
    // the Bangkok midnight instant) — so all of them take the Bangkok instant pair.
    const tsRange = businessRange(from, to);
    const asOf = new Date();
    const [visits, closed, hold, mango] = await Promise.all([
      this.prisma.officeVisit.findMany({
        where: { visitAt: tsRange, deletedAt: null },
        select: {
          leadId: true, customerName: true, customerPhone: true, customerKind: true,
          agencyId: true, broughtCustomer: true, visitType: true, purpose: true,
        },
      }),
      this.snapshotClosed(tsRange),
      this.snapshotHolding(tsRange),
      this.snapshotMangoFreshness(asOf),
    ]);
    const h = holdingSummary(hold);
    const entered = holdingSummary(hold, tsRange.gte, tsRange.lt).enteredInPeriod;
    return {
      from, to,
      customers: customerTally(visits),
      closed: closed.figure,
      holding: {
        liveNow: h.total,
        holding: h.holding + h.unsorted,
        reservation: h.reservation,
        enteredInPeriod: entered,
        startedInPeriod: entered,
        units: h.units,
        amount: h.value,
        roomsGone: roomsGoneCount(hold),
      },
      freshness: { asOf: asOf.toISOString(), mango },
      basis: PERIOD_SNAPSHOT_BASIS,
    };
  }

  /** When each company of Mango was last read; null when Mango is not connected, or the read fails. */
  private snapshotMangoFreshness(now: Date) {
    if (!mangoConnected()) return Promise.resolve(null);
    return readMangoFreshness(this.prisma, now).catch((e: unknown) => {
      this.logger.warn(`period snapshot: could not read when Mango was last read — ${(e as Error)?.message ?? e}`);
      return null;
    });
  }

  /**
   * Sold in the period (owner, 2026-11-26): Mango's rooms by book date, which is what the sales team
   * counts and what the Mango sales report shows. Agency Care's won deals are the fallback only when
   * Mango is not connected — a figure of 0 while 5 rooms sold is what the owner reported.
   */
  private async snapshotClosed(tsRange: { gte: Date; lt: Date }) {
    if (mangoConnected()) {
      // Only the rows that can be in the period: booked in it, or cancelled in it. Reading the first
      // 20,000 rows of the whole table in no order, as before, would have left out a sale of this week
      // the day the table grew past them, with nothing on the page to say so.
      const stored = await this.prisma.mangoSale.findMany({
        where: { OR: [{ bookDate: tsRange }, { cancelDate: tsRange }] },
      }) as unknown as MangoSaleRow[];
      const t = mangoTotals(stored, 'book', tsRange.gte, tsRange.lt);
      return {
        figure: closedFromMango(t), mango: soldIn(stored, 'book', tsRange.gte, tsRange.lt),
        cancelled: cancelledIn(stored, tsRange.gte, tsRange.lt), deals: [] as never[],
      };
    }
    const wonKeys = (await this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } }))
      .map((s) => s.key);
    const won = await this.prisma.booking.findMany({
      where: { deletedAt: null, status: { in: wonKeys.length ? wonKeys : ['completed'] }, stageChangedAt: tsRange },
      take: 5000,
    });
    const names = { user: new Map<string, string>(), agency: new Map<string, string>() };
    return { figure: closedTally(won.map((b) => salesListRow(b as never, names))), mango: [] as MangoSaleRow[], cancelled: [] as MangoSaleRow[], deals: won };
  }

  /** The deals in the Holding / Reservation column now — the rule CRM 360° reads too. */
  private async snapshotHolding(_tsRange: { gte: Date; lt: Date }, sight?: Sight): Promise<HoldingRow[]> {
    const all = await this.prisma.booking.findMany({
      where: { deletedAt: null, dataScope: { not: 'legacy' }, status: { in: HOLDING_STAGE_KEYS } },
      select: { ...HOLDING_DEAL_SELECT, createdById: true },
      take: 2000,
    });
    // the list behind the figure is a seller's own (owner, 2026-12-10); the figure stays the company's
    const deals = sight ? await this.dealsInSight(sight, all) : all;
    const userIds = [...new Set(deals.flatMap((d) => [d.saleId, d.closerId]).filter(Boolean))] as string[];
    const agencyIds = [...new Set(deals.map((d) => d.agencyId).filter(Boolean))] as string[];
    const leadIds = [...new Set(deals.map((d) => d.leadId).filter(Boolean))] as string[];
    const [users, agencies, leads] = await Promise.all([
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      leadIds.length ? this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, leadType: true } }) : [],
    ]);
    const names = {
      user: new Map(users.map((u) => [u.id, u.name])),
      agency: new Map(agencies.map((a) => [a.id, a.name])),
      leadType: new Map(leads.map((l) => [l.id, l.leadType ?? null])),
      ...(await loadHoldingExtras(this.prisma as never, deals)),
    };
    return sortHoldingRows(deals.map((d) => holdingRow(d, names)).filter((r): r is HoldingRow => !!r));
  }

  /**
   * The records behind one figure of the strip, so a number can be opened (owner, 2026-11-26).
   *
   * Built from the same three readers as the figures, so a list can never hold a different set from
   * the number it was opened from. Mango rows carry buyers' names, so the sold list is given only to
   * the roles that may read Mango sales (`GET /mango-sales`); everyone else still sees the figure.
   */
  async periodSnapshotRows(from: string, to: string, figure: SnapshotFigure, user: RequestUser) {
    const tsRange = businessRange(from, to);
    // Customers and the deals on hold are this person's own (owner, 2026-12-10): theirs, their deals',
    // and a team leader's team's. The figures on the strip stay company-wide - they carry no names.
    const sight = await this.sight.sightFor(user);
    if (figure === 'holding') {
      // as of now, whatever the dates: the moment is sent so the list can say when "now" was
      return { figure, basis: PERIOD_SNAPSHOT_BASIS.holding, asOf: new Date().toISOString(), holding: await this.snapshotHolding(tsRange, sight) };
    }
    if (figure === 'closed') {
      if (!can(user, ADMIN_OR_CLOSER_ROLES)) {
        throw new ForbiddenException('The sold-room list carries buyers’ names and is open to managers and closers');
      }
      const [c, mango] = await Promise.all([this.snapshotClosed(tsRange), this.snapshotMangoFreshness(new Date())]);
      const room = (r: MangoSaleRow, date: Date | null) => ({
        id: `${r.maincode}:${r.docno}`, date, project: r.projectName, building: r.building,
        room: r.room, roomType: r.roomType, customer: r.customerName, seller: r.saleName,
        company: r.maincode, bookNumber: r.bookNumber, contractNumber: r.contractNumber, value: r.netAmount,
      });
      const newest = (d: (x: MangoSaleRow) => Date | null) => (a: MangoSaleRow, b: MangoSaleRow) => new Date(d(b) ?? 0).getTime() - new Date(d(a) ?? 0).getTime();
      return {
        figure,
        basis: PERIOD_SNAPSHOT_BASIS.closed,
        source: c.figure.source,
        mango,
        sold: c.mango.slice().sort(newest((r) => r.bookDate)).map((r) => room(r, r.bookDate)),
        // the "· N cancelled" beside the figure: the rooms Mango cancelled in these dates, by cancel date
        cancelled: c.cancelled.slice().sort(newest((r) => r.cancelDate)).map((r) => room(r, r.cancelDate)),
        deals: c.deals.map((b) => ({ id: b.id, date: b.stageChangedAt, customer: b.customerName, project: b.projectName, room: b.unit, link: `/deals?open=${b.id}` })),
      };
    }
    // customers: one row per person (the figure counts people, not visits), latest visit first; the
    // visits of customers only, by the rule the figure counts with, and only those the viewer may see
    const everyVisit = await this.prisma.officeVisit.findMany({
      where: { visitAt: tsRange, deletedAt: null },
      select: {
        id: true, visitAt: true, leadId: true, customerName: true, customerPhone: true, customerKind: true,
        agencyId: true, broughtCustomer: true, saleId: true, saleIds: true, closerId: true, createdById: true,
        purpose: true, status: true, visitType: true,
        ...OFFICE_VISIT_WRITTEN_SELECT,
      },
      orderBy: { visitAt: 'desc' },
    });
    const visits = customerVisits(await this.dealsInSight(sight, everyVisit));
    const agencyIds = [...new Set(visits.map((v) => v.agencyId).filter(Boolean))] as string[];
    const saleIds = [...new Set(visits.map((v) => v.saleId).filter(Boolean))] as string[];
    const [agencies, users] = await Promise.all([
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      saleIds.length ? this.prisma.user.findMany({ where: { id: { in: saleIds } }, select: { id: true, name: true } }) : [],
    ]);
    const aName = new Map(agencies.map((a) => [a.id, a.name]));
    const uName = new Map(users.map((u) => [u.id, u.name]));
    const people = new Map<string, Record<string, unknown>>();
    visits.forEach((v, i) => {
      const key = customerIdentity(v, i);
      // what was written on each of the person's visits, newest first: the row is the person
      const text = officeVisitWritten(v);
      const report = text ? [{ id: v.id, date: v.visitAt, text }] : [];
      const seen = people.get(key);
      if (seen) { seen.visits = (seen.visits as number) + 1; (seen.reports as typeof report).push(...report); return; }
      people.set(key, {
        id: v.id, date: v.visitAt, customer: v.customerName, leadId: v.leadId,
        kind: v.customerKind ?? null, agencyId: v.agencyId, agency: v.agencyId ? aName.get(v.agencyId) ?? null : null,
        brought: broughtACustomer(v), seller: v.saleId ? uName.get(v.saleId) ?? null : null,
        status: v.status, visits: 1, reports: report, link: `/office-visits?open=${v.id}`,
      });
    });
    return { figure, basis: PERIOD_SNAPSHOT_BASIS.customers, customers: [...people.values()] };
  }

  /**
   * The sales list for One Report (owner, 2026-10-16): who sold which project, which room, for how
   * much, in this period.
   *
   * Read from the SAME rows and the same won stages as Closed Deals, and valued through the same
   * `contractValueOf`, so the two screens cannot disagree about a sale. The shaping and the totals
   * are in `sales-list.rules.ts`, where the basis is also written down for the page to print.
   *
   * `stageChangedAt` is the closing date, and it is a real timestamp — so the range ends at the
   * exclusive next midnight through `dayAfter`, not at `lte: midnight`, which would drop everything
   * closed during the last day of the range.
   */
  async salesList(user: RequestUser, from: string, to: string) {
    // Whose sales (owner, 2026-12-10): a closer is no longer a manager here - the deals they are on,
    // their customers', and their team's if they lead one. Managers unchanged.
    const sight = await this.sight.sightFor(user);
    const wonKeys = (await this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } }))
      .map((s) => s.key);

    const bookings = await this.prisma.booking.findMany({
      where: {
        deletedAt: null,
        status: { in: wonKeys.length ? wonKeys : ['completed'] },
        stageChangedAt: businessRange(from, to),   // timestamp
      },
      orderBy: { stageChangedAt: 'desc' },
      take: 3000,
    }).then((rows) => this.dealsInSight(sight, rows));

    const userIds = [...new Set(bookings.flatMap((b) => [b.saleId, b.closerId]).filter(Boolean))] as string[];
    const agencyIds = [...new Set(bookings.map((b) => b.agencyId).filter(Boolean))] as string[];
    const [users, agencies] = await Promise.all([
      userIds.length
        ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
        : Promise.resolve([] as { id: string; name: string }[]),
      agencyIds.length
        ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } })
        : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    const names = {
      user: new Map(users.map((u) => [u.id, u.name])),
      agency: new Map(agencies.map((a) => [a.id, a.name])),
    };

    const rows = sortSalesList(bookings.map((b) => salesListRow(b as never, names)));
    return {
      from, to,
      rows,
      bySeller: bySeller(rows),
      totals: salesListTotals(rows),
      basis: SALES_LIST_BASIS,
    };
  }
}
