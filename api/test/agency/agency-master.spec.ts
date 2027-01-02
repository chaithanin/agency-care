import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AgencyService } from '../../src/agency/agency.service';
import { AgencyController } from '../../src/agency/agency.controller';
import { AssignmentService } from '../../src/assignment/assignment.service';
import { ROLES_KEY } from '../../src/auth/guards';
import {
  SALE_DATE_BASIS, dealProjectName, masterFigures, personKey, saleDateOf, staffSalesOf, wonDealFigures,
  type WonDealRow,
} from '../../src/agency/agency-master.rules';
import { agencyLinks, mapUrlOf, toUrl } from '../../../web/src/utils/agencyLinks';
import { staffSalesSummary, type StaffSalesAnswer } from '../../../web/src/utils/agencyStaffSales';

/**
 * The Master Agency list and the agency's own page (owner, 2026-12-10).
 *
 *  - "how many units they sold for us, what is the last sales, which projects, how many time we
 *    visited them, call them, they bring us customer" - the list's figures, which must be the
 *    page's figures, counted in a fixed number of queries.
 *  - "add also the staff of agency contacts ... see which units him sold with us" - put to a person
 *    only when a deal names them; "Not recorded" otherwise.
 *  - "this data base is only for admin user" - the list, its figures, import and export.
 *  - the Agency Details card's links, which are typed text turned into hrefs.
 *  - "unassigned" on the list while the profile named a seller.
 */

type Row = Record<string, any>;

/** Applies a Prisma `where` to plain rows - the subset these queries use. */
function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'OR') return (cond as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return (cond as Row[]).every((w) => matches(row, w));
    // SQL NOT: never true on a NULL column (common/activity-label keyedAsWhere, 2026-12-27)
    if (k === 'NOT' && cond && !Array.isArray(cond) && Object.keys(cond as Row).length === 1 && !['OR', 'AND', 'NOT'].includes(Object.keys(cond as Row)[0])) {
      const [f] = Object.keys(cond as Row);
      return row[f] !== null && row[f] !== undefined && !matches(row, cond as Row);
    }
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
    if (typeof cond === 'object') {
      // `equals`, case-insensitive when asked (keyedAsWhere, 2026-12-27)
      if ('equals' in (cond as Row)) { const c = cond as Row; return v !== null && v !== undefined && (c.mode === 'insensitive' ? String(v).toLowerCase() === String(c.equals).toLowerCase() : v === c.equals); }
      if ('in' in cond) return (cond.in as unknown[]).includes(v);
      if ('isNot' in cond) return (v ?? null) !== cond.isNot;
      if ('notIn' in cond) return v !== null && v !== undefined && !(cond.notIn as unknown[]).includes(v);
      if ('not' in cond) return v !== null && v !== undefined && v !== cond.not;
      return matches(v ?? {}, cond);
    }
    return v === cond;
  });
}

function fakeDb(tables: Record<string, Row[]>) {
  const model = (name: string) => {
    const rows = () => tables[name] ?? [];
    return {
      findMany: jest.fn(async (q: Row = {}) => rows().filter((r) => matches(r, q.where))),
      findFirst: jest.fn(async (q: Row = {}) => rows().find((r) => matches(r, q.where)) ?? null),
      findUnique: jest.fn(async (q: Row = {}) => rows().find((r) => matches(r, q.where)) ?? null),
      count: jest.fn(async (q: Row = {}) => rows().filter((r) => matches(r, q.where)).length),
      aggregate: jest.fn(async () => ({ _sum: { amount: null } })),
      groupBy: jest.fn(async (q: Row) => {
        const out = new Map<string, Row>();
        for (const r of rows().filter((x) => matches(x, q.where))) {
          const key = (q.by as string[]).map((k) => String(r[k])).join('|');
          const g = out.get(key) ?? { ...Object.fromEntries((q.by as string[]).map((k) => [k, r[k] ?? null])), _count: { _all: 0 }, _max: {} };
          g._count._all++;
          for (const k of Object.keys(q._max ?? {})) if (r[k] != null && (g._max[k] == null || r[k] > g._max[k])) g._max[k] = r[k];
          out.set(key, g);
        }
        return [...out.values()];
      }),
    };
  };
  const cache = new Map<string, ReturnType<typeof model>>();
  return new Proxy({}, {
    get: (_t, name: string) => {
      if (!cache.has(name)) cache.set(name, model(name));
      return cache.get(name);
    },
  }) as any;
}

const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as never;

function service(db: unknown) {
  const svc = new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  (svc as unknown as { assertAgencyAccess: () => Promise<void> }).assertAgencyAccess = async () => undefined;
  return svc;
}

const STAGES = [
  { key: 'completed', isWon: true, isLost: false },
  { key: 'cancelled', isWon: false, isLost: true },
  { key: 'booking', isWon: false, isLost: false },
];
const deal = (id: string, agencyId: string, status: string, over: Row = {}): Row => ({
  id, agencyId, deletedAt: null, status, unitCount: 1, sellingPrice: 1_000_000, discount: 0, projectName: null,
  projectId: null, unit: null, soldAt: null, contractDate: null, bookingDate: null, agencyStaffId: null, agentName: null,
  dealType: 'sale', rentMonthly: null, rentMonths: null, ...over,
});
const plan = (id: string, agencyId: string, status: string, workflowTemplate: string | null, planDate = '2026-11-02'): Row => ({
  id, agencyId, status, workflowTemplate, planDate: new Date(planDate), report: null, checkin: null, communicationType: null,
});

/** Two agencies with something of everything, a third with nothing, and the controls. */
function world() {
  return fakeDb({
    dealStage: STAGES,
    agency: [{ id: 'ag1' }, { id: 'ag2' }, { id: 'ag3' }],
    // Booking keeps only the project's id; the name is looked up (one query for all of them).
    project: [{ id: 'pj-sky', name: 'Sky Tower' }],
    booking: [
      deal('w1', 'ag1', 'completed', { projectId: 'pj-sky', unit: 'A-1203', soldAt: new Date('2026-11-30T18:00:00Z'), unitCount: 2 }),
      deal('w2', 'ag1', 'completed', { projectName: 'Other Villa', contractDate: new Date('2026-10-01'), sellingPrice: 3_000_000, discount: 100_000 }),
      deal('w3', 'ag1', 'completed', { dealType: 'rental', rentMonthly: 30_000, rentMonths: 12, bookingDate: new Date('2026-09-01') }),
      deal('w-del', 'ag1', 'completed', { deletedAt: new Date('2026-11-01'), soldAt: new Date('2026-12-05T03:00:00Z') }), // control
      deal('o1', 'ag1', 'booking', { soldAt: new Date('2026-12-06T03:00:00Z') }),                                       // control: open
      deal('l1', 'ag1', 'cancelled', { soldAt: new Date('2026-12-07T03:00:00Z') }),                                     // control: lost
      deal('w4', 'ag2', 'completed', {}),                                                                                // won, undated
    ],
    visitPlan: [
      plan('p1', 'ag1', 'done', 'routine_visit', '2026-11-20'),
      plan('p2', 'ag1', 'done', null, '2026-11-25'),
      plan('p3', 'ag1', 'done', 'call_appointment'),
      plan('p4', 'ag1', 'pending', 'routine_visit', '2026-12-01'), // control: not made
      plan('p5', 'ag2', 'done', 'call_appointment'),
      plan('p6', 'ag2', 'done', 'old_customer'),                    // report-only: neither a visit nor a call
    ],
    callHistory: [
      { id: 'k1', agencyId: 'ag1', direction: 'outbound', status: 'completed', durationSec: 40 },
      { id: 'k2', agencyId: 'ag2', direction: 'outbound', status: 'completed', durationSec: null },
      { id: 'k-in', agencyId: 'ag1', direction: 'inbound', status: 'completed', durationSec: 40 }, // control
      { id: 'k-ring', agencyId: 'ag2', direction: 'outbound', status: 'completed', durationSec: 0 }, // control
      { id: 'k-none', agencyId: null, direction: 'outbound', status: 'completed', durationSec: 40 }, // control
    ],
    officeVisit: [
      { id: 'ov1', agencyId: 'ag1', deletedAt: null, appointmentId: 'a-gallery' },
      { id: 'ov2', agencyId: 'ag1', deletedAt: null, appointmentId: null },
      { id: 'ov-del', agencyId: 'ag1', deletedAt: new Date('2026-11-02'), appointmentId: null }, // control
    ],
    appointment: [
      { id: 'a-gallery', agencyId: 'ag1', deletedAt: null, status: 'checked_in' }, // has its own office visit: once
      { id: 'a-legacy', agencyId: 'ag1', deletedAt: null, status: 'completed' },
      { id: 'a-pending', agencyId: 'ag1', deletedAt: null, status: 'pending' },  // control
      { id: 'a-2', agencyId: 'ag2', deletedAt: null, status: 'completed' },
    ],
    customerLead: [
      { id: 'c1', agencyId: 'ag1' }, { id: 'c2', agencyId: 'ag1' }, { id: 'c3', agencyId: 'ag2' }, { id: 'c-none', agencyId: null },
    ],
    auditLog: [],
  });
}

describe('the Master Agency list counts what the agency page counts', () => {
  it('every figure of every agency equals its own page', async () => {
    const db = world();
    const svc = service(db);
    const list: any = await svc.masterStats();
    for (const id of ['ag1', 'ag2']) {
      const page: any = await svc.relationship(MGR, id);
      const row = list.agencies[id];
      expect({
        unitsSold: row.unitsSold, salesValue: row.salesValue, rentalValue: row.rentalValue, projects: row.projects,
        lastSale: row.lastSale, visitsWeMade: row.visitsWeMade, callsWeMade: row.callsWeMade,
        theyVisitedUs: row.theyVisitedUs, customersBrought: row.customersBrought,
      }).toEqual({
        unitsSold: page.unitsSold, salesValue: page.salesValue, rentalValue: page.rentalValue, projects: page.projects,
        lastSale: page.lastSale, visitsWeMade: page.visitsWeMade, callsWeMade: page.callsWeMade,
        theyVisitedUs: page.theyVisitedUs, customersBrought: page.customersBrought,
      });
    }
  });

  it('the figures themselves: won deals only, the latest dated sale, visits apart from calls', async () => {
    const list: any = await service(world()).masterStats();
    const ag1 = list.agencies.ag1;
    expect(ag1.unitsSold).toBe(4);                 // 2 + 1 + 1 (rental); deleted, open and lost are not sales
    expect(ag1.salesValue).toBe(3_900_000);        // 1m + (3m - 100k); the rental is not added
    expect(ag1.rentalValue).toBe(360_000);
    expect(ag1.projects).toEqual(['Sky Tower', 'Other Villa']); // the linked project counts, not only "Other"
    expect(ag1.lastSale).toEqual({ date: '2026-12-01', basis: 'sold', project: 'Sky Tower', unit: 'A-1203' }); // Bangkok day
    expect(ag1.visitsWeMade).toBe(2);
    expect(ag1.lastVisitWeMade).toBe('2026-11-25');
    expect(ag1.callsWeMade).toBe(2);               // 1 Call / Text + 1 connected outgoing call
    expect(ag1.theyVisitedUs).toBe(3);             // 2 office visits + the legacy appointment
    expect(ag1.customersBrought).toBe(2);
    const ag2 = list.agencies.ag2;
    expect(ag2.unitsSold).toBe(1);
    expect(ag2.lastSale).toBeNull();               // won, but no date was ever recorded: not guessed
    expect(ag2.undatedWon).toBe(1);
    expect(ag2.visitsWeMade).toBe(0);              // a report-only type is not a visit
    expect(ag2.callsWeMade).toBe(2);
    expect(list.agencies.ag3).toBeUndefined();     // nothing to show: left out, read as zeros
    expect(list.basis.saleDate).toBe(SALE_DATE_BASIS);
  });

  it('is counted in a fixed number of queries, however many agencies there are', async () => {
    const calls = (db: any) => ['booking', 'visitPlan', 'callHistory', 'officeVisit', 'appointment', 'customerLead', 'dealStage', 'agency', 'project', 'agencyActivityMark']
      .reduce((n, m) => n + Object.values(db[m]).reduce((k: number, fn: any) => k + fn.mock.calls.length, 0), 0);
    const small = world();
    await service(small).masterStats();
    const big = fakeDb({
      dealStage: STAGES,
      project: Array.from({ length: 40 }, (_, i) => ({ id: `pj${i}`, name: `Project ${i}` })),
      booking: Array.from({ length: 40 }, (_, i) => deal(`w${i}`, `ag${i}`, 'completed', { projectId: `pj${i}` })),
      customerLead: Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, agencyId: `ag${i}` })),
    });
    const r: any = await service(big).masterStats();
    expect(Object.keys(r.agencies)).toHaveLength(40);
    expect(r.agencies.ag7.projects).toEqual(['Project 7']);
    expect(calls(big)).toBe(calls(small));
    // ten until 2026-12-12; the last visit / call / text read the worked plans by kind and the Matrix ticks
    expect(calls(big)).toBe(12);
    expect(big.agency.findUnique.mock.calls).toHaveLength(0);
  });
});

describe('the rules behind the figures', () => {
  it('a sale is dated by Create Sold Deal, else the contract, else the booking - never by guess', () => {
    expect(saleDateOf({ soldAt: new Date('2026-11-30T17:30:00Z'), contractDate: new Date('2026-01-01') }))
      .toEqual({ date: '2026-12-01', basis: 'sold' });
    expect(saleDateOf({ contractDate: new Date('2026-10-01'), bookingDate: new Date('2026-09-01') }))
      .toEqual({ date: '2026-10-01', basis: 'contract' });
    expect(saleDateOf({ bookingDate: '2026-09-01' })).toEqual({ date: '2026-09-01', basis: 'booking' });
    expect(saleDateOf({})).toBeNull();
  });

  // owner, 2026-12-24: won deals dragged or synced to Won with none of the three dates are dated by
  // the day they were marked won, so a period can place them
  it('a won deal with no other date is dated by the day it was marked won (Bangkok day)', () => {
    expect(saleDateOf({ stageChangedAt: new Date('2026-12-09T18:00:00Z') })).toEqual({ date: '2026-12-10', basis: 'won' });
    expect(saleDateOf({ stageChangedAt: '2026-11-02T03:00:00.000Z' })).toEqual({ date: '2026-11-02', basis: 'won' });
    // the recorded dates still come first
    expect(saleDateOf({ bookingDate: '2026-09-01', stageChangedAt: new Date('2026-12-09T03:00:00Z') }))
      .toEqual({ date: '2026-09-01', basis: 'booking' });
    expect(saleDateOf({ stageChangedAt: 'not a date' })).toBeNull();
    expect(wonDealFigures([{ stageChangedAt: new Date('2026-12-09T03:00:00Z'), unit: 'A-1' }]).undatedWon).toBe(0);
  });

  it('every won-deal read selects the day it was marked won', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'src', 'agency', 'agency.service.ts'), 'utf8') as string;
    const select = src.slice(src.indexOf('const WON_DEAL_SELECT = {'), src.indexOf('} satisfies Prisma.BookingSelect;'));
    expect(select).toContain('stageChangedAt: true');
  });

  it('the project is the linked one, else the one typed; blank is no project', () => {
    expect(dealProjectName({ project: { name: 'Sky Tower' }, projectName: 'typed' })).toBe('Sky Tower');
    expect(dealProjectName({ project: null, projectName: ' Other Villa ' })).toBe('Other Villa');
    expect(dealProjectName({ project: { name: ' ' }, projectName: '' })).toBeNull();
  });

  it('a deal with no unit count is one unit; undated won deals are counted but never the last sale', () => {
    const f = wonDealFigures([
      { unitCount: null, sellingPrice: 100 },
      { unitCount: 3, sellingPrice: 200, bookingDate: '2026-01-05', unit: ' B-1 ' },
    ] as WonDealRow[]);
    expect(f.unitsSold).toBe(4);
    expect(f.undatedWon).toBe(1);
    expect(f.lastSale).toEqual({ date: '2026-01-05', basis: 'booking', project: null, unit: 'B-1' });
  });

  it('one agency with no rows of its own reads as zeros', () => {
    const empty = new Map();
    const f = masterFigures('x', {
      wonDeals: empty, visitsWeMade: empty, lastVisitWeMade: empty, callTextActivities: empty, phoneCalls: empty,
      officeVisits: empty, attendedAppointments: empty, appointmentIdsWithOfficeVisit: new Set(), customersBrought: empty,
    });
    expect([f.unitsSold, f.visitsWeMade, f.callsWeMade, f.theyVisitedUs, f.customersBrought]).toEqual([0, 0, 0, 0, 0]);
    expect(f.lastSale).toBeNull();
  });
});

describe('which units each of the agency\'s people sold', () => {
  const staff = [
    { id: 's-nok', name: 'Khun Nok Saetang' },
    { id: 's-tom', name: 'Tom' },
    { id: 's-tom2', name: 'tom' },          // two people called Tom
    { id: 's-new', name: 'Nobody Yet' },
  ];
  const won = [
    { agencyStaffId: 's-new', agentName: 'Nok Saetang', unitCount: 1, project: { name: 'Sky' }, unit: 'A1', soldAt: new Date('2026-11-01T03:00:00Z') },
    { agencyStaffId: null, agentName: 'nok  saetang', unitCount: 2, projectName: 'Villa', contractDate: new Date('2026-10-01') },
    { agencyStaffId: null, agentName: 'Tom', unitCount: 1 },
    { agencyStaffId: null, agentName: 'Somchai', unitCount: 2 },
    { agencyStaffId: null, agentName: null, unitCount: 1 },
  ] as WonDealRow[];

  it('a linked deal belongs to the person picked, whatever name was typed', () => {
    const r = staffSalesOf(staff, won);
    expect(r.byStaff['s-new'].units).toBe(1);
    expect(r.byStaff['s-new'].basis).toBe('linked');
    expect(r.byStaff['s-new'].items).toEqual([{ project: 'Sky', unit: 'A1', units: 1, date: '2026-11-01', basis: 'linked' }]);
  });

  it('a typed name matches one person, ignoring case, spacing and a title', () => {
    expect(personKey('Khun Nok  Saetang')).toBe('nok saetang');
    expect(personKey('K. Nok')).toBe('nok');
    const r = staffSalesOf(staff, won);
    expect(r.byStaff['s-nok'].units).toBe(2);
    expect(r.byStaff['s-nok'].basis).toBe('name');
    expect(r.byStaff['s-nok'].projects).toEqual(['Villa']);
  });

  it('a name two people share goes to neither; a name nobody has is listed apart; no name goes nowhere', () => {
    const r = staffSalesOf(staff, won);
    expect(r.byStaff['s-tom'].deals).toBe(0);
    expect(r.byStaff['s-tom2'].deals).toBe(0);
    expect(r.unmatched).toEqual([{ name: 'Somchai', units: 2, deals: 1 }]);
  });

  it('the page says "Not recorded" for a person no deal names, never 0 units', () => {
    const r = staffSalesOf(staff, won);
    const ans: StaffSalesAnswer = { recorded: true, byStaff: r.byStaff as never, unmatched: r.unmatched, basis: '' };
    expect(staffSalesSummary(ans, 's-tom')).toEqual({ recorded: false, text: 'Units sold: Not recorded', lines: [] });
    expect(staffSalesSummary(ans, 's-nok')?.text).toBe('2 units sold with us (matched by name)');
    expect(staffSalesSummary(ans, 's-new')?.lines).toEqual(['Sky · unit A1 · 2026-11-01']);
    expect(staffSalesSummary(null, 's-nok')).toBeNull(); // not loaded: say nothing
  });

  it('the endpoint asks the agency-access rule first', async () => {
    const svc = new AgencyService(world() as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    (svc as any).assertAgencyAccess = jest.fn(async () => { throw new Error('You do not look after this agency'); });
    await expect(svc.staffSales(MGR, 'ag1')).rejects.toThrow('You do not look after this agency');
  });
});

describe('the Master Agency list is management\'s', () => {
  const roles = (handler: keyof AgencyController) =>
    Reflect.getMetadata(ROLES_KEY, (AgencyController.prototype as any)[handler]);

  it('its figures and its import answer managers and admins only', () => {
    expect(roles('masterStats')).toEqual(['manager', 'super_admin', 'admin']);
    expect(roles('bulkImport')).toEqual(['manager', 'super_admin', 'admin']);
  });

  it('the pickers and a seller\'s own agencies stay open', () => {
    expect(roles('list')).toBeUndefined();       // GET /agencies?q=&limit=500 - scoped per viewer, unchanged
    expect(roles('picker')).toBeUndefined();
    expect(roles('relationship')).toBeUndefined(); // an agency's page: assertAgencyAccess decides
    expect(roles('staffSales')).toBeUndefined();
  });

  const web = (p: string) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', p), 'utf8');

  it('the hub shows All Agencies to management and My Agencies to everyone else', () => {
    const hub = web('pages/AgencyHub.tsx');
    expect(hub).toContain('export const MASTER_AGENCY_ROLES = ADMIN_ROLES;');
    expect(hub).toMatch(/can\(user, MASTER_AGENCY_ROLES\)\s*\?\s*\{ key: 'all', label: 'All Agencies', render: \(\) => <AgenciesPage \/> \}\s*:\s*\{ key: 'mine', label: 'My Agencies', render: \(\) => <SalesAgencyListPage \/> \}/);
  });

  it('the list page offers its import to management only, and its export to the Admin accounts among them (owner, 2027-01-01)', () => {
    const page = web('pages/AgenciesPage.tsx');
    expect(page).toContain('const seesMaster = can(user, ADMIN_ROLES);');
    expect(page).toMatch(/\{seesMaster && \(\s*<Button variant="outlined" startIcon=\{<UploadFileIcon \/>\}/);
    expect(page).toMatch(/\{seesMaster && \(\s*<ExportOnly>\s*<Button variant="outlined" size="small" startIcon=\{<DownloadIcon \/>\} onClick=\{handleExportPdf\}>/);
  });
});

describe('"unassigned" on the list, a seller on the profile', () => {
  it('the profile no longer shows the agency\'s own owner as its seller', () => {
    const page = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'AgencyDetailPage.tsx'), 'utf8');
    expect(page).not.toMatch(/\|\| a\.ownerName \|\|/);
    expect(page).toContain('<Field label="Responsible (sales)" value="Not assigned" />');
  });

  it('the list reloads when an assignment changes', () => {
    const page = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'AgenciesPage.tsx'), 'utf8');
    expect(page).toContain("useRealtime('agencies', () => { load(); loadStats(); });");
  });

  it('every assignment write announces it', async () => {
    const realtime = { emitChange: jest.fn() };
    const prisma: any = {
      agency: { findUnique: jest.fn(async () => ({ id: 'ag1', name: 'Bayside' })), update: jest.fn(async () => ({})) },
      employee: { findUnique: jest.fn(async () => ({ id: 'e1', name: 'Thomas' })), findMany: jest.fn(async () => [{ id: 'e1', position: 'sales' }]) },
      // the agency's sellers are read first, to give the main or co seat (2026-12-22)
      agencyAssignment: { upsert: jest.fn(async () => ({})), updateMany: jest.fn(async () => ({ count: 1 })), findMany: jest.fn(async () => []), findUnique: jest.fn(async () => ({})) },
      customerLead: { updateMany: jest.fn(async () => ({ count: 0 })) },
      auditLog: { createMany: jest.fn(async () => ({ count: 0 })), create: jest.fn(async () => ({})) },
    };
    prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
    const onboarding: any = { onSellerAssigned: jest.fn(async () => undefined), onSellersAssigned: jest.fn(async () => undefined) };
    const audit: any = { log: jest.fn(async () => undefined) };
    const svc = new AssignmentService(prisma, onboarding, audit, realtime as never);
    await svc.assign('ag1', 'e1', 'u1');
    await svc.unassign('ag1', 'e1', 'u1');
    await svc.bulkAssign([{ agencyId: 'ag2', employeeId: 'e1' }], 'u1');
    expect(realtime.emitChange.mock.calls).toEqual([
      ['agencies', { agencyIds: ['ag1'], reason: 'assignment' }],
      ['agencies', { agencyIds: ['ag1'], reason: 'assignment' }],
      ['agencies', { agencyIds: ['ag2'], reason: 'assignment' }],
    ]);
  });

  it('the Agency Activity report reads current sellers only', () => {
    const src = readFileSync(join(__dirname, '..', '..', 'src', 'report', 'report.service.ts'), 'utf8');
    const start = src.indexOf('async agencyActivity(');
    const head = src.slice(start, start + 1500);
    expect(head).toContain('assignments: { some: { employeeId, isActive: true } }');
    expect(head).toMatch(/assignments: \{\s*where: \{ isActive: true \},/);
  });
});

describe('the Agency Details card\'s links', () => {
  it('turns handles and bare domains into links', () => {
    expect(toUrl('facebook', '@royalproperty')).toBe('https://facebook.com/royalproperty');
    expect(toUrl('instagram', 'royal.property')).toBe('https://instagram.com/royal.property'); // a dotted handle
    expect(toUrl('instagram', 'instagram.com/royal.property')).toBe('https://instagram.com/royal.property');
    expect(toUrl('tiktok', '@royal')).toBe('https://tiktok.com/@royal');
    expect(toUrl('youtube', '@royal')).toBe('https://youtube.com/@royal');
    expect(toUrl('lineOa', '@royalpro')).toBe('https://line.me/R/ti/p/@royalpro');
    expect(toUrl('lineId', 'nok123')).toBe('https://line.me/R/ti/p/~nok123');
    expect(toUrl('website', 'www.royal.co.th')).toBe('https://www.royal.co.th');
    expect(toUrl('website', 'https://royal.co.th/about')).toBe('https://royal.co.th/about');
    expect(toUrl('facebook', 'facebook.com/royal')).toBe('https://facebook.com/royal');
  });

  it('never makes an href that is not http(s), and does not guess a link out of a sentence', () => {
    expect(toUrl('website', 'javascript:alert(1)')).toBeNull();
    expect(toUrl('groupChat', 'data:text/html,hi')).toBeNull();
    expect(toUrl('groupChat', 'ask Nok for the group')).toBeNull();
    expect(toUrl('otherSocial', 'somehandle')).toBeNull();
    expect(toUrl('facebook', '  ')).toBeNull();
  });

  it('the map is the map link, else the coordinates, else nothing', () => {
    expect(mapUrlOf({ locationLink: 'https://maps.app.goo.gl/x', latitude: 1, longitude: 2 })).toBe('https://maps.app.goo.gl/x');
    expect(mapUrlOf({ locationLink: null, latitude: 13.7, longitude: 100.5 })).toBe('https://www.google.com/maps?q=13.7,100.5');
    expect(mapUrlOf({ latitude: null, longitude: 100.5 })).toBeNull();
  });

  it('lists every filled link once, in order, keeping a value that is not a link as text', () => {
    const links = agencyLinks({ website: 'royal.co.th', facebook: '', youtube: '@r', groupChatLink: 'ask Nok', lineOa: '@oa' });
    expect(links.map((l) => [l.kind, l.url])).toEqual([
      ['website', 'https://royal.co.th'],
      ['youtube', 'https://youtube.com/@r'],
      ['lineOa', 'https://line.me/R/ti/p/@oa'],
      ['groupChat', null],
    ]);
  });
});
