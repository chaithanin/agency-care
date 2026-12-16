import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordAudit } from '../audit/audit-record';
import { TRAINING_COURSE_ENTITY, TrainingTestService } from './training-test.service';
import {
  STAGES_PER_COURSE_MAX, STAGE_DESCRIPTION_MAX, StageStatus, isStageStatus, stageTitleProblem, standing,
} from './training-stages.rules';

type Actor = ReturnType<TrainingTestService['actorOf']>;
const STAGE_SELECT = { id: true, courseId: true, title: true, description: true, sortOrder: true } as const;
const describeText = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, STAGE_DESCRIPTION_MAX) : null);

/**
 * Training stages (owner, 2026-12-15, #30): the steps of a course, and each person's progress through
 * them. The course, who may write it and who is on it are the Training & Test module's own
 * (training-test.service.ts): stages are written and marked by the people who own the content, and a
 * learner reads their own. Rules: training-stages.rules.ts.
 */
@Injectable()
export class TrainingStagesService {
  constructor(
    private prisma: PrismaService,
    private courses: TrainingTestService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  private async course(courseId: string) {
    const c = await this.prisma.trainingCourse.findUnique({ where: { id: courseId }, select: { id: true, title: true } });
    if (!c) throw new NotFoundException('Course not found');
    return c;
  }

  private activeStages(courseId: string) {
    return this.prisma.trainingStage.findMany({ where: { courseId, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: STAGE_SELECT });
  }

  /** A course's stages, in order, with where the person asking stands on each. Open to every learner. */
  async stages(actor: Actor, courseId: string) {
    await this.course(courseId);
    const stages = await this.activeStages(courseId);
    const mine = actor.employeeId && stages.length
      ? await this.prisma.trainingStageProgress.findMany({ where: { courseId, employeeId: actor.employeeId }, select: { stageId: true, status: true, completedAt: true, note: true } })
      : [];
    const by = new Map(mine.map((m) => [m.stageId, m]));
    return {
      stages: stages.map((s) => ({ ...s, status: by.get(s.id)?.status ?? 'not_started', completedAt: by.get(s.id)?.completedAt ?? null, note: by.get(s.id)?.note ?? null })),
      standing: standing(stages, mine),
    };
  }

  async addStage(actor: Actor, courseId: string, dto: { title?: string; description?: string }) {
    await this.courses.assertContentOwner(actor, 'change the stages of a course');
    const course = await this.course(courseId);
    const why = stageTitleProblem(dto?.title);
    if (why) throw new BadRequestException(why);
    const stages = await this.activeStages(courseId);
    if (stages.length >= STAGES_PER_COURSE_MAX) throw new BadRequestException(`A course has at most ${STAGES_PER_COURSE_MAX} stages`);
    const created = await this.prisma.trainingStage.create({
      data: {
        courseId, title: String(dto.title).trim(), description: describeText(dto.description),
        sortOrder: stages.length ? Math.max(...stages.map((s) => s.sortOrder)) + 1 : 0, createdById: actor.userId,
      },
      select: STAGE_SELECT,
    });
    recordAudit(this.audit, actor.userId, 'update', TRAINING_COURSE_ENTITY, courseId, { title: course.title, changes: ['stages'], note: `added the stage "${created.title}"` });
    return created;
  }

  /** Rename a stage, or take it off the course (`isActive: false`) - what people finished on it stays. */
  async updateStage(actor: Actor, stageId: string, dto: { title?: string; description?: string; isActive?: boolean }) {
    await this.courses.assertContentOwner(actor, 'change the stages of a course');
    const stage = await this.prisma.trainingStage.findUnique({ where: { id: stageId }, select: { ...STAGE_SELECT, isActive: true } });
    if (!stage) throw new NotFoundException('Stage not found');
    if (dto?.title !== undefined) {
      const why = stageTitleProblem(dto.title);
      if (why) throw new BadRequestException(why);
    }
    const data = {
      ...(dto?.title !== undefined ? { title: String(dto.title).trim() } : {}),
      ...(dto?.description !== undefined ? { description: describeText(dto.description) } : {}),
      ...(typeof dto?.isActive === 'boolean' ? { isActive: dto.isActive } : {}),
    };
    if (!Object.keys(data).length) throw new BadRequestException('Nothing to change');
    const saved = await this.prisma.trainingStage.update({ where: { id: stageId }, data, select: STAGE_SELECT });
    const note = data.isActive === false ? `took the stage "${stage.title}" off the course` : `changed the stage "${saved.title}"`;
    recordAudit(this.audit, actor.userId, 'update', TRAINING_COURSE_ENTITY, stage.courseId, { changes: ['stages'], note });
    return saved;
  }

  /** The stages in a new order: every current stage of the course, each once. */
  async reorder(actor: Actor, courseId: string, ids: unknown) {
    await this.courses.assertContentOwner(actor, 'change the stages of a course');
    await this.course(courseId);
    const stages = await this.activeStages(courseId);
    const order = Array.isArray(ids) ? ids.map(String) : [];
    const same = order.length === stages.length && new Set(order).size === order.length && stages.every((s) => order.includes(s.id));
    if (!same) throw new BadRequestException('Send every stage of the course once, in the new order');
    await this.prisma.$transaction(order.map((id, i) => this.prisma.trainingStage.update({ where: { id }, data: { sortOrder: i } })));
    recordAudit(this.audit, actor.userId, 'update', TRAINING_COURSE_ENTITY, courseId, { changes: ['stages'], note: 'changed the order of the stages' });
    return this.activeStages(courseId);
  }

  /**
   * Everybody's progress on a course: the people it was given to, and anybody already marked on one
   * of its stages. For the people who own the content - the same people who read who passed it.
   */
  async progress(actor: Actor, courseId: string) {
    await this.courses.assertContentOwner(actor, 'see where people are in a course');
    await this.course(courseId);
    const [stages, assigned, marks] = await Promise.all([
      this.activeStages(courseId),
      this.prisma.trainingAssignment.findMany({ where: { courseId }, select: { employeeId: true } }),
      this.prisma.trainingStageProgress.findMany({ where: { courseId }, select: { stageId: true, employeeId: true, status: true, completedAt: true } }),
    ]);
    const ids = [...new Set([...assigned.map((a) => a.employeeId), ...marks.map((m) => m.employeeId)])];
    const people = ids.length
      ? await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, code: true, team: { select: { name: true } } } })
      : [];
    const rows = people.map((p) => {
      const mine = marks.filter((m) => m.employeeId === p.id);
      const at = standing(stages, mine);
      return {
        employeeId: p.id, name: p.name, code: p.code, team: p.team?.name ?? null,
        marks: Object.fromEntries(mine.map((m) => [m.stageId, { status: m.status, completedAt: m.completedAt }])),
        done: at.done, total: at.total, current: at.current?.title ?? null, finished: at.finished,
      };
    }).sort((a, b) => Number(a.finished) - Number(b.finished) || a.done - b.done || a.name.localeCompare(b.name));
    return { stages, rows };
  }

  /** Mark one person on one stage. Not started removes the mark. */
  async mark(actor: Actor, stageId: string, dto: { employeeId?: string; status?: string; note?: string }) {
    await this.courses.assertContentOwner(actor, 'mark where people are in a course');
    if (!isStageStatus(dto?.status)) throw new BadRequestException('Choose not started, in progress or done');
    if (!dto.employeeId) throw new BadRequestException('Choose the person');
    const status: StageStatus = dto.status;
    const stage = await this.prisma.trainingStage.findUnique({ where: { id: stageId }, select: { id: true, courseId: true, title: true, isActive: true } });
    if (!stage || !stage.isActive) throw new NotFoundException('Stage not found');
    const person = await this.prisma.employee.findUnique({ where: { id: dto.employeeId }, select: { id: true, name: true } });
    if (!person) throw new NotFoundException('Employee not found');
    const key = { stageId_employeeId: { stageId, employeeId: person.id } };
    let saved: unknown = null;
    if (status === 'not_started') {
      await this.prisma.trainingStageProgress.deleteMany({ where: { stageId, employeeId: person.id } });
    } else {
      const now = new Date();
      const note = describeText(dto.note);
      saved = await this.prisma.trainingStageProgress.upsert({
        where: key,
        create: { stageId, courseId: stage.courseId, employeeId: person.id, status, note, startedAt: now, completedAt: status === 'done' ? now : null, updatedById: actor.userId },
        update: { status, ...(dto.note !== undefined ? { note } : {}), completedAt: status === 'done' ? now : null, updatedById: actor.userId },
      });
    }
    recordAudit(this.audit, actor.userId, 'update', TRAINING_COURSE_ENTITY, stage.courseId, {
      changes: ['stage progress'], after: { employeeId: person.id, stage: stage.title, status },
      note: `${person.name}: "${stage.title}" ${status.replace('_', ' ')}`,
    });
    return saved ?? { stageId, employeeId: person.id, status };
  }

  /** The person asking: every course they are on that has stages, and where they stand on each. */
  async mine(actor: Actor) {
    if (!actor.employeeId) return [];
    const [assigned, marks] = await Promise.all([
      this.prisma.trainingAssignment.findMany({ where: { employeeId: actor.employeeId }, select: { courseId: true } }),
      this.prisma.trainingStageProgress.findMany({ where: { employeeId: actor.employeeId }, select: { courseId: true, stageId: true, status: true } }),
    ]);
    const courseIds = [...new Set([...assigned.map((a) => a.courseId), ...marks.map((m) => m.courseId)])];
    if (!courseIds.length) return [];
    const [courses, stages] = await Promise.all([
      this.prisma.trainingCourse.findMany({ where: { id: { in: courseIds }, isActive: true }, select: { id: true, title: true } }),
      this.prisma.trainingStage.findMany({ where: { courseId: { in: courseIds }, isActive: true }, select: STAGE_SELECT }),
    ]);
    return courses
      .map((c) => {
        const at = standing(stages.filter((s) => s.courseId === c.id), marks.filter((m) => m.courseId === c.id));
        return { courseId: c.id, title: c.title, done: at.done, total: at.total, current: at.current?.title ?? null, finished: at.finished };
      })
      .filter((c) => c.total > 0)
      .sort((a, b) => Number(a.finished) - Number(b.finished) || a.title.localeCompare(b.title));
  }
}
