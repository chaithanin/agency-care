-- #activity-overhaul — ADDITIVE ONLY (nullable columns / defaults; nothing is dropped, renamed or rewritten).
ALTER TABLE "visit_plans"
  ADD COLUMN IF NOT EXISTS "activity_kind" TEXT,
  ADD COLUMN IF NOT EXISTS "participant_employee_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "co_user_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "projects_shown_mode" TEXT,
  ADD COLUMN IF NOT EXISTS "projects_shown_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "previous_plan_id" TEXT,
  ADD COLUMN IF NOT EXISTS "recurrence_group_id" TEXT,
  ADD COLUMN IF NOT EXISTS "recurrence_interval_days" INTEGER,
  ADD COLUMN IF NOT EXISTS "start_time" TEXT;
CREATE INDEX IF NOT EXISTS "visit_plans_previous_plan_id_idx" ON "visit_plans"("previous_plan_id");
CREATE INDEX IF NOT EXISTS "visit_plans_recurrence_group_id_idx" ON "visit_plans"("recurrence_group_id");

ALTER TABLE "office_visits"
  ADD COLUMN IF NOT EXISTS "activity_kind" TEXT,
  ADD COLUMN IF NOT EXISTS "projects_shown_mode" TEXT,
  ADD COLUMN IF NOT EXISTS "projects_shown_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "co_user_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "linked_agency_id" TEXT;

-- #activity-overhaul — help flow: a task knows its help-request thread, and a comment records who was @tagged.
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "help_request_id" TEXT;
CREATE INDEX IF NOT EXISTS "tasks_help_request_id_idx" ON "tasks"("help_request_id");
ALTER TABLE "help_request_events" ADD COLUMN IF NOT EXISTS "mentioned_user_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
