import { PrismaService } from './prisma.service';

// #13.2 (owner, 2026-09-29) — database changes as their own deploy step. Run against a fake `this`,
// so nothing here touches a database.

const proto = PrismaService.prototype as any;

function fake(apply: () => Promise<void> = () => Promise.resolve()) {
  const logs: string[] = [];
  const logger = {
    log: jest.fn((m: string) => logs.push(`log:${m}`)),
    warn: jest.fn((m: string) => logs.push(`warn:${m}`)),
    error: jest.fn((m: string) => logs.push(`error:${m}`)),
  };
  const self: any = {
    logger, logs, migrationsDone: false,
    applyPendingMigrations: jest.fn(apply),
    ensureAdminBootstrap: jest.fn(() => Promise.resolve()),
  };
  return self;
}

const settle = () => new Promise((r) => setImmediate(r));

describe('at startup', () => {
  const before = process.env.MIGRATIONS_ON_BOOT;
  // startup arms a 3-minute "migration timeout" timer; a fake clock keeps it from holding the run open
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] }));
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    if (before === undefined) delete process.env.MIGRATIONS_ON_BOOT; else process.env.MIGRATIONS_ON_BOOT = before;
  });

  it('by default an instance still runs the database changes itself, exactly as before', async () => {
    delete process.env.MIGRATIONS_ON_BOOT;
    const f = fake();
    await proto.onModuleInit.call(f);
    await settle();
    expect(f.applyPendingMigrations).toHaveBeenCalledTimes(1);
    expect(f.migrationsDone).toBe(true);
  });

  it('with MIGRATIONS_ON_BOOT=false it skips them, says so, and lets the scheduled jobs run', async () => {
    process.env.MIGRATIONS_ON_BOOT = 'false';
    const f = fake();
    await proto.onModuleInit.call(f);
    expect(f.applyPendingMigrations).not.toHaveBeenCalled();
    expect(f.migrationsDone).toBe(true);
    expect(f.logs.some((l: string) => l.includes('Migrations skipped at startup'))).toBe(true);
  });

  it('any other value keeps the old behaviour (only the exact word "false" switches it off)', async () => {
    process.env.MIGRATIONS_ON_BOOT = 'no';
    const f = fake();
    await proto.onModuleInit.call(f);
    await settle();
    expect(f.applyPendingMigrations).toHaveBeenCalledTimes(1);
  });
});

describe('runMigrations — the standalone step', () => {
  it('runs every change once and reports a clean run', async () => {
    const f = fake();
    const out = await proto.runMigrations.call(f);
    expect(f.applyPendingMigrations).toHaveBeenCalledTimes(1);
    expect(out).toEqual({ warnings: [] });
    expect(f.migrationsDone).toBe(true);
  });

  it('collects what the steps warn about, since each step catches its own failure', async () => {
    const f = fake(async () => {
      f.logger.log('Visit columns ready');
      f.logger.warn('deal_commissions.line_kind: permission denied');
      f.logger.error('Migration error: boom');
    });
    const out = await proto.runMigrations.call(f);
    expect(out.warnings).toEqual(['deal_commissions.line_kind: permission denied', 'Migration error: boom']);
    expect(f.logs).toContain('warn:deal_commissions.line_kind: permission denied'); // still logged as before
  });

  it('puts the logger back afterwards, even when a step throws', async () => {
    const f = fake(async () => { throw new Error('no database'); });
    const warn = f.logger.warn;
    await expect(proto.runMigrations.call(f)).rejects.toThrow('no database');
    expect(f.logger.warn).toBe(warn);
  });
});

/**
 * The slow-boot watchdog (2026-10-08) — found while sweeping production logs.
 *
 * What was there logged `ERROR: Migration error: Migration timeout` after 180s. Both halves of that
 * message were wrong: nothing is cancelled (a promise cannot be), `migrationsDone` is still set by
 * the real promise, and the migrations go on to finish. The run had not errored and had not timed
 * out in any sense that mattered — it was simply slow.
 *
 * Measured across 16 production boots: median 15.9s, with two boots of the SAME revision at 216.9s
 * and 275.7s on an identical 71 steps. So the work is not outgrowing the limit; the database is
 * sometimes slow. And because the line was logged at ERROR — what alerts and on-call dashboards
 * select on — it sent me hunting a broken migration for twenty minutes.
 */
describe('a slow boot is reported as slow, not as an error', () => {
  const before = process.env.MIGRATIONS_ON_BOOT;
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] }));
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    if (before === undefined) delete process.env.MIGRATIONS_ON_BOOT; else process.env.MIGRATIONS_ON_BOOT = before;
  });

  it('a normal boot logs how long it took, and warns about nothing', async () => {
    delete process.env.MIGRATIONS_ON_BOOT;
    const f = fake();
    await proto.onModuleInit.call(f);
    await settle();
    expect(f.logs.some((l: string) => /log:Database changes finished in /.test(l))).toBe(true);
    expect(f.logs.some((l: string) => l.startsWith('warn:'))).toBe(false);
    expect(f.logs.some((l: string) => l.startsWith('error:'))).toBe(false);
  });

  it('the duration is always logged, so a slow boot can be told from a normal one afterwards', async () => {
    // Without this there was no way to know; that is how the limit came to be guessed at twice.
    delete process.env.MIGRATIONS_ON_BOOT;
    const f = fake();
    await proto.onModuleInit.call(f);
    await settle();
    expect(f.logs.find((l: string) => l.includes('Database changes finished'))).toMatch(/finished in \d+\.\d+s/);
  });

  it('still running after 3 minutes: a WARNING that says it has not failed', async () => {
    delete process.env.MIGRATIONS_ON_BOOT;
    let release: () => void = () => {};
    const f = fake(() => new Promise<void>((r) => { release = r; }));
    await proto.onModuleInit.call(f);
    jest.advanceTimersByTime(180001);

    const warned = f.logs.filter((l: string) => l.startsWith('warn:'));
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain('still running after 180s');
    expect(warned[0]).toContain('have NOT failed');
    // the old wording must not come back — it is what made the line misleading
    expect(f.logs.some((l: string) => l.includes('error:Migration error'))).toBe(false);
    expect(f.logs.some((l: string) => l.includes('Migration timeout'))).toBe(false);

    release();
    await settle();
    expect(f.migrationsDone).toBe(true);
  });

  it('a boot that finishes just before the watchdog fires says nothing at all', async () => {
    delete process.env.MIGRATIONS_ON_BOOT;
    const f = fake();
    await proto.onModuleInit.call(f);
    await settle();                     // migrations complete, watchdog cleared
    jest.advanceTimersByTime(600000);   // well past it
    expect(f.logs.some((l: string) => l.startsWith('warn:'))).toBe(false);
  });
});
