/**
 * SEO keyword ranking report (owner, 2026-12-31; the owner approved both tables that day). Two NEW
 * tables and nothing else: no existing table or row changes. Idempotent and additive-only, run from
 * PrismaService.applyPendingMigrations().
 *
 * Mirrors schema.prisma: SeoKeyword → "seo_keywords", SeoRankingWeek → "seo_ranking_weeks".
 *
 * The 72 keywords of the owner's file go in once, only while BOTH tables are empty: a keyword the
 * marketing team removes later never comes back. Their ids are fixed, so two instances starting at
 * once insert them once.
 *
 * To undo: DROP TABLE IF EXISTS "seo_ranking_weeks"; DROP TABLE IF EXISTS "seo_keywords";
 * (older code never reads or writes these tables, so rolling the app back without the undo is safe).
 */
import { KEYWORDS_FROM_FILE, SITE, normalizeKeyword } from './seo-ranking.rules';

type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

/** Fixed ids of the keywords from the owner's file: seokw-globaltopgroup.com-001 … -072. */
export const seedKeywordId = (n: number) => `seokw-${SITE}-${String(n).padStart(3, '0')}`;

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** The one-time seed: the owner's 72 keywords in the file's order, as Google stores queries. */
export function seedKeywordsSql(keywords: readonly string[] = KEYWORDS_FROM_FILE): string {
  const values = keywords
    .map((k, i) => `(${lit(seedKeywordId(i + 1))}, ${lit(SITE)}, ${lit(normalizeKeyword(k))}, ${i + 1})`)
    .join(',\n     ');
  return `INSERT INTO "seo_keywords" ("id", "site", "keyword", "sort_order")
   SELECT v."id", v."site", v."keyword", v."sort_order" FROM (VALUES
     ${values}
   ) AS v("id", "site", "keyword", "sort_order")
   WHERE NOT EXISTS (SELECT 1 FROM "seo_keywords") AND NOT EXISTS (SELECT 1 FROM "seo_ranking_weeks")
   ON CONFLICT DO NOTHING`;
}

/**
 * "Import a report" (owner, 2027-01-02): a week read from the SEO team's own Excel sheet is kept in
 * seo_ranking_weeks with status 'imported'. No new table or column: the status column's CHECK, which
 * allows only 'ready' and 'failed', is replaced by one that allows 'imported' too. Two plain statements
 * the start-up skipper reads (src/prisma/startup-skip.ts): the old CHECK is dropped while it is there
 * (a no-op after the first start), the new one is added once and skipped from then on. With the skipper
 * off, or two instances starting at once, PostgreSQL answers that it exists, which is what it wants.
 *
 * Older code never writes 'imported' and reads such a week as a failed one, so rolling back is safe.
 * To undo: DELETE FROM "seo_ranking_weeks" WHERE "status" = 'imported';
 *   ALTER TABLE "seo_ranking_weeks" DROP CONSTRAINT IF EXISTS "seo_ranking_weeks_status_kinds_check";
 *   ALTER TABLE "seo_ranking_weeks" ADD CONSTRAINT "seo_ranking_weeks_status_check" CHECK ("status" IN ('ready','failed'));
 */
export const WEEK_STATUS_CHECK = 'seo_ranking_weeks_status_kinds_check';
export const SEO_WEEK_STATUS_STATEMENTS: readonly string[] = [
  `ALTER TABLE "seo_ranking_weeks" DROP CONSTRAINT IF EXISTS "seo_ranking_weeks_status_check"`,
  `ALTER TABLE "seo_ranking_weeks" ADD CONSTRAINT "${WEEK_STATUS_CHECK}" CHECK ("status" IN ('ready','failed','imported'))`,
];

export const SEO_RANKING_MIGRATION_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "seo_keywords" (
     "id" TEXT PRIMARY KEY,
     "site" TEXT NOT NULL,
     "keyword" TEXT NOT NULL,
     "sort_order" INTEGER NOT NULL,
     "added_by_id" TEXT,
     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "seo_keywords_site_keyword_key" ON "seo_keywords"("site", "keyword")`,
  `CREATE TABLE IF NOT EXISTS "seo_ranking_weeks" (
     "id" TEXT PRIMARY KEY,
     "site" TEXT NOT NULL,
     "week_from" DATE NOT NULL,
     "week_to" DATE NOT NULL,
     "prev_from" DATE NOT NULL,
     "prev_to" DATE NOT NULL,
     "status" TEXT NOT NULL CHECK ("status" IN ('ready','failed')),
     "error" TEXT,
     "rows" JSONB NOT NULL DEFAULT '[]',
     "keyword_count" INTEGER NOT NULL DEFAULT 0,
     "ran_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     "run_by_id" TEXT)`,
  ...SEO_WEEK_STATUS_STATEMENTS, // 'imported' too (owner, 2027-01-02)
  `CREATE UNIQUE INDEX IF NOT EXISTS "seo_ranking_weeks_site_week_to_key" ON "seo_ranking_weeks"("site", "week_to")`,
  seedKeywordsSql(),
];

/** Throws if a statement fails; the caller logs "ready" or the error, and goes on either way. */
export async function applySeoRankingMigrations(db: Exec) {
  for (const sql of SEO_RANKING_MIGRATION_STATEMENTS) {
    await db.$executeRawUnsafe(sql).catch((e: unknown) => {
      // the widened status check is there already: what the statement wants
      if (sql === SEO_WEEK_STATUS_STATEMENTS[1] && /already exists/i.test((e as Error)?.message ?? '')) return;
      throw e;
    });
  }
}
