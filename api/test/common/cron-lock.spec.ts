import 'reflect-metadata';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { Logger } from '@nestjs/common';
import { CatchCron } from '../../src/common/catch-cron';
import { CRON_LEASE_TABLE, claimCronRun, useCronLockDb } from '../../src/common/cron-lock';

/**
 * Every scheduled job ran twice on 31 Oct 2026, and 45 people got the same LINE message twice.
 *
 * Two revisions were alive at once — `minScale=1` keeps an instance of a canary running, and a
 * canary points at the production database — so both fired the same cron seconds apart:
 *
 *     01:25:04Z  01221-mom  No-seller deal alert: 15 manager(s) told about 226 deal(s)
 *     01:25:08Z  01219-xaq  No-seller deal alert: 15 manager(s) told about 226 deal(s)
 *
 * What the tests below are really defending is the SHAPE of the fix, because every plausible
 * variant of it is wrong in a way that is invisible in production:
 *
 *   · a read-then-write check loses the race it exists to settle;
 *   · a client clock lets two instances that disagree both win;
 *   · a fixed wall-clock bucket has a boundary, and two instances straddling it both run;
 *   · a hold as long as the interval swallows the next real tick, and nobody is told;
 *   · failing closed turns a lease problem into a reminder that silently never goes out.
 */

/** A database that implements the lease the way Postgres does, so the design can be exercised. */
function fakeDb(startMs = 1_700_000_000_000) {
  const rows = new Map<string, number>();
  const sql: string[] = [];
  const params: unknown[][] = [];
  let clock = startMs;
  return {
    migrationsDone: true,
    sql,
    params,
    rows,
    tick: (ms: number) => { clock += ms; },
    async $executeRawUnsafe(q: string, ...values: unknown[]) {
      sql.push(q);
      params.push(values);
      const [job, , hold] = values as [string, string, number];
      const last = rows.get(job);
      // `now()` is the server's, exactly as in the real statement — the caller never supplies it.
      if (last !== undefined && last >= clock - hold) return 0;
      rows.set(job, clock);
      return 1;
    },
  };
}

function quiet() {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
}

afterEach(() => {
  useCronLockDb(null);
  jest.restoreAllMocks();
});

describe('two instances, one tick', () => {
  it('the first instance runs and the second does not — the duplicate message is the bug', async () => {
    const db = fakeDb();
    useCronLockDb(db);
    const ran: string[] = [];
    class ReminderService {
      constructor(private who: string) {}
      @CatchCron()
      async runNoSellerDealAlert() { ran.push(this.who); }
    }
    // The real gap was four seconds.
    await new ReminderService('01221-mom').runNoSellerDealAlert();
    db.tick(4_000);
    await new ReminderService('01219-xaq').runNoSellerDealAlert();
    expect(ran).toEqual(['01221-mom']);
  });

  it('the loser never reaches the job body, so nothing is half-done', async () => {
    const db = fakeDb();
    useCronLockDb(db);
    const body = jest.fn();
    class Jobs {
      @CatchCron()
      async work() { body(); return 'sent'; }
    }
    await expect(new Jobs().work()).resolves.toBe('sent');
    await expect(new Jobs().work()).resolves.toBeUndefined();
    expect(body).toHaveBeenCalledTimes(1);
  });

  it('two jobs do not block each other — the lease is per job', async () => {
    const db = fakeDb();
    useCronLockDb(db);
    const ran: string[] = [];
    class A { @CatchCron() async nightly() { ran.push('A'); } }
    class B { @CatchCron() async nightly() { ran.push('B'); } }
    await new A().nightly();
    await new B().nightly();
    expect(ran).toEqual(['A', 'B']);
  });

  it('the key names the class and the method, so two jobs called `nightly` are two leases', async () => {
    const db = fakeDb();
    useCronLockDb(db);
    class MangoSalesService { @CatchCron() async nightly() {} }
    await new MangoSalesService().nightly();
    expect([...db.rows.keys()]).toEqual(['MangoSalesService.nightly']);
  });
});

describe('the next real tick still runs', () => {
  it('a minute job runs again a minute later — a hold of half an interval cannot swallow it', async () => {
    const db = fakeDb();
    useCronLockDb(db);
    let count = 0;
    class Jobs { @CatchCron() async everyMinute() { count += 1; } }
    const job = new Jobs();
    await job.everyMinute();
    db.tick(60_000);
    await job.everyMinute();
    db.tick(60_000);
    await job.everyMinute();
    expect(count).toBe(3);
  });

  it('and a 30-second job keeps both of its ticks, because it declares its interval', async () => {
    const db = fakeDb();
    useCronLockDb(db);
    let count = 0;
    class Jobs { @CatchCron({ everySeconds: 30 }) async sweep() { count += 1; } }
    const job = new Jobs();
    await job.sweep();
    db.tick(30_000);
    await job.sweep();
    expect(count).toBe(2);
  });

  it('THE FAILURE A WRONG `everySeconds` CAUSES: the default hold eats every other 30s tick', async () => {
    // This is why the guard at the bottom of this file exists. Nothing logs; the job simply runs
    // half as often as its schedule says.
    const db = fakeDb();
    useCronLockDb(db);
    let count = 0;
    class Jobs { @CatchCron() async sweep() { count += 1; } }
    const job = new Jobs();
    await job.sweep();
    db.tick(30_000);
    await job.sweep();
    expect(count).toBe(1);
  });

  it('the hold is half the interval, not the whole one', async () => {
    const db = fakeDb();
    useCronLockDb(db);
    class Jobs {
      @CatchCron() async a() {}
      @CatchCron({ everySeconds: 30 }) async b() {}
    }
    const job = new Jobs();
    await job.a();
    await job.b();
    expect(db.params[0][2]).toBe(30_000);
    expect(db.params[1][2]).toBe(15_000);
  });
});

describe('the claim is one statement, settled by the database', () => {
  it('it inserts and resolves the conflict in place — never read, decide, then write', async () => {
    const db = fakeDb();
    useCronLockDb(db);
    class Jobs { @CatchCron() async work() {} }
    await new Jobs().work();
    const q = db.sql[0];
    expect(q).toContain('ON CONFLICT');
    expect(q).toContain('DO UPDATE');
    // A SELECT here would mean the decision was made in the instance, which is the race itself.
    expect(q).not.toMatch(/\bSELECT\b/i);
    expect(db.sql).toHaveLength(1);
  });

  it('the time is the database server\'s, so two disagreeing clocks cannot both win', async () => {
    const db = fakeDb();
    useCronLockDb(db);
    class Jobs { @CatchCron() async work() {} }
    await new Jobs().work();
    expect(db.sql[0]).toContain('now()');
    // No instant is passed in: no Date, and no ISO string that one could be hiding in.
    for (const p of db.params[0]) {
      expect(p instanceof Date).toBe(false);
      if (typeof p === 'string') expect(p).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    }
  });

  it('it records which revision won, because that is the question the logs could not answer', async () => {
    const db = fakeDb();
    useCronLockDb(db);
    process.env.K_REVISION = 'agency-care-01223-piy';
    try {
      class Jobs { @CatchCron() async work() {} }
      await new Jobs().work();
      expect(db.params[0][1]).toBe('agency-care-01223-piy');
    } finally {
      delete process.env.K_REVISION;
    }
  });
});

describe('it fails open, because a silence is worse than a duplicate', () => {
  it('no database wired — the job runs', async () => {
    quiet();
    await expect(claimCronRun('Jobs.work', 30_000)).resolves.toBe(true);
  });

  it('migrations still running — the job runs, and the lease table is not touched', async () => {
    const db = fakeDb();
    db.migrationsDone = false;
    useCronLockDb(db);
    await expect(claimCronRun('Jobs.work', 30_000)).resolves.toBe(true);
    expect(db.sql).toEqual([]);
  });

  it('the claim query throws — the job runs, and the reason is logged', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    useCronLockDb({
      migrationsDone: true,
      $executeRawUnsafe: () => Promise.reject(new Error('relation "cron_run_lease" does not exist')),
    });
    const ran = jest.fn();
    class Jobs { @CatchCron() async work() { ran(); } }
    await new Jobs().work();
    expect(ran).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('Jobs.work');
    expect(String(warn.mock.calls[0][0])).toContain('relation "cron_run_lease" does not exist');
  });

  it('A PRISMA ERROR KEEPS ITS REASON ON THIS LINE — this one happened', async () => {
    /**
     * Production, 31 Oct 09:00:08Z, the only lease failure in thirty days:
     *
     *   09:00:08.828475Z  WARN [CronLock] ... running it anyway: PrismaClientKnownRequestError:
     *   09:00:08.828495Z  Invalid `prisma.$executeRawUnsafe()` invocation:
     *   09:00:08.828503Z  Can't reach database server at `/cloudsql/...:5432`
     *
     * Prisma's message STARTS with a newline, so Cloud Logging split it, and the reason landed in
     * entries that contain none of the words the first one does — invisible to any query filtered
     * on "CronLock". It read as the blank line `describeError` exists to prevent, and I diagnosed
     * it wrongly twice before reading the raw payload: the reason was never lost, only detached.
     *
     * `describeError` now collapses whitespace, so the reason stays on the line that names the job.
     * The real cause was a transient `Can't reach database server`, and the lease failed open and
     * ran the job, which is what it is supposed to do.
     */
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    class PrismaClientKnownRequestError extends Error {
      constructor() {
        super('\nInvalid `prisma.$executeRawUnsafe()` invocation:\n\nCan\'t reach database server at `/cloudsql/x:5432`');
        this.name = 'PrismaClientKnownRequestError';
      }
    }
    useCronLockDb({
      migrationsDone: true,
      $executeRawUnsafe: () => Promise.reject(new PrismaClientKnownRequestError()),
    });
    const ran = jest.fn();
    class Jobs { @CatchCron() async work() { ran(); } }
    await new Jobs().work();

    expect(ran).toHaveBeenCalledTimes(1); // still fails open
    const line = String(warn.mock.calls[0][0]);
    expect(line).toContain('Jobs.work');
    // the point: the reason is HERE, not in a separate log entry
    expect(line).toContain("Can't reach database server");
    expect(line).not.toContain('\n');
  });

  it('a job that throws is still caught and logged — the error handling is unchanged', async () => {
    const db = fakeDb();
    useCronLockDb(db);
    const errors: string[] = [];
    const logger = new Logger('Test');
    jest.spyOn(logger, 'error').mockImplementation((m: unknown) => { errors.push(String(m)); });
    class Jobs {
      logger = logger;
      @CatchCron()
      async work() { throw new Error('connection pool exhausted'); }
    }
    await expect(new Jobs().work()).resolves.toBeUndefined();
    expect(errors[0]).toBe('Jobs.work failed: connection pool exhausted');
  });
});

describe('the wiring cannot be quietly missing', () => {
  const prismaSrc = readFileSync(join(__dirname, '..', '..', 'src', 'prisma', 'prisma.service.ts'), 'utf8');

  it('PrismaService hands the lease its database', () => {
    // Without this call `claimCronRun` fails open for every job, which looks exactly like no fix
    // at all — and the only sign would be duplicate messages nobody is watching for.
    expect(prismaSrc).toMatch(/useCronLockDb\(this\)/);
    // The negative control: the guard would fail if the call were only mentioned in a comment.
    expect(prismaSrc.replace(/useCronLockDb\(this\);/, '')).not.toMatch(/useCronLockDb\(this\)\s*;/);
  });

  it('and the boot migrations create the table the claim writes to, with its primary key', () => {
    // Either spelling of the name is fine — the shared constant interpolated, or the name written
    // out — because what matters is that the table exists and that "job" is unique. Without the
    // primary key there is no conflict for the claim to resolve, so every instance would win.
    const name = String.raw`(?:\$\{CRON_LEASE_TABLE\}|${CRON_LEASE_TABLE})`;
    expect(prismaSrc).toMatch(
      new RegExp(`CREATE TABLE IF NOT EXISTS "${name}"[\\s\\S]{0,300}?"job"\\s+TEXT PRIMARY KEY`),
    );
  });
});

describe('a job that runs more often than once a minute must say so', () => {
  /**
   * The default hold is thirty seconds. A job scheduled more often than every minute and left at
   * the default loses ticks in silence — proven by the test above. There are two such jobs today
   * and nothing about adding a third would announce itself, so this reads the source.
   */
  const SRC_ROOT = join(__dirname, '..', '..', 'src');

  function sources(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) sources(p, acc);
      else if (entry.endsWith('.ts') && !entry.includes('.spec.')) acc.push(p);
    }
    return acc;
  }

  // Does this `@Cron(...)` line fire more than once a minute?
  //
  // The field count is the whole question, and a regex over the line cannot answer it. A step
  // expression with five fields puts the step on MINUTES — "every 5 minutes" — while the same step
  // with six fields puts it on SECONDS. The first pattern I wrote matched both, and would have
  // demanded `everySeconds` on four jobs that are nowhere near sub-minute.
  function subMinute(line: string): boolean {
    const named = /@Cron\(\s*CronExpression\.(EVERY_SECOND|EVERY_[0-9]+_SECONDS)\b/.exec(line);
    if (named) return true;
    const quoted = /@Cron\(\s*['"`]([^'"`]+)['"`]/.exec(line);
    if (!quoted) return false;
    const fields = quoted[1].trim().split(/\s+/);
    if (fields.length < 6) return false; // five fields: the first one is minutes
    return !/^[0-9]+$/.test(fields[0]); // a single second of the minute is once a minute
  }

  it('every sub-minute job declares everySeconds', () => {
    const offenders: string[] = [];
    for (const file of sources(SRC_ROOT)) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!subMinute(line)) return;
        const next = (lines[i + 1] ?? '') + (lines[i + 2] ?? '');
        if (!/@CatchCron\(\s*\{[^}]*everySeconds/.test(next)) {
          offenders.push(`${file.replace(SRC_ROOT, 'src')}:${i + 1}  ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  // The one schedule not written as a literal is `NUDGE_CRON`, which this guard therefore cannot
  // read. It is five fields and daily, and `deals/deal-completeness.spec.ts` already pins it to
  // that shape — so the hole is covered there rather than left unremarked here.
  it('and the jobs that exist are found — a guard matching nothing proves nothing', () => {
    let found = 0;
    for (const file of sources(SRC_ROOT)) {
      for (const line of readFileSync(file, 'utf8').split('\n')) if (subMinute(line)) found += 1;
    }
    expect(found).toBeGreaterThanOrEqual(2);
  });

  it('and it reads the field count, so a five-field step is not mistaken for seconds', () => {
    expect(subMinute("  @Cron(CronExpression.EVERY_30_SECONDS)")).toBe(true);
    expect(subMinute("  @Cron('*/5 * * * * *')")).toBe(true);
    for (const line of [
      "  @Cron('*/5 * * * *')",                                      // every five MINUTES
      "  @Cron('*/30 * * * *')",
      "  @Cron('*/15 * * * *', { timeZone: 'Asia/Bangkok' })",
      "  @Cron('* * * * *', { timeZone: 'Asia/Bangkok' })",
      "  @Cron('0 * * * * *')",                                      // six fields, second 0 — hourly? no: minutely
      "  @Cron('0 0 8-16 * * *', { name: 'suremdm-hourly-sync' })",
      "  @Cron('12 * * * *')",
      "  @Cron('0 8 * * *', { timeZone: 'Asia/Bangkok' })",
      '  @Cron(CronExpression.EVERY_HOUR)',
      '  @Cron(CronExpression.EVERY_MINUTE)',
    ]) {
      expect(subMinute(line)).toBe(false);
    }
  });
});
