import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { RequestMethod } from '@nestjs/common';
import { AttachmentsController } from '../../src/attachments/attachments.controller';
import { ATTACHABLE, isAttachable } from '../../src/attachments/attachments.rules';
import { routesInRegistrationOrder, shadowed } from '../common/route-order';

/**
 * Opening an attachment answered 400 `Files cannot be attached to "file"` (2026-10-02 to 2026-11-20).
 *
 * `@Get('file/:id')` (download) was declared below `@Get(':entity/:id')` (list), so
 * `GET /attachments/file/<id>` went to `list()` with entity "file", and `entityOf()` refused it.
 * Every Open button in the shared Attachments component - plans, tasks, expenses, bookings, leave
 * and the rest - hit this. Listing and uploading worked, which is why nobody saw it in a demo.
 */

const routes = routesInRegistrationOrder(AttachmentsController);
const find = (method: RequestMethod, path: string) =>
  routes.findIndex((r) => r.method === method && r.path === path);

describe('/attachments route order', () => {
  it('reads the controller - the routes this test is about are really there', () => {
    // If metadata could not be read, `shadowed([])` would pass on anything. Pin that it was.
    expect(find(RequestMethod.GET, ':entity/:id')).toBeGreaterThan(-1);
    expect(find(RequestMethod.GET, 'file/:id')).toBeGreaterThan(-1);
    expect(find(RequestMethod.GET, 'retention/overdue')).toBeGreaterThan(-1);
  });

  it('no route is answered by a parameterised route declared above it', () => {
    expect(shadowed(routes)).toEqual([]);
  });

  it("the download is registered before ':entity/:id' - the bug, by name", () => {
    expect(find(RequestMethod.GET, 'file/:id')).toBeLessThan(find(RequestMethod.GET, ':entity/:id'));
  });

  it('the check itself fails on the order that broke production', () => {
    // A guard that cannot fail is not a guard.
    expect(shadowed([
      { handler: 'list', method: RequestMethod.GET, path: ':entity/:id' },
      { handler: 'download', method: RequestMethod.GET, path: 'file/:id' },
    ])).toEqual(['GET file/:id (download) is answered by :entity/:id (list)']);
    // ...and not on a different method: there is no DELETE ':entity/:id' to shadow DELETE file/:id.
    expect(shadowed([
      { handler: 'list', method: RequestMethod.GET, path: ':entity/:id' },
      { handler: 'remove', method: RequestMethod.DELETE, path: 'file/:id' },
    ])).toEqual([]);
  });

  it('"file" can never be an entity name, so the two routes cannot be told apart by entity', () => {
    // If "file" were ever made attachable, list('file', id) and download(id) would mean two
    // things at one URL and the order above would silently decide which one wins.
    // Asked of the rule itself, not its source text: the word 'file' appears in that file for other
    // reasons, and a text match failed on correct code.
    expect(isAttachable('file')).toBe(false);
    expect((ATTACHABLE as readonly string[]).includes('file')).toBe(false);
  });

  it('the web component asks for the route the server declares', () => {
    const prefix = Reflect.getMetadata('path', AttachmentsController) as string;
    const web = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'Attachments.tsx'), 'utf8');
    expect(web).toContain(`api.get(\`/${prefix}/file/\${row.id}\``);
  });
});
