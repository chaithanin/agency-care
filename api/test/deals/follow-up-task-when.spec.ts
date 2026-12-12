import { readFileSync } from 'fs';
import { join } from 'path';
import { followUpTaskMoment, followUpTaskWhen } from '../../src/deals/follow-up-task-when.rules';
import { bangkokToday } from '../../src/common/day-range';
import { bangkokTime } from '../../src/task/task-repeat.rules';

/**
 * A deal's follow-up task gets the Bangkok day and time of the deal's Next follow-up (2026-12-11).
 * Before, it got the raw instant in a calendar-day column, so 00:00-06:59 Bangkok fell on the day
 * before, and it had no time, so it never rang at the follow-up time.
 */
const bkk = (s: string) => new Date(`${s}+07:00`);
const day = (d: Date) => d.toISOString().slice(0, 10);

describe('followUpTaskWhen', () => {
  it('keeps an early-morning follow-up on its own Bangkok day', () => {
    const at = bkk('2026-12-12T02:00:00');
    expect(day(at)).toBe('2026-12-11'); // what the old code stored: the UTC day
    expect(followUpTaskWhen(at)).toEqual({ dueDate: new Date('2026-12-12T00:00:00.000Z'), dueTime: '02:00' });
    expect(day(followUpTaskWhen(bkk('2026-12-12T06:59:00')).dueDate)).toBe('2026-12-12');
  });

  it('a daytime and a late-evening follow-up keep their day and time', () => {
    expect(followUpTaskWhen(bkk('2026-12-12T14:30:00'))).toEqual({ dueDate: new Date('2026-12-12T00:00:00.000Z'), dueTime: '14:30' });
    expect(followUpTaskWhen(bkk('2026-12-12T23:45:00'))).toEqual({ dueDate: new Date('2026-12-12T00:00:00.000Z'), dueTime: '23:45' });
  });

  it('gives what the time reminder looks for, so the task rings at its time', () => {
    // TaskService.ringTasksAtTheirTime: dueDate = today's day, dueTime <= now (Bangkok)
    const at = bkk('2026-12-12T09:15:00');
    const when = followUpTaskWhen(at);
    const later = new Date(at.getTime() + 5 * 60_000);
    expect(when.dueDate).toEqual(new Date(`${bangkokToday(later)}T00:00:00.000Z`));
    expect(when.dueTime <= bangkokTime(later)).toBe(true);
  });
});

describe('followUpTaskMoment', () => {
  const at = bkk('2026-12-12T10:00:00');

  it('a new task gets the day and time, nothing else', () => {
    expect(followUpTaskMoment(null, at)).toEqual({ dueDate: new Date('2026-12-12T00:00:00.000Z'), dueTime: '10:00' });
  });

  it('saving the deal again with the same follow-up rings nothing again and keeps the lateness', () => {
    const out = followUpTaskMoment({ dueDate: new Date('2026-12-12T00:00:00.000Z'), dueTime: '10:00' }, at);
    expect(out).toEqual({ dueDate: new Date('2026-12-12T00:00:00.000Z'), dueTime: '10:00' });
    expect('timeRemindedAt' in out).toBe(false);
    expect('carryCount' in out).toBe(false);
  });

  it('another time on the same day can ring again, and keeps the lateness', () => {
    const out = followUpTaskMoment({ dueDate: '2026-12-12', dueTime: '08:00' }, at);
    expect(out.timeRemindedAt).toBeNull();
    expect('carryCount' in out).toBe(false);
  });

  it('another day can ring again and starts the lateness again', () => {
    const out = followUpTaskMoment({ dueDate: new Date('2026-12-10T00:00:00.000Z'), dueTime: '10:00' }, at);
    expect(out).toMatchObject({ dueDate: new Date('2026-12-12T00:00:00.000Z'), dueTime: '10:00', timeRemindedAt: null, carryCount: 0 });
  });

  it('a task saved the old way (the day before, no time) is put right the next time the deal is saved', () => {
    const early = bkk('2026-12-12T03:00:00');
    const out = followUpTaskMoment({ dueDate: new Date('2026-12-11T00:00:00.000Z'), dueTime: null }, early);
    expect(out).toMatchObject({ dueDate: new Date('2026-12-12T00:00:00.000Z'), dueTime: '03:00', timeRemindedAt: null, carryCount: 0 });
  });
});

describe('DealsService.syncFollowUpTask uses it', () => {
  const src = readFileSync(join(__dirname, '../../src/deals/deals.service.ts'), 'utf8');
  const body = src.slice(src.indexOf('async syncFollowUpTask('), src.indexOf('async startOnlinePlans('));

  it('on a move and on a new task, and no longer stores the raw instant', () => {
    expect(body).toMatch(/\.\.\.followUpTaskMoment\(existing, deal\.nextFollowUpAt\)/);
    expect(body).toMatch(/\.\.\.followUpTaskWhen\(deal\.nextFollowUpAt\)/);
    expect(body).not.toMatch(/dueDate: deal\.nextFollowUpAt/);
  });
});
