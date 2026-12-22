/**
 * Main and co-seller of an agency (owner, 2026-12-22: "add 2 people who take care of 1 agency";
 * the owner chose a main seller plus a co-seller). One column on the existing assignments, NOT NULL
 * with a default, so every row already there reads 'main' and nothing else changes: an agency that
 * already had two sellers keeps both, and the earlier one counts as main
 * (assignment/agency-sellers.rules.ts). Idempotent and ADDITIVE-ONLY, run from
 * PrismaService.applyPendingMigrations(). On PostgreSQL 11+ a constant default is not written into
 * the rows, so this is quick on a big table.
 *
 * Mirrors schema.prisma: AgencyAssignment.role → "agency_assignments"."role".
 *
 * To undo: ALTER TABLE "agency_assignments" DROP COLUMN IF EXISTS "role";
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

export const SELLER_ROLE_MIGRATION_STATEMENTS: readonly string[] = [
  `ALTER TABLE "agency_assignments" ADD COLUMN IF NOT EXISTS "role" TEXT NOT NULL DEFAULT 'main'`,
];

/** Throws if the statement fails; the caller logs "ready" or the error, and goes on either way. */
export async function applySellerRoleMigrations(db: Exec) {
  for (const sql of SELLER_ROLE_MIGRATION_STATEMENTS) {
    await db.$executeRawUnsafe(sql);
  }
}
