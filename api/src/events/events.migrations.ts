import { Logger } from '@nestjs/common';

/**
 * Events module — idempotent, ADDITIVE-ONLY migrations (CREATE ... IF NOT EXISTS). Never ALTERs/DROPs anything existing.
 * Run from PrismaService.applyPendingMigrations() only when EVENTS_ENABLED=1, so production is untouched until enabled.
 * Mirrors the Evt* models in schema.prisma (both must change together) plus the partial unique indexes Prisma cannot express.
 */
type Exec = { $executeRawUnsafe(sql: string): Promise<unknown> };

const STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS "evt_events" (
    "id" TEXT PRIMARY KEY, "code" TEXT NOT NULL, "slug" TEXT NOT NULL,
    "name_th" TEXT NOT NULL, "name_en" TEXT NOT NULL,
    "description_th" TEXT NOT NULL DEFAULT '', "description_en" TEXT NOT NULL DEFAULT '',
    "banner_url" TEXT, "venue" TEXT NOT NULL DEFAULT '', "map_url" TEXT,
    "starts_at" TIMESTAMP(3) NOT NULL, "ends_at" TIMESTAMP(3) NOT NULL,
    "registration_starts_at" TIMESTAMP(3), "registration_deadline" TIMESTAMP(3),
    "capacity" INTEGER NOT NULL DEFAULT 500, "status" TEXT NOT NULL DEFAULT 'draft',
    "require_approval" BOOLEAN NOT NULL DEFAULT false, "waitlist_enabled" BOOLEAN NOT NULL DEFAULT false,
    "max_companions" INTEGER NOT NULL DEFAULT 3,
    "custom_fields" JSONB NOT NULL DEFAULT '[]', "settings" JSONB NOT NULL DEFAULT '{}',
    "created_by" TEXT, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "evt_events_code_key" ON "evt_events"("code")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "evt_events_slug_key" ON "evt_events"("slug")`,
  `CREATE INDEX IF NOT EXISTS "evt_events_status_starts_at_idx" ON "evt_events"("status","starts_at")`,

  `CREATE TABLE IF NOT EXISTS "evt_categories" (
    "id" TEXT PRIMARY KEY, "code" TEXT NOT NULL, "name_th" TEXT NOT NULL, "name_en" TEXT NOT NULL,
    "is_custom" BOOLEAN NOT NULL DEFAULT false,
    "event_id" TEXT REFERENCES "evt_events"("id") ON DELETE CASCADE,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "evt_categories_code_scope_uq" ON "evt_categories"("code", COALESCE("event_id", ''))`,

  `CREATE TABLE IF NOT EXISTS "evt_staff" (
    "id" TEXT PRIMARY KEY, "event_id" TEXT NOT NULL REFERENCES "evt_events"("id") ON DELETE CASCADE,
    "user_id" TEXT NOT NULL, "duty" TEXT NOT NULL DEFAULT 'checkin',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "evt_staff_event_id_user_id_key" ON "evt_staff"("event_id","user_id")`,

  `CREATE TABLE IF NOT EXISTS "evt_devices" (
    "id" TEXT PRIMARY KEY, "event_id" TEXT NOT NULL REFERENCES "evt_events"("id") ON DELETE CASCADE,
    "name" TEXT NOT NULL, "registered_by" TEXT, "last_seen_at" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE INDEX IF NOT EXISTS "evt_devices_event_id_idx" ON "evt_devices"("event_id")`,

  `CREATE TABLE IF NOT EXISTS "evt_guests" (
    "id" TEXT PRIMARY KEY, "full_name" TEXT NOT NULL, "phone" TEXT, "phone_norm" TEXT, "email" TEXT, "email_norm" TEXT,
    "company" TEXT, "agency" TEXT, "agency_id" TEXT,
    "marketing_consent" BOOLEAN NOT NULL DEFAULT false, "marketing_consent_at" TIMESTAMP(3), "anonymized_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE INDEX IF NOT EXISTS "evt_guests_agency_id_idx" ON "evt_guests"("agency_id")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "evt_guests_phone_uq" ON "evt_guests"("phone_norm") WHERE "phone_norm" IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "evt_guests_email_uq" ON "evt_guests"("email_norm") WHERE "email_norm" IS NOT NULL`,

  `CREATE TABLE IF NOT EXISTS "evt_registrations" (
    "id" TEXT PRIMARY KEY, "event_id" TEXT NOT NULL REFERENCES "evt_events"("id"), "guest_id" TEXT NOT NULL REFERENCES "evt_guests"("id"),
    "category_id" TEXT, "channel" TEXT NOT NULL, "status" TEXT NOT NULL, "sales_owner_id" TEXT, "agency" TEXT, "company" TEXT, "notes" TEXT,
    "custom_answers" JSONB NOT NULL DEFAULT '{}', "companions_count" INTEGER NOT NULL DEFAULT 0,
    "pdpa_accepted_at" TIMESTAMP(3) NOT NULL, "pdpa_version" TEXT NOT NULL,
    "marketing_consent" BOOLEAN NOT NULL DEFAULT false, "access_token_hash" TEXT NOT NULL, "invitation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "evt_registrations_event_id_guest_id_key" ON "evt_registrations"("event_id","guest_id")`,
  `CREATE INDEX IF NOT EXISTS "evt_registrations_event_id_status_idx" ON "evt_registrations"("event_id","status")`,
  `CREATE INDEX IF NOT EXISTS "evt_registrations_sales_owner_id_idx" ON "evt_registrations"("sales_owner_id")`,

  `CREATE TABLE IF NOT EXISTS "evt_attendees" (
    "id" TEXT PRIMARY KEY, "registration_id" TEXT NOT NULL REFERENCES "evt_registrations"("id") ON DELETE CASCADE,
    "event_id" TEXT NOT NULL REFERENCES "evt_events"("id"), "name" TEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false, "seq" INTEGER NOT NULL DEFAULT 0, "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `ALTER TABLE "evt_attendees" ADD COLUMN IF NOT EXISTS "phone" TEXT`, // companions carry their own phone (additive)
  `CREATE UNIQUE INDEX IF NOT EXISTS "evt_attendees_registration_id_seq_key" ON "evt_attendees"("registration_id","seq")`,
  `CREATE INDEX IF NOT EXISTS "evt_attendees_event_id_active_idx" ON "evt_attendees"("event_id","active")`,

  `CREATE TABLE IF NOT EXISTS "evt_tickets" (
    "id" TEXT PRIMARY KEY, "event_id" TEXT NOT NULL REFERENCES "evt_events"("id"),
    "attendee_id" TEXT NOT NULL REFERENCES "evt_attendees"("id") ON DELETE CASCADE,
    "token_hash" TEXT NOT NULL, "token_enc" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'active', "version" INTEGER NOT NULL DEFAULT 1,
    "expires_at" TIMESTAMP(3), "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "evt_tickets_token_hash_key" ON "evt_tickets"("token_hash")`,
  `CREATE INDEX IF NOT EXISTS "evt_tickets_attendee_id_idx" ON "evt_tickets"("attendee_id")`,
  `CREATE INDEX IF NOT EXISTS "evt_tickets_event_id_idx" ON "evt_tickets"("event_id")`,

  `CREATE TABLE IF NOT EXISTS "evt_attendance" (
    "id" TEXT PRIMARY KEY, "event_id" TEXT NOT NULL REFERENCES "evt_events"("id"),
    "ticket_id" TEXT REFERENCES "evt_tickets"("id"), "attendee_id" TEXT REFERENCES "evt_attendees"("id"),
    "result" TEXT NOT NULL, "method" TEXT NOT NULL DEFAULT 'qr', "device_id" TEXT, "staff_id" TEXT,
    "offline" BOOLEAN NOT NULL DEFAULT false,
    "scanned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE INDEX IF NOT EXISTS "evt_attendance_event_id_scanned_at_idx" ON "evt_attendance"("event_id","scanned_at")`,
  // THE atomic guarantee: at most one SUCCESS per attendee, enforced by the database (no double admission under any race).
  `CREATE UNIQUE INDEX IF NOT EXISTS "evt_attendance_one_success_uq" ON "evt_attendance"("attendee_id") WHERE "result" = 'SUCCESS'`,

  `CREATE TABLE IF NOT EXISTS "evt_invitations" (
    "id" TEXT PRIMARY KEY, "event_id" TEXT NOT NULL REFERENCES "evt_events"("id"), "guest_id" TEXT NOT NULL REFERENCES "evt_guests"("id"),
    "sales_owner_id" TEXT, "status" TEXT NOT NULL DEFAULT 'invited', "category_id" TEXT,
    "invited_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "delivered_at" TIMESTAMP(3), "rsvp_at" TIMESTAMP(3),
    "registered_at" TIMESTAMP(3), "checked_in_at" TIMESTAMP(3), "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "evt_invitations_event_id_guest_id_key" ON "evt_invitations"("event_id","guest_id")`,
  `CREATE INDEX IF NOT EXISTS "evt_invitations_sales_owner_id_idx" ON "evt_invitations"("sales_owner_id")`,

  `CREATE TABLE IF NOT EXISTS "evt_rsvp" (
    "id" TEXT PRIMARY KEY, "invitation_id" TEXT NOT NULL REFERENCES "evt_invitations"("id") ON DELETE CASCADE,
    "response" TEXT NOT NULL, "responded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,

  `CREATE TABLE IF NOT EXISTS "evt_line_links" (
    "id" TEXT PRIMARY KEY, "line_user_id" TEXT NOT NULL, "guest_id" TEXT NOT NULL REFERENCES "evt_guests"("id"),
    "display_name" TEXT, "followed" BOOLEAN NOT NULL DEFAULT true, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "evt_line_links_line_user_id_key" ON "evt_line_links"("line_user_id")`,
  `CREATE INDEX IF NOT EXISTS "evt_line_links_guest_id_idx" ON "evt_line_links"("guest_id")`,

  `CREATE TABLE IF NOT EXISTS "evt_notifications" (
    "id" TEXT PRIMARY KEY, "event_id" TEXT, "guest_id" TEXT, "line_user_id" TEXT NOT NULL, "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL, "dedupe_key" TEXT, "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0, "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "run_after" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "last_error" TEXT, "invitation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "evt_notifications_dedupe_key_key" ON "evt_notifications"("dedupe_key")`,
  `CREATE INDEX IF NOT EXISTS "evt_notifications_status_run_after_idx" ON "evt_notifications"("status","run_after")`,

  `CREATE TABLE IF NOT EXISTS "evt_notification_logs" (
    "id" TEXT PRIMARY KEY, "queue_id" TEXT, "event_id" TEXT, "guest_id" TEXT, "kind" TEXT NOT NULL, "outcome" TEXT NOT NULL,
    "http_status" INTEGER, "detail" TEXT, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE INDEX IF NOT EXISTS "evt_notification_logs_event_id_outcome_idx" ON "evt_notification_logs"("event_id","outcome")`,
];

export const EVENTS_MIGRATION_STATEMENTS = STATEMENTS;

/** Set once the evt_* tables exist; background jobs wait for it so they never query tables that are still being created at startup. */
let ready = false;
export const eventsTablesReady = () => ready;

export async function applyEventsMigrations(db: Exec, logger = new Logger('EventsMigrations')) {
  for (const sql of STATEMENTS) {
    await db.$executeRawUnsafe(sql); // fail loudly: a half-applied schema must not look healthy
  }
  ready = true;
  logger.log(`Events tables ready (${STATEMENTS.length} statements)`);
}
