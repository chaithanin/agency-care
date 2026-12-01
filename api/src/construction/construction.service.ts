import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditSnapshot, recordAudit } from '../audit/audit-changes';
import { checkLinks, groupByMonth, linkError } from './drive-link.rules';
import {
  Frequency, ReviewStatus, canTransition, daysLate, displayStatus, isFrequency, nextDueDate,
} from './construction.rules';
import { OutboxService } from '../notification-outbox/outbox.service';
import { recipients, refKey } from '../notification-outbox/emit.rules';

interface Actor { userId: string; role?: string }
const isManager = (a: Actor) => ['super_admin', 'admin', 'manager'].includes(a.role ?? '');

/** Audit entity names for the History drawer on /construction (owner, 2026-12-01). */
export const CONSTRUCTION_SCHEDULE_ENTITY = 'construction_schedule';
export const CONSTRUCTION_ROUND_ENTITY = 'construction_round';
const SCHEDULE_FIELDS = ['project', 'frequency', 'deadlineTime', 'responsibleId', 'approverId', 'remindBeforeDays', 'remindAfterDays', 'isActive', 'note'];

@Injectable()
export class ConstructionService {
  constructor(
    private prisma: PrismaService,
    private outbox: OutboxService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  actorOf(user: { id: string; role?: string }): Actor {
    return { userId: user.id, role: user.role };
  }

  // ── schedules (admin configures) ─────────────────────────────
  async listSchedules() {
    const rows = await this.prisma.constructionSchedule.findMany({ orderBy: [{ isActive: 'desc' }, { project: 'asc' }] });
    const counts = await this.prisma.constructionRound.groupBy({ by: ['scheduleId'], _count: { _all: true } });
    const cMap = new Map(counts.map((c) => [c.scheduleId, c._count._all]));
    return rows.map((r) => ({ ...r, rounds: cMap.get(r.id) ?? 0 }));
  }

  async createSchedule(actor: Actor, dto: { project: string; frequency: string; deadlineTime?: string; responsibleId?: string; approverId?: string; remindBeforeDays?: number; remindAfterDays?: number; firstDueDate: string; note?: string }) {
    if (!isManager(actor)) throw new ForbiddenException('Only an admin or manager can configure construction schedules');
    if (!dto.project?.trim()) throw new BadRequestException('Project is required');
    if (!isFrequency(dto.frequency)) throw new BadRequestException('Unknown frequency');
    if (!dto.firstDueDate) throw new BadRequestException('The first due date is required');
    const schedule = await this.prisma.constructionSchedule.create({
      data: {
        project: dto.project.trim(), frequency: dto.frequency as Frequency,
        deadlineTime: dto.deadlineTime || '17:00',
        responsibleId: dto.responsibleId || null, approverId: dto.approverId || null,
        remindBeforeDays: dto.remindBeforeDays ?? 2, remindAfterDays: dto.remindAfterDays ?? 1,
        note: dto.note?.trim() || null, createdById: actor.userId,
      },
    });
    // create the first round; subsequent ones are generated on demand from frequency
    await this.prisma.constructionRound.create({ data: { scheduleId: schedule.id, dueDate: new Date(dto.firstDueDate) } });
    recordAudit(this.audit, actor.userId, 'create', CONSTRUCTION_SCHEDULE_ENTITY, schedule.id, {
      after: { name: schedule.project, ...auditSnapshot(schedule, ['frequency', 'deadlineTime']), firstDueDate: dto.firstDueDate },
    });
    return schedule;
  }

  async updateSchedule(actor: Actor, id: string, dto: Partial<{ project: string; frequency: string; deadlineTime: string; responsibleId: string; approverId: string; remindBeforeDays: number; remindAfterDays: number; isActive: boolean; note: string }>) {
    if (!isManager(actor)) throw new ForbiddenException('Only an admin or manager can edit construction schedules');
    const cur = await this.prisma.constructionSchedule.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Schedule not found');
    if (dto.frequency !== undefined && !isFrequency(dto.frequency)) throw new BadRequestException('Unknown frequency');
    const updated = await this.prisma.constructionSchedule.update({
      where: { id },
      data: {
        ...(dto.project !== undefined ? { project: dto.project.trim() } : {}),
        ...(dto.frequency !== undefined ? { frequency: dto.frequency } : {}),
        ...(dto.deadlineTime !== undefined ? { deadlineTime: dto.deadlineTime } : {}),
        ...(dto.responsibleId !== undefined ? { responsibleId: dto.responsibleId || null } : {}),
        ...(dto.approverId !== undefined ? { approverId: dto.approverId || null } : {}),
        ...(dto.remindBeforeDays !== undefined ? { remindBeforeDays: dto.remindBeforeDays } : {}),
        ...(dto.remindAfterDays !== undefined ? { remindAfterDays: dto.remindAfterDays } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.note !== undefined ? { note: dto.note.trim() || null } : {}),
      },
    });
    const changes = auditChanges(cur as never, updated as never, SCHEDULE_FIELDS, { name: updated.project });
    if (changes.changes.length) recordAudit(this.audit, actor.userId, 'update', CONSTRUCTION_SCHEDULE_ENTITY, id, changes);
    return updated;
  }

  /** Generate the next round from the last round's due date + frequency (date editable after). */
  async generateNextRound(actor: Actor, scheduleId: string, overrideDueDate?: string) {
    if (!isManager(actor)) throw new ForbiddenException('Only an admin or manager can add rounds');
    const schedule = await this.prisma.constructionSchedule.findUnique({ where: { id: scheduleId } });
    if (!schedule) throw new NotFoundException('Schedule not found');
    const last = await this.prisma.constructionRound.findFirst({ where: { scheduleId }, orderBy: { dueDate: 'desc' } });
    const base = last?.dueDate ?? new Date();
    const due = overrideDueDate ? new Date(overrideDueDate) : nextDueDate(base, schedule.frequency as Frequency);
    const round = await this.prisma.constructionRound.create({ data: { scheduleId, dueDate: due } });
    recordAudit(this.audit, actor.userId, 'create', CONSTRUCTION_ROUND_ENTITY, round.id, {
      after: { name: schedule.project, dueDate: due.toISOString(), scheduleId },
    });
    return round;
  }

  async setRoundDueDate(actor: Actor, roundId: string, dueDate: string) {
    if (!isManager(actor)) throw new ForbiddenException('Only an admin or manager can move a round');
    if (!dueDate) throw new BadRequestException('A due date is required');
    const before = await this.prisma.constructionRound.findUnique({ where: { id: roundId }, include: { schedule: { select: { project: true } } } });
    const updated = await this.prisma.constructionRound.update({ where: { id: roundId }, data: { dueDate: new Date(dueDate) } });
    const changes = auditChanges(before as never, updated as never, ['dueDate'], { name: before?.schedule?.project });
    if (changes.changes.length) recordAudit(this.audit, actor.userId, 'update', CONSTRUCTION_ROUND_ENTITY, roundId, changes);
    return updated;
  }

  // ── rounds (responsible submits, approver reviews) ───────────
  async rounds(scheduleId: string) {
    const [schedule, rounds] = await Promise.all([
      this.prisma.constructionSchedule.findUnique({ where: { id: scheduleId } }),
      this.prisma.constructionRound.findMany({ where: { scheduleId }, orderBy: { dueDate: 'desc' }, include: { items: true } }),
    ]);
    if (!schedule) throw new NotFoundException('Schedule not found');
    const now = new Date();
    return {
      schedule,
      rounds: rounds.map((r) => ({
        ...r,
        status: displayStatus(r.reviewStatus as ReviewStatus, r.dueDate, schedule.deadlineTime, now),
      })),
    };
  }

  async addItem(actor: Actor, roundId: string, dto: { content: string; photos?: { url: string; name?: string }[]; progressPct?: number }) {
    /**
     * AC-05 - a link that cannot be used is refused now, with what is wrong with it.
     *
     * The alternative is storing it and rendering it like any other link: nobody finds out until
     * they click it, months later, looking for the photos of a month that has already been signed
     * off. Every bad entry is named so one save fixes them all.
     */
    const checked = checkLinks(dto.photos);
    const problem = linkError(checked);
    if (problem) throw new BadRequestException(problem);
    const round = await this.prisma.constructionRound.findUnique({ where: { id: roundId } });
    if (!round) throw new NotFoundException('Round not found');
    if (round.reviewStatus === 'approved') throw new BadRequestException('This round is approved and can no longer be edited');
    if (!dto.content?.trim()) throw new BadRequestException('Content is required');
    const item = await this.prisma.constructionRoundItem.create({
      data: { roundId, content: dto.content.trim(), photos: (dto.photos ?? []) as never, progressPct: Math.max(0, Math.min(100, dto.progressPct ?? 0)) },
    });
    // The update is recorded against its round; the text and the photo links are not copied.
    recordAudit(this.audit, actor.userId, 'update', CONSTRUCTION_ROUND_ENTITY, roundId, {
      note: 'added an update', after: { progressPct: item.progressPct, photos: (dto.photos ?? []).length },
    });
    return item;
  }

  /** Submit a round — allowed even after the deadline (not locked); days-late is recorded. */
  /**
   * A project's construction updates, grouped by the month they were due (AC-05).
   *
   * Reads every round of every schedule for the project, because a project can have more than one
   * schedule over its life and the history is about the project, not about a schedule.
   *
   * Nothing is merged: each round and each update keeps its own row, which is what "adding a new
   * month's record does not overwrite earlier records" means on the read side.
   */
  async history(project: string) {
    const name = String(project ?? '').trim();
    if (!name) throw new BadRequestException('Which project?');
    const schedules = await this.prisma.constructionSchedule.findMany({
      where: { project: name },
      select: { id: true, frequency: true, isActive: true },
    });
    if (!schedules.length) {
      return { project: name, months: [], totals: { rounds: 0, updates: 0, links: 0, unusableLinks: 0 }, schedules: [] };
    }
    const rounds = await this.prisma.constructionRound.findMany({
      where: { scheduleId: { in: schedules.map((x) => x.id) } },
      orderBy: { dueDate: 'desc' },
      select: {
        id: true, dueDate: true, reviewStatus: true, submittedAt: true, note: true,
        items: { select: { id: true, content: true, progressPct: true, photos: true }, orderBy: { createdAt: 'asc' } },
      },
      take: 500,
    });
    const months = groupByMonth(rounds as never);
    return {
      project: name,
      months,
      totals: {
        rounds: rounds.length,
        updates: months.reduce((n, m) => n + m.updates, 0),
        links: months.reduce((n, m) => n + m.links, 0),
        // Surfaced on purpose: a link stored before this check existed can still be unusable, and
        // the page says so rather than offering it as if it worked.
        unusableLinks: months.reduce((n, m) => n + m.unusableLinks, 0),
      },
      schedules,
    };
  }

  async submit(actor: Actor, roundId: string) {
    const round = await this.prisma.constructionRound.findUnique({ where: { id: roundId }, include: { schedule: true } });
    if (!round) throw new NotFoundException('Round not found');
    const t = canTransition(round.reviewStatus as ReviewStatus, 'submitted');
    if (!t.ok) throw new BadRequestException(t.error);
    const now = new Date();
    const updated = await this.prisma.constructionRound.update({
      where: { id: roundId },
      data: {
        reviewStatus: 'submitted', submittedAt: now, submittedById: actor.userId,
        daysLate: daysLate(round.dueDate, round.schedule.deadlineTime, now),
      },
    });
    recordAudit(this.audit, actor.userId, 'update', CONSTRUCTION_ROUND_ENTITY, roundId, {
      changes: ['reviewStatus'], before: { reviewStatus: round.reviewStatus },
      after: { name: round.schedule.project, reviewStatus: 'submitted', daysLate: updated.daysLate ?? 0 },
    });
    // module 8 — the approver (managers if none); a resubmission after a bounce is a new occurrence
    const approvers = round.schedule.approverId ? [round.schedule.approverId] : await this.outbox.managerUserIds();
    await this.outbox.emit('construction_submitted', recipients(approvers, actor.userId), {
      refId: refKey(roundId, 'submitted', now.getTime()), link: '/construction',
      title: `Construction update submitted: ${round.schedule.project}`,
      body: `Round due ${fmtDate(round.dueDate)}${updated.daysLate ? ` · ${updated.daysLate} day(s) late` : ''} is ready for review.`,
    }).catch(() => 0);
    return updated;
  }

  /** Approver moves submitted → under_review → approved, or bounces back to pending. */
  async review(actor: Actor, roundId: string, to: ReviewStatus, note?: string) {
    const round = await this.prisma.constructionRound.findUnique({ where: { id: roundId } });
    if (!round) throw new NotFoundException('Round not found');
    if (!isManager(actor)) throw new ForbiddenException('Only an admin or manager can review a round');
    const t = canTransition(round.reviewStatus as ReviewStatus, to);
    if (!t.ok) throw new BadRequestException(t.error);
    const updated = await this.prisma.constructionRound.update({
      where: { id: roundId },
      data: {
        reviewStatus: to,
        reviewedAt: to === 'under_review' || to === 'approved' ? new Date() : undefined,
        approvedById: to === 'approved' ? actor.userId : undefined,
        note: note?.trim() || undefined,
        // bounced back to pending clears the submission so it can be resubmitted
        ...(to === 'pending' ? { submittedAt: null, submittedById: null } : {}),
      },
    });
    recordAudit(this.audit, actor.userId, to === 'approved' ? 'approve' : 'update', CONSTRUCTION_ROUND_ENTITY, roundId, {
      changes: ['reviewStatus'], before: { reviewStatus: round.reviewStatus }, after: { reviewStatus: to },
      ...(note?.trim() && note.trim().length <= 120 ? { note: note.trim() } : {}),
    });
    if (to === 'approved') {
      // module 8 — the responsible person and whoever submitted the round
      const schedule = await this.prisma.constructionSchedule.findUnique({ where: { id: round.scheduleId }, select: { project: true, responsibleId: true } });
      const owners = [round.submittedById, ...(await this.outbox.userIdsForEmployees([schedule?.responsibleId]))];
      await this.outbox.emit('construction_approved', recipients(owners, actor.userId), {
        refId: refKey(roundId, 'approved'), link: '/construction',
        title: `Construction update approved: ${schedule?.project ?? ''}`,
        body: `Round due ${fmtDate(round.dueDate)} was approved.`,
      }).catch(() => 0);
    }
    return updated;
  }
}

function fmtDate(d: Date): string {
  return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
