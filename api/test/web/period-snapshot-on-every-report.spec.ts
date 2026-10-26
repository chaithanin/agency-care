import * as fs from 'fs';
import * as path from 'path';

/**
 * "Show on all reports, and have them connect to each other" (owner, 2026-10-26).
 *
 * The three figures — customers this period, deals closed, units on hold — come from ONE endpoint
 * and are drawn by ONE component. The failure this guards is not a crash: it is a page quietly
 * going without the strip, or a page computing the figures for itself and showing a manager a
 * second answer to the same question in another tab.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const page = (f: string) => fs.readFileSync(repo('web', 'src', 'pages', f), 'utf8');

/** Every report page that has a period to show figures for. */
const REPORTS = [
  'ReportsPage.tsx',
  'KpiPage.tsx',
  'Crm360FlowPage.tsx',
  'OmnichannelOverviewPage.tsx',
  'SalesDashboardTab.tsx',
];

describe('every report carries the strip', () => {
  it.each(REPORTS)('%s mounts PeriodSnapshot', (f) => {
    const src = page(f);
    expect(src).toMatch(/import PeriodSnapshot from '\.\.\/components\/PeriodSnapshot';/);
    expect(src).toMatch(/<PeriodSnapshot\s+from=/);
  });

  it('and nothing passes it a hardcoded or empty range', () => {
    for (const f of REPORTS) {
      // the whole tag, because a `from={`${period}-01`}` has braces of its own — a `[^}]*`
      // capture stops inside the template literal and matches nothing at all
      const tag = /<PeriodSnapshot\b[\s\S]{0,200}?\/>/.exec(page(f));
      expect(tag).not.toBeNull();
      const t = tag![0];
      expect(t).toMatch(/from=\{/);
      expect(t).toMatch(/to=\{/);
      // an empty prop, or a literal date, would freeze the strip on one period forever
      expect(t).not.toMatch(/from=\{\s*\}|to=\{\s*\}/);
      expect(t).not.toMatch(/from=\{\s*['"]/);
      expect(t).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    }
  });
});

describe('the figures are defined in one place', () => {
  const component = fs.readFileSync(repo('web', 'src', 'components', 'PeriodSnapshot.tsx'), 'utf8');

  it('the component reads the shared endpoint and nothing else', () => {
    expect(component).toMatch(/\/reports\/period-snapshot/);
    expect(component.match(/api\.get\(/g)).toHaveLength(1);
  });

  it('a failed load hides the strip rather than breaking a report that loaded fine', () => {
    expect(component).toMatch(/\.catch\(\(\) => \{ if \(alive\) setSnap\(null\); \}\)/);
    expect(component).toMatch(/if \(!snap\) return null;/);
  });

  it('no report page computes the three figures for itself', () => {
    for (const f of REPORTS) {
      const src = page(f);
      // the endpoint belongs to the component; a page calling it directly is a second definition
      const own = src.split('<PeriodSnapshot')[0];
      expect(own).not.toMatch(/period-snapshot/);
    }
  });
});

describe('CRM 360 shows the period it is actually displaying', () => {
  const src = page('Crm360FlowPage.tsx');

  it('uses the range the backend resolved, not the empty filter state', () => {
    // its presets resolve server-side, so dateFrom/dateTo are blank on "today" and the strip
    // would show a different period from the page around it
    expect(src).toMatch(/<PeriodSnapshot from=\{data\.range\.from\} to=\{data\.range\.to\} \/>/);
    expect(src).not.toMatch(/<PeriodSnapshot from=\{dateFrom\}/);
  });

  it('is left off for all-time, which has no period to summarise', () => {
    expect(src).toMatch(/!data\.range\.all && datePreset !== 'all'/);
  });
});

describe('KPI covers its whole month', () => {
  const src = page('KpiPage.tsx');

  it('the last day is computed, not assumed to be 30', () => {
    expect(src).toMatch(/const lastDayOf = \(period: string\)/);
    expect(src).toMatch(/Date\.UTC\(y, m, 0\)/);
    expect(src).toMatch(/<PeriodSnapshot from=\{`\$\{period\}-01`\} to=\{lastDayOf\(period\)\}/);
  });
});

describe('the endpoint', () => {
  const controller = fs.readFileSync(repo('api', 'src', 'report', 'report.controller.ts'), 'utf8');

  it('exists, and a salesperson can read it', () => {
    expect(controller).toMatch(/@Get\('period-snapshot'\)/);
    const at = controller.indexOf("@Get('period-snapshot')");
    const roles = controller.slice(controller.lastIndexOf('@Roles(', at), at);
    expect(roles).toMatch(/'sales'/);
  });

  it('parses its dates with the shared helper, not another copy of the rule', () => {
    expect(controller).toMatch(/dayStringOr\(from, firstOfMonth\)/);
    // this file had three hand-written copies of the round-trip day check
    expect(controller).not.toMatch(/const day = \(v\?: string, def\?: string\)/);
  });
});
