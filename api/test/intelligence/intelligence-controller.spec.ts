import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ROLES_KEY } from '../../src/auth/guards';
import { INTERNAL_SECTION, InternalOnlyGuard } from '../../src/common/internal-only.guard';
import { INTELLIGENCE_ROLES, IntelligenceController, IntelligenceRoleGuard } from '../../src/intelligence/intelligence.controller';

const ctx = (user: unknown) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as unknown as ExecutionContext;

describe('Management Dashboard: who may open it', () => {
  it('the controller is fenced from agency logins and names its section', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, IntelligenceController) as unknown[];
    expect(guards).toEqual(expect.arrayContaining([InternalOnlyGuard, IntelligenceRoleGuard]));
    expect(Reflect.getMetadata(INTERNAL_SECTION, IntelligenceController)).toBe('Management Dashboard');
    expect(Reflect.getMetadata(ROLES_KEY, IntelligenceController)).toEqual(['admin', 'closer', 'sales']);
  });

  it('serves the three answers', () => {
    const proto = IntelligenceController.prototype as unknown as Record<string, unknown>;
    for (const name of ['overview', 'agencyCharts', 'records', 'export']) expect(typeof proto[name]).toBe('function');
  });

  it('management and the sales team pass', () => {
    const guard = new IntelligenceRoleGuard();
    for (const role of ['super_admin', 'admin', 'manager', 'closer', 'sales']) {
      expect(guard.canActivate(ctx({ id: 'u', role, activeRole: role }))).toBe(true);
    }
    // acting in a sales role counts
    expect(guard.canActivate(ctx({ id: 'u', role: 'manager', activeRole: 'sales' }))).toBe(true);
    expect([...INTELLIGENCE_ROLES]).toEqual(['super_admin', 'admin', 'manager', 'closer', 'sales']);
  });

  it('hr, marketing, staff, read-only and agency logins do not, though the role table lets some stand in for sales', () => {
    const guard = new IntelligenceRoleGuard();
    for (const role of ['hr', 'marketing', 'staff', 'read_only', 'agency_user']) {
      expect(() => guard.canActivate(ctx({ id: 'u', role, activeRole: role }))).toThrow(ForbiddenException);
    }
    expect(() => guard.canActivate(ctx(undefined))).toThrow(ForbiddenException);
  });
});
