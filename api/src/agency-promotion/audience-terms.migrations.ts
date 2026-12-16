import { Logger } from '@nestjs/common';

/**
 * Promotion audience and Standard Terms (owner's feedback of 15 Dec 2026, items #16 and #17; the
 * schema approved by the owner the same day). Idempotent and ADDITIVE ONLY: a new table, new
 * nullable or defaulted columns and an index, each `IF NOT EXISTS`. Nothing existing is altered,
 * dropped or backfilled - every agency starts as not online, and every set of terms without dates.
 *
 * Mirrors schema.prisma (both must change together):
 *   Agency.isOnline                       -> agencies.is_online
 *   PromotionTermsTemplate.validFrom/To   -> promotion_terms_templates.valid_from / valid_to
 *   PromotionTermsRead                    -> promotion_terms_reads
 *
 * Run from PrismaService.applyPendingMigrations(), last. A failure throws, and the caller logs it.
 *
 * Undo (by hand, only if this change is withdrawn - the reads are lost with the table):
 *   DROP TABLE IF EXISTS "promotion_terms_reads";
 *   ALTER TABLE "promotion_terms_templates" DROP COLUMN IF EXISTS "valid_to";
 *   ALTER TABLE "promotion_terms_templates" DROP COLUMN IF EXISTS "valid_from";
 *   ALTER TABLE "agencies" DROP COLUMN IF EXISTS "is_online";
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

const STATEMENTS: string[] = [
  // A constant default: Postgres 11+ records it without rewriting the table.
  `ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "is_online" BOOLEAN NOT NULL DEFAULT false`,

  `ALTER TABLE "promotion_terms_templates" ADD COLUMN IF NOT EXISTS "valid_from" DATE`,
  `ALTER TABLE "promotion_terms_templates" ADD COLUMN IF NOT EXISTS "valid_to" DATE`,

  `CREATE TABLE IF NOT EXISTS "promotion_terms_reads" (
    "id" TEXT PRIMARY KEY,
    "terms_template_id" TEXT NOT NULL REFERENCES "promotion_terms_templates"("id") ON DELETE CASCADE,
    "user_id" TEXT NOT NULL, "user_name" TEXT, "role" TEXT,
    "external" BOOLEAN NOT NULL DEFAULT false,
    "first_read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_count" INTEGER NOT NULL DEFAULT 1)`,
  // One row per person per set - what keeps a second opening from writing a second row.
  `CREATE UNIQUE INDEX IF NOT EXISTS "promotion_terms_reads_terms_template_id_user_id_key"
    ON "promotion_terms_reads"("terms_template_id","user_id")`,
];

export const AUDIENCE_TERMS_MIGRATION_STATEMENTS = STATEMENTS;

export async function applyAudienceTermsMigrations(db: Exec, logger = new Logger('AudienceTermsMigrations')) {
  for (const sql of STATEMENTS) {
    await db.$executeRawUnsafe(sql); // fail loudly: a half-applied schema must not look healthy
  }
  logger.log(`Promotion audience and terms ready (${STATEMENTS.length} statements)`);
}
