import { readFileSync } from 'fs';
import { join } from 'path';
import { memoryDb, type Row } from '../support/memory-db';
import {
  HELD_DIGEST_TYPE, addDays, bangkokYmd, heldDigestId, heldDigestMessage, heldSince, inRingHours, inRingWindow, nextRingTime,
  timeNoticeId, timeStep, windowEnd, windowStart, workingDayLookup,
} from '../../src/ring-hours/ring-hours.rules';
import { RingHoursService } from '../../src/ring-hours/ring-hours.service';
import { NotificationService } from '../../src/notification/notification.service';
import { HeldDigestService } from '../../src/notification/held-digest.service';
import { PushService } from '../../src/push/push.service';
import { OutboxService } from '../../src/notification-outbox/outbox.service';
import { TaskService } from '../../src/task/task.service';
import { PlanTimeReminderService } from '../../src/plan-created/plan-time-reminder.service';
import { PlanCreatedService } from '../../src/plan-created/plan-created.service';
import { SalesSupportService } from '../../src/sales-support/sales-support.service';
import { NOTIFICATIONS } from '../../src/notification-gate/registry';
import { world as followUpWorld, save as saveFollowUp } from '../seller-follow-up/fixtures';

/**
 * Ringing hours (owner, 2027-01-02): "notification ringing only between hour time from 9 to 6. Thai time.
 * If we assign them in task or plan they will have ringing reminder also they phone need to ring."
 * Answers: hold what comes at night and ring at 09:00; only on the person's working days; on assign,
 * 30 minutes before and at the time.
 *
 * 2027-01-01 is a Friday: 01-02 Saturday, 01-03 Sunday, 01-04 Monday, 01-05 Tuesday.
 */
const bkk = (day: string, time: string) => new Date(`${day}T${time}:00+07:00`);
const D = (day: string) => new Date(`${day}T00:00:00.000Z`);
const src = (...p: string[]) => readFileSync(join(__dirname, '..', '..', ...p), 'utf8').replace(/\r\n/g, '\n');
const web = (p: string) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', p), 'utf8').replace(/\r\n/g, '\n');
const flush = () => new Promise((r) => setImmediate(r));

// ─── the rules ───────────────────────────────────────────────────────────────────────────────────

describe('the ringing window: 09:00 up to 18:00 Bangkok', () => {
  it('edges', () => {
    expect(inRingHours(bkk('2027-01-04', '08:59'))).toBe(false);
    expect(inRingHours(bkk('2027-01-04', '09:00'))).toBe(true);
    expect(inRingHours(bkk('2027-01-04', '17:59'))).toBe(true);
    expect(inRingHours(bkk('2027-01-04', '18:00'))).toBe(false);
    expect(inRingHours(new Date('2027-01-04T01:59:59.999Z'))).toBe(false); // 08:59:59.999
    expect(inRingHours(new Date('2027-01-04T02:00:00.000Z'))).toBe(true);
  });

  it('never on a day that is not the person’s working day', () => {
    expect(inRingWindow(bkk('2027-01-04', '10:00'), true)).toBe(true);
    expect(inRingWindow(bkk('2027-01-04', '10:00'), false)).toBe(false);
    expect(inRingWindow(bkk('2027-01-04', '20:00'), true)).toBe(false);
  });

  it('days are Bangkok days, whatever the server’s own zone', () => {
    expect(bangkokYmd(new Date('2027-01-03T17:00:00Z'))).toBe('2027-01-04'); // 00:00 Monday in Bangkok
    expect(windowStart('2027-01-04').toISOString()).toBe('2027-01-04T02:00:00.000Z');
    expect(windowEnd('2027-01-04').toISOString()).toBe('2027-01-04T11:00:00.000Z');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
  });
});

describe('whose working day', () => {
  const none = { schedule: [], ownDaysOff: [], leaves: [], companyHolidays: [] };
  it('no schedule at all: every day but the company holidays', () => {
    const w = workingDayLookup({ ...none, companyHolidays: [D('2027-01-01')] });
    expect(w('2027-01-02')).toBe(true);
    expect(w('2027-01-03')).toBe(true);
    expect(w('2027-01-01')).toBe(false);
  });
  it('a day off on the Staff Calendar, their own day off, approved leave', () => {
    const w = workingDayLookup({
      ...none,
      schedule: [{ date: D('2027-01-04'), type: 'day_off' }, { date: D('2027-01-05'), type: 'working' }],
      ownDaysOff: [D('2027-01-06')],
      leaves: [{ startDate: D('2027-01-08'), endDate: D('2027-01-10') }],
    });
    expect(['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10', '2027-01-11'].map(w))
      .toEqual([false, true, false, true, false, false, false, true]);
  });
  it('a working row on a company holiday is a working day; leave still wins over it', () => {
    const w = workingDayLookup({
      ...none, companyHolidays: [D('2027-01-01'), D('2027-01-02')],
      schedule: [{ date: D('2027-01-01'), type: 'working' }, { date: D('2027-01-02'), type: 'working' }],
      leaves: [{ startDate: D('2027-01-02'), endDate: D('2027-01-02') }],
    });
    expect(w('2027-01-01')).toBe(true);
    expect(w('2027-01-02')).toBe(false);
  });
});

describe('held, and rung at 09:00', () => {
  const weekdays = (ymd: string) => ![2, 3].includes(Number(ymd.slice(8))); // 2 and 3 Jan off
  it('a ring at night waits for 09:00 of the next working day', () => {
    expect(nextRingTime(bkk('2027-01-01', '20:30'), weekdays)).toEqual(bkk('2027-01-04', '09:00')); // Friday night → Monday
    expect(nextRingTime(bkk('2027-01-04', '07:00'), weekdays)).toEqual(bkk('2027-01-04', '09:00'));
    expect(nextRingTime(bkk('2027-01-04', '10:00'), weekdays)).toEqual(bkk('2027-01-04', '10:00'));
    expect(nextRingTime(bkk('2027-01-02', '10:00'), weekdays)).toEqual(bkk('2027-01-04', '09:00')); // a day off
    expect(nextRingTime(bkk('2027-01-04', '10:00'), () => false)).toBeNull();
  });
  it('counted since the last ringing window closed, at most 14 days back', () => {
    expect(heldSince(bkk('2027-01-04', '09:00'), weekdays)).toEqual(bkk('2027-01-01', '18:00'));
    expect(heldSince(bkk('2027-01-05', '09:00'), weekdays)).toEqual(bkk('2027-01-04', '18:00'));
    expect(heldSince(bkk('2027-01-20', '09:00'), () => false)).toEqual(bkk('2027-01-06', '09:00'));
  });
  it('the words', () => {
    expect(heldDigestMessage(1, ['A']).title).toBe('🔔 1 notification while you were away');
    const m = heldDigestMessage(9, ['A', 'B', 'C', 'D']);
    expect(m.title).toBe('🔔 9 notifications while you were away');
    expect(m.body).toBe('• A\n• B\n• C\n… and 6 more\nThey came in outside ringing hours (09:00–18:00 on your working days). Open the bell to see them.');
    expect(heldDigestId('u1', '2027-01-04')).toBe('held-2027-01-04-u1');
  });
});

describe('30 minutes before, and at the time', () => {
  const due = bkk('2027-01-04', '10:30');
  const made = bkk('2027-01-03', '12:00');
  it('which step is owed', () => {
    expect(timeStep(due, bkk('2027-01-04', '09:59'), made)).toBeNull();
    expect(timeStep(due, bkk('2027-01-04', '10:00'), made)).toBe('soon');
    expect(timeStep(due, bkk('2027-01-04', '10:10'), made)).toBe('soon'); // a missed run is made up
    expect(timeStep(due, bkk('2027-01-04', '10:30'), made)).toBe('now');
    expect(timeStep(due, bkk('2027-01-04', '11:00'), made)).toBe('now');
  });
  it('NEGATIVE - made ten minutes before its time: no "in 30 minutes"; made after it: no "it is time"', () => {
    expect(timeStep(due, bkk('2027-01-04', '10:20'), bkk('2027-01-04', '10:20'))).toBeNull();
    expect(timeStep(due, bkk('2027-01-04', '10:30'), bkk('2027-01-04', '10:20'))).toBe('now');
    expect(timeStep(due, bkk('2027-01-04', '10:45'), bkk('2027-01-04', '10:40'))).toBeNull();
  });
  it('a moved time is a new reminder', () => {
    const a = timeNoticeId('soon', 'task', 't1', '2027-01-04', '10:30', 'u1');
    expect(a).toBe('ring-soon-task-t1-2027-01-04T1030-u1');
    expect(timeNoticeId('soon', 'task', 't1', '2027-01-04', '11:30', 'u1')).not.toBe(a);
    expect(timeNoticeId('now', 'task', 't1', '2027-01-04', '10:30', 'u1')).not.toBe(a);
  });
});

// ─── the world the services run in ───────────────────────────────────────────────────────────────

function ringWorld(tables: Record<string, Row[]> = {}) {
  const clock = { now: bkk('2027-01-04', '10:00') };
  const db = memoryDb({
    user: [{ id: 'u1', isActive: true, name: 'Anna' }, { id: 'u2', isActive: true, name: 'Ben' }, { id: 'u3', isActive: false, name: 'Gone' }, { id: 'u4', isActive: true, name: 'Dee' }, { id: 'u-mgr', isActive: true, name: 'Nina' }],
    employee: [{ id: 'e1', userId: 'u1', isActive: true, name: 'Anna' }, { id: 'e2', userId: 'u2', isActive: true, name: 'Ben' }, { id: 'e3', userId: 'u3', isActive: false, name: 'Gone' }, { id: 'e4', userId: 'u4', isActive: true, name: 'Dee' }],
    agency: [{ id: 'ag1', name: 'Trivedi Real Estate' }],
    staffSchedule: [], employeeHoliday: [], leaveRequest: [], workCalendar: [], inAppNotification: [], task: [], visitPlan: [], visitAttendee: [],
    ...tables,
  }, {
    relations: {
      visitPlan: (p, t) => ({
        agency: t.agency.find((a) => a.id === p.agencyId) ?? null,
        employee: t.employee.find((e) => e.id === p.employeeId) ?? null,
        attendees: t.visitAttendee.filter((a) => a.visitPlanId === p.id).map((a) => ({ ...a, employee: t.employee.find((e) => e.id === a.employeeId) ?? null })),
        checkin: p.checkin ?? null,
      }),
    },
  });
  // the database's own guard: a notice id is written once
  const create = db.inAppNotification.create;
  db.inAppNotification.create = async (a: Row) => {
    if (a.data.id && db.tables.inAppNotification.some((r: Row) => r.id === a.data.id)) throw Object.assign(new Error('Unique constraint failed on the fields: (`id`)'), { code: 'P2002' });
    return create({ data: { read: false, createdAt: clock.now, ...a.data } });
  };
  db.inAppNotification.groupBy = async ({ where }: Row) => {
    const rows: Row[] = await db.inAppNotification.findMany({ where });
    const by = new Map<string, number>();
    for (const r of rows) by.set(r.userId, (by.get(r.userId) ?? 0) + 1);
    return [...by].map(([userId, n]) => ({ userId, _count: { _all: n } }));
  };
  const screen: { userId: string; event: string; p: Row }[] = [];
  const realtime = { emitToUser: jest.fn((userId: string, event: string, p: Row) => screen.push({ userId, event, p })), emitChange: jest.fn() };
  const pushed: { userId: string; p: Row }[] = [];
  const push = { sendToUser: jest.fn(async (userId: string, p: Row) => { pushed.push({ userId, p }); return { sent: 1 }; }) };
  const gate = { isOn: jest.fn(async () => true), channelOn: jest.fn(async () => true), invalidate: jest.fn() };
  const ringHours = new RingHoursService(db as never);
  // the service asks at the moment it runs: the test's clock
  const mayRing = ringHours.mayRing.bind(ringHours);
  jest.spyOn(ringHours, 'mayRing').mockImplementation((userId: string, now?: Date) => mayRing(userId, now ?? clock.now));
  const notif = new NotificationService(db as never, { get: () => undefined } as never, push as never, realtime as never, gate as never, undefined, ringHours);
  const notices = (type?: string) => (db.tables.inAppNotification as Row[]).filter((n) => !type || n.type === type);
  return { db, t: db.tables, clock, screen, pushed, push, realtime, gate, ringHours, notif, notices };
}

// ─── may this person be rung now? ─────────────────────────────────────────────────────────────────

describe('RingHoursService', () => {
  it('outside 09:00-18:00 the answer is no, without reading anything', async () => {
    const throwing = new Proxy({}, { get: () => { throw new Error('must not read'); } });
    const svc = new RingHoursService(throwing as never);
    expect(await svc.mayRing('u1', bkk('2027-01-04', '08:59'))).toBe(false);
    expect(await svc.mayRing('u1', bkk('2027-01-04', '18:00'))).toBe(false);
  });

  it('inside: a day off, a company holiday or approved leave says no; no schedule says yes', async () => {
    const w = ringWorld({
      staffSchedule: [{ id: 's1', employeeId: 'e1', date: D('2027-01-04'), type: 'day_off' }],
      leaveRequest: [{ id: 'l1', employeeId: 'e2', status: 'approved', startDate: D('2027-01-03'), endDate: D('2027-01-05') }, { id: 'l2', employeeId: 'e4', status: 'pending', startDate: D('2027-01-04'), endDate: D('2027-01-04') }],
      workCalendar: [{ id: 'c1', date: D('2027-01-06'), isHoliday: true }],
    });
    const at = bkk('2027-01-04', '10:00');
    expect(await w.ringHours.mayRing('u1', at)).toBe(false); // Staff Calendar day off
    expect(await w.ringHours.mayRing('u2', at)).toBe(false); // approved leave
    expect(await w.ringHours.mayRing('u4', at)).toBe(true); // leave only asked for
    expect(await w.ringHours.mayRing('u-mgr', at)).toBe(true); // no staff record: every day but company holidays
    expect(await w.ringHours.mayRing('u-mgr', bkk('2027-01-06', '10:00'))).toBe(false);
  });

  it('asks once per person per day, not once per notification', async () => {
    const w = ringWorld();
    const spy = jest.spyOn(w.db.employee, 'findMany');
    for (let i = 0; i < 5; i++) await w.ringHours.mayRing('u1', bkk('2027-01-04', '10:00'));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('a schedule that cannot be read is a working day: nobody is silenced by a failure', async () => {
    const broken = { employee: { findMany: async () => { throw new Error('db down'); } } };
    const svc = new RingHoursService(broken as never);
    expect(await svc.mayRing('u1', bkk('2027-01-04', '10:00'))).toBe(true);
  });

  it('the next ring time of somebody off at the weekend', async () => {
    const w = ringWorld({
      staffSchedule: [{ id: 'a', employeeId: 'e1', date: D('2027-01-02'), type: 'day_off' }, { id: 'b', employeeId: 'e1', date: D('2027-01-03'), type: 'day_off' }],
    });
    expect(await w.ringHours.nextRingAt('u1', bkk('2027-01-01', '20:30'))).toEqual(bkk('2027-01-04', '09:00'));
    expect(await w.ringHours.nextRingAt('u2', bkk('2027-01-01', '20:30'))).toEqual(bkk('2027-01-02', '09:00'));
  });
});

// ─── the bell, the toast and the phone ────────────────────────────────────────────────────────────

describe('outside ringing hours: in the bell at once, silent, and no phone push', () => {
  it('20:30: the bell entry is written, the toast says quiet, nothing is pushed', async () => {
    const w = ringWorld();
    w.clock.now = bkk('2027-01-04', '20:30');
    await w.notif.createInAppFor('task_assigned', 'u1', '📋 New task', 'Call Mr. Lee', 'task_assigned', '/tasks/t1');
    expect(w.notices('task_assigned')).toHaveLength(1);
    expect(w.screen).toEqual([{ userId: 'u1', event: 'notify:new', p: expect.objectContaining({ type: 'task_assigned', quiet: true }) }]);
    expect(w.push.sendToUser).not.toHaveBeenCalled();
  });

  it('10:00 on a working day: it rings as before - no quiet flag, and the phone push', async () => {
    const w = ringWorld();
    await w.notif.createInAppFor('task_assigned', 'u1', '📋 New task', 'Call Mr. Lee', 'task_assigned', '/tasks/t1');
    expect(w.screen[0].p).not.toHaveProperty('quiet');
    await flush();
    expect(w.pushed).toHaveLength(1);
  });

  it('10:00 on the person’s day off: silent too', async () => {
    const w = ringWorld({ staffSchedule: [{ id: 's', employeeId: 'e1', date: D('2027-01-04'), type: 'day_off' }] });
    await w.notif.createInApp('u1', 'A chat line', 'Hi', 'record_chat', '/x');
    expect(w.screen[0].p.quiet).toBe(true);
    expect(w.push.sendToUser).not.toHaveBeenCalled();
  });

  it('without the ringing hours wired (a bare unit test) everything rings, as before', async () => {
    const prisma = { inAppNotification: { create: jest.fn().mockResolvedValue({ id: 'n1' }) } };
    const realtime = { emitToUser: jest.fn() };
    const push = { sendToUser: jest.fn().mockResolvedValue(undefined) };
    const svc = new NotificationService(prisma as never, { get: () => undefined } as never, push as never, realtime as never);
    await svc.createInApp('u1', 't', 'b', 'task_assigned');
    expect(realtime.emitToUser).toHaveBeenCalledWith('u1', 'notify:new', { id: 'n1', title: 't', body: 'b', type: 'task_assigned', link: null });
    expect(push.sendToUser).toHaveBeenCalled();
  });

  it('the phone push itself is held outside hours; the test button rings at any hour', async () => {
    const prisma = { pushSubscription: { findMany: jest.fn().mockResolvedValue([]) } };
    const ringHours = { mayRing: jest.fn().mockResolvedValue(false) };
    const svc = new PushService(prisma as never, { get: () => undefined } as never, undefined, ringHours as never);
    (svc as unknown as { enabled: boolean }).enabled = true;
    expect(await svc.sendToUser('u1', { title: 't', body: 'b' })).toEqual({ sent: 0, held: true });
    expect(prisma.pushSubscription.findMany).not.toHaveBeenCalled();
    await svc.sendToUser('u1', { title: 't', body: 'b' }, { anyTime: true });
    expect(prisma.pushSubscription.findMany).toHaveBeenCalledTimes(1);
    expect(src('src', 'push', 'push.controller.ts')).toContain('}, { anyTime: true });');
  });

  it('the outbox (sales support reminders every 5 minutes, appointment alarms): toast quiet, no push', async () => {
    const prisma: any = {
      $executeRawUnsafe: jest.fn(async () => 1),
      notificationUserPref: { findUnique: jest.fn().mockResolvedValue(null) },
      notificationRoleDefault: { findUnique: jest.fn().mockResolvedValue(null) },
      notificationEvent: { findUnique: jest.fn().mockResolvedValue({ defaultSystem: true, defaultLine: false, defaultEmail: false }) },
      user: { findUnique: jest.fn().mockResolvedValue({ role: 'sales', email: null, employee: { lineUserId: null } }) },
      inAppNotification: { create: jest.fn(async ({ data }: any) => ({ id: 'n1', ...data })) },
    };
    const gate: any = { isOn: jest.fn().mockResolvedValue(true), channelOn: jest.fn().mockResolvedValue(true) };
    const realtime: any = { emitToUser: jest.fn() };
    const push: any = { sendToUser: jest.fn().mockResolvedValue({ sent: 1 }) };
    const quiet = new OutboxService(prisma, {} as never, {} as never, gate, undefined as never, realtime, push, { mayRing: async () => false } as never);
    await quiet.notify({ eventKey: 'sales_support_reminder', targetUserId: 'u1', refId: 'r1:1', title: 'T', body: 'B', live: true, push: { ring: 'bell', tag: 't' } });
    await flush();
    expect(prisma.inAppNotification.create).toHaveBeenCalledTimes(1);
    expect(realtime.emitToUser).toHaveBeenCalledWith('u1', 'notify:new', expect.objectContaining({ quiet: true }));
    expect(push.sendToUser).not.toHaveBeenCalled();
    const loud = new OutboxService(prisma, {} as never, {} as never, gate, undefined as never, realtime, push, { mayRing: async () => true } as never);
    await loud.notify({ eventKey: 'sales_support_reminder', targetUserId: 'u1', refId: 'r1:2', title: 'T', body: 'B', live: true, push: { ring: 'bell', tag: 't' } });
    await flush();
    expect(push.sendToUser).toHaveBeenCalledTimes(1);
  });

  it('the sales support banner is told to stay quiet', async () => {
    const gate = { isOn: jest.fn().mockResolvedValue(true), channelOn: jest.fn().mockResolvedValue(true) };
    const prisma = { employee: { findUnique: jest.fn().mockResolvedValue(null) } };
    const at = bkk('2027-01-04', '20:00');
    const night = new SalesSupportService(prisma as never, {} as never, {} as never, gate as never, {} as never, { mayRing: async () => false } as never);
    expect(await night.pending('u1', at)).toMatchObject({ quiet: true, enabled: true });
    const day = new SalesSupportService(prisma as never, {} as never, {} as never, gate as never, {} as never, { mayRing: async () => true } as never);
    expect((await day.pending('u1', at)).quiet).toBe(false);
    expect(web('components/SalesSupportRing.tsx')).toContain('if (now.ring.length && !res?.quiet) ring();');
  });

  it('a chat line is one toast, not two (the second one rang after hours)', () => {
    const chat = src('src', 'chat', 'chat.service.ts');
    expect(chat).not.toContain("'notify:new'");
  });
});

// ─── the 09:00 ring ───────────────────────────────────────────────────────────────────────────────

describe('the 09:00 ring for what came in after hours', () => {
  const held = (id: string, userId: string, at: Date, over: Row = {}) => ({ id, userId, title: `Notice ${id}`, body: '', type: 'task_assigned', read: false, link: null, createdAt: at, ...over });
  const setup = () => {
    const w = ringWorld({
      // Anna is off at the weekend; Ben is off on Monday
      staffSchedule: [
        { id: 'a', employeeId: 'e1', date: D('2027-01-02'), type: 'day_off' }, { id: 'b', employeeId: 'e1', date: D('2027-01-03'), type: 'day_off' },
        { id: 'c', employeeId: 'e2', date: D('2027-01-04'), type: 'day_off' },
      ],
      inAppNotification: [
        held('older', 'u1', bkk('2026-12-31', '20:00')), // before Friday's window closed: not this time
        held('fri-day', 'u1', bkk('2027-01-01', '17:00')), // rang at the time
        held('fri-night', 'u1', bkk('2027-01-01', '19:00')),
        held('sat', 'u1', bkk('2027-01-02', '10:00')),
        held('sun-read', 'u1', bkk('2027-01-03', '20:00'), { read: true }),
        held('mon-early', 'u1', bkk('2027-01-04', '08:30')),
        held('old-digest', 'u1', bkk('2027-01-01', '09:00'), { type: HELD_DIGEST_TYPE }),
        held('ben', 'u2', bkk('2027-01-03', '20:00')),
        held('gone', 'u3', bkk('2027-01-03', '20:00')),
      ],
    });
    const svc = new HeldDigestService(w.db as never, w.notif, w.ringHours, w.gate as never);
    return { w, svc };
  };

  it('Monday 09:00: ONE ring counting the unread ones since Friday 18:00', async () => {
    const { w, svc } = setup();
    w.clock.now = bkk('2027-01-04', '09:00');
    expect(await svc.sendHeldDigests(w.clock.now)).toEqual({ rung: 1, checked: 2 });
    const [d] = w.notices(HELD_DIGEST_TYPE).filter((n) => n.id !== 'old-digest');
    expect(d).toMatchObject({ id: 'held-2027-01-04-u1', userId: 'u1', title: '🔔 3 notifications while you were away', link: '/notifications' });
    expect(d.body.split('\n').slice(0, 3)).toEqual(['• Notice mon-early', '• Notice sat', '• Notice fri-night']);
    await flush();
    expect(w.pushed).toEqual([{ userId: 'u1', p: expect.objectContaining({ ring: 'bell', tag: 'held-digest', title: d.title }) }]);
    expect(w.screen.at(-1)!.p).toMatchObject({ type: HELD_DIGEST_TYPE });
    expect(w.screen.at(-1)!.p).not.toHaveProperty('quiet');
  });

  it('once a day: 09:15 again, two servers at once, a restart - still one', async () => {
    const { w, svc } = setup();
    w.clock.now = bkk('2027-01-04', '09:00');
    await Promise.all([svc.sendHeldDigests(w.clock.now), svc.sendHeldDigests(w.clock.now)]);
    w.clock.now = bkk('2027-01-04', '09:15');
    expect((await svc.sendHeldDigests(w.clock.now)).rung).toBe(0);
    expect(w.notices(HELD_DIGEST_TYPE).filter((n) => n.id.startsWith('held-2027-01-04'))).toHaveLength(1);
  });

  it('none on a day off; that day is counted on the next working day', async () => {
    const { w, svc } = setup();
    w.clock.now = bkk('2027-01-04', '09:00');
    await svc.sendHeldDigests(w.clock.now);
    expect(w.notices(HELD_DIGEST_TYPE).some((n) => n.userId === 'u2')).toBe(false); // Ben is off on Monday
    // Monday evening something comes in for Anna; Tuesday 09:00
    w.t.inAppNotification.push(held('mon-night', 'u1', bkk('2027-01-04', '19:00')));
    w.clock.now = bkk('2027-01-05', '09:00');
    await svc.sendHeldDigests(w.clock.now);
    const tue = w.notices(HELD_DIGEST_TYPE).filter((n) => n.id.startsWith('held-2027-01-05'));
    expect(tue.map((n) => [n.userId, n.title])).toEqual([
      ['u1', '🔔 1 notification while you were away'], // only since Monday 18:00
      ['u2', '🔔 1 notification while you were away'], // Ben: since Sunday 18:00, his last working day
    ]);
    expect(w.notices(HELD_DIGEST_TYPE).some((n) => n.userId === 'u3')).toBe(false); // cannot sign in
  });

  it('not outside ringing hours, and not while its switch is off', async () => {
    const { w, svc } = setup();
    expect(await svc.sendHeldDigests(bkk('2027-01-04', '08:30'))).toEqual({ rung: 0, checked: 0 });
    w.gate.isOn.mockResolvedValue(false);
    const spy = jest.spyOn(svc, 'sendHeldDigests');
    await svc.heldDigestCron();
    expect(spy).not.toHaveBeenCalled();
  });

  it('is a switch on the Notification Center page, and runs on Bangkok time from 09:00', () => {
    expect(NOTIFICATIONS.find((n) => n.key === 'held_digest')).toMatchObject({ kind: 'auto', defaultOn: true, channels: ['In-app'] });
    expect(src('src', 'notification', 'held-digest.service.ts')).toMatch(/@Cron\('0,15,30,45 9-11 \* \* \*', \{ timeZone: 'Asia\/Bangkok' \}\)\s+@CatchCron\(\)\s+async heldDigestCron/);
    expect(src('src', 'notification', 'notification.module.ts')).toContain('HeldDigestService]');
    expect(src('src', 'app.module.ts')).toContain('RingHoursModule,');
  });
});

// ─── tasks: 30 minutes before ─────────────────────────────────────────────────────────────────────

describe('a task: 30 minutes before its time, once', () => {
  const task = (id: string, over: Row = {}) => ({
    id, title: 'Call Mr. Lee', status: 'pending', dueDate: D('2027-01-04'), dueTime: '10:30', timeRemindedAt: null,
    assignedToId: 'e1', assigneeIds: ['e1', 'e4'], createdAt: bkk('2027-01-03', '12:00'), ...over,
  });
  const make = (tasks: Row[]) => {
    const w = ringWorld({ task: tasks });
    const svc = new TaskService(w.db as never, {} as never, {} as never, {} as never, {} as never, w.notif, w.gate as never);
    return { w, svc };
  };

  it('everybody on it, at 10:00 for 10:30, and not again at 10:05', async () => {
    const { w, svc } = make([task('t1')]);
    expect(await svc.ringTasksBeforeTheirTime(bkk('2027-01-04', '10:00'))).toBe(2);
    expect(w.notices().map((n) => [n.id, n.userId, n.title, n.type])).toEqual([
      ['ring-soon-task-t1-2027-01-04T1030-u1', 'u1', '⏰ In 30 minutes, at 10:30 — Call Mr. Lee', 'task_remind'],
      ['ring-soon-task-t1-2027-01-04T1030-u4', 'u4', '⏰ In 30 minutes, at 10:30 — Call Mr. Lee', 'task_remind'],
    ]);
    w.clock.now = bkk('2027-01-04', '10:05');
    expect(await svc.ringTasksBeforeTheirTime(w.clock.now)).toBe(0);
    await Promise.all([svc.ringTasksBeforeTheirTime(w.clock.now), svc.ringTasksBeforeTheirTime(w.clock.now)]);
    expect(w.notices()).toHaveLength(2);
  });

  it('NEGATIVE - given ten minutes before its time, done, or already rung by its own follow-up: no reminder', async () => {
    const { w, svc } = make([
      task('late', { createdAt: bkk('2027-01-04', '10:10') }),
      task('done', { status: 'done' }),
      task('follow', { timeRemindedAt: bkk('2027-01-03', '12:00') }),
      task('far', { dueTime: '11:30' }),
    ]);
    w.clock.now = bkk('2027-01-04', '10:10');
    expect(await svc.ringTasksBeforeTheirTime(w.clock.now)).toBe(0);
  });

  it('moved to 11:30 after its reminder: reminded again at 11:00', async () => {
    const { w, svc } = make([task('t1')]);
    await svc.ringTasksBeforeTheirTime(bkk('2027-01-04', '10:00'));
    w.t.task[0].dueTime = '11:30';
    w.clock.now = bkk('2027-01-04', '11:00');
    expect(await svc.ringTasksBeforeTheirTime(w.clock.now)).toBe(2);
  });

  it('07:00 for 07:20: written, but silent - held for the 09:00 ring', async () => {
    const { w, svc } = make([task('t1', { dueTime: '07:20', assigneeIds: ['e1'] })]);
    w.clock.now = bkk('2027-01-04', '07:00');
    expect(await svc.ringTasksBeforeTheirTime(w.clock.now)).toBe(1);
    expect(w.screen[0].p.quiet).toBe(true);
    await flush();
    expect(w.push.sendToUser).not.toHaveBeenCalled();
  });

  it('wired: the same job and switch as "Task Time Reached"', () => {
    const svc = src('src', 'task', 'task.service.ts');
    expect(svc).toMatch(/await this\.ringTasksAtTheirTime\(\);\s+await this\.ringTasksBeforeTheirTime\(\);/);
    expect(NOTIFICATIONS.find((n) => n.key === 'task_time_reminder')!.when).toMatch(/^30 minutes before and at the time/);
  });
});

// ─── plans: given, 30 minutes before, at the time ─────────────────────────────────────────────────

describe('a plan: 30 minutes before and at its time, the seller and the people going along', () => {
  const plan = (id: string, over: Row = {}) => ({
    id, agencyId: 'ag1', employeeId: 'e1', planDate: D('2027-01-04'), planTime: '10:30', status: 'pending', workflowTemplate: 'routine_visit',
    actionType: 'visit', createdAt: bkk('2027-01-03', '12:00'), ...over,
  });
  const make = (plans: Row[], attendees: Row[] = []) => {
    const w = ringWorld({ visitPlan: plans, visitAttendee: attendees });
    const svc = new PlanTimeReminderService(w.db as never, w.notif, w.gate as never);
    return { w, svc };
  };

  it('10:00, 10:05, 10:30, 10:35: one reminder each step, for each person', async () => {
    const { w, svc } = make([plan('p1')], [{ id: 'a1', visitPlanId: 'p1', employeeId: 'e4' }]);
    expect(await svc.ringPlansAroundTheirTime(bkk('2027-01-04', '10:00'))).toEqual({ soon: 2, now: 0 });
    expect(await svc.ringPlansAroundTheirTime(bkk('2027-01-04', '10:05'))).toEqual({ soon: 0, now: 0 });
    w.clock.now = bkk('2027-01-04', '10:30');
    expect(await svc.ringPlansAroundTheirTime(w.clock.now)).toEqual({ soon: 0, now: 2 });
    expect(await svc.ringPlansAroundTheirTime(bkk('2027-01-04', '10:35'))).toEqual({ soon: 0, now: 0 });
    expect(w.notices().map((n) => [n.userId, n.type, n.title, n.link])).toEqual([
      ['u1', 'plan_remind', '⏰ In 30 minutes, at 10:30 — We Visit the Agency Office: Trivedi Real Estate', '/visits/p1'],
      ['u4', 'plan_remind', '⏰ In 30 minutes, at 10:30 — We Visit the Agency Office: Trivedi Real Estate', '/visits/p1'],
      ['u1', 'plan_remind', '⏰ It is 10:30 — We Visit the Agency Office: Trivedi Real Estate', '/visits/p1'],
      ['u4', 'plan_remind', '⏰ It is 10:30 — We Visit the Agency Office: Trivedi Real Estate', '/visits/p1'],
    ]);
  });

  it('NEGATIVE - checked in, done, cancelled, no time, another day, or a seller who left: nothing', async () => {
    const { w, svc } = make([
      plan('in', { checkin: { id: 'c1' } }), plan('done', { status: 'done' }), plan('off', { status: 'cancelled' }),
      plan('notime', { planTime: null }), plan('tomorrow', { planDate: D('2027-01-05') }), plan('gone', { employeeId: 'e3' }),
    ]);
    expect(await svc.ringPlansAroundTheirTime(bkk('2027-01-04', '10:30'))).toEqual({ soon: 0, now: 0 });
    expect(w.notices()).toEqual([]);
  });

  it('the open app rings for plan reminders and plans given; the types are the ones the toaster knows', () => {
    const toaster = web('components/NotificationToaster.tsx');
    for (const t of ['plan_assigned', 'plan_remind', 'held_digest', 'task_remind', 'task_assigned']) expect(toaster).toMatch(new RegExp(`RING_TYPES[^\\n]*'${t}'`));
    expect(src('src', 'plan-created', 'plan-time-reminder.service.ts')).toMatch(/@Cron\('\*\/5 7-21 \* \* \*', \{ timeZone: 'Asia\/Bangkok' \}\)\s+@CatchCron\(\)\s+async planTimeCron/);
    expect(src('src', 'plan-created', 'plan-created.module.ts')).toContain('providers: [PlanCreatedService, PlanTimeReminderService]');
    for (const k of ['plan_assigned', 'plan_time_reminder']) {
      expect(NOTIFICATIONS.find((n) => n.key === k)).toMatchObject({ section: 'Planning & Visits', kind: 'auto', channels: ['In-app'] });
    }
  });
});

describe('a plan entered for somebody else rings them', () => {
  const make = (switchOn = true) => {
    const prisma = {
      employee: {
        findMany: jest.fn(async ({ where }: Row) => [
          { id: 'e1', userId: 'u1', isActive: true, user: { isActive: true } },
          { id: 'e2', userId: 'u2', isActive: true, user: { isActive: false } },
          { id: 'e-nina', userId: 'u-mgr', isActive: true, user: { isActive: true } },
        ].filter((e) => (where.id.in as string[]).includes(e.id))),
      },
      agency: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findUnique: jest.fn().mockResolvedValue({ name: 'Nina' }) },
    };
    const notify = { createInAppFor: jest.fn(async () => ({ id: 'n' })) };
    const gate = { isOn: jest.fn(async (k: string) => (k === 'plan_assigned' ? switchOn : true)) };
    return { svc: new PlanCreatedService(prisma as never, notify as never, gate as never), notify };
  };
  const NINA = { id: 'u-mgr', name: 'Nina' };
  const one = (over: Row = {}) => ({ id: 'p1', agencyId: 'ag1', employeeId: 'e1', planDate: D('2027-01-04'), planTime: '10:30', actionType: 'visit', agencyName: 'Trivedi', employeeName: 'Anna', ...over });

  it('the seller is rung, through its own switch, with the day and time', async () => {
    const { svc, notify } = make();
    expect(await svc.ringAssignees(NINA, [one()])).toBe(1);
    expect(notify.createInAppFor).toHaveBeenCalledWith('plan_assigned', 'u1', '🗓️ Nina planned for you: Trivedi, 4 Jan at 10:30 (Visit)',
      'You are reminded 30 minutes before and at the time.', 'plan_assigned', '/visits/p1', { tag: 'plan-assigned-p1' });
  });

  it('several in one save are one ring each seller; their own plan, or an account that cannot sign in, is not rung', async () => {
    const { svc, notify } = make();
    const plans = [one({ id: null, planTime: null }), one({ id: null, planTime: null, planDate: D('2027-01-05') }), one({ employeeId: 'e2' }), one({ employeeId: 'e-nina' })];
    expect(await svc.ringAssignees(NINA, plans)).toBe(1);
    expect((notify.createInAppFor.mock.calls as unknown as unknown[][]).map((c) => [c[1], c[2]])).toEqual([['u1', '🗓️ Nina planned 2 visits for you, 4–5 Jan']]);
  });

  it('switched off: nothing; and it is called from every place a plan is entered', async () => {
    const { svc, notify } = make(false);
    expect(await svc.ringAssignees(NINA, [one()])).toBe(0);
    expect(notify.createInAppFor).not.toHaveBeenCalled();
    expect(src('src', 'plan-created', 'plan-created.service.ts')).toMatch(/async planned\([^)]*\)[^{]*\{\s*\/\/[^\n]*\n\s*await this\.ringAssignees\(actor, plans, opts\);/);
  });
});

// ─── the follow-up ring ───────────────────────────────────────────────────────────────────────────

describe('a follow-up that falls outside the person’s ringing hours waits for 09:00', () => {
  it('held, then rung at the next window', async () => {
    const w = followUpWorld();
    await saveFollowUp(w, { type: 'visit_again', date: '2026-12-09', time: '10:00' });
    w.sent.length = 0;
    const nine = new Date('2026-12-10T02:00:00Z');
    let open = false;
    (w.svc as unknown as { ringHours: unknown }).ringHours = { mayRing: async () => open, nextRingAt: async () => nine };
    expect(await w.svc.ringDue(new Date('2026-12-09T03:00:00Z'))).toBe(0);
    expect(w.sent).toEqual([]);
    expect(w.t.sellerFollowUp[0].nextRingAt).toEqual(nine);
    open = true;
    expect(await w.svc.ringDue(nine)).toBe(1);
  });
});

// ─── the open app ─────────────────────────────────────────────────────────────────────────────────

describe('the toaster makes no sound for a quiet notice', () => {
  const t = web('components/NotificationToaster.tsx');
  it('quiet: no ring, no beep, and the card hides itself', () => {
    expect(t).toContain('const quiet = n.quiet === true;');
    expect(t).toContain("const rings = RING_TYPES.has(String(n.type ?? '')) && !reading && !quiet;");
    expect(t).toMatch(/\} else \{\s*if \(!quiet\) beep\(\);\s*setTimeout\(\(\) => remove\(key\), AUTO_HIDE_MS\);/);
  });
});
