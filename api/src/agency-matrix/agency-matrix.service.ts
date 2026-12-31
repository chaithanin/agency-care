import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { Prisma } from '@prisma/client';
import { markFirstContact } from '../online-sale/first-contact';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { RequestUser } from '../common/current-user.decorator';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { missingAgencyProfile } from '../agency/agency-profile.util';
import { bangkokToday, requireDayUTC } from '../common/day-range';
import { CALL_TEXT_TEMPLATE_KEY, checkCallOrText } from '../common/call-or-text';
import { NO_CALL_OR_TEXT } from '../visit/plan-category.rules';
import { REPORT_ONLY_KEYS, REPORT_ONLY_TYPES, reportOnlyType } from '../common/report-types';
import { notReportOnlyWhere } from '../common/reporting-metrics';
import { FIELD_VISIT_POSITIONS, SUPPORT_MANAGER_POSITIONS } from '../common/positions';
import { readSellerRows, type SellerDbRow } from '../assignment/agency-sellers';
import { WorkVisibilityService, workVisibility } from '../common/work-visibility';
import { onTaskWhere, taskMatrixType } from '../task/task-people.rules';
import { seenBy } from '../task/task-private.rules';
import {
  ACTIVITY_META, ACTIVITY_TYPES, APPOINTMENT_DONE_STATUSES, APPOINTMENT_MARK_NOTE, type ActivityType, apptTypeToMatrix, planActionLetter,
} from './matrix-letters.rules';
import { AgencyOnboardingService } from '../agency-onboarding/agency-onboarding.service';
import { PlanCreatedService } from '../plan-created/plan-created.service';
import {
  HISTORY_CAP, HISTORY_DEFAULT_DAYS, HISTORY_MAX_DAYS, MatrixScope, PlanEvidence, RecordedActivity, TAG_WORDS,
  historyMatches, historyWords, inMatrixScope, matrixTarget, unplannedActivityIds,
} from './agency-matrix.rules';
import { type CellBy, PARTNER_LETTERS, partnerCells, partnersByAgency } from './partner-visits.rules';
import { type FollowTask, type RowInfo, rowStandings } from './row-standing.rules';

/** One cell of the grid: a mark of its own, or a plan, appointment or task shown in its column. */
export interface MatrixCell {
  id: string;
  agencyId: string;
  date: string;
  activityType: string;
  status: string;
  note: string | null;
  reason: string | null;
  purpose: string | null;
  customerName: string | null;
  tags: string[];
  hasPhoto: boolean;
  photoUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  substituteForId: string | null;
  preCheck: unknown;
  recordedAt: Date | null;
  visitPlanId: string | null;
  taskId: string | null;
  /** Done with no plan made before it — see `unplannedActivityIds`. Only a mark of its own can be. */
  unplanned: boolean;
  /**
   * Set only on the agency's OTHER seller's done work (owner, 2026-12-22 — partner-visits.rules.ts):
   * who did it. Such a cell is read-only and has no plan or task id; absent on the seller's own cells.
   */
  by?: CellBy | null;
}

/** The agency columns a row of the grid needs. */
const AGENCY_ROW = {
  id: true, code: true, name: true, phone: true, latitude: true, longitude: true, gradeRelationship: true, isFocus: true, officeType: true,
} as const;

// P/C/L/V/U/B/E/O — ตรงกับ template Excel + saleMark() ใน scheduling. The table lives in
// matrix-letters.rules.ts so the Activity Calendar paints with the same colours; re-exported here.
export { ACTIVITY_TYPES, ACTIVITY_META };
export type { ActivityType };

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// "วันนี้" ตามเวลาไทย (GMT+7) — ใช้ตัดวันของล็อกแก้ไข ไม่ใช้ UTC ไม่งั้นจะล็อกตอน 7 โมงเช้าแทนเที่ยงคืน
// The same value as everywhere else, from one place.
const bkkToday = bangkokToday;

// Appointment.apptType → ช่องใน Matrix: matrix-letters.rules.ts, which the work ledger reads too

// Flags a mark can carry (follow-up needs). Accepts array, JSON string, or comma-separated string.
const ALLOWED_TAGS = ['need_answer', 'need_contract', 'report'];
function parseTags(raw?: string | string[]): string[] | undefined {
  if (raw == null) return undefined;
  let arr: string[];
  if (Array.isArray(raw)) arr = raw;
  else {
    const s = String(raw).trim();
    if (!s) return [];
    if (s.startsWith('[')) { try { arr = JSON.parse(s); } catch { arr = s.split(','); } }
    else arr = s.split(',');
  }
  return [...new Set(arr.map((x) => String(x).trim()).filter((x) => ALLOWED_TAGS.includes(x)))];
}

@Injectable()
export class AgencyMatrixService {
  constructor(
    private prisma: PrismaService,
    private storage: StorageService,
    private realtime: RealtimeGateway,
    private visibility: WorkVisibilityService,
    // History drawer (owner, 2026-12-01). Optional so the specs that build this with fakes keep working.
    @Optional() private audit?: AuditService,
    // The seller's onboardings on their matrix (owner, 2026-12-10). Optional, like the audit above.
    @Optional() private onboarding?: AgencyOnboardingService,
    // A mark that makes a plan tells the people chosen in the Notification Center (2026-12-12). Optional, like the two above.
    @Optional() private planCreated?: PlanCreatedService,
  ) {}

  /**
   * The seller's onboardings, beside the marks rather than among them (owner, 2026-12-10: "what is
   * marked in onboarding needs to show in the agency matrix page also, as the plan of the seller").
   * Kept apart from the cell letters on purpose: it adds no activity type and changes no mark, so the
   * letters stay one concern. An agency of theirs the matrix does not list yet gets its row.
   */
  private async onboardingOf(employeeId: string, dayKeys: string[], agencies: Array<{ id: string } | null>) {
    if (!this.onboarding) return null;
    const got = await this.onboarding.onMatrix(employeeId, dayKeys).catch(() => null);
    if (!got) return null;
    const listed = new Set(agencies.map((a) => a?.id));
    for (const a of got.agencies) if (!listed.has(a.id)) agencies.push(a as never);
    return { rows: got.rows, cells: got.cells };
  }

  /**
   * One History row for a person's own change to the Matrix, against the agency (the Matrix's
   * rows are agency x day x activity; the agency page reads `agency_matrix` by agency id). The
   * appointment sync above already writes its own rows. Fire-and-forget; no photo URL, no GPS.
   */
  private audited(userId: string, action: 'update', agencyId: string, meta: Record<string, unknown>) {
    void this.audit?.log(userId, action, 'agency_matrix', agencyId, { via: 'matrix', ...meta })?.catch(() => {});
  }

  /** คืน N วันปฏิทินต่อเนื่องเริ่มจาก start — แสดงทุกวัน รวมเสาร์-อาทิตย์ + วันหยุด */
  private async workingDays(start: Date, count: number): Promise<string[]> {
    const days: string[] = [];
    const cur = new Date(start);
    for (let i = 0; i < count; i++) {
      days.push(ymd(cur));
      cur.setDate(cur.getDate() + 1);
    }
    return days;
  }

  /**
   * Management (manager, admin, super admin) — everybody's matrix, and the only people who may change
   * a day after it has passed. A closer is NOT here: a closer leads a team and sees that team
   * (`scopeFor`), and the past-day lock holds for them as it does for a seller (owner, 2026-12-09).
   * Decided from the roles alone, the same way `workVisibility` decides the company level.
   */
  private isFullManager(user: RequestUser): boolean {
    return workVisibility(user) === 'company';
  }

  /**
   * The caller's level, own employee and (for a closer) team: the input to every rule in
   * agency-matrix.rules.ts. One place, so reading and writing cannot ask different questions.
   */
  private async scopeFor(user: RequestUser): Promise<MatrixScope> {
    const level = this.isFullManager(user) ? 'company' : await this.visibility.levelFor(user);
    const me = await this.myEmployeeId(user);
    const team = level === 'team' ? await this.visibility.teamEmployeeIds(user) : null;
    return { level, me, team };
  }

  /**
   * May the caller change rows that belong to these employees? Management always may, and is
   * answered without a lookup; anybody else only inside their own scope.
   */
  private async mayTouch(user: RequestUser, ownerEmployeeIds: (string | null | undefined)[]): Promise<boolean> {
    if (this.isFullManager(user)) return true;
    return inMatrixScope(await this.scopeFor(user), ownerEmployeeIds);
  }

  private async meEmployee(user: RequestUser) {
    if (user.employeeId) return this.prisma.employee.findUnique({ where: { id: user.employeeId }, select: { id: true, teamId: true, position: true } });
    const byUser = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true, teamId: true, position: true } });
    if (byUser) return byUser;
    if (user.name?.trim()) return this.prisma.employee.findFirst({ where: { name: { equals: user.name.trim(), mode: 'insensitive' }, isActive: true }, select: { id: true, teamId: true, position: true } });
    return null;
  }

  /** RBAC: รายชื่อเซลที่ผู้ใช้มีสิทธิ์ดู — manager=ทุกคน, closer=ทีมตัวเอง, sale=ตัวเอง */
  async visibleSellers(user: RequestUser) {
    const all = await this.prisma.employee.findMany({
      where: { isActive: true, position: { in: [...FIELD_VISIT_POSITIONS] as never } },
      select: { id: true, name: true, code: true, position: true, teamId: true },
      orderBy: { name: 'asc' },
    });
    /**
     * One shared rule — common/work-visibility.ts.
     *
     * This method used to carry its own copy: position-or-role for "is a closer", then the union of
     * `Team.leaderId` and `Employee.teamId`. It was the WIDEST of the four copies in the codebase,
     * which is why the shared rule was corrected up to match it (#272) rather than this being
     * narrowed down to the shared rule. Nothing here changes behaviour; it stops being a fourth
     * place to keep in step.
     */
    const level = await this.visibility.levelFor(user);
    if (level === 'company') return all;
    const me = await this.meEmployee(user);
    if (!me) return [];
    if (level === 'team') {
      const scope = await this.visibility.teamEmployeeIds(user);
      // No team on the record is not "sees everybody" — fall back to themselves, as before.
      if (!scope) return all.filter((e) => e.id === me.id);
      const ids = new Set(scope);
      return all.filter((e) => ids.has(e.id));
    }
    return all.filter((e) => e.id === me.id); // sale: เฉพาะตัวเอง
  }

  /** หา employee ของผู้ใช้ (ผูกด้วย userId → ถ้าไม่มีลองจับด้วยชื่อ) */
  private async myEmployeeId(user: RequestUser): Promise<string | null> {
    if (user.employeeId) return user.employeeId;
    const byUser = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } });
    if (byUser) return byUser.id;
    // เผื่อ Employee ยังไม่ถูก link userId — จับด้วยชื่อผู้ใช้ (เห็นของตัวเอง)
    if (user.name?.trim()) {
      const byName = await this.prisma.employee.findFirst({
        where: { name: { equals: user.name.trim(), mode: 'insensitive' }, isActive: true },
        select: { id: true },
      });
      if (byName) return byName.id;
    }
    return null;
  }

  /**
   * เลือกเซล default (ที่มี agency) เมื่อ manager ไม่ได้ระบุ — กันหน้าเปล่า
   * A seller's row: a support manager also has rows in agency_assignments but is never a seller
   * (assignment/agency-sellers.rules.ts), so their grid is not the one to open on.
   */
  private async defaultEmployeeId(): Promise<string | null> {
    const a = await this.prisma.agencyAssignment.findFirst({
      where: { isActive: true, employee: { position: { notIn: [...SUPPORT_MANAGER_POSITIONS] } } },
      select: { employeeId: true },
      orderBy: { agency: { name: 'asc' } },
    });
    return a?.employeeId ?? null;
  }

  /**
   * Whose matrix this request reads or writes — every read and every write goes through here.
   *
   * Management may name anybody; a closer anybody on their team; a seller only themselves. A request
   * for somebody outside that is refused with the reason (see `matrixTarget`), and a login with no
   * employee record no longer gets whichever `employeeId` it sent.
   */
  private async resolveEmployeeId(user: RequestUser, requested?: string): Promise<string> {
    // Management naming a seller needs no lookup at all — the rule's first answer, taken early.
    if (this.isFullManager(user) && requested?.trim()) return requested.trim();
    const target = matrixTarget(await this.scopeFor(user), requested);
    if ('employeeId' in target) return target.employeeId;
    if ('refused' in target) throw new ForbiddenException(target.refused);
    const d = await this.defaultEmployeeId();
    if (d) return d;
    throw new BadRequestException('No employee linked to this user; please provide employeeId');
  }

  /** ข้อมูล matrix: วัน + agency (ชื่อ+เบอร์) + marks */
  async getMatrix(user: RequestUser, params: { employeeId?: string; start?: string; days?: number }) {
    // Scope is checked inside: an out-of-scope seller is refused, not swapped for the caller's own
    // matrix (which used to come back under the other person's name in the picker).
    let employeeId = await this.resolveEmployeeId(user, params.employeeId);
    // manager ไม่ได้เลือกเซล + employee ตัวเองไม่มี agency → เด้งไปเซล default (ที่มีร้าน) กันหน้าว่าง
    if (!params.employeeId && this.isFullManager(user)) {
      const cnt = await this.prisma.agencyAssignment.count({ where: { employeeId, isActive: true } });
      if (cnt === 0) {
        const d = await this.defaultEmployeeId();
        if (d) employeeId = d;
      }
    }
    const count = Math.min(Math.max(Number(params.days) || 20, 1), 40);
    // A `?start=` that is not a real day used to reach `workingDays`, where `ymd()` calls
    // `toISOString()` on an Invalid Date — a RangeError, which nothing catches, so the grid answered
    // a bare 500. That is the gap common/invalid-date.filter.ts names as still open: the bad date
    // never reaches Prisma, so the filter that turns those into a 400 never sees it.
    // The default is unchanged (UTC today, not Bangkok today) — which day the grid opens on without
    // a `?start=` is a separate question, and moving it here would shift what everyone sees.
    const start = params.start
      ? requireDayUTC(params.start, 'start')
      : new Date(ymd(new Date()) + 'T00:00:00.000Z');
    const dayKeys = await this.workingDays(start, count);

    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, name: true, code: true, userId: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');

    // agency ที่เซลคนนี้ดูแล (active)
    const assignments = await this.prisma.agencyAssignment.findMany({
      where: { employeeId, isActive: true },
      select: {
        // officeType — โชว์ต่อท้ายเบอร์โทร + สรุปรวมบนหัวตาราง
        agency: { select: AGENCY_ROW },
      },
    });
    const agencies = assignments
      .map((a) => a.agency)
      .filter(Boolean)
      .sort((x, y) => (x!.name || '').localeCompare(y!.name || '', 'th'));

    const from = new Date(dayKeys[0] + 'T00:00:00.000Z');
    const to = new Date(dayKeys[dayKeys.length - 1] + 'T00:00:00.000Z');
    const { cells, taskAgencies, tasks } = await this.cellsFor(user, employee, from, to);
    // The agency's other seller's done work, on the agencies this seller looks after (2026-12-22).
    // An extra: if it cannot be read the grid still opens, with the seller's own cells.
    const partner = await this.partnerCellsFor(employeeId, agencies.map((a) => a!.id), from, to, cells).catch(() => [] as MatrixCell[]);
    // A task given under an agency the seller does not look after still gets its row, so the task is
    // seen - after the seller's own agencies, by name, and marked as not theirs (2026-12-27).
    const listed = new Set(agencies.map((a) => a!.id));
    const toFollow = new Map<string, (typeof taskAgencies)[number]>();
    for (const ag of taskAgencies) if (!listed.has(ag.id) && !toFollow.has(ag.id)) toFollow.set(ag.id, ag);
    agencies.push(...([...toFollow.values()] as never[]));

    const onboarding = await this.onboardingOf(employeeId, dayKeys, agencies);
    // an onboarding the seller runs or took part in can be at an agency that is not theirs, too
    const ownRows = agencies.filter((a) => listed.has(a!.id));
    const notListed = agencies.filter((a) => !listed.has(a!.id)).sort((x, y) => (x!.name || '').localeCompare(y!.name || '', 'th'));
    agencies.splice(0, agencies.length, ...ownRows, ...notListed);
    const onboardingIds = new Set(onboarding?.rows.map((r) => r.agencyId) ?? []);
    const standing = await this.rowStandingsFor(employeeId, agencies.map((a) => a!.id), listed, tasks, onboardingIds);

    return {
      employee,
      onboarding,
      days: dayKeys.map((d) => {
        const dt = new Date(d + 'T00:00:00.000Z');
        return { date: d, dow: dt.getUTCDay(), dom: dt.getUTCDate() };
      }),
      agencies: agencies.map((a) => ({ ...a!, ...standing.get(a!.id) })),
      marks: partner.length ? [...cells, ...partner] : cells,
      meta: ACTIVITY_META,
      // The header's "N activities without a plan" for the days on screen. The seller's own: the
      // other seller's cells are never flagged.
      unplannedCount: cells.filter((c) => c.unplanned).length,
    };
  }

  /**
   * Where each grid row stands for this seller: their own, as co-seller, or not on their list and
   * there only to follow up a task (row-standing.rules.ts). Who looks after each agency is an extra:
   * if it cannot be read, the rows still say which are the seller's own.
   */
  private async rowStandingsFor(
    employeeId: string, agencyIds: string[], listed: ReadonlySet<string>, tasks: (FollowTask & { agencyId: string })[],
    onboarding: ReadonlySet<string>,
  ): Promise<Map<string, RowInfo>> {
    let sellerRows: SellerDbRow[] | null = null;
    let names = new Map<string, string>();
    try {
      sellerRows = await readSellerRows(this.prisma, agencyIds);
      const ids = [...new Set(sellerRows.map((r) => r.employeeId))];
      const people = ids.length
        ? await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
        : [];
      names = new Map(people.map((p) => [p.id, p.name]));
    } catch {
      sellerRows = null;
    }
    return rowStandings({ viewerId: employeeId, agencyIds, listed, sellerRows, names, tasks, onboarding });
  }

  /**
   * The other seller's DONE work on this seller's agencies (owner, 2026-12-22: visits are planned
   * for the main seller only, but a visit by either counts for the agency and shows on the Matrix of
   * both). Their done plans and done marks, drawn read-only with `by` — no plan id, no task id, an id
   * no write path knows — and never where this seller has a cell of their own for that agency, day
   * and letter. Which people and which cells: partner-visits.rules.ts.
   *
   * The grid only. The history search (`history`) stays the seller's own record: who the partner is
   * is today's assignment, and the search reads a year back, long before some pairs existed. A
   * history row opens its day on the grid, where the partner's cells are shown.
   */
  private async partnerCellsFor(
    employeeId: string, agencyIds: string[], from: Date, to: Date, own: MatrixCell[],
  ): Promise<MatrixCell[]> {
    if (!agencyIds.length) return [];
    const partners = partnersByAgency(await readSellerRows(this.prisma, agencyIds), employeeId);
    if (!partners.size) return [];
    const partnerIds = [...new Set([...partners.values()].flat().map((p) => p.employeeId))];
    const partnerAgencyIds = [...partners.keys()];
    const [marks, plans, people] = await Promise.all([
      this.prisma.agencyActivityMark.findMany({
        where: {
          employeeId: { in: partnerIds }, agencyId: { in: partnerAgencyIds }, date: { gte: from, lte: to },
          status: 'done', activityType: { in: [...PARTNER_LETTERS] },
        },
        select: { id: true, agencyId: true, employeeId: true, date: true, activityType: true, status: true, note: true, purpose: true, customerName: true, createdAt: true },
      }),
      this.prisma.visitPlan.findMany({
        where: { employeeId: { in: partnerIds }, agencyId: { in: partnerAgencyIds }, planDate: { gte: from, lte: to }, status: 'done' },
        select: { id: true, agencyId: true, employeeId: true, planDate: true, actionType: true, status: true, workflowTemplate: true, note: true, createdAt: true },
      }),
      this.prisma.employee.findMany({ where: { id: { in: partnerIds } }, select: { id: true, name: true } }),
    ]);
    return partnerCells({
      partners,
      names: new Map(people.map((p) => [p.id, p.name])),
      own,
      marks: marks.map((m) => ({ ...m, date: ymd(m.date) })),
      plans: plans.map((p) => ({ ...p, date: ymd(p.planDate), status: String(p.status) })),
    }).map((c) => ({
      ...c,
      reason: null, tags: [], hasPhoto: false, photoUrl: null, latitude: null, longitude: null,
      substituteForId: null, preCheck: null, visitPlanId: null, taskId: null, unplanned: false,
    }));
  }

  /**
   * Every cell of one seller's matrix between two days: their own marks, then the plans, appointments
   * and tasks shown in a column of their own. Shared by the grid and the history search, so a past
   * activity is found by the same rules that draw it.
   */
  private async cellsFor(
    user: RequestUser, employee: { id: string; userId: string | null }, from: Date, to: Date,
  ): Promise<{ cells: MatrixCell[]; taskAgencies: { id: string; name: string; code: string; phone: string | null }[]; tasks: (FollowTask & { agencyId: string })[] }> {
    const employeeId = employee.id;
    // marks ในช่วง
    const marks = await this.prisma.agencyActivityMark.findMany({
      where: { employeeId, date: { gte: from, lte: to } },
    });

    const out: MatrixCell[] = marks.map((m) => ({
      id: m.id,
      agencyId: m.agencyId,
      date: ymd(m.date),
      activityType: m.activityType,
      status: m.status,
      note: m.note,
      reason: m.reason,
      purpose: m.purpose,
      customerName: m.customerName,
      tags: m.tags ?? [],
      hasPhoto: !!m.photoUrl,
      photoUrl: m.photoUrl,
      latitude: m.latitude,
      longitude: m.longitude,
      substituteForId: m.substituteForId,
      preCheck: m.preCheck ?? null,
      recordedAt: m.createdAt as Date | null,
      // #visit-agency-redesign — the underlying VisitPlan id, so the frontend can OPEN the existing
      // workflow (/visits/:id) when a Plan/Visit cell is clicked instead of creating a duplicate.
      // Filled in below for plan/visit cells; null for other activity types.
      visitPlanId: null as string | null,
      // a task given under the agency (owner, 2026-12-05): the cell opens the task
      taskId: null as string | null,
      unplanned: false,
    }));

    // เชื่อมข้อมูล (อ่าน): แสดง VisitPlan (จาก Sale Plan/Calendar/scheduler) เป็นมาร์คใน matrix ด้วย
    const seen = new Set(out.map((m) => `${m.agencyId}|${m.date}|${m.activityType}`));
    const vps = await this.prisma.visitPlan.findMany({
      where: { employeeId, planDate: { gte: from, lte: to }, status: { not: 'cancelled' } },
      select: { id: true, agencyId: true, planDate: true, actionType: true, status: true, note: true, createdAt: true, workflowTemplate: true },
    });
    // #visit-agency-redesign / #call-text-redesign — map (agency|date|matrixType) → VisitPlan id so a
    // cell can OPEN the existing workflow. Plan/Visit cells are always navigable; a Call (C) cell is
    // navigable ONLY when it's backed by the Call/Text workflow (workflowTemplate=call_appointment) —
    // a plain direct-recorded call (call_followup) keeps its existing dialog behavior, untouched.
    const navPlanIdByKey = new Map<string, string>();
    for (const vp of vps) {
      // a report type with no visit and no call says its own letter (2026-12-08)
      const own = reportOnlyType(vp.workflowTemplate);
      const type = own?.matrix ?? this.visitActionToMatrix(vp.actionType, vp.status);
      const dstr = ymd(vp.planDate);
      const key = `${vp.agencyId}|${dstr}|${type}`;
      const isCallText = vp.workflowTemplate === 'call_appointment';
      const navigable = type === 'plan' || type === 'visit' || (type === 'call' && isCallText) || !!own;
      if (navigable && !navPlanIdByKey.has(key)) navPlanIdByKey.set(key, vp.id);
      // #call-text-redesign — suppress the PREMATURE C cell for a pending Call/Text plan (its P cell
      // represents it until the whole workflow completes; the C ✓ appears only once status=done).
      if (isCallText && vp.status !== 'done') continue;
      if (seen.has(key)) continue; // มีมาร์คชัดเจนอยู่แล้ว ใช้ของ matrix
      seen.add(key);
      out.push({
        id: `vp:${vp.id}`, agencyId: vp.agencyId, date: dstr, activityType: type,
        status: vp.status === 'done' ? 'done' : 'planned',
        note: vp.note, reason: null, purpose: null, customerName: null, tags: [],
        hasPhoto: false, photoUrl: null, latitude: null, longitude: null, substituteForId: null, preCheck: null, recordedAt: vp.createdAt as Date | null,
        visitPlanId: navigable ? vp.id : null, taskId: null, unplanned: false,
      });
    }
    // #visit-agency-fix — a completed Visit Agency VisitPlan re-keys from 'plan' → 'visit' because
    // visitActionToMatrix() is status-driven, which orphans the RETAINED 'plan' mark (its exact-key
    // lookup below misses, so its visitPlanId went null and the P cell fell back to the legacy dialog).
    // Build a status-INDEPENDENT fallback: the canonical visit-family VisitPlan for each agency/date.
    // Visit-family mirrors matchByCanonicalActionType('visit') — actionType NOT in
    // call/visit_us/bring_customer/other — so call_appointment/call_followup (actionType 'call'),
    // visit_us, bring_customer and 'other' are NEVER eligible (Call/Text and other families untouched).
    // `vps` is already scoped to this employeeId + date window + status != cancelled. Deterministic:
    // the OLDEST (createdAt ASC) qualifying plan wins, matching syncVisitPlan()'s own convention.
    const isVisitFamilyAction = (a: string | null | undefined) =>
      !['call', 'visit_us', 'bring_customer', 'other'].includes(a ?? '');
    const visitFamilyByAgencyDate = new Map<string, { id: string; createdAt: number }>();
    // A plan whose type was changed to a report-only type keeps its P mark (2026-12-08): with no visit
    // that day, that is the plan the P cell was made for, and the cell still opens it.
    const retypedByAgencyDate = new Map<string, { id: string; createdAt: number }>();
    for (const vp of vps) {
      const retyped = !!reportOnlyType(vp.workflowTemplate);
      if (!retyped && !isVisitFamilyAction(vp.actionType)) continue;
      const into = retyped ? retypedByAgencyDate : visitFamilyByAgencyDate;
      const k = `${vp.agencyId}|${ymd(vp.planDate)}`;
      const createdAt = (vp.createdAt as Date | null)?.getTime() ?? 0;
      const prev = into.get(k);
      if (!prev || createdAt < prev.createdAt) into.set(k, { id: vp.id, createdAt });
    }

    // Link explicit plan/visit/call marks back to their VisitPlan (synthetic cells already carry it).
    for (const c of out) {
      if (!c.visitPlanId && (c.activityType === 'plan' || c.activityType === 'visit' || c.activityType === 'call')) {
        c.visitPlanId = navPlanIdByKey.get(`${c.agencyId}|${c.date}|${c.activityType}`) ?? null;
      }
      // #visit-agency-fix — status-independent visit-family fallback for a retained plan/visit mark
      // whose backing Visit Agency plan re-keyed on completion. Scoped to plan/visit ONLY (never 'call'
      // → Call/Text stays out of scope); attaches only a genuine visit-family plan, else stays null
      // (genuinely legacy marks keep opening the legacy dialog — never /visits/undefined).
      if (!c.visitPlanId && (c.activityType === 'plan' || c.activityType === 'visit')) {
        c.visitPlanId = visitFamilyByAgencyDate.get(`${c.agencyId}|${c.date}`)?.id ?? null;
      }
      if (!c.visitPlanId && c.activityType === 'plan') {
        c.visitPlanId = retypedByAgencyDate.get(`${c.agencyId}|${c.date}`)?.id ?? null;
      }
    }

    // What planned an agency on a day, for "done without a plan" below. Collected while the cells are
    // built, from the same rows, so the flag and the grid cannot disagree about what was there.
    const plans: PlanEvidence[] = [];
    for (const m of marks) {
      if (m.activityType === 'plan' && m.status !== 'cancelled') plans.push({ agencyId: m.agencyId, date: ymd(m.date), createdAt: m.createdAt });
    }
    // A plan made elsewhere (Sale Plan, My Day, the calendar, a workflow template) is a plan. A plan
    // the Matrix mirrored from a call / Visit Us / Bring Customer / Other mark is not — it is that
    // activity's own record — and it carries neither a template nor a visit-family action.
    for (const vp of vps) {
      if (vp.workflowTemplate || isVisitFamilyAction(vp.actionType)) {
        plans.push({ agencyId: vp.agencyId, date: ymd(vp.planDate), createdAt: vp.createdAt });
      }
    }

    // เชื่อมข้อมูล: Appointment (นัด showroom/site visit) → โผล่ใน Matrix (U=visit us, V=site visit)
    if (employee?.userId) {
      const appts = await this.prisma.appointment.findMany({
        where: {
          OR: [{ saleId: employee.userId }, { closerId: employee.userId }, { createdById: employee.userId }],
          apptDate: { gte: from, lte: to },
          status: { not: 'cancelled' },
          deletedAt: null,
          // gallery appointments (meetingMode set) are not agency planning — never on the Matrix
          meetingMode: null,
          agencyId: { not: null },
        },
        select: { id: true, agencyId: true, apptDate: true, apptType: true, status: true, meetingRoom: true, customerName: true, createdAt: true },
      });
      for (const ap of appts) {
        if (!ap.agencyId) continue;
        const type = apptTypeToMatrix(ap.apptType);
        const dstr = ymd(ap.apptDate);
        // an appointment is a plan for its agency and day, whichever column it lands in
        plans.push({ agencyId: ap.agencyId, date: dstr, createdAt: ap.createdAt });
        const key = `${ap.agencyId}|${dstr}|${type}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          id: `ap:${ap.id}`, agencyId: ap.agencyId, date: dstr, activityType: type,
          status: APPOINTMENT_DONE_STATUSES.includes(ap.status) ? 'done' : 'planned',
          note: `Appointment${ap.meetingRoom ? ' @' + ap.meetingRoom : ''}`, reason: null, purpose: null, customerName: ap.customerName ?? null, tags: [],
          hasPhoto: false, photoUrl: null, latitude: null, longitude: null, substituteForId: null, preCheck: null, recordedAt: ap.createdAt as Date | null,
          visitPlanId: null, taskId: null, unplanned: false,
        });
      }
    }

    // Tasks given under an agency (owner, 2026-12-05: "when we assign task it needs to show in seller
    // calendar schedule and agency matrix as well"), on the matrix of everybody on the task, on its
    // due date. An agency the seller does not look after still gets its row, so the task is seen —
    // the caller adds those rows from `taskAgencies`.
    const seenTasks = await seenBy(this.prisma, user.id);
    const tasks = await Promise.resolve()
      .then(() => this.prisma.task.findMany({
        where: { ...onTaskWhere(employeeId), AND: [seenTasks], agencyId: { not: null }, dueDate: { gte: from, lte: to }, status: { not: 'cancelled' } },
        select: { id: true, agencyId: true, dueDate: true, tag: true, title: true, status: true, customerName: true, createdAt: true, agency: { select: AGENCY_ROW } },
      }))
      .catch(() => [] as never[]);
    const taskAgencies: { id: string; name: string; code: string; phone: string | null }[] = [];
    // what each task asks, for the rows that are on the grid only because of a task (row-standing.rules.ts)
    const taskRows: (FollowTask & { agencyId: string })[] = [];
    for (const tk of tasks) {
      if (!tk.agencyId || !tk.dueDate) continue;
      if (tk.agency) taskAgencies.push(tk.agency);
      const type = taskMatrixType(tk.tag, tk.status === 'done');
      const dstr = ymd(tk.dueDate);
      taskRows.push({ agencyId: tk.agencyId, taskId: tk.id, title: tk.title, dueDate: dstr, customerName: tk.customerName?.trim() || null, done: tk.status === 'done' });
      // a task given for the agency on that day is work somebody planned for the seller
      plans.push({ agencyId: tk.agencyId, date: dstr, createdAt: tk.createdAt });
      const key = `${tk.agencyId}|${dstr}|${type}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: `tk:${tk.id}`, agencyId: tk.agencyId, date: dstr, activityType: type,
        status: tk.status === 'done' ? 'done' : 'planned',
        note: `Task: ${tk.title}`, reason: null, purpose: null, customerName: tk.customerName ?? null, tags: [],
        hasPhoto: false, photoUrl: null, latitude: null, longitude: null, substituteForId: null, preCheck: null, recordedAt: tk.createdAt as Date | null,
        visitPlanId: null, taskId: tk.id, unplanned: false,
      });
    }

    // Done without a plan (owner, 2026-12-09). Only the seller's own marks can be: a cell drawn from a
    // plan, an appointment or a task is planned work by what it is.
    const activities: RecordedActivity[] = marks.map((m) => ({
      id: m.id, agencyId: m.agencyId, date: ymd(m.date), activityType: m.activityType, status: m.status,
      createdAt: m.createdAt, createdDay: bkkToday(m.createdAt), fromAppointment: m.note === APPOINTMENT_MARK_NOTE,
    }));
    const unplanned = unplannedActivityIds(activities, plans);
    for (const c of out) if (unplanned.has(c.id)) c.unplanned = true;

    return { cells: out, taskAgencies, tasks: taskRows };
  }

  /**
   * Search one seller's past activities by agency name, code, phone or any word written on the cell
   * (owner, 2026-12-09: "search box with any key words or agency name finder ... and also be able to
   * search history").
   *
   * The grid shows twenty days; this reads up to a year of the same cells, built by `cellsFor`, so
   * a past activity is found exactly as the grid would draw it — marks, plans, appointments and
   * tasks, with the same "done without a plan" flag. Whose history is decided by the same rule as
   * the grid: a seller searches their own, a closer their team's, management anybody's.
   *
   * The seller's own cells only: the other seller's work that the grid shows beside them
   * (`partnerCellsFor`, 2026-12-22) is not searched here.
   */
  async history(
    user: RequestUser,
    params: { employeeId?: string; q?: string; from?: string; to?: string; unplanned?: string },
  ) {
    const employeeId = await this.resolveEmployeeId(user, params.employeeId);
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, name: true, code: true, userId: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');

    const to = params.to ? requireDayUTC(params.to, 'to') : new Date(bkkToday() + 'T00:00:00.000Z');
    const from = params.from
      ? requireDayUTC(params.from, 'from')
      : new Date(to.getTime() - (HISTORY_DEFAULT_DAYS - 1) * 86400000);
    if (from > to) throw new BadRequestException('"From" must be on or before "to"');
    if ((to.getTime() - from.getTime()) / 86400000 + 1 > HISTORY_MAX_DAYS) {
      throw new BadRequestException(`Search at most ${HISTORY_MAX_DAYS} days at a time`);
    }

    const { cells } = await this.cellsFor(user, employee, from, to);
    const agencyIds = [...new Set(cells.map((c) => c.agencyId))];
    const agencies = agencyIds.length
      ? await this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true, name: true, phone: true } })
      : [];
    const byId = new Map(agencies.map((a) => [a.id, a]));
    const words = historyWords(params.q);
    const onlyUnplanned = params.unplanned === 'true' || params.unplanned === '1';
    const order = (t: string) => ACTIVITY_TYPES.indexOf(t as ActivityType);

    const matched = cells
      .filter((c) => {
        if (onlyUnplanned && !c.unplanned) return false;
        const a = byId.get(c.agencyId);
        return historyMatches([
          a?.name, a?.code, a?.phone, c.note, c.customerName, c.purpose, c.reason,
          ACTIVITY_META[c.activityType as ActivityType]?.label,
          ...c.tags.map((t) => TAG_WORDS[t] ?? t),
        ], words);
      })
      .sort((x, y) => y.date.localeCompare(x.date)
        || (byId.get(x.agencyId)?.name ?? '').localeCompare(byId.get(y.agencyId)?.name ?? '', 'th')
        || order(x.activityType) - order(y.activityType));

    return {
      employee: { id: employee.id, name: employee.name, code: employee.code },
      from: ymd(from),
      to: ymd(to),
      rows: matched.slice(0, HISTORY_CAP).map((c) => ({ ...c, agency: byId.get(c.agencyId) ?? null })),
      total: matched.length,
      // `truncated` says there were more matches than the rows sent; `total` says how many.
      truncated: matched.length > HISTORY_CAP,
      cap: HISTORY_CAP,
      // across the whole window, whatever the words — the same count the grid's header shows
      unplannedCount: cells.filter((c) => c.unplanned).length,
    };
  }

  /** สร้าง/อัปเดต mark 1 ช่อง (พร้อมรูป optional) */
  private static readonly PRE_CHECK_ITEMS: [string, string][] = [
    ['ads', 'Ads'], ['promotion', 'Promotion'], ['openClose', 'Open / Close'],
  ];
  private static readonly PROMO_NOTE_MAX = 500;
  private static readonly PLACE_TYPES = ['office', 'booths'];

  /**
   * ตรวจและเก็บผลการเช็คก่อนวางแผน
   * คืน undefined ถ้าฟอร์มไม่ได้ส่งมาเลย (ให้ผู้เรียกตัดสินว่าจะบล็อกไหม)
   */
  private async buildPreCheck(
    raw?: string,
    files?: Record<string, { buffer: Buffer; originalname: string; mimetype: string } | undefined>,
  ): Promise<Record<string, unknown> | undefined> {
    if (!raw) return undefined;
    let parsed: Record<string, { done?: boolean; photoUrl?: string }>;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new BadRequestException('Invalid pre-plan check data');
    }
    const out: Record<string, any> = {};
    for (const [key, label] of AgencyMatrixService.PRE_CHECK_ITEMS) {
      const item = parsed?.[key];
      if (!item || typeof item.done !== 'boolean') {
        throw new BadRequestException(`Answer the pre-plan check for "${label}" — Yes or No`);
      }
      let photoUrl = item.photoUrl;
      const f = files?.[key];
      if (f) photoUrl = await this.storage.save(f);
      out[key] = { done: item.done, photoUrl: photoUrl ?? null };
    }

    // 1 Ads — ตอบ Yes แล้วต้องระบุว่าเป็นโครงการเราไหม (รูปไม่บังคับ)
    const ads = parsed.ads as { forOurProject?: boolean | null };
    if (out.ads.done) {
      if (typeof ads?.forOurProject !== 'boolean') {
        throw new BadRequestException('Answer "For our project?" for the Ads check');
      }
      out.ads.forOurProject = ads.forOurProject;
    } else {
      out.ads.forOurProject = null;
    }

    // 2 Promotion — ตอบ Yes แล้วต้องมี note หรือรูป อย่างน้อยหนึ่งอย่าง
    const promo = parsed.promotion as { note?: string | null };
    const note = (promo?.note ?? '').toString().trim().slice(0, AgencyMatrixService.PROMO_NOTE_MAX);
    if (out.promotion.done && !note && !out.promotion.photoUrl) {
      throw new BadRequestException('Add a note or attach a photo for the Promotion check');
    }
    out.promotion.note = note || null;

    // 3 Open / Close — ต้องเลือก Office/Booths และแนบรูปเสมอ
    const oc = parsed.openClose as { placeType?: string | null };
    const placeType = (oc?.placeType ?? '').toString();
    if (!AgencyMatrixService.PLACE_TYPES.includes(placeType)) {
      throw new BadRequestException('Choose Office or Booths for the Open / Close check');
    }
    if (!out.openClose.photoUrl) {
      throw new BadRequestException('Attach a photo for the Open / Close check');
    }
    out.openClose.placeType = placeType;

    out.checkedAt = new Date().toISOString();
    return out;
  }

  async upsertMark(
    user: RequestUser,
    body: {
      agencyId: string;
      employeeId?: string;
      date: string;
      activityType: string;
      status?: string;
      note?: string;
      reason?: string;
      purpose?: string;
      customerName?: string;
      tags?: string | string[];
      latitude?: string | number;
      longitude?: string | number;
      substituteForId?: string;
      preCheck?: string;
      workflowTemplate?: string; // #visit-agency-redesign — chosen at the Matrix template selector
      plannedCommunicationType?: string; // call | text, chosen beside the Call / Text template (2026-11-30)
    },
    file?: { buffer: Buffer; originalname: string; mimetype: string },
    preCheckFiles?: Record<string, { buffer: Buffer; originalname: string; mimetype: string } | undefined>,
  ) {
    const employeeId = await this.resolveEmployeeId(user, body.employeeId);
    if (!body.agencyId || !body.date || !body.activityType) {
      throw new BadRequestException('agencyId, date, activityType are required');
    }
    if (!ACTIVITY_TYPES.includes(body.activityType as ActivityType)) {
      throw new BadRequestException('Invalid activityType');
    }
    // Call or text (owner, 2026-11-30). A value that is sent must be 'call' | 'text' and must come
    // with the Call / Text template. Checked before the mark is written, so a refusal leaves nothing.
    const callOrText = checkCallOrText(body.plannedCommunicationType, body.workflowTemplate);
    if (callOrText.error) throw new BadRequestException(callOrText.error);
    // A plan made with the Call / Text template says which of the two (owner, 2026-12-15): the
    // Matrix's template selector always asks, so only a caller that skips it is refused. A mark
    // without a template - a letter, which is its own kind - is not (plan-category.rules.ts).
    if (body.workflowTemplate?.trim() === CALL_TEXT_TEMPLATE_KEY && !callOrText.value) throw new BadRequestException(NO_CALL_OR_TEXT);
    // The day is part of `agencyId_employeeId_date_activityType`, so an unreal day does not fail —
    // it lands the mark on a DIFFERENT day's cell and leaves the clicked one empty. `2026-11-31`
    // was stored as 1 December. Refused here, before the row exists.
    const date = requireDayUTC(body.date, 'date');
    const lat = body.latitude != null && body.latitude !== '' ? Number(body.latitude) : undefined;
    const lng = body.longitude != null && body.longitude !== '' ? Number(body.longitude) : undefined;

    // ล็อกตามวัน (เวลาไทย GMT+7): แก้สถานะได้ตลอดทั้งวันของวันนั้น พอข้ามเที่ยงคืนแล้วแก้ไม่ได้
    // (วันในอนาคต = การวางแผนล่วงหน้า ยังแก้ได้; manager แก้ย้อนหลังได้เพื่อแก้ข้อผิดพลาด)
    // The plain `<` is a STRING comparison, and it is only right because `requireDayUTC` above has
    // already established that `body.date` is a canonical `yyyy-mm-dd`: in that form, and only in
    // that form, lexicographic order is chronological order. Before the parse, `'2026-11-3'` sorted
    // AFTER `'2026-11-03'` and walked straight through this lock.
    // Management only may change a past day; a closer is held to the lock like the team they lead
    // (owner, 2026-12-09) — the old check let every closer rewrite any past day.
    if (body.date < bkkToday() && !this.isFullManager(user)) {
      throw new BadRequestException(
        `${body.date} is already past midnight — a day can only be changed on that day. Ask your manager to change it.`,
      );
    }

    const finalStatus = body.status || 'done';

    // Rule 5 — เดิมบังคับว่าต้องโทร/LINE (C) ก่อน จึงจะติ๊ก Visit Agency (V) ได้
    // ปิดเป็นค่าเริ่มต้นแล้ว: เซลส์ไปเยี่ยม+เช็คอินจริงแล้ว ไม่ควรถูกบล็อกไม่ให้บันทึกผลงาน
    // เปิดกลับได้ด้วย env MATRIX_CALL_FIRST=on
    if (process.env.MATRIX_CALL_FIRST === 'on' && body.activityType === 'visit' && finalStatus === 'done') {
      const call = await this.prisma.agencyActivityMark.findUnique({
        where: { agencyId_employeeId_date_activityType: { agencyId: body.agencyId, employeeId, date, activityType: 'call' } },
        select: { status: true },
      });
      if (call?.status !== 'done') {
        throw new BadRequestException('Please call or LINE to confirm the appointment first (check C first)');
      }
    }

    // ── #5 ทุกกิจกรรม (Plan/Call/LINE/Visit/ฯลฯ) ทำได้ต่อเมื่อข้อมูล agency ครบ ──
    // ใช้กติกาเดียวกับตอนสร้าง agency + ตอนวางแผน. ปิดได้ด้วย AGENCY_PROFILE_REQUIRED=off
    if (process.env.AGENCY_PROFILE_REQUIRED !== 'off') {
      const ag = await this.prisma.agency.findUnique({ where: { id: body.agencyId } });
      const missing = ag ? missingAgencyProfile(ag as never) : [];
      if (missing.length) {
        throw new BadRequestException({
          message: `Please complete Agency Information before creating activities — missing: ${missing.join(', ')}`,
          code: 'AGENCY_PROFILE_INCOMPLETE',
          agencyId: body.agencyId,
          missing,
        });
      }
    }

    // ── ตรวจก่อนวางแผน (P): ADS / Promotion / Open-Close ──
    // ต้องตอบครบ 3 ข้อ ข้อไหนตอบว่า "ทำ" ต้องแนบรูป — ปิดกติกาได้ด้วย MATRIX_PLAN_PRECHECK=off
    // #visit-agency-redesign — the legacy 3-point pre-plan gate predates the template-driven flow.
    // A new plan created from the Matrix template selector always carries a workflowTemplate and
    // intentionally sends no preCheck (its details are owned by the Plan stage now). Skip this
    // obsolete gate whenever a workflowTemplate is present; a legacy plan WITHOUT a template still
    // requires the pre-check. This only decides whether the gate runs — the chosen template is still
    // validated downstream by syncVisitPlan()/the workflow, so an arbitrary template is not trusted.
    let preCheck: Record<string, unknown> | undefined;
    if (body.activityType === 'plan' && !body.workflowTemplate) {
      preCheck = await this.buildPreCheck(body.preCheck, preCheckFiles);
      if (!preCheck && process.env.MATRIX_PLAN_PRECHECK !== 'off') {
        // แก้แผนเดิมที่ตรวจไปแล้ว ไม่ต้องตรวจซ้ำ
        const prev = await this.prisma.agencyActivityMark.findUnique({
          where: {
            agencyId_employeeId_date_activityType: {
              agencyId: body.agencyId, employeeId, date, activityType: 'plan',
            },
          },
          select: { preCheck: true },
        });
        if (!prev?.preCheck) {
          throw new BadRequestException(
            'Complete the pre-plan check first — Ads, Promotion and Open / Close',
          );
        }
      }
    }

    let photoUrl: string | undefined;
    if (file) photoUrl = await this.storage.save(file);

    const tags = parseTags(body.tags);

    const data: Record<string, unknown> = {
      status: body.status || 'done',
      note: body.note ?? undefined,
      reason: body.reason ?? undefined,
      purpose: body.purpose ?? undefined,
      customerName: body.customerName ?? undefined,
      latitude: lat,
      longitude: lng,
      substituteForId: body.substituteForId ?? undefined,
      createdById: user.id,
    };
    if (tags) data.tags = tags;
    if (photoUrl) data.photoUrl = photoUrl;
    if (preCheck) data.preCheck = preCheck;

    const saved = await this.prisma.agencyActivityMark.upsert({
      where: {
        agencyId_employeeId_date_activityType: {
          agencyId: body.agencyId,
          employeeId,
          date,
          activityType: body.activityType,
        },
      },
      create: {
        agencyId: body.agencyId,
        employeeId,
        date,
        activityType: body.activityType,
        ...data,
      },
      update: data,
    });
    // One upsert both creates and edits a cell; the row says which cell and what it now holds.
    this.audited(user.id, 'update', body.agencyId, {
      note: `${ymd(date)} ${body.activityType}: ${String(data.status)}`, date: ymd(date), activityType: body.activityType, status: data.status,
      ...(body.reason ? { reason: body.reason } : {}),
    });
    // เชื่อมข้อมูล: มาร์ค plan/visit/call → sync เป็น VisitPlan (source เดียวกับ Sale Plan/Calendar/Overview)
    // #routine-visit-redesign — body.purpose arrives comma-joined (Matrix's own multi-select
    // chips join into one string, see AgencyMatrixPage.tsx); split it back into VisitPlan.purpose
    // (String[]) instead of dropping it, which is the data-loss bug the gap analysis identified.
    const purposeList = body.purpose ? body.purpose.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
    // #visit-agency-redesign — capture the synced VisitPlan id so the Matrix template-selection
    // flow can navigate the user straight into the workflow's Plan stage (/visits/:id).
    const visitPlanId = await this.syncVisitPlan(body.agencyId, employeeId, date, body.activityType, (data.status as string) || 'done', {
      note: body.note, customerName: body.customerName, reason: body.reason, purpose: purposeList,
      workflowTemplate: body.workflowTemplate,
      plannedCommunicationType: callOrText.value,
      // the person saving the mark enters the plan it makes (2026-12-12)
      createdBy: { id: user.id, name: user.name },
    }).catch(() => null);

    // Rule 4 — 1 วัน/1 agency เป็นได้อย่างเดียว: Visit Agency หรือ Visit Us → ล้างอีกฝั่งอัตโนมัติ
    if (finalStatus === 'done' && (body.activityType === 'visit' || body.activityType === 'visit_us')) {
      const opposite = body.activityType === 'visit' ? 'visit_us' : 'visit';
      await this.clearMatrixCell(body.agencyId, employeeId, date, opposite).catch(() => {});
    }

    // ทำงานตามแผนแล้ว (call/visit เป็น done) → ปิดแผน (P) ของวันเดียวกันให้อัตโนมัติ
    if (finalStatus === 'done' && (body.activityType === 'call' || body.activityType === 'visit')) {
      await this.closePlanForDay(body.agencyId, employeeId, date, body.activityType).catch(() => {});
    }

    // Bring Customer (B) — ลูกค้าที่ agency พามาต้องเข้าฐานลูกค้าด้วย ไม่ใช่จบที่ช่องข้อความ
    if (body.activityType === 'bring_customer' && body.customerName?.trim()) {
      await this.linkBroughtCustomer(body.agencyId, employeeId, body.customerName.trim(), date)
        .catch(() => {});
    }

    this.realtime.emitChange('matrix', { agencyId: body.agencyId, employeeId, date: body.date });
    return { ...saved, visitPlanId };
  }

  /**
   * ล้างช่องหนึ่งใน Matrix ให้หายจริง
   *
   * ต้องเคลียร์ทั้ง mark และ VisitPlan ที่ synth เป็นช่องนั้น — ลบแค่ mark ไม่พอ เพราะ Matrix
   * synth VisitPlan กลับมาโชว์ช่องเดิมอีก (matrix อ่านจาก mark + VisitPlan + Appointment)
   */
  private async clearMatrixCell(agencyId: string, employeeId: string, date: Date, type: 'call' | 'visit' | 'visit_us') {
    await this.prisma.agencyActivityMark.deleteMany({ where: { agencyId, employeeId, date, activityType: type } });
    if (type === 'visit') {
      // actionType 'visit' ใช้ร่วมกับ plan — ถอยเป็น pending (synth กลับเป็น P) แทนการยกเลิกทิ้ง
      // ไม่งั้นจะลบแผนของวันนั้นหายไปด้วย
      // Broadened match (see matchByCanonicalActionType) so a free-text/blank-purpose visit
      // plan reverts too, not just one whose actionType is the literal string 'visit'.
      await this.prisma.visitPlan.updateMany({
        where: { agencyId, employeeId, planDate: date, ...this.matchByCanonicalActionType('visit'), AND: [notReportOnlyWhere()], status: 'done' as never },
        data: { status: 'pending' as never },
      });
    } else {
      // call / visit_us มี actionType ของตัวเอง → cancel ได้เลย (matrix ไม่แสดง cancelled)
      await this.prisma.visitPlan.updateMany({
        where: { agencyId, employeeId, planDate: date, ...this.matchByCanonicalActionType(type), AND: [notReportOnlyWhere()] },
        data: { status: 'cancelled' as never },
      });
    }
  }

  /**
   * Sync สถานะ Appointment → Matrix (P · C · V · U) ให้เห็นลำดับการทำงานของแต่ละ Agency
   *
   * Rule 1 create : สร้างนัด           → P ✓ (C/V/U ว่าง)
   * Rule 2 status : นัดสำเร็จ           → P ✓ C ✓ + (V หรือ U ตาม apptType) ✓
   *                 auto-ติ๊ก C เพราะการมีนัดได้ = ต้องติดต่อนัดมาก่อนอยู่แล้ว
   * Rule 3 edit   : แก้วัน/เวลา/ประเภท → reset เหลือ P ✓ (ต้องโทรยืนยันใหม่)
   * Rule 4        : V กับ U อยู่ด้วยกันไม่ได้ → ตั้งอันหนึ่ง ล้างอีกอัน
   * Rule 6        : Matrix อ่าน mark อยู่แล้ว จึง sync อัตโนมัติทันที
   */
  async syncFromAppointment(
    userId: string,
    appt: { id: string; agencyId: string | null; apptDate: Date; apptType: string; status: string; saleId?: string | null; createdById?: string | null; meetingMode?: string | null },
    action: 'create' | 'edit' | 'status',
  ) {
    const ownerUserId = appt.saleId || appt.createdById;
    // a gallery appointment never writes to the Matrix (and a Direct Customer one has no agency to tick)
    if (!ownerUserId || !appt.agencyId || appt.meetingMode) return;
    const agencyId = appt.agencyId;
    const emp = await this.prisma.employee.findFirst({ where: { userId: ownerUserId }, select: { id: true } });
    if (!emp) return;                       // นัดของคนที่ไม่ใช่พนักงานในระบบ → ไม่มีแถวใน matrix
    const employeeId = emp.id;
    const date = new Date(ymd(appt.apptDate) + 'T00:00:00.000Z');

    const before = await this.prisma.agencyActivityMark.findMany({
      where: { agencyId: agencyId, employeeId, date, activityType: { in: ['plan', 'call', 'visit', 'visit_us'] } },
      select: { activityType: true, status: true },
    });
    const snapshot = (rows: { activityType: string; status: string }[]) =>
      ['plan', 'call', 'visit', 'visit_us'].map((t) => `${ACTIVITY_META[t as ActivityType].code}=${rows.find((r) => r.activityType === t)?.status === 'done' ? '✓' : '-'}`).join(' ');

    const setMark = (activityType: string) => this.prisma.agencyActivityMark.upsert({
      where: { agencyId_employeeId_date_activityType: { agencyId: agencyId, employeeId, date, activityType } },
      create: { agencyId: agencyId, employeeId, date, activityType, status: 'done', note: APPOINTMENT_MARK_NOTE, createdById: userId },
      update: { status: 'done' },
    });
    // ล้างต้อง clear ทั้ง mark + VisitPlan ไม่งั้น matrix synth กลับมาโชว์ใหม่
    const clearCells = (types: ('call' | 'visit' | 'visit_us')[]) =>
      Promise.all(types.map((t) => this.clearMatrixCell(agencyId, employeeId, date, t)));

    if (action === 'create') {
      await setMark('plan');                                   // Rule 1
    } else if (action === 'edit') {
      await clearCells(['call', 'visit', 'visit_us']);         // Rule 3 — แผนใหม่ ต้องโทรยืนยันใหม่
      await setMark('plan');
    } else if (APPOINTMENT_DONE_STATUSES.includes(appt.status)) {
      const actual = apptTypeToMatrix(appt.apptType);           // V / U / C / B ตามประเภทนัด
      await setMark('plan');
      await setMark('call');                                   // Rule 2 — มีนัดได้ = โทรนัดมาแล้ว
      if (actual !== 'call') await setMark(actual);             // นัดแบบ call → C ถูกติ๊กไปแล้ว
      // Rule 4 — V กับ U อยู่ด้วยกันไม่ได้ (B ไม่เกี่ยว ไปคนละช่อง)
      if (actual === 'visit' || actual === 'visit_us') {
        await clearCells([actual === 'visit' ? 'visit_us' : 'visit']);
      }
    } else {
      return;                                                  // สถานะอื่น (pending/confirmed) ไม่เปลี่ยน matrix
    }

    const after = await this.prisma.agencyActivityMark.findMany({
      where: { agencyId: agencyId, employeeId, date, activityType: { in: ['plan', 'call', 'visit', 'visit_us'] } },
      select: { activityType: true, status: true },
    });
    // Audit — ใคร/เมื่อไหร่/จากอะไรเป็นอะไร/นัดไหน เพื่อตรวจย้อนหลังได้
    await this.prisma.auditLog.create({
      data: {
        userId, action: 'update', entity: 'agency_matrix', entityId: agencyId,
        metadata: {
          via: `appointment_${action}`, appointmentId: appt.id, date: ymd(appt.apptDate),
          before: snapshot(before), after: snapshot(after),
          remark: action === 'edit' ? 'Plan edited → reset C/V/U' : action === 'create' ? 'New plan created' : `Appointment completed (${appt.apptType})`,
        } as never,
      },
    }).catch(() => {});
    this.realtime.emitChange('matrix', { agencyId: agencyId, employeeId, date: ymd(appt.apptDate) });
  }

  /**
   * ปิดแผน (P) ของวันนั้นเมื่อมีการบันทึก call/visit จริง — ไม่ต้องให้เซลส์ไปกดปิดเอง
   * visit ใช้ actionType 'visit' ร่วมกับ plan อยู่แล้ว VisitPlan จึงถูกปิดโดย syncVisitPlan
   * ส่วน call ไปคนละ actionType ต้องปิด VisitPlan ของแผนตรงนี้ ไม่งั้นแผนจะค้างและถูกนับเป็น missed
   */
  private async closePlanForDay(agencyId: string, employeeId: string, date: Date, via: 'call' | 'visit') {
    await this.prisma.agencyActivityMark.updateMany({
      where: { agencyId, employeeId, date, activityType: 'plan', status: { not: 'done' } },
      data: { status: 'done' },
    });

    if (via === 'call') {
      const planned = await this.prisma.visitPlan.findFirst({
        where: {
          agencyId, employeeId, planDate: date,
          ...this.matchByCanonicalActionType('visit'),
          AND: [notReportOnlyWhere()],
          status: { in: ['pending', 'waiting_confirmation', 'confirmed', 'on_route'] as never },
        },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      if (planned) {
        await this.prisma.visitPlan.update({ where: { id: planned.id }, data: { status: 'done' as never } });
      }
    }
  }

  // map ประเภท matrix → VisitPlan actionType (เฉพาะที่มีความหมายตรงกัน)
  // matrix activity type → VisitPlan.actionType (mirror ทุกประเภท เพื่อให้ /plans เห็นงานที่สร้างจาก matrix)
  private matrixToVisitAction(type: string): string | null {
    if (type === 'plan' || type === 'visit') return 'visit';
    if (type === 'call') return 'call';
    if (type === 'visit_us' || type === 'bring_customer' || type === 'other') return type;
    return null;
  }

  // VisitPlan.actionType → matrix activity type (ย้อนกลับ เพื่อให้ synthetic mark ลงคอลัมน์ที่ถูก + dedup ได้)
  // the rule itself is in matrix-letters.rules.ts (planActionLetter), shared with the Activity Calendar
  private visitActionToMatrix(actionType: string | null | undefined, status: string): string {
    return planActionLetter(actionType, status);
  }

  // ── Fix (#PHASE2x-matrix-sync-dedup) ──────────────────────────────────────────
  // Bug: syncVisitPlan/closePlanForDay/clearMatrixCell used to look up an existing VisitPlan
  // by an EXACT actionType match. Matrix only ever writes the 4 canonical short values
  // (call/visit_us/bring_customer/other) or 'visit' — but My Day / PlansPage write one of 17
  // free-text "Purpose of Visit" strings (or null, since Purpose is optional in My Day). An
  // exact match on 'visit' therefore never found those rows, so Matrix silently CREATED A
  // SECOND VisitPlan instead of updating the original (duplicate rows, a permanently-stuck
  // synthetic "Plan" cell next to a real "Visit" cell — see Phase 2.5 investigation).
  //
  // Fix: for the 'visit' bucket only, broaden the match to "actionType is null OR anything
  // that isn't one of the other 3 canonical short keywords" — this mirrors visitActionToMatrix()'s
  // OWN read-side fallback exactly, so write and read use the same definition of "a visit-type
  // plan" and a free-text/blank-purpose plan is found and updated in place, never duplicated.
  // 'call'/'visit_us'/'bring_customer'/'other' keep an EXACT match unchanged — those literal
  // strings are only ever written by Matrix's own sync, never by My Day/PlansPage, so there is
  // no free-text mismatch to correct for them, and broadening them would risk matching the
  // wrong plan (e.g. a same-day 'call' plan getting confused with a same-day free-text visit).
  private matchByCanonicalActionType(actionType: string): Prisma.VisitPlanWhereInput {
    if (actionType !== 'visit') return { actionType };
    return { OR: [{ actionType: null }, { actionType: { notIn: ['call', 'visit_us', 'bring_customer', 'other'] } }] };
  }

  /** sync มาร์ค → VisitPlan (find-or-create) เพื่อให้ทุกหน้าเห็นข้อมูลเดียวกัน */
  private async syncVisitPlan(
    agencyId: string, employeeId: string, date: Date, type: string, markStatus: string,
    extra?: {
      note?: string | null; customerName?: string | null; reason?: string | null; purpose?: string[]; workflowTemplate?: string | null; plannedCommunicationType?: string | null;
      /** Who saved the mark: recorded on a plan it makes, and the chosen people are told. Never set by a job. */
      createdBy?: { id: string; name?: string | null } | null;
    },
  ): Promise<string | null> {
    let actionType = this.matrixToVisitAction(type);
    if (!actionType) return null;
    // #call-text-redesign — a Call / Text plan is created from a 'plan' mark (like every guided
    // template) but must live in the Matrix Call (C) column, not Visit (V). Map its VisitPlan
    // actionType to 'call' so visitActionToMatrix()/getMatrix() surface it as a C cell. Only applies
    // when the explicit workflowTemplate is call_appointment — never affects other templates.
    if (type === 'plan' && extra?.workflowTemplate?.trim() === 'call_appointment') actionType = 'call';
    const vstatus = markStatus === 'done' ? 'done' : markStatus === 'cancelled' ? 'cancelled' : 'pending';
    // Carry the sale's note into the VisitPlan so it surfaces in reports (Sale Activity Report reads plan.note)
    // #visit-agency-redesign — the old `[matrix]` placeholder is removed: a blank note stays blank/null,
    // never an artificial string (a Matrix-created plan now gets its notes from the Plan stage instead).
    const markNote = extra?.note?.trim() || undefined;
    // Map the remaining matrix fields onto the plan (customer brought / cancel reason)
    const requestDetails = extra?.customerName?.trim() || undefined;
    const callNote = extra?.reason?.trim() || undefined;
    // #routine-visit-redesign — the selected Purpose values, previously dropped entirely.
    const purpose = extra?.purpose?.length ? extra.purpose : undefined;
    // #visit-agency-redesign — the template chosen at the Matrix selector (only set on create).
    const workflowTemplate = extra?.workflowTemplate?.trim() || undefined;
    // Call or text — already checked by upsertMark against the template; only a Call / Text plan gets it.
    const plannedCommunicationType = workflowTemplate === 'call_appointment' ? extra?.plannedCommunicationType || undefined : undefined;

    const existing = await this.prisma.visitPlan.findFirst({
      where: {
        agencyId, employeeId, planDate: date,
        ...this.matchByCanonicalActionType(actionType),
        // a report-only plan (2026-12-08) is finished by its report, never by a Matrix mark
        AND: [notReportOnlyWhere()],
        // #call-text-redesign — a Call / Text creation must ONLY ever match/reuse an existing
        // Call / Text plan, never touch or convert a direct-recorded call_followup plan (which also
        // has actionType='call'). This keeps call_followup's behavior fully isolated (§15).
        ...(workflowTemplate === 'call_appointment' ? { workflowTemplate: 'call_appointment' } : {}),
        // don't resurrect a cancelled plan — create a fresh one instead, consistent with
        // getMatrix()'s own convention that cancelled plans are excluded (line ~228 above)
        status: { not: 'cancelled' as never },
      },
      // deterministic pick if more than one legitimate plan matches (e.g. two same-day
      // free-text-purpose plans for the same agency) — oldest wins. No existing field
      // disambiguates this case; documented as a residual limitation, not silently resolved.
      orderBy: { createdAt: 'asc' },
    });
    if (existing) {
      // อย่าเปลี่ยนสถานะที่เยี่ยมจริงไปแล้ว (มี checkin) กลับเป็น pending
      const checkedIn = await this.prisma.visitCheckin.findFirst({ where: { visitPlanId: existing.id }, select: { id: true } });
      if (checkedIn && vstatus === 'pending') return existing.id;
      await this.prisma.visitPlan.update({
        where: { id: existing.id },
        data: {
          status: vstatus as never,
          ...(markNote ? { note: markNote } : {}),
          ...(requestDetails ? { requestDetails } : {}),
          ...(callNote ? { callNote } : {}),
          ...(purpose ? { purpose } : {}),
          // only set the template on a plan that doesn't already have one (never overwrite)
          ...(workflowTemplate && !(existing as { workflowTemplate?: string | null }).workflowTemplate ? { workflowTemplate } : {}),
          // the person just chose again on the selector for this same Call / Text plan — the newer choice stands
          ...(plannedCommunicationType ? { plannedCommunicationType } : {}),
        },
      });
      return existing.id;
    }
    // The day already has a report of this letter (an agency that came to us, a customer it brought):
    // the mark belongs to it. Its status is its own report's, and a second plan would count twice.
    if (actionType !== 'visit' && actionType !== 'call') {
      const reported = await this.prisma.visitPlan.findFirst({
        where: {
          agencyId, employeeId, planDate: date, actionType, status: { not: 'cancelled' as never },
          workflowTemplate: { in: REPORT_ONLY_KEYS.filter((k) => REPORT_ONLY_TYPES[k].matrix === actionType) },
        },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      if (reported) return reported.id;
    }
    const created = await this.prisma.visitPlan.create({
      data: { agencyId, employeeId, planDate: date, actionType, status: vstatus as never, note: markNote ?? null, requestDetails, callNote, purpose: purpose ?? [], workflowTemplate: workflowTemplate ?? null, plannedCommunicationType: plannedCommunicationType ?? null, createdById: extra?.createdBy?.id ?? null },
    });
    // A plan entered in the Matrix is a plan entered (owner's choice, 2026-12-12), P included. Only a
    // NEW plan is announced - a mark that updates the day's plan is not a new plan. Never awaited.
    if (extra?.createdBy?.id) {
      void this.planCreated?.planned(extra.createdBy, [{
        id: created.id, agencyId, employeeId, planDate: date, actionType,
        workflowTemplate: workflowTemplate ?? null, plannedCommunicationType: plannedCommunicationType ?? null,
      }], { via: 'matrix' });
    }
    return created.id;
  }

  async removeMark(user: RequestUser, id: string) {
    // มาร์คที่ synth มาจาก Appointment (id ขึ้นต้น ap:) → ยกเลิกนัด
    if (id.startsWith('ap:')) {
      const apptId = id.slice(3);
      // This path cancelled ANY appointment for anybody who sent its id. The cell is on the matrix of
      // the appointment's seller, closer or creator, so cancelling it is theirs — or their closer's,
      // or management's — and nobody else's.
      if (!this.isFullManager(user)) {
        const appt = await this.prisma.appointment.findUnique({
          where: { id: apptId }, select: { saleId: true, closerId: true, createdById: true },
        });
        if (!appt) throw new NotFoundException('Item not found');
        const owners = [appt.saleId, appt.closerId, appt.createdById].filter((x): x is string => !!x);
        const emps = owners.length
          ? await this.prisma.employee.findMany({ where: { userId: { in: owners } }, select: { id: true } })
          : [];
        if (!(await this.mayTouch(user, emps.map((e) => e.id)))) {
          throw new ForbiddenException('You do not have permission to cancel this appointment');
        }
      }
      const appt = await this.prisma.appointment.update({ where: { id: apptId }, data: { status: 'cancelled' } }).catch(() => null);
      if (appt) {
        void this.audit?.log(user.id, 'update', 'appointment', appt.id, { via: 'matrix', changes: ['status'], after: { status: 'cancelled' } })?.catch(() => {});
      }
      this.realtime.emitChange('matrix');
      return { ok: true };
    }
    // มาร์คที่ synth มาจาก VisitPlan (id ขึ้นต้น vp:) → ยกเลิก VisitPlan นั้น
    if (id.startsWith('vp:')) {
      const vpId = id.slice(3);
      const vp = await this.prisma.visitPlan.findUnique({ where: { id: vpId }, select: { id: true, employeeId: true, status: true } });
      if (!vp) throw new NotFoundException('Item not found');
      // a seller their own plans, a closer their team's (it was every closer, any plan), management any
      if (!(await this.mayTouch(user, [vp.employeeId]))) {
        throw new BadRequestException('You do not have permission to delete this item');
      }
      await this.prisma.visitPlan.update({ where: { id: vpId }, data: { status: 'cancelled' } });
      void this.audit?.log(user.id, 'update', 'visit_plan', vpId, { via: 'matrix', changes: ['status'], before: { status: vp.status ?? null }, after: { status: 'cancelled' } })?.catch(() => {});
      this.realtime.emitChange('matrix');
      return { ok: true };
    }
    const mark = await this.prisma.agencyActivityMark.findUnique({ where: { id } });
    if (!mark) throw new NotFoundException('Item not found');
    // #call-text-redesign — a CANCELLED Call / Text (call_appointment) C mark must be preserved for
    // history: Sales cannot silently delete it (the cancellation reason stays viewable). Scoped
    // strictly to a cancelled 'call' mark backed by a call_appointment plan — a direct-recorded
    // call_followup cancelled mark is NOT affected and keeps its existing delete behavior.
    // Management only may remove it; a closer is held to it like the team (owner, 2026-12-09).
    if (!this.isFullManager(user) && mark.activityType === 'call' && mark.status === 'cancelled') {
      const ct = await this.prisma.visitPlan.findFirst({
        where: { agencyId: mark.agencyId, employeeId: mark.employeeId, planDate: mark.date, workflowTemplate: 'call_appointment' },
        select: { id: true },
      });
      if (ct) throw new BadRequestException('A cancelled Call / Text cannot be deleted — the cancellation is kept for history.');
    }
    // a seller their own marks, a closer their team's, management any — and only management past midnight
    if (!this.isFullManager(user)) {
      if (!(await this.mayTouch(user, [mark.employeeId]))) {
        throw new BadRequestException('You do not have permission to delete this item');
      }
      // ล็อกเดียวกับการแก้ไข: ข้ามเที่ยงคืน (เวลาไทย) แล้วลบไม่ได้
      if (ymd(mark.date) < bkkToday()) {
        throw new BadRequestException('The date has passed midnight — can only delete within the same day; contact your manager to change it');
      }
    }
    await this.prisma.agencyActivityMark.delete({ where: { id } });
    this.audited(user.id, 'update', mark.agencyId, { note: `removed ${ymd(mark.date)} ${mark.activityType}`, date: ymd(mark.date), activityType: mark.activityType, status: mark.status });
    this.realtime.emitChange('matrix');
    return { ok: true };
  }

  /** อัปเดตเฉพาะ tags (need_answer / need_contract / report) — แก้ได้แม้ mark ถูกล็อก done/cancelled */
  async updateTags(user: RequestUser, id: string, tags: string | string[]) {
    if (id.startsWith('vp:') || id.startsWith('ap:')) {
      throw new BadRequestException('This item is not saved as a mark yet — save it first before tagging');
    }
    const mark = await this.prisma.agencyActivityMark.findUnique({ where: { id }, select: { id: true, employeeId: true, agencyId: true, tags: true, date: true, activityType: true } });
    if (!mark) throw new NotFoundException('Item not found');
    if (!(await this.mayTouch(user, [mark.employeeId]))) {
      throw new BadRequestException('You do not have permission to edit this item');
    }
    const saved = await this.prisma.agencyActivityMark.update({
      where: { id }, data: { tags: parseTags(tags) ?? [] },
    });
    this.audited(user.id, 'update', mark.agencyId, {
      date: mark.date ? ymd(mark.date) : null, activityType: mark.activityType,
      changes: ['tags'], before: { tags: (mark.tags ?? []).join(', ') || null }, after: { tags: (saved.tags ?? []).join(', ') || null },
    });
    this.realtime.emitChange('matrix');
    return saved;
  }

  /** นัดสำรอง: ยกเลิกแผนของ agency เดิม + สร้างแผน (plan) ให้ agency ใหม่ในวันเดียวกัน */
  async substitute(
    user: RequestUser,
    body: { employeeId?: string; date: string; fromAgencyId: string; toAgencyId: string; reason?: string },
  ) {
    const employeeId = await this.resolveEmployeeId(user, body.employeeId);
    if (!body.date || !body.fromAgencyId || !body.toAgencyId) {
      throw new BadRequestException('date, fromAgencyId, toAgencyId are required');
    }
    const date = requireDayUTC(body.date, 'date');

    // 1) มาร์ค plan ของ agency เดิมเป็น cancelled พร้อมเหตุผล
    const cancelled = await this.prisma.agencyActivityMark.upsert({
      where: {
        agencyId_employeeId_date_activityType: {
          agencyId: body.fromAgencyId, employeeId, date, activityType: 'plan',
        },
      },
      create: {
        agencyId: body.fromAgencyId, employeeId, date, activityType: 'plan',
        status: 'cancelled', reason: body.reason || 'Could not book an appointment', createdById: user.id,
      },
      update: { status: 'cancelled', reason: body.reason || 'Could not book an appointment' },
    });

    // 2) สร้างแผน (plan) ให้ agency สำรอง
    const substitute = await this.prisma.agencyActivityMark.upsert({
      where: {
        agencyId_employeeId_date_activityType: {
          agencyId: body.toAgencyId, employeeId, date, activityType: 'plan',
        },
      },
      create: {
        agencyId: body.toAgencyId, employeeId, date, activityType: 'plan',
        status: 'planned', substituteForId: body.fromAgencyId,
        reason: `Substitute`, createdById: user.id,
      },
      update: { status: 'planned', substituteForId: body.fromAgencyId },
    });
    const reason = body.reason || 'Could not book an appointment';
    this.audited(user.id, 'update', body.fromAgencyId, { date: body.date, activityType: 'plan', status: 'cancelled', reason, note: `${body.date} plan cancelled, replaced by a substitute agency` });
    this.audited(user.id, 'update', body.toAgencyId, { date: body.date, activityType: 'plan', status: 'planned', note: `${body.date} plan added as a substitute` });

    return { cancelled, substitute };
  }

  /** เลื่อนแผน (plan) ของ agency ไปวันอื่น — ยกเลิกของวันเดิม + สร้างแผนวันใหม่ (ต้องอยู่ในเดือนเดียวกัน) */
  async reschedulePlan(
    user: RequestUser,
    body: { employeeId?: string; agencyId: string; date: string; toDate: string; reason?: string },
  ) {
    const employeeId = await this.resolveEmployeeId(user, body.employeeId);
    if (!body.agencyId || !body.date || !body.toDate) throw new BadRequestException('agencyId, date, toDate are required');
    // Parsed BEFORE the two rules below, and that order is the fix rather than a tidy-up. The rules
    // were applied to the raw text and the row was written from a separately parsed Date, so the two
    // could disagree: `date=2026-02-01, toDate=2026-02-30` passed "must be after" and passed "same
    // month", then stored 2 MARCH — a move the handler had just refused, with the cancelled row
    // reading "เลื่อนไป 2026-02-30", a day that does not exist. Parsing first makes the text and the
    // stored day the same day, so what the rules checked is what the database got.
    const dOld = requireDayUTC(body.date, 'date');
    const dNew = requireDayUTC(body.toDate, 'toDate');
    if (body.toDate <= body.date) throw new BadRequestException('The new date must be after the original date');
    // เงื่อนไข: ต้องอยู่ภายในเดือนเดียวกัน
    if (body.toDate.slice(0, 7) !== body.date.slice(0, 7)) {
      throw new BadRequestException('Can only reschedule within the same month');
    }
    // ยกเลิกแผนวันเดิม
    const cancelled = await this.prisma.agencyActivityMark.upsert({
      where: { agencyId_employeeId_date_activityType: { agencyId: body.agencyId, employeeId, date: dOld, activityType: 'plan' } },
      create: { agencyId: body.agencyId, employeeId, date: dOld, activityType: 'plan', status: 'cancelled', reason: body.reason || `Moved to ${body.toDate}`, createdById: user.id },
      update: { status: 'cancelled', reason: body.reason || `Moved to ${body.toDate}` },
    });
    // สร้างแผนวันใหม่
    const moved = await this.prisma.agencyActivityMark.upsert({
      where: { agencyId_employeeId_date_activityType: { agencyId: body.agencyId, employeeId, date: dNew, activityType: 'plan' } },
      create: { agencyId: body.agencyId, employeeId, date: dNew, activityType: 'plan', status: 'planned', reason: `Moved from ${body.date}`, createdById: user.id },
      update: { status: 'planned' },
    });
    this.audited(user.id, 'update', body.agencyId, {
      activityType: 'plan', changes: ['date'], before: { date: body.date }, after: { date: body.toDate },
      ...(body.reason ? { reason: body.reason } : {}),
    });
    return { cancelled, moved };
  }

  /**
   * ลูกค้าที่ agency พามา → บันทึกเข้าฐานลูกค้า (CustomerLead)
   * มีชื่อซ้ำกับ agency เดิมอยู่แล้วก็ไม่สร้างซ้ำ แค่เก็บว่ามาอีกครั้ง
   */
  private async linkBroughtCustomer(agencyId: string, employeeId: string, name: string, date: Date) {
    // Match-only (AGENCY-BRING-NOCREATE): if a lead already exists (same name + agency), link/touch
    // it; NEVER auto-create a lead from a Matrix "Bring Customer" mark. Leads are created via Lead
    // Registration only — this mirrors the office-visit walk-in fix.
    const existing = await this.prisma.customerLead.findFirst({
      where: { name: { equals: name, mode: 'insensitive' }, agencyId },
      select: { id: true },
    });
    if (existing) {
      await this.prisma.customerLead.update({
        where: { id: existing.id },
        data: { lastContactedAt: date, ownerIds: { set: [employeeId] } },
      }).catch(() => {});
      // the customer came with the agency: Online Sale's 1-hour target is met if it was still running
      await markFirstContact(this.prisma, existing.id, date);
      return existing.id;
    }
    return null;
  }

}
