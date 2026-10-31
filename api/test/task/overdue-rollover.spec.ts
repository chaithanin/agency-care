import 'reflect-metadata';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { Logger } from '@nestjs/common';
import { TaskService } from '../../src/task/task.service';

/**
 * The nightly task roll-over had never run, and nothing said so.
 *
 * Its first line was `if (this.config.get('NOTIFY_ENABLED') !== 'true') return;`. That variable is
 * not set in production and cannot be: `deploy.ps1` builds the whole environment with
 * `--set-env-vars`, which replaces the set, and NOTIFY_ENABLED is not in it. The owner replaced the
 * flag with the Notification Center switches on 2026-09-22 — `notification-gate/registry.ts` says
 * the jobs that needed it "were never set" and every other job was moved off it. This one was
 * missed, and it is not a notification at all: it sends nothing and maintains data.
 *
 * Found by a different route from the usual one, worth keeping: of 31 services holding a `@Cron`,
 * ten had not written a single log line in thirty days. Most of those are explained — they log only
 * when they act, and there was nothing to act on. This one could not act, ever, and looked exactly
 * the same from outside. `TaskService` returning before its first statement is indistinguishable in
 * a log from `TaskService` having a quiet month.
 *
 * What the silence cost: `carry_count` is written ONLY here, so it has always been 0, and both of
 * its readers are aging labels — `TasksPage`'s colour-graded "N days overdue" chip and the digest's
 * "· overdue Nd" suffix. Neither has ever appeared for anybody.
 */

const sql = (calls: string[]) => calls.map((q) => q.replace(/\s+/g, ' ').trim());

function svc() {
  const calls: { q: string; params: unknown[] }[] = [];
  const logs: string[] = [];
  const prisma = {
    $executeRawUnsafe: jest.fn(async (q: string, ...params: unknown[]) => {
      calls.push({ q, params });
      return calls.length; // 1 then 2, so the two statements are distinguishable
    }),
    task: { updateMany: jest.fn() },
  };
  const s = new TaskService(
    prisma as never, { get: jest.fn() } as never, {} as never, {} as never,
    {} as never, {} as never, {} as never,
  );
  jest.spyOn(Logger.prototype, 'log').mockImplementation((m: unknown) => { logs.push(String(m)); });
  return { s, prisma, calls, logs };
}

afterEach(() => jest.restoreAllMocks());

describe('the job runs at all', () => {
  it('no switch is consulted — it sends nothing, so it is not behind a message switch', async () => {
    const { s, prisma } = svc();
    const config = (s as any).config;
    await s.markOverdueCron();
    expect(config.get).not.toHaveBeenCalled();
    expect(prisma.$executeRawUnsafe).toHaveBeenCalledTimes(2);
  });

  it('and it says what it did, because a job that reports nothing is how this hid', async () => {
    const { s, logs } = svc();
    await s.markOverdueCron();
    const line = logs.find((l) => l.startsWith('markOverdueCron:')) as string;
    expect(line).toContain('rolled 3 task(s)');
    expect(line).toContain('in_progress 1');
    expect(line).toContain('pending 2');
  });
});

describe('what it rolls, and what it leaves alone', () => {
  it('in_progress keeps its status — somebody is working on it', async () => {
    const { s, calls } = svc();
    await s.rollOverdueTasks('2026-11-02');
    const [inProgress] = sql(calls.map((c) => c.q));
    expect(inProgress).toContain(`"status" = 'in_progress'`);
    expect(inProgress).not.toContain(`SET "due_date" = $1::date, "carry_count" = COALESCE("carry_count", 0) + GREATEST(1, ($1::date - "due_date")), "status"`);
  });

  it('pending and overdue are rolled and normalised back to pending', async () => {
    const { s, calls } = svc();
    await s.rollOverdueTasks('2026-11-02');
    const pending = sql(calls.map((c) => c.q))[1];
    expect(pending).toContain(`"status" IN ('pending', 'overdue')`);
    expect(pending).toContain(`"status" = 'pending'`);
  });

  it('done and cancelled are never touched', async () => {
    const { s, calls } = svc();
    await s.rollOverdueTasks('2026-11-02');
    for (const q of calls.map((c) => c.q)) {
      expect(q).not.toContain('done');
      expect(q).not.toContain('cancelled');
    }
  });

  it('only tasks whose due date is BEFORE today, so today\'s work is not aged', async () => {
    const { s, calls } = svc();
    await s.rollOverdueTasks('2026-11-02');
    for (const q of calls.map((c) => c.q)) expect(q).toContain(`"due_date" < $1::date`);
  });
});

describe('the carry is the real age, not a count of runs', () => {
  it('it adds the actual gap in days, floored at one', async () => {
    const { s, calls } = svc();
    await s.rollOverdueTasks('2026-11-02');
    for (const q of sql(calls.map((c) => c.q))) {
      // `+ 1` a night is right ONLY if the job ran every night. On the first run after months of
      // not running, a task sixty days late would be labelled "1 day overdue" — a fresh lie in
      // place of a missing one. In the steady state this IS +1: yesterday's roll is one day back.
      expect(q).toContain(`GREATEST(1, ($1::date - "due_date"))`);
      expect(q).toContain(`COALESCE("carry_count", 0)`);
      expect(q).not.toMatch(/carry_count"\s*=\s*"carry_count"\s*\+\s*1\b/);
    }
  });

  it('a null carry_count starts from zero rather than poisoning the sum', async () => {
    const { s, calls } = svc();
    await s.rollOverdueTasks('2026-11-02');
    expect(sql(calls.map((c) => c.q))[0]).toContain(`COALESCE("carry_count", 0)`);
  });
});

describe('the day is the Bangkok day', () => {
  it('the date is passed as a parameter, not built from the server clock inside the SQL', async () => {
    const { s, calls } = svc();
    const r = await s.rollOverdueTasks('2026-11-02');
    expect(calls.every((c) => c.params[0] === '2026-11-02')).toBe(true);
    expect(r.today).toBe('2026-11-02');
    // `now()` here would be the database's clock in its own zone — the thing day-range.ts exists
    // to stop. The caller decides the day.
    for (const q of calls.map((c) => c.q)) expect(q).not.toContain('now()');
  });

  it('and the default is Bangkok, because 00:05 Bangkok is 17:05 UTC the PREVIOUS day', async () => {
    // The old code built `today` from `getUTCFullYear/Month/Date` at 00:05 Bangkok, which is the
    // day before in UTC — so it would have rolled every task onto yesterday.
    const src = readFileSync(join(__dirname, '..', '..', 'src', 'task', 'task.service.ts'), 'utf8');
    expect(src).toMatch(/rollOverdueTasks\(today: string = bangkokToday\(\)\)/);
    expect(src).not.toMatch(/Date\.UTC\(now\.getUTCFullYear/);
  });
});

describe('NOTIFY_ENABLED is gone from the whole API', () => {
  // It was declared dead on 2026-09-22 and every other job was moved off it. One was missed for
  // fourteen months, so this is a test rather than a convention.
  const SRC_ROOT = join(__dirname, '..', '..', 'src');

  function sources(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) sources(p, acc);
      else if (entry.endsWith('.ts') && !entry.includes('.spec.')) acc.push(p);
    }
    return acc;
  }

  // Comments stripped: several files explain the history of this flag, and a guard that forbids
  // naming what it forbids is a guard nobody can document around.
  const code = (f: string) => readFileSync(f, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  it('nothing reads it any more', () => {
    const offenders = sources(SRC_ROOT)
      .filter((f) => /NOTIFY_ENABLED/.test(code(f)))
      .map((f) => f.slice(f.indexOf('src')));
    expect(offenders).toEqual([]);
  });

  it('and the pattern would have caught the line that was there', () => {
    expect(/NOTIFY_ENABLED/.test(`if (this.config.get('NOTIFY_ENABLED') !== 'true') return;`)).toBe(true);
  });

  it('it is still DISCUSSED in comments, which the guard must not punish', () => {
    const mentioned = sources(SRC_ROOT).filter((f) => /NOTIFY_ENABLED/.test(readFileSync(f, 'utf8')));
    expect(mentioned.length).toBeGreaterThan(0);
  });
});
