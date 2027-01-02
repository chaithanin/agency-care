import { ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, type TaskStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { OutboxService } from '../notification-outbox/outbox.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { TaskService } from '../task/task.service';
import { RingHoursService } from '../ring-hours/ring-hours.service';
import type { RequestUser } from '../common/current-user.decorator';
import { CatchCron } from '../common/catch-cron';
import { bangkokToday } from '../common/day-range';
import { departmentForNewTask } from '../task/task-department.rules';
import { teamRequestSource } from '../task/agency-team-request.rules';
import { taskLink } from '../notification/notify-templates';
import { orderSellers } from '../assignment/agency-sellers.rules';
import {
  FIRST_STATUSES, REMINDER_EVENT, REMINDER_EVERY_MS, REMINDER_STOP_AFTER_MS, REQUEST_EVENT, REQUEST_ID_PATTERN, SALES_SUPPORT_RESOURCE,
  SALES_SUPPORT_SOURCE, SALES_SUPPORT_TAG, TOPIC_LABEL,
  discountText, dueRound, eventIdOf, isTaken, openRequests, parseSalesSupport, planRecipients, reminderMessage, reminderRef, requestIdOfSource,
  requestLink, requestMessage, salesSupportDescription, salesSupportPriority, salesSupportTitle, supervisorIdsOf, takeVerdict, unitText,
  type OpenRequest, type Recipient, type RequestTaskLine, type SalesSupportInput, type Staff,
} from './sales-support.rules';

/** What the Booking webhook hands over once it has matched the agency. */
export interface IngestContext {
  eventId: string;
  occurredAt: Date;
  agency: { id: string; name: string } | null;
}

export interface IngestResult {
  /** Tasks made by this call; the ones made by an earlier call are not counted. */
  created: number;
  /** People who now hold a task of this request. */
  people: number;
  /** Somebody had already taken it, so nobody was asked again. */
  taken: boolean;
  /** Why somebody other than the seller and their manager was asked, if so. */
  fallback: string | null;
}

/** One waiting inquiry as the web client draws it. */
export interface PendingInquiry {
  requestId: string;
  taskId: string;
  agencyName: string;
  project: string;
  unit: string;
  room: string;
  quota: string;
  topic: string;
  topicLabel: string;
  price: number | null;
  requestedDiscount: number;
  discountText: string;
  customerName: string;
  message: string;
  askedBy: string | null;
  createdAt: string;
  /** 0 in the first five minutes, then one more every five: the web client rings again when it grows. */
  round: number;
  waitingMinutes: number;
  /** Where the request opens (Agency Requests), and the person's own task. */
  link: string;
  taskLink: string;
}

const LINE_SELECT = { id: true, sourceId: true, status: true, createdAt: true, assignedToId: true, agencyId: true } as const;
const HOLD = { sourceType: SALES_SUPPORT_SOURCE, tag: SALES_SUPPORT_TAG } as const;

/**
 * Sales support asked for in Booking (sales-support.rules.ts, docs/SALES_SUPPORT_REQUESTS.md).
 *
 * One request, one task for each person asked: the agency's seller and the seller's manager. Booking's
 * webhook hands the event over (BookingWebhookService); the tasks show on the Agency Requests page as a
 * Team request. Everybody is told at once, and again every five minutes until somebody takes it.
 *
 * Runs on the single instance the rest of the schedulers assume (min=max=1, ARCHITECTURE.md). Nothing here
 * counts on that for correctness: tasks are unique per (request, person) in the database, and a message
 * is unique per (event, person, reference) in the notification outbox.
 */
@Injectable()
export class SalesSupportService {
  private readonly logger = new Logger(SalesSupportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly realtime: RealtimeGateway,
    private readonly gate: NotificationGate,
    private readonly tasks: TaskService,
    // Ringing hours (owner, 2027-01-02): last and optional, so the spec that builds this by hand keeps working
    @Optional() private readonly ringHours?: RingHoursService,
  ) {}

  // ─── a request arrives ─────────────────────────────────────────────────────

  /**
   * Make the tasks of a request and tell the people on them. Safe to call again for the same request:
   * the people who hold a task keep it and are not told twice; somebody added since (the agency was
   * matched, or a seller assigned) gets theirs. Throws when a task or a message could not be made - the
   * webhook answers 500 and Booking sends the event again.
   */
  async ingest(v: SalesSupportInput, ctx: IngestContext, now: Date = new Date()): Promise<IngestResult> {
    const agencyName = ctx.agency?.name ?? v.agencyRef ?? 'Unknown agency';
    const held = await this.prisma.task.findMany({
      where: { ...HOLD, sourceId: { startsWith: `${v.requestId}:` } },
      select: LINE_SELECT,
    });
    // already in somebody's hands: nobody new is asked, nobody told again
    if (isTaken(held.map((t) => t.status))) return { created: 0, people: held.length, taken: true, fallback: null };

    const { recipients, fallback, alsoTell } = await this.recipientsFor(ctx.agency?.id ?? null);
    const names = (role: 'seller' | 'manager') => recipients.filter((r) => r.roles.includes(role)).map((r) => r.name);
    const description = salesSupportDescription(v, {
      agencyName, agencyMatched: !!ctx.agency, sellers: names('seller'), managers: names('manager'), fallback,
    });
    const title = salesSupportTitle(agencyName, v);

    let created = 0;
    for (const r of recipients) {
      const source = teamRequestSource(v.requestId, r.employeeId);
      const have = held.find((t) => t.sourceId === source.sourceId);
      if (have) {
        // the agency was matched since the first try: the tasks made then had none
        if (ctx.agency && !have.agencyId) await this.prisma.task.update({ where: { id: have.id }, data: { agencyId: ctx.agency.id } });
        continue;
      }
      try {
        await this.prisma.task.create({
          data: {
            title,
            description,
            priority: salesSupportPriority(v.topic),
            // made by the system, like the other automatic tasks: no person made it, so there is no creator
            type: 'auto',
            tag: SALES_SUPPORT_TAG,
            assignedToId: r.employeeId,
            assigneeIds: [r.employeeId],
            agencyId: ctx.agency?.id ?? null,
            customerName: v.customerName || null,
            projectName: v.project || null,
            unitNo: v.room || null,
            // due now: today, Bangkok. No time of day - the "task time reached" ring would ring it a second time
            dueDate: new Date(`${bangkokToday(now)}T00:00:00.000Z`),
            departmentId: await departmentForNewTask(this.prisma as never, r.employeeId),
            ...source,
          },
        });
        created++;
      } catch (e) {
        // two sends at once: the unique index on source type + source id settled it, the other one made it
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      }
    }
    if (created) {
      await this.prisma.auditLog.create({
        data: {
          action: 'create', entity: 'sales_support_request', entityId: v.requestId,
          metadata: {
            source: 'booking-webhook', eventId: ctx.eventId, agency: agencyName, agencyMatched: !!ctx.agency, topic: v.topic,
            people: recipients.map((r) => ({ employeeId: r.employeeId, roles: r.roles })), fallback,
          } as Prisma.InputJsonValue,
        },
      }).catch(() => {});
    }

    // Told on every call, not only the first: the outbox keeps one message per person, so the people who
    // were told are skipped and somebody added since is not left out.
    const toTell = [...new Set([...recipients.map((r) => r.userId), ...alsoTell].filter((x): x is string => !!x))];
    const msg = requestMessage(v, agencyName);
    const told = await this.outbox.emit(REQUEST_EVENT, toTell, {
      refId: v.requestId, ...msg, link: requestLink(v.requestId), live: true, push: { ring: 'call', tag: `sales-support-${v.requestId}` },
    });
    if (told < toTell.length) throw new Error(`sales support ${v.requestId}: ${toTell.length - told} message(s) could not be queued`);

    if (!recipients.length) this.logger.warn(`sales support ${v.requestId}: nobody to give a task to (no seller, no manager with a staff record)`);
    this.realtime.emitChange('tasks', {});
    this.realtime.emitChange(SALES_SUPPORT_RESOURCE, {});
    return { created, people: recipients.length, taken: false, fallback };
  }

  /**
   * Who is asked: the agency's active sellers and their managers (planRecipients). `alsoTell` are managers
   * with a login but no staff record: they cannot hold a task, but they are told.
   */
  private async recipientsFor(agencyId: string | null): Promise<{ recipients: Recipient[]; fallback: ReturnType<typeof planRecipients>['fallback']; alsoTell: string[] }> {
    let sellers: Staff[] = [];
    let supervisors: Staff[] = [];
    if (agencyId) {
      const rows = await this.prisma.agencyAssignment.findMany({
        where: { agencyId, isActive: true, employee: { isActive: true } },
        select: {
          employeeId: true, role: true, assignedAt: true, isActive: true,
          employee: { select: { id: true, name: true, userId: true, position: true, reportsToId: true, teamId: true } },
        },
      });
      const sellerRows = orderSellers(rows);
      sellers = sellerRows.map((r) => ({ employeeId: r.employeeId, userId: r.employee.userId, name: r.employee.name }));
      const teamIds = [...new Set(sellerRows.map((r) => r.employee.teamId).filter((x): x is string => !!x))];
      const teams = teamIds.length ? await this.prisma.team.findMany({ where: { id: { in: teamIds }, isActive: true }, select: { id: true, leaderId: true } }) : [];
      const leaderOf = new Map(teams.map((t) => [t.id, t.leaderId]));
      const bossIds = supervisorIdsOf(sellerRows.map((r) => ({
        employeeId: r.employeeId, reportsToId: r.employee.reportsToId, teamLeaderId: r.employee.teamId ? leaderOf.get(r.employee.teamId) ?? null : null,
      })));
      supervisors = bossIds.length ? await this.staff({ id: { in: bossIds } }) : [];
    }
    const needFallback = !agencyId || !sellers.length || !supervisors.length;
    let fallback: Staff[] = [];
    let alsoTell: string[] = [];
    if (needFallback) {
      const userIds = await this.outbox.managerUserIds();
      fallback = userIds.length ? await this.staff({ userId: { in: userIds } }) : [];
      alsoTell = userIds;
    }
    const plan = planRecipients({ agencyMatched: !!agencyId, sellers, supervisors, fallback });
    // told only when the managers actually stood in
    return { ...plan, alsoTell: plan.fallback ? alsoTell : [] };
  }

  private async staff(where: Prisma.EmployeeWhereInput): Promise<Staff[]> {
    const rows = await this.prisma.employee.findMany({ where: { ...where, isActive: true }, select: { id: true, name: true, userId: true }, orderBy: { name: 'asc' } });
    return rows.map((e) => ({ employeeId: e.id, userId: e.userId, name: e.name }));
  }

  // ─── reminders ─────────────────────────────────────────────────────────────

  /**
   * Every minute: the inquiries nobody has taken, five minutes after the last mark, remind everybody who
   * holds one. The round is read off the clock, so a minute missed (a restart, a slow database) is made
   * up by the next one, and a long outage sends one reminder - the current round's - not one for each
   * round missed. Off on the Notification Center page: nothing is read.
   */
  @Cron('* * * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async reminderCron() {
    if (!(await this.gate.isOn(REMINDER_EVENT))) return;
    await this.remindOpen(new Date());
  }

  /** Split out so a test or a person can run it. Returns the inquiries reminded and the messages asked for. */
  async remindOpen(now: Date = new Date()): Promise<{ requests: number; people: number }> {
    const since = new Date(now.getTime() - REMINDER_STOP_AFTER_MS);
    const lines = await this.prisma.task.findMany({
      where: { ...HOLD, createdAt: { gte: since } },
      select: LINE_SELECT,
      orderBy: { createdAt: 'asc' },
      take: 2000,
    });
    // `dueRound` repeats the cap openRequests applied: one rule, asked twice, so neither can drift
    const due = openRequests(lines, now).map((r) => ({ r, n: dueRound(r.createdAt, now) })).filter((x): x is { r: OpenRequest; n: number } => x.n !== null);
    if (!due.length) return { requests: 0, people: 0 };

    const [details, owners] = await Promise.all([
      this.detailsOf(due.map((d) => d.r)),
      this.prisma.employee.findMany({ where: { id: { in: [...new Set(due.flatMap((d) => d.r.tasks.map((t) => t.assignedToId)))] } }, select: { id: true, userId: true } }),
    ]);
    const userOf = new Map(owners.map((e) => [e.id, e.userId]));
    let people = 0;
    for (const { r, n } of due) {
      const d = details.get(r.requestId);
      if (!d?.input) continue;
      const userIds = [...new Set(r.tasks.map((t) => userOf.get(t.assignedToId)).filter((x): x is string => !!x))];
      const msg = reminderMessage(d.input, d.agencyName, n);
      // one message per person and round: the outbox swallows the repeat, so every minute of a round may ask again
      await this.outbox.emit(REMINDER_EVENT, userIds, {
        refId: reminderRef(r.requestId, n), ...msg, link: requestLink(r.requestId), live: true, push: { ring: 'bell', tag: `sales-support-${r.requestId}` },
      });
      people += userIds.length;
    }
    return { requests: due.length, people };
  }

  /** What Booking said about each request, and the agency's name, for the words of a message. */
  private async detailsOf(requests: OpenRequest[]): Promise<Map<string, { input: SalesSupportInput | null; agencyName: string }>> {
    const out = new Map<string, { input: SalesSupportInput | null; agencyName: string }>();
    if (!requests.length) return out;
    const agencyIds = [...new Set(requests.flatMap((r) => r.tasks.map((t) => t.agencyId)).filter((x): x is string => !!x))];
    const [events, agencies] = await Promise.all([
      this.prisma.bookingEvent.findMany({ where: { id: { in: requests.map((r) => eventIdOf(r.requestId)) } }, select: { id: true, payload: true } }),
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    ]);
    const payloadOf = new Map(events.map((e) => [e.id, e.payload]));
    const nameOf = new Map(agencies.map((a) => [a.id, a.name]));
    for (const r of requests) {
      const payload = (payloadOf.get(eventIdOf(r.requestId)) ?? null) as Record<string, unknown> | null;
      const parsed = payload ? parseSalesSupport({ ...payload, agency: payload.agency as string | undefined }) : null;
      const agencyId = r.tasks.map((t) => t.agencyId).find(Boolean);
      const input = parsed?.ok ? parsed.value : null;
      out.set(r.requestId, { input, agencyName: (agencyId && nameOf.get(agencyId)) || input?.agencyRef || 'Unknown agency' });
    }
    return out;
  }

  // ─── the web client ────────────────────────────────────────────────────────

  /**
   * The inquiries waiting on THIS person: they hold a task of one, and nobody has taken it. `enabled` is
   * false while an administrator has switched the notification (or the In-app channel) off on the
   * Notification Center page - the banner and the ring of the app are part of that notification.
   *
   * `quiet` is true outside the person's ringing hours (09:00-18:00 Bangkok on their working days; owner,
   * 2027-01-02): the banner still shows what is waiting, and the app does not ring for it.
   */
  async pending(userId: string, now: Date = new Date()): Promise<{ enabled: boolean; now: string; remindEveryMinutes: number; quiet: boolean; items: PendingInquiry[] }> {
    const quiet = this.ringHours ? !(await this.ringHours.mayRing(userId, now).catch(() => true)) : false;
    const base = { now: now.toISOString(), remindEveryMinutes: REMINDER_EVERY_MS / 60_000, quiet };
    const enabled = (await this.gate.isOn(REQUEST_EVENT)) && (await this.gate.channelOn('in_app'));
    if (!enabled) return { ...base, enabled: false, items: [] };
    const me = await this.prisma.employee.findUnique({ where: { userId }, select: { id: true } });
    if (!me) return { ...base, enabled, items: [] };

    const since = new Date(now.getTime() - REMINDER_STOP_AFTER_MS);
    const mine = await this.prisma.task.findMany({
      where: { ...HOLD, createdAt: { gte: since }, status: { in: [...FIRST_STATUSES] as TaskStatus[] }, assignedToId: me.id },
      select: { sourceId: true },
      take: 100,
    });
    const ids = [...new Set(mine.map((t) => requestIdOfSource(t.sourceId)).filter(Boolean))];
    if (!ids.length) return { ...base, enabled, items: [] };

    // the whole request, not only this person's task: it is taken when anybody's task is
    const all = await this.prisma.task.findMany({
      where: { ...HOLD, OR: ids.map((id) => ({ sourceId: { startsWith: `${id}:` } })) },
      select: LINE_SELECT,
    });
    const open = openRequests(all, now).filter((r) => r.tasks.some((t) => t.assignedToId === me.id));
    const details = await this.detailsOf(open);
    const items = open.map((r): PendingInquiry => {
      const d = details.get(r.requestId);
      const input = d?.input;
      const task = r.tasks.find((t) => t.assignedToId === me.id)!;
      return {
        requestId: r.requestId,
        taskId: task.id,
        agencyName: d?.agencyName ?? 'Unknown agency',
        project: input?.project ?? '',
        unit: input ? unitText(input) : 'Unit not stated',
        room: input?.room ?? '',
        quota: input?.quota ?? '',
        topic: input?.topic ?? 'other',
        topicLabel: TOPIC_LABEL[input?.topic ?? 'other'],
        price: input?.price ?? null,
        requestedDiscount: input?.requestedDiscount ?? 0,
        discountText: input ? discountText(input) : 'Discount not stated',
        customerName: input?.customerName ?? '',
        message: input?.message ?? '',
        askedBy: input?.askedBy ?? null,
        createdAt: r.createdAt.toISOString(),
        round: r.round,
        waitingMinutes: Math.floor((now.getTime() - r.createdAt.getTime()) / 60_000),
        link: requestLink(r.requestId),
        taskLink: taskLink(task.id),
      };
    }).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { ...base, enabled, items };
  }

  /**
   * "Take inquiry": start the person's own task, through the task service so who may, the History and
   * every notification are the ones of any task. That takes the whole inquiry and stops the reminders.
   * Pressed after somebody else took it, it changes nothing and says who has it.
   */
  async take(user: RequestUser, requestId: string) {
    if (!REQUEST_ID_PATTERN.test(requestId)) throw new NotFoundException('Inquiry not found');
    const me = await this.prisma.employee.findUnique({ where: { userId: user.id }, select: { id: true } });
    if (!me) throw new ForbiddenException('Only staff can take an inquiry');
    const all = await this.prisma.task.findMany({ where: { ...HOLD, sourceId: { startsWith: `${requestId}:` } }, select: LINE_SELECT });
    if (!all.length) throw new NotFoundException('Inquiry not found');
    const verdict = takeVerdict(me.id, all);
    if (!verdict) throw new ForbiddenException('This inquiry was not sent to you');

    const answer = { ok: true as const, requestId, taskId: verdict.taskId, taskLink: taskLink(verdict.taskId), link: requestLink(requestId) };
    if (verdict.kind === 'mine') return { ...answer, alreadyTaken: true, takenBy: 'you' };
    if (verdict.kind === 'taken') {
      const who = verdict.by ? await this.prisma.employee.findUnique({ where: { id: verdict.by }, select: { name: true } }) : null;
      return { ...answer, alreadyTaken: true, takenBy: who?.name ?? 'a colleague' };
    }
    await this.tasks.startMine(user, verdict.taskId);
    this.realtime.emitChange('tasks', {});
    this.realtime.emitChange(SALES_SUPPORT_RESOURCE, {});
    return { ...answer, alreadyTaken: false, takenBy: 'you' };
  }
}
