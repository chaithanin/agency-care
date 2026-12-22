import { readFileSync } from 'fs';
import { join } from 'path';
import {
  TEAMS_OVERVIEW_ROLES, canViewTeamsOverview, rollUpTeams, totalsOf,
} from '../../src/home/teams-overview.rules';

/**
 * AC-08 - Teams overview, and the access hole it was hiding (2026-10-13).
 *
 * Acceptance: "Non-admin users cannot access the Teams page through navigation or direct URL/API
 * requests. Admin can view the metrics by team... Displayed totals match the underlying records
 * for the same filters/date range."
 *
 * ── The hole ──────────────────────────────────────────────────────────────────
 *
 * `GET /home/team` carried NO role requirement. Any signed-in account - a salesperson, an external
 * agency user - could read every employee's lead, task, activity and deal counts by calling it
 * directly. The page gated itself in the browser, on `activeRole`, which is the UI's role switcher
 * and not a permission at all. The change request says it itself: "hiding a menu item alone is not
 * sufficient."
 *
 * ── Why this is a role LIST and not a @Roles() decorator ─────────────────────
 *
 * The global RolesGuard lets `manager` and `super_admin` through every `@Roles` list by design
 * (auth/guards.ts: "manager and super_admin bypass all role checks"). So no decorator can express
 * "admin only". This project already hit that twice and settled on a named list checked against
 * `user.role` in the service - commission/agency-rate.rules.ts and the note in
 * notification.controller.ts. This follows that precedent rather than inventing a third way.
 *
 * ── The decision the owner made ──────────────────────────────────────────────
 *
 * The request says Admin-only, twice, and section 6 of the same request then asks whether other
 * roles should get limited read-only access - so the document never settled it.
 *
 * **The owner answered on 2026-10-13: managers keep access.** They could open this page before, and
 * removing that would have been a regression dressed up as compliance. These tests pin the running
 * answer, and say that it deliberately differs from the written request, so the next person reading
 * AC-08 does not "fix" it back.
 *
 * What AC-08 actually closed is unaffected: sales, closer, staff, read_only and external agency
 * accounts are refused, at the server.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const team = (id: string) => ({ id, code: id.toUpperCase(), name: `Team ${id}` });
const member = (id: string, teamId: string | null, userId: string | null = `u-${id}`) => ({ id, teamId, userId });

describe('who may see it', () => {
  it('admin, super_admin and manager - and nobody else', () => {
    expect([...TEAMS_OVERVIEW_ROLES]).toEqual(['admin', 'super_admin', 'manager']);
    expect(canViewTeamsOverview('admin')).toBe(true);
    expect(canViewTeamsOverview('super_admin')).toBe(true);
  });

  it("manager KEEPS access, by the owner decision (2026-10-13)", () => {
    // The written request says admin-only; the owner chose otherwise on 2026-10-13 because managers
    // already had this page. Pinned so the difference between the document and the system is on the
    // record rather than looking like an oversight.
    expect(canViewTeamsOverview('manager')).toBe(true);
  });

  it('sales, closer, staff, read_only and an external agency account are all refused', () => {
    for (const r of ['sales', 'closer', 'staff', 'read_only', 'agency_user']) {
      expect(canViewTeamsOverview(r)).toBe(false);
    }
  });

  it('no role at all is refused', () => {
    expect(canViewTeamsOverview(undefined)).toBe(false);
    expect(canViewTeamsOverview(null)).toBe(false);
    expect(canViewTeamsOverview('')).toBe(false);
  });
});

describe('the server refuses it, not just the page', () => {
  const svc = SRC('home', 'home.service.ts');
  const ctrl = SRC('home', 'home.controller.ts');

  it('both endpoints check the rule', () => {
    const checks = svc.match(/canViewTeamsOverview\(user\?\.role\)/g) ?? [];
    expect(checks.length).toBe(2); // team() and teamsOverview()
  });

  it('it checks `user.role`, never `activeRole`', () => {
    // activeRole is the UI switcher. Gating on it means an admin viewing as sales loses access
    // while anyone whose switcher says manager gains it - neither is a permission decision.
    const at = svc.indexOf('async teamsOverview(');
    const body = svc.slice(at, at + 1200);
    expect(body).not.toContain('activeRole');
  });

  it('the refusal is a Forbidden, with a reason', () => {
    expect(svc).toContain("throw new ForbiddenException('Only an Admin can view the Teams overview')");
    expect(svc).toContain("throw new ForbiddenException('Only an Admin can view the Teams page')");
  });

  it('the controller passes the real user through', () => {
    expect(ctrl).toContain('team(@CurrentUser() user: RequestUser,');
    expect(ctrl).toContain('teamsOverview(@CurrentUser() user: RequestUser,');
  });

  it('it does NOT rely on @Roles, and says why', () => {
    // A @Roles('admin') here would let every manager through and read as if it were locked.
    expect(ctrl).toContain('the global RolesGuard lets manager and super_admin through every `@Roles` list');
    const at = ctrl.indexOf("@Get('teams-overview')");
    expect(ctrl.slice(at - 400, at)).not.toContain('@Roles(');
  });
});

describe('rolling members up to their team', () => {
  it('counts sellers per team', () => {
    const rows = rollUpTeams([team('a'), team('b')], [member('e1', 'a'), member('e2', 'a'), member('e3', 'b')], {});
    expect(rows.map((r) => [r.team?.id, r.sellers])).toEqual([['a', 2], ['b', 1]]);
  });

  it('an agency two sellers share counts ONCE for the team', () => {
    // Summing per-seller counts would report two agencies where there is one.
    const rows = rollUpTeams([team('a')], [member('e1', 'a'), member('e2', 'a')], {
      agenciesByEmployee: new Map([['e1', new Set(['ag1', 'ag2'])], ['e2', new Set(['ag2'])]]),
    });
    expect(rows[0].agencies).toBe(2);
  });

  it('sellers with no team are kept together, not dropped', () => {
    // A seller nobody put in a team still sells units; dropping them would make this page's totals
    // disagree with every other report, which is what the acceptance measures.
    const rows = rollUpTeams([team('a')], [member('e1', 'a'), member('e2', null)], {});
    expect(rows.length).toBe(2);
    expect(rows[1].team).toBeNull();
    expect(rows[1].sellers).toBe(1);
  });

  it('a member pointing at a team that is not in the list lands in the no-team group', () => {
    // An inactive team is excluded from the list; its members must not vanish with it.
    const rows = rollUpTeams([team('a')], [member('e1', 'gone')], {});
    expect(rows.length).toBe(2);
    expect(rows[1].team).toBeNull();
    expect(rows[1].sellers).toBe(1);
  });

  it('the no-team group comes last', () => {
    const rows = rollUpTeams([team('a'), team('b')], [member('e0', null), member('e1', 'a'), member('e2', 'b')], {});
    expect(rows.map((r) => r.team?.id ?? null)).toEqual(['a', 'b', null]);
  });

  it('a team with no members still appears, with zeros', () => {
    const rows = rollUpTeams([team('a')], [], {});
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ sellers: 0, agencies: 0, unitsSold: 0 });
  });

  it('visits, tasks and units add up per team', () => {
    const rows = rollUpTeams([team('a')], [member('e1', 'a'), member('e2', 'a')], {
      agencyVisitsByEmployee: new Map([['e1', 3], ['e2', 4]]),
      tasksPendingByEmployee: new Map([['e1', 1]]),
      tasksCompletedByEmployee: new Map([['e2', 5]]),
      unitsSoldByEmployee: new Map([['e1', 2], ['e2', 1]]),
      unitsHoldingByEmployee: new Map([['e2', 6]]),
    });
    expect(rows[0]).toMatchObject({ agencyVisits: 7, tasksPending: 1, tasksCompleted: 5, unitsSold: 3, unitsHolding: 6 });
  });

  it('"visited us" is keyed by USER id, because an appointment carries a sale user', () => {
    const rows = rollUpTeams([team('a')], [member('e1', 'a', 'u-9')], {
      officeVisitsByUser: new Map([['u-9', 4]]),
    });
    expect(rows[0].officeVisits).toBe(4);
  });

  it('a member with no user account contributes no appointments rather than throwing', () => {
    const rows = rollUpTeams([team('a')], [member('e1', 'a', null)], {
      officeVisitsByUser: new Map([['u-e1', 9]]),
    });
    expect(rows[0].officeVisits).toBe(0);
  });

  it('plan targets add up across the team', () => {
    const rows = rollUpTeams([team('a')], [member('e1', 'a'), member('e2', 'a')], {
      planByEmployee: new Map([
        ['e1', { visitTarget: 10, workDayTarget: 24, newAgencyTarget: 2 }],
        ['e2', { visitTarget: 5, workDayTarget: 22, newAgencyTarget: 1 }],
      ]),
    });
    expect(rows[0]).toMatchObject({ planVisitTarget: 15, planWorkDayTarget: 46, planNewAgencyTarget: 3 });
  });

  it('missing metric maps mean zero, not a crash', () => {
    const rows = rollUpTeams([team('a')], [member('e1', 'a')], {});
    expect(rows[0].agencyVisits).toBe(0);
  });
});

describe('the totals are derived from the rows the table shows', () => {
  it('they add up the same rows', () => {
    const rows = rollUpTeams([team('a'), team('b')], [member('e1', 'a'), member('e2', 'b')], {
      unitsSoldByEmployee: new Map([['e1', 2], ['e2', 3]]),
      agenciesByEmployee: new Map([['e1', new Set(['x'])], ['e2', new Set(['y'])]]),
    });
    const t = totalsOf(rows);
    expect(t.unitsSold).toBe(5);
    expect(t.agencies).toBe(2);
    expect(t.sellers).toBe(2);
  });

  it('the team count excludes the no-team group', () => {
    // It is a remainder, not a team somebody can be reassigned within.
    const rows = rollUpTeams([team('a')], [member('e1', 'a'), member('e2', null)], {});
    expect(totalsOf(rows).teams).toBe(1);
    expect(totalsOf(rows).sellers).toBe(2);
  });

  it('no rows totals to zeros rather than NaN', () => {
    expect(totalsOf([])).toMatchObject({ teams: 0, sellers: 0, unitsSold: 0 });
  });
});

describe('units sold means the same thing here as everywhere else', () => {
  const svc = SRC('home', 'home.service.ts');

  it('won stages come from the database, not a hardcoded list', () => {
    expect(svc).toContain('dealStage.findMany({ where: { isWon: true }');
  });

  it('a rental is not a sold unit (A2)', () => {
    expect(svc).toContain("if (d.dealType === 'rental') continue;");
  });

  it('holding is its own figure', () => {
    expect(svc).toContain("d.status === 'holding_reservation'");
  });

  it('the definition travels with the numbers', () => {
    // The same sentence the agency pages show, from the same module - so the two cannot drift.
    expect(svc).toContain('soldUnitsDefinition: SOLD_UNITS_DEFINITION,');
    expect(svc).toContain("from '../agency/sold-units.rules'");
  });

  it('a deal is credited to ONE seller, so a shared agency is not counted twice', () => {
    // the agency's MAIN seller (2026-12-22: a main seller and a co-seller), else the first as before
    expect(svc).toContain('const owner = mainByAgency.get(d.agencyId) ?? owners[0];');
  });

  it('the period is stated, like every other count in this product', () => {
    expect(svc).toContain('period: describePeriod(params.from, params.to),');
  });
});

describe('the date range does not lose its last day', () => {
  const svc = SRC('home', 'home.service.ts');

  it('it is half-open: gte from, lt end-of-day-exclusive', () => {
    // `lte: midnight` against a timestamp column drops the final day. This project has been bitten
    // by that before - see common/day-range.ts.
    expect(svc).toContain('const toExclusive = endOfDayExclusive(params.to);');
    expect(svc).toContain('...(toExclusive ? { lt: toExclusive } : {})');
    expect(svc).not.toContain('lte: toExclusive');
  });

  it('no range means no date filter at all, rather than an empty one', () => {
    expect(svc).toContain('from || toExclusive');
  });
});

describe('the page agrees with the server', () => {
  const ui = WEB('pages', 'TeamPage.tsx');

  it('it gates on the real role, with the same list the server checks', () => {
    // Two lists that disagree mean a page that renders and then 403s, or one that hides something
    // the server would have served.
    expect(ui).toContain("const canSeeOverview = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '');");
    expect([...TEAMS_OVERVIEW_ROLES].every((r) => ui.includes(`'${r}'`))).toBe(true);
  });

  it('and no longer on activeRole', () => {
    expect(ui).not.toContain("user?.activeRole ?? user?.role");
  });

  it('it does not ask for data it knows it cannot have', () => {
    // A request that is certain to 403 is noise in the logs and a visible error for nothing.
    expect(ui).toContain('if (!canSeeOverview) return;');
  });

  it('it renders the per-team metrics the request lists', () => {
    for (const col of ['Sellers', 'Agencies', 'Agency visits', 'Visited us', 'Tasks pending', 'Tasks done', 'Units sold', 'Units holding', 'Plan: visits']) {
      expect(ui).toContain(col);
    }
  });

  it('the sold-unit definition is shown, not just the number', () => {
    expect(ui).toContain('{overview.soldUnitsDefinition}');
    expect(ui).toContain('period: {overview.period.label}');
  });

  it('the no-team row is labelled rather than left blank', () => {
    expect(ui).toContain('No team assigned');
  });

  it('a failed load says so', () => {
    expect(ui).toContain('Could not load the team metrics');
  });
});
