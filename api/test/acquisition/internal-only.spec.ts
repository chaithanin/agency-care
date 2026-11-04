import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException } from '@nestjs/common';
import { assertInternal } from '../../src/common/deal-visibility';

/**
 * The agency-acquisition pipeline is internal work, and nothing external may reach it.
 *
 * Every route on this controller used to be reachable by any signed-in account. `JwtAuthGuard` and
 * `RolesGuard` are both global, but `RolesGuard` returns true when a handler names no roles, and no
 * handler here names any — so the only question being asked was "are you logged in". `agency_user`
 * is a role an admin can pick in the people screen, described there as "Outside the company (agency
 * side)", and it answered that question like anyone else.
 *
 * Two halves to this file, because either on its own can pass while the thing it protects is gone:
 *
 *   1. the behaviour — `assertInternal`, the rule the guard runs, refuses an agency account;
 *   2. the wiring — the guard is on the CLASS, so a route added later is covered by default
 *      rather than by someone remembering.
 */

const CONTROLLER = readFileSync(
  join(__dirname, '../../src/acquisition/acquisition.controller.ts'),
  'utf8',
);

describe('the rule itself refuses external accounts', () => {
  it('REFUSES agency_user', () => {
    expect(() => assertInternal({ role: 'agency_user' } as never, 'Agency acquisition'))
      .toThrow(ForbiddenException);
  });

  it('REFUSES an account with no role at all', () => {
    expect(() => assertInternal({} as never, 'Agency acquisition')).toThrow(ForbiddenException);
    expect(() => assertInternal(undefined as never, 'Agency acquisition')).toThrow(ForbiddenException);
  });

  it('names the section, so the refusal says what was refused', () => {
    expect(() => assertInternal({ role: 'agency_user' } as never, 'Agency acquisition'))
      .toThrow(/Agency acquisition/);
  });

  it('lets every internal role through — the guard must not narrow anyone', () => {
    // read_only included on purpose: RolesGuard already blocks their writes, and this guard is
    // about "external", not about "may write". If it ever starts refusing them, that is a bug.
    for (const role of ['super_admin', 'admin', 'manager', 'closer', 'sales', 'hr', 'marketing', 'staff', 'read_only']) {
      expect(() => assertInternal({ role } as never, 'Agency acquisition')).not.toThrow();
    }
  });
});

describe('the controller is fenced at the class, not route by route', () => {
  it('CARRIES the guard', () => {
    expect(CONTROLLER).toMatch(/@UseGuards\(InternalOnlyGuard\)/);
  });

  it('CARRIES it above the @Controller, so every route inherits it', () => {
    // A guard listed after @Controller still applies, but this ordering is how the rest of the
    // codebase writes it, and it is what makes the fence readable at a glance.
    expect(CONTROLLER).toMatch(/@UseGuards\(InternalOnlyGuard\)[\s\S]{0,120}@Controller\('acquisition'\)/);
  });

  it('NAMES the section', () => {
    expect(CONTROLLER).toMatch(/@InternalSection\('Agency acquisition'\)/);
  });

  it('does NOT fence route by route — a new route must be covered without being remembered', () => {
    // If someone starts putting @UseGuards on individual handlers, the class-level fence has
    // probably been removed and routes added later will be open again.
    const perRoute = CONTROLLER.split('\n').filter(
      (l) => /@UseGuards/.test(l) && /^\s{2,}/.test(l),
    );
    expect(perRoute).toHaveLength(0);
  });

  it('still takes the caller where it already did — this change removes no identity', () => {
    expect(CONTROLLER).toMatch(/create\(@CurrentUser\(\) u: RequestUser/);
    expect(CONTROLLER).toMatch(/saveApproval\(@Param\('id'\) id: string, @CurrentUser\(\) u: RequestUser/);
  });
});
