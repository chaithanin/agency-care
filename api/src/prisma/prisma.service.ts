import { applyEventsMigrations } from '../events/events.migrations';
import { applyBookingMigrations } from '../booking/booking.migrations';
import { applyOnboardingChecklistMigrations } from '../agency-onboarding/onboarding-checklist.migrations';
import { applyInboxDepartmentMigrations } from '../inbox/inbox-departments.migrations';
import { applyAgencyRequestTypesMigrations } from '../agency-requests/agency-request-types.migrations';
import { applyAgencyWechatMigrations } from '../agency/agency-wechat.migrations';
import { applyTargetTopicsMigrations } from '../manager-report/target-topics.migrations';
import { applyAudienceTermsMigrations } from '../agency-promotion/audience-terms.migrations';
import { applyTaskDepartmentTrainingMigrations } from '../task/task-department-training.migrations';
import { applyViewingJourneyMigrations } from '../viewing-journey/viewing-journey.migrations';
import { applyCustomerPhonesMigrations } from '../customer-lead/customer-phones.migrations';
import { applySellerRoleMigrations } from '../assignment/seller-role.migrations';
import { applyMarketingContentMigrations } from '../marketing-content/marketing-content.migrations';
import { applySeoRankingMigrations } from '../seo-ranking/seo-ranking.migrations';
import { applyPageVisitMigrations } from '../page-visits/page-visits.migrations';
import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { MATERIALS_REQUISITION_ENV, MATERIALS_REQUISITION_UP, materialsMigrationEnabled } from './materials-requisition.migration';
import { LEGACY_TASK_TEXT, TASK_TEXT } from '../task/task-texts';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import { KANBAN_STAGES, kanbanSortOrder } from '../common/kanban-stages';
import { conversionBand, isBudgetBand } from '../common/budget-bands';
import { STANDARD_PROMOTION_TERMS } from '../agency-promotion/promotion.constants';
import { SCHEDULED_JOB_SEED } from '../notification/scheduled-jobs';
import { OFF_AT_DEPLOY_2026_09, OFF_AT_DEPLOY_MARKER, seedRows } from '../notification-gate/registry';
import { CRON_LEASE_TABLE, useCronLockDb } from '../common/cron-lock';
import { runCallAgencyBackfill } from '../calling/agency-phone-index';
import { runHoldingExpiryBangkokFix } from '../holding/holding-expiry-fixup';
import { applyMaterialsInventoryMigrations } from '../inventory/materials-inventory.migrations';
import { isSkippingClient, loadSkipper, skippingClient } from './startup-skip';

/** The pool, in one place so a test can read it without a database. */
export const POOL_SIZE = 3;
export const POOL_TIMEOUT_SECONDS = 15;
/**
 * How long one query may go without an answer before Prisma gives up on it and drops that
 * connection (Prisma's `socket_timeout`). See "A time limit on every query" below.
 */
export const QUERY_TIME_LIMIT_SECONDS = 120;

/**
 * The datasource URL, with the pool settings this service commits to.
 *
 * ## Three, from one, by the owner's decision (3 Nov 2026)
 *
 * This was 1, and the reason originally written here had stopped being true: it said "Neon free
 * tier: max 2 user connections". The database is not Neon. It is Cloud SQL `agency-care-db`,
 * POSTGRES_16, tier db-g1-small, ZONAL, with no `max_connections` flag set — which the error
 * messages had been saying all along, `Can't reach database server at
 * /cloudsql/gtg-crm-499607:asia-east2:agency-care-db:5432`.
 *
 * Counted over thirty days, a pool of 1 was the smaller of the two failure modes:
 *
 *     Can't reach database server            183 entries   ~6 a day, every day
 *     Timed out fetching a new connection     23 entries   ~0.8 a day   <- this setting
 *
 * So this change addresses the 23, not the 183. Both land in background jobs — the two 30-second
 * queue drains, the hourly sweeps, the daily notification runs — and each is retried on the next
 * tick; request logs showed no 5xx in seven days, so none of it had reached a user. The pool
 * timeouts clustered at minute :00, where several schedules coincide: on 27 Oct at 09:00:49-52Z
 * four jobs failed within three seconds, all contending for the one connection. That is what three
 * removes.
 *
 * ## Why three is safe, and why it is not five
 *
 * Cloud Run is configured `maxScale=1` and `minScale=1`, so the whole service holds `1 x pool`
 * connections, briefly double while a deploy overlaps two revisions. Three therefore raises the
 * ceiling from 2 to 6 connections in the worst moment, which is nothing against any Cloud SQL
 * tier's `max_connections`. Five would be just as safe arithmetically, but three is what the
 * measured contention needs — four jobs in three seconds — and this database has an outage in its
 * history, so the smaller step is the one that can be judged from the next thirty days.
 *
 * The 183 unreachable-server failures are a different problem and are untouched by this: a ZONAL
 * instance has no failover, so a dropped connection fails the next query whatever the pool size.
 * See the ZONAL-versus-HA note in the status page.
 *
 * ## The three never reached production, until 30 Dec 2026
 *
 * `startup.sh` appended `connection_limit=1&pool_timeout=15` to DATABASE_URL before this code
 * ran, and the escape hatch below keeps any URL that already names connection_limit. So the 3
 * above was dead in production: every pool error logged from 3 Nov to 30 Dec says
 * "connection limit: 1". On 30 Dec at 04:38 UTC (11:38 Thai time) that one connection hung and
 * stayed hung. Cloud SQL was RUNNABLE, and no request ran longer than 61 s. Every request, sign-in
 * included, then waited its 15 s pool timeout and failed, for an hour, until a fresh revision of
 * the same build was started. startup.sh no longer touches the URL. Owner, 30 Dec 2026: "Yes,
 * build the query time limit and pool of 3".
 *
 * ## A time limit on every query (30 Dec 2026)
 *
 * Nothing gave up on a query that never answered: Prisma has no `socket_timeout` by default, so a
 * connection whose link died silently was held forever. With 120 s, such a query fails and Prisma
 * replaces the connection, so the same fault costs about two minutes on one of three connections
 * instead of the whole service for an hour.
 *
 * Why 120 is safe, measured on 30 Dec 2026:
 *
 *     slowest page, 23-30 Dec (successful requests)   11.6 s   /api/intelligence/overview
 *     longest single start-up step (01663-zoy boot)   40.3 s   deal_stages + booking columns
 *     longest request of any kind                     59.0 s   a file upload, not a query
 *
 * It limits how long the database may stay silent, not how long a request may take, and 120 is
 * nearly three times (2.98x) the longest step seen. A URL that names socket_timeout itself wins,
 * as with the pool.
 */
function buildUrl() {
  const url = process.env.DATABASE_URL ?? '';
  const add: string[] = [];
  // DATABASE_URL may carry its own pool settings, and then they win — the escape hatch that lets
  // the pool be changed by a secret version alone, with no deploy of this file. Kept pointing the
  // other way round now that the default is no longer 1: an override is how it goes BACK down
  // without a rollback, which is the direction worth being able to take in a hurry.
  if (!url.includes('connection_limit')) {
    add.push(`connection_limit=${POOL_SIZE}`, `pool_timeout=${POOL_TIMEOUT_SECONDS}`);
  }
  // The time limit is checked on its own, so a URL that pins the pool still gets it.
  if (!url.includes('socket_timeout')) add.push(`socket_timeout=${QUERY_TIME_LIMIT_SECONDS}`);
  if (!add.length) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}${add.join('&')}`;
}

export { buildUrl as buildDatasourceUrl };

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  /**
   * True once the boot-time migrations have settled (finished or given up). Jobs that query
   * freshly-added columns (e.g. the every-minute gallery alarm) check this so they don't fail
   * on a new instance while the migrations are still running.
   */
  migrationsDone = false;

  constructor() {
    super({ datasources: { db: { url: buildUrl() } } });
    // The once-per-tick lease for scheduled jobs needs a database, and a method decorator has no
    // injector of its own. This service is the singleton every scheduler already depends on, so
    // handing it over here is the one place that cannot be forgotten. See common/cron-lock.ts.
    useCronLockDb(this);
  }

  async onModuleInit() {
    // Use lazy connection: don't call $connect() at startup.
    // Prisma connects on the first actual query, which happens after Cloud Run
    // health check passes and the old revision's connections are released.
    // This prevents "too many connections" on Neon free tier during rolling deploy.

    // #13.2 (owner, 2026-09-29) — the database changes can run as their own deploy step instead:
    // `deploy.ps1 -RunMigrationJob` runs dist/migrate.js as a Cloud Run job and deploys the revision
    // with MIGRATIONS_ON_BOOT=false. Until that switch is used, every instance keeps running them
    // here exactly as before — so this release changes nothing on its own.
    if (process.env.MIGRATIONS_ON_BOOT === 'false') {
      this.logger.log('Migrations skipped at startup (MIGRATIONS_ON_BOOT=false) - the deploy step ran them');
      this.migrationsDone = true;
    } else {
      // Run migrations with timeout to prevent startup hanging
      const migrationPromise = this.applyPendingMigrations()
        .catch((err) => this.logger.warn(`Broadcast migration deferred: ${String(err).slice(0, 200)}`))
        .finally(() => { this.migrationsDone = true; });

      /**
       * A watchdog that reports a SLOW start — it is not a failure, and it never was.
       *
       * What this used to do: race the migrations against a 180s timer and, on the timer, log
       * `ERROR: Migration error: Migration timeout`. That message is wrong in both halves. Nothing
       * is cancelled (a promise cannot be), `migrationsDone` is still set by the real promise's
       * `finally`, and the migrations go on to finish — so the run that logged it had not errored
       * and had not timed out in any sense that mattered. It was simply slow.
       *
       * Measured over 16 boots in production (2026-10-08): median **15.9s**, and two boots of the
       * same revision at 216.9s and 275.7s with an identical 71 steps. So the work is not growing
       * past the limit; the database occasionally is slow (this instance is an f1-micro with a
       * one-connection pool). Both slow boots logged "Migration error" and both completed.
       *
       * That matters because the line is logged at ERROR, which is what an alert and an on-call
       * dashboard select on. It sent me looking for a broken migration for twenty minutes. A
       * warning that says what actually happened, and keeps saying it until the run ends, is worth
       * more than an error that misnames it.
       */
      const SLOW_AFTER_MS = 180000;
      const startedAt = Date.now();
      const watchdog = setTimeout(() => {
        if (this.migrationsDone) return; // finished in the gap before this fired
        this.logger.warn(
          `Database changes are still running after ${Math.round(SLOW_AFTER_MS / 1000)}s. `
          + 'They have NOT failed and nothing is cancelled - the instance will serve normally and '
          + 'scheduled jobs that wait for them resume when they finish. A slow boot usually means '
          + 'the instance had little CPU (a revision with CPU throttling that is serving no requests) '
          + 'or the database is busy, not that there is more work to do.',
        );
      }, SLOW_AFTER_MS);
      // Never let the watchdog hold the process open, and always clear it.
      if (typeof watchdog.unref === 'function') watchdog.unref();
      void migrationPromise.then(() => {
        clearTimeout(watchdog);
        const secs = (Date.now() - startedAt) / 1000;
        // Logged every time: without a duration in the log there is no way to tell a slow boot from
        // a normal one after the fact, which is how the 180s limit came to be guessed at twice.
        this.logger.log(`Database changes finished in ${secs.toFixed(1)}s`);
      });
    }

    // กู้คืน/รับประกันบัญชี admin+sales (gate ด้วย env ADMIN_BOOTSTRAP=1)
    if (process.env.ADMIN_BOOTSTRAP === '1') {
      this.ensureAdminBootstrap().catch((err) =>
        this.logger.error(`Admin bootstrap error: ${String(err).slice(0, 200)}`),
      );
    }
  }

  // Safety net: รับประกันว่าบัญชี admin หลักเข้าระบบได้เสมอ
  // - ถ้ามีอยู่แล้ว: reactivate เท่านั้น (ไม่ทับรหัสผ่านเดิม)
  // - ถ้าไม่มี: สร้างใหม่ด้วยรหัสเริ่มต้น
  // - ถ้าตั้ง SEED_ADMIN_FORCE_RESET=true: รีเซ็ตรหัสเป็น SEED_ADMIN_PASSWORD (สำหรับกู้บัญชี)
  //   ⚠️ ลบ flag ออกหลังใช้เสร็จ เพื่อไม่ให้รีเซ็ตทุกครั้งที่ deploy
  private async ensureAdminBootstrap() {
    const email = process.env.SEED_ADMIN_EMAIL || 'admin@example.com';
    const existing = await this.user.findUnique({ where: { email } });
    if (existing) {
      if (process.env.SEED_ADMIN_FORCE_RESET === 'true' && process.env.SEED_ADMIN_PASSWORD) {
        const passwordHash = await argon2.hash(process.env.SEED_ADMIN_PASSWORD);
        await this.user.update({
          where: { email },
          data: { passwordHash, isActive: true, role: 'admin', activeRole: 'admin' },
        });
        this.logger.warn(`Admin bootstrap: FORCE-RESET password for ${email} (remove SEED_ADMIN_FORCE_RESET now)`);
      } else if (!existing.isActive) {
        await this.user.update({ where: { email }, data: { isActive: true } });
        this.logger.log(`Admin bootstrap: reactivated ${email}`);
      }
    } else {
      const passwordHash = await argon2.hash(process.env.SEED_ADMIN_PASSWORD || 'Admin@1234');
      await this.user.create({
        data: { email, passwordHash, name: 'System Admin', role: 'admin', activeRole: 'admin', isActive: true },
      });
      this.logger.log(`Admin bootstrap: created ${email}`);
    }
    const total = await this.user.count();
    this.logger.log(`Admin bootstrap done — users in DB: ${total}`);
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * #13.2 — every database change, run once, for the standalone deploy step (src/migrate.ts).
   *
   * Each step catches its own failure and only logs a warning (so one bad statement can't stop an
   * instance from starting). Run on its own, that would report success no matter what — so the
   * warnings and errors logged while it runs are collected and returned for the step to act on.
   */
  async runMigrations(): Promise<{ warnings: string[] }> {
    const warnings: string[] = [];
    const log = this.logger as unknown as { warn: (m: unknown, ...r: unknown[]) => void; error: (m: unknown, ...r: unknown[]) => void };
    const warn = log.warn;
    const error = log.error;
    log.warn = (m, ...r) => { warnings.push(String(m)); warn.call(this.logger, m, ...r); };
    log.error = (m, ...r) => { warnings.push(String(m)); error.call(this.logger, m, ...r); };
    try {
      await this.applyPendingMigrations();
    } finally {
      log.warn = warn;
      log.error = error;
    }
    this.migrationsDone = true;
    return { warnings };
  }

  /**
   * pgvector (owner, 2026-10-29: "เปิด pgvector ด้วยตอน 1 พ.ย.").
   *
   * ## It does not need the maintenance window, and it never did
   *
   * The 1 November window is for the `POSTGRES_16_15` patch, which restarts a ZONAL instance and
   * costs a short outage. pgvector is not part of that: on Cloud SQL it needs **no database flag
   * and no restart** — `CREATE EXTENSION vector` is the whole of it, run once on the primary by a
   * member of `cloudsqlsuperuser`. PostgreSQL 16 carries pgvector 0.8.5. So this lands with an
   * ordinary deploy, with no outage and no waiting for Saturday night.
   *
   * ## Why it reports instead of being swallowed
   *
   * Every other statement in this file ends in `.catch(() => {})`, which is right for a column
   * that may already exist — but it means a "ready" line proves the statement RAN, not that it
   * SUCCEEDED. The owner asked for this one specifically and will want to know whether it worked,
   * and this project has just spent a day on a feature that failed silently for thirty days
   * (see api/src/assistant/gemini-call.ts). So this one says which of the three things happened:
   * already there, created now, or refused — and when refused, it says why, because
   * "permission denied for database" and "extension not available" need different answers.
   *
   * Nothing reads a vector column yet; the assistant answers from its context window. This is the
   * database being ready before something needs it, not a feature.
   */
  private async enablePgvector() {
    try {
      const before = await this.$queryRawUnsafe<{ installed: string | null }[]>(
        `SELECT installed_version AS installed FROM pg_available_extensions WHERE name = 'vector'`,
      );
      if (!before.length) {
        this.logger.warn('pgvector not offered by this server — CREATE EXTENSION would fail; nothing attempted');
        return;
      }
      if (before[0].installed) {
        this.logger.log(`pgvector already enabled (version ${before[0].installed})`);
        return;
      }
      await this.$executeRawUnsafe('CREATE EXTENSION IF NOT EXISTS vector');
      const after = await this.$queryRawUnsafe<{ installed: string | null }[]>(
        `SELECT installed_version AS installed FROM pg_available_extensions WHERE name = 'vector'`,
      );
      // Read back rather than trusting the statement: the point of this method is a claim that can
      // be checked, and CREATE EXTENSION IF NOT EXISTS returns quietly either way.
      if (after[0]?.installed) this.logger.log(`pgvector enabled (version ${after[0].installed})`);
      else this.logger.warn('pgvector: CREATE EXTENSION ran but the extension is still not installed');
    } catch (e) {
      this.logger.warn(`pgvector not enabled: ${(e as Error).message}`);
    }
  }

  /**
   * Daily Meta ad figures (owner, 2026-10-30: "ต่อ Meta API").
   *
   * Created here rather than by `prisma migrate`, like every other table in this project. Empty
   * until a token is set and the sync runs; the Marketing Report falls back to its committed
   * snapshot while it is empty, so adding the table changes nothing on its own.
   *
   * To undo: DROP TABLE "meta_ad_insights";
   */
  /** Zoho CRM connection (2026-11-26): one row per provider, the refresh token encrypted. */
  private async ensureIntegrationConnections() {
    await this.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "integration_connections" (
         "id" TEXT PRIMARY KEY,
         "provider" TEXT NOT NULL,
         "status" TEXT NOT NULL DEFAULT 'active',
         "account_label" TEXT,
         "account_id" TEXT,
         "accounts_url" TEXT,
         "api_domain" TEXT,
         "scopes" TEXT[] NOT NULL DEFAULT '{}',
         "refresh_cipher" TEXT,
         "connected_by_id" TEXT,
         "connected_at" TIMESTAMPTZ,
         "last_checked_at" TIMESTAMPTZ,
         "last_error" TEXT,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
    ).catch((e) => this.logger.warn(`integration_connections table: ${(e as Error).message}`));
    await this.$executeRawUnsafe(
      'CREATE UNIQUE INDEX IF NOT EXISTS "integration_connections_provider_key" ON "integration_connections"("provider")',
    ).catch(() => undefined);
    // Zoho stage 4 (2026-11-27): the 30-minute sync's switch (off by default) and where it got to.
    // To undo: ALTER TABLE "integration_connections" DROP COLUMN "sync_enabled", DROP COLUMN "sync_enabled_by_id",
    //   DROP COLUMN "sync_cursor", DROP COLUMN "last_sync_at", DROP COLUMN "last_sync_result", DROP COLUMN "history_loaded_at",
    //   DROP COLUMN "sync_running_until";
    for (const col of [
      '"sync_enabled" BOOLEAN NOT NULL DEFAULT false',
      '"sync_enabled_by_id" TEXT',
      '"sync_cursor" TIMESTAMPTZ',
      '"last_sync_at" TIMESTAMPTZ',
      '"last_sync_result" JSONB',
      '"history_loaded_at" TIMESTAMPTZ',
      // held while one instance syncs, so a "Sync now" and the scheduled run on another instance
      // (a canary) never write the same new lead twice; it lapses by itself if an instance dies
      '"sync_running_until" TIMESTAMPTZ',
    ]) {
      await this.$executeRawUnsafe(`ALTER TABLE "integration_connections" ADD COLUMN IF NOT EXISTS ${col}`)
        .catch((e) => this.logger.warn(`integration_connections column: ${(e as Error).message}`));
    }
    this.logger.log('Integration connections table ready');
  }

  /**
   * Online Sale phase 1 (2026-11-27): the first-response target of an online lead and when it was
   * first answered, plus the two marks that stop the reminder and the escalation repeating.
   * Additive only. To undo: ALTER TABLE "customer_leads" DROP COLUMN "response_due_at",
   *   DROP COLUMN "first_contacted_at", DROP COLUMN "response_alerted_at", DROP COLUMN "response_escalated_at";
   */
  private async ensureOnlineSaleColumns() {
    for (const col of [
      '"response_due_at" TIMESTAMPTZ',
      '"first_contacted_at" TIMESTAMPTZ',
      '"response_alerted_at" TIMESTAMPTZ',
      '"response_escalated_at" TIMESTAMPTZ',
    ]) {
      await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS ${col}`)
        .catch((e) => this.logger.warn(`customer_leads online-sale column: ${(e as Error).message}`));
    }
    // the reminder job reads only leads still waiting for their first answer
    await this.$executeRawUnsafe(
      'CREATE INDEX IF NOT EXISTS "customer_leads_response_due_open_idx" ON "customer_leads"("response_due_at") WHERE "first_contacted_at" IS NULL AND "response_due_at" IS NOT NULL',
    ).catch(() => undefined);
    this.logger.log('Online Sale columns ready');
  }

  /**
   * Zoho stage 3 (2026-11-27): a read-only copy of Zoho's calls, meetings, tasks, notes and deals,
   * shown on the customer. Never Agency Care tasks or deals. `customer_lead_id` is filled by the
   * sync from the customer's Zoho id (no foreign key, like meta_lead_events: an undone import's
   * customers simply let go of their rows). Additive only. To undo: DROP TABLE "zoho_activities";
   */
  private async ensureZohoActivities() {
    await this.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "zoho_activities" (
         "module" TEXT NOT NULL,
         "zoho_id" TEXT NOT NULL,
         "parent_ref" TEXT,
         "customer_lead_id" TEXT,
         "title" TEXT,
         "body" TEXT,
         "kind" TEXT,
         "status" TEXT,
         "occurred_at" TIMESTAMPTZ,
         "duration_sec" INTEGER,
         "amount" DECIMAL(16,2),
         "zoho_owner" TEXT,
         "zoho_created_at" TIMESTAMPTZ,
         "zoho_modified_at" TIMESTAMPTZ,
         "synced_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         PRIMARY KEY ("module", "zoho_id"))`,
    ).catch((e) => this.logger.warn(`zoho_activities table: ${(e as Error).message}`));
    await this.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "zoho_activities_customer_lead_id_idx" ON "zoho_activities"("customer_lead_id", "occurred_at")').catch(() => undefined);
    await this.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "zoho_activities_parent_ref_idx" ON "zoho_activities"("parent_ref")').catch(() => undefined);
    // the relink after every sync looks each activity's parent up by Zoho id, ~13,000 times: both
    // lookups need an index (a small partial one for the ~550 link records).
    // To undo: DROP INDEX "customer_leads_external_record_id_idx"; DROP INDEX "customer_records_zoho_link_zoho_id_idx";
    await this.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "customer_leads_external_record_id_idx" ON "customer_leads"("external_record_id")').catch(() => undefined);
    await this.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "customer_records_zoho_link_zoho_id_idx" ON "customer_records" (("data"->>'zohoId')) WHERE "kind" = 'zoho_link'`,
    ).catch(() => undefined);
    this.logger.log('Zoho activities table ready');
  }

  /**
   * Meta assets (2026-11-26, Meta Ads Management Center phase 1): what the system user can see,
   * and which of it an administrator enabled. Additive only. To undo: DROP TABLE "meta_assets";
   */
  private async ensureMetaAssets() {
    await this.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "meta_assets" (
         "id" TEXT PRIMARY KEY,
         "kind" TEXT NOT NULL,
         "meta_id" TEXT NOT NULL,
         "name" TEXT NOT NULL,
         "label" TEXT,
         "parent_id" TEXT,
         "business_id" TEXT,
         "business_name" TEXT,
         "currency" TEXT,
         "status" TEXT,
         "tasks" TEXT[] NOT NULL DEFAULT '{}',
         "enabled" BOOLEAN NOT NULL DEFAULT false,
         "visible" BOOLEAN NOT NULL DEFAULT true,
         "raw" JSONB,
         "last_seen_at" TIMESTAMPTZ,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
    ).catch((e) => this.logger.warn(`meta_assets table: ${(e as Error).message}`));
    await this.$executeRawUnsafe(
      'CREATE UNIQUE INDEX IF NOT EXISTS "meta_assets_kind_meta_id_key" ON "meta_assets"("kind", "meta_id")',
    ).catch(() => undefined);
    this.logger.log('Meta assets table ready');
  }

  /**
   * Campaigns, ad sets and ads mirrored from Meta (2026-11-26, Meta Ads Management Center phase 1).
   * Additive only. To undo: DROP TABLE "meta_ad_objects";
   */
  private async ensureMetaAdObjects() {
    await this.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "meta_ad_objects" (
         "id" TEXT PRIMARY KEY,
         "level" TEXT NOT NULL,
         "meta_id" TEXT NOT NULL,
         "account" TEXT NOT NULL,
         "account_id" TEXT NOT NULL,
         "campaign_id" TEXT,
         "adset_id" TEXT,
         "name" TEXT NOT NULL,
         "status" TEXT,
         "effective_status" TEXT,
         "objective" TEXT,
         "optimization" TEXT,
         "daily_budget" DECIMAL(16,0),
         "lifetime_budget" DECIMAL(16,0),
         "start_time" TIMESTAMPTZ,
         "stop_time" TIMESTAMPTZ,
         "created_time" TIMESTAMPTZ,
         "creative" JSONB,
         "synced_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
    ).catch((e) => this.logger.warn(`meta_ad_objects table: ${(e as Error).message}`));
    await this.$executeRawUnsafe(
      'CREATE UNIQUE INDEX IF NOT EXISTS "meta_ad_objects_level_meta_id_key" ON "meta_ad_objects"("level", "meta_id")',
    ).catch(() => undefined);
    await this.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "meta_ad_objects_account_id_level_idx" ON "meta_ad_objects"("account_id", "level")').catch(() => undefined);
    await this.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "meta_ad_objects_campaign_id_idx" ON "meta_ad_objects"("campaign_id")').catch(() => undefined);
    this.logger.log('Meta ad objects table ready');
  }

  /**
   * Lead Ads leads as they arrived (2026-11-26, Meta Ads Management Center phase 2). Additive only.
   * To undo: DROP TABLE "meta_lead_events";
   */
  private async ensureMetaLeadEvents() {
    await this.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "meta_lead_events" (
         "id" TEXT PRIMARY KEY,
         "leadgen_id" TEXT NOT NULL,
         "page_id" TEXT,
         "form_id" TEXT,
         "form_name" TEXT,
         "campaign_id" TEXT,
         "campaign_name" TEXT,
         "ad_id" TEXT,
         "ad_name" TEXT,
         "platform" TEXT,
         "organic" BOOLEAN NOT NULL DEFAULT false,
         "lead_created_at" TIMESTAMPTZ,
         "received_via" TEXT NOT NULL,
         "outcome" TEXT NOT NULL,
         "customer_lead_id" TEXT,
         "candidates" TEXT[] NOT NULL DEFAULT '{}',
         "answers" JSONB,
         "error" TEXT,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
    ).catch((e) => this.logger.warn(`meta_lead_events table: ${(e as Error).message}`));
    await this.$executeRawUnsafe(
      'CREATE UNIQUE INDEX IF NOT EXISTS "meta_lead_events_leadgen_id_key" ON "meta_lead_events"("leadgen_id")',
    ).catch(() => undefined);
    await this.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "meta_lead_events_lead_created_at_idx" ON "meta_lead_events"("lead_created_at")').catch(() => undefined);
    await this.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "meta_lead_events_campaign_id_idx" ON "meta_lead_events"("campaign_id")').catch(() => undefined);
    this.logger.log('Meta lead events table ready');
  }

  /**
   * How far each Lead Ads form was read (2026-12-08, Meta error 80005). Additive only.
   * To undo: DROP TABLE "meta_lead_forms"; DROP TABLE "meta_lead_pages";
   *
   * The Pages enabled when the table is first filled were being refused since 27 Nov 2026, 18:38 UTC;
   * the last run before that read every form. Their reading starts there, so the refused time is read
   * back once. A Page enabled later starts 7 days back, as before.
   */
  private async ensureMetaLeadReads() {
    const run = (sql: string, what: string) => this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`${what}: ${(e as Error).message}`));
    await run(
      `CREATE TABLE IF NOT EXISTS "meta_lead_pages" (
         "page_id" TEXT PRIMARY KEY,
         "read_from" TIMESTAMPTZ NOT NULL,
         "listed_at" TIMESTAMPTZ,
         "refusals" INTEGER NOT NULL DEFAULT 0,
         "retry_at" TIMESTAMPTZ,
         "error" TEXT,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'meta_lead_pages table',
    );
    await run(
      `CREATE TABLE IF NOT EXISTS "meta_lead_forms" (
         "form_id" TEXT PRIMARY KEY,
         "page_id" TEXT NOT NULL,
         "name" TEXT,
         "status" TEXT,
         "listed" BOOLEAN NOT NULL DEFAULT true,
         "meta_created_at" TIMESTAMPTZ,
         "leads_count" INTEGER,
         "leads_count_read" INTEGER,
         "last_lead_at" TIMESTAMPTZ,
         "read_through" TIMESTAMPTZ,
         "read_at" TIMESTAMPTZ,
         "failed_at" TIMESTAMPTZ,
         "error" TEXT,
         "first_seen_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'meta_lead_forms table',
    );
    await run('CREATE INDEX IF NOT EXISTS "meta_lead_forms_page_id_idx" ON "meta_lead_forms"("page_id")', 'meta_lead_forms index');
    const seeded = await run(
      `INSERT INTO "meta_lead_pages" ("page_id", "read_from")
       SELECT "meta_id", TIMESTAMPTZ '2026-11-27 18:00:00+00' FROM "meta_assets"
        WHERE "kind" = 'page' AND "enabled" AND "created_at" < TIMESTAMPTZ '2026-11-28 00:00:00+00'
          AND NOT EXISTS (SELECT 1 FROM "meta_lead_pages")
       ON CONFLICT ("page_id") DO NOTHING`,
      'meta_lead_pages first rows',
    );
    this.logger.log(`Meta lead reads tables ready${seeded ? `; ${seeded} Page(s) will be read back from 27 Nov 2026` : ''}`);
  }

  /**
   * WhatsApp messages on an enabled business number (2026-11-26, Meta Ads Management Center phase 2).
   * Additive only. To undo: DROP TABLE "wa_messages";
   */
  /**
   * Settings managers change in the app, one row per key (2026-12-10; the online-lead rules are the
   * first, common/app-settings.ts). Empty until somebody saves: no row means every default, so adding
   * the table changes nothing. Additive only. To undo: DROP TABLE "app_settings";
   */
  private async ensureAppSettings() {
    await this.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "app_settings" (
         "key" TEXT PRIMARY KEY,
         "value" JSONB NOT NULL,
         "updated_by_id" TEXT,
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
    ).catch((e) => this.logger.warn(`app_settings table: ${(e as Error).message}`));
  }

  /** Marketing Center phase 3 (2026-11-27): budgets, ad drafts, and the two-step approval of both. */
  /**
   * Marketing Materials Requisition (P1) — additive database changes, see
   * materials-requisition.migration.ts for what they are and why they wait for a switch.
   *
   * Does nothing unless MATERIALS_REQUISITION_MIGRATE=1, so deploying this code changes no
   * production schema. A failing step is logged as a warning (which `runMigrations` collects, so
   * the migration job reports it and stops the deploy) and does not stop the other steps.
   */
  private async ensureMaterialsRequisition() {
    if (!materialsMigrationEnabled()) {
      this.logger.log(`Materials requisition database changes not applied (${MATERIALS_REQUISITION_ENV} is not set)`);
      return;
    }
    for (const step of MATERIALS_REQUISITION_UP) {
      await this.$executeRawUnsafe(step.sql).catch((e) => this.logger.warn(`materials requisition — ${step.what}: ${(e as Error).message}`));
    }
    this.logger.log('Materials requisition database changes applied');
  }

  private async ensureMarketingPlan() {
    const run = (sql: string, what: string) => this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`${what}: ${(e as Error).message}`));
    await run(
      `CREATE TABLE IF NOT EXISTS "marketing_budgets" (
         "id" TEXT PRIMARY KEY,
         "period" TEXT NOT NULL,
         "scope_kind" TEXT NOT NULL,
         "scope_id" TEXT NOT NULL DEFAULT '',
         "scope_name" TEXT NOT NULL DEFAULT '',
         "amount_satang" BIGINT NOT NULL CHECK ("amount_satang" > 0),
         "approved_satang" BIGINT,
         "note" TEXT,
         "state" TEXT NOT NULL DEFAULT 'draft' CHECK ("state" IN ('draft','pending','approved','rejected','archived')),
         "version" INTEGER NOT NULL DEFAULT 1,
         "alerted_pct" INTEGER NOT NULL DEFAULT 0,
         "created_by_id" TEXT NOT NULL,
         "submitted_at" TIMESTAMPTZ,
         "approved_at" TIMESTAMPTZ,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'marketing_budgets table',
    );
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "marketing_budgets_period_scope_kind_scope_id_key" ON "marketing_budgets"("period", "scope_kind", "scope_id")', 'marketing_budgets index');
    await run(
      `CREATE TABLE IF NOT EXISTS "ad_drafts" (
         "id" TEXT PRIMARY KEY,
         "name" TEXT NOT NULL,
         "account_id" TEXT NOT NULL,
         "spec" JSONB NOT NULL,
         "state" TEXT NOT NULL DEFAULT 'draft' CHECK ("state" IN ('draft','pending','approved','rejected','published','archived')),
         "version" INTEGER NOT NULL DEFAULT 1,
         "created_by_id" TEXT NOT NULL,
         "submitted_at" TIMESTAMPTZ,
         "approved_at" TIMESTAMPTZ,
         "meta_campaign_id" TEXT,
         "published_at" TIMESTAMPTZ,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'ad_drafts table',
    );
    await run('CREATE INDEX IF NOT EXISTS "ad_drafts_state_idx" ON "ad_drafts"("state")', 'ad_drafts index');
    await run(
      `CREATE TABLE IF NOT EXISTS "marketing_approvals" (
         "id" TEXT PRIMARY KEY,
         "subject_kind" TEXT NOT NULL CHECK ("subject_kind" IN ('budget','ad_draft','social_post')),
         "subject_id" TEXT NOT NULL,
         "version" INTEGER NOT NULL,
         "step" INTEGER NOT NULL CHECK ("step" IN (1, 2)),
         "decision" TEXT NOT NULL CHECK ("decision" IN ('approved','rejected')),
         "note" TEXT,
         "decider_id" TEXT NOT NULL,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'marketing_approvals table',
    );
    // one decision per step per version: two people clicking at once cannot both approve step 1
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "marketing_approvals_subject_kind_subject_id_version_step_key" ON "marketing_approvals"("subject_kind", "subject_id", "version", "step")', 'marketing_approvals unique');
    await run('CREATE INDEX IF NOT EXISTS "marketing_approvals_subject_kind_subject_id_idx" ON "marketing_approvals"("subject_kind", "subject_id")', 'marketing_approvals index');
    // Social Center posts use the same chain (2026-11-27, phase 2): widen the subject check on an existing table.
    // To undo: put back CHECK ("subject_kind" IN ('budget','ad_draft')) once no social_post row is left.
    await run('ALTER TABLE "marketing_approvals" DROP CONSTRAINT IF EXISTS "marketing_approvals_subject_kind_check"', 'marketing_approvals check drop');
    await run(`ALTER TABLE "marketing_approvals" ADD CONSTRAINT "marketing_approvals_subject_kind_check" CHECK ("subject_kind" IN ('budget','ad_draft','social_post'))`, 'marketing_approvals check add');
    // phase 4 (2026-11-27): what publishing created at Meta, and the log of every write to Meta
    for (const col of [
      '"meta_adset_id" TEXT', `"meta_ad_ids" TEXT[] NOT NULL DEFAULT '{}'`, '"meta_status" TEXT', '"meta_budget_satang" BIGINT',
      '"published_by_id" TEXT', '"activated_at" TIMESTAMPTZ',
    ]) await run(`ALTER TABLE "ad_drafts" ADD COLUMN IF NOT EXISTS ${col}`, 'ad_drafts columns');
    await run(
      `CREATE TABLE IF NOT EXISTS "meta_write_log" (
         "id" TEXT PRIMARY KEY,
         "key" TEXT NOT NULL,
         "draft_id" TEXT,
         "step" TEXT NOT NULL,
         "path" TEXT NOT NULL,
         "request" JSONB NOT NULL,
         "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','done','failed')),
         "meta_id" TEXT,
         "error" TEXT,
         "created_by_id" TEXT NOT NULL,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'meta_write_log table',
    );
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "meta_write_log_key_key" ON "meta_write_log"("key")', 'meta_write_log unique');
    await run('CREATE INDEX IF NOT EXISTS "meta_write_log_draft_id_idx" ON "meta_write_log"("draft_id")', 'meta_write_log index');
    // phase 5 (2026-11-27): marketing consent - only these customers are ever sent to Meta, hashed
    for (const col of ['"marketing_consent" BOOLEAN NOT NULL DEFAULT false', '"marketing_consent_at" TIMESTAMPTZ', '"marketing_consent_by_id" TEXT']) {
      await run(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS ${col}`, 'customer_leads consent');
    }
    await run(
      `CREATE TABLE IF NOT EXISTS "capi_events" (
         "id" TEXT PRIMARY KEY,
         "event_id" TEXT NOT NULL,
         "customer_lead_id" TEXT NOT NULL,
         "stage" TEXT NOT NULL,
         "event_time" TIMESTAMPTZ NOT NULL,
         "dataset_id" TEXT,
         "status" TEXT NOT NULL CHECK ("status" IN ('sent','failed')),
         "attempts" INTEGER NOT NULL DEFAULT 0,
         "error" TEXT,
         "sent_at" TIMESTAMPTZ,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'capi_events table',
    );
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "capi_events_event_id_key" ON "capi_events"("event_id")', 'capi_events unique');
    await run('CREATE INDEX IF NOT EXISTS "capi_events_stage_status_idx" ON "capi_events"("stage", "status")', 'capi_events index');
    await run(
      `CREATE TABLE IF NOT EXISTS "meta_audiences" (
         "id" TEXT PRIMARY KEY,
         "name" TEXT NOT NULL,
         "account_id" TEXT NOT NULL,
         "kind" TEXT NOT NULL DEFAULT 'customer_list' CHECK ("kind" IN ('customer_list','lookalike')),
         "filter" JSONB NOT NULL DEFAULT '{}',
         "source_id" TEXT,
         "lookalike" JSONB,
         "meta_audience_id" TEXT,
         "last_synced_at" TIMESTAMPTZ,
         "last_count" INTEGER,
         "last_error" TEXT,
         "syncs" INTEGER NOT NULL DEFAULT 0,
         "created_by_id" TEXT NOT NULL,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'meta_audiences table',
    );
    await run(
      `CREATE TABLE IF NOT EXISTS "creative_assets" (
         "id" TEXT PRIMARY KEY,
         "name" TEXT NOT NULL,
         "kind" TEXT NOT NULL DEFAULT 'image' CHECK ("kind" IN ('image','video','copy')),
         "language" TEXT,
         "project" TEXT,
         "headline" TEXT,
         "body" TEXT,
         "description" TEXT,
         "tags" TEXT[] NOT NULL DEFAULT '{}',
         "version" INTEGER NOT NULL DEFAULT 1,
         "previous_id" TEXT,
         "archived" BOOLEAN NOT NULL DEFAULT false,
         "created_by_id" TEXT NOT NULL,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'creative_assets table',
    );
    await run('CREATE INDEX IF NOT EXISTS "creative_assets_archived_kind_idx" ON "creative_assets"("archived", "kind")', 'creative_assets index');
    this.logger.log('Marketing budgets, ad drafts and approvals tables ready');
  }

  /**
   * Social Media Management Center (2026-11-27). Additive only. To undo phase 1:
   *   DROP TABLE "social_account_assignees", "social_account_memberships", "social_account_groups";
   *   ALTER TABLE "social_accounts" DROP COLUMN "connection_type", DROP COLUMN "account_type", DROP COLUMN "profile_url",
   *     DROP COLUMN "owner_name", DROP COLUMN "notes", DROP COLUMN "deactivated_at", DROP COLUMN "deleted_at",
   *     DROP COLUMN "last_confirmed_at", DROP COLUMN "created_by_id";
   * Existing rows read connection_type 'oauth' - exactly what they are - so nothing they do changes.
   */
  private async ensureSocialCenter() {
    const run = (sql: string, what: string) => this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`${what}: ${(e as Error).message}`));
    for (const col of [
      `"connection_type" TEXT NOT NULL DEFAULT 'oauth'`, '"account_type" TEXT', '"profile_url" TEXT', '"owner_name" TEXT', '"notes" TEXT',
      '"deactivated_at" TIMESTAMPTZ', '"deleted_at" TIMESTAMPTZ', '"last_confirmed_at" TIMESTAMPTZ', '"created_by_id" TEXT',
    ]) await run(`ALTER TABLE "social_accounts" ADD COLUMN IF NOT EXISTS ${col}`, 'social_accounts columns');
    await run('CREATE INDEX IF NOT EXISTS "social_accounts_connection_type_idx" ON "social_accounts"("connection_type", "platform")', 'social_accounts index');
    await run(
      `CREATE TABLE IF NOT EXISTS "social_account_groups" (
         "id" TEXT PRIMARY KEY,
         "name" TEXT NOT NULL,
         "kind" TEXT NOT NULL CHECK ("kind" IN ('campaign','brand','project','team')),
         "description" TEXT,
         "archived" BOOLEAN NOT NULL DEFAULT false,
         "created_by_id" TEXT NOT NULL,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'social_account_groups table',
    );
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "social_account_groups_kind_name_key" ON "social_account_groups"("kind", "name")', 'social_account_groups unique');
    await run(
      `CREATE TABLE IF NOT EXISTS "social_account_memberships" (
         "id" TEXT PRIMARY KEY,
         "group_id" TEXT NOT NULL REFERENCES "social_account_groups"("id") ON DELETE CASCADE,
         "account_id" TEXT NOT NULL REFERENCES "social_accounts"("id") ON DELETE CASCADE,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'social_account_memberships table',
    );
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "social_account_memberships_group_id_account_id_key" ON "social_account_memberships"("group_id", "account_id")', 'memberships unique');
    await run('CREATE INDEX IF NOT EXISTS "social_account_memberships_account_id_idx" ON "social_account_memberships"("account_id")', 'memberships index');
    await run(
      `CREATE TABLE IF NOT EXISTS "social_account_assignees" (
         "id" TEXT PRIMARY KEY,
         "account_id" TEXT NOT NULL REFERENCES "social_accounts"("id") ON DELETE CASCADE,
         "user_id" TEXT NOT NULL,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'social_account_assignees table',
    );
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "social_account_assignees_account_id_user_id_key" ON "social_account_assignees"("account_id", "user_id")', 'assignees unique');
    await run('CREATE INDEX IF NOT EXISTS "social_account_assignees_user_id_idx" ON "social_account_assignees"("user_id")', 'assignees index');
    // phase 2: posts, variants, templates, campaigns. To undo: DROP TABLE "social_post_variants", "social_post_templates",
    // "social_campaigns"; ALTER TABLE "social_posts" DROP COLUMN "mode", ... (the columns below).
    for (const col of [
      `"mode" TEXT NOT NULL DEFAULT 'api'`, '"title" TEXT', `"platforms" TEXT[] NOT NULL DEFAULT '{}'`, '"hashtags" TEXT', '"campaign_id" TEXT', '"project" TEXT',
      '"template_id" TEXT', `"approval_state" TEXT NOT NULL DEFAULT 'draft'`, '"version" INTEGER NOT NULL DEFAULT 1', '"submitted_at" TIMESTAMPTZ', '"approved_at" TIMESTAMPTZ',
    ]) await run(`ALTER TABLE "social_posts" ADD COLUMN IF NOT EXISTS ${col}`, 'social_posts columns');
    await run('CREATE INDEX IF NOT EXISTS "social_posts_mode_approval_state_idx" ON "social_posts"("mode", "approval_state")', 'social_posts index');
    await run(
      `CREATE TABLE IF NOT EXISTS "social_post_variants" (
         "id" TEXT PRIMARY KEY,
         "post_id" TEXT NOT NULL REFERENCES "social_posts"("id") ON DELETE CASCADE,
         "platform" TEXT NOT NULL CHECK ("platform" IN ('facebook','instagram')),
         "account_id" TEXT NOT NULL DEFAULT '',
         "body" TEXT,
         "hashtags" TEXT)`,
      'social_post_variants table',
    );
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "social_post_variants_post_id_platform_account_id_key" ON "social_post_variants"("post_id", "platform", "account_id")', 'variants unique');
    await run(
      `CREATE TABLE IF NOT EXISTS "social_post_templates" (
         "id" TEXT PRIMARY KEY,
         "name" TEXT NOT NULL,
         "body" TEXT NOT NULL DEFAULT '',
         "facebook_body" TEXT,
         "instagram_body" TEXT,
         "hashtags" TEXT,
         "media" JSONB NOT NULL DEFAULT '[]',
         "archived" BOOLEAN NOT NULL DEFAULT false,
         "created_by_id" TEXT NOT NULL,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'social_post_templates table',
    );
    await run(
      `CREATE TABLE IF NOT EXISTS "social_campaigns" (
         "id" TEXT PRIMARY KEY,
         "name" TEXT NOT NULL,
         "project" TEXT,
         "description" TEXT,
         "starts_on" DATE,
         "ends_on" DATE,
         "archived" BOOLEAN NOT NULL DEFAULT false,
         "created_by_id" TEXT NOT NULL,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         CHECK ("ends_on" IS NULL OR "starts_on" IS NULL OR "ends_on" >= "starts_on"))`,
      'social_campaigns table',
    );
    // phase 3: batches, tasks, task events. To undo: DROP TABLE "social_task_events", "social_publishing_tasks", "social_publishing_batches".
    await run(
      `CREATE TABLE IF NOT EXISTS "social_publishing_batches" (
         "id" TEXT PRIMARY KEY,
         "post_id" TEXT NOT NULL REFERENCES "social_posts"("id") ON DELETE CASCADE,
         "post_version" INTEGER NOT NULL,
         "title" TEXT NOT NULL,
         "intended_at" TIMESTAMPTZ,
         "created_by_id" TEXT NOT NULL,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'social_publishing_batches table',
    );
    await run('CREATE INDEX IF NOT EXISTS "social_publishing_batches_post_id_idx" ON "social_publishing_batches"("post_id")', 'batches index');
    await run(
      `CREATE TABLE IF NOT EXISTS "social_publishing_tasks" (
         "id" TEXT PRIMARY KEY,
         "batch_id" TEXT NOT NULL REFERENCES "social_publishing_batches"("id") ON DELETE CASCADE,
         "post_id" TEXT NOT NULL REFERENCES "social_posts"("id") ON DELETE CASCADE,
         "account_id" TEXT NOT NULL REFERENCES "social_accounts"("id"),
         "platform" TEXT NOT NULL,
         "mode" TEXT NOT NULL DEFAULT 'manual' CHECK ("mode" IN ('manual','official')),
         "body" TEXT NOT NULL DEFAULT '',
         "hashtags" TEXT,
         "caption" TEXT NOT NULL DEFAULT '',
         "media" JSONB NOT NULL DEFAULT '[]',
         "intended_at" TIMESTAMPTZ,
         "assignee_id" TEXT,
         "status" TEXT NOT NULL DEFAULT 'ready' CHECK ("status" IN ('ready','in_progress','confirmed','failed','cancelled','queued','published')),
         "error" TEXT,
         "started_at" TIMESTAMPTZ,
         "started_by_id" TEXT,
         "confirmed_at" TIMESTAMPTZ,
         "confirmed_by_id" TEXT,
         "evidence_url" TEXT,
         "evidence_file_id" TEXT,
         "external_id" TEXT,
         "external_url" TEXT,
         "attempts" INTEGER NOT NULL DEFAULT 0,
         "reminded_at" TIMESTAMPTZ,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         -- a person's confirmation is never the same thing as Meta's: only an official task can be 'published'
         CHECK ("status" <> 'published' OR "mode" = 'official'),
         CHECK ("status" <> 'confirmed' OR "mode" = 'manual'))`,
      'social_publishing_tasks table',
    );
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "social_publishing_tasks_batch_id_account_id_key" ON "social_publishing_tasks"("batch_id", "account_id")', 'tasks unique');
    await run('CREATE INDEX IF NOT EXISTS "social_publishing_tasks_assignee_id_status_intended_at_idx" ON "social_publishing_tasks"("assignee_id", "status", "intended_at")', 'tasks index 1');
    await run('CREATE INDEX IF NOT EXISTS "social_publishing_tasks_status_intended_at_idx" ON "social_publishing_tasks"("status", "intended_at")', 'tasks index 2');
    await run('CREATE INDEX IF NOT EXISTS "social_publishing_tasks_account_id_confirmed_at_idx" ON "social_publishing_tasks"("account_id", "confirmed_at")', 'tasks index 3');
    await run(
      `CREATE TABLE IF NOT EXISTS "social_task_events" (
         "id" TEXT PRIMARY KEY,
         "task_id" TEXT NOT NULL REFERENCES "social_publishing_tasks"("id") ON DELETE CASCADE,
         "from_status" TEXT NOT NULL,
         "to_status" TEXT NOT NULL,
         "by_id" TEXT NOT NULL,
         "note" TEXT,
         "at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'social_task_events table',
    );
    await run('CREATE INDEX IF NOT EXISTS "social_task_events_task_id_idx" ON "social_task_events"("task_id")', 'task events index');
    // phase 5: when an official task is tried again. To undo: ALTER TABLE "social_publishing_tasks" DROP COLUMN "next_attempt_at".
    await run('ALTER TABLE "social_publishing_tasks" ADD COLUMN IF NOT EXISTS "next_attempt_at" TIMESTAMPTZ', 'tasks next_attempt_at');
    // security review (2026-11-27): who edited a post's version; an official task's claim. To undo: DROP COLUMN each.
    await run(`ALTER TABLE "social_posts" ADD COLUMN IF NOT EXISTS "editor_ids" TEXT[] NOT NULL DEFAULT '{}'`, 'social_posts editor_ids');
    await run('ALTER TABLE "social_publishing_tasks" ADD COLUMN IF NOT EXISTS "claimed_until" TIMESTAMPTZ', 'tasks claimed_until');
    // phase 4: repeating schedules. To undo: DROP TABLE "social_schedules".
    await run(
      `CREATE TABLE IF NOT EXISTS "social_schedules" (
         "id" TEXT PRIMARY KEY,
         "name" TEXT NOT NULL,
         "template_id" TEXT NOT NULL,
         "weekdays" INTEGER[] NOT NULL DEFAULT '{}',
         "time" TEXT NOT NULL CHECK ("time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
         "assignee_id" TEXT NOT NULL,
         "campaign_id" TEXT,
         "active" BOOLEAN NOT NULL DEFAULT true,
         "last_run_on" TEXT,
         "created_by_id" TEXT NOT NULL,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'social_schedules table',
    );
    this.logger.log('Social Center account tables ready');
  }

  private async ensureWaMessages() {
    await this.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "wa_messages" (
         "id" TEXT PRIMARY KEY,
         "wamid" TEXT NOT NULL,
         "phone_number_id" TEXT NOT NULL,
         "wa_id" TEXT NOT NULL,
         "direction" TEXT NOT NULL,
         "type" TEXT NOT NULL,
         "text" TEXT,
         "sent_at" TIMESTAMPTZ NOT NULL,
         "status" TEXT,
         "customer_lead_id" TEXT,
         "sent_by_id" TEXT,
         "raw" JSONB,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
    ).catch((e) => this.logger.warn(`wa_messages table: ${(e as Error).message}`));
    await this.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS "wa_messages_wamid_key" ON "wa_messages"("wamid")').catch(() => undefined);
    await this.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "wa_messages_wa_id_sent_at_idx" ON "wa_messages"("wa_id", "sent_at")').catch(() => undefined);
    await this.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "wa_messages_customer_lead_id_idx" ON "wa_messages"("customer_lead_id")').catch(() => undefined);
    this.logger.log('WhatsApp messages table ready');
  }

  /**
   * Unified Inbox (owner, 2026-12-08): six new tables. No existing table is changed or read here.
   * Additive only. To undo: DROP TABLE "inbox_cards", "inbox_pipelines", "inbox_task_links",
   * "inbox_files", "inbox_messages", "inbox_conversations";
   */
  private async ensureInbox() {
    const run = (sql: string, what: string) => this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`${what}: ${(e as Error).message}`));
    await run(
      `CREATE TABLE IF NOT EXISTS "inbox_conversations" (
         "id" TEXT PRIMARY KEY,
         "channel" TEXT NOT NULL,
         "account_id" TEXT NOT NULL,
         "contact_id" TEXT NOT NULL,
         "name" TEXT,
         "picture_url" TEXT,
         "contact_type" TEXT NOT NULL DEFAULT 'unknown',
         "customer_lead_id" TEXT,
         "agency_id" TEXT,
         "employee_id" TEXT,
         "assignee_id" TEXT,
         "status" TEXT NOT NULL DEFAULT 'open',
         "resolved_at" TIMESTAMPTZ,
         "resolved_by_id" TEXT,
         "reopened_at" TIMESTAMPTZ,
         "follow_up_at" TIMESTAMPTZ,
         "labels" TEXT[] NOT NULL DEFAULT '{}',
         "blocked_at" TIMESTAMPTZ,
         "deleted_at" TIMESTAMPTZ,
         "last_at" TIMESTAMPTZ NOT NULL,
         "last_in_at" TIMESTAMPTZ,
         "last_text" TEXT,
         "last_direction" TEXT NOT NULL DEFAULT 'in',
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'inbox_conversations table',
    );
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "inbox_conversations_channel_account_id_contact_id_key" ON "inbox_conversations"("channel","account_id","contact_id")', 'inbox_conversations key');
    await run('CREATE INDEX IF NOT EXISTS "inbox_conversations_last_at_idx" ON "inbox_conversations"("last_at")', 'inbox_conversations last_at');
    await run('CREATE INDEX IF NOT EXISTS "inbox_conversations_customer_lead_id_idx" ON "inbox_conversations"("customer_lead_id")', 'inbox_conversations customer');
    await run('CREATE INDEX IF NOT EXISTS "inbox_conversations_assignee_id_idx" ON "inbox_conversations"("assignee_id")', 'inbox_conversations assignee');
    await run(
      `CREATE TABLE IF NOT EXISTS "inbox_messages" (
         "id" TEXT PRIMARY KEY,
         "conversation_id" TEXT NOT NULL,
         "external_id" TEXT,
         "direction" TEXT NOT NULL,
         "type" TEXT NOT NULL DEFAULT 'text',
         "text" TEXT,
         "sent_at" TIMESTAMPTZ NOT NULL,
         "status" TEXT,
         "sent_by_id" TEXT,
         "raw" JSONB,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'inbox_messages table',
    );
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "inbox_messages_external_id_key" ON "inbox_messages"("external_id")', 'inbox_messages key');
    await run('CREATE INDEX IF NOT EXISTS "inbox_messages_conversation_id_sent_at_idx" ON "inbox_messages"("conversation_id","sent_at")', 'inbox_messages conversation');
    await run(
      `CREATE TABLE IF NOT EXISTS "inbox_files" (
         "message_id" TEXT PRIMARY KEY,
         "path" TEXT NOT NULL,
         "mime" TEXT NOT NULL,
         "name" TEXT,
         "size" INTEGER,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'inbox_files table',
    );
    await run(
      `CREATE TABLE IF NOT EXISTS "inbox_task_links" (
         "id" TEXT PRIMARY KEY,
         "task_id" TEXT NOT NULL,
         "conversation_id" TEXT NOT NULL,
         "message_id" TEXT,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'inbox_task_links table',
    );
    await run('CREATE INDEX IF NOT EXISTS "inbox_task_links_conversation_id_idx" ON "inbox_task_links"("conversation_id")', 'inbox_task_links conversation');
    await run('CREATE INDEX IF NOT EXISTS "inbox_task_links_task_id_idx" ON "inbox_task_links"("task_id")', 'inbox_task_links task');
    await run(
      `CREATE TABLE IF NOT EXISTS "inbox_pipelines" (
         "id" TEXT PRIMARY KEY,
         "name" TEXT NOT NULL,
         "stages" JSONB NOT NULL,
         "created_by_id" TEXT,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'inbox_pipelines table',
    );
    await run(
      `CREATE TABLE IF NOT EXISTS "inbox_cards" (
         "id" TEXT PRIMARY KEY,
         "pipeline_id" TEXT NOT NULL,
         "subject_key" TEXT NOT NULL,
         "customer_lead_id" TEXT,
         "conversation_id" TEXT,
         "stage_id" TEXT NOT NULL,
         "stage_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "created_by_id" TEXT,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'inbox_cards table',
    );
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "inbox_cards_pipeline_id_subject_key_key" ON "inbox_cards"("pipeline_id","subject_key")', 'inbox_cards key');
    this.logger.log('Unified Inbox tables ready');
  }

  /**
   * LINE official accounts in the Unified Inbox, and LINE groups (owner, 2026-12-10). Two new tables
   * and four nullable columns, so no existing row changes. Additive only. To undo:
   * DROP TABLE "line_profiles", "line_accounts"; ALTER TABLE "inbox_conversations" DROP COLUMN "group_kind",
   * DROP COLUMN "left_at"; ALTER TABLE "inbox_messages" DROP COLUMN "sender_id", DROP COLUMN "sender_name";
   */
  private async ensureLineAccounts() {
    const run = (sql: string, what: string) => this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`${what}: ${(e as Error).message}`));
    await run(
      `CREATE TABLE IF NOT EXISTS "line_accounts" (
         "id" TEXT PRIMARY KEY,
         "name" TEXT NOT NULL,
         "section" TEXT NOT NULL DEFAULT 'other',
         "building" TEXT,
         "channel_id" TEXT,
         "bot_user_id" TEXT,
         "bot_name" TEXT,
         "basic_id" TEXT,
         "picture_url" TEXT,
         "secret_cipher" TEXT,
         "token_cipher" TEXT,
         "enabled" BOOLEAN NOT NULL DEFAULT false,
         "last_checked_at" TIMESTAMPTZ,
         "last_check_ok" BOOLEAN,
         "last_check_message" TEXT,
         "last_event_at" TIMESTAMPTZ,
         "created_by_id" TEXT,
         "updated_by_id" TEXT,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      'line_accounts table',
    );
    await run(
      `CREATE TABLE IF NOT EXISTS "line_profiles" (
         "account_id" TEXT NOT NULL,
         "user_id" TEXT NOT NULL,
         "display_name" TEXT,
         "picture_url" TEXT,
         "fetched_at" TIMESTAMPTZ NOT NULL,
         PRIMARY KEY ("account_id", "user_id"))`,
      'line_profiles table',
    );
    await run('ALTER TABLE "inbox_conversations" ADD COLUMN IF NOT EXISTS "group_kind" TEXT', 'inbox_conversations group_kind');
    await run('ALTER TABLE "inbox_conversations" ADD COLUMN IF NOT EXISTS "left_at" TIMESTAMPTZ', 'inbox_conversations left_at');
    await run('ALTER TABLE "inbox_messages" ADD COLUMN IF NOT EXISTS "sender_id" TEXT', 'inbox_messages sender_id');
    await run('ALTER TABLE "inbox_messages" ADD COLUMN IF NOT EXISTS "sender_name" TEXT', 'inbox_messages sender_name');
    this.logger.log('LINE accounts tables ready');
  }

  private async ensureMetaAdInsights() {
    await this.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "meta_ad_insights" (
         "id" TEXT PRIMARY KEY,
         "account" TEXT NOT NULL,
         "account_id" TEXT NOT NULL,
         "level" TEXT NOT NULL,
         "date" TEXT NOT NULL,
         "campaign_id" TEXT NOT NULL,
         "campaign" TEXT NOT NULL,
         "ad_id" TEXT NOT NULL DEFAULT '',
         "ad" TEXT NOT NULL DEFAULT '',
         "adset" TEXT NOT NULL DEFAULT '',
         "status" TEXT NOT NULL DEFAULT '',
         "result_type" TEXT NOT NULL DEFAULT '',
         "spend" DECIMAL(14,2) NOT NULL DEFAULT 0,
         "impressions" INTEGER NOT NULL DEFAULT 0,
         "reach" INTEGER NOT NULL DEFAULT 0,
         "clicks" INTEGER NOT NULL DEFAULT 0,
         "link_clicks" INTEGER NOT NULL DEFAULT 0,
         "results" INTEGER NOT NULL DEFAULT 0,
         "leads" INTEGER NOT NULL DEFAULT 0,
         "synced_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
    ).catch((e) => this.logger.warn(`meta_ad_insights table: ${(e as Error).message}`));
    // the sync upserts on this, so a re-run of the same day replaces rather than duplicates
    await this.$executeRawUnsafe(
      `CREATE UNIQUE INDEX IF NOT EXISTS "meta_ad_insights_row_key"
         ON "meta_ad_insights"("level","account_id","date","campaign_id","ad_id")`,
    ).catch(() => undefined);
    await this.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "meta_ad_insights_date_idx" ON "meta_ad_insights"("date")').catch(() => undefined);
    await this.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "meta_ad_insights_account_date_idx" ON "meta_ad_insights"("account","date")').catch(() => undefined);
    this.logger.log('Meta ad insights table ready');
  }

  /**
   * The daily data-property warning (owner, 2026-12-10): one new table, one row per person per
   * Asia/Bangkok day. No existing table is changed or read. Additive only.
   * To undo: DROP TABLE "data_notice_acceptances";
   *
   * Run near the start of the boot because the web asks about it on every page load. "ready" is
   * logged only when every statement worked: without the unique key a second press would add a
   * second row instead of keeping the first.
   */
  private async ensureDataNoticeAcceptances() {
    const failed: string[] = [];
    const run = (sql: string, what: string) => this.$executeRawUnsafe(sql).catch((e) => {
      failed.push(what);
      this.logger.warn(`${what}: ${(e as Error).message}`);
    });
    await run(
      `CREATE TABLE IF NOT EXISTS "data_notice_acceptances" (
         "id" TEXT PRIMARY KEY,
         "user_id" TEXT NOT NULL,
         "notice_date" DATE NOT NULL,
         "accepted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
         "ip_address" TEXT,
         "user_agent" TEXT,
         "notice_version" TEXT,
         "viewed_as_user_id" TEXT)`,
      'data_notice_acceptances table',
    );
    await run(
      'CREATE UNIQUE INDEX IF NOT EXISTS "data_notice_acceptances_user_id_notice_date_key" ON "data_notice_acceptances"("user_id","notice_date")',
      'data_notice_acceptances key',
    );
    await run(
      'CREATE INDEX IF NOT EXISTS "data_notice_acceptances_notice_date_idx" ON "data_notice_acceptances"("notice_date")',
      'data_notice_acceptances date index',
    );
    if (failed.length) this.logger.warn(`Data notice table NOT ready: ${failed.join(', ')} failed`);
    else this.logger.log('Data notice table ready');
  }

  /**
   * Read the catalog, then run applyPendingMigrations() with the skipping client as `this`.
   * STARTUP_SKIP_APPLIED=off, or a catalog that cannot be read, gives a client that skips nothing.
   */
  private async runStartupSteps() {
    const skipper = await loadSkipper(this, this.logger);
    try {
      await this.applyPendingMigrations.call(skippingClient(this, skipper));
    } finally {
      if (skipper) this.logger.log(skipper.summary());
    }
  }

  /**
   * Every start-up database step, in order.
   *
   * The steps run through a client that skips what the database already has (owner, 2027-01-01). On
   * the first call, `this` is the service itself, and runStartupSteps() reads the catalog once and
   * calls this method again with the skipping client as `this`. A statement then runs unless it only
   * creates something that is already there. See startup-skip.ts for exactly which statements may be
   * skipped, and why a fresh database still runs every one.
   */
  private async applyPendingMigrations() {
    if (!isSkippingClient(this)) return this.runStartupSteps();
    // Events module (CEMS): additive-only, and ONLY when explicitly enabled — production is untouched until then.
    if (process.env.EVENTS_ENABLED === '1') await applyEventsMigrations(this);

    // Idempotent: creates broadcast tables if they don't exist yet.
    // Uses the shared connection pool (POOL_SIZE connections).

    // Extensions first — anything that wants a vector column needs the type to exist already.
    await this.enablePgvector();
    await this.ensureDataNoticeAcceptances(); // read on every page load of the web app
    await this.ensureMetaAdInsights();
    await this.ensureIntegrationConnections();
    await this.ensureZohoActivities();
    await this.ensureOnlineSaleColumns();
    await this.ensureMetaAssets();
    await this.ensureMetaAdObjects();
    await this.ensureMetaLeadEvents();
    await this.ensureMetaLeadReads();
    await this.ensureWaMessages();
    await this.ensureInbox();
    await this.ensureLineAccounts();
    await this.ensureMarketingPlan();
    await this.ensureMaterialsRequisition();
    await this.ensureAppSettings();

    // เพิ่มตำแหน่งงานใหม่เข้า enum EmployeePosition (management hierarchy)
    // System Role ชุดใหม่ — เพิ่มคู่กับของเดิม แล้วค่อยย้ายทีละกลุ่ม
    for (const val of ['staff', 'read_only', 'agency_user']) {
      await this.$executeRawUnsafe(
        `ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS '${val}'`,
      ).catch(() => {});
    }

    for (const val of ['agency_support', 'agency_support_manager', 'businessman']) {
      await this.$executeRawUnsafe(
        `ALTER TYPE "EmployeePosition" ADD VALUE IF NOT EXISTS '${val}'`,
      ).catch(() => {});
    }

    // Focus list flag + Onboarding + Projects
    await this.$executeRawUnsafe(
      `ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "is_focus" BOOLEAN NOT NULL DEFAULT false`,
    ).catch(() => {});
    // Which units a deal is for (owner, 2026-11-17). Picking is not exclusive - the exclusive
    // hold stays on `units.booking_id`, and deals/unit-link.rules.ts says why the two are apart.
    // Empty array rather than NULL so every read gets a list and no caller has to guess.
    await this.$executeRawUnsafe(
      `ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "unit_ids" TEXT[] NOT NULL DEFAULT '{}'`,
    ).catch(() => {});
    // Conversation on a task (owner, 2026-11-17). Nothing on a task could carry a sentence from
    // one person to another before this - only a rejection reason and one manager comment.
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "task_comments" (
        "id" TEXT NOT NULL,
        "task_id" TEXT NOT NULL,
        "author_id" TEXT NOT NULL,
        "body" TEXT NOT NULL,
        "reminder" BOOLEAN NOT NULL DEFAULT false,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "task_comments_pkey" PRIMARY KEY ("id")
      )`).catch(() => {});
    await this.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "task_comments_task_id_created_at_idx" ON "task_comments"("task_id","created_at")`,
    ).catch(() => {});
    // A task's time of day and whether its people were rung at it (owner, 2026-12-05). Additive.
    await this.$executeRawUnsafe(`ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "due_time" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "time_reminded_at" TIMESTAMP(3)`).catch(() => {});
    // People named with @ in a task comment (owner, 2026-12-05). Additive, empty for every old row.
    await this.$executeRawUnsafe(
      `ALTER TABLE "task_comments" ADD COLUMN IF NOT EXISTS "mention_ids" TEXT[] NOT NULL DEFAULT '{}'`,
    ).catch(() => {});
    await this.$executeRawUnsafe(
      `ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "location_link" TEXT`,
    ).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_onboardings" (
        "id" TEXT NOT NULL,
        "agency_id" TEXT NOT NULL,
        "employee_id" TEXT,
        "status" TEXT NOT NULL DEFAULT 'open',
        "items" JSONB NOT NULL,
        "created_by_id" TEXT,
        "completed_at" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "agency_onboardings_pkey" PRIMARY KEY ("id")
      )
    `);
    await this.$executeRawUnsafe(
      `CREATE UNIQUE INDEX IF NOT EXISTS "agency_onboardings_agency_id_key" ON "agency_onboardings"("agency_id")`,
    ).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "projects" (
        "id" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "name_th" TEXT,
        "location" TEXT,
        "developer" TEXT DEFAULT 'GTG',
        "status" TEXT NOT NULL DEFAULT 'active',
        "price_range" TEXT,
        "marketing_link" TEXT,
        "photo_link" TEXT,
        "brochure_link" TEXT,
        "pitch" TEXT,
        "sort_order" INTEGER NOT NULL DEFAULT 0,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
      )
    `);
    // Project media & sale-doc columns (docx: floor plans/bank account/draft contract/facilities)
    for (const col of [
      'video_link', 'virtual_tour_link', 'floor_plan_link', 'unit_plan_link', 'map_link',
      'webpage_link', 'draft_contract_link', 'bank_account', 'payment_plan', 'facilities',
    ]) {
      await this.$executeRawUnsafe(`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "${col}" TEXT`).catch(() => {});
    }

    // Agency Activity Matrix — ตาราง matrix กิจกรรม agency (P/C/V/U/B) + GPS/รูป
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_activity_marks" (
        "id" TEXT NOT NULL,
        "agency_id" TEXT NOT NULL,
        "employee_id" TEXT NOT NULL,
        "date" DATE NOT NULL,
        "activity_type" TEXT NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'done',
        "note" TEXT,
        "reason" TEXT,
        "customer_name" TEXT,
        "latitude" DOUBLE PRECISION,
        "longitude" DOUBLE PRECISION,
        "photo_url" TEXT,
        "substitute_for_id" TEXT,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "agency_activity_marks_pkey" PRIMARY KEY ("id")
      )
    `);
    await this.$executeRawUnsafe(
      `CREATE UNIQUE INDEX IF NOT EXISTS "agency_activity_marks_uniq" ON "agency_activity_marks"("agency_id","employee_id","date","activity_type")`,
    ).catch(() => {});
    await this.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "agency_activity_marks_emp_date" ON "agency_activity_marks"("employee_id","date")`,
    ).catch(() => {});

    // ── Sales Module Phase 1 (#1 Meeting Log, #2 Task, #3 Capacity) ──
    await this.$executeRawUnsafe(`ALTER TYPE "TaskStatus" ADD VALUE IF NOT EXISTS 'cancelled'`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "agency_activity_marks" ADD COLUMN IF NOT EXISTS "tags" TEXT[] NOT NULL DEFAULT '{}'`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "title" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "first_name" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "last_name" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "company_name" TEXT`).catch(() => {});
    // Conversation Log (+ version history)
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "conversation_logs" (
        "id" TEXT NOT NULL,
        "visit_plan_id" TEXT,
        "agency_id" TEXT,
        "customer_lead_id" TEXT,
        "author_id" TEXT NOT NULL,
        "topic" TEXT,
        "details" TEXT,
        "customer_needs" TEXT,
        "result" TEXT,
        "next_action" TEXT,
        "next_visit_date" DATE,
        "attachments" JSONB NOT NULL DEFAULT '[]',
        "edit_count" INTEGER NOT NULL DEFAULT 0,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "conversation_logs_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "conversation_logs_visit_plan_id" ON "conversation_logs"("visit_plan_id")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "conversation_logs_agency_id" ON "conversation_logs"("agency_id")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "conversation_logs_customer_lead_id" ON "conversation_logs"("customer_lead_id")`).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "conversation_log_versions" (
        "id" TEXT NOT NULL,
        "log_id" TEXT NOT NULL,
        "editor_id" TEXT,
        "version" INTEGER NOT NULL,
        "snapshot" JSONB NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "conversation_log_versions_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "conversation_log_versions_log_id_version" ON "conversation_log_versions"("log_id","version")`).catch(() => {});
    // Activity Conversation — version control for Agency Matrix Call/LINE (row per version)
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "activity_conversations" (
        "id" TEXT NOT NULL,
        "activity_id" TEXT NOT NULL,
        "agency_id" TEXT,
        "sales_id" TEXT,
        "version" INTEGER NOT NULL,
        "parent_version" INTEGER,
        "conversation" TEXT NOT NULL,
        "status" TEXT,
        "is_current" BOOLEAN NOT NULL DEFAULT true,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "activity_conversations_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "activity_conversations_activity_version" ON "activity_conversations"("activity_id","version")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "activity_conversations_agency" ON "activity_conversations"("agency_id")`).catch(() => {});
    // Plan-adherence escalation tracking
    // New roles: HR / Marketing (IT = super_admin). ALTER TYPE must run outside a transaction.
    await this.$executeRawUnsafe(`ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'hr'`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'marketing'`).catch(() => {});
    // Task: ระดับความสำคัญ 4 ระดับ (urgent / high=Priority / medium=Regular / follow_up) + งานที่หลายคนรับผิดชอบร่วม
    await this.$executeRawUnsafe(`ALTER TYPE "TaskPriority" ADD VALUE IF NOT EXISTS 'urgent'`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TYPE "TaskPriority" ADD VALUE IF NOT EXISTS 'follow_up'`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "assignee_ids" TEXT[] NOT NULL DEFAULT '{}'`).catch(() => {});
    // งานเดิมมีเจ้าของคนเดียว — เติมเข้า assignee_ids ให้ตัวกรอง "งานของฉัน" เห็นครบทั้งเก่าและใหม่
    await this.$executeRawUnsafe(
      `UPDATE "tasks" SET "assignee_ids" = ARRAY["assigned_to_id"] WHERE cardinality("assignee_ids") = 0`,
    ).catch(() => {});
    // Workflow: หลายคนร่วมทำ workflow เดียวกัน
    await this.$executeRawUnsafe(`ALTER TABLE "workflow_instances" ADD COLUMN IF NOT EXISTS "assignee_ids" TEXT[] NOT NULL DEFAULT '{}'`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "workflow_instances" ADD COLUMN IF NOT EXISTS "steps" JSONB NOT NULL DEFAULT '[]'`).catch(() => {});
    // Workflow: the agency taking part (2026-11-18). NULL on older rows — they read it from the previous step's task.
    await this.$executeRawUnsafe(`ALTER TABLE "workflow_instances" ADD COLUMN IF NOT EXISTS "agency_id" TEXT`).catch(() => {});
    // Promotion — ช่วงโปรฯ (start/end) แยกจากช่วงประกาศ (publish/expired)
    await this.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "promotions" (
      "id" TEXT NOT NULL,
      "title" TEXT NOT NULL,
      "promo_code" TEXT,
      "category" TEXT NOT NULL,
      "description" TEXT,
      "cover_image" TEXT,
      "attachments" JSONB NOT NULL DEFAULT '[]',
      "link_url" TEXT,
      "project_ids" TEXT[] DEFAULT '{}',
      "discount" TEXT,
      "free_gifts" TEXT,
      "eligible_customers" TEXT,
      "terms" TEXT,
      "start_date" DATE NOT NULL,
      "end_date" DATE NOT NULL,
      "publish_at" TIMESTAMP(3),
      "expired_at" TIMESTAMP(3),
      "published_at" TIMESTAMP(3),
      "audience_type" TEXT NOT NULL DEFAULT 'all',
      "audience_roles" TEXT[] DEFAULT '{}',
      "audience_team_ids" TEXT[] DEFAULT '{}',
      "audience_user_ids" TEXT[] DEFAULT '{}',
      "priority" TEXT NOT NULL DEFAULT 'normal',
      "status" TEXT NOT NULL DEFAULT 'draft',
      "is_pinned" BOOLEAN NOT NULL DEFAULT false,
      "reminders_sent" TEXT[] DEFAULT '{}',
      "author_id" TEXT NOT NULL,
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "promotions_pkey" PRIMARY KEY ("id")
    )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "promotions_status_dates_idx" ON "promotions"("status", "start_date", "end_date")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "promotions_category_idx" ON "promotions"("category")`).catch(() => {});
    // end_date optional = "until further notice"; + extra free-text content fields
    await this.$executeRawUnsafe(`ALTER TABLE "promotions" ALTER COLUMN "end_date" DROP NOT NULL`).catch(() => {});
    for (const col of ['promo_period_conditions', 'promo_details', 'payment_terms', 'price_inclusions', 'selling_points', 'key_message', 'sales_script', 'artwork_copy', 'disclaimer']) {
      await this.$executeRawUnsafe(`ALTER TABLE "promotions" ADD COLUMN IF NOT EXISTS "${col}" TEXT`).catch(() => {});
    }
    // Cash Bonus (component of the promotion)
    await this.$executeRawUnsafe(`ALTER TABLE "promotions" ADD COLUMN IF NOT EXISTS "cash_bonus_enabled" BOOLEAN NOT NULL DEFAULT false`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "promotions" ADD COLUMN IF NOT EXISTS "cash_bonus_amount" DOUBLE PRECISION`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "promotions" ADD COLUMN IF NOT EXISTS "cash_bonus_valid_from" DATE`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "promotions" ADD COLUMN IF NOT EXISTS "cash_bonus_valid_until" DATE`).catch(() => {});
    for (const col of ['cash_bonus_currency', 'cash_bonus_condition', 'cash_bonus_description', 'cash_bonus_units', 'cash_bonus_customer_type', 'cash_bonus_notes']) {
      await this.$executeRawUnsafe(`ALTER TABLE "promotions" ADD COLUMN IF NOT EXISTS "${col}" TEXT`).catch(() => {});
    }
    await this.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "promotion_reads" (
      "id" TEXT NOT NULL,
      "promotion_id" TEXT NOT NULL,
      "user_id" TEXT NOT NULL,
      "read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "promotion_reads_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "promotion_reads_promotion_fk" FOREIGN KEY ("promotion_id") REFERENCES "promotions"("id") ON DELETE CASCADE
    )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "promotion_reads_unique" ON "promotion_reads"("promotion_id", "user_id")`).catch(() => {});
    this.logger.log('Promotion tables ready');
    // Rules & Regulations — การรับทราบผูกกับเวอร์ชัน ไม่ใช่ตัวเอกสาร
    await this.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "regulations" (
      "id" TEXT NOT NULL,
      "title" TEXT NOT NULL,
      "doc_number" TEXT,
      "category" TEXT NOT NULL,
      "description" TEXT,
      "audience_type" TEXT NOT NULL DEFAULT 'all',
      "audience_roles" TEXT[] DEFAULT '{}',
      "audience_team_ids" TEXT[] DEFAULT '{}',
      "audience_user_ids" TEXT[] DEFAULT '{}',
      "is_active" BOOLEAN NOT NULL DEFAULT true,
      "author_id" TEXT NOT NULL,
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "regulations_pkey" PRIMARY KEY ("id")
    )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "regulations_category_idx" ON "regulations"("category")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "regulation_versions" (
      "id" TEXT NOT NULL,
      "regulation_id" TEXT NOT NULL,
      "version" INTEGER NOT NULL,
      "content" TEXT,
      "attachments" JSONB NOT NULL DEFAULT '[]',
      "effective_date" DATE NOT NULL,
      "expiry_date" DATE,
      "change_note" TEXT,
      "status" TEXT NOT NULL DEFAULT 'draft',
      "published_at" TIMESTAMP(3),
      "author_id" TEXT NOT NULL,
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "regulation_versions_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "regulation_versions_reg_fk" FOREIGN KEY ("regulation_id") REFERENCES "regulations"("id") ON DELETE CASCADE
    )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "regulation_versions_unique" ON "regulation_versions"("regulation_id", "version")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "regulation_versions_status_idx" ON "regulation_versions"("status")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "regulation_acks" (
      "id" TEXT NOT NULL,
      "version_id" TEXT NOT NULL,
      "user_id" TEXT NOT NULL,
      "read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "acked_at" TIMESTAMP(3),
      "ip_address" TEXT,
      "device" TEXT,
      "reminders_sent" TEXT[] DEFAULT '{}',
      CONSTRAINT "regulation_acks_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "regulation_acks_ver_fk" FOREIGN KEY ("version_id") REFERENCES "regulation_versions"("id") ON DELETE CASCADE
    )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "regulation_acks_unique" ON "regulation_acks"("version_id", "user_id")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "regulation_acks_user_idx" ON "regulation_acks"("user_id")`).catch(() => {});
    this.logger.log('Regulation tables ready');
    // AgencyStaff — พนักงานในออฟฟิศ agency (ลาออกแล้ว mark isActive=false เก็บเป็น ex-staff)
    await this.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "agency_staff" (
      "id" TEXT NOT NULL,
      "agency_id" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "position" TEXT,
      "phone" TEXT,
      "email" TEXT,
      "line_id" TEXT,
      "photo_url" TEXT,
      "sold_for_us" BOOLEAN NOT NULL DEFAULT false,
      "note" TEXT,
      "is_active" BOOLEAN NOT NULL DEFAULT true,
      "left_at" TIMESTAMP(3),
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "agency_staff_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "agency_staff_agency_fk" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE
    )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "agency_staff_agency_idx" ON "agency_staff"("agency_id")`).catch(() => {});
    this.logger.log('AgencyStaff table ready');
    // AgencyNote — notes on an agency's page (additive; shown in red)
    await this.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "agency_notes" (
      "id" TEXT NOT NULL,
      "agency_id" TEXT NOT NULL,
      "body" TEXT NOT NULL,
      "created_by_id" TEXT,
      "created_by_name" TEXT,
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "agency_notes_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "agency_notes_agency_fk" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE
    )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "agency_notes_agency_idx" ON "agency_notes"("agency_id","created_at")`).catch(() => {});
    // ApprovalRequest — คำขออนุมัติ custom + tag ผู้อนุมัติ
    await this.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "approval_requests" (
      "id" TEXT NOT NULL,
      "title" TEXT NOT NULL,
      "detail" TEXT,
      "category" TEXT,
      "requester_id" TEXT NOT NULL,
      "approver_id" TEXT NOT NULL,
      "status" TEXT NOT NULL DEFAULT 'pending',
      "decision_note" TEXT,
      "decided_at" TIMESTAMP(3),
      "attachments" JSONB NOT NULL DEFAULT '[]',
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id")
    )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "approval_requests_approver_idx" ON "approval_requests"("approver_id", "status")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "approval_requests_requester_idx" ON "approval_requests"("requester_id")`).catch(() => {});
    // People tagged on a request (2026-11-18). Additive, with a default: rows written before it
    // read as "nobody tagged", and the previous build ignores the column.
    await this.$executeRawUnsafe(`ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "cc_user_ids" TEXT[] NOT NULL DEFAULT '{}'`)
      .catch((e) => this.logger.warn(`approval_requests.cc_user_ids: ${(e as Error).message}`));
    this.logger.log('ApprovalRequest table ready');
    await this.$executeRawUnsafe(
      `UPDATE "workflow_instances" SET "assignee_ids" = ARRAY["assigned_to_id"]
       WHERE cardinality("assignee_ids") = 0 AND "assigned_to_id" IS NOT NULL`,
    ).catch(() => {});
    // Guided workflow fields
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "checklist" JSONB NOT NULL DEFAULT '{}'`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "outcome" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "next_action_type" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "next_action_at" TIMESTAMP(3)`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "step_updated_at" TIMESTAMP(3)`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "stuck_reminded_at" TIMESTAMP(3)`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "workflow_template" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "workflow_steps" JSONB NOT NULL DEFAULT '{}'`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "conversation_logs" ADD COLUMN IF NOT EXISTS "pain_point" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "conversation_logs" ADD COLUMN IF NOT EXISTS "competitor" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "conversation_logs" ADD COLUMN IF NOT EXISTS "interest_level" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "reminder_sent_at" TIMESTAMP(3)`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "escalated_at" TIMESTAMP(3)`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "escalation_notified_at" TIMESTAMP(3)`).catch(() => {});
    // #visit-agency-redesign / #call-text-redesign — production schema-sync for the six columns added
    // by the Visit Agency (routine_visit) + Call / Text (call_appointment) work. Matches schema.prisma:
    // visit_plans.purpose is `String[] @default([])` → TEXT[] NOT NULL DEFAULT '{}' (this project's
    // array convention, e.g. agency_activity_marks.tags); the other four are nullable String? → TEXT.
    // Mirrors prisma/migrations/20260813150000 & 20260813170000. Idempotent (ADD COLUMN IF NOT EXISTS)
    // so an already-correct DB and repeated startups are no-ops; existing data/columns are untouched.
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "purpose" TEXT[] NOT NULL DEFAULT '{}'`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "checkin_skipped_reason" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "communication_type" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "communication_platform" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "communication_platform_other" TEXT`).catch(() => {});
    // Call or text chosen at plan time (owner, 2026-11-30). Nullable, no default: an old plan has no
    // intention on record and must keep reading "Call / Text", not be back-filled with a guess.
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "planned_communication_type" TEXT`).catch(() => {});
    // Request Help module
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "help_requests" (
        "id" TEXT NOT NULL,
        "request_no" TEXT NOT NULL,
        "requester_id" TEXT NOT NULL,
        "category" TEXT NOT NULL,
        "priority" TEXT NOT NULL DEFAULT 'normal',
        "recipient_type" TEXT NOT NULL,
        "recipient_role" TEXT,
        "recipient_team_id" TEXT,
        "recipient_user_id" TEXT,
        "subject" TEXT NOT NULL,
        "description" TEXT,
        "agency_id" TEXT,
        "customer_lead_id" TEXT,
        "appointment_id" TEXT,
        "visit_plan_id" TEXT,
        "booking_id" TEXT,
        "status" TEXT NOT NULL DEFAULT 'pending',
        "accepted_by_id" TEXT,
        "accepted_at" TIMESTAMP(3),
        "completed_at" TIMESTAMP(3),
        "reject_reason" TEXT,
        "sla_due_at" TIMESTAMP(3),
        "reminded_at" TIMESTAMP(3),
        "escalated_at" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "help_requests_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "help_requests_request_no_key" ON "help_requests"("request_no")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "help_requests_status_priority" ON "help_requests"("status","priority")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "help_requests_requester" ON "help_requests"("requester_id")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "help_requests_agency" ON "help_requests"("agency_id")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "help_requests_recipient_user" ON "help_requests"("recipient_user_id")`).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "help_request_events" (
        "id" TEXT NOT NULL,
        "request_id" TEXT NOT NULL,
        "actor_id" TEXT,
        "type" TEXT NOT NULL,
        "message" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "help_request_events_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "help_request_events_req" ON "help_request_events"("request_id","created_at")`).catch(() => {});
    // Announcement / News Feed
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "announcements" (
        "id" TEXT NOT NULL,
        "title" TEXT NOT NULL,
        "category" TEXT NOT NULL,
        "summary" TEXT,
        "content" TEXT,
        "cover_image" TEXT,
        "attachments" JSONB NOT NULL DEFAULT '[]',
        "link_url" TEXT,
        "audience_type" TEXT NOT NULL DEFAULT 'all',
        "audience_roles" TEXT[] NOT NULL DEFAULT '{}',
        "audience_team_ids" TEXT[] NOT NULL DEFAULT '{}',
        "audience_user_ids" TEXT[] NOT NULL DEFAULT '{}',
        "priority" TEXT NOT NULL DEFAULT 'normal',
        "require_ack" BOOLEAN NOT NULL DEFAULT false,
        "is_pinned" BOOLEAN NOT NULL DEFAULT false,
        "status" TEXT NOT NULL DEFAULT 'draft',
        "publish_at" TIMESTAMP(3),
        "expired_at" TIMESTAMP(3),
        "published_at" TIMESTAMP(3),
        "author_id" TEXT NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "announcements_status_publish" ON "announcements"("status","publish_at")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "announcements_category" ON "announcements"("category")`).catch(() => {});
    // Editing a published announcement (2026-11-30): when it was last edited and by whom.
    await this.$executeRawUnsafe(`ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "edited_at" TIMESTAMP(3)`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "edited_by_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "announcement_reads" (
        "id" TEXT NOT NULL,
        "announcement_id" TEXT NOT NULL,
        "user_id" TEXT NOT NULL,
        "read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "acknowledged_at" TIMESTAMP(3),
        CONSTRAINT "announcement_reads_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "announcement_reads_uniq" ON "announcement_reads"("announcement_id","user_id")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "announcement_reads_user" ON "announcement_reads"("user_id")`).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "announcement_interactions" (
        "id" TEXT NOT NULL,
        "announcement_id" TEXT NOT NULL,
        "user_id" TEXT NOT NULL,
        "kind" TEXT NOT NULL,
        "message" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "announcement_interactions_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "announcement_interactions_ann_kind" ON "announcement_interactions"("announcement_id","kind")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "announcement_interactions_user_kind" ON "announcement_interactions"("user_id","kind")`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "reason" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "carry_count" INTEGER NOT NULL DEFAULT 0`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "capacity" INTEGER NOT NULL DEFAULT 100`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "meeting_reports" ADD COLUMN IF NOT EXISTS "purpose" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "meeting_reports" ADD COLUMN IF NOT EXISTS "attendees" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "meeting_reports" ADD COLUMN IF NOT EXISTS "result" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "meeting_reports" ADD COLUMN IF NOT EXISTS "next_action" TEXT`).catch(() => {});
    // #5 Closed Lead Reason
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "lost_reason" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "closed_at" TIMESTAMP(3)`).catch(() => {});
    // Assigned Closer (แยกจาก Sales/owner_ids)
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "closer_ids" TEXT[] DEFAULT '{}'`).catch(() => {});
    // Customer nationality — set from the deal dialog, shown on the lead Overview
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "nationality" TEXT`).catch(() => {});
    // Task execution report (Sales กรอกก่อน submit)
    await this.$executeRawUnsafe(`ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "report" JSONB`).catch(() => {});
    // Visit Plan: Type of Customer (Purpose of Visit ใช้ action_type เดิม)
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "customer_type" TEXT`).catch(() => {});
    // Agency Matrix mark: Purpose of Visit in the Office
    await this.$executeRawUnsafe(`ALTER TABLE "agency_activity_marks" ADD COLUMN IF NOT EXISTS "purpose" TEXT`).catch(() => {});
    // Phase 2: #8 Location master + #7 Appointment link project/customer
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "locations" (
        "id" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "type" TEXT NOT NULL DEFAULT 'showroom',
        "address" TEXT,
        "sort_order" INTEGER NOT NULL DEFAULT 0,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "locations_pkey" PRIMARY KEY ("id")
      )
    `);
    await this.$executeRawUnsafe(`ALTER TABLE "appointments" ADD COLUMN IF NOT EXISTS "location_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "appointments" ADD COLUMN IF NOT EXISTS "project_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "appointments" ADD COLUMN IF NOT EXISTS "customer_name" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "appointments" ADD COLUMN IF NOT EXISTS "project_name" TEXT`).catch(() => {});
    // Phase 3: #11 Team leader
    await this.$executeRawUnsafe(`ALTER TABLE "teams" ADD COLUMN IF NOT EXISTS "leader_id" TEXT`).catch(() => {});
    // User profile photo
    await this.$executeRawUnsafe(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "photo_url" TEXT`).catch(() => {});
    // Deposit attachments (ไฟล์/รูปแนบ)
    await this.$executeRawUnsafe(`ALTER TABLE "agency_deposits" ADD COLUMN IF NOT EXISTS "attachments" JSONB NOT NULL DEFAULT '[]'`).catch(() => {});
    // Booking Module
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "bookings" (
        "id" TEXT NOT NULL,
        "booking_no" TEXT NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'reserve',
        "agency_id" TEXT,
        "project_id" TEXT,
        "project_name" TEXT,
        "building" TEXT,
        "floor" TEXT,
        "unit" TEXT,
        "room_type" TEXT,
        "selling_price" DOUBLE PRECISION,
        "discount" DOUBLE PRECISION,
        "promotion" TEXT,
        "customer_name" TEXT,
        "sale_id" TEXT,
        "booking_fee" DOUBLE PRECISION,
        "deposit" DOUBLE PRECISION,
        "payment_method" TEXT,
        "booking_date" DATE,
        "expire_date" DATE,
        "lost_reason" TEXT,
        "note" TEXT,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
      )
    `);
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "bookings_booking_no_key" ON "bookings"("booking_no")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "bookings_status_idx" ON "bookings"("status")`).catch(() => {});
    // Unit master (ห้อง)
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "units" (
        "id" TEXT NOT NULL,
        "project" TEXT NOT NULL,
        "building" TEXT,
        "floor" TEXT,
        "room" TEXT NOT NULL,
        "room_type" TEXT,
        "status" TEXT NOT NULL DEFAULT 'available',
        "size" TEXT,
        "view" TEXT,
        "price_tc" DOUBLE PRECISION,
        "price_fq" DOUBLE PRECISION,
        "price_tq" DOUBLE PRECISION,
        "note" TEXT,
        "booking_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "units_pkey" PRIMARY KEY ("id")
      )
    `);
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "units_project_room_key" ON "units"("project","room")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "units_project_status_idx" ON "units"("project","status")`).catch(() => {});
    // promo / furniture columns (docx: mark priority/hot-deal units)
    for (const col of [
      `ADD COLUMN IF NOT EXISTS "furniture" TEXT`,
      `ADD COLUMN IF NOT EXISTS "is_promo" BOOLEAN NOT NULL DEFAULT false`,
      `ADD COLUMN IF NOT EXISTS "promo_note" TEXT`,
    ]) {
      await this.$executeRawUnsafe(`ALTER TABLE "units" ${col}`).catch(() => {});
    }
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "units_is_promo_idx" ON "units"("is_promo")`).catch(() => {});
    // price history table (docx: keep price history)
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "unit_price_history" (
        "id" TEXT NOT NULL,
        "unit_id" TEXT NOT NULL,
        "price_tc" DOUBLE PRECISION,
        "price_fq" DOUBLE PRECISION,
        "price_tq" DOUBLE PRECISION,
        "changed_by" TEXT,
        "source" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "unit_price_history_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "unit_price_history_unit_id_created_at_idx" ON "unit_price_history"("unit_id","created_at")`).catch(() => {});
    // Mango ERP integration keys (prepared; not connected until MANGO_SYNC_TOKEN is set)
    await this.$executeRawUnsafe(`ALTER TABLE "units" ADD COLUMN IF NOT EXISTS "external_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "units" ADD COLUMN IF NOT EXISTS "source" TEXT DEFAULT 'system'`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "units_external_id_idx" ON "units"("external_id")`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "external_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "source" TEXT DEFAULT 'system'`).catch(() => {});
    this.logger.log('units promo/price-history + Mango ERP keys ready');

    // #4 P2 — CRM Calling + AI-ready call history
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "call_history" (
        "id" TEXT PRIMARY KEY,
        "lead_id" TEXT, "agency_id" TEXT, "employee_id" TEXT,
        "direction" TEXT NOT NULL DEFAULT 'outbound',
        "from_number" TEXT, "to_number" TEXT,
        "status" TEXT NOT NULL DEFAULT 'completed',
        "started_at" TIMESTAMP(3), "ended_at" TIMESTAMP(3), "duration_sec" INTEGER,
        "recording_url" TEXT, "transcript" TEXT, "summary" TEXT,
        "key_points" JSONB, "follow_up" TEXT, "action_items" JSONB,
        "provider" TEXT, "external_call_id" TEXT, "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "call_history" ADD COLUMN IF NOT EXISTS "contact_name" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "call_history" ADD COLUMN IF NOT EXISTS "device_name" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "call_history_lead_id_idx" ON "call_history"("lead_id")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "call_history_employee_created_idx" ON "call_history"("employee_id","created_at")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "call_history_external_call_id_key" ON "call_history"("external_call_id") WHERE "external_call_id" IS NOT NULL`).catch(() => {});
    this.logger.log('call_history (#4 Calling) ready');

    // HR-00047 — Price List PDF files (versioned, effective/expiry dates)
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "price_list_files" (
        "id" TEXT PRIMARY KEY,
        "project" TEXT, "file_url" TEXT NOT NULL, "file_name" TEXT NOT NULL,
        "effective_date" DATE, "expiry_date" DATE,
        "version" INTEGER NOT NULL DEFAULT 1, "note" TEXT,
        "is_active" BOOLEAN NOT NULL DEFAULT true, "uploaded_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "price_list_files_project_created_idx" ON "price_list_files"("project","created_at")`).catch(() => {});
    this.logger.log('price_list_files (HR-00047) ready');

    // Unit requests (hold/booking/quotation/inquiry จาก Price List — GTG sales flow)
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "unit_requests" (
        "id" TEXT NOT NULL,
        "request_type" TEXT NOT NULL DEFAULT 'hold',
        "unit_id" TEXT,
        "project" TEXT,
        "room" TEXT,
        "budget" TEXT,
        "want_type" TEXT,
        "location" TEXT,
        "customer_name" TEXT,
        "customer_age" TEXT,
        "nationality" TEXT,
        "customer_in_thailand" BOOLEAN,
        "family_type" TEXT,
        "buyer_type" TEXT,
        "repeat_detail" TEXT,
        "agency_id" TEXT,
        "agency_name" TEXT,
        "requested_by_id" TEXT,
        "closer_id" TEXT,
        "status" TEXT NOT NULL DEFAULT 'new',
        "closer_note" TEXT,
        "appointment_at" TIMESTAMP(3),
        "follow_up_at" TIMESTAMP(3),
        "note" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "unit_requests_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    for (const idx of [
      `CREATE INDEX IF NOT EXISTS "unit_requests_status_idx" ON "unit_requests"("status")`,
      `CREATE INDEX IF NOT EXISTS "unit_requests_closer_id_idx" ON "unit_requests"("closer_id")`,
      `CREATE INDEX IF NOT EXISTS "unit_requests_requested_by_id_idx" ON "unit_requests"("requested_by_id")`,
    ]) {
      await this.$executeRawUnsafe(idx).catch(() => {});
    }
    this.logger.log('unit_requests ready');

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "broadcasts" (
        "id" TEXT NOT NULL,
        "title" TEXT NOT NULL,
        "type" TEXT NOT NULL DEFAULT 'news',
        "priority" TEXT NOT NULL DEFAULT 'normal',
        "content" TEXT NOT NULL,
        "image_url" TEXT,
        "buttons" JSONB,
        "recipient_type" TEXT NOT NULL DEFAULT 'all',
        "recipient_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
        "recipient_filter" JSONB,
        "schedule_type" TEXT NOT NULL DEFAULT 'immediate',
        "scheduled_at" TIMESTAMP(3),
        "recurring_freq" TEXT,
        "recurring_day" INTEGER,
        "recurring_time" TEXT,
        "recurring_until" TIMESTAMP(3),
        "status" TEXT NOT NULL DEFAULT 'draft',
        "sent_count" INTEGER NOT NULL DEFAULT 0,
        "delivered_count" INTEGER NOT NULL DEFAULT 0,
        "read_count" INTEGER NOT NULL DEFAULT 0,
        "click_count" INTEGER NOT NULL DEFAULT 0,
        "failed_count" INTEGER NOT NULL DEFAULT 0,
        "approval_required" BOOLEAN NOT NULL DEFAULT false,
        "approved_by_id" TEXT,
        "approved_at" TIMESTAMP(3),
        "rejected_reason" TEXT,
        "created_by_id" TEXT NOT NULL,
        "sent_at" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "broadcasts_pkey" PRIMARY KEY ("id")
      )
    `);

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "broadcast_recipients" (
        "id" TEXT NOT NULL,
        "broadcast_id" TEXT NOT NULL,
        "employee_id" TEXT NOT NULL,
        "line_user_id" TEXT NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'pending',
        "sent_at" TIMESTAMP(3),
        "error" TEXT,
        CONSTRAINT "broadcast_recipients_pkey" PRIMARY KEY ("id")
      )
    `);

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "broadcast_templates" (
        "id" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "type" TEXT NOT NULL DEFAULT 'news',
        "content" TEXT NOT NULL,
        "buttons" JSONB,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_by_id" TEXT NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "broadcast_templates_pkey" PRIMARY KEY ("id")
      )
    `);

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "broadcast_logs" (
        "id" TEXT NOT NULL,
        "broadcast_id" TEXT NOT NULL,
        "action" TEXT NOT NULL,
        "user_id" TEXT,
        "detail" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "broadcast_logs_pkey" PRIMARY KEY ("id")
      )
    `);

    await this.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_recipients_broadcast_id_employee_id_key"
      ON "broadcast_recipients"("broadcast_id", "employee_id")
    `).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "broadcasts_status_idx" ON "broadcasts"("status")
    `).catch(() => {});

    // last_run_at — gate สำหรับ scheduler (scheduled/recurring) กันยิงซ้ำ
    await this.$executeRawUnsafe(`
      ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "last_run_at" TIMESTAMP(3)
    `).catch(() => {});

    // Foreign keys — silently skip if already exist
    for (const sql of [
      `ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_approved_by_id_fkey"
       FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
      `ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_created_by_id_fkey"
       FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
      `ALTER TABLE "broadcast_recipients" ADD CONSTRAINT "broadcast_recipients_broadcast_id_fkey"
       FOREIGN KEY ("broadcast_id") REFERENCES "broadcasts"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `ALTER TABLE "broadcast_recipients" ADD CONSTRAINT "broadcast_recipients_employee_id_fkey"
       FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
      `ALTER TABLE "broadcast_templates" ADD CONSTRAINT "broadcast_templates_created_by_id_fkey"
       FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
      `ALTER TABLE "broadcast_logs" ADD CONSTRAINT "broadcast_logs_broadcast_id_fkey"
       FOREIGN KEY ("broadcast_id") REFERENCES "broadcasts"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `ALTER TABLE "broadcast_logs" ADD CONSTRAINT "broadcast_logs_user_id_fkey"
       FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ]) {
      await this.$executeRawUnsafe(sql).catch(() => {});
    }

    // Seed default templates if table is empty
    const rows = await this.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) as count FROM "broadcast_templates"
    `;
    if (Number(rows[0].count) === 0) {
      const admins = await this.$queryRaw<{ id: string }[]>`
        SELECT id FROM "users" WHERE role = 'super_admin' LIMIT 1
      `;
      if (admins.length > 0) {
        const uid = admins[0].id;
        for (const [name, type, content] of [
          ['Company News', 'news', '📢 Company News\n\n[Title]\n\n[Details]\n\n📅 Date: [Date]'],
          ['Promotion', 'promotion', '🎁 Special Promotion\n\n✅ [Details]\n⏰ Valid until: [Date]'],
          ['Training Notice', 'training', '📚 Training Notice\n\n[Course Name]\n📅 Date: [Date]\n📍 [Location]'],
          ['System Downtime', 'it', '🔧 System Maintenance\n📅 [Date]\n🕐 [Time]-[Time]'],
          ['Holiday Notice', 'hr', '🎌 Holiday Notice: [Holiday Name]\n📅 Date: [Date]'],
          ['Emergency Alert', 'emergency', '🚨 Urgent Alert\n\n[Details]\n\nContact: [Phone]'],
        ]) {
          await this.$executeRawUnsafe(
            `INSERT INTO "broadcast_templates" ("id","name","type","content","is_active","created_by_id","created_at","updated_at")
             VALUES (gen_random_uuid()::text, $1, $2, $3, true, $4, NOW(), NOW())
             ON CONFLICT DO NOTHING`,
            name, type, content, uid,
          ).catch(() => {});
        }
      }
    }

    this.logger.log('Broadcast tables ready');

    // Add manager role to UserRole enum if not exists (PostgreSQL ALTER TYPE is idempotent via IF NOT EXISTS)
    await this.$executeRawUnsafe(`ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'manager' BEFORE 'super_admin'`).catch(() => {});
    this.logger.log('Manager role ready');

    // Appointment tables
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "appointments" (
        "id" TEXT NOT NULL,
        "appt_no" TEXT NOT NULL,
        "agency_id" TEXT NOT NULL,
        "contact_person" TEXT,
        "contact_phone" TEXT,
        "sale_id" TEXT,
        "closer_id" TEXT,
        "created_by_id" TEXT NOT NULL,
        "appt_type" TEXT NOT NULL DEFAULT 'showroom',
        "meeting_type" TEXT NOT NULL DEFAULT 'project_presentation',
        "meeting_room" TEXT,
        "appt_date" DATE NOT NULL,
        "start_time" TIMESTAMP(3) NOT NULL,
        "end_time" TIMESTAMP(3) NOT NULL,
        "purpose" TEXT,
        "status" TEXT NOT NULL DEFAULT 'pending',
        "participant_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
        "check_in_at" TIMESTAMP(3),
        "check_out_at" TIMESTAMP(3),
        "reception_name" TEXT,
        "meeting_room_actual" TEXT,
        "notes" TEXT,
        "cancel_reason" TEXT,
        "confirmed_by_id" TEXT,
        "confirmed_at" TIMESTAMP(3),
        "reminder_1d_sent" BOOLEAN NOT NULL DEFAULT false,
        "reminder_2h_sent" BOOLEAN NOT NULL DEFAULT false,
        "reminder_30m_sent" BOOLEAN NOT NULL DEFAULT false,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "appointments_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "appointments_appt_no_key" UNIQUE ("appt_no")
      )
    `).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "meeting_reports" (
        "id" TEXT NOT NULL,
        "appointment_id" TEXT NOT NULL,
        "topics" TEXT,
        "promotions" TEXT,
        "projects" TEXT,
        "new_leads" INTEGER NOT NULL DEFAULT 0,
        "sales_opportunity" TEXT,
        "interest_score" INTEGER,
        "next_appt_date" TIMESTAMP(3),
        "remarks" TEXT,
        "created_by_id" TEXT NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "meeting_reports_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "meeting_reports_appointment_id_key" UNIQUE ("appointment_id")
      )
    `).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "appt_attachments" (
        "id" TEXT NOT NULL,
        "appointment_id" TEXT NOT NULL,
        "file_name" TEXT NOT NULL,
        "file_url" TEXT NOT NULL,
        "file_type" TEXT,
        "uploaded_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "appt_attachments_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});

    for (const sql of [
      `CREATE INDEX IF NOT EXISTS "appointments_agency_id_idx" ON "appointments"("agency_id")`,
      `CREATE INDEX IF NOT EXISTS "appointments_sale_id_idx" ON "appointments"("sale_id")`,
      `CREATE INDEX IF NOT EXISTS "appointments_appt_date_idx" ON "appointments"("appt_date")`,
      `CREATE INDEX IF NOT EXISTS "appointments_status_idx" ON "appointments"("status")`,
      `ALTER TABLE "appointments" ADD CONSTRAINT "appointments_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
      `ALTER TABLE "appointments" ADD CONSTRAINT "appointments_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
      `ALTER TABLE "appointments" ADD CONSTRAINT "appointments_closer_id_fkey" FOREIGN KEY ("closer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
      `ALTER TABLE "appointments" ADD CONSTRAINT "appointments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
      `ALTER TABLE "meeting_reports" ADD CONSTRAINT "meeting_reports_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `ALTER TABLE "meeting_reports" ADD CONSTRAINT "meeting_reports_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
      `ALTER TABLE "appt_attachments" ADD CONSTRAINT "appt_attachments_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    ]) {
      await this.$executeRawUnsafe(sql).catch(() => {});
    }

    this.logger.log('Appointment tables ready');

    // Agency Acquisition Workflow tables
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_leads" (
        "id" TEXT NOT NULL,
        "agency_name" TEXT NOT NULL,
        "contact_person" TEXT NOT NULL,
        "phone" TEXT NOT NULL,
        "email" TEXT,
        "province" TEXT,
        "facebook" TEXT,
        "website" TEXT,
        "source" TEXT NOT NULL DEFAULT 'walk_in',
        "notes" TEXT,
        "status" TEXT NOT NULL DEFAULT 'new_lead',
        "assigned_to_id" TEXT,
        "assigned_at" TIMESTAMP(3),
        "qual_result" TEXT,
        "qual_has_office" BOOLEAN,
        "qual_agent_count" INTEGER,
        "qual_property_type" TEXT,
        "qual_does_marketing" BOOLEAN,
        "qual_has_potential" BOOLEAN,
        "qual_service_area" TEXT,
        "qual_notes" TEXT,
        "qualified_at" TIMESTAMP(3),
        "eval_relationship" INTEGER,
        "eval_business_potential" INTEGER,
        "eval_marketing" INTEGER,
        "eval_location" INTEGER,
        "eval_sales_team" INTEGER,
        "eval_financial" INTEGER,
        "eval_competition" INTEGER,
        "eval_total_score" INTEGER,
        "eval_notes" TEXT,
        "evaluated_at" TIMESTAMP(3),
        "approval_decision" TEXT,
        "approval_notes" TEXT,
        "approved_by_id" TEXT,
        "approved_at" TIMESTAMP(3),
        "reject_reason" TEXT,
        "agreement_no" TEXT,
        "agreement_start" DATE,
        "agreement_end" DATE,
        "agreement_url" TEXT,
        "agreement_signed" BOOLEAN NOT NULL DEFAULT false,
        "onboarding_checklist" JSONB,
        "onboarding_done_at" TIMESTAMP(3),
        "training_date" TIMESTAMP(3),
        "training_topics" TEXT,
        "training_trainer" TEXT,
        "training_score" INTEGER,
        "training_certified" BOOLEAN NOT NULL DEFAULT false,
        "first_sale_date" DATE,
        "first_sale_project" TEXT,
        "first_sale_units" INTEGER,
        "first_sale_value" DECIMAL(14,2),
        "is_duplicate" BOOLEAN NOT NULL DEFAULT false,
        "ai_score" INTEGER,
        "recorded_by_id" TEXT NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "agency_leads_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "lead_contacts" (
        "id" TEXT NOT NULL,
        "lead_id" TEXT NOT NULL,
        "contact_date" TIMESTAMP(3) NOT NULL,
        "result" TEXT NOT NULL,
        "contacted_by" TEXT,
        "notes" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "lead_contacts_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "lead_appointment_entries" (
        "id" TEXT NOT NULL,
        "lead_id" TEXT NOT NULL,
        "type" TEXT NOT NULL,
        "appt_date" TIMESTAMP(3) NOT NULL,
        "location" TEXT,
        "attendees" TEXT,
        "notes" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "lead_appointment_entries_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "lead_site_visits" (
        "id" TEXT NOT NULL,
        "lead_id" TEXT NOT NULL,
        "visited_at" TIMESTAMP(3),
        "latitude" DOUBLE PRECISION,
        "longitude" DOUBLE PRECISION,
        "report" TEXT,
        "ai_summary" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "lead_site_visits_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "lead_marketing_items" (
        "id" TEXT NOT NULL,
        "lead_id" TEXT NOT NULL,
        "type" TEXT NOT NULL,
        "quantity" INTEGER,
        "notes" TEXT,
        "delivered_at" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "lead_marketing_items_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});

    for (const sql of [
      `CREATE INDEX IF NOT EXISTS "agency_leads_status_idx" ON "agency_leads"("status")`,
      `CREATE INDEX IF NOT EXISTS "agency_leads_assigned_to_id_idx" ON "agency_leads"("assigned_to_id")`,
      `CREATE INDEX IF NOT EXISTS "lead_contacts_lead_id_idx" ON "lead_contacts"("lead_id")`,
      `CREATE INDEX IF NOT EXISTS "lead_appointment_entries_lead_id_idx" ON "lead_appointment_entries"("lead_id")`,
      `CREATE INDEX IF NOT EXISTS "lead_site_visits_lead_id_idx" ON "lead_site_visits"("lead_id")`,
      `CREATE INDEX IF NOT EXISTS "lead_marketing_items_lead_id_idx" ON "lead_marketing_items"("lead_id")`,
      `ALTER TABLE "agency_leads" ADD CONSTRAINT "agency_leads_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
      `ALTER TABLE "agency_leads" ADD CONSTRAINT "agency_leads_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
      `ALTER TABLE "lead_contacts" ADD CONSTRAINT "lead_contacts_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "agency_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `ALTER TABLE "lead_appointment_entries" ADD CONSTRAINT "lead_appointment_entries_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "agency_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `ALTER TABLE "lead_site_visits" ADD CONSTRAINT "lead_site_visits_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "agency_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `ALTER TABLE "lead_marketing_items" ADD CONSTRAINT "lead_marketing_items_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "agency_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    ]) {
      await this.$executeRawUnsafe(sql).catch(() => {});
    }

    this.logger.log('Agency Acquisition tables ready');

    // agency_commissions table (migration 20260627010000)
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_commissions" (
        "id" TEXT NOT NULL,
        "agency_id" TEXT NOT NULL,
        "type" TEXT NOT NULL DEFAULT 'commission',
        "amount" DECIMAL(12,2) NOT NULL,
        "period_date" DATE NOT NULL,
        "description" TEXT,
        "recorded_by_id" TEXT NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "agency_commissions_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});

    for (const sql of [
      `CREATE INDEX IF NOT EXISTS "agency_commissions_agency_id_idx" ON "agency_commissions"("agency_id")`,
      `CREATE INDEX IF NOT EXISTS "agency_commissions_period_date_idx" ON "agency_commissions"("period_date")`,
      `ALTER TABLE "agency_commissions" ADD CONSTRAINT "agency_commissions_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `ALTER TABLE "agency_commissions" ADD CONSTRAINT "agency_commissions_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
    ]) {
      await this.$executeRawUnsafe(sql).catch(() => {});
    }

    // automation_paused column on agencies (migration 20260627020000)
    await this.$executeRawUnsafe(
      `ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "automation_paused" BOOLEAN NOT NULL DEFAULT false`
    ).catch(() => {});

    // agency_deposits table (migration 20260629010000)
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_deposits" (
        "id" TEXT NOT NULL,
        "lead_id" TEXT NOT NULL UNIQUE,
        "deposit_amount" DECIMAL(14,2) NOT NULL,
        "deposit_currency" TEXT NOT NULL DEFAULT 'THB',
        "deposit_date" DATE,
        "deposit_status" TEXT NOT NULL DEFAULT 'pending',
        "payment_method" TEXT,
        "bank_account" TEXT,
        "transfer_reference" TEXT,
        "refund_amount" DECIMAL(14,2),
        "refund_date" DATE,
        "refund_reason" TEXT,
        "agreement_no" TEXT,
        "released_at" TIMESTAMP(3),
        "ai_risk_score" INTEGER DEFAULT 0,
        "last_followup_date" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "agency_deposits_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});

    // deposit_transactions table (migration 20260629010001)
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "deposit_transactions" (
        "id" TEXT NOT NULL,
        "deposit_id" TEXT NOT NULL,
        "transaction_type" TEXT NOT NULL,
        "amount" DECIMAL(14,2) NOT NULL,
        "transaction_date" TIMESTAMP(3) NOT NULL,
        "reference" TEXT,
        "notes" TEXT,
        "recorded_by_id" TEXT NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "deposit_transactions_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});

    for (const sql of [
      `CREATE INDEX IF NOT EXISTS "agency_deposits_lead_id_idx" ON "agency_deposits"("lead_id")`,
      `CREATE INDEX IF NOT EXISTS "agency_deposits_status_idx" ON "agency_deposits"("deposit_status")`,
      `CREATE INDEX IF NOT EXISTS "agency_deposits_date_idx" ON "agency_deposits"("deposit_date")`,
      `CREATE INDEX IF NOT EXISTS "deposit_transactions_deposit_id_idx" ON "deposit_transactions"("deposit_id")`,
      `ALTER TABLE "agency_deposits" ADD CONSTRAINT "agency_deposits_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "agency_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `ALTER TABLE "deposit_transactions" ADD CONSTRAINT "deposit_transactions_deposit_id_fkey" FOREIGN KEY ("deposit_id") REFERENCES "agency_deposits"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `ALTER TABLE "deposit_transactions" ADD CONSTRAINT "deposit_transactions_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
    ]) {
      await this.$executeRawUnsafe(sql).catch(() => {});
    }

    this.logger.log('Deposit tracking tables ready');

    // ── Notification channels + templates ──
    for (const col of [
      `ALTER TABLE "notification_settings" ADD COLUMN IF NOT EXISTS "channel_in_app" BOOLEAN NOT NULL DEFAULT true`,
      `ALTER TABLE "notification_settings" ADD COLUMN IF NOT EXISTS "channel_push" BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE "notification_settings" ADD COLUMN IF NOT EXISTS "channel_sms" BOOLEAN NOT NULL DEFAULT false`,
    ]) {
      await this.$executeRawUnsafe(col).catch(() => {});
    }
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "notification_templates" (
        "id" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "event" TEXT NOT NULL,
        "channels" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
        "subject" TEXT,
        "body" TEXT NOT NULL,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    this.logger.log('Notification channels + templates ready');

    // ── Training: trainer / participants / tags / attachments ──
    for (const col of [
      `ALTER TABLE "training_records" ADD COLUMN IF NOT EXISTS "trainer_id" TEXT`,
      `ALTER TABLE "training_records" ADD COLUMN IF NOT EXISTS "trainer_name" TEXT`,
      `ALTER TABLE "training_records" ADD COLUMN IF NOT EXISTS "participant_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]`,
      `ALTER TABLE "training_records" ADD COLUMN IF NOT EXISTS "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]`,
      `ALTER TABLE "training_records" ADD COLUMN IF NOT EXISTS "attachments" JSONB`,
    ]) {
      await this.$executeRawUnsafe(col).catch(() => {});
    }
    this.logger.log('Training extended columns ready');

    // ── Agency: nationality ──
    await this.$executeRawUnsafe(`ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "nationality" TEXT`).catch(() => {});
    this.logger.log('Agency nationality column ready');

    // ── Deals: stage ที่ปรับเองได้ + ฟิลด์ deal บน bookings ──
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "deal_stages" (
        "id" TEXT NOT NULL,
        "key" TEXT NOT NULL,
        "label" TEXT NOT NULL,
        "color" TEXT NOT NULL DEFAULT '#64748B',
        "sort_order" INTEGER NOT NULL DEFAULT 0,
        "is_won" BOOLEAN NOT NULL DEFAULT false,
        "is_lost" BOOLEAN NOT NULL DEFAULT false,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "deal_stages_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "deal_stages_key_key" ON "deal_stages"("key")`).catch(() => {});
    for (const col of [
      `ADD COLUMN IF NOT EXISTS "deal_name" TEXT`,
      `ADD COLUMN IF NOT EXISTS "closer_id" TEXT`,
      `ADD COLUMN IF NOT EXISTS "customer_phone" TEXT`,
      `ADD COLUMN IF NOT EXISTS "lead_id" TEXT`,
      `ADD COLUMN IF NOT EXISTS "unit_count" INTEGER NOT NULL DEFAULT 1`,
      `ADD COLUMN IF NOT EXISTS "interested_projects" TEXT[] DEFAULT ARRAY[]::TEXT[]`,
      `ADD COLUMN IF NOT EXISTS "labels" TEXT[] DEFAULT ARRAY[]::TEXT[]`,
      `ADD COLUMN IF NOT EXISTS "probability" DOUBLE PRECISION`,
      `ADD COLUMN IF NOT EXISTS "probability_note" TEXT`,
      `ADD COLUMN IF NOT EXISTS "objection" TEXT`,
      `ADD COLUMN IF NOT EXISTS "next_follow_up_at" TIMESTAMP(3)`,
      `ADD COLUMN IF NOT EXISTS "commission_pct" DOUBLE PRECISION`,
      `ADD COLUMN IF NOT EXISTS "cashback" DOUBLE PRECISION`,
      `ADD COLUMN IF NOT EXISTS "cash_bonus" DOUBLE PRECISION`,
      `ADD COLUMN IF NOT EXISTS "stage_changed_at" TIMESTAMP(3)`,
      `ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3)`,
      `ADD COLUMN IF NOT EXISTS "deleted_by_id" TEXT`,
      `ADD COLUMN IF NOT EXISTS "agency_staff_id" TEXT`,
      `ADD COLUMN IF NOT EXISTS "agent_name" TEXT`,
      `ADD COLUMN IF NOT EXISTS "agent_phone" TEXT`,
      `ADD COLUMN IF NOT EXISTS "venio_deal_no" TEXT`,
      `ADD COLUMN IF NOT EXISTS "source" TEXT DEFAULT 'manual'`,
    ]) {
      await this.$executeRawUnsafe(`ALTER TABLE "bookings" ${col}`).catch(() => {});
    }
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "bookings_venio_deal_no_key" ON "bookings"("venio_deal_no")`).catch(() => {});
    for (const idx of [
      `CREATE INDEX IF NOT EXISTS "bookings_closer_id_idx" ON "bookings"("closer_id")`,
      `CREATE INDEX IF NOT EXISTS "bookings_next_follow_up_at_idx" ON "bookings"("next_follow_up_at")`,
      `CREATE INDEX IF NOT EXISTS "bookings_deleted_at_idx" ON "bookings"("deleted_at")`,
    ]) {
      await this.$executeRawUnsafe(idx).catch(() => {});
    }
    // seed stage มาตรฐาน (ต้นน้ำจากสเปก + สถานะ booking เดิม) — ไม่ทับของที่ผู้ดูแลแก้ไว้
    const DEAL_STAGES: [string, string, string, number, boolean, boolean][] = [
      ['open', 'Open', '#64748B', 10, false, false],
      ['register_only', 'Register Only', '#78909C', 20, false, false],
      ['sent_quotation', 'Sent Quotation', '#5C6BC0', 30, false, false],
      ['not_meet_closer', 'Not Meet Closer', '#8D6E63', 40, false, false],
      ['meet_closer', 'Meet Closer', '#7E57C2', 50, false, false],
      ['first_follow_up', '1st Follow Up', '#EC407A', 60, false, false],
      ['negotiation', 'Negotiation', '#AB47BC', 65, false, false],
      ['reserve', 'Reservation', '#FFA726', 70, false, false],
      ['booking_request', 'Booking Request', '#FF7043', 75, false, false],
      ['booking', 'Booking', '#FB8C00', 80, false, false],
      ['deposit', 'Deposit', '#F4511E', 90, false, false],
      ['contract', 'Contract', '#26A69A', 100, false, false],
      ['transfer', 'Transfer', '#43A047', 110, false, false],
      ['completed', 'Completed', '#2E7D32', 120, true, false],
      ['cancelled', 'Cancelled', '#B0593E', 130, false, true],
    ];
    for (const [key, label, color, order, isWon, isLost] of DEAL_STAGES) {
      await this.$executeRawUnsafe(
        `INSERT INTO "deal_stages" ("id","key","label","color","sort_order","is_won","is_lost","updated_at")
         VALUES (gen_random_uuid()::text,$1,$2,$3,$4,$5,$6,CURRENT_TIMESTAMP)
         ON CONFLICT ("key") DO NOTHING`,
        key, label, color, order, isWon, isLost,
      ).catch(() => {});
    }
    await this.$executeRawUnsafe(`ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "deal_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "tasks_deal_id_idx" ON "tasks"("deal_id")`).catch(() => {});
    this.logger.log('deal_stages + booking deal columns ready');

    // #17 — Simplified Kanban (+ 4th Follow Up / Closed / Cancelled). Active stages and their board
    // order are the single source of truth in KANBAN_STAGES; sort_order is derived from board position
    // (kanbanSortOrder). ON CONFLICT DO UPDATE enforces the label/order/flags (redesign = source of truth).
    for (const s of KANBAN_STAGES) {
      await this.$executeRawUnsafe(
        `INSERT INTO "deal_stages" ("id","key","label","color","sort_order","is_won","is_lost","is_active","updated_at")
         VALUES (gen_random_uuid()::text,$1,$2,$3,$4,$5,$6,true,CURRENT_TIMESTAMP)
         ON CONFLICT ("key") DO UPDATE SET "label"=$2,"color"=$3,"sort_order"=$4,"is_won"=$5,"is_lost"=$6,"is_active"=true,"updated_at"=CURRENT_TIMESTAMP`,
        s.key, s.label, s.color, kanbanSortOrder(s.key), s.isWon, s.isLost,
      ).catch(() => {});
    }
    // remap deals จาก stage เก่า → 7 stage ใหม่ (idempotent: หลังรันครั้งแรก key เก่าไม่มีแล้ว)
    await this.$executeRawUnsafe(`UPDATE "bookings" SET "status"='holding' WHERE "status"='register_only'`).catch(() => {});

    /*
     * FR22 (owner, 2026-10-17): a check-in with no coordinates is no longer "inside the radius".
     *
     * The stored flag is corrected as well as the write path, because the figure is read from the
     * column: leaving history alone would mean the same number meant two different things either
     * side of today. `gps_status` identifies exactly which rows this touched, so it is reversible.
     * The owner was told the historical check-in figure drops and chose this.
     */
    await this.$executeRawUnsafe(
      `UPDATE "visit_checkins" SET "within_radius"=false WHERE "gps_status"='no_gps' AND "within_radius"=true`,
    ).catch(() => {});
    this.logger.log('FR22: check-ins with no GPS no longer count as inside the radius');
    await this.$executeRawUnsafe(`UPDATE "bookings" SET "status"='open' WHERE "status" IN ('sent_quotation','meet_closer')`).catch(() => {});
    await this.$executeRawUnsafe(`UPDATE "bookings" SET "status"='first_follow_up' WHERE "status"='not_meet_closer'`).catch(() => {});
    await this.$executeRawUnsafe(`UPDATE "bookings" SET "status"='second_follow_up' WHERE "status"='negotiation'`).catch(() => {});
    await this.$executeRawUnsafe(`UPDATE "bookings" SET "status"='reserve' WHERE "status" IN ('booking_request','booking','deposit','contract','transfer')`).catch(() => {});
    // ปิดใช้งาน stage เก่าที่ยุบไปแล้ว — board จะไม่โชว์เป็นคอลัมน์อีก
    await this.$executeRawUnsafe(
      `UPDATE "deal_stages" SET "is_active"=false WHERE "key" IN ('register_only','sent_quotation','not_meet_closer','meet_closer','negotiation','booking_request','booking','deposit','contract','transfer')`,
    ).catch(() => {});
    this.logger.log('Kanban 7-stage redesign (#17) ready');

    // VisitReport: ฟิลด์ conversation (mandatory report gate — เฟส 1)
    await this.$executeRawUnsafe(`ALTER TABLE "visit_reports" ADD COLUMN IF NOT EXISTS "conversation" TEXT`).catch(() => {});
    // #call-text-redesign — Call / Text recipient. schema.prisma: recipientName String? @map("recipient_name")
    // → nullable TEXT. Mirrors prisma/migrations/20260813170000. Idempotent.
    await this.$executeRawUnsafe(`ALTER TABLE "visit_reports" ADD COLUMN IF NOT EXISTS "recipient_name" TEXT`).catch(() => {});
    // ปลดบังคับ GPS: check-in lat/lng/distance เป็น nullable (รองรับคอมพิวเตอร์ที่ไม่มี GPS)
    await this.$executeRawUnsafe(`ALTER TABLE "visit_checkins" ALTER COLUMN "latitude" DROP NOT NULL`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_checkins" ALTER COLUMN "longitude" DROP NOT NULL`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "visit_checkins" ALTER COLUMN "distance_meters" DROP NOT NULL`).catch(() => {});

    // ── Customer duplicate override (ขออนุมัติ manager เมื่อลูกค้าชนสิทธิ์ agency อื่น) ──
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "customer_duplicate_overrides" (
        "id" TEXT NOT NULL,
        "match_key" TEXT NOT NULL,
        "first_name" TEXT,
        "last_name" TEXT,
        "phone_last4" TEXT,
        "conflict_with" TEXT,
        "reason" TEXT,
        "requested_by_id" TEXT NOT NULL,
        "approver_id" TEXT,
        "status" TEXT NOT NULL DEFAULT 'pending',
        "decision_note" TEXT,
        "decided_at" TIMESTAMP(3),
        "used_at" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "customer_duplicate_overrides_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    for (const idx of [
      `CREATE INDEX IF NOT EXISTS "cdo_match_key_status_idx" ON "customer_duplicate_overrides"("match_key","status")`,
      `CREATE INDEX IF NOT EXISTS "cdo_requested_by_idx" ON "customer_duplicate_overrides"("requested_by_id")`,
      `CREATE INDEX IF NOT EXISTS "cdo_status_idx" ON "customer_duplicate_overrides"("status")`,
    ]) {
      await this.$executeRawUnsafe(idx).catch(() => {});
    }
    this.logger.log('customer_duplicate_overrides ready');

    // ── Visit outcome note (เหตุผล เช่น Agency ปิดทำการ) ──
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "outcome_note" TEXT`).catch(() => {});
    this.logger.log('visit_plans outcome_note ready');

    // ── Appointment soft delete (เก็บหลักฐานว่าใครลบ แต่ซ่อนจากทุกหน้า/รายงาน) ──
    for (const col of [
      `ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3)`,
      `ADD COLUMN IF NOT EXISTS "deleted_by_id" TEXT`,
      `ADD COLUMN IF NOT EXISTS "delete_reason" TEXT`,
    ]) {
      await this.$executeRawUnsafe(`ALTER TABLE "appointments" ${col}`).catch(() => {});
    }
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "appointments_deleted_at_idx" ON "appointments"("deleted_at")`).catch(() => {});
    this.logger.log('appointments soft-delete columns ready');

    // ── Agency LINE onboarding (push broadcasts to agencies) ──
    await this.$executeRawUnsafe(`ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "line_user_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "line_bind_code" TEXT`).catch(() => {});
    // #4 P1 — WhatsApp + communication preference
    await this.$executeRawUnsafe(`ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "whatsapp" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "communication_preference" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "line_oa" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'communication'`).catch(() => {});
    this.logger.log('Agency LINE/WhatsApp columns ready');

    // ── Workflow / Task automation engine ──
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "workflow_templates" (
        "id" TEXT PRIMARY KEY,
        "name" TEXT NOT NULL,
        "description" TEXT,
        "category" TEXT,
        "steps" JSONB NOT NULL DEFAULT '[]',
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "workflow_instances" (
        "id" TEXT PRIMARY KEY,
        "template_id" TEXT,
        "name" TEXT NOT NULL,
        "entity_type" TEXT,
        "entity_id" TEXT,
        "assigned_to_id" TEXT,
        "status" TEXT NOT NULL DEFAULT 'active',
        "current_step" INTEGER NOT NULL DEFAULT 0,
        "total_steps" INTEGER NOT NULL DEFAULT 0,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "workflow_instances_entity_idx" ON "workflow_instances" ("entity_type","entity_id")`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "workflow_instance_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "workflow_step" INTEGER`).catch(() => {});
    this.logger.log('Workflow engine tables ready');

    // ── Web Push subscriptions ──
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "push_subscriptions" (
        "id" TEXT PRIMARY KEY,
        "user_id" TEXT NOT NULL,
        "endpoint" TEXT NOT NULL UNIQUE,
        "p256dh" TEXT NOT NULL,
        "auth" TEXT NOT NULL,
        "user_agent" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "push_subscriptions_user_idx" ON "push_subscriptions" ("user_id")`).catch(() => {});
    this.logger.log('Push subscriptions table ready');

    // ── Agency master enrichment fields ──
    for (const col of [
      `ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "marketing_materials" TEXT`,
      `ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "promotions" TEXT`,
      `ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "group_chat_link" TEXT`,
      `ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "agreement_files" JSONB NOT NULL DEFAULT '[]'`,
    ]) {
      await this.$executeRawUnsafe(col).catch(() => {});
    }
    this.logger.log('Agency enrichment columns ready');

    // ── Customer / Lead Management (CRM) ──
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "customer_leads" (
        "id" TEXT PRIMARY KEY,
        "name" TEXT NOT NULL,
        "company_type" TEXT,
        "language_tag" TEXT,
        "primary_type" TEXT NOT NULL DEFAULT 'lead',
        "status" TEXT NOT NULL DEFAULT 'active',
        "owner_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
        "owner_name" TEXT,
        "deal_stages" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
        "interested_in" TEXT,
        "source" TEXT,
        "group" TEXT,
        "classification" TEXT,
        "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
        "phone" TEXT, "mobile" TEXT, "email" TEXT,
        "latitude" DOUBLE PRECISION, "longitude" DOUBLE PRECISION,
        "satisfaction_score" INTEGER,
        "next_follow_up_at" TIMESTAMP(3),
        "last_contacted_at" TIMESTAMP(3),
        "ongoing_appointments" INTEGER NOT NULL DEFAULT 0,
        "ongoing_deals_closed" INTEGER NOT NULL DEFAULT 0,
        "conversations_this_year" INTEGER NOT NULL DEFAULT 0,
        "appointments_this_year" INTEGER NOT NULL DEFAULT 0,
        "quotation_status" TEXT NOT NULL DEFAULT 'none',
        "sales_order_status" TEXT NOT NULL DEFAULT 'none',
        "deal_value" DOUBLE PRECISION,
        "agency_id" TEXT, "agency_name" TEXT,
        "venio_deal_no" TEXT UNIQUE,
        "team_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "customer_leads_type_status_idx" ON "customer_leads" ("primary_type","status")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "customer_leads_followup_idx" ON "customer_leads" ("next_follow_up_at")`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "business_name_en" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "customer_records" (
        "id" TEXT PRIMARY KEY,
        "customer_lead_id" TEXT NOT NULL,
        "kind" TEXT NOT NULL,
        "data" JSONB NOT NULL DEFAULT '{}',
        "status" TEXT,
        "due_date" TIMESTAMP(3),
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "customer_records_lead_kind_idx" ON "customer_records" ("customer_lead_id","kind")`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "customer_records" ADD COLUMN IF NOT EXISTS "edited_by_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "customer_records" ADD COLUMN IF NOT EXISTS "edited_at" TIMESTAMP(3)`).catch(() => {});
    this.logger.log('CustomerLead + records tables ready');

    // Office Visit (Walk-in / Customer Visit Check-in with Photo)
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "office_visits" (
        "id" TEXT NOT NULL,
        "visit_no" TEXT NOT NULL,
        "visit_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "customer_name" TEXT NOT NULL,
        "customer_phone" TEXT,
        "lead_id" TEXT,
        "agency_id" TEXT,
        "sale_id" TEXT,
        "created_by_id" TEXT NOT NULL,
        "purpose" TEXT NOT NULL DEFAULT 'walk_in',
        "location" TEXT NOT NULL DEFAULT 'office',
        "location_detail" TEXT,
        "note" TEXT,
        "result" TEXT,
        "next_action" TEXT,
        "next_visit_date" DATE,
        "status" TEXT NOT NULL DEFAULT 'checked_in',
        "photos" JSONB NOT NULL DEFAULT '[]',
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "office_visits_pkey" PRIMARY KEY ("id")
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "office_visits_visit_no_key" ON "office_visits"("visit_no")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "office_visits_sale_idx" ON "office_visits"("sale_id","visit_at")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "office_visits_agency_idx" ON "office_visits"("agency_id","visit_at")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "office_visits_visit_at_idx" ON "office_visits"("visit_at")`).catch(() => {});
    // New Agency Visit fields (prospective agency name + how-did-you-hear channels)
    await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "new_agency_name" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "heard_channels" TEXT[] NOT NULL DEFAULT '{}'`).catch(() => {});
    this.logger.log('OfficeVisit table ready');

    // Agency Location Verification
    await this.$executeRawUnsafe(`ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "verification_status" TEXT DEFAULT 'not_verified'`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "last_verified_at" TIMESTAMP(3)`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "verified_by_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "verification_remark" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_location_history" (
        "id" TEXT NOT NULL,
        "agency_id" TEXT NOT NULL,
        "action" TEXT NOT NULL,
        "old_latitude" DOUBLE PRECISION,
        "old_longitude" DOUBLE PRECISION,
        "new_latitude" DOUBLE PRECISION,
        "new_longitude" DOUBLE PRECISION,
        "distance_meters" INTEGER,
        "status" TEXT,
        "reason" TEXT,
        "updated_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "agency_location_history_pkey" PRIMARY KEY ("id")
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "agency_location_history_agency_idx" ON "agency_location_history"("agency_id","created_at")`).catch(() => {});
    this.logger.log('AgencyLocationHistory table ready');

    // Telegram + WhatsApp notification links
    await this.$executeRawUnsafe(`ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "telegram_chat_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "whatsapp_number" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "wecom_user_id" TEXT`).catch(() => {});
    this.logger.log('Telegram/WhatsApp/WeCom columns ready');

    // Venio Deals (import จาก Venio → DB)
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "venio_deals" (
        "id" TEXT NOT NULL,
        "deal_no" TEXT NOT NULL,
        "name" TEXT,
        "value" DOUBLE PRECISION NOT NULL DEFAULT 0,
        "agency_code" TEXT,
        "agency_id" TEXT,
        "agency_name" TEXT,
        "seller" TEXT,
        "stage" TEXT,
        "expected_close_date" TIMESTAMP(3),
        "probability" DOUBLE PRECISION NOT NULL DEFAULT 0,
        "notes" TEXT,
        "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "venio_deals_pkey" PRIMARY KEY ("id")
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "venio_deals_deal_no_key" ON "venio_deals"("deal_no")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "venio_deals_agency_idx" ON "venio_deals"("agency_id")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "venio_deals_stage_idx" ON "venio_deals"("stage")`).catch(() => {});
    this.logger.log('VenioDeal table ready');

    // one-time i18n cleanup — แปล in-app notification เก่าที่ยังเป็นไทย → English
    // (records ที่ถูกส่งก่อน i18n fix); UPDATE เป็น idempotent กลายเป็น no-op หลังรันครั้งแรก
    const nt: [string, string][] = [
      ['🔴 Report ค้างเกินกำหนด', '🔴 Reports over SLA'],
      ['⭐ มี Report ค้าง', '⭐ Pending reports'],
      ['📋 ยังไม่ได้สร้างแผนวันนี้', '📋 No plan created today'],
      ['⚠️ Sales ยังไม่สร้างแผนวันนี้', '⚠️ Sales has no plan today'],
      ['📣 เรื่องถูกส่งต่อผู้จัดการ', '📣 Escalated to management'],
      ['📊 ดีลที่ต้องดูแลวันนี้', '📊 Deals to follow up today'],
    ];
    for (const [th, en] of nt) {
      await this.$executeRawUnsafe(
        `UPDATE "in_app_notifications" SET "title" = $1 WHERE "title" = $2`, en, th,
      ).catch(() => {});
    }
    // parametric titles/bodies — ใช้ regex แทนค่าพารามิเตอร์ (…) ด้วย LIKE
    await this.$executeRawUnsafe(
      `UPDATE "in_app_notifications" SET "title" = 'Tomorrow''s plan incomplete' WHERE "title" LIKE 'พรุ่งนี้แผนไม่ครบ%'`,
    ).catch(() => {});
    await this.$executeRawUnsafe(
      `UPDATE "in_app_notifications" SET "body" = 'Please schedule your plans.' WHERE "body" LIKE 'กรุณาจัดตารางงาน%'`,
    ).catch(() => {});
    this.logger.log('i18n notification cleanup done');

    // Daily Planning Compliance settings (single-row config)
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "daily_planning_compliance_settings" (
        "id" TEXT PRIMARY KEY,
        "min_sales" INTEGER NOT NULL DEFAULT 3,
        "min_closer" INTEGER NOT NULL DEFAULT 3,
        "check_time" TEXT NOT NULL DEFAULT '07:30',
        "manager_time" TEXT NOT NULL DEFAULT '07:45',
        "escalation_time" TEXT NOT NULL DEFAULT '08:00',
        "enabled" BOOLEAN NOT NULL DEFAULT false,
        "last_l1_date" TEXT,
        "last_l2_date" TEXT,
        "last_l3_date" TEXT,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(
      `INSERT INTO "daily_planning_compliance_settings" ("id") VALUES ('singleton') ON CONFLICT ("id") DO NOTHING`,
    ).catch(() => {});
    this.logger.log('DailyPlanningComplianceSetting table ready');

    // Original message fields on agencies (register contact)
    await this.$executeRawUnsafe(`ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "original_message" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "original_message_file" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "original_message_file_name" TEXT`).catch(() => {});

    // Note field on customer leads (register contact)
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "note" TEXT`).catch(() => {});

    // Venio import fields on agencies
    for (const col of ['youtube TEXT', 'venio_code TEXT', 'tax_id TEXT', 'customer_alias TEXT', 'contact_name TEXT', 'contact_position TEXT', 'language TEXT', 'interested_in TEXT']) {
      await this.$executeRawUnsafe(`ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "${col.split(' ')[0]}" ${col.split(' ')[1]}`).catch(() => {});
    }

    // Seed scheduled-notification settings (ให้เปิด/ปิดได้จากหน้า Notification Center)
    // [notifType, label, cronTime, line]
    const notifSeed: [string, string, string, boolean][] = [
      ['visit_no_plan', 'No Plan Reminder', '0 9 * * *', false],
      ['visit_escalate', 'Escalate No Plan', '0 10 * * *', false],
      ['visit_sla', 'Pending Reports (SLA)', '0 14 * * *', false],
      ['deal_digest', 'Deals to Follow Up', '5 8 * * *', false],
      // its time can be changed on the Notification Center page (deals/follow-up-daily.service.ts)
      ['follow_up_daily', 'Daily Follow-up List', '10 8 * * *', false],
      ['dpc_l1', 'Daily Planning · L1 Notify Sales', '30 7 * * *', true],
      ['dpc_l2', 'Daily Planning · L2 Notify Manager', '45 7 * * *', true],
      ['dpc_l3', 'Daily Planning · L3 Re-alert', '0 8 * * *', true],
      ['plan_reminder', 'Plan Reminder', '0 17 * * *', true],
      ['plan_escalation', 'Plan Escalation', '30 17 * * *', true],
      ['contract_expiry', 'Contract Expiry Alert', '15 8 * * *', false],
      ['daily_reminders', 'Daily Reminders (No visit / No sales)', '0 8 * * *', false],
      ['pr_morning', 'PR Morning Alert', '30 8 * * *', false],
      ['confirm_appointment', 'Confirm Appointment', '*/15 * * * *', true],
      ['notif_daily', 'Daily Schedule Push', '0 8 * * *', true],
      ['notif_summary', 'Evening Summary', '0 18 * * *', true],
      ['notif_tomorrow', "Tomorrow's Plans", '0 19 * * *', true],
      ['notif_underplanned', 'Underplanned Warning (<3)', '30 19 * * *', true],
      // the six scheduled jobs that ran with no switch until 2026-09-22 (scheduled-jobs.ts)
      ...SCHEDULED_JOB_SEED,
    ];
    for (const [nt, label, cron, line] of notifSeed) {
      await this.$executeRawUnsafe(
        `INSERT INTO "notification_settings" ("id","notif_type","label","is_enabled","cron_time","channel_in_app","channel_push","channel_line","channel_email","channel_sms","updated_at")
         VALUES ($1,$2,$3,true,$4,true,false,$5,false,false,CURRENT_TIMESTAMP) ON CONFLICT ("notif_type") DO NOTHING`,
        nt, nt, label, cron, line,
      ).catch(() => {});
    }
    this.logger.log('Scheduled notification settings seeded');

    // Every notification and the four channel masters (notification-gate/registry.ts). A switch that
    // already exists is never overwritten; a new one starts as the notification runs today.
    for (const [nt, label, on] of seedRows()) {
      await this.$executeRawUnsafe(
        `INSERT INTO "notification_settings" ("id","notif_type","label","is_enabled","cron_time","channel_in_app","channel_push","channel_line","channel_email","channel_sms","updated_at")
         VALUES ($1,$2,$3,$4,'',true,false,true,false,false,CURRENT_TIMESTAMP) ON CONFLICT ("notif_type") DO NOTHING`,
        nt, nt, label, on,
      ).catch(() => {});
    }
    // Once only: the jobs that never ran (they needed NOTIFY_ENABLED / DAILY_SUMMARY_ENABLED) but
    // whose cards said "On" are switched off, so removing that requirement starts nothing new.
    const marker = await this.$queryRawUnsafe<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM "notification_settings" WHERE "notif_type" = $1`, OFF_AT_DEPLOY_MARKER,
    ).catch(() => [{ n: 1 }]);
    if (!marker[0]?.n) {
      await this.$executeRawUnsafe(
        `UPDATE "notification_settings" SET "is_enabled" = false, "updated_at" = CURRENT_TIMESTAMP WHERE "notif_type" = ANY($1::text[])`,
        OFF_AT_DEPLOY_2026_09,
      ).catch((e) => this.logger.warn(`switch-off at deploy: ${(e as Error).message}`));
      await this.$executeRawUnsafe(
        `INSERT INTO "notification_settings" ("id","notif_type","label","is_enabled","cron_time","updated_at")
         VALUES ($1,$1,'(marker) never-run jobs switched off once, 2026-09',false,'',CURRENT_TIMESTAMP) ON CONFLICT ("notif_type") DO NOTHING`,
        OFF_AT_DEPLOY_MARKER,
      ).catch(() => {});
      this.logger.log(`Notification switches: ${OFF_AT_DEPLOY_2026_09.length} never-run jobs switched off (once)`);
    }
    this.logger.log('Notification switches ready');

    // ── Management task flow: สถานะใหม่ + ฟิลด์สำหรับ มอบหมาย→ทำ→ส่งตรวจ→อนุมัติ ──
    for (const v of ['waiting', 'submitted']) {
      await this.$executeRawUnsafe(`ALTER TYPE "TaskStatus" ADD VALUE IF NOT EXISTS '${v}'`).catch(() => {});
    }
    for (const [col, type] of [
      ['checklist', 'JSONB DEFAULT \'[]\''], ['started_at', 'TIMESTAMP(3)'], ['submitted_at', 'TIMESTAMP(3)'],
      ['approved_at', 'TIMESTAMP(3)'], ['approved_by_id', 'TEXT'], ['reject_reason', 'TEXT'],
      ['project_name', 'TEXT'], ['unit_no', 'TEXT'],
    ] as [string, string][]) {
      await this.$executeRawUnsafe(`ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "${col}" ${type}`).catch(() => {});
    }
    this.logger.log('Management task fields ready');

    // ── Legacy separation fields (customer_leads / bookings / agencies) ──
    const legacyCols: [string, string][] = [
      ['data_source', "TEXT DEFAULT 'system'"], ['data_scope', "TEXT DEFAULT 'operational'"],
      ['report_eligible', 'BOOLEAN DEFAULT true'], ['import_batch_id', 'TEXT'],
      ['imported_by_user_id', 'TEXT'],
      ['imported_at', 'TIMESTAMP(3)'], ['original_created_at', 'TIMESTAMP(3)'],
      ['external_record_id', 'TEXT'], ['activated_at', 'TIMESTAMP(3)'], ['activated_by_user_id', 'TEXT'],
    ];
    // รวมเป็น ALTER เดียวต่อตาราง — แยกทีละคอลัมน์ทำให้ migration timeout
    const addCols = legacyCols.map(([c, t]) => `ADD COLUMN IF NOT EXISTS "${c}" ${t}`).join(', ');
    for (const table of ['customer_leads', 'bookings', 'agencies']) {
      await this.$executeRawUnsafe(`ALTER TABLE "${table}" ${addCols}`).catch(() => {});
      await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "${table}_data_scope_idx" ON "${table}" ("data_scope")`).catch(() => {});
      // เห็นเฉพาะผู้ import — index รองรับ query legacy ตามผู้นำเข้า
      await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "${table}_scope_importer_idx" ON "${table}" ("data_scope", "imported_by_user_id")`).catch(() => {});
    }
    // ── Import Batch: บันทึกทุกครั้งที่ import (ใคร/ไฟล์อะไร/ผล) ──
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "import_batches" (
        "id" TEXT PRIMARY KEY,
        "entity" TEXT NOT NULL,
        "source" TEXT NOT NULL,
        "file_name" TEXT,
        "imported_by_user_id" TEXT,
        "total_count" INTEGER NOT NULL DEFAULT 0,
        "created_count" INTEGER NOT NULL DEFAULT 0,
        "updated_count" INTEGER NOT NULL DEFAULT 0,
        "skipped_count" INTEGER NOT NULL DEFAULT 0,
        "error_count" INTEGER NOT NULL DEFAULT 0,
        "errors" JSONB,
        "status" TEXT NOT NULL DEFAULT 'completed',
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "import_batches_entity_importer_idx" ON "import_batches" ("entity", "imported_by_user_id")`).catch(() => {});
    this.logger.log('Legacy separation fields ready');

    // ── Workflow Automation Engine (WF13 events + WF10 timeline) ──
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "workflow_events" (
        "id" TEXT PRIMARY KEY, "type" TEXT NOT NULL, "entity" TEXT NOT NULL, "entity_id" TEXT NOT NULL,
        "payload" JSONB, "actor_id" TEXT, "status" TEXT NOT NULL DEFAULT 'pending', "error" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "workflow_events_entity_idx" ON "workflow_events" ("entity", "entity_id")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "workflow_events_type_idx" ON "workflow_events" ("type", "created_at")`).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "deal_timeline" (
        "id" TEXT PRIMARY KEY, "entity" TEXT NOT NULL, "entity_id" TEXT NOT NULL, "type" TEXT NOT NULL,
        "message" TEXT NOT NULL, "meta" JSONB, "actor_id" TEXT, "actor_name" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "deal_timeline_entity_idx" ON "deal_timeline" ("entity", "entity_id", "created_at")`).catch(() => {});
    this.logger.log('Workflow engine tables ready');

    // ── Advertising Support Request (Campaign Module 1) ──
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "advertising_requests" (
        "id" TEXT PRIMARY KEY, "request_no" TEXT UNIQUE NOT NULL, "agency_id" TEXT NOT NULL,
        "campaign_name" TEXT, "campaign_type" TEXT, "objective" TEXT, "projects" TEXT[] DEFAULT '{}',
        "budget_requested" DOUBLE PRECISION, "budget_approved" DOUBLE PRECISION, "budget_category" TEXT, "payment_method" TEXT,
        "period_from" DATE, "period_to" DATE, "channels" JSONB, "target_audience" TEXT, "sales_expectation" TEXT,
        "conversion_rate" TEXT, "ad_design" TEXT, "fee_amount" DOUBLE PRECISION, "fee_inclusive" BOOLEAN,
        "stage" TEXT NOT NULL DEFAULT 'draft', "approvals" JSONB, "reject_reason" TEXT, "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "advertising_requests_stage_idx" ON "advertising_requests" ("stage")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "advertising_requests_agency_idx" ON "advertising_requests" ("agency_id")`).catch(() => {});
    this.logger.log('Advertising request table ready');

    // ── Advertising Modules 2–6: lifecycle sub-records + post-campaign evaluation ──
    await this.$executeRawUnsafe(`ALTER TABLE "advertising_requests" ADD COLUMN IF NOT EXISTS "evaluation" JSONB`).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "advertising_entries" (
        "id" TEXT PRIMARY KEY,
        "request_id" TEXT NOT NULL,
        "kind" TEXT NOT NULL,
        "data" JSONB NOT NULL DEFAULT '{}',
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "advertising_entries_request_kind_idx" ON "advertising_entries" ("request_id", "kind")`).catch(() => {});
    this.logger.log('Advertising entries table ready');

    // ── ตรวจก่อนวางแผน (P): ADS / Promotion / Open-Close ──
    await this.$executeRawUnsafe(
      `ALTER TABLE "agency_activity_marks" ADD COLUMN IF NOT EXISTS "pre_check" JSONB`,
    ).catch(() => {});
    this.logger.log('Matrix plan pre-check field ready');

    // ── Deals: วันเริ่มต้นของข้อมูลที่ถือว่าใช้งานจริง ──
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "deals_settings" (
        "id" TEXT PRIMARY KEY DEFAULT 'singleton',
        "start_date" TEXT,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    // ค่าเริ่มต้น 2026-07-20 (จันทร์) ตามที่ Management กำหนด — แก้ได้ในหน้า Deals
    await this.$executeRawUnsafe(
      `INSERT INTO "deals_settings" ("id", "start_date", "updated_at")
       VALUES ('singleton', '2026-07-20', CURRENT_TIMESTAMP)
       ON CONFLICT ("id") DO NOTHING`,
    ).catch(() => {});
    this.logger.log('Deals start-date setting ready');

    // ── ข้อมูล agency ที่บังคับตอนสร้างใหม่ (หัวข้อ 3-6) ──
    await this.$executeRawUnsafe(`
      ALTER TABLE "agencies"
        ADD COLUMN IF NOT EXISTS "is_new_agency" BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS "office_type" TEXT,
        ADD COLUMN IF NOT EXISTS "photos" JSONB NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS "existing_relationship" TEXT
    `).catch(() => {});
    // agency เดิมที่มี physical office อยู่แล้ว เดาประเภทให้ก่อน ผู้ใช้แก้ทีหลังได้
    await this.$executeRawUnsafe(
      `UPDATE "agencies" SET "office_type" = 'physical_office'
       WHERE "office_type" IS NULL AND "physical_office" = true`,
    ).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "lead_type" TEXT`).catch(() => {});
    // National ID / Tax ID ของ lead — ต้องไม่ซ้ำ (partial unique index: อนุญาต NULL ได้หลายแถว)
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "national_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(
      `CREATE UNIQUE INDEX IF NOT EXISTS "customer_leads_national_id_key" ON "customer_leads" ("national_id") WHERE "national_id" IS NOT NULL`,
    ).catch((e) => this.logger.warn(`national_id unique index skipped: ${e?.message ?? e}`));
    // Help Request แนบไฟล์/สกรีนช็อต
    await this.$executeRawUnsafe(`ALTER TABLE "help_requests" ADD COLUMN IF NOT EXISTS "attachments" JSONB NOT NULL DEFAULT '[]'`).catch(() => {});
    // Deal report status (Follow-up/Report Status ที่ Sales เลือกเอง)
    await this.$executeRawUnsafe(`ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "report_status" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "quota_category" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "discussion_topics" TEXT[] NOT NULL DEFAULT '{}'`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "customer_kind" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "appointment_status" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "brought_customer" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "interested_projects" TEXT[] NOT NULL DEFAULT '{}'`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "sale_ids" TEXT[] NOT NULL DEFAULT '{}'`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "interested_quota" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3)`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "delete_reason" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "deleted_by_id" TEXT`).catch(() => {});
    // One-time move of the legacy single lead `note` into the per-lead conversation thread (now
    // "General Note"). Atomic + idempotent: inserts one 'conversation' record per non-empty note
    // (dated to the lead's creation, marked imported), then clears the source note so re-runs no-op.
    await this.$executeRawUnsafe(`
      WITH migrated AS (
        INSERT INTO "customer_records" ("id", "customer_lead_id", "kind", "data", "created_at", "updated_at")
        SELECT gen_random_uuid()::text, "id", 'conversation',
               jsonb_build_object('note', "note", 'imported', true), "created_at", "created_at"
        FROM "customer_leads" WHERE "note" IS NOT NULL AND btrim("note") <> ''
        RETURNING "customer_lead_id"
      )
      UPDATE "customer_leads" SET "note" = NULL WHERE "id" IN (SELECT "customer_lead_id" FROM migrated)
    `).catch(() => {});
    // Align employee active status with the linked user — a deactivated user must not leave an active
    // employee behind in staff pickers. Idempotent: only flips active employees of inactive users.
    await this.$executeRawUnsafe(`UPDATE "employees" SET "is_active"=false WHERE "is_active"=true AND "user_id" IN (SELECT "id" FROM "users" WHERE "is_active"=false)`).catch(() => {});
    // backfill saleIds from the legacy single saleId so existing assignments surface on My Day
    await this.$executeRawUnsafe(`UPDATE "office_visits" SET "sale_ids" = ARRAY["sale_id"] WHERE "sale_id" IS NOT NULL AND ("sale_ids" IS NULL OR array_length("sale_ids",1) IS NULL)`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "interested_projects" TEXT[] NOT NULL DEFAULT '{}'`).catch(() => {});
    // Online-lead contact channel (registration) — powers the CRM 360 channel breakdown. Additive/nullable.
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "online_channel" TEXT`).catch(() => {});
    // Office-visit online contact channel (prefilled from the online lead on Convert) — CRM 360 Online Lead Channels.
    await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "online_channel" TEXT`).catch(() => {});
    // Per-deal customer source + repeat marker (Customer Repeat feature). Additive/nullable.
    await this.$executeRawUnsafe(`ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "customer_source" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "is_repeat" BOOLEAN NOT NULL DEFAULT false`).catch(() => {});
    // Normalize the 'Love It' project-name variants (LOVEIT / Love it / …) to the canonical 'Love It'
    // across bookings (scalar projectName + the interestedProjects array). Idempotent: only rows still
    // holding a variant are touched. Match = case-insensitive, spaces ignored, so only exact Love-It
    // variants are affected (never e.g. "Love It Villa").
    await this.$executeRawUnsafe(`UPDATE "bookings" SET "project_name"='Love It' WHERE "project_name" IS NOT NULL AND lower(replace("project_name",' ',''))='loveit' AND "project_name"<>'Love It'`).catch(() => {});
    await this.$executeRawUnsafe(`UPDATE "bookings" SET "interested_projects" = ARRAY(SELECT CASE WHEN lower(replace(x,' ',''))='loveit' THEN 'Love It' ELSE x END FROM unnest("interested_projects") AS x) WHERE EXISTS (SELECT 1 FROM unnest("interested_projects") AS x WHERE lower(replace(x,' ',''))='loveit' AND x<>'Love It')`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "booking_synced_at" TIMESTAMP(3)`).catch(() => {});
    // Staff Calendar — ตารางงาน/วันหยุดพนักงาน
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "staff_schedules" (
        "id" TEXT PRIMARY KEY,
        "employee_id" TEXT NOT NULL,
        "date" DATE NOT NULL,
        "type" TEXT NOT NULL DEFAULT 'working',
        "start_time" TEXT,
        "end_time" TEXT,
        "note" TEXT,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "staff_schedules_date_idx" ON "staff_schedules" ("date")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "staff_schedules_employee_idx" ON "staff_schedules" ("employee_id")`).catch(() => {});
    // Report status ฝั่ง Lead ด้วย (Sales ตั้งได้จากหน้า Lead / Visit report)
    await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "report_status" TEXT`).catch(() => {});
    // Lead Qualification 5 หัวข้อ
    for (const col of ['qual_budget', 'qual_project', 'qual_unit_type', 'qual_timeline', 'qual_purpose']) {
      await this.$executeRawUnsafe(`ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "${col}" TEXT`).catch(() => {});
    }
    this.logger.log('Agency profile fields ready');

    // ── People structure: Department / Position / Zone + ฟิลด์ใหม่ของ Employee ──
    await this.$executeRawUnsafe(
      `ALTER TABLE "departments" ADD COLUMN IF NOT EXISTS "sort_order" INTEGER NOT NULL DEFAULT 0`,
    ).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "job_positions" (
        "id" TEXT PRIMARY KEY,
        "code" TEXT NOT NULL UNIQUE,
        "name" TEXT NOT NULL,
        "department_id" TEXT,
        "sort_order" INTEGER NOT NULL DEFAULT 0,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "work_zones" (
        "id" TEXT PRIMARY KEY,
        "code" TEXT NOT NULL UNIQUE,
        "name" TEXT NOT NULL,
        "sort_order" INTEGER NOT NULL DEFAULT 0,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`
      ALTER TABLE "employees"
        ADD COLUMN IF NOT EXISTS "nickname" TEXT,
        ADD COLUMN IF NOT EXISTS "photo_url" TEXT,
        ADD COLUMN IF NOT EXISTS "department_id" TEXT,
        ADD COLUMN IF NOT EXISTS "position_id" TEXT,
        ADD COLUMN IF NOT EXISTS "zone_id" TEXT,
        ADD COLUMN IF NOT EXISTS "reports_to_id" TEXT,
        ADD COLUMN IF NOT EXISTS "permissions" JSONB NOT NULL DEFAULT '{}'::jsonb
    `).catch(() => {});
    for (const [col, idx] of [['department_id', 'employees_department_id_idx'],
      ['position_id', 'employees_position_id_idx'], ['zone_id', 'employees_zone_id_idx']]) {
      await this.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "${idx}" ON "employees" ("${col}")`,
      ).catch(() => {});
    }
    await this.seedPeopleMasterData();
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_transfer_requests" (
        "id" TEXT PRIMARY KEY,
        "agency_id" TEXT NOT NULL,
        "from_employee_id" TEXT,
        "to_employee_id" TEXT NOT NULL,
        "requested_by_id" TEXT NOT NULL,
        "reason" TEXT,
        "kind" TEXT NOT NULL DEFAULT 'transfer',
        "status" TEXT NOT NULL DEFAULT 'pending',
        "decided_by_id" TEXT,
        "decided_at" TIMESTAMP(3),
        "decision_note" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "atr_status_idx" ON "agency_transfer_requests" ("status")`).catch(() => {});
    this.logger.log('Agency transfer requests ready');
    this.logger.log('People structure (department/position/zone) ready');

    // CTN Booking integration: the outbound queue and the inbound dedup log.
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "ctn_outbox" (
        "id" TEXT NOT NULL,
        "event_type" TEXT NOT NULL,
        "payload" JSONB NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'pending',
        "attempts" INTEGER NOT NULL DEFAULT 0,
        "last_error" TEXT,
        "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "processed_at" TIMESTAMP(3),
        CONSTRAINT "ctn_outbox_pkey" PRIMARY KEY ("id")
      )`).catch(() => {});
    await this.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "ctn_outbox_status_idx" ON "ctn_outbox" ("status", "next_attempt_at")`,
    ).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "ctn_inbox" (
        "id" TEXT NOT NULL,
        "external_event_id" TEXT NOT NULL,
        "event_type" TEXT NOT NULL,
        "payload" JSONB NOT NULL,
        "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "ctn_inbox_pkey" PRIMARY KEY ("id")
      )`).catch(() => {});
    await this.$executeRawUnsafe(
      `CREATE UNIQUE INDEX IF NOT EXISTS "ctn_inbox_external_event_id_key" ON "ctn_inbox" ("external_event_id")`,
    ).catch(() => {});
    this.logger.log('CTN Booking integration tables ready');

    // Quota value rename: 'Sub-Ing-Sis' → 'Sap-Ing-Sith' (stored value in office_visits + bookings).
    // Idempotent: no-op once existing rows are migrated. Code constants use the new spelling, so old
    // rows must be updated or they'd drop out of the CRM 360 Demand chart / show blank in dropdowns.
    await this.$executeRawUnsafe(
      `UPDATE "office_visits" SET "interested_quota" = 'Sap-Ing-Sith' WHERE "interested_quota" = 'Sub-Ing-Sis'`,
    ).catch(() => {});
    await this.$executeRawUnsafe(
      `UPDATE "bookings" SET "quota_category" = 'Sap-Ing-Sith' WHERE "quota_category" = 'Sub-Ing-Sis'`,
    ).catch(() => {});
    this.logger.log('Quota rename Sub-Ing-Sis → Sap-Ing-Sith done');

    // ── Agency Promotion Management ─────────────────────────────
    await this.ensureAgencyPromotionTables();

    // ── respond.io integration (read-only mirror tables) ─────────
    await this.ensureRespondIoTables();

    // ── LINE Contacts & Audience Management ──────────────────────
    await this.ensureLineContactTables();

    // ── Agency Onboarding (7 phases) ─────────────────────────────
    await this.ensureAgencyOnboardingTables();

    // ── Omnichannel Overview (daily rollup) ──────────────────────
    await this.ensureOmnichannelTables();

    // ── Multi-Location Inventory (Baseline v1.0 · module 3) ──────
    await this.ensureInventoryTables();

    // ── Purchase Request → stock receipt (Baseline v1.0 · module 2) ──
    await this.ensurePrStockColumns();

    // ── Brochure Distribution (Baseline v1.0 · module 4) ─────────
    await this.ensureDistributionTables();

    // ── Construction Schedule Update (Baseline v1.0 · module 1) ──
    await this.ensureConstructionTables();

    // ── Promotion Selling Quota (Baseline v1.0 · module 5) ───────
    await this.ensureQuotaTables();

    // ── Internal / External promotion messages (Baseline v1.0 · module 6) ──
    await this.ensurePromotionMessageTables();

    // ── SOP → Training & Test (Baseline v1.0 · module 7) ─────────
    await this.ensureTrainingTestTables();

    // ── Notification outbox (Baseline v1.0 · module 8) ───────────
    await this.ensureNotificationOutboxTables();

    // ── LINE OA rich menus (staff / agency / default) ─────────────
    await this.ensureLineRichMenuTables();

    // ── Phase 1 · Core Sales Architecture — Holding + Reservation merge ──
    await this.applyHoldingReservationMerge();

    // ── Phase 2 · Financial — payment plans, schedules, transactions, reminders ──
    await this.ensurePaymentTables();

    // ── Phase 3 · Commission — per-deal entries, their events, and the basis columns ──
    await this.ensureCommissionTables();

    // ── Phase 4 · Visit — six nullable columns on office_visits ──
    await this.ensureVisitColumns();

    // ── Gallery Appointments · PR 1 — booking columns, optional agency, change history ──
    await this.ensureGalleryAppointments();

    // ── Gallery Appointments · PR 3 — the office visit an arrival creates ──
    await this.ensureArrivalColumns();

    // ── Office Visit · Old Customer report — four nullable / defaulted columns ──
    await this.ensureOldCustomerVisitColumns();

    // ── Commission · PR 1 — agency type + contract rate, company defaults, rate history ──
    await this.ensureAgencyCommissionRate();

    // ── Commission · PR 2 — the rate a deal was pre-filled with ──
    await this.ensureDealRatePrefill();

    // ── Deal journey (owner, 2026-12-10) — the one step only a person can say ──
    await this.ensureDealJourney();

    // ── Commission · PR 3 — the Cash Bonus line ──
    await this.$executeRawUnsafe(
      `ALTER TABLE "deal_commissions" ADD COLUMN IF NOT EXISTS "line_kind" TEXT NOT NULL DEFAULT 'commission'`,
    ).catch((e) => this.logger.warn(`deal_commissions.line_kind: ${(e as Error).message}`));
    this.logger.log('Commission line kind ready');

    // ── A6 · Promotions do not stack (owner, 2026-10-08) — the per-promotion opt-out ──
    // Default false on purpose: best-of is the rule, and `stackable` is the deliberate exception.
    // Existing rows therefore all become non-stacking, which is the point of the change — a deal
    // that matched two promotions of one kind was adding both to the commission basis.
    await this.$executeRawUnsafe(
      `ALTER TABLE "agency_promotions" ADD COLUMN IF NOT EXISTS "stackable" BOOLEAN NOT NULL DEFAULT false`,
    ).catch((e) => this.logger.warn(`agency_promotions.stackable: ${(e as Error).message}`));
    this.logger.log('Promotion stacking flag ready');

    // ── A2 · Rental deals (owner, 2026-10-08) — three additive columns on bookings ──
    // `deal_type` defaults to 'sale' because every row that predates this change IS a sale; leaving
    // it null would create a third state each report would have to decide about. Nothing is
    // backfilled beyond that default, and no existing figure moves: a rental has to be entered as
    // one before any total changes.
    await this.$executeRawUnsafe(
      `ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "deal_type" TEXT NOT NULL DEFAULT 'sale'`,
    ).catch((e) => this.logger.warn(`bookings.deal_type: ${(e as Error).message}`));
    await this.$executeRawUnsafe(
      `ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "rent_monthly" DOUBLE PRECISION`,
    ).catch((e) => this.logger.warn(`bookings.rent_monthly: ${(e as Error).message}`));
    await this.$executeRawUnsafe(
      `ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "rent_months" INTEGER`,
    ).catch((e) => this.logger.warn(`bookings.rent_months: ${(e as Error).message}`));
    this.logger.log('Rental deal columns ready');

    // ── Budget ranges — customers' old free-text budgets become ranges, once (owner, 2026-09-29) ──
    await this.convertBudgetsToBands();

    // -- Stage 2 - one shared attachments table for any record --
    await this.ensureAttachments();
    await this.ensureVisitAttendees();
    await this.ensureNotificationRef();
    await this.ensureTaskOrigins();
    await this.clearManagerNotificationPrefs();
    await this.ensureHoldingUnits();
    await this.ensureActivityTimeColumns();
    await this.ensureMaterialRequests();
    await this.ensureEnglishTaskTexts();
    await this.ensureMgmtDocumentsAndMeetings();
    // after the documents table: the tags hang off it
    await this.ensureDocumentTags();
    await this.ensureTargetList();
    // #15 (owner, 2026-12-15): the viewing date on a booking - one nullable column, additive only
    await applyBookingMigrations(this).catch((e) => this.logger.warn(`Booking viewing date NOT ready: ${String(e).slice(0, 200)}`));
    // Onboarding checklist topics (owner, 2026-12-15, #44): additive, seeded from the fixed list; the page uses that list until this has run.
    await applyOnboardingChecklistMigrations(this, this.logger).catch((e) => this.logger.warn(`Onboarding checklist topics NOT ready: ${(e as Error).message}`));
    await applyInboxDepartmentMigrations(this, this.logger).catch((e) => this.logger.warn(`Inbox departments: ${(e as Error).message}`));
    // Promotion audience + Standard Terms (owner, 2026-12-15): additive only; logs "Promotion audience and terms ready"
    await applyAudienceTermsMigrations(this).catch((e) => this.logger.warn(`Promotion audience and terms NOT ready: ${(e as Error).message}`));
    // #29 / #30 (owner, 2026-12-15): a task's department and channel, and training stages - additive only
    await applyTaskDepartmentTrainingMigrations(this).catch((e) => this.logger.warn(String((e as Error).message ?? e)));
    await applyMaterialsInventoryMigrations(this).catch((e) => this.logger.warn(`materials-inventory: ${(e as Error).message}`));
    // After-viewing journey (owner, 2026-12-15, #32): two new tables; the undo is in the file.
    await applyViewingJourneyMigrations(this).then(() => this.logger.log('Viewing journey tables ready')).catch((e) => this.logger.error(`Viewing journey tables: ${(e as Error).message}`));
  }

  /**
   * The system's own words in tasks it already wrote, translated (2026-11-18).
   *
   * The visit follow-up task was created with a Thai description long after the app went English
   * - 251 tasks on production, shown as Thai in the agency's Tasks tab. task-texts.ts now holds the
   * English; this puts the same English on the rows already written. Exact matches only: a task
   * somebody typed is never touched, and a customer's name in a title is not the system's word.
   *
   * Idempotent - once translated nothing matches, so every later boot changes no rows. To undo,
   * the reverse UPDATE with the strings swapped (LEGACY_TASK_TEXT in task-texts.ts).
   */
  private async ensureEnglishTaskTexts() {
    const steps: [string, unknown[]][] = [
      [`UPDATE "tasks" SET "description" = $1 WHERE "description" = $2`, [TASK_TEXT.visitFollowUp, LEGACY_TASK_TEXT.visitFollowUp]],
      [`UPDATE "tasks" SET "description" = $1 WHERE "description" = $2`, [TASK_TEXT.noVisit45Days, LEGACY_TASK_TEXT.noVisit45Days]],
      [`UPDATE "tasks" SET "description" = replace("description", $1, ' - step ') WHERE "description" LIKE 'Workflow: %' AND position($1 in "description") > 0`, [LEGACY_TASK_TEXT.workflowStepSuffix]],
    ];
    let changed = 0;
    for (const [sql, args] of steps) {
      changed += await this.$executeRawUnsafe(sql, ...args).catch((e) => {
        this.logger.warn(`task text translation step failed: ${(e as Error).message}`);
        return 0;
      });
    }
    this.logger.log(`Task texts in English (${changed} rows translated this boot)`);
  }

  /**
   * Marketing Material Requests (2026-11-18) - one new table, nothing altered.
   *
   * The items are a JSON column rather than a child table: a request is read and written whole,
   * its lines are never queried on their own, and the stock they turn into is recorded where
   * stock already lives (`stock_transactions`, `stock_distributions`) at the moment of delivery.
   *
   * Additive and idempotent. To undo:
   *   DROP TABLE "material_requests";
   * (and remove 'material_request' rows from "attachments" if any were uploaded).
   */
  /**
   * Company Documents and Meetings on the Management page (owner, 2026-11-30).
   *
   * Three new tables, nothing existing touched. Files are NOT stored here: they are rows in the
   * shared "attachments" table (entity company_document / meeting). Deletes are soft - deleted_at
   * and deleted_by_id - so a removed document or meeting keeps who removed it and when.
   *
   * To undo: DROP TABLE "meeting_action_items"; DROP TABLE "meetings"; DROP TABLE "company_documents";
   */
  private async ensureMgmtDocumentsAndMeetings() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "company_documents" (
        "id" TEXT PRIMARY KEY,
        "title" TEXT NOT NULL,
        "category" TEXT NOT NULL,
        "description" TEXT,
        "created_by_id" TEXT,
        "updated_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "deleted_at" TIMESTAMP(3),
        "deleted_by_id" TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS "company_documents_category_idx" ON "company_documents" ("category")`,
      `CREATE INDEX IF NOT EXISTS "company_documents_deleted_at_idx" ON "company_documents" ("deleted_at")`,
      `CREATE TABLE IF NOT EXISTS "meetings" (
        "id" TEXT PRIMARY KEY,
        "type" TEXT NOT NULL,
        "title" TEXT NOT NULL,
        "meeting_date" DATE NOT NULL,
        "start_time" TEXT,
        "attendee_ids" TEXT[] NOT NULL DEFAULT '{}',
        "agenda" TEXT,
        "minutes" TEXT,
        "created_by_id" TEXT,
        "updated_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "deleted_at" TIMESTAMP(3),
        "deleted_by_id" TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS "meetings_meeting_date_idx" ON "meetings" ("meeting_date")`,
      `CREATE INDEX IF NOT EXISTS "meetings_deleted_at_idx" ON "meetings" ("deleted_at")`,
      `CREATE TABLE IF NOT EXISTS "meeting_action_items" (
        "id" TEXT PRIMARY KEY,
        "meeting_id" TEXT NOT NULL REFERENCES "meetings"("id") ON DELETE CASCADE,
        "text" TEXT NOT NULL,
        "responsible_id" TEXT,
        "due_date" DATE,
        "task_id" TEXT,
        "sort_order" INTEGER NOT NULL DEFAULT 0,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "deleted_at" TIMESTAMP(3),
        "deleted_by_id" TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS "meeting_action_items_meeting_id_idx" ON "meeting_action_items" ("meeting_id")`,
      // One task per action item, ever: "Make it a task" claims the item with a conditional update
      // and this index is the backstop if two clicks race. NULLs do not collide in Postgres.
      `CREATE UNIQUE INDEX IF NOT EXISTS "meeting_action_items_task_id_key" ON "meeting_action_items" ("task_id")`,
      // The topics each person brings to a meeting (owner, 2026-12-05). A new table only.
      `CREATE TABLE IF NOT EXISTS "meeting_agenda_items" (
        "id" TEXT PRIMARY KEY,
        "meeting_id" TEXT NOT NULL REFERENCES "meetings"("id") ON DELETE CASCADE,
        "text" TEXT NOT NULL,
        "topic" TEXT NOT NULL DEFAULT 'other',
        "agency_id" TEXT,
        "added_by_id" TEXT NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "deleted_at" TIMESTAMP(3),
        "deleted_by_id" TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS "meeting_agenda_items_meeting_id_idx" ON "meeting_agenda_items" ("meeting_id")`,
      `CREATE INDEX IF NOT EXISTS "meeting_agenda_items_agency_id_idx" ON "meeting_agenda_items" ("agency_id")`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`documents/meetings migration step failed: ${(e as Error).message}`));
    }
    this.logger.log('Company documents and meetings tables ready');
  }

  /**
   * People tagged on a company document, and their acknowledgement (2026-12-10). One new table and
   * one column with a default, so every existing document asks nobody and has nobody tagged - no row
   * changes. A tag is never deleted: taking somebody off sets removed_at.
   *
   * To undo: DROP TABLE "company_document_tags"; ALTER TABLE "company_documents" DROP COLUMN "require_ack";
   */
  private async ensureDocumentTags() {
    const stmts = [
      `ALTER TABLE "company_documents" ADD COLUMN IF NOT EXISTS "require_ack" BOOLEAN NOT NULL DEFAULT false`,
      `CREATE TABLE IF NOT EXISTS "company_document_tags" (
        "id" TEXT PRIMARY KEY,
        "document_id" TEXT NOT NULL REFERENCES "company_documents"("id") ON DELETE CASCADE,
        "employee_id" TEXT NOT NULL,
        "tagged_by_id" TEXT,
        "tagged_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "ack_asked_at" TIMESTAMP(3),
        "acknowledged_at" TIMESTAMP(3),
        "reminders_sent" TEXT[] NOT NULL DEFAULT '{}',
        "removed_at" TIMESTAMP(3),
        "removed_by_id" TEXT
      )`,
      // one row per document and person: tagging somebody again brings their row back
      `CREATE UNIQUE INDEX IF NOT EXISTS "company_document_tags_document_id_employee_id_key" ON "company_document_tags" ("document_id", "employee_id")`,
      `CREATE INDEX IF NOT EXISTS "company_document_tags_employee_id_idx" ON "company_document_tags" ("employee_id")`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`document tags migration step failed: ${(e as Error).message}`));
    }
    this.logger.log('Document tag and acknowledgement tables ready');
  }

  /**
   * Who is on the Manager Report's target list (2026-12-10: "Set targets - add or remove sellers").
   * One new table of changes, nothing existing touched: with no row, the list is the sellers by
   * position, exactly as before. The targets in kpi_targets are never changed by it.
   *
   * To undo: DROP TABLE "target_list_entries"; (every month's list is then the sellers by position again)
   */
  private async ensureTargetList() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "target_list_entries" (
        "id" TEXT PRIMARY KEY,
        "employee_id" TEXT NOT NULL,
        "from_period" TEXT NOT NULL,
        "on_list" BOOLEAN NOT NULL,
        "changed_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "target_list_entries_from_period_idx" ON "target_list_entries" ("from_period")`,
      `CREATE INDEX IF NOT EXISTS "target_list_entries_employee_id_idx" ON "target_list_entries" ("employee_id")`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`target list migration step failed: ${(e as Error).message}`));
    }
    this.logger.log('Target list tables ready');
  }

  private async ensureMaterialRequests() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "material_requests" (
        "id" TEXT PRIMARY KEY,
        "request_no" TEXT NOT NULL UNIQUE,
        "agency_id" TEXT NOT NULL,
        "purpose" TEXT,
        "needed_by" DATE,
        "deliver_to" TEXT,
        "note" TEXT,
        "items" JSONB NOT NULL DEFAULT '[]',
        "stage" TEXT NOT NULL DEFAULT 'draft',
        "approvals" JSONB,
        "reject_reason" TEXT,
        "delivered_at" TIMESTAMP(3),
        "delivered_by_id" TEXT,
        "location_id" TEXT,
        "received_by" TEXT,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "material_requests_agency_id_idx" ON "material_requests" ("agency_id")`,
      `CREATE INDEX IF NOT EXISTS "material_requests_stage_idx" ON "material_requests" ("stage")`,
      `CREATE INDEX IF NOT EXISTS "material_requests_created_by_id_idx" ON "material_requests" ("created_by_id")`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`material_requests migration step failed: ${(e as Error).message}`));
    }
    this.logger.log('Material request tables ready');
  }

  /**
   * #activity-report-time — the two time columns the Management Activity Report needs
   * (owner, 2026-10-30, handwritten on a printed report: "+ ADD Time").
   *
   * `plan_date` is a DATE, so until now a plan carried no time of day at all and the printed sheet
   * could not say when anything was supposed to happen. `plan_time` is the scheduled time, stored
   * as bare "HH:MM" text — a TIMESTAMP would be written in UTC and read back an hour out from the
   * date sitting next to it.
   *
   * `communication_at` is when a Call / Text actually happened. Visit Agency already has one
   * (visit_checkins.checkin_at); Call / Text had nothing, which is why it gets a column rather than
   * borrowing the report's created_at — "when the report was typed" is not "when the call was made"
   * and printing one as the other would put a number on the page that nobody can trust.
   *
   * Both nullable, both additive, no back-fill: old rows print "—", which is the truth.
   *
   * To undo:
   *   ALTER TABLE "visit_plans" DROP COLUMN "plan_time", DROP COLUMN "communication_at";
   */
  private async ensureActivityTimeColumns() {
    for (const col of [
      `ADD COLUMN IF NOT EXISTS "plan_time" TEXT`,
      `ADD COLUMN IF NOT EXISTS "communication_at" TIMESTAMP(3)`,
    ]) {
      await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ${col}`).catch(() => {});
    }
    this.logger.log('Activity time columns ready');
  }

  /**
   * Holding Unit Management, phase 1 (spec 2026-10-14).
   *
   * Two additive tables and nothing touched: a holding is its own record, pointing at a unit, a
   * booking and a lead by plain id. No foreign keys to those three on purpose - a holding is a
   * historical fact about a period of time, and deleting the deal it came from must not delete the
   * record that the company held a unit for somebody and took money for it.
   *
   * The extension rows DO cascade from their holding: an extension of a holding that no longer
   * exists is not a fact about anything.
   */
  private async ensureHoldingUnits() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "holding_units" (
        "id" TEXT PRIMARY KEY,
        "holding_no" TEXT NOT NULL UNIQUE,
        "unit_id" TEXT,
        "project" TEXT NOT NULL,
        "building" TEXT,
        "room" TEXT NOT NULL,
        "unit_size" TEXT,
        "selling_price" DOUBLE PRECISION,
        "booking_id" TEXT,
        "customer_lead_id" TEXT,
        "buyer_name" TEXT NOT NULL,
        "buyer_phone" TEXT,
        "buyer_email" TEXT,
        "buyer_note" TEXT,
        "quotation_no" TEXT,
        "quotation_date" DATE,
        "quotation_amount" DOUBLE PRECISION,
        "agency_id" TEXT,
        "agency_contact" TEXT,
        "agent_name" TEXT,
        "agent_phone" TEXT,
        "agent_email" TEXT,
        "seller_id" TEXT,
        "closer_id" TEXT,
        "manager_id" TEXT,
        "created_by_id" TEXT,
        "start_date" DATE NOT NULL,
        "hold_days" INTEGER NOT NULL,
        "expires_at" TIMESTAMP(3) NOT NULL,
        "duration_reason" TEXT,
        "status" TEXT NOT NULL DEFAULT 'active',
        "final_decision_at" TIMESTAMP(3),
        "holding_amount" DOUBLE PRECISION,
        "paid_at" DATE,
        "payment_method" TEXT,
        "payment_ref" TEXT,
        "refundable" BOOLEAN NOT NULL DEFAULT true,
        "refund_terms" TEXT,
        "refund_status" TEXT NOT NULL DEFAULT 'not_requested',
        "refund_amount" DOUBLE PRECISION,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "holding_units_status_idx" ON "holding_units"("status")`,
      `CREATE INDEX IF NOT EXISTS "holding_units_expires_at_idx" ON "holding_units"("expires_at")`,
      `CREATE INDEX IF NOT EXISTS "holding_units_seller_id_idx" ON "holding_units"("seller_id")`,
      `CREATE INDEX IF NOT EXISTS "holding_units_closer_id_idx" ON "holding_units"("closer_id")`,
      `CREATE INDEX IF NOT EXISTS "holding_units_agency_id_idx" ON "holding_units"("agency_id")`,
      `CREATE INDEX IF NOT EXISTS "holding_units_unit_id_idx" ON "holding_units"("unit_id")`,
      `CREATE INDEX IF NOT EXISTS "holding_units_refund_status_idx" ON "holding_units"("refund_status")`,
      `CREATE TABLE IF NOT EXISTS "holding_extensions" (
        "id" TEXT PRIMARY KEY,
        "holding_id" TEXT NOT NULL REFERENCES "holding_units"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        "from_expiry" TIMESTAMP(3) NOT NULL,
        "to_expiry" TIMESTAMP(3) NOT NULL,
        "reason" TEXT NOT NULL,
        "approved_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "holding_extensions_holding_id_idx" ON "holding_extensions"("holding_id")`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`holding units: ${(e as Error).message}`));
    }
    this.logger.log('Holding unit tables ready');
    await this.ensureHoldingFollowUps();
  }

  /**
   * Holding follow-ups (spec sections 4 and 5), phase 3.
   *
   * One table for both schedules - the three closing follow-ups and the every-two-days seller
   * call - because they are the same event to a seller. The unique index on
   * (holding, kind, due day) is what makes "no duplicate tasks" true even if the scheduler runs
   * twice: a second insert for the same day is refused by the database, not merely avoided by the
   * code that happens to check first.
   */
  private async ensureHoldingFollowUps() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "holding_follow_ups" (
        "id" TEXT PRIMARY KEY,
        "holding_id" TEXT NOT NULL REFERENCES "holding_units"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        "kind" TEXT NOT NULL DEFAULT 'closing',
        "no" INTEGER,
        "due_day" DATE NOT NULL,
        "seller_id" TEXT,
        "task_id" TEXT,
        "method" TEXT,
        "result" TEXT,
        "customer_feedback" TEXT,
        "probability" INTEGER,
        "next_action" TEXT,
        "next_action_due" DATE,
        "note" TEXT,
        "completed_at" TIMESTAMP(3),
        "completed_by_id" TEXT,
        "reminder_sent_at" TIMESTAMP(3),
        "overdue_sent_at" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "holding_follow_ups_holding_kind_day_key" ON "holding_follow_ups"("holding_id","kind","due_day")`,
      `CREATE INDEX IF NOT EXISTS "holding_follow_ups_holding_id_idx" ON "holding_follow_ups"("holding_id")`,
      `CREATE INDEX IF NOT EXISTS "holding_follow_ups_due_day_idx" ON "holding_follow_ups"("due_day")`,
      `CREATE INDEX IF NOT EXISTS "holding_follow_ups_seller_id_idx" ON "holding_follow_ups"("seller_id")`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`holding follow-ups: ${(e as Error).message}`));
    }
    this.logger.log('Holding follow-up tables ready');
    await this.ensureHoldingRefunds();
    await this.ensureExpenseFr25();
  }

  /**
   * FR25 — agency-related expenses.
   *
   * The claim already carried who, when, how much, a receipt and a decision. What it could not say
   * was WHICH AGENCY the money was spent on, what it was for, which department owns the cost, in
   * what currency, and who was supposed to decide it. Those five are the requirement.
   *
   * `currency` defaults to THB because every existing row is baht - the page prints ฿ - so the
   * default makes the old rows truthful rather than leaving them blank and guessable.
   *
   * `submitted_at` is backfilled from `created_at` for every existing row: they were all submitted
   * the moment they were created, because until now there was no draft to sit in. Leaving it null
   * would make the history read as if none of them was ever submitted.
   *
   * `expense_decisions` is the approval history. It is a separate table on purpose: the decision
   * fields on the claim get overwritten by the next decision, and the requirement asks that the
   * history survive edits.
   */
  private async ensureExpenseFr25() {
    const stmts = [
      `ALTER TABLE "expense_reports" ADD COLUMN IF NOT EXISTS "agency_id" TEXT`,
      `ALTER TABLE "expense_reports" ADD COLUMN IF NOT EXISTS "purpose" TEXT`,
      `ALTER TABLE "expense_reports" ADD COLUMN IF NOT EXISTS "department_id" TEXT`,
      `ALTER TABLE "expense_reports" ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'THB'`,
      `ALTER TABLE "expense_reports" ADD COLUMN IF NOT EXISTS "approver_id" TEXT`,
      `ALTER TABLE "expense_reports" ADD COLUMN IF NOT EXISTS "submitted_at" TIMESTAMP(3)`,
      `UPDATE "expense_reports" SET "submitted_at" = "created_at" WHERE "submitted_at" IS NULL AND "status" <> 'draft'`,
      `CREATE INDEX IF NOT EXISTS "expense_reports_agency_id_idx" ON "expense_reports"("agency_id")`,
      `CREATE INDEX IF NOT EXISTS "expense_reports_department_id_idx" ON "expense_reports"("department_id")`,
      `CREATE INDEX IF NOT EXISTS "expense_reports_approver_id_idx" ON "expense_reports"("approver_id")`,
      `CREATE TABLE IF NOT EXISTS "expense_decisions" (
        "id" TEXT PRIMARY KEY,
        "expense_id" TEXT NOT NULL REFERENCES "expense_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        "action" TEXT NOT NULL,
        "by_id" TEXT,
        "note" TEXT,
        "amount_at" DECIMAL(10,2),
        "status_after" TEXT NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "expense_decisions_expense_id_idx" ON "expense_decisions"("expense_id")`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`expense fr25: ${(e as Error).message}`));
    }
    this.logger.log('Expense FR25 columns ready');
    await this.ensureSellerLinks();
  }

  /**
   * Imported seller names → our own people (owner, 2026-10-16).
   *
   * The import matched a seller by the first token of their name and dropped whatever did not
   * match: the deal landed with no seller, and the name survived only inside its note. So the name
   * now has a column of its own, and an administrator can map the leftovers by hand.
   *
   * The backfill is the point of doing it this way. Every booking that came from the Venio
   * DealSummary import carries `Venio DealSummary — emp: <name>` in its note, so the name can be
   * recovered for rows imported months ago instead of asking for a re-import. It only fills rows
   * that have none, so running it twice changes nothing.
   */
  private async ensureSellerLinks() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "seller_name_links" (
        "id" TEXT PRIMARY KEY,
        "key" TEXT NOT NULL,
        "source_name" TEXT NOT NULL,
        "user_id" TEXT,
        "ignored" BOOLEAN NOT NULL DEFAULT false,
        "note" TEXT,
        "linked_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "seller_name_links_key_key" ON "seller_name_links"("key")`,
      `ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "imported_seller_name" TEXT`,
      `CREATE INDEX IF NOT EXISTS "bookings_imported_seller_name_idx" ON "bookings"("imported_seller_name")`,
      // The name as the import wrote it into the note: everything after "emp: " up to the next
      // separator, trimmed. A row whose note never had one is left alone.
      `UPDATE "bookings"
         SET "imported_seller_name" = NULLIF(btrim(split_part(substring("note" FROM 'emp: (.*)$'), '·', 1)), '')
       WHERE "imported_seller_name" IS NULL
         AND "note" LIKE '%emp: %'`,
      `UPDATE "bookings" SET "imported_seller_name" = NULL WHERE "imported_seller_name" = '-'`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`seller links: ${(e as Error).message}`));
    }
    this.logger.log('Seller name links ready');
    await this.ensureMangoSales();
    await this.ensureSaleAssessments();
    await this.ensureComplaintFields();
    await this.ensureOfficeVisitProblemHelp();
    await this.ensureActiveRoleIsHeld();
  }

  /**
   * `active_role` has to be a role the account actually holds (owner, 2026-10-22: "k.win should
   * see all staff and sees only his own").
   *
   * The whole permission layer reasons from this. `common/role-access.ts` says so in its header:
   * switchRole only accepts `[role, ...additionalRoles]`, "so activeRole can never be a role the
   * person was not given". Several gates lean on that — `approvals/queue` reads `activeRole` FIRST
   * and hands back an empty queue to anybody it does not recognise.
   *
   * The column defaults to `sales`, and setting it from the account's real role at creation came
   * LATER than the first accounts. So an admin made before that line exists today with
   * `role = admin` and `active_role = sales` — a combination the switcher can never produce and
   * nothing on any screen shows. The account is an admin that parts of the system read as a
   * salesperson, which is exactly "sees only his own data".
   *
   * This repairs that state and nothing else: where `active_role` IS one of the held roles — an
   * admin deliberately viewing as sales via a held additional role, say — it is left alone.
   */
  private async ensureActiveRoleIsHeld() {
    const fixed = await this.$executeRawUnsafe(`
      UPDATE "users"
         SET "active_role" = "role"
       WHERE "active_role" <> "role"
         AND NOT ("active_role"::text = ANY("additional_roles"))
    `).catch((e) => { this.logger.warn(`active_role repair skipped: ${(e as Error).message}`); return 0; });
    if (fixed) this.logger.warn(`active_role repaired on ${fixed} account(s) — they held a role they were never given`);
    this.logger.log('Active role matches a held role ready');
  }

  /**
   * Office visit: what went wrong, and what is planned next (owner, 2026-10-20).
   *
   * `next_action` was already on the table and already written by the API - only the form had no
   * box for it, so nothing was ever in it. `problem_help` is new: there was nowhere to say that a
   * visit needs somebody's help, and it was going into `result`, which is what happened rather
   * than what is still wrong.
   */
  private async ensureOfficeVisitProblemHelp() {
    const stmts = [
      `ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "problem_help" TEXT`,
      // The next plan, followed through: when it is meant to happen and where it has got to.
      // `next_visit_date` already held the date — it was only ever labelled "Next Appointment"
      // on the form and shown nowhere, so no data moves.
      `ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "next_plan_status" TEXT`,
      `ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "closer_id" TEXT`,
      // four words or nothing — a status outside the list is a typo, not a state
      `ALTER TABLE "office_visits" DROP CONSTRAINT IF EXISTS "office_visits_next_plan_status_check"`,
      `ALTER TABLE "office_visits" ADD CONSTRAINT "office_visits_next_plan_status_check" CHECK ("next_plan_status" IS NULL OR "next_plan_status" IN ('planned','in_progress','done','cancelled'))`,
      `CREATE INDEX IF NOT EXISTS "office_visits_closer_idx" ON "office_visits"("closer_id")`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql)
        .catch((e) => this.logger.warn(`office visit columns: ${(e as Error).message}`));
    }
    this.logger.log('Office visit problem/help, next plan status and closer ready');
  }

  /**
   * Mango RE sales cache (owner, 2026-10-17).
   *
   * Agency Care's own report could only show what somebody typed into it — 10 rooms in September
   * against the 69 the sales team sold — because the sales live in Mango. This table holds Mango's
   * own rows, read the way CollectPro reads them, keyed on (maincode, docno) so a re-sync upserts
   * instead of duplicating.
   */
  private async ensureMangoSales() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "mango_sales" (
        "id" TEXT PRIMARY KEY,
        "maincode" TEXT NOT NULL,
        "doc_no" TEXT NOT NULL,
        "book_number" TEXT,
        "contract_number" TEXT,
        "project_code" TEXT,
        "project_name" TEXT,
        "unit_code" TEXT,
        "room" TEXT,
        "building" TEXT,
        "room_type" TEXT,
        "customer_code" TEXT,
        "customer_name" TEXT,
        "sale_code" TEXT,
        "sale_name" TEXT,
        "book_date" TIMESTAMP(3),
        "contract_date" TIMESTAMP(3),
        "transfer_date" TIMESTAMP(3),
        "cancel_date" TIMESTAMP(3),
        "cancelled" BOOLEAN NOT NULL DEFAULT false,
        "amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
        "discount" DOUBLE PRECISION NOT NULL DEFAULT 0,
        "net_amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
        "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "mango_sales_maincode_doc_no_key" ON "mango_sales"("maincode","doc_no")`,
      `CREATE INDEX IF NOT EXISTS "mango_sales_book_date_idx" ON "mango_sales"("book_date")`,
      `CREATE INDEX IF NOT EXISTS "mango_sales_contract_date_idx" ON "mango_sales"("contract_date")`,
      `CREATE INDEX IF NOT EXISTS "mango_sales_transfer_date_idx" ON "mango_sales"("transfer_date")`,
      `CREATE INDEX IF NOT EXISTS "mango_sales_sale_name_idx" ON "mango_sales"("sale_name")`,
      `CREATE INDEX IF NOT EXISTS "mango_sales_project_name_idx" ON "mango_sales"("project_name")`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`mango sales: ${(e as Error).message}`));
    }
    this.logger.log('Mango sales table ready');
  }

  /**
   * Sale Assessment (FRS 2026-10-19, FR-02/FR-03).
   *
   * A rating of a Customer or an AGENCY — not of a person at an agency, because the database holds
   * none: an Agency row has one free-text contact name and a count of agents, so there was no id
   * for a rating to hang on (the owner chose the agency on 2026-10-19).
   *
   * Complaints are NOT created here. They live on `help_requests`, which already carries category,
   * priority, SLA, assignment and an event trail; a second complaint table would have split one
   * story across two places.
   */
  private async ensureSaleAssessments() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "sale_assessments" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "subject_type" TEXT NOT NULL,
        "subject_id" TEXT NOT NULL,
        "subject_name" TEXT,
        "sale_owner_id" TEXT NOT NULL,
        "assessed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "category" TEXT NOT NULL,
        "rating" INTEGER NOT NULL,
        "comments" TEXT,
        "project_id" TEXT,
        "booking_id" TEXT,
        "lead_id" TEXT,
        "status" TEXT NOT NULL DEFAULT 'draft',
        "reviewed_by_id" TEXT,
        "reviewed_at" TIMESTAMP(3),
        "review_note" TEXT,
        "created_by_id" TEXT,
        "updated_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      // the rating is checked in the rules too; the column refuses it as well, because a figure
      // people are judged on should not depend on one layer being correct
      `ALTER TABLE "sale_assessments" DROP CONSTRAINT IF EXISTS "sale_assessments_rating_check"`,
      `ALTER TABLE "sale_assessments" ADD CONSTRAINT "sale_assessments_rating_check" CHECK ("rating" BETWEEN 1 AND 5)`,
      `CREATE INDEX IF NOT EXISTS "sale_assessments_subject_idx" ON "sale_assessments"("subject_type","subject_id")`,
      `CREATE INDEX IF NOT EXISTS "sale_assessments_sale_owner_idx" ON "sale_assessments"("sale_owner_id")`,
      `CREATE INDEX IF NOT EXISTS "sale_assessments_status_idx" ON "sale_assessments"("status","assessed_at")`,

      `CREATE TABLE IF NOT EXISTS "assessment_categories" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "key" TEXT NOT NULL,
        "label" TEXT NOT NULL,
        "applies_to" TEXT NOT NULL DEFAULT 'both',
        "sort_order" INTEGER NOT NULL DEFAULT 100,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "assessment_categories_key_key" ON "assessment_categories"("key")`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`sale assessments: ${(e as Error).message}`));
    }
    this.logger.log('Sale assessment tables ready');
  }

  /**
   * Complaints, on the help request that already carries them (FRS 2026-10-19, FR-04/FR-07).
   *
   * Six columns on `help_requests` and no new table: the request already has the category, the
   * priority, the SLA, the assignment and the event trail, and the owner chose to MAP the FRS's
   * five statuses onto the existing seven rather than add statuses, which would have changed the
   * meaning of tickets open right now.
   *
   * `outcome` is the field the FRS cares most about: what a seller reported and what a manager
   * found are different facts, so the finding is its own column, absent until somebody decides.
   */
  private async ensureComplaintFields() {
    const stmts = [
      `ALTER TABLE "help_requests" ADD COLUMN IF NOT EXISTS "complaint_subject" TEXT`,
      `ALTER TABLE "help_requests" ADD COLUMN IF NOT EXISTS "incident_date" TIMESTAMP(3)`,
      `ALTER TABLE "help_requests" ADD COLUMN IF NOT EXISTS "outcome" TEXT`,
      `ALTER TABLE "help_requests" ADD COLUMN IF NOT EXISTS "outcome_note" TEXT`,
      `ALTER TABLE "help_requests" ADD COLUMN IF NOT EXISTS "outcome_by_id" TEXT`,
      `ALTER TABLE "help_requests" ADD COLUMN IF NOT EXISTS "outcome_at" TIMESTAMP(3)`,
      // the finding is one of three words or nothing at all - never free text, because a report
      // that reads "probably true" is not a finding
      `ALTER TABLE "help_requests" DROP CONSTRAINT IF EXISTS "help_requests_outcome_check"`,
      `ALTER TABLE "help_requests" ADD CONSTRAINT "help_requests_outcome_check" CHECK ("outcome" IS NULL OR "outcome" IN ('substantiated','unsubstantiated','inconclusive'))`,
      `CREATE INDEX IF NOT EXISTS "help_requests_complaint_idx" ON "help_requests"("category","outcome")`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`complaint fields: ${(e as Error).message}`));
    }
    this.logger.log('Complaint fields on help requests ready');
  }

  /**
   * The refund workflow (spec section 7), phase 4.
   *
   * `refundable_at_request` and `terms_at_request` are a SNAPSHOT: section 3.5 asks for the
   * original payment and refund terms to be preserved, so a holding edited later cannot change what
   * the customer was promised when they asked for their money back. Nothing reads the holding's
   * current `refundable` flag once a request exists.
   */
  private async ensureHoldingRefunds() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "holding_refunds" (
        "id" TEXT PRIMARY KEY,
        "holding_id" TEXT NOT NULL REFERENCES "holding_units"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        "status" TEXT NOT NULL DEFAULT 'requested',
        "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "requested_by_id" TEXT,
        "customer_reason" TEXT NOT NULL,
        "requested_amount" DOUBLE PRECISION,
        "refundable_at_request" BOOLEAN NOT NULL,
        "terms_at_request" TEXT,
        "evidence_note" TEXT,
        "reviewed_at" TIMESTAMP(3),
        "reviewed_by_id" TEXT,
        "review_comment" TEXT,
        "met_at" TIMESTAMP(3),
        "met_by_id" TEXT,
        "alternatives_offered" TEXT,
        "customer_feedback" TEXT,
        "exception_by" TEXT,
        "exception_reason" TEXT,
        "resolution" TEXT,
        "resolved_at" TIMESTAMP(3),
        "decision_reason" TEXT,
        "approved_amount" DOUBLE PRECISION,
        "approved_at" TIMESTAMP(3),
        "approved_by_id" TEXT,
        "paid_at" DATE,
        "pay_method" TEXT,
        "pay_reference" TEXT,
        "proof_url" TEXT,
        "review_nudged_at" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "holding_refunds_holding_id_idx" ON "holding_refunds"("holding_id")`,
      `CREATE INDEX IF NOT EXISTS "holding_refunds_status_idx" ON "holding_refunds"("status")`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`holding refunds: ${(e as Error).message}`));
    }
    this.logger.log('Holding refund tables ready');
  }

  /**
   * Clear managers' dormant notification opt-outs, ONCE (owner, 2026-10-14).
   *
   * Context. Until 2026-09-22 a manager could save per-event notification choices. From that date
   * only admins and super admins could, and `applicablePref` stopped applying everybody else's -
   * so a manager's saved rows stayed in the table, ignored. On 2026-10-14 the owner asked for
   * managers to control the switches again, which revived those rows: a manager who had opted out
   * of an alert a month ago would silently stop receiving it, with nothing to tell them why. The
   * owner's decision is to clear them, so every manager starts from the company default and opts
   * out again deliberately if they want to.
   *
   * Only rows belonging to a user whose role is `manager` are touched. A closer's or a
   * salesperson's rows are left exactly as they are: they were never applied before this change
   * and are not applied now, so deleting them would be a change nobody asked for.
   *
   * Reversible. Every deleted row is copied to `notification_user_pref_clears` first. To undo:
   *   INSERT INTO "notification_user_prefs" ("id","user_id","event_key","system","line","email")
   *   SELECT "id","user_id","event_key","system","line","email" FROM "notification_user_pref_clears"
   *     ON CONFLICT ("user_id","event_key") DO NOTHING;
   *
   * Runs once, marked in `data_fixups`. Nothing is marked on failure, so the next start retries.
   */
  private async clearManagerNotificationPrefs() {
    const KEY = 'manager-notification-prefs-cleared-v1';
    try {
      await this.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "data_fixups" ("key" TEXT PRIMARY KEY, "ran_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "note" TEXT)`,
      );
      const done = await this.$queryRawUnsafe<{ key: string }[]>(`SELECT "key" FROM "data_fixups" WHERE "key" = $1`, KEY);
      if (done.length) { this.logger.log('Manager notification prefs ready (cleared earlier)'); return; }

      await this.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "notification_user_pref_clears" (
           "id" TEXT PRIMARY KEY, "user_id" TEXT NOT NULL, "event_key" TEXT NOT NULL,
           "system" BOOLEAN NOT NULL, "line" BOOLEAN NOT NULL, "email" BOOLEAN NOT NULL,
           "cleared_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      );
      // Copy first, then delete, in one transaction: a crash between the two must not lose a row.
      await this.$transaction([
        this.$executeRawUnsafe(
          `INSERT INTO "notification_user_pref_clears" ("id","user_id","event_key","system","line","email")
             SELECT p."id", p."user_id", p."event_key", p."system", p."line", p."email"
               FROM "notification_user_prefs" p
               JOIN "users" u ON u."id" = p."user_id"
              WHERE u."role" = 'manager'
             ON CONFLICT ("id") DO NOTHING`,
        ),
        this.$executeRawUnsafe(
          `DELETE FROM "notification_user_prefs" p
             USING "users" u
            WHERE u."id" = p."user_id" AND u."role" = 'manager'`,
        ),
      ]);
      const kept = await this.$queryRawUnsafe<{ n: bigint }[]>(
        `SELECT count(*) AS n FROM "notification_user_pref_clears"`,
      );
      const note = `cleared ${String(kept[0]?.n ?? 0)} manager rows, copies kept in notification_user_pref_clears`;
      await this.$executeRawUnsafe(
        `INSERT INTO "data_fixups" ("key", "note") VALUES ($1, $2) ON CONFLICT ("key") DO NOTHING`, KEY, note,
      );
      this.logger.log(`Manager notification prefs ready (${note})`);
    } catch (e) {
      this.logger.warn(`manager notification prefs: ${(e as Error).message}`);
    }
  }

  /**
   * Where a follow-up task came from (FR10/FR13, 2026-10-14).
   *
   * FR10 asks for "Add task from Leads, Deposits, Onboarding, Activities and Management" with the
   * originating record preserved. Tasks already remembered an agency, a visit plan, a deal and a
   * workflow step; a task raised from a lead or a deposit remembered only `customer_name` as free
   * text, so it could not be listed on that record or opened from it.
   *
   * Plain nullable columns with an index each - like `deal_id` - and no foreign key: deleting the
   * record a task came from must never delete the work it created, and an id that no longer
   * resolves is shown as "(removed)" rather than taking the task with it.
   */
  private async ensureTaskOrigins() {
    for (const sql of [
      `ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "customer_lead_id" TEXT`,
      `ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "deposit_id" TEXT`,
      // an onboarding is addressed by AGENCY id everywhere (/agency-onboarding/:agencyId), so
      // that is what this holds; `originOf` ranks onboarding above agency, so a task raised from
      // the onboarding screen reads as "Onboarding" rather than as the agency it belongs to.
      `ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "onboarding_id" TEXT`,
      `CREATE INDEX IF NOT EXISTS "tasks_customer_lead_id_idx" ON "tasks"("customer_lead_id")`,
      `CREATE INDEX IF NOT EXISTS "tasks_deposit_id_idx" ON "tasks"("deposit_id")`,
      `CREATE INDEX IF NOT EXISTS "tasks_onboarding_id_idx" ON "tasks"("onboarding_id")`,
      // The help request a task was opened for (owner, 2026-11-30). UNIQUE, so a retried create can
      // never give one request two tasks; NULLs do not collide, so every other task is unaffected.
      // Nothing is backfilled: requests made before this have no task until a manager makes one.
      `ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "help_request_id" TEXT`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "tasks_help_request_id_key" ON "tasks"("help_request_id")`,
      // The record a task was opened for, as a generic (type, id) pair (owner, 2026-11-30: approval
      // requests first, agency requests next). UNIQUE together so a retried create cannot give one
      // record two tasks; rows where both are NULL never collide. Nothing is backfilled.
      `ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "source_type" TEXT`,
      `ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "source_id" TEXT`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "tasks_source_type_source_id_key" ON "tasks"("source_type", "source_id")`,
    ]) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`task origins: ${(e as Error).message}`));
    }
    this.logger.log('Task origin links ready');
  }

  /**
   * Budget ranges (owner, 2026-09-29). Converts each live customer's free-text budget to one of the
   * ranges in common/budget-bands.ts — ONCE, marked done in `data_fixups`, so a later deploy never
   * touches budgets again. The owner asked for it on 2026-09-29 after reviewing the list value by
   * value: clear values follow the rules, the reviewed ones follow REVIEWED_OLD_BUDGETS, and anything
   * else is left exactly as typed. Legacy (imported) customers are
   * not touched. Written with raw SQL so the customers' "last updated" dates don't change.
   *
   * Every converted value keeps its original in `customer_lead_budget_conversions`. To undo:
   *   UPDATE "customer_leads" c SET "qual_budget" = b."original"
   *     FROM "customer_lead_budget_conversions" b
   *    WHERE c."id" = b."lead_id" AND c."qual_budget" = b."band";
   */
  /**
   * Attachments (owner, 2026-10-02). One table so a new screen that needs "attach a photo or a file"
   * does not invent a ninth way of doing it. Additive: nothing existing is touched or migrated.
   *
   * To undo: DROP TABLE "attachments";
   */
  private async ensureAttachments() {
    await this.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "attachments" (
         "id" TEXT PRIMARY KEY,
         "entity" TEXT NOT NULL,
         "entity_id" TEXT NOT NULL,
         "path" TEXT NOT NULL,
         "name" TEXT NOT NULL,
         "content_type" TEXT,
         "size" INTEGER NOT NULL DEFAULT 0,
         "uploaded_by_id" TEXT,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
    ).catch((e) => this.logger.warn(`attachments table: ${(e as Error).message}`));
    await this.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "attachments_entity_entity_id_idx" ON "attachments"("entity","entity_id")`,
    ).catch(() => undefined);
    this.logger.log('Attachments table ready');
  }

  /**
   * Who else attended a visit (owner, 2026-10-05).
   *
   * Additive only: a new table, nothing touched on `visit_plans`. A visit with no row here behaves
   * exactly as every visit did before, which is what every visit recorded until today looks like.
   */
  /**
   * What single record an in-app notification is about (#36).
   *
   * Two nullable columns, nothing backfilled: notifications already sent do not know which record
   * they referred to, and a guess would attach the wrong task to someone's reminder. They stay
   * without the per-record action, which is the honest outcome — the action appears on notifications
   * sent from now on.
   */
  private async ensureNotificationRef() {
    await this.$executeRawUnsafe(
      `ALTER TABLE "in_app_notifications" ADD COLUMN IF NOT EXISTS "ref_type" TEXT`,
    ).catch(() => undefined);
    await this.$executeRawUnsafe(
      `ALTER TABLE "in_app_notifications" ADD COLUMN IF NOT EXISTS "ref_id" TEXT`,
    ).catch(() => undefined);
    this.logger.log('Notification record reference ready');
  }

  private async ensureVisitAttendees() {
    await this.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "visit_attendees" (
         "id" TEXT PRIMARY KEY,
         "visit_plan_id" TEXT NOT NULL,
         "employee_id" TEXT NOT NULL,
         "role" TEXT,
         "added_by_id" TEXT,
         "created_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
    ).catch((e) => this.logger.warn(`visit_attendees table: ${(e as Error).message}`));
    // One row per person per visit — the same person cannot be recorded twice on one visit.
    await this.$executeRawUnsafe(
      `CREATE UNIQUE INDEX IF NOT EXISTS "visit_attendees_plan_employee_key" ON "visit_attendees"("visit_plan_id","employee_id")`,
    ).catch(() => undefined);
    // Reports ask "what did this person attend", so that is the column they look up by.
    await this.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "visit_attendees_employee_id_idx" ON "visit_attendees"("employee_id")`,
    ).catch(() => undefined);
    this.logger.log('Visit attendees table ready');
  }

  /**
   * The follow-up escalation backlog is marked as already escalated, ONCE, so fixing the job does
   * not empty fourteen days of silence into everybody's notification bell at 09:00 tomorrow.
   *
   * The job tested `days === 1 / 3 / 5 / 7`, so every lead overdue by any other number was skipped
   * for ever: "1272 overdue, 0 escalations sent", the same line fourteen mornings running. With
   * equality replaced by "the highest threshold reached", all 1272 become eligible at once — and
   * 1272 notifications is not a fix, it is the same feature failing in the opposite direction.
   *
   * So each lead already overdue is recorded at the threshold it has reached and stays quiet. What
   * to DO about that backlog is the owner's call, not this migration's; from tomorrow, leads that
   * cross a threshold escalate correctly.
   *
   * Runs once, marked in `data_fixups`. Nothing is marked on failure, so the next start retries.
   * `date_trunc('day', now())` is the database session's midnight, which may differ by hours from
   * the server midnight the job itself counts from; for a one-shot "do not notify" mark, a lead
   * landing on 5 instead of 7 changes nothing that anybody sees.
   */
  private async markBacklogAsAlreadyEscalated() {
    const KEY = 'followup-escalation-backlog-v1';
    try {
      await this.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "data_fixups" ("key" TEXT PRIMARY KEY, "ran_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "note" TEXT)`,
      );
      const done = await this.$queryRawUnsafe<{ key: string }[]>(`SELECT "key" FROM "data_fixups" WHERE "key" = $1`, KEY);
      if (done.length) { this.logger.log('Follow-up escalation backlog ready (marked earlier)'); return; }

      const marked = await this.$executeRawUnsafe(
        `UPDATE "customer_leads" l
            SET "followup_escalated_days" = CASE
                  WHEN s.d >= 7 THEN 7 WHEN s.d >= 5 THEN 5 WHEN s.d >= 3 THEN 3 ELSE 1 END,
                -- stamped with the date it refers to, so rescheduling the follow-up releases the
                -- lead and it escalates again from one day
                "followup_escalated_for" = l."next_follow_up_at"
           FROM (
             SELECT "id",
                    floor(extract(epoch from (date_trunc('day', now()) - "next_follow_up_at")) / 86400) AS d
               FROM "customer_leads"
              WHERE "status" = 'active'
                AND "next_follow_up_at" IS NOT NULL
                AND "next_follow_up_at" < date_trunc('day', now())
                AND "followup_escalated_days" IS NULL
           ) s
          WHERE l."id" = s."id" AND s.d >= 1`,
      );
      const note = `marked ${marked} overdue lead(s) as already escalated`;
      await this.$executeRawUnsafe(
        `INSERT INTO "data_fixups" ("key", "note") VALUES ($1, $2) ON CONFLICT ("key") DO NOTHING`, KEY, note,
      );
      this.logger.log(`Follow-up escalation backlog ready (${note})`);
    } catch (e) {
      this.logger.warn(`follow-up escalation backlog: ${(e as Error).message}`);
    }
  }

  private async convertBudgetsToBands() {
    const KEY = 'budget-bands-v1';
    try {
      await this.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "data_fixups" ("key" TEXT PRIMARY KEY, "ran_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "note" TEXT)`,
      );
      await this.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "customer_lead_budget_conversions" (
           "lead_id" TEXT PRIMARY KEY, "original" TEXT NOT NULL, "band" TEXT NOT NULL,
           "converted_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
      );
      const done = await this.$queryRawUnsafe<{ key: string }[]>(`SELECT "key" FROM "data_fixups" WHERE "key" = $1`, KEY);
      if (done.length) { this.logger.log('Budget ranges ready (converted earlier)'); return; }

      const rows = await this.$queryRawUnsafe<{ id: string; qual_budget: string }[]>(
        `SELECT "id", "qual_budget" FROM "customer_leads"
          WHERE "qual_budget" IS NOT NULL AND btrim("qual_budget") <> ''
            AND "data_scope" IS DISTINCT FROM 'legacy'`,
      );
      let converted = 0, kept = 0, already = 0;
      for (const r of rows) {
        if (isBudgetBand(r.qual_budget.trim())) { already++; continue; }
        const band = conversionBand(r.qual_budget);
        if (!band) { kept++; continue; }
        await this.$transaction([
          this.$executeRawUnsafe(
            `INSERT INTO "customer_lead_budget_conversions" ("lead_id", "original", "band") VALUES ($1, $2, $3)
             ON CONFLICT ("lead_id") DO NOTHING`, r.id, r.qual_budget, band),
          this.$executeRawUnsafe(
            `UPDATE "customer_leads" SET "qual_budget" = $2 WHERE "id" = $1 AND "qual_budget" = $3`, r.id, band, r.qual_budget),
        ]);
        converted++;
      }
      const note = `converted ${converted}, left as typed ${kept}, already a range ${already}`;
      await this.$executeRawUnsafe(
        `INSERT INTO "data_fixups" ("key", "note") VALUES ($1, $2) ON CONFLICT ("key") DO NOTHING`, KEY, note,
      );
      this.logger.log(`Budget ranges ready (${note})`);
    } catch (e) {
      // Nothing is marked done on failure, so the next start simply tries again.
      this.logger.warn(`budget ranges: ${(e as Error).message}`);
    }
  }

  /**
   * Commission PR 2: two nullable columns on `bookings` recording the agency rate the system filled in
   * and its source. Existing deals keep NULL (owner: existing entries are left exactly as they are).
   *
   * To undo: roll the container back — or
   *   ALTER TABLE "bookings" DROP COLUMN "commission_pct_prefill", DROP COLUMN "commission_pct_prefill_source";
   */
  /**
   * Where the customer stands that no record can show: still deciding, or planning to buy and
   * waiting (owner, 2026-12-10). One nullable column; every existing deal reads NULL ("nobody has
   * said"), and nothing is backfilled. See deals/journey.rules.ts.
   *
   * To undo: roll the container back - nothing else reads it. Or:
   *   ALTER TABLE "bookings" DROP COLUMN "journey_status";
   */
  private async ensureDealJourney() {
    await this.$executeRawUnsafe(`ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "journey_status" TEXT`)
      .catch((e) => this.logger.warn(`bookings.journey_status: ${(e as Error).message}`));
    this.logger.log('Deal journey column ready');
  }

  private async ensureDealRatePrefill() {
    const stmts = [
      `ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "commission_pct_prefill" DOUBLE PRECISION`,
      `ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "commission_pct_prefill_source" TEXT`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`deal rate prefill: ${(e as Error).message}`));
    }
    this.logger.log('Deal commission prefill columns ready');
  }

  /**
   * Commission PR 1 (owner's rule, 2026-09-24): the rate is agreed per agency.
   *   agencies.agency_type          company | freelance, NULL until someone sets it (no backfill)
   *   agencies.commission_rate_pct  contract rate; NULL = follows the company default for its type
   *   commission_settings           one row: Company 8%, Freelance 3% (editable by an administrator)
   *   commission_rate_changes       append-only history of every change to the above
   * Additive only: no existing column is changed, nothing is backfilled, no FK to an existing table.
   *
   * To undo: roll the container back — nothing reads these. Or:
   *   ALTER TABLE "agencies" DROP COLUMN "agency_type", DROP COLUMN "commission_rate_pct";
   *   DROP TABLE "commission_rate_changes"; DROP TABLE "commission_settings";
   */
  private async ensureAgencyCommissionRate() {
    const stmts = [
      `ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "agency_type" TEXT`,
      `ALTER TABLE "agencies" ADD COLUMN IF NOT EXISTS "commission_rate_pct" DOUBLE PRECISION`,
      `CREATE TABLE IF NOT EXISTS "commission_settings" (
        "id" TEXT PRIMARY KEY DEFAULT 'singleton',
        "company_default_pct" DOUBLE PRECISION NOT NULL DEFAULT 8,
        "freelance_default_pct" DOUBLE PRECISION NOT NULL DEFAULT 3,
        "updated_by_id" TEXT,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `INSERT INTO "commission_settings" ("id") VALUES ('singleton') ON CONFLICT ("id") DO NOTHING`,
      `CREATE TABLE IF NOT EXISTS "commission_rate_changes" (
        "id" TEXT PRIMARY KEY,
        "scope" TEXT NOT NULL,
        "agency_id" TEXT,
        "field" TEXT NOT NULL,
        "from_value" TEXT,
        "to_value" TEXT,
        "changed_by_id" TEXT,
        "changed_by_name" TEXT,
        "changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "commission_rate_changes_agency_id_changed_at_idx" ON "commission_rate_changes"("agency_id", "changed_at")`,
      `CREATE INDEX IF NOT EXISTS "commission_rate_changes_scope_changed_at_idx" ON "commission_rate_changes"("scope", "changed_at")`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`agency commission rate: ${(e as Error).message}`));
    }
    this.logger.log('Agency commission rate ready');
  }

  /**
   * Gallery Appointments (PR 3): three nullable columns on `office_visits`, set only on the visit that
   * "Customer arrived" creates. Nothing existing is touched and nothing is backfilled.
   *
   * The appointment link is unique among LIVE visits only (partial index, WHERE deleted_at IS NULL):
   * an arrival can be undone — its visit is soft-deleted, never removed — and pressed again, and the
   * soft-deleted row must not block the new one. This is also what makes a double press harmless:
   * the second insert fails on the index and nothing is written twice.
   *
   * To undo: roll the container back — the columns simply stop being read. Or:
   *   DROP INDEX "office_visits_live_appointment_uq";
   *   ALTER TABLE "office_visits" DROP COLUMN "appointment_id", DROP COLUMN "meeting_mode",
   *     DROP COLUMN "visit_project_ids";
   */
  private async ensureArrivalColumns() {
    const stmts = [
      `ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "appointment_id" TEXT`,
      `ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "meeting_mode" TEXT`,
      `ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "visit_project_ids" TEXT[] NOT NULL DEFAULT '{}'`,
      `CREATE INDEX IF NOT EXISTS "office_visits_appointment_id_idx" ON "office_visits"("appointment_id")`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "office_visits_live_appointment_uq" ON "office_visits"("appointment_id") WHERE "appointment_id" IS NOT NULL AND "deleted_at" IS NULL`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`arrival columns: ${(e as Error).message}`));
    }
    this.logger.log('Arrival columns ready');
  }

  /**
   * Office Visit · Old Customer report (2026-12-03): the four things a Walk-in old-customer visit now
   * records that no column held - the purposes, the "Other" text, whether a follow-up is needed and
   * who does it. The purchased unit, the report and the follow-up details/date reuse `booking_id`,
   * `note`, `next_action` and `next_visit_date` (see office-visit/old-customer.rules.ts).
   *
   * Additive only: nothing is backfilled, and NULL `follow_up_required` is what marks a visit from
   * before this - "never asked", not "no". No index: the report always filters by date first.
   *
   * To undo: roll the container back - the columns simply stop being read. Or:
   *   ALTER TABLE "office_visits" DROP COLUMN "customer_purposes", DROP COLUMN "customer_purpose_other",
   *     DROP COLUMN "follow_up_required", DROP COLUMN "follow_up_responsible_id";
   */
  private async ensureOldCustomerVisitColumns() {
    const stmts = [
      `ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "customer_purposes" TEXT[] NOT NULL DEFAULT '{}'`,
      `ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "customer_purpose_other" TEXT`,
      `ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "follow_up_required" BOOLEAN`,
      `ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "follow_up_responsible_id" TEXT`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`old-customer visit columns: ${(e as Error).message}`));
    }
    this.logger.log('Old-customer visit columns ready');
  }

  /**
   * Gallery Appointments (PR 1): the booking columns on `appointments`, the agency made optional, and
   * the `appointment_events` history table.
   *
   * Additive except for one rule: `agency_id` loses NOT NULL, because a Direct Customer booking has
   * no agency. The CREATE TABLE further up still says NOT NULL (it only runs on an empty database),
   * so the DROP below has to run after it on every boot — it is a no-op once applied.
   *
   * No backfill. `meeting_mode` stays NULL on every existing row, and NULL is exactly what marks an
   * appointment from the old U/V/C/B form: those keep showing on the Agency Matrix; gallery rows
   * never do.
   *
   * To undo: roll the container back — the columns simply stop being read. The previous revision
   * does NOT expect agency-less rows, so once Direct Customer appointments exist the rollback target
   * must be a revision built from this PR or later. Dropping, if it ever has to happen:
   *   DROP TABLE "appointment_events";
   *   ALTER TABLE "appointments" DROP COLUMN "meeting_mode", DROP COLUMN "source",
   *     DROP COLUMN "direct_channel", DROP COLUMN "online_channel", DROP COLUMN "lead_id",
   *     DROP COLUMN "brings_customer", DROP COLUMN "customer_kind", DROP COLUMN "purposes",
   *     DROP COLUMN "project_ids", DROP COLUMN "co_sale_ids", DROP COLUMN "original_date",
   *     DROP COLUMN "original_start_time", DROP COLUMN "postpone_count";
   */
  private async ensureGalleryAppointments() {
    for (const col of [
      `ADD COLUMN IF NOT EXISTS "meeting_mode" TEXT`,
      `ADD COLUMN IF NOT EXISTS "source" TEXT`,
      `ADD COLUMN IF NOT EXISTS "direct_channel" TEXT`,
      `ADD COLUMN IF NOT EXISTS "online_channel" TEXT`,
      `ADD COLUMN IF NOT EXISTS "lead_id" TEXT`,
      `ADD COLUMN IF NOT EXISTS "brings_customer" TEXT`,
      `ADD COLUMN IF NOT EXISTS "customer_kind" TEXT`,
      `ADD COLUMN IF NOT EXISTS "purposes" TEXT[] NOT NULL DEFAULT '{}'`,
      `ADD COLUMN IF NOT EXISTS "project_ids" TEXT[] NOT NULL DEFAULT '{}'`,
      `ADD COLUMN IF NOT EXISTS "co_sale_ids" TEXT[] NOT NULL DEFAULT '{}'`,
      `ADD COLUMN IF NOT EXISTS "original_date" DATE`,
      `ADD COLUMN IF NOT EXISTS "original_start_time" TIMESTAMP(3)`,
      `ADD COLUMN IF NOT EXISTS "postpone_count" INTEGER NOT NULL DEFAULT 0`,
      `ALTER COLUMN "agency_id" DROP NOT NULL`,
    ]) {
      await this.$executeRawUnsafe(`ALTER TABLE "appointments" ${col}`).catch((e) =>
        this.logger.warn(`appointments ${col.split('"')[1]}: ${(e as Error).message}`),
      );
    }
    const stmts = [
      `CREATE INDEX IF NOT EXISTS "appointments_meeting_mode_appt_date_idx" ON "appointments"("meeting_mode","appt_date")`,
      `CREATE INDEX IF NOT EXISTS "appointments_lead_id_idx" ON "appointments"("lead_id")`,
      `CREATE TABLE IF NOT EXISTS "appointment_events" (
        "id" TEXT PRIMARY KEY,
        "appointment_id" TEXT NOT NULL REFERENCES "appointments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
        "action" TEXT NOT NULL,
        "changes" JSONB,
        "reason" TEXT,
        "by_user_id" TEXT NOT NULL,
        "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "appointment_events_appointment_id_at_idx" ON "appointment_events"("appointment_id","at")`,
    ];
    for (const sql of stmts) {
      await this.$executeRawUnsafe(sql).catch((e) => this.logger.warn(`gallery appointments: ${(e as Error).message}`));
    }
    this.logger.log('Gallery appointment tables ready');
  }

  /**
   * Phase 4: six nullable columns on `office_visits`, and nothing else.
   *
   * `office_visits` has the widest read surface in the project — 154 references across 26 files — so
   * this migration adds columns and touches nothing that already exists. Every one is nullable, so
   * all 26 readers keep working unchanged, and `visit_plans` / `visit_checkins` / `visit_reports`
   * are not altered at all: planned field visits behave exactly as they did yesterday.
   *
   * There is deliberately NO backfill of `visit_type` from `purpose`. `purpose` is a free-text field
   * that carries office entry-type tokens alongside real purposes; guessing a type from it would put
   * visits into buckets nobody chose, and a report would then count them. A visit without a type is
   * shown as "Not set" until someone says what it was.
   *
   * To undo: roll the container back — the columns simply stop being read. Or, if they must go:
   *   ALTER TABLE "office_visits"
   *     DROP COLUMN "visit_type", DROP COLUMN "project_id", DROP COLUMN "unit_no",
   *     DROP COLUMN "agency_staff_id", DROP COLUMN "feedback", DROP COLUMN "booking_id";
   */
  private async ensureVisitColumns() {
    for (const col of [
      `ADD COLUMN IF NOT EXISTS "visit_type" TEXT`,
      `ADD COLUMN IF NOT EXISTS "project_id" TEXT`,
      `ADD COLUMN IF NOT EXISTS "unit_no" TEXT`,
      `ADD COLUMN IF NOT EXISTS "agency_staff_id" TEXT`,
      `ADD COLUMN IF NOT EXISTS "feedback" TEXT`,
      `ADD COLUMN IF NOT EXISTS "booking_id" TEXT`,
    ]) {
      await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ${col}`).catch(() => {});
    }
    await this.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "office_visits_visit_type_visit_at_idx" ON "office_visits"("visit_type","visit_at")`,
    ).catch(() => {});
    await this.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "office_visits_booking_id_idx" ON "office_visits"("booking_id")`,
    ).catch(() => {});
    this.logger.log('Visit columns ready');
  }

  /**
   * Phase 3: the two commission tables and the four nullable columns the basis needs.
   *
   * Additive only. `agency_commissions` — the monthly total per agency — is not touched, and neither
   * is `bookings.commission_pct`, which stays for compatibility while the real entries move to
   * `deal_commissions`. Every statement is CREATE/ALTER ... IF NOT EXISTS, so a re-run or a second
   * instance booting is harmless.
   *
   * Two of these statements set data, and both are deliberate:
   *   · the flag is SEEDED only for the promotion types that settle it. marketing_support,
   *     special_unit and custom stay NULL, because null means "nobody has decided", not false, and
   *     reading it as false would quietly inflate every commission basis.
   *   · every existing deal gets promotion_value = 0 WITH A MARKER LINE saying it was assumed at
   *     migration and never reviewed — so nobody later reads an old deal as having had no promotion
   *     when the truth is that nobody checked.
   *
   * To undo: the columns can be left in place (nothing else reads them), or
   *   ALTER TABLE "bookings" DROP COLUMN "promotion_value", DROP COLUMN "promotion_value_items";
   *   ALTER TABLE "promotions" DROP COLUMN "reduces_commission_basis";
   *   ALTER TABLE "agency_promotions" DROP COLUMN "reduces_commission_basis";
   *   DROP TABLE "deal_commission_events", "deal_commissions";
   */
  private async ensureCommissionTables() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "deal_commissions" (
        "id" TEXT PRIMARY KEY,
        "booking_id" TEXT NOT NULL,
        "recipient_type" TEXT NOT NULL,
        "recipient_id" TEXT,
        "recipient_name" TEXT NOT NULL,
        "basis_type" TEXT NOT NULL,
        "basis_amount" DOUBLE PRECISION NOT NULL,
        "rate_pct" DOUBLE PRECISION,
        "fixed_amount" DOUBLE PRECISION,
        "amount" DOUBLE PRECISION NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'calculated',
        "note" TEXT,
        "parent_id" TEXT,
        "adjustment_of_id" TEXT,
        "is_adjustment" BOOLEAN NOT NULL DEFAULT false,
        "calculated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "submitted_at" TIMESTAMP(3),
        "approved_by_id" TEXT,
        "approved_at" TIMESTAMP(3),
        "paid_at" DATE,
        "payment_ref" TEXT,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "deal_commissions_booking_id_idx" ON "deal_commissions"("booking_id")`,
      `CREATE INDEX IF NOT EXISTS "deal_commissions_status_idx" ON "deal_commissions"("status")`,
      `CREATE INDEX IF NOT EXISTS "deal_commissions_recipient_type_recipient_id_idx" ON "deal_commissions"("recipient_type","recipient_id")`,

      `CREATE TABLE IF NOT EXISTS "deal_commission_events" (
        "id" TEXT PRIMARY KEY,
        "commission_id" TEXT NOT NULL,
        "booking_id" TEXT NOT NULL,
        "action" TEXT NOT NULL,
        "from_status" TEXT,
        "to_status" TEXT,
        "old_amount" DOUBLE PRECISION,
        "new_amount" DOUBLE PRECISION,
        "reason" TEXT,
        "actor_id" TEXT,
        "actor_name" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "deal_commission_events_commission_id_fkey"
          FOREIGN KEY ("commission_id") REFERENCES "deal_commissions"("id") ON DELETE RESTRICT
      )`,
      `CREATE INDEX IF NOT EXISTS "deal_commission_events_commission_id_created_at_idx" ON "deal_commission_events"("commission_id","created_at")`,
      `CREATE INDEX IF NOT EXISTS "deal_commission_events_booking_id_idx" ON "deal_commission_events"("booking_id")`,

      // the four new columns — nothing existing is altered
      `ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "promotion_value" DOUBLE PRECISION`,
      `ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "promotion_value_items" JSONB`,
      `ALTER TABLE "promotions" ADD COLUMN IF NOT EXISTS "reduces_commission_basis" BOOLEAN`,
      `ALTER TABLE "agency_promotions" ADD COLUMN IF NOT EXISTS "reduces_commission_basis" BOOLEAN`,

      // seed the flag ONLY where the promotion type settles it
      `UPDATE "agency_promotions" SET "reduces_commission_basis" = true
        WHERE "promotion_type" IN ('cash_back','cash_bonus') AND "reduces_commission_basis" IS NULL`,
      `UPDATE "agency_promotions" SET "reduces_commission_basis" = false
        WHERE "promotion_type" IN ('additional_commission','fixed_commission') AND "reduces_commission_basis" IS NULL`,
      // marketing_support · special_unit · custom stay NULL on purpose — the wizard asks once

      // existing deals: 0, with a marker so an assumption is never mistaken for a checked figure
      `UPDATE "bookings"
          SET "promotion_value" = 0,
              "promotion_value_items" = '[{"source":"backfill","label":"Assumed at migration","amount":0,"reducesBasis":true,"included":true,"reason":"assumed at migration, never reviewed"}]'::jsonb
        WHERE "promotion_value" IS NULL`,
    ];
    for (const sql of stmts) await this.$executeRawUnsafe(sql).catch(() => {});
    this.logger.log('Commission tables ready');
  }

  /**
   * Phase 2: the five financial tables, plus the reminder ledger that makes "never twice" a database
   * guarantee rather than a hopeful check in code. Every statement is CREATE ... IF NOT EXISTS, so a
   * re-run (or a second instance booting) is harmless, and nothing existing is read or altered.
   *
   * These tables declare real FOREIGN KEYS between themselves — the one deliberate exception to this
   * schema's no-relations convention (design CODE_AUDIT §1), because an orphaned payment row is worse
   * than an inconsistent convention. Links out to `bookings`, `projects` and `users` stay plain id
   * columns: adding a constraint to a live table would change how that table deletes, and this phase
   * changes nothing that already exists.
   *
   * To undo this release the tables can simply be left in place — nothing else reads them. Only if
   * they must truly go, and in this order:
   *   DROP TABLE "deal_payment_reminders", "deal_payment_transactions", "deal_payment_schedules",
   *              "deal_payment_plan_snapshots", "payment_plan_master_items", "payment_plan_masters";
   */
  private async ensurePaymentTables() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "payment_plan_masters" (
        "id" TEXT PRIMARY KEY,
        "project_id" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "description" TEXT,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "payment_plan_masters_project_id_name_key" ON "payment_plan_masters"("project_id","name")`,
      `CREATE INDEX IF NOT EXISTS "payment_plan_masters_project_id_is_active_idx" ON "payment_plan_masters"("project_id","is_active")`,

      `CREATE TABLE IF NOT EXISTS "payment_plan_master_items" (
        "id" TEXT PRIMARY KEY,
        "plan_id" TEXT NOT NULL,
        "seq" INTEGER NOT NULL,
        "label" TEXT NOT NULL,
        "kind" TEXT NOT NULL DEFAULT 'installment',
        "amount_type" TEXT NOT NULL DEFAULT 'fixed',
        "amount" DOUBLE PRECISION,
        "percent" DOUBLE PRECISION,
        "due_basis" TEXT NOT NULL DEFAULT 'anchor',
        "due_offset_days" INTEGER NOT NULL DEFAULT 0,
        "due_offset_months" INTEGER NOT NULL DEFAULT 0,
        "due_date" DATE,
        "repeat" INTEGER NOT NULL DEFAULT 1,
        "repeat_every_months" INTEGER NOT NULL DEFAULT 1,
        "note" TEXT,
        CONSTRAINT "payment_plan_master_items_plan_id_fkey"
          FOREIGN KEY ("plan_id") REFERENCES "payment_plan_masters"("id") ON DELETE CASCADE
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "payment_plan_master_items_plan_id_seq_key" ON "payment_plan_master_items"("plan_id","seq")`,

      `CREATE TABLE IF NOT EXISTS "deal_payment_plan_snapshots" (
        "id" TEXT PRIMARY KEY,
        "booking_id" TEXT NOT NULL,
        "plan_id" TEXT,
        "plan_name" TEXT NOT NULL,
        "items" JSONB NOT NULL,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      // one snapshot per deal, enforced by the database — "write once" has to survive a double click
      `CREATE UNIQUE INDEX IF NOT EXISTS "deal_payment_plan_snapshots_booking_id_key" ON "deal_payment_plan_snapshots"("booking_id")`,

      `CREATE TABLE IF NOT EXISTS "deal_payment_schedules" (
        "id" TEXT PRIMARY KEY,
        "booking_id" TEXT NOT NULL,
        "snapshot_id" TEXT,
        "seq" INTEGER NOT NULL,
        "label" TEXT NOT NULL,
        "kind" TEXT NOT NULL DEFAULT 'installment',
        "due_date" DATE,
        "amount" DOUBLE PRECISION NOT NULL,
        "note" TEXT,
        "cancelled_at" TIMESTAMP(3),
        "cancelled_by_id" TEXT,
        "cancel_reason" TEXT,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "deal_payment_schedules_snapshot_id_fkey"
          FOREIGN KEY ("snapshot_id") REFERENCES "deal_payment_plan_snapshots"("id") ON DELETE SET NULL
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "deal_payment_schedules_booking_id_seq_key" ON "deal_payment_schedules"("booking_id","seq")`,
      `CREATE INDEX IF NOT EXISTS "deal_payment_schedules_booking_id_idx" ON "deal_payment_schedules"("booking_id")`,
      `CREATE INDEX IF NOT EXISTS "deal_payment_schedules_due_date_idx" ON "deal_payment_schedules"("due_date")`,

      `CREATE TABLE IF NOT EXISTS "deal_payment_transactions" (
        "id" TEXT PRIMARY KEY,
        "schedule_id" TEXT NOT NULL,
        "booking_id" TEXT NOT NULL,
        "kind" TEXT NOT NULL DEFAULT 'payment',
        "amount" DOUBLE PRECISION NOT NULL,
        "paid_at" DATE NOT NULL,
        "method" TEXT,
        "reference_no" TEXT,
        "receipt_path" TEXT,
        "remark" TEXT,
        "reason" TEXT,
        "reversal_of_id" TEXT,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "deal_payment_transactions_schedule_id_fkey"
          FOREIGN KEY ("schedule_id") REFERENCES "deal_payment_schedules"("id") ON DELETE RESTRICT
      )`,
      `CREATE INDEX IF NOT EXISTS "deal_payment_transactions_booking_id_idx" ON "deal_payment_transactions"("booking_id")`,
      `CREATE INDEX IF NOT EXISTS "deal_payment_transactions_schedule_id_idx" ON "deal_payment_transactions"("schedule_id")`,
      `CREATE INDEX IF NOT EXISTS "deal_payment_transactions_paid_at_idx" ON "deal_payment_transactions"("paid_at")`,

      `CREATE TABLE IF NOT EXISTS "deal_payment_reminders" (
        "id" TEXT PRIMARY KEY,
        "schedule_id" TEXT NOT NULL,
        "booking_id" TEXT NOT NULL,
        "kind" TEXT NOT NULL,
        "remind_on" DATE NOT NULL,
        "task_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "deal_payment_reminders_schedule_id_fkey"
          FOREIGN KEY ("schedule_id") REFERENCES "deal_payment_schedules"("id") ON DELETE RESTRICT
      )`,
      // the whole "a reminder must never fire twice" rule, in one line of DDL
      `CREATE UNIQUE INDEX IF NOT EXISTS "deal_payment_reminders_schedule_id_kind_remind_on_key" ON "deal_payment_reminders"("schedule_id","kind","remind_on")`,
      `CREATE INDEX IF NOT EXISTS "deal_payment_reminders_booking_id_idx" ON "deal_payment_reminders"("booking_id")`,
    ];
    for (const sql of stmts) await this.$executeRawUnsafe(sql).catch(() => {});
    this.logger.log('Payment tables ready');
  }

  /**
   * Phase 1: merge the Holding and Reservation funnel stages into `holding_reservation`, keeping
   * which one each deal was in `sub_status` so every report can still show two columns.
   *
   * THE ORDER IS THE WHOLE POINT. `sub_status` must be completely populated BEFORE `status` is
   * remapped: afterwards there is no way to tell a Holding row from a Reservation row, and no way
   * to get it back. Every statement is idempotent, so a re-run (or a second instance booting) is
   * harmless.
   *
   * Recovery, if this release has to be undone (also in design DEPLOY_IMPACT.md):
   *   UPDATE bookings SET status = CASE sub_status WHEN 'reservation' THEN 'reserve' ELSE 'holding' END
   *    WHERE status = 'holding_reservation';
   *   UPDATE deal_stages SET is_active = true  WHERE key IN ('holding','reserve');
   *   UPDATE deal_stages SET is_active = false WHERE key = 'holding_reservation';
   */
  private async applyHoldingReservationMerge() {
    // 1) status-change history — insert only, a past row is never updated
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "lead_status_history" (
        "id" TEXT PRIMARY KEY,
        "booking_id" TEXT NOT NULL,
        "lead_id" TEXT,
        "old_stage" TEXT,
        "old_sub_status" TEXT,
        "new_stage" TEXT NOT NULL,
        "new_sub_status" TEXT,
        "reason" TEXT,
        "changed_by_id" TEXT,
        "changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "lead_status_history_booking_idx" ON "lead_status_history"("booking_id","changed_at")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "lead_status_history_lead_idx" ON "lead_status_history"("lead_id")`).catch(() => {});

    // 2) new columns only — nothing existing is touched
    for (const col of [
      `ADD COLUMN IF NOT EXISTS "funnel_stage" TEXT`,
      `ADD COLUMN IF NOT EXISTS "sub_status" TEXT`,
      `ADD COLUMN IF NOT EXISTS "unit_id" TEXT`,
      `ADD COLUMN IF NOT EXISTS "contract_date" DATE`,
      `ADD COLUMN IF NOT EXISTS "contract_no" TEXT`,
      `ADD COLUMN IF NOT EXISTS "special_request" TEXT`,
      `ADD COLUMN IF NOT EXISTS "contract_file_url" TEXT`,
      `ADD COLUMN IF NOT EXISTS "sold_at" TIMESTAMP(3)`,
    ]) {
      await this.$executeRawUnsafe(`ALTER TABLE "bookings" ${col}`).catch(() => {});
    }

    // 3) fill the new columns from the current status — BEFORE step 4, always
    await this.$executeRawUnsafe(`
      UPDATE "bookings" SET "funnel_stage" = 'holding_reservation', "sub_status" = 'holding'
       WHERE "status" = 'holding' AND "funnel_stage" IS NULL
    `).catch(() => {});
    await this.$executeRawUnsafe(`
      UPDATE "bookings" SET "funnel_stage" = 'holding_reservation', "sub_status" = 'reservation'
       WHERE "status" = 'reserve' AND "funnel_stage" IS NULL
    `).catch(() => {});
    await this.$executeRawUnsafe(`UPDATE "bookings" SET "funnel_stage" = "status" WHERE "funnel_stage" IS NULL`).catch(() => {});

    // 4) only now move status onto the merged stage — and only if step 3 left nothing behind
    const pending = await this.$queryRawUnsafe<{ n: bigint }[]>(`
      SELECT COUNT(*)::bigint AS n FROM "bookings"
       WHERE "status" IN ('holding','reserve') AND ("sub_status" IS NULL OR "sub_status" = '')
    `).catch(() => [{ n: BigInt(1) }]);
    if (Number(pending?.[0]?.n ?? 1) > 0) {
      this.logger.error('Holding/Reservation merge STOPPED: sub_status is not fully populated — status left untouched');
      return;
    }
    await this.$executeRawUnsafe(`
      UPDATE "bookings" SET "status" = 'holding_reservation' WHERE "status" IN ('holding','reserve')
    `).catch(() => {});

    // the column default must not point at a retired stage either (raw inserts)
    await this.$executeRawUnsafe(`ALTER TABLE "bookings" ALTER COLUMN "status" SET DEFAULT 'holding_reservation'`).catch(() => {});

    // 5) retire the old stages — never delete them, old rows still join for the label
    await this.$executeRawUnsafe(`UPDATE "deal_stages" SET "is_active" = false WHERE "key" IN ('holding','reserve')`).catch(() => {});

    const left = await this.$queryRawUnsafe<{ n: bigint }[]>(`
      SELECT COUNT(*)::bigint AS n FROM "bookings"
       WHERE "funnel_stage" = 'holding_reservation' AND ("sub_status" IS NULL OR "sub_status" = '')
    `).catch(() => []);
    const orphan = Number(left?.[0]?.n ?? 0);
    if (orphan > 0) this.logger.error(`Holding/Reservation merge: ${orphan} row(s) have no sub_status`);
    this.logger.log('Holding/Reservation merge ready');
  }

  /**
   * LINE rich menu state. `line_rich_menus` = the menu currently published per audience;
   * `line_rich_menu_links` = what we last linked for each LINE user, so a reconcile only sends
   * the differences to LINE instead of re-linking everyone.
   */
  private async ensureLineRichMenuTables() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "line_rich_menus" (
        "audience" TEXT PRIMARY KEY,
        "rich_menu_id" TEXT NOT NULL,
        "image_sha" TEXT,
        "published_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "published_by_id" TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS "line_rich_menu_links" (
        "line_user_id" TEXT PRIMARY KEY,
        "audience" TEXT NOT NULL,
        "rich_menu_id" TEXT NOT NULL,
        "linked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
    ];
    for (const s of stmts) await this.$executeRawUnsafe(s).catch(() => {});
    this.logger.log('LINE rich menu tables ready');
  }

  /**
   * notification event / role-default / user-pref / outbox tables (module 8).
   * The outbox's UNIQUE(event_key, target_user_id, ref_id) is what makes a
   * duplicate send impossible even with overlapping schedulers.
   */
  private async ensureNotificationOutboxTables() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "notification_events" (
        "id" TEXT PRIMARY KEY,
        "group_key" TEXT NOT NULL,
        "label" TEXT NOT NULL,
        "description" TEXT,
        "default_system" BOOLEAN NOT NULL DEFAULT true,
        "default_line" BOOLEAN NOT NULL DEFAULT false,
        "default_email" BOOLEAN NOT NULL DEFAULT false,
        "sort_order" INTEGER NOT NULL DEFAULT 0
      )`,
      `CREATE INDEX IF NOT EXISTS "notification_events_group_idx" ON "notification_events"("group_key")`,
      `CREATE TABLE IF NOT EXISTS "notification_role_defaults" (
        "id" TEXT PRIMARY KEY,
        "role" TEXT NOT NULL, "event_key" TEXT NOT NULL,
        "system" BOOLEAN NOT NULL DEFAULT true, "line" BOOLEAN NOT NULL DEFAULT false, "email" BOOLEAN NOT NULL DEFAULT false
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "notification_role_defaults_role_event_key" ON "notification_role_defaults"("role","event_key")`,
      `CREATE TABLE IF NOT EXISTS "notification_user_prefs" (
        "id" TEXT PRIMARY KEY,
        "user_id" TEXT NOT NULL, "event_key" TEXT NOT NULL,
        "system" BOOLEAN NOT NULL DEFAULT true, "line" BOOLEAN NOT NULL DEFAULT false, "email" BOOLEAN NOT NULL DEFAULT false
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "notification_user_prefs_user_event_key" ON "notification_user_prefs"("user_id","event_key")`,
      `CREATE TABLE IF NOT EXISTS "notification_outbox" (
        "id" TEXT PRIMARY KEY,
        "event_key" TEXT NOT NULL,
        "target_user_id" TEXT NOT NULL,
        "ref_id" TEXT NOT NULL,
        "title" TEXT NOT NULL, "body" TEXT NOT NULL, "link" TEXT,
        "channels" TEXT[] DEFAULT '{}',
        "system_sent" BOOLEAN NOT NULL DEFAULT false,
        "line_sent" BOOLEAN NOT NULL DEFAULT false,
        "email_sent" BOOLEAN NOT NULL DEFAULT false,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      // the anti-duplicate guarantee — DB level, not code
      `CREATE UNIQUE INDEX IF NOT EXISTS "notification_outbox_event_target_ref_key" ON "notification_outbox"("event_key","target_user_id","ref_id")`,
      `CREATE INDEX IF NOT EXISTS "notification_outbox_target_created_idx" ON "notification_outbox"("target_user_id","created_at")`,
    ];
    for (const s of stmts) await this.$executeRawUnsafe(s).catch(() => {});
    await this.seedNotificationEvents().catch(() => {});
    this.logger.log('Notification outbox tables ready');
  }

  /** Upsert the 28-event catalogue so the settings screen always has labels/defaults. */
  private async seedNotificationEvents() {
    // require lazily to avoid a circular import at module init
    const { NOTIFICATION_EVENTS } = await import('../notification-outbox/events');
    for (const [i, e] of NOTIFICATION_EVENTS.entries()) {
      await this.$executeRawUnsafe(
        `INSERT INTO "notification_events" ("id","group_key","label","description","default_system","default_line","default_email","sort_order")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT ("id") DO UPDATE SET "group_key"=EXCLUDED."group_key","label"=EXCLUDED."label","sort_order"=EXCLUDED."sort_order"`,
        e.key, e.group, e.label, e.description ?? null,
        e.defaultSystem !== false, !!e.defaultLine, !!e.defaultEmail, i,
      ).catch(() => {});
    }
  }

  /** training-course / question / assignment / attempt tables (module 7). TrainingRecord is not touched. */
  private async ensureTrainingTestTables() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "training_courses" (
        "id" TEXT PRIMARY KEY,
        "title" TEXT NOT NULL,
        "source_type" TEXT NOT NULL DEFAULT 'sop',
        "source_ref" TEXT,
        "material" TEXT NOT NULL,
        "version" INTEGER NOT NULL DEFAULT 1,
        "passing_score" INTEGER NOT NULL DEFAULT 80,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS "training_questions" (
        "id" TEXT PRIMARY KEY,
        "course_id" TEXT NOT NULL REFERENCES "training_courses"("id") ON DELETE CASCADE,
        "version" INTEGER NOT NULL,
        "prompt" TEXT NOT NULL,
        "options" JSONB NOT NULL,
        "correct_index" INTEGER NOT NULL,
        "sort_order" INTEGER NOT NULL DEFAULT 0
      )`,
      `CREATE INDEX IF NOT EXISTS "training_questions_course_version_idx" ON "training_questions"("course_id","version")`,
      `CREATE TABLE IF NOT EXISTS "training_assignments" (
        "id" TEXT PRIMARY KEY,
        "course_id" TEXT NOT NULL REFERENCES "training_courses"("id") ON DELETE CASCADE,
        "employee_id" TEXT NOT NULL,
        "assigned_by_id" TEXT,
        "due_date" DATE,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "training_assignments_course_employee_key" ON "training_assignments"("course_id","employee_id")`,
      `CREATE TABLE IF NOT EXISTS "training_attempts" (
        "id" TEXT PRIMARY KEY,
        "course_id" TEXT NOT NULL REFERENCES "training_courses"("id") ON DELETE CASCADE,
        "version" INTEGER NOT NULL,
        "employee_id" TEXT NOT NULL,
        "answers" JSONB NOT NULL,
        "score" INTEGER NOT NULL,
        "passed" BOOLEAN NOT NULL,
        "attempt_no" INTEGER NOT NULL DEFAULT 1,
        "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "certificate_path" TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS "training_attempts_course_employee_idx" ON "training_attempts"("course_id","employee_id")`,
      `CREATE INDEX IF NOT EXISTS "training_attempts_employee_idx" ON "training_attempts"("employee_id")`,
    ];
    for (const s of stmts) await this.$executeRawUnsafe(s).catch(() => {});
    this.logger.log('Training & test tables ready');
  }

  /** internal/external message tables (module 6). */
  private async ensurePromotionMessageTables() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "promotion_messages" (
        "id" TEXT PRIMARY KEY,
        "promotion_id" TEXT NOT NULL,
        "scope" TEXT NOT NULL,
        "title" TEXT, "body" TEXT NOT NULL,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "promotion_messages_promo_scope_idx" ON "promotion_messages"("promotion_id","scope")`,
      `CREATE TABLE IF NOT EXISTS "promotion_message_sends" (
        "id" TEXT PRIMARY KEY,
        "message_id" TEXT NOT NULL REFERENCES "promotion_messages"("id") ON DELETE CASCADE,
        "channel" TEXT NOT NULL,
        "method" TEXT NOT NULL DEFAULT 'api',
        "target" TEXT, "result" TEXT NOT NULL, "detail" TEXT,
        "sent_by_id" TEXT,
        "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "promotion_message_sends_message_id_idx" ON "promotion_message_sends"("message_id")`,
    ];
    for (const s of stmts) await this.$executeRawUnsafe(s).catch(() => {});
    this.logger.log('Promotion message tables ready');
  }

  /**
   * selling-quota tables (module 5). The one-active-promotion-per-unit rule is a
   * PARTIAL unique index (only while active) — enforced by the database, not code.
   */
  private async ensureQuotaTables() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "promotion_quota_units" (
        "id" TEXT PRIMARY KEY,
        "promotion_id" TEXT NOT NULL,
        "unit_id" TEXT NOT NULL,
        "active" BOOLEAN NOT NULL DEFAULT true,
        "added_by_id" TEXT,
        "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "removed_at" TIMESTAMP(3)
      )`,
      `CREATE INDEX IF NOT EXISTS "promotion_quota_units_promo_active_idx" ON "promotion_quota_units"("promotion_id","active")`,
      `CREATE INDEX IF NOT EXISTS "promotion_quota_units_unit_id_idx" ON "promotion_quota_units"("unit_id")`,
      // a unit can be in at most one ACTIVE promotion — DB-enforced, not just checked in code
      `CREATE UNIQUE INDEX IF NOT EXISTS "promotion_quota_units_one_active_per_unit"
         ON "promotion_quota_units"("unit_id") WHERE "active"`,
      `CREATE TABLE IF NOT EXISTS "promotion_quota_history" (
        "id" TEXT PRIMARY KEY,
        "unit_id" TEXT NOT NULL,
        "from_promotion_id" TEXT, "to_promotion_id" TEXT,
        "action" TEXT NOT NULL,
        "unit_status_at_move" TEXT NOT NULL,
        "moved_by_id" TEXT,
        "moved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "promotion_quota_history_unit_moved_idx" ON "promotion_quota_history"("unit_id","moved_at")`,
    ];
    for (const s of stmts) await this.$executeRawUnsafe(s).catch(() => {});
    this.logger.log('Selling quota tables ready');
  }

  /** construction schedule / rounds / items (module 1). Statuses stay derived, not stored. */
  private async ensureConstructionTables() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "construction_schedules" (
        "id" TEXT PRIMARY KEY,
        "project" TEXT NOT NULL,
        "frequency" TEXT NOT NULL DEFAULT 'semi_monthly',
        "deadline_time" TEXT NOT NULL DEFAULT '17:00',
        "responsible_id" TEXT, "approver_id" TEXT,
        "remind_before_days" INTEGER NOT NULL DEFAULT 2,
        "remind_after_days" INTEGER NOT NULL DEFAULT 1,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "note" TEXT, "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "construction_schedules_project_idx" ON "construction_schedules"("project")`,
      `CREATE TABLE IF NOT EXISTS "construction_rounds" (
        "id" TEXT PRIMARY KEY,
        "schedule_id" TEXT NOT NULL REFERENCES "construction_schedules"("id") ON DELETE CASCADE,
        "due_date" DATE NOT NULL,
        "review_status" TEXT NOT NULL DEFAULT 'pending',
        "submitted_at" TIMESTAMP(3), "submitted_by_id" TEXT,
        "reviewed_at" TIMESTAMP(3), "approved_by_id" TEXT,
        "days_late" INTEGER NOT NULL DEFAULT 0,
        "note" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "construction_rounds_schedule_due_idx" ON "construction_rounds"("schedule_id","due_date")`,
      `CREATE TABLE IF NOT EXISTS "construction_round_items" (
        "id" TEXT PRIMARY KEY,
        "round_id" TEXT NOT NULL REFERENCES "construction_rounds"("id") ON DELETE CASCADE,
        "content" TEXT NOT NULL,
        "photos" JSONB NOT NULL DEFAULT '[]',
        "progress_pct" INTEGER NOT NULL DEFAULT 0,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "construction_round_items_round_id_idx" ON "construction_round_items"("round_id")`,
    ];
    for (const s of stmts) await this.$executeRawUnsafe(s).catch(() => {});
    this.logger.log('Construction schedule tables ready');
  }

  /** additive columns for module 2 — where each item is received, and reject/receive audit */
  private async ensurePrStockColumns() {
    const stmts = [
      `ALTER TABLE "pr_items" ADD COLUMN IF NOT EXISTS "stock_location_id" TEXT`,
      `ALTER TABLE "purchase_requests" ADD COLUMN IF NOT EXISTS "reject_reason" TEXT`,
      `ALTER TABLE "purchase_requests" ADD COLUMN IF NOT EXISTS "rejected_at" TIMESTAMP(3)`,
      `ALTER TABLE "purchase_requests" ADD COLUMN IF NOT EXISTS "received_at" TIMESTAMP(3)`,
      // owner 2026-11-18: an optional agency on a PR - nullable, no default, no foreign key
      `ALTER TABLE "purchase_requests" ADD COLUMN IF NOT EXISTS "agency_id" TEXT`,
      // owner 2026-11-19: an optional item code on each PR line - nullable, no default
      `ALTER TABLE "pr_items" ADD COLUMN IF NOT EXISTS "item_code" TEXT`,
    ];
    for (const s of stmts) await this.$executeRawUnsafe(s).catch(() => {});
    this.logger.log('PR stock-receipt columns ready');
  }

  /** distribution + evidence-file tables (module 4). Files live only in the private bucket. */
  private async ensureDistributionTables() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "stock_distributions" (
        "id" TEXT PRIMARY KEY,
        "agency_id" TEXT NOT NULL,
        "project" TEXT,
        "item_id" TEXT NOT NULL,
        "location_id" TEXT NOT NULL,
        "qty" INTEGER NOT NULL,
        "distributed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "delivered_by" TEXT, "received_by" TEXT, "note" TEXT,
        "transaction_id" TEXT,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "stock_distributions_agency_id_idx" ON "stock_distributions"("agency_id")`,
      `CREATE INDEX IF NOT EXISTS "stock_distributions_item_id_idx" ON "stock_distributions"("item_id")`,
      `CREATE TABLE IF NOT EXISTS "stock_distribution_files" (
        "id" TEXT PRIMARY KEY,
        "distribution_id" TEXT NOT NULL REFERENCES "stock_distributions"("id") ON DELETE CASCADE,
        "path" TEXT NOT NULL,
        "file_name" TEXT NOT NULL,
        "mime_type" TEXT, "size" INTEGER,
        "uploaded_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "stock_distribution_files_distribution_id_idx" ON "stock_distribution_files"("distribution_id")`,
    ];
    for (const s of stmts) await this.$executeRawUnsafe(s).catch(() => {});
    this.logger.log('Brochure distribution tables ready');  }

  /**
   * ตารางของ Multi-Location Inventory — ที่เก็บ / ยอดคงเหลือต่อที่ / ธุรกรรม
   *
   * ยอดคงเหลือคือผลรวมของธุรกรรม: stock_balances.qty เป็นยอดสะสมที่ขยับเฉพาะ
   * ตอนแทรกแถวใน stock_transactions เท่านั้น ไม่มีการ UPDATE ยอดตรง ๆ
   *
   * seed ครั้งแรก: ถ้ายังไม่มีที่เก็บเลย สร้าง "Main Warehouse" แล้วโพสต์ stockQty
   * ปัจจุบันของทุก PosmItem เป็นธุรกรรม receive ยอดเปิด (ref_type='seed') ที่นั่น
   * — ยอดเดิมไม่หาย และทุกชิ้นมีธุรกรรมกำกับตามกฎ
   */
  private async ensureInventoryTables() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "stock_locations" (
        "id" TEXT PRIMARY KEY,
        "name" TEXT NOT NULL,
        "type" TEXT NOT NULL DEFAULT 'warehouse',
        "project" TEXT,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "is_default" BOOLEAN NOT NULL DEFAULT false,
        "note" TEXT,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "stock_locations_type_idx" ON "stock_locations"("type")`,
      `CREATE INDEX IF NOT EXISTS "stock_locations_project_idx" ON "stock_locations"("project")`,
      `CREATE TABLE IF NOT EXISTS "stock_balances" (
        "id" TEXT PRIMARY KEY,
        "item_id" TEXT NOT NULL,
        "location_id" TEXT NOT NULL,
        "qty" INTEGER NOT NULL DEFAULT 0,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "stock_balances_item_location_key" ON "stock_balances"("item_id","location_id")`,
      `CREATE INDEX IF NOT EXISTS "stock_balances_location_id_idx" ON "stock_balances"("location_id")`,
      `CREATE TABLE IF NOT EXISTS "stock_transactions" (
        "id" TEXT PRIMARY KEY,
        "item_id" TEXT NOT NULL,
        "location_id" TEXT NOT NULL,
        "type" TEXT NOT NULL,
        "qty_delta" INTEGER NOT NULL,
        "balance_after" INTEGER NOT NULL,
        "ref_type" TEXT, "ref_id" TEXT,
        "transfer_group_id" TEXT,
        "note" TEXT,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "stock_transactions_item_loc_created_idx" ON "stock_transactions"("item_id","location_id","created_at")`,
      `CREATE INDEX IF NOT EXISTS "stock_transactions_ref_idx" ON "stock_transactions"("ref_type","ref_id")`,
      `CREATE INDEX IF NOT EXISTS "stock_transactions_transfer_group_idx" ON "stock_transactions"("transfer_group_id")`,
    ];
    for (const s of stmts) await this.$executeRawUnsafe(s).catch(() => {});

    // seed ครั้งแรกเท่านั้น — ถ้ามีที่เก็บอยู่แล้วข้าม
    const existing = await this.$queryRawUnsafe<{ n: number }[]>(
      `SELECT count(*)::int n FROM "stock_locations"`).catch(() => [{ n: 1 }]);
    if ((existing[0]?.n ?? 0) === 0) {
      await this.seedOpeningStock().catch((e) =>
        this.logger.warn(`inventory seed skipped: ${(e as Error).message.slice(0, 160)}`));
    }
    this.logger.log('Multi-location inventory tables ready');
  }

  /** สร้าง Main Warehouse แล้วยกยอด PosmItem.stockQty เป็นธุรกรรม receive ยอดเปิด */
  private async seedOpeningStock() {
    const locId = 'seed-main-warehouse';
    await this.$executeRawUnsafe(
      // updated_at is set here, not left to a column default: a database built from schema.prisma
      // (staging, `prisma db push`) has no default on an @updatedAt column, and the insert failed there.
      `INSERT INTO "stock_locations" ("id","name","type","is_default","note","updated_at")
       VALUES ($1,'Main Warehouse','warehouse',true,'Opening balances migrated from POSM stock',NOW())
       ON CONFLICT ("id") DO NOTHING`, locId);
    const items = await this.$queryRawUnsafe<{ id: string; stock_qty: number }[]>(
      `SELECT "id","stock_qty" FROM "posm_items" WHERE "stock_qty" > 0`).catch(() => []);
    for (const it of items) {
      const txId = `seed-${it.id}`;
      const balId = `seedbal-${it.id}`;
      await this.$executeRawUnsafe(
        `INSERT INTO "stock_transactions"
           ("id","item_id","location_id","type","qty_delta","balance_after","ref_type","ref_id","note")
         VALUES ($1,$2,$3,'receive',$4,$4,'seed',$2,'Opening balance')
         ON CONFLICT ("id") DO NOTHING`, txId, it.id, locId, it.stock_qty);
      await this.$executeRawUnsafe(
        `INSERT INTO "stock_balances" ("id","item_id","location_id","qty","updated_at")
         VALUES ($1,$2,$3,$4,NOW())
         ON CONFLICT ("item_id","location_id") DO NOTHING`, balId, it.id, locId, it.stock_qty);
    }
    this.logger.log(`inventory seed: opening balances for ${items.length} item(s) into Main Warehouse`);
  }

  /**
   * ตารางสรุปรายวันของ Omnichannel Overview + ซ่อมเวลาข้อความย้อนหลัง
   *
   * respond.io ไม่ส่งเวลาของข้อความมาเลย (envelope มีแค่ messageId, channelId,
   * traffic, message, sender, status — ตรวจกับ workspace จริงแล้ว) ทำให้ sent_at
   * ของข้อความที่ซิงก์มาก่อนหน้านี้ว่างทั้งหมด 1,731 แถว และคำนวณ response time ไม่ได้เลย
   *
   * แต่ messageId เป็น snowflake ที่ประกอบจากเวลา — id = epoch_seconds × 1e6
   * เติมย้อนหลังได้ทันทีโดยไม่ต้อง re-sync (ตรวจแล้ว ได้ช่วง 2025-05 ถึงเวลาซิงก์ล่าสุดพอดี)
   * เงื่อนไข id > 1e15 กันค่าที่ไม่ใช่ snowflake กลายเป็นปี 1970
   */
  private async ensureOmnichannelTables() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "omnichannel_daily_stats" (
        "id" TEXT PRIMARY KEY,
        "stat_date" DATE NOT NULL,
        "channel" TEXT,
        "contact_type" TEXT,
        "new_contacts" INTEGER NOT NULL DEFAULT 0,
        "conversations_opened" INTEGER NOT NULL DEFAULT 0,
        "conversations_resolved" INTEGER NOT NULL DEFAULT 0,
        "first_response_sum_sec" INTEGER NOT NULL DEFAULT 0,
        "first_response_count" INTEGER NOT NULL DEFAULT 0,
        "response_sum_sec" INTEGER NOT NULL DEFAULT 0,
        "response_count" INTEGER NOT NULL DEFAULT 0,
        "resolution_sum_sec" INTEGER NOT NULL DEFAULT 0,
        "resolution_count" INTEGER NOT NULL DEFAULT 0,
        "within_5min" INTEGER NOT NULL DEFAULT 0,
        "within_15min" INTEGER NOT NULL DEFAULT 0,
        "over_30min" INTEGER NOT NULL DEFAULT 0,
        "awaiting_reply" INTEGER NOT NULL DEFAULT 0,
        "messages_in" INTEGER NOT NULL DEFAULT 0,
        "messages_out" INTEGER NOT NULL DEFAULT 0,
        "computed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      // id เป็น TEXT PRIMARY KEY แต่ upsert ใช้ ON CONFLICT กับ unique นี้
      `ALTER TABLE "omnichannel_daily_stats" ALTER COLUMN "id" SET DEFAULT md5(random()::text || clock_timestamp()::text)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "omnichannel_daily_stats_date_channel_type_key"
         ON "omnichannel_daily_stats"("stat_date", coalesce("channel",''), coalesce("contact_type",''))`,
      `CREATE INDEX IF NOT EXISTS "omnichannel_daily_stats_stat_date_idx" ON "omnichannel_daily_stats"("stat_date")`,
      // Which day a row was bucketed by (2026-11-28). NULL = the UTC day, before the change; the
      // hourly rollup rebuilds the whole table once while any such row remains.
      `ALTER TABLE "omnichannel_daily_stats" ADD COLUMN IF NOT EXISTS "day_basis" TEXT`,
      // ซ่อมเวลาย้อนหลังจาก messageId — idempotent, แถวที่มี sent_at แล้วไม่ถูกแตะ
      `UPDATE "respondio_messages"
          SET "sent_at" = to_timestamp("id" / 1000000.0)
        WHERE "sent_at" IS NULL AND "id" > 1000000000000000`,

      // ── ซ่อมเนื้อความย้อนหลัง ─────────────────────────────────
      // ของเดิมอ่าน type/เนื้อความผิดชั้น: type ว่างทั้ง 1,731 แถว และมีเนื้อความแค่ 52 แถว
      // (อีเมล 1,670 แถวเก็บตัวจดหมายไว้ที่ payload->>'message') หน้าเว็บจึงขึ้น "[message]" เปล่า ๆ
      // payload ที่ซิงก์มาก่อนหน้านี้ = ก้อน m.message ชั้นใน ส่วนที่ซิงก์หลังแก้ = envelope เต็ม
      // จึงอ่านเผื่อทั้งสองรูปแบบ แล้วเติมเฉพาะแถวที่ยังว่าง — รันซ้ำได้ ไม่ทับของที่ถูกอยู่แล้ว
      // Only rows that get a value (2026-12-08): a picture has no text, and with the whole history here
      // every start would write every such row again.
      `ALTER TABLE "respondio_messages" ADD COLUMN IF NOT EXISTS "subject" TEXT`,
      `UPDATE "respondio_messages"
          SET "type" = coalesce("payload"::jsonb->'message'->>'type', "payload"::jsonb->>'type')
        WHERE "type" IS NULL AND "payload" IS NOT NULL
          AND coalesce("payload"::jsonb->'message'->>'type', "payload"::jsonb->>'type') IS NOT NULL`,
      `UPDATE "respondio_messages"
          SET "subject" = coalesce("payload"::jsonb->'message'->>'subject', "payload"::jsonb->>'subject')
        WHERE "subject" IS NULL AND "payload" IS NOT NULL
          AND coalesce("payload"::jsonb->'message'->>'subject', "payload"::jsonb->>'subject') IS NOT NULL`,
      `UPDATE "respondio_messages"
          SET "text" = coalesce(
                "payload"::jsonb->'message'->>'text',
                "payload"::jsonb->'message'->>'message',
                "payload"::jsonb->>'text',
                "payload"::jsonb->>'message')
        WHERE "text" IS NULL AND "payload" IS NOT NULL
          AND coalesce(
                "payload"::jsonb->'message'->>'text',
                "payload"::jsonb->'message'->>'message',
                "payload"::jsonb->>'text',
                "payload"::jsonb->>'message') IS NOT NULL`,
      // status เคยถูก String() ทับจาก array → เก็บคำว่า "[object Object]" ไว้ ล้างทิ้ง
      `UPDATE "respondio_messages" SET "status" = NULL WHERE "status" LIKE '%[object Object]%'`,
      `CREATE INDEX IF NOT EXISTS "respondio_messages_sent_at_idx" ON "respondio_messages"("sent_at")`,
      `CREATE INDEX IF NOT EXISTS "respondio_messages_contact_sent_idx" ON "respondio_messages"("contact_id","sent_at")`,
    ];
    for (const s of stmts) await this.$executeRawUnsafe(s).catch(() => {});
    this.logger.log('Omnichannel daily stats tables ready');
  }

  /** LINE contact/role tables + additive Broadcast columns. CREATE IF NOT EXISTS like other modules. */
  private async ensureLineContactTables() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "line_contacts" (
        "id" TEXT PRIMARY KEY,
        "line_user_id" TEXT NOT NULL,
        "display_name" TEXT, "picture_url" TEXT,
        "phone" TEXT, "email" TEXT, "language" TEXT, "nationality" TEXT,
        "project_interest" TEXT[] DEFAULT '{}',
        "followed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "unfollowed_at" TIMESTAMP(3), "last_interaction_at" TIMESTAMP(3),
        "status" TEXT NOT NULL DEFAULT 'active',
        "tags" TEXT[] DEFAULT '{}',
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "line_contacts_line_user_id_key" ON "line_contacts"("line_user_id")`,
      `CREATE INDEX IF NOT EXISTS "line_contacts_status_idx" ON "line_contacts"("status")`,
      `CREATE TABLE IF NOT EXISTS "line_contact_roles" (
        "id" TEXT PRIMARY KEY,
        "line_contact_id" TEXT NOT NULL REFERENCES "line_contacts"("id") ON DELETE CASCADE,
        "contact_type" TEXT NOT NULL,
        "customer_lead_id" TEXT, "agency_id" TEXT, "employee_id" TEXT,
        "position" TEXT, "assigned_seller_id" TEXT,
        "is_primary" BOOLEAN NOT NULL DEFAULT false,
        "classified_by_id" TEXT, "classified_at" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "line_contact_roles_contact_type_key" ON "line_contact_roles"("line_contact_id","contact_type")`,
      `CREATE INDEX IF NOT EXISTS "line_contact_roles_contact_type_idx" ON "line_contact_roles"("contact_type")`,
      `CREATE INDEX IF NOT EXISTS "line_contact_roles_agency_id_idx" ON "line_contact_roles"("agency_id")`,
      `CREATE INDEX IF NOT EXISTS "line_contact_roles_customer_lead_id_idx" ON "line_contact_roles"("customer_lead_id")`,
      `CREATE INDEX IF NOT EXISTS "line_contact_roles_employee_id_idx" ON "line_contact_roles"("employee_id")`,
      // Broadcast: additive LINE-audience columns (recipientType keeps its original meaning)
      `ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "audience_type" TEXT NOT NULL DEFAULT 'all'`,
      `ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "audience_filter" JSONB`,
      `ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "include_unclassified" BOOLEAN NOT NULL DEFAULT false`,
      // BroadcastRecipient: LINE recipients + send-time role snapshot
      `ALTER TABLE "broadcast_recipients" ADD COLUMN IF NOT EXISTS "line_contact_id" TEXT`,
      `ALTER TABLE "broadcast_recipients" ADD COLUMN IF NOT EXISTS "matched_roles" TEXT[] DEFAULT '{}'`,
      `ALTER TABLE "broadcast_recipients" ADD COLUMN IF NOT EXISTS "read_at" TIMESTAMP(3)`,
      // employee_id becomes optional (a recipient may be a LINE contact instead). Relaxing only.
      `ALTER TABLE "broadcast_recipients" ALTER COLUMN "employee_id" DROP NOT NULL`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_recipients_line_contact_key" ON "broadcast_recipients"("broadcast_id","line_contact_id")`,
      `CREATE INDEX IF NOT EXISTS "broadcast_recipients_line_contact_id_idx" ON "broadcast_recipients"("line_contact_id")`,
    ];
    for (const s of stmts) await this.$executeRawUnsafe(s).catch(() => {});
    this.logger.log('LINE contact tables ready');
  }

  /**
   * ตารางของโมดูล Agency Onboarding 7 เฟส — เพิ่มของใหม่อย่างเดียว ไม่แตะตารางเดิม
   * (agency_onboardings ของ checklist ชุดเก่ายังอยู่ครบและยังใช้งานได้)
   *
   * สถานะ New / In Progress / Waiting Agency / Need Attention คำนวณจาก audit log
   * จึงไม่มีคอลัมน์เก็บสถานะหรือเวลาเคลื่อนไหวในตารางนี้
   */
  private async ensureAgencyOnboardingTables() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "agency_onboarding_phases" (
        "id" TEXT PRIMARY KEY,
        "agency_id" TEXT NOT NULL UNIQUE,
        "employee_id" TEXT,
        "checklist" JSONB NOT NULL DEFAULT '{}',
        "data" JSONB NOT NULL DEFAULT '{}',
        "completed_at" TIMESTAMP(3),
        "completed_by_id" TEXT,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "agency_onboarding_phases_employee_id_idx" ON "agency_onboarding_phases"("employee_id")`,
      `CREATE TABLE IF NOT EXISTS "agency_onboarding_documents" (
        "id" TEXT PRIMARY KEY,
        "agency_id" TEXT NOT NULL,
        "doc_key" TEXT NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'missing',
        "file_path" TEXT, "file_name" TEXT,
        "uploaded_by_id" TEXT, "uploaded_at" TIMESTAMP(3),
        "verified_by_id" TEXT, "verified_at" TIMESTAMP(3), "verify_note" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "agency_onboarding_documents_agency_id_doc_key_key"
         ON "agency_onboarding_documents"("agency_id","doc_key")`,
      `CREATE TABLE IF NOT EXISTS "agency_onboarding_bank" (
        "id" TEXT PRIMARY KEY,
        "agency_id" TEXT NOT NULL UNIQUE,
        "account_type" TEXT, "bank_name" TEXT, "account_name" TEXT, "account_number" TEXT,
        "verified_by_id" TEXT, "verified_at" TIMESTAMP(3), "updated_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS "agency_onboarding_agreements" (
        "id" TEXT PRIMARY KEY,
        "agency_id" TEXT NOT NULL UNIQUE,
        "stage" TEXT NOT NULL DEFAULT 'not_started',
        "file_path" TEXT, "file_name" TEXT,
        "uploaded_by_id" TEXT, "uploaded_at" TIMESTAMP(3),
        "verified_by_id" TEXT, "verified_at" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS "agency_onboarding_activities" (
        "id" TEXT PRIMARY KEY,
        "agency_id" TEXT NOT NULL,
        "type" TEXT NOT NULL,
        "notes" TEXT, "customer_name" TEXT,
        "value" DECIMAL(14,2), "next_follow_up" TIMESTAMP(3),
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "agency_onboarding_activities_agency_id_created_at_idx"
         ON "agency_onboarding_activities"("agency_id","created_at")`,
      // ตัวนับ Waiting Agency อ่านจาก audit log — index นี้ทำให้หาเหตุการณ์ล่าสุดเร็ว
      `CREATE INDEX IF NOT EXISTS "audit_logs_entity_entity_id_created_at_idx"
         ON "audit_logs"("entity","entity_id","created_at")`,
    ];
    for (const s of stmts) await this.$executeRawUnsafe(s).catch(() => {});
    this.logger.log('Agency onboarding (7-phase) tables ready');
  }

  /** respond.io mirror tables — created IF NOT EXISTS like every other module (no prisma migrate). */
  private async ensureRespondIoTables() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS "respondio_contacts" (
        "id" INTEGER PRIMARY KEY,
        "first_name" TEXT, "last_name" TEXT, "phone" TEXT, "email" TEXT, "language" TEXT,
        "country_code" TEXT, "profile_pic" TEXT, "lifecycle" TEXT, "status" TEXT,
        "assignee_id" INTEGER, "assignee_name" TEXT, "tags" TEXT[] DEFAULT '{}', "custom_fields" JSONB,
        "remote_created_at" TIMESTAMP(3), "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "respondio_contacts_phone_idx" ON "respondio_contacts"("phone")`,
      `CREATE INDEX IF NOT EXISTS "respondio_contacts_email_idx" ON "respondio_contacts"("email")`,
      `CREATE TABLE IF NOT EXISTS "respondio_contact_channels" (
        "id" INTEGER PRIMARY KEY,
        "contact_id" INTEGER NOT NULL,
        "name" TEXT, "source" TEXT, "meta" JSONB,
        "last_message_at" TIMESTAMP(3), "last_incoming_message_at" TIMESTAMP(3),
        "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "respondio_contact_channels_contact_id_idx" ON "respondio_contact_channels"("contact_id")`,
      `CREATE TABLE IF NOT EXISTS "respondio_messages" (
        "id" BIGINT PRIMARY KEY,
        "contact_id" INTEGER NOT NULL,
        "channel_id" INTEGER, "traffic" TEXT, "type" TEXT, "text" TEXT, "payload" JSONB, "status" TEXT,
        "sent_at" TIMESTAMP(3), "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "respondio_messages_contact_id_sent_at_idx" ON "respondio_messages"("contact_id","sent_at")`,
      // Widen an already-created table: the first build shipped id as INTEGER, which silently rejected
      // every real respond.io message id (~1.8e15). Idempotent — a no-op once the column is BIGINT.
      `ALTER TABLE "respondio_messages" ALTER COLUMN "id" TYPE BIGINT`,
      `CREATE TABLE IF NOT EXISTS "respondio_users" (
        "id" INTEGER PRIMARY KEY, "first_name" TEXT, "last_name" TEXT, "email" TEXT,
        "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS "respondio_channels" (
        "id" INTEGER PRIMARY KEY, "name" TEXT, "source" TEXT, "meta" JSONB,
        "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS "respondio_custom_fields" (
        "id" INTEGER PRIMARY KEY, "name" TEXT, "type" TEXT, "meta" JSONB,
        "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS "respondio_contact_links" (
        "respondio_contact_id" INTEGER PRIMARY KEY,
        "customer_lead_id" TEXT, "agency_id" TEXT, "matched_by" TEXT NOT NULL,
        "linked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS "respondio_contact_links_customer_lead_id_idx" ON "respondio_contact_links"("customer_lead_id")`,
      `CREATE INDEX IF NOT EXISTS "respondio_contact_links_agency_id_idx" ON "respondio_contact_links"("agency_id")`,
      `CREATE TABLE IF NOT EXISTS "respondio_sync_runs" (
        "id" TEXT PRIMARY KEY,
        "resource" TEXT NOT NULL,
        "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "finished_at" TIMESTAMP(3), "ok" BOOLEAN NOT NULL DEFAULT false, "fetched" INTEGER NOT NULL DEFAULT 0, "error" TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS "respondio_sync_runs_resource_started_at_idx" ON "respondio_sync_runs"("resource","started_at")`,
      // The scheduled sync (2026-12-08): how far each contact's messages were read, and what a run did.
      `ALTER TABLE "respondio_contacts" ADD COLUMN IF NOT EXISTS "blocked" BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE "respondio_contacts" ADD COLUMN IF NOT EXISTS "messages_through" BIGINT`,
      `ALTER TABLE "respondio_contacts" ADD COLUMN IF NOT EXISTS "messages_cursor" TEXT`,
      `ALTER TABLE "respondio_contacts" ADD COLUMN IF NOT EXISTS "messages_newest" BIGINT`,
      `ALTER TABLE "respondio_contacts" ADD COLUMN IF NOT EXISTS "messages_checked_at" TIMESTAMP(3)`,
      `ALTER TABLE "respondio_sync_runs" ADD COLUMN IF NOT EXISTS "detail" JSONB`,
    ];
    for (const s of stmts) await this.$executeRawUnsafe(s).catch(() => {});
    this.logger.log('respond.io tables ready');
  }

  /**
   * ตารางของโมดูล Agency Promotion — สร้างแบบ IF NOT EXISTS เหมือนโมดูลอื่น
   * เพื่อให้ deploy ที่ยังไม่ได้รัน prisma migrate deploy ก็ใช้งานได้
   */
  private async ensureAgencyPromotionTables() {
    await this.$executeRawUnsafe(`
      DO $$ BEGIN
        CREATE TYPE "AgencyPromotionStatus" AS ENUM
          ('draft','pending_approval','upcoming','active','expired','cancelled');
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    `).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_promotions" (
        "id" TEXT NOT NULL,
        "promotion_number" TEXT NOT NULL,
        "agency_id" TEXT NOT NULL,
        "title" TEXT NOT NULL,
        "subtitle" TEXT,
        "promotion_type" TEXT NOT NULL,
        "custom_type" TEXT,
        "start_date" DATE NOT NULL,
        "end_date" DATE NOT NULL,
        "status" "AgencyPromotionStatus" NOT NULL DEFAULT 'draft',
        "terms_mode" TEXT NOT NULL DEFAULT 'standard',
        "terms" TEXT,
        "internal_note" TEXT,
        "care_note" TEXT,
        "approval_note" TEXT,
        "contact_person" TEXT,
        "contact_phone" TEXT,
        "contact_email" TEXT,
        "agency_signer_name" TEXT,
        "offered_by_name" TEXT,
        "agency_signature_url" TEXT,
        "company_signature_url" TEXT,
        "template_id" TEXT,
        "created_by_id" TEXT NOT NULL,
        "updated_by_id" TEXT,
        "approved_by_id" TEXT,
        "approved_at" TIMESTAMP(3),
        "published_at" TIMESTAMP(3),
        "cancelled_at" TIMESTAMP(3),
        "cancel_reason" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "agency_promotions_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "agency_promotions_promotion_number_key" UNIQUE ("promotion_number")
      )
    `).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_promotion_offers" (
        "id" TEXT NOT NULL,
        "promotion_id" TEXT NOT NULL,
        "offer_type" TEXT NOT NULL,
        "offer_value" DECIMAL(14,2),
        "offer_unit" TEXT,
        "currency" TEXT DEFAULT 'THB',
        "description" TEXT,
        "sort_order" INTEGER NOT NULL DEFAULT 0,
        CONSTRAINT "agency_promotion_offers_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_promotion_projects" (
        "id" TEXT NOT NULL,
        "promotion_id" TEXT NOT NULL,
        "project_id" TEXT,
        "project_name" TEXT NOT NULL,
        "sort_order" INTEGER NOT NULL DEFAULT 0,
        CONSTRAINT "agency_promotion_projects_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "agency_promotion_projects_promotion_id_project_name_key" UNIQUE ("promotion_id","project_name")
      )
    `).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "promotion_templates" (
        "id" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "title" TEXT NOT NULL,
        "subtitle" TEXT,
        "promotion_type" TEXT NOT NULL,
        "offers" JSONB NOT NULL DEFAULT '[]',
        "project_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
        "terms" TEXT,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "promotion_templates_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "promotion_terms_templates" (
        "id" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "body" TEXT NOT NULL,
        "is_default" BOOLEAN NOT NULL DEFAULT false,
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "promotion_terms_templates_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_promotion_audit_logs" (
        "id" TEXT NOT NULL,
        "promotion_id" TEXT NOT NULL,
        "user_id" TEXT,
        "user_name" TEXT,
        "action" TEXT NOT NULL,
        "field_name" TEXT,
        "old_value" TEXT,
        "new_value" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "agency_promotion_audit_logs_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_promotion_sequences" (
        "id" TEXT NOT NULL,
        "year" INTEGER NOT NULL,
        "last_seq" INTEGER NOT NULL DEFAULT 0,
        CONSTRAINT "agency_promotion_sequences_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});

    for (const sql of [
      `CREATE INDEX IF NOT EXISTS "agency_promotions_agency_id_idx" ON "agency_promotions"("agency_id")`,
      `CREATE INDEX IF NOT EXISTS "agency_promotions_status_start_date_end_date_idx" ON "agency_promotions"("status","start_date","end_date")`,
      `CREATE INDEX IF NOT EXISTS "agency_promotions_created_by_id_idx" ON "agency_promotions"("created_by_id")`,
      `CREATE INDEX IF NOT EXISTS "agency_promotions_end_date_idx" ON "agency_promotions"("end_date")`,
      `CREATE INDEX IF NOT EXISTS "agency_promotion_offers_promotion_id_idx" ON "agency_promotion_offers"("promotion_id")`,
      `CREATE INDEX IF NOT EXISTS "agency_promotion_projects_promotion_id_idx" ON "agency_promotion_projects"("promotion_id")`,
      `CREATE INDEX IF NOT EXISTS "agency_promotion_projects_project_id_idx" ON "agency_promotion_projects"("project_id")`,
      `CREATE INDEX IF NOT EXISTS "agency_promotion_audit_logs_promotion_id_created_at_idx" ON "agency_promotion_audit_logs"("promotion_id","created_at")`,
    ]) {
      await this.$executeRawUnsafe(sql).catch(() => {});
    }

    for (const sql of [
      `ALTER TABLE "agency_promotions" ADD CONSTRAINT "agency_promotions_agency_id_fkey"
         FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `ALTER TABLE "agency_promotions" ADD CONSTRAINT "agency_promotions_created_by_id_fkey"
         FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
      `ALTER TABLE "agency_promotions" ADD CONSTRAINT "agency_promotions_approved_by_id_fkey"
         FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
      `ALTER TABLE "agency_promotion_offers" ADD CONSTRAINT "agency_promotion_offers_promotion_id_fkey"
         FOREIGN KEY ("promotion_id") REFERENCES "agency_promotions"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `ALTER TABLE "agency_promotion_projects" ADD CONSTRAINT "agency_promotion_projects_promotion_id_fkey"
         FOREIGN KEY ("promotion_id") REFERENCES "agency_promotions"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `ALTER TABLE "agency_promotion_audit_logs" ADD CONSTRAINT "agency_promotion_audit_logs_promotion_id_fkey"
         FOREIGN KEY ("promotion_id") REFERENCES "agency_promotions"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    ]) {
      // ซ้ำได้ — ถ้ามี constraint อยู่แล้วจะ throw แล้วข้ามไป
      await this.$executeRawUnsafe(sql).catch(() => {});
    }

    // ชุดเงื่อนไขมาตรฐาน ใส่ให้ครั้งเดียวถ้ายังไม่มี
    await this.$executeRawUnsafe(`
      INSERT INTO "promotion_terms_templates" ("id","name","body","is_default","is_active","created_at","updated_at")
      SELECT 'apt-standard-terms', 'Standard Terms & Conditions', $1, true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      WHERE NOT EXISTS (SELECT 1 FROM "promotion_terms_templates" WHERE "is_default" = true)
    `, STANDARD_PROMOTION_TERMS).catch(() => {});

    this.logger.log('Agency promotion tables ready');
  }


  /** seed Department / Position / Zone — เพิ่มเฉพาะที่ยังไม่มี ไม่ทับของที่แก้เอง */
  private async seedPeopleMasterData() {
    const { DEPARTMENTS, POSITIONS, ZONES } = await import('./people-seed');
    const cuid = (p: string, i: number) => `seed_${p}_${i.toString().padStart(3, '0')}`;

    for (const [i, d] of DEPARTMENTS.entries()) {
      await this.$executeRawUnsafe(
        `INSERT INTO "departments" ("id","code","name","sort_order","is_active","created_at","updated_at")
         VALUES ($1,$2,$3,$4,true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
         ON CONFLICT ("code") DO NOTHING`,
        cuid('dept', i), d.code, d.name, (i + 1) * 10,
      ).catch(() => {});
    }
    for (const [i, z] of ZONES.entries()) {
      await this.$executeRawUnsafe(
        `INSERT INTO "work_zones" ("id","code","name","sort_order","is_active","created_at","updated_at")
         VALUES ($1,$2,$3,$4,true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
         ON CONFLICT ("code") DO NOTHING`,
        cuid('zone', i), z.code, z.name, (i + 1) * 10,
      ).catch(() => {});
    }
    for (const [i, pos] of POSITIONS.entries()) {
      await this.$executeRawUnsafe(
        `INSERT INTO "job_positions" ("id","code","name","department_id","sort_order","is_active","created_at","updated_at")
         VALUES ($1,$2,$3,(SELECT "id" FROM "departments" WHERE "code" = $4),$5,true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
         ON CONFLICT ("code") DO NOTHING`,
        cuid('pos', i), pos.code, pos.name, pos.dept, (i + 1) * 10,
      ).catch(() => {});
    }
    // one Position field on the staff page (owner, 2026-11-27): make the two agree once, the rules'
    // field winning — see people/position-align-fixup.ts for the rule and the undo
    const { runPositionAlign } = await import('../people/position-align-fixup');
    await runPositionAlign(this, this.logger);

    // ── Social Media Management / Social Publisher (docs/social-media/*) ──
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "social_accounts" (
        "id" TEXT NOT NULL,
        "platform" TEXT NOT NULL,
        "account_ref" TEXT NOT NULL,
        "account_name" TEXT NOT NULL,
        "username" TEXT,
        "profile_image_url" TEXT,
        "status" TEXT NOT NULL DEFAULT 'connected',
        "connected_by_id" TEXT,
        "token_cipher" TEXT,
        "refresh_cipher" TEXT,
        "token_expires_at" TIMESTAMP(3),
        "scopes" JSONB NOT NULL DEFAULT '[]',
        "meta" JSONB NOT NULL DEFAULT '{}',
        "last_sync_at" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "social_accounts_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "social_accounts_platform_status" ON "social_accounts"("platform","status")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "social_accounts_connected_by" ON "social_accounts"("connected_by_id")`).catch(() => {});
    // Centralized-connection change request: org (forward-compat), no-duplicate constraint, status vocabulary.
    await this.$executeRawUnsafe(`ALTER TABLE "social_accounts" ADD COLUMN IF NOT EXISTS "organization_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`UPDATE "social_accounts" SET "status" = 'active' WHERE "status" = 'connected'`).catch(() => {});
    await this.$executeRawUnsafe(`UPDATE "social_accounts" SET "status" = 'token_expired' WHERE "status" = 'expired'`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "social_accounts_platform_ref" ON "social_accounts"("platform","account_ref")`).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "social_posts" (
        "id" TEXT NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'draft',
        "body" TEXT NOT NULL DEFAULT '',
        "media" JSONB NOT NULL DEFAULT '[]',
        "context" JSONB NOT NULL DEFAULT '{}',
        "created_by_id" TEXT,
        "scheduled_at" TIMESTAMP(3),
        "timezone" TEXT NOT NULL DEFAULT 'Asia/Bangkok',
        "idempotency_key" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "social_posts_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "social_posts_idempotency_key" ON "social_posts"("idempotency_key")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "social_posts_status_scheduled" ON "social_posts"("status","scheduled_at")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "social_posts_created_by" ON "social_posts"("created_by_id")`).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "social_post_targets" (
        "id" TEXT NOT NULL,
        "post_id" TEXT NOT NULL,
        "account_id" TEXT NOT NULL,
        "platform" TEXT NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'pending',
        "adapted_body" TEXT,
        "remote_post_id" TEXT,
        "remote_url" TEXT,
        "error_code" TEXT,
        "error_message" TEXT,
        "attempts" INTEGER NOT NULL DEFAULT 0,
        "next_attempt_at" TIMESTAMP(3),
        "published_at" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "social_post_targets_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "social_post_targets_post_fk" FOREIGN KEY ("post_id") REFERENCES "social_posts"("id") ON DELETE CASCADE,
        CONSTRAINT "social_post_targets_account_fk" FOREIGN KEY ("account_id") REFERENCES "social_accounts"("id") ON DELETE CASCADE
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "social_post_targets_status_next" ON "social_post_targets"("status","next_attempt_at")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "social_post_targets_post" ON "social_post_targets"("post_id")`).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "social_post_analytics" (
        "id" TEXT NOT NULL,
        "target_id" TEXT NOT NULL,
        "impressions" INTEGER NOT NULL DEFAULT 0,
        "reach" INTEGER NOT NULL DEFAULT 0,
        "likes" INTEGER NOT NULL DEFAULT 0,
        "comments" INTEGER NOT NULL DEFAULT 0,
        "shares" INTEGER NOT NULL DEFAULT 0,
        "views" INTEGER NOT NULL DEFAULT 0,
        "clicks" INTEGER NOT NULL DEFAULT 0,
        "raw" JSONB NOT NULL DEFAULT '{}',
        "fetched_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "social_post_analytics_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "social_post_analytics_target_fk" FOREIGN KEY ("target_id") REFERENCES "social_post_targets"("id") ON DELETE CASCADE
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "social_post_analytics_target" ON "social_post_analytics"("target_id")`).catch(() => {});

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "social_oauth_states" (
        "id" TEXT NOT NULL,
        "state" TEXT NOT NULL,
        "platform" TEXT NOT NULL,
        "user_id" TEXT,
        "code_verifier" TEXT,
        "redirect_uri" TEXT,
        "expires_at" TIMESTAMP(3) NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "social_oauth_states_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "social_oauth_states_state" ON "social_oauth_states"("state")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "social_oauth_states_expires" ON "social_oauth_states"("expires_at")`).catch(() => {});
    await this.ensureSocialCenter();
    // Social media files in the PRIVATE bucket (2026-11-27, Social Media Center phase 0). To undo: DROP TABLE "social_media_files".
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "social_media_files" (
        "id" TEXT PRIMARY KEY,
        "path" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "mime" TEXT NOT NULL,
        "kind" TEXT NOT NULL CHECK ("kind" IN ('image','video')),
        "size" INTEGER NOT NULL,
        "uploaded_by_id" TEXT NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `).catch((e) => this.logger.warn(`social_media_files table: ${(e as Error).message}`));
    /**
     * agency_onboarding_participants (FR13, 2026-10-12) — the other sellers on one onboarding.
     *
     * Same shape as visit_attendees, because it is the same rule: an onboarding run by three
     * people is ONE onboarding with three participants. The primary responsible seller stays on
     * agency_onboarding_phases.employee_id and is never stored here. Attached to the 7-phase
     * table behind /agency-onboarding, which is the one the Onboarding menu opens - not the older
     * agency_onboardings table, which is still in the code but is not routed to any page.
     *
     * Additive only: no existing row is touched, and an onboarding with no participants behaves
     * exactly as it did before.
     */
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_onboarding_participants" (
        "id" TEXT NOT NULL,
        "phase_id" TEXT NOT NULL,
        "employee_id" TEXT NOT NULL,
        "role" TEXT,
        "added_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "agency_onboarding_participants_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "agency_onboarding_participants_unique" ON "agency_onboarding_participants"("phase_id", "employee_id")`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "agency_onboarding_participants_employee" ON "agency_onboarding_participants"("employee_id")`).catch(() => {});
    // Logged on purpose: boot steps are how a deploy is verified, and a migration that prints
    // nothing is invisible to that check. This one was proved by probing the endpoint instead,
    // which should not have been necessary.
    this.logger.log('Onboarding participants table ready');
    // booking_events table (migration 20260910040000) — webhook จากระบบ Booking (docs/BOOKING_INTEGRATION.md)
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "booking_events" (
        "id" TEXT NOT NULL,
        "type" TEXT NOT NULL,
        "reason" TEXT NOT NULL DEFAULT '',
        "occurred_at" TIMESTAMP(3) NOT NULL,
        "project" TEXT NOT NULL,
        "room_code" TEXT NOT NULL,
        "from_status" TEXT NOT NULL,
        "to_status" TEXT NOT NULL,
        "quota" TEXT,
        "price" DECIMAL(14,2),
        "agency_ref" TEXT,
        "agency_id" TEXT,
        "sale_name" TEXT,
        "booking_ref" TEXT,
        "payload" JSONB NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'received',
        "note" TEXT,
        "processed_at" TIMESTAMP(3),
        "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "booking_events_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    for (const sql of [
      `CREATE INDEX IF NOT EXISTS "booking_events_agency_id_idx" ON "booking_events"("agency_id")`,
      `CREATE INDEX IF NOT EXISTS "booking_events_status_idx" ON "booking_events"("status")`,
      `CREATE INDEX IF NOT EXISTS "booking_events_occurred_at_idx" ON "booking_events"("occurred_at")`,
      `ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
      // migration 20261219090000 — กิจกรรมเอเจนซี่ + คำขอส่วนลด (docs/AGENCY_QUOTATION_DISCOUNT_REQUIREMENTS.md)
      `CREATE INDEX IF NOT EXISTS "booking_events_type_occurred_at_idx" ON "booking_events"("type", "occurred_at")`,
      `CREATE TABLE IF NOT EXISTS "agency_discount_requests" (
        "id" TEXT NOT NULL,
        "request_id" TEXT NOT NULL,
        "event_id" TEXT NOT NULL,
        "agency_id" TEXT,
        "agency_ref" TEXT,
        "agency_user_name" TEXT,
        "quotation_no" TEXT,
        "project" TEXT NOT NULL DEFAULT '',
        "room_code" TEXT NOT NULL DEFAULT '',
        "quota" TEXT,
        "standard_price" DECIMAL(14,2),
        "requested_discount" DECIMAL(14,2) NOT NULL,
        "customer_name" TEXT,
        "requested_at" TIMESTAMP(3) NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'pending',
        "approved_discount" DECIMAL(14,2),
        "decision_reason" TEXT,
        "decided_by_id" TEXT,
        "decided_by_name" TEXT,
        "decided_at" TIMESTAMP(3),
        "used_quotation_no" TEXT,
        "decision_event_id" TEXT,
        "delivery_status" TEXT NOT NULL DEFAULT 'none',
        "delivery_attempts" INTEGER NOT NULL DEFAULT 0,
        "delivery_next_at" TIMESTAMP(3),
        "delivery_error" TEXT,
        "delivered_at" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "agency_discount_requests_pkey" PRIMARY KEY ("id")
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "agency_discount_requests_request_id_key" ON "agency_discount_requests"("request_id")`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "agency_discount_requests_decision_event_id_key" ON "agency_discount_requests"("decision_event_id")`,
      `CREATE INDEX IF NOT EXISTS "agency_discount_requests_status_requested_at_idx" ON "agency_discount_requests"("status", "requested_at")`,
      `CREATE INDEX IF NOT EXISTS "agency_discount_requests_agency_id_requested_at_idx" ON "agency_discount_requests"("agency_id", "requested_at")`,
      `CREATE INDEX IF NOT EXISTS "agency_discount_requests_delivery_status_delivery_next_at_idx" ON "agency_discount_requests"("delivery_status", "delivery_next_at")`,
      `ALTER TABLE "agency_discount_requests" ADD CONSTRAINT "agency_discount_requests_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ]) {
      await this.$executeRawUnsafe(sql).catch(() => {});
    }
    this.logger.log('Booking integration tables ready');

    /**
     * The tag registry — one vocabulary for the tags on leads and deals.
     *
     * `customer_leads.tags` and `bookings.labels` already held tags, as two unrelated text arrays
     * with no shared list, no suggestions and five hard-coded colours in the web app. This table is
     * the definition; the arrays keep storing the label, so nothing existing changes meaning and
     * every current filter and export keeps working.
     *
     * `key` is the folded spelling (trimmed, whitespace collapsed, lower-cased) and is unique —
     * that constraint is what stops "Walk-in" and "walk in" both becoming tags.
     */
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "tags" (
        "id" TEXT NOT NULL,
        "key" TEXT NOT NULL,
        "label" TEXT NOT NULL,
        "color" TEXT NOT NULL DEFAULT '#9CA3AF',
        "scope" TEXT NOT NULL DEFAULT 'both',
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "sort_order" INTEGER NOT NULL DEFAULT 0,
        "created_by_id" TEXT,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "tags_pkey" PRIMARY KEY ("id")
      )
    `).catch(() => {});
    for (const sql of [
      `CREATE UNIQUE INDEX IF NOT EXISTS "tags_key_key" ON "tags"("key")`,
      `CREATE INDEX IF NOT EXISTS "tags_active_sort_idx" ON "tags"("is_active", "sort_order")`,
      // Filtering and searching by tag is `tags && ARRAY[...]` / `tags @> ARRAY[...]` under the
      // hood. Without these the planner reads every row, which is the whole of requirement 9.
      `CREATE INDEX IF NOT EXISTS "customer_leads_tags_gin" ON "customer_leads" USING GIN ("tags")`,
      `CREATE INDEX IF NOT EXISTS "bookings_labels_gin" ON "bookings" USING GIN ("labels")`,
    ]) {
      await this.$executeRawUnsafe(sql).catch(() => {});
    }
    /**
     * The tags every installation starts with: the eight the owner asked for, plus the five deal
     * labels that already existed (FQ/TC/TQ/FO/TO, written by the Venio import) kept at the exact
     * colours DealsPage.tsx drew them in, so the board looks the same the day this ships.
     *
     * ON CONFLICT DO NOTHING, so a colour an administrator changes is never put back on the next
     * boot — this seeds, it does not enforce.
     */
    await this.$executeRawUnsafe(`
      INSERT INTO "tags" ("id", "key", "label", "color", "scope", "sort_order")
      VALUES
        ('tag_seed_online',   'online',   'Online',   '#1E88E5', 'both',  1),
        ('tag_seed_agency',   'agency',   'Agency',   '#00897B', 'both',  2),
        ('tag_seed_facebook', 'facebook', 'Facebook', '#1877F2', 'both',  3),
        ('tag_seed_line',     'line',     'LINE',     '#06C755', 'both',  4),
        ('tag_seed_walkin',   'walk-in',  'Walk-in',  '#F9A825', 'both',  5),
        ('tag_seed_referral', 'referral', 'Referral', '#8E24AA', 'both',  6),
        ('tag_seed_vip',      'vip',      'VIP',      '#D81B60', 'both',  7),
        ('tag_seed_investor', 'investor', 'Investor', '#5E35B1', 'both',  8),
        ('tag_seed_fq',       'fq',       'FQ',       '#7C3AED', 'deal', 20),
        ('tag_seed_tc',       'tc',       'TC',       '#14B8A6', 'deal', 21),
        ('tag_seed_tq',       'tq',       'TQ',       '#EC4899', 'deal', 22),
        ('tag_seed_fo',       'fo',       'FO',       '#F59E0B', 'deal', 23),
        ('tag_seed_to',       'to',       'TO',       '#3B82F6', 'deal', 24)
      ON CONFLICT ("key") DO NOTHING
    `).catch(() => {});
    this.logger.log('Tag registry ready');

    // When a deal first became incomplete (owner, 2026-10-26), so the hourly reminder can leave it
    // alone for a grace period instead of buzzing the moment a field is blank.
    //
    // It is NOT derived from `created_at`: every legacy deal was created long ago, so a grace
    // measured from creation would put the whole backlog past its deadline on the first run — the
    // opposite of the point. The hourly job stamps this column itself, which means its first run
    // writes "now" to every deal that is already incomplete and the backlog gets its three days
    // starting from then.
    await this.$executeRawUnsafe(`ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "incomplete_since" TIMESTAMP(3)`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "bookings_incomplete_since" ON "bookings"("incomplete_since")`).catch(() => {});
    this.logger.log('Deal incomplete-since column ready');

    // Holding follow-up (owner, 2026-12-05): why a deal is still on hold, and every follow-up on it
    // with the customer or the agency. New columns and a new table only.
    await this.$executeRawUnsafe(`ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "hold_note" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "hold_note_at" TIMESTAMP(3)`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "hold_note_by_id" TEXT`).catch(() => {});
    // Whether a hold's money comes back (owner, 2027-01-02, approved as one new column): refundable |
    // non_refundable | block_unit, or empty. The Sales & Holding report prints it.
    await this.$executeRawUnsafe(`ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "hold_refund" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "deal_follow_ups" (
        "id"         TEXT PRIMARY KEY,
        "booking_id" TEXT NOT NULL,
        "with_whom"  TEXT NOT NULL,
        "channel"    TEXT,
        "note"       TEXT NOT NULL,
        "by_id"      TEXT NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "deal_follow_ups_booking_created_idx" ON "deal_follow_ups"("booking_id", "created_at")`,
    ).catch(() => {});
    this.logger.log('Holding follow-up columns ready');

    // One row per scheduled job, so that of two live instances only one runs each tick. Every job
    // ran twice on 31 Oct 2026 — a canary and the outgoing revision are both kept alive by
    // minScale=1 and both point at this database. See common/cron-lock.ts for the log lines.
    //
    // TIMESTAMPTZ, not the TIMESTAMP(3) used elsewhere here: this column is only ever compared
    // against the server's own `now()`, and an instant with no zone attached is exactly the shape
    // of bug common/day-range.ts exists to stop.
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "${CRON_LEASE_TABLE}" (
        "job"      TEXT PRIMARY KEY,
        "ran_at"   TIMESTAMPTZ NOT NULL,
        "revision" TEXT
      )
    `).catch(() => {});
    // The run before the last one, so the job-health view can show the interval a job is OBSERVED
    // to run at. "Last run 14 days ago" is only actionable next to "and it normally runs daily".
    await this.$executeRawUnsafe(
      `ALTER TABLE "${CRON_LEASE_TABLE}" ADD COLUMN IF NOT EXISTS "prev_ran_at" TIMESTAMPTZ`,
    ).catch(() => {});
    this.logger.log('Cron run lease ready');

    await this.$executeRawUnsafe(
      `ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "followup_escalated_days" INTEGER`,
    ).catch(() => {});
    await this.$executeRawUnsafe(
      `ALTER TABLE "customer_leads" ADD COLUMN IF NOT EXISTS "followup_escalated_for" TIMESTAMP(3)`,
    ).catch(() => {});
    await this.markBacklogAsAlreadyEscalated();

    // Real phone calls linked to agencies by phone number (owner, 2026-11-18). One-time, marked in
    // data_fixups; only rows with no agency are written, and each link is recorded so it can be
    // undone. The rule and the undo SQL: calling/agency-phone-match.rules.ts, agency-phone-index.ts.
    await runCallAgencyBackfill(this, this.logger);

    // Live holdings end at Bangkok midnight like new ones (owner, 2026-11-19). One-time, marked in
    // data_fixups, each moved row recorded with its old expiry. Rule and undo SQL:
    // holding/holding-expiry-fixup.ts.
    await runHoldingExpiryBangkokFix(this, this.logger);

    // Online Sale position (owner, 2026-10-27). An enum VALUE, not a table, so it is the one kind
    // of change in this sequence that cannot be expressed as CREATE/ALTER TABLE.
    //
    // `ADD VALUE IF NOT EXISTS` is idempotent, which matters here more than usual: every instance
    // runs this on boot. Postgres also refuses `ALTER TYPE ... ADD VALUE` inside a transaction
    // block that then USES the new value — `$executeRawUnsafe` issues it on its own, outside any
    // transaction we open, which is why it is safe here and would not be inside `$transaction`.
    //
    // The value must exist before Prisma can read a row carrying it: a row with an enum label the
    // client does not know about fails at QUERY time, not at write time. So this runs at boot,
    // before anything serves.
    await this.$executeRawUnsafe(`ALTER TYPE "EmployeePosition" ADD VALUE IF NOT EXISTS 'online_sale'`).catch(() => {});
    this.logger.log('Online Sale position ready');

    // What the employee assistant was asked, and what it cost (owner, 2026-10-27).
    //
    // `question_redacted` is NULLABLE on purpose: ASSISTANT_STORE_QUESTIONS=false stores the
    // metrics and no text at all, which is the honest answer for anyone who needs more than the
    // shape-masking that redact() can actually deliver. `asked_at` is what the 90-day sweep reads,
    // so it carries the index.
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "assistant_questions" (
        "id"                TEXT PRIMARY KEY,
        "user_id"           TEXT,
        "asked_at"          TIMESTAMP(3) NOT NULL DEFAULT NOW(),
        "question_redacted" TEXT,
        "refused"           BOOLEAN NOT NULL DEFAULT FALSE,
        "refusal_reason"    TEXT,
        "tokens_in"         INTEGER NOT NULL DEFAULT 0,
        "tokens_out"        INTEGER NOT NULL DEFAULT 0,
        "latency_ms"        INTEGER NOT NULL DEFAULT 0,
        "model"             TEXT
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "assistant_questions_asked_at" ON "assistant_questions"("asked_at")`).catch(() => {});
    this.logger.log('Assistant questions table ready');

    /**
     * Comments on an Activity Feed item (owner, 2026-11-10).
     *
     * `feed_id` holds the feed's own prefixed id ("au-…", "ci-…", "vr-…", "bk-…", "ov-…", "dep-…",
     * "task-…", "ann-…") and is deliberately NOT a foreign key: a feed item is a view over eight
     * different tables, so there is no single table to reference. See the note on the model.
     *
     * The index is (feed_id, created_at) because every read is "this item's comments, oldest
     * first" — without it, opening one feed item scans every comment ever written.
     */
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "feed_comments" (
        "id"         TEXT PRIMARY KEY,
        "feed_id"    TEXT NOT NULL,
        "user_id"    TEXT NOT NULL,
        "message"    TEXT NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "feed_comments_feed_created_idx" ON "feed_comments"("feed_id", "created_at")`,
    ).catch(() => {});
    this.logger.log('Feed comments table ready');

    /**
     * Agency Sales: the Mango sales report, one upload per project (owner, 2026-11-20).
     *
     * Two new tables and nothing else - no existing table is touched, so this is safe with the old
     * revision still serving. Rows hang off their upload (ON DELETE CASCADE), so removing an
     * upload removes exactly its rows and the project's previous upload shows again.
     */
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_sale_imports" (
        "id"               TEXT PRIMARY KEY,
        "project"          TEXT NOT NULL,
        "file_name"        TEXT NOT NULL,
        "row_count"        INTEGER NOT NULL,
        "units"            INTEGER NOT NULL,
        "uploaded_by_id"   TEXT,
        "uploaded_by_name" TEXT,
        "created_at"       TIMESTAMP(3) NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "agency_sale_imports_project_created_at_idx" ON "agency_sale_imports"("project", "created_at")`,
    ).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_sales" (
        "id"            TEXT PRIMARY KEY,
        "import_id"     TEXT NOT NULL REFERENCES "agency_sale_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        "row_no"        INTEGER NOT NULL,
        "project"       TEXT NOT NULL,
        "building"      TEXT,
        "unit"          TEXT NOT NULL,
        "units"         INTEGER NOT NULL,
        "agent_code"    TEXT,
        "agent_name"    TEXT,
        "customer_name" TEXT,
        "customer_type" TEXT,
        "unit_status"   TEXT,
        "book_date"     DATE NOT NULL,
        "contract_date" DATE,
        "transfer_date" DATE,
        "price"         DECIMAL(16,2) NOT NULL,
        "sale_staff"    TEXT,
        "paid_amount"   DECIMAL(16,2),
        "cancel_status" TEXT,
        "original_unit" TEXT
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "agency_sales_import_id_agent_code_idx" ON "agency_sales"("import_id", "agent_code")`,
    ).catch(() => {});
    // Hand-made links from a Mango agent to a register agency, and Mango customers matched to or
    // created as Agency Care customers (owner, 2026-11-20). New tables only.
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_sale_links" (
        "agent_code"     TEXT PRIMARY KEY,
        "agency_id"      TEXT NOT NULL,
        "linked_by_id"   TEXT,
        "linked_by_name" TEXT,
        "linked_at"      TIMESTAMP(3) NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "agency_sale_links_agency_id_idx" ON "agency_sale_links"("agency_id")`).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "agency_sale_customers" (
        "customer_key"     TEXT PRIMARY KEY,
        "customer_lead_id" TEXT NOT NULL,
        "created"          BOOLEAN NOT NULL DEFAULT FALSE,
        "linked_at"        TIMESTAMP(3) NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "agency_sale_customers_customer_lead_id_idx" ON "agency_sale_customers"("customer_lead_id")`).catch(() => {});
    this.logger.log('Agency sales tables ready');

    /**
     * A monthly call target per seller (owner, 2026-12-05: "option to add target for sales target,
     * agency visit target, call target"). kpi_targets already held the visit and sales targets; one
     * nullable column, so every existing row simply has no call target yet.
     */
    await this.$executeRawUnsafe(`ALTER TABLE "kpi_targets" ADD COLUMN IF NOT EXISTS "call_target" INTEGER`).catch(() => {});
    this.logger.log('Call target column ready');

    /**
     * Mango commission imports (owner, 2026-12-05). Two new tables, nothing existing touched. Rows
     * hang off their import (ON DELETE CASCADE); a row replaced by a later import of the same days
     * carries that import's id and stops counting.
     */
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "mango_commission_imports" (
        "id"               TEXT PRIMARY KEY,
        "file_name"        TEXT NOT NULL,
        "from_date"        DATE NOT NULL,
        "to_date"          DATE NOT NULL,
        "row_count"        INTEGER NOT NULL,
        "total"            DECIMAL(16,2) NOT NULL,
        "skipped_count"    INTEGER NOT NULL DEFAULT 0,
        "skipped_total"    DECIMAL(16,2) NOT NULL DEFAULT 0,
        "replaced_count"   INTEGER NOT NULL DEFAULT 0,
        "replaced_total"   DECIMAL(16,2) NOT NULL DEFAULT 0,
        "mapping"          JSONB NOT NULL,
        "uploaded_by_id"   TEXT,
        "uploaded_by_name" TEXT,
        "created_at"       TIMESTAMP(3) NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "mango_commission_imports_created_at_idx" ON "mango_commission_imports"("created_at")`,
    ).catch(() => {});
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "mango_commissions" (
        "id"                    TEXT PRIMARY KEY,
        "import_id"             TEXT NOT NULL REFERENCES "mango_commission_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        "row_no"                INTEGER NOT NULL,
        "date"                  DATE NOT NULL,
        "agent_code"            TEXT,
        "agent_name"            TEXT,
        "project"               TEXT,
        "unit"                  TEXT,
        "customer_name"         TEXT,
        "ref"                   TEXT,
        "note"                  TEXT,
        "amount"                DECIMAL(16,2) NOT NULL,
        "replaced_by_import_id" TEXT
      )
    `).catch(() => {});
    for (const [name, col] of [['date', '"date"'], ['agent_code', '"agent_code"'], ['replaced_by_import_id', '"replaced_by_import_id"']]) {
      await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "mango_commissions_${name}_idx" ON "mango_commissions"(${col})`).catch(() => {});
    }
    this.logger.log('Mango commission tables ready');

    /**
     * Call campaigns (owner, 2026-12-06: calls inviting people to the Grand Opening of LOVE IT
     * SHOWROOM, and a report of which sales called whom). One new table; two nullable columns on
     * call_history, so every existing call is simply "no campaign".
     */
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "call_campaigns" (
        "id"            TEXT PRIMARY KEY,
        "name"          TEXT NOT NULL,
        "starts_on"     DATE,
        "ends_on"       DATE,
        "active"        BOOLEAN NOT NULL DEFAULT TRUE,
        "created_by_id" TEXT,
        "created_at"    TIMESTAMP(3) NOT NULL DEFAULT NOW(),
        "updated_at"    TIMESTAMP(3) NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "call_history" ADD COLUMN IF NOT EXISTS "campaign_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "call_history" ADD COLUMN IF NOT EXISTS "campaign_response" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "call_history_campaign_id_idx" ON "call_history"("campaign_id")`).catch(() => {});

    /**
     * Special tasks (owner's spec, 2026-12-06: "Special Task - Grand Opening LOVE IT SHOWROOM"). A
     * campaign gets a list of the customers to call, each assigned to a salesperson; a call attempt
     * says which of them it was for, how the call went and what they answered. Only additions: one
     * new table and two nullable columns, so every existing call and campaign reads as before.
     * To undo: DROP TABLE "call_campaign_targets"; ALTER TABLE "call_history" DROP COLUMN
     * "campaign_target_id", DROP COLUMN "campaign_call_status".
     */
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "call_campaign_targets" (
        "id"                   TEXT PRIMARY KEY,
        "campaign_id"          TEXT NOT NULL REFERENCES "call_campaigns"("id") ON DELETE CASCADE,
        "customer_lead_id"     TEXT,
        "agency_id"            TEXT,
        "name"                 TEXT NOT NULL,
        "phone"                TEXT,
        "phone_key"            TEXT,
        "assigned_employee_id" TEXT,
        "note"                 TEXT,
        "removed_at"           TIMESTAMP(3),
        "created_by_id"        TEXT,
        "created_at"           TIMESTAMP(3) NOT NULL DEFAULT NOW(),
        "updated_at"           TIMESTAMP(3) NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "call_campaign_targets_campaign_id_assigned_employee_id_idx" ON "call_campaign_targets"("campaign_id", "assigned_employee_id")`).catch(() => {});
    // One live row per customer per campaign: the same CRM customer, agency or number is not listed twice.
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "call_campaign_targets_live_lead_key" ON "call_campaign_targets"("campaign_id", "customer_lead_id") WHERE "customer_lead_id" IS NOT NULL AND "removed_at" IS NULL`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "call_campaign_targets_live_agency_key" ON "call_campaign_targets"("campaign_id", "agency_id") WHERE "agency_id" IS NOT NULL AND "customer_lead_id" IS NULL AND "removed_at" IS NULL`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "call_campaign_targets_live_phone_key" ON "call_campaign_targets"("campaign_id", "phone_key") WHERE "phone_key" IS NOT NULL AND "removed_at" IS NULL`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "call_history" ADD COLUMN IF NOT EXISTS "campaign_target_id" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`ALTER TABLE "call_history" ADD COLUMN IF NOT EXISTS "campaign_call_status" TEXT`).catch(() => {});
    await this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "call_history_campaign_target_id_idx" ON "call_history"("campaign_target_id")`).catch(() => {});
    /**
     * How many people are coming (owner, 2026-12-10: "how many people will attened under each
     * agency"). One nullable column on the attempt that recorded the answer; every existing call reads
     * as "headcount not given". A failure is logged: without the column every read of a call fails.
     * To undo: ALTER TABLE "call_history" DROP COLUMN "campaign_guest_count".
     */
    await this.$executeRawUnsafe(`ALTER TABLE "call_history" ADD COLUMN IF NOT EXISTS "campaign_guest_count" INTEGER`)
      .catch((e) => this.logger.error(`Call guest count column: ${(e as Error).message}`));
    this.logger.log('Call campaign tables ready');

    /**
     * Who may see a task (owner, 2026-12-08: "visible to all manager or only to you and the manager
     * above you"). One nullable column: every existing task stays visible to every manager. A failure
     * is logged, because without the column no task can be read at all.
     * To undo: ALTER TABLE "tasks" DROP COLUMN "private_owner_id" (every task is then seen by managers).
     */
    await this.$executeRawUnsafe(`ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "private_owner_id" TEXT`)
      .then(() => this.logger.log('Task visibility column ready'))
      .catch((e) => this.logger.error(`Task visibility column: ${(e as Error).message}`));

    /**
     * Monthly targets of a whole team (2026-12-08: "set up team target or individual target"). A new
     * table, nothing existing touched; with no row a team's target is the sum of its sellers'.
     * To undo: DROP TABLE "team_targets".
     */
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "team_targets" (
        "id"            TEXT PRIMARY KEY,
        "team_key"      TEXT NOT NULL,
        "period"        TEXT NOT NULL,
        "sales_target"  DOUBLE PRECISION,
        "visit_target"  INTEGER,
        "call_target"   INTEGER,
        "updated_by_id" TEXT,
        "created_at"    TIMESTAMP(3) NOT NULL DEFAULT NOW(),
        "updated_at"    TIMESTAMP(3) NOT NULL DEFAULT NOW()
      )
    `).then(() => this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "team_targets_team_key_period_key" ON "team_targets"("team_key", "period")`))
      .then(() => this.logger.log('Team target table ready'))
      .catch((e) => this.logger.error(`Team target table: ${(e as Error).message}`));

    /**
     * A chat on every activity (owner, 2026-12-08: "a communication channel chat on the activities, and it
     * will show to the staff on his task also"). The task conversation table also takes comments written
     * on an activity or an office visit: those have no task id and name the record instead. No row changes.
     * To undo: DELETE FROM "task_comments" WHERE "task_id" IS NULL; then DROP COLUMN "record_type", "record_id".
     */
    await this.$executeRawUnsafe(`ALTER TABLE "task_comments" ALTER COLUMN "task_id" DROP NOT NULL`)
      .then(() => this.$executeRawUnsafe(`ALTER TABLE "task_comments" ADD COLUMN IF NOT EXISTS "record_type" TEXT`))
      .then(() => this.$executeRawUnsafe(`ALTER TABLE "task_comments" ADD COLUMN IF NOT EXISTS "record_id" TEXT`))
      .then(() => this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "task_comments_record_type_record_id_created_at_idx" ON "task_comments"("record_type", "record_id", "created_at")`))
      .then(() => this.logger.log('Record chat columns ready'))
      .catch((e) => this.logger.error(`Record chat columns: ${(e as Error).message}`));

    /**
     * The follow-up a seller must set to finish a report, and its ring (owner, 2026-12-08). A new table and
     * one nullable column: no follow-up from before this has a row, so nothing old can ring.
     * To undo: DROP TABLE "seller_follow_ups"; ALTER TABLE "office_visits" DROP COLUMN "next_visit_time".
     */
    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "seller_follow_ups" (
        "id"                TEXT PRIMARY KEY,
        "origin_type"       TEXT NOT NULL,
        "origin_id"         TEXT NOT NULL,
        "root_type"         TEXT NOT NULL,
        "root_id"           TEXT NOT NULL,
        "plan_id"           TEXT,
        "task_id"           TEXT,
        "follow_up_task_id" TEXT,
        "employee_id"       TEXT,
        "user_id"           TEXT,
        "action"            TEXT,
        "due_at"            TIMESTAMP(3) NOT NULL,
        "next_ring_at"      TIMESTAMP(3),
        "ring_count"        INTEGER NOT NULL DEFAULT 0,
        "last_rung_at"      TIMESTAMP(3),
        "answered_at"       TIMESTAMP(3),
        "closed_at"         TIMESTAMP(3),
        "created_by_id"     TEXT,
        "created_at"        TIMESTAMP(3) NOT NULL DEFAULT NOW(),
        "updated_at"        TIMESTAMP(3) NOT NULL DEFAULT NOW()
      )
    `)
      .then(() => this.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "seller_follow_ups_origin_type_origin_id_key" ON "seller_follow_ups"("origin_type", "origin_id")`))
      .then(() => this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "seller_follow_ups_next_ring_at_idx" ON "seller_follow_ups"("next_ring_at")`))
      .then(() => this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "seller_follow_ups_user_id_closed_at_idx" ON "seller_follow_ups"("user_id", "closed_at")`))
      .then(() => this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "seller_follow_ups_plan_id_idx" ON "seller_follow_ups"("plan_id")`))
      .then(() => this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "seller_follow_ups_task_id_idx" ON "seller_follow_ups"("task_id")`))
      .then(() => this.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "seller_follow_ups_root_type_root_id_idx" ON "seller_follow_ups"("root_type", "root_id")`))
      .then(() => this.logger.log('Seller follow-up table ready'))
      .catch((e) => this.logger.error(`Seller follow-up table: ${(e as Error).message}`));
    await this.$executeRawUnsafe(`ALTER TABLE "office_visits" ADD COLUMN IF NOT EXISTS "next_visit_time" TEXT`)
      .then(() => this.logger.log('Office visit follow-up time column ready'))
      .catch((e) => this.logger.error(`Office visit follow-up time column: ${(e as Error).message}`));

    /**
     * Who entered a plan (manager, 2026-12-12: "who inserted the plan"). One nullable column, no
     * backfill: every existing plan reads as "not recorded" and the Visits page falls back to its
     * History row. A failure is logged, because without the column no plan can be read at all.
     * To undo: ALTER TABLE "visit_plans" DROP COLUMN "created_by_id".
     */
    await this.$executeRawUnsafe(`ALTER TABLE "visit_plans" ADD COLUMN IF NOT EXISTS "created_by_id" TEXT`)
      .then(() => this.logger.log('Visit plan creator column ready'))
      .catch((e) => this.logger.error(`Visit plan creator column: ${(e as Error).message}`));

    // Agency request types, and a request's type and contact (owner, 2026-12-15). Additive; undo in the file.
    await applyAgencyRequestTypesMigrations(this).then(() => this.logger.log('Agency request types ready')).catch((e) => this.logger.error(`Agency request types: ${(e as Error).message}`));
    // The agency's WeChat (owner, 2026-12-15). One nullable column; undo in the file.
    await applyAgencyWechatMigrations(this).then(() => this.logger.log('Agency WeChat column ready')).catch((e) => this.logger.error(`Agency WeChat column: ${(e as Error).message}`));
    // The five target topics (owner, 2026-12-27): "agency visits us" and "bring customer" targets on a seller's
    // and a team's month. Four nullable columns, after team_targets exists (above); undo in the file.
    await applyTargetTopicsMigrations(this).then(() => this.logger.log('Target topic columns ready')).catch((e) => this.logger.error(`Target topic columns: ${(e as Error).message}`));
    // A customer's further phone numbers (#11, owner 2026-12-15): one new table, additive only (customer-lead/customer-phones.migrations.ts)
    await applyCustomerPhonesMigrations(this).then(() => this.logger.log('Customer phones table ready')).catch((e) => this.logger.error(`Customer phones table: ${(e as Error).message}`));
    // Main and co-seller of an agency (owner, 2026-12-22). One column with a default; undo in the file.
    await applySellerRoleMigrations(this).then(() => this.logger.log('Agency seller role column ready')).catch((e) => this.logger.error(`Agency seller role column: ${(e as Error).message}`));
    // Marketing Content Planner (owner, 2026-12-30, both tables approved): two new tables; the undo is in the file.
    await applyMarketingContentMigrations(this).then(() => this.logger.log('Marketing content planner tables ready')).catch((e) => this.logger.error(`Marketing content planner tables: ${(e as Error).message}`));
    // SEO keyword ranking report (owner, 2026-12-31, both tables approved): two new tables + the 72 keywords once; the undo is in the file.
    await applySeoRankingMigrations(this).then(() => this.logger.log('SEO ranking tables ready')).catch((e) => this.logger.error(`SEO ranking tables: ${(e as Error).message}`));
    // Page visits (owner, 2027-01-02, the table approved): one new table for the Activities window; the undo is in the file.
    await applyPageVisitMigrations(this).then(() => this.logger.log('Page visits table ready')).catch((e) => this.logger.error(`Page visits table: ${(e as Error).message}`));
  }
}
