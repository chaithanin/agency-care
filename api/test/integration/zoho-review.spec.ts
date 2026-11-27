import { readFileSync } from 'fs';
import { join } from 'path';
import { ZohoImportService } from '../../src/integrations/zoho/zoho-import.service';

/** The review screen for the Zoho records the import left for a person (owner, 2026-11-26). */
function setup() {
  const customers: any[] = [
    { id: 'a', name: 'Ann A', email: 'ann@x.co', phone: null, mobile: null, ownerIds: [], status: 'active', createdAt: new Date() },
    { id: 'b', name: 'Ann B', email: 'ann@x.co', phone: '0811111111', mobile: null, ownerIds: ['e1'], status: 'active', createdAt: new Date() },
    { id: 'c', name: 'Other', email: 'other@x.co', phone: null, mobile: null, ownerIds: [], status: 'active', createdAt: new Date() },
  ];
  const records: any[] = [];
  const batch: any = { id: 'B1', source: 'zoho_import', status: 'completed', createdAt: new Date(), errors: { reviewIds: ['zoho:Leads:900'] } };
  const prisma: any = {
    // the one-writer claim (2026-11-27) and the history relink: always free here
    integrationConnection: { updateMany: async () => ({ count: 1 }), findUnique: async () => ({ id: 'z' }) },
    $executeRawUnsafe: async () => 0,
    importBatch: {
      findMany: async () => [batch],
      findUnique: async () => batch,
      update: async ({ data }: any) => { Object.assign(batch, data); return batch; },
    },
    customerLead: {
      findMany: async ({ where }: any = {}) => (where?.id?.in ? customers.filter((c) => where.id.in.includes(c.id)) : customers),
      findUnique: async ({ where }: any) => customers.find((c) => c.id === where.id) ?? null,
      update: async ({ where, data }: any) => Object.assign(customers.find((c) => c.id === where.id), data),
      create: async ({ data }: any) => { const c = { id: `n${customers.length}`, ...data, createdAt: new Date() }; customers.push(c); return { id: c.id }; },
    },
    customerRecord: { create: async ({ data }: any) => { records.push(data); return data; } },
    employee: { findMany: async () => [{ id: 'e1', name: 'Osman (Online)', code: 'Osman' }] },
  };
  const zoho: any = {
    get: jest.fn(async (path: string) => {
      if (path.startsWith('/crm/v4/users')) return { status: 200, body: { users: [{ id: 'zm', full_name: 'Moonoy Admin' }] } };
      if (path.startsWith('/crm/v4/Leads/900')) return { status: 200, body: { data: [{ id: '900', Email: 'ann@x.co', Phone: '+66811111111', First_Name: 'Ann', Lead_Status: 'Active', Created_Time: '2026-10-01T10:00:00+07:00', Owner: { id: 'zm' } }] } };
      return { status: 404, body: null };
    }),
  };
  const svc = new ZohoImportService(prisma, zoho, { log: jest.fn() } as any);
  return { svc, customers, records, batch };
}

describe('the review list', () => {
  it('shows the Zoho record beside every customer its email or phone matches, and which key matched', async () => {
    const { svc } = setup();
    const r: any = await svc.reviewList();
    expect(r.open).toHaveLength(1);
    expect(r.open[0].zoho).toMatchObject({ name: 'Ann', email: 'ann@x.co', owner: 'Moonoy Admin' });
    const byId = Object.fromEntries(r.open[0].candidates.map((c: any) => [c.id, c.matchedBy.sort()]));
    expect(byId).toEqual({ a: ['email'], b: ['email', 'phone'] });
    expect(r.open[0].candidates.find((c: any) => c.id === 'b').owners).toEqual(['Osman (Online)']);
  });
});

describe('a decision', () => {
  it('links only to one of the case’s own candidates, filling blanks only', async () => {
    const { svc, customers, records } = setup();
    await expect(svc.reviewDecide('u1', 'zoho:Leads:900', { action: 'link', customerId: 'c' })).rejects.toThrow(/not one this Zoho record matches/);
    await svc.reviewDecide('u1', 'zoho:Leads:900', { action: 'link', customerId: 'a' });
    expect(customers.find((c) => c.id === 'a')).toMatchObject({ email: 'ann@x.co', phone: '+66811111111', name: 'Ann A', ownerIds: [] });
    expect(records[0]).toMatchObject({ customerLeadId: 'a', kind: 'zoho_link', data: { zohoId: 'zoho:Leads:900', by: 'review', importBatchId: 'B1' } });
  });

  it('creates a new Online Lead in the batch (so its Undo covers it), owner by the same rule', async () => {
    const { svc, customers } = setup();
    const r = await svc.reviewDecide('u1', 'zoho:Leads:900', { action: 'new' });
    const c = customers.find((x) => x.id === r.customerId);
    expect(c).toMatchObject({ leadType: 'online', importBatchId: 'B1', dataSource: 'zoho_import', ownerIds: ['e1'], ownerName: null });
  });

  it('is recorded once; a decided case leaves the list and cannot be decided again', async () => {
    const { svc, batch } = setup();
    await svc.reviewDecide('u1', 'zoho:Leads:900', { action: 'skip' });
    expect(batch.errors.reviewed['zoho:Leads:900']).toMatchObject({ action: 'skip', by: 'u1' });
    expect(batch.errors.reviewIds).toEqual(['zoho:Leads:900']); // the list of cases is kept
    await expect(svc.reviewDecide('u1', 'zoho:Leads:900', { action: 'new' })).rejects.toThrow(/Already decided/);
    expect((await svc.reviewList() as any).open).toHaveLength(0);
  });

  it('refuses an id that is not a review case, and an unknown action', async () => {
    const { svc } = setup();
    await expect(svc.reviewDecide('u1', 'zoho:Leads:1', { action: 'skip' })).rejects.toThrow(/Not a review case/);
    await expect(svc.reviewDecide('u1', 'zoho:Leads:900', { action: 'merge' })).rejects.toThrow(/link, new or skip/);
  });

  it('managers and administrators only', () => {
    const ctl = readFileSync(join(__dirname, '..', '..', 'src', 'integrations', 'zoho', 'zoho.controller.ts'), 'utf8').replace(/\r\n/g, '\n');
    expect(ctl).toMatch(/@Roles\('admin', 'super_admin', 'manager'\)\n  @Get\('review'\)/);
    expect(ctl).toMatch(/@Roles\('admin', 'super_admin', 'manager'\)\n  @Post\('review\/:zohoId'\)/);
  });
});
