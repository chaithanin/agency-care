import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';

import { ReminderService } from '../../src/notifications/reminder.service';
import { splitRecipients } from '../../src/notifications/live-recipients';
import { graceDays } from '../../src/deals/deal-completeness';

/**
 * The 09:10 deal-info nudge failed in the database every morning (Cloud SQL, every day from at
 * least 2026-12-02 to 2026-12-31, at 02:10:00 UTC):
 *
 *   insert or update on table "in_app_notifications" violates foreign key constraint
 *   "in_app_notifications_user_id_fkey"
 *
 * The nudge writes one message per seller, to the deal's `saleId`. That column has no foreign key,
 * so a deal keeps the id after the seller's account is deleted. `in_app_notifications.user_id` does
 * have one, so that one write failed. Its `.catch(() => {})` hid it, and the log line still counted
 * that seller as reminded ("20 seller(s) reminded" on 12-31, one of them nobody).
 *
 * Now the job checks the accounts first. It writes only to active ones, skips deleted and
 * deactivated ones, says so in one warning with counts and no ids or names, and every other seller
 * is still reminded.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

const DAY = 86_400_000;

interface Account { id: string; isActive: boolean }

function make(opts: { sellers: string[]; accounts: Account[]; lookupFails?: boolean }) {
  const created: string[] = [];
  const failedWrites: string[] = [];
  const pushed: string[] = [];
  const logs: { level: 'log' | 'warn' | 'error'; text: string }[] = [];
  const lookups: unknown[] = [];

  // One incomplete deal per seller id given, past the grace period. A bare deal is missing nearly
  // every field, which is all the job needs to decide it is due.
  const since = new Date(Date.now() - (graceDays() + 2) * DAY);
  const deals = opts.sellers.map((saleId, i) => ({
    id: `d-${i}`, saleId, dealName: `Deal ${i}`, bookingNo: null, leadId: null,
    incompleteSince: since, status: 'open',
  }));
  const ids = new Set(opts.accounts.map((a) => a.id));

  const prisma = {
    notificationSetting: { findUnique: async () => ({ isEnabled: true }) },
    dealStage: { findMany: async () => [{ key: 'open', isWon: false, isLost: false }] },
    booking: {
      findMany: async () => deals,
      updateMany: async () => ({ count: 0 }),
    },
    customerLead: { findMany: async () => [] },
    user: {
      findMany: async (args: { where: { id: { in: string[] } } }) => {
        lookups.push(args);
        if (opts.lookupFails) throw new Error('connection reset');
        return opts.accounts.filter((a) => args.where.id.in.includes(a.id));
      },
    },
    inAppNotification: {
      // the real table's foreign key: an id with no users row is refused
      create: async ({ data }: { data: { userId: string } }) => {
        if (!ids.has(data.userId)) {
          failedWrites.push(data.userId);
          throw new Error('violates foreign key constraint "in_app_notifications_user_id_fkey"');
        }
        created.push(data.userId);
        return data;
      },
    },
  };

  const service = new ReminderService(
    prisma as never,
    {} as never,
    {} as never,
    { sendToUser: async (uid: string) => { pushed.push(uid); } } as never,
    { channelOn: async () => true } as never,
  );
  (service as unknown as { logger: unknown }).logger = {
    log: (text: string) => logs.push({ level: 'log', text }),
    warn: (text: string) => logs.push({ level: 'warn', text }),
    error: (text: string) => logs.push({ level: 'error', text }),
    debug: () => {},
  };
  return { service, created, failedWrites, pushed, logs, lookups };
}

describe('splitRecipients', () => {
  it('sorts ids into active, deleted and deactivated, each id once', () => {
    const r = splitRecipients(
      ['u-a', 'u-gone', 'u-a', 'u-left', 'u-b'],
      [{ id: 'u-a', isActive: true }, { id: 'u-b', isActive: true }, { id: 'u-left', isActive: false }],
    );
    expect([...r.live].sort()).toEqual(['u-a', 'u-b']);
    expect(r.missing).toEqual(['u-gone']);
    expect(r.inactive).toEqual(['u-left']);
  });

  it('an empty list is an empty answer, not an error', () => {
    const r = splitRecipients([], []);
    expect(r.live.size).toBe(0);
    expect(r.missing).toEqual([]);
    expect(r.inactive).toEqual([]);
  });
});

describe('the 09:10 deal-info nudge and a seller who no longer has an account', () => {
  const accounts: Account[] = [
    { id: 'u-a', isActive: true },
    { id: 'u-b', isActive: true },
    { id: 'u-left', isActive: false },
  ];

  it('never writes a notification for a deleted account, so the foreign key is never hit', async () => {
    const { service, created, failedWrites } = make({ sellers: ['u-a', 'u-gone', 'u-b'], accounts });
    await service.runDealInfoNudge();
    expect(failedWrites).toEqual([]);
    expect(created.sort()).toEqual(['u-a', 'u-b']);
  });

  it('every other seller in the same run is still reminded, in-app and on the phone', async () => {
    const { service, created, pushed } = make({ sellers: ['u-gone', 'u-a', 'u-left', 'u-b', 'u-a'], accounts });
    await service.runDealInfoNudge();
    expect(created.sort()).toEqual(['u-a', 'u-b']);
    expect(pushed.sort()).toEqual(['u-a', 'u-b']);
  });

  it('a deactivated seller gets neither the in-app message nor the phone push', async () => {
    const { service, created, pushed } = make({ sellers: ['u-left', 'u-a'], accounts });
    await service.runDealInfoNudge();
    expect(created).not.toContain('u-left');
    expect(pushed).not.toContain('u-left');
  });

  it('looks the accounts up ONCE for the run, not once per seller', async () => {
    const { service, lookups } = make({ sellers: ['u-a', 'u-b', 'u-gone', 'u-left'], accounts });
    await service.runDealInfoNudge();
    expect(lookups).toHaveLength(1);
  });

  it('says so in ONE plain warning that names the job, with counts and no ids or names', async () => {
    const { service, logs } = make({ sellers: ['u-gone', 'u-gone', 'u-left', 'u-a'], accounts });
    await service.runDealInfoNudge();
    const warns = logs.filter((l) => l.level === 'warn');
    expect(warns).toHaveLength(1);
    const w = warns[0].text;
    expect(w).toMatch(/^Deal info nudge: /);
    expect(w).toMatch(/skipped 1 seller\(s\) with no account and 1 deactivated seller\(s\)/);
    // u-gone holds two deals and u-left one
    expect(w).toMatch(/3 deal\(s\) past \d+d nobody was told about/);
    // where to fix it, so the warning is something somebody can act on
    expect(w).toMatch(/Reports > Incomplete Deals/);
    expect(w).not.toMatch(/u-gone|u-left|u-a/);
    expect(logs.some((l) => l.level === 'error')).toBe(false);
  });

  it('the summary line counts only the sellers who were actually reminded', async () => {
    const { service, logs } = make({ sellers: ['u-gone', 'u-a', 'u-b', 'u-b'], accounts });
    await service.runDealInfoNudge();
    const done = logs.find((l) => l.level === 'log' && /seller\(s\) reminded/.test(l.text));
    expect(done?.text).toMatch(/Deal info nudge: 2 seller\(s\) reminded at \d+:00 about 3 deal\(s\)/);
  });

  it('no warning on a normal morning, when every seller still has an account', async () => {
    const { service, logs, created } = make({ sellers: ['u-a', 'u-b'], accounts });
    await service.runDealInfoNudge();
    expect(logs.filter((l) => l.level === 'warn')).toEqual([]);
    expect(created.sort()).toEqual(['u-a', 'u-b']);
  });

  it('if the account lookup fails, every seller is still tried and one bad id stops no one', async () => {
    const { service, created, failedWrites, logs } = make({ sellers: ['u-gone', 'u-a', 'u-b'], accounts, lookupFails: true });
    await service.runDealInfoNudge();
    // the old behaviour, which is what failing open means here: the bad id fails alone
    expect(failedWrites).toEqual(['u-gone']);
    expect(created.sort()).toEqual(['u-a', 'u-b']);
    expect(logs.some((l) => l.level === 'error')).toBe(false);
    expect(logs.some((l) => /seller\(s\) reminded/.test(l.text))).toBe(true);
  });
});

describe('the code keeps the check where it belongs', () => {
  const service = SRC('notifications', 'reminder.service.ts');
  const start = service.indexOf('async runDealInfoNudge()');
  const method = service.slice(start, service.indexOf('\n  @Cron(', start));

  it('the accounts are checked before the send loop, and the loop skips anyone not live', () => {
    const lookup = method.indexOf('this.prisma.user.findMany(');
    const loop = method.indexOf('for (const [userId, items] of bySeller)');
    expect(lookup).toBeGreaterThan(-1);
    expect(lookup).toBeLessThan(loop);
    expect(method.slice(loop, loop + 120)).toMatch(/if \(!live\.has\(userId\)\) continue;/);
    expect(method).toMatch(/select: \{ id: true, isActive: true \}/);
  });

  it('each write still has its own catch, so a race with a delete cannot stop the run', () => {
    const loop = method.slice(method.indexOf('for (const [userId, items] of bySeller)'));
    expect(loop).toMatch(/inAppCreate\(\{[\s\S]*?\}\)\.catch\(\(\) => \{\}\)/);
  });
});
