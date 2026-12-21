import 'reflect-metadata';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppModule } from '../app.module';
import {
  EXTERNAL_ALLOWED,
  ExternalAccessGuard,
  ExternalAllowed,
  externalGuardEnforced,
  externalVerdict,
  isExternalUser,
} from './external-access.guard';

/**
 * Default Deny for external agency accounts.
 *
 * Two kinds of test:
 *   1. the guard's own behaviour, on synthetic requests;
 *   2. an INVENTORY of every route the real application declares, run through the guard as an
 *      external account. A route that is not on the allowlist below must be refused, and a route
 *      added tomorrow is refused until someone deliberately adds it here and in its controller —
 *      which is the point of Default Deny, and the reason the allowlist is a literal in this file.
 */

/** Every route an external account may call. Adding a line is a security decision — review it. */
const EXTERNAL_ROUTE_ALLOWLIST = [
  'GET /api/auth/me',
  // The agency's own API (Marketing Materials). Gated again by @Roles('agency_user') and AgencyPortalGuard, and off
  // (404) until AGENCY_PORTAL_ENABLED is set.
  'GET /api/agency-portal/v1/projects',
  'GET /api/agency-portal/v1/materials',
  'GET /api/agency-portal/v1/requisitions',
  'POST /api/agency-portal/v1/requisitions',
  'GET /api/agency-portal/v1/requisitions/:id',
  'PATCH /api/agency-portal/v1/requisitions/:id',
  'POST /api/agency-portal/v1/requisitions/:id/submit',
  'POST /api/agency-portal/v1/requisitions/:id/cancel',
  'POST /api/agency-portal/v1/requisitions/:id/receive',
  'POST /api/agency-portal/v1/requisitions/:id/copy',
];

const EXTERNAL = { id: 'u1', role: 'agency_user', activeRole: 'agency_user' };
const STAFF = { id: 'u2', role: 'staff', activeRole: 'staff' };

function ctxFor(opts: { user?: unknown; handler?: (...a: unknown[]) => unknown; cls?: new () => unknown; method?: string; path?: string }): ExecutionContext {
  const req = { user: opts.user, method: opts.method ?? 'GET', route: { path: opts.path ?? '/api/x' } };
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => opts.handler ?? (() => undefined),
    getClass: () => opts.cls ?? class {},
  } as unknown as ExecutionContext;
}

describe('external verdict', () => {
  it('treats the permanent role OR the working role as external', () => {
    expect(isExternalUser({ role: 'agency_user' })).toBe(true);
    expect(isExternalUser({ role: 'staff', activeRole: 'agency_user' })).toBe(true);
    expect(isExternalUser({ role: 'staff', activeRole: 'sales' })).toBe(false);
    expect(isExternalUser(undefined)).toBe(false);
    expect(isExternalUser({})).toBe(false);
  });

  it('only ever refuses an external account on a route that does not allow it', () => {
    expect(externalVerdict(STAFF, false)).toBe('internal');
    expect(externalVerdict(STAFF, true)).toBe('internal');
    expect(externalVerdict(EXTERNAL, false)).toBe('denied');
    expect(externalVerdict(EXTERNAL, true)).toBe('allowed');
    expect(externalVerdict(null, false)).toBe('internal');
  });

  it('enforces only when the variable is switched on', () => {
    expect(externalGuardEnforced({})).toBe(false);
    expect(externalGuardEnforced({ EXTERNAL_GUARD_ENFORCE: '0' })).toBe(false);
    expect(externalGuardEnforced({ EXTERNAL_GUARD_ENFORCE: '1' })).toBe(true);
    expect(externalGuardEnforced({ EXTERNAL_GUARD_ENFORCE: 'TRUE' })).toBe(true);
  });
});

describe('ExternalAccessGuard', () => {
  const guard = new ExternalAccessGuard(new Reflector());
  const original = process.env.EXTERNAL_GUARD_ENFORCE;
  afterEach(() => {
    if (original === undefined) delete process.env.EXTERNAL_GUARD_ENFORCE;
    else process.env.EXTERNAL_GUARD_ENFORCE = original;
  });

  it('lets a public request through (no user)', () => {
    process.env.EXTERNAL_GUARD_ENFORCE = '1';
    expect(guard.canActivate(ctxFor({ user: undefined }))).toBe(true);
  });

  it('never touches an internal user, enforcing or not', () => {
    process.env.EXTERNAL_GUARD_ENFORCE = '1';
    expect(guard.canActivate(ctxFor({ user: STAFF }))).toBe(true);
  });

  it('report-only: lets an external account through, so nothing breaks before the logs are read', () => {
    delete process.env.EXTERNAL_GUARD_ENFORCE;
    expect(guard.canActivate(ctxFor({ user: EXTERNAL }))).toBe(true);
  });

  it('enforcing: refuses an external account on an unmarked route', () => {
    process.env.EXTERNAL_GUARD_ENFORCE = '1';
    expect(() => guard.canActivate(ctxFor({ user: EXTERNAL }))).toThrow(ForbiddenException);
  });

  it('enforcing: lets an external account through a route marked @ExternalAllowed (handler or class)', () => {
    process.env.EXTERNAL_GUARD_ENFORCE = '1';
    class OnHandler { @ExternalAllowed() ok() { return 1; } }
    expect(guard.canActivate(ctxFor({ user: EXTERNAL, handler: OnHandler.prototype.ok, cls: OnHandler }))).toBe(true);

    @ExternalAllowed()
    class OnClass { any() { return 1; } }
    expect(guard.canActivate(ctxFor({ user: EXTERNAL, handler: OnClass.prototype.any, cls: OnClass }))).toBe(true);
  });

  it('refuses an account whose working role is external even if its permanent role is not', () => {
    process.env.EXTERNAL_GUARD_ENFORCE = '1';
    expect(() => guard.canActivate(ctxFor({ user: { id: 'x', role: 'staff', activeRole: 'agency_user' } }))).toThrow(ForbiddenException);
  });
});

// ─── The inventory ──────────────────────────────────────────────────────────

type Ctor = new (...a: never[]) => unknown;

/** Every controller reachable from the module, found from decorator metadata — no app, no database. */
function collectControllers(root: unknown): Ctor[] {
  const seen = new Set<unknown>();
  const found = new Set<Ctor>();
  const visit = (m: unknown): void => {
    if (!m) return;
    const mod = typeof m === 'function' ? m : (m as { module?: unknown }).module;
    const dynamic = typeof m === 'function' ? {} : (m as { imports?: unknown[]; controllers?: Ctor[] });
    if (typeof m === 'object' && 'forwardRef' in (m as object)) return visit((m as { forwardRef: () => unknown }).forwardRef());
    if (!mod || seen.has(mod)) return;
    seen.add(mod);
    const imports = [...((Reflect.getMetadata('imports', mod as object) as unknown[]) ?? []), ...(((dynamic as { imports?: unknown[] }).imports) ?? [])];
    const controllers = [...((Reflect.getMetadata('controllers', mod as object) as Ctor[]) ?? []), ...(((dynamic as { controllers?: Ctor[] }).controllers) ?? [])];
    controllers.forEach((c) => found.add(c));
    imports.forEach(visit);
  };
  visit(root);
  return [...found];
}

const METHODS: Record<number, string> = { 0: 'GET', 1: 'POST', 2: 'PUT', 3: 'DELETE', 4: 'PATCH', 5: 'ALL', 6: 'OPTIONS', 7: 'HEAD' };

interface RouteInfo { key: string; cls: Ctor; handler: (...a: unknown[]) => unknown }

function routesOf(ctrl: Ctor): RouteInfo[] {
  const base = String(Reflect.getMetadata('path', ctrl) ?? '/');
  const proto = ctrl.prototype as Record<string, unknown>;
  const out: RouteInfo[] = [];
  for (const name of Object.getOwnPropertyNames(proto)) {
    if (name === 'constructor') continue;
    const handler = proto[name];
    if (typeof handler !== 'function') continue;
    const method = Reflect.getMetadata('method', handler);
    if (method === undefined) continue;
    const sub = String(Reflect.getMetadata('path', handler) ?? '/');
    const path = ['/api', base, sub].map((p) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
    out.push({ key: `${METHODS[method as number] ?? method} /${path}`, cls: ctrl, handler: handler as RouteInfo['handler'] });
  }
  return out;
}

describe('route inventory — an external account on every route the application declares', () => {
  const guard = new ExternalAccessGuard(new Reflector());
  const controllers = collectControllers(AppModule);
  const routes = controllers.flatMap(routesOf);

  const original = process.env.EXTERNAL_GUARD_ENFORCE;
  beforeAll(() => { process.env.EXTERNAL_GUARD_ENFORCE = '1'; });
  afterAll(() => {
    if (original === undefined) delete process.env.EXTERNAL_GUARD_ENFORCE;
    else process.env.EXTERNAL_GUARD_ENFORCE = original;
  });

  const decide = (r: RouteInfo): 'allowed' | 'denied' => {
    try {
      guard.canActivate(ctxFor({ user: EXTERNAL, handler: r.handler, cls: r.cls, method: r.key.split(' ')[0], path: r.key.split(' ')[1] }));
      return 'allowed';
    } catch (e) {
      if (e instanceof ForbiddenException) return 'denied';
      throw e;
    }
  };

  it('found the application (guards against the walk silently finding nothing)', () => {
    // The 2026-10-08 survey counted 96 controllers. Fewer than this means the walk is broken.
    expect(controllers.length).toBeGreaterThan(80);
    expect(routes.length).toBeGreaterThan(400);
  });

  it('allows exactly the routes on the allowlist and refuses every other one', () => {
    const allowed = routes.filter((r) => decide(r) === 'allowed').map((r) => r.key).sort();
    expect(allowed).toEqual([...EXTERNAL_ROUTE_ALLOWLIST].sort());
  });

  it('the allowlist names routes that exist (no stale entries)', () => {
    const keys = new Set(routes.map((r) => r.key));
    for (const k of EXTERNAL_ROUTE_ALLOWLIST) expect(keys.has(k)).toBe(true);
  });

  it('never lets an @ExternalAllowed mark appear on a route the allowlist does not list', () => {
    const marked = routes
      .filter((r) => Reflect.getMetadata(EXTERNAL_ALLOWED, r.handler) || Reflect.getMetadata(EXTERNAL_ALLOWED, r.cls))
      .map((r) => r.key)
      .sort();
    expect(marked).toEqual([...EXTERNAL_ROUTE_ALLOWLIST].sort());
  });

  it('does not affect an internal account on any route', () => {
    for (const r of routes) {
      expect(guard.canActivate(ctxFor({ user: STAFF, handler: r.handler, cls: r.cls }))).toBe(true);
    }
  });
});
