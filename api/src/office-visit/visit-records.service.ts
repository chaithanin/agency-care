import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  LastVisitCandidate, VISIT_TYPE_LABEL, VisitType, isVisitType, pickLastVisit, visitTypeOf, visitTypeWhere,
} from './visit-fields.rules';
import { planTypeLabel, planTypeWhere } from '../common/report-types';
import { RequestUser } from '../common/current-user.decorator';
import { assertInternal, seesEveryDeal } from '../common/deal-visibility';
import { businessInstants, dayRangeFilter } from '../common/day-range';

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
      if ('OR' in byType) where.AND = [byType];
      else Object.assign(where, byType);
    }
    if (q.agencyId) where.agencyId = q.agencyId;
    if (q.projectId) where.projectId = q.projectId;
    // the Sales filter narrows within what the reader may already see; it never widens it
    if (q.saleId && !mine) where.OR = [{ saleId: q.saleId }, { saleIds: { has: q.saleId } }];
    if (visitRange) where.visitAt = businessInstants(visitRange); // visitAt is a timestamp; planDate below keeps the keys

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
            ...(planType ?? {}),
          },
          orderBy: { planDate: 'desc' },
          take,
        }).catch(() => [])
      : [];

    const agencyIds = [...new Set([...visits.map((v) => v.agencyId), ...plans.map((p) => p.agencyId)].filter(Boolean))] as string[];
    const userIds = [...new Set(visits.flatMap((v) => [v.saleId, ...(v.saleIds ?? []), v.createdById]).filter(Boolean))] as string[];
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

    const rows = [
      ...visits.map((v) => ({
        id: v.id,
        source: 'office_visit' as const,
        at: v.visitAt,
        visitNo: v.visitNo,
        visitType: visitTypeOf(v) ?? v.visitType,
        visitTypeLabel: VISIT_TYPE_LABEL[visitTypeOf(v) as VisitType] ?? v.visitType ?? 'Not set',
        status: v.status,
        by: [v.saleId, ...(v.saleIds ?? [])].filter(Boolean).map((id) => userName.get(id as string)).filter(Boolean)[0]
          ?? (v.createdById ? userName.get(v.createdById) ?? null : null),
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
        bookingId: v.bookingId,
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
        photos: [] as unknown[],
        photoCount: 0,
        bookingId: null,
      })),
    ].sort((a, b) => new Date(b.at as Date).getTime() - new Date(a.at as Date).getTime());

    const search = String(q.search ?? '').trim().toLowerCase();
    const filtered = search
      ? rows.filter((r) =>
          `${r.agencyName ?? ''} ${r.customerName ?? ''} ${r.projectName ?? ''} ${r.by ?? ''} ${r.visitNo ?? ''}`
            .toLowerCase()
            .includes(search))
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
