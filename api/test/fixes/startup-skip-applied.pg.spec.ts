import { spawn, ChildProcess } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

import { AppliedSkipper, loadSkipper, parseCreateIfMissing, skippingClient } from '../../src/prisma/startup-skip';

/**
 * Skip the start-up steps already applied (owner, 2027-01-01), checked on a real Postgres engine.
 *
 * startup-skip-applied.spec.ts runs the real list of statements against a fake. This file checks the
 * other half on PGlite:
 * - the one catalog query really sees each kind of object the steps create;
 * - the wrapper works on a real Prisma client, transactions included.
 *
 * PGlite is a dev dependency, so CI has it. A checkout without it skips this file instead of failing
 * on "pg server exited".
 */
jest.setTimeout(120_000);

const hasPglite = (() => {
  try {
    require.resolve('@electric-sql/pglite');
    require.resolve('@electric-sql/pglite-socket');
    return true;
  } catch {
    return false;
  }
})();
const onPostgres = hasPglite ? describe : describe.skip;

// The five forms the start-up steps use, as they appear there
const CREATES = [
  'CREATE TABLE IF NOT EXISTS "users" ("id" TEXT PRIMARY KEY)',
  'CREATE TABLE IF NOT EXISTS "notes" ("id" TEXT PRIMARY KEY, "user_id" TEXT, "body" TEXT, "score" INTEGER)',
  `ALTER TABLE "notes" ADD COLUMN IF NOT EXISTS "tags" TEXT[] NOT NULL DEFAULT '{}'`,
  `ALTER TABLE "notes" ADD COLUMN IF NOT EXISTS "kind" TEXT DEFAULT 'a', ADD COLUMN IF NOT EXISTS "seen_at" TIMESTAMP(3)`,
  'CREATE INDEX IF NOT EXISTS "notes_user_id_idx" ON "notes"("user_id")',
  'CREATE UNIQUE INDEX IF NOT EXISTS "notes_body_key" ON "notes"("body")',
  'ALTER TABLE "notes" ADD CONSTRAINT "notes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE',
  `ALTER TYPE "Mood" ADD VALUE IF NOT EXISTS 'busy'`,
];
const CHECK_DROP = 'ALTER TABLE "notes" DROP CONSTRAINT IF EXISTS "notes_score_check"';
const CHECK_ADD = 'ALTER TABLE "notes" ADD CONSTRAINT "notes_score_check" CHECK ("score" BETWEEN 1 AND 5)';

onPostgres('on a real Postgres (PGlite)', () => {
  const PORT = 59000 + Math.floor(Math.random() * 900);
  let srv: ChildProcess;
  let db: PrismaClient;
  const sent: string[] = [];
  const quiet = { warn: () => undefined };

  beforeAll(async () => {
    srv = spawn(process.execPath, [path.join(__dirname, '../events/pg-server.mjs'), String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((res, rej) => {
      srv.stdout!.on('data', (d) => String(d).includes('READY') && res());
      srv.on('exit', () => rej(new Error('pg server exited')));
    });
    db = new PrismaClient({
      datasources: { db: { url: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres?connection_limit=1&sslmode=disable` } },
      log: [{ emit: 'event', level: 'query' }],
    });
    (db as any).$on('query', (e: { query: string }) => sent.push(e.query));
    await db.$executeRawUnsafe(`CREATE TYPE "Mood" AS ENUM ('calm')`);
    for (const sql of CREATES) await db.$executeRawUnsafe(sql);
    await db.$executeRawUnsafe(CHECK_ADD);
  });
  afterAll(async () => {
    await db?.$disconnect();
    srv?.kill('SIGTERM');
  });

  it('the one catalog query sees every kind of object the steps create, and nothing that is not there', async () => {
    const skipper = (await loadSkipper(db, quiet, {})) as AppliedSkipper;
    expect(skipper).toBeInstanceOf(AppliedSkipper);
    for (const sql of [...CREATES, CHECK_ADD]) expect([sql, skipper.has(parseCreateIfMissing(sql)!)]).toEqual([sql, true]);
    for (const sql of [
      'CREATE TABLE IF NOT EXISTS "absent" ("id" TEXT)',
      'ALTER TABLE "notes" ADD COLUMN IF NOT EXISTS "nope" TEXT',
      'CREATE INDEX IF NOT EXISTS "notes_score_idx" ON "notes"("score")',
      'ALTER TABLE "notes" ADD CONSTRAINT "notes_other_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id")',
      `ALTER TYPE "Mood" ADD VALUE IF NOT EXISTS 'sad'`,
    ]) expect([sql, skipper.has(parseCreateIfMissing(sql)!)]).toEqual([sql, false]);
  });

  it('a second start sends none of them, and a CHECK that is dropped is added again', async () => {
    const skipper = (await loadSkipper(db, quiet, {})) as AppliedSkipper;
    const c = skippingClient(db, skipper);
    sent.length = 0;
    for (const sql of CREATES) await expect(c.$executeRawUnsafe(sql)).resolves.toBe(0);
    await c.$executeRawUnsafe(CHECK_DROP);
    await c.$executeRawUnsafe(CHECK_ADD);
    // only statements about these objects: whatever Prisma itself sends (BEGIN, a ping) is not ours
    expect(sent.map((q) => q.replace(/\s+/g, ' ').trim()).filter((q) => /"(notes|users|Mood)"/.test(q))).toEqual([CHECK_DROP, CHECK_ADD]);
    const [row] = await db.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM pg_constraint WHERE conname = 'notes_score_check'`);
    expect(row.n).toBe(1);
  });

  it('a Prisma transaction built through it is still one transaction', async () => {
    const c = skippingClient(db, (await loadSkipper(db, quiet, {})) as AppliedSkipper);
    await c.$transaction([
      c.$executeRawUnsafe(`INSERT INTO "users" ("id") VALUES ('u1')`),
      c.$executeRawUnsafe(`INSERT INTO "notes" ("id", "user_id", "body") VALUES ('n1', 'u1', 'one')`),
    ]);
    // the second statement breaks the foreign key, so the first must not stay
    await expect(c.$transaction([
      c.$executeRawUnsafe(`INSERT INTO "users" ("id") VALUES ('u2')`),
      c.$executeRawUnsafe(`INSERT INTO "notes" ("id", "user_id", "body") VALUES ('n2', 'nobody', 'two')`),
    ])).rejects.toThrow();
    const rows = await db.$queryRawUnsafe<Array<{ id: string }>>(`SELECT "id" FROM "users" ORDER BY "id"`);
    expect(rows.map((r) => r.id)).toEqual(['u1']);
  });
});
