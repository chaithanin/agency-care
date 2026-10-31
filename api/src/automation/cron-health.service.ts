import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CRON_LEASE_TABLE, registeredCronJobs } from '../common/cron-lock';

/**
 * "Is this scheduled job still alive?" — a question that could not be answered until now.
 *
 * On 31 Oct 2026 a sweep of production logs found that of the 31 services holding a `@Cron`, ten
 * had written nothing for thirty days. Almost every job here logs only when it ACTS, so silence
 * has three causes that look identical from outside: its switch is off, there was nothing to do,
 * or it cannot act at all. Two of the ten turned out to be the third kind — a follow-up escalation
 * that had never escalated anything, and a task roll-over gated on an environment variable retired
 * a year earlier. Both were found by reading two weeks of logs by hand.
 *
 * The lease table added for the canary duplicate problem happens to answer this directly: it
 * already records, per job, when it last actually ran and which revision ran it. This view is the
 * join nobody had written.
 *
 * ── What it is careful about ─────────────────────────────────────────────────
 *
 * The job list comes from the decorator, not from a list somebody maintains. A job appears because
 * `@CatchCron` was put on it, which `cron-errors.spec.ts` requires of every `@Cron`. A second,
 * hand-written list would omit exactly the job that is broken.
 *
 * `lastRunAt: null` means "no lease row", which reads as NEVER RUN — and that is the finding, not
 * a gap in the data. Two honest exceptions, both stated to the reader rather than hidden:
 *
 *   · a job runs under a lease that failed open (no database yet, migrations still running) does
 *     its work without recording it, so a freshly started instance can under-report;
 *   · the lease itself only exists from 31 Oct 2026, so nothing is known from before then.
 *
 * `observedEverySeconds` is the gap between the last two runs. It is not the job's schedule — it is
 * what the job has been seen to do, which is the point: "last run 14 days ago, normally every 24
 * hours" needs no cron expression to read.
 */

export interface CronJobHealth {
  job: string;
  lastRunAt: string | null;
  prevRunAt: string | null;
  revision: string | null;
  /** Seconds between the last two recorded runs, or null with fewer than two. */
  observedEverySeconds: number | null;
  /** Seconds since the last recorded run, or null if it has never run. */
  ageSeconds: number | null;
  /**
   * `overdue` only where there is something to compare against: the job has run twice and is now
   * more than three observed intervals late. Never guessed from a schedule this does not know.
   */
  state: 'never' | 'ok' | 'overdue' | 'unknown';
}

/** How many observed intervals late before a job is called overdue rather than merely quiet. */
export const OVERDUE_INTERVALS = 3;

export function classify(ageSeconds: number | null, observedEverySeconds: number | null): CronJobHealth['state'] {
  if (ageSeconds == null) return 'never';
  if (observedEverySeconds == null || observedEverySeconds <= 0) return 'unknown';
  return ageSeconds > observedEverySeconds * OVERDUE_INTERVALS ? 'overdue' : 'ok';
}

type LeaseRow = { job: string; ran_at: Date | null; prev_ran_at: Date | null; revision: string | null };

@Injectable()
export class CronHealthService {
  constructor(private prisma: PrismaService) {}

  async list(now = new Date()): Promise<{ jobs: CronJobHealth[]; since: string | null; counts: Record<string, number> }> {
    let rows: LeaseRow[] = [];
    try {
      rows = await this.prisma.$queryRawUnsafe<LeaseRow[]>(
        `SELECT "job", "ran_at", "prev_ran_at", "revision" FROM "${CRON_LEASE_TABLE}"`,
      );
    } catch {
      // The table is created by the boot migrations; before they finish, every job reads as never
      // run. Saying so is better than failing the page.
      rows = [];
    }
    const byJob = new Map(rows.map((r) => [r.job, r]));

    const jobs: CronJobHealth[] = registeredCronJobs().map((job) => {
      const r = byJob.get(job);
      const last = r?.ran_at ? new Date(r.ran_at) : null;
      const prev = r?.prev_ran_at ? new Date(r.prev_ran_at) : null;
      const ageSeconds = last ? Math.max(0, Math.round((now.getTime() - last.getTime()) / 1000)) : null;
      const observedEverySeconds = last && prev
        ? Math.max(1, Math.round((last.getTime() - prev.getTime()) / 1000))
        : null;
      return {
        job,
        lastRunAt: last ? last.toISOString() : null,
        prevRunAt: prev ? prev.toISOString() : null,
        revision: r?.revision || null,
        observedEverySeconds,
        ageSeconds,
        state: classify(ageSeconds, observedEverySeconds),
      };
    });

    // Worst first: never run, then overdue, then by how long since the last run. A reader opening
    // this page is looking for what is wrong, and should not have to sort it themselves.
    const rank = { never: 0, overdue: 1, unknown: 2, ok: 3 } as const;
    jobs.sort((a, b) => rank[a.state] - rank[b.state] || (b.ageSeconds ?? 0) - (a.ageSeconds ?? 0) || a.job.localeCompare(b.job));

    const counts = jobs.reduce<Record<string, number>>((acc, j) => {
      acc[j.state] = (acc[j.state] ?? 0) + 1;
      return acc;
    }, {});

    // The oldest lease row is how far back this can see at all — the table only exists from the
    // day it was added, so an empty history is not the same as a job that never ran.
    const oldest = rows
      .map((r) => (r.prev_ran_at ?? r.ran_at))
      .filter((d): d is Date => !!d)
      .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0];

    return { jobs, since: oldest ? new Date(oldest).toISOString() : null, counts };
  }
}
