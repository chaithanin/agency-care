-- AlterTable: routine-visit-redesign — proper multi-select Purpose + dedicated Unable-to-Check-in reason
ALTER TABLE "visit_plans" ADD COLUMN "purpose" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "visit_plans" ADD COLUMN "checkin_skipped_reason" TEXT;
