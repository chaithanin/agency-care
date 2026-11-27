import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { positionWhere } from '../src/employee/employee.service';

/**
 * Two dropdowns that were empty for everyone but an administrator (2026-10-07).
 *
 * Found by reading the production logs rather than by a report: `GET /api/employees` was answering
 * **403** three times in a row, over and over, with `referer: /agency-matrix`. The triple matched
 * `AddAgencyDialog` exactly — `?position=closer`, its fallback, and the seller picker.
 *
 *   @Roles('admin', 'closer') on the controller, and ROLE_IMPLIES gives `sales` only
 *   ['sales','staff'] — so sales, staff, read_only and agency_user were ALL refused.
 *
 * Three things made it worse than a refusal:
 *   1. both effects ran on MOUNT (`[]` deps, no `open` check), so merely rendering the closed
 *      dialog fired three requests;
 *   2. the failure path retried the UNFILTERED list, which can only 403 for the same reason — a
 *      fallback that makes sense for a 404 and doubles the failure for a refusal;
 *   3. everything ended in `.catch(() => {})`, so the Closer and Assigned-seller dropdowns simply
 *      came up EMPTY with nothing on screen saying why. Nobody but an admin could assign either.
 *
 * And a fourth, which hid the first three: `list()` took NO query parameter, so the
 * `?position=closer` the dialog had always sent was dropped in silence and the "Closers" dropdown
 * was really the whole staff list — wrong for admins too, and plausible enough that nobody looked.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', ...p), 'utf8');
const CONTROLLER = SRC('api', 'src', 'employee', 'employee.controller.ts');
const SERVICE = SRC('api', 'src', 'employee', 'employee.service.ts');
const DIALOG = SRC('web', 'src', 'components', 'AddAgencyDialog.tsx');

describe('the position filter that was being dropped', () => {
  it('narrows to one position', () => {
    expect(positionWhere('closer')).toEqual({ position: { in: ['closer'] } });
  });

  it('takes a comma list, because the seller picker wants sales AND closers', () => {
    expect(positionWhere('sales,closer')).toEqual({ position: { in: ['sales', 'closer'] } });
    expect(positionWhere(' sales , closer ')).toEqual({ position: { in: ['sales', 'closer'] } });
  });

  it('no position means no filter — not an empty result', () => {
    for (const v of [undefined, '', '   ', ',', ' , ']) expect(positionWhere(v)).toEqual({});
  });

  it('an unknown position matches nobody rather than everybody', () => {
    // "Give me the people whose position is X" where there is no such position is an empty list,
    // not the whole roster — silently widening is exactly how the ignored parameter behaved.
    // It cannot be passed through either: `position` is an enum column and Prisma rejects an
    // out-of-range value at RUNTIME, turning a typo in a query string into a 500. tsc caught that;
    // my first version typed the filter as `{ in: string[] }` and would have shipped it.
    expect(positionWhere('wizard')).toEqual({ id: { in: [] } });
  });

  it('keeps the valid half when only some of the list is known', () => {
    expect(positionWhere('closer,wizard')).toEqual({ position: { in: ['closer'] } });
  });

  it('every position the schema has is accepted', () => {
    for (const p of ['sales', 'closer', 'agency_support', 'agency_support_manager', 'businessman']) {
      expect(positionWhere(p)).toEqual({ position: { in: [p] } });
    }
  });

  it('both endpoints actually use it now', () => {
    expect(CONTROLLER).toContain("list(@Query('position') position?: string)");
    expect(CONTROLLER).toContain("options(@Query('position') position?: string)");
    expect(SERVICE).toContain('where: positionWhere(position)');
    expect(SERVICE).toContain('where: { isActive: true, ...positionWhere(position) }');
  });
});

describe('what `options` is allowed to expose', () => {
  /**
   * The owner chose (ก): add a FILTER, not a field. `/employees/options` is `@Roles()` — open to
   * every signed-in user, which includes external `agency_user` logins — so narrowing by position
   * is fine while RETURNING the position would widen what those accounts can read.
   */
  it('still selects nothing but id, name and code', () => {
    const options = /options\(position\?: string\) \{[\s\S]*?\n  \}/.exec(SERVICE)?.[0] ?? '';
    expect(options).toContain('select: { id: true, name: true, code: true }');
    expect(options).not.toContain('position: true');
    expect(options).not.toContain('user:');
  });

  it('and still hides the resigned', () => {
    expect(SERVICE).toContain('isActive: true');
  });

  it('the full list keeps its email/role/status payload and its admin-only guard', () => {
    // + id and additionalRoles (2026-11-27): the one staff dialog edits the login from this row
    expect(SERVICE).toContain('user: { select: { id: true, email: true, role: true, additionalRoles: true, isActive: true, photoUrl: true } }');
    expect(CONTROLLER).toContain("@Roles('admin', 'closer')");
  });
});

describe('the dialog that could not fill its pickers', () => {
  it('asks the endpoint every signed-in user may call', () => {
    expect(DIALOG).toContain("api.get<EmpOpt[]>('/employees/options', { params: { position: 'closer' } })");
    expect(DIALOG).toContain("api.get<EmpOpt[]>('/employees/options', { params: { position: 'sales,closer' } })");
  });

  it('no longer fetches the manager-only list', () => {
    expect(DIALOG).not.toMatch(/api\.get(<[^>]*>)?\('\/employees'\)/);
    expect(DIALOG).not.toContain("api.get('/employees?position=closer')");
  });

  it('waits until the dialog is open instead of firing on mount', () => {
    // Three requests used to leave on every render of a page that merely contained the dialog.
    const effects = [...DIALOG.matchAll(/useEffect\(\(\) => \{([\s\S]*?)\n  \}, \[open\]\);/g)].map((m) => m[1]);
    const pickerEffects = effects.filter((b) => b.includes('/employees/options'));
    expect(pickerEffects).toHaveLength(2);
    for (const b of pickerEffects) expect(b).toContain('if (!open) return;');
  });

  it('does not retry a refusal with a request that can only be refused again', () => {
    expect(DIALOG).not.toContain('fallback: load all employees and filter client-side');
  });

  it('says so on screen when a picker cannot be filled', () => {
    expect(DIALOG).toContain('setPeopleError(errMsg(x))');
    expect(DIALOG).toContain('{peopleError && <Alert severity="warning"');
  });

  it('falls back to the whole roster if nobody holds the Closer position, and explains why', () => {
    // The server used to ignore `?position=closer`, so this list was really everyone. Narrowing it
    // correctly could otherwise leave an admin unable to pick anyone at all.
    expect(DIALOG).toContain('No one is recorded with the Closer position');
  });

  it('tags closers in the seller list without needing a position field', () => {
    expect(DIALOG).toContain("closers.some((c) => c.id === s.id) ? ' (closer)' : ''");
    expect(DIALOG).not.toContain("s.position === 'closer'");
  });
});
