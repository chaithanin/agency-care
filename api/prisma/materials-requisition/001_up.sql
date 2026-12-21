-- Marketing Materials Requisition — P1 (additive). Idempotent. Generated from materials-requisition.migration.ts.
BEGIN;
-- users: agency link and Booking account link
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "agency_id" TEXT REFERENCES "agencies"("id"), ADD COLUMN IF NOT EXISTS "booking_user_id" TEXT;
-- projects: Booking project code
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "booking_code" TEXT;
-- posm_items: catalogue, price and agency visibility
ALTER TABLE "posm_items" ADD COLUMN IF NOT EXISTS "image_path" TEXT, ADD COLUMN IF NOT EXISTS "pricing_type" TEXT NOT NULL DEFAULT 'FREE' CHECK ("pricing_type" IN ('FREE','PAID')), ADD COLUMN IF NOT EXISTS "unit_price" NUMERIC(14,2) CHECK ("unit_price" IS NULL OR "unit_price" >= 0), ADD COLUMN IF NOT EXISTS "price_includes_vat" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS "vat_applicable" BOOLEAN NOT NULL DEFAULT true, ADD COLUMN IF NOT EXISTS "agency_visible" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS "max_per_request" INTEGER CHECK ("max_per_request" IS NULL OR "max_per_request" > 0), ADD COLUMN IF NOT EXISTS "low_stock_threshold" INTEGER CHECK ("low_stock_threshold" IS NULL OR "low_stock_threshold" >= 0);
-- stock_locations: project link
ALTER TABLE "stock_locations" ADD COLUMN IF NOT EXISTS "project_id" TEXT REFERENCES "projects"("id");
-- material_requests: two-level flow, Free/Paid, totals, payment
ALTER TABLE "material_requests" ADD COLUMN IF NOT EXISTS "flow_version" SMALLINT NOT NULL DEFAULT 1 CHECK ("flow_version" IN (1,2)), ADD COLUMN IF NOT EXISTS "request_type" TEXT NOT NULL DEFAULT 'FREE' CHECK ("request_type" IN ('FREE','PAID')), ADD COLUMN IF NOT EXISTS "project_id" TEXT REFERENCES "projects"("id"), ADD COLUMN IF NOT EXISTS "fulfilment_method" TEXT CHECK ("fulfilment_method" IS NULL OR "fulfilment_method" IN ('PICKUP','DELIVERY')), ADD COLUMN IF NOT EXISTS "delivery_address" TEXT, ADD COLUMN IF NOT EXISTS "requester_user_id" TEXT, ADD COLUMN IF NOT EXISTS "idempotency_key" TEXT, ADD COLUMN IF NOT EXISTS "submit_round" INTEGER NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS "vat_rate" NUMERIC(5,2), ADD COLUMN IF NOT EXISTS "subtotal_ex_vat" NUMERIC(14,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS "vat_amount" NUMERIC(14,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS "grand_total" NUMERIC(14,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS "payment_status" TEXT NOT NULL DEFAULT 'NA' CHECK ("payment_status" IN ('NA','UNPAID','PARTIAL','PAID','REFUNDED')), ADD COLUMN IF NOT EXISTS "returned_level" SMALLINT CHECK ("returned_level" IS NULL OR "returned_level" IN (1,2)), ADD COLUMN IF NOT EXISTS "returned_note" TEXT, ADD COLUMN IF NOT EXISTS "received_at" TIMESTAMP(3), ADD COLUMN IF NOT EXISTS "received_by_user_id" TEXT, ADD COLUMN IF NOT EXISTS "completed_at" TIMESTAMP(3);
-- stock_distributions: link to the request that caused it
ALTER TABLE "stock_distributions" ADD COLUMN IF NOT EXISTS "request_id" TEXT REFERENCES "material_requests"("id"), ADD COLUMN IF NOT EXISTS "issue_id" TEXT;
-- material_request_items
CREATE TABLE IF NOT EXISTS "material_request_items" ( "id" TEXT NOT NULL, "request_id" TEXT NOT NULL REFERENCES "material_requests"("id") ON DELETE RESTRICT, "item_id" TEXT NOT NULL REFERENCES "posm_items"("id") ON DELETE RESTRICT, "code" TEXT NOT NULL, "name" TEXT NOT NULL, "unit" TEXT NOT NULL, "pricing_type" TEXT NOT NULL CHECK ("pricing_type" IN ('FREE','PAID')), "unit_price_ex_vat" NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK ("unit_price_ex_vat" >= 0), "vat_applicable" BOOLEAN NOT NULL DEFAULT true, "requested_qty" INTEGER NOT NULL CHECK ("requested_qty" > 0), "approved_qty" INTEGER CHECK ("approved_qty" IS NULL OR "approved_qty" >= 0), "issued_qty" INTEGER NOT NULL DEFAULT 0 CHECK ("issued_qty" >= 0), "line_ex_vat" NUMERIC(14,2) NOT NULL DEFAULT 0, "line_vat" NUMERIC(14,2) NOT NULL DEFAULT 0, CONSTRAINT "material_request_items_pkey" PRIMARY KEY ("id"), CONSTRAINT "material_request_items_issued_le_approved" CHECK ("approved_qty" IS NULL OR "issued_qty" <= "approved_qty"), CONSTRAINT "material_request_items_request_item_key" UNIQUE ("request_id","item_id"));
-- material_request_approvals
CREATE TABLE IF NOT EXISTS "material_request_approvals" ( "id" TEXT NOT NULL, "request_id" TEXT NOT NULL REFERENCES "material_requests"("id") ON DELETE RESTRICT, "round" INTEGER NOT NULL, "level" SMALLINT NOT NULL CHECK ("level" IN (1,2)), "action" TEXT NOT NULL CHECK ("action" IN ('approve','reject','return')), "by_user_id" TEXT NOT NULL, "by_name" TEXT NOT NULL, "note" TEXT, "qty_changes" JSONB, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "material_request_approvals_pkey" PRIMARY KEY ("id"), CONSTRAINT "material_request_approvals_note_required" CHECK ("action" = 'approve' OR length(btrim(coalesce("note",''))) > 0));
-- material_role_assignments
CREATE TABLE IF NOT EXISTS "material_role_assignments" ( "id" TEXT NOT NULL, "role_key" TEXT NOT NULL CHECK ("role_key" IN ('approver_l1','approver_l2','finance')), "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT, "agency_id" TEXT REFERENCES "agencies"("id"), "project_id" TEXT REFERENCES "projects"("id"), "is_active" BOOLEAN NOT NULL DEFAULT true, "created_by" TEXT NOT NULL, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "deactivated_by" TEXT, "deactivated_at" TIMESTAMP(3), CONSTRAINT "material_role_assignments_pkey" PRIMARY KEY ("id"));
-- material_request_payments
CREATE TABLE IF NOT EXISTS "material_request_payments" ( "id" TEXT NOT NULL, "request_id" TEXT NOT NULL REFERENCES "material_requests"("id") ON DELETE RESTRICT, "kind" TEXT NOT NULL CHECK ("kind" IN ('payment','refund')), "amount" NUMERIC(14,2) NOT NULL, "method" TEXT, "reference" TEXT, "paid_at" TIMESTAMP(3) NOT NULL, "evidence_attachment_id" TEXT, "note" TEXT, "idempotency_key" TEXT, "recorded_by_id" TEXT NOT NULL, "recorded_by_name" TEXT NOT NULL, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "material_request_payments_pkey" PRIMARY KEY ("id"), CONSTRAINT "material_request_payments_sign" CHECK (("kind" = 'payment' AND "amount" > 0) OR ("kind" = 'refund' AND "amount" < 0)));
-- material_request_issues
CREATE TABLE IF NOT EXISTS "material_request_issues" ( "id" TEXT NOT NULL, "request_id" TEXT NOT NULL REFERENCES "material_requests"("id") ON DELETE RESTRICT, "location_id" TEXT NOT NULL, "lines" JSONB NOT NULL, "idempotency_key" TEXT NOT NULL, "note" TEXT, "issued_by_id" TEXT NOT NULL, "issued_by_name" TEXT NOT NULL, "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "material_request_issues_pkey" PRIMARY KEY ("id"));
-- material_settings
CREATE TABLE IF NOT EXISTS "material_settings" ( "key" TEXT NOT NULL, "value" TEXT NOT NULL, "updated_by" TEXT, "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "material_settings_pkey" PRIMARY KEY ("key"));
-- booking_sync_runs
CREATE TABLE IF NOT EXISTS "booking_sync_runs" ( "id" TEXT NOT NULL, "kind" TEXT NOT NULL CHECK ("kind" IN ('projects','agency_users')), "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "finished_at" TIMESTAMP(3), "status" TEXT NOT NULL DEFAULT 'running' CHECK ("status" IN ('running','ok','failed')), "fetched" INTEGER NOT NULL DEFAULT 0, "created" INTEGER NOT NULL DEFAULT 0, "updated" INTEGER NOT NULL DEFAULT 0, "deactivated" INTEGER NOT NULL DEFAULT 0, "unmatched" INTEGER NOT NULL DEFAULT 0, "detail" JSONB, "error" TEXT, CONSTRAINT "booking_sync_runs_pkey" PRIMARY KEY ("id"));
-- booking_sso_jti
CREATE TABLE IF NOT EXISTS "booking_sso_jti" ( "jti" TEXT NOT NULL, "expires_at" TIMESTAMP(3) NOT NULL, "used_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "booking_sso_jti_pkey" PRIMARY KEY ("jti"));
-- booking_user_projects
CREATE TABLE IF NOT EXISTS "booking_user_projects" ( "booking_user_id" TEXT NOT NULL, "project_key" TEXT NOT NULL, "project_code" TEXT, "project_id" TEXT REFERENCES "projects"("id"), "project_name" TEXT NOT NULL, "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "booking_user_projects_pkey" PRIMARY KEY ("booking_user_id","project_key"));
-- users.booking_user_id unique
CREATE UNIQUE INDEX IF NOT EXISTS "users_booking_user_id_key" ON "users"("booking_user_id");
-- users.agency_id
CREATE INDEX IF NOT EXISTS "users_agency_id_idx" ON "users"("agency_id");
-- projects.booking_code unique
CREATE UNIQUE INDEX IF NOT EXISTS "projects_booking_code_key" ON "projects"("booking_code");
-- one warehouse per project
CREATE UNIQUE INDEX IF NOT EXISTS "stock_locations_project_id_key" ON "stock_locations"("project_id") WHERE "project_id" IS NOT NULL;
-- one request per idempotency key per agency
CREATE UNIQUE INDEX IF NOT EXISTS "material_requests_agency_idem_key" ON "material_requests"("agency_id","idempotency_key") WHERE "idempotency_key" IS NOT NULL;
-- material_requests.project_id
CREATE INDEX IF NOT EXISTS "material_requests_project_id_idx" ON "material_requests"("project_id");
-- one issue per idempotency key per request
CREATE UNIQUE INDEX IF NOT EXISTS "material_request_issues_idem_key" ON "material_request_issues"("request_id","idempotency_key");
-- one payment per idempotency key per request
CREATE UNIQUE INDEX IF NOT EXISTS "material_request_payments_idem_key" ON "material_request_payments"("request_id","idempotency_key") WHERE "idempotency_key" IS NOT NULL;
-- material_request_items.request_id
CREATE INDEX IF NOT EXISTS "material_request_items_request_id_idx" ON "material_request_items"("request_id");
-- approvals by request
CREATE INDEX IF NOT EXISTS "material_request_approvals_request_idx" ON "material_request_approvals"("request_id","round","level");
-- payments by request
CREATE INDEX IF NOT EXISTS "material_request_payments_request_id_idx" ON "material_request_payments"("request_id");
-- issues by request
CREATE INDEX IF NOT EXISTS "material_request_issues_request_id_idx" ON "material_request_issues"("request_id");
-- role assignment lookup
CREATE INDEX IF NOT EXISTS "material_role_assignments_lookup_idx" ON "material_role_assignments"("role_key","is_active","agency_id","project_id");
-- booking_user_projects.project_id
CREATE INDEX IF NOT EXISTS "booking_user_projects_project_id_idx" ON "booking_user_projects"("project_id");
-- sso jti expiry
CREATE INDEX IF NOT EXISTS "booking_sso_jti_expires_at_idx" ON "booking_sso_jti"("expires_at");
-- append-only function
CREATE OR REPLACE FUNCTION "material_append_only"() RETURNS trigger AS $fn$ BEGIN RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation'; END; $fn$ LANGUAGE plpgsql;
-- material_request_approvals: drop old append-only trigger
DROP TRIGGER IF EXISTS "material_request_approvals_append_only" ON "material_request_approvals";
-- material_request_approvals: append-only trigger
CREATE TRIGGER "material_request_approvals_append_only" BEFORE UPDATE OR DELETE ON "material_request_approvals" FOR EACH ROW EXECUTE FUNCTION "material_append_only"();
-- material_request_payments: drop old append-only trigger
DROP TRIGGER IF EXISTS "material_request_payments_append_only" ON "material_request_payments";
-- material_request_payments: append-only trigger
CREATE TRIGGER "material_request_payments_append_only" BEFORE UPDATE OR DELETE ON "material_request_payments" FOR EACH ROW EXECUTE FUNCTION "material_append_only"();
-- material_request_issues: drop old append-only trigger
DROP TRIGGER IF EXISTS "material_request_issues_append_only" ON "material_request_issues";
-- material_request_issues: append-only trigger
CREATE TRIGGER "material_request_issues_append_only" BEFORE UPDATE OR DELETE ON "material_request_issues" FOR EACH ROW EXECUTE FUNCTION "material_append_only"();
-- material_settings defaults
INSERT INTO "material_settings" ("key","value") VALUES ('vat_rate_default','7.00'), ('require_payment_before_issue','true') ON CONFLICT ("key") DO NOTHING;
COMMIT;
