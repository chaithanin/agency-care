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
    expect([...teamMethod.matchAll(/notIn:\s*OPEN_TASK_EXCLUDED/g)]).toHaveLength(2);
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

describe('overdue deal says it is not measured, instead of saying zero', () => {
  it('the server sends null, not 0', () => {
    expect(teamMethod).toMatch(/overdueDeal:\s*null as number \| null/);
  });

  it('it is no longer initialised as a counter nobody increments', () => {
    const init = teamMethod.match(/const init = \(\) => \([^)]+\)/)?.[0] ?? '';
    expect(init).toContain('overdueActivity');
    expect(init).not.toContain('overdueDeal');
  });

  it('the tile renders a dash and explains itself', () => {
    expect(page).toContain("data.summary.overdueDeal ?? '—'");
    expect(page).toMatch(/Not measured yet/);
  });

  it('the page type admits it can be null, so a 0 cannot creep back silently', () => {
    expect(page).toMatch(/overdueDeal: number \| null/);
  });
});
