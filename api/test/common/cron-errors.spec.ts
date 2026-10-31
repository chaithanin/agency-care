import 'reflect-metadata';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { Logger } from '@nestjs/common';
import { CatchCron } from '../../src/common/catch-cron';

/**
 * Scheduled jobs that failed and said nothing (owner's decision to fix all of them, 2026-10-08).
 *
 * From production logs: **`[Scheduler] PrismaClientKnownRequestError:` sixty times in fourteen
 * days, with nothing after the colon.** Not one bad job — 48 distinct Bangkok times across those 60
 * events, spread over the whole day with no clustering, so it is whichever cron happens to run
 * while the database is busy. The blank line comes from `@nestjs/schedule`'s own
 * `new Logger('Scheduler')`, which logs the error object and nothing else, so it has to be caught
 * before it reaches the library.
 *
 * 37 of 56 handlers had no try/catch. The owner chose to cover all of them.
 */

const SRC_ROOT = join(__dirname, '..', '..', 'src');

/** Every .ts under api/src, excluding specs. */
function sources(dir = SRC_ROOT, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) sources(p, acc);
    else if (entry.endsWith('.ts') && !entry.includes('.spec.')) acc.push(p);
  }
  return acc;
}

describe('what the decorator does', () => {
  const spy = () => {
    const logger = new Logger('Test');
    const errors: string[] = [];
    jest.spyOn(logger, 'error').mockImplementation((m: unknown) => { errors.push(String(m)); });
    return { logger, errors };
  };

  it('a job that succeeds is untouched — arguments in, value out', async () => {
    class Jobs {
      @CatchCron()
      async work(a: number, b: number) { return a + b; }
    }
    await expect(new Jobs().work(2, 3)).resolves.toBe(5);
  });

  it('a job that throws is logged, not propagated — the next tick will try again', async () => {
    const { logger, errors } = spy();
    class Jobs {
      logger = logger;
      @CatchCron()
      async work() { throw new Error('connection pool exhausted'); }
    }
    await expect(new Jobs().work()).resolves.toBeUndefined();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBe('Jobs.work failed: connection pool exhausted');
  });

  it('the message names the class and the method — the library only says "Scheduler"', async () => {
    const { logger, errors } = spy();
    class ReminderService {
      logger = logger;
      @CatchCron()
      async runDailyReminders() { throw new Error('boom'); }
    }
    await new ReminderService().runDailyReminders();
    expect(errors[0]).toContain('ReminderService.runDailyReminders');
  });

  it('AN ERROR WITH AN EMPTY MESSAGE still reports a reason — this is the production case', async () => {
    // `PrismaClientKnownRequestError: ` with nothing after it is exactly what was in the logs.
    const { logger, errors } = spy();
    // Faithful to the real one: Prisma sets `name` on its errors, and that is what makes a reason
    // recoverable when `message` is empty. (My first version left `name` as 'Error' and asserted
    // the class name anyway — it was the fake that was wrong, not describeError.)
    class PrismaClientKnownRequestError extends Error {
      constructor(m: string) { super(m); this.name = 'PrismaClientKnownRequestError'; }
    }
    class Jobs {
      logger = logger;
      @CatchCron()
      async work() { throw new PrismaClientKnownRequestError(''); }
    }
    await new Jobs().work();
    expect(errors[0]).not.toMatch(/failed:\s*$/);
    expect(errors[0]).toContain('PrismaClientKnownRequestError');
  });

  it('a thrown non-Error is still described', async () => {
    const { logger, errors } = spy();
    class Jobs {
      logger = logger;
      @CatchCron()
      async work() { throw 'just a string'; }
    }
    await new Jobs().work();
    expect(errors[0]).toContain('just a string');
  });

  it('a rejected promise is caught too, not only a synchronous throw', async () => {
    const { logger, errors } = spy();
    class Jobs {
      logger = logger;
      @CatchCron()
      work() { return Promise.reject(new Error('late failure')); }
    }
    await expect(new Jobs().work()).resolves.toBeUndefined();
    expect(errors[0]).toContain('late failure');
  });

  it('a service with no logger of its own still logs, instead of crashing', async () => {
    class Jobs {
      @CatchCron()
      async work() { throw new Error('nowhere to log'); }
    }
    await expect(new Jobs().work()).resolves.toBeUndefined();
  });

  it('a field merely named `logger` is not mistaken for one', async () => {
    // `instanceof Logger`, not a duck-type check — otherwise this would throw calling .error().
    class Jobs {
      logger = { note: 'not a logger' };
      @CatchCron()
      async work() { throw new Error('x'); }
    }
    await expect(new Jobs().work()).resolves.toBeUndefined();
  });

  it('`this` is preserved, so a job can still reach its own dependencies', async () => {
    class Jobs {
      private readonly limit = 7;
      @CatchCron()
      async work() { return this.limit; }
    }
    await expect(new Jobs().work()).resolves.toBe(7);
  });
});

describe('every scheduled job in the API is covered', () => {
  /** Each `@Cron(...)` and the two lines after it, with the decorator call possibly wrapped. */
  const found: { file: string; line: number; decorated: boolean }[] = [];
  for (const file of sources()) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes('@Cron(')) continue;
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (!/^\s*@Cron\(/.test(lines[i])) continue;
      // @Cron's arguments can wrap, so walk to the line that closes the call
      let depth = 0;
      let end = i;
      for (let k = i; k < Math.min(i + 12, lines.length); k++) {
        depth += (lines[k].match(/\(/g) ?? []).length - (lines[k].match(/\)/g) ?? []).length;
        if (depth <= 0) { end = k; break; }
      }
      found.push({
        file: file.slice(file.indexOf('src')),
        line: i + 1,
        // `@CatchCron(` and not `@CatchCron()`: the decorator takes options now, and a job that
        // passes one was being counted as undecorated. The stricter spelling caught both of the
        // jobs that declare `everySeconds` the moment they were written, which is the guard doing
        // its job — but what it must assert is that the decorator is THERE, not how it is called.
        decorated: /@CatchCron\(/.test(lines.slice(end + 1, end + 3).join('\n')),
      });
    }
  }

  it('found them all — if this number drops, the sweep below is checking nothing', () => {
    expect(found.length).toBeGreaterThanOrEqual(56);
  });

  it('EVERY @Cron handler carries @CatchCron(), with no exceptions', () => {
    // The invariant, stated once. 37 of these had no error handling at all, and the 38th would
    // have been forgotten too — which is why this is a test and not a convention.
    const missing = found.filter((f) => !f.decorated).map((f) => `${f.file}:${f.line}`);
    expect(missing).toEqual([]);
  });
});

describe('the two jobs a controller also runs by hand', () => {
  const src = readFileSync(join(SRC_ROOT, 'notification', 'plan-escalation.service.ts'), 'utf8');

  it('the cron has its own guarded entry point', () => {
    expect(src).toMatch(/@Cron\([^)]*\)\s*\n\s*@CatchCron\(\)\s*\n\s*async remindersCron\(\)/);
    expect(src).toMatch(/@Cron\([^)]*\)\s*\n\s*@CatchCron\(\)\s*\n\s*async escalationsCron\(\)/);
  });

  it('the methods themselves are NOT decorated, so the API caller still sees its failure', () => {
    // `notification.controller` exposes these as a manual "run it now". Swallowing there would
    // answer 200 to a request that did nothing — the opposite of what a cron needs.
    // The line DIRECTLY above the declaration — a character window is wrong here, because the
    // guarded cron wrapper sits immediately above its method and its decorator would be caught.
    const lines = src.split('\n');
    for (const name of ['runReminders', 'runEscalations']) {
      const at = lines.findIndex((l) => l.includes(`async ${name}()`));
      expect(at).toBeGreaterThan(0);
      expect(lines[at - 1]).not.toContain('@CatchCron()');
      expect(lines[at - 1]).not.toContain('@Cron(');
    }
  });

  it('the controller still calls the undecorated methods', () => {
    const ctrl = readFileSync(join(SRC_ROOT, 'notification', 'notification.controller.ts'), 'utf8');
    expect(ctrl).toMatch(/runEscalations\(\)|runReminders\(\)/);
    expect(ctrl).not.toContain('remindersCron(');
    expect(ctrl).not.toContain('escalationsCron(');
  });
});
