import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { notifEnabled } from '../notification/notif-enabled.util';
import { LineService } from '../notification/line.service';
import { PrService } from '../pr/pr.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { PushService } from '../push/push.service';
import { CatchCron } from '../common/catch-cron';
import { businessDay } from '../common/day-range';
import { describeError } from '../common/swallow';
import { AGENCY_BULK_OMIT } from '../common/agency-bulk-omit';
import {
  NUDGE_CRON, graceDays, incompleteDays, missingDealFields, nudgeBody, nudgeDue,
} from '../deals/deal-completeness';
import { openDealWhere, openStageKeys } from '../deals/incomplete-deals';
import { splitRecipients } from './live-recipients';

@Injectable()
export class ReminderService {
  private readonly logger = new Logger(ReminderService.name);

  constructor(
    private prisma: PrismaService,
    private line: LineService,
    private prService: PrService,
    private push: PushService,
    private gate: NotificationGate,
  ) {}

  /** In-app writes in this file — stopped by the In-app master switch on the Notification Center page. */
  private async inAppCreate(args: Parameters<PrismaService['inAppNotification']['create']>[0]) {
    if (!(await this.gate.channelOn('in_app'))) return null;
    return this.prisma.inAppNotification.create(args);
  }
  private async inAppCreateMany(args: Parameters<PrismaService['inAppNotification']['createMany']>[0]) {
    if (!(await this.gate.channelOn('in_app'))) return { count: 0 };
    return this.prisma.inAppNotification.createMany(args);
  }

  /**
   * Agency agreement expiry — the SELLER's reminder, at 30/15/7 days.
   *
   * The manager's side of the same event is `contractExpiryAlerts()` below, at 90/60/30/7, and it
   * does not care whether anybody is assigned. This one goes to the person who would actually
   * arrange the renewal, which is why it is scoped to the active assignees.
   *
   * An agency with nobody assigned therefore gets no seller reminder — correct, since there is no
   * seller — but it used to pass in complete silence, without even a log line. The skip is now
   * counted and reported: "no reminder was sent" and "no agency was due" are different answers,
   * and the log was the only place anybody could tell them apart.
   */
  /**
   * "Force seller to fill all information in the deals … every 1 hour a notification, vibrate and
   * reminder" (owner, 2026-10-26).
   *
   * Hourly, but during WORKING HOURS only. Every hour of the night is not a reminder, it is an
   * alarm clock, and a notification somebody silences at 03:00 is a notification they silence for
   * good — which would cost the feature the thing it was asked for. 09:00–18:00 Bangkok, the hours
   * the rest of this app schedules in.
   *
   * Phones vibrate because they do: the service worker already carries a vibrate pattern on every
   * push, so sending one is all this needs.
   *
   * One notification per SELLER, not per deal. A seller with nine incomplete deals gets one message
   * naming the first few — nine separate buzzes an hour is how a person turns notifications off.
   */
  // Once a day (owner, 2026-10-30), not every hour. `NUDGE_CRON` lives beside the reasoning in
  // deal-completeness.ts so the schedule and the explanation cannot drift apart.
  @Cron(NUDGE_CRON, { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runDealInfoNudge() {
    if (!(await notifEnabled(this.prisma, 'deal_info_incomplete'))) return;
    const hour = Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', hour12: false }));

    const stages = await this.prisma.dealStage.findMany({ select: { key: true, isWon: true, isLost: true } });
    const openKeys = openStageKeys(stages);
    if (!openKeys.length) return;

    // Only OPEN deals: chasing somebody to complete a deal that is already won or lost is asking
    // for paperwork on something finished, and it is the fastest way to make this ignorable.
    //
    // The where-clause is shared with the Incomplete Deals summary (deals/incomplete-deals.ts) so
    // the page and this job can never disagree about what "open" means. `withSeller` is this job's
    // own restriction: it has nobody to remind when a deal names no seller. The summary counts
    // those separately, because they are the deals this job can never chase.
    const deals = await this.prisma.booking.findMany({
      where: openDealWhere(openKeys, { withSeller: true }),
      take: 2000,
    });
    if (!deals.length) return;

    const leadIds = [...new Set(deals.map((d) => d.leadId).filter(Boolean))] as string[];
    const leads = leadIds.length
      ? await this.prisma.customerLead.findMany({
          where: { id: { in: leadIds } },
          select: { id: true, nationality: true, qualBudget: true },
        })
      : [];
    const leadMap = new Map(leads.map((l) => [l.id, l]));

    // ── maintain the grace clock, then chase only what is past it ────────────────────────────
    //
    // The stamp is kept here rather than on every write path that could make a deal incomplete —
    // there are a dozen of those, and one of them forgetting is a deal that is never chased. This
    // job already looks at every open deal once an hour, so it is the one place that cannot miss.
    //
    // The first run of this job writes `now` to every deal that is already incomplete, which is
    // exactly what gives the existing backlog three days instead of a buzz within the hour.
    const now = new Date();
    const toStamp: string[] = [];
    const toClear: string[] = [];
    const due: { saleId: string; dealName: string; missing: ReturnType<typeof missingDealFields>; days: number }[] = [];

    for (const d of deals) {
      const missing = missingDealFields(d as never, d.leadId ? leadMap.get(d.leadId) : null);
      if (!missing.length) {
        // complete now — the clock stops, so completing and later breaking it starts a fresh grace
        if (d.incompleteSince) toClear.push(d.id);
        continue;
      }
      if (!d.incompleteSince) {
        // first sighting: start the clock, say nothing this run
        toStamp.push(d.id);
        continue;
      }
      if (nudgeDue(d.incompleteSince, now)) {
        due.push({
          saleId: d.saleId!,
          dealName: d.dealName || d.bookingNo || 'Untitled deal',
          missing,
          days: incompleteDays(d.incompleteSince, now),
        });
      }
    }

    if (toStamp.length) {
      await this.prisma.booking.updateMany({
        where: { id: { in: toStamp } }, data: { incompleteSince: now },
      }).catch(() => undefined);
    }
    if (toClear.length) {
      await this.prisma.booking.updateMany({
        where: { id: { in: toClear } }, data: { incompleteSince: null },
      }).catch(() => undefined);
    }

    if (!due.length) {
      // Three separate reasons for silence, said apart, because "nothing sent" on its own looks
      // identical to a broken job.
      this.logger.log(
        `Deal info nudge: nothing due at ${hour}:00 — ${toStamp.length} newly incomplete (grace `
        + `${graceDays()}d), ${toClear.length} completed, ${deals.length} open deals checked`,
      );
      return;
    }

    const bySeller = new Map<string, typeof due>();
    for (const item of due) {
      const list = bySeller.get(item.saleId) ?? [];
      list.push(item);
      bySeller.set(item.saleId, list);
    }

    // Only sellers who still have an active account. A deal keeps its seller's id after the account
    // is deleted (Booking.saleId has no foreign key), and in_app_notifications.user_id does have
    // one, so writing to that id failed in the database every morning (from at least 2026-12-02).
    // A deactivated account is skipped too: nobody can sign in to read it, and deal names should
    // not reach the phone of somebody who has left. See live-recipients.ts.
    //
    // If the lookup itself fails, every seller is tried as before. Each write still has its own
    // catch, so one bad id cannot stop the others, and a skipped morning helps nobody.
    const accounts = await this.prisma.user.findMany({
      where: { id: { in: [...bySeller.keys()] } },
      select: { id: true, isActive: true },
    }).catch(() => null);
    const { live, missing, inactive } = accounts
      ? splitRecipients(bySeller.keys(), accounts)
      : { live: new Set(bySeller.keys()), missing: [] as string[], inactive: [] as string[] };
    if (missing.length || inactive.length) {
      const stranded = [...missing, ...inactive].reduce((n, id) => n + (bySeller.get(id)?.length ?? 0), 0);
      // counts only: no ids or names in the log
      this.logger.warn(
        `Deal info nudge: skipped ${missing.length} seller(s) with no account and ${inactive.length} `
        + `deactivated seller(s), ${stranded} deal(s) past ${graceDays()}d nobody was told about. `
        + 'Give those deals a current Salesperson (Reports > Incomplete Deals; a deleted account shows as "Unknown")',
      );
    }

    let reminded = 0;
    let remindedDeals = 0;
    for (const [userId, items] of bySeller) {
      if (!live.has(userId)) continue;
      reminded++;
      remindedDeals += items.length;
      const title = `📝 ${items.length} deal${items.length === 1 ? '' : 's'} incomplete for ${graceDays()}+ days`;
      const body = items.slice(0, 3).map((i) => `${nudgeBody(i.dealName, i.missing)} (${i.days}d)`).join('\n')
        + (items.length > 3 ? `\n… and ${items.length - 3} more` : '');
      await this.inAppCreate({
        data: { userId, title, body, type: 'task_due', link: '/deals?missing=any' },
      }).catch(() => {});
      this.push.sendToUser(userId, {
        title, body, link: '/deals?missing=any', tag: 'deal-info', requireInteraction: true,
      }).catch(() => {});
    }
    this.logger.log(
      `Deal info nudge: ${reminded} seller(s) reminded at ${hour}:00 about ${remindedDeals} deal(s) `
      + `past ${graceDays()}d; ${toStamp.length} newly stamped, ${toClear.length} cleared`,
    );
  }

  /**
   * Open deals with no salesperson (owner, 2026-10-29: "ปิดช่องโหว่ดีลไม่มีเซล").
   *
   * `runDealInfoNudge()` above chases incomplete deals by messaging the seller. It therefore only
   * looks at deals that HAVE one — `withSeller: true` — because there is nobody to message
   * otherwise. But "Salesperson" is itself one of the required fields, so a deal missing its seller
   * is never stamped, never chased, and was in none of the counts. It was the one group that could
   * not fix itself: the gap was found on 2026-10-29 while building the Incomplete Deals summary.
   *
   * ## Why this one goes to managers, and once a day
   *
   * A seller cannot take a deal that names nobody; assigning one is a manager's action. And a
   * manager cannot do it in the minute a notification arrives — they have to decide whose it is. So
   * this is a daily standing list at 08:25, not the hourly buzz its sibling sends. Hourly here
   * would be the alarm-clock mistake that job's own comment warns about, aimed at the people least
   * able to act on it immediately.
   *
   * ## Why there is no grace period
   *
   * The grace clock exists so a deal created two minutes ago is not chased before anybody has
   * finished typing. That reasoning does not transfer: this is not a person being chased about a
   * deadline, it is a count of work standing on the manager's desk today. One message a day cannot
   * become an alarm, so it needs no clock — and adding one would mean stamping these deals, which
   * changes the sibling job's data for no gain.
   */
  @Cron('25 8 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runNoSellerDealAlert() {
    if (!(await notifEnabled(this.prisma, 'deal_no_seller'))) return;

    const stages = await this.prisma.dealStage.findMany({ select: { key: true, isWon: true, isLost: true } });
    const openKeys = openStageKeys(stages);
    if (!openKeys.length) return;

    // The same open-deal definition as the nudge and the summary — without `withSeller`, which is
    // the whole point. Every open deal with no seller is incomplete by definition, because the
    // seller is one of the required fields; no completeness check is needed to know that.
    const deals = await this.prisma.booking.findMany({
      where: { ...openDealWhere(openKeys), saleId: null },
      select: { id: true, bookingNo: true, dealName: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
      take: 2000,
    });

    if (!deals.length) {
      // Said out loud, because "nothing sent" on its own reads the same as a broken job.
      this.logger.log('No-seller deal alert: nothing to report — every open deal has a salesperson');
      return;
    }

    const managers = await this.prisma.user.findMany({
      where: { role: { in: ['manager', 'super_admin', 'admin'] }, isActive: true },
      select: { id: true },
    });
    if (!managers.length) {
      this.logger.warn(`No-seller deal alert: ${deals.length} deal(s) with no salesperson and no manager to tell`);
      return;
    }

    const oldest = deals[0];
    const age = Math.floor((Date.now() - new Date(oldest.createdAt).getTime()) / 86_400_000);
    const title = `👤 ${deals.length} open deal${deals.length === 1 ? '' : 's'} with no salesperson`;
    const body = deals.slice(0, 3).map((d) => `• ${d.dealName || d.bookingNo || 'Untitled deal'}`).join('\n')
      + (deals.length > 3 ? `\n… and ${deals.length - 3} more` : '')
      + `\nThe oldest has been waiting ${age} day${age === 1 ? '' : 's'}. `
      + 'Nobody is reminded about these until someone is assigned.';

    await this.inAppCreateMany({
      data: managers.map((m) => ({ userId: m.id, title, body, type: 'task_due', link: '/reports?section=incomplete-deals' })),
    });
    this.logger.log(
      `No-seller deal alert: ${managers.length} manager(s) told about ${deals.length} deal(s) with no salesperson; `
      + `oldest ${age}d`,
    );
  }

  @Cron('15 8 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runAgreementReminders() {
    if (!(await notifEnabled(this.prisma, 'contract_expiry'))) return;
    const MS = 86400000;
    const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
    for (const daysBefore of [30, 15, 7]) {
      const from = new Date(startOfToday.getTime() + daysBefore * MS);
      const to = new Date(from.getTime() + MS);
      const agencies = await this.prisma.agency.findMany({
        where: { agreementActive: true, agreementExpiry: { gte: from, lt: to } },
        omit: AGENCY_BULK_OMIT,
        include: { assignments: { where: { isActive: true }, include: { employee: { select: { id: true, name: true, userId: true } } } } },
      });
      let unassigned = 0;
      for (const ag of agencies) {
        // English, like every other message this API sends. These two lines were the last Thai
        // strings left in one, and the app's own rule is that Google Translate works from English.
        // The wording matches the manager's alert below, so the same event reads the same way.
        const title = daysBefore <= 7 ? '⚠️ Agency agreement expires soon' : '📋 Agency agreement reminder';
        const on = ag.agreementExpiry ? new Date(ag.agreementExpiry).toISOString().slice(0, 10) : 'an unrecorded date';
        const body = `${ag.name} — the agreement ends in ${daysBefore} day${daysBefore === 1 ? '' : 's'}, on ${on}. Please arrange the renewal.`;
        const userIds = ag.assignments.map((a) => a.employee?.userId).filter(Boolean) as string[];
        if (!userIds.length) { unassigned += 1; continue; }
        for (const uid of userIds) {
          await this.inAppCreate({ data: { userId: uid, title, body, type: 'task_due', link: '/agencies' } }).catch(() => {});
          this.push.sendToUser(uid, { title, body, link: '/agencies', tag: 'agreement', requireInteraction: true }).catch(() => {});
        }
        this.logger.log(`Agreement reminder (${daysBefore}d): ${ag.name} → ${userIds.length} seller(s)`);
      }
      // Managers still hear about these through contractExpiryAlerts(). This line is about the
      // seller's channel staying quiet, which otherwise looks exactly like "nothing was due".
      if (unassigned) {
        this.logger.warn(`Agreement reminder (${daysBefore}d): ${unassigned} agency(ies) have no active seller — no seller reminder sent`);
      }
    }
  }

  // Run daily at 08:00 Bangkok time
  @Cron('0 8 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runDailyReminders() {
    if (!(await notifEnabled(this.prisma, 'daily_reminders'))) return;
    this.logger.log('Running daily reminders...');
    await Promise.allSettled([
      this.contractExpiryAlerts(),
      this.noVisitAlerts(),
      this.noSaleAlerts(),
      this.noFollowupAlerts(),
      this.unconfirmedVisitAlerts(),
    ]);
    this.logger.log('Daily reminders done');
  }

  // 1. Contract expiry: 90, 60, 30, 7 days before
  private async contractExpiryAlerts() {
    const today = new Date();
    const milestones = [90, 60, 30, 7];
    const adminUsers = await this.prisma.user.findMany({
      where: { role: { in: ['manager', 'super_admin', 'admin'] }, isActive: true },
      select: { id: true },
    });

    for (const days of milestones) {
      const targetDate = new Date(today);
      targetDate.setDate(today.getDate() + days);
      const next = new Date(targetDate);
      next.setDate(targetDate.getDate() + 1);

      const agencies = await this.prisma.agency.findMany({
        where: {
          agreementActive: true,
          agreementExpiry: { gte: targetDate, lt: next },
        },
        select: { id: true, name: true },
      });

      for (const ag of agencies) {
        const notifs = adminUsers.map((u) => ({
          userId: u.id,
          title: days <= 7 ? '⚠️ Contract expiring soon!' : '📋 Contract reminder',
          body: `Contract for ${ag.name} expires in ${days} day(s)`,
          type: 'contract_expiry',
          link: `/agencies`,
        }));
        if (notifs.length) {
          await this.inAppCreateMany({
            data: notifs,
            skipDuplicates: true,
          });
        }
      }
    }
  }

  // 2. No visit in 30 days
  private async noVisitAlerts() {
    const cutoff = new Date(Date.now() - 30 * 86400000);
    const agencies = await this.prisma.agency.findMany({
      where: {
        status: 'active',
        lastVisitAt: { lt: cutoff },
        assignments: { some: { isActive: true } },
      },
      omit: AGENCY_BULK_OMIT,
      include: {
        assignments: {
          where: { isActive: true },
          include: {
            employee: { include: { user: true } },
          },
        },
      },
      take: 200,
    });

    for (const ag of agencies) {
      for (const asg of ag.assignments) {
        if (!asg.employee.user?.id) continue;
        await this.inAppCreate({
          data: {
            userId: asg.employee.user.id,
            title: '📍 No visit in 30 days',
            body: `${ag.name} has not been visited in 30 days`,
            type: 'no_visit_30d',
            link: `/agencies`,
          },
        });
      }
    }
  }

  // 3. No sale in 60 days
  private async noSaleAlerts() {
    const cutoff = new Date(Date.now() - 60 * 86400000);
    const agencies = await this.prisma.agency.findMany({
      where: {
        status: 'active',
        sellsOurProjects: true,
        assignments: { some: { isActive: true } },
        visitPlans: {
          none: {
            status: 'done',
            planDate: { gte: cutoff },
            salesActivities: { some: { qtySold: { gt: 0 } } },
          },
        },
      },
      omit: AGENCY_BULK_OMIT,
      include: {
        assignments: {
          where: { isActive: true },
          include: {
            employee: { include: { user: true } },
          },
        },
      },
      take: 100,
    });

    for (const ag of agencies) {
      for (const asg of ag.assignments) {
        if (!asg.employee.user?.id) continue;
        await this.inAppCreate({
          data: {
            userId: asg.employee.user.id,
            title: '💰 No sales in 60 days',
            body: `${ag.name} has had no sales in 60 days`,
            type: 'no_sale_60d',
            link: `/agencies`,
          },
        });
      }
    }
  }

  // 4. No follow-up task in 14 days after a visit
  private async noFollowupAlerts() {
    const cutoff = new Date(Date.now() - 14 * 86400000);
    const visits = await this.prisma.visitPlan.findMany({
      where: {
        status: 'done',
        planDate: { lt: cutoff },
        tasks: { none: { createdAt: { gte: cutoff } } },
      },
      include: {
        employee: { include: { user: true } },
        agency: { select: { name: true } },
      },
      take: 100,
    });

    for (const v of visits) {
      if (!v.employee.user?.id) continue;
      await this.inAppCreate({
        data: {
          userId: v.employee.user.id,
          title: '📝 No follow-up yet',
          body: `Visited ${v.agency.name} 14 days ago with no follow-up`,
          type: 'no_followup_14d',
          link: `/visits/${v.id}`,
        },
      });
    }
  }

  // ─── PR Tracking morning alert ─────────────────────────────────
  // Run daily at 08:30 Bangkok time (after daily reminders at 08:00)
  @Cron('30 8 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async runPrMorningAlert() {
    if (!(await notifEnabled(this.prisma, 'pr_morning'))) return;
    if (!this.line.enabled) return;
    this.logger.log('Running PR morning alerts...');
    try {
      await Promise.allSettled([
        this.prAlertForAdmins(),
        this.prAlertForResponsibles(),
      ]);
    } catch (e) {
      this.logger.error(`PR morning alert error: ${String(e)}`);
    }
    this.logger.log('PR morning alerts done');
  }

  /** ส่งสรุป PR ทั้งหมดให้ manager/super_admin/admin ทุกเช้า */
  private async prAlertForAdmins() {
    const [openPrs, overduePrs, managers] = await Promise.all([
      this.prisma.purchaseRequest.count({ where: { status: { in: ['submitted', 'waiting_approval', 'approved', 'purchasing', 'ordered', 'received'] } } }),
      this.prisma.purchaseRequest.count({ where: { status: { in: ['submitted', 'waiting_approval', 'approved', 'purchasing', 'ordered', 'received'] }, dueDate: { lt: businessDay().dateKey } } }), // due before today, as on the PR page
      this.prisma.user.findMany({
        where: { role: { in: ['manager', 'super_admin', 'admin'] }, isActive: true, employee: { lineUserId: { not: null } } },
        include: { employee: { select: { lineUserId: true } } },
      }),
    ]);

    if (openPrs === 0 && overduePrs === 0) return;

    // Top 5 PRs ที่รอดำเนินการ
    const pendingPrs = await this.prisma.purchaseRequest.findMany({
      where: { status: { in: ['submitted', 'waiting_approval', 'approved'] } },
      include: {
        responsible: { select: { name: true } },
        createdBy: { select: { name: true } },
      },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
      take: 5,
    });

    const statusLabel: Record<string, string> = {
      submitted: '📥 Awaiting review', waiting_approval: '⏳ Awaiting approval', approved: '✅ Approved',
      purchasing: '🛒 Purchasing', ordered: '📦 Ordered', received: '📬 Received',
    };
    const priorityEmoji: Record<string, string> = { urgent: '🔴', high: '🟠', medium: '🟡', low: '🔵' };

    const now = new Date();
    const prList = pendingPrs.map((pr) => {
      const days = Math.floor((now.getTime() - pr.createdAt.getTime()) / 86400000);
      const overdue = pr.dueDate && pr.dueDate < now ? ' ⚠️overdue' : '';
      return `• ${pr.prNumber} ${priorityEmoji[pr.priority] ?? ''}${overdue}\n  ${pr.title.slice(0, 40)}\n  ${statusLabel[pr.status] ?? pr.status} · ${days}d · ${pr.responsible?.name ?? pr.createdBy.name}`;
    }).join('\n\n');

    const text = [
      `📋 PR Tracking summary — ${now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`,
      ``,
      `🔓 Open PRs: ${openPrs}${overduePrs > 0 ? `\n⚠️ Overdue: ${overduePrs}` : ''}`,
      ``,
      pendingPrs.length > 0 ? `📌 Pending approval/review:\n${prList}` : '✅ No PRs pending approval',
      ``,
      `🔗 View all: /pr`,
    ].join('\n');

    for (const u of managers) {
      const lineUserId = u.employee?.lineUserId;
      if (lineUserId) await this.line.pushSmart(lineUserId, text).catch(() => {});
    }
  }

  /** ส่งรายการ PR ของตัวเองให้พนักงานผู้รับผิดชอบทุกเช้า */
  private async prAlertForResponsibles() {
    const byEmployee = await this.prService.getOpenPrsByEmployee();
    const now = new Date();

    for (const emp of byEmployee) {
      if (!emp.lineUserId) continue;
      if (emp.prs.length === 0) continue;

      const overduePrs = emp.prs.filter((p) => p.dueDate && p.dueDate < now);
      const prList = emp.prs.slice(0, 5).map((p) => {
        const overdue = p.dueDate && p.dueDate < now ? ' ⚠️overdue' : '';
        return `• ${p.prNumber}${overdue} (${p.daysOpen}d)`;
      }).join('\n');

      const text = [
        `📋 PRs you are responsible for — ${now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`,
        ``,
        `🔓 Total: ${emp.prs.length}${overduePrs.length > 0 ? `\n⚠️ Overdue: ${overduePrs.length}` : ''}`,
        ``,
        prList,
        emp.prs.length > 5 ? `...and ${emp.prs.length - 5} more` : '',
        ``,
        `🔗 View all: /pr`,
      ].filter(Boolean).join('\n');

      await this.line.pushSmart(emp.lineUserId, text).catch(() => {});
    }
  }

  /**
   * One row in notification_logs, so a LINE send that failed can be READ afterwards.
   *
   * `recipientId` is an **Employee** id (the FK says so and it is required) while the appointment
   * carries Users — the same shape of trap as `Task.assignedToId`. Getting it wrong would not fail
   * loudly either: the foreign key would throw, `@CatchCron()` would swallow it, and the whole run
   * would stop without sending anything.
   *
   * `.catch` so that failing to WRITE the log can never stop the sending, which is the convention
   * the two sibling writers use (smart-notification.service `log()`, plan-escalation.service).
   */
  private async logLineSend(p: {
    notifType: string; recipientId: string; role: string; body: string;
    status: 'sent' | 'failed'; errorMsg?: string;
  }) {
    await this.prisma.notificationLog.create({
      data: {
        notifType: p.notifType, channel: 'line', recipientId: p.recipientId, role: p.role,
        messageBody: p.body, status: p.status,
        sentAt: p.status === 'sent' ? new Date() : undefined,
        errorMsg: p.errorMsg,
      },
    }).catch((e) => this.logger.warn(`notification log write failed: ${describeError(e)}`));
  }

  /**
   * 5b. Appointment reminders: 1 day / 2 hours / 30 minutes before.
   *
   * ── Two things this used to get wrong (2026-11-11) ──────────────────────
   *
   * 1. `pushSmart` returns a boolean and the result was thrown away
   *    (`.catch(() => {})` only covers a throw), then the `reminder_*_sent` flag was written
   *    UNCONDITIONALLY. So a reminder that was never delivered was recorded as sent, and because
   *    the flag is one-way it was never tried again. During the LINE quota outage (146 `monthly
   *    limit` rejections in 7 days, early Nov) every reminder in that period was marked sent and
   *    silently lost.
   *
   * 2. Nothing was written to `notification_logs`, which is the table the LINE Checker's own
   *    report reads. The page built to answer "did the LINE messages go out?" could not show
   *    these at all — not because of a bug in the page, but because no row ever existed.
   *
   * The flag is now set only when there was nobody to send to, or when at least one push actually
   * succeeded. Retrying is bounded by the window itself, not by a counter: the cron runs every 15
   * minutes and the widest window (the 1-day one) is 2 hours, so a persistently failing reminder is
   * attempted at most 8 times and then the window closes on its own. That is the intended
   * behaviour — a transient failure gets another chance, a real outage does not loop forever.
   */
  @Cron('*/15 * * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async appointmentReminders() {
    if (!(await notifEnabled(this.prisma, 'confirm_appointment'))) return;
    const now = new Date();
    const windows = [
      { field: 'reminder1dSent' as const, notifType: 'appointment_reminder_1d', minMs: 23 * 60 * 60 * 1000, maxMs: 25 * 60 * 60 * 1000, label: '1 day' },
      { field: 'reminder2hSent' as const, notifType: 'appointment_reminder_2h', minMs: 1.75 * 60 * 60 * 1000, maxMs: 2.25 * 60 * 60 * 1000, label: '2 hours' },
      { field: 'reminder30mSent' as const, notifType: 'appointment_reminder_30m', minMs: 20 * 60 * 1000, maxMs: 45 * 60 * 1000, label: '30 minutes' },
    ];

    for (const w of windows) {
      const earliest = new Date(now.getTime() + w.minMs);
      const latest = new Date(now.getTime() + w.maxMs);

      const appts = await this.prisma.appointment.findMany({
        where: {
          startTime: { gte: earliest, lte: latest },
          status: { in: ['pending', 'confirmed'] },
          deletedAt: null,   // ไม่เตือนงานที่ถูกลบไปแล้ว
          [w.field]: false,
        },
        include: {
          agency: { select: { name: true } },
          // `employee.id` is what notification_logs needs; only lineUserId was selected before,
          // which is why there was nothing to write a log row against.
          sale: { include: { employee: { select: { id: true, lineUserId: true } } } },
          closer: { include: { employee: { select: { id: true, lineUserId: true } } } },
        },
      });

      for (const a of appts) {
        const startStr = a.startTime.toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false });
        const dateStr = a.apptDate.toLocaleDateString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short' });
        const msg = `📅 Appointment reminder (in ${w.label})\n${dateStr} ${startStr}\n🏢 ${a.agency?.name ?? a.customerName ?? 'Direct customer'}\n${a.meetingRoom ? `📍 ${a.meetingRoom}\n` : ''}🔗 Details: /appointments`;

        // Deduplicated by employee id: one person can be both the sale and the closer on an
        // appointment, and sending them the same reminder twice also spends the quota twice.
        const targets = new Map<string, { lineUserId: string; role: string }>();
        for (const u of [a.sale, a.closer]) {
          if (u?.employee?.lineUserId) {
            targets.set(u.employee.id, { lineUserId: u.employee.lineUserId, role: u.role ?? '' });
          }
        }

        let delivered = 0;
        for (const [employeeId, t] of targets) {
          const ok = await this.line.pushSmart(t.lineUserId, msg).catch(() => false);
          if (ok) delivered++;
          await this.logLineSend({
            notifType: w.notifType, recipientId: employeeId, role: t.role, body: msg,
            status: ok ? 'sent' : 'failed',
            // The reason LINE gave (429 + the quota hint, the master switch being off, a network
            // error). Read once and cleared by takeLastError, so it cannot attach to a later send.
            errorMsg: ok ? undefined : (this.line.takeLastError(t.lineUserId) ?? 'LINE push failed'),
          });
        }

        // Nobody to send to is a finished reminder, not a failed one: leaving the flag false would
        // re-select the appointment every 15 minutes for the whole window and write a log row each
        // time, for a person who has no LINE account to reach.
        if (targets.size === 0 || delivered > 0) {
          await this.prisma.appointment.update({
            where: { id: a.id },
            data: { [w.field]: true },
          });
        } else {
          this.logger.warn(`appointment reminder ${w.notifType} for ${a.id}: all ${targets.size} push(es) failed — leaving it to be retried inside the window`);
        }
      }
    }
  }

  // 5. Unconfirmed visits where plan_date = tomorrow
  private async unconfirmedVisitAlerts() {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStart = new Date(tomorrow.toISOString().slice(0, 10));
    const dayAfter = new Date(tomorrowStart);
    dayAfter.setDate(tomorrowStart.getDate() + 1);

    const visits = await this.prisma.visitPlan.findMany({
      where: {
        status: 'waiting_confirmation',
        planDate: { gte: tomorrowStart, lt: dayAfter },
      },
      include: {
        employee: { include: { user: true } },
        agency: { select: { name: true, phone: true } },
      },
    });

    for (const v of visits) {
      if (!v.employee.user?.id) continue;
      await this.inAppCreate({
        data: {
          userId: v.employee.user.id,
          title: '📞 Confirmation call needed for tomorrow',
          body: `Confirm appointment ${v.agency.name}${v.agency.phone ? ' (' + v.agency.phone + ')' : ''}`,
          type: 'confirm_reminder',
          link: `/visits/${v.id}`,
        },
      });
    }
  }
}
