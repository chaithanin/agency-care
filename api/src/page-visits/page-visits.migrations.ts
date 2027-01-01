/**
 * Page visits (owner, 2027-01-02; the owner approved the table that day: "Yes, add page_visits
 * (Recommended)"). ONE new table and nothing else: no existing table or row changes. Idempotent and
 * additive-only, run from PrismaService.applyPendingMigrations().
 *
 * Mirrors schema.prisma: PageVisit → "page_visits". One row per person, per page, per Bangkok day:
 * how many times the page was opened, the first and the last time. No page content is kept.
 *
 * To undo: DROP TABLE IF EXISTS "page_visits";
 * (older code never reads or writes this table, so rolling the app back without the undo is safe).
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

export const PAGE_VISIT_MIGRATION_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "page_visits" (
     "id" TEXT PRIMARY KEY,
     "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
     "page" TEXT NOT NULL CHECK (char_length("page") BETWEEN 1 AND 120),
     "day" DATE NOT NULL,
     "visits" INTEGER NOT NULL DEFAULT 1 CHECK ("visits" >= 1),
     "first_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     "last_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "page_visits_user_id_page_day_key" ON "page_visits"("user_id", "page", "day")`,
  `CREATE INDEX IF NOT EXISTS "page_visits_page_day_idx" ON "page_visits"("page", "day")`,
  `CREATE INDEX IF NOT EXISTS "page_visits_day_idx" ON "page_visits"("day")`,
];

/** Throws if a statement fails; the caller logs "ready" or the error, and goes on either way. */
export async function applyPageVisitMigrations(db: Exec) {
  for (const sql of PAGE_VISIT_MIGRATION_STATEMENTS) {
    await db.$executeRawUnsafe(sql);
  }
}
