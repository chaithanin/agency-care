import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LastVisitCandidate, VISIT_TYPE_LABEL, VisitType, pickLastVisit } from './visit-fields.rules';
import { RequestUser } from '../common/current-user.decorator';
import { assertInternal, seesEveryDeal } from '../common/deal-visibility';
import { ACTIVITY_KIND_DEFS, ActivityKind, isActivityKind, kindOf } from '../visit/activity-kinds';

/**
 * Phase 4 · Visit — one record set for the whole system, READ ONLY.
 *
 * `office_visits` is the primary source and planned visits from `visit_plans` are folded in beside
 * it. Nothing is merged, nothing is moved and neither table's own queries are touched: this service
 * only reads, so the Site Visit Report and Visit Summary pages keep producing exactly what they
 * produce today. The work order is explicit that the combined list must be compared against those
 * pages before it replaces anything — so this adds a view, and takes nothing away.
 */
export type Pipeline = 'planned' | 'pending' | 'completed' | 'cancelled';

/**
 * Where a row sits on the Action Plan board:
 *   planned   — scheduled for a day that has not arrived
 *   pending   — due today or earlier and not finished (waiting for the call / visit / report)
 *   completed — done
 *   cancelled — cancelled, postponed or moved to another date
 */
export function pipelineOf(source: 'office_visit' | 'visit_plan', status: string, at: Date, today: Date = new Date()): Pipeline {
  const s = String(status ?? '').toLowerCase();
  if (source === 'office_visit') return s === 'completed' ? 'completed' : 'pending';
  if (s === 'done' || s === 'completed') return 'completed';
  if (['cancelled', 'postponed', 'rescheduled'].includes(s)) return 'cancelled';
  const day = (d: Date) => new Date(d).toISOString().slice(0, 10);
  return day(at) > day(today) ? 'planned' : 'pending';
}

/** An office visit's kind: the stored one, else the entry type it was filed under (purpose token). */
export function officeKindOf(v: { activityKind?: string | null; purpose?: string | null }): ActivityKind | null {
  if (isActivityKind(v.activityKind)) return v.activityKind;
  const first = String(v.purpose ?? '').split(',')[0]?.trim();
  if (first === 'old_customer' || first === 'walk_in' || first === 'repeat_customer') return 'walk_in_customer';
  if (first === 'new_agency') return 'new_agency';
  if (first === 'agency_appointment' || first === 'agency_no_appointment' || first === 'agency_brings' || first === 'agency') return 'agency_visits_us';
  return null;
}

@Injectable()
export class VisitRecordsService {
  private readonly logger = new Logger(VisitRecordsService.name);

  constructor(private db: PrismaService) {}

  /** Planned visits carry a plan date and a status, not a report — they are shown, never counted as visits. */
  private planStatusLabel(status: string): string {
    return status === 'completed' ? 'Completed' : status === 'cancelled' ? 'Cancelled' : 'Planned';
  }

  async list(user: RequestUser, q: {
    search?: string;
    visitType?: string;
    activityKind?: string;
    saleId?: string;
    agencyId?: string;
    projectId?: string;
    from?: string;
    to?: string;
    includePlanned?: string;
    limit?: string;
  } = {}) {
    // default raised from 300: the old cap meant the tiles read "600 / 300 / 300" whatever the real totals were
    const take = Math.min(Math.max(Number(q.limit) || 1000, 1), 2000);
    const from = q.from ? new Date(q.from) : null;
    const to = q.to ? new Date(`${q.to}T23:59:59.999Z`) : null;
    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) {
      throw new BadRequestException('That date range could not be read.');
    }

    assertInternal(user, 'Visits');
    const where: Record<string, unknown> = { deletedAt: null };
    // A salesperson sees the visits they made or were assigned to; managers see everything. The
    // same shape the Office Visits list already uses, so the two never disagree.
    const mine = !seesEveryDeal(user);
    if (mine) {
      where.OR = [{ saleId: user.id }, { saleIds: { has: user.id } }, { createdById: user.id }];
    }
    if (q.visitType) where.visitType = q.visitType;
    if (q.agencyId) where.agencyId = q.agencyId;
    if (q.projectId) where.projectId = q.projectId;
    // the Sales filter narrows within what the reader may already see; it never widens it
    if (q.saleId && !mine) where.OR = [{ saleId: q.saleId }, { saleIds: { has: q.saleId } }];
    if (from || to) where.visitAt = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };

    const visits = await this.db.officeVisit.findMany({ where, orderBy: { visitAt: 'desc' }, take });

    // planned visits are folded in only when they are wanted and the filters could match them
    const wantPlanned = q.includePlanned !== 'false' && !q.visitType && !q.projectId;
    const plans = wantPlanned
      ? await this.db.visitPlan.findMany({
          where: {
            ...(q.agencyId ? { agencyId: q.agencyId } : {}),
            // a planned visit belongs to the employee it was assigned to (or lists them as a participant)
            ...(mine && user.employeeId ? { OR: [{ employeeId: user.employeeId }, { participantEmployeeIds: { has: user.employeeId } }] } : {}),
            ...(mine && !user.employeeId ? { id: '__none__' } : {}),
            // the manager's Sales filter is a User id; a plan carries an Employee, so go through the link
            ...(q.saleId && !mine ? { employee: { userId: q.saleId } } : {}),
            ...(from || to ? { planDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
          },
          orderBy: { planDate: 'desc' },
          take,
          include: { report: { select: { summary: true, conversation: true, problems: true, recipientName: true, nextVisitDate: true } } },
        }).catch(() => [])
      : [];

    const agencyIds = [...new Set([...visits.map((v) => v.agencyId), ...plans.map((p) => p.agencyId)].filter(Boolean))] as string[];
    const userIds = [...new Set([
      ...visits.flatMap((v) => [v.saleId, ...(v.saleIds ?? []), v.createdById]),
    ].filter(Boolean))] as string[];
    const employeeIds = [...new Set(plans.flatMap((p) => [p.employeeId, ...((p as { participantEmployeeIds?: string[] }).participantEmployeeIds ?? [])]).filter(Boolean))] as string[];
    const projectIds = [...new Set([
      ...visits.map((v) => v.projectId), ...visits.flatMap((v) => (v as { projectsShownIds?: string[] }).projectsShownIds ?? []),
      ...plans.flatMap((p) => (p as { projectsShownIds?: string[] }).projectsShownIds ?? []),
    ].filter(Boolean))] as string[];
    const staffIds = [...new Set(visits.map((v) => v.agencyStaffId).filter(Boolean))] as string[];

    const [agencies, users, employees, projects, staff] = await Promise.all([
      agencyIds.length ? this.db.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      userIds.length ? this.db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
      employeeIds.length ? this.db.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, name: true } }) : [],
      projectIds.length ? this.db.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }) : [],
      staffIds.length ? this.db.agencyStaff.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } }) : [],
    ]);
    const agencyName = new Map(agencies.map((a) => [a.id, a.name]));
    const userName = new Map(users.map((u) => [u.id, u.name]));
    const empName = new Map(employees.map((e) => [e.id, e.name]));
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const staffName = new Map(staff.map((s) => [s.id, s.name]));
    const names = (ids: (string | null | undefined)[], m: Map<string, string>) =>
      [...new Set(ids.filter(Boolean) as string[])].map((id) => m.get(id)).filter(Boolean) as string[];
    const kindLabel = (k: ActivityKind | null) => (k ? ACTIVITY_KIND_DEFS[k].label : null);

    const officeRows = visits.map((v) => {
      const vv = v as typeof v & { activityKind?: string | null; projectsShownMode?: string | null; projectsShownIds?: string[]; result?: string | null; purpose?: string | null };
      const kind = officeKindOf(vv);
      return {
        id: v.id,
        source: 'office_visit' as const,
        at: v.visitAt,
        visitNo: v.visitNo,
        visitType: v.visitType,
        visitTypeLabel: v.visitType ? VISIT_TYPE_LABEL[v.visitType as VisitType] ?? v.visitType : 'Not set',
        activityKind: kind,
        activityKindLabel: kindLabel(kind) ?? (v.visitType ? VISIT_TYPE_LABEL[v.visitType as VisitType] ?? v.visitType : 'Visit'),
        status: v.status,
        pipeline: pipelineOf('office_visit', v.status, v.visitAt),
        by: [v.saleId, ...(v.saleIds ?? [])].filter(Boolean).map((id) => userName.get(id as string)).filter(Boolean)[0]
          ?? (v.createdById ? userName.get(v.createdById) ?? null : null),
        participants: names([v.saleId, ...(v.saleIds ?? [])], userName),
        agencyId: v.agencyId,
        agencyName: v.agencyId ? agencyName.get(v.agencyId) ?? null : null,
        agentName: v.agencyStaffId ? staffName.get(v.agencyStaffId) ?? null : null,
        customerName: v.customerName,
        projectId: v.projectId,
        projectName: v.projectId ? projectName.get(v.projectId) ?? null : null,
        projectsShownMode: vv.projectsShownMode ?? null,
        projectsShown: names(vv.projectsShownIds ?? [], projectName),
        unitNo: v.unitNo,
        note: v.note,
        feedback: v.feedback,
        nextAction: v.nextAction,
        nextVisitDate: v.nextVisitDate,
        discussionTopics: v.discussionTopics ?? [],
        photos: Array.isArray(v.photos) ? v.photos : [],
        photoCount: Array.isArray(v.photos) ? v.photos.length : 0,
        bookingId: v.bookingId,
        planId: null as string | null,
        hasReport: !!(v.note || vv.result || v.feedback),
        report: { summary: v.note ?? null, result: vv.result ?? null, problems: null as string | null, recipient: null as string | null },
      };
    });

    const planRows = plans.map((p) => {
      const pp = p as typeof p & {
        activityKind?: string | null; workflowTemplate?: string | null; communicationType?: string | null;
        participantEmployeeIds?: string[]; projectsShownMode?: string | null; projectsShownIds?: string[];
        startTime?: string | null; previousPlanId?: string | null; nextActionType?: string | null; nextActionAt?: Date | null;
        report?: { summary?: string | null; conversation?: string | null; problems?: string | null; recipientName?: string | null } | null;
      };
      const kind = kindOf(pp);
      const label = kindLabel(kind) ?? 'Call / Text (not chosen yet)';
      return {
        id: p.id,
        source: 'visit_plan' as const,
        at: p.planDate,
        visitNo: null,
        visitType: null,
        visitTypeLabel: label,
        activityKind: kind,
        activityKindLabel: label,
        startTime: pp.startTime ?? null,
        status: this.planStatusLabel(String(p.status)),
        pipeline: pipelineOf('visit_plan', String(p.status), p.planDate),
        by: empName.get(p.employeeId) ?? null,
        participants: names([p.employeeId, ...(pp.participantEmployeeIds ?? [])], empName),
        agencyId: p.agencyId,
        agencyName: agencyName.get(p.agencyId) ?? null,
        agentName: null,
        customerName: null,
        projectId: null,
        projectName: null,
        projectsShownMode: pp.projectsShownMode ?? null,
        projectsShown: names(pp.projectsShownIds ?? [], projectName),
        unitNo: null,
        note: p.note,
        feedback: null,
        nextAction: pp.nextActionType ?? null,
        nextVisitDate: pp.nextActionAt ?? null,
        discussionTopics: p.purpose ?? [],
        photos: [] as unknown[],
        photoCount: 0,
        bookingId: null,
        planId: p.id as string | null,
        previousPlanId: pp.previousPlanId ?? null,
        hasReport: !!pp.report?.summary,
        report: {
          summary: pp.report?.summary ?? null, result: pp.report?.conversation ?? null,
          problems: pp.report?.problems ?? null, recipient: pp.report?.recipientName ?? null,
        },
      };
    });

    const rows = [...officeRows, ...planRows]
      .sort((a, b) => new Date(b.at as Date).getTime() - new Date(a.at as Date).getTime());

    const search = String(q.search ?? '').trim().toLowerCase();
    const bySearch = search
      ? rows.filter((r) =>
          `${r.agencyName ?? ''} ${r.customerName ?? ''} ${r.projectName ?? ''} ${r.by ?? ''} ${r.visitNo ?? ''} ${r.activityKindLabel ?? ''} ${r.participants.join(' ')}`
            .toLowerCase()
            .includes(search))
      : rows;
    const filtered = isActivityKind(q.activityKind) ? bySearch.filter((r) => r.activityKind === q.activityKind) : bySearch;

    const count = (f: (r: (typeof filtered)[number]) => boolean) => filtered.filter(f).length;
    return {
      rows: filtered,
      counts: {
        total: filtered.length,
        logged: count((r) => r.source === 'office_visit'),
        planned: count((r) => r.source === 'visit_plan'),
        withPhotos: count((r) => r.photoCount > 0),
        pipeline: {
          planned: count((r) => r.pipeline === 'planned'),
          pending: count((r) => r.pipeline === 'pending'),
          completed: count((r) => r.pipeline === 'completed'),
          cancelled: count((r) => r.pipeline === 'cancelled'),
        },
      },
      // true when a source hit the row cap: the tiles then describe the newest rows, not everything
      truncated: { officeVisits: visits.length >= take, plans: plans.length >= take, limit: take },
    };
  }

  /**
   * Last Visit = MAX(office_visits.visit_at, visit_checkins.checkin_at), computed on every read.
   *
   * There is no field to type it into. `agencies.last_visit_at` still exists — it is the date
   * somebody recorded before the system did — so it is offered only when nothing has been logged,
   * and it comes back clearly labelled as that rather than as a visit.
   */
  async lastVisit(agencyId: string, reader?: RequestUser) {
    // An agency's Last Visit is an agency fact, not a deal fact — every internal role may read it.
    if (reader) assertInternal(reader, 'Last Visit');
    const [visit, checkin, agency] = await Promise.all([
      this.db.officeVisit.findFirst({
        where: { agencyId, deletedAt: null },
        orderBy: { visitAt: 'desc' },
        select: {
          id: true, visitAt: true, saleId: true, saleIds: true, createdById: true, note: true,
          feedback: true, result: true, nextAction: true, nextVisitDate: true, discussionTopics: true,
        },
      }),
      this.db.visitCheckin.findFirst({
        where: { visitPlan: { agencyId } },
        orderBy: { checkinAt: 'desc' },
        select: { id: true, checkinAt: true, employeeId: true, visitPlanId: true },
      }).catch(() => null),
      this.db.agency.findUnique({ where: { id: agencyId }, select: { lastVisitAt: true } }),
    ]);

    const [user, employee] = await Promise.all([
      visit?.saleId || visit?.createdById
        ? this.db.user.findUnique({ where: { id: (visit.saleId ?? visit.createdById) as string }, select: { name: true } })
        : null,
      checkin?.employeeId
        ? this.db.employee.findUnique({ where: { id: checkin.employeeId }, select: { name: true } })
        : null,
    ]);

    const candidates: LastVisitCandidate[] = [
      visit && {
        at: visit.visitAt,
        source: 'office_visit' as const,
        by: user?.name ?? null,
        discussed: (visit.discussionTopics ?? []).join(', ') || visit.note || null,
        feedback: visit.feedback ?? visit.result ?? null,
        nextAction: visit.nextAction ?? null,
        followUpAt: visit.nextVisitDate ?? null,
        visitId: visit.id,
      },
      checkin && {
        at: checkin.checkinAt,
        source: 'checkin' as const,
        by: employee?.name ?? null,
        visitId: checkin.visitPlanId,
      },
      agency?.lastVisitAt && { at: agency.lastVisitAt, source: 'recorded_before_the_system' as const },
    ].filter(Boolean) as LastVisitCandidate[];

    const picked = pickLastVisit(candidates);
    return {
      agencyId,
      lastVisit: picked,
      /** Always true — this figure is computed on read and there is nowhere to type it in. */
      computed: true,
    };
  }
}
