import * as fs from 'fs';
import * as path from 'path';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../../src/auth/guards';
import { AuditLogsController, auditEntityList } from '../../src/audit-logs/audit-logs.controller';
import { LeaveService } from '../../src/leave/leave.service';
import { AdvertisingService } from '../../src/advertising/advertising.service';
import {
  PAGE_RULES, agoText, bangkokDateTime, historyParams, linkOf, pageEntityOf, ruleFor,
} from '../../../web/src/utils/activityHistory';

/**
 * History on every page (owner, 2026-11-30).
 *
 * What he asked, on a screenshot of the Online Pipeline toolbar with a red box beside the
 * board/list/report/refresh/settings icons: "Please add here and in every page in the system -
 * history activities logs - there we can see the running list of all our staff activities/updates,
 * what activity they did last ... who edited information or added new information."
 *
 * What was wrong:
 *   - the history existed, but as an unlabelled clock icon in the top bar that he did not find;
 *   - it opened on the page's own records for 10 path prefixes only, so on Company Documents,
 *     Meetings, Help Requests, Approvals, Leave, PR, Expenses, Regulations, News and the rest it
 *     opened on "All activity";
 *   - it could not open on ONE record (the API had no `entityId` filter);
 *   - it showed at most 200 rows and then simply stopped offering more;
 *   - and Leave, PR, Expenses, Agency Requests (advertising and materials), Management tasks and
 *     custom approval requests wrote nothing to the audit log at all - a running list cannot show
 *     what was never written.
 *
 * What this proves:
 *   1. every route in App.tsx is either mapped to a record type or explicitly marked as having
 *      none - a new routed module without a decision fails here;
 *   2. the mapped entity strings are ones the server really writes;
 *   3. a record's own page opens on that record, via `entityId`, through the SAME guarded route
 *      (staff still refused, manager allowed);
 *   4. the labelled toolbar button is on the main working pages and keeps the same role gate;
 *   5. the modules that were silent now write audit rows.
 */
const web = (...p: string[]) => path.join(__dirname, '..', '..', '..', 'web', 'src', ...p);
const apiSrc = (...p: string[]) => path.join(__dirname, '..', '..', 'src', ...p);
const read = (p: string) => fs.readFileSync(p, 'utf8');

/** Every `path="..."` in App.tsx, with params filled in so a pathname can be matched. */
function routedPaths(): string[] {
  const app = read(web('App.tsx'));
  const paths = [...app.matchAll(/path="([^"]+)"/g)].map((m) => m[1]).filter((p) => p !== '*');
  return [...new Set(paths)].map((p) => p.replace(/:[A-Za-z]+/g, 'x1y2'));
}

/** Every string literal near an audit write in api/src - the universe of real entity names. */
function writtenEntityLiterals(): Set<string> {
  const out = new Set<string>();
  const walk = (dir: string) => {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (fs.statSync(p).isDirectory()) { walk(p); continue; }
      if (!p.endsWith('.ts') || p.endsWith('.spec.ts')) continue;
      const src = read(p);
      for (const m of src.matchAll(/export const [A-Z_]+_ENTITY = '([a-z_]+)'/g)) out.add(m[1]);
      for (const m of src.matchAll(/audit\w*\s*\??\.log\s*\(|auditLog\.create\s*\(|this\.(?:inbox\.)?log\(user, /g)) {
        const window = src.slice(m.index!, m.index! + 400);
        for (const lit of window.matchAll(/'([a-z][a-z_]*)'/g)) out.add(lit[1]);
      }
    }
  };
  walk(apiSrc());
  return out;
}

describe('1. every routed page has a decision', () => {
  const paths = routedPaths();

  it('App.tsx has the routes we expect to check (the parser works)', () => {
    expect(paths.length).toBeGreaterThan(150);
    expect(paths).toContain('/online-sale/pipeline');
    expect(paths).toContain('/management/tasks/x1y2');
  });

  it('every route matches a rule: a record type, or an explicit "none"', () => {
    const unmapped = paths.filter((p) => !ruleFor(p));
    expect(unmapped).toEqual([]);
  });

  it('a new routed module with no decision is caught (negative case)', () => {
    expect(ruleFor('/brand-new-module')).toBeUndefined();
    expect(ruleFor('/managementx')).toBeUndefined();
  });

  it('the modules the owner named open on their own records', () => {
    const on = (p: string) => pageEntityOf(p)?.entities ?? [];
    expect(on('/online-sale/pipeline')).toContain('deal');
    expect(on('/deals')).toContain('deal');
    expect(on('/agencies')).toContain('agency');
    expect(on('/online-sale')).toContain('customer_lead');
    expect(on('/customers')).toContain('customer_lead');
    expect(on('/management')).toEqual(['task']);
    expect(on('/management/tasks')).toEqual(['task']);
    expect(on('/management/documents')).toEqual(['company_document']);
    expect(on('/management/meetings')).toContain('meeting');
    expect(on('/help-requests')).toEqual(['help_request']);
    expect(on('/advertising')).toEqual(['advertising_request', 'material_request']);
    expect(on('/material-requests')).toEqual(['advertising_request', 'material_request']);
    expect(on('/approvals')).toEqual(expect.arrayContaining(['approval_request', 'leave_request', 'purchase_request', 'expense']));
    expect(on('/leave')).toEqual(['leave_request']);
    expect(on('/pr')).toEqual(['purchase_request']);
    expect(on('/expenses')).toEqual(['expense']);
    expect(on('/regulations')).toEqual(['regulation']);
    expect(on('/news')).toEqual(['announcement']);
    expect(on('/tasks')).toEqual(['task']);
    expect(on('/calendar')).toContain('appointment');
    expect(on('/appointments')).toEqual(['appointment']);
    expect(on('/visits')).toEqual(['visit_plan']);
    expect(on('/bookings')).toContain('booking');
  });

  it('a page with no record type of its own opens on All activity', () => {
    expect(pageEntityOf('/home')).toBeNull();
    expect(pageEntityOf('/reports')).toBeNull();
    expect(pageEntityOf('/')).toBeNull();
  });
});

describe('2. the map uses entity names the server really writes', () => {
  const written = writtenEntityLiterals();

  it('every mapped entity appears in an audit write', () => {
    const mapped = new Set(PAGE_RULES.flatMap((r) => [...r.entities, ...(r.record ?? [])]));
    const missing = [...mapped].filter((e) => !written.has(e));
    expect(missing).toEqual([]);
  });

  it('negative: an invented entity would be reported', () => {
    expect(written.has('no_such_entity_anywhere')).toBe(false);
  });
});

describe('3. a record page opens on that record, through the same guarded route', () => {
  it('record pages carry their id; list and create pages do not', () => {
    expect(pageEntityOf('/agencies/ag1')?.record).toEqual({ id: 'ag1', entities: ['agency', 'agency_onboarding', 'agency_matrix'] });
    expect(pageEntityOf('/agencies/ag1/form')?.record?.id).toBe('ag1');
    expect(pageEntityOf('/management/tasks/t1')?.record).toEqual({ id: 't1', entities: ['task'] });
    expect(pageEntityOf('/management/meetings/m1')?.record).toEqual({ id: 'm1', entities: ['meeting'] });
    expect(pageEntityOf('/pr/p1')?.record).toEqual({ id: 'p1', entities: ['purchase_request'] });
    expect(pageEntityOf('/pr/p1/edit')?.record?.id).toBe('p1');
    expect(pageEntityOf('/customers/c1')?.record?.id).toBe('c1');
    expect(pageEntityOf('/visits/v1')?.record?.id).toBe('v1');
    expect(pageEntityOf('/advertising/a1')?.record).toEqual({ id: 'a1', entities: ['advertising_request'] });
    expect(pageEntityOf('/material-requests/r1')?.record).toEqual({ id: 'r1', entities: ['material_request'] });
    // negatives
    expect(pageEntityOf('/pr/create')?.record).toBeNull();
    expect(pageEntityOf('/agency-care/promotions/create')?.record).toBeNull();
    expect(pageEntityOf('/agencies')?.record).toBeNull();
    expect(pageEntityOf('/management/tasks')?.record).toBeNull();
  });

  it('the drawer asks for the record, the page, or everything', () => {
    const page = pageEntityOf('/agencies/ag1');
    expect(historyParams({ scope: 'record', page, limit: 30, offset: 0 }))
      .toEqual({ limit: 30, offset: 0, entity: 'agency,agency_onboarding,agency_matrix', entityId: 'ag1' });
    expect(historyParams({ scope: 'page', page, limit: 30, offset: 30, userId: 'u1', search: ' Kate ' }))
      .toEqual({ limit: 30, offset: 30, entity: 'agency,agency_location,agency_onboarding,agency_matrix,agency_transfer,agency_promotion,agency_lead,agency_score,agency_sale_import,mango_commission_import', userId: 'u1', search: 'Kate' });
    const all = historyParams({ scope: 'all', page, limit: 30, offset: 60 });
    expect(all).toEqual({ limit: 30, offset: 60 });
    expect(all).not.toHaveProperty('entityId');
  });

  const calls: Array<{ where: Record<string, unknown>; skip: number; take: number }> = [];
  const prisma = {
    auditLog: {
      findMany: async (q: { where: Record<string, unknown>; skip: number; take: number }) => { calls.push(q); return []; },
      count: async () => 0,
    },
    task: { findMany: async () => [] }, // no private tasks (task-private.spec.ts)
  };
  const ctl = new AuditLogsController(prisma as never);
  const lastWhere = () => calls[calls.length - 1].where;

  it('`entityId` narrows to one record; absent, nothing is narrowed', async () => {
    await ctl.list('30', '0', undefined, undefined, 'agency', 'ag1');
    expect(lastWhere()).toMatchObject({ entity: 'agency', entityId: 'ag1' });
    await ctl.list('30', '0', undefined, undefined, 'agency');
    expect(lastWhere()).not.toHaveProperty('entityId');
    await ctl.list('30', '0', undefined, undefined, 'agency', '   ');
    expect(lastWhere()).not.toHaveProperty('entityId');
  });

  it('several entities become one IN filter; one stays a plain match', async () => {
    await ctl.list('30', '0', undefined, undefined, 'deal_payment_plan, deal_payment_schedule,');
    expect(lastWhere().entity).toEqual({ in: ['deal_payment_plan', 'deal_payment_schedule'] });
    await ctl.list('30', '0', undefined, undefined, 'deal');
    expect(lastWhere().entity).toBe('deal');
    expect(auditEntityList(undefined)).toEqual([]);
    expect(auditEntityList(Array.from({ length: 60 }, (_, i) => `e${i}`).join(','))).toHaveLength(40);
  });

  it('Load more pages by offset; the cap per call is unchanged', async () => {
    await ctl.list('30', '60', undefined, undefined, 'deal');
    expect(calls[calls.length - 1]).toMatchObject({ skip: 60, take: 30 });
    await ctl.list('9999', '0');
    expect(calls[calls.length - 1].take).toBe(200);
  });

  const guard = (role: string) => {
    const ctx = {
      getHandler: () => AuditLogsController.prototype.list,
      getClass: () => AuditLogsController,
      switchToHttp: () => ({ getRequest: () => ({ method: 'GET', originalUrl: '/api/audit-logs?entityId=ag1', user: { role } }) }),
    } as never;
    return () => new RolesGuard(new Reflector()).canActivate(ctx);
  };

  it('the role gate is unchanged: staff are refused, a manager is let in', () => {
    expect(guard('sales')).toThrow(ForbiddenException);
    expect(guard('closer')).toThrow(ForbiddenException);
    expect(guard('manager')()).toBe(true);
    expect(guard('admin')()).toBe(true);
    const ctlSrc = read(apiSrc('audit-logs', 'audit-logs.controller.ts'));
    expect(ctlSrc).toMatch(/@Get\(\)\s*@Roles\('manager', 'super_admin', 'admin'\)/);
    // still the only route on the controller
    expect(ctlSrc.match(/@(Get|Post|Patch|Put|Delete)\(/g)).toEqual(['@Get(']);
  });
});

describe('4. the labelled Activities button on the working pages', () => {
  const drawer = read(web('components', 'ActivityHistoryDrawer.tsx'));

  it('is labelled, icon-only on a phone, and gated exactly like the audit route', () => {
    expect(drawer).toMatch(/export function PageHistoryButton\(\)/);
    // "History" until 2027-01-02, when the window also lists who opened the page: "Activities"
    expect(drawer).toMatch(/startIcon=\{<HistoryRoundedIcon \/>\}[\s\S]{0,200}Activities\s*<\/Button>/);
    expect(drawer).toMatch(/narrow \? \(\s*<Tooltip title="Activities/);
    expect(drawer).toMatch(/AUDIT_ROLES = \['manager', 'super_admin', 'admin'\] as const;/);
    // both Activities buttons refuse everybody else before rendering anything (the To me button
    // beside the page's one is everybody's: test/to-me/to-me-web.spec.ts)
    expect(drawer.match(/if \(!can\(user, AUDIT_ROLES\)\) return null;/g)).toHaveLength(2);
  });

  it('the top-bar icon stays, so every other page keeps a way in', () => {
    expect(read(web('components', 'Layout.tsx'))).toContain('<ActivityHistoryButton />');
  });

  it('the drawer shows who, what, when in Bangkok, filters by person and text, and pages', () => {
    // every account, former staff included and marked (2026-12-08); GET /users is open to the
    // drawer's roles, `/users/options` lists the active only
    expect(drawer).toContain("api.get<Account[]>('/users')");
    expect(drawer).toContain('`${o.name} (former)`');
    expect(drawer).toMatch(/label="Person"/);
    expect(drawer).toMatch(/label="Search"/);
    expect(drawer).toMatch(/Load more/);
    expect(drawer).toMatch(/paramsAt\(rows\.length\)/);
    expect(drawer).toMatch(/bangkokDateTime\(r\.createdAt\)/);
    expect(bangkokDateTime('2026-11-30T07:05:00Z')).toBe('30 Nov 2026, 14:05');
    expect(agoText('2026-11-30T07:00:00Z', new Date('2026-11-30T07:05:30Z'))).toBe('5 min ago');
    expect(agoText('2026-11-28T07:00:00Z', new Date('2026-11-30T07:00:00Z'))).toBe('2 d ago');
  });

  const PAGES: Array<[string, string[]]> = [
    ['Leads + Online Pipeline', ['pages', 'DealsPage.tsx']],
    ['Agencies', ['pages', 'AgencyHub.tsx']],
    ['Agency list (sales)', ['pages', 'SalesAgencyListPage.tsx']],
    ['Agency profile', ['pages', 'AgencyDetailPage.tsx']],
    ['Online Leads', ['pages', 'online-sale', 'OnlineLeadsPage.tsx']],
    ['Customers', ['pages', 'CustomerManagementPage.tsx']],
    ['Customer profile', ['pages', 'CustomerDetailPage.tsx']],
    ['Management, tasks, task detail, documents, meetings, team', ['pages', 'management', 'MgmtNav.tsx']],
    ['Help Requests', ['pages', 'HelpRequestsPage.tsx']],
    ['Agency Requests', ['pages', 'AgencyRequestsPage.tsx']],
    ['Approvals', ['pages', 'ApprovalCenterPage.tsx']],
    ['Leave', ['pages', 'LeavePage.tsx']],
    ['PR Tracking', ['pages', 'PrPage.tsx']],
    ['PR detail', ['pages', 'PrDetailPage.tsx']],
    ['Expenses', ['pages', 'ExpensePage.tsx']],
    ['Rules & Regulations', ['pages', 'RegulationsPage.tsx']],
    ['Company News', ['pages', 'NewsFeedPage.tsx']],
    ['Tasks & Reminders', ['pages', 'TasksPage.tsx']],
    ['Calendar', ['pages', 'CalendarPage.tsx']],
    ['Calendar (appointments)', ['pages', 'AppointmentPage.tsx']],
    ['Visits', ['pages', 'VisitsPage.tsx']],
    ['Visit detail', ['pages', 'VisitDetailPage.tsx']],
    ['Bookings', ['pages', 'BookingHubPage.tsx']],
  ];

  it.each(PAGES)('%s has the History button in its toolbar', (_name, rel) => {
    const src = read(web(...rel));
    expect(src).toMatch(/import \{ PageHistoryButton \} from '(\.\.\/)+components\/ActivityHistoryDrawer';/);
    expect(src).toContain('<PageHistoryButton />');
  });

  it('on the Leads board it sits just left of the view / report / refresh / settings icons', () => {
    const deals = read(web('pages', 'DealsPage.tsx'));
    expect(deals).toMatch(/<PageHistoryButton \/>\s*<ToggleButtonGroup size="small" exclusive value=\{view\}/);
  });

  it('the management pages get it from the shared nav they all render', () => {
    for (const f of ['ManagementDashboard.tsx', 'ManagementTasks.tsx', 'TaskDetailPage.tsx', 'DocumentsPage.tsx', 'MeetingsPage.tsx', 'MeetingDetailPage.tsx']) {
      expect(read(web('pages', 'management', f))).toContain('<MgmtNav />');
    }
  });

  it('the Agencies hub passes it through the hub toolbar, other hubs are unchanged', () => {
    expect(read(web('pages', 'AgencyHub.tsx'))).toContain('actions={<PageHistoryButton />}');
    const hub = read(web('components', 'HubTabs.tsx'));
    expect(hub).toMatch(/actions \? \(/);
    expect(hub).toMatch(/\) : sections\}/);
  });

  it('entries link to the record where a screen exists', () => {
    expect(linkOf('task', 't1')).toBe('/management/tasks/t1');
    expect(linkOf('purchase_request', 'p1')).toBe('/pr/p1');
    expect(linkOf('meeting', 'm1')).toBe('/management/meetings/m1');
    expect(linkOf('advertising_request', 'a1')).toBe('/advertising/a1');
    expect(linkOf('material_request', 'r1')).toBe('/material-requests/r1');
    expect(linkOf('company_document', 'd1')).toBe('/management/documents');
    expect(linkOf('leave_request', 'l1')).toBe('/leave');
    expect(linkOf('deal', 'd1')).toBe('/deals?open=d1');
    expect(linkOf('zoho_sync', 'z1')).toBeNull();
    expect(linkOf('task', null)).toBeNull();
  });
});

describe('5. the modules that were silent now write to the audit log', () => {
  const logs: unknown[][] = [];
  const audit = { log: async (...a: unknown[]) => { logs.push(a); } };

  it('Leave: asked, approved, rejected and cancelled are all recorded, by the person who did it', async () => {
    const row = { id: 'l1', status: 'pending', employeeId: 'e1', leaveType: 'sick', days: 1, employee: { name: 'Kate' } };
    const db = {
      leaveRequest: {
        create: async () => row, findUnique: async () => ({ ...row }), update: async () => row,
      },
    };
    const svc = new LeaveService(db as never, audit as never);
    logs.length = 0;
    await svc.create('e1', { leaveType: 'sick', startDate: '2026-11-30', endDate: '2026-11-30', days: 1 }, 'u-kate');
    // the person deciding, with their role - the leave's rule grades it (owner, 2026-12-01)
    const boss = { id: 'u-boss', role: 'manager' };
    await svc.approve('l1', boss);
    await svc.reject('l1', boss, 'busy week');
    await svc.cancel('l1', 'e1', 'u-kate');
    expect(logs.map((l) => [l[0], l[1], l[2], l[3]])).toEqual([
      ['u-kate', 'create', 'leave_request', 'l1'],
      ['u-boss', 'approve', 'leave_request', 'l1'],
      ['u-boss', 'update', 'leave_request', 'l1'],
      ['u-kate', 'update', 'leave_request', 'l1'],
    ]);
    expect(logs[2][4]).toMatchObject({ reason: 'busy week' });
  });

  it('Leave without the audit service (old positional tests) still works and logs nothing', async () => {
    const db = { leaveRequest: { create: async () => ({ id: 'l2', employee: null }) } };
    logs.length = 0;
    await expect(new LeaveService(db as never).create('e1', { leaveType: 'sick', startDate: '2026-11-30', endDate: '2026-11-30', days: 1 })).resolves.toMatchObject({ id: 'l2' });
    expect(logs).toEqual([]);
  });

  it('Agency Requests (advertising): a new request is recorded with its number', async () => {
    const db = {
      advertisingRequest: { count: async () => 0, create: async ({ data }: { data: { requestNo: string } }) => ({ id: 'ad1', requestNo: data.requestNo }) },
    };
    const svc = new AdvertisingService(db as never, {} as never, audit as never);
    logs.length = 0;
    await svc.create({ id: 'u1' } as never, { agencyId: 'ag1' });
    expect(logs).toHaveLength(1);
    expect(logs[0].slice(0, 4)).toEqual(['u1', 'create', 'advertising_request', 'ad1']);
    expect((logs[0][4] as { requestNo: string }).requestNo).toMatch(/^AD-\d{8}-01$/);
  });

  it.each([
    ['pr/pr.service.ts', "'purchase_request'"],
    ['expenses/expenses.service.ts', "'expense'"],
    ['material-request/material-request.service.ts', "'material_request'"],
    ['management/management.service.ts', "'task'"],
  ])('%s writes %s audit rows, optionally injected and fire-and-forget', (file, entity) => {
    const src = read(apiSrc(...file.split('/')));
    expect(src).toMatch(/@Optional\(\) private (readonly )?audit\?: AuditService/);
    expect(src).toContain(`void this.audit?.log(`);
    expect(src).toContain(entity);
  });

  it('approval requests are audited where they now live - the request service (#469), on create and on decide', () => {
    // #469 moved create/decide out of the controller so the Management task and the Approval Center
    // are one decision; the audit rows moved with them (AuditService is a required injection there).
    const src = read(apiSrc('approvals', 'approval-request.service.ts'));
    expect(src).toMatch(/this\.audit\.log\(user\.id, 'create', 'approval_request', created\.id/);
    expect(src).toMatch(/this\.audit\.log\(actor\.id, 'update', 'approval_request', id/);
    expect(read(apiSrc('approvals', 'approvals.controller.ts'))).toContain('this.requests.decide(');
  });

  it('the expense receipt path (private storage) is never written into an audit row', () => {
    const src = read(apiSrc('expenses', 'expenses.service.ts'));
    const block = src.slice(src.indexOf('async attachReceipt('), src.indexOf('async receiptPathOf('));
    expect(block).toMatch(/this\.audited\(actor, 'update', id, updated, \{ note: 'receipt attached' \}\)/);
    expect(block).not.toMatch(/audited\([^)]*path/);
  });

  it('a task comment records that it was written, never its words', () => {
    const src = read(apiSrc('management', 'management.service.ts'));
    expect(src).toMatch(/this\.audited\(user, 'update', t, \{ note: opts\.reminder \? 'sent a reminder' : 'commented' \}\)/);
    expect(src).not.toMatch(/audited\([^)]*\btext\b/);
  });
});
