/**
 * Pickers must not ask for admin-only lists (round 2).
 *
 * PR #100 fixed four of these. Two were left, both in dialogs a salesperson opens:
 *
 *   - `RequestHelpDialog` fetched `/employees` (admin/closer) and `/scheduling/teams`
 *     (admin/closer) and swallowed both refusals with `.catch(() => {})`. The Recipient and
 *     Team dropdowns were simply empty - no message - for everybody who is not admin or closer.
 *   - `CreateWorkflowDialog` fetched `/employees` inside a `Promise.all`, so the 403 on that
 *     list also emptied the template dropdown: the whole dialog was unusable for a salesperson.
 *
 * The pattern these tests are here to catch is the SWALLOWED refusal. An empty dropdown that
 * says nothing is indistinguishable from a company with no teams, which is why this survived
 * two rounds of looking.
 */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

/**
 * Drop whole comment LINES only.
 *
 * A blunt block-and-line-comment strip is wrong on TSX: it eats the tail of any `https://` line
 * and, worse, pairs an opening block comment with any later closing one and removes everything
 * between - which silently emptied an earlier version of these assertions and made five of them
 * fail against correct code. Dropping comment lines is enough, because what these tests must not
 * match is the explanatory comments, and those sit on their own lines.
 */
const stripComments = (src: string) => src
  .split('\n')
  .filter((l) => {
    const t = l.trim();
    return !(t.startsWith('//') || t.startsWith('/*') || t.startsWith('*'));
  })
  .join('\n');

describe('the narrow teams picker', () => {
  const ctl = stripComments(API('scheduling', 'scheduling.controller.ts'));
  const svc = stripComments(API('scheduling', 'scheduling.service.ts'));

  it('exists as its own route', () => {
    expect(ctl).toContain("@Get('teams/options')");
  });

  it('is open to any signed-in user, overriding the class restriction', () => {
    // Work in LINES, not characters: a character window wide enough to hold the decorator
    // either side of the route also reaches the neighbouring route's own @Roles.
    const lines = ctl.split('\n');
    const i = lines.findIndex((l) => l.includes("@Get('teams/options')"));
    expect(i).toBeGreaterThan(-1);
    const own = lines.slice(Math.max(0, i - 2), i + 3).join('\n');
    expect(own).toContain('@Roles()');
    expect(own).not.toContain("@Roles('");
  });

  it('leaves the full roster route restricted', () => {
    const i = ctl.indexOf("@Get('teams')");
    expect(i).toBeGreaterThan(-1);
    expect(ctl.slice(Math.max(0, i - 120), i)).toContain("@Roles('admin', 'closer')");
  });

  it('returns id and name only - no members, no leader, no zone', () => {
    const i = svc.indexOf('teamOptions()');
    expect(i).toBeGreaterThan(-1);
    const body = svc.slice(i, i + 400);
    expect(body).toContain('id: true');
    expect(body).toContain('name: true');
    for (const leaked of ['members', 'leaderId', 'zone', 'include']) {
      expect(body.slice(0, body.indexOf('});'))).not.toContain(leaked);
    }
  });
});

describe('RequestHelpDialog', () => {
  const src = WEB('components', 'RequestHelpDialog.tsx');
  const body = stripComments(src);

  it('uses the picker endpoints, not the admin-only lists', () => {
    expect(body).toContain("'/users/options'");
    expect(body).toContain("'/scheduling/teams/options'");
    expect(body).not.toContain("get<Emp[]>('/employees')");
    expect(body).not.toMatch(/get<Team\[\]>\('\/scheduling\/teams'\)/);
  });

  it('says so when a list fails to load instead of showing an empty dropdown', () => {
    expect(body).toContain('setPickerError');
    // the two picker fetches must not swallow their failure
    const fetches = body.split('\n').filter((l) => l.includes('/users/options') || l.includes('/scheduling/teams/options'));
    expect(fetches.length).toBeGreaterThan(0);
    for (const line of fetches) expect(line).not.toContain('.catch(() => {})');
  });

  it('shows that message in the dialog', () => {
    expect(body).toMatch(/pickerError &&/);
  });

  it('still lets the request be sent to a role when the lists are missing', () => {
    // sending to a role needs no list at all, so a failed picker must not block the dialog
    expect(body).toContain("recipientType === 'role'");
  });
});

describe('CreateWorkflowDialog', () => {
  const body = stripComments(WEB('components', 'CreateWorkflowDialog.tsx'));

  it('asks for the trimmed roster', () => {
    expect(body).toContain("'/employees/options'");
  });

  it('no longer asks for the admin-only roster', () => {
    expect(body).not.toContain("api.get<Emp[]>('/employees')");
  });
});

describe('the admin-only lists still have their admin callers', () => {
  // These pages are reached only by roles that may read the full lists, so they are not
  // part of this fix. Naming them here keeps the sweep honest: if one of these pages is
  // ever opened to sales, its picker is the next 403 to find.
  it('Employees and Teams pages still read the full teams list', () => {
    expect(stripComments(WEB('pages', 'EmployeesPage.tsx'))).toContain("'/scheduling/teams'");
    expect(stripComments(WEB('pages', 'TeamPage.tsx'))).toContain("'/scheduling/teams'");
  });
});

/**
 * The canary that should make a round 4 unnecessary.
 *
 * `/employees` is admin/closer for the whole controller. Every web file that fetches it is
 * listed below with the reason it is allowed to. The list is the point: when somebody adds a
 * fetch from a new screen, this test fails and they have to decide which it is - a manager-only
 * screen (add it here) or a screen a salesperson can open (use `/employees/options`).
 *
 * It does NOT claim the listed screens are safe for sales. Three of them only fetch behind an
 * `isManager` check; the others sit in menu groups gated to support-manager-and-up. If one of
 * those gates is ever relaxed, its picker is the next empty dropdown.
 */
describe('nothing new asks for the admin-only roster', () => {
  const ALLOWED: Record<string, string> = {
    'pages/TasksPage.tsx': 'fetches only when isManager',
    'pages/BroadcastPage.tsx': 'fetches only when isManager',
    'pages/SiteVisitReportPage.tsx': 'fetches only when isManager, and needs `position` to split sales from closers - the options endpoint filters BY position but does not return it',
    'pages/EmployeesPage.tsx': 'the admin Employees page itself: it needs the full records, not a picker',
    'pages/EvaluationPage.tsx': 'Reports group, support-manager and up',
    'pages/StaffCalendarPage.tsx': 'Team group, support-manager and up',
    'pages/VisitSummaryReportPage.tsx': 'Reports group, support-manager and up',
    'pages/TrainingPage.tsx': 'System group, support-manager and up',
    'pages/WorkflowsPage.tsx': 'Requests & Documents group, manager menu only',
  };

  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

  it('only the screens named here, and each for a stated reason', () => {
    const webSrc = join(__dirname, '..', '..', '..', 'web', 'src');
    const callers = walk(webSrc)
      .filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'))
      .filter((f) => /api\.get(<[^>]*>)?\('\/employees'\)/.test(stripComments(readFileSync(f, 'utf8'))))
      .map((f) => f.slice(webSrc.length + 1).split('\\').join('/'))
      .sort();

    expect(callers).toEqual(Object.keys(ALLOWED).sort());
  });
});
