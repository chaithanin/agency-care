import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditQuietly, readBefore } from '../audit/audit-changes';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationService } from '../notification/notification.service';
import { MessagingService } from '../notification/messaging.service';
import { LineService } from '../notification/line.service';
import { StorageService, UploadFile } from '../storage/storage.service';
import { RequestUser } from '../common/current-user.decorator';
import { CatchCron } from '../common/catch-cron';
import { businessInstants, dayRangeFilter } from '../common/day-range';
import { can } from '../common/role-access';

const APP_URL = process.env.APP_URL ?? 'https://agency.chaithanin.com';

export const ANN_CATEGORIES = [
  'company_news', 'sales', 'agency', 'promotion', 'project_update', 'meeting',
  'training', 'event', 'policy', 'maintenance', 'emergency', 'general',
] as const;
export const ANN_PRIORITIES = ['normal', 'important', 'urgent', 'critical'] as const;
/** May delete any announcement, and edit anyone's. Kept identical to the web copy in NewsFeedPage. */
export const ANN_MODERATOR_ROLES = ['admin', 'super_admin'] as const;

/** Fields an edit may change. Never status, author, publishedAt or any counter. */
const EDITABLE_FIELDS = [
  'title', 'category', 'summary', 'content', 'coverImage', 'attachments', 'linkUrl',
  'audienceType', 'audienceRoles', 'audienceTeamIds', 'audienceUserIds',
  'priority', 'requireAck', 'isPinned', 'publishAt', 'expiredAt',
] as const;
/** Optional text: an emptied box clears the field rather than storing "". */
const NULLABLE_TEXT = new Set(['summary', 'content', 'coverImage', 'linkUrl']);
/** The flags creation lets an announcement author set; an edit keeps the same rule (canAuthor). */
const AUTHOR_FLAGS = new Set(['priority', 'isPinned', 'requireAck']);

const PRIORITY_COLOR: Record<string, string> ={ normal: '#0369A1', important: '#F59E0B', urgent: '#EF4444', critical: '#991B1B' };

interface AnnDto {
  title: string; category: string; summary?: string; content?: string;
  coverImage?: string; attachments?: { url: string; name?: string }[]; linkUrl?: string;
  audienceType?: 'all' | 'role' | 'team' | 'user';
  audienceRoles?: string[]; audienceTeamIds?: string[]; audienceUserIds?: string[];
  priority?: string; requireAck?: boolean; isPinned?: boolean;
  publishAt?: string; expiredAt?: string;
}

/** Did an edit really change this field? Dates by instant, lists and JSON by content. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date || b instanceof Date) {
    const ta = a ? new Date(a as Date).getTime() : null;
    const tb = b ? new Date(b as Date).getTime() : null;
    return ta === tb;
  }
  if (typeof a === 'object' || typeof b === 'object') return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  return (a ?? null) === (b ?? null);
}

/**
 * The audit row for an edit: which fields changed, before and after. Body text is long HTML, so
 * it is recorded by length; files are recorded as the names added and removed.
 */
export function describeEdit(
  before: Record<string, unknown>, after: Record<string, unknown>, changed: string[], extra: Record<string, unknown> = {},
) {
  const show = (k: string, v: unknown) => (k === 'content' ? (v ? `${String(v).length} characters` : null) : v ?? null);
  const meta: Record<string, unknown> = { changes: changed, ...extra };
  const b: Record<string, unknown> = {};
  const n: Record<string, unknown> = {};
  for (const k of changed) {
    if (k === 'attachments') continue;
    b[k] = show(k, before[k]);
    n[k] = show(k, after[k]);
  }
  meta.before = b;
  meta.after = n;
  if (changed.includes('attachments')) {
    const urls = (v: unknown) => (Array.isArray(v) ? v : []) as { url: string; name?: string }[];
    const was = urls(before.attachments);
    const now = urls(after.attachments);
    const label = (f: { url: string; name?: string }) => f.name || f.url;
    meta.attachmentsAdded = now.filter((f) => !was.some((w) => w.url === f.url)).map(label);
    meta.attachmentsRemoved = was.filter((w) => !now.some((f) => f.url === w.url)).map(label);
  }
  return meta;
}

@Injectable()
export class AnnouncementService {
  private readonly logger = new Logger(AnnouncementService.name);

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private realtime: RealtimeGateway,
    private notif: NotificationService,
    private messaging: MessagingService,
    private line: LineService,
    private storage: StorageService,
  ) {}

  /** สร้าง/แก้ไข/เผยแพร่ได้: Admin · IT(super_admin) · Manager · HR · Marketing */
  private canAuthor(user: RequestUser) {
    const role = user.role ?? user.activeRole ?? '';
    return ['admin', 'super_admin', 'manager', 'hr', 'marketing'].includes(role);
  }
  /**
   * Moderators: may delete ANY announcement, and edit any (Admin and IT/super_admin).
   *
   * One helper for both, so "who may delete" and "who may edit someone else's" cannot drift apart
   * (2026-11-30). Either role counts — `can()` — as everywhere else on the server.
   */
  canModerate(user: RequestUser) {
    return can(user, ANN_MODERATOR_ROLES);
  }

  /**
   * Who may change an announcement after it exists (owner, 2026-11-30: "the person who made the
   * announcement needs to be able to edit ... even after we upload the announcement").
   *
   * Its AUTHOR, or a moderator. Nobody else — before this, any Manager / HR / Marketing account
   * could rewrite anybody's announcement, published or not, and the author could not tell.
   * `authorId` is a User id (it is written from `user.id` in create), so the comparison is like
   * for like.
   */
  canEdit(user: RequestUser, a: { authorId: string }) {
    return (!!user?.id && a.authorId === user.id) || this.canModerate(user);
  }
  private assertAuthor(user: RequestUser) {
    if (!this.canAuthor(user)) throw new ForbiddenException('You do not have permission to create/edit announcements');
  }

  /** ประกาศนี้ถึงผู้ใช้คนนี้หรือไม่ */
  private matches(a: any, ctx: { userId: string; role: string; position?: string | null; teamId?: string | null }) {
    switch (a.audienceType) {
      case 'role':
        return (a.audienceRoles ?? []).some((r: string) => r === ctx.role || r === ctx.position);
      case 'team':
        return !!ctx.teamId && (a.audienceTeamIds ?? []).includes(ctx.teamId);
      case 'user':
        return (a.audienceUserIds ?? []).includes(ctx.userId);
      default:
        return true; // all
    }
  }

  private async userCtx(user: RequestUser) {
    const emp = await this.prisma.employee.findFirst({
      where: { userId: user.id }, select: { position: true, teamId: true },
    }).catch(() => null);
    return { userId: user.id, role: user.role ?? user.activeRole ?? '', position: emp?.position ?? null, teamId: emp?.teamId ?? null };
  }

  /** users ที่อยู่ในกลุ่มเป้าหมาย (สำหรับส่งแจ้งเตือน) */
  private async audienceUserIds(a: any): Promise<string[]> {
    if (a.audienceType === 'user') return a.audienceUserIds ?? [];
    if (a.audienceType === 'team') {
      const emps = await this.prisma.employee.findMany({ where: { teamId: { in: a.audienceTeamIds ?? [] }, isActive: true }, select: { userId: true } });
      return [...new Set(emps.map((e) => e.userId).filter(Boolean) as string[])];
    }
    if (a.audienceType === 'role') {
      const roles = a.audienceRoles ?? [];
      const [byRole, byPos] = await Promise.all([
        this.prisma.user.findMany({ where: { role: { in: roles as never }, isActive: true }, select: { id: true } }).catch(() => []),
        this.prisma.employee.findMany({ where: { position: { in: roles as never }, isActive: true }, select: { userId: true } }).catch(() => []),
      ]);
      return [...new Set([...byRole.map((u) => u.id), ...byPos.map((e) => e.userId).filter(Boolean) as string[]])];
    }
    const all = await this.prisma.user.findMany({ where: { isActive: true }, select: { id: true } });
    return all.map((u) => u.id);
  }

  // ── create / update / delete ──────────────────────────────────────────────
  async create(user: RequestUser, dto: AnnDto) {
    this.assertAuthor(user);
    if (!dto.title?.trim()) throw new BadRequestException('Title is required');
    if (!ANN_CATEGORIES.includes(dto.category as never)) throw new BadRequestException('Invalid category');
    const priority = ANN_PRIORITIES.includes((dto.priority ?? '') as never) ? dto.priority! : 'normal';
    const publishAt = dto.publishAt ? new Date(dto.publishAt) : null;
    // ตั้งเวลาไว้ = scheduled เสมอ (ถ้าเวลาผ่านไปแล้ว sweep จะเผยแพร่ในรอบถัดไป ไม่ค้างเป็น draft)
    const status = publishAt ? 'scheduled' : 'draft';

    const a = await this.prisma.announcement.create({
      data: {
        title: dto.title.trim(), category: dto.category, summary: dto.summary ?? null, content: dto.content ?? null,
        coverImage: dto.coverImage ?? null, attachments: (dto.attachments ?? []) as never, linkUrl: dto.linkUrl ?? null,
        audienceType: dto.audienceType ?? 'all',
        audienceRoles: dto.audienceRoles ?? [], audienceTeamIds: dto.audienceTeamIds ?? [], audienceUserIds: dto.audienceUserIds ?? [],
        priority, requireAck: !!dto.requireAck, isPinned: !!dto.isPinned,
        status, publishAt, expiredAt: dto.expiredAt ? new Date(dto.expiredAt) : null,
        authorId: user.id,
      },
    });
    void this.audit.log(user.id, 'create', 'announcement', a.id, { after: { title: a.title, category: a.category, priority } });
    return a;
  }

  /**
   * Edit an announcement — draft, scheduled or already published (owner, 2026-11-30).
   *
   * Writes the announcement row and nothing else: reads, acknowledgements, likes, comments and
   * downloads live in their own tables and are not touched, and the "New Announcement" send
   * (`notifyAudience`) belongs to publish / the schedule sweep only — an edit tells nobody.
   *
   * Only fields that really changed are written and audited; a save that changes nothing writes
   * nothing, so it cannot mark the post "Edited".
   */
  async update(user: RequestUser, id: string, dto: Partial<AnnDto>) {
    const cur = await this.prisma.announcement.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Announcement not found');
    if (!this.canEdit(user, cur)) {
      throw new ForbiddenException('Only the author of this announcement or an administrator can edit it');
    }

    const data: Record<string, unknown> = {};
    for (const k of EDITABLE_FIELDS) {
      const v = (dto as Record<string, unknown>)[k];
      if (v === undefined) continue;
      if (NULLABLE_TEXT.has(k)) data[k] = typeof v === 'string' && v.trim() ? v : null;
      else if (k === 'publishAt' || k === 'expiredAt') data[k] = v ? new Date(v as string) : null;
      else if (k === 'attachments') {
        data[k] = (Array.isArray(v) ? v : [])
          .filter((f: any) => f && typeof f.url === 'string' && f.url)
          .map((f: any) => ({ url: f.url, ...(f.name ? { name: String(f.name) } : {}), ...(f.size ? { size: f.size } : {}) }));
      } else data[k] = v;
    }
    if ('title' in data) {
      const t = typeof data.title === 'string' ? data.title.trim() : '';
      if (!t) throw new BadRequestException('Title is required');
      data.title = t;
    }
    if ('category' in data && !ANN_CATEGORIES.includes(data.category as never)) throw new BadRequestException('Invalid category');
    if ('priority' in data && !ANN_PRIORITIES.includes(data.priority as never)) throw new BadRequestException('Invalid priority');
    if (data.publishAt instanceof Date && isNaN(data.publishAt.getTime())) throw new BadRequestException('Invalid publish time');
    if (data.expiredAt instanceof Date && isNaN(data.expiredAt.getTime())) throw new BadRequestException('Invalid expiry date');

    const changed = Object.keys(data).filter((k) => !sameValue((cur as Record<string, unknown>)[k], data[k]));
    if (!changed.length) return cur;

    // Same rule as creating one: the priority / pin / must-acknowledge flags are for announcement
    // authors. An author whose role has since changed can still fix the words, not the flags.
    const flags = changed.filter((k) => AUTHOR_FLAGS.has(k));
    if (flags.length && !this.canAuthor(user) && !this.canModerate(user)) {
      throw new ForbiddenException('You can no longer change the priority, pin or acknowledge settings');
    }

    const patch: Record<string, unknown> = {};
    for (const k of changed) patch[k] = data[k];
    const a = await this.prisma.announcement.update({
      where: { id }, data: { ...patch, editedAt: new Date(), editedById: user.id } as never,
    });
    void this.audit.log(user.id, 'update', 'announcement', id, describeEdit(cur as Record<string, unknown>, patch, changed, {
      editedBy: cur.authorId === user.id ? 'author' : 'moderator',
      status: cur.status,
    }));
    this.realtime.emitChange('announcements', { id });
    return a;
  }

  async remove(user: RequestUser, id: string) {
    if (!this.canModerate(user)) throw new ForbiddenException('Only Admin can delete announcements');
    // A hard delete: read the title first, or the history line could only say "an announcement".
    const gone = await readBefore(() => this.prisma.announcement.findUnique({ where: { id }, select: { title: true, category: true, status: true } }));
    await this.prisma.announcement.delete({ where: { id } });
    auditQuietly(() => this.audit.log(user.id, 'delete', 'announcement', id, { title: gone?.title ?? null, category: gone?.category ?? null, status: gone?.status ?? null }));
    this.realtime.emitChange('announcements');
    return { ok: true };
  }

  // ── publish (+ web & LINE notification) ───────────────────────────────────
  async publish(user: RequestUser, id: string) {
    this.assertAuthor(user);
    const a = await this.prisma.announcement.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Announcement not found');
    if (a.status === 'published') throw new BadRequestException('This announcement is already published');
    const published = await this.prisma.announcement.update({
      where: { id }, data: { status: 'published', publishedAt: new Date(), publishAt: a.publishAt ?? new Date() },
    });
    const notified = await this.notifyAudience(published);
    void this.audit.log(user.id, 'update', 'announcement', id, { title: a.title, changes: ['status'], before: { status: a.status }, after: { status: 'published' }, notified });
    this.realtime.emitChange('announcements', { id });
    return { ...published, notified };
  }

  private async notifyAudience(a: any): Promise<{ total: number; web: number; line: number }> {
    // รวม author ด้วย (จะได้เห็นว่าส่งออกจริง) — dedupe กันซ้ำ
    const userIds = [...new Set([...(await this.audienceUserIds(a)), a.authorId].filter(Boolean) as string[])];
    const link = `/news?id=${a.id}`;
    let web = 0, line = 0;
    const bubble = this.line.buildCard({
      title: `📢 ${this.catLabel(a.category)}`,
      headerColor: PRIORITY_COLOR[a.priority] ?? '#0369A1',
      heading: a.title,
      subheading: a.summary ?? undefined,
      rows: [
        { label: '⚡ Priority', value: String(a.priority).toUpperCase(), color: PRIORITY_COLOR[a.priority] },
        ...(a.requireAck ? [{ label: '✓ Action', value: 'Acknowledge required', color: '#EF4444' }] : []),
      ],
      buttonLabel: '👉 Open in CRM',
      url: `${APP_URL}${link}`,
    });
    for (const uid of userIds) {
      await this.notif.createInApp(uid, `📢 New Announcement`, `${a.title}${a.summary ? ` — ${a.summary}` : ''}`, 'announcement', link)
        .then(() => { web++; }).catch(() => {});
      const emp = await this.prisma.employee.findFirst({ where: { userId: uid }, select: { id: true } }).catch(() => null);
      if (emp) {
        const r = await this.messaging.notifyEmployeeCard(
          emp.id, `📢 ${a.title}`, bubble,
          `📢 Company Announcement\n${a.title}\nPlease check the Announcement Feed.\n👉 ${APP_URL}${link}`,
        ).catch(() => null);
        if (r?.line) line++;
      }
    }
    this.logger.log(`Announcement "${a.title}" → web ${web}, LINE ${line} / ${userIds.length} user(s)`);
    return { total: userIds.length, web, line };
  }

  private catLabel(c: string) { return c.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()); }

  // ── feed ──────────────────────────────────────────────────────────────────
  async feed(user: RequestUser, q: { category?: string; priority?: string; search?: string; author?: string; from?: string; to?: string; bookmarked?: string; limit?: string }) {
    const ctx = await this.userCtx(user);
    // published สำหรับทุกคน + draft/scheduled ของ "ผู้เขียนเอง" (จะได้เห็นว่ายังไม่เผยแพร่)
    const where: any = {
      OR: [
        { status: 'published' },
        { authorId: user.id, status: { in: ['draft', 'scheduled'] } },
      ],
    };
    if (q.category) where.category = { in: q.category.split(',') };
    if (q.priority) where.priority = { in: q.priority.split(',') };
    if (q.author) where.authorId = q.author;
    const published = businessInstants(dayRangeFilter(q.from, q.to)); // publishedAt is a timestamp
    if (published) where.publishedAt = published;
    // ใช้ AND กับ search เพื่อไม่ให้ทับ OR ของ status ด้านบน
    if (q.search) where.AND = [{ OR: [{ title: { contains: q.search, mode: 'insensitive' } }, { summary: { contains: q.search, mode: 'insensitive' } }] }];

    const rows = await this.prisma.announcement.findMany({
      // publishedAt เป็น null ได้ — Postgres วาง NULL ไว้บนสุดเมื่อ DESC ทำให้ข่าวไม่มีวันเผยแพร่เด้งขึ้นบน
      // ต้อง NULLS LAST แล้วค่อย fallback เป็น createdAt (ล่าสุดอยู่บนเสมอ)
      // เรียงตามวันที่ล่าสุดเสมอ (ไม่ให้ pinned เก่าลอยข้ามข่าวใหม่) — publishedAt ว่างใช้ createdAt แทน
      where, orderBy: [{ publishedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }], take: Math.min(Number(q.limit ?? 50), 100),
    });
    // hide expired + audience filter — แต่ "ข่าวของตัวเอง" เห็นเสมอ (รวม draft/scheduled ที่ยังไม่ถึงคนอื่น)
    const now = Date.now();
    let visible = rows.filter((a) =>
      a.authorId === user.id
      || ((!a.expiredAt || new Date(a.expiredAt).getTime() > now) && this.matches(a, ctx)));
    // ดัน draft/scheduled ของผู้เขียนเองขึ้นบนสุด จะได้หาเจอ (sort เสถียร คงลำดับเดิมที่เหลือ)
    visible.sort((a, b) => {
      const au = a.authorId === user.id && a.status !== 'published' ? 0 : 1;
      const bu = b.authorId === user.id && b.status !== 'published' ? 0 : 1;
      return au - bu;
    });

    const ids = visible.map((a) => a.id);
    const [reads, inter, authors] = await Promise.all([
      ids.length ? this.prisma.announcementRead.findMany({ where: { announcementId: { in: ids } }, select: { announcementId: true, userId: true, acknowledgedAt: true } }) : [],
      ids.length ? this.prisma.announcementInteraction.findMany({ where: { announcementId: { in: ids } }, select: { announcementId: true, userId: true, kind: true } }) : [],
      // authors, and whoever last edited (an administrator may edit someone else's post)
      this.prisma.user.findMany({ where: { id: { in: [...new Set(visible.flatMap((a) => [a.authorId, a.editedById].filter(Boolean) as string[]))] } }, select: { id: true, name: true } }),
    ]);
    const authorName = new Map(authors.map((u) => [u.id, u.name]));

    const out = visible.map((a) => {
      const r = reads.filter((x) => x.announcementId === a.id);
      const i = inter.filter((x) => x.announcementId === a.id);
      const mine = r.find((x) => x.userId === user.id);
      return {
        ...a,
        authorName: authorName.get(a.authorId) ?? '',
        editorName: a.editedById ? authorName.get(a.editedById) ?? '' : '',
        readCount: r.length,
        likeCount: i.filter((x) => x.kind === 'like').length,
        commentCount: i.filter((x) => x.kind === 'comment').length,
        isRead: !!mine,
        isAcknowledged: !!mine?.acknowledgedAt,
        isLiked: i.some((x) => x.kind === 'like' && x.userId === user.id),
        isBookmarked: i.some((x) => x.kind === 'bookmark' && x.userId === user.id),
      };
    });
    return q.bookmarked === 'true' ? out.filter((a) => a.isBookmarked) : out;
  }

  /** เปิดอ่าน → บันทึก read tracking */
  async get(user: RequestUser, id: string) {
    const a = await this.prisma.announcement.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Announcement not found');
    const ctx = await this.userCtx(user);
    if (a.status === 'published' && !this.matches(a, ctx) && !this.canAuthor(user)) {
      throw new ForbiddenException('This announcement was not sent to you');
    }
    if (a.status === 'published') {
      await this.prisma.announcementRead.upsert({
        where: { announcementId_userId: { announcementId: id, userId: user.id } },
        create: { announcementId: id, userId: user.id },
        update: {},
      }).catch(() => {});
    }
    const comments = await this.prisma.announcementInteraction.findMany({
      where: { announcementId: id, kind: 'comment' }, orderBy: { createdAt: 'asc' }, take: 100,
    });
    const cu = comments.length ? await this.prisma.user.findMany({ where: { id: { in: [...new Set(comments.map((c) => c.userId))] } }, select: { id: true, name: true } }) : [];
    const cn = new Map(cu.map((u) => [u.id, u.name]));
    const author = await this.prisma.user.findUnique({ where: { id: a.authorId }, select: { name: true } }).catch(() => null);
    const editor = a.editedById && a.editedById !== a.authorId
      ? await this.prisma.user.findUnique({ where: { id: a.editedById }, select: { name: true } }).catch(() => null)
      : null;
    return {
      ...a,
      authorName: author?.name ?? '',
      editorName: a.editedById ? (a.editedById === a.authorId ? author?.name ?? '' : editor?.name ?? '') : '',
      comments: comments.map((c) => ({ ...c, userName: cn.get(c.userId) ?? '' })),
    };
  }

  async acknowledge(user: RequestUser, id: string) {
    await this.prisma.announcementRead.upsert({
      where: { announcementId_userId: { announcementId: id, userId: user.id } },
      create: { announcementId: id, userId: user.id, acknowledgedAt: new Date() },
      update: { acknowledgedAt: new Date() },
    });
    // Who acknowledged what is staff activity (owner, 2026-12-01) - the same as a regulation's.
    auditQuietly(() => this.audit.log(user.id, 'update', 'announcement', id, { note: 'acknowledged' }));
    this.realtime.emitChange('announcements', { id });
    return { ok: true };
  }

  /** like / bookmark = toggle; comment / download = append */
  async interact(user: RequestUser, id: string, kind: string, message?: string) {
    if (!['like', 'bookmark', 'comment', 'download'].includes(kind)) throw new BadRequestException('Invalid kind');
    if (kind === 'comment' && !message?.trim()) throw new BadRequestException('A message is required');
    if (kind === 'like' || kind === 'bookmark') {
      const existing = await this.prisma.announcementInteraction.findFirst({ where: { announcementId: id, userId: user.id, kind } });
      if (existing) {
        await this.prisma.announcementInteraction.delete({ where: { id: existing.id } });
        this.realtime.emitChange('announcements', { id });
        return { ok: true, active: false };
      }
    }
    await this.prisma.announcementInteraction.create({
      data: { announcementId: id, userId: user.id, kind, message: message?.trim() ?? null },
    });
    // A comment is recorded as having been written - never its words. Likes, bookmarks and
    // downloads are a person's own reading, not a change to the announcement.
    if (kind === 'comment') auditQuietly(() => this.audit.log(user.id, 'update', 'announcement', id, { note: 'commented' }));
    this.realtime.emitChange('announcements', { id });

    /**
     * Tell the author somebody replied (owner, 2026-11-10).
     *
     * Comments have existed here since this shipped and notified NOBODY — the row was written,
     * realtime was emitted, and the author was never told, so a comment only reached them if they
     * happened to reopen the announcement.
     *
     * `notified` comes back so the screen can say what happened: commenting on your own
     * announcement tells no one, and an administrator can have the switch off.
     */
    let notified = false;
    if (kind === 'comment') {
      const a = await this.prisma.announcement.findUnique({ where: { id }, select: { authorId: true, title: true } });
      if (a?.authorId && a.authorId !== user.id) {
        const sent = await this.notif.createInAppFor(
          'announcement_comment',
          a.authorId,
          'New comment on your announcement',
          `${user.name ?? 'Someone'} on "${a.title}": ${(message ?? '').trim().slice(0, 140)}`,
          'announcement',
          `/news?id=${id}`,
        );
        notified = !!sent;
      }
    }
    return { ok: true, active: true, notified };
  }

  /** สถิติ: read / unread / read rate + likes / comments / downloads */
  async stats(user: RequestUser, id: string) {
    this.assertAuthor(user);
    const a = await this.prisma.announcement.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Announcement not found');
    const audience = await this.audienceUserIds(a);
    const [reads, inter] = await Promise.all([
      this.prisma.announcementRead.findMany({ where: { announcementId: id } }),
      this.prisma.announcementInteraction.findMany({ where: { announcementId: id } }),
    ]);
    const readerIds = new Set(reads.map((r) => r.userId));
    const unreadIds = audience.filter((u) => !readerIds.has(u));
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set([...readerIds, ...unreadIds])] } }, select: { id: true, name: true } });
    const nm = new Map(users.map((u) => [u.id, u.name]));
    return {
      audience: audience.length,
      read: readerIds.size,
      unread: unreadIds.length,
      readRate: audience.length ? Math.round((readerIds.size / audience.length) * 100) : 0,
      acknowledged: reads.filter((r) => r.acknowledgedAt).length,
      likes: inter.filter((i) => i.kind === 'like').length,
      comments: inter.filter((i) => i.kind === 'comment').length,
      downloads: inter.filter((i) => i.kind === 'download').length,
      readers: reads.map((r) => ({ userId: r.userId, name: nm.get(r.userId) ?? '', readAt: r.readAt, acknowledgedAt: r.acknowledgedAt })),
      unreadUsers: unreadIds.map((u) => ({ userId: u, name: nm.get(u) ?? '' })),
    };
  }

  /** Admin dashboard — ภาพรวมประกาศทั้งหมด */
  async adminDashboard(user: RequestUser) {
    this.assertAuthor(user);
    const [total, published, inter, reads] = await Promise.all([
      this.prisma.announcement.count(),
      this.prisma.announcement.count({ where: { status: 'published' } }),
      this.prisma.announcementInteraction.groupBy({ by: ['kind'], _count: { _all: true } }).catch(() => [] as any[]),
      this.prisma.announcementRead.count(),
    ]);
    const byKind: Record<string, number> = {};
    for (const i of inter as any[]) byKind[i.kind] = i._count._all;
    return {
      totalAnnouncements: total, published, totalViews: reads,
      likes: byKind.like ?? 0, comments: byKind.comment ?? 0, downloads: byKind.download ?? 0,
    };
  }

  async upload(file: UploadFile) {
    const url = await this.storage.save(file);
    return { url, name: file.originalname };
  }

  // ── scheduled publish + expiry ────────────────────────────────────────────
  @Cron('*/5 * * * *')
  @CatchCron()
  async sweep() {
    const now = new Date();
    const due = await this.prisma.announcement.findMany({ where: { status: 'scheduled', publishAt: { lte: now } }, take: 20 });
    for (const a of due) {
      const p = await this.prisma.announcement.update({ where: { id: a.id }, data: { status: 'published', publishedAt: now } });
      await this.notifyAudience(p).catch(() => {});
    }
    const expired = await this.prisma.announcement.updateMany({
      where: { status: 'published', expiredAt: { lt: now } }, data: { status: 'expired' },
    });
    if (due.length || expired.count) this.realtime.emitChange('announcements');
    return { published: due.length, expired: expired.count };
  }
}
