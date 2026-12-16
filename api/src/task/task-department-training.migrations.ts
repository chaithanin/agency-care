import { Logger } from '@nestjs/common';

/**
 * Owner, 2026-12-15 (schema approved the same day) - idempotent, ADDITIVE-ONLY database changes:
 *
 *   #30  a department on a task (tasks.department_id), and training stages: the stages of a course
 *        (training_stages) and each person's progress through them (training_stage_progress)
 *   #29  the channel of an activity on a task (tasks.channel: message | call | meet)
 *
 * Only CREATE TABLE / CREATE INDEX IF NOT EXISTS and ADD COLUMN IF NOT EXISTS (nullable). Nothing
 * existing is altered, dropped or backfilled: every task made before keeps NULL in both new columns.
 * Mirrors `Task.departmentId`, `Task.channel`, `TrainingStage` and `TrainingStageProgress` in
 * schema.prisma - both must change together. Run last from PrismaService.applyPendingMigrations().
 *
 * Undo (by hand, only if the release is rolled back AND nothing written since is wanted):
 *   DROP TABLE IF EXISTS "training_stage_progress";
 *   DROP TABLE IF EXISTS "training_stages";
 *   DROP INDEX IF EXISTS "tasks_department_id_idx";
 *   ALTER TABLE "tasks" DROP COLUMN IF EXISTS "channel";
 *   ALTER TABLE "tasks" DROP COLUMN IF EXISTS "department_id";
 * The older code never reads these columns or tables, so leaving them in place is also safe.
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

const STATEMENTS: string[] = [
  `ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "department_id" TEXT`,
  `ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "channel" TEXT`,
  `CREATE INDEX IF NOT EXISTS "tasks_department_id_idx" ON "tasks"("department_id")`,

  `CREATE TABLE IF NOT EXISTS "training_stages" (
    "id" TEXT PRIMARY KEY,
    "course_id" TEXT NOT NULL REFERENCES "training_courses"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "title" TEXT NOT NULL, "description" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0, "is_active" BOOLEAN NOT NULL DEFAULT true, "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE INDEX IF NOT EXISTS "training_stages_course_id_sort_order_idx" ON "training_stages"("course_id","sort_order")`,

  `CREATE TABLE IF NOT EXISTS "training_stage_progress" (
    "id" TEXT PRIMARY KEY,
    "stage_id" TEXT NOT NULL REFERENCES "training_stages"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "course_id" TEXT NOT NULL, "employee_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'in_progress', "note" TEXT,
    "started_at" TIMESTAMP(3), "completed_at" TIMESTAMP(3), "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "training_stage_progress_stage_id_employee_id_key" ON "training_stage_progress"("stage_id","employee_id")`,
  `CREATE INDEX IF NOT EXISTS "training_stage_progress_course_id_employee_id_idx" ON "training_stage_progress"("course_id","employee_id")`,
  `CREATE INDEX IF NOT EXISTS "training_stage_progress_employee_id_idx" ON "training_stage_progress"("employee_id")`,
];

export const TASK_DEPARTMENT_TRAINING_STATEMENTS = STATEMENTS;

/**
 * Every statement is tried, so one refused statement does not leave the others undone; then, when
 * any was refused, this throws with which ones - the caller logs it, and "ready" is said only when
 * everything is in place (a half-applied schema must not look healthy).
 */
export async function applyTaskDepartmentTrainingMigrations(db: Exec, logger = new Logger('TaskDepartmentTrainingMigrations')) {
  const failed: string[] = [];
  for (const sql of STATEMENTS) {
    try {
      await db.$executeRawUnsafe(sql);
    } catch (e) {
      failed.push(`${sql.split('(')[0].replace(/\s+/g, ' ').trim()}: ${(e as Error).message}`);
    }
  }
  if (failed.length) throw new Error(`Task department and training stages NOT ready - ${failed.length} statement(s) failed: ${failed.join(' | ')}`);
  logger.log('Task department and training stages ready');
}
