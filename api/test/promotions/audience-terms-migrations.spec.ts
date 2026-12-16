import { readFileSync } from 'fs';
import { join } from 'path';
import {
  AUDIENCE_TERMS_MIGRATION_STATEMENTS as SQL, applyAudienceTermsMigrations,
} from '../../src/agency-promotion/audience-terms.migrations';

/**
 * The schema for #16 and #17 (approved by the owner, 2026-12-15) reaches the shared database the
 * way every change here does: idempotent statements run at boot. Additive only - nothing existing
 * is altered, dropped or backfilled - and the same columns the Prisma models name.
 */

const ROOT = join(__dirname, '..', '..');
const SCHEMA = readFileSync(join(ROOT, 'prisma', 'schema.prisma'), 'utf8');
const model = (name: string) => {
  const i = SCHEMA.indexOf(`model ${name} {`);
  expect(i).toBeGreaterThan(-1);
  return SCHEMA.slice(i, SCHEMA.indexOf('\n}', i));
};

describe('the statements', () => {
  it('every one is IF NOT EXISTS, so a second boot does nothing', () => {
    expect(SQL.length).toBe(5);
    for (const s of SQL) expect(s).toMatch(/IF NOT EXISTS/);
  });

  it('none alters, drops, renames or rewrites what is already there', () => {
    for (const s of SQL) {
      // (the foreign key's own ON DELETE CASCADE is a rule for later deletes, not a statement)
      expect(s.replace('ON DELETE CASCADE', '')).not.toMatch(/\b(DROP|UPDATE|DELETE|TRUNCATE|RENAME|INSERT)\b/i);
      expect(s).not.toMatch(/ALTER\s+COLUMN/i);
      if (/^ALTER TABLE/.test(s)) expect(s).toMatch(/ADD COLUMN IF NOT EXISTS/);
    }
  });

  it('a new column on a table that has rows is nullable or has a default', () => {
    for (const s of SQL.filter((x) => /ADD COLUMN/.test(x))) {
      if (/NOT NULL/.test(s)) expect(s).toMatch(/DEFAULT/);
    }
  });

  it('the undo is written down beside them', () => {
    const file = readFileSync(join(ROOT, 'src', 'agency-promotion', 'audience-terms.migrations.ts'), 'utf8');
    expect(file).toContain('DROP TABLE IF EXISTS "promotion_terms_reads";');
    expect(file).toContain('ALTER TABLE "agencies" DROP COLUMN IF EXISTS "is_online";');
  });
});

describe('they mirror the models', () => {
  it('agencies.is_online = Agency.isOnline, not online by default', () => {
    expect(SQL[0]).toBe('ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "is_online" BOOLEAN NOT NULL DEFAULT false');
    expect(model('Agency')).toMatch(/isOnline\s+Boolean\s+@default\(false\)\s+@map\("is_online"\)/);
  });

  it('the valid dates are days on the terms', () => {
    expect(SQL).toContain('ALTER TABLE "promotion_terms_templates" ADD COLUMN IF NOT EXISTS "valid_from" DATE');
    expect(SQL).toContain('ALTER TABLE "promotion_terms_templates" ADD COLUMN IF NOT EXISTS "valid_to" DATE');
    const m = model('PromotionTermsTemplate');
    expect(m).toMatch(/validFrom\s+DateTime\?\s+@map\("valid_from"\)\s+@db\.Date/);
    expect(m).toMatch(/validTo\s+DateTime\?\s+@map\("valid_to"\)\s+@db\.Date/);
  });

  it('the read record: every column of the model, one row per person per set', () => {
    const m = model('PromotionTermsRead');
    expect(m).toContain('@@map("promotion_terms_reads")');
    expect(m).toContain('@@unique([termsTemplateId, userId])');
    const table = SQL.find((s) => s.includes('CREATE TABLE IF NOT EXISTS "promotion_terms_reads"'))!;
    for (const col of ['id', 'terms_template_id', 'user_id', 'user_name', 'role', 'external', 'first_read_at', 'last_read_at', 'read_count']) {
      expect(table).toContain(`"${col}"`);
      if (col !== 'id') expect(m).toMatch(new RegExp(col.includes('_') ? `@map\\("${col}"\\)` : `\\b${col}\\b`));
    }
    expect(table).toContain('REFERENCES "promotion_terms_templates"("id") ON DELETE CASCADE');
    expect(m).toContain('onDelete: Cascade');
    expect(SQL).toContainEqual(expect.stringMatching(
      /CREATE UNIQUE INDEX IF NOT EXISTS "promotion_terms_reads_terms_template_id_user_id_key"\s+ON "promotion_terms_reads"\("terms_template_id","user_id"\)/,
    ));
  });
});

describe('running them', () => {
  it('in order, then says it is ready', async () => {
    const ran: string[] = [];
    const logger = { log: jest.fn() };
    await applyAudienceTermsMigrations({ $executeRawUnsafe: async (s: string) => { ran.push(s); } }, logger as never);
    expect(ran).toEqual(SQL);
    expect(logger.log).toHaveBeenCalledWith(`Promotion audience and terms ready (${SQL.length} statements)`);
  });

  it('a failure stops it and is not reported as ready', async () => {
    const logger = { log: jest.fn() };
    let n = 0;
    const db = { $executeRawUnsafe: async () => { if (++n === 2) throw new Error('boom'); } };
    await expect(applyAudienceTermsMigrations(db, logger as never)).rejects.toThrow('boom');
    expect(n).toBe(2);
    expect(logger.log).not.toHaveBeenCalled();
  });

  it('called once, after the older boot migrations - and a failure there is logged, not fatal', () => {
    const svc = readFileSync(join(ROOT, 'src', 'prisma', 'prisma.service.ts'), 'utf8');
    const call = "await applyAudienceTermsMigrations(this).catch((e) => this.logger.warn(`Promotion audience and terms NOT ready: ${(e as Error).message}`));";
    expect(svc.split('applyAudienceTermsMigrations(').length - 1).toBe(1);
    const at = svc.indexOf(call);
    expect(at).toBeGreaterThan(svc.indexOf('async applyPendingMigrations'));
    expect(at).toBeGreaterThan(svc.indexOf('await this.ensureTargetList();'));
    // only other additive migrations of the 15 Dec feedback run after it in that method
    const rest = svc.slice(at + call.length);
    const later = rest.slice(0, rest.indexOf('\n  }\n')).split('\n').filter((l) => /^\s+await /.test(l));
    for (const l of later) expect(l).toMatch(/^\s+await apply[A-Za-z]+Migrations\(this[^)]*\)[^;]*\.catch\(/);
  });
});
