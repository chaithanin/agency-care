import { FIRST_POSITIONS } from './marketing-team.rules';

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
 *
 * 2026-12-31: the Marketing reports and the role slots, each approved by the owner that day, exactly as
 * written below ("Picked per item + add storage"; then "Yes, approve marketing_role_holders", which
 * REPLACES the section-owners table of the first approval, never made):
 *   - which section an item and a plan belong to (`section`, the app checks the code), and an index for
 *     a section's items by their publish time;
 *   - every finished step of an item, whose it was, when it was due and done, how many days late, and
 *     the reason given for a late one (the CHECK says a late step has one);
 *   - who holds each of the five marketing roles, and who held it before: at most one current holder per
 *     role (the partial unique index), so a report reads who held a role on any day.
 * All additive, with no default that rewrites a row and nothing backfilled. To undo only these:
 *   DROP TABLE IF EXISTS "marketing_role_holders";
 *   DROP TABLE IF EXISTS "marketing_content_steps";
 *   DROP INDEX IF EXISTS "marketing_content_items_section_publish_at_idx";
 *   ALTER TABLE "marketing_content_items" DROP COLUMN IF EXISTS "section";
 *   ALTER TABLE "marketing_content_plans" DROP COLUMN IF EXISTS "section";
 * The app before them never reads or writes any of these, so rolling back without the undo is safe.
 *
 * 2026-12-31: one column more on the items, approved by the owner that day ("Yes, add the column"):
 * how long an item's work takes, in minutes, at most a week (the CHECK), empty until someone says.
 * No default, so no row changes. To undo only it:
 *   ALTER TABLE "marketing_content_items" DROP COLUMN IF EXISTS "estimate_minutes";
 *
 * 2027-01-01: the marketing positions, approved by the owner that day ("Yes, add a positions table
 * (Recommended)", then "Yes, build exactly that"): ONE new table and nothing else -
 *   - a position's name, the types of work it looks after, whether it writes or designs, its order, and
 *     whether it is in use (a retired one stays, for the history of who held it);
 *   - the five role slots as its first rows, under the codes they had, so every row of
 *     marketing_role_holders links to one without a change. Written once (ON CONFLICT DO NOTHING), so a
 *     renamed or retired one stays so;
 *   - the CHECK on marketing_role_holders.role becomes a foreign key to it. Existing role-holder rows are
 *     not changed.
 * To undo (the app before it never reads the table, and wrote only the five codes):
 *   ALTER TABLE "marketing_role_holders" DROP CONSTRAINT IF EXISTS "marketing_role_holders_role_fkey";
 *   -- only if no row holds a newer position: put the CHECK back
 *   ALTER TABLE "marketing_role_holders" ADD CONSTRAINT "marketing_role_holders_role_check"
 *     CHECK ("role" IN ('marketing_manager','seo_web_email','online_analyst','graphic_designer','video_creation'));
 *   DROP TABLE IF EXISTS "marketing_positions";
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

const q = (v: string) => `'${v.replace(/'/g, "''")}'`;

/** marketing_role_holders.role is a position (2027-01-01, approved with the table). */
export const ROLE_POSITION_KEY =
  'ALTER TABLE "marketing_role_holders" ADD CONSTRAINT "marketing_role_holders_role_fkey" FOREIGN KEY ("role") REFERENCES "marketing_positions"("id")';
/** The five role slots as the first positions, from the same list the code falls back on. */
const POSITION_SEED: readonly string[] = [
  `INSERT INTO "marketing_positions" ("id", "name", "sections", "does", "sort_order") VALUES
     ${FIRST_POSITIONS.map((p) => `(${q(p.id)}, ${q(p.name)}, ARRAY[${p.sections.map(q).join(', ')}]::TEXT[], ${q(p.does)}, ${p.order})`).join(',\n     ')}
   ON CONFLICT ("id") DO NOTHING`,
];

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
  // ── 2026-12-31, approved by the owner: sections, finished steps, role holders ──
  `ALTER TABLE "marketing_content_items" ADD COLUMN IF NOT EXISTS "section" TEXT`,
  `ALTER TABLE "marketing_content_plans" ADD COLUMN IF NOT EXISTS "section" TEXT`,
  `CREATE INDEX IF NOT EXISTS "marketing_content_items_section_publish_at_idx" ON "marketing_content_items"("section", "publish_at")`,
  `CREATE TABLE IF NOT EXISTS "marketing_content_steps" (
     "id" TEXT PRIMARY KEY,
     "item_id" TEXT NOT NULL,
     "step" TEXT NOT NULL CHECK ("step" IN ('write_copy','design','send_for_approval','fix_changes','approve','publish')),
     "user_id" TEXT NOT NULL,
     "done_by_id" TEXT NOT NULL,
     "due_on" DATE,
     "done_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     "days_late" INTEGER NOT NULL DEFAULT 0 CHECK ("days_late" >= 0),
     "delay_reason" TEXT,
     CHECK ("days_late" = 0 OR "delay_reason" IS NOT NULL))`,
  `CREATE INDEX IF NOT EXISTS "marketing_content_steps_item_id_idx" ON "marketing_content_steps"("item_id")`,
  `CREATE INDEX IF NOT EXISTS "marketing_content_steps_user_id_done_at_idx" ON "marketing_content_steps"("user_id", "done_at")`,
  `CREATE TABLE IF NOT EXISTS "marketing_role_holders" (
     "id" TEXT PRIMARY KEY,
     "role" TEXT NOT NULL CHECK ("role" IN ('marketing_manager','seo_web_email','online_analyst','graphic_designer','video_creation')),
     "user_id" TEXT NOT NULL,
     "from_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     "to_at" TIMESTAMP(3),
     "set_by_id" TEXT NOT NULL,
     "ended_by_id" TEXT,
     CHECK ("to_at" IS NULL OR "to_at" >= "from_at"))`,
  // at most one current holder per role: no row with an empty to_at means the role is open
  `CREATE UNIQUE INDEX IF NOT EXISTS "marketing_role_holders_one_current_uq" ON "marketing_role_holders"("role") WHERE "to_at" IS NULL`,
  `CREATE INDEX IF NOT EXISTS "marketing_role_holders_user_id_idx" ON "marketing_role_holders"("user_id")`,
  // 2026-12-31 (owner: "Yes, add the column"): how long an item's work takes, exactly as approved
  `ALTER TABLE "marketing_content_items" ADD COLUMN IF NOT EXISTS "estimate_minutes" INTEGER CHECK ("estimate_minutes" IS NULL OR "estimate_minutes" BETWEEN 0 AND 10080)`,
  // 2027-01-01 (owner: "Yes, add a positions table", "Yes, build exactly that"): the positions
  `CREATE TABLE IF NOT EXISTS "marketing_positions" (
     "id" TEXT PRIMARY KEY,
     "name" TEXT NOT NULL CHECK (length(btrim("name")) BETWEEN 1 AND 80),
     "sections" TEXT[] NOT NULL DEFAULT '{}',
     "does" TEXT NOT NULL CHECK ("does" IN ('write','design')),
     "sort_order" INTEGER NOT NULL,
     "active" BOOLEAN NOT NULL DEFAULT true)`,
  ...POSITION_SEED,
  // the role must be a position: a foreign key in place of the CHECK of the five codes, the key first.
  // Both are plain statements the start-up skipper reads: it skips the key once it is there (a DO block
  // would be sent on every start, and a DROP inside one stops it skipping for the whole start-up)
  ROLE_POSITION_KEY,
  `ALTER TABLE "marketing_role_holders" DROP CONSTRAINT IF EXISTS "marketing_role_holders_role_check"`,
];

/**
 * Throws if a statement fails; the caller logs "ready" or the error, and goes on either way. The one
 * exception is the role's key when it is there already: with the skipper off (STARTUP_SKIP_APPLIED=off)
 * PostgreSQL answers that it exists, which is what the statement wants.
 */
export async function applyMarketingContentMigrations(db: Exec) {
  for (const sql of MARKETING_CONTENT_MIGRATION_STATEMENTS) {
    await db.$executeRawUnsafe(sql).catch((e: unknown) => {
      if (sql === ROLE_POSITION_KEY && /already exists/i.test((e as Error)?.message ?? '')) return;
      throw e;
    });
  }
}
