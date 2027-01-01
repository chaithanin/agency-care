import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import { Reflector } from '@nestjs/core';
import { ForbiddenException } from '@nestjs/common';
import { EXPORT_ONLY_KEY, ROLES_KEY, RolesGuard } from '../../src/auth/guards';
import { EXPORT_REFUSAL, EXPORT_ROLES, mayExport } from '../../src/common/export-access';
import { VisitRecordsController } from '../../src/office-visit/visit-records.controller';
import { AgencyActivityController } from '../../src/integrations/booking/agency-activity.controller';

/**
 * Exports, prints and downloads: Admin and Super admin accounts only (owner, 2027-01-01): "only admin
 * account can export files as those are super confidential". Their answers: Admin + Super admin only
 * (managers too are locked out), and exports + print + file downloads; files still open on screen.
 */

const SRC = join(__dirname, '../../src');
const as = (role: string, extra: Record<string, unknown> = {}) => ({ id: `u-${role}`, role, activeRole: role, ...extra });
const ALL_ROLES = ['super_admin', 'admin', 'manager', 'closer', 'sales', 'hr', 'marketing', 'staff', 'read_only', 'agency_user'];

describe('who may take data out', () => {
  it('Admin and Super admin only', () => {
    expect([...EXPORT_ROLES]).toEqual(['admin', 'super_admin']);
    expect(ALL_ROLES.filter((r) => mayExport(as(r)))).toEqual(['super_admin', 'admin']);
  });
  it('NEGATIVE: the role switcher does not count - a manager viewing as admin is still a manager', () => {
    expect(mayExport({ role: 'manager', activeRole: 'admin' } as any)).toBe(false);
    expect(mayExport({ role: 'admin', activeRole: 'sales' } as any)).toBe(true);
    expect(mayExport(null)).toBe(false);
    expect(mayExport({})).toBe(false);
  });
});

describe('@ExportOnly() in RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());
  function ctx(user: unknown, roles?: string[], exportOnly = true) {
    const handler = () => undefined;
    if (roles) Reflect.defineMetadata(ROLES_KEY, roles, handler);
    if (exportOnly) Reflect.defineMetadata(EXPORT_ONLY_KEY, true, handler);
    return {
      getHandler: () => handler,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => ({ user, method: 'GET', originalUrl: '/api/x/export', url: '/api/x/export' }) }),
    } as any;
  }
  const refused = (c: unknown) => { try { guard.canActivate(c as any); return null; } catch (e) { return e as Error; } };

  it('lets an Admin and a Super admin through', () => {
    expect(guard.canActivate(ctx(as('admin'), ['admin', 'manager']))).toBe(true);
    expect(guard.canActivate(ctx(as('super_admin'), ['manager']))).toBe(true);
    expect(guard.canActivate(ctx(as('admin')))).toBe(true);
  });
  it('NEGATIVE: everyone else is refused with the plain reason, even where the route\'s own roles let them in', () => {
    for (const role of ALL_ROLES.filter((r) => r !== 'admin' && r !== 'super_admin')) {
      const e = refused(ctx(as(role), ['admin', 'super_admin', 'manager', 'closer', 'sales', 'marketing', 'hr', 'staff']));
      expect(e).toBeInstanceOf(ForbiddenException);
      expect(e!.message).toBe(EXPORT_REFUSAL);
    }
  });
  it('NEGATIVE: no signed-in user is refused', () => {
    expect(refused(ctx(undefined))).toBeInstanceOf(ForbiddenException);
  });
  it('only narrows: an Admin still needs the route\'s own roles', () => {
    expect(refused(ctx(as('admin'), ['manager']))).toBeInstanceOf(ForbiddenException);
  });
  it('a route without it is as before', () => {
    expect(guard.canActivate(ctx(as('manager'), ['manager'], false))).toBe(true);
    expect(guard.canActivate(ctx(as('sales'), undefined, false))).toBe(true);
  });
});

// ── every route that builds a file, or hands over the rows a page turns into one ──────────────────
function controllers(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return controllers(p);
    return n.endsWith('.controller.ts') ? [p] : [];
  });
}
/** The decorators written just above (or on the same line as) a route, back to the previous member. */
function decoratorsOf(src: string, routeLine: number): string {
  const lines = src.split('\n');
  const out: string[] = [lines[routeLine]];
  for (let i = routeLine - 1; i >= 0; i -= 1) {
    const l = lines[i].trim();
    if (!l.startsWith('@') && !l.startsWith('//') && !l.startsWith('*') && !l.startsWith('/**') && !l.startsWith('*/')) break;
    out.push(lines[i]);
  }
  return out.join('\n');
}
function routesLike(test: RegExp): { file: string; route: string; decorators: string }[] {
  const out: { file: string; route: string; decorators: string }[] = [];
  for (const f of controllers(SRC)) {
    const src = readFileSync(f, 'utf8');
    src.split('\n').forEach((line, i) => {
      const m = /@(Get|Post)\('([^']*)'\)/.exec(line);
      if (m && test.test(m[2])) out.push({ file: relative(SRC, f).replace(/\\/g, '/'), route: m[2], decorators: decoratorsOf(src, i) });
    });
  }
  return out;
}

describe('the routes that make files carry the lock', () => {
  const EXPORTS: [string, string][] = [
    ['agency-location/agency-location.controller.ts', 'export'],
    ['calling/special-task.controller.ts', ':id/export'],
    ['events/sales.controller.ts', 'reports/compare'],
    ['events/sales.controller.ts', ':id/reports/attendance'],
    ['inbox/inbox.controller.ts', 'history/excel'],
    ['intelligence/intelligence.controller.ts', 'export'],
    ['inventory/materials-inventory.controller.ts', 'export'],
    ['material-requisition/staff.controller.ts', 'export.xlsx'],
    ['scheduling/scheduling.controller.ts', 'sale-plan/export'],
    ['seo-ranking/seo-ranking.controller.ts', 'weeks/:weekTo/excel'],
    ['social-center/social-center.controller.ts', 'batches/:id/export.xlsx'],
    // the rows a page turns into a CSV or a PDF
    ['pr/pr.controller.ts', 'export'],
    ['appointment/appointment.controller.ts', 'report-export'],
    ['appointment/appointment.controller.ts', 'appointment-export'],
  ];
  it('each of the export routes found on 2027-01-01', () => {
    const all = routesLike(/.*/);
    for (const [file, route] of EXPORTS) {
      const hit = all.filter((r) => r.file === file && r.route === route);
      expect({ file, route, found: hit.length }).toEqual({ file, route, found: 1 });
      expect({ file, route, locked: hit[0].decorators.includes('@ExportOnly()') }).toEqual({ file, route, locked: true });
    }
  });
  it('a new route named like an export is locked too', () => {
    const open = routesLike(/(^|[/.:-])(export|excel|xlsx|csv)([/.-]|$)/i).filter((r) => !r.decorators.includes('@ExportOnly()'));
    expect(open.map((r) => `${r.file} ${r.route}`)).toEqual([]);
  });
});

describe('a file that stays open to view, but not to save', () => {
  it('a visit photo: seeing it is as before; saving it is Admin only', async () => {
    const sent: { headers: Record<string, string>; body?: unknown }[] = [];
    const res = () => { const r: any = { headers: {} as Record<string, string> }; r.setHeader = (k: string, v: string) => { r.headers[k] = v; }; r.send = (b: unknown) => { sent.push({ headers: r.headers, body: b }); }; return r; };
    const visits = { photoBelongsToVisit: async () => ({ name: 'front.jpg' }) };
    const storage = { getPrivate: async () => ({ buffer: Buffer.from('x'), contentType: 'image/jpeg' }) };
    const c = new VisitRecordsController({} as any, visits as any, storage as any);
    await c.photo(as('manager') as any, 'v1', 'p/front.jpg', undefined, res());
    expect(sent.pop()!.headers['Content-Disposition']).toBe('inline');
    await expect(c.photo(as('manager') as any, 'v1', 'p/front.jpg', '1', res())).rejects.toThrow(EXPORT_REFUSAL);
    await expect(c.photo(as('sales') as any, 'v1', 'p/front.jpg', '1', res())).rejects.toThrow(EXPORT_REFUSAL);
    await c.photo(as('admin') as any, 'v1', 'p/front.jpg', '1', res());
    expect(sent.pop()!.headers['Content-Disposition']).toMatch(/^attachment; filename="front.jpg"/);
  });
  it('the agency activity month: on screen for its viewers; the CSV for Admin only', async () => {
    const activity = { monthly: async () => ({ rows: [] }), monthlyCsv: async () => ({ filename: 'a.csv', body: 'x' }) };
    const c = new AgencyActivityController(activity as any, {} as any);
    const res: any = { setHeader: () => undefined };
    expect(await c.monthly(as('manager') as any, res, '2027-01')).toEqual({ rows: [] });
    await expect(c.monthly(as('manager') as any, res, '2027-01', undefined, undefined, 'csv')).rejects.toThrow(EXPORT_REFUSAL);
    await expect(c.monthly(as('closer') as any, res, '2027-01', undefined, undefined, 'csv')).rejects.toThrow(EXPORT_REFUSAL);
    expect(await c.monthly(as('admin') as any, res, '2027-01', undefined, undefined, 'csv')).toBe('x');
  });
});
