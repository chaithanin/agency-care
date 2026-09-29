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
