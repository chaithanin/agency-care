import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { daysRemaining, expiryAfterLastDay, expiryOf, extensionError, hasExpired, lastDayOf, lastLiveDay } from '../../src/holding/holding.rules';
import { HOLDING_EXPIRY_FIX_KEY, HOLDING_EXPIRY_MOVE_SQL, runHoldingExpiryBangkokFix } from '../../src/holding/holding-expiry-fixup';

/**
 * A holding ends at Bangkok midnight (owner, 2026-11-19, "including the ones held now").
 *
 * The expiry was midnight UTC after the last day - 07:00 the next morning in Bangkok, so every
 * holding ran seven hours past the day the customer was told. New holdings and extensions now end
 * at Bangkok midnight; live holdings are moved once at boot; a row nobody moved still reads right.
 */
const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');

describe('the expiry is Bangkok midnight after the last day', () => {
  it('last day 7 Oct ends at 00:00 Bangkok on the 8th = 17:00 UTC on the 7th', () => {
    expect(expiryAfterLastDay('2026-10-07')!.toISOString()).toBe('2026-10-07T17:00:00.000Z');
    expect(expiryOf('2026-10-01', 7)!.toISOString()).toBe('2026-10-07T17:00:00.000Z');
  });
  it('the last day shown does not change', () => {
    expect(lastDayOf('2026-10-01', 7)).toBe('2026-10-07');
  });
  it('07:00 Bangkok on the 8th - when it used to end - is now an hour-plus past it', () => {
    expect(hasExpired(expiryOf('2026-10-01', 7), new Date('2026-10-08T00:00:00Z'))).toBe(true);
    expect(hasExpired(expiryOf('2026-10-01', 7), new Date('2026-10-07T16:59:00Z'))).toBe(false);
  });
  it('control: a bad day is no expiry, not a guess', () => {
    expect(expiryAfterLastDay('2026-02-30')).toBeNull();
  });
});

describe('a stored expiry reads its own last day, whichever rule wrote it', () => {
  it('new rule (17:00 UTC)', () => {
    expect(lastLiveDay(new Date('2026-10-07T17:00:00Z'))).toBe('2026-10-07');
  });
  it('old rule (UTC midnight), on a row nobody moved', () => {
    expect(lastLiveDay(new Date('2026-10-08T00:00:00Z'))).toBe('2026-10-07');
  });
  it('days left count Bangkok days: at 06:00 Bangkok on the last day, 0 days left', () => {
    const exp = new Date('2026-10-07T17:00:00Z');
    expect(daysRemaining(exp, new Date('2026-10-06T23:00:00Z'))).toBe(0); // 06:00 on the 7th, Bangkok
    expect(daysRemaining(exp, new Date('2026-10-06T16:00:00Z'))).toBe(1); // 23:00 on the 6th, Bangkok
  });
  it('an unmoved old row counts the same days left as a new one', () => {
    const now = new Date('2026-10-05T03:00:00Z');
    expect(daysRemaining(new Date('2026-10-08T00:00:00Z'), now)).toBe(daysRemaining(new Date('2026-10-07T17:00:00Z'), now));
  });
});

describe('extending uses the same rule', () => {
  it('extending an old-rule holding by one day is later; to the same day is not', () => {
    const current = new Date('2026-10-08T00:00:00Z'); // old rule, last day 7 Oct
    expect(extensionError({ currentExpiry: current, newLastDay: '2026-10-08', byManager: true, reason: 'bank' })).toBeNull();
    expect(extensionError({ currentExpiry: current, newLastDay: '2026-10-07', byManager: true, reason: 'bank' })).toMatch(/later/);
  });
  it('the service writes the extension through expiryAfterLastDay', () => {
    expect(read('api', 'src', 'holding', 'holding.service.ts')).toContain('const nextExpiry = expiryAfterLastDay(dto.newLastDay);');
  });
});

describe('the one-time move of live holdings', () => {
  it('moves only active rows still on the old UTC-midnight shape, by exactly 7 hours, and records each', () => {
    expect(HOLDING_EXPIRY_MOVE_SQL).toContain(`"status" = 'active'`);
    expect(HOLDING_EXPIRY_MOVE_SQL).toContain(`"expires_at" = date_trunc('day', "expires_at")`);
    expect(HOLDING_EXPIRY_MOVE_SQL).toContain(`"expires_at" - interval '7 hours'`);
    expect(HOLDING_EXPIRY_MOVE_SQL).toMatch(/INSERT INTO "holding_expiry_bangkok_undo" \("holding_id", "old_expires_at", "new_expires_at"\)/);
  });

  const db = (done: boolean, moved = 3) => {
    const calls: string[] = [];
    return {
      calls,
      $executeRawUnsafe: jest.fn(async (sql: string) => { calls.push(sql); return 0; }),
      $queryRawUnsafe: jest.fn(async (sql: string) => {
        calls.push(sql);
        if (sql.includes('FROM "data_fixups"')) return done ? [{ key: HOLDING_EXPIRY_FIX_KEY }] : [];
        return Array.from({ length: moved }, (_, i) => ({ holding_id: `h${i}` }));
      }),
    };
  };
  const logger = { log: jest.fn(), warn: jest.fn() };

  it('runs once: marks data_fixups after moving', async () => {
    const d = db(false);
    expect(await runHoldingExpiryBangkokFix(d as never, logger)).toBe(3);
    expect(d.calls.some((s) => s.includes('INSERT INTO "data_fixups"'))).toBe(true);
  });
  it('a second start moves nothing', async () => {
    const d = db(true);
    expect(await runHoldingExpiryBangkokFix(d as never, logger)).toBeNull();
    expect(d.calls.some((s) => s.includes('UPDATE "holding_units"'))).toBe(false);
  });
  it('is wired into boot', () => {
    expect(read('api', 'src', 'prisma', 'prisma.service.ts')).toContain('await runHoldingExpiryBangkokFix(this, this.logger);');
  });
});
