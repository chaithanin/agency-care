import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AgencyPromotionStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { WorkVisibilityService, type EmployeeHolder } from '../common/work-visibility';
import { CustomerSightService, NOT_YOUR_AGENCY, agencySightWhere } from '../common/customer-sight';
import type { RoleHolder } from '../common/role-access';
import {
  ADMIN_ROLES, APPROVER_ROLES, DEFAULT_BRANDING, DocumentBranding,
  STANDARD_PROMOTION_TERMS, offerDisplayText,
} from './promotion.constants';
import {
  ApprovePromotionDto, CancelPromotionDto, CreatePromotionDto, DuplicatePromotionDto,
  ListQueryDto, TemplateDto, TermsTemplateDto, UpdatePromotionDto, BulkCreatePromotionDto } from './dto';
import {
  AudienceKind, AudiencePlan, audienceGroupWhere, chunk, describeAudience, isAudienceGroup,
  normaliseAgencyIds, partitionSelection, planAudience,
} from './audience.rules';
import { termsCondition, termsDay, termsReadUpsert, termsValidityError } from './terms.rules';
import { bangkokToday } from '../common/day-range';

export interface Actor {
  id: string;
  name?: string;
  role: string;
}

/** The signed-in person a read is for: whose agencies they may see (common/customer-sight.ts). */
export type Viewer = RoleHolder & EmployeeHolder;

const DAY = 24 * 60 * 60 * 1000;

/** ตัดเวลาออก เทียบเฉพาะวัน (โปรฯ นับเป็นวัน ไม่ใช่วินาที) */
const dayOnly = (d: Date | string) => {
  const x = new Date(d);
  return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()));
};

@Injectable()
export class AgencyPromotionService {
  constructor(
    private readonly prisma: PrismaService,
    // History drawer (owner, 2026-12-01). Optional so the specs that build this with one fake keep working.
    @Optional() private readonly audit?: AuditService,
  ) {}

  /**
   * The shared History row for a staff action on a promotion, next to the promotion's own trail
   * (`agency_promotion_audit_logs`, which stays the per-field record on the promotion's page).
   * One row per action, fire-and-forget. Long texts (terms, offers) are named as changed, never
   * copied; contact details and signatures are never in it.
   */
  private audited(
    actor: Actor, action: 'create' | 'update' | 'delete' | 'approve', id: string | undefined,
    meta: Record<string, unknown>,
  ) {
    void this.audit?.log(actor.id, action, 'agency_promotion', id, meta)?.catch(() => {});
  }

  /** Master templates (promotion and terms) - their own record type on the same page. */
  private auditedTemplate(actor: Actor, action: 'create' | 'update' | 'delete', id: string | undefined, meta: Record<string, unknown>) {
    void this.audit?.log(actor.id, action, 'promotion_template', id, meta)?.catch(() => {});
  }

  /** Built here rather than injected, so the specs that build this with one fake keep working. */
  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= new CustomerSightService(this.prisma, new WorkVisibilityService(this.prisma)));
  }

  /**
   * The agencies this viewer may see, as a `where`; `null` = every agency (owner, 2026-12-10: "every
   * seller can only see this customer and agency list"). A manager sees every agency; anybody else
   * the agencies assigned to them, the agencies of their deals, and their team's if they lead one.
   */
  private async agencyScope(viewer?: Viewer): Promise<Prisma.AgencyWhereInput | null> {
    if (!viewer) return null; // internal callers
    return agencySightWhere(await this.sight.sightFor(viewer));
  }

  // ── สิทธิ์ ────────────────────────────────────────────────────────────
  private isApprover = (role: string) => APPROVER_ROLES.includes(role);
  private isAdmin = (role: string) => ADMIN_ROLES.includes(role);

  private assertCanApprove(actor: Actor) {
    if (!this.isApprover(actor.role)) {
      throw new ForbiddenException('Only a Manager or above can approve, publish or cancel a promotion');
    }
  }

  /**
   * Who may issue a promotion to a whole audience (FR15).
   *
   * One promotion for one agency is ordinary work. One for every agency in the company is a
   * management decision - it issues hundreds of numbered documents at once - so it sits at the same
   * bar as approving and publishing. The preview is gated the same way, because a button that
   * previews happily and then refuses teaches people the feature is broken rather than not theirs.
   */
  private assertCanBulkIssue(actor: Actor) {
    if (!this.isApprover(actor.role)) {
      throw new ForbiddenException('Only a Manager or above can issue a promotion to more than one agency');
    }
  }

  private assertCanManageMasters(actor: Actor) {
    if (!this.isAdmin(actor.role)) {
      throw new ForbiddenException('Only an Admin can manage templates and the company standard terms');
    }
  }

  /** ใครแก้โปรฯ ใบนี้ได้บ้าง — ตัดสินจากสถานะ + เจ้าของ + role */
  private assertEditable(promo: { status: string; createdById: string }, actor: Actor) {
    if (promo.status === 'cancelled') {
      throw new ForbiddenException('A cancelled promotion can no longer be edited');
    }
    if (promo.status === 'expired' && !this.isAdmin(actor.role)) {
      throw new ForbiddenException('An expired promotion is read-only — ask an Admin to change it');
    }
    const published = ['upcoming', 'active'].includes(promo.status);
    if (published && !this.isApprover(actor.role)) {
      throw new ForbiddenException('A published promotion can only be edited by a Manager or above');
    }
    if (!published && promo.createdById !== actor.id && !this.isApprover(actor.role)) {
      throw new ForbiddenException('You can only edit drafts you created yourself');
    }
  }

  // ── เลขที่เอกสาร ──────────────────────────────────────────────────────
  /**
   * Reserve a BLOCK of document numbers in one go (FR15).
   *
   * Issuing a promotion to every agency needs N numbers. Calling the single-number allocator N
   * times would open N transactions on one row - slow, and on this database (one connection in the
   * pool) a transaction per number is how a bulk request starves everything else. Worse, calling it
   * from inside the create's own transaction would have it wait on a row that transaction holds.
   *
   * So the whole block is taken once, before any promotion is written, and handed out from memory.
   * A failure afterwards leaves the reserved numbers unused: `promotionNumber` is unique, so a gap
   * is harmless, while reusing a number is not.
   */
  private async reservePromotionNumbers(n: number): Promise<string[]> {
    if (n < 1) return [];
    const year = new Date().getFullYear();
    const last = await this.prisma.$transaction(async (tx) => {
      const cur = await tx.agencyPromotionSequence.findUnique({ where: { id: 'singleton' } });
      // A new year restarts the count; the year is stored beside it so this cannot be guessed wrong.
      const base = cur?.year === year ? cur.lastSeq : 0;
      await tx.agencyPromotionSequence.upsert({
        where: { id: 'singleton' },
        update: { lastSeq: base + n, year },
        create: { id: 'singleton', lastSeq: base + n, year },
      });
      return base;
    });
    return Array.from({ length: n }, (_, i) => `AGP-${year}-${String(last + i + 1).padStart(4, '0')}`);
  }

  /** One promotion's number. The same allocator, asked for a block of one. */
  private async nextPromotionNumber(): Promise<string> {
    const [one] = await this.reservePromotionNumbers(1);
    return one;
  }

  // ── สถานะอัตโนมัติ ────────────────────────────────────────────────────
  /** draft / pending_approval / cancelled เป็นการตัดสินใจของคน ระบบไม่แตะ */
  private computeStatus(status: string, startDate: Date, endDate: Date, now = new Date()) {
    if (['draft', 'pending_approval', 'cancelled'].includes(status)) return status;
    const today = dayOnly(now);
    if (today < dayOnly(startDate)) return 'upcoming';
    if (today > dayOnly(endDate)) return 'expired';
    return 'active';
  }

  /** ดันสถานะให้ตรงวันที่ปัจจุบัน — เรียกก่อน list/stat ทุกครั้ง (คิวรีเดียว ใช้ index) */
  private async refreshStatuses() {
    const today = dayOnly(new Date());
    const auto: Prisma.EnumAgencyPromotionStatusFilter = {
      in: ['upcoming', 'active', 'expired'] as AgencyPromotionStatus[],
    };
    await this.prisma.$transaction([
      this.prisma.agencyPromotion.updateMany({
        where: { status: auto, startDate: { gt: today } },
        data: { status: 'upcoming' },
      }),
      this.prisma.agencyPromotion.updateMany({
        where: { status: auto, startDate: { lte: today }, endDate: { gte: today } },
        data: { status: 'active' },
      }),
      this.prisma.agencyPromotion.updateMany({
        where: { status: auto, endDate: { lt: today } },
        data: { status: 'expired' },
      }),
    ]);
  }

  // ── audit log ─────────────────────────────────────────────────────────
  private async log(
    promotionId: string,
    actor: Actor,
    action: string,
    changes: { fieldName?: string; oldValue?: string | null; newValue?: string | null }[] = [{}],
    tx?: Prisma.TransactionClient,
  ) {
    const client = tx ?? this.prisma;
    await client.agencyPromotionAuditLog.createMany({
      data: changes.map((c) => ({
        promotionId,
        userId: actor.id,
        userName: actor.name ?? null,
        action,
        fieldName: c.fieldName ?? null,
        oldValue: c.oldValue ?? null,
        newValue: c.newValue ?? null,
      })),
    });
  }

  // ── ข้อมูลประกอบฟอร์ม ────────────────────────────────────────────────
  /** โครงการดึงจากตาราง projects ของระบบ ไม่ฝังชื่อไว้ในโค้ด */
  async projects() {
    const rows = await this.prisma.project.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, nameTh: true, status: true, location: true },
    });
    return rows;
  }

  /** The agency picker on the promotion form and filter - the caller's own agencies (2026-12-10). */
  async agencies(search?: string, viewer?: Viewer) {
    const scoped = await this.agencyScope(viewer);
    return this.prisma.agency.findMany({
      where: {
        status: 'active',
        ...(scoped ? { AND: [scoped] } : {}),
        ...(search
          ? { OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { code: { contains: search, mode: 'insensitive' as const } },
            ] }
          : {}),
      },
      orderBy: { name: 'asc' },
      take: 50,
      select: {
        id: true, code: true, name: true, ownerName: true, managerName: true,
        phone: true, email: true,
      },
    });
  }

  async branding(): Promise<DocumentBranding> {
    const rows = await this.prisma.masterData.findMany({
      where: { category: 'promotion_branding', isActive: true },
    });
    const out: DocumentBranding = { ...DEFAULT_BRANDING };
    for (const r of rows) {
      if (!(r.code in out) || !r.nameEn) continue;
      if (r.code === 'projectLogos') {
        out.projectLogos = r.nameEn.split(',').map((x) => x.trim()).filter(Boolean);
      } else {
        (out as unknown as Record<string, string>)[r.code] = r.nameEn;
      }
    }
    return out;
  }

  async defaultTerms(): Promise<string> {
    return (await this.defaultTermsInfo()).body;
  }

  /**
   * The terms a new promotion gets, AND where they come from.
   *
   * Until 2026-10-30 nothing could manage the templates — the three endpoints existed and no screen
   * called them — so this had silently returned the built-in `STANDARD_PROMOTION_TERMS` for every
   * promotion ever made. The screen that manages them has to be able to say that, because "these
   * are the company's standard terms" and "nobody has ever set any, so you are seeing the ones
   * compiled into the application" read identically on a page that only shows the text.
   */
  async defaultTermsInfo(): Promise<{
    body: string; source: 'template' | 'standard'; name?: string;
    validFrom?: string | null; validTo?: string | null; outOfDate?: boolean;
  }> {
    const row = await this.prisma.promotionTermsTemplate.findFirst({
      where: { isDefault: true, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    return row
      ? { body: row.body, source: 'template', name: row.name, ...this.termsDates(row) }
      : { body: STANDARD_PROMOTION_TERMS, source: 'standard' };
  }

  /**
   * A set's valid dates as days, and whether today is outside them (owner, 2026-12-15).
   *
   * Out of date does NOT change which terms a new promotion gets - the default is still the default,
   * so nothing moves on its own at midnight. The screen says so instead, for an Admin to act on.
   */
  private termsDates(row: { validFrom?: Date | null; validTo?: Date | null }) {
    const condition = termsCondition(row, bangkokToday());
    return {
      validFrom: row.validFrom ? row.validFrom.toISOString().slice(0, 10) : null,
      validTo: row.validTo ? row.validTo.toISOString().slice(0, 10) : null,
      outOfDate: condition === 'not_yet' || condition === 'expired',
    };
  }

  // ── list / stats ──────────────────────────────────────────────────────
  async stats() {
    await this.refreshStatuses();
    const today = dayOnly(new Date());
    const in30 = new Date(today.getTime() + 30 * DAY);
    const [active, upcoming, expiringSoon, expired, draft, pending] = await Promise.all([
      this.prisma.agencyPromotion.count({ where: { status: 'active' } }),
      this.prisma.agencyPromotion.count({ where: { status: 'upcoming' } }),
      this.prisma.agencyPromotion.count({
        where: { status: 'active', endDate: { gte: today, lte: in30 } },
      }),
      this.prisma.agencyPromotion.count({ where: { status: 'expired' } }),
      this.prisma.agencyPromotion.count({ where: { status: 'draft' } }),
      this.prisma.agencyPromotion.count({ where: { status: 'pending_approval' } }),
    ]);
    return { active, upcoming, expiringSoon, expired, draft, pendingApproval: pending };
  }

  async list(q: ListQueryDto, actor: Actor, viewer?: Viewer) {
    await this.refreshStatuses();

    const where: Prisma.AgencyPromotionWhereInput = {};
    if (q.agencyId) where.agencyId = q.agencyId;
    if (q.status) where.status = q.status as Prisma.AgencyPromotionWhereInput['status'];
    if (q.promotionType) where.promotionType = q.promotionType;
    if (q.startFrom) where.startDate = { gte: new Date(q.startFrom) };
    if (q.endTo) where.endDate = { lte: new Date(q.endTo) };
    if (q.projectId) where.projects = { some: { projectId: q.projectId } };
    if (q.search) {
      const s = q.search.trim();
      where.OR = [
        { promotionNumber: { contains: s, mode: 'insensitive' } },
        { title: { contains: s, mode: 'insensitive' } },
        { agency: { name: { contains: s, mode: 'insensitive' } } },
        { agency: { code: { contains: s, mode: 'insensitive' } } },
        { projects: { some: { projectName: { contains: s, mode: 'insensitive' } } } },
      ];
    }
    // Since the owner's rule of 2026-12-10 a non-manager sees the promotions of the agencies in their
    // sight, and any they created themselves (a draft must not vanish when its agency moves on).
    // In an AND, so the search's OR above cannot replace it.
    const scoped = await this.agencyScope(viewer);
    if (scoped) where.AND = [{ OR: [{ agency: scoped }, { createdById: actor.id }] }];

    const sortMap: Record<string, string> = {
      agency: 'agencyId', startDate: 'startDate', endDate: 'endDate',
      status: 'status', createdAt: 'createdAt', updatedAt: 'updatedAt',
    };
    const field = sortMap[q.sortBy ?? ''] ?? 'updatedAt';
    const dir = q.sortDir === 'asc' ? 'asc' : 'desc';
    const orderBy = (field === 'agencyId'
      ? { agency: { name: dir } }
      : { [field]: dir }) as Prisma.AgencyPromotionOrderByWithRelationInput;

    const limit = Math.min(q.limit ?? 25, 200);
    const offset = q.offset ?? 0;

    const [total, rows] = await Promise.all([
      this.prisma.agencyPromotion.count({ where }),
      this.prisma.agencyPromotion.findMany({
        where, orderBy, take: limit, skip: offset,
        include: {
          agency: { select: { id: true, code: true, name: true } },
          offers: { orderBy: { sortOrder: 'asc' } },
          projects: { orderBy: { sortOrder: 'asc' } },
          createdBy: { select: { id: true, name: true } },
          approvedBy: { select: { id: true, name: true } },
        },
      }),
    ]);

    return { total, limit, offset, rows: rows.map((r) => this.shape(r)) };
  }

  /** `GET /agencies/:id/promotions` - an agency-profile tab, so whoever may open the agency (2026-12-10). */
  async byAgency(agencyId: string, viewer?: Viewer) {
    if (viewer) await this.sight.assertAgency(viewer, agencyId);
    await this.refreshStatuses();
    const rows = await this.prisma.agencyPromotion.findMany({
      where: { agencyId },
      orderBy: { startDate: 'desc' },
      include: {
        agency: { select: { id: true, code: true, name: true } },
        offers: { orderBy: { sortOrder: 'asc' } },
        projects: { orderBy: { sortOrder: 'asc' } },
        createdBy: { select: { id: true, name: true } },
        approvedBy: { select: { id: true, name: true } },
      },
    });
    return rows.map((r) => this.shape(r));
  }

  /**
   * One promotion. With a `viewer` (the `GET /:id` route) it is refused unless its agency is in their
   * sight or they created it (2026-12-10); without one (after a write) it is the caller's own read.
   */
  async findOne(id: string, viewer?: Viewer): Promise<Record<string, any>> {
    const row = await this.prisma.agencyPromotion.findUnique({
      where: { id },
      include: {
        agency: true,
        offers: { orderBy: { sortOrder: 'asc' } },
        projects: { orderBy: { sortOrder: 'asc' } },
        createdBy: { select: { id: true, name: true } },
        approvedBy: { select: { id: true, name: true } },
        auditLogs: { orderBy: { createdAt: 'desc' }, take: 100 },
      },
    });
    if (!row) throw new NotFoundException('Promotion not found');
    if (viewer && row.createdById !== viewer.id && !(await this.sight.canSeeAgency(viewer, row.agencyId))) {
      throw new ForbiddenException(NOT_YOUR_AGENCY);
    }

    const fresh = this.computeStatus(row.status, row.startDate, row.endDate);
    if (fresh !== row.status) {
      await this.prisma.agencyPromotion.update({
        where: { id },
        data: { status: fresh as Prisma.AgencyPromotionUpdateInput['status'] },
      });
      row.status = fresh as typeof row.status;
    }
    return { ...this.shape(row), auditLogs: row.auditLogs, agency: row.agency };
  }

  /** เติมฟิลด์ที่หน้าบ้านต้องใช้บ่อย: ข้อความข้อเสนอ, วันเหลือ, ป้ายใกล้หมดอายุ */
  private shape(r: Record<string, any>): Record<string, any> {
    const today = dayOnly(new Date());
    const daysLeft = Math.ceil((dayOnly(r.endDate).getTime() - today.getTime()) / DAY);
    return {
      ...r,
      offers: (r.offers ?? []).map((o: Record<string, any>) => ({
        ...o,
        offerValue: o.offerValue == null ? null : Number(o.offerValue),
        displayText: offerDisplayText(o as never),
      })),
      offerSummary: (r.offers ?? []).map((o: Record<string, any>) => offerDisplayText(o as never)).join(' · '),
      projectNames: (r.projects ?? []).map((p: Record<string, any>) => p.projectName),
      daysLeft,
      expiringSoon: r.status === 'active' && daysLeft <= 30,
    };
  }

  // ── create / update ───────────────────────────────────────────────────
  private validateDates(startDate: string, endDate: string) {
    const s = dayOnly(startDate);
    const e = dayOnly(endDate);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) {
      throw new BadRequestException('Invalid date format');
    }
    if (e < s) throw new BadRequestException('The end date cannot be before the start date');
    return { start: s, end: e };
  }

  private validateContent(dto: CreatePromotionDto) {
    if (!dto.offers?.length) throw new BadRequestException('Add at least one offer');
    if (!dto.projects?.length) throw new BadRequestException('Select at least one project');
    for (const o of dto.offers) {
      if (o.offerUnit !== 'text' && (o.offerValue == null || Number.isNaN(Number(o.offerValue)))) {
        if (!o.description?.trim()) {
          throw new BadRequestException('Every offer needs a value, or a description when the unit is text');
        }
      }
      if (o.offerValue != null && Number(o.offerValue) < 0) {
        throw new BadRequestException('Offer value cannot be negative');
      }
    }
    if (dto.promotionType === 'custom' && !dto.customType?.trim()) {
      throw new BadRequestException('Choosing the Custom type means you must name it');
    }
  }

  async create(dto: CreatePromotionDto, actor: Actor) {
    this.validateContent(dto);
    const { start, end } = this.validateDates(dto.startDate, dto.endDate);

    const agency = await this.prisma.agency.findUnique({ where: { id: dto.agencyId } });
    if (!agency) throw new BadRequestException('The selected agency was not found');

    const promotionNumber = await this.nextPromotionNumber();
    const terms = dto.termsMode === 'custom' ? (dto.terms ?? '') : (dto.terms ?? await this.defaultTerms());

    const created = await this.prisma.$transaction(async (tx) => {
      const promo = await tx.agencyPromotion.create({
        data: {
          promotionNumber,
          agencyId: dto.agencyId,
          title: dto.title.trim(),
          subtitle: dto.subtitle?.trim() || 'SPECIAL PROMOTION OFFER',
          promotionType: dto.promotionType,
          customType: dto.customType?.trim() || null,
          // best-of is the rule; stackable is the exception, so an absent flag means false (A6)
          stackable: dto.stackable === true,
          startDate: start,
          endDate: end,
          status: dto.submitForApproval ? 'pending_approval' : 'draft',
          termsMode: dto.termsMode ?? 'standard',
          terms,
          internalNote: dto.internalNote ?? null,
          careNote: dto.careNote ?? null,
          approvalNote: dto.approvalNote ?? null,
          contactPerson: dto.contactPerson ?? agency.ownerName ?? null,
          contactPhone: dto.contactPhone ?? agency.phone ?? null,
          contactEmail: dto.contactEmail ?? agency.email ?? null,
          agencySignerName: dto.agencySignerName ?? null,
          offeredByName: dto.offeredByName ?? actor.name ?? null,
          agencySignatureUrl: dto.agencySignatureUrl ?? null,
          companySignatureUrl: dto.companySignatureUrl ?? null,
          templateId: dto.templateId ?? null,
          createdById: actor.id,
          offers: {
            create: dto.offers.map((o, i) => ({
              offerType: o.offerType,
              offerValue: o.offerValue == null ? null : new Prisma.Decimal(o.offerValue),
              offerUnit: o.offerUnit ?? 'THB',
              currency: o.currency ?? 'THB',
              description: o.description ?? null,
              sortOrder: i,
            })),
          },
          projects: {
            create: this.dedupeProjects(dto.projects).map((p, i) => ({
              projectId: p.projectId || null,
              projectName: p.projectName.trim(),
              sortOrder: i,
            })),
          },
        },
      });
      await this.log(promo.id, actor, 'created', [{ newValue: promotionNumber }], tx);
      if (dto.submitForApproval) await this.log(promo.id, actor, 'submitted', [{}], tx);
      return promo;
    });
    this.audited(actor, 'create', created.id, {
      after: { title: created.title, promotionNumber, agencyId: dto.agencyId, status: created.status },
    });

    return this.findOne(created.id);
  }

  /**
   * Resolve who the promotion goes to (FR15).
   *
   * `all` is resolved HERE, from the master list, and never from a list the client assembled. That
   * is the whole of FR15's first acceptance clause: the picker this screen uses ends with
   * `take: 50`, so a client-side "select all" would quietly mean "the first fifty".
   *
   * The same filter the picker uses - `status: 'active'` - decides who counts, so "all agencies"
   * means the same set in the preview, in the create, and in the picker a person was looking at.
   */
  private async resolveAudience(kind: AudienceKind, agencyIds?: unknown): Promise<AudiencePlan> {
    const select = { id: true, code: true, name: true } as const;
    if (kind === 'all') {
      const rows = await this.prisma.agency.findMany({
        where: { status: 'active' },
        orderBy: { name: 'asc' },
        select,
      });
      return planAudience('all', rows);
    }
    // Online / freelance (owner, 2026-12-15): a group of the master list, resolved here like 'all' -
    // the same active filter, narrowed by the agency's own flag or type. Any ids sent are ignored.
    if (isAudienceGroup(kind)) {
      const rows = await this.prisma.agency.findMany({
        where: { status: 'active', ...audienceGroupWhere(kind) },
        orderBy: { name: 'asc' },
        select,
      });
      return planAudience(kind, rows);
    }
    const asked = normaliseAgencyIds(agencyIds);
    if (!asked.length) return planAudience('selected', []);
    const rows = await this.prisma.agency.findMany({
      where: { id: { in: asked }, status: 'active' },
      select,
    });
    const { resolved, missing } = partitionSelection(asked, rows);
    return planAudience('selected', resolved, missing);
  }

  /**
   * What pressing Save would do, before it is pressed (FR15: "Selected audience is previewed").
   *
   * It calls the same resolver the create calls, so the number read here and the number issued
   * there come from one piece of code.
   */
  async previewAudience(dto: { audience: AudienceKind; agencyIds?: string[] }, actor: Actor) {
    this.assertCanBulkIssue(actor);
    const plan = await this.resolveAudience(dto.audience, dto.agencyIds);
    return {
      audience: plan.kind,
      count: plan.count,
      cap: plan.cap,
      overCap: plan.overCap,
      missing: plan.missing,
      summary: describeAudience(plan),
      // A sample, not the whole list: the point is to recognise the audience, not to scroll it.
      sample: plan.agencies.slice(0, 20).map((a) => ({ id: a.id, code: a.code, name: a.name })),
    };
  }

  /**
   * Issue one promotion per agency in the audience (FR15).
   *
   * Each agency keeps its own promotion record, because that is what the schema says a promotion is
   * - `AgencyPromotion.agencyId` is a single required column, so there is no such thing as one
   * promotion with many recipients. The audience is therefore SAVED as the N records themselves,
   * each with its own document number, contact snapshot and audit trail.
   *
   * Over the cap it refuses with the real count instead of issuing part of the audience. A partial
   * send reported as a success is the exact failure FR15's acceptance warns about.
   */
  async createBulk(dto: BulkCreatePromotionDto, actor: Actor) {
    this.assertCanBulkIssue(actor);
    this.validateContent(dto as never);
    const { start, end } = this.validateDates(dto.startDate, dto.endDate);

    const plan = await this.resolveAudience(dto.audience, dto.agencyIds);
    if (plan.count === 0) throw new BadRequestException(describeAudience(plan));
    if (plan.overCap) {
      throw new BadRequestException(
        `That audience is ${plan.count} agencies, over the ${plan.cap} limit for one request. `
        + 'Nothing was issued - narrow the selection and send it again.',
      );
    }

    const terms = dto.termsMode === 'custom' ? (dto.terms ?? '') : (dto.terms ?? await this.defaultTerms());
    const numbers = await this.reservePromotionNumbers(plan.count);
    const offers = dto.offers.map((o, i) => ({
      offerType: o.offerType,
      offerValue: o.offerValue == null ? null : new Prisma.Decimal(o.offerValue),
      offerUnit: o.offerUnit ?? 'THB',
      currency: o.currency ?? 'THB',
      description: o.description ?? null,
      sortOrder: i,
    }));
    const projects = this.dedupeProjects(dto.projects).map((p, i) => ({
      projectId: p.projectId || null,
      projectName: p.projectName.trim(),
      sortOrder: i,
    }));

    // Contact details are a snapshot per agency, so each promotion needs that agency's own row.
    const full = await this.prisma.agency.findMany({
      where: { id: { in: plan.agencies.map((a) => a.id) } },
      select: { id: true, ownerName: true, phone: true, email: true },
    });
    const contactById = new Map(full.map((a) => [a.id, a]));

    const created: { id: string; promotionNumber: string; agencyId: string }[] = [];
    let i = 0;
    /**
     * Written in batches rather than one transaction over the whole audience. A single transaction
     * holding hundreds of inserts on this database (one connection in the pool) blocks every other
     * request for its duration; this keeps each one short.
     *
     * The trade is that a failure halfway leaves the promotions already written in place. That is
     * the right way round: they are drafts, each one complete and individually cancellable, and the
     * response says exactly which agencies got one. Rolling back work somebody can already see, to
     * tidy up after an error, would be the worse outcome.
     */
    for (const batch of chunk(plan.agencies, 25)) {
      const rows = batch.map((a) => {
        const c = contactById.get(a.id);
        return {
          promotionNumber: numbers[i++],
          agencyId: a.id,
          title: dto.title.trim(),
          subtitle: dto.subtitle?.trim() || 'SPECIAL PROMOTION OFFER',
          promotionType: dto.promotionType,
          customType: dto.customType?.trim() || null,
          stackable: dto.stackable === true,
          startDate: start,
          endDate: end,
          status: (dto.submitForApproval ? 'pending_approval' : 'draft') as never,
          termsMode: dto.termsMode ?? 'standard',
          terms,
          internalNote: dto.internalNote ?? null,
          careNote: dto.careNote ?? null,
          approvalNote: dto.approvalNote ?? null,
          contactPerson: dto.contactPerson ?? c?.ownerName ?? null,
          contactPhone: dto.contactPhone ?? c?.phone ?? null,
          contactEmail: dto.contactEmail ?? c?.email ?? null,
          agencySignerName: dto.agencySignerName ?? null,
          offeredByName: dto.offeredByName ?? actor.name ?? null,
          agencySignatureUrl: dto.agencySignatureUrl ?? null,
          companySignatureUrl: dto.companySignatureUrl ?? null,
          templateId: dto.templateId ?? null,
          createdById: actor.id,
        };
      });

      await this.prisma.$transaction(async (tx) => {
        for (const data of rows) {
          const promo = await tx.agencyPromotion.create({
            data: {
              ...data,
              offers: { create: offers },
              projects: { create: projects },
            },
            select: { id: true, promotionNumber: true, agencyId: true },
          });
          await this.log(promo.id, actor, 'created', [{ newValue: promo.promotionNumber }], tx);
          if (dto.submitForApproval) await this.log(promo.id, actor, 'submitted', [{}], tx);
          created.push(promo);
        }
      });
    }

    // One row for the whole issue - who, what and to how many; each promotion keeps its own trail.
    this.audited(actor, 'create', undefined, {
      via: 'bulk_issue', title: dto.title.trim(), audience: plan.kind, requested: plan.count, created: created.length,
    });
    return {
      audience: plan.kind,
      requested: plan.count,
      created: created.length,
      missing: plan.missing,
      summary: describeAudience(plan),
      promotions: created,
    };
  }

  private dedupeProjects(projects: { projectId?: string | null; projectName: string }[]) {
    const seen = new Set<string>();
    return projects.filter((p) => {
      const key = p.projectName.trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  async update(id: string, dto: UpdatePromotionDto, actor: Actor) {
    const existing = await this.prisma.agencyPromotion.findUnique({
      where: { id },
      include: { offers: true, projects: true },
    });
    if (!existing) throw new NotFoundException('Promotion not found');
    this.assertEditable(existing, actor);
    this.validateContent(dto);
    const { start, end } = this.validateDates(dto.startDate, dto.endDate);

    const changes: { fieldName: string; oldValue: string | null; newValue: string | null }[] = [];
    const track = (field: string, before: unknown, after: unknown) => {
      const a = before == null ? '' : String(before);
      const b = after == null ? '' : String(after);
      if (a !== b) changes.push({ fieldName: field, oldValue: a || null, newValue: b || null });
    };
    // เทียบกับ "ค่าที่จะถูกบันทึกจริง" ไม่ใช่ค่าที่ส่งมา — ฟิลด์ที่ไม่ได้ส่งมาต้องไม่นับว่าเปลี่ยน
    const nextSubtitle = dto.subtitle?.trim() || existing.subtitle;
    const nextTerms = dto.terms ?? existing.terms;
    track('title', existing.title, dto.title);
    track('subtitle', existing.subtitle, nextSubtitle);
    track('promotionType', existing.promotionType, dto.promotionType);
    // turning stacking on for a promotion changes what deals are worth, so it is audited by name
    track('stackable', String(existing.stackable), String(dto.stackable ?? existing.stackable));
    track('startDate', existing.startDate.toISOString().slice(0, 10), start.toISOString().slice(0, 10));
    track('endDate', existing.endDate.toISOString().slice(0, 10), end.toISOString().slice(0, 10));
    track('terms', existing.terms, nextTerms);
    track('agencyId', existing.agencyId, dto.agencyId);
    track(
      'offers',
      existing.offers.map((o) => offerDisplayText(o as never)).join(' | '),
      dto.offers.map((o) => offerDisplayText(o as never)).join(' | '),
    );
    track(
      'projects',
      existing.projects.map((p) => p.projectName).join(', '),
      this.dedupeProjects(dto.projects).map((p) => p.projectName).join(', '),
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.agencyPromotionOffer.deleteMany({ where: { promotionId: id } });
      await tx.agencyPromotionProject.deleteMany({ where: { promotionId: id } });
      await tx.agencyPromotion.update({
        where: { id },
        data: {
          agencyId: dto.agencyId,
          title: dto.title.trim(),
          subtitle: nextSubtitle,
          promotionType: dto.promotionType,
          customType: dto.customType?.trim() || null,
          // not sent = keep what it was, matching every other optional field on this update
          stackable: dto.stackable ?? existing.stackable,
          startDate: start,
          endDate: end,
          termsMode: dto.termsMode ?? existing.termsMode,
          terms: nextTerms,
          // ฟิลด์ที่ไม่ได้ส่งมาให้คงค่าเดิมไว้ — ส่งค่าว่างมาถึงจะถือว่าตั้งใจล้าง
          internalNote: dto.internalNote ?? existing.internalNote,
          careNote: dto.careNote ?? existing.careNote,
          approvalNote: dto.approvalNote ?? existing.approvalNote,
          contactPerson: dto.contactPerson ?? existing.contactPerson,
          contactPhone: dto.contactPhone ?? existing.contactPhone,
          contactEmail: dto.contactEmail ?? existing.contactEmail,
          agencySignerName: dto.agencySignerName ?? existing.agencySignerName,
          offeredByName: dto.offeredByName ?? existing.offeredByName,
          agencySignatureUrl: dto.agencySignatureUrl ?? existing.agencySignatureUrl,
          companySignatureUrl: dto.companySignatureUrl ?? existing.companySignatureUrl,
          updatedById: actor.id,
          status: dto.submitForApproval && existing.status === 'draft'
            ? 'pending_approval'
            : existing.status,
          offers: {
            create: dto.offers.map((o, i) => ({
              offerType: o.offerType,
              offerValue: o.offerValue == null ? null : new Prisma.Decimal(o.offerValue),
              offerUnit: o.offerUnit ?? 'THB',
              currency: o.currency ?? 'THB',
              description: o.description ?? null,
              sortOrder: i,
            })),
          },
          projects: {
            create: this.dedupeProjects(dto.projects).map((p, i) => ({
              projectId: p.projectId || null,
              projectName: p.projectName.trim(),
              sortOrder: i,
            })),
          },
        },
      });
      if (changes.length) await this.log(id, actor, 'updated', changes, tx);
      if (dto.submitForApproval && existing.status === 'draft') {
        await this.log(id, actor, 'submitted', [{}], tx);
      }
    });
    const LONG = ['terms', 'offers', 'projects'];
    const short = changes.filter((c) => !LONG.includes(c.fieldName));
    this.audited(actor, 'update', id, {
      title: dto.title?.trim() || existing.title, promotionNumber: existing.promotionNumber,
      changes: changes.map((c) => c.fieldName),
      before: Object.fromEntries(short.map((c) => [c.fieldName, c.oldValue])),
      after: Object.fromEntries(short.map((c) => [c.fieldName, c.newValue])),
      ...(dto.submitForApproval && existing.status === 'draft' ? { note: 'submitted for approval' } : {}),
    });

    return this.findOne(id);
  }

  // ── workflow ──────────────────────────────────────────────────────────
  async submit(id: string, actor: Actor) {
    const promo = await this.prisma.agencyPromotion.findUnique({ where: { id } });
    if (!promo) throw new NotFoundException('Promotion not found');
    if (promo.status !== 'draft') throw new BadRequestException('Only a draft can be sent for approval');
    this.assertEditable(promo, actor);
    await this.prisma.agencyPromotion.update({ where: { id }, data: { status: 'pending_approval' } });
    await this.log(id, actor, 'submitted');
    this.audited(actor, 'update', id, {
      title: promo.title, promotionNumber: promo.promotionNumber,
      changes: ['status'], before: { status: promo.status }, after: { status: 'pending_approval' },
    });
    return this.findOne(id);
  }

  async approve(id: string, dto: ApprovePromotionDto, actor: Actor) {
    this.assertCanApprove(actor);
    const promo = await this.prisma.agencyPromotion.findUnique({ where: { id } });
    if (!promo) throw new NotFoundException('Promotion not found');
    if (!['draft', 'pending_approval'].includes(promo.status)) {
      throw new BadRequestException('Only a draft or a promotion pending approval can be approved');
    }
    const status = this.computeStatus('active', promo.startDate, promo.endDate);
    await this.prisma.agencyPromotion.update({
      where: { id },
      data: {
        status: status as Prisma.AgencyPromotionUpdateInput['status'],
        approvedById: actor.id,
        approvedAt: new Date(),
        publishedAt: new Date(),
        approvalNote: dto.note ?? promo.approvalNote,
      },
    });
    await this.log(id, actor, 'approved', [{ oldValue: promo.status, newValue: status }]);
    this.audited(actor, 'approve', id, {
      title: promo.title, promotionNumber: promo.promotionNumber,
      changes: ['status'], before: { status: promo.status }, after: { status },
      ...(dto.note ? { note: dto.note } : {}),
    });
    return this.findOne(id);
  }

  async publish(id: string, actor: Actor) {
    this.assertCanApprove(actor);
    const promo = await this.prisma.agencyPromotion.findUnique({ where: { id } });
    if (!promo) throw new NotFoundException('Promotion not found');
    if (!promo.approvedAt) throw new BadRequestException('Approve the promotion before publishing it');
    const status = this.computeStatus('active', promo.startDate, promo.endDate);
    await this.prisma.agencyPromotion.update({
      where: { id },
      data: { status: status as Prisma.AgencyPromotionUpdateInput['status'], publishedAt: new Date() },
    });
    await this.log(id, actor, 'published', [{ newValue: status }]);
    this.audited(actor, 'update', id, {
      title: promo.title, promotionNumber: promo.promotionNumber, note: 'published',
      changes: ['status'], before: { status: promo.status }, after: { status },
    });
    return this.findOne(id);
  }

  async cancel(id: string, dto: CancelPromotionDto, actor: Actor) {
    this.assertCanApprove(actor);
    const promo = await this.prisma.agencyPromotion.findUnique({ where: { id } });
    if (!promo) throw new NotFoundException('Promotion not found');
    if (promo.status === 'cancelled') throw new BadRequestException('This promotion is already cancelled');
    await this.prisma.agencyPromotion.update({
      where: { id },
      data: { status: 'cancelled', cancelledAt: new Date(), cancelReason: dto.reason ?? null },
    });
    await this.log(id, actor, 'cancelled', [{ oldValue: promo.status, newValue: 'cancelled' }]);
    this.audited(actor, 'update', id, {
      title: promo.title, promotionNumber: promo.promotionNumber,
      changes: ['status'], before: { status: promo.status }, after: { status: 'cancelled' },
      ...(dto.reason ? { reason: dto.reason } : {}),
    });
    return this.findOne(id);
  }

  /** ทำซ้ำไปให้เอเจนซี่อื่น — คัดลอกเนื้อหา ไม่คัดลอกเลขที่/การอนุมัติ/ลายเซ็น */
  async duplicate(id: string, dto: DuplicatePromotionDto, actor: Actor) {
    const src = await this.prisma.agencyPromotion.findUnique({
      where: { id },
      include: { offers: { orderBy: { sortOrder: 'asc' } }, projects: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!src) throw new NotFoundException('The source promotion was not found');

    const copy = await this.create(
      {
        agencyId: dto.agencyId,
        title: src.title,
        subtitle: src.subtitle ?? undefined,
        promotionType: src.promotionType,
        customType: src.customType ?? undefined,
        stackable: src.stackable, // a copy keeps the original's stacking answer
        startDate: dto.startDate,
        endDate: dto.endDate,
        termsMode: src.termsMode,
        terms: src.terms ?? undefined,
        offers: src.offers.map((o) => ({
          offerType: o.offerType,
          offerValue: o.offerValue == null ? undefined : Number(o.offerValue),
          offerUnit: o.offerUnit ?? undefined,
          currency: o.currency ?? undefined,
          description: o.description ?? undefined,
        })),
        projects: src.projects.map((p) => ({ projectId: p.projectId, projectName: p.projectName })),
      },
      actor,
    );
    await this.log(copy.id, actor, 'duplicated', [{ oldValue: src.promotionNumber, newValue: copy.promotionNumber }]);
    // create() above already wrote the History row for the copy; this one says where it came from.
    this.audited(actor, 'update', copy.id, { title: src.title, promotionNumber: copy.promotionNumber, note: `copied from ${src.promotionNumber}` });
    return copy;
  }

  /** บันทึกว่ามีการพิมพ์/ดาวน์โหลด PDF — ใช้ตรวจย้อนหลังว่าเอกสารออกไปถึงใคร */
  async trackDocument(id: string, action: 'printed' | 'pdf_downloaded', actor: Actor) {
    const promo = await this.prisma.agencyPromotion.findUnique({ where: { id }, select: { id: true } });
    if (!promo) throw new NotFoundException('Promotion not found');
    await this.log(id, actor, action);
    return { ok: true };
  }

  // ── แม่แบบ ────────────────────────────────────────────────────────────
  async templates() {
    return this.prisma.promotionTemplate.findMany({
      where: { isActive: true },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async createTemplate(dto: TemplateDto, actor: Actor) {
    this.assertCanManageMasters(actor);
    const row = await this.prisma.promotionTemplate.create({
      data: {
        name: dto.name.trim(),
        title: dto.title.trim(),
        subtitle: dto.subtitle ?? null,
        promotionType: dto.promotionType,
        offers: dto.offers as unknown as Prisma.InputJsonValue,
        projectIds: dto.projectIds ?? [],
        terms: dto.terms ?? null,
        isActive: dto.isActive ?? true,
        createdById: actor.id,
      },
    });
    this.auditedTemplate(actor, 'create', row?.id, { after: { name: dto.name.trim(), title: dto.title.trim() } });
    return row;
  }

  async updateTemplate(id: string, dto: TemplateDto, actor: Actor) {
    this.assertCanManageMasters(actor);
    const before = await this.prisma.promotionTemplate.findUnique({ where: { id } }).catch(() => null);
    const row = await this.prisma.promotionTemplate.update({
      where: { id },
      data: {
        name: dto.name.trim(),
        title: dto.title.trim(),
        subtitle: dto.subtitle ?? null,
        promotionType: dto.promotionType,
        offers: dto.offers as unknown as Prisma.InputJsonValue,
        projectIds: dto.projectIds ?? [],
        terms: dto.terms ?? null,
        isActive: dto.isActive ?? true,
      },
    });
    const b = (before ?? {}) as Record<string, unknown>;
    const fields = ['name', 'title', 'subtitle', 'promotionType', 'isActive'] as const;
    const changed = fields.filter((f) => String(b[f] ?? '') !== String((row as Record<string, unknown>)?.[f] ?? ''));
    if (String(b.terms ?? '') !== String(dto.terms ?? '')) (changed as string[]).push('terms');
    if (JSON.stringify(b.offers ?? null) !== JSON.stringify(dto.offers ?? null)) (changed as string[]).push('offers');
    this.auditedTemplate(actor, 'update', id, {
      name: dto.name.trim(), changes: changed,
      before: Object.fromEntries(changed.filter((f) => (fields as readonly string[]).includes(f)).map((f) => [f, b[f] ?? null])),
      after: Object.fromEntries(changed.filter((f) => (fields as readonly string[]).includes(f)).map((f) => [f, (row as Record<string, unknown>)?.[f] ?? null])),
    });
    return row;
  }

  async deleteTemplate(id: string, actor: Actor) {
    this.assertCanManageMasters(actor);
    const row = await this.prisma.promotionTemplate.update({ where: { id }, data: { isActive: false } });
    this.auditedTemplate(actor, 'delete', id, { name: row?.name ?? null, note: 'archived' });
    return { ok: true };
  }

  /**
   * `includeArchived` exists so archiving is not a one-way door.
   *
   * The only way to retire a template is `isActive: false`, and this list filtered those out — so
   * an archived template disappeared from the only screen that could reach it and could never be
   * brought back. Promotions pick terms from the ACTIVE ones; the management screen asks for all.
   */
  async termsTemplates(includeArchived = false, viewer: { external?: boolean } = {}) {
    // An agency's own login sees the terms in use and nothing about them: no archived sets, and no
    // count of who else opened them.
    if (viewer.external) includeArchived = false;
    const rows = await this.prisma.promotionTermsTemplate.findMany({
      where: includeArchived ? {} : { isActive: true },
      orderBy: [{ isDefault: 'desc' }, { isActive: 'desc' }, { name: 'asc' }],
    });
    if (viewer.external || !rows.length) return rows;
    // How many people received each set, for the list (owner, 2026-12-15) - one grouped count.
    // (Its files are the shared Files panel's, read by the screen from the shared module.)
    const reads = await this.prisma.promotionTermsRead.groupBy({
      by: ['termsTemplateId'], where: { termsTemplateId: { in: rows.map((r) => r.id) } }, _count: { _all: true },
    });
    const readCount = new Map(reads.map((r) => [r.termsTemplateId, r._count._all]));
    return rows.map((r) => ({ ...r, readCount: readCount.get(r.id) ?? 0 }));
  }

  /**
   * One set of terms, opened to be read - and the opening is recorded (owner, 2026-12-15: who
   * received it, and when). Anyone signed in may read the terms in use, an agency's own login
   * included; only staff may read an archived set. One row per person per set (terms.rules.ts
   * `termsReadUpsert`); a failure to record never stops the terms being read.
   */
  async openTermsTemplate(id: string, reader: { id: string; name?: string; role: string; external: boolean }) {
    const row = await this.prisma.promotionTermsTemplate.findUnique({ where: { id } });
    if (!row || (reader.external && !row.isActive)) throw new NotFoundException('Terms not found');
    await this.recordTermsRead(id, reader).catch(() => {});
    return { ...row, ...this.termsDates(row) };
  }

  /** Two first openings at the same instant: the second meets the unique pair and counts instead. */
  private async recordTermsRead(id: string, reader: { id: string; name?: string; role: string }) {
    const q = termsReadUpsert(id, reader, new Date());
    try {
      await this.prisma.promotionTermsRead.upsert(q);
    } catch (e) {
      if ((e as { code?: string })?.code !== 'P2002') throw e;
      await this.prisma.promotionTermsRead.update({ where: q.where, data: q.update });
    }
  }

  /** Who received - opened - a set, newest first. The people managing the terms only. */
  async termsReads(id: string, actor: Actor) {
    this.assertCanManageMasters(actor);
    return this.prisma.promotionTermsRead.findMany({
      where: { termsTemplateId: id },
      orderBy: { lastReadAt: 'desc' },
      take: 500,
      select: {
        userId: true, userName: true, role: true, external: true,
        firstReadAt: true, lastReadAt: true, readCount: true,
      },
    });
  }

  /**
   * The valid dates a save writes: only the ones it was sent, so Default / Archive / Restore - which
   * send name, body and the two flags - leave them alone. Checked against the stored other half
   * when only one is sent.
   */
  private async termsDatesToSave(dto: TermsTemplateDto, id?: string) {
    const from = termsDay(dto.validFrom);
    const to = termsDay(dto.validTo);
    // only one half sent: the other is the stored one (both left out = nothing to check)
    const stored = id && (from === undefined) !== (to === undefined)
      ? await this.prisma.promotionTermsTemplate.findUnique({ where: { id }, select: { validFrom: true, validTo: true } })
      : null;
    const bad = termsValidityError(from === undefined ? stored?.validFrom : from, to === undefined ? stored?.validTo : to);
    if (bad) throw new BadRequestException(bad);
    return {
      ...(from !== undefined ? { validFrom: from } : {}),
      ...(to !== undefined ? { validTo: to } : {}),
    };
  }

  async saveTermsTemplate(dto: TermsTemplateDto, actor: Actor, id?: string) {
    this.assertCanManageMasters(actor);
    const dates = await this.termsDatesToSave(dto, id);
    if (dto.isDefault) {
      await this.prisma.promotionTermsTemplate.updateMany({
        where: { isDefault: true },
        data: { isDefault: false },
      });
    }
    const data = {
      name: dto.name.trim(),
      body: dto.body,
      isDefault: dto.isDefault ?? false,
      isActive: dto.isActive ?? true,
      ...dates,
    };
    const row = id
      ? await this.prisma.promotionTermsTemplate.update({ where: { id }, data })
      : await this.prisma.promotionTermsTemplate.create({ data });
    // The terms text itself is long and lives on the template; the row names it.
    const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : 'open');
    this.auditedTemplate(actor, id ? 'update' : 'create', row?.id ?? id, {
      name: data.name, note: `terms template${data.isDefault ? ' (default)' : ''}${data.isActive ? '' : ' (archived)'}`,
      ...('validFrom' in dates || 'validTo' in dates ? { valid: `${day(row?.validFrom)} to ${day(row?.validTo)}` } : {}),
    });
    return row;
  }
}
