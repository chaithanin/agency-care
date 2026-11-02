import { Logger } from '@nestjs/common';
import { describeError } from './swallow';

/**
 * One instance runs each scheduled job, not every instance that happens to be alive.
 *
 * ── What was happening ────────────────────────────────────────────────────────
 *
 * On 31 Oct 2026 every scheduled job ran TWICE. From production logs, the same job logging the
 * same result from two different revisions seconds apart:
 *
 *     01:25:04Z  agency-care-01221-mom  No-seller deal alert: 15 manager(s) told about 226 deal(s)
 *     01:25:08Z  agency-care-01219-xaq  No-seller deal alert: 15 manager(s) told about 226 deal(s)
 *
 *     02:10:00Z  agency-care-01219-xaq  Deal info nudge: 14 seller(s) reminded ... 17 newly stamped
 *     02:10:12Z  agency-care-01221-mom  Deal info nudge: 14 seller(s) reminded ... 0 newly stamped
 *
 * The second nudge line is the proof that these are two runs of one job and not one run logged
 * twice: the first run stamped 17 deals, so by the time the other instance queried, there were
 * none left to stamp. Both still sent. That morning 15 managers, 14 sellers and 16 Daily Brief
 * recipients each got the same LINE message twice.
 *
 * ── Why two instances exist at all ───────────────────────────────────────────
 *
 * The service runs with `autoscaling.knative.dev/minScale=1`, which keeps an instance of a
 * revision alive whether or not that revision serves traffic. A canary is a revision. So from the
 * moment a canary is deployed until the old revision is finally retired after a cutover, there are
 * two live instances — and a canary points at the production database (see the settle-stuck note),
 * so its crons do real work and send real messages. Deploying a canary, which happens most days,
 * doubles every notification that fires in that window.
 *
 * This is not something a deploy flag can fix: the canary revision IS the revision that becomes
 * production after the cutover, so an env var that disables its schedulers would still be set when
 * it starts serving. The decision has to be made at run time, and the only thing the two instances
 * share is the database.
 *
 * ── The lease ────────────────────────────────────────────────────────────────
 *
 * One row per job. A job may run only if the last run was longer ago than the hold time; claiming
 * is a single statement, so of two instances firing together exactly one wins.
 *
 * The hold is HALF the job's interval, which is what makes this safe in both directions. Two
 * instances fire the same tick milliseconds apart, far inside half an interval, so the loser is
 * always the duplicate. The next real tick is a whole interval later, comfortably outside it, so a
 * tick is never swallowed. A fixed wall-clock bucket would have had a boundary to straddle — one
 * instance at :59.99 and the other at :00.01 would both run — and this has none.
 *
 * `now()` comes from Postgres, never from the instance, so two clocks that disagree cannot both
 * win. `ran_at` is TIMESTAMPTZ for the same reason: an instant, not a wall-clock reading that has
 * to be interpreted in some zone later (see common/day-range.ts for what that costs).
 *
 * ── It fails OPEN, on purpose ────────────────────────────────────────────────
 *
 * If the lease cannot be read — no database wired, migrations still running, the query throws —
 * the job RUNS. Failing closed would mean a reminder nobody receives and no error anywhere, which
 * is invisible; failing open is the behaviour we already had and is visible in the logs. So the
 * worst case of this file is the bug it fixes, never a silence.
 */

/** The part of PrismaService this needs. An interface so a test can hand it a fake. */
export interface CronLockDb {
  /** Boot-time migrations have settled — the lease table may not exist before this. */
  migrationsDone: boolean;
  $executeRawUnsafe(sql: string, ...values: unknown[]): Promise<number>;
}

const logger = new Logger('CronLock');

let db: CronLockDb | null = null;
let warnedNoDb = false;

/**
 * Hand the lease its database. Called from the PrismaService constructor, because that service is
 * a singleton that every scheduler already depends on, and a decorator has no injector of its own.
 */
export function useCronLockDb(client: CronLockDb | null): void {
  db = client;
  warnedNoDb = false;
}

/** Visible for tests. */
export function cronLockDb(): CronLockDb | null {
  return db;
}

/** The lease table. Created by the boot migrations; stated here so the SQL has one home. */
export const CRON_LEASE_TABLE = 'cron_run_lease';

/**
 * Every job the decorator has been applied to, collected as the classes are defined.
 *
 * This is the only complete list of scheduled jobs that exists, and it cannot drift: a job is in
 * it because `@CatchCron` was put on it, which `cron-errors.spec.ts` requires of every `@Cron`.
 * A hand-written list would be a second list, and the job missing from it would be invisible —
 * which is the whole reason the health view needs this. Nest loads every module at bootstrap, so
 * by the time a request can ask, all of them are here.
 */
const registered = new Set<string>();

export function registerCronJob(job: string): void {
  registered.add(job);
}

export function registeredCronJobs(): string[] {
  return [...registered].sort();
}

/**
 * Claim this tick of `job`, holding other instances off for `holdMs`.
 *
 * Returns true when this instance should run the job — including every case where the answer
 * could not be established (see "fails OPEN" above).
 */
export async function claimCronRun(job: string, holdMs: number): Promise<boolean> {
  const client = db;
  if (!client) {
    // A unit test calling a decorated method directly lands here, which is why it is not an error.
    // In production it would mean `useCronLockDb` is never called, so say so once.
    if (!warnedNoDb) {
      warnedNoDb = true;
      logger.debug('No database wired for the cron lease — every instance will run every job');
    }
    return true;
  }
  if (!client.migrationsDone) return true;

  const hold = Math.max(1, Math.round(holdMs));
  try {
    const won = await client.$executeRawUnsafe(
      // `prev_ran_at` keeps the run before this one, so the health view can show the interval the
      // job is OBSERVED to run at. Without it, "last run 14 days ago" means nothing until you have
      // gone and read the job's cron expression, and a reader who has to do that will not.
      // In DO UPDATE, the table-qualified column is still the existing row's value.
      `INSERT INTO "${CRON_LEASE_TABLE}" ("job", "ran_at", "revision")
            VALUES ($1, now(), $2)
       ON CONFLICT ("job") DO UPDATE
              SET "prev_ran_at" = "${CRON_LEASE_TABLE}"."ran_at", "ran_at" = now(), "revision" = $2
            WHERE "${CRON_LEASE_TABLE}"."ran_at" < now() - ($3::int * interval '1 millisecond')`,
      job,
      process.env.K_REVISION ?? '',
      hold,
    );
    return won > 0;
  } catch (e) {
    // Fail open and say why, rather than let a lease problem stop the work it was protecting.
    /**
     * `describeError`, not `String(e)`. This line produced the blank it exists to prevent:
     *
     *     31 Oct 09:00:08Z  WARN [CronLock] Could not claim the cron lease for
     *                       CallingScheduler.hourlySync, running it anyway: PrismaClientKnownRequestError:
     *
     * Nothing after the colon. `String(e)` on an Error is `name + ': ' + message`, so an error with
     * an empty `message` — which is what Prisma throws here — stringifies to a name and a colon.
     * That is the one occurrence in thirty days, the lease failed open and the job ran, and the
     * reason is gone for good because of this line.
     *
     * `common/swallow.ts` was written for this on 7 Oct, after the same symptom in
     * GalleryAlarmScheduler, and `catch-cron.ts` next door already uses it. I did not.
     */
    logger.warn(`Could not claim the cron lease for ${job}, running it anyway: ${describeError(e)}`);
    return true;
  }
}
