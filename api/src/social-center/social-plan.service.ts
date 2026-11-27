import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationService } from '../notification/notification.service';
import { CatchCron } from '../common/catch-cron';
import type { RequestUser } from '../common/current-user.decorator';
import { canManageAccounts, seesAllAccounts } from './social-center.rules';
import { SocialPostsService } from './social-posts.service';
import { STATUS_LABEL, TaskStatus, tally } from './social-task.rules';
import { bangkok, cleanSchedule, isOverdue, needsReminder, occurrences, rangeOf, scheduleDue } from './social-plan.rules';

export const TASK_DUE_KEY = 'social_task_due';
export const TASK_OVERDUE_KEY = 'social_task_overdue';
export const SCHEDULE_POST_KEY = 'social_schedule_post';
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * Social Center calendar, reminders, repeating schedules, dashboard and reports (2026-11-27, phase 4).
 *
 * Nothing here publishes anything. A schedule PREPARES: on its days it starts a draft post from its
 * template and tells the person who prepares it. The post still needs both approvals, and a personal
 * account is still published by a person.
 */
@Injectable()
export class SocialPlanService {
  private readonly logger = new Logger(SocialPlanService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notif: NotificationService,
    private readonly posts: SocialPostsService,
  ) {}

  private async myAccounts(me: RequestUser): Promise<string[] | null> {
    if (seesAllAccounts(me)) return null;
    return (await this.prisma.socialAccountAssignee.findMany({ where: { userId: me.id }, select: { accountId: true } })).map((r) => r.accountId);
  }

  private async names(ids: (string | null | undefined)[]) {
    const u = [...new Set(ids.filter(Boolean) as string[])];
    return new Map((u.length ? await this.prisma.user.findMany({ where: { id: { in: u } }, select: { id: true, name: true } }) : []).map((x) => [x.id, x.name]));
  }

  // ── calendar ──
  async calendar(me: RequestUser, q: { from?: string; to?: string; assigneeId?: string; platform?: string }) {
    const r = rangeOf(q.from, q.to, 31);
    const mine = await this.myAccounts(me);
    const where: Record<string, unknown> = { intendedAt: { gte: r.start, lte: r.end }, status: { not: 'cancelled' } };
    if (mine) where.accountId = { in: mine };
    if (q.assigneeId) where.assigneeId = q.assigneeId;
    if (q.platform === 'facebook' || q.platform === 'instagram') where.platform = q.platform;
    const [tasks, campaigns, schedules] = await Promise.all([
      this.prisma.socialPublishingTask.findMany({ where, orderBy: { intendedAt: 'asc' }, take: 3000, include: { account: { select: { accountName: true } } } }),
      this.prisma.socialCampaign.findMany({ where: { archived: false, OR: [{ startsOn: { lte: r.end }, endsOn: { gte: r.start } }, { startsOn: { lte: r.end }, endsOn: null }] } }),
      this.prisma.socialSchedule.findMany({ where: { active: true } }),
    ]);
    const names = await this.names(tasks.map((t) => t.assigneeId));
    return {
      from: r.from, to: r.to,
      tasks: tasks.map((t) => ({
        id: t.id, at: t.intendedAt, platform: t.platform, status: t.status, statusLabel: STATUS_LABEL[t.status as TaskStatus] ?? t.status,
        account: t.account.accountName, assignee: t.assigneeId ? names.get(t.assigneeId) ?? 'Unknown' : null, overdue: isOverdue(t),
      })),
      campaigns: campaigns.map((c) => ({ id: c.id, name: c.name, startsOn: c.startsOn, endsOn: c.endsOn })),
      schedules: schedules.flatMap((s) => occurrences({ weekdays: s.weekdays, time: s.time, active: s.active }, r.from, r.to).map((at) => ({ id: s.id, name: s.name, at }))),
    };
  }

  // ── repeating schedules ──
  async schedules() {
    const rows = await this.prisma.socialSchedule.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }] });
    const names = await this.names(rows.map((r) => r.assigneeId));
    const tpl = await this.prisma.socialPostTemplate.findMany({ where: { id: { in: rows.map((r) => r.templateId) } }, select: { id: true, name: true } });
    return { schedules: rows.map((s) => ({ ...s, assignee: names.get(s.assigneeId) ?? 'Unknown', template: tpl.find((t) => t.id === s.templateId)?.name ?? '(template removed)' })) };
  }

  async saveSchedule(me: RequestUser, id: string | null, body: Record<string, unknown>) {
    if (!canManageAccounts(me)) throw new ForbiddenException('A manager sets up repeating schedules');
    const cur = id ? await this.prisma.socialSchedule.findUnique({ where: { id } }) : null;
    if (id && !cur) throw new NotFoundException('Schedule not found');
    const { value, problems } = cleanSchedule({ name: body.name ?? cur?.name, weekdays: body.weekdays ?? cur?.weekdays, time: body.time ?? cur?.time });
    if (!value) throw new BadRequestException(problems.join('; '));
    const templateId = str(body.templateId, 40) || cur?.templateId || '';
    if (!(await this.prisma.socialPostTemplate.findUnique({ where: { id: templateId }, select: { id: true } }))) throw new BadRequestException('Choose a template');
    const assigneeId = str(body.assigneeId, 40) || cur?.assigneeId || '';
    if (!(await this.prisma.user.findUnique({ where: { id: assigneeId }, select: { isActive: true } }))?.isActive) throw new BadRequestException('Choose an active person');
    const campaignId = body.campaignId === undefined ? cur?.campaignId ?? null : str(body.campaignId, 40) || null;
    const data = { ...value, templateId, assigneeId, campaignId, active: typeof body.active === 'boolean' ? body.active : cur?.active ?? true };
    const row = id ? await this.prisma.socialSchedule.update({ where: { id }, data }) : await this.prisma.socialSchedule.create({ data: { ...data, createdById: me.id } });
    this.audit.log(me.id, id ? 'update' : 'create', 'social_schedule', row.id, data);
    return { id: row.id };
  }

  /** Every 15 minutes: a schedule whose day and time have come starts its draft post, once a day. */
  @Cron('*/15 * * * *')
  @CatchCron()
  async runSchedules(now = Date.now()) {
    const rows = await this.prisma.socialSchedule.findMany({ where: { active: true } });
    let started = 0;
    for (const s of rows) {
      const day = scheduleDue({ weekdays: s.weekdays, time: s.time, lastRunOn: s.lastRunOn, active: s.active }, now);
      if (!day) continue;
      // claim the day first, so two instances cannot both start it
      const claimed = await this.prisma.socialSchedule.updateMany({ where: { id: s.id, OR: [{ lastRunOn: null }, { lastRunOn: { not: day } }] }, data: { lastRunOn: day } });
      if (!claimed.count) continue;
      const creator = { id: s.assigneeId, role: 'marketing', activeRole: 'marketing', name: 'Schedule' } as unknown as RequestUser;
      try {
        const { id } = await this.posts.postFromTemplate(creator, s.templateId);
        await this.prisma.socialPost.update({ where: { id }, data: { title: `${s.name} · ${day}`, campaignId: s.campaignId } });
        await this.notif.createInAppFor(SCHEDULE_POST_KEY, s.assigneeId, 'A draft post is ready to prepare', `${s.name} (${day}) — check it and send it for approval`, 'marketing', `/social-center/posts/${id}`).catch(() => undefined);
        started += 1;
      } catch (e) {
        this.logger.warn(`schedule ${s.id}: ${(e as Error).message}`);
      }
    }
    return { schedules: rows.length, started };
  }

  /** Every 15 minutes: a reminder to the person, in the hour before a task's intended time. */
  @Cron('*/15 * * * *')
  @CatchCron()
  async remind(now = Date.now()) {
    const soon = await this.prisma.socialPublishingTask.findMany({
      where: { status: { in: ['ready', 'in_progress'] }, remindedAt: null, intendedAt: { lte: new Date(now + 3_600_000), gte: new Date(now - 3_600_000) }, assigneeId: { not: null } },
      include: { account: { select: { accountName: true } } }, take: 1000,
    });
    let sent = 0;
    for (const t of soon) {
      if (!needsReminder(t, now)) continue;
      const claimed = await this.prisma.socialPublishingTask.updateMany({ where: { id: t.id, remindedAt: null }, data: { remindedAt: new Date(now) } });
      if (!claimed.count) continue;
      await this.notif.createInAppFor(TASK_DUE_KEY, t.assigneeId!, 'A post is due', `${t.account.accountName} (${t.platform === 'instagram' ? 'Instagram' : 'Facebook'}) at ${bangkok(t.intendedAt!).time}`, 'marketing', '/social-center/workspace').catch(() => undefined);
      sent += 1;
    }
    return { sent };
  }

  /** Every morning at 09:00 Bangkok: each person hears how many of their tasks are overdue. */
  @Cron('0 2 * * *')
  @CatchCron()
  async overdueDigest(now = Date.now()) {
    const rows = await this.prisma.socialPublishingTask.groupBy({
      by: ['assigneeId'], where: { status: { in: ['ready', 'in_progress'] }, intendedAt: { lt: new Date(now) }, assigneeId: { not: null } }, _count: { _all: true },
    });
    for (const r of rows) {
      await this.notif.createInAppFor(TASK_OVERDUE_KEY, r.assigneeId!, 'Posts overdue', `${r._count._all} post${r._count._all > 1 ? 's are' : ' is'} past the intended time and not confirmed`, 'marketing', '/social-center/workspace').catch(() => undefined);
    }
    return { people: rows.length };
  }

  // ── dashboard and reports ──
  async dashboard(me: RequestUser, q: { from?: string; to?: string; platform?: string; campaignId?: string; accountId?: string; staffId?: string; status?: string }) {
    const r = rangeOf(q.from, q.to, 30);
    const mine = await this.myAccounts(me);
    const today = bangkok(Date.now()).day;
    const accWhere: Record<string, unknown> = { deletedAt: null, connectionType: { in: ['manual', 'meta'] } };
    if (mine) accWhere.id = { in: mine };
    const where: Record<string, unknown> = { OR: [{ intendedAt: { gte: r.start, lte: r.end } }, { intendedAt: null, createdAt: { gte: r.start, lte: r.end } }] };
    if (q.platform === 'facebook' || q.platform === 'instagram') where.platform = q.platform;
    if (q.accountId) where.accountId = q.accountId;
    if (q.staffId) where.assigneeId = q.staffId;
    if (q.status) where.status = q.status;
    if (q.campaignId) where.post = { campaignId: q.campaignId };
    if (mine) where.accountId = q.accountId && mine.includes(q.accountId) ? q.accountId : { in: mine };
    const [accounts, pendingPosts, preparedToday, tasks] = await Promise.all([
      this.prisma.socialAccount.findMany({ where: accWhere, select: { platform: true, connectionType: true, status: true } }),
      this.prisma.socialPost.count({ where: { mode: 'guided', approvalState: 'pending' } }),
      this.prisma.socialPublishingTask.count({ where: { createdAt: { gte: new Date(`${today}T00:00:00+07:00`) }, ...(mine ? { accountId: { in: mine } } : {}) } }),
      this.prisma.socialPublishingTask.findMany({ where, select: { status: true, platform: true, assigneeId: true, intendedAt: true, confirmedAt: true, createdAt: true, post: { select: { campaignId: true } } }, take: 20000 }),
    ]);
    const active = accounts.filter((a) => a.status === 'active');
    const names = await this.names(tasks.map((t) => t.assigneeId));
    const campaigns = await this.prisma.socialCampaign.findMany({ where: { id: { in: [...new Set(tasks.map((t) => t.post.campaignId).filter(Boolean) as string[])] } }, select: { id: true, name: true } });
    const group = <K extends string>(key: (t: (typeof tasks)[number]) => K | null) => {
      const m = new Map<K, (typeof tasks)>();
      for (const t of tasks) { const k = key(t); if (k == null) continue; m.set(k, [...(m.get(k) ?? []), t]); }
      return m;
    };
    const byStaff = [...group((t) => t.assigneeId).entries()].map(([id, ts]) => ({ id, name: names.get(id) ?? 'Unknown', ...tally(ts.map((t) => t.status)), overdue: ts.filter((t) => isOverdue(t)).length }))
      .sort((a, b) => b.total - a.total);
    const byCampaign = [...group((t) => t.post.campaignId ?? 'none').entries()].map(([id, ts]) => ({ id, name: id === 'none' ? 'No campaign' : campaigns.find((c) => c.id === id)?.name ?? 'Unknown', ...tally(ts.map((t) => t.status)) }))
      .sort((a, b) => b.total - a.total);
    const completedByDay = new Map<string, number>();
    for (const t of tasks) if (t.confirmedAt && ['confirmed', 'published'].includes(t.status)) { const d = bangkok(t.confirmedAt).day; completedByDay.set(d, (completedByDay.get(d) ?? 0) + 1); }
    return {
      from: r.from, to: r.to,
      accounts: {
        total: accounts.length, active: active.length,
        facebook: active.filter((a) => a.platform === 'facebook').length, instagram: active.filter((a) => a.platform === 'instagram').length,
        guided: active.filter((a) => a.connectionType === 'manual').length, official: active.filter((a) => a.connectionType === 'meta').length,
      },
      postsAwaitingApproval: pendingPosts, preparedToday,
      tasks: { ...tally(tasks.map((t) => t.status)), overdue: tasks.filter((t) => isOverdue(t)).length },
      byPlatform: (['facebook', 'instagram'] as const).map((p) => ({ platform: p, ...tally(tasks.filter((t) => t.platform === p).map((t) => t.status)) })),
      byStaff, byCampaign,
      completedByDay: [...completedByDay.entries()].sort().map(([day, n]) => ({ day, n })),
    };
  }
}
