/**
 * The five target topics (owner, 2026-12-27: "Please fix target topics and update across program -
 * Agency visits office - Agency visit us - Bring customer - Sale - Call"). Sales, agency visits and calls
 * already had their columns; "Agency visits us" and "Bring customer" get one each, on a seller's
 * targets (kpi_targets) and on a team's (team_targets). The owner approved exactly these four columns.
 *
 * Idempotent and ADDITIVE-ONLY, run from PrismaService.applyPendingMigrations(). No row is changed:
 * every month reads as "no target" for the two new topics until somebody sets one.
 *
 * Mirrors schema.prisma: KpiTarget.visitedUsTarget / customerTarget → "kpi_targets"."visited_us_target" /
 * "customer_target", and TeamTarget's the same → "team_targets".
 *
 * To undo:
 *   ALTER TABLE "kpi_targets" DROP COLUMN IF EXISTS "visited_us_target", DROP COLUMN IF EXISTS "customer_target";
 *   ALTER TABLE "team_targets" DROP COLUMN IF EXISTS "visited_us_target", DROP COLUMN IF EXISTS "customer_target";
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

export const TARGET_TOPICS_MIGRATION_STATEMENTS: readonly string[] = [
  `ALTER TABLE "kpi_targets" ADD COLUMN IF NOT EXISTS "visited_us_target" INTEGER`,
  `ALTER TABLE "kpi_targets" ADD COLUMN IF NOT EXISTS "customer_target" INTEGER`,
  `ALTER TABLE "team_targets" ADD COLUMN IF NOT EXISTS "visited_us_target" INTEGER`,
  `ALTER TABLE "team_targets" ADD COLUMN IF NOT EXISTS "customer_target" INTEGER`,
];

/** Throws if a statement fails; the caller logs "ready" or the error, and goes on either way. */
export async function applyTargetTopicsMigrations(db: Exec) {
  for (const sql of TARGET_TOPICS_MIGRATION_STATEMENTS) {
    await db.$executeRawUnsafe(sql);
  }
}
