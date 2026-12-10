import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  VISIT_MANAGER_ROLES, assertPlanRead, attendedPlan, isExternalRole, isVisitManager, ownsPlan,
  planAccess,
} from '../../src/visit/visit-access';
import { ROLE_IMPLIES } from '../../src/auth/guards';

/**
 * Who may read a visit plan — found by sweeping production logs (2026-10-08).
 *
 * The signal was **29 forbidden requests to `/api/attachments/visit_plan/:id` in two days**, on the
 * current revision, on a different plan each time, while the page that contains the panel opened
 * perfectly well. The page and the panel held separate copies of the rule.
 *
 * Tracing it turned up something worse than the 403. `getPlan` applied its check only when
 * `activeRole === 'sales'`, `GET /api/visits/plans/:id` carries no `@Roles`, and `RolesGuard`
 * returns true when a handler requires none — so an EXTERNAL `agency_user` login could read any
 * visit plan by id, including the report and the check-in photos.
 *
 * The fix is a tightening in both directions, and it is not a judgement call: `ROLE_IMPLIES` already
 * states what `staff` and `read_only` are ("เห็นเท่าที่ sales เห็น" — sees what sales sees), and
 * `EXTERNAL_ROLES` already states that agency logins get no visit data at all. Neither was enforced
 * here. The page was the bug; the panel had been right.
 */

const plan = (over: Record<string, unknown> = {}) => ({
  employeeId: 'e-anna',
  attendees: [{ employeeId: 'e-bob' }],
  ...over,
}) as never;

describe('external accounts get nothing', () => {
  it('an agency login is refused, read and write alike', () => {
    const a = planAccess({ role: 'agency_user', employeeId: 'e-anna' }, plan());
    expect(a).toEqual({ read: false, write: false, refusal: 'Visits are not available to agency accounts.' });
  });

  it('refused even when they own the plan — owning is not a way in', () => {
    const a = planAccess({ role: 'agency_user', employeeId: 'e-anna' }, plan({ employeeId: 'e-anna' }));
    expect(a.read).toBe(false);
  });

  it('a missing role counts as external, which is the safe direction', () => {
    expect(isExternalRole(undefined)).toBe(true);
    expect(isExternalRole(null)).toBe(true);
    expect(isExternalRole('')).toBe(true);
    expect(planAccess({ employeeId: 'e-anna' }, plan({ employeeId: 'e-anna' })).read).toBe(false);
  });

  it('every internal role is NOT external', () => {
    for (const r of ['sales', 'staff', 'read_only', 'closer', 'admin', 'manager', 'super_admin']) {
      expect(isExternalRole(r)).toBe(false);
    }
  });
});

describe('scoped roles see their own visits, and ROLE_IMPLIES says why', () => {
  it('staff and read_only are defined as seeing what sales sees', () => {
    // This is the evidence that scoping them is the intent rather than my preference. If someone
    // later decides staff should see every visit, this assertion is where the decision shows up.
    expect(ROLE_IMPLIES.staff).toContain('sales');
    expect(ROLE_IMPLIES.read_only).toContain('sales');
    expect(ROLE_IMPLIES.agency_user).toEqual(['agency_user']);
  });

  it.each(['sales', 'staff', 'read_only'])('%s: owns it -> read and write', (role) => {
    expect(planAccess({ role, employeeId: 'e-anna' }, plan())).toEqual({ read: true, write: true, refusal: null });
  });

  it.each(['sales', 'staff', 'read_only'])('%s: attended it -> read only', (role) => {
    const a = planAccess({ role, employeeId: 'e-bob' }, plan());
    expect(a.read).toBe(true);
    expect(a.write).toBe(false);
    expect(a.refusal).toMatch(/see its files but not change them/);
  });

  it.each(['sales', 'staff', 'read_only'])('%s: neither -> nothing', (role) => {
    expect(planAccess({ role, employeeId: 'e-zoe' }, plan())).toEqual({ read: false, write: false, refusal: 'This is not your plan' });
  });

  it('no employee record means no scoped access, rather than access to everything', () => {
    expect(planAccess({ role: 'sales', employeeId: null }, plan({ employeeId: null })).read).toBe(false);
  });
});

describe('management sees every visit', () => {
  it.each(VISIT_MANAGER_ROLES)('%s reads and writes any plan, with no employee record', (role) => {
    expect(planAccess({ role, employeeId: null }, plan())).toEqual({ read: true, write: true, refusal: null });
  });

  it('the management list matches the one the attachments panel uses, except the closer', () => {
    // Two lists that disagree would put the page and the panel back out of step, which is the whole
    // reason this file exists. On 2026-12-10 the owner took the closer out of visit management
    // ("every seller can only see this customer and agency list"); the attachments panel belongs to
    // another module and still counts a closer as management for its files. That one difference is
    // pinned here on purpose and reported to the owner, so it cannot grow unnoticed.
    const rules = readFileSync(join(__dirname, '..', '..', 'src', 'attachments', 'attachments.rules.ts'), 'utf8');
    const listed = /const MANAGER_ROLES = \[([^\]]*)\]/.exec(rules)?.[1] ?? '';
    const names = listed.split(',').map((s) => s.trim().replace(/'/g, '')).filter(Boolean).filter((r) => r !== 'closer').sort();
    expect(names).toEqual([...VISIT_MANAGER_ROLES].sort());
  });

  it('isVisitManager is exact, not a prefix or substring match', () => {
    expect(isVisitManager('manager')).toBe(true);
    expect(isVisitManager('agency_support_manager')).toBe(false);
    expect(isVisitManager(null)).toBe(false);
  });
});

describe('the decision is made on the PERMANENT role', () => {
  const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

  it('getPlan no longer branches on activeRole', () => {
    // The switcher is a view, not a grant. Deciding on activeRole meant a scoped user who switched
    // their view stopped being scoped — and an admin viewing as sales fell into requireEmployee,
    // which admins commonly have no record for.
    const src = SRC('visit', 'visit.service.ts');
    const getPlan = /async getPlan\(user: RequestUser[\s\S]*?\n  }/.exec(src)?.[0] ?? '';
    // 2026-12-10: the actor is built first and the teams a lead leads are added to it before the
    // one shared check — still the permanent role, still assertPlanRead.
    expect(getPlan).toContain('const actor = await this.visitActor(user);');
    expect(getPlan).toContain('assertPlanRead({ ...actor, ledEmployeeIds: led }, plan)');
    expect(getPlan).not.toContain("activeRole === 'sales'");
  });

  it('visitActor reads user.role, never user.activeRole', () => {
    const src = SRC('visit', 'visit.service.ts');
    const actor = /private async visitActor\([\s\S]*?\n  }/.exec(src)?.[0] ?? '';
    expect(actor).toContain('const role = user.role;');
    expect(actor).not.toContain('activeRole');
  });

  it('the employee id is resolved from the database, not trusted from the token alone', () => {
    // `RequestUser.employeeId` is optional and a user linked after their last sign-in has none in
    // their token; trusting it alone would refuse them their own visits.
    const src = SRC('visit', 'visit.service.ts');
    const actor = /private async visitActor\([\s\S]*?\n  }/.exec(src)?.[0] ?? '';
    expect(actor).toContain('this.prisma.employee');
    expect(actor).toContain('where: { userId: user.id }');
  });

  it('management and external accounts skip the lookup entirely', () => {
    const src = SRC('visit', 'visit.service.ts');
    const actor = /private async visitActor\([\s\S]*?\n  }/.exec(src)?.[0] ?? '';
    expect(actor).toContain('if (isExternalRole(role) || isVisitManager(role)) return');
  });
});

describe('the page and the panel ask one function', () => {
  const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

  it('the attachments rule for a visit plan calls planAccess', () => {
    const src = SRC('attachments', 'attachments.service.ts');
    expect(src).toContain("import { planAccess } from '../visit/visit-access'");
    expect(src).toContain('const access = planAccess(actor, plan);');
  });

  it('the attachments rule keeps no second copy of owner/attendee logic', () => {
    // These were the lines that drifted. If they come back, so does the 403.
    const src = SRC('attachments', 'attachments.service.ts');
    const branch = /if \(entity === 'visit_plan'\)[\s\S]*?\n    }/.exec(src)?.[0] ?? '';
    expect(branch).toContain('planAccess');
    expect(branch).not.toMatch(/const mine = /);
    expect(branch).not.toMatch(/const attended = /);
  });

  it('read uses access.read and write uses access.write — not read for both', () => {
    const src = SRC('attachments', 'attachments.service.ts');
    expect(src).toContain("const allowed = mode === 'read' ? access.read : access.write;");
  });

  it('every actor gets the same answer from both sides, by construction', () => {
    // One function, so this is a statement about the design rather than a comparison of two
    // expressions — the kind of test that stays green while someone edits one of them.
    for (const role of ['agency_user', 'sales', 'staff', 'read_only', 'closer', 'manager']) {
      for (const employeeId of ['e-anna', 'e-bob', 'e-zoe', null]) {
        const a = planAccess({ role, employeeId }, plan());
        expect(typeof a.read).toBe('boolean');
        expect(a.read || !!a.refusal).toBe(true); // a refusal always comes with a reason
      }
    }
  });
});

describe('the throwing form', () => {
  it('refuses an external account with the agency wording', () => {
    expect(() => assertPlanRead({ role: 'agency_user' }, plan())).toThrow(/not available to agency accounts/);
  });

  it('refuses a stranger with the plan wording', () => {
    expect(() => assertPlanRead({ role: 'sales', employeeId: 'e-zoe' }, plan())).toThrow(/not your plan/);
  });

  it('lets an attendee through, because reading is allowed', () => {
    expect(() => assertPlanRead({ role: 'sales', employeeId: 'e-bob' }, plan())).not.toThrow();
  });
});

describe('the helpers behave at the edges', () => {
  it('no attendees recorded simply means nobody else was there', () => {
    expect(attendedPlan({ role: 'sales', employeeId: 'e-bob' }, plan({ attendees: null }))).toBe(false);
    expect(attendedPlan({ role: 'sales', employeeId: 'e-bob' }, plan({ attendees: undefined }))).toBe(false);
    expect(attendedPlan({ role: 'sales', employeeId: 'e-bob' }, plan({ attendees: [] }))).toBe(false);
  });

  it('a null employee id on either side is not a match', () => {
    expect(ownsPlan({ role: 'sales', employeeId: null }, plan({ employeeId: null }))).toBe(false);
    expect(attendedPlan({ role: 'sales', employeeId: null }, plan({ attendees: [{ employeeId: null }] }))).toBe(false);
  });
});

describe('the controller is fenced, and the guard only ever refuses', () => {
  const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

  it('VisitController carries the guard and names the section', () => {
    const src = SRC('visit', 'visit.controller.ts');
    expect(src).toContain('@UseGuards(InternalOnlyGuard)');
    expect(src).toContain("@InternalSection('Visits')");
  });

  it('the guard grants nothing — it has no path that returns true for a role', () => {
    // A guard that could GRANT would be unsafe to apply to 44 routes at once. This one calls
    // assertInternal and then returns true for everybody who survives it.
    const src = SRC('common', 'internal-only.guard.ts');
    expect(src).toContain('assertInternal(user, section)');
    expect(src).not.toMatch(/return false/);
    expect((src.match(/return true/g) ?? []).length).toBe(1);
  });

  it('it refuses an external user and passes every internal one', () => {
    const { InternalOnlyGuard } = require('../../src/common/internal-only.guard');
    const guard = new InternalOnlyGuard({ getAllAndOverride: () => 'Visits' } as never);
    const ctx = (role?: string) => ({
      getHandler: () => null, getClass: () => null,
      switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : null }) }),
    }) as never;
    expect(() => guard.canActivate(ctx('agency_user'))).toThrow(/Visits is not available to agency accounts/);
    expect(() => guard.canActivate(ctx(undefined))).toThrow();
    for (const r of ['sales', 'staff', 'read_only', 'closer', 'admin', 'manager', 'super_admin']) {
      expect(guard.canActivate(ctx(r))).toBe(true);
    }
  });
});
