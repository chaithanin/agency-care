import { readFileSync } from 'fs';
import { join } from 'path';
import { DAILY_KEY, DEFAULT_TIME, dueToSend, sellerDayText, sellerDays, type DailyDeal } from '../../src/deals/follow-up-daily.rules';
import { FollowUpDailyService } from '../../src/deals/follow-up-daily.service';
import { PLAN_ACTION } from '../../src/deals/online-follow-up.rules';
import { cronOfTime, timeOfCron } from '../../src/notification-gate/notify-time';
import { NOTIFICATIONS } from '../../src/notification-gate/registry';

/**
 * "The seller gets a daily reminder" (owner, 2026-12-09, 53.jpg): one in-app message each morning with
 * the follow-ups due today, the overdue ones and the online customers still in their 3-day plan.
 * Nothing here sends: the notification service is a fake that only records what it was asked.
 */

// 08:10 Bangkok, Friday 11 Dec 2026
const AT_810 = new Date('2026-12-11T01:10:00.000Z');
const TODAY_AT = (hhmm: string) => new Date(`2026-12-11T${hhmm}:00+07:00`);

describe('the time', () => {
  it('kept as the setting cron, read back as a time of day', () => {
    expect(timeOfCron('10 8 * * *')).toBe('08:10');
    expect(timeOfCron('0 17 * * *')).toBe('17:00');
    expect(timeOfCron('*/15 * * * *')).toBeNull();
    expect(timeOfCron('0 8 * * 1-6')).toBeNull();
    expect(timeOfCron('')).toBeNull();
    expect(cronOfTime('08:10')).toBe('10 8 * * *');
    expect(cronOfTime('7:5')).toBeNull();
    expect(timeOfCron(cronOfTime('23:59'))).toBe('23:59');
  });

  it('sends in the half hour from the set time, Bangkok', () => {
    expect(dueToSend(AT_810, '08:10')).toBe(true);
    expect(dueToSend(TODAY_AT('08:39'), '08:10')).toBe(true);
    expect(dueToSend(TODAY_AT('08:40'), '08:10')).toBe(false);
    expect(dueToSend(TODAY_AT('08:09'), '08:10')).toBe(false);
    expect(DEFAULT_TIME).toBe('08:10');
  });

  it('is on the Notification Center page, on by default, in-app, with its time', () => {
    const n = NOTIFICATIONS.find((x) => x.key === DAILY_KEY)!;
    expect(n).toMatchObject({ kind: 'auto', defaultOn: true, channels: ['In-app'], defaultTime: '08:10' });
    expect(readFileSync(join(__dirname, '../../src/prisma/prisma.service.ts'), 'utf8')).toContain("['follow_up_daily', 'Daily Follow-up List', '10 8 * * *', false],");
    const page = readFileSync(join(__dirname, '../../../web/src/components/NotificationSwitches.tsx'), 'utf8');
    expect(page).toContain('{ cronTime: `${Number(m[2])} ${Number(m[1])} * * *` }');
  });
});

const deal = (id: string, saleId: string | null, next: string | null, name = id): DailyDeal => ({
  id, saleId, customerName: name, bookingNo: null, nextFollowUpAt: next ? new Date(next) : null,
});

describe("each seller's list", () => {
  const deals = [
    deal('a', 'u1', '2026-12-11T07:00:00.000Z', 'Anna'),     // today 14:00
    deal('b', 'u1', '2026-12-09T03:00:00.000Z', 'Mr. Lee'),  // overdue
    deal('c', 'u1', '2026-12-11T03:30:00.000Z', 'Khun Dao'), // in plan: listed there only
    deal('d', 'u2', '2026-12-20T03:00:00.000Z'),             // later: nothing for u2
    deal('e', null, '2026-12-09T03:00:00.000Z'),             // nobody's
    deal('f', 'u3', null, 'Mark'),                           // plan of another seller: not u3's plan
  ];
  const plans = new Map([
    ['c', { start: '2026-12-10', sellerId: 'u1' }],
    ['f', { start: '2026-12-11', sellerId: 'u-old' }],
  ]);

  it('today, overdue and the plan; a seller with nothing gets nothing', () => {
    expect(sellerDays(deals, plans, AT_810)).toEqual([
      { userId: 'u1', today: ['Anna'], overdue: ['Mr. Lee'], plan: [{ name: 'Khun Dao', day: 2 }] },
    ]);
  });

  it('a plan over is no longer listed as one', () => {
    const s = sellerDays([deal('c', 'u1', null, 'Khun Dao')], new Map([['c', { start: '2026-12-08', sellerId: 'u1' }]]), AT_810);
    expect(s).toEqual([]);
  });

  it('the message', () => {
    expect(sellerDayText({ userId: 'u1', today: ['Anna'], overdue: ['Mr. Lee'], plan: [{ name: 'Khun Dao', day: 2 }] })).toEqual({
      title: '📋 Your follow-ups today (3)',
      body: 'Today: 1 — Anna\nOverdue: 1 — Mr. Lee\nOnline 3-day follow-up: Khun Dao (day 2 of 3)',
    });
    const many = sellerDayText({ userId: 'u1', today: ['A', 'B', 'C', 'D', 'E', 'F', 'G'], overdue: [], plan: [] });
    expect(many.body).toBe('Today: 7 — A, B, C, D, E and 2 more');
  });
});

function world(opts: { setting?: { isEnabled: boolean; cronTime: string } | null; told?: string[] } = {}) {
  const sent: unknown[][] = [];
  const prisma: any = {
    notificationSetting: { findUnique: jest.fn(async () => (opts.setting === undefined ? { isEnabled: true, cronTime: '10 8 * * *' } : opts.setting)) },
    inAppNotification: { findMany: jest.fn(async () => (opts.told ?? []).map((userId) => ({ userId }))) },
    dealStage: { findMany: jest.fn(async () => [{ key: 'open' }]) },
    auditLog: { findMany: jest.fn(async () => [{ entityId: 'c', metadata: { action: PLAN_ACTION, start: '2026-12-11', sellerId: 'u2' } }]) },
    booking: {
      findMany: jest.fn(async () => [
        deal('a', 'u1', '2026-12-11T07:00:00.000Z', 'Anna'),
        deal('c', 'u2', '2026-12-11T03:00:00.000Z', 'Khun Dao'),
      ]),
    },
  };
  const notify: any = { createInAppFor: jest.fn(async (...a: unknown[]) => { sent.push(a); return { id: `n${sent.length}` }; }) };
  return { svc: new FollowUpDailyService(prisma, notify), prisma, notify, sent };
}

describe('the job', () => {
  it('at its time: one message to each seller with something due, through the switch of its own', async () => {
    const w = world();
    expect(await w.svc.run(AT_810)).toEqual({ sent: 2 });
    expect(w.sent.map((a) => [a[0], a[1], a[4], a[5]])).toEqual([[DAILY_KEY, 'u1', DAILY_KEY, '/tasks'], [DAILY_KEY, 'u2', DAILY_KEY, '/tasks']]);
    expect(w.sent[1][3]).toBe('Online 3-day follow-up: Khun Dao (day 1 of 3)');
  });

  it('not twice in a day', async () => {
    const w = world({ told: ['u1'] });
    expect(await w.svc.run(AT_810)).toEqual({ sent: 1 });
    expect(w.sent.map((a) => a[1])).toEqual(['u2']);
  });

  it('switched off: nothing is read or sent', async () => {
    const w = world({ setting: { isEnabled: false, cronTime: '10 8 * * *' } });
    expect(await w.svc.run(AT_810, { force: true })).toEqual({ sent: 0, skipped: 'switched off' });
    expect(w.prisma.booking.findMany).not.toHaveBeenCalled();
    expect(w.sent).toEqual([]);
  });

  it('at another time, nothing; at the time a manager set, it sends', async () => {
    expect((await world().svc.run(TODAY_AT('09:00'))).sent).toBe(0);
    const moved = world({ setting: { isEnabled: true, cronTime: '0 9 * * *' } });
    expect((await moved.svc.run(AT_810)).sent).toBe(0);
    expect((await moved.svc.run(TODAY_AT('09:00'))).sent).toBe(2);
    // a setting row not seeded yet: the default time
    expect((await world({ setting: null }).svc.run(AT_810)).sent).toBe(2);
  });

  it('runs every 10 minutes under the cron lease, in-app only', () => {
    const src = readFileSync(join(__dirname, '../../src/deals/follow-up-daily.service.ts'), 'utf8');
    expect(src).toContain("@Cron('*/10 * * * *', { timeZone: 'Asia/Bangkok' })\n  @CatchCron()");
    expect(src).not.toMatch(/pushText|notifyEmployee|sendEmail/);
  });
});
