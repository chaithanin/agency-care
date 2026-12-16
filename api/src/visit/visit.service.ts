import {
  BadRequestException,
  Logger,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PhotoPhase, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService, UploadFile } from '../storage/storage.service';
import { isPlanExemptPosition, isSupportManagerPosition, FIELD_VISIT_POSITIONS } from '../common/positions';
import { overdueDays } from '../common/overdue-plan';
import { PLAN_WRITTEN_SELECT, planWritten, readPlanConversations } from '../common/written-report';
import { checkCallOrText } from '../common/call-or-text';
import { REPORT_ONLY_KEYS, isReportOnlyType, reportVisitType } from '../common/report-types';
import { RequestUser } from '../common/current-user.decorator';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { CheckinDto, CreatePlanDto, ReportDto, UpdatePlanStatusDto } from './dto/visit.dto';
import { templateFor, isLiveStatus, platformsFor, settleTerminalStatus, isReportGatedTemplate, requiresOutcome, hasShortReport, type TemplateLike } from './visit-workflow.service';
import { isNextAction } from '../common/next-actions';
import { CheckedFollowUp, FollowUpOf, SellerFollowUpService } from '../seller-follow-up/seller-follow-up.service';
import { assertNotOnDayOff } from '../staff-schedule/day-off.guard';
import { dayKey } from '../staff-schedule/day-off.rules';
import { coVisitorIds, normalisePlanItems, planGuidance, spreadPlan, validDay } from './plan-spread.rules';
import { randomUUID } from 'crypto';
import { attendeeCountError, normaliseAttendees } from './visit-attendees.rules';
import { assertPlanRead, isExternalRole, isSelfScoped, isVisitManager, planAccess } from './visit-access';
import { ledEmployeeIdsOf } from './visit-team';
import { progressOf } from '../common/activity-progress';
import { planPurpose } from '../dashboard/plan-rows.rules';
import { bangkokToday, businessDay, dayRangeFilter } from '../common/day-range';
import { NOT_PRIVATE } from '../task/task-private.rules';
import { CustomerSightService } from '../common/customer-sight';
import { NOT_ALLOWED_MESSAGE, NOT_YOUR_TEAM_MESSAGE, WorkVisibilityService } from '../common/work-visibility';
import { PlanCreatedService } from '../plan-created/plan-created.service';

// ระยะทาง 2 พิกัด (เมตร) — Haversine
function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

@Injectable()
export class VisitService {
  private readonly logger = new Logger(VisitService.name);
  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private storage: StorageService,
    private realtime: RealtimeGateway,
    // last, so the specs that build this by hand keep working; Nest itself refuses to start without it
    private followUps?: SellerFollowUpService,
    // "A seller enters a plan" (2026-12-12): after the plan is written, never awaited. Last for the same specs.
    private planCreated?: PlanCreatedService,
  ) {}

  // รัศมี 3 ระดับ: ≤pass ผ่าน, ≤warn แจ้งเตือน, >warn ไม่อนุญาต
  private get passRadius(): number {
    return Number(this.config.get('CHECKIN_PASS_RADIUS_METERS', 100));
  }
  private get warnRadius(): number {
    return Number(this.config.get('CHECKIN_WARN_RADIUS_METERS', 300));
  }

  /** The shared customer sight (common/customer-sight.ts), built lazily: the specs construct this service by hand. */
  private sightSvc?: CustomerSightService;
  private get sights(): CustomerSightService {
    return (this.sightSvc ??= new CustomerSightService(this.prisma, new WorkVisibilityService(this.prisma)));
  }

  /**
   * The employees of the teams this person LEADS (Team.leaderId), themselves included; empty when
   * they lead none. Read through the shared sight so "who is a team leader" has one answer — the
   * closer ROLE alone no longer opens a team (owner, 2026-12-10).
   */
  private async ledEmployeeIds(user: RequestUser, employeeId: string): Promise<string[]> {
    // visit-team.ts: the one way to read it, shared with the files panel and the plan's conversation
    return ledEmployeeIdsOf(this.sights, { ...user, employeeId });
  }

  /**
   * Whose visits a scoped person works on: `null` for management (visit-access.VISIT_MANAGER_ROLES),
   * otherwise themselves — and, for the leader set on a team, that team (owner, 2026-12-10).
   * `me` comes first in `ids`.
   */
  private async visitScope(user: RequestUser): Promise<{ me: string; ids: string[] } | null> {
    if (!isSelfScoped({ role: user.role, employeeId: user.employeeId })) return null;
    const me = (await this.requireEmployee(user.id)).id;
    const led = await this.ledEmployeeIds(user, me);
    return { me, ids: [...new Set([me, ...led])] };
  }

  /** Refuse a named person outside the caller's scope, with the reason. Management may name anybody. */
  private assertInScope(scope: { ids: string[] } | null, employeeId: string) {
    if (scope && !scope.ids.includes(employeeId)) {
      throw new ForbiddenException(scope.ids.length > 1 ? NOT_YOUR_TEAM_MESSAGE : NOT_ALLOWED_MESSAGE);
    }
  }

  // หา employee ของ user ที่ login (เซลส์)
  private async requireEmployee(userId: string) {
    const emp = await this.prisma.employee.findUnique({ where: { userId } });
    if (!emp) throw new ForbiddenException('This account is not linked to a sales employee');
    return emp;
  }

  /**
   * The actor an access decision is made on: the PERMANENT role, plus the employee id the scoped
   * rules compare against.
   *
   * The employee id is resolved from the DATABASE rather than taken from the token. The token
   * declares `employeeId` optional and a user whose link was created after their last sign-in has
   * none in it, so trusting the token alone would refuse them their own visits. It is looked up only
   * when a scoped role actually needs it: management never does, and an admin has commonly no
   * employee record at all — which is exactly how the old `activeRole === 'sales'` path could throw
   * for an admin viewing as sales.
   */
  private async visitActor(user: RequestUser): Promise<{ role: string; employeeId: string | null }> {
    const role = user.role;
    if (isExternalRole(role) || isVisitManager(role)) return { role, employeeId: null };
    const employeeId = user.employeeId || (await this.prisma.employee
      .findFirst({ where: { userId: user.id }, select: { id: true } })
      .catch(() => null))?.id || null;
    return { role, employeeId };
  }

  // manager/admin ทำ check-in/checkout/complete แทนได้ (role switcher เป็น UI-only ใช้ role ถาวรด้วย)
  private isElevated(user: RequestUser): boolean {
    const roles = ['manager', 'admin', 'super_admin'];
    return roles.includes(user.role) || roles.includes(user.activeRole);
  }

  // เขียน audit log (create/update/delete ของแผน) — fire-and-forget, ห้าม throw ให้ธุรกิจพัง
  private async auditPlan(
    userId: string | undefined, action: 'create' | 'update' | 'delete', entityId: string, metadata?: Record<string, unknown>,
  ) {
    // try/catch as well as .catch: a database without the audit table (a test fake, a cold
    // replica) must not turn a visit write into an error, awaited or not (owner, 2026-12-01).
    try {
      await this.prisma.auditLog.create({
        data: { userId, action, entity: 'visit_plan', entityId, metadata: (metadata ?? undefined) as never },
      }).catch(() => {});
    } catch { /* never fail the visit because of its History row */ }
  }

  // ลบแผน — เฉพาะ manager/super_admin/admin หรือ position=agency_support_manager (ลบได้ทั้ง closer/sales)
  async deletePlan(user: RequestUser, id: string) {
    const role = user.role as string;
    let allowed = ['manager', 'super_admin', 'admin'].includes(role);
    if (!allowed) {
      const emp = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { position: true } });
      allowed = isSupportManagerPosition(emp?.position);
    }
    if (!allowed) throw new ForbiddenException('Only Agency Manager and above can delete plans');
    const plan = await this.prisma.visitPlan.findUnique({
      where: { id },
      select: { id: true, agencyId: true, employeeId: true, actionType: true, planDate: true, status: true, agency: { select: { name: true } }, employee: { select: { name: true } } },
    });
    if (!plan) throw new NotFoundException('Plan not found');
    await this.prisma.visitPlan.delete({ where: { id } }); // cascade ลบ checkin/report/photo ด้วย
    await this.auditPlan(user.id, 'delete', id, {
      before: { agency: plan.agency?.name, employee: plan.employee?.name, actionType: plan.actionType, planDate: plan.planDate?.toISOString().slice(0, 10), status: plan.status },
    });
    await this.followUps?.syncPlan(id);
    this.realtime.emitChange('plans', { agencyId: plan.agencyId });
    return { ok: true };
  }

  // ---- Visit Plans ----
  /**
   * Refuse to put work on somebody's day off (AC-07).
   *
   * One query for every date the caller asked for, so a recurring plan over three months costs the
   * same as a single one. It throws rather than skipping the blocked dates: silently creating 11 of
   * 12 plans would look like success and leave a gap nobody is told about.
   */
  private async assertNotOnDayOff(employeeId: string, dates: Date[], employeeName?: string) {
    return assertNotOnDayOff(this.prisma, employeeId, dates, employeeName);
  }

  async createPlan(dto: CreatePlanDto, user: RequestUser) {
    // Someone scoped to their own work can only create a plan for themselves — the submitted
    // employeeId is never trusted for them. A manager may create one for anybody, whatever their
    // role switcher currently says; the leader set on a team, for a member of it (2026-12-10).
    const scope = await this.visitScope(user);
    if (scope && !(dto.employeeId && scope.ids.includes(dto.employeeId))) dto.employeeId = scope.me;
    // Call or text, chosen on the form (owner, 2026-11-30). Checked before anything is read or
    // written: a bad value, or a choice on a plan that is not Call / Text, is the caller's mistake.
    const callOrText = checkCallOrText(dto.plannedCommunicationType, dto.workflowTemplate);
    if (callOrText.error) throw new BadRequestException(callOrText.error);
    const userId = user.id;
    const [agency, employee] = await Promise.all([
      this.prisma.agency.findUnique({ where: { id: dto.agencyId } }),
      this.prisma.employee.findUnique({ where: { id: dto.employeeId } }),
    ]);
    if (!agency) throw new NotFoundException('Agency not found');
    if (!employee) throw new NotFoundException('Employee not found');
    const pendingWarning = await this.checkPendingReports(dto.employeeId); // ⭐ เฟส 2 — เตือน report ค้าง (ไม่บล็อก)

    const baseData = {
      agencyId: dto.agencyId,
      employeeId: dto.employeeId,
      note: dto.note,
      actionType: dto.actionType,
      purpose: dto.purpose ?? [],
      customerType: dto.customerType,
      // #activity-report-time — '' means "no time", stored as null rather than an empty string so
      // the report's "is there a time?" check is one question, not two.
      planTime: dto.planTime?.trim() || null,
      requestDetails: dto.requestDetails,
      priority: dto.priority ?? 'medium',
      isRecurring: dto.isRecurring ?? false,
      recurringFreq: dto.recurringFreq,
      recurringUntil: dto.recurringUntil ? new Date(dto.recurringUntil) : undefined,
      // #PHASE3A — undefined when omitted → Prisma leaves the column untouched (null), same as
      // note/actionType/customerType above; templateFor() keeps inferring exactly as it does today.
      workflowTemplate: dto.workflowTemplate,
      // who entered it (2026-12-12) - the person, even when the plan is for somebody else
      createdById: userId,
      // Omitted by an old client → left null, and the plan reads "Call / Text" as it always has.
      ...(callOrText.value ? { plannedCommunicationType: callOrText.value } : {}),
    };

    if (!dto.isRecurring || !dto.recurringFreq || !dto.recurringUntil) {
      // AC-07 - checked before the write, so a blocked plan leaves nothing behind.
      await this.assertNotOnDayOff(dto.employeeId, [new Date(dto.planDate)], employee.name);
      const plan = await this.prisma.visitPlan.create({
        data: { ...baseData, planDate: new Date(dto.planDate) },
      });
      await this.auditPlan(userId, 'create', plan.id, { after: { agency: agency.name, employee: employee.name, actionType: dto.actionType, planDate: dto.planDate } });
      this.realtime.emitChange('plans', { agencyId: dto.agencyId });
      void this.planCreated?.planned(user, [{ ...plan, agencyName: agency.name, employeeName: employee.name }], { via: 'activity_plan' });
      return { ...plan, pendingWarning };
    }

    // Build recurring dates
    const dates: Date[] = [];
    const until = new Date(dto.recurringUntil);
    let cur = new Date(dto.planDate);
    while (cur <= until) {
      dates.push(new Date(cur));
      if (dto.recurringFreq === 'weekly') cur.setDate(cur.getDate() + 7);
      else cur.setMonth(cur.getMonth() + 1); // monthly
    }

    /**
     * AC-07 - every date in the series is checked, and ONE of them being a day off refuses the whole
     * request. Creating the other eleven would be a silent gap in a recurring plan, which is worse
     * than being told to pick different dates.
     */
    await this.assertNotOnDayOff(dto.employeeId, dates, employee.name);
    const series = await this.prisma.visitPlan.createMany({
      data: dates.map((d) => ({ ...baseData, planDate: d })),
      skipDuplicates: true,
    });
    await this.auditPlan(userId, 'create', dto.agencyId, { after: { agency: agency.name, employee: employee.name, actionType: dto.actionType, recurring: true, count: dates.length } });
    this.realtime.emitChange('plans', { agencyId: dto.agencyId });
    // one message for the whole series, not one per date
    void this.planCreated?.planned(user, dates.map((d) => ({ ...baseData, planDate: d, agencyName: agency.name, employeeName: employee.name })), { via: 'activity_plan', total: series?.count });
    return { created: dates.length, pendingWarning };
  }

  // Bulk create — หลาย agency วันเดียวกัน
  async bulkCreate(dto: {
    agencyIds: string[];
    employeeId: string;
    planDate: string;
    actionType?: string;
    requestDetails?: string;
    priority?: string;
    note?: string;
    /**
     * Per-agency rows: its own day, category and content. When present, this is the plan — the
     * single `planDate` / `agencyIds` shape above is the older "everything on one day" form and is
     * left working exactly as it was.
     */
    items?: unknown[];
    /** Other people who get every one of these plans, as attendees (owner, 2026-12-12). Items shape only. */
    attendeeIds?: unknown;
  }, userId?: string, actorName?: string, user?: RequestUser) {
    // The same rule as one plan (createPlan): somebody scoped to their own work plans for themselves,
    // and a team leader for the team. The bulk routes were open to admin and closer only and asked
    // nothing; since 2026-12-10 a closer is scoped too, and the Agencies page now sends sellers here.
    // Refused rather than quietly re-pointed at the caller: a week of visits for the wrong person is
    // worse than being told. `user` is absent only for callers inside the API.
    if (user && dto.employeeId) this.assertInScope(await this.visitScope(user), dto.employeeId);
    if (dto.items !== undefined) {
      return this.bulkCreateItems({
        employeeId: dto.employeeId, items: dto.items, priority: dto.priority, actionType: dto.actionType,
        requestDetails: dto.requestDetails, attendeeIds: dto.attendeeIds,
      }, userId, actorName);
    }
    if (!dto.agencyIds?.length) return { created: 0 };
    if (!dto.employeeId) throw new BadRequestException('Please select a seller');
    const pendingWarning = await this.checkPendingReports(dto.employeeId); // ⭐ เฟส 2 — เตือน report ค้าง (ไม่บล็อก)
    const dateStr = dto.planDate || (dto as { date?: string }).date;
    const planDate = dateStr ? new Date(dateStr) : new Date(NaN);
    if (isNaN(planDate.getTime())) throw new BadRequestException('Please provide a valid date');
    // AC-07 - one date, many agencies: if the seller is off, none of them are created.
    const who = await this.prisma.employee.findUnique({ where: { id: dto.employeeId }, select: { name: true } }).catch(() => null);
    await this.assertNotOnDayOff(dto.employeeId, [planDate], who?.name ?? undefined);
    const result = await this.prisma.visitPlan.createMany({
      data: dto.agencyIds.map((agencyId) => ({
        agencyId,
        employeeId: dto.employeeId,
        planDate,
        actionType: dto.actionType ?? 'visit',
        requestDetails: dto.requestDetails,
        priority: dto.priority ?? 'medium',
        note: dto.note,
        isRecurring: false,
        createdById: userId ?? null,
      })),
      skipDuplicates: true,
    });
    await this.auditPlan(userId, 'create', dto.employeeId, { after: { employeeId: dto.employeeId, agencyCount: dto.agencyIds.length, planDate: dto.planDate, actionType: dto.actionType ?? 'visit', created: result.count } });
    this.realtime.emitChange('plans', { employeeId: dto.employeeId });
    // a bulk plan is ONE summary to each chosen person
    if (userId) {
      void this.planCreated?.planned({ id: userId, name: actorName }, dto.agencyIds.map((agencyId) => ({
        agencyId, employeeId: dto.employeeId, planDate, actionType: dto.actionType ?? 'visit', employeeName: who?.name,
      })), { via: 'bulk', total: result.count });
    }
    return { created: result.count, pendingWarning };
  }

  /**
   * What laying these agencies out would produce — nothing is written.
   *
   * The days the seller is off come from the same table `assertNotOnDayOff` reads, so the layout
   * shown is the layout the save will accept. If that table cannot be read the layout is still
   * returned, with `offDaysKnown: false`, rather than failing: the save re-checks either way, and
   * the person is told the preview could not account for days off instead of being shown a
   * confident plan that might be refused.
   */
  async previewSpread(dto: { employeeId?: string; startDate?: string; perDay?: number | null; agencyIds?: string[]; skipWeekends?: boolean }, user?: RequestUser) {
    if (!dto.employeeId) throw new BadRequestException('Please select a seller');
    // whose days off may be read: the same people the save would accept
    if (user) this.assertInScope(await this.visitScope(user), dto.employeeId);
    const start = validDay(dto.startDate);
    if (!start) throw new BadRequestException('Choose the first day of the plan');

    let offDays: string[] = [];
    let offDaysKnown = true;
    try {
      const rows = await this.prisma.staffSchedule.findMany({
        where: { employeeId: dto.employeeId, type: 'day_off', date: { gte: new Date(`${start}T00:00:00.000Z`) } },
        select: { date: true }, take: 800,
      });
      offDays = rows.map((r) => dayKey(r.date)).filter(Boolean);
    } catch {
      offDaysKnown = false;
    }

    let layout;
    try {
      layout = spreadPlan({
        agencyIds: dto.agencyIds ?? [], startDay: start,
        // Absent, null or empty is "all on the first day" - not zero, which `Number(null)` would
        // make of it and which is then refused as "must be 1 or more".
        perDay: dto.perDay === undefined || dto.perDay === null || (dto.perDay as unknown) === '' ? null : Number(dto.perDay),
        skipWeekends: !!dto.skipWeekends, offDays,
      });
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }

    // Agencies this seller already has a plan for on the day they would land on. Shown, not
    // removed: the person may well want a second visit, and it is their plan to decide.
    const pairs = layout.days.flatMap((d) => d.agencyIds.map((agencyId) => ({ agencyId, day: d.day })));
    const existing = pairs.length
      ? await this.prisma.visitPlan.findMany({
          where: {
            employeeId: dto.employeeId,
            agencyId: { in: [...new Set(pairs.map((x) => x.agencyId))] },
            planDate: { in: layout.days.map((d) => new Date(`${d.day}T00:00:00.000Z`)) },
            status: { not: 'cancelled' },
          },
          select: { agencyId: true, planDate: true },
        }).catch(() => [])
      : [];
    const alreadyPlanned = existing
      .map((x) => ({ agencyId: x.agencyId, day: dayKey(x.planDate) }))
      .filter((x) => pairs.some((q) => q.agencyId === x.agencyId && q.day === x.day));
    return { ...layout, offDaysKnown, alreadyPlanned };
  }

  /**
   * Create the reviewed layout: one plan per row, each with its own day, category and content.
   *
   * Everything is checked again. The preview is a convenience and may be minutes old; a row that
   * is not a real date fails the WHOLE request with the row named, because a plan for eleven
   * agencies that quietly creates ten is worse than one that says what is wrong.
   */
  private async bulkCreateItems(dto: { employeeId: string; items: unknown[]; priority?: string; actionType?: string; requestDetails?: unknown; attendeeIds?: unknown }, userId?: string, actorName?: string) {
    if (!dto.employeeId) throw new BadRequestException('Please select a seller');
    const { items, problems } = normalisePlanItems(dto.items);
    if (problems.length) throw new BadRequestException(problems.slice(0, 5).join('; '));
    if (!items.length) return { created: 0, skippedExisting: 0, planIds: [] };
    const guidance = planGuidance(dto.requestDetails);
    const along = coVisitorIds(dto.attendeeIds, dto.employeeId);
    if (along.problem) throw new BadRequestException(along.problem);
    if (along.ids.length) {
      // Checked before anything is written: an id that is nobody would fail the attendee rows AFTER
      // the plans exist, and leave a week of visits that one of the two people never sees.
      const known = await this.prisma.employee.findMany({ where: { id: { in: along.ids } }, select: { id: true } });
      if (known.length !== along.ids.length) throw new BadRequestException('Somebody chosen to go along is not on the staff list - choose again');
    }

    const pendingWarning = await this.checkPendingReports(dto.employeeId);
    const who = await this.prisma.employee.findUnique({ where: { id: dto.employeeId }, select: { name: true } }).catch(() => null);
    const dates = [...new Set(items.map((i) => i.planDate))].map((d) => new Date(`${d}T00:00:00.000Z`));
    await this.assertNotOnDayOff(dto.employeeId, dates, who?.name ?? undefined);

    // The same seller, agency and day already planned: skipped and COUNTED. There is no unique
    // constraint on visit plans, so `skipDuplicates` would do nothing here, and pressing Create
    // twice would otherwise double a week of visits.
    const existing = await this.prisma.visitPlan.findMany({
      where: {
        employeeId: dto.employeeId, agencyId: { in: [...new Set(items.map((i) => i.agencyId))] },
        planDate: { in: dates }, status: { not: 'cancelled' },
      },
      select: { agencyId: true, planDate: true },
    });
    const taken = new Set(existing.map((x) => `${x.agencyId}|${dayKey(x.planDate)}`));
    const fresh = items.filter((i) => !taken.has(`${i.agencyId}|${i.planDate}`));

    // The ids are made here so the plans can be named back to the page, which attaches the chosen
    // files to them, and so the people going along are added in the same transaction. `createMany`
    // returns only a count.
    const planIds = fresh.map(() => randomUUID());
    const planRows = fresh.map((i, n) => ({
      id: planIds[n],
      agencyId: i.agencyId,
      employeeId: dto.employeeId,
      planDate: new Date(`${i.planDate}T00:00:00.000Z`),
      actionType: i.actionType ?? dto.actionType ?? 'visit',
      priority: i.priority ?? dto.priority ?? 'medium',
      note: i.note,
      workflowTemplate: i.workflowTemplate,
      ...(i.plannedCommunicationType ? { plannedCommunicationType: i.plannedCommunicationType } : {}),
      ...(guidance ? { requestDetails: guidance } : {}),
      isRecurring: false,
      createdById: userId ?? null,
    }));
    const attendeeRows = planIds.flatMap((visitPlanId) => along.ids.map((employeeId) => ({ visitPlanId, employeeId, addedById: userId ?? null })));
    // One writer, so the plan writers stay countable (call-or-text-at-plan-time.spec.ts).
    const writePlans = () => this.prisma.visitPlan.createMany({ data: planRows });
    let result: { count: number } = { count: 0 };
    if (planRows.length && attendeeRows.length) {
      // both or neither: a plan the other person was meant to share, and does not, is a silent gap
      const [plans] = await this.prisma.$transaction([
        writePlans(),
        this.prisma.visitAttendee.createMany({ data: attendeeRows, skipDuplicates: true }),
      ]);
      result = plans;
    } else if (planRows.length) {
      result = await writePlans();
    }
    await this.auditPlan(userId, 'create', dto.employeeId, {
      after: {
        employeeId: dto.employeeId, agencyCount: items.length, days: dates.length,
        firstDay: items.map((i) => i.planDate).sort()[0], created: result.count, skippedExisting: items.length - fresh.length,
        ...(along.ids.length ? { goingAlong: along.ids } : {}), ...(guidance ? { withGuidance: true } : {}),
      },
    });
    this.realtime.emitChange('plans', { employeeId: dto.employeeId });
    // the people going along see these plans in their own list too
    if (planRows.length) for (const employeeId of along.ids) this.realtime.emitChange('plans', { employeeId });
    // a bulk plan is ONE summary to each chosen person, counting only what was really made
    if (userId && fresh.length) {
      void this.planCreated?.planned({ id: userId, name: actorName }, fresh.map((i) => ({
        agencyId: i.agencyId, employeeId: dto.employeeId, planDate: i.planDate, actionType: i.actionType ?? dto.actionType ?? 'visit',
        workflowTemplate: i.workflowTemplate, plannedCommunicationType: i.plannedCommunicationType, employeeName: who?.name,
      })), { via: 'bulk', total: result.count });
    }
    return { created: result.count, skippedExisting: items.length - fresh.length, planIds, pendingWarning };
  }

  // list ตามช่วงวัน/เซลส์ — admin/manager/closer เห็นหมด, sales เห็นเฉพาะตัวเอง
  async listPlans(user: RequestUser, params: { date?: string; from?: string; to?: string; employeeId?: string; employeeIds?: string[]; actionType?: string; status?: string }) {
    const where: Prisma.VisitPlanWhereInput = {};

    /**
     * Who sees whose plans (owner's decision, 2026-10-05).
     *
     * A salesperson sees their own, and a list of ids cannot widen that.
     *
     * A CLOSER NOW SEES EVERY PLAN, like a manager. Until today a closer was held to their own team
     * unless they named a single person — except the single-person branch never actually applied the
     * team restriction, so the comment there and the behaviour disagreed, and the behaviour was the
     * looser of the two. The owner was asked which was right and answered that closers and managers
     * must see all deals and search any seller's, so the team restriction is gone rather than the
     * leak being closed. This widens what a closer sees; it is deliberate.
     */
    const manyIds = (params.employeeIds ?? []).filter(Boolean);
    // 2026-12-10: the closer role left the managers (visit-access.ts). A scoped person sees their own
    // plans, and the leader set on a team that team's; a list of ids can only pick within that.
    const scope = await this.visitScope(user);

    /**
     * "This person's visits" means the ones they own AND the ones they attended (owner, 2026-10-05).
     *
     * A visit attended by two people is one visit that appears in two people's reports, so asking
     * for a person's plans has to return both kinds. It is a filter on whose list this is, not a
     * count: the same plan can legitimately come back for two different people, and anything adding
     * up a company total counts plans, not rows.
     */
    const ownedOrAttended = (ids: string[]): Prisma.VisitPlanWhereInput => ({
      OR: [
        { employeeId: ids.length === 1 ? ids[0] : { in: ids } },
        { attendees: { some: { employeeId: { in: ids } } } },
      ],
    });

    if (scope) {
      const wanted = params.employeeId ? [params.employeeId] : manyIds;
      const picked = wanted.filter((id) => scope.ids.includes(id));
      Object.assign(where, ownedOrAttended(picked.length ? picked : scope.ids));
    } else if (params.employeeId) {
      Object.assign(where, ownedOrAttended([params.employeeId]));
    } else if (manyIds.length) {
      Object.assign(where, ownedOrAttended(manyIds));
    }

    if (params.date) {
      where.planDate = new Date(params.date);
    } else if (params.from || params.to) {
      where.planDate = {};
      if (params.from) (where.planDate as Prisma.DateTimeFilter).gte = new Date(params.from);
      if (params.to) (where.planDate as Prisma.DateTimeFilter).lte = new Date(params.to);
    }
    if (params.actionType) where.actionType = params.actionType;
    if (params.status) where.status = params.status as any;

    const rows = await this.prisma.visitPlan.findMany({
      where,
      orderBy: [{ planDate: 'asc' }, { createdAt: 'asc' }],
      include: {
        // the chat channels too (owner, 2026-12-15): the list's Chat column links the LINE group, WhatsApp and WeChat
        agency: { select: {
          id: true, code: true, name: true, phone: true, latitude: true, longitude: true, zone: true,
          groupChatLink: true, lineOa: true, lineId: true, whatsapp: true, wechat: true,
        } },
        employee: { select: { id: true, code: true, name: true } },
        // Who else was there (owner, 2026-10-05) — the list a visit appears in two reports because of.
        attendees: { select: { employeeId: true, role: true, employee: { select: { id: true, name: true, code: true } } } },
        // #activity-report-time — checkOutAt joins the selection so the list can show the real
        // window, not just when someone arrived.
        checkin: { select: { id: true, checkinAt: true, checkOutAt: true, withinRadius: true, distanceMeters: true } },
        report: PLAN_WRITTEN_SELECT.report,
      },
    });
    const talks = await readPlanConversations(this.prisma, rows.map((r) => r.id));
    // How late each one is, worked out here rather than in the browser so the rows and the tile
    // above them cannot drift apart. 0 = not late, or settled.
    const now = new Date();
    // `written`: what the seller wrote, in one text, for the list and its search box (2026-12-08)
    // `about`: what it was planned for, in words; `progressOf`: the report mark every report shows
    const today = bangkokToday(now);
    return rows.map((r) => ({ ...r, overdueDays: overdueDays(r, now), written: planWritten(r, talks.get(r.id)), about: planPurpose(r), ...progressOf(r, today) }));
  }

  async getPlan(user: RequestUser, id: string) {
    const plan = await this.prisma.visitPlan.findUnique({
      where: { id },
      include: {
        agency: true,
        employee: { select: { id: true, code: true, name: true } },
        attendees: { select: { employeeId: true, role: true, employee: { select: { id: true, name: true, code: true } } } },
        checkin: { include: { photos: true } },
        report: true,
        workPhotos: { orderBy: { takenAt: 'asc' } },
      },
    });
    if (!plan) throw new NotFoundException('Visit plan not found');
    /**
     * One rule, in visit-access.ts, shared with the attachments panel so the two cannot drift —
     * they already had, and the panel was answering 403 on plans this page opened.
     *
     * This check used to key off `activeRole`, so it applied only to someone *currently viewing as*
     * sales. That is backwards twice over: a scoped user who switched their view stopped being
     * scoped, and an admin viewing as sales fell into `requireEmployee`, which admins commonly have
     * no record for. It now reads the PERMANENT role, which is this project's standing rule.
     *
     * Attendees are still admitted to read (owner, 2026-10-05): a visit that appears in someone's
     * report and refuses to open is worse than not listing it. Writing is checked in submitReport.
     */
    const actor = await this.visitActor(user);
    // A team lead reads their team's plans (visit-access.ts, owner 2026-12-10). The teams they lead
    // are read only when their own claim — owner or attendee — does not already open the plan.
    const led = actor.employeeId && !planAccess(actor, plan).read ? await this.ledEmployeeIds(user, actor.employeeId) : [];
    assertPlanRead({ ...actor, ledEmployeeIds: led }, plan);
    return plan;
  }

  // #visit-agency-redesign — write the Agency Matrix mark that drives a Matrix cell, from the
  // workflow side. Kept as a direct, best-effort Prisma write (no cross-module DI, no throw) so a
  // Matrix hiccup can never block the visit workflow. `date` is normalized to midnight-UTC to match
  // how AgencyMatrixService keys marks (agencyId_employeeId_date_activityType).
  private async setMatrixMark(
    user: RequestUser,
    plan: { agencyId: string; employeeId: string; planDate: Date },
    activityType: 'plan' | 'visit' | 'call',
    status: 'planned' | 'done' | 'cancelled',
    reason?: string,
  ) {
    const date = new Date(plan.planDate.toISOString().slice(0, 10) + 'T00:00:00.000Z');
    await this.prisma.agencyActivityMark.upsert({
      where: { agencyId_employeeId_date_activityType: { agencyId: plan.agencyId, employeeId: plan.employeeId, date, activityType } },
      create: { agencyId: plan.agencyId, employeeId: plan.employeeId, date, activityType, status, reason: reason ?? undefined, createdById: user.id },
      update: { status, ...(reason ? { reason } : {}) },
    }).catch(() => {});
    this.realtime.emitChange('matrix', { agencyId: plan.agencyId, employeeId: plan.employeeId, date: date.toISOString().slice(0, 10) });
  }

  // #routine-visit-redesign — edit Purpose/Planning Notes from the workflow's Plan stage.
  // #visit-agency-redesign — when this completes the Visit Agency Plan stage (Purpose≥1 +
  // non-whitespace Notes + ≥1 checklist item), mark the Matrix Plan (P) cell as Completed (✓).
  // The P cell is NOT marked done merely because a VisitPlan exists — only on genuine completion.
  async updatePlanInfo(user: RequestUser, id: string, dto: { purpose?: string[]; note?: string; planTime?: string; plannedCommunicationType?: string }) {
    const plan = await this.getPlan(user, id);
    // 2026-11-30 — the Plan stage can change the call-or-text choice. Same rule as creation: only on a
    // Call / Text plan, only 'call' | 'text'. Changing it after the activity was recorded is harmless
    // (what was recorded wins everywhere), so it is not locked.
    const callOrText = checkCallOrText(dto.plannedCommunicationType, templateFor(plan));
    if (callOrText.error) throw new BadRequestException(callOrText.error);
    const updated = await this.prisma.visitPlan.update({
      where: { id: plan.id },
      data: {
        ...(dto.purpose !== undefined ? { purpose: dto.purpose } : {}),
        ...(dto.note !== undefined ? { note: dto.note } : {}),
        // #activity-report-time — sending '' clears the time; omitting the key leaves it alone.
        ...(dto.planTime !== undefined ? { planTime: dto.planTime.trim() || null } : {}),
        ...(callOrText.value ? { plannedCommunicationType: callOrText.value } : {}),
      },
    });
    {
      // History (owner, 2026-12-01): which Plan-stage fields changed. The note is the salesperson's
      // own text - named as changed, not copied.
      const changes = (['purpose', 'note', 'planTime', 'plannedCommunicationType'] as const).filter((k) =>
        JSON.stringify((plan as Record<string, unknown>)[k] ?? null) !== JSON.stringify((updated as Record<string, unknown>)[k] ?? null));
      if (changes.length) {
        const shown = changes.filter((k) => k !== 'note');
        void this.auditPlan(user.id, 'update', plan.id, {
          changes,
          before: Object.fromEntries(shown.map((k) => [k, (plan as Record<string, unknown>)[k] ?? null])),
          after: Object.fromEntries(shown.map((k) => [k, (updated as Record<string, unknown>)[k] ?? null])),
        });
      }
    }
    if (dto.planTime !== undefined) await this.followUps?.syncPlan(plan.id);
    this.realtime.emitChange('visits', { planId: plan.id });

    // #routine-visit-redesign / #call-text-redesign — both guided-Plan-stage templates mark the
    // Matrix Plan (P) cell done only on genuine Plan-stage completion.
    if (['routine_visit', 'call_appointment'].includes(templateFor(updated))) {
      const checklist = (updated.checklist ?? {}) as Record<string, boolean>;
      const checkedCount = Object.values(checklist).filter(Boolean).length;
      const planStageComplete = (updated.purpose?.length ?? 0) >= 1 && !!updated.note?.trim() && checkedCount >= 1;
      if (planStageComplete) {
        await this.setMatrixMark(user, updated, 'plan', 'done');
      }
    }
    return updated;
  }

  // #visit-agency-redesign — Cancel Plan: cancel a planned visit with a mandatory reason, allowed
  // only BEFORE a successful check-in (once checked in, the workflow's Unable-to-Check-in path or
  // normal completion applies instead). The VisitPlan is preserved (status=cancelled, reason kept)
  // — never physically deleted — and the Matrix Plan (P) cell is marked ✕ with the reason. A future
  // plan for the same agency on another date stays possible (a cancelled plan is a different date's
  // record and Matrix's lookup excludes cancelled rows).
  async cancelPlan(user: RequestUser, id: string, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('A cancellation reason is required');
    const plan = await this.getPlan(user, id);
    if (plan.checkin) throw new BadRequestException('Already checked in — the plan can no longer be cancelled');
    // #call-text-redesign — for Call / Text, "before the activity" means before a call/text was recorded.
    if ((plan as { communicationType?: string | null }).communicationType) throw new BadRequestException('The Call / Text activity has already been recorded — the plan can no longer be cancelled');
    if (plan.status === 'cancelled') throw new BadRequestException('This plan is already cancelled');
    const updated = await this.prisma.visitPlan.update({
      where: { id: plan.id },
      data: { status: 'cancelled', checkinSkippedReason: reason.trim() },
    });
    await this.auditPlan(user.id, 'update', plan.id, { changes: ['status'], before: { status: plan.status }, after: { status: 'cancelled' }, reason: reason.trim(), via: 'cancel_plan' });
    await this.setMatrixMark(user, plan, 'plan', 'cancelled', reason.trim());
    await this.followUps?.syncPlan(plan.id);
    this.realtime.emitChange('visits', { planId: plan.id, status: 'cancelled' });
    return updated;
  }

  // ── #call-text-redesign — Call / Text workflow actions (all ownership-checked via getPlan) ──

  /** Record the Call / Text activity: method (call|text) + platform. "Others" requires a specifier.
   *  Completes the Call/Text stage; no GPS/check-in/photo. */
  async setCommunication(user: RequestUser, id: string, dto: { communicationType: string; communicationPlatform: string; communicationPlatformOther?: string }) {
    const plan = await this.getPlan(user, id);
    if (templateFor(plan) !== 'call_appointment') throw new BadRequestException('Communication can only be recorded on a Call / Text plan');
    if (plan.status === 'cancelled' || plan.status === 'done') throw new BadRequestException('This plan is already finalized');
    const type = dto.communicationType;
    const platform = dto.communicationPlatform?.trim();
    const allowed = platformsFor(type);
    if (!allowed.includes(platform)) throw new BadRequestException('Invalid platform for the selected communication type');
    let platformOther: string | null = null;
    if (platform === 'Others') {
      if (!dto.communicationPlatformOther?.trim()) throw new BadRequestException('Please specify the platform for "Others"');
      platformOther = dto.communicationPlatformOther.trim();
    }
    const updated = await this.prisma.visitPlan.update({
      where: { id: plan.id },
      data: {
        communicationType: type,
        communicationPlatform: platform,
        communicationPlatformOther: platformOther,
        // #activity-report-time — the Call / Text equivalent of a check-in time. Kept on the FIRST
        // recording: editing the platform afterwards must not move the clock to the moment of the
        // edit, which is how an "Actual" column quietly turns into a last-touched column.
        ...(plan.communicationAt ? {} : { communicationAt: new Date() }),
      },
    });
    void this.auditPlan(user.id, 'update', plan.id, {
      changes: ['communicationType', 'communicationPlatform'],
      after: { communicationType: type, communicationPlatform: platformOther ?? platform }, via: 'call_text',
    });
    this.realtime.emitChange('visits', { planId: plan.id });
    return updated;
  }

  /** Unable to Call / Text — records a mandatory reason and routes to Next Action (distinct from
   *  Cancel Plan). Cancellation is finalized when the Next Action is saved. */
  async callTextUnable(user: RequestUser, id: string, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('A reason is required');
    const plan = await this.getPlan(user, id);
    if (templateFor(plan) !== 'call_appointment') throw new BadRequestException('Not a Call / Text plan');
    if (plan.status === 'cancelled' || plan.status === 'done') throw new BadRequestException('This plan is already finalized');
    const updated = await this.prisma.visitPlan.update({
      where: { id: plan.id },
      data: { checkinSkippedReason: reason.trim() },
    });
    await this.auditPlan(user.id, 'update', plan.id, { changes: ['checkinSkippedReason'], reason: reason.trim(), via: 'call_text_unable' });
    this.realtime.emitChange('visits', { planId: plan.id });
    return updated;
  }

  /** Who and what the follow-up of this plan's report is about. */
  private followUpFrom(plan: { id: string; agencyId: string; employeeId: string; purpose?: string[]; agency?: { name?: string } | null; employee?: { name?: string } | null }, nextPlan?: string | null): FollowUpOf {
    return {
      type: 'visit_plan', id: plan.id, who: plan.agency?.name ?? '', agencyId: plan.agencyId,
      employeeId: plan.employeeId, employeeName: plan.employee?.name, purpose: plan.purpose, nextPlan,
    };
  }

  async followUpOf(user: RequestUser, id: string) {
    await this.getPlan(user, id);
    return this.followUps!.forRecord('visit_plan', id);
  }

  async hasFollowUp(id: string): Promise<boolean> {
    return (await this.followUps?.has('visit_plan', id)) ?? false;
  }

  /** The Call / Text next action saved on its own: after "Unable to Call / Text", or for a report saved
   *  before the report form asked for the follow-up itself. Saving it finalizes the workflow: normal path
   *  → status=done (Matrix C ✓ via the synthetic cell); unable path (a reason was recorded)
   *  → status=cancelled + Matrix C ✕ with the reason. */
  async callTextNextAction(user: RequestUser, id: string, type: string, at: string, time?: string) {
    if (!isNextAction(type)) throw new BadRequestException('Invalid next action');
    const plan = await this.getPlan(user, id);
    await this.assertReportIsTheirs(user, plan);
    if (templateFor(plan) !== 'call_appointment') throw new BadRequestException('Not a Call / Text plan');
    if (plan.status === 'cancelled' || plan.status === 'done') throw new BadRequestException('This plan is already finalized');
    const unable = !!plan.checkinSkippedReason;
    if (!unable && !plan.communicationType) throw new BadRequestException('Record the Call / Text activity first');
    /**
     * FR07 - the same hole, in the one action that can complete a Call / Text plan.
     *
     * Saving Next Action wrote `status: 'done'` after checking only that the activity had been
     * recorded, so a Call / Text could be Completed with an empty report even though its stepper
     * lists Report as a stage. The three fields are the Report step's own definition in
     * `stepStates`, so the stage and the gate say the same thing.
     *
     * The unable path is exempt: it ends at `cancelled`, not Completed, and it carries its own
     * recorded reason.
     */
    if (!unable) {
      const missingReport = [
        ...(plan.report?.summary?.trim() ? [] : ['Meeting Summary']),
        ...(plan.report?.conversation?.trim() ? [] : ['Result / Next Action']),
        ...(plan.report?.recipientName?.trim() ? [] : ['Recipient Name']),
      ];
      if (VisitService.REPORT_GATE_ON && missingReport.length) {
        throw new BadRequestException({
          code: 'REPORT_INCOMPLETE',
          message: `Please complete the report first — missing: ${missingReport.join(', ')}`,
          missing: missingReport,
        });
      }
    }

    const next = await this.followUps?.check(this.followUpFrom(plan, plan.report?.actionPlan), { type, date: at, time }, true);
    if (next) await this.followUps!.place(next, user.id);
    const updated = await this.prisma.visitPlan.update({
      where: { id: plan.id },
      data: { nextActionType: type, nextActionAt: next?.dueAt ?? null, status: (unable ? 'cancelled' : 'done') as never },
    });
    await this.followUps?.syncPlan(plan.id);

    // Matrix: unable → explicit C ✕ mark with the reason (the cancelled plan is excluded from the
    // synthetic cells). Normal completion → C ✓ is driven by the synthetic cell (actionType='call',
    // status='done'); no explicit mark needed.
    if (unable) await this.setMatrixMark(user, plan, 'call', 'cancelled', plan.checkinSkippedReason ?? undefined);
    void this.auditPlan(user.id, 'update', plan.id, {
      changes: ['nextActionType', 'status'], before: { status: plan.status }, after: { status: updated.status, nextActionType: type },
      via: 'call_text_next_action',
    });
    this.realtime.emitChange('visits', { planId: plan.id, status: updated.status });
    return updated;
  }

  async updateStatus(user: RequestUser, id: string, dto: UpdatePlanStatusDto) {
    const plan = await this.getPlan(user, id);
    // #routine-visit-redesign — the generic status endpoint is a known bypass of the staged
    // workflow (skips Plan/Check-in/Activity/Check-out/Report/Next Action entirely). Blocked for
    // this template only; every other template keeps the original unrestricted behavior.
    if (templateFor(plan) === 'routine_visit') {
      throw new BadRequestException('Visit Agency can only progress through the guided workflow (check-in, activity photo, check-out, report, next action, or Unable to Check-in) — use those actions instead.');
    }
    // #call-text-redesign — same protection for Call / Text: no generic status bypass.
    if (templateFor(plan) === 'call_appointment') {
      throw new BadRequestException('Call / Text can only progress through the guided workflow (record the Call / Text, report, next action, Cancel Plan, or Unable to Call / Text) — use those actions instead.');
    }
    /**
     * FR07 - the generic status endpoint was the way round the report.
     *
     * The two guided templates are blocked above because it skips their whole workflow. For the
     * other four it accepted `done` outright, which meant a meeting could be marked Completed with
     * nothing written about it at all - the plainest possible breach of "a meeting cannot become
     * Completed until its required report is submitted".
     *
     * Only `done` is gated. Cancelling, postponing and rescheduling are not completions, they carry
     * their own reasons, and holding them for a report would trap work that is not going to happen.
     */
    if (dto.status === 'done' && isReportGatedTemplate(plan)) {
      await this.assertReportComplete(plan.id);
    }
    const updated = await this.prisma.visitPlan.update({
      where: { id: plan.id },
      data: { status: dto.status, note: dto.note ?? plan.note },
    });
    await this.auditPlan(user.id, 'update', plan.id, { changes: ['status'], before: { status: plan.status }, after: { status: dto.status } });
    await this.followUps?.syncPlan(plan.id);
    this.realtime.emitChange('visits', { planId: plan.id, status: dto.status });
    return updated;
  }

  // ---- เลื่อนการเข้าพบ (พร้อมเหตุผล) ----
  async reschedule(user: RequestUser, id: string, dto: import('./dto/visit.dto').RescheduleDto) {
    const plan = await this.getPlan(user, id);
    if (plan.checkin) throw new BadRequestException('Already visited — cannot reschedule');
    const stamp = `[Rescheduled ${new Date().toISOString().slice(0, 10)}] ${dto.reason}`;
    const note = plan.note ? `${plan.note}\n${stamp}` : stamp;
    const updated = await this.prisma.visitPlan.update({
      where: { id: plan.id },
      data: {
        note,
        // มีวันใหม่ = เลื่อนไปวันนั้น (pending), ไม่มี = postponed
        ...(dto.newDate ? { planDate: new Date(dto.newDate), status: 'pending' } : { status: 'postponed' }),
      },
    });
    await this.auditPlan(user.id, 'update', plan.id, { changes: ['reschedule'], reason: dto.reason, newDate: dto.newDate ?? null });
    await this.followUps?.syncPlan(plan.id);
    return updated;
  }

  // ---- อัปโหลดรูปการทำงาน (ไม่ต้อง check-in) ----
  async addWorkPhoto(
    user: RequestUser,
    planId: string,
    file: UploadFile,
    caption?: string,
    coords?: { latitude?: number; longitude?: number },
  ) {
    const plan = await this.getPlan(user, planId);
    const url = await this.storage.save(file);
    const photo = await this.prisma.visitWorkPhoto.create({
      data: { visitPlanId: plan.id, url, caption, latitude: coords?.latitude, longitude: coords?.longitude },
    });
    // That a photo was added - never its URL or GPS.
    void this.auditPlan(user.id, 'update', plan.id, { note: 'work photo added', photoId: photo?.id });
    return photo;
  }

  // ---- Check-in (GPS 3 ระดับ + กันปลอม) ----
  async checkin(
    user: RequestUser,
    planId: string,
    dto: CheckinDto,
    meta?: { ip?: string; userAgent?: string },
  ) {
    const elevated = this.isElevated(user);
    const emp = await this.prisma.employee.findUnique({ where: { userId: user.id } });
    if (!emp && !elevated) throw new ForbiddenException('This account is not linked to a sales employee');
    const plan = await this.prisma.visitPlan.findUnique({
      where: { id: planId },
      include: { agency: true, checkin: true },
    });
    if (!plan) throw new NotFoundException('Visit plan not found');
    if (emp && plan.employeeId !== emp.id && !elevated) throw new ForbiddenException('This is not your task');
    // manager ที่ไม่มี employee ของตัวเอง → บันทึกในนามเซลเจ้าของงาน
    const actingEmpId = emp?.id ?? plan.employeeId;
    if (plan.checkin) throw new BadRequestException('This plan is already checked in');

    // กันเช็กอินซ้ำร้านเดิมในวันเดียวกัน — the same BANGKOK day (owner, 2026-11-19): `checkinAt` is a
    // timestamp, and a UTC midnight made yesterday evening's check-in block this morning's.
    const startOfDay = businessDay().start;
    const dup = await this.prisma.visitCheckin.findFirst({
      where: {
        employeeId: actingEmpId,
        checkinAt: { gte: startOfDay },
        visitPlan: { agencyId: plan.agencyId },
      },
    });
    if (dup) throw new BadRequestException('You already checked in to this agency today');

    // GPS ไม่บังคับแล้ว — คำนวณระยะเฉพาะเมื่อมีพิกัดครบทั้งฝั่ง user และ agency
    const hasGps = dto.latitude != null && dto.longitude != null;
    const hasAgencyGps = plan.agency.latitude != null && plan.agency.longitude != null;
    let dist: number | null = null;
    let gpsStatus: 'in_area' | 'near' | 'out' | 'no_gps' = 'no_gps';
    if (hasGps && hasAgencyGps) {
      dist = distanceMeters(dto.latitude!, dto.longitude!, plan.agency.latitude!, plan.agency.longitude!);
      gpsStatus = dist <= this.passRadius ? 'in_area' : dist <= this.warnRadius ? 'near' : 'out';
    }
    // ไม่บล็อกการเช็คอินนอกรัศมี/ไม่มี GPS — บันทึกความจริงแล้วให้ manager ตรวจ

    const checkin = await this.prisma.visitCheckin.create({
      data: {
        visitPlanId: plan.id,
        employeeId: actingEmpId,
        latitude: dto.latitude ?? null,
        longitude: dto.longitude ?? null,
        distanceMeters: dist,
        // FR22 (owner, 2026-10-17: "แยกเป็น รอตรวจ"): only a check-in whose distance was
        // actually measured counts as inside the radius. A check-in with no coordinates — on
        // either side — was never verified, and counting it as verified made the figure claim
        // something nobody had checked.
        withinRadius: gpsStatus === 'in_area',
        gpsStatus,
        accuracyMeters: dto.accuracy,
        isMockGps: dto.isMock ?? false,
        contactName: dto.contactName,
        contactPosition: dto.contactPosition,
        contactPhone: dto.contactPhone,
        deviceInfo: meta?.userAgent?.slice(0, 300),
        ipAddress: meta?.ip,
      },
    });
    // #visit-agency-redesign — for Visit Agency, check-in no longer finalizes the plan as `done`
    // (per approved §7B: the Visit Agency cell becomes Done only when the ENTIRE 6-stage workflow
    // completes — see setNextAction()). Its status stays `pending` through the workflow; the
    // check-in row's existence is what marks "checked in / on site". Every other template keeps
    // the original behavior (check-in = done).
    /**
     * FR07 - check-in is not the end of a meeting.
     *
     * It used to mark every template except Visit Agency `done` right here, so the plan read as
     * Completed the moment somebody arrived, before a word of the report existed. The four
     * report-gated templates now stay live and are settled by `settleTerminalStatus` once their
     * report is in; Call / Text is finalised by its own Next Action action.
     */
    if (!isReportGatedTemplate(plan) && templateFor(plan) !== 'routine_visit') {
      await this.prisma.visitPlan.update({ where: { id: plan.id }, data: { status: 'done' } });
    }
    await this.auditPlan(user.id, 'update', plan.id, { changes: ['checkin'], gpsStatus, distanceMeters: dist, agencyId: plan.agencyId });
    this.realtime.emitChange('visits', { planId: plan.id, agencyId: plan.agencyId });
    const warn = gpsStatus === 'near' ? ' (⚠️ nearby, outside the accurate radius)'
      : gpsStatus === 'out' ? ` (⚠️ over ${this.warnRadius} m away — flagged for manager review)`
      // FR22: say it at the moment it happens, so nobody is surprised later by a visit that did
      // not count towards the check-in figure.
      : gpsStatus === 'no_gps' ? ' (⚠️ no GPS — the position could not be checked, flagged for manager review)' : '';
    const mockWarn = dto.isMock ? ' ⚠️ Fake GPS signal detected' : '';
    const where = dist != null ? ` (${dist} m away)` : ' (no GPS)';
    return { ...checkin, message: `Check-in successful${where}${warn}${mockWarn}` };
  }

  // ---- Mandatory Report gate (เฟส 1) — ต้องกรอก report ครบก่อน Complete/Check-out ----
  // ฟิลด์บังคับ: Meeting Summary, Conversation, Result(outcome), Next Action, Photo, GPS check-in
  static readonly REPORT_GATE_ON = process.env.VISIT_REPORT_GATE !== 'off'; // kill switch ผ่าน env

  async reportStatus(planId: string) {
    const plan = await this.prisma.visitPlan.findUnique({
      where: { id: planId },
      include: {
        report: { select: { summary: true, conversation: true } },
        checkin: { select: { id: true, latitude: true, longitude: true, photos: { select: { id: true } } } },
        workPhotos: { select: { id: true } },
      },
    });
    if (!plan) throw new NotFoundException('Plan not found');
    // Conversation ผ่านได้ทั้งช่องใน report หรือมี ConversationLog อย่างน้อย 1 รายการ
    /**
     * `null` means COULD NOT TELL, which is not the same as none (2026-10-06).
     *
     * This count feeds the mandatory report gate below, and the gate is a hard block:
     * assertReportComplete throws REPORT_INCOMPLETE. Swallowing a failed count as 0 made the gate
     * assert "missing: Conversation" at someone who had logged one, and no amount of further work
     * would clear it — the only fix was for the database to come back.
     *
     * So an unreadable count fails OPEN on that one item. This gate is a data-quality check, not a
     * security control; letting one report through unlogged is a smaller harm than refusing real
     * work over a transient error. The warning is there so it is not silent either way.
     */
    const convCount = await this.prisma.conversationLog.count({ where: { visitPlanId: planId } })
      .catch((e: unknown) => {
        this.logger.warn(`report gate: could not count conversation logs for plan ${planId} — not holding the report for it (${(e as Error).message})`);
        return null;
      });
    // #routine-visit-redesign — Outcome is invisible/background for this template (never shown,
    // never required); the "Conversation" concept is relabeled to match the Report stage's new
    // "Result / Next Action" field. Every other template keeps the original 4-item gate unchanged.
    // #routine-visit-redesign / #call-text-redesign — Outcome is invisible/background for both guided
    // templates; "Conversation" is relabeled "Result / Next Action". Every other template unchanged.
    const guided = hasShortReport(plan);
    // Photo (กล้อง) + GPS (โลเคชั่น) ไม่บังคับแล้ว — เหลือเฉพาะฟิลด์เนื้อหา
    const items = [
      { key: 'summary', label: 'Meeting Summary', ok: !!plan.report?.summary?.trim() },
      // `convCount === null` is "could not tell", and the gate must not claim the requirement is
      // unmet on the strength of a failed query.
      { key: 'conversation', label: guided ? 'Result / Next Action' : 'Conversation', ok: !!plan.report?.conversation?.trim() || convCount === null || convCount > 0 },
      // FR07 - only templates that HAVE an Outcome stage are asked for one. Training does not, and
      // demanding a field its flow never shows would make a Training plan impossible to complete.
      ...(requiresOutcome(plan) ? [{ key: 'result', label: 'Result (Outcome)', ok: !!plan.outcome }] : []),
      { key: 'nextAction', label: 'Next Action', ok: !!plan.nextActionType },
    ];
    const missing = items.filter((i) => !i.ok).map((i) => i.label);
    return { enforced: VisitService.REPORT_GATE_ON, complete: missing.length === 0, items, missing };
  }

  private async assertReportComplete(planId: string) {
    if (!VisitService.REPORT_GATE_ON) return;
    const st = await this.reportStatus(planId);
    if (!st.complete) {
      throw new BadRequestException({
        code: 'REPORT_INCOMPLETE',
        message: `Please complete the report first — missing: ${st.missing.join(', ')}`,
        missing: st.missing,
      });
    }
  }

  // ── Compliance Engine (เฟส 2) — Pending Report + Plan Validation ──────────
  // โหมด gate: warn (ค่าเริ่มต้น — เตือนแต่สร้างแผนได้) | block (บล็อกเหมือนเดิม) | off (ไม่ตรวจเลย)
  static readonly PLAN_GATE_MODE = (process.env.VISIT_PLAN_GATE || 'warn').toLowerCase();
  static readonly PENDING_WINDOW_DAYS = Number(process.env.VISIT_PENDING_DAYS || 7); // นับ report ค้างย้อนหลังกี่วัน

  /** รายการ report ค้างของพนักงาน (เยี่ยมแล้ว/check-in แล้วแต่ report ไม่ครบ) ในช่วง N วันล่าสุด */
  async pendingReports(employeeId: string, days = VisitService.PENDING_WINDOW_DAYS) {
    const since = new Date();
    since.setDate(since.getDate() - days);
    const plans = await this.prisma.visitPlan.findMany({
      where: {
        employeeId,
        planDate: { gte: new Date(since.toISOString().slice(0, 10)) },
        checkin: { isNot: null },
        status: { notIn: ['cancelled', 'rescheduled'] },
      },
      include: {
        report: { select: { summary: true, conversation: true } },
        checkin: { select: { latitude: true, longitude: true, photos: { select: { id: true } } } },
        workPhotos: { select: { id: true } },
        agency: { select: { name: true } },
      },
      orderBy: { planDate: 'desc' },
      take: 300,
    });
    if (!plans.length) return [];
    const ids = plans.map((p) => p.id);
    const convGroups = await this.prisma.conversationLog.groupBy({ by: ['visitPlanId'], where: { visitPlanId: { in: ids } }, _count: { _all: true } }).catch(() => [] as any[]);
    const convMap = new Map<string, number>(convGroups.map((g: any) => [g.visitPlanId, g._count._all]));

    const pending: { planId: string; agency: string; planDate: Date; missing: string[] }[] = [];
    for (const p of plans) {
      const missing: string[] = [];
      const guided = hasShortReport(p);
      if (!p.report?.summary?.trim()) missing.push('Meeting Summary');
      if (!p.report?.conversation?.trim() && !(convMap.get(p.id) ?? 0)) missing.push(guided ? 'Result / Next Action' : 'Conversation');
      // #routine-visit-redesign / #call-text-redesign — Outcome is invisible/background for the guided
      // templates; never flagged. FR07 — nor for Training, which has no Outcome stage at all.
      if (requiresOutcome(p) && !p.outcome) missing.push('Result');
      if (!p.nextActionType) missing.push('Next Action');
      // Photo/GPS ไม่บังคับแล้ว
      if (missing.length) pending.push({ planId: p.id, agency: p.agency.name, planDate: p.planDate, missing });
    }
    return pending;
  }

  /**
   * ตรวจ report ค้าง (เฟส 2 สเปก C)
   *  - warn  (ค่าเริ่มต้น) → คืน payload ไว้เตือน แต่ยังสร้างแผนได้
   *  - block → โยน error บล็อกการสร้างแผน (พฤติกรรมเดิม)
   *  - off   → ไม่ตรวจเลย
   */
  private async checkPendingReports(employeeId: string) {
    const mode = VisitService.PLAN_GATE_MODE;
    if (mode === 'off') return null;
    // Businessman ไม่อยู่ใต้กฎเรื่องแผนงาน — ไม่ตรวจ ไม่เตือน
    const emp = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { position: true } });
    if (isPlanExemptPosition(emp?.position)) return null;
    const pending = await this.pendingReports(employeeId);
    if (!pending.length) return null;
    const payload = {
      code: 'PENDING_REPORTS',
      message: `You have ${pending.length} pending report(s). Please complete them.`,
      pending: pending.map((p) => ({ planId: p.planId, agency: p.agency, missing: p.missing })),
    };
    if (mode === 'block') {
      throw new BadRequestException({ ...payload, message: `${payload.message.replace(/\.$/, '')} before creating a new plan.` });
    }
    return payload; // soft warning
  }

  /** compliance ของ user ปัจจุบัน (หรือ employeeId ที่ manager ระบุ) */
  async complianceForUser(user: RequestUser, employeeId?: string) {
    // a named person is honoured for management, themselves, or a team lead's team (2026-12-10)
    if (employeeId) this.assertInScope(await this.visitScope(user), employeeId);
    const empId = employeeId || (await this.requireEmployee(user.id)).id;
    return this.compliance(empId);
  }
  async pendingReportsForUser(user: RequestUser, employeeId?: string) {
    if (employeeId) this.assertInScope(await this.visitScope(user), employeeId);
    const empId = employeeId || (await this.requireEmployee(user.id)).id;
    return this.pendingReports(empId);
  }

  /**
   * The field staff whose work this caller may look at — the ONE list that both the
   * "Pending Reports" figure and the list behind it are built from.
   *
   * It follows the module's own rule (`visit-access.isSelfScoped`), not a new one: a manager or
   * admin sees every active field visitor, the leader set on a team its members, and everybody else
   * themselves (a closer included, since 2026-12-10). That is
   * the same question `buildRoleFilter` answers for plans, asked about people instead.
   */
  private async visibleFieldStaff(user: RequestUser): Promise<{ id: string; name: string }[]> {
    if (isSelfScoped({ role: user.role, employeeId: user.employeeId })) {
      const me = await this.requireEmployee(user.id);
      const self = { id: me.id, name: (me as { name?: string }).name ?? 'You' };
      // the leader set on a team also sees its field visitors (2026-12-10)
      const team = (await this.ledEmployeeIds(user, me.id)).filter((id) => id !== me.id);
      if (!team.length) return [self];
      const members = await this.prisma.employee.findMany({
        where: { id: { in: team }, isActive: true, userId: { not: null }, position: { in: [...FIELD_VISIT_POSITIONS] as never } },
        select: { id: true, name: true },
      });
      return [self, ...members];
    }
    return this.prisma.employee.findMany({
      where: { isActive: true, userId: { not: null }, position: { in: [...FIELD_VISIT_POSITIONS] as never } },
      select: { id: true, name: true },
    });
  }

  /**
   * Every pending report the caller may see, as ROWS — the same thing the figure counts.
   *
   * The figure used to be a loop that summed `pendingReports(s.id).length` and threw the rows
   * away, so clicking it could only ever open a list built by a second query. That is how a card
   * reading 3 opens a list of 7: two computations, no way to tell which is lying. Here the count
   * is `(await pendingReportsVisible(user)).length` and the list is the same array.
   */
  /**
   * The field staff with no plan for a day — the rows behind "No Plan Today".
   *
   * Same list as the figure, for the same reason as `pendingReportsVisible`: the figure used to be
   * a counter in a loop that kept nothing, so any list would have been a second query.
   *
   * One `groupBy` instead of one `count` per person. The old loop issued a query per salesperson
   * on every dashboard load; with the staff list growing that is a cost nobody would notice until
   * it was large, and the answer is the same either way.
   */
  /**
   * One day's plans, split the way the compliance card reads them — the single place that decides
   * what "the report is finished" means for those figures.
   *
   * `complianceKpi` and the "Plans w/o Report" list both go through here, so the figure and the
   * rows behind it cannot drift: same where-clause, same predicate, one definition.
   *
   * ⚠ This is NOT the same rule as `pendingReports()` further down, and the difference is real:
   * that one also flags a missing `conversation`, this one does not. A plan with a summary, a next
   * action and an outcome but no conversation therefore counts as COMPLETE here and PENDING there
   * — two figures on the same card row disagreeing about one plan. Left alone deliberately rather
   * than quietly unified: the two serve different jobs (today's compliance vs a rolling backlog)
   * and picking one would move numbers the owner reads. Flagged for a decision.
   */
  private async todayVisitBreakdown(user: RequestUser, planDate: Date) {
    const roleFilter = await this.buildRoleFilter(user);
    const plans = await this.prisma.visitPlan.findMany({
      where: { ...roleFilter, planDate },
      include: {
        report: { select: { summary: true, conversation: true } },
        checkin: { select: { latitude: true, photos: { select: { id: true } } } },
        workPhotos: { select: { id: true } },
        agency: { select: { name: true } },
        employee: { select: { name: true } },
      },
    });
    const visited = plans.filter((p) => p.checkin);
    const isComplete = (p: (typeof plans)[number]) =>
      // Photo/GPS ไม่บังคับแล้ว — นับครบเมื่อมีเนื้อหา report
      // #routine-visit-redesign / #call-text-redesign — Outcome is invisible/background for the
      // guided templates; not required here.
      !!p.report?.summary?.trim() && !!p.nextActionType
      && (hasShortReport(p) || !!p.outcome);
    return {
      plans,
      visited,
      complete: visited.filter(isComplete),
      incomplete: visited.filter((p) => !isComplete(p)),
    };
  }

  /**
   * One plan, as a row a reader can act on. Shared by the two lists that show plans as plans
   * ("Today's Plan" and "Completed") so they cannot name the same plan differently.
   *
   * The other two figures on that card deliberately do NOT come through here, and saying so is
   * the point: "No Plan Today" lists PEOPLE, not plans, and "Plans w/o Report" carries a
   * `missing` field naming which parts of the report are still blank. Forcing all four through
   * one shape would mean a row type with fields that are empty for two of the four callers.
   */
  private planRow(p: {
    id: string;
    agency?: { name: string } | null;
    employee?: { name?: string } | null;
    checkin?: unknown;
  }) {
    return {
      planId: p.id,
      agency: p.agency?.name ?? '—',
      employeeName: p.employee?.name ?? '—',
      checkedIn: !!p.checkin,
    };
  }

  /**
   * The rows behind "Today's Plan" — every plan for the day, visited or not.
   *
   * `complianceKpi` reports that figure as `todayPlans.length` off the same breakdown, so this
   * list is the identical array. Do not add a filter here without moving the figure with it.
   */
  async todayPlansVisible(user: RequestUser, date?: string) {
    const day = date ? new Date(date) : new Date();
    const { plans } = await this.todayVisitBreakdown(user, new Date(day.toISOString().slice(0, 10)));
    return plans.map((p) => this.planRow(p));
  }

  /**
   * The rows behind "Completed" — checked into today AND the report finished.
   *
   * The card computes that figure as `visited.length - incomplete.length`, which is this exact
   * array: `complete` and `incomplete` partition `visited`. So the figure and this list are one
   * computation, which is the only reason the tile could be made clickable.
   *
   * ⚠ "Completed" here means `isComplete`, NOT the stricter `pendingReports()` rule — see the
   * warning on {@link todayVisitBreakdown}. A plan with a summary, a next action and an outcome
   * but no `conversation` is Completed on this tile and still Pending on the one beside it. That
   * divergence is pre-existing and flagged for the owner; this list follows the tile it opens,
   * because a list that disagreed with its own figure would be the worse bug.
   */
  async completedVisitsVisible(user: RequestUser, date?: string) {
    const day = date ? new Date(date) : new Date();
    const { complete } = await this.todayVisitBreakdown(user, new Date(day.toISOString().slice(0, 10)));
    return complete.map((p) => this.planRow(p));
  }

  /**
   * The rows behind "Plans w/o Report": today's visits that were checked into and whose report is
   * still unfinished. Counted and listed from {@link todayVisitBreakdown}, so they are one number.
   */
  async plansWithoutReportVisible(user: RequestUser, date?: string) {
    const day = date ? new Date(date) : new Date();
    const planDate = new Date(day.toISOString().slice(0, 10));
    const { incomplete } = await this.todayVisitBreakdown(user, planDate);
    return incomplete.map((p) => ({
      planId: p.id,
      agency: p.agency?.name ?? '—',
      employeeName: (p.employee as { name?: string } | null)?.name ?? '—',
      missing: [
        !p.report?.summary?.trim() ? 'Meeting Summary' : null,
        !p.nextActionType ? 'Next Action' : null,
        !hasShortReport(p) && !p.outcome ? 'Result' : null,
      ].filter(Boolean) as string[],
    }));
  }

  async noPlanTodayVisible(user: RequestUser, date?: string) {
    const staff = await this.visibleFieldStaff(user);
    if (!staff.length) return [];
    const day = date ? new Date(date) : new Date();
    const planDate = new Date(day.toISOString().slice(0, 10));
    const withPlan = await this.prisma.visitPlan.groupBy({
      by: ['employeeId'],
      where: { planDate, employeeId: { in: staff.map((s) => s.id) } },
      _count: { _all: true },
    });
    const has = new Set(withPlan.map((g) => g.employeeId));
    return staff
      .filter((s) => !has.has(s.id))
      .map((s) => ({ employeeId: s.id, employeeName: s.name }))
      .sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  }

  async pendingReportsVisible(user: RequestUser) {
    const staff = await this.visibleFieldStaff(user);
    const out: Array<{ employeeId: string; employeeName: string; planId: string; agency: string; planDate: Date; missing: string[] }> = [];
    for (const s of staff) {
      for (const p of await this.pendingReports(s.id)) {
        out.push({ employeeId: s.id, employeeName: s.name, ...p });
      }
    }
    // Oldest first: the report that has been waiting longest is the one to chase.
    return out.sort((a, b) => a.planDate.getTime() - b.planDate.getTime());
  }

  // ── Visit Summary Report (เฟส 4) ──
  async summaryReport(user: RequestUser, f: { from?: string; to?: string; employeeId?: string; agencyId?: string; result?: string; q?: string }) {
    const roleFilter = await this.buildRoleFilter(user);
    // แสดงงานที่วางแผนไว้ทั้งหมด (ไม่บังคับว่าต้อง check-in แล้ว) เพื่อให้เห็นงานประจำวัน
    // ฟิลด์ที่มาจากการเยี่ยม/รายงานจะเติมให้เมื่อมีข้อมูล
    const where: any = { ...roleFilter, status: { notIn: ['cancelled'] } };
    const planned = dayRangeFilter(f.from, f.to);
    if (planned) where.planDate = planned;
    if (f.employeeId) where.employeeId = f.employeeId;
    if (f.agencyId) where.agencyId = f.agencyId;
    if (f.result) where.outcome = f.result;

    const plans = await this.prisma.visitPlan.findMany({
      where,
      include: {
        agency: { select: { id: true, name: true, code: true } },
        employee: { select: { name: true } },
        checkin: { select: { checkinAt: true, checkOutAt: true, contactName: true } },
        report: { select: { summary: true, conversation: true, actionPlan: true, interestLevel: true, newLeads: true, nextVisitDate: true, purposes: true } },
      },
      orderBy: { planDate: 'desc' },
      take: 2000,
    });

    let rows = plans.map((p) => ({
      planId: p.id,
      visitDate: p.checkin?.checkinAt ?? p.planDate,
      agency: p.agency.name,
      agencyCode: p.agency.code,
      sales: p.employee.name,
      contact: p.checkin?.contactName ?? null,
      purpose: (p.report?.purposes ?? []).join(', ') || p.actionType || null,
      conversationSummary: p.report?.summary ?? null,
      conversation: p.report?.conversation ?? null,
      result: p.outcome ?? null,
      nextAction: p.nextActionType ?? null,
      followUpDate: p.nextActionAt ?? p.report?.nextVisitDate ?? null,
      interestLevel: p.report?.interestLevel ?? null,
      newLeads: p.report?.newLeads ?? 0,
    }));
    if (f.q) {
      const q = f.q.toLowerCase();
      rows = rows.filter((r) => [r.agency, r.sales, r.conversationSummary, r.conversation, r.contact, r.purpose].some((v) => (v ?? '').toLowerCase().includes(q)));
    }
    return { total: rows.length, rows };
  }

  /** Dashboard KPI (เฟส 4) — Planned vs Completed, Pending Reports, No Plan, Completion % */
  async complianceKpi(user: RequestUser, date?: string) {
    // The role filter moved into todayVisitBreakdown with the fetch it belongs to. Left here it
    // was dead — a value nobody read that still issued its own employee lookup on every call.
    const day = date ? new Date(date) : new Date();
    const planDate = new Date(day.toISOString().slice(0, 10));

    // One breakdown, shared with the "Plans w/o Report" list so the figure and its rows are the
    // same computation — see todayVisitBreakdown().
    const { plans: todayPlans, visited, incomplete } = await this.todayVisitBreakdown(user, planDate);
    const plansWithoutReport = incomplete.length;
    const completed = visited.length - plansWithoutReport;

    // สรุปข้ามทีม: ใครยังไม่มีแผน / มี report ค้าง
    /**
     * One staff list for both figures, and the SAME one the drill-down list uses.
     *
     * This used to query every active field visitor regardless of the caller, while `todayPlans`
     * above it went through `buildRoleFilter`. So one row of cards mixed two scopes: "Today's
     * Plan" and "Completed" were yours, "Pending Reports" and "No Plan Today" were the whole
     * company's, with nothing on screen saying so. Same shape as the Rules & Regulations cards
     * that counted documents beside people.
     *
     * Narrowing is the safe direction: a manager, admin or closer sees exactly what they saw
     * before, and a self-scoped account now sees its own figure instead of the company's.
     */
    const [pendingRows, noPlanRows] = await Promise.all([
      this.pendingReportsVisible(user),
      this.noPlanTodayVisible(user, planDate.toISOString().slice(0, 10)),
    ]);
    const pendingTotal = pendingRows.length;
    const noPlan = noPlanRows.length;

    return {
      date: planDate.toISOString().slice(0, 10),
      todayPlan: todayPlans.length,
      completed,
      pendingReports: pendingTotal,
      noPlanToday: noPlan,
      plansWithoutReport,
      reportCompletionPct: visited.length ? Math.round((completed / visited.length) * 100) : 100,
    };
  }

  /** Compliance summary — ใช้ในหน้า dashboard + notification */
  async compliance(employeeId: string) {
    const since = new Date();
    since.setDate(since.getDate() - VisitService.PENDING_WINDOW_DAYS);
    const [visited, pending] = await Promise.all([
      this.prisma.visitPlan.count({
        where: {
          employeeId,
          planDate: { gte: new Date(since.toISOString().slice(0, 10)) },
          checkin: { isNot: null },
          status: { notIn: ['cancelled', 'rescheduled'] },
        },
      }),
      this.pendingReports(employeeId),
    ]);
    const completed = Math.max(0, visited - pending.length);
    const score = visited > 0 ? Math.round((completed / visited) * 100) : 100;
    return { windowDays: VisitService.PENDING_WINDOW_DAYS, visited, reported: completed, pendingCount: pending.length, complianceScore: score, pending };
  }

  // ---- Check-out (= Complete Activity; ต้องมี report ครบ) ----
  async checkout(user: RequestUser, checkinId: string) {
    const checkin = await this.prisma.visitCheckin.findUnique({
      where: { id: checkinId },
      include: { visitPlan: true, photos: { select: { phase: true } } },
    });
    if (!checkin) throw new NotFoundException('Check-in not found');
    if (!this.isElevated(user)) {
      const emp = await this.requireEmployee(user.id);
      if (checkin.employeeId !== emp.id) throw new ForbiddenException('This is not your task');
    }
    if (checkin.checkOutAt) throw new BadRequestException('Already checked out');
    // #routine-visit-redesign — Check-out no longer requires the report to be complete for this
    // template (Report happens AFTER checkout); it requires the Activity photo instead. Every
    // other template keeps the original report-before-checkout gate, unchanged.
    if (templateFor(checkin.visitPlan) === 'routine_visit') {
      if (!checkin.photos.some((ph) => ph.phase === 'activity')) {
        throw new BadRequestException('Please add at least one Activity photo before checking out');
      }
    } else {
      await this.assertReportComplete(checkin.visitPlanId); // ⭐ gate — unchanged for other templates
    }
    const now = new Date();
    const minutes = Math.max(1, Math.round((now.getTime() - checkin.checkinAt.getTime()) / 60000));
    const row = await this.prisma.visitCheckin.update({
      where: { id: checkinId },
      data: { checkOutAt: now, durationMinutes: minutes },
    });
    void this.auditPlan(user.id, 'update', checkin.visitPlanId, { changes: ['checkout'], durationMinutes: minutes });
    // Check-out can be the step that finishes a Visit Agency plan — when Next Action was saved
    // first. Before this, that order left the plan at `pending` with nothing to move it.
    await settleTerminalStatus(this.prisma, checkin.visitPlanId, this.logger);
    return row;
  }

  async getPlanById(id: string) {
    return this.prisma.visitPlan.findUnique({ where: { id }, select: { id: true, agencyId: true, employeeId: true } });
  }

  async sendThankYouReminder(planId: string, employeeId: string, agencyId: string, line: { pushTextFor: (key: string, to: string, text: string) => Promise<boolean>; enabled: boolean }) {
    const [emp, agency] = await Promise.all([
      this.prisma.employee.findUnique({ where: { id: employeeId }, select: { name: true, lineUserId: true } }),
      this.prisma.agency.findUnique({ where: { id: agencyId }, select: { name: true, ownerName: true, managerName: true, phone: true } }),
    ]);
    if (!emp?.lineUserId || !agency) return;
    const contact = agency.managerName ?? agency.ownerName ?? 'there';
    const text = [
      `✅ Checked out of ${agency.name}`,
      ``,
      `📱 Thank-you message (forward to the customer):`,
      `Hello ${contact},`,
      `Thank you for your time today.`,
      `If you have any questions or need more information,`,
      `please feel free to contact me 🙏`,
    ].join('\n');
    if (line.enabled) await line.pushTextFor('visit_checkout_thanks', emp.lineUserId, text);
  }

  // ---- Smart Replacement — หาร้านทดแทนใกล้เคียงเมื่อ reschedule ─────────
  async getSuggestions(user: RequestUser, planId: string, limit = 10) {
    const plan = await this.prisma.visitPlan.findUnique({
      where: { id: planId },
      include: {
        agency: { select: { id: true, latitude: true, longitude: true } },
      },
    });
    if (!plan) throw new NotFoundException('Plan not found');

    const refLat = plan.agency.latitude;
    const refLng = plan.agency.longitude;

    // หา agencies ที่ employee นี้ดูแลอยู่ (isActive)
    const assigned = await this.prisma.agencyAssignment.findMany({
      where: { employeeId: plan.employeeId, isActive: true },
      select: { agencyId: true },
    });
    const assignedIds = assigned.map((a) => a.agencyId).filter((id) => id !== plan.agencyId);

    // หา agency ที่ยังไม่มีแผนวันนั้น (หรือ cancelled/rescheduled)
    const planDate = plan.planDate;
    const existingPlans = await this.prisma.visitPlan.findMany({
      where: {
        employeeId: plan.employeeId,
        planDate,
        status: { notIn: ['cancelled', 'rescheduled', 'postponed'] },
        agencyId: { in: assignedIds },
      },
      select: { agencyId: true },
    });
    const busyIds = new Set(existingPlans.map((p) => p.agencyId));
    const candidateIds = assignedIds.filter((id) => !busyIds.has(id));

    if (!candidateIds.length) return { suggestions: [] };

    const candidates = await this.prisma.agency.findMany({
      where: {
        id: { in: candidateIds },
        status: 'active',
        latitude: { not: null },
        longitude: { not: null },
      },
      select: {
        id: true, code: true, name: true, zone: true, tier: true,
        latitude: true, longitude: true, phone: true,
        assignments: { where: { isActive: true }, select: { employee: { select: { name: true } } } },
      },
    });

    // คำนวณระยะทาง แล้ว sort
    const withDist = candidates
      .map((a) => ({
        ...a,
        distanceMeters:
          refLat != null && refLng != null && a.latitude != null && a.longitude != null
            ? Math.round(distanceMeters(refLat, refLng, a.latitude!, a.longitude!))
            : null,
      }))
      .sort((a, b) => {
        if (a.distanceMeters == null) return 1;
        if (b.distanceMeters == null) return -1;
        return a.distanceMeters - b.distanceMeters;
      })
      .slice(0, limit);

    return { suggestions: withDist, planDate: planDate.toISOString().slice(0, 10) };
  }

  // ---- Call Confirm — โทรยืนยันนัดหมายวันก่อนเยี่ยม ─────────────────────
  async callConfirm(user: RequestUser, planId: string, dto: import('./dto/visit.dto').CallConfirmDto) {
    const plan = await this.getPlan(user, planId);
    if (plan.status === 'done') throw new BadRequestException('Already visited');
    if (plan.status === 'cancelled') throw new BadRequestException('This plan is already cancelled');

    let newStatus: string = plan.status;
    let rescheduledPlanId: string | null = null;

    if (dto.result === 'confirmed') {
      newStatus = 'confirmed';
    } else if (dto.result === 'rescheduled') {
      newStatus = 'rescheduled';
      // สร้างแผนใหม่สำหรับวันที่เลื่อนไป
      if (dto.rescheduledTo) {
        const newPlan = await this.prisma.visitPlan.create({
          data: {
            agencyId: plan.agencyId,
            employeeId: plan.employeeId,
            planDate: new Date(dto.rescheduledTo),
            status: 'pending',
            note: `Rescheduled from ${plan.planDate.toISOString().slice(0, 10)}`,
            // the person who moved it entered the new date (2026-12-12)
            createdById: user.id,
          },
        });
        rescheduledPlanId = newPlan.id;
      }
    } else if (dto.result === 'cancelled') {
      newStatus = 'cancelled';
    }
    // no_answer: status stays the same

    const updated = await this.prisma.visitPlan.update({
      where: { id: planId },
      data: {
        status: newStatus as any,
        callConfirmAt: new Date(),
        callConfirmResult: dto.result,
        callNote: dto.note,
        rescheduledTo: dto.rescheduledTo ? new Date(dto.rescheduledTo) : undefined,
      },
    });
    void this.auditPlan(user.id, 'update', planId, {
      changes: newStatus !== plan.status ? ['status', 'callConfirmResult'] : ['callConfirmResult'],
      before: { status: plan.status }, after: { status: newStatus, callConfirmResult: dto.result },
      via: 'call_confirm', ...(rescheduledPlanId ? { rescheduledPlanId } : {}),
    });
    if (rescheduledPlanId) {
      void this.auditPlan(user.id, 'create', rescheduledPlanId, { after: { planDate: dto.rescheduledTo, status: 'pending' }, via: 'call_confirm_reschedule' });
    }

    await this.followUps?.syncPlan(planId, { replacedBy: rescheduledPlanId });
    return { updated, rescheduledPlanId };
  }

  // ---- Contact (ผู้เข้าพบ) — อัปเดตหลัง check-in ได้ ----
  async setContact(
    user: RequestUser,
    checkinId: string,
    dto: { contactName?: string; contactPosition?: string; contactPhone?: string },
  ) {
    const emp = await this.requireEmployee(user.id);
    const checkin = await this.prisma.visitCheckin.findUnique({ where: { id: checkinId } });
    if (!checkin) throw new NotFoundException('Check-in not found');
    if (checkin.employeeId !== emp.id) throw new ForbiddenException('This is not your task');
    // Explicit field pick — inline body type is not stripped by the global whitelist.
    const data: { contactName?: string; contactPosition?: string; contactPhone?: string } = {};
    if (dto.contactName !== undefined) data.contactName = dto.contactName;
    if (dto.contactPosition !== undefined) data.contactPosition = dto.contactPosition;
    if (dto.contactPhone !== undefined) data.contactPhone = dto.contactPhone;
    const row = await this.prisma.visitCheckin.update({ where: { id: checkinId }, data });
    // Who was met: the field names only - the contact's phone is never copied into the log.
    void this.auditPlan(user.id, 'update', checkin.visitPlanId, { changes: Object.keys(data).map((k) => k), note: 'visit contact updated' });
    return row;
  }

  // ---- Follow-up tasks ----
  async createFollowUp(user: RequestUser, planId: string, dto: import('./dto/visit.dto').FollowUpDto) {
    const plan = await this.getPlan(user, planId);
    const emp = await this.prisma.employee.findUnique({ where: { userId: user.id } });
    const task = await this.prisma.followUpTask.create({
      data: {
        agencyId: plan.agencyId,
        visitPlanId: plan.id,
        assigneeId: dto.assigneeId ?? plan.employeeId,
        createdById: emp?.id,
        title: dto.title,
        detail: dto.detail,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
      },
    });
    void this.auditPlan(user.id, 'update', plan.id, { note: `follow-up added: ${dto.title ?? ''}`.trim(), followUpId: task?.id });
    return task;
  }

  async listFollowUps(planId: string) {
    return this.prisma.followUpTask.findMany({
      where: { visitPlanId: planId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async toggleFollowUp(user: RequestUser, taskId: string) {
    await this.requireEmployee(user.id);
    const t = await this.prisma.followUpTask.findUnique({ where: { id: taskId } });
    if (!t) throw new NotFoundException('Follow-up task not found');
    const done = t.status !== 'done';
    const row = await this.prisma.followUpTask.update({
      where: { id: taskId },
      data: { status: done ? 'done' : 'open', doneAt: done ? new Date() : null },
    });
    if (t.visitPlanId) {
      void this.auditPlan(user.id, 'update', t.visitPlanId, { note: `follow-up ${done ? 'done' : 'reopened'}: ${t.title ?? ''}`.trim(), followUpId: taskId });
    }
    return row;
  }

  // ---- Photo ----
  async addPhoto(
    user: RequestUser,
    checkinId: string,
    file: UploadFile,
    phase: PhotoPhase,
    coords: { latitude?: number; longitude?: number },
  ) {
    const emp = await this.requireEmployee(user.id);
    const checkin = await this.prisma.visitCheckin.findUnique({ where: { id: checkinId } });
    if (!checkin) throw new NotFoundException('Check-in not found');
    if (checkin.employeeId !== emp.id) throw new ForbiddenException('This is not your task');

    // อัปโหลดขึ้น GCS (หรือ local ตอน dev) แล้วเก็บ url
    const url = await this.storage.save(file);

    const photo = await this.prisma.visitPhoto.create({
      data: {
        checkinId,
        url,
        phase,
        latitude: coords.latitude,
        longitude: coords.longitude,
      },
    });
    void this.auditPlan(user.id, 'update', checkin.visitPlanId, { note: `${phase} photo added`, photoId: photo?.id });
    return photo;
  }

  // ---- Report ----
  /**
   * Attending a visit lets you read it, not write its report (owner, 2026-10-05). getPlan now
   * admits attendees so the visit opens from their own report; the write stays with the
   * salesperson whose visit it is, and with management.
   *
   * Decided on the PERMANENT role: a manager or closer who had switched their view to "sales"
   * used to be refused the report of a visit that was not theirs, which is the opposite of what
   * the owner asked for — they may bring in somebody from another team to do the report.
   */
  private async assertReportIsTheirs(user: RequestUser, plan: { employeeId: string }) {
    // the leader set on a team writes the reports of its visits too (2026-12-10)
    const scope = await this.visitScope(user);
    if (scope && !scope.ids.includes(plan.employeeId)) {
      throw new ForbiddenException('You attended this visit, but its report belongs to the salesperson who made it');
    }
  }

  async submitReport(user: RequestUser, planId: string, dto: ReportDto) {
    const plan = await this.getPlan(user, planId);
    await this.assertReportIsTheirs(user, plan);
    // #routine-visit-redesign — Report completeness is evaluated here, at save time, instead of
    // at checkout. Discussion/Summary and "Result / Next Action" (stored in the existing
    // `conversation` column, relabeled on the frontend) are the two mandatory fields. Other
    // templates are unaffected — they keep the checkout-time gate (see checkout() above).
    // The report-only types (2026-12-08) are the same short report, with nobody's name required.
    if (templateFor(plan) === 'routine_visit' || isReportOnlyType(templateFor(plan))) {
      const missing: string[] = [];
      if (!dto.summary?.trim()) missing.push('Discussion / Summary');
      if (!dto.conversation?.trim()) missing.push('Result / Next Action');
      if (missing.length) {
        throw new BadRequestException({ code: 'REPORT_INCOMPLETE', message: `Please complete the report first — missing: ${missing.join(', ')}`, missing });
      }
    }
    // #call-text-redesign — Call / Text report requires Recipient Name + Discussion/Summary +
    // Result/Next Action (the last stored in the existing `conversation` column). Issue Found optional.
    if (templateFor(plan) === 'call_appointment') {
      const missing: string[] = [];
      if (!dto.recipientName?.trim()) missing.push('Recipient Name');
      if (!dto.summary?.trim()) missing.push('Discussion / Summary');
      if (!dto.conversation?.trim()) missing.push('Result / Next Action');
      if (missing.length) {
        throw new BadRequestException({ code: 'REPORT_INCOMPLETE', message: `Please complete the report first — missing: ${missing.join(', ')}`, missing });
      }
    }
    /**
     * The follow-up that ends the report (owner, 2026-12-08: "must choose a follow-up date ... otherwise it
     * will not let them complete the report"). Checked before anything is written. Only an open plan has to
     * have one: a report finished before this rule stays valid and can still be corrected.
     */
    const live = isLiveStatus(plan.status);
    const next = (await this.followUps?.check(this.followUpFrom(plan, dto.actionPlan), dto.followUp, live)) ?? null;
    const data = {
      purposes: dto.purposes,
      visitType: isReportOnlyType(templateFor(plan)) ? reportVisitType(templateFor(plan), plan.report?.visitType) : dto.visitType,
      summary: dto.summary,
      conversation: dto.conversation,
      problems: dto.problems,
      actionPlan: dto.actionPlan,
      interestLevel: dto.interestLevel,
      newLeads: dto.newLeads,
      // the follow-up date IS the next date of this report, wherever a report shows one
      nextVisitDate: next ? new Date(next.choice.date) : dto.nextVisitDate ? new Date(dto.nextVisitDate) : undefined,
      recipientName: dto.recipientName, // #call-text-redesign
    };
    const saved = await this.prisma.visitReport.upsert({
      where: { visitPlanId: plan.id },
      create: { visitPlanId: plan.id, ...data },
      update: data,
    });

    /**
     * Who else was there (owner, 2026-10-05). Only touched when the report actually carries the
     * field — a report saved by anything that does not know about attendees must not silently
     * clear a list somebody filled in.
     */
    if (dto.attendees !== undefined) {
      const rows = normaliseAttendees(dto.attendees, plan.employeeId);
      const tooMany = attendeeCountError(rows);
      if (tooMany) throw new BadRequestException(tooMany);
      // Replace the set wholesale: the form submits who was there, not a diff.
      await this.prisma.visitAttendee.deleteMany({ where: { visitPlanId: plan.id } });
      if (rows.length) {
        await this.prisma.visitAttendee.createMany({
          data: rows.map((r) => ({ visitPlanId: plan.id, employeeId: r.employeeId, role: r.role, addedById: user.id })),
          skipDuplicates: true,
        });
      }
    }
    // History: which report fields were filled in - their text is the report itself and stays there.
    void this.auditPlan(user.id, 'update', plan.id, {
      changes: ['report', ...Object.keys(data).filter((k) => (data as Record<string, unknown>)[k] !== undefined && (data as Record<string, unknown>)[k] !== null && (data as Record<string, unknown>)[k] !== '')],
      note: 'report saved', ...(dto.attendees !== undefined ? { attendees: Array.isArray(dto.attendees) ? dto.attendees.length : 0 } : {}),
    });
    if (next) await this.finishWithFollowUp(user, plan, next, live);
    // The Report step is the other one that can be last — a plan checked out and given a Next
    // Action is finished the moment its summary and result are saved.
    await settleTerminalStatus(this.prisma, plan.id, this.logger);
    // this plan may itself be the follow-up of an earlier report: its report is what ends that one
    await this.followUps?.syncPlan(plan.id);
    return saved;
  }

  /**
   * Place the follow-up and write it on the plan as its Next Action, so one save finishes the report. The
   * activity and the task are placed FIRST: if that fails the seller is told, the plan is still open, and
   * saving again carries on from there instead of making a second follow-up.
   */
  private async finishWithFollowUp(
    user: RequestUser,
    plan: TemplateLike & { id: string; status: string; communicationType?: string | null; nextActionType?: string | null; nextActionAt?: Date | null },
    next: CheckedFollowUp, live: boolean,
  ) {
    await this.followUps!.place(next, user.id);
    // Call / Text is finished by its next action (see callTextNextAction); the others by settleTerminalStatus
    const done = live && templateFor(plan) === 'call_appointment' && !!plan.communicationType;
    if (!done && plan.nextActionType === next.choice.type && plan.nextActionAt?.getTime() === next.dueAt.getTime()) return;
    await this.prisma.visitPlan.update({
      where: { id: plan.id },
      data: {
        nextActionType: next.choice.type, nextActionAt: next.dueAt, stepUpdatedAt: new Date(), stuckRemindedAt: null,
        ...(done ? { status: 'done' as never } : {}),
      },
    });
    void this.auditPlan(user.id, 'update', plan.id, {
      changes: ['nextActionType', ...(done ? ['status'] : [])], nextActionType: next.choice.type, nextActionAt: next.dueAt,
      ...(done ? { before: { status: plan.status }, after: { status: 'done' } } : {}), via: 'report',
    });
    this.realtime.emitChange('visits', { planId: plan.id });
  }

  // ---- Site Visit Report Dashboard ----
  async reportDashboard(user: RequestUser, date?: string) {
    const targetDate = date ? new Date(date) : new Date();
    const planDate = new Date(targetDate.toISOString().slice(0, 10));

    const roleFilter = await this.buildRoleFilter(user);

    const plans = await this.prisma.visitPlan.findMany({
      where: { planDate, ...roleFilter },
      include: {
        checkin: { select: { withinRadius: true, gpsStatus: true, photos: { select: { id: true } } } },
      },
    });

    const ACTIVE = ['pending', 'waiting_confirmation', 'confirmed', 'on_route'];
    return {
      scheduled: plans.length,
      completed: plans.filter((p) => p.status === 'done').length,
      confirmed: plans.filter((p) => p.status === 'confirmed').length,
      overdue: plans.filter((p) => ACTIVE.includes(p.status) && p.status !== 'confirmed').length,
      cancelled: plans.filter((p) => p.status === 'cancelled').length,
      checkinSuccess: plans.filter((p) => p.checkin?.withinRadius).length,
      // FR22: counted separately rather than folded into either side. These are real visits whose
      // position nobody can confirm, which is a thing for a manager to look at, not a failure.
      checkinNeedsReview: plans.filter((p) => p.checkin && p.checkin.gpsStatus === 'no_gps').length,
      photosUploaded: plans.reduce((s, p) => s + (p.checkin?.photos.length ?? 0), 0),
    };
  }

  // ---- Site Visit Report List ----
  async getReportList(
    user: RequestUser,
    params: {
      from?: string; to?: string; date?: string;
      employeeId?: string; agencyId?: string; status?: string;
      province?: string; agencyLevel?: string; agencyType?: string;
      closerId?: string; workflowTemplate?: string;
    },
  ) {
    const roleFilter = await this.buildRoleFilter(user);
    const where: Prisma.VisitPlanWhereInput = { ...roleFilter };

    // #reporting-R1 — template discriminator for the two currently redesigned guided workflows.
    // Filtering keys on the ACTUAL VisitPlan.workflowTemplate column ONLY — never actionType /
    // visitType / purposes / text labels / regex inference. Only the two R1-supported templates are
    // honored; any other value (incl. legacy/other templates not yet in scope) is ignored and behaves
    // as "All", so a stray query param can never silently drop or reinterpret historical records.
    // The report-only types (2026-12-08) are values of the same column, so they filter the same way.
    const REPORT_TEMPLATE_FILTERS = new Set<string>(['routine_visit', 'call_appointment', ...REPORT_ONLY_KEYS]);
    const templateFilter =
      params.workflowTemplate && REPORT_TEMPLATE_FILTERS.has(params.workflowTemplate)
        ? params.workflowTemplate
        : undefined;
    if (templateFilter) where.workflowTemplate = templateFilter;

    if (params.date) {
      where.planDate = new Date(params.date);
    } else {
      const dateFilter: Prisma.DateTimeFilter = {};
      if (params.from) dateFilter.gte = new Date(params.from);
      if (params.to) dateFilter.lte = new Date(params.to);
      if (Object.keys(dateFilter).length) where.planDate = dateFilter;
    }

    if (params.employeeId) where.employeeId = params.employeeId;
    if (params.agencyId) where.agencyId = params.agencyId;
    if (params.status) where.status = params.status as any;
    if (params.province || params.agencyLevel || params.agencyType) {
      where.agency = {};
      if (params.province) where.agency = { ...where.agency, province: params.province } as any;
      if (params.agencyLevel) where.agency = { ...where.agency, level: params.agencyLevel } as any;
      if (params.agencyType) where.agency = { ...where.agency, type: params.agencyType } as any;
    }

    // Filter by closer's team: find all sales employees in the same team as the closer
    if (params.closerId) {
      const closer = await this.prisma.employee.findUnique({
        where: { id: params.closerId },
        select: { teamId: true },
      });
      if (closer?.teamId) {
        const teamMembers = await this.prisma.employee.findMany({
          where: { teamId: closer.teamId, position: 'sales' },
          select: { id: true },
        });
        const memberIds = teamMembers.map((m) => m.id);
        // Intersect with any existing employeeId filter
        if (params.employeeId) {
          where.employeeId = memberIds.includes(params.employeeId) ? params.employeeId : '__no_match__';
        } else {
          where.employeeId = { in: memberIds };
        }
      }
    }

    const plans = await this.prisma.visitPlan.findMany({
      where,
      orderBy: [{ planDate: 'desc' }, { createdAt: 'desc' }],
      include: {
        agency: { select: { id: true, code: true, name: true, zone: true, province: true, level: true, type: true } },
        employee: { select: { id: true, code: true, name: true, teamId: true } },
        checkin: {
          select: {
            id: true, checkinAt: true, checkOutAt: true, durationMinutes: true,
            withinRadius: true, gpsStatus: true, distanceMeters: true, latitude: true, longitude: true,
            contactName: true, contactPosition: true, contactPhone: true,
            photos: { select: { id: true, url: true, phase: true, takenAt: true } },
          },
        },
        report: true,
        workPhotos: { select: { id: true, url: true, caption: true, takenAt: true } },
        tasks: { where: { status: { not: 'done' }, ...NOT_PRIVATE }, select: { id: true, title: true, dueDate: true } },
        posmTransactions: {
          select: {
            id: true, quantity: true,
            posmItem: { select: { name: true, unit: true } },
          },
        },
      },
    });

    // Gather unique teamIds from plans to look up closers
    const teamIds = [...new Set(plans.map((p) => (p.employee as any).teamId).filter(Boolean))];
    let closersByTeam: Map<string, { id: string; name: string; code: string }> = new Map();
    if (teamIds.length > 0) {
      const closers = await this.prisma.employee.findMany({
        where: { teamId: { in: teamIds }, position: 'closer' },
        select: { id: true, code: true, name: true, teamId: true },
      });
      for (const c of closers) {
        if (c.teamId) closersByTeam.set(c.teamId, { id: c.id, name: c.name, code: c.code });
      }
    }

    // บทสนทนาที่ sale บันทึกไว้ — อยู่คนละตาราง ต้อง join เอง ไม่งั้นรายงานไม่เห็นสิ่งที่ sale กรอก
    const planIds = plans.map((p) => p.id);
    const convs = planIds.length
      ? await this.prisma.conversationLog.findMany({
          where: { visitPlanId: { in: planIds } },
          orderBy: { createdAt: 'desc' },
        }).catch(() => [] as any[])
      : [];
    const authorIds = [...new Set(convs.map((c) => c.authorId).filter(Boolean))];
    const authors = authorIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } }).catch(() => [])
      : [];
    const authorName = new Map(authors.map((u) => [u.id, u.name]));
    const convsByPlan = new Map<string, any[]>();
    for (const c of convs) {
      if (!c.visitPlanId) continue;
      const list = convsByPlan.get(c.visitPlanId) ?? [];
      list.push({ ...c, authorName: authorName.get(c.authorId) ?? '' });
      convsByPlan.set(c.visitPlanId, list);
    }

    const planRows = plans.map((plan) => {
      const teamId = (plan.employee as any).teamId as string | null;
      const closer = teamId ? (closersByTeam.get(teamId) ?? null) : null;
      const posmItems = (plan.posmTransactions as any[]).map((tx) => ({
        name: tx.posmItem.name,
        quantity: tx.quantity,
        unit: tx.posmItem.unit,
      }));
      const { posmTransactions, ...rest } = plan as any;
      return { ...rest, sourceType: 'plan', closer, posmItems, conversationLogs: convsByPlan.get(plan.id) ?? [] };
    });

    // #reporting-R1 — appointment-sourced rows are NOT VisitPlan rows and carry no workflowTemplate,
    // so they can never belong to a specific template. When a template filter is active, suppress them
    // (a "Visit Agency" / "Call / Text" view must show only matching VisitPlan rows). With no template
    // filter ("All"), preserve the existing behavior and include appointment check-in rows unchanged.
    const apptRows = templateFilter ? [] : await this.appointmentCheckinRows(params);
    return [...planRows, ...apptRows].sort(
      (a, b) => new Date(b.planDate).getTime() - new Date(a.planDate).getTime(),
    );
  }

  /**
   * การเข้าพบที่เช็คอินจากหน้า Appointments — คนละตารางกับ VisitCheckin
   * ระบบนั้นบันทึกแค่เวลา ไม่เก็บพิกัด distance/GPS จึงเป็น null (แสดงเป็น n/a)
   */
  private async appointmentCheckinRows(params: { from?: string; to?: string; date?: string; agencyId?: string }) {
    const where: Prisma.AppointmentWhereInput = { checkInAt: { not: null }, deletedAt: null };
    if (params.date) {
      where.apptDate = new Date(params.date);
    } else {
      const f: Prisma.DateTimeFilter = {};
      if (params.from) f.gte = new Date(params.from);
      if (params.to) f.lte = new Date(params.to);
      if (Object.keys(f).length) where.apptDate = f;
    }
    // This is the agency site-visit report: only old-form agency appointments belong in it. A gallery
    // appointment becomes an office visit when the customer arrives, and a Direct Customer one has no
    // agency at all — the report page reads `agency.code` on every row.
    where.meetingMode = null;
    where.agencyId = params.agencyId ? params.agencyId : { not: null };

    const appts = await this.prisma.appointment.findMany({
      where,
      orderBy: { apptDate: 'desc' },
      take: 500,
      include: {
        agency: { select: { id: true, code: true, name: true, zone: true, province: true, level: true, type: true } },
        sale: { select: { id: true, name: true } },
      },
    }).catch(() => [] as any[]);

    return (appts as any[]).map((a) => {
      const mins = a.checkInAt && a.checkOutAt
        ? Math.max(0, Math.round((new Date(a.checkOutAt).getTime() - new Date(a.checkInAt).getTime()) / 60000))
        : null;
      return {
        id: `appt-${a.id}`,
        sourceType: 'appointment',
        planDate: a.apptDate,
        status: a.status === 'completed' ? 'done' : a.status,
        actionType: 'appointment',
        note: [a.customerName ? `Customer: ${a.customerName}` : null, a.purpose, a.notes].filter(Boolean).join(' · '),
        agency: a.agency,
        employee: { id: a.sale?.id ?? '', code: '', name: a.sale?.name ?? '' },
        closer: null,
        checkin: {
          id: `appt-ci-${a.id}`,
          checkinAt: a.checkInAt,
          checkOutAt: a.checkOutAt,
          durationMinutes: mins,
          // หน้า Appointments ไม่ได้ขอพิกัดตอนเช็คอิน — ไม่มีข้อมูลให้แสดงจริง ๆ
          latitude: null, longitude: null, distanceMeters: null, withinRadius: null,
          contactName: a.receptionName ?? null, contactPosition: null, contactPhone: a.contactPhone ?? null,
          photos: [],
        },
        report: null,
        workPhotos: [],
        tasks: [],
        posmItems: [],
        conversationLogs: [],
      };
    });
  }

  // ---- AI Insight ----
  async getAiInsight(user: RequestUser, planId: string) {
    const plan = await this.getPlan(user, planId);
    const agencyId = plan.agencyId;

    // ประวัติการเยี่ยมทั้งหมดของ Agency นี้
    const history = await this.prisma.visitPlan.findMany({
      where: { agencyId, status: 'done' },
      orderBy: { planDate: 'desc' },
      take: 20,
      include: { report: { select: { newLeads: true, interestLevel: true } } },
    });

    const daysSinceLast = history.length > 0
      ? Math.floor((Date.now() - new Date(history[0].planDate).getTime()) / 86400000)
      : 999;

    const totalLeads = history.reduce((s, h) => s + (h.report?.newLeads ?? 0), 0);

    // visits in last 3 months
    const threeMonthsAgo = new Date(); threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
    const recentVisits = history.filter((h) => new Date(h.planDate) >= threeMonthsAgo).length;

    // ความสนใจล่าสุด
    const latestInterest = history[0]?.report?.interestLevel ?? null;

    // Relationship score (0-100)
    const freqScore = Math.min(30, recentVisits * 5);
    const leadScore = Math.min(20, totalLeads * 2);
    const recencyScore = Math.max(0, 50 - Math.floor(daysSinceLast / 3));
    const relationshipScore = freqScore + leadScore + recencyScore;

    const riskLevel =
      relationshipScore >= 70 ? 'low'
      : relationshipScore >= 45 ? 'medium'
      : 'high';

    const suggestRevisitDays =
      daysSinceLast > 30 ? 7
      : daysSinceLast > 14 ? 14
      : 30;

    return {
      daysSinceLast,
      totalVisits: history.length,
      recentVisits,
      totalLeads,
      latestInterest,
      relationshipScore,
      riskLevel,
      suggestRevisitDays,
    };
  }

  /**
   * The plans a report may show (owner, 2026-12-10): management every plan; the leader set on a team
   * that team's; everyone else, closers included, their own and the ones they attended. Returned as
   * an AND, so a caller that sets `employeeId` beside it narrows within it and can never replace it —
   * it used to be `{ employeeId: mine }`, which a `?employeeId=` written after it simply overwrote.
   */
  private async buildRoleFilter(user: RequestUser): Promise<Prisma.VisitPlanWhereInput> {
    const scope = await this.visitScope(user);
    if (!scope) return {};
    return { AND: [{ OR: [{ employeeId: { in: scope.ids } }, { attendees: { some: { employeeId: { in: scope.ids } } } }] }] };
  }

  /** The employees whose plans the workflow board may show: `null` = everybody (management). */
  async boardScope(user: RequestUser): Promise<string[] | null> {
    return (await this.visitScope(user))?.ids ?? null;
  }
}
