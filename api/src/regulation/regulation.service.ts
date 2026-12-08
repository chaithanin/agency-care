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
import { bangkokToday } from '../common/day-range';
import { searchWords } from '../common/written-report';
import { readUploaders, regulationWordWhere } from './regulation-uploader';

const APP_URL = process.env.APP_URL ?? 'https://agency.chaithanin.com';

export const REG_CATEGORIES = [
  'company_policy', 'sales_sop', 'agency_sop', 'hr_policy', 'code_of_conduct',
  'it_policy', 'compliance', 'commission', 'other',
] as const;

interface RegDto {
  title: string; docNumber?: string; category: string; description?: string;
  audienceType?: 'all' | 'role' | 'team' | 'user';
  audienceRoles?: string[]; audienceTeamIds?: string[]; audienceUserIds?: string[];
  // เวอร์ชันแรกสร้างพร้อมเอกสาร
  content?: string; attachments?: { url: string; name?: string }[];
  effectiveDate: string; expiryDate?: string; changeNote?: string;
}

const dayUtc = (d: string) => new Date(`${d}T00:00:00.000Z`);

@Injectable()
export class RegulationService {
  private readonly logger = new Logger(RegulationService.name);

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

  /** สร้าง/แก้ไข/เผยแพร่: Admin · IT · Management(manager) · HR */
  private canAuthor(user: RequestUser) {
    // ใช้ตัวเดียวกับ RolesGuard — HR ที่ย้ายไปเป็น Staff แล้วยังเขียนเอกสารได้ผ่านแผนก
    return userGrants({ role: user.role ?? user.activeRole, deptCode: (user as { deptCode?: string }).deptCode })
      .some((g) => ['admin', 'super_admin', 'manager', 'hr'].includes(g));
  }
  private assertAuthor(user: RequestUser) {
    if (!this.canAuthor(user)) throw new ForbiddenException('You do not have permission to create/edit documents');
  }

  private matches(r: any, ctx: { userId: string; role: string; position?: string | null; teamId?: string | null }) {
    switch (r.audienceType) {
      case 'role': return (r.audienceRoles ?? []).some((x: string) => x === ctx.role || x === ctx.position);
      case 'team': return !!ctx.teamId && (r.audienceTeamIds ?? []).includes(ctx.teamId);
      case 'user': return (r.audienceUserIds ?? []).includes(ctx.userId);
      default: return true;
    }
  }

  private async userCtx(user: RequestUser) {
    const emp = await this.prisma.employee.findFirst({
      where: { userId: user.id }, select: { position: true, teamId: true },
    }).catch(() => null);
    return { userId: user.id, role: user.role ?? user.activeRole ?? '', position: emp?.position ?? null, teamId: emp?.teamId ?? null };
  }

  private async audienceUserIds(r: any): Promise<string[]> {
    if (r.audienceType === 'user') return r.audienceUserIds ?? [];
    if (r.audienceType === 'team') {
      const emps = await this.prisma.employee.findMany({ where: { teamId: { in: r.audienceTeamIds ?? [] }, isActive: true }, select: { userId: true } });
      return [...new Set(emps.map((e) => e.userId).filter(Boolean) as string[])];
    }
    if (r.audienceType === 'role') {
      const roles = r.audienceRoles ?? [];
      const [byRole, byPos] = await Promise.all([
        this.prisma.user.findMany({ where: { role: { in: roles as never }, isActive: true }, select: { id: true } }).catch(() => []),
        this.prisma.employee.findMany({ where: { position: { in: roles as never }, isActive: true }, select: { userId: true } }).catch(() => []),
      ]);
      return [...new Set([...byRole.map((u) => u.id), ...byPos.map((e) => e.userId).filter(Boolean) as string[]])];
    }
    const all = await this.prisma.user.findMany({ where: { isActive: true }, select: { id: true } });
    return all.map((u) => u.id);
  }

  // ── เอกสาร + เวอร์ชันแรก ───────────────────────────────────────────────────
  async create(user: RequestUser, dto: RegDto) {
    this.assertAuthor(user);
    if (!dto.title?.trim()) throw new BadRequestException('A document name is required');
    if (!REG_CATEGORIES.includes(dto.category as never)) throw new BadRequestException('Invalid category');
    if (!dto.effectiveDate) throw new BadRequestException('An effective date is required');

    const reg = await this.prisma.regulation.create({
      data: {
        title: dto.title.trim(), docNumber: dto.docNumber ?? null, category: dto.category,
        description: dto.description ?? null,
        audienceType: dto.audienceType ?? 'all',
        audienceRoles: dto.audienceRoles ?? [], audienceTeamIds: dto.audienceTeamIds ?? [], audienceUserIds: dto.audienceUserIds ?? [],
        authorId: user.id,
        versions: {
          create: {
            version: 1, content: dto.content ?? null, attachments: (dto.attachments ?? []) as never,
            effectiveDate: dayUtc(dto.effectiveDate),
            expiryDate: dto.expiryDate ? dayUtc(dto.expiryDate) : null,
            changeNote: dto.changeNote ?? 'Initial version',
            status: 'draft', authorId: user.id,
          },
        },
      },
      include: { versions: true },
    });
    void this.audit.log(user.id, 'create', 'regulation', reg.id, { after: { title: reg.title, category: reg.category } });
    return reg;
  }

  /** ออกเวอร์ชันใหม่ — ไม่แตะของเก่า ประวัติการรับทราบเดิมยังอยู่ครบ */
  async newVersion(user: RequestUser, regulationId: string, dto: { content?: string; attachments?: any[]; effectiveDate: string; expiryDate?: string; changeNote?: string }) {
    this.assertAuthor(user);
    const reg = await this.prisma.regulation.findUnique({ where: { id: regulationId }, include: { versions: { orderBy: { version: 'desc' }, take: 1 } } });
    if (!reg) throw new NotFoundException('Document not found');
    if (!dto.effectiveDate) throw new BadRequestException('An effective date is required');
    const next = (reg.versions[0]?.version ?? 0) + 1;

    const v = await this.prisma.regulationVersion.create({
      data: {
        regulationId, version: next, content: dto.content ?? null,
        attachments: (dto.attachments ?? []) as never,
        effectiveDate: dayUtc(dto.effectiveDate),
        expiryDate: dto.expiryDate ? dayUtc(dto.expiryDate) : null,
        changeNote: dto.changeNote ?? null, status: 'draft', authorId: user.id,
      },
    });
    void this.audit.log(user.id, 'create', 'regulation', regulationId, { title: reg.title, note: `drafted version ${next}`, after: { version: next } });
    return v;
  }

  /** เผยแพร่เวอร์ชัน — ของเก่ากลายเป็น superseded, ทุกคนต้องกดรับทราบใหม่ */
  async publishVersion(user: RequestUser, versionId: string) {
    this.assertAuthor(user);
    const v = await this.prisma.regulationVersion.findUnique({ where: { id: versionId }, include: { regulation: true } });
    if (!v) throw new NotFoundException('Version not found');
    if (v.status !== 'draft') throw new BadRequestException('This version is already published');

    // เวอร์ชันก่อนหน้าเลิกใช้ — แต่แถว ack ของมันไม่ถูกแตะ จึงเป็นประวัติต่อไป
    await this.prisma.regulationVersion.updateMany({
      where: { regulationId: v.regulationId, status: 'published', id: { not: versionId } },
      data: { status: 'superseded' },
    });
    const published = await this.prisma.regulationVersion.update({
      where: { id: versionId }, data: { status: 'published', publishedAt: new Date() },
    });

    await this.notifyAudience(v.regulation, published, 'new');
    void this.audit.log(user.id, 'update', 'regulation', v.regulationId, { title: v.regulation.title, note: `published version ${published.version}`, version: published.version });
    this.realtime.emitChange('regulations', { id: v.regulationId });
    return published;
  }

  private async notifyAudience(reg: any, v: any, kind: 'new' | 'remind') {
    const userIds = await this.audienceUserIds(reg);
    const link = `/regulations?id=${reg.id}`;
    const title = kind === 'new' ? '📢 New Rules & Regulations' : '🔔 Reminder — Please Acknowledge';
    const bubble = this.line.buildCard({
      title, headerColor: kind === 'new' ? '#0369A1' : '#F59E0B',
      heading: `${reg.title} — Version ${v.version}`,
      subheading: 'Please review and acknowledge.',
      rows: [{ label: '📅 Effective', value: v.effectiveDate.toISOString().slice(0, 10) }],
      buttonLabel: '👉 Open Agency Care', url: `${APP_URL}${link}`,
    });
    const text = `${title}\n${reg.title} Version ${v.version}\nPlease review and acknowledge.\n👉 ${APP_URL}${link}`;
    for (const uid of userIds) {
      await this.notif.createInApp(uid, title, `${reg.title} V${v.version}`, 'regulation', link).catch(() => {});
      const emp = await this.prisma.employee.findFirst({ where: { userId: uid }, select: { id: true } }).catch(() => null);
      if (emp) await this.messaging.notifyEmployeeCard(emp.id, `${reg.title} V${v.version}`, bubble, text).catch(() => {});
    }
    this.logger.log(`Regulation "${reg.title}" V${v.version} [${kind}] → ${userIds.length} user(s)`);
  }

  // ── อ่าน ───────────────────────────────────────────────────────────────────
  async list(user: RequestUser, q: { category?: string; search?: string; status?: string }) {
    const ctx = await this.userCtx(user);
    const where: any = { isActive: true };
    if (q.category) where.category = { in: q.category.split(',') };
    const words = searchWords(q.search);
    if (words.length) where.AND = await Promise.all(words.map((w) => regulationWordWhere(this.prisma, w)));
    const regs = await this.prisma.regulation.findMany({
      where, orderBy: { updatedAt: 'desc' }, take: 200,
      include: { versions: { orderBy: { version: 'desc' } } },
    });
    const visible = regs.filter((r) => this.matches(r, ctx) || this.canAuthor(user));

    // ack ของ "เวอร์ชันล่าสุดที่เผยแพร่" เท่านั้น — ของเวอร์ชันเก่าไม่นับว่ารับทราบแล้ว
    const currentIds = visible.map((r) => r.versions.find((v) => v.status === 'published')?.id).filter(Boolean) as string[];
    const myAcks = currentIds.length
      ? await this.prisma.regulationAck.findMany({ where: { versionId: { in: currentIds }, userId: user.id } })
      : [];
    const ackMap = new Map(myAcks.map((a) => [a.versionId, a]));
    // of the version people read; of the newest draft while nothing is published
    const shownVersion = (r: (typeof visible)[number]) => r.versions.find((v) => v.status === 'published') ?? r.versions[0] ?? null;
    const uploader = await readUploaders(this.prisma, visible.map((r) => ({ version: shownVersion(r), regulation: r })));

    return visible.map((r) => {
      const current = r.versions.find((v) => v.status === 'published') ?? null;
      const ack = current ? ackMap.get(current.id) : undefined;
      return {
        id: r.id, title: r.title, docNumber: r.docNumber, category: r.category, description: r.description,
        audienceType: r.audienceType,
        currentVersion: current?.version ?? null,
        currentVersionId: current?.id ?? null,
        effectiveDate: current?.effectiveDate ?? null,
        totalVersions: r.versions.length,
        hasDraft: r.versions.some((v) => v.status === 'draft'),
        isAcknowledged: !!ack?.ackedAt,
        acknowledgedAt: ack?.ackedAt ?? null,
        ...uploader(shownVersion(r), r),
      };
    }).filter((r) => (q.status === 'pending' ? r.currentVersion && !r.isAcknowledged : q.status === 'acknowledged' ? r.isAcknowledged : true));
  }

  async get(user: RequestUser, id: string) {
    const reg = await this.prisma.regulation.findUnique({
      where: { id }, include: { versions: { orderBy: { version: 'desc' } } },
    });
    if (!reg) throw new NotFoundException('Document not found');
    const ctx = await this.userCtx(user);
    if (!this.matches(reg, ctx) && !this.canAuthor(user)) throw new ForbiddenException('This document was not sent to you');

    const current = reg.versions.find((v) => v.status === 'published') ?? null;
    // เปิดอ่าน = บันทึก read (ยังไม่ใช่ acknowledge)
    if (current) {
      await this.prisma.regulationAck.upsert({
        where: { versionId_userId: { versionId: current.id, userId: user.id } },
        create: { versionId: current.id, userId: user.id },
        update: {},
      }).catch(() => {});
    }
    const myAcks = await this.prisma.regulationAck.findMany({
      where: { versionId: { in: reg.versions.map((v) => v.id) }, userId: user.id },
    });
    const ackByVersion = new Map(myAcks.map((a) => [a.versionId, a]));
    const uploader = await readUploaders(this.prisma, reg.versions.map((v) => ({ version: v, regulation: reg })));
    return {
      ...reg,
      current: current && { ...current, ...uploader(current, reg) },
      versions: reg.versions.map((v) => ({ ...v, myAckedAt: ackByVersion.get(v.id)?.ackedAt ?? null, ...uploader(v, reg) })),
      isAcknowledged: current ? !!ackByVersion.get(current.id)?.ackedAt : false,
    };
  }

  /** กดรับทราบ — ผูกกับเวอร์ชัน ไม่ใช่เอกสาร */
  async acknowledge(user: RequestUser, versionId: string, meta?: { ip?: string; device?: string }) {
    const v = await this.prisma.regulationVersion.findUnique({ where: { id: versionId }, include: { regulation: { select: { title: true } } } });
    if (!v) throw new NotFoundException('Version not found');
    if (v.status !== 'published') throw new BadRequestException('This version is not published yet');
    const ack = await this.prisma.regulationAck.upsert({
      where: { versionId_userId: { versionId, userId: user.id } },
      create: { versionId, userId: user.id, ackedAt: new Date(), ipAddress: meta?.ip ?? null, device: meta?.device?.slice(0, 300) ?? null },
      update: { ackedAt: new Date(), ipAddress: meta?.ip ?? null, device: meta?.device?.slice(0, 300) ?? null },
    });
    void this.audit.log(user.id, 'update', 'regulation', v.regulationId, { title: v.regulation?.title ?? null, note: `acknowledged version ${v.version}`, version: v.version });
    this.realtime.emitChange('regulations', { id: v.regulationId });
    return ack;
  }

  /** Read & Approval dashboard — ใครอ่าน ใครกด ของเวอร์ชันปัจจุบัน */
  /** ยกเลิกเอกสารที่สร้างผิด — soft delete (isActive=false) เก็บประวัติ ack ไว้ตามหลัก compliance */
  async remove(user: RequestUser, id: string) {
    const role = user.role ?? user.activeRole ?? '';
    if (!['admin', 'super_admin'].includes(role)) throw new ForbiddenException('Only Admin can delete');
    const reg = await this.prisma.regulation.findUnique({ where: { id } });
    if (!reg) throw new NotFoundException('Document not found');
    await this.prisma.regulation.update({ where: { id }, data: { isActive: false } });
    void this.audit.log(user.id, 'delete', 'regulation', id, { title: reg.title, category: reg.category, soft: true });
    this.realtime.emitChange('regulations', { id });
    return { ok: true };
  }

  async compliance(user: RequestUser, id: string) {
    this.assertAuthor(user);
    const reg = await this.prisma.regulation.findUnique({ where: { id }, include: { versions: { orderBy: { version: 'desc' } } } });
    if (!reg) throw new NotFoundException('Document not found');
    const current = reg.versions.find((v) => v.status === 'published');
    if (!current) return { version: null, rows: [], read: 0, acked: 0, pending: 0, rate: 0 };

    const audience = await this.audienceUserIds(reg);
    const acks = await this.prisma.regulationAck.findMany({ where: { versionId: current.id } });
    const byUser = new Map(acks.map((a) => [a.userId, a]));
    const users = await this.prisma.user.findMany({ where: { id: { in: audience } }, select: { id: true, name: true } });

    const rows = users.map((u) => {
      const a = byUser.get(u.id);
      return { userId: u.id, name: u.name, read: !!a, acknowledged: !!a?.ackedAt, ackedAt: a?.ackedAt ?? null, version: current.version };
    });
    const acked = rows.filter((r) => r.acknowledged).length;
    return {
      version: current.version,
      rows,
      read: rows.filter((r) => r.read).length,
      acked,
      pending: rows.length - acked,
      rate: rows.length ? Math.round((acked / rows.length) * 100) : 0,
    };
  }

  /**
   * What the four dashboard cards are made of — ONE pass that both the cards and the lists behind
   * them are read from, so a card can never say 17 while its list shows 16 (2026-11-30).
   *
   * The unit is a (person, document) pair on the document's CURRENT published version: someone in
   * the audience of two documents who acknowledged one of them is one acknowledged pair and one
   * pending pair. That is how the cards have always counted (`completed` was a count of ack rows);
   * with a single document it is the same as counting people, which is what the labels say.
   *
   * Two things the old arithmetic got wrong are settled here rather than copied into the lists:
   *   - `totalDocuments` counted every active document, drafts included, under a card that reads
   *     "active, with a published version". It now counts exactly those, and lists exactly those.
   *   - `completed` counted every ack row on a current version, including people OUTSIDE the
   *     document's audience (an author who opened a document not addressed to them, someone who
   *     has since left the audience). Then "x of y" could exceed y, and `pending = y - x`
   *     undercounted the people who still owe one. Only audience members count now, so
   *     acknowledged + pending === audienceTotal, pair for pair.
   */
  private async ackBreakdown(now: Date = new Date()) {
    const regs = await this.prisma.regulation.findMany({
      where: { isActive: true }, include: { versions: { where: { status: 'published' }, orderBy: { version: 'desc' }, take: 1 } },
    });
    const docs = regs.filter((r) => r.versions[0]);
    const currentIds = docs.map((r) => r.versions[0].id);
    const acks = currentIds.length ? await this.prisma.regulationAck.findMany({ where: { versionId: { in: currentIds } } }) : [];
    const ackedAt = new Map<string, Date>();
    for (const a of acks) if (a.ackedAt) ackedAt.set(`${a.versionId}|${a.userId}`, a.ackedAt);

    // Calendar days in Bangkok, not 24-hour blocks: published 23:00 yesterday is "1 day" this morning.
    const today = Date.parse(bangkokToday(now));
    const daysSince = (d: Date | null) => (d ? Math.max(0, Math.round((today - Date.parse(bangkokToday(new Date(d)))) / 86400000)) : null);

    const documents: Array<{
      id: string; title: string; docNumber: string | null; category: string;
      currentVersion: number; currentVersionId: string; publishedAt: Date | null; effectiveDate: Date;
      audience: number; acknowledged: number; pending: number; rate: number;
      /** Who made this version; dashboardDetail turns it into a name. */
      author: { version: { authorId?: string | null; createdAt?: Date | null }; regulation: { authorId?: string | null; createdAt?: Date | null } };
    }> = [];
    const acknowledged: Array<{ userId: string; regulationId: string; versionId: string; version: number; ackedAt: Date }> = [];
    const pending: Array<{ userId: string; regulationId: string; versionId: string; version: number; publishedAt: Date | null; daysPending: number | null }> = [];

    for (const r of docs) {
      const v = r.versions[0];
      const audience = [...new Set(await this.audienceUserIds(r))];
      let docAcked = 0;
      for (const userId of audience) {
        const at = ackedAt.get(`${v.id}|${userId}`);
        if (at) { docAcked++; acknowledged.push({ userId, regulationId: r.id, versionId: v.id, version: v.version, ackedAt: at }); }
        else pending.push({ userId, regulationId: r.id, versionId: v.id, version: v.version, publishedAt: v.publishedAt ?? null, daysPending: daysSince(v.publishedAt ?? null) });
      }
      documents.push({
        id: r.id, title: r.title, docNumber: r.docNumber ?? null, category: r.category,
        currentVersion: v.version, currentVersionId: v.id, publishedAt: v.publishedAt ?? null, effectiveDate: v.effectiveDate,
        audience: audience.length, acknowledged: docAcked, pending: audience.length - docAcked,
        rate: audience.length ? Math.round((docAcked / audience.length) * 100) : 0,
        author: { version: { authorId: v.authorId, createdAt: v.createdAt }, regulation: { authorId: r.authorId, createdAt: r.createdAt } },
      });
    }

    const audienceTotal = acknowledged.length + pending.length;
    /**
     * Three of these count PEOPLE and one counts DOCUMENTS, which is why `audienceTotal` is
     * returned rather than kept here.
     *
     * The owner read this dashboard on 2026-11-08 as "the data is not showing": one document, yet
     * 12 pending and 16 completed sitting beside it in identical cards. The arithmetic was right —
     * 16 + 12 = 28 people in that one document's audience — but with no denominator on screen the
     * only sensible reading is that 28 documents exist and 27 of them are missing from the list.
     *
     * The page now prints "16 of 28 people", so the unit is on screen instead of in this file.
     */
    const totals = {
      totalDocuments: documents.length,
      audienceTotal,
      completed: acknowledged.length,
      pendingAcknowledgement: pending.length,
      complianceRate: audienceTotal ? Math.round((acknowledged.length / audienceTotal) * 100) : 0,
    };
    return { totals, documents, acknowledged, pending };
  }

  /** Management dashboard — ภาพรวมทุกเอกสาร */
  async dashboard(user: RequestUser) {
    this.assertAuthor(user);
    return (await this.ackBreakdown()).totals;
  }

  /**
   * The lists behind the four cards (owner, 2026-11-30: "when we press on the number it should show
   * us the history"). Same guard as dashboard(): it names every person and when they acknowledged,
   * so staff who only acknowledge must not get it.
   */
  async dashboardDetail(user: RequestUser, now: Date = new Date()) {
    this.assertAuthor(user);
    const b = await this.ackBreakdown(now);
    const userIds = [...new Set([...b.acknowledged, ...b.pending].map((p) => p.userId))];
    const users = userIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [];
    const uploader = await readUploaders(this.prisma, b.documents.map((d) => d.author));
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    const docOf = new Map(b.documents.map((d) => [d.id, d]));
    const label = (p: { userId: string; regulationId: string }) => ({
      name: nameOf.get(p.userId) ?? 'Unknown user',
      title: docOf.get(p.regulationId)?.title ?? '',
      docNumber: docOf.get(p.regulationId)?.docNumber ?? null,
    });
    return {
      ...b.totals,
      documents: b.documents.map(({ author, ...d }) => ({ ...d, ...uploader(author.version, author.regulation) })),
      acknowledged: b.acknowledged
        .map((p) => ({ ...p, ...label(p) }))
        .sort((x, y) => y.ackedAt.getTime() - x.ackedAt.getTime()),
      pending: b.pending
        .map((p) => ({ ...p, ...label(p) }))
        .sort((x, y) => (y.daysPending ?? -1) - (x.daysPending ?? -1) || x.name.localeCompare(y.name)),
    };
  }

  async upload(file: UploadFile) {
    const url = await this.storage.save(file);
    return { url, name: file.originalname };
  }

  /**
   * เตือนคนที่ยังไม่กดรับทราบ — 1 / 3 / 7 วันหลังเผยแพร่
   * remindersSent อยู่บนแถว ack จึงเป็นรายคน×รายเวอร์ชัน ไม่เตือนคนที่กดแล้ว
   */
  @Cron('0 10 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async remindPending() {
    // switched off: nothing sent or recorded - the next run after switching on sends only the current
    // round (d1 / d3 / d7), never a backlog
    if (!(await this.gate.isOn('regulation_ack_reminder'))) return { sent: 0, disabled: true };
    const published = await this.prisma.regulationVersion.findMany({
      where: { status: 'published', publishedAt: { not: null } },
      include: { regulation: true }, take: 200,
    });
    let sent = 0;
    for (const v of published) {
      const days = Math.floor((Date.now() - new Date(v.publishedAt!).getTime()) / 86400000);
      const key = days >= 7 ? 'd7' : days >= 3 ? 'd3' : days >= 1 ? 'd1' : null;
      if (!key) continue;

      const audience = await this.audienceUserIds(v.regulation);
      const acks = await this.prisma.regulationAck.findMany({ where: { versionId: v.id } });
      const ackedOrReminded = new Map(acks.map((a) => [a.userId, a]));

      for (const uid of audience) {
        const a = ackedOrReminded.get(uid);
        if (a?.ackedAt) continue;                       // กดแล้ว ไม่ต้องเตือน
        if (a && a.remindersSent.includes(key)) continue; // เตือนรอบนี้ไปแล้ว
        await this.notif.createInApp(uid, '🔔 Please Acknowledge', `${v.regulation.title} V${v.version}`, 'regulation', `/regulations?id=${v.regulationId}`).catch(() => {});
        const emp = await this.prisma.employee.findFirst({ where: { userId: uid }, select: { id: true } }).catch(() => null);
        if (emp) {
          await this.messaging.notifyEmployee(emp.id,
            `🔔 Reminder\nPlease acknowledge\n${v.regulation.title} Version ${v.version}\n👉 ${APP_URL}/regulations?id=${v.regulationId}`).catch(() => {});
        }
        await this.prisma.regulationAck.upsert({
          where: { versionId_userId: { versionId: v.id, userId: uid } },
          create: { versionId: v.id, userId: uid, remindersSent: [key] },
          update: { remindersSent: { push: key } },
        }).catch(() => {});
        sent++;
      }
    }
    if (sent) this.logger.log(`Regulation reminders → ${sent} notification(s)`);
    return { sent };
  }
}
