-- AlterTable: call-text-redesign — Call / Text communication record on the plan + recipient on the report
ALTER TABLE "visit_plans" ADD COLUMN "communication_type" TEXT;
ALTER TABLE "visit_plans" ADD COLUMN "communication_platform" TEXT;
ALTER TABLE "visit_plans" ADD COLUMN "communication_platform_other" TEXT;
ALTER TABLE "visit_reports" ADD COLUMN "recipient_name" TEXT;
