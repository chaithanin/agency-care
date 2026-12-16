import { spawn, ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import {
  TASK_DEPARTMENT_TRAINING_STATEMENTS as S, applyTaskDepartmentTrainingMigrations,
} from '../../src/task/task-department-training.migrations';

/**
 * #29 / #30 (owner, 2026-12-15): a task's department and channel, and the training stage tables.
 * Additive only, run at boot after everything else, and the same as schema.prisma.
 */
jest.setTimeout(120_000);
const src = (p: string) => readFileSync(path.join(__dirname, '../..', p), 'utf8');

describe('the statements', () => {
  it('only add: new nullable columns on tasks, new tables and indexes - never drop, alter or backfill', () => {
    for (const s of S) {
      expect(s).toMatch(/^(CREATE TABLE IF NOT EXISTS "training_stage(s|_progress)"|CREATE (UNIQUE )?INDEX IF NOT EXISTS|ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "[a-z_]+" TEXT$)/);
      expect(s).not.toMatch(/\b(DROP|TRUNCATE|RENAME|DELETE FROM|UPDATE "|ALTER COLUMN|SET NOT NULL)/);
    }
    expect(S.filter((s) => s.startsWith('ALTER TABLE'))).toEqual([
      'ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "department_id" TEXT',
      'ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "channel" TEXT',
    ]);
  });

  it('say how to undo them, and run last at boot, a failure logged rather than stopping it', () => {
    const file = src('src/task/task-department-training.migrations.ts');
    for (const u of ['DROP TABLE IF EXISTS "training_stage_progress"', 'DROP TABLE IF EXISTS "training_stages"', 'ALTER TABLE "tasks" DROP COLUMN IF EXISTS "channel"', 'ALTER TABLE "tasks" DROP COLUMN IF EXISTS "department_id"']) {
      expect(file).toContain(u);
    }
    const boot = src('src/prisma/prisma.service.ts');
    const body = boot.slice(boot.indexOf('private async applyPendingMigrations('));
    const call = body.indexOf('await applyTaskDepartmentTrainingMigrations(this).catch(');
    expect(call).toBeGreaterThan(body.indexOf('await this.ensureTargetList();'));
  });

  it('mirror schema.prisma', () => {
    const schema = src('prisma/schema.prisma');
    expect(schema).toMatch(/departmentId\s+String\?\s+@map\("department_id"\)/);
    expect(schema).toMatch(/model Task \{[\s\S]*?\n  channel\s+String\?/);
    expect(schema).toContain('@@map("training_stages")');
    expect(schema).toContain('@@map("training_stage_progress")');
    expect(schema).toMatch(/@@unique\(\[stageId, employeeId\]\)/);
  });

  it('a failed statement is named, and the others still run', async () => {
    const ran: string[] = [];
    const db = { $executeRawUnsafe: async (sql: string) => { ran.push(sql); if (sql.includes('"channel"')) throw new Error('boom'); return 0; } };
    await expect(applyTaskDepartmentTrainingMigrations(db, { log: () => undefined, warn: () => undefined } as never)).rejects.toThrow('1 statement(s) failed');
    expect(ran).toHaveLength(S.length);
  });
});

describe('on a real Postgres (PGlite)', () => {
  const PORT = 55000 + Math.floor(Math.random() * 900);
  let srv: ChildProcess; let db: PrismaClient;
  beforeAll(async () => {
    srv = spawn(process.execPath, [path.join(__dirname, '../events/pg-server.mjs'), String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((res, rej) => { srv.stdout!.on('data', (d) => String(d).includes('READY') && res()); srv.on('exit', () => rej(new Error('pg server exited'))); });
    db = new PrismaClient({ datasources: { db: { url: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres?connection_limit=1&sslmode=disable` } }, log: [] });
    // just the two tables these statements touch, as they stand before
    await db.$executeRawUnsafe('CREATE TABLE "tasks" ("id" TEXT PRIMARY KEY, "title" TEXT NOT NULL)');
    await db.$executeRawUnsafe('CREATE TABLE "training_courses" ("id" TEXT PRIMARY KEY, "title" TEXT NOT NULL)');
    await db.$executeRawUnsafe(`INSERT INTO "tasks" ("id","title") VALUES ('t-old','Made before')`);
  });
  afterAll(async () => { await db?.$disconnect(); srv?.kill('SIGTERM'); });

  it('run twice without a fault; an older task keeps NULL in both new columns', async () => {
    const quiet = { log: () => undefined, warn: () => undefined } as never;
    await applyTaskDepartmentTrainingMigrations(db, quiet);
    await applyTaskDepartmentTrainingMigrations(db, quiet);
    const [old] = await db.$queryRawUnsafe<Array<{ department_id: string | null; channel: string | null }>>(`SELECT "department_id","channel" FROM "tasks" WHERE "id"='t-old'`);
    expect(old).toEqual({ department_id: null, channel: null });
  });

  it('a stage belongs to a course; one mark per person per stage; removing a course removes its stages', async () => {
    await db.$executeRawUnsafe(`INSERT INTO "training_courses" ("id","title") VALUES ('c1','Basics')`);
    await db.$executeRawUnsafe(`INSERT INTO "training_stages" ("id","course_id","title") VALUES ('s1','c1','One')`);
    await expect(db.$executeRawUnsafe(`INSERT INTO "training_stages" ("id","course_id","title") VALUES ('s2','nope','Two')`)).rejects.toThrow();
    await db.$executeRawUnsafe(`INSERT INTO "training_stage_progress" ("id","stage_id","course_id","employee_id") VALUES ('p1','s1','c1','e1')`);
    await expect(db.$executeRawUnsafe(`INSERT INTO "training_stage_progress" ("id","stage_id","course_id","employee_id") VALUES ('p2','s1','c1','e1')`)).rejects.toThrow();
    const [p] = await db.$queryRawUnsafe<Array<{ status: string }>>(`SELECT "status" FROM "training_stage_progress" WHERE "id"='p1'`);
    expect(p.status).toBe('in_progress');
    await db.$executeRawUnsafe(`DELETE FROM "training_courses" WHERE "id"='c1'`);
    const left = await db.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM "training_stage_progress"`);
    expect(left).toHaveLength(0);
  });
});
