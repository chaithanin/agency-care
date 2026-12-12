import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OFFICE_VISIT_ADMINS, mayOpenOfficeVisit } from './office-visit-access';
import { PlanForPhotos, PlanPhotoRows, dayText, markLettersOfPlan, photosOfPlans, plannedByOf } from './visit-photos.rules';
import { isVisitManager, planAccess } from '../visit/visit-access';
import {
  LastVisitCandidate, VISIT_TYPE_LABEL, VisitType, isVisitType, pickLastVisit, visitTypeOf, visitTypeWhere,
} from './visit-fields.rules';
import { planTypeLabel, planTypeWhere } from '../common/report-types';
import { RequestUser } from '../common/current-user.decorator';
import { assertInternal, seesEveryDeal } from '../common/deal-visibility';
import { businessInstants, dayRangeFilter } from '../common/day-range';
import {
  PLAN_WRITTEN_SELECT, officeVisitWritten, officeVisitWrittenContains, planWritten, planWrittenContains,
  readPlanConversations, searchWords,
} from '../common/written-report';

/**
 * Phase 4 · Visit — one record set for the whole system, READ ONLY.
 *
 * `office_visits` is the primary source and planned visits from `visit_plans` are folded in beside
 * it. Nothing is merged, nothing is moved and neither table's own queries are touched: this service
 * only reads, so the Site Visit Report and Visit Summary pages keep producing exactly what they
 * produce today. The work order is explicit that the combined list must be compared against those
 * pages before it replaces anything — so this adds a view, and takes nothing away.
 */
@Injectable()
export class VisitRecordsService {
  private readonly logger = new Logger(VisitRecordsService.name);

  constructor(private db: PrismaService) {}

  /**
   * Planned visits carry a plan date and a status, not a report — they are shown, never counted as visits.
   * A finished plan's status is `done`; 'completed' is not a VisitStatus, so every finished plan read
   * "Planned" here until 2026-12-08.
   */
  private planStatusLabel(status: string): string {
    return status === 'done' ? 'Completed' : status === 'cancelled' ? 'Cancelled'
      : status === 'rescheduled' || status === 'postponed' ? 'Moved' : 'Planned';
  }

  async list(user: RequestUser, q: {
    search?: string;
    visitType?: string;
    saleId?: string;
    agencyId?: string;
    projectId?: string;
    from?: string;
    to?: string;
    includePlanned?: string;
    limit?: string;
  } = {}) {
    const take = Math.min(Math.max(Number(q.limit) || 300, 1), 1000);
    // This site already refused a malformed range, which is why its rule is now the shared one — see
    // `dayRangeFilter`. Going through it adds what the hand-rolled check could not catch: a day that
    // parses but does not exist, like 2026-02-30, which used to slide through as 2 March.
    const visitRange = dayRangeFilter(q.from, q.to, 'That date range');

    assertInternal(user, 'Visits');
    const where: Record<string, unknown> = { deletedAt: null };
    const words = searchWords(q.search);
    const found = words.length ? await this.searchWhere(words) : null;
    const and: object[] = found ? [...found.visits] : [];
    // A salesperson sees the visits they made or were assigned to; managers see everything. The
    // same shape the Office Visits list already uses, so the two never disagree.
    const mine = !seesEveryDeal(user);
    if (mine) {
      where.OR = [{ saleId: user.id }, { saleIds: { has: user.id } }, { createdById: user.id }];
    }
    // Call, Text and We Visit the Agency Office are plans; every other type is an office visit, and a
    // few of them are also plans reported as that type (2026-12-08).
    const planType = q.visitType ? planTypeWhere(q.visitType) : null;
    const officeType = !q.visitType || isVisitType(q.visitType) || !planType;
    if (q.visitType) {
      const byType = visitTypeWhere(q.visitType);
      // beside the reader's own `OR`, never in place of it
      if ('OR' in byType) and.push(byType);
      else Object.assign(where, byType);
    }
    if (q.agencyId) where.agencyId = q.agencyId;
    if (q.projectId) where.projectId = q.projectId;
    // the Sales filter narrows within what the reader may already see; it never widens it
    if (q.saleId && !mine) where.OR = [{ saleId: q.saleId }, { saleIds: { has: q.saleId } }];
    if (visitRange) where.visitAt = businessInstants(visitRange); // visitAt is a timestamp; planDate below keeps the keys

    if (and.length) where.AND = and;

    const visits = officeType ? await this.db.officeVisit.findMany({ where, orderBy: { visitAt: 'desc' }, take }) : [];

    // planned visits are folded in only when they are wanted and the filters could match them
    const wantPlanned = q.includePlanned !== 'false' && (!q.visitType || !!planType) && !q.projectId;
    // The Sales filter names a user; a plan belongs to their employee record. Without this the filter
    // narrowed the office visits and left everybody's plans beside them.
    const saleEmployees = wantPlanned && q.saleId && !mine
      ? (await this.db.employee.findMany({ where: { userId: q.saleId }, select: { id: true } })).map((e) => e.id)
      : null;
    const plans = wantPlanned
      ? await this.db.visitPlan.findMany({
          where: {
            ...(q.agencyId ? { agencyId: q.agencyId } : {}),
            // a planned visit belongs to the employee it was assigned to
            ...(mine && user.employeeId ? { employeeId: user.employeeId } : {}),
            ...(mine && !user.employeeId ? { id: '__none__' } : {}),
            ...(saleEmployees ? { employeeId: { in: saleEmployees } } : {}),
            ...(visitRange ? { planDate: visitRange } : {}),
            AND: [...(planType ? [planType] : []), ...(found?.plans ?? [])],
          },
          include: { report: PLAN_WRITTEN_SELECT.report },
          orderBy: { planDate: 'desc' },
          take,
        }).catch((e: Error) => { this.logger.warn(`Plans left out of Visits: ${e.message}`); return []; })
      : [];
    const talks = await readPlanConversations(this.db, plans.map((p) => p.id), (why) => this.logger.warn(`Conversation logs not read: ${why}`));
    // The plans' own photos, who entered each plan, and what the reader may change - each read once
    // for the whole page (2026-12-12), never once per row.
    const [photoRows, createdInHistory, viewer] = await Promise.all([
      this.planPhotoRows(plans),
      this.planCreatorsInHistory(plans.filter((p) => !p.createdById).map((p) => p.id)),
      this.viewerOf(user),
    ]);
    const planPhotos = photosOfPlans(plans, photoRows);
    const plannedBy = new Map(plans.map((p) => [p.id, plannedByOf(p, createdInHistory.get(p.id))]));

    const agencyIds = [...new Set([...visits.map((v) => v.agencyId), ...plans.map((p) => p.agencyId)].filter(Boolean))] as string[];
    const userIds = [...new Set([
      ...visits.flatMap((v) => [v.saleId, ...(v.saleIds ?? []), v.createdById]),
      ...[...plannedBy.values()].map((b) => (b?.kind === 'user' ? b.userId : null)),
    ].filter(Boolean))] as string[];
    const employeeIds = [...new Set(plans.map((p) => p.employeeId).filter(Boolean))] as string[];
    const projectIds = [...new Set(visits.map((v) => v.projectId).filter(Boolean))] as string[];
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
    // The person a row reads as "Visited by": the first salesperson with a name, else whoever recorded it.
    // Their id travels with the name so the page can show their face (2026-12-12).
    const visitedBy = (v: { saleId: string | null; saleIds: string[] | null; createdById: string | null }) =>
      [v.saleId, ...(v.saleIds ?? [])].find((id) => !!id && userName.has(id))
      ?? (v.createdById && userName.has(v.createdById) ? v.createdById : null);

    const rows = [
      ...visits.map((v) => ({
        id: v.id,
        source: 'office_visit' as const,
        at: v.visitAt,
        visitNo: v.visitNo,
        visitType: visitTypeOf(v) ?? v.visitType,
        visitTypeLabel: VISIT_TYPE_LABEL[visitTypeOf(v) as VisitType] ?? v.visitType ?? 'Not set',
        status: v.status,
        by: (visitedBy(v) && userName.get(visitedBy(v) as string)) || null,
        byUserId: visitedBy(v) ?? null,
        byEmployeeId: null as string | null,
        plannedBy: null as PlannedByOut,
        agencyId: v.agencyId,
        agencyName: v.agencyId ? agencyName.get(v.agencyId) ?? null : null,
        agentName: v.agencyStaffId ? staffName.get(v.agencyStaffId) ?? null : null,
        customerName: v.customerName,
        projectId: v.projectId,
        projectName: v.projectId ? projectName.get(v.projectId) ?? null : null,
        unitNo: v.unitNo,
        note: v.note,
        feedback: v.feedback,
        nextAction: v.nextAction,
        nextVisitDate: v.nextVisitDate,
        discussionTopics: v.discussionTopics ?? [],
        photos: Array.isArray(v.photos) ? v.photos : [],
        photoCount: Array.isArray(v.photos) ? v.photos.length : 0,
        // the rule that lets them open and edit the visit (office-visit-access.ts)
        canAddPhoto: mayOpenOfficeVisit({ userId: user.id, role: user.role, position: viewer.position }, v),
        bookingId: v.bookingId,
        written: officeVisitWritten(v),
      })),
      ...plans.map((p) => ({
        id: p.id,
        source: 'visit_plan' as const,
        at: p.planDate,
        visitNo: null,
        visitType: null,
        // "Call", "Text", "Old Customer" ...; a plan from before the types is just a planned visit
        visitTypeLabel: planTypeLabel(p) ?? 'Planned visit',
        status: this.planStatusLabel(String(p.status)),
        by: empName.get(p.employeeId) ?? null,
        byUserId: null as string | null,
        byEmployeeId: p.employeeId,
        plannedBy: plannedByOut(plannedBy.get(p.id) ?? null, userName),
        agencyId: p.agencyId,
        agencyName: agencyName.get(p.agencyId) ?? null,
        agentName: null,
        customerName: null,
        projectId: null,
        projectName: null,
        unitNo: null,
        note: p.note,
        feedback: null,
        nextAction: null,
        nextVisitDate: null,
        discussionTopics: p.purpose ?? [],
        photos: planPhotos.get(p.id) ?? [],
        photoCount: planPhotos.get(p.id)?.length ?? 0,
        // the plan's write rule (visit-access.ts) - the work-photo upload asks the same plan
        canAddPhoto: planAccess({ role: user.role, employeeId: viewer.employeeId }, { employeeId: p.employeeId }).write,
        bookingId: null,
        written: planWritten(p, talks.get(p.id)),
      })),
    ].sort((a, b) => new Date(b.at as Date).getTime() - new Date(a.at as Date).getTime());

    // The database has narrowed the rows already; this is the exact rule, on the words the list shows.
    const filtered = words.length
      ? rows.filter((r) => {
          const hay = [r.agencyName, r.agentName, r.customerName, r.projectName, r.by, r.visitNo, r.written].filter(Boolean).join(' ').toLowerCase();
          return words.every((w) => hay.includes(w));
        })
      : rows;

    return {
      rows: filtered,
      counts: {
        total: filtered.length,
        logged: filtered.filter((r) => r.source === 'office_visit').length,
        planned: filtered.filter((r) => r.source === 'visit_plan').length,
        withPhotos: filtered.filter((r) => r.photoCount > 0).length,
      },
    };
  }

  /**
   * Every photo of these plans, from the five places a plan keeps them (visit-photos.rules.ts): one
   * read per place for the whole page. A place that cannot be read is left out with a warning - a
   * photo is never a reason for the list itself to fail.
   */
  private async planPhotoRows(plans: PlanForPhotos[]): Promise<PlanPhotoRows> {
    const empty: PlanPhotoRows = { checkins: [], work: [], attachments: [], marks: [], conversations: [] };
    if (!plans.length) return empty;
    const ids = plans.map((p) => p.id);
    const letters = [...new Set(plans.flatMap((p) => markLettersOfPlan(p)))];
    const days = [...new Set(plans.map((p) => dayText(p.planDate)))].map((d) => new Date(`${d}T00:00:00.000Z`));
    const read = async <T>(what: string, q: () => Promise<T[]>): Promise<T[]> => {
      try { return await q(); } catch (e) { this.logger.warn(`Visit photos: ${what} not read: ${(e as Error).message}`); return []; }
    };
    const [checkins, work, attachments, marks, conversations] = await Promise.all([
      read('check-in photos', () => this.db.visitCheckin.findMany({
        where: { visitPlanId: { in: ids } },
        select: { visitPlanId: true, photos: { select: { url: true, phase: true, takenAt: true }, orderBy: { takenAt: 'asc' } } },
      })),
      read('work photos', () => this.db.visitWorkPhoto.findMany({
        where: { visitPlanId: { in: ids } },
        select: { visitPlanId: true, url: true, caption: true, takenAt: true },
        orderBy: { takenAt: 'asc' },
      })),
      read('plan files', () => this.db.attachment.findMany({
        where: { entity: 'visit_plan', entityId: { in: ids } },
        select: { id: true, entityId: true, name: true, contentType: true, size: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      })),
      // no key to the plan: the cells of these agencies, sellers and days; photosOfPlans pairs them
      read('Agency Matrix photos', () => this.db.agencyActivityMark.findMany({
        where: {
          agencyId: { in: [...new Set(plans.map((p) => p.agencyId))] },
          employeeId: { in: [...new Set(plans.map((p) => p.employeeId))] },
          date: { in: days },
          activityType: { in: letters },
        },
        select: { agencyId: true, employeeId: true, date: true, activityType: true, photoUrl: true, preCheck: true, updatedAt: true },
        take: 5000,
      })),
      read('conversation log files', () => this.db.conversationLog.findMany({
        where: { visitPlanId: { in: ids } },
        select: { visitPlanId: true, attachments: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      })),
    ]);
    return { checkins, work, attachments, marks, conversations };
  }

  /**
   * Who made a plan from before `visit_plans.created_by_id`: the user on its History "create" row,
   * which `VisitService.createPlan` has written for a single plan since 2026-12-01.
   */
  private async planCreatorsInHistory(planIds: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!planIds.length) return out;
    try {
      const rows = await this.db.auditLog.findMany({
        where: { entity: 'visit_plan', action: 'create', entityId: { in: planIds }, userId: { not: null } },
        select: { entityId: true, userId: true },
        orderBy: { createdAt: 'asc' },
      });
      for (const r of rows) if (r.entityId && r.userId && !out.has(r.entityId)) out.set(r.entityId, r.userId);
    } catch (e) {
      this.logger.warn(`Plan creators not read from History: ${(e as Error).message}`);
    }
    return out;
  }

  /** The reader's employee record and position, for the "may add a photo" answers; management needs neither. */
  private async viewerOf(user: RequestUser): Promise<{ employeeId: string | null; position: string | null }> {
    if (isVisitManager(user.role) && OFFICE_VISIT_ADMINS.includes(user.role)) return { employeeId: user.employeeId ?? null, position: null };
    try {
      const emp = await this.db.employee.findFirst({ where: { userId: user.id }, select: { id: true, position: true } });
      return { employeeId: emp?.id ?? user.employeeId ?? null, position: emp?.position ? String(emp.position) : null };
    } catch {
      return { employeeId: user.employeeId ?? null, position: null };
    }
  }

  /**
   * The search, as conditions on both tables: every word in a name or in what was written (2026-12-08,
   * "make search box of the activities"). It runs in the database because the list reads only the
   * newest rows: filtering those afterwards never found a visit further back.
   * `office_visits` has no relations, so names are matched to ids first.
   */
  private async searchWhere(words: string[]) {
    const any = { OR: words.map((w) => ({ name: { contains: w, mode: 'insensitive' as const } })) };
    const pick = { where: any, select: { id: true, name: true }, take: 2000 };
    const [agencies, projects, users, staff, logs] = await Promise.all([
      this.db.agency.findMany(pick),
      this.db.project.findMany(pick),
      this.db.user.findMany(pick),
      this.db.agencyStaff.findMany(pick),
      this.db.conversationLog.findMany({
        where: {
          visitPlanId: { not: null },
          OR: words.flatMap((w) => ['topic', 'details', 'customerNeeds', 'result', 'nextAction'].map((f) => ({ [f]: { contains: w, mode: 'insensitive' as const } }))),
        },
        select: { visitPlanId: true, topic: true, details: true, customerNeeds: true, result: true, nextAction: true },
        orderBy: { createdAt: 'desc' },
        take: 2000,
      }),
    ]);
    const ids = (rows: Array<{ id: string; name: string | null }>, w: string) => rows.filter((r) => (r.name ?? '').toLowerCase().includes(w)).map((r) => r.id);
    const has = (w: string) => ({ contains: w, mode: 'insensitive' as const });
    return {
      visits: words.map((w) => {
        const people = ids(users, w);
        return { OR: [
          { customerName: has(w) }, { visitNo: has(w) }, ...officeVisitWrittenContains(w),
          { agencyId: { in: ids(agencies, w) } }, { projectId: { in: ids(projects, w) } }, { agencyStaffId: { in: ids(staff, w) } },
          { saleId: { in: people } }, { saleIds: { hasSome: people } }, { createdById: { in: people } },
        ] };
      }),
      plans: words.map((w) => ({ OR: [
        { agency: { is: { name: has(w) } } }, { employee: { is: { name: has(w) } } }, ...planWrittenContains(w),
        { id: { in: logs.filter((l) => [l.topic, l.details, l.customerNeeds, l.result, l.nextAction].some((t) => (t ?? '').toLowerCase().includes(w))).map((l) => l.visitPlanId as string) } },
      ] })),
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

/** "Planned by" on a plan row: a person with their id (for the face), "System", or nothing. */
type PlannedByOut = { userId: string | null; name: string; system: boolean } | null;

function plannedByOut(b: ReturnType<typeof plannedByOf>, userName: Map<string, string>): PlannedByOut {
  if (b?.kind === 'system') return { userId: null, name: 'System', system: true };
  if (b?.kind === 'user') {
    const name = userName.get(b.userId);
    return name ? { userId: b.userId, name, system: false } : null;
  }
  return null;
}
