import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { TaskService } from '../../src/task/task.service';
import { followUpOwner, needsFollowUpWhen, nextFollowUpProblem, sameMinute, taskWhenProblem } from '../../src/task/task-due.rules';
import { followUpProblem, whenProblem } from '../../src/seller-follow-up/seller-follow-up.rules';
import { followUpWhenWhy } from '../../../web/src/utils/followUpWhen';

/**
 * "A task cannot be made without a follow-up date" (owner, 2026-12-09, 53.jpg). A task for a deal or a
 * customer needs its day and time, from this minute on, Bangkok time. Other tasks keep the date optional.
 */

// 10:30 Bangkok on 11 Dec 2026
const NOW = new Date('2026-12-11T03:30:00.000Z');

describe('the rule', () => {
  it('only a task for a deal or a customer must have one', () => {
    expect(needsFollowUpWhen({ dealId: 'd1' })).toBe(true);
    expect(needsFollowUpWhen({ customerLeadId: 'c1' })).toBe(true);
    expect(needsFollowUpWhen({})).toBe(false);
    expect(needsFollowUpWhen({ dealId: null, customerLeadId: null })).toBe(false);
  });

  it('names what is missing', () => {
    expect(taskWhenProblem({}, NOW)).toBe('A task for a deal or a customer needs its follow-up date and time. Still missing: the date, the time.');
    expect(taskWhenProblem({ dueDate: '2026-12-12' }, NOW)).toContain('Still missing: the time.');
    expect(taskWhenProblem({ dueTime: '10:00' }, NOW)).toContain('Still missing: the date.');
  });

  it('this minute or later, Bangkok time; earlier today is refused', () => {
    expect(taskWhenProblem({ dueDate: '2026-12-11', dueTime: '10:30' }, NOW)).toBeNull();
    expect(taskWhenProblem({ dueDate: '2026-12-11', dueTime: '17:00' }, NOW)).toBeNull();
    expect(taskWhenProblem({ dueDate: '2026-12-11', dueTime: '10:29' }, NOW)).toContain('now or later');
    expect(taskWhenProblem({ dueDate: '2026-12-10', dueTime: '23:00' }, NOW)).toContain('now or later');
    // an ISO date from an older client is read as its day
    expect(taskWhenProblem({ dueDate: '2026-12-12T00:00:00.000Z', dueTime: '09:00' }, NOW)).toBeNull();
  });

  it('a day that is not one, or a time that is not one, says so', () => {
    expect(taskWhenProblem({ dueDate: '2026-02-30', dueTime: '10:00' }, NOW)).toBe('The follow-up date is not a real day.');
    expect(taskWhenProblem({ dueDate: '2026-12-12', dueTime: '25:00' }, NOW)).toBe('The follow-up time must be a time of day, such as 14:30.');
  });

  it("is the visit report's own date rule, which keeps its words and its 'from tomorrow'", () => {
    expect(whenProblem('2026-12-11', '17:00', NOW, 'tomorrow')).toBe('The follow-up date must be later than today.');
    expect(whenProblem('2026-12-11', '17:00', NOW, 'now')).toBeNull();
    expect(followUpProblem('office_visit', { date: '2026-12-11', time: '17:00' }, NOW)).toBe('The follow-up date must be later than today.');
    expect(followUpProblem('office_visit', { date: '2026-12-12', time: '09:00' }, NOW)).toBeNull();
    expect(followUpProblem('office_visit', {}, NOW)).toBe('Set the follow-up to finish the report. Still missing: the date, the time.');
  });

  it("the deal's Next follow-up: empty is allowed (no task), the past is not", () => {
    expect(nextFollowUpProblem(null, NOW)).toBeNull();
    expect(nextFollowUpProblem(new Date('2026-12-11T03:30:20.000Z'), NOW)).toBeNull();
    expect(nextFollowUpProblem(new Date('2026-12-11T03:29:00.000Z'), NOW)).toContain('now or later');
    expect(nextFollowUpProblem(new Date('nope'), NOW)).toContain('not a real');
  });

  it('a follow-up sent back unchanged is the same to the minute, so an overdue one can still be saved past', () => {
    expect(sameMinute(new Date('2026-12-01T03:00:00.000Z'), new Date('2026-12-01T03:00:42.000Z'))).toBe(true);
    expect(sameMinute(null, null)).toBe(true);
    expect(sameMinute(new Date('2026-12-01T03:00:00.000Z'), null)).toBe(false);
    expect(sameMinute(new Date('2026-12-01T03:00:00.000Z'), new Date('2026-12-01T03:01:00.000Z'))).toBe(false);
  });

  it('the screen says the same as the server', () => {
    const cases: [string, string][] = [['', ''], ['2026-12-12', ''], ['', '10:00'], ['2026-12-11', '10:29'], ['2026-12-11', '10:30'], ['2026-12-13', '08:00']];
    for (const [d, t] of cases) expect(followUpWhenWhy(d, t, NOW) === '').toBe(taskWhenProblem({ dueDate: d, dueTime: t }, NOW) === null);
  });
});

describe("whose the deal's follow-up task is", () => {
  const emps = [{ id: 'e-editor', userId: 'u-editor' }, { id: 'e-seller', userId: 'u-seller' }];
  it("the deal's seller, whatever order the database answers in", () => {
    expect(followUpOwner(['u-seller', 'u-editor'], emps)?.id).toBe('e-seller');
    expect(followUpOwner(['u-seller', 'u-editor'], [...emps].reverse())?.id).toBe('e-seller');
  });
  it('the person saving only when the seller has no employee record; nobody when neither has', () => {
    expect(followUpOwner(['u-gone', 'u-editor'], emps)?.id).toBe('e-editor');
    expect(followUpOwner(['u-gone'], emps)).toBeNull();
  });
  it('DealsService asks for both and picks, rather than taking the first row', () => {
    const src = readFileSync(join(__dirname, '../../src/deals/deals.service.ts'), 'utf8');
    expect(src).toContain('const emp = followUpOwner(ownerUserIds,');
    expect(src).not.toMatch(/employee\.findFirst\(\{ where: \{ userId: \{ in: ownerUserIds \} \}/);
  });
});

describe('TaskService.create', () => {
  function make() {
    const writes: Record<string, unknown>[] = [];
    const prisma = {
      employee: { findUnique: async () => ({ id: 'emp-me', userId: 'u1', teamId: null }), findMany: async () => [] },
      task: { create: async (args: { data: Record<string, unknown> }) => { writes.push(args.data); return { id: 't1', ...args.data }; } },
    };
    const service = new TaskService(prisma as never, { get: () => undefined } as never, { onTaskCreated: async () => {} } as never, { log: async () => {} } as never, {} as never, {} as never, {} as never);
    return { service, writes };
  }
  const USER = { id: 'u1', role: 'manager', activeRole: 'manager' } as never;

  it("refuses a deal's task with no day and time, and writes nothing", async () => {
    const { service, writes } = make();
    await expect(service.create(USER, { title: 'Call' } as never, { dealId: 'd1' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.create(USER, { title: 'Call', customerLeadId: 'c1', dueDate: '2020-01-01', dueTime: '10:00' } as never)).rejects.toThrow('now or later');
    expect(writes).toHaveLength(0);
  });

  it('takes one with a day and time to come, and keeps the time', async () => {
    const { service, writes } = make();
    await service.create(USER, { title: 'Call', dueDate: '2099-01-15', dueTime: '10:00' } as never, { dealId: 'd1' });
    expect(writes[0]).toMatchObject({ dealId: 'd1', dueTime: '10:00' });
  });

  it('a task for nobody in particular still needs no date', async () => {
    const { service, writes } = make();
    await service.create(USER, { title: 'Tidy the desk' } as never);
    expect(writes).toHaveLength(1);
  });
});

describe('the Add task dialog', () => {
  const dlg = readFileSync(join(__dirname, '../../../web/src/components/AddTaskDialog.tsx'), 'utf8');
  it('shows the time on a deal too, and sends it to the deal route', () => {
    expect(dlg).not.toContain('{!dealId && (\n              <TextField type="time"');
    const shared = dlg.slice(dlg.indexOf('await api.post(postTo ?? (dealId ?'), dlg.indexOf('...(dealId ? {} : {'));
    expect(shared).toContain('...(dueTime ? { dueTime } : {}),');
  });
  it('blocks Add until the follow-up is complete', () => {
    expect(dlg).toContain('const whenWhy = needsWhen ? followUpWhenWhy(dueDate, dueTime) : \'\';');
    expect(dlg).toContain('!!whenWhy}');
  });
});
