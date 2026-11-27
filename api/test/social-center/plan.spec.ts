import { SocialPlanService } from '../../src/social-center/social-plan.service';
import { bangkok, cleanSchedule, isOverdue, needsReminder, occurrences, rangeOf, scheduleDue } from '../../src/social-center/social-plan.rules';

/** Social Center phase 4 (2026-11-27): calendar, reminders, repeating preparation, dashboard. Bangkok time throughout. */
const at = (iso: string) => Date.parse(iso);

describe('Bangkok days and times', () => {
  it('11 p.m. UTC is already tomorrow in Bangkok', () => {
    expect(bangkok(at('2026-11-27T23:30:00Z'))).toEqual({ day: '2026-11-28', weekday: 6, time: '06:30' });
  });
  it('a range is ordered and at most a year', () => {
    expect(rangeOf('2026-12-10', '2026-12-01', 30, at('2026-12-15T00:00:00Z'))).toMatchObject({ from: '2026-12-01', to: '2026-12-10' });
    expect(rangeOf('2020-01-01', '2026-12-01').from).toBe('2025-12-01');
    expect(rangeOf(undefined, undefined, 7, at('2026-11-27T05:00:00Z'))).toMatchObject({ from: '2026-11-21', to: '2026-11-27' });
  });
});

describe('repeating schedules prepare, once a day, on their days', () => {
  const s = { weekdays: [1, 3], time: '09:00', lastRunOn: null as string | null, active: true }; // Monday, Wednesday
  it('due on a listed day once its time has come; not twice that day', () => {
    expect(scheduleDue(s, at('2026-11-30T01:59:00Z'))).toBeNull(); // Mon 08:59 Bangkok
    expect(scheduleDue(s, at('2026-11-30T02:00:00Z'))).toBe('2026-11-30'); // Mon 09:00
    expect(scheduleDue({ ...s, lastRunOn: '2026-11-30' }, at('2026-11-30T05:00:00Z'))).toBeNull();
    expect(scheduleDue(s, at('2026-12-01T05:00:00Z'))).toBeNull(); // Tuesday
    expect(scheduleDue({ ...s, active: false }, at('2026-11-30T05:00:00Z'))).toBeNull();
  });
  it('lists its days in a range for the calendar', () => {
    expect(occurrences(s, '2026-11-30', '2026-12-06')).toEqual(['2026-11-30T09:00', '2026-12-02T09:00']);
  });
  it('a schedule needs a name, a day and a real time', () => {
    expect(cleanSchedule({ name: 'Weekly', weekdays: [1, 1, 9], time: '9:00' }).problems).toEqual(['Choose a time (HH:MM)']);
    expect(cleanSchedule({ name: 'Weekly', weekdays: [5, 1], time: '18:30' }).value).toEqual({ name: 'Weekly', weekdays: [1, 5], time: '18:30' });
  });
});

describe('reminders and overdue', () => {
  const now = at('2026-11-27T05:00:00Z');
  it('once, in the hour before, for a task nobody finished', () => {
    expect(needsReminder({ status: 'ready', intendedAt: new Date(now + 30 * 60_000), remindedAt: null }, now)).toBe(true);
    expect(needsReminder({ status: 'ready', intendedAt: new Date(now + 2 * 3_600_000), remindedAt: null }, now)).toBe(false);
    expect(needsReminder({ status: 'ready', intendedAt: new Date(now + 30 * 60_000), remindedAt: new Date(now) }, now)).toBe(false);
    expect(needsReminder({ status: 'confirmed', intendedAt: new Date(now + 30 * 60_000), remindedAt: null }, now)).toBe(false);
  });
  it('overdue = past its time and not confirmed', () => {
    expect(isOverdue({ status: 'in_progress', intendedAt: new Date(now - 1) }, now)).toBe(true);
    expect(isOverdue({ status: 'confirmed', intendedAt: new Date(now - 1) }, now)).toBe(false);
    expect(isOverdue({ status: 'ready', intendedAt: null }, now)).toBe(false);
  });
});

describe('the schedule job', () => {
  it('claims the day before starting the draft, so a second run that day starts nothing', async () => {
    const sched = { id: 's1', name: 'Weekend viewing', templateId: 't1', weekdays: [1], time: '09:00', assigneeId: 'k1', campaignId: 'c1', active: true, lastRunOn: null as string | null };
    const notes: any[] = [];
    const prisma: any = {
      socialSchedule: {
        findMany: async () => [sched],
        updateMany: async ({ data }: any) => { if (sched.lastRunOn === data.lastRunOn) return { count: 0 }; sched.lastRunOn = data.lastRunOn; return { count: 1 }; },
      },
      socialPost: { update: jest.fn(async () => undefined) },
    };
    const posts: any = { postFromTemplate: jest.fn(async () => ({ id: 'p9' })) };
    const svc = new SocialPlanService(prisma, { log: jest.fn() } as any, { createInAppFor: jest.fn(async (...a: any[]) => notes.push(a)) } as any, posts);
    const monday9 = at('2026-11-30T02:05:00Z');
    expect(await svc.runSchedules(monday9)).toEqual({ schedules: 1, started: 1 });
    expect(await svc.runSchedules(monday9 + 15 * 60_000)).toEqual({ schedules: 1, started: 0 });
    expect(posts.postFromTemplate).toHaveBeenCalledTimes(1);
    expect(prisma.socialPost.update).toHaveBeenCalledWith({ where: { id: 'p9' }, data: { title: 'Weekend viewing · 2026-11-30', campaignId: 'c1' } });
    expect(notes[0].slice(0, 2)).toEqual(['social_schedule_post', 'k1']);
  });

  it('only a manager sets one up', async () => {
    const svc = new SocialPlanService({} as any, {} as any, {} as any, {} as any);
    await expect(svc.saveSchedule({ id: 'k', role: 'marketing', activeRole: 'marketing' } as any, null, {})).rejects.toThrow(/manager/);
  });
});
