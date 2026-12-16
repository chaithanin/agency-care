import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { CatchCron } from '../common/catch-cron';
import { describeError } from '../common/swallow';
import { CustomerSightService, NOT_YOUR_CUSTOMER, leadSightWhere } from '../common/customer-sight';
import type { RequestUser } from '../common/current-user.decorator';
import { bangkokToday, businessInstants, dayRangeFilter, parseDayUTC } from '../common/day-range';
import { GENERAL_FOLLOW_UP } from '../common/next-actions';
import { bucketForStage } from '../common/report-status-stage';
import { isClosedLeadStatus } from '../customer-lead/lead-status';
import { NOT_LEGACY } from '../deals/pipeline.rules';
import { DealsService } from '../deals/deals.service';
import { SellerFollowUpService } from '../seller-follow-up/seller-follow-up.service';
import { FOLLOW_UP_SOURCE, dayAndTime } from '../seller-follow-up/seller-follow-up.rules';
import { ringTime } from '../seller-follow-up/follow-up-ring.rules';
import {
  END_OUTCOMES, JOURNEY, JOURNEY_ORIGIN, JOURNEY_SWITCH, STEP_OUTCOMES, VIEWING_VISIT_WHERE, activation, customersByAgency,
  doneAtOf, effectiveDue, emptyStats, firstSteps, isOpenStep, isViewing, journeyStatsBySeller, nextMonthSeq, outcomeLabel,
  parseAnswer, sellerCandidates, stepDueAt, stepKind, stepLabel, stepState, stepTaskDescription, stepTaskTitle,
  type SellerCandidate, type StepTask, type VisitForJourney,
} from './viewing-journey.rules';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Journeys one list shows at most; `truncated` says when there were more. */
export const JOURNEY_LIST_CAP = 300;
/** Customers the per-agency report reads at most; a guard against a runaway read. */
export const AGENCY_REPORT_CAP = 20_000;
const IN_CHUNK = 5_000;

type Journey = Prisma.ViewingJourneyGetPayload<Record<string, never>>;
type Step = Prisma.ViewingJourneyStepGetPayload<Record<string, never>>;
type Seller = { employeeId: string; userId: string };

/** Reads `ids` in slices, so a long list never becomes one statement with too many parameters. */
async function inChunks<T>(ids: string[], read: (slice: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) out.push(...(await read(ids.slice(i, i + IN_CHUNK))));
  return out;
}

/**
 * The after-viewing journey (owner, 2026-12-15, #32 Pipelines). The decisions are in
 * viewing-journey.rules.ts; this reads and writes them.
 *
 * It sends nothing itself. A step's ring is a `seller_follow_ups` row and its reminder a task, both made
 * here a day before the step is due, and from then on the follow-up ring (seller-follow-up/) rings it and
 * the task reminders remind about it, exactly as for a follow-up set on a report. One scheduled job, every
 * 15 minutes, starts journeys and sets steps up - and only while the "After-Viewing Journey" switch is on,
 * which it starts as Off.
 */
@Injectable()
export class ViewingJourneyService {
  private readonly logger = new Logger(ViewingJourneyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
    private readonly gate: NotificationGate,
    private readonly sight: CustomerSightService,
    private readonly followUps: SellerFollowUpService,
    // the per-seller pipeline is the Leads report's own count, by seller
    @Optional() private readonly deals?: DealsService,
  ) {}

  // ── the job ───────────────────────────────────────────────────────────────────────────────

  /**
   * On only when switched on. The gate reads a switch it cannot find as ON (a missing row must never stop
   * an existing message); this one starts Off, so its own row has to say On as well.
   */
  async switchedOn(): Promise<boolean> {
    if (!this.prisma.migrationsDone) return false;
    if (!(await this.gate.isOn(JOURNEY_SWITCH))) return false;
    const row = await this.prisma.notificationSetting
      .findUnique({ where: { notifType: JOURNEY_SWITCH }, select: { isEnabled: true } })
      .catch(() => null);
    return row?.isEnabled === true;
  }

  @Cron('*/15 * * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron({ everySeconds: 900 })
  async journeyCron() {
    if (!(await this.switchedOn())) return;
    await this.tick(new Date());
  }

  /** One run: start the journeys of new viewings, then set up the steps whose time is near. */
  async tick(now: Date = new Date()) {
    const started = await this.startRecent(now);
    const steps = await this.setUpDue(now);
    if (started.started || started.replaced || steps.activated || steps.missed || steps.ended) {
      this.logger.log(
        `After-viewing journeys: ${started.started} started, ${started.replaced} replaced by a newer viewing, `
        + `${steps.activated} steps set up, ${steps.missed} missed, ${steps.ended} ended (customer closed)`,
      );
    }
    return { ...started, ...steps };
  }

  /** The viewings of the last few days that have no journey yet. Each is started on its own: one bad row stops nothing. */
  async startRecent(now: Date): Promise<{ started: number; replaced: number }> {
    const visits = await this.prisma.officeVisit.findMany({
      where: {
        AND: [VIEWING_VISIT_WHERE, { OR: [{ leadId: { not: null } }, { bookingId: { not: null } }] }],
        visitAt: { gte: new Date(now.getTime() - JOURNEY.startWindowDays * DAY), lte: now },
      },
      select: {
        id: true, visitAt: true, leadId: true, bookingId: true, agencyId: true, customerName: true, saleId: true, saleIds: true,
        followUpResponsibleId: true, meetingMode: true, visitType: true, deletedAt: true,
      },
      orderBy: { visitAt: 'asc' },
      take: 500,
    });
    if (!visits.length) return { started: 0, replaced: 0 };
    const have = new Set((await this.prisma.viewingJourney.findMany({
      where: { visitId: { in: visits.map((v) => v.id) } }, select: { visitId: true },
    })).map((j) => j.visitId));
    const fresh = visits.filter((v) => !have.has(v.id) && isViewing(v));
    if (!fresh.length) return { started: 0, replaced: 0 };

    const dealIds = [...new Set(fresh.map((v) => v.bookingId).filter((x): x is string => !!x))];
    const deals = dealIds.length
      ? await this.prisma.booking.findMany({ where: { id: { in: dealIds }, deletedAt: null }, select: { id: true, leadId: true, saleId: true } })
      : [];
    const leadOf = (v: (typeof fresh)[number]) => v.leadId ?? deals.find((d) => d.id === v.bookingId)?.leadId ?? null;
    const leadIds = [...new Set(fresh.map(leadOf).filter((x): x is string => !!x))];
    const leads = leadIds.length
      ? await this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, name: true, ownerIds: true, agencyId: true, status: true } })
      : [];

    let started = 0;
    let replaced = 0;
    for (const v of fresh) {
      const lead = leads.find((l) => l.id === leadOf(v));
      if (!lead || isClosedLeadStatus(lead.status)) continue;
      try {
        const r = await this.start(v, lead, deals.find((d) => d.id === v.bookingId) ?? null, now);
        if (r) { started++; replaced += r.replaced; }
      } catch (e) {
        this.logger.warn(`After-viewing journey of visit ${v.id} was not started: ${describeError(e)}`);
      }
    }
    return { started, replaced };
  }

  /**
   * Start the journey of one viewing. Unique on the visit, so a second run, a second server or a retry
   * after a failure adds nothing: one viewing, one journey. A viewing older than the customer's latest
   * journey starts none; a newer one ends the older open journey, so one customer is followed once.
   */
  async start(
    visit: VisitForJourney,
    lead: { id: string; name: string; ownerIds: string[]; agencyId: string | null },
    deal: { id: string; saleId: string | null } | null,
    now: Date,
  ): Promise<{ journey: Journey; replaced: number } | null> {
    const newer = await this.prisma.viewingJourney.findFirst({
      where: { leadId: lead.id, viewedAt: { gte: visit.visitAt }, visitId: { not: visit.id } }, select: { id: true },
    });
    if (newer) return null;
    const seller = await this.sellerOf(sellerCandidates(visit, lead, deal));
    const journey = await this.prisma.$transaction(async (tx) => {
      const made = await tx.viewingJourney.createMany({
        data: [{
          visitId: visit.id, viewedAt: visit.visitAt, leadId: lead.id, dealId: deal?.id ?? null, agencyId: visit.agencyId ?? lead.agencyId,
          employeeId: seller?.employeeId ?? null, userId: seller?.userId ?? null, customerName: (lead.name || visit.customerName).slice(0, 200),
        }],
        skipDuplicates: true,
      });
      if (!made.count) return null; // somebody else started it a moment ago
      const j = await tx.viewingJourney.findUnique({ where: { visitId: visit.id } });
      await tx.viewingJourneyStep.createMany({
        data: firstSteps(visit.visitAt).map((s) => ({ journeyId: j!.id, ...s, employeeId: seller?.employeeId ?? null, userId: seller?.userId ?? null })),
        skipDuplicates: true,
      });
      return j;
    }, { maxWait: 10_000, timeout: 20_000 });
    if (!journey) return null;
    const older = await this.prisma.viewingJourney.findMany({ where: { leadId: lead.id, status: 'open', viewedAt: { lt: visit.visitAt } } });
    const replaced = await this.endJourneys(older, 'replaced', null, null, now);
    return { journey, replaced };
  }

  /** The first candidate still on the staff list with a login. */
  private async sellerOf(candidates: SellerCandidate[]): Promise<Seller | null> {
    for (const c of candidates) {
      const e = await this.prisma.employee.findFirst({
        where: { ...('userId' in c ? { userId: c.userId } : { id: c.employeeId }), isActive: true },
        select: { id: true, userId: true },
      });
      if (e?.userId) return { employeeId: e.id, userId: e.userId };
    }
    return null;
  }

  /**
   * Steps whose time is near get their task and ring; steps found too late are marked missed. Each step done
   * leaves the next month behind it, so a journey always has its next step. A closed customer ends the journey.
   */
  async setUpDue(now: Date): Promise<{ activated: number; missed: number; ended: number }> {
    const steps = await this.prisma.viewingJourneyStep.findMany({
      where: { activatedAt: null, doneAt: null, dueAt: { lte: new Date(now.getTime() + JOURNEY.activateAheadHours * HOUR) }, journey: { status: 'open' } },
      include: { journey: true },
      orderBy: { dueAt: 'asc' },
      take: 200,
    });
    if (!steps.length) return { activated: 0, missed: 0, ended: 0 };
    const leadIds = [...new Set(steps.map((s) => s.journey.leadId))];
    const closed = new Set((await this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, status: true } }))
      .filter((l) => isClosedLeadStatus(l.status)).map((l) => l.id));
    const ended = await this.endJourneys(
      [...new Map(steps.filter((s) => closed.has(s.journey.leadId)).map((s) => [s.journey.id, s.journey])).values()],
      'customer_closed', null, null, now,
    );

    let activated = 0;
    let missed = 0;
    for (const step of steps.filter((s) => !closed.has(s.journey.leadId))) {
      try {
        const when = activation(step.dueAt, now);
        if (when === 'later') continue;
        if (when === 'missed') {
          const m = await this.prisma.viewingJourneyStep.updateMany({
            where: { id: step.id, activatedAt: null, doneAt: null }, data: { activatedAt: now, doneAt: now, outcome: 'missed' },
          });
          missed += m.count;
        } else if (await this.activate(step, step.journey, now)) {
          activated++;
        }
        await this.addNextMonth(step, step.journey);
      } catch (e) {
        this.logger.warn(`After-viewing journey step ${step.id} was not set up: ${describeError(e)}`);
      }
    }
    if (activated) this.realtime.emitChange('tasks', {});
    return { activated, missed, ended };
  }

  /**
   * The step's ring and its task, in one transaction and claimed first, so two runs make one of each. The
   * ring is a follow-up of the viewing visit's chain (root `office_visit`), so the step's task shares that
   * visit's chat; its task is a follow-up task, so moving the task moves the ring (seller-follow-up/).
   */
  private async activate(step: Step, journey: Journey, now: Date): Promise<boolean> {
    if (!step.employeeId || !step.userId) {
      // nobody to ring: it stays on the journey and shows overdue when its time comes
      const r = await this.prisma.viewingJourneyStep.updateMany({ where: { id: step.id, activatedAt: null }, data: { activatedAt: now } });
      return r.count > 0;
    }
    const { date, time } = dayAndTime(step.dueAt);
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.viewingJourneyStep.updateMany({ where: { id: step.id, activatedAt: null, doneAt: null }, data: { activatedAt: now } });
      if (!claimed.count) return false;
      await tx.sellerFollowUp.createMany({
        data: [{
          originType: JOURNEY_ORIGIN, originId: step.id, rootType: 'office_visit', rootId: journey.visitId,
          employeeId: step.employeeId, userId: step.userId, action: GENERAL_FOLLOW_UP,
          dueAt: step.dueAt, nextRingAt: ringTime(step.dueAt),
        }],
        skipDuplicates: true,
      });
      const ring = await tx.sellerFollowUp.findUnique({ where: { originType_originId: { originType: JOURNEY_ORIGIN, originId: step.id } } });
      const task = await tx.task.findFirst({ where: { sourceType: FOLLOW_UP_SOURCE, sourceId: ring!.id }, select: { id: true } })
        ?? await tx.task.create({
          data: {
            title: stepTaskTitle(step.seq, journey.customerName),
            description: stepTaskDescription(step.seq, journey.customerName, journey.viewedAt),
            dueDate: parseDayUTC(date)!, dueTime: time,
            assignedToId: step.employeeId!, assigneeIds: [step.employeeId!],
            customerLeadId: journey.leadId, customerName: journey.customerName,
            tag: 'followup', sourceType: FOLLOW_UP_SOURCE, sourceId: ring!.id,
            // the follow-up ring rings it: without this the "Task Time Reached" job would ring it a second time
            timeRemindedAt: now,
            status: 'pending',
          },
          select: { id: true },
        });
      await tx.sellerFollowUp.update({ where: { id: ring!.id }, data: { taskId: task.id } });
      await tx.viewingJourneyStep.update({ where: { id: step.id }, data: { taskId: task.id } });
      return true;
    }, { maxWait: 10_000, timeout: 20_000 });
  }

  private async addNextMonth(step: Step, journey: Journey) {
    const seq = nextMonthSeq(step.seq);
    if (!seq) return;
    await this.prisma.viewingJourneyStep.createMany({
      data: [{ journeyId: journey.id, seq, kind: stepKind(seq), dueAt: stepDueAt(journey.viewedAt, seq), employeeId: journey.employeeId, userId: journey.userId }],
      skipDuplicates: true,
    });
  }

  /**
   * End journeys: their open steps close with them, and each step's task and ring with it. A step whose
   * task was already done keeps that as its outcome. Returns how many were still open and are now ended.
   */
  private async endJourneys(journeys: Journey[], outcome: string, note: string | null, byId: string | null, now: Date): Promise<number> {
    let n = 0;
    for (const j of journeys) {
      const ended = await this.prisma.viewingJourney.updateMany({
        where: { id: j.id, status: 'open' }, data: { status: 'ended', outcome, note, endedAt: now, endedById: byId },
      });
      if (!ended.count) continue;
      n++;
      const open = await this.prisma.viewingJourneyStep.findMany({ where: { journeyId: j.id, doneAt: null } });
      const taskIds = open.map((s) => s.taskId).filter((x): x is string => !!x);
      const tasks = taskIds.length ? await this.prisma.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, status: true, doneAt: true } }) : [];
      for (const s of open) {
        const task = tasks.find((t) => t.id === s.taskId);
        // done on its task already: that is what it was, and it stays done
        await this.prisma.viewingJourneyStep.updateMany({
          where: { id: s.id, doneAt: null },
          data: task?.status === 'done' ? { doneAt: task.doneAt ?? now } : { doneAt: now, outcome: 'journey_ended' },
        });
        if (s.activatedAt) await this.followUps.closeByOrigin(JOURNEY_ORIGIN, s.id, 'cancelled');
      }
    }
    return n;
  }

  // ── what a person does ────────────────────────────────────────────────────────────────────

  private async assertMayWork(user: RequestUser, leadId: string) {
    if (!(await this.sight.canSeeLead(user, leadId))) throw new ForbiddenException(NOT_YOUR_CUSTOMER);
  }

  /** What came of one step. Its task closes as done and its ring stops on every device. */
  async writeStep(user: RequestUser, stepId: string, body: unknown, now: Date = new Date()) {
    const step = await this.prisma.viewingJourneyStep.findUnique({ where: { id: stepId }, include: { journey: true } });
    if (!step) throw new NotFoundException('Journey step not found');
    await this.assertMayWork(user, step.journey.leadId);
    if (step.journey.status !== 'open') throw new BadRequestException('This journey has ended.');
    const task = step.taskId
      ? await this.prisma.task.findUnique({ where: { id: step.taskId }, select: { status: true, dueDate: true, dueTime: true, doneAt: true } })
      : null;
    if (!isOpenStep(stepState(step, task, now))) throw new BadRequestException('This step is already closed.');
    if (!step.activatedAt && activation(step.dueAt, now) === 'later') {
      throw new BadRequestException(`This step is not due yet: it opens a day before ${dayAndTime(step.dueAt).date}.`);
    }
    const { outcome, note } = parseAnswer(body, STEP_OUTCOMES);
    const done = await this.prisma.viewingJourneyStep.updateMany({
      where: { id: step.id, doneAt: null }, data: { doneAt: now, doneById: user.id, outcome, note },
    });
    if (!done.count) throw new BadRequestException('This step was written up a moment ago. Reload to see it.');
    await this.followUps.closeByOrigin(JOURNEY_ORIGIN, step.id, 'done');
    void this.audit.log(user.id, 'update', 'viewing_journey_step', step.id, { after: { outcome, note }, journeyId: step.journeyId });
    return { id: step.id, outcome, outcomeLabel: outcomeLabel(outcome) };
  }

  /** End a journey by hand: bought, not interested, lost contact. Its open steps stop ringing. */
  async endJourney(user: RequestUser, journeyId: string, body: unknown, now: Date = new Date()) {
    const j = await this.prisma.viewingJourney.findUnique({ where: { id: journeyId } });
    if (!j) throw new NotFoundException('Journey not found');
    await this.assertMayWork(user, j.leadId);
    if (j.status !== 'open') throw new BadRequestException('This journey has already ended.');
    const { outcome, note } = parseAnswer(body, END_OUTCOMES);
    if (!(await this.endJourneys([j], outcome, note, user.id, now))) throw new BadRequestException('This journey ended a moment ago. Reload to see it.');
    void this.audit.log(user.id, 'update', 'viewing_journey', j.id, { after: { status: 'ended', outcome, note } });
    return { id: j.id, status: 'ended', outcome, outcomeLabel: outcomeLabel(outcome) };
  }

  // ── reading ───────────────────────────────────────────────────────────────────────────────

  /** Journeys of the customers in this person's sight (common/customer-sight.ts), as a `where`; null = all. */
  private async sightWhere(user: RequestUser): Promise<{ all: true } | { all: false; leadIds: string[] }> {
    const s = await this.sight.sightFor(user);
    if (s.all) return { all: true };
    const where = leadSightWhere(s);
    const leads = where ? await this.prisma.customerLead.findMany({ where, select: { id: true } }) : [];
    return { all: false, leadIds: [...new Set([...s.dealLeadIds, ...leads.map((l) => l.id)])] };
  }

  /**
   * The journeys list: open ones first by the step that needs doing soonest, each with its steps and where
   * each stands. `status` open (default) | ended | all; `seller` a login; `attention` = only those with a
   * step overdue or due today; `lead` = one customer's.
   */
  async list(user: RequestUser, q: { status?: string; seller?: string; attention?: string; lead?: string }, now: Date = new Date()) {
    const seen = await this.sightWhere(user);
    const where: Prisma.ViewingJourneyWhereInput = {
      ...(q.status === 'ended' ? { status: 'ended' } : q.status === 'all' ? {} : { status: 'open' }),
      ...(q.seller ? { userId: q.seller } : {}),
      ...(seen.all ? (q.lead ? { leadId: q.lead } : {}) : { leadId: { in: q.lead ? seen.leadIds.filter((id) => id === q.lead) : seen.leadIds } }),
    };
    const rows = await this.prisma.viewingJourney.findMany({
      where, include: { steps: { orderBy: { seq: 'asc' } } }, orderBy: { viewedAt: 'desc' }, take: JOURNEY_LIST_CAP + 1,
    });
    const truncated = rows.length > JOURNEY_LIST_CAP;
    const journeys = rows.slice(0, JOURNEY_LIST_CAP);
    const taskIds = journeys.flatMap((j) => j.steps.map((s) => s.taskId)).filter((x): x is string => !!x);
    const userIds = [...new Set(journeys.map((j) => j.userId).filter((x): x is string => !!x))];
    const agencyIds = [...new Set(journeys.map((j) => j.agencyId).filter((x): x is string => !!x))];
    const [tasks, users, agencies, switchOn] = await Promise.all([
      inChunks(taskIds, (ids) => this.prisma.task.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, dueDate: true, dueTime: true, doneAt: true } })),
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      this.switchedOn().catch(() => false),
    ]);
    const taskOf = new Map(tasks.map((t) => [t.id, t as StepTask]));
    const views = journeys.map((j) => this.viewOf(j, j.steps, taskOf, now, {
      seller: users.find((u) => u.id === j.userId)?.name ?? null,
      agency: agencies.find((a) => a.id === j.agencyId)?.name ?? null,
    }));
    const picked = q.attention ? views.filter((v) => v.overdue > 0 || v.dueToday > 0) : views;
    const nextAt = (v: (typeof views)[number]) => v.nextDue ?? Number.MAX_SAFE_INTEGER;
    picked.sort((a, b) => Number(b.overdue > 0) - Number(a.overdue > 0) || nextAt(a) - nextAt(b) || b.viewedAt.localeCompare(a.viewedAt));
    return {
      journeys: picked.map(({ nextDue: _n, ...v }) => v),
      truncated,
      cap: JOURNEY_LIST_CAP,
      switchOn,
      outcomes: { step: STEP_OUTCOMES, end: END_OUTCOMES },
    };
  }

  private viewOf(j: Journey, steps: Step[], taskOf: Map<string, StepTask>, now: Date, names: { seller: string | null; agency: string | null }) {
    const viewed = dayAndTime(j.viewedAt);
    const shown = steps.map((s) => {
      const task = s.taskId ? taskOf.get(s.taskId) ?? null : null;
      const due = effectiveDue(s, task);
      const state = j.status === 'open' || s.doneAt || task ? stepState(s, task, now) : 'cancelled';
      const doneAt = doneAtOf(s, task);
      return {
        id: s.id, seq: s.seq, kind: s.kind, label: stepLabel(s.seq), ...dayAndTime(due), dueAt: due.toISOString(), state,
        outcome: s.outcome, outcomeLabel: outcomeLabel(s.outcome), note: s.note,
        doneDate: doneAt ? bangkokToday(doneAt) : null, taskId: s.taskId,
        // a person may write it once its time is near (a day ahead), while the journey is open
        mayWrite: j.status === 'open' && isOpenStep(state) && (!!s.activatedAt || activation(s.dueAt, now) !== 'later'),
      };
    });
    const open = shown.filter((s) => isOpenStep(s.state));
    return {
      id: j.id, leadId: j.leadId, customerName: j.customerName, visitId: j.visitId, viewedAt: j.viewedAt.toISOString(),
      viewedDate: viewed.date, viewedTime: viewed.time, dealId: j.dealId, agencyId: j.agencyId, agencyName: names.agency,
      sellerId: j.userId, sellerName: names.seller, status: j.status, outcome: j.outcome, outcomeLabel: outcomeLabel(j.outcome), note: j.note,
      endedDate: j.endedAt ? bangkokToday(j.endedAt) : null,
      overdue: shown.filter((s) => s.state === 'overdue').length,
      dueToday: shown.filter((s) => s.state === 'due_today').length,
      nextDue: open.length ? Math.min(...open.map((s) => Date.parse(s.dueAt))) : null,
      steps: shown,
    };
  }

  /** `from`/`to` (Bangkok days) as instants; this Bangkok month when not given. */
  private rangeOf(from?: string, to?: string, now: Date = new Date()): { gte: Date; lt: Date; from: string; to: string } {
    const today = bangkokToday(now);
    const f = from || `${today.slice(0, 7)}-01`;
    const t = to || today;
    const r = businessInstants(dayRangeFilter(f, t, 'The report dates'))!;
    return { gte: r.gte!, lt: r.lt!, from: f, to: t };
  }

  /**
   * The per-seller pipeline (owner, #32): each seller's deals by stage - the Leads report's own count, one
   * row per seller - beside their after-viewing journeys: viewings, open journeys, steps due in the range,
   * done on time or late, missed, and overdue now. Only what this person may see.
   */
  async bySeller(user: RequestUser, q: { from?: string; to?: string }, now: Date = new Date()) {
    const range = this.rangeOf(q.from, q.to, now);
    const seen = await this.sightWhere(user);
    const inSight = (ids: string[]): Prisma.ViewingJourneyWhereInput => (seen.all ? {} : { leadId: { in: ids } });
    const sightIds = seen.all ? [] : seen.leadIds;
    const [journeys, steps] = await Promise.all([
      this.prisma.viewingJourney.findMany({
        where: { ...inSight(sightIds), OR: [{ status: 'open' }, { viewedAt: { gte: range.gte, lt: range.lt } }] },
        select: { id: true, userId: true, viewedAt: true, status: true },
      }),
      // a task can be moved, so a day either side is read and the step's own due decides
      this.prisma.viewingJourneyStep.findMany({
        where: {
          journey: inSight(sightIds),
          OR: [{ doneAt: null, journey: { status: 'open' } }, { dueAt: { gte: new Date(range.gte.getTime() - DAY), lt: new Date(range.lt.getTime() + DAY) } }],
        },
        select: { journeyId: true, userId: true, dueAt: true, doneAt: true, outcome: true, taskId: true },
      }),
    ]);
    const taskIds = steps.map((s) => s.taskId).filter((x): x is string => !!x);
    const tasks = new Map((await inChunks(taskIds, (ids) => this.prisma.task.findMany({
      where: { id: { in: ids } }, select: { id: true, status: true, dueDate: true, dueTime: true, doneAt: true },
    }))).map((t) => [t.id, t as StepTask]));
    const stats = journeyStatsBySeller(journeys, steps.map((s) => {
      const task = s.taskId ? tasks.get(s.taskId) ?? null : null;
      return { journeyId: s.journeyId, userId: s.userId, state: stepState(s, task, now), due: effectiveDue(s, task), doneAt: doneAtOf(s, task) };
    }), range);

    const report = this.deals ? await this.deals.report(user, { by: 'seller' }) : null;
    const dealRows = new Map((report?.salesRows ?? []).map((r) => [r.saleId ?? '', r]));
    const ids = [...new Set([...stats.keys(), ...dealRows.keys()])];
    const named = ids.filter((id) => id && !dealRows.get(id)?.salesName);
    const users = named.length ? await this.prisma.user.findMany({ where: { id: { in: named } }, select: { id: true, name: true } }) : [];
    const rows = ids.map((id) => {
      const d = dealRows.get(id);
      const s = stats.get(id) ?? emptyStats();
      return {
        sellerId: id || null,
        name: d?.salesName || users.find((u) => u.id === id)?.name || (id ? '—' : 'Unassigned'),
        customers: d?.customers ?? 0,
        open: d ? d.open + d.followUp1 + d.followUp2 + d.followUp3 + d.followUp4 : 0,
        holding: d?.holding ?? 0,
        reservation: d?.reservation ?? 0,
        closedDeals: d?.closedDeals ?? 0,
        ...s,
      };
    }).sort((a, b) => Number(!a.sellerId) - Number(!b.sellerId) || b.overdueNow - a.overdueNow || b.customers - a.customers || a.name.localeCompare(b.name));
    const sum = (k: keyof (typeof rows)[number]) => rows.reduce((n, r) => n + (typeof r[k] === 'number' ? (r[k] as number) : 0), 0);
    const totals = Object.fromEntries((['viewings', 'openJourneys', 'stepsDue', 'doneOnTime', 'doneLate', 'missed', 'overdueNow', 'open', 'holding', 'reservation', 'closedDeals'] as const)
      .map((k) => [k, sum(k)])) as Record<string, number>;
    // customers are counted once each in the Leads report's total, however many sellers share them
    totals.customers = report?.totals.customers ?? sum('customers');
    return { from: range.from, to: range.to, rows, totals, dealsTruncated: !!report?.truncated };
  }

  /**
   * Customers per agency (owner, #32): the customers registered under each agency and how far they have
   * got. Only customers in this person's sight; the agency's own page has the full list.
   */
  async byAgency(user: RequestUser) {
    const s = await this.sight.sightFor(user);
    const lw = leadSightWhere(s);
    const leadRows = await this.prisma.customerLead.findMany({
      where: { AND: [NOT_LEGACY, ...(lw ? [lw] : [])] },
      select: { id: true, agencyId: true, status: true },
      take: AGENCY_REPORT_CAP + 1,
    });
    const truncated = leadRows.length > AGENCY_REPORT_CAP;
    const leads = leadRows.slice(0, AGENCY_REPORT_CAP);
    const ids = leads.map((l) => l.id);
    const [journeys, deals] = s.all && !truncated
      ? await Promise.all([
        this.prisma.viewingJourney.findMany({ select: { leadId: true, status: true } }),
        this.prisma.booking.findMany({ where: { AND: [NOT_LEGACY, { deletedAt: null, leadId: { not: null } }] }, select: { leadId: true, status: true, subStatus: true } }),
      ])
      : await Promise.all([
        inChunks(ids, (slice) => this.prisma.viewingJourney.findMany({ where: { leadId: { in: slice } }, select: { leadId: true, status: true } })),
        inChunks(ids, (slice) => this.prisma.booking.findMany({ where: { AND: [NOT_LEGACY, { deletedAt: null, leadId: { in: slice } }] }, select: { leadId: true, status: true, subStatus: true } })),
      ]);
    const rows = customersByAgency({
      leads, journeys, deals: deals.map((d) => ({ leadId: d.leadId, bucket: bucketForStage(d.status, d.subStatus) })), isClosed: isClosedLeadStatus,
    });
    const agencyIds = rows.map((r) => r.agencyId).filter((x): x is string => !!x);
    const names = new Map((await inChunks(agencyIds, (slice) => this.prisma.agency.findMany({ where: { id: { in: slice } }, select: { id: true, name: true } })))
      .map((a) => [a.id, a.name]));
    const total = (k: 'customers' | 'active' | 'viewed' | 'inJourney' | 'inPipeline' | 'sold') => rows.reduce((n, r) => n + r[k], 0);
    return {
      rows: rows.map((r) => ({ ...r, agencyName: r.agencyId ? names.get(r.agencyId) ?? '—' : 'No agency' })),
      totals: { customers: total('customers'), active: total('active'), viewed: total('viewed'), inJourney: total('inJourney'), inPipeline: total('inPipeline'), sold: total('sold') },
      truncated,
      cap: AGENCY_REPORT_CAP,
    };
  }
}
