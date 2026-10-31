import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { CatchCron } from '../../src/common/catch-cron';
import { registeredCronJobs, useCronLockDb } from '../../src/common/cron-lock';
import { CronHealthService, OVERDUE_INTERVALS, classify } from '../../src/automation/cron-health.service';
import { WorkflowScheduler } from '../../src/automation/automation.scheduler';
import { ReminderService } from '../../src/notifications/reminder.service';

/**
 * "Is this scheduled job still alive?" — unanswerable until this (owner, 31 Oct 2026: "ทำหน้าดู
 * cron_run_lease").
 *
 * Nearly every scheduled job here logs only when it ACTS, so a quiet job and a dead job look the
 * same. Of the 31 cron-bearing services, ten had written nothing for thirty days; two of those were
 * permanently broken — an escalation that had never escalated anything, and a nightly roll-over
 * gated on a flag retired a year earlier. Both took reading two weeks of logs by hand to find.
 *
 * What these tests defend is the honesty of the view, because the tempting versions are all worse:
 *
 *   · a hand-written list of jobs would omit exactly the job that is broken;
 *   · `lastRunAt: null` must read as NEVER RUN, not be hidden as missing data;
 *   · "overdue" must be claimed only where there is something to compare against — a verdict
 *     invented from a schedule the server cannot see is a false alarm, and false alarms are how a
 *     monitoring page stops being read;
 *   · a missing lease table must degrade to "nothing is known", never to an error page.
 */

const web = (...p: string[]) => join(__dirname, '..', '..', '..', 'web', 'src', ...p);
const SEC = 1000;

function fakeDb(rows: Record<string, unknown>[], throws = false) {
  return {
    $queryRawUnsafe: jest.fn(async () => {
      if (throws) throw new Error('relation "cron_run_lease" does not exist');
      return rows;
    }),
  };
}

const svc = (rows: Record<string, unknown>[], throws = false) =>
  new CronHealthService(fakeDb(rows, throws) as never);

afterEach(() => { useCronLockDb(null); jest.restoreAllMocks(); });

describe('the job list cannot drift', () => {
  it('a decorated job appears in it without anybody maintaining a list', () => {
    class AJobNobodyListed {
      @CatchCron()
      async nightly() {}
    }
    void AJobNobodyListed;
    expect(registeredCronJobs()).toContain('AJobNobodyListed.nightly');
  });

  it('and real jobs register the same way — a registry of one test class proves nothing', () => {
    // Importing the scheduler is what registers its jobs: the decorator runs when the class is
    // defined. In production Nest instantiates every module at bootstrap, before the HTTP server
    // accepts a request, so by the time this endpoint can be called the list is complete. Here
    // only what the test imports is loaded, which is why this names real jobs rather than
    // counting them.
    void WorkflowScheduler;
    void ReminderService;
    const jobs = registeredCronJobs();
    expect(jobs).toContain('WorkflowScheduler.escalateOverdue');
    expect(jobs).toContain('WorkflowScheduler.remind0800');
    expect(jobs).toContain('ReminderService.runNoSellerDealAlert');
  });
});

describe('a job with no recorded run reads as never run', () => {
  it('never, not "unknown" and not omitted', async () => {
    const r = await svc([]).list();
    const mine = r.jobs.find((j) => j.job.endsWith('.nightly')) ?? r.jobs[0];
    expect(mine.state).toBe('never');
    expect(mine.lastRunAt).toBeNull();
    expect(mine.ageSeconds).toBeNull();
  });

  it('and the missing table degrades to that too, rather than to an error', async () => {
    const r = await svc([], true).list();
    expect(r.jobs.length).toBeGreaterThan(0);
    expect(r.jobs.every((j) => j.state === 'never')).toBe(true);
    expect(r.since).toBeNull();
  });
});

describe('overdue is claimed only where there is something to compare', () => {
  const now = new Date('2026-11-01T12:00:00.000Z');
  const job = () => registeredCronJobs()[0];

  it('one run and no interval is "unknown", never "ok" and never "overdue"', async () => {
    const r = await svc([{ job: job(), ran_at: new Date(now.getTime() - 400 * 86400 * SEC), prev_ran_at: null, revision: 'rev' }]).list(now);
    expect(r.jobs.find((j) => j.job === job())!.state).toBe('unknown');
  });

  it('within three of its own intervals is running', async () => {
    const ran = new Date(now.getTime() - 2 * 3600 * SEC);
    const prev = new Date(ran.getTime() - 3600 * SEC); // hourly
    const r = await svc([{ job: job(), ran_at: ran, prev_ran_at: prev, revision: 'rev' }]).list(now);
    const j = r.jobs.find((x) => x.job === job())!;
    expect(j.observedEverySeconds).toBe(3600);
    expect(j.state).toBe('ok');
  });

  it('past three of them is overdue', async () => {
    const ran = new Date(now.getTime() - 4 * 3600 * SEC);
    const prev = new Date(ran.getTime() - 3600 * SEC);
    const r = await svc([{ job: job(), ran_at: ran, prev_ran_at: prev, revision: 'rev' }]).list(now);
    expect(r.jobs.find((x) => x.job === job())!.state).toBe('overdue');
  });

  it('the boundary is three intervals, exactly and not inclusively', () => {
    expect(OVERDUE_INTERVALS).toBe(3);
    expect(classify(3600 * OVERDUE_INTERVALS, 3600)).toBe('ok');
    expect(classify(3600 * OVERDUE_INTERVALS + 1, 3600)).toBe('overdue');
  });

  it('A DAILY JOB IS NOT OVERDUE AFTER ONE QUIET DAY', () => {
    // Three intervals and not one, because a job that runs at 09:00 is "a day late" for a few
    // hours every single morning. A page that cries wolf daily is a page nobody opens.
    expect(classify(25 * 3600, 24 * 3600)).toBe('ok');
    expect(classify(3 * 24 * 3600, 24 * 3600)).toBe('ok');
    expect(classify(4 * 24 * 3600, 24 * 3600)).toBe('overdue');
  });

  it('a nonsense interval is "unknown" rather than dividing by it', () => {
    expect(classify(100, 0)).toBe('unknown');
    expect(classify(100, -5)).toBe('unknown');
    expect(classify(null, 3600)).toBe('never');
  });
});

describe('what is wrong comes first', () => {
  it('never, then overdue, then one-run, then running', async () => {
    const all = registeredCronJobs();
    const now = new Date('2026-11-01T12:00:00.000Z');
    const hourAgo = (h: number) => new Date(now.getTime() - h * 3600 * SEC);
    const rows = [
      { job: all[0], ran_at: hourAgo(1), prev_ran_at: hourAgo(2), revision: 'r' },   // ok
      { job: all[1], ran_at: hourAgo(9), prev_ran_at: hourAgo(10), revision: 'r' },  // overdue
      { job: all[2], ran_at: hourAgo(5), prev_ran_at: null, revision: 'r' },         // unknown
      // all[3..] have no row at all → never
    ];
    const r = await svc(rows).list(now);
    const order = r.jobs.map((j) => j.state);
    const rank = { never: 0, overdue: 1, unknown: 2, ok: 3 } as const;
    for (let i = 1; i < order.length; i++) {
      expect(rank[order[i]]).toBeGreaterThanOrEqual(rank[order[i - 1]]);
    }
    expect(order[order.length - 1]).toBe('ok');
  });

  it('and the counts add up to every registered job', async () => {
    const r = await svc([]).list();
    const total = Object.values(r.counts).reduce((a, b) => a + b, 0);
    expect(total).toBe(r.jobs.length);
    expect(r.jobs.length).toBe(registeredCronJobs().length);
  });
});

describe('it says how far back it can see', () => {
  it('`since` is the oldest run it has, because an empty history is not a dead job', async () => {
    const all = registeredCronJobs();
    const oldest = new Date('2026-10-31T05:00:00.000Z');
    const rows = [
      { job: all[0], ran_at: new Date('2026-11-01T10:00:00.000Z'), prev_ran_at: oldest, revision: 'r' },
      { job: all[1], ran_at: new Date('2026-11-01T11:00:00.000Z'), prev_ran_at: new Date('2026-11-01T09:00:00.000Z'), revision: 'r' },
    ];
    const r = await svc(rows).list(new Date('2026-11-01T12:00:00.000Z'));
    expect(r.since).toBe(oldest.toISOString());
  });
});

describe('who may see it', () => {
  const ctrl = readFileSync(join(__dirname, '..', '..', 'src', 'automation', 'automation.controller.ts'), 'utf8');

  it('manager and above only — job names are operational, not for everybody', () => {
    const block = ctrl.slice(ctrl.indexOf("@Get('cron-health')"));
    expect(block).toMatch(/@Roles\('manager', 'super_admin', 'admin'\)/);
  });

  it('and the service is actually provided, or the route would 500 on every call', () => {
    const mod = readFileSync(join(__dirname, '..', '..', 'src', 'automation', 'automation.module.ts'), 'utf8');
    expect(mod).toMatch(/providers:.*CronHealthService/s);
  });
});

describe('the page that shows it', () => {
  const page = readFileSync(web('pages', 'NotificationCenterPage.tsx'), 'utf8');
  const panel = readFileSync(web('components', 'CronHealth.tsx'), 'utf8');

  it('the tab is last, so the three tab indices above it do not move', () => {
    // A conditional tab inserted anywhere else silently renumbers `tab === 1` and `tab === 2`,
    // and the page would show the wrong panel to a manager.
    const tabs = page.slice(page.indexOf('<Tabs'), page.indexOf('</Tabs>'));
    expect(tabs.indexOf('Job health')).toBeGreaterThan(tabs.indexOf('Templates'));
    // `[^>]*` here, not `[\s\S]*?`: the Tab's own `icon={<MonitorHeart />}` contains a `>`.
    expect(page).toMatch(/\{canControl && <Tab[\s\S]{0,120}?label="Job health"/);
    expect(page).toMatch(/\{tab === 3 && canControl && <CronHealth \/>\}/);
  });

  it('it calls the endpoint that exists', () => {
    expect(panel).toContain("'/automation/cron-health'");
  });

  it('it explains WHY a quiet job is ambiguous, rather than only listing timestamps', () => {
    // The page has to carry its own reason: a reader who does not know that most jobs log only
    // when they act will read "last run 30 days ago" as normal.
    expect(panel).toMatch(/only write to the log when they act/);
    expect(panel).toMatch(/when this tracking began/);
  });

  it('and it is in English, like the rest of the UI', () => {
    expect(panel).not.toMatch(/[฀-๿]/);
  });
});
