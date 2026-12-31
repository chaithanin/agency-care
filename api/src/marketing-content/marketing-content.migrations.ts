/**
 * Marketing Content Planner (owner, 2026-12-30; the owner approved both tables that day). Two NEW
 * tables and nothing else: no existing table or row changes. Idempotent and additive-only, run from
 * PrismaService.applyPendingMigrations().
 *
 * Mirrors schema.prisma: MarketingContentItem → "marketing_content_items",
 * MarketingContentPlan → "marketing_content_plans".
 *
 * To undo: DROP TABLE IF EXISTS "marketing_content_items"; DROP TABLE IF EXISTS "marketing_content_plans";
 * (the files, chat lines and approvals of the items are rows of the shared tables, entity / record type
 * `marketing_content` and subject `content`, and can be deleted by those keys).
 *
 * 2026-12-31: one column more on the items, approved by the owner that day ("Yes, add the column"): the
 * people tagged on an item, with a GIN index for "items this person is tagged on" (My duties, the
 * board's person filter). Adding it with a constant default changes no row. To undo only it:
 *   DROP INDEX IF EXISTS "marketing_content_items_tagged_ids_idx";
 *   ALTER TABLE "marketing_content_items" DROP COLUMN IF EXISTS "tagged_ids";
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

export const MARKETING_CONTENT_MIGRATION_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "marketing_content_items" (
     "id" TEXT PRIMARY KEY,
     "title" TEXT NOT NULL,
     "category" TEXT NOT NULL,
     "approach" TEXT NOT NULL DEFAULT 'organic' CHECK ("approach" IN ('organic','paid','influencer','offline','event')),
     "channels" TEXT[] NOT NULL DEFAULT '{}',
     "project" TEXT,
     "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','copy_ready','design_ready','waiting_approval','changes_asked','approved','published','cancelled')),
     "publish_at" TIMESTAMP(3),
     "copy_due_on" DATE,
     "design_due_on" DATE,
     "owner_id" TEXT NOT NULL,
     "designer_id" TEXT,
     "approver_id" TEXT,
     "copy_text" TEXT NOT NULL DEFAULT '',
     "hashtags" TEXT,
     "visual_guide" TEXT NOT NULL DEFAULT '',
     "canva_url" TEXT,
     "budget_satang" BIGINT CHECK ("budget_satang" IS NULL OR "budget_satang" >= 0),
     "budget_note" TEXT,
     "marketing_budget_id" TEXT,
     "plan_id" TEXT,
     "plan_day" TEXT,
     "published_url" TEXT,
     "published_at" TIMESTAMP(3),
     "version" INTEGER NOT NULL DEFAULT 1,
     "submitted_at" TIMESTAMP(3),
     "decided_at" TIMESTAMP(3),
     "decided_by_id" TEXT,
     "decision_note" TEXT,
     "reminders_sent" TEXT[] NOT NULL DEFAULT '{}',
     "created_by_id" TEXT NOT NULL,
     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  // one item per day of a plan, however many instances run the plan maker at once
  `CREATE UNIQUE INDEX IF NOT EXISTS "marketing_content_items_plan_id_plan_day_key" ON "marketing_content_items"("plan_id", "plan_day")`,
  `CREATE INDEX IF NOT EXISTS "marketing_content_items_status_publish_at_idx" ON "marketing_content_items"("status", "publish_at")`,
  `CREATE INDEX IF NOT EXISTS "marketing_content_items_owner_id_idx" ON "marketing_content_items"("owner_id")`,
  `CREATE INDEX IF NOT EXISTS "marketing_content_items_designer_id_idx" ON "marketing_content_items"("designer_id")`,
  `CREATE INDEX IF NOT EXISTS "marketing_content_items_approver_id_idx" ON "marketing_content_items"("approver_id")`,
  `CREATE TABLE IF NOT EXISTS "marketing_content_plans" (
     "id" TEXT PRIMARY KEY,
     "title" TEXT NOT NULL,
     "category" TEXT NOT NULL,
     "approach" TEXT NOT NULL DEFAULT 'organic',
     "channels" TEXT[] NOT NULL DEFAULT '{}',
     "project" TEXT,
     "owner_id" TEXT NOT NULL,
     "designer_id" TEXT,
     "approver_id" TEXT,
     "copy_text" TEXT NOT NULL DEFAULT '',
     "visual_guide" TEXT NOT NULL DEFAULT '',
     "budget_satang" BIGINT CHECK ("budget_satang" IS NULL OR "budget_satang" >= 0),
     "repeat" TEXT NOT NULL CHECK ("repeat" IN ('weekly','monthly')),
     "weekdays" INTEGER[] NOT NULL DEFAULT '{}',
     "month_day" INTEGER CHECK ("month_day" IS NULL OR ("month_day" BETWEEN 1 AND 31)),
     "time" TEXT NOT NULL CHECK ("time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
     "copy_lead_days" INTEGER NOT NULL DEFAULT 3 CHECK ("copy_lead_days" BETWEEN 0 AND 30),
     "design_lead_days" INTEGER NOT NULL DEFAULT 2 CHECK ("design_lead_days" BETWEEN 0 AND 30),
     "starts_on" DATE NOT NULL,
     "ends_on" DATE,
     "active" BOOLEAN NOT NULL DEFAULT true,
     "made_until" TEXT,
     "created_by_id" TEXT NOT NULL,
     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  // 2026-12-31 (owner: "Yes, add the column"): the people tagged on an item
  `ALTER TABLE "marketing_content_items" ADD COLUMN IF NOT EXISTS "tagged_ids" TEXT[] NOT NULL DEFAULT '{}'`,
  `CREATE INDEX IF NOT EXISTS "marketing_content_items_tagged_ids_idx" ON "marketing_content_items" USING GIN ("tagged_ids")`,
];

/** Throws if a statement fails; the caller logs "ready" or the error, and goes on either way. */
export async function applyMarketingContentMigrations(db: Exec) {
  for (const sql of MARKETING_CONTENT_MIGRATION_STATEMENTS) {
    await db.$executeRawUnsafe(sql);
  }
}
