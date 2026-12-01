import * as fs from 'fs';
import * as path from 'path';

/**
 * The four tiles at the top of the Team page.
 *
 * Two of them were wrong, both silently, and both in a way a reader cannot tell from the screen:
 *
 *   Overdue Activity   initialised to 0 and never added to — it had read 0 since it was written,
 *                      while production held 830 pending visits whose day had passed
 *   Overdue Task       counted CANCELLED tasks as overdue — 21 of 593 on 20 October
 *   Overdue Deal       never computed either, and nothing defines what makes a deal overdue
 *
 * A number nobody computes is not a zero. The first two are now measured; the third says so.
 */
const SRC = path.join(__dirname, '..', '..', 'src');
const service = fs.readFileSync(path.join(SRC, 'home', 'home.service.ts'), 'utf8');
const page = fs.readFileSync(
  path.join(SRC, '..', '..', 'web', 'src', 'pages', 'TeamPage.tsx'), 'utf8');

/** The body of `team()`, which is the method the Team page calls. */
const teamMethod = (() => {
  const start = service.indexOf('async team(user: RequestUser');
  expect(start).toBeGreaterThan(-1);
  return service.slice(start, service.indexOf('\n  async ', start + 10));
})();

describe('a cancelled task is not overdue', () => {
  it('the overdue count excludes it', () => {
    // `not: 'done'` let cancelled through; somebody decided it would not be done, which is the
    // opposite of being late
    expect(teamMethod).not.toMatch(/status:\s*\{\s*not:\s*'done'\s*\}/);
    expect(teamMethod).toMatch(/notIn:\s*OPEN_TASK_EXCLUDED/);
  });

  it('the exclusion list names both finished states and nothing else', () => {
    const decl = service.match(/const OPEN_TASK_EXCLUDED[^;]+;/)?.[0] ?? '';
    expect(decl).toContain("'done'");
    expect(decl).toContain("'cancelled'");
    // a task waiting on somebody else is still late, so these must NOT be excluded
    for (const s of ['waiting', 'submitted', 'pending', 'in_progress']) {
      expect(decl).not.toContain(`'${s}'`);
    }
  });

  it('the open-task count uses the same list, so the two cannot disagree', () => {
    // Since 2026-12-01 the overdue count is the one definition of overdue (task-overdue.rules.ts:
    // open AND (carryCount > 0 OR dueDate < today)) - the nightly roll-over moves a late task's due
    // date onto today, so `dueDate < today` alone found none. Its "open" is the same two statuses.
    expect([...teamMethod.matchAll(/notIn:\s*OPEN_TASK_EXCLUDED/g)]).toHaveLength(1);
    expect(teamMethod).toMatch(/where: overdueTaskWhere\(today\)/);
    const rules = fs.readFileSync(path.join(SRC, 'task', 'task-overdue.rules.ts'), 'utf8');
    expect(rules).toMatch(/CLOSED_TASK_STATUSES = \['done', 'cancelled'\]/);
  });
});

describe('overdue activity is measured now', () => {
  it('asks for pending plans whose day has passed', () => {
    expect(teamMethod).toMatch(/status:\s*'pending',\s*planDate:\s*\{\s*lt:\s*today\s*\}/);
  });

  it('adds them up, which is the line that was missing', () => {
    expect(teamMethod).toMatch(/m\.overdueActivity \+= p\._count\._all/);
  });

  it('counts a plan still open on a day that has passed, not one due today', () => {
    // `today` is midnight, so `lt: today` excludes today's plans - they are not late yet
    expect(teamMethod).toContain('planDate: { lt: today }');
    expect(teamMethod).not.toContain('planDate: { lte: today }');
  });
});

describe('overdue deal counts open deals past their follow-up date', () => {
  it('reads the stage table for what counts as open, rather than hard-coding stage names', () => {
    // stages are configurable; a list written here would drift the first time one is renamed
    expect(teamMethod).toMatch(/dealStage\.findMany\(\{ where: \{ isWon: false, isLost: false \}/);
  });

  it('counts bookings whose follow-up date has passed', () => {
    // Moved to the Bangkok-day rule (owner, 2026-11-19): `nextFollowUpAt` is a timestamp, so it is
    // compared with the instant today began in Bangkok (`todayStart`), not with the date key `today`
    // that the `@db.Date` columns on this page still use.
    expect(teamMethod).toMatch(/nextFollowUpAt:\s*\{\s*lt:\s*todayStart\s*\}/);
    expect(teamMethod).toMatch(/const todayStart = businessDayStart\(today\);/);
  });

  it('leaves out deleted deals', () => {
    const start = teamMethod.indexOf('booking.groupBy');
    const q = teamMethod.slice(start, start + 400);
    expect(q).toContain('deletedAt: null');
  });

  it('maps the seller from a user id back to the employee this page is keyed by', () => {
    // a Booking names its seller by User id; the rows are keyed by Employee id
    expect(teamMethod).toMatch(/empByUser\.get\(d\.saleId\)/);
  });

  it('counts nothing rather than everything when no stage is configured', () => {
    // an empty `in: []` would match no rows anyway, but the guard makes that explicit
    expect(teamMethod).toMatch(/openStages\.length\s*\?/);
  });

  it('the figure carries the date it counted', () => {
    // the deals board has no expected-close date; a reader who does not know that would take
    // this number for something else
    expect(teamMethod).toContain("overdueDealBasis: 'follow-up date'");
    expect(page).toContain('overdueDealBasis');
    expect(page).toMatch(/Overdue Deal \(\$\{data\.summary\.overdueDealBasis\}\)/);
  });

  it('still shows a dash if the server ever sends null again', () => {
    expect(page).toContain("data.summary.overdueDeal ?? '—'");
    expect(page).toMatch(/overdueDeal: number \| null/);
  });
});
