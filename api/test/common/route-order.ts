import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';

/**
 * Which routes on a controller can never be reached, because a parameterised route of the same
 * method declared above them answers their URL first.
 *
 * Reads what Nest reads rather than the source text: the route decorators' metadata, walked in
 * `Object.getOwnPropertyNames(prototype)` order. That is declaration order, and it is the order
 * Nest's MetadataScanner registers routes with Express; Express answers with the first match.
 *
 * Two live examples, both 2026-11-20: `GET /agencies/approval-queue` was answered by `:id`, and
 * `GET /attachments/file/:id` by `:entity/:id`.
 */

const PATH = 'path';
const METHOD = 'method';

export interface Route { handler: string; method: number; path: string }

export function routesInRegistrationOrder(controller: { prototype: object }): Route[] {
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
export function shadowed(routes: Route[]): string[] {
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
