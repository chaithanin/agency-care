/**
 * Agency request types (owner, 2026-12-15, Agency Requests: "more categories ... custom types ...
 * the contact person and phone") - idempotent, ADDITIVE-ONLY statements, run from
 * PrismaService.applyPendingMigrations(). Nothing existing is altered, dropped or backfilled.
 *
 * Mirrors schema.prisma (both must change together):
 *   - model AgencyRequestType                     → table "agency_request_types"
 *   - HelpRequest.requestTypeId / contactName / contactPhone → three nullable columns on "help_requests"
 *
 * Urgency and details are NOT new columns: a help request already has "priority" (low / normal /
 * high / urgent) and "description".
 *
 * To undo (no other table refers to these):
 *   DROP INDEX IF EXISTS "help_requests_request_type_id_idx";
 *   ALTER TABLE "help_requests" DROP COLUMN IF EXISTS "request_type_id",
 *     DROP COLUMN IF EXISTS "contact_name", DROP COLUMN IF EXISTS "contact_phone";
 *   DROP TABLE IF EXISTS "agency_request_types";
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

export const AGENCY_REQUEST_TYPES_MIGRATION_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "agency_request_types" (
    "id" TEXT PRIMARY KEY,
    "name" TEXT NOT NULL,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retired_at" TIMESTAMP(3),
    "retired_by_id" TEXT)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "agency_request_types_name_key" ON "agency_request_types"("name")`,
  `CREATE INDEX IF NOT EXISTS "agency_request_types_retired_at_idx" ON "agency_request_types"("retired_at")`,
  `ALTER TABLE "help_requests" ADD COLUMN IF NOT EXISTS "request_type_id" TEXT`,
  `ALTER TABLE "help_requests" ADD COLUMN IF NOT EXISTS "contact_name" TEXT`,
  `ALTER TABLE "help_requests" ADD COLUMN IF NOT EXISTS "contact_phone" TEXT`,
  `CREATE INDEX IF NOT EXISTS "help_requests_request_type_id_idx" ON "help_requests"("request_type_id")`,
];

/**
 * Runs every statement in order and throws on the first that fails: a half-made table must not look
 * ready. The caller logs "ready" or the error, and goes on either way.
 */
export async function applyAgencyRequestTypesMigrations(db: Exec) {
  for (const sql of AGENCY_REQUEST_TYPES_MIGRATION_STATEMENTS) {
    await db.$executeRawUnsafe(sql);
  }
}
