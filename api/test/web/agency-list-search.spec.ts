import * as fs from 'fs';
import * as path from 'path';

/**
 * "On the agencies page, search for who brings customers and who sells" (owner, 2026-10-26).
 *
 * The figures are not on the Agency row, so every one of them is a lookup into a separate map —
 * which is the shape that silently shows 0 or breaks a sort. These pin the parts that cannot be
 * seen to be right by reading one line.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const PAGE = fs.readFileSync(repo('web', 'src', 'pages', 'SalesAgencyListPage.tsx'), 'utf8');
const CONTROLLER = fs.readFileSync(repo('api', 'src', 'report', 'report.controller.ts'), 'utf8');

describe('the agencies list can answer the two questions', () => {
  it('it loads the contribution figures', () => {
    expect(PAGE).toMatch(/'\/reports\/agency-contribution'/);
  });

  it('separately from the list, so a failed read cannot blank the page', () => {
    const effect = PAGE.slice(PAGE.indexOf("'/reports/agency-contribution'") - 400);
    expect(effect).toMatch(/\.catch\(\(\) => \{ if \(alive\) setActivity\(\{\}\); \}\)/);
  });

  it('offers brings / sells / both / neither as a filter', () => {
    for (const v of ['brings', 'sells', 'both', 'quiet']) {
      expect(PAGE).toContain(`value: '${v}'`);
    }
    expect(PAGE).toMatch(/activityFilter === 'both' && !\(brings && sells\)/);
  });

  it('typing the words works too, not only the dropdown', () => {
    expect(PAGE).toMatch(/'brings customers' : ''/);
    expect(PAGE).toMatch(/'sells closes deals' : ''/);
  });

  it('the activity filter is cleared by Clear, and counts as an active filter', () => {
    expect(PAGE).toMatch(/const hasFilter = !!\([^)]*activityFilter\)/);
    expect(PAGE).toMatch(/clearFilters = \(\) => \{[\s\S]*?setActivityFilter\(''\);/);
  });
});

describe('the numbers behave like numbers', () => {
  it('the activity columns sort numerically, not as text', () => {
    // localeCompare on these would be sorting a number as a string
    expect(PAGE).toMatch(/const NUMERIC: SortKey\[\] = \['customersBrought', 'dealsClosed', 'closedValue'\]/);
    expect(PAGE).toMatch(/return \[\.\.\.filtered\]\.sort\(\(x, y\) => \(n\(x\) - n\(y\)\) \* dir\)/);
  });

  it('the sort and the filter both re-run when the figures arrive', () => {
    // they are fetched after the list, so a dependency list without `activity` leaves the first
    // render's order and filtering in place
    const sorted = PAGE.slice(PAGE.indexOf('const sorted = useMemo'));
    expect(sorted.slice(0, 900)).toMatch(/\}, \[filtered, sortKey, sortDir, activity\]\)/);
    const filtered = PAGE.slice(PAGE.indexOf('const filtered = useMemo'));
    expect(filtered.slice(0, 1800)).toMatch(/activityFilter, activity\]\)/);
  });

  it('an agency with no activity row shows a dash, not a 0', () => {
    // a zero reads as a measured result; this is an absence
    expect(PAGE).toMatch(/act\(a\.id\)\.customersBrought > 0[\s\S]{0,160}: '—'/);
    expect(PAGE).toMatch(/act\(a\.id\)\.dealsClosed > 0[\s\S]{0,160}: '—'/);
  });

  it('the mobile cards carry the same two figures as the table', () => {
    const cards = PAGE.slice(PAGE.indexOf('/* mobile: cards */'), PAGE.indexOf('/* desktop: table */'));
    expect(cards).toMatch(/customersBrought/);
    expect(cards).toMatch(/dealsClosed/);
  });
});

describe('the endpoint', () => {
  it('is its own route, not a change to the existing Agency Activity Report', () => {
    expect(CONTROLLER).toMatch(/@Get\('agency-contribution'\)/);
    // that report still exists and still answers its own question
    expect(CONTROLLER).toMatch(/@Get\('agency-activity'\)/);
  });

  it('a salesperson can read it — they work this list every day', () => {
    const at = CONTROLLER.indexOf("@Get('agency-contribution')");
    const roles = CONTROLLER.slice(CONTROLLER.lastIndexOf('@Roles(', at), at);
    expect(roles).toMatch(/'sales'/);
  });
});
