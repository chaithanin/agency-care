import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Reflector } from '@nestjs/core';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RolesGuard } from '../../src/auth/guards';
import { AgencySalesController } from '../../src/agency-sales/agency-sales.controller';
import { AgencySalesService } from '../../src/agency-sales/agency-sales.service';
import { linkerFor, summarise } from '../../src/agency-sales/agency-sales.rules';
import {
  DIRECT_FILTER, NEEDS_LINK_FILTER, NO_TYPE_FILTER, SALES_COMMISSION_ROLES, type AgencyFacts, type SaleRow, linkAgents, readCountBy,
  salesCommission,
} from '../../src/agency-sales/sales-commission.rules';
import { entryAmount } from '../../src/commission/commission.rules';
import { BUILT_IN_DEFAULTS } from '../../src/commission/agency-rate.rules';

/**
 * Commission from the Mango sales (owner, 2026-12-11): Mango has no commission report, so it is
 * worked out here as Price by contract × the agency's rate. Every step is an existing rule; these
 * tests hold that each is the one used: the link, the rate and its fallback, "type not set",
 * cancelled rows, direct sales, rounding, the due date, the days, and who may see it.
 */
const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');

const register = [
  { id: 'a-co', code: 'C1', name: 'At Home Real Estate Co., Ltd.' },
  { id: 'a-free', code: 'C2', name: 'Somchai Freelance' },
  { id: 'a-none', code: 'C3', name: 'No Type Realty' },
  { id: 'a-dup1', code: 'C4', name: 'TL&J Real Estate' },
  { id: 'a-dup2', code: 'C5', name: 'TL and J Real Estate' },
  { id: 'a-hand', code: 'C6', name: 'Marina Walk-in desk' },
];
const facts: AgencyFacts[] = [
  { id: 'a-co', name: 'At Home Real Estate Co., Ltd.', agencyType: 'company', commissionRatePct: null, agreementExpiry: null },
  { id: 'a-free', name: 'Somchai Freelance', agencyType: 'freelance', commissionRatePct: null, agreementExpiry: null },
  { id: 'a-none', name: 'No Type Realty', agencyType: null, commissionRatePct: null, agreementExpiry: null },
  { id: 'a-hand', name: 'Marina Walk-in desk', agencyType: 'company', commissionRatePct: 5, agreementExpiry: '2026-06-30' },
];
const agencies = new Map(facts.map((f) => [f.id, f]));
/** Not the built-in 8 / 3: the figures must follow the company's saved settings. */
const defaults = { companyDefaultPct: 7, freelanceDefaultPct: 2.5 };

let n = 0;
const row = (over: Partial<SaleRow>): SaleRow => ({
  id: `r${++n}`, rowNo: n, project: 'Love It', building: 'A', unit: String(500 + n), units: 1,
  agentCode: 'AG1', agentName: 'At Home Real Estate Co., Ltd. (Agency)', customerName: 'Mr.Sergey Madatov',
  bookDate: '2026-05-01', contractDate: '2026-05-04', transferDate: null, priceSatang: 400_000_000, cancelStatus: null,
  ...over,
});
const link = linkerFor(register, new Map([['AG9', register[5]]]));
const run = (rows: SaleRow[], q = {}) => salesCommission(rows, linkAgents(rows, link), agencies, defaults, q);

describe('which agency: the module\'s own link', () => {
  it('a name match links; Mango\'s "(Agency)" and company suffixes do not stop it', () => {
    const r = run([row({})]);
    expect(r.rows[0]).toMatchObject({ agency: { id: 'a-co' }, linkedBy: 'name', problem: null });
  });
  it('a link made by hand on Agency Sales wins, keyed by Mango\'s agent code', () => {
    const r = run([row({ agentCode: 'AG9', agentName: 'Walk In-Marina Show room (Agency)' })]);
    expect(r.rows[0]).toMatchObject({ agency: { id: 'a-hand', name: 'Marina Walk-in desk' }, linkedBy: 'hand' });
  });
  it('an agent no register agency matches has no rate: listed as needing a link, never given an amount', () => {
    const r = run([row({ agentCode: 'AG7', agentName: 'Unknown Homes (Agency)' })]);
    expect(r.rows[0]).toMatchObject({ agency: null, problem: 'needs_link', ratePct: null, commission: null });
    expect(r.totals.needsLink).toEqual({ rows: 1, units: 1, value: 4_000_000 });
    expect(r.agencies[0]).toMatchObject({ key: 'agent:AG7', agencyId: null, name: 'Unknown Homes', problem: 'needs_link' });
  });
  it('a name two register agencies share is not guessed at: it needs a link too', () => {
    const r = run([row({ agentCode: 'AG4', agentName: 'TL&J Real Estate Co.,Ltd. (Agency)' })]);
    expect(r.rows[0]).toMatchObject({ problem: 'name_shared', commission: null });
    expect(r.agencies[0]).toMatchObject({ sharedBy: 2 });
    expect(r.totals.needsLink.rows).toBe(1);
  });
  it('the link is read from the agent\'s name on its latest booking, as Agency Sales reads it', () => {
    const rows = [
      row({ agentCode: 'AG1', agentName: 'Old Name Nobody Has (Agency)', bookDate: '2025-01-01' }),
      row({ agentCode: 'AG1', agentName: 'At Home Real Estate Co., Ltd. (Agency)', bookDate: '2026-05-01' }),
    ];
    expect(linkAgents(rows, link).get('AG1')).toMatchObject({ status: 'linked', agency: { id: 'a-co' } });
    const { lines } = summarise(rows.map((r) => ({ ...r, units: 1 })), link);
    expect(lines[0].link).toMatchObject({ status: 'linked', agency: { id: 'a-co' } });
  });
});

describe('the rate: the agency\'s contract rate, else the default for its type', () => {
  it('no contract rate: the company\'s saved default for Company, and for Freelance', () => {
    const r = run([row({}), row({ agentCode: 'AG2', agentName: 'Somchai Freelance (Agency)' })]);
    expect(r.rows.map((x) => [x.agency?.id, x.ratePct, x.rateSource])).toEqual([
      ['a-co', 7, 'default'], ['a-free', 2.5, 'default'],
    ]);
  });
  it('a contract rate on file is used while the agreement was in force on the sale\'s day', () => {
    const r = run([row({ agentCode: 'AG9', contractDate: '2026-06-01' })]);
    expect(r.rows[0]).toMatchObject({ ratePct: 5, rateSource: 'contract', commission: 200_000 });
  });
  it('a sale after the agreement ran out takes the default, as a new deal would', () => {
    const r = run([row({ agentCode: 'AG9', contractDate: '2026-07-15' })]);
    expect(r.rows[0]).toMatchObject({ ratePct: 7, rateSource: 'expired_default', commission: 280_000 });
  });
  it('with no contract date the rate is judged on the book date', () => {
    const r = run([row({ agentCode: 'AG9', bookDate: '2026-06-20', contractDate: null })], { by: 'book' });
    expect(r.rows[0]).toMatchObject({ ratePct: 5, rateSource: 'contract' });
  });
  it('one agency, two rates across the period: both are listed', () => {
    const r = run([row({ agentCode: 'AG9', contractDate: '2026-06-01' }), row({ agentCode: 'AG9', contractDate: '2026-07-15' })]);
    expect(r.agencies[0].rates).toEqual([5, 7]);
  });
});

describe('agency type not set: no amount, said so (owner: no guessing)', () => {
  it('no type and no rate: commission is null, not 0, and counted as missing a rate', () => {
    const r = run([row({ agentCode: 'AG3', agentName: 'No Type Realty (Agency)' }), row({})]);
    const none = r.rows.find((x) => x.agency?.id === 'a-none')!;
    expect(none).toMatchObject({ problem: 'type_not_set', ratePct: null, commission: null });
    expect(r.totals.noRate).toEqual({ rows: 1, units: 1, value: 4_000_000 });
    expect(r.totals).toMatchObject({ rows: 2, priced: 1, commission: 280_000 });
    expect(r.agencies.find((a) => a.agencyId === 'a-none')).toMatchObject({ problem: 'type_not_set', commission: 0, unpriced: 1 });
    expect(run([row({ agentCode: 'AG3', agentName: 'No Type Realty (Agency)' }), row({})], { agencyId: NO_TYPE_FILTER }).rows.map((x) => x.agency?.id)).toEqual(['a-none']);
  });
  it('a stray contract rate without a type still gives none: the existing rule needs the type', () => {
    const odd = new Map(agencies);
    odd.set('a-none', { ...facts[2], commissionRatePct: 6 });
    const rows = [row({ agentCode: 'AG3', agentName: 'No Type Realty (Agency)' })];
    expect(salesCommission(rows, linkAgents(rows, link), odd, defaults).rows[0]).toMatchObject({ problem: 'type_not_set', commission: null });
  });
});

describe('cancelled bookings are left out', () => {
  it('a row with a Cancel Status earns nothing and is counted beside the total', () => {
    const r = run([row({}), row({ cancelStatus: 'Cancel', priceSatang: 300_000_000 })]);
    expect(r.rows).toHaveLength(1);
    expect(r.totals).toMatchObject({ rows: 1, value: 4_000_000, commission: 280_000 });
    expect(r.cancelled).toEqual({ rows: 1, units: 1, value: 3_000_000 });
    expect(r.days[0].rows).toBe(1);
  });
  it('the same test the Agency Sales summary counts as cancelled', () => {
    const rows = [row({}), row({ cancelStatus: 'Move unit' }), row({ cancelStatus: '' })];
    const { totals } = summarise(rows, link);
    expect(run(rows).cancelled.rows).toBe(totals.cancelled);
  });
});

describe('direct sales: no agent in Mango', () => {
  const rows = [row({}), row({ agentCode: null, agentName: null, units: 2, unit: '408-409' }), row({ agentCode: '  ', agentName: null })];
  it('counted apart, with no commission and no due date, and on no agency\'s line', () => {
    const r = run(rows);
    expect(r.direct).toEqual({ rows: 2, units: 3, value: 8_000_000 });
    expect(r.totals).toMatchObject({ rows: 1, units: 1 });
    expect(r.rows.filter((x) => x.direct).every((x) => x.commission === null && x.dueDate === null && x.agency === null)).toBe(true);
    expect(r.agencies.map((a) => a.key)).toEqual(['agency:a-co']);
    expect(r.days[0]).toMatchObject({ directUnits: 3, directValue: 8_000_000 });
  });
  it('the agency filter can show them alone, or the agents needing a link alone', () => {
    expect(run(rows, { agencyId: DIRECT_FILTER }).rows.every((x) => x.direct)).toBe(true);
    const mixed = [...rows, row({ agentCode: 'AG7', agentName: 'Unknown Homes (Agency)' })];
    expect(run(mixed, { agencyId: NEEDS_LINK_FILTER }).rows.map((x) => x.problem)).toEqual(['needs_link']);
    expect(run(mixed, { agencyId: 'a-co' }).rows.map((x) => x.agency?.id)).toEqual(['a-co']);
  });
});

describe('the amount: price × rate, rounded the way a deal\'s own entry is', () => {
  it('to the satang, half up', () => {
    const r = run([row({ agentCode: 'AG2', agentName: 'Somchai Freelance (Agency)', priceSatang: 123_456_789 })]);
    // 1,234,567.89 × 2.5% = 30,864.19725
    expect(r.rows[0].commission).toBe(30_864.2);
  });
  it('is exactly the deal entry\'s amount for the same basis and rate', () => {
    const price = 333_333_333; // 3,333,333.33
    const r = run([row({ priceSatang: price })]);
    expect(r.rows[0].commission).toBe(entryAmount({ basisAmount: price / 100, ratePct: 7 }));
    expect(r.rows[0].commission).toBe(233_333.33);
  });
  it('totals are the rows rounded one by one, then added - never one rounding of the sum', () => {
    // 1.07 × 0.5% = 0.00535 → 0.01 each; three of them are 0.03, where one rounding of the sum gives 0.02
    const half = new Map(agencies);
    half.set('a-co', { ...facts[0], commissionRatePct: 0.5 });
    const rows = [1, 2, 3].map(() => row({ priceSatang: 107 }));
    const r = salesCommission(rows, linkAgents(rows, link), half, defaults);
    expect(r.rows.map((x) => x.commission)).toEqual([0.01, 0.01, 0.01]);
    expect(r.totals.commission).toBe(0.03);
    expect(r.days[0].commission).toBe(0.03);
    expect(r.agencies[0].commission).toBe(0.03);
  });
});

describe('the due date: a week after the contract date (commission-due.ts)', () => {
  it('seven days on, across a month end', () => {
    expect(run([row({ contractDate: '2026-05-28' })]).rows[0].dueDate).toBe('2026-06-04');
  });
  it('no contract date, no due date - never guessed from the book date', () => {
    expect(run([row({ contractDate: null })], { by: 'book' }).rows[0].dueDate).toBeNull();
  });
});

describe('day by day, on the date chosen', () => {
  const rows = [
    row({ bookDate: '2026-04-20', contractDate: '2026-05-04', transferDate: '2026-09-01' }),
    row({ bookDate: '2026-04-20', contractDate: '2026-05-04', transferDate: null }),
    row({ bookDate: '2026-04-28', contractDate: '2026-05-06', transferDate: null, priceSatang: 100_000_000 }),
    row({ bookDate: '2026-05-02', contractDate: null, transferDate: null }),
  ];
  it('the contract date by default', () => {
    expect(readCountBy(undefined)).toBe('contract');
    expect(readCountBy('nonsense')).toBe('contract');
    const r = run(rows);
    expect(r.days.map((d) => [d.day, d.rows, d.value, d.commission])).toEqual([
      ['2026-05-04', 2, 8_000_000, 560_000], ['2026-05-06', 1, 1_000_000, 70_000],
    ]);
  });
  it('a booking with no contract date yet is not placed on another day: it is counted as undated', () => {
    const r = run(rows);
    expect(r.undated).toEqual({ rows: 1, units: 1, value: 4_000_000 });
    expect(r.rows).toHaveLength(3);
  });
  it('the book date, or the transfer date, when asked', () => {
    expect(run(rows, { by: 'book' }).days.map((d) => [d.day, d.rows])).toEqual([['2026-04-20', 2], ['2026-04-28', 1], ['2026-05-02', 1]]);
    const t = run(rows, { by: 'transfer' });
    expect(t.days.map((d) => [d.day, d.rows])).toEqual([['2026-09-01', 1]]);
    expect(t.undated.rows).toBe(3);
  });
  it('the period includes both ends', () => {
    expect(run(rows, { from: '2026-05-04', to: '2026-05-04' }).days.map((d) => d.day)).toEqual(['2026-05-04']);
    expect(run(rows, { from: '2026-05-05' }).days.map((d) => d.day)).toEqual(['2026-05-06']);
  });
  it('the days add up to the totals, and so do the agencies', () => {
    const r = run([...rows, row({ agentCode: 'AG2', agentName: 'Somchai Freelance (Agency)', contractDate: '2026-05-06' })]);
    const sum = (k: 'rows' | 'units' | 'value' | 'commission', list: any[]) => Math.round(list.reduce((s, x) => s + x[k], 0) * 100) / 100;
    for (const k of ['rows', 'units', 'value', 'commission'] as const) {
      expect(sum(k, r.days)).toBe(r.totals[k]);
      expect(sum(k, r.agencies)).toBe(r.totals[k]);
    }
  });
  it('an empty period still says where the data ends', () => {
    const r = run(rows, { from: '2026-12-01', to: '2026-12-31' });
    expect(r.days).toEqual([]);
    expect(r.latestDay).toBe('2026-05-06');
  });
  it('the search needs every word, in any field', () => {
    expect(run(rows, { q: 'madatov at home' }).rows).toHaveLength(3);
    expect(run(rows, { q: 'madatov nobody' }).rows).toHaveLength(0);
  });
});

// ── the service: read only, the current uploads, the saved defaults ────────────────────────────

describe('the service', () => {
  const sale = (over: Record<string, unknown>) => ({
    id: Math.random().toString(36), importId: 'i-new', rowNo: 1, project: 'Love It', building: 'A', unit: '512', units: 1,
    agentCode: 'AG1', agentName: 'At Home Real Estate Co., Ltd. (Agency)', customerName: 'Mr.Sergey Madatov', customerType: null,
    unitStatus: null, bookDate: new Date('2026-05-01T00:00:00Z'), contractDate: new Date('2026-05-04T00:00:00Z'), transferDate: null,
    price: 4_000_000, saleStaff: null, paidAmount: null, cancelStatus: null, originalUnit: null, ...over,
  });
  const make = (setting: { companyDefaultPct: number; freelanceDefaultPct: number } | null) => {
    const writes = jest.fn();
    const p: any = {
      agencySaleImport: {
        findMany: jest.fn(async () => [
          { id: 'i-new', project: 'Love It', createdAt: new Date('2026-11-20T03:00:00Z'), fileName: 'b.xls', uploadedByName: 'Owner' },
          { id: 'i-old', project: 'Love It', createdAt: new Date('2026-11-01T03:00:00Z'), fileName: 'a.xls', uploadedByName: 'Owner' },
        ]),
      },
      agencySale: { findMany: jest.fn(async () => [sale({}), sale({ agentCode: null, agentName: null })]) },
      agency: {
        findMany: jest.fn(async (q: any) => (q?.select?.agencyType
          ? [{ id: 'a-co', name: 'At Home Real Estate', agencyType: 'company', commissionRatePct: null, agreementExpiry: null }]
          : [{ id: 'a-co', code: 'C1', name: 'At Home Real Estate' }])),
        update: writes, create: writes, delete: writes,
      },
      agencySaleLink: { findMany: jest.fn(async () => []), upsert: writes, deleteMany: writes },
      commissionSetting: { findUnique: jest.fn(async () => setting) },
      auditLog: { create: writes },
      $transaction: writes,
    };
    return { p, writes };
  };

  it('reads the current upload only, works out the commission with the saved default, and writes nothing', async () => {
    const { p, writes } = make({ companyDefaultPct: 6, freelanceDefaultPct: 2 });
    const audit = { log: jest.fn() };
    const r = await new AgencySalesService(p, audit as any).commission({});
    expect(p.agencySale.findMany.mock.calls[0][0].where.importId).toEqual({ in: ['i-new'] });
    expect(r.rows.find((x) => !x.direct)).toMatchObject({ ratePct: 6, commission: 240_000, dueDate: '2026-05-11' });
    expect(r.direct.rows).toBe(1);
    expect(r.defaults).toEqual({ companyDefaultPct: 6, freelanceDefaultPct: 2 });
    expect(r.options).toEqual({ projects: ['Love It'], agencies: [{ id: 'a-co', name: 'At Home Real Estate' }] });
    expect(r.imports).toEqual([{ project: 'Love It', fileName: 'b.xls', uploadedAt: new Date('2026-11-20T03:00:00Z'), uploadedByName: 'Owner' }]);
    expect(writes).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('with no saved setting, the built-in defaults - the settings service\'s own fallback', async () => {
    const { p } = make(null);
    const r = await new AgencySalesService(p).commission({});
    expect(r.defaults).toEqual(BUILT_IN_DEFAULTS);
    expect(r.rows.find((x) => !x.direct)?.ratePct).toBe(BUILT_IN_DEFAULTS.companyDefaultPct);
  });

  it('an unreal or backwards period is a 400, not an empty answer', async () => {
    const { p } = make(null);
    await expect(new AgencySalesService(p).commission({ from: '2026-02-30' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(new AgencySalesService(p).commission({ from: '2026-06-01', to: '2026-05-01' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

// ── who may see it ─────────────────────────────────────────────────────────────────────────────

describe('management only: manager, admin, super admin', () => {
  const guard = new RolesGuard(new Reflector());
  const allowed = (role: string) => {
    const ctx = {
      getHandler: () => AgencySalesController.prototype.commission,
      getClass: () => AgencySalesController,
      switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u', role, activeRole: role }, method: 'GET', originalUrl: '/api/agency-sales/commission', url: '/api/agency-sales/commission' }) }),
    } as any;
    try { return guard.canActivate(ctx); } catch (e) { if (e instanceof ForbiddenException) return false; throw e; }
  };

  it('the same roles as the Agency Sales controller', () => {
    expect([...SALES_COMMISSION_ROLES].sort()).toEqual(['admin', 'manager', 'super_admin']);
    for (const r of SALES_COMMISSION_ROLES) expect(allowed(r)).toBe(true);
  });
  it('everyone else is refused by the route', () => {
    for (const r of ['sales', 'closer', 'staff', 'read_only', 'hr', 'marketing', 'agency_user']) expect([r, allowed(r)]).toEqual([r, false]);
  });
  it('the route is on the managers-only controller, which still has one @Roles', () => {
    const ctl = read('api', 'src', 'agency-sales', 'agency-sales.controller.ts');
    expect(ctl).toContain("@Get('commission')");
    expect(ctl.match(/@Roles\(/g)).toHaveLength(1);
    expect(ctl).toContain("@Roles('manager', 'super_admin', 'admin')");
  });
  it('the web shows the view switch only to those roles', () => {
    const sw = read('web', 'src', 'components', 'commission', 'CommissionViewSwitch.tsx');
    expect(sw).toContain('export const MANGO_SALES_COMMISSION_ROLES = ADMIN_ROLES;');
    expect(sw).toMatch(/const sees = can\(user, MANGO_SALES_COMMISSION_ROLES\);/);
    expect(sw).toMatch(/const view: CommissionView = sees && params\.get\('view'\) === 'mango' \? 'mango' : 'deals';/);
    const roles = read('web', 'src', 'auth', 'roleAccess.ts');
    expect(roles).toContain("export const ADMIN_ROLES = ['manager', 'super_admin', 'admin'] as const;");
  });
});
