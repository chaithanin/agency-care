import { PrismaService } from './prisma.service';

// The one-time budget conversion (owner, 2026-09-29), run against a fake database: what it changes,
// what it keeps as a backup, what it leaves alone, and that it never runs a second time.

type Row = { id: string; qual_budget: string };

function fakeDb(rows: Row[], alreadyDone = false) {
  const sql: { q: string; args: unknown[] }[] = [];
  const db = {
    logger: { log: jest.fn(), warn: jest.fn() },
    $executeRawUnsafe: jest.fn((q: string, ...args: unknown[]) => { sql.push({ q, args }); return Promise.resolve(1); }),
    $queryRawUnsafe: jest.fn((q: string) => {
      if (q.includes('FROM "data_fixups"')) return Promise.resolve(alreadyDone ? [{ key: 'budget-bands-v1' }] : []);
      if (q.includes('FROM "customer_leads"')) return Promise.resolve(rows);
      return Promise.resolve([]);
    }),
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const run = () => (PrismaService.prototype as any).convertBudgetsToBands.call(db);
  const updates = () => sql.filter((s) => s.q.includes('UPDATE "customer_leads"')).map((s) => s.args);
  const backups = () => sql.filter((s) => s.q.includes('INSERT INTO "customer_lead_budget_conversions"')).map((s) => s.args);
  const marks = () => sql.filter((s) => s.q.includes('INSERT INTO "data_fixups"')).map((s) => s.args);
  return { db, run, sql, updates, backups, marks };
}

describe('one-time budget conversion', () => {
  const ROWS: Row[] = [
    { id: 'a', qual_budget: '5 MB' },        // rule → 5–8 MB
    { id: 'b', qual_budget: '3M up' },       // reviewed → 2–5 MB
    { id: 'c', qual_budget: 'F323' },        // unreadable → stays
    { id: 'd', qual_budget: '8–13 MB' },     // already a range → untouched
  ];

  it('converts what it can read, and only that', async () => {
    const f = fakeDb(ROWS);
    await f.run();
    expect(f.updates()).toEqual([['a', '5–8 MB', '5 MB'], ['b', '2–5 MB', '3M up']]);
  });

  it('keeps every original as typed, in the backup table', async () => {
    const f = fakeDb(ROWS);
    await f.run();
    expect(f.backups()).toEqual([['a', '5 MB', '5–8 MB'], ['b', '3M up', '2–5 MB']]);
  });

  it('each backup and its change are written together', async () => {
    const f = fakeDb(ROWS);
    await f.run();
    expect(f.db.$transaction).toHaveBeenCalledTimes(2);
  });

  it('only changes a customer whose budget is still the text it read', async () => {
    const f = fakeDb(ROWS);
    await f.run();
    const upd = f.sql.find((s) => s.q.includes('UPDATE "customer_leads"'))!;
    expect(upd.q).toContain('AND "qual_budget" = $3');
  });

  it('marks itself done, with what it did', async () => {
    const f = fakeDb(ROWS);
    await f.run();
    expect(f.marks()).toEqual([['budget-bands-v1', 'converted 2, left as typed 1, already a range 1']]);
  });

  it('never runs a second time', async () => {
    const f = fakeDb(ROWS, true);
    await f.run();
    expect(f.updates()).toEqual([]);
    expect(f.backups()).toEqual([]);
    expect(f.db.$queryRawUnsafe).not.toHaveBeenCalledWith(expect.stringContaining('FROM "customer_leads"'));
  });

  it('leaves imported (legacy) customers out', async () => {
    const f = fakeDb(ROWS);
    await f.run();
    const read = f.db.$queryRawUnsafe.mock.calls.map((c) => c[0]).find((q: string) => q.includes('FROM "customer_leads"'));
    expect(read).toContain(`"data_scope" IS DISTINCT FROM 'legacy'`);
  });

  it('a failure is logged, not marked done, so the next start tries again', async () => {
    const f = fakeDb(ROWS);
    f.db.$transaction.mockRejectedValueOnce(new Error('db went away'));
    await expect(f.run()).resolves.toBeUndefined();
    expect(f.db.logger.warn).toHaveBeenCalled();
    expect(f.marks()).toEqual([]);
  });
});
