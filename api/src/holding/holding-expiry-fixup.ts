import type { PrismaService } from '../prisma/prisma.service';

/**
 * One-time: live holdings end at BANGKOK midnight too (owner, 2026-11-19 - "including the ones held
 * now").
 *
 * New holdings and extensions end at Bangkok midnight from this release (holding.rules
 * expiryAfterLastDay). Holdings already live were stored ending at UTC midnight, which is 07:00 the
 * next morning in Bangkok. This moves those - and only those - seven hours earlier, so the same last
 * day ends at Bangkok midnight. The last day each one shows does not change.
 *
 * - Only `status = 'active'` rows whose expiry is exactly a UTC midnight (the old rule's shape;
 *   Bangkok has no daylight saving, so a new-rule expiry is never one). Expired, cancelled and
 *   converted holdings keep their history.
 * - Every row moved is recorded with its old and new expiry, so it can be undone:
 *     UPDATE "holding_units" h SET "expires_at" = u."old_expires_at"
 *       FROM "holding_expiry_bangkok_undo" u
 *      WHERE h."id" = u."holding_id" AND h."expires_at" = u."new_expires_at";
 *     DELETE FROM "data_fixups" WHERE "key" = 'holding-expiry-bangkok-v1';
 * - Runs once, marked in `data_fixups`. Nothing is marked on failure, so the next start retries; a
 *   retry moves nothing twice, because a moved row is no longer a UTC midnight.
 */
export const HOLDING_EXPIRY_FIX_KEY = 'holding-expiry-bangkok-v1';
export const HOLDING_EXPIRY_UNDO_TABLE = 'holding_expiry_bangkok_undo';

export const HOLDING_EXPIRY_MOVE_SQL = `
  WITH moved AS (
    UPDATE "holding_units"
       SET "expires_at" = "expires_at" - interval '7 hours'
     WHERE "status" = 'active'
       AND "expires_at" IS NOT NULL
       AND "expires_at" = date_trunc('day', "expires_at")
    RETURNING "id", "expires_at"
  )
  INSERT INTO "${HOLDING_EXPIRY_UNDO_TABLE}" ("holding_id", "old_expires_at", "new_expires_at")
  SELECT "id", "expires_at" + interval '7 hours', "expires_at" FROM moved
  ON CONFLICT ("holding_id") DO NOTHING
  RETURNING "holding_id"`;

export async function runHoldingExpiryBangkokFix(
  db: PrismaService,
  logger: { log: (m: string) => void; warn: (m: string) => void },
): Promise<number | null> {
  try {
    await db.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "data_fixups" ("key" TEXT PRIMARY KEY, "ran_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "note" TEXT)`,
    );
    await db.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "${HOLDING_EXPIRY_UNDO_TABLE}" (
         "holding_id" TEXT PRIMARY KEY, "old_expires_at" TIMESTAMP(3) NOT NULL,
         "new_expires_at" TIMESTAMP(3) NOT NULL, "moved_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
    );
    const done = await db.$queryRawUnsafe<{ key: string }[]>(`SELECT "key" FROM "data_fixups" WHERE "key" = $1`, HOLDING_EXPIRY_FIX_KEY);
    if (done.length) { logger.log('Live holdings end at Bangkok midnight (moved earlier)'); return null; }

    const moved = await db.$queryRawUnsafe<{ holding_id: string }[]>(HOLDING_EXPIRY_MOVE_SQL);
    const note = `moved ${moved.length} live holding(s) from UTC midnight to Bangkok midnight`;
    await db.$executeRawUnsafe(
      `INSERT INTO "data_fixups" ("key", "note") VALUES ($1, $2) ON CONFLICT ("key") DO NOTHING`,
      HOLDING_EXPIRY_FIX_KEY, note,
    );
    logger.log(`Live holdings end at Bangkok midnight (${note})`);
    return moved.length;
  } catch (e) {
    logger.warn(`holding expiry fix: ${(e as Error).message}`);
    return null;
  }
}
