import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RequestUser } from '../common/current-user.decorator';
import { businessDayStart, parseDayUTC, endOfDayExclusive } from '../common/day-range';
import {
  AssessmentStatus, CategoryRow, DEFAULT_CATEGORIES, SubjectType, averageByCategory,
  averageBySubject, averageRating, canManageCategories, canReview, categoriesFor, dashboardTotals,
  editError, isSubjectType, saveError, sellersWhere, submitError, visibilityFilter,
} from './sale-assessment.rules';
import { CustomerSightService, agencySightWhere, leadSightWhere } from '../common/customer-sight';
import { sightService } from '../common/sight-ids';

/**
 * Sale Assessment — a seller's rating of a Customer or an Agency (FRS 2026-10-19, FR-01/02/03/06).
 *
 * Every permission is decided here against the PERMANENT role, never `activeRole`: RolesGuard lets
 * a manager and a super admin through every `@Roles` list, and the role switcher is a view. Three
 * endpoints shipped this week that the owner's own account could not open because that was got
 * wrong, so it is stated once per service now.
 *
 * The subject is looked up in the EXISTING tables — `CustomerLead` for a customer, `Agency` for an
 * agency — and only its id and name are stored. No person is created here (FRS §7).
 */
@Injectable()
export class SaleAssessmentService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly attachments?: { count?: unknown },
  ) {}

  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= sightService(this.db));
  }

  private actorRole(user: RequestUser): string {
    return String(user.role ?? '');
  }

  // ── categories (FR-03) ─────────────────────────────────────────────────────

  /** The headings, seeded on first use so the form is never empty on a fresh database. */
  async categories(): Promise<CategoryRow[]> {
    const rows = await this.db.assessmentCategory.findMany({ orderBy: { sortOrder: 'asc' } });
    if (rows.length) return rows as unknown as CategoryRow[];
    await this.db.assessmentCategory.createMany({ data: DEFAULT_CATEGORIES, skipDuplicates: true });
    return (await this.db.assessmentCategory.findMany({ orderBy: { sortOrder: 'asc' } })) as unknown as CategoryRow[];
  }

  /** The headings to offer for one kind of subject — the server's list, not the page's. */
  async categoriesFor(subject: string) {
    if (!isSubjectType(subject)) throw new BadRequestException('Choose whether this is a customer or an agency');
    return categoriesFor(await this.categories(), subject);
  }

  async saveCategory(user: RequestUser, dto: { id?: string; key: string; label: string; appliesTo?: string; sortOrder?: number; isActive?: boolean }) {
    if (!canManageCategories(this.actorRole(user))) {
      throw new ForbiddenException('Only an administrator or super admin can change the assessment headings');
    }
    if (!dto.key?.trim() || !dto.label?.trim()) throw new BadRequestException('A heading needs a key and a label');
    if (dto.appliesTo && !['customer', 'agency', 'both'].includes(dto.appliesTo)) {
      throw new BadRequestException('A heading applies to a customer, an agency, or both');
    }
    const data = {
      key: dto.key.trim(), label: dto.label.trim(),
      appliesTo: dto.appliesTo ?? 'both',
      sortOrder: dto.sortOrder ?? 100,
      isActive: dto.isActive ?? true,
    };
    const row = dto.id
      ? await this.db.assessmentCategory.update({ where: { id: dto.id }, data })
      : await this.db.assessmentCategory.create({ data });
    await this.audit.log(user.id, dto.id ? 'update' : 'create', 'assessment_category', row.id, data).catch(() => undefined);
    return row;
  }

  // ── the subject (FR-01) ───────────────────────────────────────────────────

  /**
   * Find a customer or an agency to assess, in the tables that already hold them.
   *
   * Searches name, phone and code, because those are what a seller has in front of them. Returns
   * the id to store plus the figures the FRS asks to show before anybody deals with the person:
   * their average so far and how many ratings it came from.
   *
   * Only customers and agencies in the caller's sight are found (owner, 2026-12-10 —
   * common/customer-sight.ts): a seller rates their own. It used to search every customer's phone and
   * email and every agency's phone and contact, for anybody signed in.
   */
  async lookup(user: RequestUser, subject: string, q: string) {
    if (!isSubjectType(subject)) throw new BadRequestException('Choose whether this is a customer or an agency');
    const text = (q ?? '').trim();
    if (text.length < 2) return [];
    const like = { contains: text, mode: 'insensitive' as const };
    const sight = await this.sight.sightFor(user);
    const inAgencies = agencySightWhere(sight);
    const inLeads = leadSightWhere(sight);

    const rows = subject === 'agency'
      ? await this.db.agency.findMany({
        where: { AND: [{ OR: [{ name: like }, { code: like }, { phone: like }, { contactName: like }] }, ...(inAgencies ? [inAgencies] : [])] },
        select: { id: true, code: true, name: true, contactName: true, phone: true, province: true },
        take: 20, orderBy: { name: 'asc' },
      })
      : await this.db.customerLead.findMany({
        where: { AND: [{ OR: [{ name: like }, { phone: like }, { mobile: like }, { email: like }] }, ...(inLeads ? [inLeads] : [])] },
        select: { id: true, name: true, phone: true, mobile: true, email: true, agencyName: true },
        take: 20, orderBy: { name: 'asc' },
      });

    const ids = rows.map((r) => r.id);
    const mine = await this.db.saleAssessment.findMany({
      where: { subjectType: subject, subjectId: { in: ids } },
      select: { subjectId: true, rating: true, status: true },
    });
    const byId = new Map<string, { rating: number | null; status: string }[]>();
    for (const a of mine) byId.set(a.subjectId, [...(byId.get(a.subjectId) ?? []), a]);

    return rows.map((r) => ({
      ...r,
      subjectType: subject,
      ...averageRating(byId.get(r.id) ?? []),
    }));
  }

  // ── assessments (FR-02) ───────────────────────────────────────────────────

  async list(user: RequestUser, q: { from?: string; to?: string; subjectType?: string; subjectId?: string; saleOwnerId?: string; category?: string; status?: string }) {
    const from = parseDayUTC(q.from);
    const to = endOfDayExclusive(q.to);
    const rows = await this.db.saleAssessment.findMany({
      where: {
        ...visibilityFilter({ userId: user.id, role: this.actorRole(user) }),
        ...(q.subjectType ? { subjectType: q.subjectType } : {}),
        ...(q.subjectId ? { subjectId: q.subjectId } : {}),
        // a reviewer may narrow to one seller or several (#40); a seller is already narrowed to themselves above
        ...(q.saleOwnerId && canReview(this.actorRole(user)) ? sellersWhere(q.saleOwnerId) : {}),
        ...(q.category ? { category: q.category } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(from || to ? { assessedAt: { ...(from ? { gte: businessDayStart(from) } : {}), ...(to ? { lt: businessDayStart(to) } : {}) } } : {}), // a timestamp: Bangkok days
      },
      orderBy: { assessedAt: 'desc' },
      take: 500,
    });
    return { rows: await this.withNames(rows), totals: dashboardTotals(rows) };
  }

  /**
   * The assessment and complaint history of one subject (FR-06).
   *
   * The complaints come from `HelpRequest`, where they already live with their priority, SLA and
   * event trail — a second complaint table would have split the same story across two places.
   */
  async history(user: RequestUser, subjectType: string, subjectId: string) {
    if (!isSubjectType(subjectType)) throw new BadRequestException('Choose whether this is a customer or an agency');
    const where = visibilityFilter({ userId: user.id, role: this.actorRole(user) });
    const rows = await this.db.saleAssessment.findMany({
      where: { subjectType, subjectId, ...where },
      orderBy: { assessedAt: 'desc' },
    });
    const complaints = await this.db.helpRequest.findMany({
      where: {
        category: 'complaint',
        ...(subjectType === 'agency' ? { agencyId: subjectId } : { customerLeadId: subjectId }),
        ...(canReview(this.actorRole(user)) ? {} : { requesterId: user.id }),
      },
      select: {
        id: true, requestNo: true, subject: true, priority: true, status: true,
        createdAt: true, completedAt: true, slaDueAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return {
      assessments: await this.withNames(rows),
      complaints,
      ...averageRating(rows),
      byCategory: averageByCategory(rows),
    };
  }

  async create(user: RequestUser, dto: Record<string, unknown>) {
    const offered = await this.categories();
    const problem = saveError(dto, offered);
    if (problem) throw new BadRequestException(problem);

    const subjectType = dto.subjectType as SubjectType;
    const subjectId = String(dto.subjectId);
    const subjectName = await this.subjectName(subjectType, subjectId);
    if (!subjectName) throw new NotFoundException('That customer or agency was not found');

    const status = (dto.status as AssessmentStatus) ?? 'draft';
    const row = await this.db.saleAssessment.create({
      data: {
        subjectType, subjectId, subjectName,
        // never from the body (FRS §8.3)
        saleOwnerId: user.id,
        category: String(dto.category),
        rating: Number(dto.rating),
        comments: dto.comments ? String(dto.comments) : null,
        projectId: dto.projectId ? String(dto.projectId) : null,
        bookingId: dto.bookingId ? String(dto.bookingId) : null,
        leadId: dto.leadId ? String(dto.leadId) : null,
        status,
        createdById: user.id,
        updatedById: user.id,
      },
    });
    await this.audit.log(user.id, 'create', 'sale_assessment', row.id, {
      subjectType, subjectId, category: row.category, rating: row.rating, status,
    }).catch(() => undefined);
    return row;
  }

  async update(user: RequestUser, id: string, dto: Record<string, unknown>) {
    const before = await this.db.saleAssessment.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('That assessment was not found');
    const problem = editError({ userId: user.id, role: this.actorRole(user) }, before);
    if (problem) throw new ForbiddenException(problem);

    const data: Record<string, unknown> = { updatedById: user.id };
    if (dto.rating !== undefined) {
      const offered = await this.categories();
      const bad = saveError({ ...before, ...dto }, offered);
      if (bad) throw new BadRequestException(bad);
      data.rating = Number(dto.rating);
    }
    if (dto.category !== undefined) data.category = String(dto.category);
    if (dto.comments !== undefined) data.comments = dto.comments ? String(dto.comments) : null;
    if (dto.projectId !== undefined) data.projectId = dto.projectId ? String(dto.projectId) : null;
    if (dto.bookingId !== undefined) data.bookingId = dto.bookingId ? String(dto.bookingId) : null;
    if (dto.leadId !== undefined) data.leadId = dto.leadId ? String(dto.leadId) : null;

    const row = await this.db.saleAssessment.update({ where: { id }, data });
    // both values, because an audit line that says only the new rating cannot be checked (FR-06)
    await this.audit.log(user.id, 'update', 'sale_assessment', id, {
      before: { rating: before.rating, category: before.category, comments: before.comments },
      after: { rating: row.rating, category: row.category, comments: row.comments },
    }).catch(() => undefined);
    return row;
  }

  /** Send a draft for review. Its own step, so "saved" and "sent" are never the same action. */
  async submit(user: RequestUser, id: string) {
    const before = await this.db.saleAssessment.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('That assessment was not found');
    if (before.saleOwnerId !== user.id && !canReview(this.actorRole(user))) {
      throw new ForbiddenException('You can only send your own assessments');
    }
    const problem = submitError(before);
    if (problem) throw new BadRequestException(problem);
    const row = await this.db.saleAssessment.update({
      where: { id }, data: { status: 'submitted', updatedById: user.id },
    });
    await this.audit.log(user.id, 'update', 'sale_assessment', id, { status: 'submitted' }).catch(() => undefined);
    return row;
  }

  /** A reviewer's decision (FR-07, the rating half; a complaint's outcome lives on HelpRequest). */
  async review(user: RequestUser, id: string, dto: { status?: string; reviewNote?: string }) {
    if (!canReview(this.actorRole(user))) {
      throw new ForbiddenException('Only an administrator, super admin or manager can review an assessment');
    }
    const before = await this.db.saleAssessment.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('That assessment was not found');
    if (before.status === 'draft') throw new BadRequestException('This assessment has not been sent yet');
    const next = dto.status ?? 'reviewed';
    if (!['under_review', 'reviewed'].includes(next)) {
      throw new BadRequestException('A review sets the status to under_review or reviewed');
    }
    const row = await this.db.saleAssessment.update({
      where: { id },
      data: {
        status: next,
        reviewedById: user.id,
        reviewedAt: new Date(),
        reviewNote: dto.reviewNote ? String(dto.reviewNote) : before.reviewNote,
        updatedById: user.id,
      },
    });
    await this.audit.log(user.id, 'update', 'sale_assessment', id, {
      before: { status: before.status }, after: { status: next, reviewNote: row.reviewNote },
    }).catch(() => undefined);
    return row;
  }

  // ── the dashboard (FRS §5) ────────────────────────────────────────────────

  async dashboard(user: RequestUser, q: { from?: string; to?: string; subjectType?: string; saleOwnerId?: string; category?: string }) {
    const from = parseDayUTC(q.from);
    const to = endOfDayExclusive(q.to);
    const rows = await this.db.saleAssessment.findMany({
      where: {
        ...visibilityFilter({ userId: user.id, role: this.actorRole(user) }),
        ...(q.subjectType ? { subjectType: q.subjectType } : {}),
        ...(q.saleOwnerId && canReview(this.actorRole(user)) ? sellersWhere(q.saleOwnerId) : {}),
        ...(q.category ? { category: q.category } : {}),
        ...(from || to ? { assessedAt: { ...(from ? { gte: businessDayStart(from) } : {}), ...(to ? { lt: businessDayStart(to) } : {}) } } : {}), // a timestamp: Bangkok days
      },
      select: { rating: true, status: true, subjectType: true, subjectId: true, category: true, subjectName: true },
    });
    const openComplaints = await this.db.helpRequest.count({
      where: {
        category: 'complaint',
        status: { notIn: ['completed', 'cancelled', 'rejected'] },
        ...(canReview(this.actorRole(user)) ? {} : { requesterId: user.id }),
      },
    });
    const names = new Map(rows.filter((r) => r.subjectName).map((r) => [`${r.subjectType}:${r.subjectId}`, r.subjectName as string]));
    return {
      ...dashboardTotals(rows),
      openComplaints,
      bySubject: averageBySubject(rows).map((s) => ({ ...s, subjectName: names.get(`${s.subjectType}:${s.subjectId}`) ?? s.subjectId })),
      byCategory: averageByCategory(rows),
    };
  }

  // ── names, resolved once ──────────────────────────────────────────────────

  private async subjectName(subjectType: SubjectType, subjectId: string): Promise<string | null> {
    if (subjectType === 'agency') {
      const a = await this.db.agency.findUnique({ where: { id: subjectId }, select: { name: true } });
      return a?.name ?? null;
    }
    const c = await this.db.customerLead.findUnique({ where: { id: subjectId }, select: { name: true } });
    return c?.name ?? null;
  }

  /** Two queries for the whole page, never one per row. */
  private async withNames<T extends { saleOwnerId: string; reviewedById?: string | null }>(rows: T[]) {
    const ids = [...new Set(rows.flatMap((r) => [r.saleOwnerId, r.reviewedById]).filter(Boolean) as string[])];
    if (!ids.length) return rows.map((r) => ({ ...r, saleOwnerName: null, reviewedByName: null }));
    const users = await this.db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    const byId = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      ...r,
      saleOwnerName: byId.get(r.saleOwnerId) ?? null,
      reviewedByName: r.reviewedById ? byId.get(r.reviewedById) ?? null : null,
    }));
  }
}
