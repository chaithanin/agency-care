import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AgencyPromotionStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  ADMIN_ROLES, APPROVER_ROLES, DEFAULT_BRANDING, DocumentBranding,
  STANDARD_PROMOTION_TERMS, offerDisplayText,
} from './promotion.constants';
import {
  ApprovePromotionDto, CancelPromotionDto, CreatePromotionDto, DuplicatePromotionDto,
  ListQueryDto, TemplateDto, TermsTemplateDto, UpdatePromotionDto,
} from './dto';

export interface Actor {
  id: string;
  name?: string;
  role: string;
}

const DAY = 24 * 60 * 60 * 1000;

/** ตัดเวลาออก เทียบเฉพาะวัน (โปรฯ นับเป็นวัน ไม่ใช่วินาที) */
const dayOnly = (d: Date | string) => {
  const x = new Date(d);
  return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()));
};

@Injectable()
export class AgencyPromotionService {
  constructor(private readonly prisma: PrismaService) {}

  // ── สิทธิ์ ────────────────────────────────────────────────────────────
  private isApprover = (role: string) => APPROVER_ROLES.includes(role);
  private isAdmin = (role: string) => ADMIN_ROLES.includes(role);

  private assertCanApprove(actor: Actor) {
    if (!this.isApprover(actor.role)) {
      throw new ForbiddenException('Only a Manager or above can approve, publish or cancel a promotion');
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
  private async nextPromotionNumber(): Promise<string> {
    const year = new Date().getFullYear();
    const seq = await this.prisma.$transaction(async (tx) => {
      const cur = await tx.agencyPromotionSequence.findUnique({ where: { id: 'singleton' } });
      const last = cur?.year === year ? cur.lastSeq : 0;
      const next = last + 1;
      await tx.agencyPromotionSequence.upsert({
        where: { id: 'singleton' },
        update: { lastSeq: next, year },
        create: { id: 'singleton', lastSeq: next, year },
      });
      return next;
    });
    return `AGP-${year}-${String(seq).padStart(4, '0')}`;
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

  async agencies(search?: string) {
    return this.prisma.agency.findMany({
      where: {
        status: 'active',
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
    const row = await this.prisma.promotionTermsTemplate.findFirst({
      where: { isDefault: true, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    return row?.body ?? STANDARD_PROMOTION_TERMS;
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

  async list(q: ListQueryDto, actor: Actor) {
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
    // staff เห็นทุกใบตามสเปค (view promotions) — ไม่กรองตามผู้สร้าง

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

  async byAgency(agencyId: string) {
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

  async findOne(id: string): Promise<Record<string, any>> {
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

    return this.findOne(created.id);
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
    return this.prisma.promotionTemplate.create({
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
  }

  async updateTemplate(id: string, dto: TemplateDto, actor: Actor) {
    this.assertCanManageMasters(actor);
    return this.prisma.promotionTemplate.update({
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
  }

  async deleteTemplate(id: string, actor: Actor) {
    this.assertCanManageMasters(actor);
    await this.prisma.promotionTemplate.update({ where: { id }, data: { isActive: false } });
    return { ok: true };
  }

  async termsTemplates() {
    return this.prisma.promotionTermsTemplate.findMany({
      where: { isActive: true },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
  }

  async saveTermsTemplate(dto: TermsTemplateDto, actor: Actor, id?: string) {
    this.assertCanManageMasters(actor);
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
    };
    return id
      ? this.prisma.promotionTermsTemplate.update({ where: { id }, data })
      : this.prisma.promotionTermsTemplate.create({ data });
  }
}
