import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationService } from '../notification/notification.service';
import { MessagingService } from '../notification/messaging.service';
import { LineService } from '../notification/line.service';
import { StorageService, UploadFile } from '../storage/storage.service';
import { RequestUser } from '../common/current-user.decorator';
import { userGrants } from '../auth/guards';
import { CatchCron } from '../common/catch-cron';
import { dayRangeFilter } from '../common/day-range';

const APP_URL = process.env.APP_URL ?? 'https://agency.chaithanin.com';

export const PROMO_CATEGORIES = [
  'project', 'sales', 'campaign', 'discount', 'free_gift',
  'cashback', 'bank', 'commission', 'limited_time', 'other',
] as const;
export const PROMO_PRIORITIES = ['normal', 'important', 'urgent'] as const;
const PRIORITY_COLOR: Record<string, string> = { normal: '#0369A1', important: '#F59E0B', urgent: '#EF4444' };

interface PromoDto {
  title: string; promoCode?: string; category: string; description?: string;
  coverImage?: string; linkUrl?: string;
  // ไฟล์ใหม่เก็บเป็น path ใน private bucket, ของเก่าอาจเป็น url ตรง
  attachments?: { path?: string; url?: string; name?: string; size?: number; mime?: string }[];
  projectIds?: string[]; discount?: string; freeGifts?: string; eligibleCustomers?: string; terms?: string;
  promoPeriodConditions?: string; promoDetails?: string; paymentTerms?: string; priceInclusions?: string;
  sellingPoints?: string; keyMessage?: string; salesScript?: string; artworkCopy?: string; disclaimer?: string;
  // Cash Bonus
  cashBonusEnabled?: boolean; cashBonusAmount?: number | null; cashBonusCurrency?: string;
  cashBonusCondition?: string; cashBonusDescription?: string; cashBonusUnits?: string;
  cashBonusCustomerType?: string; cashBonusValidFrom?: string | null; cashBonusValidUntil?: string | null; cashBonusNotes?: string;
  startDate: string; endDate?: string | null;
  publishAt?: string; expiredAt?: string;
  audienceType?: 'all' | 'role' | 'team' | 'user';
  audienceRoles?: string[]; audienceTeamIds?: string[]; audienceUserIds?: string[];
  priority?: string; isPinned?: boolean;
}

/** วันนี้ตามเวลาไทย — โปรฯ หมดอายุตามวันบ้านเรา ไม่ใช่ UTC */
const bkkToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
const dayUtc = (d: string) => new Date(`${d}T00:00:00.000Z`);

/**
 * The promotions running on any day From–To, as conditions to AND into the feed's `where` (#40,
 * 2026-12-16: the Promotion page's From–To). Either end may be left open.
 *
 * Running means it starts on or before the last day and has not ended before the first. One with no
 * end date runs on, so it is running on every day after its start; the feed used to read
 * `endDate >= from`, which no row with a null end date passes, and left exactly those out.
 *
 * Both columns are `@db.Date`, so the day keys are compared as they are, with no Bangkok instants.
 * A day that is not real, or a range that runs backwards, is a 400 (`dayRangeFilter`): before, a
 * bad day was handed to `new Date` and 30 February quietly became 2 March.
 */
export function runningOnDays(from?: string, to?: string): Record<string, unknown>[] {
  const days = dayRangeFilter(from, to, 'The promotion dates');
  if (!days) return [];
  return [
    ...(days.gte ? [{ OR: [{ endDate: null }, { endDate: { gte: days.gte } }] }] : []),
    ...(days.lt ? [{ startDate: { lt: days.lt } }] : []),
  ];
}
const daysBetween = (a: string, b: string) =>
  Math.round((dayUtc(b).getTime() - dayUtc(a).getTime()) / 86400000);

@Injectable()
export class PromotionService {
  private readonly logger = new Logger(PromotionService.name);

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private realtime: RealtimeGateway,
    private notif: NotificationService,
    private messaging: MessagingService,
    private line: LineService,
    private storage: StorageService,
    private gate: NotificationGate,
  ) {}

  /** สร้าง/แก้ไข/เผยแพร่: Admin · IT · Management(manager) · Marketing */
  private canAuthor(user: RequestUser) {
    // ใช้ตัวเดียวกับ RolesGuard — Marketing ที่ย้ายไปเป็น Staff แล้วยังสร้างโปรฯ ได้ผ่านแผนก
    return userGrants({ role: user.role ?? user.activeRole, deptCode: (user as { deptCode?: string }).deptCode })
      .some((g) => ['admin', 'super_admin', 'manager', 'marketing'].includes(g));
  }
  private assertAuthor(user: RequestUser) {
    if (!this.canAuthor(user)) throw new ForbiddenException('You do not have permission to create/edit promotions');
  }

  /** โปรฯ นี้ถึงผู้ใช้คนนี้ไหม — กติกาเดียวกับ Announcement */
  private matches(p: any, ctx: { userId: string; role: string; position?: string | null; teamId?: string | null }) {
    switch (p.audienceType) {
      case 'role': return (p.audienceRoles ?? []).some((r: string) => r === ctx.role || r === ctx.position);
      case 'team': return !!ctx.teamId && (p.audienceTeamIds ?? []).includes(ctx.teamId);
      case 'user': return (p.audienceUserIds ?? []).includes(ctx.userId);
      default: return true;
    }
  }

  private async userCtx(user: RequestUser) {
    const emp = await this.prisma.employee.findFirst({
      where: { userId: user.id }, select: { position: true, teamId: true },
    }).catch(() => null);
    return { userId: user.id, role: user.role ?? user.activeRole ?? '', position: emp?.position ?? null, teamId: emp?.teamId ?? null };
  }

  private async audienceUserIds(p: any): Promise<string[]> {
    if (p.audienceType === 'user') return p.audienceUserIds ?? [];
    if (p.audienceType === 'team') {
      const emps = await this.prisma.employee.findMany({ where: { teamId: { in: p.audienceTeamIds ?? [] }, isActive: true }, select: { userId: true } });
      return [...new Set(emps.map((e) => e.userId).filter(Boolean) as string[])];
    }
    if (p.audienceType === 'role') {
      const roles = p.audienceRoles ?? [];
      const [byRole, byPos] = await Promise.all([
        this.prisma.user.findMany({ where: { role: { in: roles as never }, isActive: true }, select: { id: true } }).catch(() => []),
        this.prisma.employee.findMany({ where: { position: { in: roles as never }, isActive: true }, select: { userId: true } }).catch(() => []),
      ]);
      return [...new Set([...byRole.map((u) => u.id), ...byPos.map((e) => e.userId).filter(Boolean) as string[]])];
    }
    const all = await this.prisma.user.findMany({ where: { isActive: true }, select: { id: true } });
    return all.map((u) => u.id);
  }

  /**
   * สถานะจริงของโปรฯ — คิดจาก "ช่วงโปรฯ" ไม่ใช่วันประกาศ
   * scheduled = ประกาศแล้วแต่ยังไม่ถึงวันเริ่มใช้ / active = ใช้ได้อยู่ / expired = เลยวันสิ้นสุด
   */
  private statusFor(p: { startDate: Date; endDate: Date | null; status: string }, today = bkkToday()) {
    if (p.status === 'draft' || p.status === 'cancelled') return p.status;
    const start = p.startDate.toISOString().slice(0, 10);
    if (today < start) return 'scheduled';
    // no end date = "until further notice" → never auto-expires
    if (p.endDate && today > p.endDate.toISOString().slice(0, 10)) return 'expired';
    return 'active';
  }

  /** Cash Bonus validation — only enforced when Cash Bonus is enabled. */
  private assertCashBonus(dto: Partial<PromoDto>) {
    if (!dto.cashBonusEnabled) return;
    if (dto.cashBonusAmount == null || isNaN(Number(dto.cashBonusAmount)) || Number(dto.cashBonusAmount) < 0)
      throw new BadRequestException('Cash Bonus amount must be a valid number');
    if (!String(dto.cashBonusCurrency ?? '').trim())
      throw new BadRequestException('Currency is required when Cash Bonus is enabled');
    if (dto.cashBonusValidFrom && dto.cashBonusValidUntil && dayUtc(dto.cashBonusValidUntil) < dayUtc(dto.cashBonusValidFrom))
      throw new BadRequestException('Cash Bonus "Valid From" must not be later than "Valid Until"');
  }

  async create(user: RequestUser, dto: PromoDto) {
    this.assertAuthor(user);
    if (!dto.title?.trim()) throw new BadRequestException('A promotion name is required');
    if (!PROMO_CATEGORIES.includes(dto.category as never)) throw new BadRequestException('Invalid category');
    if (!dto.startDate) throw new BadRequestException('A promotion start date is required');
    if (dto.endDate && dayUtc(dto.endDate) < dayUtc(dto.startDate)) throw new BadRequestException('End date cannot be before the start date');
    this.assertCashBonus(dto);

    const priority = PROMO_PRIORITIES.includes((dto.priority ?? '') as never) ? dto.priority! : 'normal';
    const p = await this.prisma.promotion.create({
      data: {
        title: dto.title.trim(), promoCode: dto.promoCode ?? null, category: dto.category,
        description: dto.description ?? null, coverImage: dto.coverImage ?? null,
        attachments: (dto.attachments ?? []) as never, linkUrl: dto.linkUrl ?? null,
        projectIds: dto.projectIds ?? [], discount: dto.discount ?? null,
        freeGifts: dto.freeGifts ?? null, eligibleCustomers: dto.eligibleCustomers ?? null, terms: dto.terms ?? null,
        promoPeriodConditions: dto.promoPeriodConditions ?? null, promoDetails: dto.promoDetails ?? null,
        paymentTerms: dto.paymentTerms ?? null, priceInclusions: dto.priceInclusions ?? null,
        sellingPoints: dto.sellingPoints ?? null, keyMessage: dto.keyMessage ?? null,
        salesScript: dto.salesScript ?? null, artworkCopy: dto.artworkCopy ?? null, disclaimer: dto.disclaimer ?? null,
        cashBonusEnabled: !!dto.cashBonusEnabled,
        cashBonusAmount: dto.cashBonusEnabled && dto.cashBonusAmount != null ? Number(dto.cashBonusAmount) : null,
        cashBonusCurrency: dto.cashBonusEnabled ? (dto.cashBonusCurrency || 'THB') : null,
        cashBonusCondition: dto.cashBonusEnabled ? (dto.cashBonusCondition ?? null) : null,
        cashBonusDescription: dto.cashBonusEnabled ? (dto.cashBonusDescription ?? null) : null,
        cashBonusUnits: dto.cashBonusEnabled ? (dto.cashBonusUnits ?? null) : null,
        cashBonusCustomerType: dto.cashBonusEnabled ? (dto.cashBonusCustomerType ?? null) : null,
        cashBonusValidFrom: dto.cashBonusEnabled && dto.cashBonusValidFrom ? dayUtc(dto.cashBonusValidFrom) : null,
        cashBonusValidUntil: dto.cashBonusEnabled && dto.cashBonusValidUntil ? dayUtc(dto.cashBonusValidUntil) : null,
        cashBonusNotes: dto.cashBonusEnabled ? (dto.cashBonusNotes ?? null) : null,
        startDate: dayUtc(dto.startDate), endDate: dto.endDate ? dayUtc(dto.endDate) : null,
        publishAt: dto.publishAt ? new Date(dto.publishAt) : null,
        expiredAt: dto.expiredAt ? new Date(dto.expiredAt) : null,
        audienceType: dto.audienceType ?? 'all',
        audienceRoles: dto.audienceRoles ?? [], audienceTeamIds: dto.audienceTeamIds ?? [], audienceUserIds: dto.audienceUserIds ?? [],
        priority, isPinned: !!dto.isPinned,
        status: 'draft',
        authorId: user.id,
      },
    });
    void this.audit.log(user.id, 'create', 'promotion', p.id, { after: { title: p.title, category: p.category } });
    return p;
  }

  async update(user: RequestUser, id: string, dto: Partial<PromoDto>) {
    this.assertAuthor(user);
    const cur = await this.prisma.promotion.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Promotion not found');
    const data: any = {};
    for (const k of ['title', 'promoCode', 'category', 'description', 'coverImage', 'linkUrl',
      'discount', 'freeGifts', 'eligibleCustomers', 'terms', 'audienceType', 'priority', 'isPinned',
      'promoPeriodConditions', 'promoDetails', 'paymentTerms', 'priceInclusions',
      'sellingPoints', 'keyMessage', 'salesScript', 'artworkCopy', 'disclaimer',
      'cashBonusEnabled', 'cashBonusCurrency', 'cashBonusCondition', 'cashBonusDescription',
      'cashBonusUnits', 'cashBonusCustomerType', 'cashBonusNotes'] as const) {
      if (dto[k] !== undefined) data[k] = dto[k];
    }
    this.assertCashBonus(dto);
    if (dto.cashBonusAmount !== undefined) data.cashBonusAmount = dto.cashBonusAmount != null ? Number(dto.cashBonusAmount) : null;
    if (dto.cashBonusValidFrom !== undefined) data.cashBonusValidFrom = dto.cashBonusValidFrom ? dayUtc(dto.cashBonusValidFrom) : null;
    if (dto.cashBonusValidUntil !== undefined) data.cashBonusValidUntil = dto.cashBonusValidUntil ? dayUtc(dto.cashBonusValidUntil) : null;
    // disabling clears the values so nothing stale is shown
    if (dto.cashBonusEnabled === false) {
      Object.assign(data, {
        cashBonusAmount: null, cashBonusCurrency: null, cashBonusCondition: null, cashBonusDescription: null,
        cashBonusUnits: null, cashBonusCustomerType: null, cashBonusValidFrom: null, cashBonusValidUntil: null, cashBonusNotes: null,
      });
    }
    for (const k of ['attachments', 'projectIds', 'audienceRoles', 'audienceTeamIds', 'audienceUserIds'] as const) {
      if (dto[k] !== undefined) data[k] = dto[k];
    }
    if (dto.startDate) data.startDate = dayUtc(dto.startDate);
    if (dto.endDate !== undefined) data.endDate = dto.endDate ? dayUtc(dto.endDate) : null;
    if (dto.publishAt !== undefined) data.publishAt = dto.publishAt ? new Date(dto.publishAt) : null;
    if (dto.expiredAt !== undefined) data.expiredAt = dto.expiredAt ? new Date(dto.expiredAt) : null;
    // แก้ช่วงเวลาแล้วต้องยอมให้เตือนใหม่ ไม่งั้นโปรฯ ที่เลื่อนวันจะไม่เตือนอีกเลย
    if (dto.startDate || dto.endDate) data.remindersSent = [];

    const p = await this.prisma.promotion.update({ where: { id }, data });
    void this.audit.log(user.id, 'update', 'promotion', id, { changes: Object.keys(data) });
    this.realtime.emitChange('promotions', { id });
    return p;
  }

  async remove(user: RequestUser, id: string) {
    const role = user.role ?? user.activeRole ?? '';
    if (!['admin', 'super_admin'].includes(role)) throw new ForbiddenException('Only Admin can delete');
    await this.prisma.promotion.delete({ where: { id } });
    void this.audit.log(user.id, 'delete', 'promotion', id, {});
    this.realtime.emitChange('promotions');
    return { ok: true };
  }

  async cancel(user: RequestUser, id: string) {
    this.assertAuthor(user);
    const p = await this.prisma.promotion.update({ where: { id }, data: { status: 'cancelled' } });
    void this.audit.log(user.id, 'update', 'promotion', id, { changes: ['status'], status: 'cancelled' });
    this.realtime.emitChange('promotions', { id });
    return p;
  }

  /** เผยแพร่ + แจ้งเตือน — สถานะที่ได้ขึ้นกับว่าโปรฯ เริ่มแล้วหรือยัง */
  async publish(user: RequestUser, id: string) {
    this.assertAuthor(user);
    const p = await this.prisma.promotion.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Promotion not found');
    if (p.status !== 'draft') throw new BadRequestException('This promotion is already published');

    const published = await this.prisma.promotion.update({
      where: { id },
      data: { status: this.statusFor({ ...p, status: 'active' }), publishedAt: new Date(), publishAt: p.publishAt ?? new Date() },
    });
    await this.notifyAudience(published, 'new');
    void this.audit.log(user.id, 'update', 'promotion', id, { changes: ['status'], status: published.status });
    this.realtime.emitChange('promotions', { id });
    return published;
  }

  private fmt(d: Date) {
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }

  private async notifyAudience(p: any, kind: 'new' | 'start' | 'd7' | 'd3' | 'd1' | 'expired') {
    const userIds = (await this.audienceUserIds(p)).filter((u) => u !== p.authorId);
    const link = `/promotions?id=${p.id}`;
    const period = `${this.fmt(p.startDate)} – ${p.endDate ? this.fmt(p.endDate) : 'Until further notice'}`;
    const HEAD: Record<string, string> = {
      new: '📢 New Promotion', start: '🎉 Promotion Starts Today',
      d7: '⏳ Promotion Ending in 7 Days', d3: '⏳ Promotion Ending in 3 Days',
      d1: '🔔 Last Day of Promotion', expired: '⚫ Promotion Ended',
    };
    const title = HEAD[kind];
    const bubble = this.line.buildCard({
      title,
      headerColor: kind === 'expired' ? '#6B7280' : PRIORITY_COLOR[p.priority] ?? '#0369A1',
      heading: p.title,
      subheading: p.discount ? `Discount: ${p.discount}` : undefined,
      rows: [
        { label: '📅 Period', value: period },
        ...(p.promoCode ? [{ label: '🎫 Code', value: p.promoCode }] : []),
      ],
      buttonLabel: '👉 View Promotion',
      url: `${APP_URL}${link}`,
    });
    const text = `${title}\n${p.title}\nPromotion Period\n${period}\n👉 ${APP_URL}${link}`;

    for (const uid of userIds) {
      await this.notif.createInApp(uid, title, `${p.title} · ${period}`, 'promotion', link).catch(() => {});
      const emp = await this.prisma.employee.findFirst({ where: { userId: uid }, select: { id: true } }).catch(() => null);
      if (emp) await this.messaging.notifyEmployeeCard(emp.id, `${title}: ${p.title}`, bubble, text).catch(() => {});
    }
    this.logger.log(`Promotion "${p.title}" [${kind}] → ${userIds.length} user(s)`);
  }

  /** Feed — เห็นเฉพาะที่เผยแพร่แล้วและส่งถึงเรา */
  async feed(user: RequestUser, q: { category?: string; status?: string; projectId?: string; search?: string; from?: string; to?: string; limit?: string }) {
    const ctx = await this.userCtx(user);
    const where: any = { status: { not: 'draft' } };
    if (q.category) where.category = { in: q.category.split(',') };
    if (q.search) {
      where.OR = [
        { title: { contains: q.search, mode: 'insensitive' } },
        { promoCode: { contains: q.search, mode: 'insensitive' } },
        { description: { contains: q.search, mode: 'insensitive' } },
      ];
    }
    // กรองตามช่วงโปรฯ ที่ทับกับช่วงที่ค้น - running on any of the days asked for (runningOnDays)
    const running = runningOnDays(q.from, q.to);
    if (running.length) where.AND = running;

    const rows = await this.prisma.promotion.findMany({
      where, orderBy: [{ isPinned: 'desc' }, { startDate: 'desc' }], take: Math.min(Number(q.limit ?? 100), 200),
    });
    const today = bkkToday();
    let visible = rows.filter((p) => this.matches(p, ctx));
    if (q.projectId) visible = visible.filter((p) => !p.projectIds.length || p.projectIds.includes(q.projectId!));
    // สถานะคำนวณสด — ไม่รอ cron ไม่งั้นผู้ใช้เห็นสถานะเก่าค้างได้สูงสุด 10 นาที
    let out = visible.map((p) => ({ ...p, status: this.statusFor(p, today), daysLeft: p.endDate ? daysBetween(today, p.endDate.toISOString().slice(0, 10)) : null }));
    if (q.status) { const want = q.status.split(','); out = out.filter((p) => want.includes(p.status)); }

    const ids = out.map((p) => p.id);
    const reads = ids.length ? await this.prisma.promotionRead.findMany({ where: { promotionId: { in: ids }, userId: user.id }, select: { promotionId: true } }) : [];
    const readSet = new Set(reads.map((r) => r.promotionId));
    return out.map((p) => ({ ...p, isRead: readSet.has(p.id) }));
  }

  async get(user: RequestUser, id: string) {
    const p = await this.prisma.promotion.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Promotion not found');
    const ctx = await this.userCtx(user);
    if (p.status !== 'draft' && !this.matches(p, ctx) && !this.canAuthor(user)) {
      throw new ForbiddenException('This promotion was not sent to you');
    }
    if (p.status !== 'draft') {
      await this.prisma.promotionRead.upsert({
        where: { promotionId_userId: { promotionId: id, userId: user.id } },
        create: { promotionId: id, userId: user.id },
        update: {},
      }).catch(() => {});
    }
    const projects = p.projectIds.length
      ? await this.prisma.project.findMany({ where: { id: { in: p.projectIds } }, select: { id: true, name: true } }).catch(() => [])
      : [];
    const author = await this.prisma.user.findUnique({ where: { id: p.authorId }, select: { name: true } }).catch(() => null);
    const today = bkkToday();
    return {
      ...p,
      status: this.statusFor(p, today),
      daysLeft: p.endDate ? daysBetween(today, p.endDate.toISOString().slice(0, 10)) : null,
      projects,
      authorName: author?.name ?? '',
    };
  }

  /** Dashboard widget — Active / Ending soon / Upcoming / Expired */
  async dashboard(user: RequestUser) {
    const rows = await this.feed(user, { limit: '200' });
    const endingSoon = rows.filter((p) => p.status === 'active' && p.daysLeft != null && p.daysLeft <= 7);
    return {
      active: rows.filter((p) => p.status === 'active').length,
      endingSoon: endingSoon.length,
      upcoming: rows.filter((p) => p.status === 'scheduled').length,
      expired: rows.filter((p) => p.status === 'expired').length,
      endingSoonItems: endingSoon.map((p) => ({ id: p.id, title: p.title, daysLeft: p.daysLeft, endDate: p.endDate })),
    };
  }

  /** ผู้ที่ Sales จะเลือกใช้ได้จริงตอนนี้ — สำหรับปุ่ม Apply Promotion */
  async active(user: RequestUser, projectId?: string) {
    return (await this.feed(user, { status: 'active', projectId, limit: '200' }));
  }

  async upload(file: UploadFile) {
    const url = await this.storage.save(file);
    return { url, name: file.originalname };
  }

  /**
   * เอกสารแนบ — ปกติเก็บใน private bucket แล้วเปิดผ่าน endpoint ที่เช็ค login
   * ถ้ายังไม่ได้ตั้ง GCS_PRIVATE_BUCKET ให้ลงถังปกติแทน (ไม่งั้นไฟล์จะหายตอน restart)
   */
  async uploadFile(file: UploadFile & { size?: number }) {
    const meta = { name: file.originalname, size: file.size ?? 0, mime: file.mimetype };
    if (this.storage.privateReady) {
      const { path } = await this.storage.savePrivate(file, 'promotion-files');
      return { path, ...meta };
    }
    const url = await this.storage.save(file, 'promotion-files');
    return { url, ...meta };
  }

  /** คืนไฟล์จาก private bucket, หรือชี้ไป url เดิมถ้าไฟล์อยู่ถังปกติ */
  async readAttachment(id: string, index: number): Promise<
    { kind: 'file'; buffer: Buffer; contentType: string; name: string } | { kind: 'redirect'; url: string }
  > {
    const promo = await this.prisma.promotion.findUnique({ where: { id }, select: { attachments: true } });
    if (!promo) throw new NotFoundException('Promotion not found');
    const list = Array.isArray(promo.attachments) ? (promo.attachments as any[]) : [];
    const a = list[index];
    if (!a) throw new NotFoundException('Attachment not found');
    if (a.path) {
      const { buffer, contentType } = await this.storage.getPrivate(a.path);
      return { kind: 'file', buffer, contentType, name: String(a.name ?? `file-${index + 1}`) };
    }
    if (a.url) return { kind: 'redirect', url: String(a.url) };
    throw new NotFoundException('Attachment not found');
  }

  /**
   * เผยแพร่ตามเวลา + เปลี่ยนสถานะ + Smart Reminder
   * remindersSent กันเตือนซ้ำ — cron วิ่งทุก 10 นาที ถ้าไม่กันจะสแปมทั้งวัน
   */
  @Cron('*/10 * * * *')
  @CatchCron()
  async sweep() {
    const now = new Date();
    const today = bkkToday();

    // ถึงเวลาเผยแพร่ตามที่ตั้งไว้
    const due = await this.prisma.promotion.findMany({ where: { status: 'draft', publishAt: { lte: now } }, take: 20 });
    for (const p of due) {
      const published = await this.prisma.promotion.update({
        where: { id: p.id },
        data: { status: this.statusFor({ ...p, status: 'active' }, today), publishedAt: now },
      });
      await this.notifyAudience(published, 'new').catch(() => {});
    }

    // สถานะตามช่วงโปรฯ + เตือนล่วงหน้า
    const live = await this.prisma.promotion.findMany({
      where: { status: { in: ['scheduled', 'active'] } }, take: 300,
    });
    let changed = 0;
    const remindersOn = await this.gate.isOn('promotion_reminders');
    for (const p of live) {
      const real = this.statusFor(p, today);
      if (real !== p.status) {
        await this.prisma.promotion.update({ where: { id: p.id }, data: { status: real } });
        changed++;
      }
      // no end date = "until further notice" → only the start reminder fires, never d7/d3/d1/expired
      const left = p.endDate ? daysBetween(today, p.endDate.toISOString().slice(0, 10)) : null;
      const sent = new Set(p.remindersSent);
      const fire = async (key: string, kind: 'start' | 'd7' | 'd3' | 'd1' | 'expired') => {
        if (sent.has(key)) return;
        if (remindersOn) await this.notifyAudience(p, kind).catch(() => {});
        await this.prisma.promotion.update({ where: { id: p.id }, data: { remindersSent: { push: key } } }).catch(() => {});
      };
      if (real === 'active' && today === p.startDate.toISOString().slice(0, 10)) await fire('start', 'start');
      if (real === 'active' && left === 7) await fire('d7', 'd7');
      if (real === 'active' && left === 3) await fire('d3', 'd3');
      if (real === 'active' && left === 0) await fire('d1', 'd1');
      if (real === 'expired') await fire('expired', 'expired');
    }
    if (due.length || changed) this.realtime.emitChange('promotions');
    return { published: due.length, statusChanged: changed };
  }
}
