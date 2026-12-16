import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WorkVisibilityService } from '../common/work-visibility';
import { CustomerSightService } from '../common/customer-sight';
import { ADMIN_ROLES, can } from '../common/role-access';
import { bangkokToday, businessDayStart, dayRangeFilter } from '../common/day-range';
import { CALL_TEXT_TEMPLATE, callTextWhere, completedActivityWhere, notCallTextWhere } from '../common/reporting-metrics';
import { reportOnlyType } from '../common/report-types';
import { connectedCallWhere } from '../calling/agency-phone-match.rules';
import { callTextNoun } from '../common/call-or-text';
import { officeVisitWrittenContains, searchWords } from '../common/written-report';
import type { RequestUser } from '../common/current-user.decorator';

/**
 * Meeting Log — every recorded meeting or contact with an agency or customer, one row each
 * (owner, 2026-11-18: "Please fix this and sync data to be connected to this page").
 *
 * ## What was wrong
 *
 * The tab read ONE table: `meeting_reports`, the report on an old-form appointment. Production has
 * two of them, ever, both from July. The meetings the team actually records live in three other
 * places, so the log was empty for every period anybody would pick. And a one-day window could not
 * work even if there had been rows: the bound was `apptDate lte new Date(to)`, midnight at the
 * START of the last day — Today and Yesterday were empty by construction.
 *
 * ## The sources, each mapped from its own fields
 *
 *   appointment    an Appointment that has a MeetingReport — the old Meeting Log, unchanged
 *   visit plan     a DONE VisitPlan: a site visit, or a Call / Text (workflowTemplate =
 *                  call_appointment, the R2 definition in reporting-metrics.ts), with its
 *                  VisitReport; its ConversationLog only fills in when there is no report at all
 *   office visit   an OfficeVisit that is not deleted — an agency or customer at our office, at a
 *                  project, or online. A gallery appointment that the customer arrived for is
 *                  recorded HERE ("Customer arrived" creates the visit), so it is not listed twice
 *   phone call     a `call_history` row (SureMDM device or the Call Log's manual form) linked to an
 *                  agency by phone number (calling/agency-phone-match.rules.ts) that connected
 *                  (`connectedCallWhere`). Until 2026-11-18 nothing linked a call to an agency, so
 *                  calls were left out. The call log records no purpose, and none is invented: the
 *                  result is the direction and the duration; the AI summary / follow-up, when one
 *                  exists, fills discussion / next action. Its person is an EMPLOYEE id (the device
 *                  owner), or the USER who typed a manual entry when it has no employee.
 *
 * A column a source has no field for is null and the page prints a dash. Nothing is inferred from
 * another column to fill a gap.
 *
 * ## Days
 *
 * Bangkok days, half-open. `planDate` and `apptDate` are date-only keys and are compared with the
 * keys; `visitAt` is an instant and is compared with the instants the Bangkok day spans. A visit at
 * 23:00 on the last day is inside the range, and one at 00:30 the day after is not.
 */

export const MEETING_LOG_CAP = 500;

export const MEETING_LOG_TYPES = {
  appointment: 'Appointment meeting',
  site_visit: 'Site visit',
  call_text: 'Call / Text',
  office_visit: 'Office visit',
  project_visit: 'Project visit',
  online_meeting: 'Online meeting',
  phone_call: 'Phone call',
} as const;
export type MeetingLogType = keyof typeof MEETING_LOG_TYPES;

export interface MeetingLogRow {
  /** Unique across sources — `source:id`. */
  id: string;
  source: 'appointment' | 'visit_plan' | 'office_visit' | 'call_history';
  sourceId: string;
  type: MeetingLogType;
  typeLabel: string;
  /** The Bangkok day the record belongs to, yyyy-mm-dd. */
  day: string;
  /** The real clock time, when the source has one. */
  at: Date | null;
  ref: string | null;
  /** The agency's id, so the row opens it (owner, 2026-12-15, item 26); null when the record has none. */
  agencyId: string | null;
  agencyName: string | null;
  customerName: string | null;
  /** Exactly one of the two ids is set, and it is the kind the source holds. */
  sale: { name: string | null; userId: string | null; employeeId: string | null };
  attendees: string | null;
  purpose: string | null;
  discussion: string | null;
  result: string | null;
  nextAction: string | null;
  nextDate: Date | null;
  interest: string | null;
}

export interface MeetingLogQuery {
  from?: string;
  to?: string;
  search?: string;
  type?: string;
}

/** Whose rows a reader may see: everything, or these USER ids and these EMPLOYEE ids. */
export type MeetingLogScope = { all: true } | { all: false; userIds: string[]; employeeIds: string[] };

/** `close_sale` → `Close sale`. The stored keys are snake_case; the page should not show them raw. */
export function humanize(key?: string | null): string | null {
  const s = String(key ?? '').trim();
  if (!s) return null;
  const spaced = s.replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const list = (parts: Array<string | null | undefined>, sep = ', '): string | null => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const t = String(p ?? '').trim();
    if (t && !seen.has(t)) { seen.add(t); out.push(t); }
  }
  return out.length ? out.join(sep) : null;
};

const blank = (s?: string | null): string | null => (s && s.trim() ? s : null);

/** The type an office visit is listed as. Mirrored exactly by `officeTypeWhere` below. */
export function officeVisitType(v: { meetingMode?: string | null; location?: string | null }): MeetingLogType {
  if (v.meetingMode === 'online_meeting') return 'online_meeting';
  if (v.location === 'project' || v.meetingMode === 'project_visit') return 'project_visit';
  return 'office_visit';
}

/**
 * The same three-way split as a `where`. The explicit `meetingMode: null` branches are deliberate:
 * SQL's `<>` is false for NULL, so `{ not: 'online_meeting' }` alone would drop every walk-in.
 */
function officeTypeWhere(type: MeetingLogType): Prisma.OfficeVisitWhereInput | undefined {
  if (type === 'online_meeting') return { meetingMode: 'online_meeting' };
  if (type === 'project_visit') {
    return { AND: [
      { OR: [{ meetingMode: null }, { meetingMode: { not: 'online_meeting' } }] },
      { OR: [{ location: 'project' }, { meetingMode: 'project_visit' }] },
    ] };
  }
  if (type === 'office_visit') {
    return { AND: [
      { OR: [{ meetingMode: null }, { meetingMode: { notIn: ['online_meeting', 'project_visit'] } }] },
      { location: { not: 'project' } },
    ] };
  }
  return undefined;
}

const dayOfKey = (d: Date) => d.toISOString().slice(0, 10);
const dayOfInstant = (d: Date) => bangkokToday(d);

@Injectable()
export class MeetingLogService {
  private readonly logger = new Logger(MeetingLogService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly visibility: WorkVisibilityService,
  ) {}

  /** The shared customer sight (common/customer-sight.ts), over this service's own two dependencies. */
  private sightSvc?: CustomerSightService;
  private get sights(): CustomerSightService {
    return (this.sightSvc ??= new CustomerSightService(this.db, this.visibility));
  }

  /**
   * Whose meetings this reader sees (owner, 2026-12-10 — the customer sight):
   *
   *   company  manager / super_admin / admin, by EITHER role (`can`)   everything
   *   team     the leader set on a team (Team.leaderId), any role        their team and themselves
   *   self     everyone else, closers included                           their own
   *
   * "Own" is the person on the record: sale, closer, creator or co-seller of an appointment or an
   * office visit (USER ids), and the salesperson or an attendee of a visit plan (EMPLOYEE ids).
   * Until 2026-12-10 the closer ROLE (or position) opened the team it belonged to; now only leading
   * it does, as everywhere the shared sight decides.
   */
  async scopeFor(user: RequestUser): Promise<MeetingLogScope> {
    if (can(user, ADMIN_ROLES)) return { all: true };
    const s = await this.sights.sightFor(user, { deals: false });
    if (s.all) return { all: true };
    return { all: false, userIds: s.userIds, employeeIds: s.employeeIds };
  }

  async list(user: RequestUser, q: MeetingLogQuery = {}) {
    const type = (q.type ?? '').trim();
    if (type && !(type in MEETING_LOG_TYPES)) {
      throw new BadRequestException(`Unknown meeting type "${type}".`);
    }
    const want = (t: MeetingLogType) => !type || type === t;
    const keys = dayRangeFilter(q.from || undefined, q.to || undefined, 'The date range');
    const instants = keys
      ? {
          ...(keys.gte ? { gte: businessDayStart(keys.gte) } : {}),
          ...(keys.lt ? { lt: businessDayStart(keys.lt) } : {}),
        }
      : undefined;
    const words = searchWords(q.search);
    const found = words.length ? await this.searchIds(words) : null;
    const scope = await this.scopeFor(user);
    const take = MEETING_LOG_CAP + 1;

    // ── where clauses ────────────────────────────────────────────────────────
    const apptAnd: Prisma.AppointmentWhereInput[] = [];
    if (!scope.all) {
      apptAnd.push({ OR: [
        { saleId: { in: scope.userIds } },
        { closerId: { in: scope.userIds } },
        { createdById: { in: scope.userIds } },
        { coSaleIds: { hasSome: scope.userIds } },
      ] });
    }
    for (const w of words) {
      const has = { contains: w, mode: 'insensitive' as const };
      apptAnd.push({ OR: [
        { agency: { name: has } },
        { customerName: has },
        { contactPerson: has },
        { sale: { name: has } },
        { report: { is: { OR: [{ topics: has }, { result: has }, { nextAction: has }, { purpose: has }, { attendees: has }] } } },
      ] });
    }
    const apptWhere: Prisma.AppointmentWhereInput = {
      deletedAt: null,
      report: { isNot: null },
      ...(keys ? { apptDate: keys } : {}),
      ...(apptAnd.length ? { AND: apptAnd } : {}),
    };

    const planAnd: Prisma.VisitPlanWhereInput[] = [];
    const planKinds: MeetingLogType[] = (['site_visit', 'call_text'] as MeetingLogType[]).filter(want);
    // every plan that was made, written up or not: both halves and the whole use the one rule
    planAnd.push(planKinds.length === 1 ? (planKinds[0] === 'call_text' ? callTextWhere() : notCallTextWhere()) : completedActivityWhere());
    if (!scope.all) {
      planAnd.push({ OR: [
        { employeeId: { in: scope.employeeIds } },
        { attendees: { some: { employeeId: { in: scope.employeeIds } } } },
      ] });
    }
    for (const w of words) {
      const has = { contains: w, mode: 'insensitive' as const };
      planAnd.push({ OR: [
        { agency: { name: has } },
        { agency: { code: has } },
        { employee: { name: has } },
        // only the boxes the row shows, so a match can always be seen on it
        { report: { is: { OR: [{ summary: has }, { conversation: has }, { problems: has }, { actionPlan: has }] } } },
        { report: { is: null }, id: { in: found!.plans(w) } },
      ] });
    }
    const planWhere: Prisma.VisitPlanWhereInput = {
      ...(keys ? { planDate: keys } : {}),
      AND: planAnd,
    };
    // A reader with no employee record has no visit plans; an empty `in` says so without a query.
    const plansVisible = scope.all || scope.employeeIds.length > 0;

    const officeKinds = (['office_visit', 'project_visit', 'online_meeting'] as MeetingLogType[]).filter(want);
    const officeAnd: Prisma.OfficeVisitWhereInput[] = [];
    if (officeKinds.length === 1) officeAnd.push(officeTypeWhere(officeKinds[0])!);
    if (!scope.all) {
      officeAnd.push({ OR: [
        { saleId: { in: scope.userIds } },
        { saleIds: { hasSome: scope.userIds } },
        { createdById: { in: scope.userIds } },
        { closerId: { in: scope.userIds } },
      ] });
    }
    for (const w of words) {
      const has = { contains: w, mode: 'insensitive' as const };
      const agencyIds = found!.agencies(w);
      const userIds = found!.users(w);
      officeAnd.push({ OR: [
        { customerName: has },
        { newAgencyName: has },
        ...officeVisitWrittenContains(w),
        ...(agencyIds.length ? [{ agencyId: { in: agencyIds } }] : []),
        ...(userIds.length ? [{ saleId: { in: userIds } }, { saleIds: { hasSome: userIds } }] : []),
      ] });
    }
    const officeWhere: Prisma.OfficeVisitWhereInput = {
      deletedAt: null,
      ...(instants ? { visitAt: instants } : {}),
      ...(officeAnd.length ? { AND: officeAnd } : {}),
    };

    // Phone calls: linked to an agency, connected; the person is an EMPLOYEE id (device owner) or,
    // for a manual entry, the USER who typed it - so the scope is checked against both id kinds.
    const callAnd: Prisma.CallHistoryWhereInput[] = [];
    if (!scope.all) {
      callAnd.push({ OR: [
        { employeeId: { in: scope.employeeIds } },
        { createdById: { in: scope.userIds } },
      ] });
    }
    for (const w of words) {
      const has = { contains: w, mode: 'insensitive' as const };
      const agencyIds = found!.agencies(w);
      const employeeIds = found!.employees(w);
      callAnd.push({ OR: [
        { contactName: has },
        { summary: has },
        { followUp: has },
        ...(agencyIds.length ? [{ agencyId: { in: agencyIds } }] : []),
        ...(employeeIds.length ? [{ employeeId: { in: employeeIds } }] : []),
      ] });
    }
    const callWhere: Prisma.CallHistoryWhereInput = {
      agencyId: { not: null },
      ...connectedCallWhere(),
      ...(instants ? { startedAt: instants } : {}),
      ...(callAnd.length ? { AND: callAnd } : {}),
    };

    // ── fetch ────────────────────────────────────────────────────────────────
    const [appts, plans, visits, calls] = await Promise.all([
      want('appointment')
        ? this.db.appointment.findMany({
            where: apptWhere,
            orderBy: [{ apptDate: 'desc' }, { startTime: 'desc' }],
            take,
            select: {
              id: true, apptNo: true, apptDate: true, startTime: true, apptType: true, meetingType: true,
              purpose: true, customerName: true, saleId: true, agencyId: true,
              agency: { select: { name: true } },
              sale: { select: { id: true, name: true } },
              report: {
                select: {
                  purpose: true, attendees: true, result: true, nextAction: true, topics: true,
                  interestScore: true, nextApptDate: true,
                },
              },
            },
          })
        : Promise.resolve([]),
      planKinds.length && plansVisible
        ? this.db.visitPlan.findMany({
            where: planWhere,
            orderBy: [{ planDate: 'desc' }, { id: 'desc' }],
            take,
            select: {
              id: true, planDate: true, agencyId: true, workflowTemplate: true, communicationType: true, plannedCommunicationType: true, communicationAt: true,
              actionType: true, purpose: true, outcome: true, nextActionType: true, nextActionAt: true,
              agency: { select: { name: true } },
              employee: { select: { id: true, name: true } },
              checkin: { select: { checkinAt: true, contactName: true, contactPosition: true } },
              attendees: { select: { employee: { select: { name: true } } } },
              report: {
                select: {
                  purposes: true, summary: true, conversation: true, problems: true, actionPlan: true, recipientName: true,
                  interestLevel: true, nextVisitDate: true,
                },
              },
            },
          })
        : Promise.resolve([]),
      officeKinds.length
        ? this.db.officeVisit.findMany({ where: officeWhere, orderBy: { visitAt: 'desc' }, take })
        : Promise.resolve([]),
      want('phone_call')
        ? this.db.callHistory.findMany({
            where: callWhere,
            orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
            take,
            select: {
              id: true, agencyId: true, employeeId: true, createdById: true, direction: true, contactName: true,
              startedAt: true, createdAt: true, durationSec: true, summary: true, followUp: true,
            },
          })
        : Promise.resolve([]),
    ]);

    // ── lookups the office visits and report-less plans need ─────────────────
    const reportless = (plans as any[]).filter((p) => !p.report).map((p) => p.id as string);
    const officeAgencyIds = [...new Set([...(visits as any[]), ...(calls as any[])].map((v) => v.agencyId).filter(Boolean))] as string[];
    const officeUserIds = [...new Set([
      ...(visits as any[]).flatMap((v) => [v.saleId, ...(Array.isArray(v.saleIds) ? v.saleIds : []), v.createdById, v.closerId]),
      // a manual call entry with no employee record is shown under the user who typed it
      ...(calls as any[]).filter((c) => !c.employeeId).map((c) => c.createdById),
    ].filter(Boolean))] as string[];
    const staffIds = [...new Set((visits as any[]).map((v) => v.agencyStaffId).filter(Boolean))] as string[];
    const callEmployeeIds = [...new Set((calls as any[]).map((c) => c.employeeId).filter(Boolean))] as string[];
    const callEmployees = callEmployeeIds.length
      ? await this.db.employee.findMany({ where: { id: { in: callEmployeeIds } }, select: { id: true, name: true } })
      : [];
    const employeeName = new Map((callEmployees as any[]).map((e) => [e.id, e.name as string]));
    const [logs, agencies, users, staff] = await Promise.all([
      reportless.length
        ? this.db.conversationLog.findMany({ where: { visitPlanId: { in: reportless } }, orderBy: { createdAt: 'desc' } })
        : Promise.resolve([]),
      officeAgencyIds.length
        ? this.db.agency.findMany({ where: { id: { in: officeAgencyIds } }, select: { id: true, name: true } })
        : Promise.resolve([]),
      officeUserIds.length
        ? this.db.user.findMany({ where: { id: { in: officeUserIds } }, select: { id: true, name: true } })
        : Promise.resolve([]),
      staffIds.length
        ? this.db.agencyStaff.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } })
        : Promise.resolve([]),
    ]);
    const latestLog = new Map<string, any>();
    for (const l of logs as any[]) if (l.visitPlanId && !latestLog.has(l.visitPlanId)) latestLog.set(l.visitPlanId, l);
    const agencyName = new Map((agencies as any[]).map((a) => [a.id, a.name as string]));
    const userName = new Map((users as any[]).map((u) => [u.id, u.name as string]));
    const staffName = new Map((staff as any[]).map((s) => [s.id, s.name as string]));

    // ── map ──────────────────────────────────────────────────────────────────
    const rows: MeetingLogRow[] = [
      ...(appts as any[]).map((a) => this.fromAppointment(a)),
      ...(plans as any[]).map((p) => this.fromPlan(p, latestLog.get(p.id))),
      ...(visits as any[]).map((v) => this.fromOfficeVisit(v, agencyName, userName, staffName)),
      ...(calls as any[]).map((c) => this.fromCall(c, agencyName, employeeName, userName)),
    ].sort(newestFirst);

    const capped = appts.length > MEETING_LOG_CAP || plans.length > MEETING_LOG_CAP
      || visits.length > MEETING_LOG_CAP || calls.length > MEETING_LOG_CAP || rows.length > MEETING_LOG_CAP;
    // When capped, the true total is counted, never added up from the rows that were cut.
    let total = rows.length;
    if (capped) {
      const [a, p, v, c] = await Promise.all([
        want('appointment') ? this.db.appointment.count({ where: apptWhere }) : Promise.resolve(0),
        planKinds.length && plansVisible ? this.db.visitPlan.count({ where: planWhere }) : Promise.resolve(0),
        officeKinds.length ? this.db.officeVisit.count({ where: officeWhere }) : Promise.resolve(0),
        want('phone_call') ? this.db.callHistory.count({ where: callWhere }) : Promise.resolve(0),
      ]);
      total = a + p + v + c;
    }
    const shown = rows.slice(0, MEETING_LOG_CAP);
    return {
      rows: shown,
      total,
      capped,
      cap: MEETING_LOG_CAP,
      /** Only when every row is here — a share of a capped list is not a figure about the period. */
      withNextAction: capped ? null : shown.filter((r) => r.nextAction).length,
      types: MEETING_LOG_TYPES,
    };
  }

  /**
   * The search runs in the database, every word in a name or in what was written about the meeting
   * (2026-12-08). `office_visits` and `call_history` have no agency or staff relation and a
   * conversation log no plan relation, so those names and words are matched to ids first.
   */
  private async searchIds(words: string[]) {
    const pick = {
      where: { OR: words.map((w) => ({ name: { contains: w, mode: 'insensitive' as const } })) },
      select: { id: true, name: true },
      take: 2000,
    };
    const [agencies, users, employees, logs] = await Promise.all([
      this.db.agency.findMany(pick),
      this.db.user.findMany(pick),
      this.db.employee.findMany(pick),
      this.db.conversationLog.findMany({
        where: {
          visitPlanId: { not: null },
          OR: words.flatMap((w) => ['topic', 'details', 'result', 'nextAction'].map((f) => ({ [f]: { contains: w, mode: 'insensitive' as const } }))),
        },
        select: { visitPlanId: true, topic: true, details: true, result: true, nextAction: true },
        orderBy: { createdAt: 'desc' },
        take: 2000,
      }),
    ]);
    const ids = (rows: Array<{ id: string; name: string | null }>) => (w: string) =>
      rows.filter((r) => (r.name ?? '').toLowerCase().includes(w)).map((r) => r.id);
    return {
      agencies: ids(agencies),
      users: ids(users),
      employees: ids(employees),
      plans: (w: string) => logs
        .filter((l) => [l.topic, l.details, l.result, l.nextAction].some((t) => (t ?? '').toLowerCase().includes(w)))
        .map((l) => l.visitPlanId as string),
    };
  }

  private fromAppointment(a: any): MeetingLogRow {
    const r = a.report ?? {};
    const showroom = a.apptType === 'showroom' || a.apptType === 'marina_office';
    return {
      id: `appointment:${a.id}`,
      source: 'appointment',
      sourceId: a.id,
      type: 'appointment',
      typeLabel: showroom ? 'Showroom meeting' : MEETING_LOG_TYPES.appointment,
      day: dayOfKey(new Date(a.apptDate)),
      at: a.startTime ?? null,
      ref: a.apptNo ?? null,
      agencyId: a.agencyId ?? null,
      agencyName: a.agency?.name ?? null,
      customerName: blank(a.customerName),
      sale: { name: a.sale?.name ?? null, userId: a.sale?.id ?? a.saleId ?? null, employeeId: null },
      attendees: blank(r.attendees),
      purpose: blank(r.purpose) ?? blank(a.purpose) ?? humanize(a.meetingType),
      discussion: blank(r.topics),
      result: blank(r.result),
      nextAction: blank(r.nextAction),
      nextDate: r.nextApptDate ?? null,
      interest: r.interestScore != null ? `${r.interestScore}/5` : null,
    };
  }

  private fromPlan(p: any, log: any | undefined): MeetingLogRow {
    const r = p.report;
    const isCall = p.workflowTemplate === CALL_TEXT_TEMPLATE;
    const label = isCall
      // Call or Text by what was recorded, else by what was chosen at plan time (2026-11-30); only a
      // plan that says neither is still "Call / Text".
      ? callTextNoun(p)
      // a report type without a visit (2026-12-08) is listed here under the name it was filed as
      : reportOnlyType(p.workflowTemplate)?.label ?? MEETING_LOG_TYPES.site_visit;
    const purposes: string[] = r?.purposes?.length ? r.purposes : p.purpose?.length ? p.purpose : [];
    const contact = p.checkin?.contactName
      ? (p.checkin.contactPosition ? `${p.checkin.contactName} (${p.checkin.contactPosition})` : p.checkin.contactName)
      : null;
    return {
      id: `visit_plan:${p.id}`,
      source: 'visit_plan',
      sourceId: p.id,
      type: isCall ? 'call_text' : 'site_visit',
      typeLabel: label,
      day: dayOfKey(new Date(p.planDate)),
      at: p.checkin?.checkinAt ?? p.communicationAt ?? null,
      ref: null,
      agencyId: p.agencyId ?? null,
      agencyName: p.agency?.name ?? null,
      customerName: null,
      // VisitPlan.employeeId is an EMPLOYEE id — never pass it as a user id.
      sale: { name: p.employee?.name ?? null, userId: null, employeeId: p.employee?.id ?? null },
      attendees: list([contact, r?.recipientName, ...(p.attendees ?? []).map((x: any) => x.employee?.name)]),
      purpose: list(purposes.map(humanize)) ?? humanize(p.actionType) ?? (r ? null : blank(log?.topic)),
      discussion: r
        ? (blank(r.problems) ? list([r.summary, `Problems: ${r.problems}`], '\n') : blank(r.summary))
        : blank(log?.details),
      // The report form labels `conversation` "Result / Next Action"; `summary` is the discussion.
      result: (r ? blank(r.conversation) : blank(log?.result)) ?? humanize(p.outcome),
      nextAction: humanize(p.nextActionType) ?? (r ? blank(r.actionPlan) : blank(log?.nextAction)),
      nextDate: p.nextActionAt ?? r?.nextVisitDate ?? log?.nextVisitDate ?? null,
      interest: humanize(r ? r.interestLevel : log?.interestLevel),
    };
  }

  private fromOfficeVisit(
    v: any,
    agencyName: Map<string, string>,
    userName: Map<string, string>,
    staffName: Map<string, string>,
  ): MeetingLogRow {
    const type = officeVisitType(v);
    const saleIds: string[] = Array.isArray(v.saleIds) && v.saleIds.length ? v.saleIds : v.saleId ? [v.saleId] : [];
    const primary: string | null = saleIds[0] ?? v.createdById ?? null;
    const others = saleIds.filter((id) => id !== primary).map((id) => userName.get(id));
    const closer = v.closerId && v.closerId !== primary ? userName.get(v.closerId) : null;
    return {
      id: `office_visit:${v.id}`,
      source: 'office_visit',
      sourceId: v.id,
      type,
      typeLabel: MEETING_LOG_TYPES[type],
      day: dayOfInstant(new Date(v.visitAt)),
      at: v.visitAt,
      ref: v.visitNo ?? null,
      agencyId: v.agencyId ?? null,
      agencyName: (v.agencyId ? agencyName.get(v.agencyId) : null) ?? blank(v.newAgencyName),
      customerName: blank(v.customerName),
      sale: { name: primary ? userName.get(primary) ?? null : null, userId: primary, employeeId: null },
      attendees: list([v.agencyStaffId ? staffName.get(v.agencyStaffId) : null, ...others, closer]),
      purpose: list(String(v.purpose ?? '').split(',').map(humanize)),
      discussion: list([(v.discussionTopics ?? []).join(', '), v.note, v.feedback ? `Feedback: ${v.feedback}` : null], ' · '),
      result: blank(v.result),
      nextAction: blank(v.nextAction),
      nextDate: v.nextVisitDate ?? null,
      interest: null,
    };
  }

  private fromCall(
    c: any,
    agencyName: Map<string, string>,
    employeeName: Map<string, string>,
    userName: Map<string, string>,
  ): MeetingLogRow {
    // CallHistory.employeeId is an EMPLOYEE id (the device owner); createdById is a USER id.
    const sale = c.employeeId
      ? { name: employeeName.get(c.employeeId) ?? null, userId: null, employeeId: c.employeeId as string }
      : c.createdById
        ? { name: userName.get(c.createdById) ?? null, userId: c.createdById as string, employeeId: null }
        : { name: null, userId: null, employeeId: null };
    return {
      id: `call_history:${c.id}`,
      source: 'call_history',
      sourceId: c.id,
      type: 'phone_call',
      typeLabel: MEETING_LOG_TYPES.phone_call,
      day: dayOfInstant(new Date(c.startedAt ?? c.createdAt)),
      at: c.startedAt ?? null,
      ref: null,
      agencyId: c.agencyId ?? null,
      agencyName: c.agencyId ? agencyName.get(c.agencyId) ?? null : null,
      customerName: null,
      sale,
      // the name the phone's address book has for the other party
      attendees: blank(c.contactName),
      purpose: null, // the call log records no purpose - never invented
      discussion: blank(c.summary),
      result: list([c.direction === 'inbound' ? 'Incoming call' : 'Outgoing call', callDuration(c.durationSec)], ' · '),
      nextAction: blank(c.followUp),
      nextDate: null,
      interest: null,
    };
  }
}

/** 0:42 → "42s", 3:05 → "3m 5s", 1:02:00 → "1h 2m". Null when the source has no duration. */
export function callDuration(sec?: number | null): string | null {
  if (sec == null || !(sec > 0)) return null;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h) return `${h}h ${m}m`;
  if (m) return s ? `${m}m ${s}s` : `${m}m`;
  return `${s}s`;
}

/** Newest day first; inside a day, the later clock time first, and rows with no time after. */
function newestFirst(a: MeetingLogRow, b: MeetingLogRow): number {
  if (a.day !== b.day) return a.day < b.day ? 1 : -1;
  const ta = a.at ? new Date(a.at).getTime() : -Infinity;
  const tb = b.at ? new Date(b.at).getTime() : -Infinity;
  if (ta !== tb) return tb > ta ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
