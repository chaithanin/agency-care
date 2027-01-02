import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import * as nodemailer from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service';
import { PushExtra, PushService } from '../push/push.service';
import { notifEnabled } from './notif-enabled.util';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { describeError } from '../common/swallow';
import { CatchCron } from '../common/catch-cron';
import { AgencyOnboardingService } from '../agency-onboarding/agency-onboarding.service';
import { reminders, remindable, unassigned } from './onboarding-reminder.rules';
import { FIELD_VISIT_POSITIONS } from '../common/positions';
import { physicalVisitWhere } from '../common/reporting-metrics';
import { bangkokToday, businessDayStart } from '../common/day-range';
import { overdueTaskWhere } from '../task/task-overdue.rules';

import { keyedAsWhere } from '../common/activity-label';
import { RingHoursService } from '../ring-hours/ring-hours.service';
/** How a notice is written: `id` makes it a notice that can only be written once (createInApp). */
export interface InAppOptions { id?: string }

/** Where an onboarding opens: the Onboarding page, on that agency. */
const onboardingLink = (agencyId: string) => `/onboarding?agency=${encodeURIComponent(agencyId)}`;

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);
  private mailer?: nodemailer.Transporter;

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private push: PushService,
    private realtime: RealtimeGateway,
    @Optional() private gate?: NotificationGate, // optional only for bare unit tests
    // The 09:00 onboarding reminder reads the Onboarding page's own list, so the figures in the
    // reminder are the figures on the screen. Optional for the same reason as the gate: a bare
    // unit test constructs this service with neither.
    @Optional() private onboarding?: AgencyOnboardingService,
    // Ringing hours (owner, 2027-01-02): whether the toast may sound and the phone may ring now.
    // Optional like the two above; without it everything rings, as before.
    @Optional() private ringHours?: RingHoursService,
  ) {
    // A seller given an onboarding's plan task is rung at once (owner, 2026-12-10: "send a push /
    // ringing notification to the seller to complete the onboarding plan"). The onboarding service
    // cannot call this one - this one depends on it - so it tells whoever registers.
    this.onboarding?.onPlanTaskOpened?.((e) => this.planTaskOpened(e));
  }

  private async planTaskOpened(e: { employeeId: string; agencyId: string; agencyName: string; taskId: string }) {
    const emp = await this.prisma.employee.findUnique({ where: { id: e.employeeId }, select: { userId: true } });
    if (!emp?.userId) return;
    await this.createInAppFor('task_assigned', emp.userId, `📋 Onboarding to complete: ${e.agencyName}`,
      'You are its seller. Open it and work through the onboarding plan; it is in your tasks until it is completed.',
      'task_assigned', onboardingLink(e.agencyId), { tag: `onboarding-${e.agencyId}`, ring: 'bell' });
  }

  private get token(): string | undefined {
    return this.config.get<string>('LINE_CHANNEL_ACCESS_TOKEN');
  }

  // ---- Email ----
  private getMailer(): nodemailer.Transporter | null {
    const host = this.config.get<string>('SMTP_HOST');
    if (!host) return null;
    if (!this.mailer) {
      this.mailer = nodemailer.createTransport({
        host,
        port: Number(this.config.get('SMTP_PORT', 587)),
        secure: this.config.get('SMTP_SECURE') === 'true',
        auth: { user: this.config.get('SMTP_USER'), pass: this.config.get('SMTP_PASS') },
      });
    }
    return this.mailer;
  }

  async sendEmail(to: string, subject: string, html: string): Promise<boolean> {
    // the Email master switch stops every email — automatic or sent by a person
    if (this.gate && !(await this.gate.channelOn('email'))) return false;
    const m = this.getMailer();
    if (!m) { this.logger.warn('SMTP not configured — skipping email'); return false; }
    await m.sendMail({ from: this.config.get('MAIL_FROM', 'Agency Care <noreply@agencycare.local>'), to, subject, html });
    return true;
  }

  // ---- LINE push ----
  async pushMessage(to: string, text: string) {
    if (!this.token) throw new Error('LINE_CHANNEL_ACCESS_TOKEN is not set');
    // the LINE master switch — skipped quietly (callers count successes; a switched-off channel is not an error)
    if (this.gate && !(await this.gate.channelOn('line'))) return;
    const res = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
      body: JSON.stringify({ to, messages: [{ type: 'text', text }] }),
    });
    if (!res.ok) throw new Error(`LINE push failed (${res.status}): ${await res.text()}`);
  }

  // ---- In-App Notification ----
  /**
   * Is this notification switched on for everyone (Notification Center)? The page switch is the one
   * control — NOTIFY_ENABLED / DAILY_SUMMARY_ENABLED are no longer required (owner, 2026-09-22).
   */
  private async switchOn(key: string): Promise<boolean> {
    return this.gate ? this.gate.isOn(key) : notifEnabled(this.prisma, key);
  }

  /**
   * An in-app notice that belongs to a notification on the Notification Center page: sent only while
   * that notification is switched on for everyone (and the In-app channel is on). Every sender that
   * is not a scheduled job or a person's own send uses this — never createInApp directly.
   */
  async createInAppFor(key: string, userId: string, title: string, body: string, type: string, link?: string, push?: PushExtra, opts?: InAppOptions) {
    if (!(await this.switchOn(key))) return null;
    if (opts) return this.createInApp(userId, title, body, type, link, push, opts);
    return push ? this.createInApp(userId, title, body, type, link, push) : this.createInApp(userId, title, body, type, link);
  }

  /** An email that belongs to a notification — sent only while it is on (and the Email channel is on). */
  async sendEmailFor(key: string, to: string, subject: string, html: string): Promise<boolean> {
    if (!(await this.switchOn(key))) return false;
    return this.sendEmail(to, subject, html);
  }

  /**
   * `push` changes only how the phone shows it: its own tag, or a long ring (see PushPayload).
   *
   * Ringing hours (owner, 2027-01-02, ring-hours.rules.ts): the bell entry is always written, at once.
   * Outside the person's ringing hours - 09:00-18:00 Bangkok on their working days - the live toast
   * carries `quiet: true`, so the open app shows it without a sound, and no phone push is sent; the
   * 09:00 ring on their next working day counts it (HeldDigestService).
   *
   * `opts.id` is the notice's own id, for a sender that must never write the same notice twice (the
   * 09:00 ring, the reminders before a task's or a plan's time): a second write of that id fails, and
   * nothing is shown or pushed for it.
   */
  async createInApp(userId: string, title: string, body: string, type: string, link?: string, push?: PushExtra, opts?: InAppOptions) {
    // the In-app master switch stops the bell entry, the live toast and the phone push together
    if (this.gate && !(await this.gate.channelOn('in_app'))) return null;
    const n = await this.prisma.inAppNotification.create({ data: { ...(opts?.id ? { id: opts.id } : {}), userId, title, body, type, link } });
    const quiet = !(await this.mayRingNow(userId));
    // live balloon toast → เฉพาะเจ้าตัว (ทุกหน้า) ผ่าน per-user socket room
    this.realtime.emitToUser(userId, 'notify:new', { id: n.id, title, body, type, link: link ?? null, ...(quiet ? { quiet: true } : {}) });
    // also deliver as a real device push (fire-and-forget) - only while the person may be rung
    if (!quiet) this.push.sendToUser(userId, { title, body, link, tag: type, requireInteraction: true, ...push }).catch(() => {});
    return n;
  }

  /** May this person be rung now? Yes when the ringing hours cannot be asked (a bare test, a failure). */
  private async mayRingNow(userId: string): Promise<boolean> {
    if (!this.ringHours) return true;
    return this.ringHours.mayRing(userId).catch(() => true);
  }

  async getMyNotifications(userId: string, limit = 50) {
    return this.prisma.inAppNotification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  async getUnreadCount(userId: string) {
    const count = await this.prisma.inAppNotification.count({ where: { userId, read: false } });
    return { count };
  }

  async markRead(userId: string, id: string) {
    return this.prisma.inAppNotification.updateMany({ where: { id, userId }, data: { read: true } });
  }

  async markAllRead(userId: string) {
    return this.prisma.inAppNotification.updateMany({ where: { userId, read: false }, data: { read: true } });
  }

  // ============================================================
  // Phase A-1: แจ้งเตือนล่วงหน้า 1 วัน (19:00)
  // ============================================================
  async notifyTomorrowSchedule(dateStr?: string) {
    const n = dateStr ? new Date(dateStr) : new Date();
    const tomorrow = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + 1));
    const dayAfter  = new Date(tomorrow.getTime() + 86400000);

    const plans = await this.prisma.visitPlan.findMany({
      where: { planDate: { gte: tomorrow, lt: dayAfter }, status: 'pending' },
      include: {
        agency: { select: { name: true, ownerName: true, managerName: true } },
        employee: { select: { id: true, name: true, lineUserId: true, userId: true } },
      },
    });

    const byEmp = new Map<string, { name: string; lineUserId: string | null; userId: string | null; agencies: { name: string; contact: string | null }[] }>();
    for (const p of plans) {
      const e = byEmp.get(p.employee.id) ?? { name: p.employee.name, lineUserId: p.employee.lineUserId, userId: p.employee.userId, agencies: [] };
      e.agencies.push({ name: p.agency.name, contact: p.agency.managerName ?? p.agency.ownerName });
      byEmp.set(p.employee.id, e);
    }

    const tomorrowLabel = tomorrow.toISOString().slice(0, 10);
    const results: { employee: string; sent: boolean; reason?: string }[] = [];

    for (const e of byEmp.values()) {
      const list = e.agencies.map((a, i) => `${i + 1}. ${a.name}${a.contact ? ` (${a.contact})` : ''}`).join('\n');
      const text =
        `🔔 Advance Reminder — Tomorrow (${tomorrowLabel})\n` +
        `${e.name}, you have ${e.agencies.length} agency visits scheduled\n${list}\n\n` +
        `What to prepare:\n✅ Sales materials\n✅ Product models\n✅ Promotions`;

      if (e.lineUserId && this.token) {
        try { await this.pushMessage(e.lineUserId, text); results.push({ employee: e.name, sent: true }); }
        catch (err) { results.push({ employee: e.name, sent: false, reason: describeError(err) }); }
      } else {
        results.push({ employee: e.name, sent: false, reason: 'LINE not linked' });
      }
      if (e.userId) {
        await this.createInApp(e.userId, `${e.agencies.length} visits scheduled tomorrow`, e.agencies.map(a => a.name).join(', '), 'visit_reminder', '/my-day').catch(() => {});
      }
    }
    return { date: tomorrowLabel, results };
  }

  // แจ้งเซล/closer ที่ "พรุ่งนี้" มีแผนน้อยกว่าเกณฑ์ (ต้องมีอย่างน้อย 3 แผน/วัน) — เตือนผ่าน LINE
  async notifyUnderplanned(dateStr?: string, minPlans = 3) {
    const n = dateStr ? new Date(dateStr) : new Date();
    const tomorrow = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + 1));
    const dayAfter = new Date(tomorrow.getTime() + 86400000);
    const label = tomorrow.toISOString().slice(0, 10);

    const sellers = await this.prisma.employee.findMany({
      where: { isActive: true, position: { in: [...FIELD_VISIT_POSITIONS] as never } },
      select: { id: true, name: true, lineUserId: true, userId: true },
    });
    const counts = await this.prisma.visitPlan.groupBy({
      by: ['employeeId'],
      where: { planDate: { gte: tomorrow, lt: dayAfter }, status: { notIn: ['cancelled'] } },
      _count: { _all: true },
    });
    const byEmp = new Map(counts.map((c) => [c.employeeId, c._count._all]));

    const results: { employee: string; count: number; sent: boolean; reason?: string }[] = [];
    for (const s of sellers) {
      const cnt = byEmp.get(s.id) ?? 0;
      if (cnt >= minPlans) continue;
      const text =
        `⚠️ Schedule reminder for tomorrow (${label})\n` +
        `${s.name} — currently has ${cnt}/${minPlans} plans\n` +
        `Please schedule at least ${minPlans} plans/day 🙏`;
      let sent = false; let reason: string | undefined;
      if (s.lineUserId && this.token) {
        try { await this.pushMessage(s.lineUserId, text); sent = true; }
        catch (err) { reason = describeError(err); }
      } else { reason = 'LINE not linked'; }
      if (s.userId) {
        await this.createInApp(s.userId, `Tomorrow's plan incomplete (${cnt}/${minPlans})`,
          `Please schedule at least ${minPlans} plans`, 'plan_reminder', '/agency-matrix').catch(() => {});
      }
      results.push({ employee: s.name, count: cnt, sent, reason });
    }
    return { date: label, minPlans, notified: results.length, results };
  }

  // ============================================================
  // Phase A-2: แจ้ง closer — ทีมใครยังไม่ Check-in (10:30)
  // ============================================================
  async notifyTeamNoCheckin(dateStr?: string) {
    const n = dateStr ? new Date(dateStr) : new Date();
    const today    = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
    const tomorrow = new Date(today.getTime() + 86400000);

    const pendingPlans = await this.prisma.visitPlan.findMany({
      where: { planDate: { gte: today, lt: tomorrow }, checkin: null, status: 'pending' },
      include: {
        employee: { select: { id: true, name: true, teamId: true } },
        agency:   { select: { name: true } },
      },
    });

    const byTeam = new Map<string, { salesName: string; agencyName: string }[]>();
    for (const p of pendingPlans) {
      const tid = p.employee.teamId ?? 'none';
      const arr = byTeam.get(tid) ?? [];
      arr.push({ salesName: p.employee.name, agencyName: p.agency.name });
      byTeam.set(tid, arr);
    }

    const closers = await this.prisma.employee.findMany({
      where: { position: 'closer', isActive: true, teamId: { in: [...byTeam.keys()].filter(k => k !== 'none') } },
      select: { id: true, name: true, teamId: true, lineUserId: true, userId: true },
    });

    const dateLabel = today.toISOString().slice(0, 10);
    const results: { closer: string; sent: boolean; reason?: string }[] = [];

    for (const closer of closers) {
      const items = byTeam.get(closer.teamId ?? '');
      if (!items?.length) continue;

      const bySales = new Map<string, string[]>();
      for (const item of items) {
        const a = bySales.get(item.salesName) ?? [];
        a.push(item.agencyName);
        bySales.set(item.salesName, a);
      }

      const lines = [...bySales.entries()]
        .map(([name, agencies]) => `• ${name}: ${agencies.slice(0, 3).join(', ')}${agencies.length > 3 ? ` +${agencies.length - 3}` : ''}`)
        .join('\n');
      const text = `🔔 Team Reminder — ${dateLabel}\n${bySales.size} people have not checked in yet\n${lines}`;

      if (closer.lineUserId && this.token) {
        try { await this.pushMessage(closer.lineUserId, text); results.push({ closer: closer.name, sent: true }); }
        catch (err) { results.push({ closer: closer.name, sent: false, reason: describeError(err) }); }
      } else {
        results.push({ closer: closer.name, sent: false, reason: 'LINE not linked' });
      }
      if (closer.userId) {
        await this.createInApp(closer.userId, `${bySales.size} people have not checked in`, [...bySales.keys()].join(', '), 'overdue_checkin', '/plans').catch(() => {});
      }
    }
    return { date: dateLabel, closersNotified: results.length, results };
  }

  // ============================================================
  // Phase A-3: แจ้ง closer — แผนงานน้อยกว่าเป้า (ต้นเดือน)
  // ============================================================
  async notifyLowPlanCount(dateStr?: string) {
    const n = dateStr ? new Date(dateStr) : new Date();
    const year = n.getUTCFullYear();
    const month = n.getUTCMonth() + 1;
    const MIN_VISITS = 12;

    const monthlyPlans = await this.prisma.monthlyPlan.findMany({ where: { year, month }, select: { employeeId: true, visitTarget: true } });
    const targetMap = new Map(monthlyPlans.map(p => [p.employeeId, p.visitTarget]));

    const mStart = new Date(Date.UTC(year, month - 1, 1));
    const mEnd   = new Date(Date.UTC(year, month, 1));
    const planCounts = await this.prisma.visitPlan.groupBy({ by: ['employeeId'], where: { planDate: { gte: mStart, lt: mEnd } }, _count: { _all: true } });
    const countMap = new Map(planCounts.map(p => [p.employeeId, p._count._all]));

    const sales = await this.prisma.employee.findMany({
      where: { position: 'sales', isActive: true },
      select: { id: true, name: true, teamId: true, userId: true },
    });

    const byTeam = new Map<string, { name: string; planned: number; target: number }[]>();
    for (const s of sales) {
      const planned = countMap.get(s.id) ?? 0;
      const target  = targetMap.get(s.id) ?? MIN_VISITS;
      if (planned >= target) continue;
      const tid = s.teamId ?? 'none';
      const arr = byTeam.get(tid) ?? [];
      arr.push({ name: s.name, planned, target });
      byTeam.set(tid, arr);
    }

    const closers = await this.prisma.employee.findMany({
      where: { position: 'closer', isActive: true, teamId: { in: [...byTeam.keys()].filter(k => k !== 'none') } },
      select: { id: true, name: true, teamId: true, lineUserId: true, userId: true },
    });

    const results: { closer: string; sent: boolean }[] = [];
    for (const closer of closers) {
      const members = byTeam.get(closer.teamId ?? '');
      if (!members?.length) continue;
      const lines = members.map(m => `• ${m.name}: ${m.planned}/${m.target} visits`).join('\n');
      const text = `📋 Plans Below Target (${year}/${String(month).padStart(2, '0')})\n${lines}`;
      if (closer.lineUserId && this.token) {
        try { await this.pushMessage(closer.lineUserId, text); results.push({ closer: closer.name, sent: true }); }
        catch { results.push({ closer: closer.name, sent: false }); }
      }
      if (closer.userId) {
        await this.createInApp(closer.userId, 'Team plans below target', lines, 'team_summary', '/kpi').catch(() => {});
      }
    }
    return { results };
  }

  // ============================================================
  // สรุปงานประจำวัน (admin + closer)
  // ============================================================
  async dailyAdminSummary(dateStr?: string) {
    const n = dateStr ? new Date(dateStr) : new Date();
    const day     = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
    const nextDay = new Date(day.getTime() + 86400000);
    const mGte    = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1));
    const mLt     = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 1));

    const [plannedToday, doneToday, activeNow, monthDone, noCheckin, items, doneByEmp, plannedByEmp, emps, admins] =
      await Promise.all([
        // "Visits today / this month" (2026-12-27): keyed as a visit, made = worked - the Seller Report's rule
        this.prisma.visitPlan.count({ where: { planDate: { gte: day, lt: nextDay }, AND: [keyedAsWhere(['visit'])] } }),
        this.prisma.visitPlan.count({ where: { planDate: { gte: day, lt: nextDay }, ...physicalVisitWhere() } }),
        // `checkinAt` is a timestamp: on site now = checked in since today began in Bangkok.
        this.prisma.visitCheckin.count({ where: { checkinAt: { gte: businessDayStart(day) }, checkOutAt: null } }),
        this.prisma.visitPlan.count({ where: { planDate: { gte: mGte, lt: mLt }, ...physicalVisitWhere() } }),
        this.prisma.visitPlan.count({ where: { planDate: { gte: day, lt: nextDay }, status: 'pending', checkin: null, AND: [keyedAsWhere(['visit'])] } }),
        this.prisma.posmItem.findMany({ where: { isActive: true } }),
        this.prisma.visitPlan.groupBy({ by: ['employeeId'], where: { planDate: { gte: day, lt: nextDay }, ...physicalVisitWhere() }, _count: { _all: true } }),
        this.prisma.visitPlan.groupBy({ by: ['employeeId'], where: { planDate: { gte: day, lt: nextDay }, AND: [keyedAsWhere(['visit'])] }, _count: { _all: true } }),
        this.prisma.employee.findMany({ where: { position: { in: [...FIELD_VISIT_POSITIONS] as never }, isActive: true }, select: { id: true, name: true } }),
        this.prisma.user.findMany({ where: { role: { in: ['admin', 'closer'] }, isActive: true }, select: { id: true, email: true, employee: { select: { lineUserId: true } } } }),
      ]);

    const lowStock = items.filter(i => i.reorderPoint > 0 && i.stockQty <= i.reorderPoint);
    const dMap = new Map(doneByEmp.map(d => [d.employeeId, d._count._all]));
    const pMap = new Map(plannedByEmp.map(d => [d.employeeId, d._count._all]));
    const lines = emps.map(e => `• ${e.name}: ${dMap.get(e.id) ?? 0}/${pMap.get(e.id) ?? 0}`).join('\n');
    const dateLabel = day.toISOString().slice(0, 10);
    let overdueTasks = 0;
    // the one definition of overdue (task-overdue.rules.ts): `status = 'overdue'` is cleared by the
    // nightly roll-over, so this read 0 every day (owner, 2026-12-01)
    try { overdueTasks = await this.prisma.task.count({ where: overdueTaskWhere(dateStr ? day : bangkokToday()) }); } catch { /* table may not exist yet */ }

    const text =
      `📊 Daily Summary ${dateLabel}\n` +
      `Visits today: ${doneToday}/${plannedToday} · On-site now ${activeNow}\n` +
      `Not checked in: ${noCheckin} · Overdue tasks: ${overdueTasks}\n` +
      `Visits this month: ${monthDone} · Low stock: ${lowStock.length}\n\nBy person:\n${lines}`;
    const html = `<h3>Daily Summary ${dateLabel}</h3><p>Visits today: <b>${doneToday}/${plannedToday}</b> · Missing Check-in: <b>${noCheckin}</b> · Overdue: <b>${overdueTasks}</b></p><pre>${lines}</pre>`;

    const res = { date: dateLabel, line: 0, email: 0, inApp: 0 };
    for (const a of admins) {
      if (a.employee?.lineUserId && this.token) {
        try { await this.pushMessage(a.employee.lineUserId, text); res.line++; } catch { /* skip */ }
      }
      await this.createInApp(a.id, `Daily Summary ${dateLabel}: Visits ${doneToday}/${plannedToday}`, `Missing Check-in ${noCheckin} · Overdue ${overdueTasks}`, 'org_summary', '/').catch(() => {});
      res.inApp++;
    }
    const adminEmail = this.config.get<string>('ADMIN_EMAIL');
    const emails = adminEmail ? adminEmail.split(',').map(e => e.trim()) : admins.map(a => a.email);
    for (const to of emails) {
      try { if (await this.sendEmail(to, `Daily Summary ${dateLabel}`, html)) res.email++; } catch (e) { this.logger.warn(`email: ${describeError(e)}`); }
    }
    return { ...res, summary: text };
  }

  async notifyPendingVisits(dateStr?: string) {
    const n = dateStr ? new Date(dateStr) : new Date();
    const today = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
    const plans = await this.prisma.visitPlan.findMany({
      where: { status: 'pending', planDate: { lte: today } },
      include: {
        agency:   { select: { name: true } },
        employee: { select: { id: true, name: true, lineUserId: true } },
      },
    });
    const byEmp = new Map<string, { name: string; lineUserId: string | null; agencies: string[] }>();
    for (const p of plans) {
      const e = byEmp.get(p.employee.id) ?? { name: p.employee.name, lineUserId: p.employee.lineUserId, agencies: [] };
      e.agencies.push(p.agency.name);
      byEmp.set(p.employee.id, e);
    }
    const results: { employee: string; count: number; sent: boolean; reason?: string }[] = [];
    for (const e of byEmp.values()) {
      if (!e.lineUserId) { results.push({ employee: e.name, count: e.agencies.length, sent: false, reason: 'LINE not linked' }); continue; }
      const list = e.agencies.slice(0, 10).map((a, i) => `${i + 1}. ${a}`).join('\n');
      const more = e.agencies.length > 10 ? `\n…and ${e.agencies.length - 10} more agencies` : '';
      const text = `🔔 Visit Task Reminder\n${e.name}, you have ${e.agencies.length} pending agencies:\n${list}${more}`;
      try { await this.pushMessage(e.lineUserId, text); results.push({ employee: e.name, count: e.agencies.length, sent: true }); }
      catch (err) { results.push({ employee: e.name, count: e.agencies.length, sent: false, reason: describeError(err) }); }
    }
    return { date: today.toISOString().slice(0, 10), totalEmployees: results.length, results };
  }

  async notifyDailySchedule(dateStr?: string) {
    const n = dateStr ? new Date(dateStr) : new Date();
    const date = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
    const plans = await this.prisma.visitPlan.findMany({
      where: { planDate: date },
      include: {
        agency:   { select: { name: true } },
        employee: { select: { id: true, name: true, lineUserId: true, userId: true } },
      },
    });
    const byEmp = new Map<string, { name: string; lineUserId: string | null; userId: string | null; agencies: string[] }>();
    for (const p of plans) {
      const e = byEmp.get(p.employee.id) ?? { name: p.employee.name, lineUserId: p.employee.lineUserId, userId: p.employee.userId, agencies: [] };
      e.agencies.push(p.agency.name);
      byEmp.set(p.employee.id, e);
    }
    const results: { employee: string; sent: boolean; reason?: string }[] = [];
    for (const e of byEmp.values()) {
      const lines = e.agencies.map((a, i) => `${i + 1}. ${a}`).join('\n');
      const text = `📅 You have ${e.agencies.length} appointments today (${date.toISOString().slice(0, 10)})\n${e.name}\n${lines}\n\nDon't forget to Check-in on-site.`;
      if (e.lineUserId && this.token) {
        try { await this.pushMessage(e.lineUserId, text); results.push({ employee: e.name, sent: true }); }
        catch (err) { results.push({ employee: e.name, sent: false, reason: describeError(err) }); }
      } else { results.push({ employee: e.name, sent: false, reason: 'LINE not linked' }); }
      if (e.userId) {
        await this.createInApp(e.userId, `${e.agencies.length} appointments today`, e.agencies.slice(0, 5).join(', '), 'visit_reminder', '/my-day').catch(() => {});
      }
    }
    return { date: date.toISOString().slice(0, 10), total: results.length, results };
  }

  // ============================================================
  // Cron jobs
  // ============================================================

  @Cron('0 8 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async dailyReminder() {
    if (!(await this.switchOn('notif_daily'))) return;
    if (!this.token) return;
    try {
      const sched = await this.notifyDailySchedule();
      const r     = await this.notifyPendingVisits();
      this.logger.log(`08:00: scheduled ${sched.results.filter(x => x.sent).length}/${sched.total} · pending ${r.results.filter(x => x.sent).length}/${r.totalEmployees}`);
    } catch (e) { this.logger.error(`08:00: ${describeError(e)}`); }
  }

  @Cron('30 10 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async teamCheckinCron() {
    if (!(await this.switchOn('team_no_checkin'))) return;
    try {
      const r = await this.notifyTeamNoCheckin();
      this.logger.log(`10:30 no-checkin: ${r.closersNotified} closers`);
    } catch (e) { this.logger.error(`10:30: ${describeError(e)}`); }
  }

  // เตือน Focus agency ที่ไม่ได้ติดต่อ >30 วัน + งาน Onboarding ที่ยังไม่ปิด (09:00 ทุกวัน)
  @Cron('0 9 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async focusAndOnboardingReminder() {
    if (!(await this.switchOn('focus_agencies'))) return;
    try {
      const focus = await this.prisma.agency.findMany({
        where: { status: 'active', OR: [{ isFocus: true }, { gradeRelationship: { in: ['A', 'A+'] } }] },
        select: {
          name: true, lastVisitAt: true,
          assignments: { where: { isActive: true }, select: { employee: { select: { userId: true } } } },
          visitPlans: { where: { status: 'done' }, orderBy: { planDate: 'desc' }, take: 1, select: { planDate: true } },
        },
      });
      const now = Date.now();
      const bySeller = new Map<string, string[]>();
      for (const a of focus) {
        const last = a.visitPlans[0]?.planDate ?? a.lastVisitAt ?? null;
        const days = last ? Math.floor((now - new Date(last).getTime()) / 86400000) : 999;
        if (days <= 30) continue;
        for (const as of a.assignments) {
          const u = as.employee.userId; if (!u) continue;
          const arr = bySeller.get(u) ?? []; arr.push(a.name); bySeller.set(u, arr);
        }
      }
      let focusSent = 0;
      for (const [userId, names] of bySeller) {
        await this.createInApp(userId, `⭐ ${names.length} focus agencies need contact`, names.slice(0, 8).join(', '), 'focus_reminder', '/agencies?section=focus').catch(() => {});
        focusSent++;
      }
      // ── the onboarding half ──────────────────────────────────────────────
      //
      // This read the OLD `agency_onboardings` table, which nothing has written to since the
      // 7-phase module took over: the reminder has been finding zero rows and sending nothing,
      // silently, for weeks. It now reads what the Onboarding page reads.
      //
      // Through the page's own `list()` rather than a second query of the same table, so the
      // progress in the reminder is the progress on the screen. A reminder that says 3/12 while
      // the page says 5/14 is worse than no reminder - the recipient has to open the page to find
      // out which is true, which is what the reminder was supposed to save them.
      //
      // To the primary responsible seller only. Participants (FR13) see the onboarding on their
      // dashboard, but one checklist nagging four people every morning is how a team learns to
      // ignore the bell.
      const board = this.onboarding
        // `system_admin` so no row is filtered out: the job then sends each one only to its own
        // seller, which is narrower than what any human with this actor could read.
        ? await this.onboarding.list({ userId: 'cron', role: 'system_admin', employeeId: null }).catch(() => null)
        : null;
      const open = remindable(board?.items ?? []);
      const empIds = [...new Set(open.map((i) => i.employeeId).filter(Boolean) as string[])];
      const users = empIds.length
        ? await this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, userId: true } }).catch(() => [])
        : [];
      const userOf = new Map(users.map((e) => [e.id, e.userId]));

      // One message per open onboarding per day, to the page of that onboarding, and it rings: the
      // seller is to finish it (owner, 2026-12-10). The job runs once a day under the cron lease, so
      // an onboarding is reminded about at most once a day; its plan task carries no due date, so the
      // overdue nags never add to it.
      let obSent = 0;
      for (const msg of reminders(open, userOf)) {
        await this.createInApp(msg.userId, msg.title, msg.body, 'onboarding_reminder', msg.agencyId ? onboardingLink(msg.agencyId) : '/onboarding',
          { tag: msg.agencyId ? `onboarding-${msg.agencyId}` : 'onboarding_reminder', ring: 'bell' }).catch(() => {});
        obSent++;
      }
      // Counted, not hidden: an onboarding with no seller has nobody to remind, and the only way
      // anyone finds out is this number.
      this.logger.log(`09:00 focus/onboarding: focus ${focusSent}, onboarding ${obSent} of ${open.length} open (${unassigned(open)} with no seller)`);
    } catch (e) { this.logger.error(`09:00 focus/onboarding: ${describeError(e)}`); }
  }

  @Cron('0 18 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async dailySummaryCron() {
    if (!(await this.switchOn('notif_summary'))) return;
    try {
      const r = await this.dailyAdminSummary();
      this.logger.log(`18:00 summary: LINE ${r.line} · email ${r.email} · in-app ${r.inApp}`);
    } catch (e) { this.logger.error(`18:00: ${describeError(e)}`); }
  }

  @Cron('0 19 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async tomorrowReminderCron() {
    if (!(await this.switchOn('notif_tomorrow'))) return;
    try {
      const r = await this.notifyTomorrowSchedule();
      this.logger.log(`19:00 tomorrow: ${r.results.filter(x => x.sent).length}/${r.results.length}`);
    } catch (e) { this.logger.error(`19:00: ${describeError(e)}`); }
  }

  // 19:30 — เตือนเซลที่พรุ่งนี้มีแผน < 3 ให้จัดตารางเพิ่ม
  @Cron('30 19 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async underplannedCron() {
    if (!(await this.switchOn('notif_underplanned'))) return;
    try {
      const r = await this.notifyUnderplanned();
      this.logger.log(`19:30 tomorrow plans <3: reminded ${r.notified}`);
    } catch (e) { this.logger.error(`19:30 underplanned: ${describeError(e)}`); }
  }

  @Cron('0 9 2 * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async lowPlanCron() {
    if (!(await this.switchOn('monthly_low_plan'))) return;
    try { await this.notifyLowPlanCount(); } catch (e) { this.logger.error(`low-plan: ${describeError(e)}`); }
  }
}
