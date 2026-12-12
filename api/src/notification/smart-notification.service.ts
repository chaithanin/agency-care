import { Injectable, Logger, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditQuietly, readBefore } from '../audit/audit-changes';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { CHANNELS, CHANNEL_SWITCH_KEY, NOTIFICATIONS, SECTIONS } from '../notification-gate/registry';
import { Cron } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { LineService } from './line.service';
import { TelegramService } from './telegram.service';
import { WhatsAppService } from './whatsapp.service';
import { WeComService } from './wecom.service';
import { NotificationService } from './notification.service';
import { randomUUID } from 'crypto';
import { notifEnabled } from './notif-enabled.util';
import { FIVE_DAY_ALERT_ROLES, SCHEDULED_JOB_KEYS, ScheduledJobKey, fiveDayDigest, groupPendingPlans } from './scheduled-jobs';
import { NOTIFICATION_EVENTS } from '../notification-outbox/events';
import { applicablePref, resolveChannels } from '../notification-outbox/channels';
import { zeroOnError , describeError } from '../common/swallow';
import { CatchCron } from '../common/catch-cron';
import { businessDay, businessInstants, dayRangeFilter } from '../common/day-range';
import { timeOfCron } from '../notification-gate/notify-time';

/** Who a scheduled message goes to. userId (the login) lets the person's own choice apply. */
interface Recipient {
  userId?: string | null;
  employeeId?: string | null; // for the send log
  lineUserId?: string | null;
  email?: string | null;
  role?: string;
}

const APP_URL = process.env.APP_URL ?? 'https://agency-care-1027220843311.asia-east2.run.app';

type NotifType = 'daily_brief' | 'midday' | 'afternoon' | 'evening';

@Injectable()
export class SmartNotificationService {
  private readonly logger = new Logger(SmartNotificationService.name);

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private line: LineService,
    private telegram: TelegramService,
    private whatsapp: WhatsAppService,
    private wecom: WeComService,
    private notif: NotificationService,
    private gate: NotificationGate,
    // Optional so the specs that build this service by hand keep working (History, 2026-12-01).
    @Optional() private audit?: AuditService,
  ) {}

  /** The switch's name as the Notification Center page shows it, for the History line. */
  static switchLabel(notifType: string): string {
    const ch = CHANNELS.find((c) => CHANNEL_SWITCH_KEY[c.key] === notifType);
    if (ch) return `${ch.label} (all messages)`;
    return NOTIFICATIONS.find((n) => n.key === notifType)?.label ?? notifType;
  }

  // ============================================================
  // Settings helpers
  // ============================================================

  async getSettings() {
    return this.prisma.notificationSetting.findMany({ orderBy: { notifType: 'asc' } });
  }

  async updateSetting(notifType: string, data: { isEnabled?: boolean; channelInApp?: boolean; channelPush?: boolean; channelLine?: boolean; channelEmail?: boolean; channelSms?: boolean; cronTime?: string }, actorId?: string) {
    const before = await readBefore(() => this.prisma.notificationSetting.findUnique({ where: { notifType } }));
    const row = await this.prisma.notificationSetting.update({ where: { notifType }, data });
    this.gate.invalidate(); // the change applies to the very next message, not in 30 seconds
    // Who switched what on or off, for everyone (owner, 2026-12-01) - before and after.
    const diff = auditChanges(before as Record<string, unknown> | null, data as Record<string, unknown>, {
      keys: ['isEnabled', 'channelInApp', 'channelPush', 'channelLine', 'channelEmail', 'channelSms', 'cronTime'],
    });
    if (diff.changes.length) {
      const turned = diff.changes.length === 1 && diff.changes[0] === 'isEnabled' ? (data.isEnabled ? 'turned on' : 'turned off') : null;
      auditQuietly(() => this.audit?.log(actorId, 'update', 'notification_setting', notifType, {
        name: SmartNotificationService.switchLabel(notifType), ...diff, ...(turned ? { note: turned } : {}),
      }));
    }
    return row;
  }

  /** The Notification Center page: channel masters + every notification, each with its current state. */
  async switches() {
    const rows = await this.prisma.notificationSetting.findMany({ select: { notifType: true, isEnabled: true, cronTime: true } });
    const on = new Map(rows.map((r) => [r.notifType, r.isEnabled]));
    const cron = new Map(rows.map((r) => [r.notifType, r.cronTime]));
    return {
      channels: CHANNELS.map((c) => ({
        ...c, switchKey: CHANNEL_SWITCH_KEY[c.key], enabled: on.get(CHANNEL_SWITCH_KEY[c.key]) ?? c.defaultOn,
      })),
      sections: SECTIONS,
      notifications: NOTIFICATIONS.map((n) => ({
        ...n,
        // a person-sent notification has no switch of its own — it follows the channel masters
        enabled: n.kind === 'manual' ? null : on.get(n.key) ?? n.defaultOn,
        // a daily notification whose time can be changed here: the time it runs at now
        ...(n.defaultTime ? { time: timeOfCron(cron.get(n.key)) ?? n.defaultTime } : {}),
      })),
    };
  }

  // ── Notification Templates (CRUD) ──
  async listTemplates() {
    return this.prisma.notificationTemplate.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async createTemplate(data: { name: string; event: string; channels?: string[]; subject?: string; body: string; isActive?: boolean }, actorId?: string) {
    const tpl = await this.prisma.notificationTemplate.create({
      data: {
        name: data.name,
        event: data.event,
        channels: data.channels ?? [],
        subject: data.subject ?? null,
        body: data.body,
        isActive: data.isActive ?? true,
      },
    });
    auditQuietly(() => this.audit?.log(actorId, 'create', 'notification_template', tpl.id, { name: tpl.name, event: tpl.event }));
    return tpl;
  }

  async updateTemplate(id: string, data: { name?: string; event?: string; channels?: string[]; subject?: string | null; body?: string; isActive?: boolean }, actorId?: string) {
    const before = await readBefore(() => this.prisma.notificationTemplate.findUnique({ where: { id } }));
    const tpl = await this.prisma.notificationTemplate.update({ where: { id }, data });
    const diff = auditChanges(before as Record<string, unknown> | null, data as Record<string, unknown>, {
      keys: ['name', 'event', 'channels', 'subject', 'body', 'isActive'], lengthOnly: ['body'],
    });
    if (diff.changes.length) {
      auditQuietly(() => this.audit?.log(actorId, 'update', 'notification_template', id, { name: tpl.name, ...diff }));
    }
    return tpl;
  }

  async deleteTemplate(id: string, actorId?: string) {
    const gone = await this.prisma.notificationTemplate.delete({ where: { id } });
    auditQuietly(() => this.audit?.log(actorId, 'delete', 'notification_template', id, { name: gone?.name ?? null, event: gone?.event ?? null }));
    return { ok: true };
  }

  private async isEnabled(notifType: NotifType): Promise<boolean> {
    const s = await this.prisma.notificationSetting.findUnique({ where: { notifType } });
    return s?.isEnabled ?? true;
  }

  /**
   * Send one scheduled message to one person, honouring — in this order —
   *   1. the company-wide switch on the Notification Center page (checked by the caller, once per run);
   *   2. the person's own choice in Notification Settings → Scheduled reminders, else their role's
   *      default, else the event's default (which reproduces what the job always did).
   * Returns whether anything was delivered. LINE sends are written to the send log.
   */
  private async deliver(eventKey: ScheduledJobKey, to: Recipient, msg: { title: string; text: string; link: string; html?: string }): Promise<boolean> {
    const def = NOTIFICATION_EVENTS.find((e) => e.key === eventKey);
    const eventDefault = { system: def?.defaultSystem !== false, line: !!def?.defaultLine, email: !!def?.defaultEmail };
    let userPref = null as { system: boolean; line: boolean; email: boolean } | null;
    let roleDefault = null as { system: boolean; line: boolean; email: boolean } | null;
    if (to.userId) {
      const [pref, user] = await Promise.all([
        this.prisma.notificationUserPref.findUnique({ where: { userId_eventKey: { userId: to.userId, eventKey } } }).catch(() => null),
        this.prisma.user.findUnique({ where: { id: to.userId }, select: { role: true } }).catch(() => null),
      ]);
      // `canManageNotifications` (admin, super_admin, manager) choose for themselves; for everyone
    // else the company switch decides
      const own = applicablePref(pref, user?.role);
      if (own) userPref = { system: own.system, line: own.line, email: own.email };
      if (user?.role) {
        const rd = await this.prisma.notificationRoleDefault.findUnique({ where: { role_eventKey: { role: user.role, eventKey } } }).catch(() => null);
        if (rd) roleDefault = { system: rd.system, line: rd.line, email: rd.email };
      }
    }
    const ch = resolveChannels({
      userPref, roleDefault, eventDefault,
      canLine: !!to.lineUserId && this.line.enabled,
      canEmail: !!to.email,
    });

    let delivered = false;
    if (ch.line && to.lineUserId) {
      const ok = await this.line.pushSmart(to.lineUserId, msg.text).catch(() => false);
      delivered = delivered || ok;
      if (to.employeeId) {
        await this.log({ notifType: eventKey, channel: 'line', recipientId: to.employeeId, role: to.role ?? '', taskCount: 0, overdueCount: 0, messageBody: msg.text, status: ok ? 'sent' : 'failed', errorMsg: ok ? undefined : this.line.takeLastError(to.lineUserId) }).catch(() => {});
      }
    }
    // in-app only for someone who has a login (and only if they — or their role — asked for it)
    if (ch.system && to.userId && (await this.gate.channelOn('in_app'))) {
      const ok = await this.prisma.inAppNotification.create({ data: { userId: to.userId, title: msg.title, body: msg.text, type: eventKey, link: msg.link } }).then(() => true).catch(() => false);
      delivered = delivered || ok;
    }
    if (ch.email && to.email) {
      const ok = await this.notif.sendEmail(to.email, msg.title, msg.html ?? `<pre style="font-family:inherit">${msg.text}</pre>`).catch(() => false);
      delivered = delivered || ok;
    }
    return delivered;
  }

  /**
   * One-shot LINE health check for the Communication → LINE Checker page.
   * Reports every condition a report/message must pass to reach LINE.
   */
  async lineHealth() {
    const [bot, quota] = await Promise.all([this.line.getBotInfo(), this.line.quota()]);

    const emps = await this.prisma.employee.findMany({
      where: { isActive: true },
      select: { id: true, name: true, position: true, lineUserId: true },
    }).catch(() => []);
    const linked = emps.filter((e) => e.lineUserId);
    const linkedList = linked.map((e) => ({ id: e.id, name: e.name, position: e.position ?? null }));
    const notLinked = emps.filter((e) => !e.lineUserId).map((e) => ({ id: e.id, name: e.name, position: e.position ?? null }));
    const byPositionLinked: Record<string, number> = {};
    for (const e of linked) { const p = e.position || 'none'; byPositionLinked[p] = (byPositionLinked[p] || 0) + 1; }

    const [agencyTotal, agencyLinked] = await Promise.all([
      this.prisma.agency.count().catch(zeroOnError(this.logger, 'LINE health: agencies')),
      this.prisma.agency.count({ where: { lineUserId: { not: null } } }).catch(zeroOnError(this.logger, 'LINE health: agencies linked')),
    ]);

    // Friend-of-OA check: getProfile succeeds only if the user has added the OA (and the id is valid).
    const friends: { checked: number; reachable: number; unreachable: { id: string; name: string }[] } = { checked: 0, reachable: 0, unreachable: [] };
    if (this.line.enabled && linked.length) {
      const results = await Promise.all(linked.map(async (e) => ({ e, prof: await this.line.getProfile(e.lineUserId!) })));
      friends.checked = results.length;
      for (const { e, prof } of results) {
        if (prof) friends.reachable++;
        else friends.unreachable.push({ id: e.id, name: e.name });
      }
    }

    return {
      token: { set: this.line.enabled, bot },
      quota,
      employees: { totalActive: emps.length, linked: linked.length, notLinkedCount: notLinked.length, linkedList, notLinked, byPositionLinked },
      agencies: { total: agencyTotal, linked: agencyLinked },
      friends,
      minInstances: process.env.K_SERVICE ? 'cloud-run' : 'local', // schedulers need min-instances=1 on Cloud Run
    };
  }

  /** LINE message-sending report — every LINE send attempt (sent / failed) with recipient + reason. */
  async lineReport(params: { from?: string; to?: string; limit?: number }) {
    const where: Record<string, unknown> = { channel: 'line' };
    const created = businessInstants(dayRangeFilter(params.from, params.to)); // createdAt is a timestamp
    if (created) where.createdAt = created;
    const rows = await this.prisma.notificationLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: Math.min(params.limit ?? 1000, 5000),
      include: { recipient: { select: { name: true, code: true } } },
    }).catch(() => [] as any[]);

    const sent = rows.filter((r) => r.status === 'sent').length;
    const failed = rows.filter((r) => r.status === 'failed').length;
    return {
      summary: { total: rows.length, sent, failed, skipped: rows.length - sent - failed },
      rows: rows.map((r) => ({
        id: r.id,
        at: (r.sentAt ?? r.createdAt),
        notifType: r.notifType,
        recipient: r.recipient?.name ?? r.recipientId,
        code: r.recipient?.code ?? '',
        role: r.role ?? '',
        status: r.status,
        message: r.messageBody ?? '',
        error: r.errorMsg ?? '',
      })),
    };
  }

  /** Send a test LINE message to a specific linked staff member (for admins with no employee record). */
  async lineTest(employeeId: string) {
    if (!this.line.enabled) return { ok: false, reason: 'no_token', message: 'LINE_CHANNEL_ACCESS_TOKEN is not set.' };
    const emp = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { lineUserId: true, name: true } }).catch(() => null);
    if (!emp) return { ok: false, reason: 'not_found', message: 'Staff not found.' };
    if (!emp.lineUserId) return { ok: false, reason: 'not_linked', message: `${emp.name} has not linked LINE.` };
    const ok = await this.line.pushTestText(emp.lineUserId, `✅ LINE test — ${emp.name}, Agency Care can reach you. If you see this, LINE delivery works.`);
    return { ok, reason: ok ? 'sent' : 'push_failed', message: ok ? `Test sent to ${emp.name} — check their LINE.` : `Push to ${emp.name} failed — they may not have added the OA as a friend, or the monthly quota is exhausted.` };
  }

  /** Send a test message to the current user's own linked LINE — end-to-end proof. */
  async lineTestSelf(employeeId?: string) {
    if (!employeeId) return { ok: false, reason: 'no_employee', message: 'Your account has no employee record.' };
    const emp = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { lineUserId: true, name: true } }).catch(() => null);
    if (!emp?.lineUserId) return { ok: false, reason: 'not_linked', message: 'You have not linked your LINE account yet.' };
    if (!this.line.enabled) return { ok: false, reason: 'no_token', message: 'LINE_CHANNEL_ACCESS_TOKEN is not set.' };
    const ok = await this.line.pushTestText(emp.lineUserId, `✅ LINE test — Agency Care can reach you, ${emp.name}. If you see this, your LINE is fully connected.`);
    return { ok, reason: ok ? 'sent' : 'push_failed', message: ok ? 'Test message sent — check your LINE.' : 'Push failed — you may not have added the OA as a friend, or the monthly quota is exhausted.' };
  }

  // ============================================================
  // Log helper
  // ============================================================

  private async log(params: {
    notifType: NotifType | ScheduledJobKey;
    channel: string;
    recipientId: string;
    role: string;
    taskCount: number;
    overdueCount: number;
    messageBody: string;
    status: 'sent' | 'failed' | 'skipped';
    errorMsg?: string;
  }) {
    await this.prisma.notificationLog.create({
      data: {
        id: randomUUID(),
        notifType: params.notifType,
        channel: params.channel,
        recipientId: params.recipientId,
        role: params.role,
        taskCount: params.taskCount,
        overdueCount: params.overdueCount,
        messageBody: params.messageBody,
        status: params.status,
        sentAt: params.status === 'sent' ? new Date() : undefined,
        errorMsg: params.errorMsg,
      },
    });
  }

  async getLogs(filters: { notifType?: string; status?: string; from?: string; to?: string; limit?: number }) {
    const where: Record<string, unknown> = {};
    if (filters.notifType) where.notifType = filters.notifType;
    if (filters.status) where.status = filters.status;
    const created = businessInstants(dayRangeFilter(filters.from, filters.to)); // createdAt is a timestamp
    if (created) where.createdAt = created;
    const logs = await this.prisma.notificationLog.findMany({
      where,
      include: { recipient: { select: { name: true, code: true } } },
      orderBy: { createdAt: 'desc' },
      take: filters.limit ?? 200,
    });
    return logs;
  }

  // ============================================================
  // 1. DAILY BRIEF — 08:00 (Sales + Team + Executive)
  // ============================================================

  @Cron('0 8 * * 1-6', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runDailyBrief() {
    if (!(await this.isEnabled('daily_brief'))) return;
    this.logger.log('Smart Notification: Daily Brief 08:00');
    await this.sendDailyBrief();
  }

  async sendDailyBrief(dateStr?: string) {
    const today = this._today(dateStr);
    const tomorrow = new Date(today.getTime() + 86400000);

    const [salesEmployees, closers, executives] = await Promise.all([
      this.prisma.employee.findMany({
        where: { position: 'sales', isActive: true },
        select: { id: true, name: true, lineUserId: true, telegramChatId: true, whatsappNumber: true, wecomUserId: true, teamId: true, userId: true },
      }),
      this.prisma.employee.findMany({
        where: { position: 'closer', isActive: true },
        select: { id: true, name: true, lineUserId: true, telegramChatId: true, whatsappNumber: true, wecomUserId: true, teamId: true },
      }),
      this.prisma.user.findMany({
        where: { role: { in: ['admin', 'super_admin'] }, isActive: true },
        select: { id: true, employee: { select: { id: true, lineUserId: true, name: true } } },
      }),
    ]);

    const results = { sales: 0, closer: 0, exec: 0 };

    // --- Level 1: Sales ---
    for (const emp of salesEmployees) {
      const [todayPlans, overduePlans, donePlans] = await Promise.all([
        this.prisma.visitPlan.count({ where: { employeeId: emp.id, planDate: { gte: today, lt: tomorrow } } }),
        this.prisma.visitPlan.count({ where: { employeeId: emp.id, status: 'pending', planDate: { lt: today } } }),
        this.prisma.visitPlan.count({ where: { employeeId: emp.id, status: 'done', planDate: { gte: today, lt: tomorrow } } }),
      ]);

      const completionPct = todayPlans > 0 ? Math.round((donePlans / todayPlans) * 100) : 0;

      // AI: top 3 tasks by priority
      const topTasks = await this.prisma.visitPlan.findMany({
        where: { employeeId: emp.id, planDate: { gte: today, lt: tomorrow }, status: { not: 'done' } },
        include: { agency: { select: { name: true, phone: true } } },
        orderBy: { createdAt: 'asc' },
        take: 3,
      });

      const topTaskMapped = topTasks.map((t) => ({
        title: `Site Visit: ${t.agency.name}`,
        time: t.agency.phone ?? undefined,
      }));

      if (emp.lineUserId && this.line.enabled) {
        const bubble = this.line.buildAIDailyBubble({
          name: emp.name,
          todayCount: todayPlans,
          overdueCount: overduePlans,
          topTasks: topTaskMapped,
          appUrl: `${APP_URL}/my-day`,
        });
        const ok = await this.line.pushFlex(emp.lineUserId, `Daily Brief — ${emp.name}`, { type: 'carousel', contents: [bubble] });
        await this.log({ notifType: 'daily_brief', channel: 'line', recipientId: emp.id, role: 'sales', taskCount: todayPlans, overdueCount: overduePlans, messageBody: `${todayPlans} tasks, ${overduePlans} overdue`, status: ok ? 'sent' : 'failed', errorMsg: ok ? undefined : this.line.takeLastError(emp.lineUserId) });
        if (ok) results.sales++;
      }
      // Telegram (text) — ส่งควบคู่ถ้าผูก Telegram ไว้
      if (emp.telegramChatId && this.telegram.enabled) {
        const lines = [
          `🌅 <b>Daily Brief — ${emp.name}</b>`,
          `📋 Today: ${todayPlans} · ✅ Done: ${donePlans} (${completionPct}%) · ⏰ Overdue: ${overduePlans}`,
          ...(topTaskMapped.length ? ['', '📌 Top tasks:', ...topTaskMapped.map((t) => `• ${t.title}`)] : []),
          '', `🔗 ${APP_URL}/my-day`,
        ];
        const ok = await this.telegram.sendText(emp.telegramChatId, lines.join('\n'));
        await this.log({ notifType: 'daily_brief', channel: 'telegram', recipientId: emp.id, role: 'sales', taskCount: todayPlans, overdueCount: overduePlans, messageBody: `${todayPlans} tasks, ${overduePlans} overdue`, status: ok ? 'sent' : 'failed' });
      }
      // WhatsApp (text) — ส่งควบคู่ถ้าผูก WhatsApp (ได้เฉพาะในช่วง 24 ชม. หรือถ้าใช้ template)
      if (emp.whatsappNumber && this.whatsapp.enabled) {
        const waText = [
          `🌅 Daily Brief — ${emp.name}`,
          `Today: ${todayPlans} · Done: ${donePlans} (${completionPct}%) · Overdue: ${overduePlans}`,
          ...(topTaskMapped.length ? topTaskMapped.map((t) => `• ${t.title}`) : []),
          `${APP_URL}/my-day`,
        ].join('\n');
        const ok = await this.whatsapp.sendText(emp.whatsappNumber, waText);
        await this.log({ notifType: 'daily_brief', channel: 'whatsapp', recipientId: emp.id, role: 'sales', taskCount: todayPlans, overdueCount: overduePlans, messageBody: `${todayPlans} tasks, ${overduePlans} overdue`, status: ok ? 'sent' : 'failed' });
      }
      // WeChat Work — ส่งควบคู่ถ้าผูก WeCom (push ได้ทันที ไม่ติดหน้าต่างเวลา)
      if (emp.wecomUserId && this.wecom.enabled) {
        const wcText = [
          `🌅 Daily Brief — ${emp.name}`,
          `Today: ${todayPlans} · Done: ${donePlans} (${completionPct}%) · Overdue: ${overduePlans}`,
          ...(topTaskMapped.length ? topTaskMapped.map((t) => `• ${t.title}`) : []),
          `${APP_URL}/my-day`,
        ].join('\n');
        const ok = await this.wecom.sendText(emp.wecomUserId, wcText);
        await this.log({ notifType: 'daily_brief', channel: 'wecom', recipientId: emp.id, role: 'sales', taskCount: todayPlans, overdueCount: overduePlans, messageBody: `${todayPlans} tasks, ${overduePlans} overdue`, status: ok ? 'sent' : 'failed' });
      }
    }

    // --- Level 2: Closer / Team ---
    for (const closer of closers) {
      if (!closer.teamId) continue;
      const teamMembers = salesEmployees.filter((e) => e.teamId === closer.teamId);
      if (!teamMembers.length) continue;

      const memberData = await Promise.all(
        teamMembers.map(async (m) => ({
          name: m.name,
          overdue: await this.prisma.visitPlan.count({ where: { employeeId: m.id, status: 'pending', planDate: { lt: today } } }),
        })),
      );
      const totalTasks = await this.prisma.visitPlan.count({ where: { employeeId: { in: teamMembers.map((m) => m.id) }, planDate: { gte: today, lt: tomorrow } } });
      const overdueTotal = memberData.reduce((s, m) => s + m.overdue, 0);
      const teams = await this.prisma.team.findMany({ where: { id: closer.teamId }, select: { name: true } });
      const teamName = teams[0]?.name ?? 'Team';

      if (closer.lineUserId && this.line.enabled) {
        const bubble = this.line.buildTeamBubble({ teamName, totalTasks, overdueTotal, members: memberData, appUrl: `${APP_URL}/team-dashboard` });
        const ok = await this.line.pushFlex(closer.lineUserId, `Team Daily Brief — ${teamName}`, { type: 'carousel', contents: [bubble] });
        await this.log({ notifType: 'daily_brief', channel: 'line', recipientId: closer.id, role: 'closer', taskCount: totalTasks, overdueCount: overdueTotal, messageBody: `Team ${teamName}: ${totalTasks} tasks, ${overdueTotal} overdue`, status: ok ? 'sent' : 'failed', errorMsg: ok ? undefined : this.line.takeLastError(closer.lineUserId) });
        if (ok) results.closer++;
      }
    }

    // --- Level 3: Executive ---
    const allTeams = await this.prisma.team.findMany({ select: { id: true, name: true } });
    const [totalTasks, completed, overduePlans] = await Promise.all([
      this.prisma.visitPlan.count({ where: { planDate: { gte: today, lt: tomorrow } } }),
      this.prisma.visitPlan.count({ where: { planDate: { gte: today, lt: tomorrow }, status: 'done' } }),
      this.prisma.visitPlan.count({ where: { status: 'pending', planDate: { lt: today } } }),
    ]);
    const overdueEmployees = await this.prisma.visitPlan.groupBy({ by: ['employeeId'], where: { status: 'pending', planDate: { lt: today } } });
    const teamStats = await Promise.all(
      allTeams.map(async (t) => {
        const members = salesEmployees.filter((e) => e.teamId === t.id);
        const overdue = await this.prisma.visitPlan.count({ where: { employeeId: { in: members.map((m) => m.id) }, status: 'pending', planDate: { lt: today } } });
        return { name: t.name, overdue };
      }),
    );

    for (const exec of executives) {
      if (!exec.employee?.lineUserId || !this.line.enabled) continue;
      const bubble = this.line.buildExecutiveBubble({ totalTasks, completed, overdue: overduePlans, overdueEmployees: overdueEmployees.length, teams: teamStats.sort((a, b) => b.overdue - a.overdue), appUrl: `${APP_URL}/` });
      const ok = await this.line.pushFlex(exec.employee.lineUserId, 'Executive Daily Brief', { type: 'carousel', contents: [bubble] });
      if (exec.employee.id) {
        await this.log({ notifType: 'daily_brief', channel: 'line', recipientId: exec.employee.id, role: 'admin', taskCount: totalTasks, overdueCount: overduePlans, messageBody: `Org: ${totalTasks} tasks, ${overduePlans} overdue`, status: ok ? 'sent' : 'failed', errorMsg: ok ? undefined : this.line.takeLastError(exec.employee.lineUserId) });
      }
      if (ok) results.exec++;
    }

    this.logger.log(`Daily Brief: sales=${results.sales}, closer=${results.closer}, exec=${results.exec}`);
    return results;
  }

  // ============================================================
  // 2. MIDDAY REMINDER — 12:00
  // ============================================================

  @Cron('0 12 * * 1-6', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runMidday() {
    if (!(await this.isEnabled('midday'))) return;
    this.logger.log('Smart Notification: Midday 12:00');
    await this.sendMidday();
  }

  async sendMidday(dateStr?: string) {
    const today = this._today(dateStr);
    const tomorrow = new Date(today.getTime() + 86400000);

    const salesEmployees = await this.prisma.employee.findMany({
      where: { position: 'sales', isActive: true },
      select: { id: true, name: true, lineUserId: true, teamId: true },
    });

    let sent = 0;
    for (const emp of salesEmployees) {
      const pending = await this.prisma.visitPlan.count({ where: { employeeId: emp.id, planDate: { gte: today, lt: tomorrow }, status: 'pending' } });
      if (pending === 0) continue; // skip those who have no pending

      if (emp.lineUserId && this.line.enabled) {
        const text = `⏰ Midday Reminder\n${emp.name}\nUnfinished tasks: ${pending}\nPlease complete before end of day\n👉 ${APP_URL}/my-day`;
        const ok = await this.line.pushSmart(emp.lineUserId, text);
        await this.log({ notifType: 'midday', channel: 'line', recipientId: emp.id, role: 'sales', taskCount: pending, overdueCount: 0, messageBody: text, status: ok ? 'sent' : 'failed', errorMsg: ok ? undefined : this.line.takeLastError(emp.lineUserId) });
        if (ok) sent++;
      }
    }

    // Closer midday team summary
    const closers = await this.prisma.employee.findMany({
      where: { position: 'closer', isActive: true, lineUserId: { not: null } },
      select: { id: true, name: true, lineUserId: true, teamId: true },
    });
    for (const closer of closers) {
      if (!closer.teamId) continue;
      const members = salesEmployees.filter((e) => e.teamId === closer.teamId);
      const memberPending = await Promise.all(
        members.map(async (m) => ({ name: m.name, pending: await this.prisma.visitPlan.count({ where: { employeeId: m.id, planDate: { gte: today, lt: tomorrow }, status: 'pending' } }) })),
      );
      const withWork = memberPending.filter((m) => m.pending > 0);
      if (!withWork.length) continue;
      const totalPending = withWork.reduce((s, m) => s + m.pending, 0);
      const lines = withWork.map((m) => `• ${m.name}: ${m.pending} tasks`).join('\n');
      const text = `📢 Team Midday Reminder\nTotal pending tasks in team: ${totalPending}\n${lines}\n👉 ${APP_URL}/team-dashboard`;
      if (closer.lineUserId && this.line.enabled) {
        const ok = await this.line.pushSmart(closer.lineUserId, text);
        await this.log({ notifType: 'midday', channel: 'line', recipientId: closer.id, role: 'closer', taskCount: totalPending, overdueCount: 0, messageBody: text, status: ok ? 'sent' : 'failed', errorMsg: ok ? undefined : this.line.takeLastError(closer.lineUserId) });
      }
    }

    // Executive midday org summary (always, so admin can verify the cron fires)
    const execsMid = await this.prisma.user.findMany({
      where: { role: { in: ['admin', 'super_admin'] }, isActive: true },
      select: { employee: { select: { id: true, lineUserId: true } } },
    });
    const orgPending = await this.prisma.visitPlan.count({
      where: { planDate: { gte: today, lt: tomorrow }, status: 'pending' },
    });
    for (const exec of execsMid) {
      if (!exec.employee?.lineUserId || !this.line.enabled) continue;
      const text = `⏰ Midday Org Summary\nOrg-wide pending tasks: ${orgPending}\n👉 ${APP_URL}/`;
      const ok = await this.line.pushSmart(exec.employee.lineUserId, text);
      if (exec.employee.id) {
        await this.log({ notifType: 'midday', channel: 'line', recipientId: exec.employee.id, role: 'admin', taskCount: orgPending, overdueCount: 0, messageBody: text, status: ok ? 'sent' : 'failed', errorMsg: ok ? undefined : this.line.takeLastError(exec.employee.lineUserId) });
      }
    }

    return { sent };
  }

  // ============================================================
  // 3. AFTERNOON ESCALATION — 16:00 (Sale + Closer)
  // ============================================================

  @Cron('0 16 * * 1-6', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runAfternoon() {
    if (!(await this.isEnabled('afternoon'))) return;
    this.logger.log('Smart Notification: Afternoon 16:00');
    await this.sendAfternoon();
  }

  async sendAfternoon(dateStr?: string) {
    const today = this._today(dateStr);
    const tomorrow = new Date(today.getTime() + 86400000);

    const salesEmployees = await this.prisma.employee.findMany({
      where: { position: 'sales', isActive: true },
      select: { id: true, name: true, lineUserId: true, teamId: true },
    });

    const escalatedSales: { id: string; name: string; teamId: string | null; pending: number }[] = [];

    for (const emp of salesEmployees) {
      const pending = await this.prisma.visitPlan.count({ where: { employeeId: emp.id, planDate: { gte: today, lt: tomorrow }, status: 'pending' } });
      if (pending === 0) continue;
      escalatedSales.push({ ...emp, pending });

      if (emp.lineUserId && this.line.enabled) {
        const text = `🔔 End-of-Day Reminder\n${emp.name}\nUnfinished tasks: ${pending}\n⚠️ Please take action or report progress\n👉 ${APP_URL}/my-day`;
        const ok = await this.line.pushSmart(emp.lineUserId, text);
        await this.log({ notifType: 'afternoon', channel: 'line', recipientId: emp.id, role: 'sales', taskCount: pending, overdueCount: 0, messageBody: text, status: ok ? 'sent' : 'failed', errorMsg: ok ? undefined : this.line.takeLastError(emp.lineUserId) });
      }
    }

    // Also notify closers about their team's pending work
    const closers = await this.prisma.employee.findMany({
      where: { position: 'closer', isActive: true, lineUserId: { not: null } },
      select: { id: true, name: true, lineUserId: true, teamId: true },
    });

    for (const closer of closers) {
      if (!closer.teamId) continue;
      const teamEscalated = escalatedSales.filter((e) => e.teamId === closer.teamId);
      if (!teamEscalated.length) continue;
      const total = teamEscalated.reduce((s, e) => s + e.pending, 0);
      const lines = teamEscalated.map((m) => `• ${m.name}: ${m.pending} tasks`).join('\n');
      const text = `⚠️ Afternoon Escalation\nTeam still has ${total} pending tasks:\n${lines}\n👉 ${APP_URL}/team-dashboard`;
      if (closer.lineUserId && this.line.enabled) {
        const ok = await this.line.pushSmart(closer.lineUserId, text);
        await this.log({ notifType: 'afternoon', channel: 'line', recipientId: closer.id, role: 'closer', taskCount: total, overdueCount: 0, messageBody: text, status: ok ? 'sent' : 'failed', errorMsg: ok ? undefined : this.line.takeLastError(closer.lineUserId) });
      }
    }

    // Executive afternoon org summary (always)
    const execsAfternoon = await this.prisma.user.findMany({
      where: { role: { in: ['admin', 'super_admin'] }, isActive: true },
      select: { employee: { select: { id: true, lineUserId: true } } },
    });
    const orgAfternoonPending = escalatedSales.reduce((s, e) => s + e.pending, 0);
    for (const exec of execsAfternoon) {
      if (!exec.employee?.lineUserId || !this.line.enabled) continue;
      const text = `🔔 Afternoon Org Summary\n${escalatedSales.length} employees have pending tasks (${orgAfternoonPending} total)\n👉 ${APP_URL}/`;
      const ok = await this.line.pushSmart(exec.employee.lineUserId, text);
      if (exec.employee.id) {
        await this.log({ notifType: 'afternoon', channel: 'line', recipientId: exec.employee.id, role: 'admin', taskCount: orgAfternoonPending, overdueCount: 0, messageBody: text, status: ok ? 'sent' : 'failed', errorMsg: ok ? undefined : this.line.takeLastError(exec.employee.lineUserId) });
      }
    }

    return { escalatedSales: escalatedSales.length };
  }

  // ============================================================
  // 4. EVENING ESCALATION — 18:00 (Sale + Closer + Executive)
  // ============================================================

  @Cron('0 18 * * 1-6', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runEvening() {
    if (!(await this.isEnabled('evening'))) return;
    this.logger.log('Smart Notification: Evening 18:00');
    await this.sendEvening();
  }

  async sendEvening(dateStr?: string) {
    const today = this._today(dateStr);
    const tomorrow = new Date(today.getTime() + 86400000);

    const salesEmployees = await this.prisma.employee.findMany({
      where: { position: 'sales', isActive: true },
      select: { id: true, name: true, lineUserId: true, teamId: true },
    });

    const overdueByMember: { id: string; name: string; teamId: string | null; count: number }[] = [];

    // Sales: notify only those with still-pending tasks today (now overdue)
    for (const emp of salesEmployees) {
      const overdue = await this.prisma.visitPlan.count({ where: { employeeId: emp.id, planDate: { gte: today, lt: tomorrow }, status: 'pending' } });
      if (overdue === 0) continue;
      overdueByMember.push({ ...emp, count: overdue });

      if (emp.lineUserId && this.line.enabled) {
        const text = `🚨 Overdue Tasks\n${emp.name}\nTasks not actioned today: ${overdue}\nPlease update the status or contact your supervisor\n👉 ${APP_URL}/my-day`;
        const ok = await this.line.pushSmart(emp.lineUserId, text);
        await this.log({ notifType: 'evening', channel: 'line', recipientId: emp.id, role: 'sales', taskCount: overdue, overdueCount: overdue, messageBody: text, status: ok ? 'sent' : 'failed', errorMsg: ok ? undefined : this.line.takeLastError(emp.lineUserId) });
      }
    }

    // Closers: team evening escalation bubble
    const closers = await this.prisma.employee.findMany({
      where: { position: 'closer', isActive: true, lineUserId: { not: null } },
      select: { id: true, name: true, lineUserId: true, teamId: true },
    });
    for (const closer of closers) {
      if (!closer.teamId) continue;
      const teamOverdue = overdueByMember.filter((e) => e.teamId === closer.teamId);
      if (!teamOverdue.length) continue;
      const total = teamOverdue.reduce((s, e) => s + e.count, 0);
      const teams = await this.prisma.team.findMany({ where: { id: closer.teamId }, select: { name: true } });
      const teamName = teams[0]?.name ?? 'Team';
      if (closer.lineUserId && this.line.enabled) {
        const bubble = this.line.buildTeamBubble({ teamName, totalTasks: total, overdueTotal: total, members: teamOverdue.map((m) => ({ name: m.name, overdue: m.count })), appUrl: `${APP_URL}/team-dashboard`, isEvening: true });
        const ok = await this.line.pushFlex(closer.lineUserId, `🚨 Evening Escalation — ${teamName}`, { type: 'carousel', contents: [bubble] });
        await this.log({ notifType: 'evening', channel: 'line', recipientId: closer.id, role: 'closer', taskCount: total, overdueCount: total, messageBody: `Team evening: ${total} overdue`, status: ok ? 'sent' : 'failed', errorMsg: ok ? undefined : this.line.takeLastError(closer.lineUserId) });
      }
    }

    // Executive: org-level evening report
    const allTeams = await this.prisma.team.findMany({ select: { id: true, name: true } });
    const teamStats = allTeams.map((t) => {
      const members = overdueByMember.filter((e) => e.teamId === t.id);
      return { name: t.name, overdue: members.reduce((s, m) => s + m.count, 0) };
    });
    const totalOverdue = overdueByMember.reduce((s, m) => s + m.count, 0);

    const executives = await this.prisma.user.findMany({
      where: { role: { in: ['admin', 'super_admin'] }, isActive: true },
      select: { employee: { select: { id: true, lineUserId: true } } },
    });
    for (const exec of executives) {
      if (!exec.employee?.lineUserId || !this.line.enabled) continue;
      const bubble = this.line.buildExecutiveBubble({ totalTasks: totalOverdue, completed: 0, overdue: totalOverdue, overdueEmployees: overdueByMember.length, teams: teamStats.sort((a, b) => b.overdue - a.overdue), appUrl: `${APP_URL}/`, isEvening: true });
      const ok = await this.line.pushFlex(exec.employee.lineUserId, '🚨 Evening Executive Escalation', { type: 'carousel', contents: [bubble] });
      if (exec.employee.id) {
        await this.log({ notifType: 'evening', channel: 'line', recipientId: exec.employee.id, role: 'admin', taskCount: totalOverdue, overdueCount: totalOverdue, messageBody: `Org evening: ${totalOverdue} overdue, ${overdueByMember.length} employees`, status: ok ? 'sent' : 'failed', errorMsg: ok ? undefined : this.line.takeLastError(exec.employee.lineUserId) });
      }
    }

    return { overdueEmployees: overdueByMember.length, totalOverdue };
  }

  // ============================================================
  // Manual test trigger
  // ============================================================

  async sendTest(notifType: NotifType, dateStr?: string) {
    switch (notifType) {
      case 'daily_brief': return this.sendDailyBrief(dateStr);
      case 'midday': return this.sendMidday(dateStr);
      case 'afternoon': return this.sendAfternoon(dateStr);
      case 'evening': return this.sendEvening(dateStr);
    }
  }

  // ============================================================
  // LINE Account Link — see AuthService.linkLine / unlinkLine
  // ============================================================
  //
  // `bindLine` / `unbindLine` lived here and were called by two routes on NotificationController
  // that no screen reached. `AuthService` does the same two writes with the checks that matter and
  // refreshes the rich menu itself, so this was the same job done twice with one copy unverified.
  // Removed 2026-11-03 — test/notification/line-bind-single-path.spec.ts holds the line.

  async markLogRead(logId: string) {
    return this.prisma.notificationLog.update({ where: { id: logId }, data: { status: 'read', readAt: new Date() } });
  }

  // ============================================================
  // PR Notifications — รวมอยู่ใน Daily Brief 08:00
  // + Escalation cron แยกต่างหาก (08:30)
  // ============================================================

  @Cron('30 8 * * 1-6', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runPrEscalation() {
    if (!(await notifEnabled(this.prisma, SCHEDULED_JOB_KEYS.prEscalation))) return;
    this.logger.log('PR Escalation: 08:30');
    await this.sendPrNotifications();
  }

  async sendPrNotifications() {
    const key = SCHEDULED_JOB_KEYS.prEscalation;
    const prs = await this.prisma.purchaseRequest.findMany({
      where: { status: { in: ['submitted', 'waiting_approval', 'approved', 'purchasing', 'ordered', 'received'] } },
      include: {
        responsible: { select: { id: true, name: true, lineUserId: true, userId: true, teamId: true } },
        createdBy: { select: { id: true, name: true } },
      },
    });

    const now = Date.now();
    const byEmployee = new Map<string, { emp: typeof prs[0]['responsible']; prs: typeof prs }>();
    for (const pr of prs) {
      if (!pr.responsible) continue;
      const key = pr.responsible.id;
      const entry = byEmployee.get(key) ?? { emp: pr.responsible, prs: [] };
      entry.prs.push(pr);
      byEmployee.set(key, entry);
    }

    let sent = 0;
    for (const { emp, prs: empPrs } of byEmployee.values()) {
      if (!emp) continue;
      const list = empPrs.slice(0, 5).map((p) => `• ${p.prNumber}`).join('\n');
      const more = empPrs.length > 5 ? `\n…and ${empPrs.length - 5} more items` : '';
      const text = `📌 PR Reminder\n${emp.name}\nYou have ${empPrs.length} open PRs\n${list}${more}\nPlease update the status\n👉 ${APP_URL}/pr`;
      const ok = await this.deliver(key, { userId: emp.userId, employeeId: emp.id, lineUserId: emp.lineUserId, role: 'sales' },
        { title: `📌 PR Reminder — ${empPrs.length} open`, text, link: '/pr' });
      if (ok) sent++;
    }

    // Escalation — 7 days: notify closer too
    const sevenDaysAgo = new Date(now - 7 * 86400000);
    const fourteenDaysAgo = new Date(now - 14 * 86400000);

    const longOverduePrs = prs.filter((p) => p.createdAt < sevenDaysAgo);
    if (!longOverduePrs.length) return { sent };

    const closers = await this.prisma.employee.findMany({
      where: { position: 'closer', isActive: true, lineUserId: { not: null } },
      select: { id: true, name: true, lineUserId: true, teamId: true, userId: true },
    });

    // Group by team for closer
    const byTeam = new Map<string, { pr: typeof prs[0]; daysOpen: number }[]>();
    for (const pr of longOverduePrs) {
      if (!pr.responsible?.teamId) continue;
      const entry = byTeam.get(pr.responsible.teamId) ?? [];
      entry.push({ pr, daysOpen: Math.floor((now - pr.createdAt.getTime()) / 86400000) });
      byTeam.set(pr.responsible.teamId, entry);
    }

    for (const closer of closers) {
      if (!closer.teamId || !byTeam.has(closer.teamId)) continue;
      const items = byTeam.get(closer.teamId)!;
      const list = items.slice(0, 5).map((i) => `• ${i.pr.prNumber} (${i.daysOpen} days)`).join('\n');
      const text = `⚠️ Team Pending PRs\nTeam — ${items.length} PRs open over 7 days\n${list}\n👉 ${APP_URL}/pr`;
      await this.deliver(key, { userId: closer.userId, employeeId: closer.id, lineUserId: closer.lineUserId, role: 'closer' },
        { title: `⚠️ Team Pending PRs — ${items.length}`, text, link: '/pr' });
    }

    // 14-day escalation — notify executives
    const veryLongOverdue = prs.filter((p) => p.createdAt < fourteenDaysAgo);
    if (!veryLongOverdue.length) return { sent };

    const executives = await this.prisma.user.findMany({
      where: { role: { in: ['admin', 'super_admin'] }, isActive: true },
      select: { id: true, employee: { select: { id: true, lineUserId: true, name: true } } },
    });
    for (const exec of executives) {
      const text = `🚨 PRs Overdue 14 Days\nOrg has ${veryLongOverdue.length} PRs open over 2 weeks\n👉 ${APP_URL}/pr`;
      await this.deliver(key, { userId: exec.id, employeeId: exec.employee?.id, lineUserId: exec.employee?.lineUserId, role: 'admin' },
        { title: `🚨 PRs Overdue 14 Days — ${veryLongOverdue.length}`, text, link: '/pr' });
    }

    return { sent };
  }

  // Due date reminder — 3 days before (run at 08:15)
  @Cron('15 8 * * 1-6', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runPrDueReminder() {
    if (!(await notifEnabled(this.prisma, SCHEDULED_JOB_KEYS.prDueSoon))) return;
    // `dueDate` is a `@db.Date`: the date three Bangkok days ahead (2026-11-28). It was `now + 3 days`,
    // an instant; at 08:15 that is 01:15Z, so the window [D+3 01:15Z, D+4 01:15Z) held only the
    // midnight of D+4 and the reminder went out four days early, never three.
    const in3days = new Date(businessDay().dateKey.getTime() + 3 * 86400000);
    const in3daysEnd = new Date(in3days.getTime() + 86400000);
    const upcoming = await this.prisma.purchaseRequest.findMany({
      where: {
        status: { in: ['submitted', 'waiting_approval', 'approved', 'purchasing', 'ordered', 'received'] },
        dueDate: { gte: in3days, lt: in3daysEnd },
      },
      include: { responsible: { select: { id: true, name: true, lineUserId: true, userId: true } } },
    });
    for (const pr of upcoming) {
      if (!pr.responsible) continue;
      const text = `⏳ PR Due Soon\n${pr.prNumber}: ${pr.title}\nDue date: ${pr.dueDate?.toISOString().slice(0, 10)}\n👉 ${APP_URL}/pr/${pr.id}`;
      await this.deliver(SCHEDULED_JOB_KEYS.prDueSoon,
        { userId: pr.responsible.userId, employeeId: pr.responsible.id, lineUserId: pr.responsible.lineUserId, role: 'sales' },
        { title: `⏳ PR Due Soon — ${pr.prNumber}`, text, link: `/pr/${pr.id}` });
    }
  }

  // ============================================================
  // Weekly Price List — ส่งทุกวันจันทร์ 09:00
  // ============================================================

  @Cron('0 9 * * 1', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runWeeklyPriceList() {
    const key = SCHEDULED_JOB_KEYS.weeklyPriceList;
    if (!(await notifEnabled(this.prisma, key))) return { sent: 0, disabled: true };
    const priceListUrl = this.config.get<string>('PRICE_LIST_URL') ?? `${APP_URL}/products`;
    const bookingUrl = this.config.get<string>('BOOKING_URL') ?? `${APP_URL}/products`;

    const salesEmployees = await this.prisma.employee.findMany({
      where: { isActive: true, position: 'sales', lineUserId: { not: null } },
      select: { id: true, name: true, lineUserId: true, userId: true },
    });

    const text = [
      `📋 Weekly Price List (${new Date().toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' })})`,
      ``,
      `🏠 Price List & Promotion: ${priceListUrl}`,
      `📅 Book / Request Quote: ${bookingUrl}`,
      ``,
      `💡 Feel free to share with customers`,
    ].join('\n');

    let sent = 0;
    for (const emp of salesEmployees) {
      if (await this.deliver(key, { userId: emp.userId, employeeId: emp.id, lineUserId: emp.lineUserId, role: 'sales' },
        { title: '📋 Weekly Price List', text, link: '/products' })) sent++;
    }

    // แจ้ง admin ด้วย
    const admins = await this.prisma.user.findMany({
      where: { role: { in: ['admin', 'super_admin'] }, isActive: true },
      select: { id: true, employee: { select: { id: true, lineUserId: true } } },
    });
    const adminText = `📋 Price List sent to Sales (${sent} people)`;
    for (const a of admins) {
      await this.deliver(key, { userId: a.id, employeeId: a.employee?.id, lineUserId: a.employee?.lineUserId, role: 'admin' },
        { title: adminText, text: adminText, link: '/products' });
    }

    return { sent };
  }

  // ============================================================
  // 5-Day Plan Alert — แจ้ง Manager เมื่อ Sales มีงานค้างนาน 5 วัน
  // ============================================================

  @Cron('35 8 * * 1-6', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runFiveDayAlert() {
    const key = SCHEDULED_JOB_KEYS.fiveDayAlert;
    if (!(await notifEnabled(this.prisma, key))) return { alerted: 0, disabled: true };
    const fiveDaysAgo = new Date(Date.now() - 5 * 86400000);
    // Only genuinely UN-executed plans: no site check-in, no report, still open, older than 5 days.
    // (A check-in/report already flips the plan to 'done' — this also guards partially-updated rows.)
    const overduePlansRaw = await this.prisma.visitPlan.findMany({
      where: {
        status: { in: ['pending', 'waiting_confirmation', 'confirmed'] },
        planDate: { lte: fiveDaysAgo },
        checkin: { is: null },
        report: { is: null },
      },
      include: {
        employee: { select: { id: true, name: true, lineUserId: true } },
        agency: { select: { name: true, code: true } },
      },
    });

    // Drop plans that were actually handled another way after the plan date — a completed Office Visit
    // for that agency, or a logged Agency-Matrix activity (Call/LINE/Visit…) by that sales for that agency.
    // Prevents false "pending over 5 days" alerts once a report has been submitted (the Lennie case).
    let overduePlans = overduePlansRaw;
    const agencyIds = [...new Set(overduePlansRaw.map((p) => p.agencyId))];
    if (agencyIds.length) {
      const [ovs, marks] = await Promise.all([
        this.prisma.officeVisit.findMany({ where: { deletedAt: null, agencyId: { in: agencyIds }, status: 'completed' }, select: { agencyId: true, visitAt: true } }).catch(() => [] as { agencyId: string | null; visitAt: Date }[]),
        this.prisma.agencyActivityMark.findMany({ where: { agencyId: { in: agencyIds }, status: 'done', activityType: { not: 'plan' } }, select: { agencyId: true, employeeId: true, date: true } }).catch(() => [] as { agencyId: string; employeeId: string; date: Date }[]),
      ]);
      const ovByAgency = new Map<string, Date>();
      for (const o of ovs) { if (!o.agencyId) continue; const c = ovByAgency.get(o.agencyId); if (!c || o.visitAt > c) ovByAgency.set(o.agencyId, o.visitAt); }
      const key = (a: string, e: string) => `${a}|${e}`;
      const markByAgencyEmp = new Map<string, Date>();
      for (const m of marks) { const k = key(m.agencyId, m.employeeId); const c = markByAgencyEmp.get(k); if (!c || m.date > c) markByAgencyEmp.set(k, m.date); }
      overduePlans = overduePlansRaw.filter((p) => {
        const ov = ovByAgency.get(p.agencyId);
        if (ov && ov >= p.planDate) return false;
        const mk = markByAgencyEmp.get(key(p.agencyId, p.employeeId));
        if (mk && mk >= p.planDate) return false;
        return true;
      });
    }

    if (overduePlans.length === 0) return { alerted: 0 };

    // ONE message per manager for the whole team — it used to be one per salesperson, which is how a
    // manager got several near-identical LINE messages every morning.
    const groups = groupPendingPlans(overduePlans.map((p) => ({ employeeId: p.employeeId, employeeName: p.employee.name, planDate: p.planDate })));
    const digest = fiveDayDigest(groups, APP_URL);

    // แจ้ง manager/admin — managers added 2026-09-22 (the role was missing, though the alert is for them)
    const managers = await this.prisma.user.findMany({
      where: { role: { in: FIVE_DAY_ALERT_ROLES }, isActive: true },
      select: { id: true, role: true, employee: { select: { id: true, lineUserId: true } } },
    });

    let delivered = 0;
    for (const mgr of managers) {
      if (await this.deliver(key, { userId: mgr.id, employeeId: mgr.employee?.id, lineUserId: mgr.employee?.lineUserId, role: mgr.role },
        { title: digest.title, text: digest.text, link: '/plans' })) delivered++;
    }

    return { alerted: groups.length, delivered };
  }

  // ============================================================
  // 7-Day Email Alert — แจ้ง manager ทาง Email รายสัปดาห์ (ทุกวันจันทร์ 09:05)
  // ============================================================

  @Cron('5 9 * * 1', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runWeeklyEmailAlert() {
    const key = SCHEDULED_JOB_KEYS.weeklyEmailAlert;
    if (!(await notifEnabled(this.prisma, key))) return { emailSent: 0, disabled: true };
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400000);
    const overduePlans = await this.prisma.visitPlan.findMany({
      where: {
        status: { in: ['pending', 'waiting_confirmation', 'confirmed'] },
        planDate: { lte: sevenDaysAgo },
      },
      include: {
        employee: { select: { id: true, name: true, code: true } },
        agency: { select: { name: true, code: true, zone: true } },
      },
    });

    if (overduePlans.length === 0) return { emailSent: 0 };

    const byEmp = new Map<string, { name: string; code: string; plans: typeof overduePlans }>();
    for (const plan of overduePlans) {
      const key = plan.employeeId;
      if (!byEmp.has(key)) byEmp.set(key, { name: plan.employee.name, code: plan.employee.code, plans: [] });
      byEmp.get(key)!.plans.push(plan);
    }

    const dateLabel = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    const rows = [...byEmp.values()].map(({ name, code, plans }) =>
      `<tr><td>${code} ${name}</td><td align="center">${plans.length}</td><td>${plans.slice(0, 3).map((p) => `${p.agency.code} ${p.agency.name}`).join(', ')}${plans.length > 3 ? ` +${plans.length - 3}` : ''}</td></tr>`
    ).join('');

    const html = `<h2>Plans Pending Over 7 Days — ${dateLabel}</h2>
<p>Found <b>${overduePlans.length}</b> unactioned plans across <b>${byEmp.size}</b> sales reps</p>
<table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;width:100%">
<tr style="background:#f5f5f5"><th>Sales Rep</th><th>Pending Count</th><th>Sample Agencies</th></tr>
${rows}
</table>
<p><a href="${APP_URL}/plans">View more details</a></p>`;

    const subject = `⚠️ Pending Plans Report — ${overduePlans.length} items — ${dateLabel}`;
    const adminEmail = this.config.get<string>('ADMIN_EMAIL');
    let sent = 0;
    if (adminEmail) {
      // a fixed address list set by the ADMIN_EMAIL setting — not a person's account, so no personal choice applies
      for (const to of adminEmail.split(',').map((e) => e.trim()).filter(Boolean)) {
        try {
          if (await this.notif.sendEmail(to, subject, html)) sent++;
        } catch (e) { this.logger.warn(`7-day email: ${describeError(e)}`); }
      }
    } else {
      const adminUsers = await this.prisma.user.findMany({
        where: { role: { in: ['admin', 'super_admin', 'closer'] }, isActive: true },
        select: { id: true, email: true, role: true, employee: { select: { id: true, lineUserId: true } } },
      });
      for (const u of adminUsers) {
        if (await this.deliver(key, { userId: u.id, employeeId: u.employee?.id, lineUserId: u.employee?.lineUserId, email: u.email, role: u.role },
          { title: subject, text: `${subject}\nFound ${overduePlans.length} unactioned plans across ${byEmp.size} sales reps\n👉 ${APP_URL}/plans`, link: '/plans', html })) sent++;
      }
    }
    return { emailSent: sent, plans: overduePlans.length };
  }

  // ============================================================
  // Monthly 4x LINE Reminder — 1, 8, 15, 22 ของเดือน เวลา 08:45
  // ส่งสรุปแผนงานสัปดาห์นี้ให้ Sales ทุกคน
  // ============================================================

  @Cron('45 8 1,8,15,22 * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runMonthlyLineReminder() {
    const key = SCHEDULED_JOB_KEYS.monthlyLineReminder;
    if (!(await notifEnabled(this.prisma, key))) return { sent: 0, disabled: true };
    this.logger.log('Monthly LINE Reminder: 4x/month');
    const today = new Date();
    const in7 = new Date(today.getTime() + 7 * 86400000);

    const salesEmployees = await this.prisma.employee.findMany({
      where: { position: 'sales', isActive: true, lineUserId: { not: null } },
      select: { id: true, name: true, lineUserId: true, userId: true },
    });

    let sent = 0;
    for (const emp of salesEmployees) {

      const plans = await this.prisma.visitPlan.findMany({
        where: {
          employeeId: emp.id,
          planDate: {
            gte: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())),
            lt: new Date(Date.UTC(in7.getUTCFullYear(), in7.getUTCMonth(), in7.getUTCDate())),
          },
          status: { in: ['pending', 'waiting_confirmation', 'confirmed'] },
        },
        include: { agency: { select: { name: true, zone: true } } },
        orderBy: { planDate: 'asc' },
      });

      const overduePlans = await this.prisma.visitPlan.count({
        where: {
          employeeId: emp.id,
          planDate: { lt: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) },
          status: { in: ['pending', 'waiting_confirmation', 'confirmed'] },
        },
      });

      const dateRange = `${today.toLocaleDateString('en-US', { day: 'numeric', month: 'short' })} – ${in7.toLocaleDateString('en-US', { day: 'numeric', month: 'short' })}`;
      const lines = plans.slice(0, 7).map((p) => `• ${p.planDate.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' })} — ${p.agency.name}`);
      const moreText = plans.length > 7 ? `\n…and ${plans.length - 7} more appointments` : '';
      const overdueText = overduePlans > 0 ? `\n⚠️ ${overduePlans} pending tasks` : '';

      const text = [
        `📅 This Week's Plan (${dateRange})`,
        `${emp.name}: ${plans.length} appointments`,
        ...lines,
        moreText,
        overdueText,
        ``,
        `👉 ${APP_URL}/plans`,
      ].filter((s) => s !== null && s !== undefined).join('\n');

      const ok = await this.deliver(key, { userId: emp.userId, employeeId: emp.id, lineUserId: emp.lineUserId, role: 'sales' },
        { title: `📅 This Week's Plan (${dateRange})`, text, link: '/plans' });
      if (ok) sent++;
    }

    const admins = await this.prisma.user.findMany({
      where: { role: { in: ['admin', 'super_admin'] }, isActive: true },
      select: { id: true, employee: { select: { id: true, lineUserId: true } } },
    });
    const adminText = `📊 Monthly Reminder (4x/month) sent to Sales (${sent}/${salesEmployees.length} people)`;
    for (const a of admins) {
      await this.deliver(key, { userId: a.id, employeeId: a.employee?.id, lineUserId: a.employee?.lineUserId, role: 'admin' },
        { title: adminText, text: adminText, link: '/plans' });
    }

    return { sent, total: salesEmployees.length };
  }

  // ============================================================
  // Utils
  // ============================================================

  private _today(dateStr?: string): Date {
    const n = dateStr ? new Date(dateStr) : new Date();
    return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
  }
}
