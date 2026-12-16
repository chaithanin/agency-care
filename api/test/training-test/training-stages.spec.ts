import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { isStageStatus, stageTitleProblem, standing, STAGES_PER_COURSE_MAX } from '../../src/training-test/training-stages.rules';
import { TrainingStagesService } from '../../src/training-test/training-stages.service';
import { TrainingTestController } from '../../src/training-test/training-test.controller';

/**
 * Training stages (owner, 2026-12-15, #30): the steps of a course, and each person's progress through
 * them. Written and marked by whoever owns the course content; a learner reads their own.
 */
const src = (p: string) => readFileSync(join(__dirname, '../../..', p), 'utf8');

describe('the rules', () => {
  it('a stage needs a name; three statuses', () => {
    expect([stageTitleProblem(''), stageTitleProblem('  '), stageTitleProblem(3), stageTitleProblem('x'.repeat(201))].every(Boolean)).toBe(true);
    expect(stageTitleProblem(' Product knowledge ')).toBeNull();
    expect(['not_started', 'in_progress', 'done', 'passed', null].map(isStageStatus)).toEqual([true, true, true, false, false]);
  });

  it('where a person stands: how many done, and the first in order not done', () => {
    const S = [{ id: 'b', title: 'B', sortOrder: 1 }, { id: 'a', title: 'A', sortOrder: 0 }, { id: 'c', title: 'C', sortOrder: 2 }];
    expect(standing(S, [])).toMatchObject({ done: 0, total: 3, current: { id: 'a' }, finished: false });
    expect(standing(S, [{ stageId: 'a', status: 'done' }, { stageId: 'b', status: 'in_progress' }])).toMatchObject({ done: 1, current: { id: 'b' } });
    expect(standing(S, S.map((s) => ({ stageId: s.id, status: 'done' })))).toMatchObject({ done: 3, current: null, finished: true });
    // a mark on a stage taken off the course is not counted
    expect(standing(S, [{ stageId: 'gone', status: 'done' }]).done).toBe(0);
    expect(standing([], []).finished).toBe(false);
  });
});

type Row = Record<string, any>;
function world() {
  const stages: Row[] = [];
  const progress: Row[] = [];
  let n = 0;
  const pick = (r: Row, select?: Row) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, r[k]])) : r);
  const fits = (r: Row, w: Row = {}) => Object.entries(w).every(([k, v]) => (v && typeof v === 'object' && 'in' in v ? v.in.includes(r[k]) : r[k] === v));
  const prisma: Row = {
    trainingCourse: {
      findUnique: async (a: Row) => (a.where.id === 'c1' ? { id: 'c1', title: 'Sales basics' } : null),
      findMany: async (a: Row) => [{ id: 'c1', title: 'Sales basics', isActive: true }].filter((c) => fits(c, { id: a.where.id })),
    },
    trainingStage: {
      findMany: async (a: Row) => stages.filter((s) => fits(s, a.where)).sort((x, y) => x.sortOrder - y.sortOrder).map((s) => pick(s, a.select)),
      findUnique: async (a: Row) => { const s = stages.find((x) => x.id === a.where.id); return s ? pick(s, a.select) : null; },
      create: async (a: Row) => { const s = { id: `s${++n}`, isActive: true, createdAt: new Date(), ...a.data }; stages.push(s); return pick(s, a.select); },
      update: async (a: Row) => { const s = stages.find((x) => x.id === a.where.id)!; Object.assign(s, a.data); return pick(s, a.select); },
    },
    trainingStageProgress: {
      findMany: async (a: Row) => progress.filter((p) => fits(p, a.where)).map((p) => pick(p, a.select)),
      upsert: async (a: Row) => {
        const k = a.where.stageId_employeeId;
        const p = progress.find((x) => x.stageId === k.stageId && x.employeeId === k.employeeId);
        if (p) { Object.assign(p, a.update); return p; }
        const row = { id: `p${++n}`, ...a.create };
        progress.push(row);
        return row;
      },
      deleteMany: async (a: Row) => { for (let i = progress.length - 1; i >= 0; i--) if (fits(progress[i], a.where)) progress.splice(i, 1); },
    },
    trainingAssignment: { findMany: async (a: Row) => [{ courseId: 'c1', employeeId: 'e-ann' }, { courseId: 'c1', employeeId: 'e-ben' }].filter((x) => fits(x, a.where)) },
    employee: {
      findUnique: async (a: Row) => (['e-ann', 'e-ben', 'e-cat'].includes(a.where.id) ? { id: a.where.id, name: a.where.id.slice(2) } : null),
      findMany: async (a: Row) => a.where.id.in.map((id: string) => ({ id, name: id.slice(2), code: id.toUpperCase(), team: null })),
    },
  };
  prisma.$transaction = async (ops: Promise<unknown>[]) => Promise.all(ops);
  const courses = {
    assertContentOwner: async (actor: Row) => { if (actor.role !== 'manager') throw new ForbiddenException('Only the people who own the training content can do that'); },
  };
  const audit: Row[] = [];
  const svc = new TrainingStagesService(prisma as never, courses as never, { log: async (...a: unknown[]) => { audit.push(a); } } as never);
  return { svc, stages, progress, audit };
}
const BOSS = { userId: 'u-boss', role: 'manager', employeeId: 'e-boss' };
const ANN = { userId: 'u-ann', role: 'sales', employeeId: 'e-ann' };

describe('TrainingStagesService', () => {
  it('only the content owners write the stages; in order; at most 30', async () => {
    const { svc, stages } = world();
    await expect(svc.addStage(ANN, 'c1', { title: 'One' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.addStage(BOSS, 'nope', { title: 'One' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.addStage(BOSS, 'c1', { title: ' ' })).rejects.toBeInstanceOf(BadRequestException);
    await svc.addStage(BOSS, 'c1', { title: 'One' });
    await svc.addStage(BOSS, 'c1', { title: 'Two', description: 'Shadow a closer' });
    expect(stages.map((s) => [s.title, s.sortOrder])).toEqual([['One', 0], ['Two', 1]]);
    while (stages.length < STAGES_PER_COURSE_MAX) stages.push({ id: `x${stages.length}`, courseId: 'c1', title: 'x', sortOrder: stages.length, isActive: true });
    await expect(svc.addStage(BOSS, 'c1', { title: 'Too many' })).rejects.toThrow('at most');
  });

  it('a stage taken off is not shown or counted, and what people did on it stays', async () => {
    const { svc, progress } = world();
    const a = await svc.addStage(BOSS, 'c1', { title: 'A' });
    const b = await svc.addStage(BOSS, 'c1', { title: 'B' });
    await svc.mark(BOSS, a.id, { employeeId: 'e-ann', status: 'done' });
    await svc.updateStage(BOSS, a.id, { isActive: false });
    expect(progress).toHaveLength(1);
    const mine = await svc.stages(ANN, 'c1');
    expect(mine.stages.map((s) => s.id)).toEqual([b.id]);
    expect(mine.standing).toMatchObject({ done: 0, total: 1 });
    await expect(svc.updateStage(BOSS, b.id, {})).rejects.toThrow('Nothing to change');
    await expect(svc.updateStage(ANN, b.id, { title: 'Mine' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('reorders only with every current stage once', async () => {
    const { svc } = world();
    const a = await svc.addStage(BOSS, 'c1', { title: 'A' });
    const b = await svc.addStage(BOSS, 'c1', { title: 'B' });
    await expect(svc.reorder(BOSS, 'c1', [a.id])).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.reorder(BOSS, 'c1', [a.id, a.id])).rejects.toBeInstanceOf(BadRequestException);
    expect((await svc.reorder(BOSS, 'c1', [b.id, a.id])).map((s) => s.title)).toEqual(['B', 'A']);
  });

  it('marks a person on a stage; done keeps the day; not started takes the mark away', async () => {
    const { svc, progress, audit } = world();
    const a = await svc.addStage(BOSS, 'c1', { title: 'A' });
    await expect(svc.mark(ANN, a.id, { employeeId: 'e-ann', status: 'done' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.mark(BOSS, a.id, { employeeId: 'e-ann', status: 'passed' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.mark(BOSS, a.id, { employeeId: 'e-nobody', status: 'done' })).rejects.toBeInstanceOf(NotFoundException);
    await svc.mark(BOSS, a.id, { employeeId: 'e-ann', status: 'in_progress' });
    expect(progress[0]).toMatchObject({ status: 'in_progress', completedAt: null, courseId: 'c1', updatedById: 'u-boss' });
    await svc.mark(BOSS, a.id, { employeeId: 'e-ann', status: 'done' });
    expect(progress).toHaveLength(1);
    expect(progress[0].completedAt).toBeInstanceOf(Date);
    await svc.mark(BOSS, a.id, { employeeId: 'e-ann', status: 'not_started' });
    expect(progress).toHaveLength(0);
    expect(audit.length).toBeGreaterThan(0);
  });

  it('everybody on the course, and where they are - for the owners only', async () => {
    const { svc } = world();
    const a = await svc.addStage(BOSS, 'c1', { title: 'A' });
    const b = await svc.addStage(BOSS, 'c1', { title: 'B' });
    await svc.mark(BOSS, a.id, { employeeId: 'e-ann', status: 'done' });
    await svc.mark(BOSS, b.id, { employeeId: 'e-ann', status: 'done' });
    await svc.mark(BOSS, a.id, { employeeId: 'e-cat', status: 'in_progress' }); // marked, though not assigned
    await expect(svc.progress(ANN, 'c1')).rejects.toBeInstanceOf(ForbiddenException);
    const p = await svc.progress(BOSS, 'c1');
    expect(p.rows.map((r) => [r.name, r.done, r.current, r.finished])).toEqual([
      ['ben', 0, 'A', false], ['cat', 0, 'A', false], ['ann', 2, null, true],
    ]);
  });

  it('a learner: their own courses with stages', async () => {
    const { svc } = world();
    expect(await svc.mine(ANN)).toEqual([]);
    const a = await svc.addStage(BOSS, 'c1', { title: 'A' });
    await svc.mark(BOSS, a.id, { employeeId: 'e-ann', status: 'done' });
    expect(await svc.mine(ANN)).toEqual([{ courseId: 'c1', title: 'Sales basics', done: 1, total: 1, current: null, finished: true }]);
    expect(await svc.mine({ userId: 'u-x', role: 'admin', employeeId: undefined })).toEqual([]);
  });
});

describe('the routes and the page', () => {
  it('are on the Training & Test controller, which keeps its guard', () => {
    const c = src('api/src/training-test/training-test.controller.ts');
    for (const r of ["@Get('courses/:id/stages')", "@Post('courses/:id/stages')", "@Put('courses/:id/stages/order')", "@Patch('stages/:stageId')", "@Get('courses/:id/stage-progress')", "@Post('stages/:stageId/progress')", "@Get('my-stages')"]) {
      expect(c).toContain(r);
    }
    expect(Reflect.getMetadata('__guards__', TrainingTestController)?.length ?? 0).toBeGreaterThan(0);
  });
  it('every course has a Stages button; writing and marking are offered to the owners only', () => {
    expect(src('web/src/pages/TrainingTestPage.tsx')).toContain('<TrainingStagesDialog course={stagesOf} isOwner={isManager}');
    const dlg = src('web/src/components/training/TrainingStagesDialog.tsx');
    expect(dlg).toContain('{tab === 1 && isOwner && <PeopleOnStages');
    expect(dlg).toContain('{tab === 2 && isOwner && <EditStages');
  });
});
