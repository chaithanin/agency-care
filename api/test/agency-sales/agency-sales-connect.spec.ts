import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { customerKey, linkerFor, registerChange, summarise } from '../../src/agency-sales/agency-sales.rules';
import { AgencySalesService } from '../../src/agency-sales/agency-sales.service';

/**
 * Connecting the Mango sales to the rest of Agency Care (owner, 2026-11-20): links made by hand,
 * the agency's own page, a customer's bookings, the register update and customers created from
 * the report.
 */
const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');

describe('a link made by hand', () => {
  const register = [
    { id: 'a1', code: 'C1', name: 'TL&J Real Estate Co., Ltd.' },
    { id: 'a2', code: 'C2', name: 'TL and J Real Estate' },
    { id: 'a3', code: 'C3', name: 'Marina Walk-in desk' },
  ];
  it('wins over the name match, keyed by Mango code', () => {
    const link = linkerFor(register, new Map([['AG9', register[2]]]));
    expect(link('Walk In-Marina Show room (Agency)', 'AG9')).toEqual({ status: 'linked', agency: register[2], manual: true });
  });
  it('settles a name the register holds twice', () => {
    const link = linkerFor(register, new Map([['AG1', register[0]]]));
    expect(link('TL&J Real Estate Co.,Ltd. (Agency)', 'AG1')).toMatchObject({ status: 'linked', manual: true });
    expect(link('TL&J Real Estate Co.,Ltd. (Agency)', 'AG2')).toEqual({ status: 'ambiguous', count: 2 });
  });
  it('the summary passes the code, so the hand link reaches the line', () => {
    const link = linkerFor(register, new Map([['AG9', register[2]]]));
    const { lines } = summarise([{ agentCode: 'AG9', agentName: 'Walk In (Agency)', project: 'P', units: 1, bookDate: '2026-01-01', priceSatang: 1, cancelStatus: null }], link);
    expect(lines[0].link).toMatchObject({ status: 'linked', manual: true });
  });
});

describe('customer names', () => {
  it('Mango glues a title to the name; Agency Care usually has none', () => {
    expect(customerKey('Mr.Sergey Madatov')).toBe(customerKey('Sergey Madatov'));
    expect(customerKey('Ms.Margarita Muraveva')).toBe('margaritamuraveva');
    expect(customerKey('Mrs. Tatiana Ivanets')).toBe('tatianaivanets');
  });
  it('control: a name that merely starts with the letters of a title keeps them', () => {
    expect(customerKey('Mrinal Sen')).toBe('mrinalsen');
    expect(customerKey('Drew Barry')).toBe('drewbarry');
  });
});

describe('the register only ever goes up (owner, 2026-11-20)', () => {
  const cur = { totalUnitsSold: 9, lastSaleDate: '2026-08-03', sellsOurProjects: true, mainProjects: ['Love It'] };
  it('raises units and the last sale date, and adds a project', () => {
    expect(registerChange(cur, { units: 22, lastSale: '2026-10-23', projects: ['Harmonia', 'Love It'] }))
      .toEqual({ totalUnitsSold: 22, lastSaleDate: '2026-10-23', mainProjects: ['Love It', 'Harmonia'] });
  });
  it('never lowers: Mango does not hold every project yet (Marina is missing)', () => {
    expect(registerChange({ ...cur, totalUnitsSold: 30, lastSaleDate: '2026-11-01' }, { units: 22, lastSale: '2026-10-23', projects: ['Love It'] })).toBeNull();
  });
  it('an empty register row is filled', () => {
    expect(registerChange({ totalUnitsSold: null, lastSaleDate: null, sellsOurProjects: null, mainProjects: [] }, { units: 3, lastSale: '2024-01-01', projects: ['Harmonia'] }))
      .toEqual({ totalUnitsSold: 3, lastSaleDate: '2024-01-01', sellsOurProjects: true, mainProjects: ['Harmonia'] });
  });
});

describe('the service', () => {
  const imp = [{ id: 'i1', project: 'Love It', createdAt: new Date('2026-11-20T03:00:00Z'), rowCount: 3, units: 3 }];
  const sale = (over: Record<string, unknown>) => ({
    id: Math.random().toString(36), importId: 'i1', rowNo: 1, project: 'Love It', building: 'A', unit: '512', units: 1,
    agentCode: 'AG1', agentName: 'At Home Real Estate Co., Ltd. (Agency)', customerName: 'Mr.Sergey Madatov', customerType: 'foreign',
    unitStatus: 'Down', bookDate: new Date('2026-05-04T00:00:00Z'), contractDate: null, transferDate: null, price: 4100000,
    saleStaff: 'MRS ANNA (ANNA)', paidAmount: 100, cancelStatus: null, originalUnit: null, ...over,
  });
  const make = (opts: { leads?: { id: string; name: string; firstName?: string | null; lastName?: string | null }[]; agency?: Record<string, unknown> } = {}) => {
    const sales = [
      sale({ rowNo: 1 }),
      sale({ rowNo: 2, unit: '408-409', units: 2, bookDate: new Date('2026-10-23T00:00:00Z'), customerName: 'Ms.Olga Lutskaya' }),
      sale({ rowNo: 3, agentCode: 'AG2', agentName: 'Walk In-Online Team (Agency)', customerName: 'Mr.Sergey Madatov', unit: '9' }),
    ];
    const p: any = {
      agencySaleImport: { findMany: jest.fn(async () => imp) },
      agencySale: { findMany: jest.fn(async () => sales) },
      agency: {
        findMany: jest.fn(async (q: any) => (q?.select?.totalUnitsSold
          ? [{ id: 'a1', totalUnitsSold: 1, lastSaleDate: new Date('2024-01-01T00:00:00Z'), sellsOurProjects: false, mainProjects: [], ...(opts.agency ?? {}) }]
          : [{ id: 'a1', code: 'C1', name: 'At Home Real Estate' }])),
        findUnique: jest.fn(async () => ({ id: 'a1', code: 'C1', name: 'At Home Real Estate' })),
        update: jest.fn(async (x: any) => x),
      },
      agencySaleLink: { findMany: jest.fn(async () => []), upsert: jest.fn(async () => ({})), deleteMany: jest.fn(async () => ({ count: 1 })) },
      agencySaleCustomer: { findMany: jest.fn(async () => []), findUnique: jest.fn(async () => null), create: jest.fn(async () => ({})) },
      customerLead: {
        findMany: jest.fn(async () => opts.leads ?? []),
        findUnique: jest.fn(async ({ where }: any) => ({ id: where.id, name: 'Found' })),
        create: jest.fn(async () => ({ id: 'new-lead' })),
      },
      importBatch: { create: jest.fn(async () => ({ id: 'b1' })), update: jest.fn(async () => ({})) },
      auditLog: { create: jest.fn(async (x: any) => x) },
      $queryRaw: jest.fn(async () => []),
    };
    p.$transaction = jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(p) : Promise.all(arg)));
    return p;
  };
  const user = { id: 'u1', name: 'Owner' } as any;

  it('the agency page gets only its own Mango agents and their bookings', async () => {
    const r = await new AgencySalesService(make()).forAgency('a1');
    expect(r.lines.map((l: any) => l.agentCode)).toEqual(['AG1']);
    expect(r.totals).toMatchObject({ units: 3, bookings: 2, lastSale: '2026-10-23' });
    expect(r.rows).toHaveLength(2);
  });

  it('a customer: every booking under their name, across agents, with the Agency Care record when exactly one matches', async () => {
    const r = await new AgencySalesService(make({ leads: [{ id: 'c1', name: 'Sergey Madatov' }] })).customer('Mr.Sergey Madatov');
    expect(r.rows).toHaveLength(2);
    expect(r.record).toEqual({ id: 'c1', name: 'Found' });
    const two = await new AgencySalesService(make({ leads: [{ id: 'c1', name: 'Sergey Madatov' }, { id: 'c2', name: 'Sergey  Madatov' }] })).customer('Mr.Sergey Madatov');
    expect(two.record).toBeNull();
    expect(two.sameNameInCustomers).toBe(2);
  });

  it('register preview writes nothing; apply raises, rescored, with an audit entry holding the old values', async () => {
    const p = make();
    const pre = await new AgencySalesService(p).registerPreview();
    expect(pre.changes).toBe(1);
    expect(p.agency.update).not.toHaveBeenCalled();
    await new AgencySalesService(p).registerApply(user);
    const data = p.agency.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ totalUnitsSold: 3, lastSaleDate: new Date('2026-10-23T00:00:00Z'), sellsOurProjects: true, mainProjects: ['Love It'] });
    expect(data.agencyScore).toBeDefined();
    expect(p.auditLog.create.mock.calls[0][0].data.metadata).toMatchObject({ source: 'mango_sales_report', before: { totalUnitsSold: 1 } });
  });

  it('register: nothing to write when the register already says more', async () => {
    const p = make({ agency: { totalUnitsSold: 50, lastSaleDate: new Date('2026-11-01T00:00:00Z'), sellsOurProjects: true, mainProjects: ['Love It'] } });
    expect((await new AgencySalesService(p).registerApply(user)).updated).toBe(0);
    expect(p.agency.update).not.toHaveBeenCalled();
  });

  it('customers: found ones are linked, new ones created as legacy with no "new lead" path', async () => {
    const p = make({ leads: [{ id: 'c1', name: 'Sergey Madatov' }] });
    const pre = await new AgencySalesService(p).customersPreview();
    expect(pre).toMatchObject({ found: 1, toCreate: 1, alreadyLinked: 0 });
    expect(p.customerLead.create).not.toHaveBeenCalled();
    const res = await new AgencySalesService(p).customersApply(user);
    expect(res).toMatchObject({ created: 1, linked: 1 });
    expect(p.customerLead.create.mock.calls[0][0].data).toMatchObject({
      name: 'Ms.Olga Lutskaya', primaryType: 'customer', source: 'Mango', dataScope: 'legacy', reportEligible: false,
      dataSource: 'mango_sales_report', externalRecordId: 'mango-sales:olgalutskaya', interestedProjects: ['Love It'],
    });
    expect(p.agencySaleCustomer.create.mock.calls.map((c: any) => c[0].data)).toEqual([
      { customerKey: 'sergeymadatov', customerLeadId: 'c1', created: false },
      { customerKey: 'olgalutskaya', customerLeadId: 'new-lead', created: true },
    ]);
  });

  it('a hand link needs an agency that exists', async () => {
    const p = make();
    p.agency.findUnique = jest.fn(async () => null);
    await expect(new AgencySalesService(p).setLink('AG2', 'nope', user)).rejects.toThrow(/not in the register/);
  });
});

describe('wiring', () => {
  it('the new routes are on the managers-only controller', () => {
    const ctl = read('api', 'src', 'agency-sales', 'agency-sales.controller.ts');
    for (const r of ["'agency/:agencyId'", "'customer'", "'links'", "'register/preview'", "'register/apply'", "'customers/preview'", "'customers/apply'"]) {
      expect(ctl).toContain(r);
    }
    expect(ctl.match(/@Roles\(/g)).toHaveLength(1);
  });
  it('the tables are created at boot', () => {
    const boot = read('api', 'src', 'prisma', 'prisma.service.ts');
    expect(boot).toContain('CREATE TABLE IF NOT EXISTS "agency_sale_links"');
    expect(boot).toContain('CREATE TABLE IF NOT EXISTS "agency_sale_customers"');
  });
});
