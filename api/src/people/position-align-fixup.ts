import type { PrismaService } from '../prisma/prisma.service';
import { legacyPositionFor } from '../prisma/people-seed';

/**
 * One-time: the position from the master list agrees with the position the rules read
 * (owner, 2026-11-27: "one Position field, from the master list").
 *
 * Every employee has two position fields: `position_id` (the master list: Sales Executive, Closer…)
 * and `position` (sales / closer / online_sale / agency_support / agency_support_manager /
 * businessman), which the rules read — who sees Online Sale, who closes, who needs a plan. The staff
 * page now shows only the first and sets the second from it. Where they disagree today (Osman:
 * "Sales Executive" + online_sale), the RULES' field wins — nobody's access changes — and the master
 * position is moved to the one that maps to it.
 *
 * - Only rows where legacyPositionFor(master code) !== position. An empty master position counts as
 *   "sales", so a plain seller with none is left alone.
 * - Every row moved is recorded with its old master position, so it can be undone:
 *     UPDATE "employees" e SET "position_id" = u."old_position_id"
 *       FROM "position_align_undo" u
 *      WHERE e."id" = u."employee_id" AND e."position_id" = u."new_position_id";
 *     DELETE FROM "data_fixups" WHERE "key" = 'position-align-v1';
 * - Runs once, marked in `data_fixups`, AFTER the master list is seeded (it needs ONLINE_SALE).
 *   Nothing is marked on failure, so the next start retries.
 */
export const POSITION_ALIGN_KEY = 'position-align-v1';
export const POSITION_ALIGN_UNDO_TABLE = 'position_align_undo';

/** The master position for each rules position. */
export const MASTER_FOR: Record<string, string> = {
  sales: 'SALES_EXECUTIVE',
  closer: 'CLOSER',
  online_sale: 'ONLINE_SALE',
  agency_support: 'AGENCY_SUPPORT',
  agency_support_manager: 'AGENCY_SUPPORT_MANAGER',
  businessman: 'BUSINESSMAN',
};

export interface AlignRow { id: string; position: string; positionId: string | null; code: string | null }

/** The moves to make: only rows whose two fields disagree, each to the master that maps back. */
export function positionMoves(rows: AlignRow[], idOfCode: Map<string, string>): { id: string; from: string | null; to: string }[] {
  const out: { id: string; from: string | null; to: string }[] = [];
  for (const r of rows) {
    if (legacyPositionFor(r.code) === r.position) continue;
    const to = idOfCode.get(MASTER_FOR[r.position] ?? '');
    if (to && to !== r.positionId) out.push({ id: r.id, from: r.positionId, to });
  }
  return out;
}

export async function runPositionAlign(
  db: PrismaService,
  logger: { log: (m: string) => void; warn: (m: string) => void },
): Promise<number | null> {
  try {
    await db.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "data_fixups" ("key" TEXT PRIMARY KEY, "ran_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "note" TEXT)`,
    );
    await db.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "${POSITION_ALIGN_UNDO_TABLE}" (
         "employee_id" TEXT PRIMARY KEY, "old_position_id" TEXT, "new_position_id" TEXT NOT NULL,
         "moved_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
    );
    const done = await db.$queryRawUnsafe<{ key: string }[]>(`SELECT "key" FROM "data_fixups" WHERE "key" = $1`, POSITION_ALIGN_KEY);
    if (done.length) return null;

    const masters = await db.$queryRawUnsafe<{ id: string; code: string }[]>(`SELECT "id", "code" FROM "job_positions"`);
    const idOfCode = new Map(masters.map((m) => [m.code, m.id]));
    if (!idOfCode.has('ONLINE_SALE')) { logger.warn('position align: master list not seeded yet, will retry'); return null; }
    const rows = await db.$queryRawUnsafe<AlignRow[]>(
      `SELECT e."id", e."position"::text AS "position", e."position_id" AS "positionId", jp."code"
         FROM "employees" e LEFT JOIN "job_positions" jp ON jp."id" = e."position_id"`,
    );
    const moves = positionMoves(rows, idOfCode);
    for (const m of moves) {
      await db.$executeRawUnsafe(
        `INSERT INTO "${POSITION_ALIGN_UNDO_TABLE}" ("employee_id", "old_position_id", "new_position_id") VALUES ($1, $2, $3)
         ON CONFLICT ("employee_id") DO NOTHING`, m.id, m.from, m.to,
      );
      await db.$executeRawUnsafe(`UPDATE "employees" SET "position_id" = $2 WHERE "id" = $1`, m.id, m.to);
    }
    const note = `aligned ${moves.length} employee(s) to the master position matching their rules position`;
    await db.$executeRawUnsafe(`INSERT INTO "data_fixups" ("key", "note") VALUES ($1, $2) ON CONFLICT ("key") DO NOTHING`, POSITION_ALIGN_KEY, note);
    logger.log(`Positions aligned (${note})`);
    return moves.length;
  } catch (e) {
    logger.warn(`position align: ${(e as Error).message}`);
    return null;
  }
}
