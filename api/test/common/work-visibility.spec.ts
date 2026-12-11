import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  WorkVisibilityService,
  workVisibility,
  seesOthers,
  COMPANY_WIDE_ROLES,
  TEAM_LEAD_ROLES,
  NO_TEAM_MESSAGE,
  NOT_YOUR_TEAM_MESSAGE,
  NOT_ALLOWED_MESSAGE,
} from '../../src/common/work-visibility';
import { ROLE_RANK } from '../../src/common/role-access';

/**
 * Whose work may this person see? (owner, 2026-11-02)
 *
 * `UserRole` has said `closer // หัวหน้าทีม — เห็นเฉพาะทีมตัวเอง` since the enum was written and
 * nothing implemented it: every gate tested the same three hand-written strings, so a closer only
 * ever saw their own day.
 *
 * The two owner decisions this encodes are both about what the rule must NOT become:
 *   - a closer sees their own team, not every salesperson;
 *   - HR, Marketing and Support are not on the ladder at all.
 */

function svc(opts: {
  teamId?: string | null;
  members?: string[];
  /** Teams this person LEADS (Team.leaderId), separate from the team they belong to. */
  leads?: string[];
  position?: string | null;
} = {}) {
  const me = {
    id: 'e1',
    teamId: 'teamId' in opts ? opts.teamId : 'team-a',
    position: opts.position ?? 'sales',
  };
  const prisma = {
    employee: {
      // `resolveEmployee` tries user.employeeId (findUnique) then Employee.userId then the name
      // (both findFirst) — the chain agency-matrix has always used.
      findUnique: jest.fn().mockResolvedValue(me),
      findFirst: jest.fn().mockResolvedValue(me),
      findMany: jest.fn().mockResolvedValue(
        (opts.members ?? ['u-sales1', 'u-sales2']).map((userId) => ({ userId, id: userId })),
      ),
    },
    team: { findMany: jest.fn().mockResolvedValue((opts.leads ?? []).map((id) => ({ id }))) },
  };
  return { s: new WorkVisibilityService(prisma as never), prisma };
}

describe('the level each role gets', () => {
  it.each([...COMPANY_WIDE_ROLES])('%s sees the whole company', (role) => {
    expect(workVisibility({ role })).toBe('company');
  });

  it.each([...TEAM_LEAD_ROLES])('%s sees a team', (role) => {
    expect(workVisibility({ role })).toBe('team');
  });

  it.each([
    ['hr'], ['marketing'], ['support'], ['staff'], ['sales'], ['read_only'], ['agency_user'],
  ])('%s sees only themselves', (role) => {
    // The owner's second decision. HR and Marketing are a different department, not a lower rung.
    expect(workVisibility({ role })).toBe('self');
  });

  it('an unknown role is private, not privileged', () => {
    // A role added to the enum later must not inherit a view by accident.
    expect(workVisibility({ role: 'something_new' })).toBe('self');
    expect(workVisibility(null)).toBe('self');
    expect(workVisibility({})).toBe('self');
  });

  it('either role grants the level, so switching never takes a view away', () => {
    // role-access.ts sets out why both are read: activeRole can sit above the permanent role or
    // below it, so neither alone answers "may they".
    expect(workVisibility({ role: 'sales', activeRole: 'closer' })).toBe('team');
    expect(workVisibility({ role: 'closer', activeRole: 'sales' })).toBe('team');
    expect(workVisibility({ role: 'sales', activeRole: 'admin' })).toBe('company');
  });

  it('seesOthers is not the same question as "is a manager"', () => {
    expect(seesOthers({ role: 'closer' })).toBe(true);
    expect(seesOthers({ role: 'sales' })).toBe(false);
  });
});

describe('THIS IS NOT ROLE_RANK, AND MUST NOT BECOME IT', () => {
  it('ROLE_RANK still puts closer above hr and marketing', () => {
    // The whole reason this module exists. If this ever stops being true, re-read the decision
    // before reusing ROLE_RANK here — it answers "which of my two roles is more privileged", for
    // role switching, and grading departments with it was never its job.
    expect(ROLE_RANK.indexOf('closer')).toBeLessThan(ROLE_RANK.indexOf('hr'));
    expect(ROLE_RANK.indexOf('closer')).toBeLessThan(ROLE_RANK.indexOf('marketing'));
  });

  it('yet a closer sees no HR or Marketing work', async () => {
    const { s } = svc({ members: ['u-sales1'] });
    // hr-person is not on the closer's team, so the answer is no — by team membership, not by rank.
    const r = await s.canView({ id: 'u-closer', role: 'closer' }, 'u-hr');
    expect(r.allowed).toBe(false);
  });

  it('and the module does not import ROLE_RANK', () => {
    // The prose above it names ROLE_RANK on purpose, to record why it is not used. What must not
    // appear is an import — the moment this ladder is derived from that one, the two rules merge.
    const src = readFileSync(join(__dirname, '..', '..', 'src', 'common', 'work-visibility.ts'), 'utf8');
    const imports = src.split('\n').filter((l) => /^\s*import\b/.test(l) || /\brequire\(/.test(l));
    expect(imports.join('\n')).not.toMatch(/ROLE_RANK/);
  });
});

describe('a team lead sees their own team', () => {
  it('a member of the team is allowed', async () => {
    const { s } = svc({ members: ['u-sales1', 'u-sales2'] });
    expect(await s.canView({ id: 'u-closer', role: 'closer' }, 'u-sales1')).toEqual({ allowed: true });
  });

  it('somebody on another team is refused, and told which rule stopped them', async () => {
    const { s } = svc({ members: ['u-sales1'] });
    expect(await s.canView({ id: 'u-closer', role: 'closer' }, 'u-other'))
      .toEqual({ allowed: false, reason: NOT_YOUR_TEAM_MESSAGE });
  });

  it('the lead is always in their own scope even if the member rows omit them', async () => {
    const { s } = svc({ members: ['u-sales1'] });
    expect(await s.teamScope('u-closer')).toEqual(['u-sales1', 'u-closer']);
  });

  it('members with no login account are left out, since callers filter on user id', async () => {
    const { s, prisma } = svc({ members: ['u-sales1'] });
    await s.teamScope('u-closer');
    expect(prisma.employee.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: { not: null }, isActive: true }) }),
    );
  });
});

describe('THE RULE MUST NOT BE NARROWER THAN THE CODE IT REPLACES', () => {
  /**
   * The first version of this module read only `Employee.teamId`, which was narrower than code
   * already shipping. `agency-matrix.service.ts` has always taken the union of led teams and own
   * team; `compliance-reminder.service.ts` routes to `Team.leaderId`. The same closer would have
   * been shown their sellers by the Matrix and refused by My Day.
   */
  it('a closer who LEADS a team sees it, even with no teamId of their own', async () => {
    const { s } = svc({ teamId: null, leads: ['team-a'], members: ['u-sales1'] });
    expect(await s.teamScope('u-closer')).toEqual(['u-sales1', 'u-closer']);
    expect(await s.canView({ id: 'u-closer', role: 'closer' }, 'u-sales1')).toEqual({ allowed: true });
  });

  it('leading team A while filed under team B covers both', async () => {
    const { s, prisma } = svc({ teamId: 'team-b', leads: ['team-a'] });
    await s.teamScope('u-closer');
    const where = prisma.employee.findMany.mock.calls[0][0].where;
    expect(where.teamId.in).toEqual(expect.arrayContaining(['team-a', 'team-b']));
  });

  it('and leadership is looked up by EMPLOYEE id, not user id', async () => {
    // Team.leaderId points at Employee.id. Passing the user id would silently match nothing.
    const { s, prisma } = svc({ leads: ['team-a'] });
    await s.teamScope('u-closer');
    expect(prisma.team.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { leaderId: 'e1' } }),
    );
  });

  it('agency-matrix now DELEGATES instead of keeping its own position check', () => {
    // It used to read `me.position === 'closer' || user.role === 'closer' || ...` here, and this
    // guard pinned that, so that the shared rule would not be narrower than it. The matrix now asks
    // the shared rule instead, so what is pinned flips: its own copy must be GONE, and the position
    // half must live on in levelFor — which the test below covers.
    const src = readFileSync(
      join(__dirname, '..', '..', 'src', 'agency-matrix', 'agency-matrix.service.ts'), 'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(src).not.toMatch(/position === 'closer'/);
    expect(src).toMatch(/visibility\.levelFor\(/);
    expect(src).toMatch(/visibility\.teamEmployeeIds\(/);
  });

  it('a closer by POSITION with login role sales is still a team lead', async () => {
    const { s } = svc({ position: 'closer', members: ['u-sales1'] });
    expect(await s.levelFor({ id: 'u-x', role: 'sales' })).toBe('team');
    expect(await s.canView({ id: 'u-x', role: 'sales' }, 'u-sales1')).toEqual({ allowed: true });
  });

  it('but a position never downgrades a role that already sees everything', async () => {
    const { s, prisma } = svc({ position: 'sales' });
    expect(await s.levelFor({ id: 'u-m', role: 'manager' })).toBe('company');
    expect(prisma.employee.findUnique).not.toHaveBeenCalled(); // and costs no query
  });

  it('a plain salesperson by both role and position stays self', async () => {
    const { s } = svc({ position: 'sales' });
    expect(await s.levelFor({ id: 'u-s', role: 'sales' })).toBe('self');
  });
});

describe('A CLOSER WITH NO TEAM IS A FAULT, NOT A QUIET DAY', () => {
  it('teamScope says null rather than empty', async () => {
    // `null` (no team on the employee record) and `[]` (a real team of one) are different answers.
    // Collapsing them is what would make a configuration mistake look exactly like a clean screen —
    // and exactly like the permission bug this module was written to fix.
    const { s } = svc({ teamId: null });
    expect(await s.teamScope('u-closer')).toBeNull();
  });

  it('and canView refuses with the reason an admin can act on', async () => {
    const { s } = svc({ teamId: null });
    expect(await s.canView({ id: 'u-closer', role: 'closer' }, 'u-sales1'))
      .toEqual({ allowed: false, reason: NO_TEAM_MESSAGE });
  });

  it('an unplaced closer is never silently upgraded to company-wide', async () => {
    const { s } = svc({ teamId: null });
    const r = await s.canView({ id: 'u-closer', role: 'closer' }, 'anybody-at-all');
    expect(r.allowed).toBe(false);
  });

  it('no employee record at all is the same refusal, not a crash', async () => {
    // Every step of the resolution chain comes back empty, and the caller has no name to try.
    const prisma = {
      employee: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn(),
      },
      team: { findMany: jest.fn() },
    };
    const s = new WorkVisibilityService(prisma as never);
    expect(await s.teamScope('u-closer')).toBeNull();
    expect(await s.teamEmployeeIds({ id: 'u-closer' })).toBeNull();
    expect(prisma.team.findMany).not.toHaveBeenCalled(); // no team lookup without an employee
  });
});

describe('teamEmployeeIds — the same question against Employee.id', () => {
  /**
   * Callers that resolve a target person filter on `User.id`; callers that build a Prisma `where`
   * over assignments or the matrix filter on `Employee.id`. One helper each is what stops the second
   * group from writing the rule out again — which is how there came to be four copies.
   */
  it('returns employee ids, and includes the lead', async () => {
    const { s } = svc({ members: ['u-sales1'] });
    expect(await s.teamEmployeeIds({ id: 'u-closer' })).toEqual(['u-sales1', 'e1']);
  });

  it('does NOT require the member to have a login account', async () => {
    // teamScope must skip them (callers filter on user id); teamEmployeeIds must not (an employee
    // with no login still owns agency assignments).
    const { s, prisma } = svc();
    await s.teamEmployeeIds({ id: 'u-closer' });
    expect(prisma.employee.findMany.mock.calls[0][0].where.userId).toBeUndefined();

    await s.teamScope('u-closer');
    expect(prisma.employee.findMany.mock.calls[1][0].where.userId).toEqual({ not: null });
  });

  it('null for no team, exactly as teamScope', async () => {
    const { s } = svc({ teamId: null });
    expect(await s.teamEmployeeIds({ id: 'u-closer' })).toBeNull();
  });

  it('prefers the token employeeId over the userId lookup', async () => {
    const { s, prisma } = svc();
    await s.teamEmployeeIds({ id: 'u-closer', employeeId: 'e-from-token' });
    expect(prisma.employee.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'e-from-token' } }),
    );
    expect(prisma.employee.findFirst).not.toHaveBeenCalled();
  });
});

describe('the gates routed through the rule keep their own fallbacks', () => {
  const read = (...p: string[]) =>
    readFileSync(join(__dirname, '..', '..', ...p), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  // Owner, 2026-12-10 ("every seller can only see this customer and agency list, only if we add him
  // to deals"): the agency list moved from this ladder (closer = whole team, by role) to the shared
  // sight in common/customer-sight.ts - own assignments, deal agencies, and the team of the leader set
  // on it. These three tests assert that rule now, not the old one.
  it('the agency list asks the shared sight and no longer tests role by hand', () => {
    const src = read('src', 'agency', 'agency.service.ts');
    expect(src).toMatch(/agencySightWhere\(await this\.sight\.sightFor\(user\)\)/);
    expect(src).not.toMatch(/role === 'closer'/);
    expect(src).not.toMatch(/'admin', 'closer'\]\.includes\(role\)/);
  });

  it('a person with nothing in sight gets an empty list, never the whole table', () => {
    // No employee record and no deals: an empty `in` matches nothing.
    const sight = read('src', 'common', 'customer-sight.ts');
    expect(sight).toMatch(/return or\.length \? \{ OR: or \} : \{ id: \{ in: \[\] \} \};/);
  });

  it('neither gate turns "no team" into "sees everybody"', () => {
    // The direction a visibility bug must never fail in. The agency list is unlimited only for a
    // manager (`sightFor` answers `{ all: true }` for the company level and nobody else).
    const sight = read('src', 'common', 'customer-sight.ts');
    const matrix = read('src', 'agency-matrix', 'agency-matrix.service.ts');
    expect(sight).toMatch(/if \(workVisibility\(user\) === 'company'\) return \{ all: true \};/);
    expect(matrix).toMatch(/if \(!scope\) return all\.filter\(\(e\) => e\.id === me\.id\)/);
  });
});

describe('looking at your own work always works', () => {
  it.each([['sales'], ['closer'], ['hr'], ['read_only']])('%s may view themselves', async (role) => {
    const { s, prisma } = svc();
    expect(await s.canView({ id: 'me', role }, 'me')).toEqual({ allowed: true });
    // and it costs no query — self is answered before any lookup
    expect(prisma.employee.findUnique).not.toHaveBeenCalled();
  });

  it('a plain salesperson may view nobody else', async () => {
    const { s } = svc();
    expect(await s.canView({ id: 'me', role: 'sales' }, 'somebody'))
      .toEqual({ allowed: false, reason: NOT_ALLOWED_MESSAGE });
  });

  it('a manager may view anybody, without needing a team', async () => {
    const { s, prisma } = svc({ teamId: null });
    expect(await s.canView({ id: 'me', role: 'manager' }, 'anyone')).toEqual({ allowed: true });
    expect(prisma.employee.findUnique).not.toHaveBeenCalled();
  });
});

describe('resolveTarget — what a ?saleId= gate needs', () => {
  it('no parameter means me', async () => {
    const { s } = svc();
    expect(await s.resolveTarget({ id: 'me', role: 'closer' })).toEqual({ userId: 'me' });
  });

  it('a person I may view means them', async () => {
    const { s } = svc({ members: ['u-sales1'] });
    expect(await s.resolveTarget({ id: 'u-closer', role: 'closer' }, 'u-sales1'))
      .toEqual({ userId: 'u-sales1' });
  });

  it('A PERSON I MAY NOT VIEW IS REFUSED OUT LOUD, not silently swapped for me', async () => {
    // The old code fell back to the caller's own id with no signal, so picking a colleague showed
    // YOUR day under THEIR name — the wrong answer presented as the right one.
    const { s } = svc({ members: ['u-sales1'] });
    const r = await s.resolveTarget({ id: 'u-closer', role: 'closer' }, 'u-stranger');
    expect(r.userId).toBe('u-closer');
    expect(r.refusedReason).toBe(NOT_YOUR_TEAM_MESSAGE);
  });

  it('asking for myself by id is not a refusal', async () => {
    const { s } = svc();
    expect(await s.resolveTarget({ id: 'me', role: 'sales' }, 'me')).toEqual({ userId: 'me' });
  });
});

describe('the gates that were changed actually use the rule', () => {
  const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', ...p), 'utf8');

  it.each([
    ['My Day', ['src', 'scheduling', 'scheduling.service.ts']],
  ])('%s resolves the target through the shared rule', (_name, path) => {
    const src = read(...path);
    expect(src).toMatch(/visibility\.resolveTarget\(/);
  });

  it('My Day gallery appointments resolves the target through the shared customer sight (2026-12-10)', () => {
    // Moved off resolveTarget on 2026-12-10 (owner: "every seller can only see this customer and
    // agency list"): whose day may be opened now follows common/customer-sight.ts, where a team is
    // opened by leading it (Team.leaderId), not by the closer role.
    const src = read('src', 'appointment', 'gallery-appointment.service.ts');
    expect(src).toMatch(/this\.sights\.sightFor\(user, \{ deals: false \}\)/);
  });

  it('and no longer carries its own copy of the three manager strings for this decision', () => {
    // Scoped to the lines that pick WHOSE day to show. Other gates in these files legitimately keep
    // their own role checks — this rule grants a view and never decides a permission.
    const src = read('src', 'scheduling', 'scheduling.service.ts');
    const myDay = src.slice(src.indexOf('async myDay('), src.indexOf('private orderByRoute'))
      // Comments first — the replaced check is quoted in the note above it, and a guard that matches
      // its own documentation passes whatever the code does. That already happened twice this week.
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(myDay).not.toMatch(/'super_admin'/);
  });

  it('the picker asks for only the people it may offer', () => {
    const page = read('..', 'web', 'src', 'pages', 'MyDayPage.tsx');
    expect(page).toMatch(/viewable: true/);
    // and the picker is drawn for a closer, not only for the three admin roles
    expect(page).toMatch(/canViewOthers[\s\S]{0,400}?'closer'/);
  });

  it('and a refused pick is shown, never swallowed', () => {
    const page = read('..', 'web', 'src', 'pages', 'MyDayPage.tsx');
    expect(page).toMatch(/data\.refusedReason/);
  });
});
