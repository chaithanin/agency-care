import { readFileSync } from 'fs';
import { join } from 'path';
import { roleWhere } from '../../src/user/user.service';

/**
 * The picker 403s on `/api/users` and `/api/employees` (2026-10-11).
 *
 * Measured on the live revision over four days, grouped by referring page:
 *
 *   /api/users      x37 /my-day   x9 /appointments  x6 /bookings  x5 /price-list  x4 /visits  x1 /my-visits
 *   /api/employees  x6  /customers  x3 /visits/:id  x1 /expenses  x1 /plans
 *
 * Both controllers are role-gated at class level -- `@Roles('admin')` on users, and
 * `@Roles('admin','closer')` on employees -- while the pages asking are gated on the CLIENT's own
 * `isManager`/`isAdmin`, which include roles those guards refuse. So the refusal was not a
 * permission decision; it was two different definitions of "may see a list of names".
 *
 * `GET /users/options` and `GET /employees/options` already answer for any signed-in user with
 * names only. The fix points the refused callers at them, and adds `?role=` so the two pages that
 * filtered on `u.role` in the browser can stop fetching the admin-only list to do it.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('roleWhere: a filter, not a field', () => {
  it('no role asked for -> no filter (the picker gets everyone active)', () => {
    expect(roleWhere(undefined)).toEqual({});
    expect(roleWhere('')).toEqual({});
    expect(roleWhere('   ')).toEqual({});
  });

  it('one role', () => {
    expect(roleWhere('sales')).toEqual({ role: { in: ['sales'] } });
  });

  it('a comma list, trimmed', () => {
    expect(roleWhere(' sales , closer ')).toEqual({ role: { in: ['sales', 'closer'] } });
  });

  it('the four roles the Price List asks for', () => {
    expect(roleWhere('closer,manager,admin,super_admin')).toEqual({
      role: { in: ['closer', 'manager', 'admin', 'super_admin'] },
    });
  });

  it('an unknown role is dropped, the known ones still apply', () => {
    expect(roleWhere('sales,wizard')).toEqual({ role: { in: ['sales'] } });
  });

  it('ALL roles unknown -> nobody, not everybody', () => {
    // This is the whole point. Dropping an unrecognised filter is how an ignored `position`
    // parameter once turned a Closer dropdown into the entire staff list.
    expect(roleWhere('wizard')).toEqual({ id: { in: [] } });
    expect(roleWhere('Sales')).toEqual({ id: { in: [] } }); // case matters: the column is an enum
  });

  it('an out-of-enum value is never passed through to Prisma', () => {
    // `role` is an enum column; Prisma rejects an unknown value at RUNTIME, which would turn a
    // typo in a query string into a 500 rather than an empty list.
    const w = roleWhere('; drop table users');
    expect(w).toEqual({ id: { in: [] } });
    expect(JSON.stringify(w)).not.toContain('drop table');
  });
});

describe('the endpoint stays open and stays narrow', () => {
  const controller = SRC('user', 'user.controller.ts');

  it('options is still reachable by any signed-in user', () => {
    const block = /@Get\('options'\)[\s\S]*?\n  }/.exec(controller)?.[0] ?? '';
    expect(block).toContain('@Roles()');
    expect(block).toContain("@Query('role')");
  });

  it('the class-level gate still keeps the full list from sales: admin and manager only', () => {
    // manager was always let in, by the RolesGuard bypass; since 2026-11-30 the gate names it instead
    expect(controller).toContain("@Roles('admin', 'manager')\n@Controller('users')");
  });

  it('options still selects id and name ONLY -- role must not become readable', () => {
    const svc = SRC('user', 'user.service.ts');
    // `async options(role?, viewableBy?)` since 2026-11-02 — match the name, not the signature.
    const block = /^  (?:async )?options\([\s\S]*?\n  }/m.exec(svc)?.[0] ?? '';
    expect(block).toContain('select: { id: true, name: true }');
    expect(block).not.toContain('role: true');
    expect(block).toContain('isActive: true');
  });
});

describe('no refused caller still asks for the admin-only list', () => {
  // One case per measured refusal. If somebody repoints one of these at `/users` or `/employees`
  // again, the 403s come back silently -- there is no error on screen, just an empty dropdown.
  const cases: [string, string[], string][] = [
    ['/my-day',       ['components', 'OfficeVisitDialog.tsx'],      '/users/options'],
    ['/appointments', ['pages', 'AppointmentPage.tsx'],             '/users/options'],
    ['/bookings',     ['pages', 'BookingPage.tsx'],                 '/users/options'],
    ['/price-list',   ['pages', 'PriceListPage.tsx'],               '/users/options'],
    ['/visits',       ['pages', 'VisitsPage.tsx'],                  '/users/options'],
    ['/my-visits',    ['pages', 'OfficeVisitsPage.tsx'],            '/users/options'],
    ['repeat dialog', ['components', 'CustomerRepeatDialog.tsx'],   '/users/options'],
    ['/customers',    ['pages', 'CustomerManagementPage.tsx'],      '/employees/options'],
    ['/visits/:id',   ['pages', 'VisitDetailPage.tsx'],             '/employees/options'],
    ['/expenses',     ['pages', 'ExpensePage.tsx'],                 '/employees/options'],
    ['/plans',        ['pages', 'PlansPage.tsx'],                   '/employees/options'],
  ];

  it.each(cases)('%s uses %s -> %s', (_page, parts, expected) => {
    const src = WEB(...parts);
    expect(src).toContain(expected);
    const bare = expected.replace('/options', '');
    // Any remaining mention must be the options path or a path parameter, never the bare list.
    const offenders = [`'${bare}'`, `"${bare}"`, `${bare}?`, `${bare}', {`];
    for (const o of offenders) expect(src).not.toContain(o);
  });

  it('the Appointments Sales filter no longer needs role in the payload', () => {
    const src = WEB('pages', 'AppointmentPage.tsx');
    expect(src).toContain("role: 'sales,closer'");
    expect(src).not.toContain("u.role === 'sales'");
  });

  it('Bookings and Price List moved their role filter to the server', () => {
    expect(WEB('pages', 'BookingPage.tsx')).toContain("role: 'sales,closer'");
    expect(WEB('pages', 'PriceListPage.tsx')).toContain("role: 'closer,manager,admin,super_admin'");
  });
});
