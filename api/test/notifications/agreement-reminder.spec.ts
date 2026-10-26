import 'reflect-metadata';
import { ReminderService } from '../../src/notifications/reminder.service';

/**
 * Agency agreement expiry reaches two different audiences, and one of them could go quiet without
 * saying so.
 *
 * `runAgreementReminders` (08:15) tells the agency's ASSIGNED SELLERS at 30/15/7 days.
 * `contractExpiryAlerts` (inside the 08:00 job) tells MANAGERS at 90/60/30/7, for every agency
 * whether or not anybody is assigned — so an unassigned agency is not invisible, which is what I
 * first reported and had to correct.
 *
 * What was true: the seller job skipped an unassigned agency in complete silence — no notification,
 * no log line — so "no reminder was sent" and "no agency was due" looked identical to anybody
 * reading the logs. And its two message strings were the last Thai text left in an API-side
 * message, against the app's own English-only rule.
 */

function make(agencies: { name: string; agreementExpiry: Date | null; assignees: string[] }[]) {
  const created: { userId: string; title: string; body: string }[] = [];
  const pushed: string[] = [];
  const logs: { level: 'log' | 'warn'; text: string }[] = [];

  const prisma = {
    agency: {
      findMany: async ({ where }: { where: { agreementExpiry: { gte: Date; lt: Date } } }) => (
        agencies
          .filter((a) => a.agreementExpiry && a.agreementExpiry >= where.agreementExpiry.gte && a.agreementExpiry < where.agreementExpiry.lt)
          .map((a) => ({
            name: a.name,
            agreementExpiry: a.agreementExpiry,
            assignments: a.assignees.map((userId) => ({ employee: { id: `e-${userId}`, name: userId, userId } })),
          }))
      ),
    },
    inAppNotification: {
      create: async ({ data }: { data: { userId: string; title: string; body: string } }) => {
        created.push(data);
        return data;
      },
    },
    // notifEnabled() reads `isEnabled`; a missing row also counts as on
    notificationSetting: { findUnique: async () => ({ isEnabled: true }) },
  };

  const service = new ReminderService(
    prisma as never,
    {} as never,
    {} as never,
    { sendToUser: async (uid: string) => { pushed.push(uid); } } as never,
    { channelOn: async () => true } as never,
  );
  // the gate is read through a module-level helper; the fake setting above answers it
  (service as unknown as { logger: unknown }).logger = {
    log: (text: string) => logs.push({ level: 'log', text }),
    warn: (text: string) => logs.push({ level: 'warn', text }),
    debug: () => {},
    error: () => {},
  };
  return { service, created, pushed, logs };
}

const inDays = (n: number) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return d;
};

describe('the seller reminder', () => {
  it('reaches every assigned seller of an agency that is due', async () => {
    const { service, created, pushed } = make([
      { name: 'Enlight Property', agreementExpiry: inDays(30), assignees: ['u-a', 'u-b'] },
    ]);
    await service.runAgreementReminders();
    expect(created.map((c) => c.userId).sort()).toEqual(['u-a', 'u-b']);
    expect(pushed.sort()).toEqual(['u-a', 'u-b']);
  });

  it('fires at 30, 15 and 7 days and nowhere in between', async () => {
    const { service, created } = make([
      { name: 'Due 30', agreementExpiry: inDays(30), assignees: ['u-a'] },
      { name: 'Due 21', agreementExpiry: inDays(21), assignees: ['u-a'] },
      { name: 'Due 15', agreementExpiry: inDays(15), assignees: ['u-a'] },
      { name: 'Due 7', agreementExpiry: inDays(7), assignees: ['u-a'] },
    ]);
    await service.runAgreementReminders();
    const names = created.map((c) => c.body.split(' —')[0]).sort();
    expect(names).toEqual(['Due 15', 'Due 30', 'Due 7']);
  });
});

describe('an agency with nobody assigned', () => {
  it('sends no seller reminder — there is no seller to send one to', async () => {
    const { service, created, pushed } = make([
      { name: 'Orphan Agency', agreementExpiry: inDays(15), assignees: [] },
    ]);
    await service.runAgreementReminders();
    expect(created).toEqual([]);
    expect(pushed).toEqual([]);
  });

  it('but says so, instead of passing in silence', async () => {
    // the skip and "no agency was due" used to look identical in the log
    const { service, logs } = make([
      { name: 'Orphan Agency', agreementExpiry: inDays(15), assignees: [] },
    ]);
    await service.runAgreementReminders();
    const warn = logs.find((l) => l.level === 'warn');
    expect(warn?.text).toMatch(/1 agency\(ies\) have no active seller/);
    expect(warn?.text).toMatch(/15d/);
  });

  it('counts them per milestone rather than reporting one lump', async () => {
    const { service, logs } = make([
      { name: 'A', agreementExpiry: inDays(30), assignees: [] },
      { name: 'B', agreementExpiry: inDays(30), assignees: [] },
      { name: 'C', agreementExpiry: inDays(7), assignees: [] },
    ]);
    await service.runAgreementReminders();
    const warns = logs.filter((l) => l.level === 'warn').map((l) => l.text);
    expect(warns.some((t) => t.includes('(30d)') && t.includes('2 agency'))).toBe(true);
    expect(warns.some((t) => t.includes('(7d)') && t.includes('1 agency'))).toBe(true);
  });

  it('says nothing at all on a day when no agency is due', async () => {
    const { service, logs } = make([
      { name: 'Not due', agreementExpiry: inDays(99), assignees: [] },
    ]);
    await service.runAgreementReminders();
    expect(logs.filter((l) => l.level === 'warn')).toEqual([]);
  });
});

describe('what the message says', () => {
  it('is English, like every other message this API sends', async () => {
    const { service, created } = make([
      { name: 'Enlight Property', agreementExpiry: inDays(15), assignees: ['u-a'] },
    ]);
    await service.runAgreementReminders();
    const thai = /[฀-๿]/;
    expect(thai.test(created[0].title)).toBe(false);
    expect(thai.test(created[0].body)).toBe(false);
  });

  it('names the agency, the days left and the date', async () => {
    const due = inDays(15);
    const { service, created } = make([
      { name: 'Enlight Property', agreementExpiry: due, assignees: ['u-a'] },
    ]);
    await service.runAgreementReminders();
    expect(created[0].body).toContain('Enlight Property');
    expect(created[0].body).toContain('15 days');
    expect(created[0].body).toContain(due.toISOString().slice(0, 10));
  });

  it('reads as urgent only at the last milestone', async () => {
    const { service, created } = make([
      { name: 'Far', agreementExpiry: inDays(30), assignees: ['u-a'] },
      { name: 'Near', agreementExpiry: inDays(7), assignees: ['u-a'] },
    ]);
    await service.runAgreementReminders();
    const far = created.find((c) => c.body.startsWith('Far'))!;
    const near = created.find((c) => c.body.startsWith('Near'))!;
    expect(far.title).toContain('reminder');
    expect(near.title).toContain('expires soon');
  });

  it('survives an agreement with no expiry date recorded', async () => {
    // it cannot be selected by the date window, but the formatter must not throw if it ever is
    const { service } = make([{ name: 'No date', agreementExpiry: null, assignees: ['u-a'] }]);
    await expect(service.runAgreementReminders()).resolves.toBeUndefined();
  });
});
