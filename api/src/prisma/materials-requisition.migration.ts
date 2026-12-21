/**
 * Marketing Materials Requisition — database changes (phase P1). ADDITIVE ONLY.
 *
 * Design: docs/materials-requisition-design.md in the Booking repository, section 4.
 *
 * ── What this does and does not do ────────────────────────────────────────────
 *
 * It adds nullable / defaulted columns to six existing tables and creates nine new tables. It
 * never drops, renames, retypes or rewrites anything that exists, and it writes no row into an
 * existing table. Requests already in the system keep `flow_version = 1` and are untouched.
 *
 * Every statement is idempotent: running it twice leaves the database exactly as running it once.
 *
 * ── Why the columns are NOT in schema.prisma yet ──────────────────────────────
 *
 * A Prisma model that names a column reads it on every `findMany`/`findUnique`. If the new code
 * were ever started against a database where these statements had not run, every query on `users`
 * would fail. So the new COLUMNS on existing tables stay out of `schema.prisma` until the phase
 * that reads them (and that phase reads them behind its own flag). The new TABLES are in the
 * schema: nothing queries them until a later phase does.
 *
 * ── Why it only runs when asked to ────────────────────────────────────────────
 *
 * This trunk is deployed many times a week. If these statements ran on every boot, merging this
 * file would change production's schema with the next unrelated deploy. They run only when
 * MATERIALS_REQUISITION_MIGRATE=1 is set on the environment doing the migrating (see
 * PrismaService.ensureMaterialsRequisition) — a deliberate act, first on staging.
 *
 * ── Undo ──────────────────────────────────────────────────────────────────────
 *
 * MATERIALS_REQUISITION_DOWN removes everything this adds. It DESTROYS the data in the new tables
 * and columns, is never run by the application, and is for use after a backup and with approval.
 * Normal rollback is: switch the flags off (nothing reads these), or roll the code back — the old
 * code does not know the new columns and runs unchanged.
 *
 * `api/prisma/materials-requisition/001_up.sql` and `001_down.sql` are these arrays written out for
 * review; a test fails if they drift apart.
 */

export interface MigrationStep {
  what: string;
  sql: string;
}

const q = (s: string) => s.replace(/\s+/g, ' ').trim();

export const MATERIALS_REQUISITION_UP: MigrationStep[] = [
  // ── columns on existing tables (all nullable or defaulted) ─────────────────
  {
    what: 'users: agency link and Booking account link',
    sql: q(`ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "agency_id" TEXT REFERENCES "agencies"("id"),
      ADD COLUMN IF NOT EXISTS "booking_user_id" TEXT`),
  },
  {
    what: 'projects: Booking project code',
    sql: q(`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "booking_code" TEXT`),
  },
  {
    what: 'posm_items: catalogue, price and agency visibility',
    sql: q(`ALTER TABLE "posm_items"
      ADD COLUMN IF NOT EXISTS "image_path" TEXT,
      ADD COLUMN IF NOT EXISTS "pricing_type" TEXT NOT NULL DEFAULT 'FREE' CHECK ("pricing_type" IN ('FREE','PAID')),
      ADD COLUMN IF NOT EXISTS "unit_price" NUMERIC(14,2) CHECK ("unit_price" IS NULL OR "unit_price" >= 0),
      ADD COLUMN IF NOT EXISTS "price_includes_vat" BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "vat_applicable" BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS "agency_visible" BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "max_per_request" INTEGER CHECK ("max_per_request" IS NULL OR "max_per_request" > 0),
      ADD COLUMN IF NOT EXISTS "low_stock_threshold" INTEGER CHECK ("low_stock_threshold" IS NULL OR "low_stock_threshold" >= 0)`),
  },
  {
    what: 'stock_locations: project link',
    sql: q(`ALTER TABLE "stock_locations" ADD COLUMN IF NOT EXISTS "project_id" TEXT REFERENCES "projects"("id")`),
  },
  {
    what: 'material_requests: two-level flow, Free/Paid, totals, payment',
    sql: q(`ALTER TABLE "material_requests"
      ADD COLUMN IF NOT EXISTS "flow_version" SMALLINT NOT NULL DEFAULT 1 CHECK ("flow_version" IN (1,2)),
      ADD COLUMN IF NOT EXISTS "request_type" TEXT NOT NULL DEFAULT 'FREE' CHECK ("request_type" IN ('FREE','PAID')),
      ADD COLUMN IF NOT EXISTS "project_id" TEXT REFERENCES "projects"("id"),
      ADD COLUMN IF NOT EXISTS "fulfilment_method" TEXT CHECK ("fulfilment_method" IS NULL OR "fulfilment_method" IN ('PICKUP','DELIVERY')),
      ADD COLUMN IF NOT EXISTS "delivery_address" TEXT,
      ADD COLUMN IF NOT EXISTS "requester_user_id" TEXT,
      ADD COLUMN IF NOT EXISTS "idempotency_key" TEXT,
      ADD COLUMN IF NOT EXISTS "submit_round" INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "vat_rate" NUMERIC(5,2),
      ADD COLUMN IF NOT EXISTS "subtotal_ex_vat" NUMERIC(14,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "vat_amount" NUMERIC(14,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "grand_total" NUMERIC(14,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "payment_status" TEXT NOT NULL DEFAULT 'NA' CHECK ("payment_status" IN ('NA','UNPAID','PARTIAL','PAID','REFUNDED')),
      ADD COLUMN IF NOT EXISTS "returned_level" SMALLINT CHECK ("returned_level" IS NULL OR "returned_level" IN (1,2)),
      ADD COLUMN IF NOT EXISTS "returned_note" TEXT,
      ADD COLUMN IF NOT EXISTS "received_at" TIMESTAMP(3),
      ADD COLUMN IF NOT EXISTS "received_by_user_id" TEXT,
      ADD COLUMN IF NOT EXISTS "completed_at" TIMESTAMP(3)`),
  },
  {
    what: 'stock_distributions: link to the request that caused it',
    sql: q(`ALTER TABLE "stock_distributions"
      ADD COLUMN IF NOT EXISTS "request_id" TEXT REFERENCES "material_requests"("id"),
      ADD COLUMN IF NOT EXISTS "issue_id" TEXT`),
  },

  // ── new tables ─────────────────────────────────────────────────────────────
  {
    what: 'material_request_items',
    sql: q(`CREATE TABLE IF NOT EXISTS "material_request_items" (
      "id" TEXT NOT NULL,
      "request_id" TEXT NOT NULL REFERENCES "material_requests"("id") ON DELETE RESTRICT,
      "item_id" TEXT NOT NULL REFERENCES "posm_items"("id") ON DELETE RESTRICT,
      "code" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "unit" TEXT NOT NULL,
      "pricing_type" TEXT NOT NULL CHECK ("pricing_type" IN ('FREE','PAID')),
      "unit_price_ex_vat" NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK ("unit_price_ex_vat" >= 0),
      "vat_applicable" BOOLEAN NOT NULL DEFAULT true,
      "requested_qty" INTEGER NOT NULL CHECK ("requested_qty" > 0),
      "approved_qty" INTEGER CHECK ("approved_qty" IS NULL OR "approved_qty" >= 0),
      "issued_qty" INTEGER NOT NULL DEFAULT 0 CHECK ("issued_qty" >= 0),
      "line_ex_vat" NUMERIC(14,2) NOT NULL DEFAULT 0,
      "line_vat" NUMERIC(14,2) NOT NULL DEFAULT 0,
      CONSTRAINT "material_request_items_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "material_request_items_issued_le_approved" CHECK ("approved_qty" IS NULL OR "issued_qty" <= "approved_qty"),
      CONSTRAINT "material_request_items_request_item_key" UNIQUE ("request_id","item_id"))`),
  },
  {
    what: 'material_request_approvals',
    sql: q(`CREATE TABLE IF NOT EXISTS "material_request_approvals" (
      "id" TEXT NOT NULL,
      "request_id" TEXT NOT NULL REFERENCES "material_requests"("id") ON DELETE RESTRICT,
      "round" INTEGER NOT NULL,
      "level" SMALLINT NOT NULL CHECK ("level" IN (1,2)),
      "action" TEXT NOT NULL CHECK ("action" IN ('approve','reject','return')),
      "by_user_id" TEXT NOT NULL,
      "by_name" TEXT NOT NULL,
      "note" TEXT,
      "qty_changes" JSONB,
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "material_request_approvals_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "material_request_approvals_note_required" CHECK ("action" = 'approve' OR length(btrim(coalesce("note",''))) > 0))`),
  },
  {
    what: 'material_role_assignments',
    sql: q(`CREATE TABLE IF NOT EXISTS "material_role_assignments" (
      "id" TEXT NOT NULL,
      "role_key" TEXT NOT NULL CHECK ("role_key" IN ('approver_l1','approver_l2','finance')),
      "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
      "agency_id" TEXT REFERENCES "agencies"("id"),
      "project_id" TEXT REFERENCES "projects"("id"),
      "is_active" BOOLEAN NOT NULL DEFAULT true,
      "created_by" TEXT NOT NULL,
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "deactivated_by" TEXT,
      "deactivated_at" TIMESTAMP(3),
      CONSTRAINT "material_role_assignments_pkey" PRIMARY KEY ("id"))`),
  },
  {
    what: 'material_request_payments',
    sql: q(`CREATE TABLE IF NOT EXISTS "material_request_payments" (
      "id" TEXT NOT NULL,
      "request_id" TEXT NOT NULL REFERENCES "material_requests"("id") ON DELETE RESTRICT,
      "kind" TEXT NOT NULL CHECK ("kind" IN ('payment','refund')),
      "amount" NUMERIC(14,2) NOT NULL,
      "method" TEXT,
      "reference" TEXT,
      "paid_at" TIMESTAMP(3) NOT NULL,
      "evidence_attachment_id" TEXT,
      "note" TEXT,
      "idempotency_key" TEXT,
      "recorded_by_id" TEXT NOT NULL,
      "recorded_by_name" TEXT NOT NULL,
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "material_request_payments_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "material_request_payments_sign" CHECK (("kind" = 'payment' AND "amount" > 0) OR ("kind" = 'refund' AND "amount" < 0)))`),
  },
  {
    what: 'material_request_issues',
    sql: q(`CREATE TABLE IF NOT EXISTS "material_request_issues" (
      "id" TEXT NOT NULL,
      "request_id" TEXT NOT NULL REFERENCES "material_requests"("id") ON DELETE RESTRICT,
      "location_id" TEXT NOT NULL,
      "lines" JSONB NOT NULL,
      "idempotency_key" TEXT NOT NULL,
      "note" TEXT,
      "issued_by_id" TEXT NOT NULL,
      "issued_by_name" TEXT NOT NULL,
      "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "material_request_issues_pkey" PRIMARY KEY ("id"))`),
  },
  {
    what: 'material_settings',
    sql: q(`CREATE TABLE IF NOT EXISTS "material_settings" (
      "key" TEXT NOT NULL,
      "value" TEXT NOT NULL,
      "updated_by" TEXT,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "material_settings_pkey" PRIMARY KEY ("key"))`),
  },
  {
    what: 'booking_sync_runs',
    sql: q(`CREATE TABLE IF NOT EXISTS "booking_sync_runs" (
      "id" TEXT NOT NULL,
      "kind" TEXT NOT NULL CHECK ("kind" IN ('projects','agency_users')),
      "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "finished_at" TIMESTAMP(3),
      "status" TEXT NOT NULL DEFAULT 'running' CHECK ("status" IN ('running','ok','failed')),
      "fetched" INTEGER NOT NULL DEFAULT 0,
      "created" INTEGER NOT NULL DEFAULT 0,
      "updated" INTEGER NOT NULL DEFAULT 0,
      "deactivated" INTEGER NOT NULL DEFAULT 0,
      "unmatched" INTEGER NOT NULL DEFAULT 0,
      "detail" JSONB,
      "error" TEXT,
      CONSTRAINT "booking_sync_runs_pkey" PRIMARY KEY ("id"))`),
  },
  {
    what: 'booking_sso_jti',
    sql: q(`CREATE TABLE IF NOT EXISTS "booking_sso_jti" (
      "jti" TEXT NOT NULL,
      "expires_at" TIMESTAMP(3) NOT NULL,
      "used_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "booking_sso_jti_pkey" PRIMARY KEY ("jti"))`),
  },

  {
    what: 'booking_user_projects',
    sql: q(`CREATE TABLE IF NOT EXISTS "booking_user_projects" (
      "booking_user_id" TEXT NOT NULL,
      "project_key" TEXT NOT NULL,
      "project_code" TEXT,
      "project_id" TEXT REFERENCES "projects"("id"),
      "project_name" TEXT NOT NULL,
      "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "booking_user_projects_pkey" PRIMARY KEY ("booking_user_id","project_key"))`),
  },

  // ── indexes ────────────────────────────────────────────────────────────────
  { what: 'users.booking_user_id unique', sql: q(`CREATE UNIQUE INDEX IF NOT EXISTS "users_booking_user_id_key" ON "users"("booking_user_id")`) },
  { what: 'users.agency_id', sql: q(`CREATE INDEX IF NOT EXISTS "users_agency_id_idx" ON "users"("agency_id")`) },
  { what: 'projects.booking_code unique', sql: q(`CREATE UNIQUE INDEX IF NOT EXISTS "projects_booking_code_key" ON "projects"("booking_code")`) },
  { what: 'one warehouse per project', sql: q(`CREATE UNIQUE INDEX IF NOT EXISTS "stock_locations_project_id_key" ON "stock_locations"("project_id") WHERE "project_id" IS NOT NULL`) },
  { what: 'one request per idempotency key per agency', sql: q(`CREATE UNIQUE INDEX IF NOT EXISTS "material_requests_agency_idem_key" ON "material_requests"("agency_id","idempotency_key") WHERE "idempotency_key" IS NOT NULL`) },
  { what: 'material_requests.project_id', sql: q(`CREATE INDEX IF NOT EXISTS "material_requests_project_id_idx" ON "material_requests"("project_id")`) },
  { what: 'one issue per idempotency key per request', sql: q(`CREATE UNIQUE INDEX IF NOT EXISTS "material_request_issues_idem_key" ON "material_request_issues"("request_id","idempotency_key")`) },
  { what: 'one payment per idempotency key per request', sql: q(`CREATE UNIQUE INDEX IF NOT EXISTS "material_request_payments_idem_key" ON "material_request_payments"("request_id","idempotency_key") WHERE "idempotency_key" IS NOT NULL`) },
  { what: 'material_request_items.request_id', sql: q(`CREATE INDEX IF NOT EXISTS "material_request_items_request_id_idx" ON "material_request_items"("request_id")`) },
  { what: 'approvals by request', sql: q(`CREATE INDEX IF NOT EXISTS "material_request_approvals_request_idx" ON "material_request_approvals"("request_id","round","level")`) },
  { what: 'payments by request', sql: q(`CREATE INDEX IF NOT EXISTS "material_request_payments_request_id_idx" ON "material_request_payments"("request_id")`) },
  { what: 'issues by request', sql: q(`CREATE INDEX IF NOT EXISTS "material_request_issues_request_id_idx" ON "material_request_issues"("request_id")`) },
  { what: 'role assignment lookup', sql: q(`CREATE INDEX IF NOT EXISTS "material_role_assignments_lookup_idx" ON "material_role_assignments"("role_key","is_active","agency_id","project_id")`) },
  { what: 'booking_user_projects.project_id', sql: q(`CREATE INDEX IF NOT EXISTS "booking_user_projects_project_id_idx" ON "booking_user_projects"("project_id")`) },
  { what: 'sso jti expiry', sql: q(`CREATE INDEX IF NOT EXISTS "booking_sso_jti_expires_at_idx" ON "booking_sso_jti"("expires_at")`) },

  // ── append-only history (the new tables only) ──────────────────────────────
  {
    what: 'append-only function',
    sql: q(`CREATE OR REPLACE FUNCTION "material_append_only"() RETURNS trigger AS $fn$
      BEGIN
        RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
      END;
      $fn$ LANGUAGE plpgsql`),
  },
  ...['material_request_approvals', 'material_request_payments', 'material_request_issues'].flatMap((t): MigrationStep[] => [
    { what: `${t}: drop old append-only trigger`, sql: q(`DROP TRIGGER IF EXISTS "${t}_append_only" ON "${t}"`) },
    {
      what: `${t}: append-only trigger`,
      sql: q(`CREATE TRIGGER "${t}_append_only" BEFORE UPDATE OR DELETE ON "${t}" FOR EACH ROW EXECUTE FUNCTION "material_append_only"()`),
    },
  ]),

  // ── defaults the design asks for (new table only) ──────────────────────────
  {
    what: 'material_settings defaults',
    sql: q(`INSERT INTO "material_settings" ("key","value") VALUES
      ('vat_rate_default','7.00'),
      ('require_payment_before_issue','true')
      ON CONFLICT ("key") DO NOTHING`),
  },
];

/** Reverse order. DESTROYS the new tables' data and the new columns. Never run by the application. */
export const MATERIALS_REQUISITION_DOWN: MigrationStep[] = [
  ...[
    'booking_user_projects', 'booking_sso_jti', 'booking_sync_runs', 'material_settings', 'material_request_issues',
    'material_request_payments', 'material_role_assignments', 'material_request_approvals', 'material_request_items',
  ].map((t): MigrationStep => ({ what: `drop ${t}`, sql: `DROP TABLE IF EXISTS "${t}"` })),
  { what: 'drop append-only function', sql: `DROP FUNCTION IF EXISTS "material_append_only"()` },
  { what: 'drop indexes on existing tables', sql: q(`DROP INDEX IF EXISTS "users_booking_user_id_key", "users_agency_id_idx", "projects_booking_code_key", "stock_locations_project_id_key", "material_requests_agency_idem_key", "material_requests_project_id_idx"`) },
  { what: 'stock_distributions: drop link columns', sql: q(`ALTER TABLE "stock_distributions" DROP COLUMN IF EXISTS "request_id", DROP COLUMN IF EXISTS "issue_id"`) },
  {
    what: 'material_requests: drop new columns',
    sql: q(`ALTER TABLE "material_requests"
      DROP COLUMN IF EXISTS "flow_version", DROP COLUMN IF EXISTS "request_type", DROP COLUMN IF EXISTS "project_id",
      DROP COLUMN IF EXISTS "fulfilment_method", DROP COLUMN IF EXISTS "delivery_address", DROP COLUMN IF EXISTS "requester_user_id",
      DROP COLUMN IF EXISTS "idempotency_key", DROP COLUMN IF EXISTS "submit_round", DROP COLUMN IF EXISTS "vat_rate",
      DROP COLUMN IF EXISTS "subtotal_ex_vat", DROP COLUMN IF EXISTS "vat_amount", DROP COLUMN IF EXISTS "grand_total",
      DROP COLUMN IF EXISTS "payment_status", DROP COLUMN IF EXISTS "returned_level", DROP COLUMN IF EXISTS "returned_note",
      DROP COLUMN IF EXISTS "received_at", DROP COLUMN IF EXISTS "received_by_user_id", DROP COLUMN IF EXISTS "completed_at"`),
  },
  { what: 'stock_locations: drop project link', sql: q(`ALTER TABLE "stock_locations" DROP COLUMN IF EXISTS "project_id"`) },
  {
    what: 'posm_items: drop catalogue columns',
    sql: q(`ALTER TABLE "posm_items"
      DROP COLUMN IF EXISTS "image_path", DROP COLUMN IF EXISTS "pricing_type", DROP COLUMN IF EXISTS "unit_price",
      DROP COLUMN IF EXISTS "price_includes_vat", DROP COLUMN IF EXISTS "vat_applicable", DROP COLUMN IF EXISTS "agency_visible",
      DROP COLUMN IF EXISTS "max_per_request", DROP COLUMN IF EXISTS "low_stock_threshold"`),
  },
  { what: 'projects: drop Booking code', sql: q(`ALTER TABLE "projects" DROP COLUMN IF EXISTS "booking_code"`) },
  { what: 'users: drop agency and Booking links', sql: q(`ALTER TABLE "users" DROP COLUMN IF EXISTS "agency_id", DROP COLUMN IF EXISTS "booking_user_id"`) },
];

/** The statements as a script, for review and for running by hand. */
export function materialsSql(direction: 'up' | 'down'): string {
  const steps = direction === 'up' ? MATERIALS_REQUISITION_UP : MATERIALS_REQUISITION_DOWN;
  const head = direction === 'up'
    ? '-- Marketing Materials Requisition — P1 (additive). Idempotent. Generated from materials-requisition.migration.ts.'
    : '-- Marketing Materials Requisition — P1 ROLLBACK. DESTROYS data in the new tables/columns. Back up first; needs approval.';
  return [head, 'BEGIN;', ...steps.map((s) => `-- ${s.what}\n${s.sql};`), 'COMMIT;', ''].join('\n');
}

export const MATERIALS_REQUISITION_ENV = 'MATERIALS_REQUISITION_MIGRATE';
export const materialsMigrationEnabled = (env: NodeJS.ProcessEnv = process.env): boolean =>
  ['1', 'true', 'yes'].includes(String(env[MATERIALS_REQUISITION_ENV] ?? '').toLowerCase());
