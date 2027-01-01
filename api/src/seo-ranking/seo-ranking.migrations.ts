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
  `CREATE UNIQUE INDEX IF NOT EXISTS "seo_ranking_weeks_site_week_to_key" ON "seo_ranking_weeks"("site", "week_to")`,
  seedKeywordsSql(),
];

/** Throws if a statement fails; the caller logs "ready" or the error, and goes on either way. */
export async function applySeoRankingMigrations(db: Exec) {
  for (const sql of SEO_RANKING_MIGRATION_STATEMENTS) {
    await db.$executeRawUnsafe(sql);
  }
}
