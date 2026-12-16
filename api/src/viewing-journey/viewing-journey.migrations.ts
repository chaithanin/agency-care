/**
 * After-viewing journey (owner, 2026-12-15, #32 Pipelines; schema approved the same day) - idempotent,
 * ADDITIVE-ONLY migrations: CREATE TABLE / CREATE INDEX ... IF NOT EXISTS. Nothing existing is altered,
 * dropped or backfilled. Mirrors ViewingJourney and ViewingJourneyStep in schema.prisma (both must change
 * together). Run from PrismaService.applyPendingMigrations().
 *
 * To undo:
 *   -- the tasks and rings the journeys made are rows of existing tables, written only while the
 *   -- "After-Viewing Journey" switch was on; remove those first if they are to go too:
 *   DELETE FROM "tasks" WHERE "source_type" = 'seller_follow_up'
 *     AND "source_id" IN (SELECT "id" FROM "seller_follow_ups" WHERE "origin_type" = 'journey_step');
 *   DELETE FROM "seller_follow_ups" WHERE "origin_type" = 'journey_step';
 *   DROP TABLE IF EXISTS "viewing_journey_steps";
 *   DROP TABLE IF EXISTS "viewing_journeys";
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

const STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS "viewing_journeys" (
    "id" TEXT PRIMARY KEY, "visit_id" TEXT NOT NULL, "viewed_at" TIMESTAMP(3) NOT NULL,
    "lead_id" TEXT NOT NULL, "deal_id" TEXT, "agency_id" TEXT, "employee_id" TEXT, "user_id" TEXT,
    "customer_name" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'open', "outcome" TEXT, "note" TEXT,
    "ended_at" TIMESTAMP(3), "ended_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  // one viewing, one journey
  `CREATE UNIQUE INDEX IF NOT EXISTS "viewing_journeys_visit_id_key" ON "viewing_journeys"("visit_id")`,
  `CREATE INDEX IF NOT EXISTS "viewing_journeys_lead_id_idx" ON "viewing_journeys"("lead_id")`,
  `CREATE INDEX IF NOT EXISTS "viewing_journeys_user_id_status_idx" ON "viewing_journeys"("user_id","status")`,
  `CREATE INDEX IF NOT EXISTS "viewing_journeys_agency_id_idx" ON "viewing_journeys"("agency_id")`,
  `CREATE INDEX IF NOT EXISTS "viewing_journeys_status_viewed_at_idx" ON "viewing_journeys"("status","viewed_at")`,

  `CREATE TABLE IF NOT EXISTS "viewing_journey_steps" (
    "id" TEXT PRIMARY KEY, "journey_id" TEXT NOT NULL REFERENCES "viewing_journeys"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "seq" INTEGER NOT NULL, "kind" TEXT NOT NULL, "due_at" TIMESTAMP(3) NOT NULL,
    "employee_id" TEXT, "user_id" TEXT, "task_id" TEXT, "activated_at" TIMESTAMP(3),
    "done_at" TIMESTAMP(3), "done_by_id" TEXT, "outcome" TEXT, "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  // one step per place in the journey, so a second run of the job never adds it twice
  `CREATE UNIQUE INDEX IF NOT EXISTS "viewing_journey_steps_journey_id_seq_key" ON "viewing_journey_steps"("journey_id","seq")`,
  `CREATE INDEX IF NOT EXISTS "viewing_journey_steps_due_at_idx" ON "viewing_journey_steps"("due_at")`,
  `CREATE INDEX IF NOT EXISTS "viewing_journey_steps_user_id_done_at_idx" ON "viewing_journey_steps"("user_id","done_at")`,
  `CREATE INDEX IF NOT EXISTS "viewing_journey_steps_task_id_idx" ON "viewing_journey_steps"("task_id")`,
];

export const VIEWING_JOURNEY_MIGRATION_STATEMENTS = STATEMENTS;

/** Runs every statement in order and stops at the first failure: a half-made schema must not look ready. */
export async function applyViewingJourneyMigrations(db: Exec): Promise<number> {
  for (const sql of STATEMENTS) await db.$executeRawUnsafe(sql);
  return STATEMENTS.length;
}
