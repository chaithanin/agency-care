import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { OmnichannelService, periodInstants } from '../../src/omnichannel/omnichannel.service';
import { OmnichannelRollupService, bkkDate, DAY_BASIS } from '../../src/omnichannel/omnichannel-rollup.service';
import { PrService } from '../../src/pr/pr.service';
import { SmartNotificationService } from '../../src/notification/smart-notification.service';

/**
 * The last places that still cut a day at UTC midnight (owner, 2026-11-28: "fix all").
 *
 * Reports and the dashboard moved to the Bangkok day in #327 and on 2026-11-16/19. A sweep of every
 * date filter in api/src (306 of them) left these: the Omnichannel tab of /reports — both its stored
 * daily figures and its live lead / booking / broadcast counts — and Purchase Requests, whose Overdue
 * counted a PR on its own due date and whose "due in 3 days" reminder went out four days early.
 *
 * The clock below is 20 November 03:00 in Bangkok, which is still 19 November in UTC: the hour that
 * shows the difference.
 */
const AT = new Date('2026-11-19T20:00:00.000Z');
const API = join(__dirname, '..', '..');

beforeEach(() => jest.useFakeTimers({ now: AT, doNotFake: ['nextTick', 'setImmediate'] }));
afterEach(() => jest.useRealTimers());

/** Records every Prisma call so the built `where` can be read back. */
function spyDb(extra: Record<string, unknown> = {}) {
  const calls: { model: string; args: any }[] = [];
  const model = (name: string) =>
    new Proxy({}, {
      get: (_t, op: string) => (args: any) => {
        calls.push({ model: `${name}.${op}`, args });
        if (op.includes('Many') || op === 'groupBy') return Promise.resolve([]);
        if (op === 'count') return Promise.resolve(0);
        if (op === 'aggregate') return Promise.resolve({ _count: { _all: 0 }, _sum: {} });
        return Promise.resolve(null);
      },
    });
  const db: any = new Proxy(extra, { get: (t, name: string) => (name in t ? (t as any)[name] : model(name)) });
  return { db, calls };
}

describe('Omnichannel counts by the Bangkok day', () => {
  it('a From-To pair is the instants those days span in Bangkok, half-open', () => {
    const r = periodInstants({ from: '2026-11-19', to: '2026-11-19' });
    expect(r.gte.toISOString()).toBe('2026-11-18T17:00:00.000Z');
    expect(r.lt.toISOString()).toBe('2026-11-19T17:00:00.000Z');
  });

  it('the Lead Journey and Broadcasts panels query those instants, where they used T23:59:59Z', async () => {
    const { db, calls } = spyDb();
    const svc = new OmnichannelService(db);
    await svc.funnel({ from: '2026-11-01', to: '2026-11-19' } as never);
    await svc.broadcasts({ from: '2026-11-01', to: '2026-11-19' } as never);
    for (const m of ['booking.groupBy', 'broadcast.aggregate']) {
      const createdAt = calls.find((c) => c.model === m)!.args.where.createdAt;
      expect(createdAt.gte.toISOString()).toBe('2026-10-31T17:00:00.000Z');
      expect(createdAt.lt.toISOString()).toBe('2026-11-19T17:00:00.000Z');
      expect(createdAt.lte).toBeUndefined();
    }
  });

  it('Project interest buckets a lead by its Bangkok date in SQL', async () => {
    const sql: string[] = [];
    const { db } = spyDb({ $queryRawUnsafe: (q: string) => { sql.push(q); return Promise.resolve([]); } });
    await new OmnichannelService(db).projectInterest({ from: '2026-11-01', to: '2026-11-19' } as never);
    expect(sql[0]).toContain(`date((l."created_at" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok') BETWEEN $1::date AND $2::date`);
  });
});

describe('the Omnichannel daily rollup', () => {
  /** A fake Prisma for the rollup: every raw call is recorded with its SQL and parameters. */
  function rollupDb(opts: { rows?: any[]; stale?: number } = {}) {
    const queries: { sql: string; params: unknown[] }[] = [];
    const execs: { sql: string; params: unknown[] }[] = [];
    const transactions: any[][] = [];
    const db: any = {
      $queryRawUnsafe: (sql: string, ...params: unknown[]) => {
        queries.push({ sql, params });
        if (sql.includes('IS DISTINCT FROM')) return Promise.resolve([{ n: opts.stale ?? 0 }]);
        return Promise.resolve(opts.rows ?? []);
      },
      $executeRawUnsafe: (sql: string, ...params: unknown[]) => {
        const e = { sql, params };
        execs.push(e);
        return Object.assign(Promise.resolve(0), e);
      },
      $transaction: (ops: any[]) => { transactions.push(ops); return Promise.resolve([]); },
    };
    return { db, queries, execs, transactions };
  }
  const row = (day: string) => ({
    stat_date: new Date(`${day}T00:00:00.000Z`), channel: 'line', new_contacts: 1, conversations_opened: 1,
    first_response_sum_sec: 60, first_response_count: 1, response_sum_sec: 60, response_count: 1,
    within_5min: 1, within_15min: 1, over_30min: 0, awaiting_reply: 0, messages_in: 2, messages_out: 1,
  });

  it('every bucket is the Bangkok date of a TIMESTAMP(3) column, never date() of the UTC value', async () => {
    const { db, queries } = rollupDb();
    await new OmnichannelRollupService(db).rollup(30);
    const source = queries.find((q) => q.sql.includes('WITH base AS'))!.sql;
    expect(source).not.toMatch(/\bdate\((in_at|sent_at|min\(sent_at\)|remote_created_at)\)/);
    expect(source.match(/AT TIME ZONE 'UTC'\) AT TIME ZONE 'Asia\/Bangkok'/g)!.length).toBe(9);
    expect(bkkDate('x')).toBe(`date((x AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok')`);
  });

  it("the window ends on Bangkok's today — at 03:00 local the UTC date is still yesterday", async () => {
    const { db, queries } = rollupDb();
    const out = await new OmnichannelRollupService(db).rollup(30);
    expect(out).toMatchObject({ from: '2026-10-21', to: '2026-11-20' });
    expect(queries.find((q) => q.sql.includes('WITH base AS'))!.params).toEqual(['2026-10-21', '2026-11-20']);
  });

  it('replaces the window in one transaction — a day whose rows moved away is not left with its old figures', async () => {
    const { db, transactions } = rollupDb({ rows: [row('2026-11-20')] });
    await new OmnichannelRollupService(db).rollup(30);
    expect(transactions).toHaveLength(1);
    const [clear, insert] = transactions[0];
    expect(clear.sql).toContain('DELETE FROM "omnichannel_daily_stats" WHERE "contact_type" IS NULL AND "stat_date" BETWEEN $2::date AND $1::date');
    expect(clear.params).toEqual(['2026-11-20', '2026-10-21']);
    expect(insert.sql).toContain('"computed_at","day_basis")');
    expect(insert.params.filter((p: unknown) => p === DAY_BASIS)).toHaveLength(2); // the channel row and the all-channels row
    expect(DAY_BASIS).toBe('Asia/Bangkok');
  });

  it('a window with no data at all is still cleared', async () => {
    const { db, execs, transactions } = rollupDb({ rows: [] });
    await new OmnichannelRollupService(db).rollup(30);
    expect(transactions).toHaveLength(0);
    expect(execs.some((e) => e.sql.startsWith('DELETE FROM "omnichannel_daily_stats" WHERE "contact_type"'))).toBe(true);
  });

  it('the hourly job rebuilds ALL history once while any row is on the old UTC basis, then 30 days', async () => {
    const stale = rollupDb({ stale: 5, rows: [row('2026-11-20')] });
    await new OmnichannelRollupService(stale.db).hourly();
    const src = stale.queries.find((q) => q.sql.includes('WITH base AS'))!;
    expect(src.params[0]).toBe('2025-10-13'); // 13 months x 31 days back
    expect(stale.transactions[0][0].sql).toContain('"stat_date" <= $1::date'); // no lower bound: nothing old survives

    const healed = rollupDb({ stale: 0 });
    await new OmnichannelRollupService(healed.db).hourly();
    expect(healed.queries.find((q) => q.sql.includes('WITH base AS'))!.params[0]).toBe('2026-10-21');
  });

  it('the conversion is only right for timestamp-WITHOUT-zone columns — the DDL it relies on is pinned', () => {
    const prismaSvc = readFileSync(join(API, 'src', 'prisma', 'prisma.service.ts'), 'utf8');
    const table = (name: string) => {
      const at = prismaSvc.indexOf(`CREATE TABLE IF NOT EXISTS "${name}"`);
      expect(at).toBeGreaterThan(-1);
      return prismaSvc.slice(at, prismaSvc.indexOf(')`', at) + 1 || undefined);
    };
    expect(table('respondio_messages')).toMatch(/"sent_at" TIMESTAMP\(3\)/);
    expect(table('respondio_contacts')).toMatch(/"remote_created_at" TIMESTAMP\(3\)/);
    expect(prismaSvc.slice(prismaSvc.indexOf('CREATE TABLE IF NOT EXISTS "customer_leads"'))).toMatch(/^[\s\S]{0,3000}?"created_at" TIMESTAMP\(3\)/);
    expect(prismaSvc).toContain('ALTER TABLE "omnichannel_daily_stats" ADD COLUMN IF NOT EXISTS "day_basis" TEXT');
  });
});

describe('Purchase Requests', () => {
  function prDb() {
    const { db, calls } = spyDb({ $queryRaw: () => Promise.resolve([{ avg_days: 0 }]) });
    return { db, calls };
  }

  it('Overdue is due BEFORE today, so a PR is not overdue on its own due date', async () => {
    const { db, calls } = prDb();
    await new PrService(db, {} as never, {} as never).dashboard('admin', 'u1');
    const counts = calls.filter((c) => c.model === 'purchaseRequest.count').map((c) => c.args.where);
    const overdue = counts.find((w) => w.dueDate)!;
    expect(overdue.dueDate.lt.toISOString()).toBe('2026-11-20T00:00:00.000Z'); // Bangkok's today, as a date key
  });

  it("Completed today starts when today began in Bangkok, not at server (UTC) midnight", async () => {
    const { db, calls } = prDb();
    await new PrService(db, {} as never, {} as never).dashboard('admin', 'u1');
    const done = calls.filter((c) => c.model === 'purchaseRequest.count').map((c) => c.args.where).find((w) => w.closedAt)!;
    expect(done.closedAt.gte.toISOString()).toBe('2026-11-19T17:00:00.000Z');
  });

  it('the list filter is the Bangkok days, half-open', async () => {
    const { db, calls } = prDb();
    await new PrService(db, {} as never, {} as never).findAll({ from: '2026-11-19', to: '2026-11-19' } as never).catch(() => undefined);
    const createdAt = calls.find((c) => c.model === 'purchaseRequest.findMany')?.args.where.createdAt;
    expect(createdAt.gte.toISOString()).toBe('2026-11-18T17:00:00.000Z');
    expect(createdAt.lt.toISOString()).toBe('2026-11-19T17:00:00.000Z');
  });

  it('"Due in 3 days" picks the PR due three Bangkok days ahead, not four', async () => {
    jest.setSystemTime(new Date('2026-11-20T01:15:00.000Z')); // the 08:15 Bangkok run
    const { db, calls } = spyDb();
    const svc = new SmartNotificationService(db, { get: () => undefined } as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    await svc.runPrDueReminder();
    const due = calls.find((c) => c.model === 'purchaseRequest.findMany')!.args.where.dueDate;
    expect(due.gte.toISOString()).toBe('2026-11-23T00:00:00.000Z');
    expect(due.lt.toISOString()).toBe('2026-11-24T00:00:00.000Z');
  });
});

describe('no server-clock midnight is left where a Bangkok date is meant', () => {
  for (const rel of [
    'src/pr/pr.service.ts', 'src/home/home.service.ts', 'src/automation/automation.service.ts',
    'src/notification/agency-line-bot.service.ts', 'src/notification/messaging.service.ts',
    'src/omnichannel/omnichannel.service.ts', 'src/omnichannel/omnichannel-rollup.service.ts',
  ]) {
    it(rel.replace('src/', ''), () => {
      const code = readFileSync(join(API, rel), 'utf8').split('\n').filter((l) => !/^\s*(\*|\/\/)/.test(l)).join('\n');
      expect(code).not.toMatch(/setHours\(0/);
      expect(code).not.toMatch(/new Date\(\)\.toISOString\(\)\.slice\(0, ?10\)/);
      expect(code).not.toMatch(/T23:59:59\.999Z/);
      expect(code).not.toMatch(/dueDate: \{ lt: new Date\(\) \}/);
    });
  }

  it('notifications/reminder.service.ts: the PR summary counts overdue before today', () => {
    // Its one setHours(0) is in the agreement reminder, a cron pinned to 08:15 Bangkok - an hour at
    // which the UTC date IS the Bangkok date - so it is left as it is, with its own test.
    const code = readFileSync(join(API, 'src', 'notifications', 'reminder.service.ts'), 'utf8');
    expect(code).not.toMatch(/dueDate: \{ lt: new Date\(\) \}/);
    expect(code).toContain('dueDate: { lt: businessDay().dateKey }');
    expect(code).toMatch(/@Cron\('15 8 \* \* \*', \{ timeZone: 'Asia\/Bangkok' \}\)\s+@CatchCron\(\)\s+async runAgreementReminders/);
  });
});
