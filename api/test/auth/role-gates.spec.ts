/**
 * The UI's permission gates, and the rule they all follow now (owner, 2026-10-17: "fallback ไป role
 * ถาวร ทำให้ตรงกันทั้งแอป").
 *
 * A person has two roles: `role`, the permanent one the server decides everything from, and
 * `activeRole`, the role switcher — a VIEW that may sit at `sales` simply because nobody changed
 * it. `Layout` asked "does EITHER role grant this?"; about twenty pages asked only `activeRole`.
 * So an administrator whose switcher sat at `sales` saw the menu and then found the page missing
 * the controls that menu promised, and three separate 403s on 17 October came from the same split
 * between what the UI offered and what the server allowed.
 *
 * These tests pin both halves: the helper's behaviour, and the absence of the old patterns from
 * every page — the second one is what stops this drifting back a page at a time.
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

import {
  ADMIN_ROLES, ADMIN_OR_CLOSER_ROLES, can, effectiveRole, isAboveSales, isSalesOnly,
} from '../../../web/src/auth/roleAccess';

const WEB_SRC = join(__dirname, '..', '..', '..', 'web', 'src');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const FILES = walk(WEB_SRC).map((p) => ({ path: p.slice(WEB_SRC.length + 1), text: readFileSync(p, 'utf8') }));

/** Where reading `activeRole` on its own is the right answer: a view, not a permission. */
const VIEW_ONLY = [
  'pages/KpiPage.tsx',            // which dashboard to draw, whose numbers to load
  'components/Layout.tsx',        // the switcher's own list, its labels and the "viewing as" banner
  'pages/ProfilePage.tsx',        // the role chip
  'pages/HomePage.tsx',           // the role printed beside the email
  'pages/CalendarPage.tsx',       // scopes the calendar to the viewer's own items
  'auth/AuthContext.tsx',
  'auth/roleAccess.ts',
  'utils/quickAccess.ts',         // a comment describing the router split
];

describe('either role grants a permission', () => {
  const admin = { role: 'admin', activeRole: 'sales' };       // viewing as sales
  const manager = { role: 'manager', activeRole: 'super_admin' }; // elevated switcher
  const seller = { role: 'sales', activeRole: 'sales' };
  const unset = { role: 'admin', activeRole: null };

  it('an administrator viewing as sales still holds admin permissions', () => {
    expect(can(admin, ADMIN_ROLES)).toBe(true);
    expect(isAboveSales(admin)).toBe(true);
  });

  it('a manager with an elevated switcher holds them too', () => {
    expect(can(manager, ADMIN_ROLES)).toBe(true);
  });

  it('and a salesperson still holds none of them', () => {
    expect(can(seller, ADMIN_ROLES)).toBe(false);
    expect(can(seller, ADMIN_OR_CLOSER_ROLES)).toBe(false);
    expect(isAboveSales(seller)).toBe(false);
    expect(isSalesOnly(seller)).toBe(true);
  });

  it('an unset switcher falls back to the permanent role', () => {
    expect(can(unset, ADMIN_ROLES)).toBe(true);
    expect(isSalesOnly({ role: 'sales', activeRole: null })).toBe(true);
  });

  it('nobody signed in grants nothing', () => {
    expect(can(null, ADMIN_ROLES)).toBe(false);
    expect(can(undefined, ADMIN_ROLES)).toBe(false);
    expect(isSalesOnly(null)).toBe(true);
  });

  it('an empty role never matches an empty entry in a list', () => {
    expect(can({ role: '', activeRole: '' }, ['', 'admin'])).toBe(false);
  });

  it('a closer is a closer under either role', () => {
    expect(can({ role: 'closer', activeRole: 'sales' }, ['closer'])).toBe(true);
    expect(can({ role: 'sales', activeRole: 'closer' }, ['closer'])).toBe(true);
  });
});

describe('effectiveRole, for the few places that must pass one role onwards', () => {
  it('takes the more privileged of the two', () => {
    expect(effectiveRole({ role: 'admin', activeRole: 'sales' })).toBe('admin');
    expect(effectiveRole({ role: 'manager', activeRole: 'super_admin' })).toBe('super_admin');
    expect(effectiveRole({ role: 'sales', activeRole: 'sales' })).toBe('sales');
  });

  it('uses whichever one it has', () => {
    expect(effectiveRole({ role: 'closer', activeRole: null })).toBe('closer');
    expect(effectiveRole({ role: null, activeRole: 'closer' })).toBe('closer');
  });

  it('falls back when it has neither', () => {
    expect(effectiveRole(null)).toBe('sales');
    expect(effectiveRole({}, '')).toBe('');
  });

  it('an unknown role never out-ranks a known one', () => {
    expect(effectiveRole({ role: 'admin', activeRole: 'something_new' })).toBe('admin');
    expect(effectiveRole({ role: 'something_new', activeRole: 'sales' })).toBe('sales');
  });
});

describe('no page gates a permission on activeRole alone', () => {
  const offenders = (re: RegExp) =>
    FILES.filter((f) => !VIEW_ONLY.includes(f.path.replace(/\\/g, '/')))
      .filter((f) => re.test(f.text))
      .map((f) => f.path);

  it('not as `includes(user?.activeRole ?? \'\')`', () => {
    expect(offenders(/includes\(\s*user\?\.activeRole \?\? ''\s*\)/)).toEqual([]);
  });

  it('not as `activeRole === <role>` either', () => {
    expect(offenders(/user\?\.activeRole === '/)).toEqual([]);
  });

  it('and not as `activeRole !== \'sales\'`', () => {
    expect(offenders(/activeRole !== 'sales'/)).toEqual([]);
  });

  it('`activeRole ?? role` is gone too — it hid the same controls whenever the switcher was set', () => {
    expect(offenders(/includes\(user\?\.activeRole \?\? user\?\.role \?\? ''\)/)).toEqual([]);
  });

  it('the helper is where the rule lives, and the pages use it', () => {
    const users = FILES.filter((f) => /from '.*auth\/roleAccess'/.test(f.text));
    // 28 files were converted in the sweep; this is a floor, not a ceiling.
    expect(users.length).toBeGreaterThanOrEqual(25);
  });
});
