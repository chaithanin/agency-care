import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { RequestMethod } from '@nestjs/common';
import { AgencyController } from '../../src/agency/agency.controller';

/**
 * No route on /agencies may be answered by a parameterised route declared above it (2026-11-20).
 *
 * The /agency-approvals page said "Couldn't load the approval queue. Agency not found" from the
 * day it shipped (2026-10-26) until 2026-11-20: `@Get('approval-queue')` (added 2026-06-24) was
 * declared below `@Get(':id')`, so Nest handed 'approval-queue' to `get()` as an agency id and the
 * lookup 404'd.
 * The file already carried "MUST stay above @Get(':id')" on `options`, `picker` and `performance`,
 * and each of those has its own source-text test - but a comment and a per-route test only guard
 * the routes somebody remembered. This one guards every route on the controller, including the
 * next one added.
 *
 * It reads what Nest reads rather than the source text: the route decorators' metadata, walked in
 * `Object.getOwnPropertyNames(prototype)` order, which is declaration order and is the order
 * Nest's MetadataScanner registers routes with Express. Express then answers with the first match.
 */

const PATH = 'path';
const METHOD = 'method';

interface Route { handler: string; method: number; path: string }

function routesInRegistrationOrder(controller: { prototype: object }): Route[] {
  const proto = controller.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto)
    .filter((name) => name !== 'constructor' && typeof proto[name] === 'function')
    .map((name) => {
      const fn = proto[name] as object;
      const path = Reflect.getMetadata(PATH, fn) as string | string[] | undefined;
      const method = Reflect.getMetadata(METHOD, fn) as number | undefined;
      if (path === undefined || method === undefined) return null;
      // A bare @Get() has path '/'. Multiple paths on one handler are not used here; take the first.
      const p = (Array.isArray(path) ? path[0] : path).replace(/^\/+|\/+$/g, '');
      return { handler: name, method, path: p };
    })
    .filter((r): r is Route => r !== null);
}

/** Express (path-to-regexp 0.1) reads `:name` as exactly one non-empty segment without a slash. */
function matcher(path: string): RegExp {
  const body = path
    .split('/')
    .map((seg) => (seg.startsWith(':') ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')))
    .join('/');
  return new RegExp(`^${body}$`);
}

/** Every pair where an earlier route of the same method would answer a later one's own URL. */
function shadowed(routes: Route[]): string[] {
  const out: string[] = [];
  routes.forEach((later, i) => {
    for (const earlier of routes.slice(0, i)) {
      if (earlier.method !== later.method && earlier.method !== RequestMethod.ALL) continue;
      if (earlier.path === later.path) continue; // a duplicate is a different bug, and not this one
      if (matcher(earlier.path).test(later.path)) {
        out.push(`${RequestMethod[later.method]} ${later.path} (${later.handler}) is answered by ${earlier.path} (${earlier.handler})`);
      }
    }
  });
  return out;
}

const routes = routesInRegistrationOrder(AgencyController);
const find = (method: RequestMethod, path: string) =>
  routes.findIndex((r) => r.method === method && r.path === path);

describe('/agencies route order', () => {
  it('reads the controller - the routes this test is about are really there', () => {
    // If metadata could not be read, `shadowed([])` would pass on anything. Pin that it was.
    expect(routes.length).toBeGreaterThan(30);
    expect(find(RequestMethod.GET, ':id')).toBeGreaterThan(-1);
    expect(find(RequestMethod.GET, 'approval-queue')).toBeGreaterThan(-1);
  });

  it('no route is answered by a parameterised route declared above it', () => {
    expect(shadowed(routes)).toEqual([]);
  });

  it("approval-queue is registered before ':id' - the 2026-11-20 incident, by name", () => {
    expect(find(RequestMethod.GET, 'approval-queue')).toBeLessThan(find(RequestMethod.GET, ':id'));
  });

  it('the check itself fails on the order that broke production', () => {
    // A guard that cannot fail is not a guard. Put ':id' first, as it was, and it must object.
    const broken: Route[] = [
      { handler: 'get', method: RequestMethod.GET, path: ':id' },
      { handler: 'approvalQueue', method: RequestMethod.GET, path: 'approval-queue' },
    ];
    expect(shadowed(broken)).toEqual(['GET approval-queue (approvalQueue) is answered by :id (get)']);
    // ...and a param route cannot shadow a different method, or a longer path.
    expect(shadowed([
      { handler: 'get', method: RequestMethod.GET, path: ':id' },
      { handler: 'submit', method: RequestMethod.PATCH, path: 'staff/x' },
      { handler: 'timeline', method: RequestMethod.GET, path: ':id/timeline' },
    ])).toEqual([]);
  });

  it('the web page asks for the route the server declares', () => {
    const prefix = Reflect.getMetadata(PATH, AgencyController) as string;
    const client = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'api', 'agencyApproval.ts'), 'utf8');
    expect(client).toContain(`api.get<ApprovalRow[]>('/${prefix}/approval-queue'`);
  });
});
