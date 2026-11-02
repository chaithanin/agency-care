import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * `GET /api/users` refused to four pickers that only wanted names (2026-10-08).
 *
 * Measured from production logs, on revisions that already carry the earlier employees fix:
 *
 *     8x  /my-day  ->  /api/users?limit=200&active=true   403
 *
 * `UserController` carries a class-level `@Roles('admin')` and `GET /` does not override it. The
 * pages asking are gated on the CLIENT's own `isManager`, which includes roles that are not
 * `admin` — so a manager or a closer opening My Day was refused a list of names it needed only to
 * label a dropdown. The client gate and the server guard disagreed, and the client's was looser.
 *
 * The fix is the one this codebase already settled on for the same problem on employees: a
 * names-only `options` endpoint that every signed-in user may call. It adds no field anyone could
 * not already see on screen — id and name of active accounts, no email, no role, no status — and
 * the `select` IS the access control, which is why the test below pins it.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'web', 'src', ...p), 'utf8');

describe('the picker endpoint', () => {
  const controller = SRC('user', 'user.controller.ts');

  it('exists, and overrides the admin-only class guard', () => {
    const opts = /@Get\('options'\)[\s\S]*?\n  }/.exec(controller)?.[0] ?? '';
    expect(opts).toContain('@Roles()');
    // Gained a `role` FILTER on 2026-10-11 so the pages still fetching the admin-only list purely
    // to filter `u.role` in the browser could stop. See security/picker-403s.spec.ts.
    // Pin the CALL, not its exact argument list: it gained `viewable` on 2026-11-02 so a closer is
    // offered only their own team (common/work-visibility.ts), and a guard that pins the arguments
    // fails on a correct change.
    expect(opts).toMatch(/this\.service\.options\(role/);
  });

  it('the class is still admin-only for everything else', () => {
    // The full list keeps its guard: this change opens one narrow endpoint, not the controller.
    expect(controller).toContain("@Roles('admin')");
    const list = /@Get\(\)\n  list\([\s\S]*?\n  }/.exec(controller)?.[0] ?? '';
    expect(list).not.toContain('@Roles()');
  });

  it('returns names only — the select is the access control', () => {
    const svc = SRC('user', 'user.service.ts');
    // `async options(role?, viewableBy?)` since 2026-11-02 — match the name, not the signature.
    const opts = /^  (?:async )?options\([\s\S]*?\n  }/m.exec(svc)?.[0] ?? '';
    expect(opts).toContain('select: { id: true, name: true }');
    expect(opts).toContain('isActive: true');
    // `role` is now a filter, so it legitimately appears here as `roleWhere(role)`. What must stay
    // out is the FIELD. Pinning the select clause keeps the original guarantee without the check
    // being satisfied by the filter's own name.
    const select = /select: \{[^}]*}/.exec(opts)?.[0] ?? '';
    expect(select).toBe('select: { id: true, name: true }');
    expect(opts).not.toContain('role: true');
    for (const leak of ['email', 'additionalRoles', 'photoUrl', 'passwordHash']) {
      expect(opts).not.toContain(leak);
    }
  });

  it('the admin list keeps its richer payload', () => {
    const svc = SRC('user', 'user.service.ts');
    const list = /list\(activeOnly = false\) \{[\s\S]*?\n  }/.exec(svc)?.[0] ?? '';
    expect(list).toContain('email: true');
    expect(list).toContain('role: true');
  });
});

describe('every caller that only wanted names now asks for names', () => {
  const callers: [string, string[]][] = [
    ['MyDayPage (the 8 in the logs)', ['pages', 'MyDayPage.tsx']],
    ['AddVisitDialog', ['components', 'AddVisitDialog.tsx']],
    ['GalleryAppointmentDetail', ['components', 'GalleryAppointmentDetail.tsx']],
    ['GalleryAppointmentDialog', ['components', 'GalleryAppointmentDialog.tsx']],
  ];

  it.each(callers)('%s asks the endpoint every signed-in user may call', (_name, parts) => {
    expect(WEB(...parts)).toContain("'/users/options'");
  });

  it.each(callers)('%s no longer asks for the admin-only list', (_name, parts) => {
    const src = WEB(...parts);
    // the exact shape that was being refused
    expect(src).not.toMatch(/get[^\n]*'\/users'[^\n]*limit:\s*200/);
    expect(src).not.toContain("'/users?limit=200&active=true'");
  });

  it('the admin pages that genuinely need the full list still use it', () => {
    // Not every caller should move: these show email, role and status, which `options` omits.
    for (const parts of [['pages', 'EmployeesPage.tsx'], ['components', 'AddEmployeeDialog.tsx']]) {
      expect(WEB(...parts)).toMatch(/get[^\n]*'\/users'/);
    }
  });
});
