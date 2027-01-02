import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, SellerFollowUp, TaskStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationService } from '../notification/notification.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { PushService } from '../push/push.service';
import { RingHoursService } from '../ring-hours/ring-hours.service';
import { taskLink } from '../notification/notify-templates';
import { CatchCron } from '../common/catch-cron';
import { describeError } from '../common/swallow';
import { parseDayUTC } from '../common/day-range';
import { PROGRESS_SELECT } from '../common/activity-progress';
import { NEXT_ACTIONS, nextActionLabel } from '../common/next-actions';
import { assertNotOnDayOff } from '../staff-schedule/day-off.guard';
import { closeTaskData, isClosing } from '../task-link/task-link.rules';
import {
  FOLLOW_UP_SOURCE, FollowUpAsk, FollowUpChoice, FollowUpOrigin, FollowUpState, afterPlanChange, askOn, choiceOf, dayAndTime, dueAtOf,
  dueOf, followUpPlanShape, followUpProblem, followUpState, followUpTitle, isAsked, planStanding, sameFollowUp,
} from './seller-follow-up.rules';
import { RING, laterAt, ringDecision, ringTime, ringingNow } from './follow-up-ring.rules';
import { JOURNEY_ORIGIN, JOURNEY_SWITCH } from '../viewing-journey/viewing-journey.keys';

/** The record a report was written on, as the follow-up needs it. */
export interface FollowUpOf {
  type: FollowUpOrigin;
  id: string;
  /** The agency, or the visitor's name when there is none. */
  who: string;
  agencyId: string | null;
  employeeId: string | null;
  employeeName?: string | null;
  /** Who rings. Left out, it is the employee's own login. */
  userId?: string | null;
  purpose?: string[];
  /** "Next plan" of the report: it becomes the planning note of the follow-up. */
  nextPlan?: string | null;
}

/** `set` means it is there already and nothing is written for it. */
export interface CheckedFollowUp { of: FollowUpOf; choice: FollowUpChoice; dueAt: Date; set: boolean }

export interface FollowUpView {
  id: string;
  action: string | null;
  label: string;
  who: string;
  date: string;
  time: string;
  state: FollowUpState;
  planId: string | null;
  taskId: string | null;
  originType: string;
  originId: string;
}

const PLAN_SELECT = {
  id: true, planTime: true, employeeId: true, ...PROGRESS_SELECT,
  agency: { select: { name: true } },
  employee: { select: { userId: true, isActive: true } },
} as const;

type Db = PrismaService | Prisma.TransactionClient;

/** What a phone shows while it rings. */
export const RING_TYPE = 'follow_up_ring';

/**
 * The follow-up a report ends with: made once, moved by a second save, closed by its own report, and rung
 * at its time. The decisions are in seller-follow-up.rules.ts and follow-up-ring.rules.ts.
 */
@Injectable()
export class SellerFollowUpService {
  private readonly logger = new Logger(SellerFollowUpService.name);

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private realtime: RealtimeGateway,
    private notif: NotificationService,
    private push: PushService,
    private gate: NotificationGate,
    // Ringing hours (owner, 2027-01-02): last and optional, so the specs that build this by hand keep working
    @Optional() private ringHours?: RingHoursService,
  ) {}

  private rowOf(type: FollowUpOrigin, id: string) {
    return this.prisma.sellerFollowUp.findUnique({ where: { originType_originId: { originType: type, originId: id } } });
  }

  private planOf(db: Db, id: string | null) {
    return id ? db.visitPlan.findUnique({ where: { id }, select: PLAN_SELECT }) : Promise.resolve(null);
  }

  async has(type: FollowUpOrigin, id: string): Promise<boolean> {
    return !!(await this.rowOf(type, id));
  }

  // ── Setting it ─────────────────────────────────────────────────────────────

  /**
   * Is the follow-up on this report acceptable? Called BEFORE the report is written, so a refusal leaves
   * nothing behind. The answer is the follow-up of the report - the new one, or the one set before - or
   * null when there is none and none is needed (a report finished before this rule existed).
   */
  async check(of: FollowUpOf, asked: FollowUpAsk | null | undefined, required: boolean, now: Date = new Date()): Promise<CheckedFollowUp | null> {
    const ask = askOn(of.type, asked);
    const row = await this.rowOf(of.type, of.id);
    const plan = row ? await this.planOf(this.prisma, row.planId) : null;
    const before: CheckedFollowUp | null = row
      ? { of, choice: { type: row.action ?? 'other', ...dayAndTime(dueOf(row, plan)) }, dueAt: dueOf(row, plan), set: true } : null;
    if (!isAsked(ask)) {
      if (!required || before) return before;
      throw new BadRequestException({ code: 'FOLLOW_UP_REQUIRED', message: followUpProblem(of.type, ask, now) });
    }
    const choice = choiceOf(ask);
    if (row && sameFollowUp(choice, row, plan)) return before;
    const problem = followUpProblem(of.type, ask, now);
    if (problem) throw new BadRequestException({ code: 'FOLLOW_UP_REQUIRED', message: problem });
    if (row?.planId && planStanding(plan) === 'worked') {
      throw new BadRequestException('The follow-up of this report has already been started. Set the next one on its own report.');
    }
    const day = parseDayUTC(choice.date)!;
    if (of.employeeId) await assertNotOnDayOff(this.prisma, of.employeeId, [day], of.employeeName ?? undefined);
    return { of, choice, dueAt: dueAtOf(day, choice.time), set: false };
  }

  /**
   * Make or move the follow-up: the next activity, its task and its ring. The row is unique per report and
   * locked first, so two saves at the same moment (a double tap) end with one activity and one task.
   */
  async place(checked: CheckedFollowUp, actorId: string): Promise<void> {
    if (checked.set) return;
    const { of, choice, dueAt } = checked;
    const now = new Date();
    const day = parseDayUTC(choice.date)!;
    const title = followUpTitle(choice.type, of.who);
    const userId = of.userId ?? (of.employeeId
      ? (await this.prisma.employee.findUnique({ where: { id: of.employeeId }, select: { userId: true } }))?.userId ?? null
      : null);
    const parent = of.type === 'visit_plan' ? await this.prisma.sellerFollowUp.findFirst({ where: { planId: of.id } }) : null;
    const where = { originType_originId: { originType: of.type, originId: of.id } };

    const placed = await this.prisma.$transaction(async (tx) => {
      await tx.sellerFollowUp.createMany({
        data: [{
          originType: of.type, originId: of.id, rootType: parent?.rootType ?? of.type, rootId: parent?.rootId ?? of.id,
          dueAt, createdById: actorId,
        }],
        skipDuplicates: true,
      });
      // takes the row's lock: a second save waits here and then reads what the first one made
      const row = await tx.sellerFollowUp.update({
        where,
        data: {
          action: choice.type, dueAt, employeeId: of.employeeId, userId,
          nextRingAt: ringTime(dueAt), ringCount: 0, lastRungAt: null, answeredAt: null, closedAt: null,
        },
      });
      const plan = await this.placePlan(tx, row, of, choice, day, actorId);
      const taskId = await this.placeTask(tx, row, of, { title, day, time: choice.time, planId: plan?.id ?? null, actorId, now });
      const followUpTaskId = await this.placeFollowUpTask(tx, row, of, { title, day, actorId });
      await tx.sellerFollowUp.update({ where: { id: row.id }, data: { planId: plan?.id ?? null, taskId, followUpTaskId } });
      return { rowId: row.id, planId: plan?.id ?? null, planMade: !!plan?.made, taskId, taskMade: !!taskId && taskId !== row.taskId };
    }, { maxWait: 10_000, timeout: 20_000 });

    const after = { planDate: choice.date, planTime: choice.time, nextAction: choice.type };
    if (placed.planId) void this.audit.log(actorId, placed.planMade ? 'create' : 'update', 'visit_plan', placed.planId, { after, via: 'follow_up_of_report', of: of.id });
    if (placed.taskId) void this.audit.log(actorId, placed.taskMade ? 'create' : 'update', 'task', placed.taskId, { title, after: { dueDate: choice.date, dueTime: choice.time }, via: 'follow_up_of_report' });
    if (userId) this.realtime.emitToUser(userId, 'followup:stop', { id: placed.rowId });
    this.changed(placed.planId, of.agencyId);
  }

  private async placePlan(tx: Prisma.TransactionClient, row: SellerFollowUp, of: FollowUpOf, choice: FollowUpChoice, day: Date, actorId?: string) {
    if (!of.agencyId || !of.employeeId) return null; // an activity needs an agency and a seller
    const shape = followUpPlanShape(choice.type);
    const was = await this.planOf(tx, row.planId);
    const standing = planStanding(was);
    // it was started between the check and here: it is the seller's work now and is left as it is
    if (was && standing === 'worked') return { id: was.id, made: false };
    const fields = { planDate: day, planTime: choice.time, employeeId: of.employeeId, ...shape };
    if (was && standing === 'free') {
      await tx.visitPlan.update({ where: { id: was.id }, data: fields });
      return { id: was.id, made: false };
    }
    const next = of.nextPlan?.trim();
    const made = await tx.visitPlan.create({
      data: {
        ...fields, agencyId: of.agencyId, purpose: of.purpose ?? [],
        note: `Follow-up: ${nextActionLabel(choice.type)}${next ? `. ${next}` : ''}`,
        // the person who saved the report set this follow-up (2026-12-12)
        createdById: actorId ?? null,
      },
      select: { id: true },
    });
    return { id: made.id, made: true };
  }

  private async placeTask(
    tx: Prisma.TransactionClient, row: SellerFollowUp, of: FollowUpOf,
    t: { title: string; day: Date; time: string; planId: string | null; actorId: string; now: Date },
  ): Promise<string | null> {
    if (!of.employeeId) return null; // a task is held by staff
    const fields = {
      title: t.title, dueDate: t.day, dueTime: t.time, assignedToId: of.employeeId, assigneeIds: [of.employeeId],
      agencyId: of.agencyId, visitPlanId: t.planId, tag: 'followup', sourceType: FOLLOW_UP_SOURCE, sourceId: row.id,
      customerName: of.agencyId ? null : of.who,
      // the follow-up has its own ring: without this the "Task Time Reached" job would ring it a second time
      timeRemindedAt: t.now,
      status: 'pending' as TaskStatus, doneAt: null, reason: null, carryCount: 0,
    };
    const mine = row.taskId ? await tx.task.findUnique({ where: { id: row.taskId }, select: { id: true } }) : null;
    // Check-out makes a "Sales follow-up" task of its own. Untouched, it becomes this one.
    const auto = mine || of.type !== 'visit_plan' ? null : await tx.task.findFirst({
      where: { visitPlanId: of.id, type: 'auto', title: 'Sales follow-up', status: 'pending', sourceType: null, privateOwnerId: null }, select: { id: true },
    });
    const keep = mine ?? auto;
    if (keep) {
      await tx.task.update({ where: { id: keep.id }, data: fields });
      return keep.id;
    }
    const made = await tx.task.create({
      data: { ...fields, type: 'auto', createdById: t.actorId, description: of.nextPlan?.trim() || `The follow-up set on the report about ${of.who}.` },
      select: { id: true },
    });
    return made.id;
  }

  /** The Follow-ups list of the agency and of the Tasks page: one line per report, moved and not repeated. */
  private async placeFollowUpTask(
    tx: Prisma.TransactionClient, row: SellerFollowUp, of: FollowUpOf, t: { title: string; day: Date; actorId: string },
  ): Promise<string | null> {
    if (of.type !== 'visit_plan' || !of.agencyId) return null;
    const fields = { title: t.title, dueDate: t.day, assigneeId: of.employeeId, status: 'open', doneAt: null };
    const mine = row.followUpTaskId ? await tx.followUpTask.findUnique({ where: { id: row.followUpTaskId }, select: { id: true } }) : null;
    // a next action saved before this rule left its own open line, titled the old way
    const before = mine ?? await tx.followUpTask.findFirst({
      where: {
        visitPlanId: of.id, status: 'open',
        OR: NEXT_ACTIONS.map((a) => ({ title: `${a.replace(/_/g, ' ')} — ${of.who}` })),
      },
      orderBy: { createdAt: 'desc' }, select: { id: true },
    });
    if (before) {
      await tx.followUpTask.update({ where: { id: before.id }, data: fields });
      return before.id;
    }
    return (await tx.followUpTask.create({ data: { ...fields, agencyId: of.agencyId, visitPlanId: of.id, createdById: t.actorId }, select: { id: true } })).id;
  }

  private changed(planId: string | null, agencyId?: string | null) {
    if (planId) this.realtime.emitChange('visits', { planId });
    this.realtime.emitChange('plans', agencyId ? { agencyId } : {});
    this.realtime.emitChange('tasks', {});
  }

  // ── Keeping it in step ─────────────────────────────────────────────────────

  /**
   * The follow-up activity changed: reported, cancelled, postponed, moved or deleted. Its task and its ring
   * follow. It never fails the action that called it: that is the seller's work, this is tidying up.
   */
  async syncPlan(planId: string, opts: { replacedBy?: string | null } = {}): Promise<void> {
    try {
      const row = await this.prisma.sellerFollowUp.findFirst({ where: { planId } });
      if (!row) return;
      const at = opts.replacedBy ?? planId;
      if (opts.replacedBy) {
        await this.prisma.sellerFollowUp.update({ where: { id: row.id }, data: { planId: at } });
        if (row.taskId) await this.prisma.task.updateMany({ where: { id: row.taskId }, data: { visitPlanId: at } });
      }
      const plan = await this.planOf(this.prisma, at);
      const step = afterPlanChange(row, plan);
      if (step.do === 'done' || step.do === 'cancelled') {
        if (!row.closedAt) await this.close(row, step.do);
      } else if (step.do === 'quiet') {
        await this.prisma.sellerFollowUp.update({ where: { id: row.id }, data: { nextRingAt: null } });
        this.stopRinging(row);
      } else if (step.do === 'move' || row.closedAt) {
        await this.arm(row, step.do === 'move' ? step.dueAt : row.dueAt);
      }
    } catch (e) {
      this.logger.warn(`follow-up of activity ${planId} was not brought up to date: ${describeError(e)}`);
    }
  }

  /** The task was given another day or time: the activity it belongs to moves with it. */
  async moveFromTask(task: { id: string; dueDate?: Date | null; dueTime?: string | null }): Promise<void> {
    try {
      const row = await this.prisma.sellerFollowUp.findFirst({ where: { taskId: task.id } });
      if (!row || !task.dueDate) return;
      const time = task.dueTime || dayAndTime(row.dueAt).time;
      const plan = await this.planOf(this.prisma, row.planId);
      if (row.planId) {
        if (!plan || planStanding(plan) !== 'free') return;
        await this.prisma.visitPlan.update({ where: { id: row.planId }, data: { planDate: task.dueDate, planTime: time } });
        await this.syncPlan(row.planId);
        this.changed(row.planId);
      } else {
        await this.arm(row, dueAtOf(task.dueDate, time));
      }
    } catch (e) {
      this.logger.warn(`follow-up of task ${task.id} was not moved: ${describeError(e)}`);
    }
  }

  /**
   * The report no longer has a follow-up: the visit was deleted, or it now says "no follow-up". An activity
   * nobody has started is cancelled with its task; one that was started is real work and stays.
   */
  async callOff(type: FollowUpOrigin, id: string, reason: string): Promise<void> {
    try {
      const row = await this.rowOf(type, id);
      if (!row || row.closedAt) return;
      const plan = await this.planOf(this.prisma, row.planId);
      if (row.planId && plan && planStanding(plan) === 'worked') return;
      if (plan && planStanding(plan) === 'free') {
        await this.prisma.visitPlan.update({ where: { id: plan.id }, data: { status: 'cancelled', checkinSkippedReason: reason } });
      }
      await this.close(row, 'cancelled', false); // the visit said so itself: its own Next Plan is left as saved
      this.changed(row.planId);
    } catch (e) {
      this.logger.warn(`follow-up of ${type} ${id} was not called off: ${describeError(e)}`);
    }
  }

  /** An office visit keeps its Next Plan in step: the same date and time, and where it has got to. */
  private async tellOrigin(row: SellerFollowUp, data: Prisma.OfficeVisitUpdateManyMutationInput) {
    if (row.originType === 'office_visit') await this.prisma.officeVisit.updateMany({ where: { id: row.originId, deletedAt: null }, data });
  }

  private stopRinging(row: { id: string; userId: string | null }) {
    if (row.userId) this.realtime.emitToUser(row.userId, 'followup:stop', { id: row.id });
  }

  /** A new moment: it can ring again, and its task and its line in Follow-ups get the new day. */
  private async arm(row: SellerFollowUp, dueAt: Date) {
    const { date, time } = dayAndTime(dueAt);
    const day = parseDayUTC(date)!;
    const now = new Date();
    await this.prisma.sellerFollowUp.update({
      where: { id: row.id },
      // moved onto a moment that has passed: it is late, and late is shown, not rung
      data: { dueAt, nextRingAt: dueAt > now ? ringTime(dueAt) : null, ringCount: 0, lastRungAt: null, answeredAt: null, closedAt: null },
    });
    if (row.taskId) {
      const task = await this.prisma.task.findUnique({ where: { id: row.taskId }, select: { status: true } });
      await this.prisma.task.updateMany({
        where: { id: row.taskId },
        data: {
          dueDate: day, dueTime: time, timeRemindedAt: now, carryCount: 0,
          ...(task && isClosing(task.status) ? { status: 'pending' as TaskStatus, doneAt: null, reason: null } : {}),
        },
      });
    }
    if (row.followUpTaskId) await this.prisma.followUpTask.updateMany({ where: { id: row.followUpTaskId }, data: { dueDate: day, status: 'open', doneAt: null } });
    await this.tellOrigin(row, { nextVisitDate: day, nextVisitTime: time, nextPlanStatus: 'planned' });
    this.stopRinging(row);
  }

  /**
   * Close the follow-up a record made, from that record's side: a journey step written up or called off
   * (viewing-journey/). Its task closes with it and the ring stops on every device. Nothing if there is none.
   */
  async closeByOrigin(originType: string, originId: string, how: 'done' | 'cancelled'): Promise<void> {
    const row = await this.prisma.sellerFollowUp.findUnique({ where: { originType_originId: { originType, originId } } });
    if (row && !row.closedAt) await this.close(row, how);
  }

  private async close(row: SellerFollowUp, how: 'done' | 'cancelled', tell = true) {
    const now = new Date();
    await this.prisma.sellerFollowUp.update({ where: { id: row.id }, data: { closedAt: now, nextRingAt: null } });
    const task = row.taskId ? await this.prisma.task.findUnique({ where: { id: row.taskId }, select: { id: true, status: true } }) : null;
    if (task && !isClosing(task.status)) {
      await this.prisma.task.update({
        where: { id: task.id }, data: closeTaskData(how, task, how === 'cancelled' ? 'The follow-up activity was cancelled.' : null),
      });
    }
    // a line of the Follow-ups list has no "cancelled": a called-off one stays for the seller to clear
    if (row.followUpTaskId && how === 'done') {
      await this.prisma.followUpTask.updateMany({ where: { id: row.followUpTaskId, status: 'open' }, data: { status: 'done', doneAt: now } });
    }
    if (tell) await this.tellOrigin(row, { nextPlanStatus: how });
    this.stopRinging(row);
    this.realtime.emitChange('tasks', {});
  }

  // ── Reading it ─────────────────────────────────────────────────────────────

  private async view(rows: SellerFollowUp[], now: Date): Promise<(FollowUpView & { live: boolean; dueAt: Date; ownerId: string | null })[]> {
    const ids = (pick: (r: SellerFollowUp) => string | null) => [...new Set(rows.map(pick).filter((v): v is string => !!v))];
    const planIds = ids((r) => r.planId);
    const taskIds = ids((r) => r.taskId);
    const visitIds = ids((r) => (!r.planId && !r.taskId && r.originType === 'office_visit' ? r.originId : null));
    const plans = planIds.length ? await this.prisma.visitPlan.findMany({ where: { id: { in: planIds } }, select: PLAN_SELECT }) : [];
    const tasks = taskIds.length
      ? await this.prisma.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, status: true, customerName: true, assignedTo: { select: { userId: true, isActive: true } } } })
      : [];
    const visits = visitIds.length ? await this.prisma.officeVisit.findMany({ where: { id: { in: visitIds } }, select: { id: true, customerName: true } }) : [];
    return rows.map((r) => {
      const plan = plans.find((p) => p.id === r.planId) ?? null;
      const task = tasks.find((t) => t.id === r.taskId) ?? null;
      const dueAt = dueOf(r, plan);
      const holder = plan?.employee ?? task?.assignedTo ?? null;
      return {
        id: r.id, action: r.action, label: nextActionLabel(r.action), ...dayAndTime(dueAt), dueAt,
        who: plan?.agency.name ?? task?.customerName ?? visits.find((v) => v.id === r.originId)?.customerName ?? '',
        state: followUpState(r, plan, task, now),
        planId: plan ? r.planId : null, taskId: task ? r.taskId : null, originType: r.originType, originId: r.originId,
        // a seller who left, or an activity handed to somebody else, changes who may be rung
        ownerId: holder ? (holder.isActive ? holder.userId : null) : r.userId,
        live: !(task && isClosing(task.status)) && (!r.planId || planStanding(plan) !== 'gone') && plan?.status !== 'done' && !plan?.report,
      };
    });
  }

  private strip = ({ live: _l, dueAt: _d, ownerId: _o, ...v }: FollowUpView & { live: boolean; dueAt: Date; ownerId: string | null }): FollowUpView => v;

  /** The follow-up a report set (`next`), and the one this record itself is (`of`). Access is the caller's. */
  async forRecord(type: FollowUpOrigin | 'task', id: string, now: Date = new Date()): Promise<{ next: FollowUpView | null; of: FollowUpView | null }> {
    const next = type === 'task' ? null : await this.rowOf(type, id);
    const of = type === 'office_visit' ? null : await this.prisma.sellerFollowUp.findFirst({ where: type === 'task' ? { taskId: id } : { planId: id } });
    const rows = [next, of].filter((r): r is SellerFollowUp => !!r);
    const views = rows.length ? (await this.view(rows, now)).map(this.strip) : [];
    return { next: views.find((v) => v.id === next?.id) ?? null, of: views.find((v) => v.id === of?.id) ?? null };
  }

  // ── Ringing ────────────────────────────────────────────────────────────────

  @Cron('* 8-19 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async followUpRingCron() {
    if (!(await this.gate.isOn('follow_up_ring'))) return;
    await this.ringDue();
  }

  /** Split out so a test can run it. Returns how many phones were rung. */
  async ringDue(now: Date = new Date()): Promise<number> {
    // A step of an after-viewing journey rings here too, and only while its own switch is on as well
    // (viewing-journey/, owner 2026-12-15): turning the journey off stops its rings at once.
    const journeys = await this.gate.isOn(JOURNEY_SWITCH);
    const rows = await this.prisma.sellerFollowUp.findMany({
      where: { nextRingAt: { lte: now }, closedAt: null, answeredAt: null, ...(journeys ? {} : { originType: { not: JOURNEY_ORIGIN } }) },
      orderBy: { nextRingAt: 'asc' }, take: 200,
    });
    if (!rows.length) return 0;
    const views = await this.view(rows, now);
    let rung = 0;
    for (const row of rows) {
      const v = views.find((x) => x.id === row.id)!;
      let step = ringDecision(row, { state: v.state, live: v.live, dueAt: v.dueAt, userId: v.ownerId }, now);
      // Ringing hours (owner, 2027-01-02: "Hold it, ring at 09:00"): a follow-up that falls outside the
      // person's 09:00-18:00 on a working day waits, and rings at 09:00 of their next working day.
      if (step.do === 'ring' && this.ringHours && v.ownerId && !(await this.ringHours.mayRing(v.ownerId, now).catch(() => true))) {
        step = { do: 'wait', nextRingAt: await this.ringHours.nextRingAt(v.ownerId, now) };
      }
      // claimed on the time it was read with: two servers, or an answer given this second, never ring twice
      const claimed = await this.prisma.sellerFollowUp.updateMany({
        where: { id: row.id, nextRingAt: row.nextRingAt, answeredAt: null, closedAt: null },
        data: step.do === 'stop' ? { nextRingAt: null }
          : step.do === 'wait' ? { nextRingAt: step.nextRingAt }
            : { nextRingAt: step.nextRingAt, ringCount: step.ringCount, lastRungAt: now, userId: v.ownerId },
      });
      if (step.do !== 'ring' || !claimed.count) continue;
      await this.ring(v, v.ownerId!, !row.lastRungAt).catch((e) => this.logger.warn(`ring of follow-up ${row.id}: ${describeError(e)}`));
      rung++;
    }
    return rung;
  }

  private call(v: FollowUpView, seconds: number) {
    const link = v.planId ? `/visits/${v.planId}` : v.taskId ? taskLink(v.taskId) : `/record-chat/${v.originType}/${v.originId}`;
    return { id: v.id, label: v.label, who: v.who, time: v.time, date: v.date, seconds, link };
  }

  private async ring(v: FollowUpView, userId: string, first: boolean) {
    const c = this.call(v, RING.seconds);
    const title = `Follow up now: ${v.who || v.label}`;
    const body = `${v.label}, set for ${v.time}. Answer, or choose Later.`;
    const push = { tag: `follow-up-${v.id}`, ring: 'call' as const };
    // the bell gets one entry; every ring after it is the phone only, so six rings are not six entries
    if (first) await this.notif.createInAppFor('follow_up_ring', userId, title, body, RING_TYPE, c.link, push);
    else await this.push.sendToUser(userId, { title, body, link: c.link, requireInteraction: true, ...push });
    if (await this.gate.channelOn('in_app')) this.realtime.emitToUser(userId, 'followup:ring', c);
  }

  /** What is ringing for this person now: a page opened in the middle of a ring, or from the push. */
  async ringing(userId: string, now: Date = new Date()) {
    const rows = await this.prisma.sellerFollowUp.findMany({
      where: { userId, closedAt: null, answeredAt: null, lastRungAt: { gte: new Date(now.getTime() - RING.againMinutes * 60_000) } }, take: 20,
    });
    const on = rows.filter((r) => ringingNow(r, now));
    if (!on.length) return [];
    return (await this.view(on, now)).filter((v) => v.live).map((v) => this.call(v, ringingNow(on.find((r) => r.id === v.id)!, now)!.seconds));
  }

  private async mine(userId: string, id: string) {
    const row = await this.prisma.sellerFollowUp.findFirst({ where: { id, userId } });
    if (!row) throw new NotFoundException('Follow-up not found');
    return row;
  }

  /** Answered: it never rings again, on any device. The follow-up itself stays open until its report. */
  async answer(userId: string, id: string, now: Date = new Date()) {
    const row = await this.mine(userId, id);
    await this.prisma.sellerFollowUp.updateMany({
      where: { id, userId, answeredAt: null },
      data: { answeredAt: now, nextRingAt: null, ...(row.planId || row.taskId ? {} : { closedAt: now }) },
    });
    this.stopRinging(row);
    return { link: this.call((await this.view([row], now))[0], 0).link };
  }

  async later(userId: string, id: string, minutes: unknown, now: Date = new Date()) {
    const at = laterAt(minutes, now);
    if (!at) throw new BadRequestException('Choose 10 minutes, 30 minutes or 1 hour.');
    const row = await this.mine(userId, id);
    await this.prisma.sellerFollowUp.updateMany({ where: { id, userId, answeredAt: null, closedAt: null }, data: { nextRingAt: at, ringCount: 0 } });
    this.stopRinging(row);
    return { nextRingAt: at };
  }
}
