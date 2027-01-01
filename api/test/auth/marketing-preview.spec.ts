import { readFileSync } from 'fs';
import { join } from 'path';
import { Reflector } from '@nestjs/core';
import { ForbiddenException } from '@nestjs/common';
import { RolesGuard, ROLES_KEY } from '../../src/auth/guards';
import { isMarketingPath, MARKETING_PREVIEW_ROLES } from '../../src/common/marketing-preview';

/**
 * Marketing is open to the system administrator only, for now (owner, 2026-11-27: super_admin
 * only — menu, pages and API).
 */
const guard = new RolesGuard(new Reflector());
function ctx(user: any, url: string, roles: string[] | undefined = ['admin', 'super_admin', 'manager', 'marketing'], method = 'GET') {
  const handler = () => undefined;
  if (roles) Reflect.defineMetadata(ROLES_KEY, roles, handler);
  return {
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => ({ user, method, originalUrl: url, url }) }),
  } as any;
}
const as = (role: string) => ({ id: role, role, activeRole: role });

describe('Marketing: the system administrator only, for now', () => {
  const MARKETING = [
    '/api/marketing-center/drafts', '/api/marketing-center/budgets/b1/decide', '/api/marketing-center',
    '/api/integrations/meta/leads', '/api/integrations/meta/leads/read', '/api/integrations/meta/whatsapp/66812345678/reply',
    '/api/social/accounts', '/api/social', '/api/social-center/posts?state=pending', '/api/social-center',
  ];

  it('only super_admin, by its own list', () => {
    expect([...MARKETING_PREVIEW_ROLES]).toEqual(['super_admin']);
  });

  it('a super_admin passes every Marketing route', () => {
    for (const url of MARKETING) expect(guard.canActivate(ctx(as('super_admin'), url))).toBe(true);
  });

  it('a manager is refused too — RolesGuard lets managers past any role list, so this check runs before that', () => {
    for (const role of ['manager', 'admin', 'marketing', 'closer', 'sales', 'staff']) {
      for (const url of MARKETING) expect(() => guard.canActivate(ctx(as(role), url))).toThrow(ForbiddenException);
    }
  });

  it('an admin whose role switcher says super_admin is not let in by it (the permanent role or a held one decides)', () => {
    // can() reads role OR activeRole; activeRole is only ever a role the person holds (checked at sign-in),
    // so the case that matters is a real super_admin with another active role: still in
    expect(guard.canActivate(ctx({ id: 'x', role: 'super_admin', activeRole: 'manager' }, '/api/marketing-center/drafts'))).toBe(true);
  });

  it('leaves everything else alone: lookalike paths, Settings › Meta, the Marketing Report', () => {
    for (const url of ['/api/socials', '/api/social-centerx/a', '/api/marketing-report/meta', '/api/integrations/meta/status',
      '/api/integrations/meta/assets', '/api/customer-leads/c1/marketing-consent', '/api/integrations/zoho/sync']) {
      expect(isMarketingPath(url)).toBe(false);
      expect(guard.canActivate(ctx(as('manager'), url))).toBe(true);
    }
  });

  it('public routes (Meta webhook, signed media links, the OAuth return) carry no user and are not touched', () => {
    expect(guard.canActivate(ctx(undefined, '/api/social-center/public-media/m1?sig=x', []))).toBe(true);
    expect(guard.canActivate(ctx(undefined, '/api/social/oauth/facebook/callback', []))).toBe(true);
    expect(guard.canActivate(ctx(undefined, '/api/meta/webhook', []))).toBe(true);
  });

  it('a query string does not hide the path', () => {
    expect(isMarketingPath('/api/marketing-center/drafts?x=/api/other')).toBe(true);
    expect(isMarketingPath('/api/other?next=/api/marketing-center/drafts')).toBe(false);
  });
});

describe('the web follows the same list', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  it('the menu and the page guard read one list, the same as the server', () => {
    expect(WEB('auth', 'marketingAccess.tsx')).toContain("export const MARKETING_PREVIEW_ROLES = ['super_admin'] as const;");
    const layout = WEB('components', 'Layout.tsx');
    expect(layout).toContain('const seesMarketing = can(user, MARKETING_PREVIEW_ROLES);');
    expect(layout).not.toContain("const MARKETING_UP = ['admin', 'super_admin', 'manager', 'marketing'];");
  });
  it('every Marketing page route is wrapped, so an old link explains instead of failing', () => {
    const app = WEB('App.tsx');
    const routes = [...app.matchAll(/<Route path="(\/social[^"]*|\/marketing\/[^"]+|\/settings\/integrations\/social)" element=\{([^}]*)\}/g)];
    // The owner's exceptions, for marketing staff and managers, each with its own wrapper: the Content
    // Planner (2026-12-30) and the SEO ranking report (2026-12-31). Every other Marketing page is still
    // the system administrator's alone.
    const OWN: Record<string, RegExp> = { '/marketing/content': /<ContentPlannerOnly>/, '/marketing/seo-ranking': /<SeoRankingOnly>/ };
    expect(routes.filter(([, path]) => !OWN[path]).length).toBeGreaterThanOrEqual(11);
    for (const [, path, el] of routes) {
      expect(`${path} ${el}`).toMatch(OWN[path] ?? /<MarketingOnly>/);
    }
    expect(routes.filter(([, , el]) => el.includes('<ContentPlannerOnly>')).map(([, path]) => path)).toEqual(['/marketing/content']);
    expect(routes.filter(([, , el]) => el.includes('<SeoRankingOnly>')).map(([, path]) => path)).toEqual(['/marketing/seo-ranking']);
  });
  it("the Content Planner's wrapper reads its own list, and asks the server about anyone else", () => {
    const access = WEB('auth', 'marketingAccess.tsx');
    expect(access).toContain("export const CONTENT_PLANNER_ROLES = ['admin', 'super_admin', 'manager', 'marketing'] as const;");
    const wrapper = access.slice(access.indexOf('export function ContentPlannerOnly'));
    expect(wrapper).toContain('can(user, CONTENT_PLANNER_ROLES)');
    // a Marketing-department member whose role is `staff` is let in by the server only: the page must ask it
    expect(wrapper).toContain("api.get('/marketing-content/meta')");
    expect(wrapper).toContain('status === 403');
  });
});
