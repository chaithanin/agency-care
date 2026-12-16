import { Logger } from '@nestjs/common';
import { CHECKLIST_ITEMS } from './onboarding-catalogue';
import { SEED_ORDER_STEP } from './onboarding-checklist.rules';

/**
 * Onboarding checklist topics (owner, 2026-12-15, #44) - idempotent, ADDITIVE-ONLY migration.
 *
 * One new table, mirroring `OnboardingChecklistTopic` in schema.prisma (both change together), and its
 * seed: the topics that were fixed in code, under the same keys, so the ticks already stored on
 * `agency_onboarding_phases.checklist` belong to these rows as they are. Nothing existing is altered,
 * dropped or backfilled - no statement here touches another table.
 *
 * The seed is `ON CONFLICT DO NOTHING`: run on every boot, it adds a topic that is missing and leaves
 * every row a manager has renamed, moved or retired exactly as they left it.
 *
 * Run from PrismaService.applyPendingMigrations(). Until it has run the page uses the fixed list
 * (onboarding-checklist.rules.ts `activeTopics`), so a deploy is never left without a checklist.
 *
 * Undo, by hand, only if the feature is withdrawn (the app falls back to the fixed list; the ticks on
 * agency_onboarding_phases are untouched either way - what is lost is the managers' edits):
 *   DROP INDEX IF EXISTS "onboarding_checklist_topics_phase_sort_order_idx";
 *   DROP INDEX IF EXISTS "onboarding_checklist_topics_key_key";
 *   DROP TABLE IF EXISTS "onboarding_checklist_topics";
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

export const CHECKLIST_TOPICS_TABLE = 'onboarding_checklist_topics';

/** The seeded row's id: fixed, so the seed is the same rows on every database. */
export const seedTopicId = (key: string) => `obtopic_${key}`;

/** A constant from this codebase as an SQL literal. */
const lit = (v: string | null | undefined) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);

/** The fixed list, as rows: in its own order, ten apart. */
export function seedRows() {
  return CHECKLIST_ITEMS.map((it, i) => ({
    id: seedTopicId(it.key), key: it.key, label: it.label, phase: it.phase,
    section: it.section ?? null, mandatory: it.mandatory, sortOrder: (i + 1) * SEED_ORDER_STEP,
  }));
}

export function seedStatement(): string {
  const values = seedRows().map((r) =>
    `(${lit(r.id)}, ${lit(r.key)}, ${lit(r.label)}, ${r.phase}, ${lit(r.section)}, ${r.mandatory ? 'true' : 'false'}, ${r.sortOrder})`);
  return `INSERT INTO "onboarding_checklist_topics" ("id", "key", "label", "phase", "section", "mandatory", "sort_order")
    VALUES ${values.join(',\n      ')}
    ON CONFLICT DO NOTHING`;
}

const STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS "onboarding_checklist_topics" (
    "id" TEXT PRIMARY KEY, "key" TEXT NOT NULL, "label" TEXT NOT NULL, "phase" INTEGER NOT NULL, "section" TEXT,
    "mandatory" BOOLEAN NOT NULL DEFAULT false, "sort_order" INTEGER NOT NULL DEFAULT 0,
    "retired_at" TIMESTAMP(3), "retired_by_id" TEXT, "created_by_id" TEXT, "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "onboarding_checklist_topics_key_key" ON "onboarding_checklist_topics"("key")`,
  `CREATE INDEX IF NOT EXISTS "onboarding_checklist_topics_phase_sort_order_idx" ON "onboarding_checklist_topics"("phase","sort_order")`,
  seedStatement(),
];

export const ONBOARDING_CHECKLIST_STATEMENTS = STATEMENTS;

export async function applyOnboardingChecklistMigrations(db: Exec, logger = new Logger('OnboardingChecklistMigrations')) {
  for (const sql of STATEMENTS) {
    await db.$executeRawUnsafe(sql); // in order: the seed needs the table and its unique key
  }
  logger.log(`Onboarding checklist topics ready (${STATEMENTS.length} statements)`);
}
