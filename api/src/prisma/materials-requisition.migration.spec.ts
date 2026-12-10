import { readFileSync } from 'fs';
import { join } from 'path';
import {
  MATERIALS_REQUISITION_DOWN, MATERIALS_REQUISITION_ENV, MATERIALS_REQUISITION_UP,
  materialsMigrationEnabled, materialsSql,
} from './materials-requisition.migration';

/**
 * The P1 migration as DATA, checked without a database. The real-PostgreSQL run is
 * materials-requisition.pg.spec.ts. What is asserted here is the promise the design makes:
 * additive only, idempotent, nothing written into an existing table.
 */
describe('materials requisition migration — what it is allowed to contain', () => {
  const up = MATERIALS_REQUISITION_UP;

  it('has uniquely named steps', () => {
    const names = up.map((s) => s.what);
    expect(new Set(names).size).toBe(names.length);
  });

  it('every statement is one of the additive kinds, and none destroys, renames or rewrites', () => {
    const allowed = [
      /^ALTER TABLE "[a-z_]+" ADD COLUMN IF NOT EXISTS /,
      /^CREATE TABLE IF NOT EXISTS "[a-z_]+" \(/,
      /^CREATE (UNIQUE )?INDEX IF NOT EXISTS /,
      /^CREATE OR REPLACE FUNCTION "material_append_only"\(\)/,
      /^DROP TRIGGER IF EXISTS "(material_request_approvals|material_request_payments|material_request_issues)_append_only" ON /,
      /^CREATE TRIGGER "(material_request_approvals|material_request_payments|material_request_issues)_append_only" BEFORE UPDATE OR DELETE ON /,
      /^INSERT INTO "material_settings" \([^)]*\) VALUES .* ON CONFLICT \("key"\) DO NOTHING$/,
    ];
    for (const s of up) {
      expect(allowed.some((re) => re.test(s.sql))).toBe(true);
      // The only DROP is the old copy of our own trigger; the only UPDATE/DELETE words are in a trigger definition.
      expect(s.sql).not.toMatch(/\b(TRUNCATE|DROP TABLE|DROP COLUMN|RENAME|ALTER COLUMN|SET DATA TYPE)\b/i);
      // `ON DELETE RESTRICT` on a foreign key forbids deleting; it is not a delete.
      const withoutFkRules = s.sql.replace(/ON (DELETE|UPDATE) (RESTRICT|NO ACTION)/g, '');
      if (!/^CREATE TRIGGER/.test(s.sql)) expect(withoutFkRules).not.toMatch(/\b(UPDATE|DELETE)\b/i);
    }
  });

  it('writes a row only into the new settings table', () => {
    const inserts = up.filter((s) => /^INSERT/i.test(s.sql));
    expect(inserts).toHaveLength(1);
    expect(inserts[0].sql).toContain('INSERT INTO "material_settings"');
  });

  it('every column added to an existing table is nullable or has a default (no table rewrite, no failure on existing rows)', () => {
    const alters = up.filter((s) => /^ALTER TABLE/.test(s.sql));
    expect(alters.length).toBeGreaterThan(0);
    for (const s of alters) {
      const body = s.sql.replace(/^ALTER TABLE "[a-z_]+" /, '');
      for (const col of body.split(/,\s*(?=ADD COLUMN)/)) {
        expect(col.startsWith('ADD COLUMN IF NOT EXISTS ')).toBe(true);
        if (/NOT NULL/.test(col)) expect(col).toMatch(/DEFAULT/);
      }
    }
  });

  it('touches only the six existing tables the design names', () => {
    const touched = new Set(up.filter((s) => /^ALTER TABLE/.test(s.sql)).map((s) => /^ALTER TABLE "([a-z_]+)"/.exec(s.sql)![1]));
    expect([...touched].sort()).toEqual(['material_requests', 'posm_items', 'projects', 'stock_distributions', 'stock_locations', 'users']);
  });

  it('the history tables get an append-only trigger and the others do not', () => {
    const triggered = up.filter((s) => /^CREATE TRIGGER/.test(s.sql)).map((s) => /ON "([a-z_]+)"/.exec(s.sql)![1]).sort();
    expect(triggered).toEqual(['material_request_approvals', 'material_request_issues', 'material_request_payments']);
  });

  it('the rollback removes every table and column the migration adds — and nothing else', () => {
    const created = up.filter((s) => /^CREATE TABLE/.test(s.sql)).map((s) => /"([a-z_]+)"/.exec(s.sql)![1]).sort();
    const dropped = MATERIALS_REQUISITION_DOWN.filter((s) => /^DROP TABLE/.test(s.sql)).map((s) => /"([a-z_]+)"/.exec(s.sql)![1]).sort();
    expect(dropped).toEqual(created);

    const colsUp = up.filter((s) => /^ALTER TABLE/.test(s.sql)).flatMap((s) => {
      const t = /^ALTER TABLE "([a-z_]+)"/.exec(s.sql)![1];
      return [...s.sql.matchAll(/ADD COLUMN IF NOT EXISTS "([a-z_]+)"/g)].map((m) => `${t}.${m[1]}`);
    }).sort();
    const colsDown = MATERIALS_REQUISITION_DOWN.filter((s) => /^ALTER TABLE/.test(s.sql)).flatMap((s) => {
      const t = /^ALTER TABLE "([a-z_]+)"/.exec(s.sql)![1];
      return [...s.sql.matchAll(/DROP COLUMN IF EXISTS "([a-z_]+)"/g)].map((m) => `${t}.${m[1]}`);
    }).sort();
    expect(colsDown).toEqual(colsUp);
  });
});

describe('the reviewable SQL files', () => {
  const dir = join(__dirname, '..', '..', 'prisma', 'materials-requisition');
  it.each(['up', 'down'] as const)('001_%s.sql is exactly what the migration module produces', (d) => {
    expect(readFileSync(join(dir, `001_${d}.sql`), 'utf8')).toBe(materialsSql(d));
  });
});

describe('the switch', () => {
  it('is off unless set, so deploying the code changes no schema', () => {
    expect(materialsMigrationEnabled({})).toBe(false);
    expect(materialsMigrationEnabled({ [MATERIALS_REQUISITION_ENV]: '0' })).toBe(false);
    expect(materialsMigrationEnabled({ [MATERIALS_REQUISITION_ENV]: '' })).toBe(false);
    expect(materialsMigrationEnabled({ [MATERIALS_REQUISITION_ENV]: '1' })).toBe(true);
    expect(materialsMigrationEnabled({ [MATERIALS_REQUISITION_ENV]: 'true' })).toBe(true);
  });
});

describe('PrismaService.ensureMaterialsRequisition — the gate in the boot path', () => {
  // Imported late so the migration spec above stays free of the service's heavy imports.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { PrismaService } = require('./prisma.service');
  const proto = PrismaService.prototype as any;
  const before = process.env[MATERIALS_REQUISITION_ENV];
  afterEach(() => { if (before === undefined) delete process.env[MATERIALS_REQUISITION_ENV]; else process.env[MATERIALS_REQUISITION_ENV] = before; });

  const fake = (failOn?: string) => {
    const ran: string[] = [];
    const logs: string[] = [];
    return {
      ran, logs,
      logger: { log: (m: string) => logs.push(`log:${m}`), warn: (m: string) => logs.push(`warn:${m}`) },
      $executeRawUnsafe: jest.fn((sql: string) => {
        ran.push(sql);
        const step = MATERIALS_REQUISITION_UP.find((s) => s.sql === sql);
        return step && step.what === failOn ? Promise.reject(new Error('boom')) : Promise.resolve(0);
      }),
    };
  };

  it('runs nothing — touches no database — unless the switch is on', async () => {
    delete process.env[MATERIALS_REQUISITION_ENV];
    const f: any = fake();
    await proto.ensureMaterialsRequisition.call(f);
    expect(f.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(f.logs.some((l: string) => l.includes('not applied'))).toBe(true);
  });

  it('with the switch on, runs every step in order', async () => {
    process.env[MATERIALS_REQUISITION_ENV] = '1';
    const f: any = fake();
    await proto.ensureMaterialsRequisition.call(f);
    expect(f.ran).toEqual(MATERIALS_REQUISITION_UP.map((s) => s.sql));
    expect(f.logs).toContain('log:Materials requisition database changes applied');
  });

  it('a failing step is reported by name as a warning (so the migration job stops the deploy) and the others still run', async () => {
    process.env[MATERIALS_REQUISITION_ENV] = '1';
    const f: any = fake('booking_sync_runs');
    await proto.ensureMaterialsRequisition.call(f);
    expect(f.ran).toHaveLength(MATERIALS_REQUISITION_UP.length);
    expect(f.logs).toContain('warn:materials requisition — booking_sync_runs: boom');
  });
});
