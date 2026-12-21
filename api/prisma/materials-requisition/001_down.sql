-- Marketing Materials Requisition — P1 ROLLBACK. DESTROYS data in the new tables/columns. Back up first; needs approval.
BEGIN;
-- drop booking_user_projects
DROP TABLE IF EXISTS "booking_user_projects";
-- drop booking_sso_jti
DROP TABLE IF EXISTS "booking_sso_jti";
-- drop booking_sync_runs
DROP TABLE IF EXISTS "booking_sync_runs";
-- drop material_settings
DROP TABLE IF EXISTS "material_settings";
-- drop material_request_issues
DROP TABLE IF EXISTS "material_request_issues";
-- drop material_request_payments
DROP TABLE IF EXISTS "material_request_payments";
-- drop material_role_assignments
DROP TABLE IF EXISTS "material_role_assignments";
-- drop material_request_approvals
DROP TABLE IF EXISTS "material_request_approvals";
-- drop material_request_items
DROP TABLE IF EXISTS "material_request_items";
-- drop append-only function
DROP FUNCTION IF EXISTS "material_append_only"();
-- drop indexes on existing tables
DROP INDEX IF EXISTS "users_booking_user_id_key", "users_agency_id_idx", "projects_booking_code_key", "stock_locations_project_id_key", "material_requests_agency_idem_key", "material_requests_project_id_idx";
-- stock_distributions: drop link columns
ALTER TABLE "stock_distributions" DROP COLUMN IF EXISTS "request_id", DROP COLUMN IF EXISTS "issue_id";
-- material_requests: drop new columns
ALTER TABLE "material_requests" DROP COLUMN IF EXISTS "flow_version", DROP COLUMN IF EXISTS "request_type", DROP COLUMN IF EXISTS "project_id", DROP COLUMN IF EXISTS "fulfilment_method", DROP COLUMN IF EXISTS "delivery_address", DROP COLUMN IF EXISTS "requester_user_id", DROP COLUMN IF EXISTS "idempotency_key", DROP COLUMN IF EXISTS "submit_round", DROP COLUMN IF EXISTS "vat_rate", DROP COLUMN IF EXISTS "subtotal_ex_vat", DROP COLUMN IF EXISTS "vat_amount", DROP COLUMN IF EXISTS "grand_total", DROP COLUMN IF EXISTS "payment_status", DROP COLUMN IF EXISTS "returned_level", DROP COLUMN IF EXISTS "returned_note", DROP COLUMN IF EXISTS "received_at", DROP COLUMN IF EXISTS "received_by_user_id", DROP COLUMN IF EXISTS "completed_at";
-- stock_locations: drop project link
ALTER TABLE "stock_locations" DROP COLUMN IF EXISTS "project_id";
-- posm_items: drop catalogue columns
ALTER TABLE "posm_items" DROP COLUMN IF EXISTS "image_path", DROP COLUMN IF EXISTS "pricing_type", DROP COLUMN IF EXISTS "unit_price", DROP COLUMN IF EXISTS "price_includes_vat", DROP COLUMN IF EXISTS "vat_applicable", DROP COLUMN IF EXISTS "agency_visible", DROP COLUMN IF EXISTS "max_per_request", DROP COLUMN IF EXISTS "low_stock_threshold";
-- projects: drop Booking code
ALTER TABLE "projects" DROP COLUMN IF EXISTS "booking_code";
-- users: drop agency and Booking links
ALTER TABLE "users" DROP COLUMN IF EXISTS "agency_id", DROP COLUMN IF EXISTS "booking_user_id";
COMMIT;
