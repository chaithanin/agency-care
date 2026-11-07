import { readFileSync, existsSync } from 'fs';
import { join } from 'path';

/**
 * A visit report that shows only your own rows says so — and the rule it says it from is the
 * server's, not a second copy (2026-11-07).
 *
 * ── What went wrong ─────────────────────────────────────────────────────────
 *
 * `visit.service.buildRoleFilter` answers a permission question with a WHERE clause and nothing
 * else: `{}` for the four manager roles, `{ employeeId: mine }` for everyone else. A closer makes
 * no site visits — their team's sales do — so for a closer scoped to `self` the report is empty,
 * and the page then said "No visits in this date range. Pick another date."
 *
 * On 2026-11-07 a closer read exactly that. Her account held `Employee.position = closer` while
 * `User.role` was still `sales`, and every access gate reads the role. The permission was working
 * as written; what failed was that nothing on the screen distinguished "you are not allowed to see
 * these" from "there is nothing to see", so the date filter took the blame for days.
 *
 * Same shape as the row caps `TruncatedNotice` exists for: the restriction is reasonable, the
 * silence is the defect.
 *
 * ── Why this is a test and not just a banner ────────────────────────────────
 *
 * Two ways the banner could quietly stop being true:
 *
 *   1. The web gate drifts from the server's. The scope turns on FOUR role names, and the web now
 *      holds its own copy of them. A copy nobody compares is this codebase's most frequent defect
 *      (see `agency-care-two-rules-one-person`), and the failure would be silent in the worst
 *      direction: a notice that contradicts the rows printed under it.
 *   2. A FIFTH report endpoint starts scoping the same way and nobody adds a notice to its page.
 *      So the list below is swept out of the service, not typed out by hand — the mistake #296,
 *      #297 and #299 were each one instance of.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);

/** Comments first: both files discuss `VISIT_MANAGER_ROLES` in prose above the declaration. */
const code = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');

/** The role names out of a `VISIT_MANAGER_ROLES = [...]` declaration, wherever it lives. */
function managerRoles(file: string): string[] {
  const src = code(readFileSync(file, 'utf8'));
  const decl = /VISIT_MANAGER_ROLES[^=]*=\s*\[([^\]]*)\]/.exec(src);
  if (!decl) return [];
  return [...decl[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
}

const SERVER_FILE = repo('api', 'src', 'visit', 'visit-access.ts');
const WEB_FILE = repo('web', 'src', 'auth', 'visitScope.ts');
const SERVICE_FILE = repo('api', 'src', 'visit', 'visit.service.ts');

/**
 * Every service method whose rows are narrowed by `buildRoleFilter`, read out of the service.
 *
 * Attributes each call to the most recent method declaration above it. `buildRoleFilter` itself is
 * never collected: its own body does not call `this.buildRoleFilter(`.
 */
const NOT_A_METHOD = new Set([
  // `^\s{2}(\w+)\s*\(` matches `if (`, `for (` and friends too. Today every buildRoleFilter call
  // sits at least four spaces deep inside a method, so the nearest two-space line above it is the
  // declaration — but a reformat would silently retarget this and name a keyword as the method.
  'if', 'for', 'while', 'switch', 'catch', 'return', 'await', 'function', 'constructor', 'super',
]);

function methodsThatScope(): string[] {
  const found = new Set<string>();
  let current = '';
  for (const line of readFileSync(SERVICE_FILE, 'utf8').split('\n')) {
    const decl = /^\s{2}(?:private\s+)?(?:async\s+)?(\w+)\s*\(/.exec(line);
    if (decl && !NOT_A_METHOD.has(decl[1])) current = decl[1];
    if (line.includes('this.buildRoleFilter(')) found.add(current);
  }
  found.delete('');
  return [...found].sort();
}

/**
 * Which page shows the notice for each scoped endpoint.
 *
 * Every entry is a page that renders `ScopeNotice`, asserted below rather than trusted. If a new
 * scoped method appears with no entry, the sweep test fails and names it — the decision then is to
 * add the notice to its page or to record here, with a reason, why that screen does not need one.
 */
const SHOWS_NOTICE: Record<string, string> = {
  getReportList: 'SiteVisitReportPage.tsx',
  reportDashboard: 'SiteVisitReportPage.tsx',
  summaryReport: 'VisitSummaryReportPage.tsx',
  complianceKpi: 'VisitSummaryReportPage.tsx',
};

describe('the visit reports say when they are showing only your own rows', () => {
  describe('one rule, two files — the web copy cannot drift from the server', () => {
    it('CONTROL — the server declaration was actually found and parsed', () => {
      // Without this, a renamed constant makes both sides parse to [] and the comparison passes.
      expect(managerRoles(SERVER_FILE).length).toBeGreaterThanOrEqual(3);
    });

    it('CONTROL — the web declaration was actually found and parsed', () => {
      expect(managerRoles(WEB_FILE).length).toBeGreaterThanOrEqual(3);
    });

    it('CONTROL — stripping comments did not eat the declarations', () => {
      // Both files carry a long doc comment that names the constant in prose.
      expect(code(readFileSync(WEB_FILE, 'utf8'))).toContain('VISIT_MANAGER_ROLES');
      expect(code(readFileSync(SERVER_FILE, 'utf8'))).toContain('VISIT_MANAGER_ROLES');
    });

    it('holds the SAME four roles on both sides', () => {
      expect(managerRoles(WEB_FILE)).toEqual(managerRoles(SERVER_FILE));
    });

    it('and the web rule cannot be routed through can(), which reads activeRole too', () => {
      // The scope describes what the server DID, and the server reads the permanent role alone.
      // A gate that granted on activeRole here would print a notice contradicting its own rows.
      const src = code(readFileSync(WEB_FILE, 'utf8'));
      expect(src).not.toContain('roleAccess');
      expect(src).not.toContain('activeRole');
    });
  });

  describe('every scoped endpoint has a page that admits it — swept, not listed', () => {
    const scoped = methodsThatScope();

    it('CONTROL — the sweep found the scoped methods, so a diff means something', () => {
      expect(scoped.length).toBeGreaterThanOrEqual(4);
      // And it is reading real method names, not blank lines or the helper itself.
      expect(scoped).not.toContain('buildRoleFilter');
      // Nor a control keyword the declaration regex can also match — see NOT_A_METHOD.
      expect(scoped.filter((m) => NOT_A_METHOD.has(m))).toEqual([]);
      // Every name it collected is a method that really exists on the service.
      const service = readFileSync(SERVICE_FILE, 'utf8');
      for (const m of scoped) expect(service).toMatch(new RegExp(`^\\s{2}(?:private\\s+)?(?:async\\s+)?${m}\\s*\\(`, 'm'));
    });

    it('NO scoped method is missing its notice', () => {
      // Listed, not counted: a count sends the reader back to find them again.
      expect(scoped.filter((m) => !(m in SHOWS_NOTICE))).toEqual([]);
    });

    it('and the map cannot rot — every method named here still scopes', () => {
      expect(Object.keys(SHOWS_NOTICE).filter((m) => !scoped.includes(m))).toEqual([]);
    });

    it('and every page named here really renders the notice', () => {
      const missing = [...new Set(Object.values(SHOWS_NOTICE))].filter((page) => {
        const file = repo('web', 'src', 'pages', page);
        if (!existsSync(file)) return true;
        const src = readFileSync(file, 'utf8');
        return !src.includes('ScopeNotice') || !src.includes('seesOnlyOwnVisits(user?.role)');
      });
      expect(missing).toEqual([]);
    });

    it('CONTROL — that check inspects the real pages, which are substantial files', () => {
      // A typo in a page name would make existsSync false for every entry and the test above
      // would be asserting on a list of nothing.
      for (const page of new Set(Object.values(SHOWS_NOTICE))) {
        const file = repo('web', 'src', 'pages', page);
        expect(existsSync(file)).toBe(true);
        expect(readFileSync(file, 'utf8').length).toBeGreaterThan(2000);
      }
    });
  });

  describe('the empty state no longer blames the date range', () => {
    it('both pages stop telling a scoped reader to pick another date', () => {
      for (const page of new Set(Object.values(SHOWS_NOTICE))) {
        const src = readFileSync(repo('web', 'src', 'pages', page), 'utf8');
        // The scoped branch must exist and must name the field that actually decides it.
        expect(src).toContain('No visits of your own');
        expect(src).toContain('separate field from your Position');
      }
    });

    it('CONTROL — the unscoped wording is still there for everybody else', () => {
      // This fix must not have replaced the ordinary empty state, which is correct for a manager
      // whose chosen week genuinely holds no visits.
      const svr = readFileSync(repo('web', 'src', 'pages', 'SiteVisitReportPage.tsx'), 'utf8');
      expect(svr).toContain('Pick another date');
    });
  });
});
