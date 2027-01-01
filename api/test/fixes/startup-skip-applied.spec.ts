/**
 * Start-up got slow (owner, 2027-01-01: "Both A and B").
 *
 * From 30 Dec, a new revision took 444-552 s to finish its start-up database steps, against about
 * 55 s before. Until they finish, newly deployed features are not ready. Across 94 starts from 10 to
 * 31 Dec, every start that served requests while its steps ran finished in 8-70 s, and every start
 * with 0-1 requests took 333-552 s. Cloud Run was giving the instance CPU only during requests, and
 * the canary checks had stopped calling it while its steps ran.
 *
 * A. deploy.ps1 deploys with --no-cpu-throttling, so the instance always has its CPU.
 * B. The steps skip what the database already has. One start sends 1,433 statements, and 1,070 of
 *    them only create something that is there already. That includes 37 ADD CONSTRAINTs that each
 *    logged an "already exists" error in Cloud SQL on every start.
 *
 * What must not change: a fresh database still gets every table, column, index, constraint, enum
 * value, seed and backfill, in the same order; a step that fails is still logged.
 *
 * These tests run the real applyPendingMigrations() against a recording fake. No database is used.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { Logger } from '@nestjs/common';

import { PrismaService } from '../../src/prisma/prisma.service';
import {
  AppliedSkipper, CATALOG_SQL, STARTUP_SKIP_ENV, loadSkipper, parseCreateIfMissing, parseRemoval, skippingClient,
  type CatalogRow,
} from '../../src/prisma/startup-skip';

const proto = PrismaService.prototype as any;
const norm = (sql: string) => sql.replace(/\s+/g, ' ').trim();
const PRISMA_PROMISE = Symbol('PrismaPromise');

interface Run {
  executed: string[];
  logs: { log: string[]; warn: string[]; error: string[] };
  catalogReads: number;
  refusedTransactions: number;
}

/**
 * A client that records every statement and answers like an empty-but-working database. Methods of
 * PrismaService come from its prototype, unbound, as they do on the real service.
 */
function fakeClient(opts: { catalog?: CatalogRow[] | Error; failOn?: RegExp } = {}) {
  const run: Run = { executed: [], logs: { log: [], warn: [], error: [] }, catalogReads: 0, refusedTransactions: 0 };
  const logger = {
    log: (m: unknown) => run.logs.log.push(String(m)),
    warn: (m: unknown) => run.logs.warn.push(String(m)),
    error: (m: unknown) => run.logs.error.push(String(m)),
    debug: () => {},
    verbose: () => {},
  };
  const exec = (sql: string) => {
    run.executed.push(norm(sql));
    const p: any = opts.failOn?.test(sql) ? Promise.reject(new Error(`boom: ${norm(sql).slice(0, 40)}`)) : Promise.resolve(0);
    p[PRISMA_PROMISE] = true; // what Prisma's own lazy promise carries
    return p;
  };
  const rows = [{ count: 1, n: 1, c: 1 }];
  const base = Object.create(PrismaService.prototype);
  Object.assign(base, {
    logger,
    migrationsDone: false,
    $executeRawUnsafe: exec,
    $queryRawUnsafe: async (sql: string) => {
      if (sql === CATALOG_SQL) {
        run.catalogReads++;
        if (opts.catalog instanceof Error) throw opts.catalog;
        return opts.catalog ?? [];
      }
      return rows;
    },
    $queryRaw: async () => rows,
    $executeRaw: async () => 0,
    $transaction: async (x: unknown) => {
      if (typeof x === 'function') return x(self);
      const list = x as any[];
      // Prisma refuses an array of plain promises; so does this fake
      if (!list.every((p) => p && p[PRISMA_PROMISE])) {
        run.refusedTransactions++;
        throw new Error('All elements of the array need to be Prisma Client promises');
      }
      return Promise.all(list);
    },
  });
  const model = new Proxy({}, { get: (_t, k) => (k === 'then' ? undefined : async () => []) });
  const self: any = new Proxy(base, {
    get(t, k, r) {
      if (k in t) return Reflect.get(t, k, r);
      if (k === 'then') return undefined;
      if (typeof k === 'string' && k.startsWith('$')) return async () => [];
      return model;
    },
  });
  return { self, run };
}

async function startUp(opts: { catalog?: CatalogRow[] | Error; failOn?: RegExp; skip?: 'off' } = {}): Promise<Run> {
  const before = process.env[STARTUP_SKIP_ENV];
  if (opts.skip) process.env[STARTUP_SKIP_ENV] = opts.skip; else delete process.env[STARTUP_SKIP_ENV];
  try {
    const { self, run } = fakeClient(opts);
    await proto.applyPendingMigrations.call(self);
    return run;
  } finally {
    if (before === undefined) delete process.env[STARTUP_SKIP_ENV]; else process.env[STARTUP_SKIP_ENV] = before;
  }
}

/** The catalog of a database on which every statement of `statements` has already run. */
function catalogAfter(statements: string[]): CatalogRow[] {
  const out: CatalogRow[] = [];
  for (const sql of statements) {
    const t = parseCreateIfMissing(sql);
    if (!t) continue;
    if (t.kind === 'relation') {
      out.push({ kind: 'r', a: t.name, b: null });
      if (t.on) out.push({ kind: 'r', a: t.on, b: null });
    } else if (t.kind === 'columns') {
      out.push({ kind: 'r', a: t.table, b: null });
      for (const c of t.columns) out.push({ kind: 'c', a: t.table, b: c });
    } else if (t.kind === 'constraint') out.push({ kind: 'k', a: t.table, b: t.name });
    else out.push({ kind: 'e', a: t.type, b: t.value });
  }
  return out;
}

const isSubsequence = (sub: string[], all: string[]) => {
  let i = 0;
  for (const s of all) if (i < sub.length && sub[i] === s) i++;
  return i === sub.length;
};

describe('the start-up steps, against the real list of statements', () => {
  let baseline: Run;
  let upToDate: Run;

  beforeAll(async () => {
    Logger.overrideLogger(false); // module migrations log through their own Nest loggers
    baseline = await startUp({ skip: 'off' });
    upToDate = await startUp({ catalog: catalogAfter(baseline.executed) });
  }, 120000);
  afterAll(() => Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']));

  it('switched off, it reads no catalog and runs everything as before', () => {
    expect(baseline.catalogReads).toBe(0);
    expect(baseline.executed.length).toBeGreaterThan(1000);
    expect(baseline.logs.log.some((l) => l.startsWith('Start-up steps:'))).toBe(false);
  });

  it('a fresh database (empty catalog) runs every statement, in the same order', async () => {
    const fresh = await startUp({ catalog: [] });
    expect(fresh.catalogReads).toBe(1);
    expect(fresh.executed).toEqual(baseline.executed);
    expect(fresh.logs.log).toContain(`Start-up steps: 0 of ${baseline.executed.length} statements skipped because the database already has them.`);
  });

  it('an up-to-date database still runs every seed, backfill and other change, in the same order', () => {
    const notCreate = (list: string[]) => list.filter((s) => parseCreateIfMissing(s) === null);
    expect(isSubsequence(upToDate.executed, baseline.executed)).toBe(true);
    expect(notCreate(upToDate.executed)).toEqual(notCreate(baseline.executed));
    expect(notCreate(baseline.executed).some((s) => s.startsWith('INSERT'))).toBe(true);
    expect(notCreate(baseline.executed).some((s) => s.startsWith('UPDATE'))).toBe(true);
  });

  it('it skips what is already there: about three statements in four', () => {
    const skipped = baseline.executed.length - upToDate.executed.length;
    expect(skipped).toBeGreaterThan(1000);
    expect(upToDate.executed.length).toBeLessThan(baseline.executed.length * 0.3);
    expect(upToDate.logs.log).toContain(`Start-up steps: ${skipped} of ${baseline.executed.length} statements skipped because the database already has them.`);
  });

  it('the foreign keys that logged "already exists" on every start are no longer sent', () => {
    const fks = (list: string[]) => list.filter((s) => / ADD CONSTRAINT "[^"]+_fkey"/.test(s));
    expect(fks(baseline.executed).length).toBeGreaterThan(30);
    expect(fks(upToDate.executed)).toEqual([]);
  });

  it('the CHECK constraints that are dropped and added again on every start still are', () => {
    const checks = ['marketing_approvals_subject_kind_check', 'office_visits_next_plan_status_check', 'sale_assessments_rating_check', 'help_requests_outcome_check'];
    for (const name of checks) {
      const drop = upToDate.executed.findIndex((s) => s.includes(`DROP CONSTRAINT IF EXISTS "${name}"`));
      const add = upToDate.executed.findIndex((s) => s.includes(`ADD CONSTRAINT "${name}"`));
      expect(drop).toBeGreaterThanOrEqual(0);
      expect(add).toBeGreaterThan(drop);
    }
    // and they are the only "create if missing" statements still sent
    const stillCreating = upToDate.executed.filter((s) => parseCreateIfMissing(s) !== null);
    expect(stillCreating.map((s) => /ADD CONSTRAINT "([^"]+)"/.exec(s)?.[1]).sort()).toEqual([...checks].sort());
  });

  it('nothing in the list removes something it cannot name, so skipping never had to stop', () => {
    expect(upToDate.logs.log.join('\n')).not.toMatch(/Skipping stopped/);
  });

  it('Prisma transactions inside the steps still get Prisma promises', () => {
    expect(baseline.refusedTransactions).toBe(0);
    expect(upToDate.refusedTransactions).toBe(0);
  });

  it('a step that fails is still logged, as before', async () => {
    const run = await startUp({ catalog: catalogAfter(baseline.executed), failOn: /ADD CONSTRAINT "help_requests_outcome_check"/ });
    expect(run.logs.warn.some((w) => w.startsWith('complaint fields: boom'))).toBe(true);
    // and the steps after it still ran
    expect(run.executed).toEqual(upToDate.executed);
  });

  it('when the catalog cannot be read, every statement runs and it says why', async () => {
    const run = await startUp({ catalog: new Error('permission denied for table pg_class') });
    expect(run.executed).toEqual(baseline.executed);
    expect(run.logs.warn.some((w) => w.includes('could not read the catalog') && w.includes('permission denied'))).toBe(true);
  });
});

describe('which statements may be skipped', () => {
  it.each([
    ['CREATE TABLE IF NOT EXISTS "task_comments" ("id" TEXT NOT NULL)', { kind: 'relation', name: 'task_comments' }],
    ['  create table if not exists Projects (id text)', { kind: 'relation', name: 'projects' }],
    ['CREATE INDEX IF NOT EXISTS "a_idx" ON "agencies"("name")', { kind: 'relation', name: 'a_idx', on: 'agencies' }],
    ['CREATE UNIQUE INDEX IF NOT EXISTS "u" ON "t" USING btree ("x")', { kind: 'relation', name: 'u', on: 't' }],
    ['ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "due_time" TEXT', { kind: 'columns', table: 'tasks', columns: ['due_time'] }],
    [`ALTER TABLE "e" ADD COLUMN IF NOT EXISTS "a" TEXT DEFAULT 'x,y', ADD COLUMN IF NOT EXISTS "b" TEXT CHECK ("b" IN ('p','q'))`, { kind: 'columns', table: 'e', columns: ['a', 'b'] }],
    ['ALTER TABLE "b" ADD CONSTRAINT "b_fkey" FOREIGN KEY ("u") REFERENCES "users"("id")', { kind: 'constraint', table: 'b', name: 'b_fkey' }],
    [`ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'hr'`, { kind: 'enum', type: 'UserRole', value: 'hr' }],
  ])('%s', (sql, target) => {
    expect(parseCreateIfMissing(sql)).toEqual(target);
  });

  it.each([
    ['anything else', 'INSERT INTO "x" ("id") VALUES (1) ON CONFLICT DO NOTHING'],
    ['a backfill', 'UPDATE "tasks" SET "assignee_ids" = ARRAY["assigned_to_id"] WHERE cardinality("assignee_ids") = 0'],
    ['ADD COLUMN without IF NOT EXISTS', 'ALTER TABLE "t" ADD COLUMN "c" TEXT'],
    ['an index without IF NOT EXISTS', 'CREATE INDEX "i" ON "t"("c")'],
    ['an enum value without IF NOT EXISTS', `ALTER TYPE "T" ADD VALUE 'v'`],
    ['one clause of another kind', 'ALTER TABLE "t" ADD COLUMN IF NOT EXISTS "c" TEXT, ALTER COLUMN "d" SET DEFAULT 1'],
    ['two constraints at once', 'ALTER TABLE "t" ADD CONSTRAINT "a" CHECK (x > 0), ADD CONSTRAINT "b" CHECK (y > 0)'],
    ['a schema-qualified name', 'CREATE TABLE IF NOT EXISTS "public"."t" ("id" TEXT)'],
    ['a comment', 'CREATE TABLE IF NOT EXISTS "t" ("id" TEXT) -- why'],
    ['a second statement', 'CREATE TABLE IF NOT EXISTS "t" ("id" TEXT); DROP TABLE "u"'],
    ['dollar quoting', `DO $$ BEGIN CREATE TYPE "S" AS ENUM ('a'); EXCEPTION WHEN duplicate_object THEN null; END $$`],
    ['ALTER TABLE IF EXISTS', 'ALTER TABLE IF EXISTS "t" ADD COLUMN IF NOT EXISTS "c" TEXT'],
    ['CREATE TABLE AS', 'CREATE TABLE IF NOT EXISTS "t" AS SELECT 1'],
  ])('never skipped: %s', (_why, sql) => {
    expect(parseCreateIfMissing(sql)).toBeNull();
  });

  it('a statement with parameters always runs', () => {
    const s = new AppliedSkipper([{ kind: 'r', a: 't', b: null }]);
    expect(s.decide('CREATE TABLE IF NOT EXISTS "t" ("id" TEXT)', ['x'])).toBe(false);
    expect(s.decide('CREATE TABLE IF NOT EXISTS "t" ("id" TEXT)', [])).toBe(true);
  });

  it('an index is skipped only when its table is there too', () => {
    const s = new AppliedSkipper([{ kind: 'r', a: 'i', b: null }]);
    expect(s.decide('CREATE INDEX IF NOT EXISTS "i" ON "t"("c")', [])).toBe(false);
  });

  it('several columns are skipped only when every one is there', () => {
    const s = new AppliedSkipper([{ kind: 'r', a: 't', b: null }, { kind: 'c', a: 't', b: 'a' }]);
    expect(s.decide('ALTER TABLE "t" ADD COLUMN IF NOT EXISTS "a" TEXT, ADD COLUMN IF NOT EXISTS "b" TEXT', [])).toBe(false);
    expect(s.decide('ALTER TABLE "t" ADD COLUMN IF NOT EXISTS "a" TEXT', [])).toBe(true);
  });
});

describe('what a statement that runs removes', () => {
  it.each([
    ['ALTER TABLE "o" DROP CONSTRAINT IF EXISTS "o_check"', { kind: 'forget', relations: ['o_check'], constraints: [{ table: 'o', name: 'o_check' }] }],
    ['DROP INDEX IF EXISTS "a", "b"', { kind: 'forget', relations: ['a', 'b'], constraints: [] }],
    ['ALTER TABLE "p" ALTER COLUMN "end_date" DROP NOT NULL', { kind: 'none' }],
    [`UPDATE "t" SET "note" = 'drop it' WHERE "id" = '1'`, { kind: 'none' }],
    ['ALTER TABLE "t" ADD COLUMN IF NOT EXISTS "drop_reason" TEXT', { kind: 'none' }],
  ])('%s', (sql, removal) => {
    expect(parseRemoval(sql)).toEqual(removal);
  });

  it.each([
    'ALTER TABLE "t" DROP COLUMN IF EXISTS "c"',
    'DROP TABLE IF EXISTS "t"',
    'ALTER TABLE "t" RENAME COLUMN "a" TO "b"',
    'ALTER TABLE "t" DROP CONSTRAINT "c" CASCADE',
    'DROP INDEX IF EXISTS "a" CASCADE',
    `DO $$ BEGIN EXECUTE 'DROP TABLE x'; END $$`,
  ])('cannot be named exactly, so skipping stops: %s', (sql) => {
    expect(parseRemoval(sql)).toEqual({ kind: 'unknown' });
    const s = new AppliedSkipper([{ kind: 'r', a: 'x', b: null }]);
    expect(s.decide(sql, [])).toBe(false);
    expect(s.decide('CREATE TABLE IF NOT EXISTS "x" ("id" TEXT)', [])).toBe(false); // runs from now on
    expect(s.summary()).toMatch(/Skipping stopped/);
  });

  it('a dropped constraint is added again, not skipped', () => {
    const s = new AppliedSkipper([{ kind: 'k', a: 'o', b: 'o_check' }]);
    expect(s.decide('ALTER TABLE "o" DROP CONSTRAINT IF EXISTS "o_check"', [])).toBe(false);
    expect(s.decide(`ALTER TABLE "o" ADD CONSTRAINT "o_check" CHECK ("s" IN ('a'))`, [])).toBe(false);
  });
});

describe('the skipping client', () => {
  it('hands back the real client\'s own promise for a statement that runs', () => {
    const own = { lazy: true };
    const real: any = { $executeRawUnsafe: jest.fn(() => own) };
    const db: any = skippingClient(real, new AppliedSkipper([]));
    expect(db.$executeRawUnsafe('INSERT INTO "x" VALUES (1)')).toBe(own);
    expect(real.$executeRawUnsafe).toHaveBeenCalledWith('INSERT INTO "x" VALUES (1)');
  });

  it('runs the service\'s own methods with itself as `this`, and changes nothing on the real client', async () => {
    const real: any = {
      $executeRawUnsafe: jest.fn(async () => 0),
      $queryRawUnsafe: jest.fn(async function (this: unknown) { return this === real; }),
      step() { return this.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "t" ("id" TEXT)'); },
    };
    const db: any = skippingClient(real, new AppliedSkipper([{ kind: 'r', a: 't', b: null }]));
    await expect(db.step()).resolves.toBe(0);
    expect(real.$executeRawUnsafe).not.toHaveBeenCalled(); // skipped
    await expect(db.$queryRawUnsafe('SELECT 1')).resolves.toBe(true); // Prisma's methods keep the real client as `this`
    await real.step(); // the real client is untouched: requests served meanwhile skip nothing
    expect(real.$executeRawUnsafe).toHaveBeenCalledTimes(1);
    db.migrationsDone = true; // a value set through it lands on the real client
    expect(real.migrationsDone).toBe(true);
  });

  it('only the exact word "off" switches it off', async () => {
    const db: any = { $queryRawUnsafe: jest.fn(async () => []) };
    const warn = jest.fn();
    expect(await loadSkipper(db, { warn }, { [STARTUP_SKIP_ENV]: 'off' })).toBeNull();
    expect(db.$queryRawUnsafe).not.toHaveBeenCalled();
    expect(await loadSkipper(db, { warn }, { [STARTUP_SKIP_ENV]: 'no' })).toBeInstanceOf(AppliedSkipper);
  });
});

describe('A. the instance always has its CPU', () => {
  const deploy = readFileSync(join(__dirname, '..', '..', '..', 'deploy.ps1'), 'utf8');
  it('deploy.ps1 deploys with --no-cpu-throttling', () => {
    const cmd = deploy.slice(deploy.indexOf('gcloud run deploy $SERVICE'), deploy.indexOf('--set-secrets $SECRETS'));
    expect(cmd).toContain('--no-cpu-throttling `');
    expect(cmd).not.toMatch(/--cpu-throttling\b/);
  });
});
