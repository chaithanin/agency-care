-- Additive: closer, customer link and private attachments on visit plans
ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "closer_employee_id" TEXT;
ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "customer_lead_id" TEXT;
ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "customer_name" TEXT;
ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "attachments" JSONB NOT NULL DEFAULT '[]';
CREATE INDEX IF NOT EXISTS "visit_plans_customer_lead_id_idx" ON "visit_plans"("customer_lead_id");
