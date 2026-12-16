import { readFileSync } from 'fs';
import { join } from 'path';
import { VIEWING_JOURNEY_MIGRATION_STATEMENTS as SQL, applyViewingJourneyMigrations } from '../../src/viewing-journey/viewing-journey.migrations';

// Additive only (owner's schema rule): new tables and indexes, IF NOT EXISTS, nothing altered or dropped,
// and the SQL mirrors the two Prisma models column for column.
const schema = readFileSync(join(__dirname, '../../prisma/schema.prisma'), 'utf8');

function columnsOf(model: string): { table: string; columns: string[] } {
  const body = schema.match(new RegExp(`model ${model} \\{([\\s\\S]*?)\\n\\}`))![1];
  const table = body.match(/@@map\("([^"]+)"\)/)![1];
  const columns = body.split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[a-z]\w*\s+(String|Int|DateTime|Boolean)\??(\s|$)/.test(l))
    .map((l) => l.match(/@map\("([^"]+)"\)/)?.[1] ?? l.split(/\s+/)[0]);
  return { table, columns };
}

describe('viewing journey migrations', () => {
  it('only creates, and only if not there yet', () => {
    for (const s of SQL) {
      expect(s).toMatch(/^CREATE (UNIQUE )?(TABLE|INDEX) IF NOT EXISTS /);
      // the step's foreign key to its journey says ON DELETE / ON UPDATE CASCADE; nothing else may
      expect(s.replace(/ON (DELETE|UPDATE) CASCADE/g, '')).not.toMatch(/\b(ALTER|DROP|UPDATE|DELETE|INSERT|TRUNCATE)\b/i);
    }
  });

  it.each(['ViewingJourney', 'ViewingJourneyStep'])('%s: every column of the model is in its CREATE TABLE', (model) => {
    const { table, columns } = columnsOf(model);
    const create = SQL.find((s) => s.startsWith(`CREATE TABLE IF NOT EXISTS "${table}"`))!;
    expect(create).toBeTruthy();
    for (const c of columns) expect(create).toContain(`"${c}"`);
    expect(columns.length).toBe((create.match(/"\w+" (TEXT|INTEGER|TIMESTAMP\(3\)|BOOLEAN)/g) ?? []).length);
  });

  it('runs every statement, in order, and stops at the first failure', async () => {
    const ran: string[] = [];
    expect(await applyViewingJourneyMigrations({ $executeRawUnsafe: async (s: string) => { ran.push(s); } })).toBe(SQL.length);
    expect(ran).toEqual(SQL);
    let n = 0;
    await expect(applyViewingJourneyMigrations({ $executeRawUnsafe: async () => { if (++n === 2) throw new Error('boom'); } })).rejects.toThrow('boom');
    expect(n).toBe(2);
  });

  it('is called last from applyPendingMigrations, logs "ready", and catches its own error', () => {
    const svc = readFileSync(join(__dirname, '../../src/prisma/prisma.service.ts'), 'utf8');
    expect(svc).toContain("await applyViewingJourneyMigrations(this).then(() => this.logger.log('Viewing journey tables ready')).catch(");
  });
});
