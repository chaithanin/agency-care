import { readFileSync } from 'fs';
import { join } from 'path';
import { customerFromZoho } from '../../src/integrations/zoho/zoho-import.rules';
import { ZohoImportService } from '../../src/integrations/zoho/zoho-import.service';

/**
 * Stage 2 of the Zoho → Online Lead plan: the import and its undo (26 Nov, owner: Moonoy Admin's
 * leads go to Osman's pile).
 */
const OSMAN = 'emp-osman';

function fakeDb(seed: { customers?: any[] } = {}) {
  let n = 0;
  const id = (p: string) => `${p}${++n}`;
  const customers: any[] = (seed.customers ?? []).map((c) => ({ updatedAt: new Date(0), importedAt: null, ...c }));
  const records: any[] = [];
  const batches: any[] = [];
  const tasks: any[] = [];
  const pick = (o: any, select?: any) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, o[k]])) : o);
  const prisma: any = {
    // the one-writer claim (2026-11-27) and the history relink: always free here
    integrationConnection: { updateMany: async () => ({ count: 1 }), findUnique: async () => ({ id: 'z' }) },
    $executeRawUnsafe: async () => 0,
    customerLead: {
      findMany: async ({ where, select }: any = {}) => customers
        .filter((c) => !where || ((!where.importBatchId || c.importBatchId === where.importBatchId) && (!where.dataSource || c.dataSource === where.dataSource)))
        .map((c) => pick(c, select)),
      findUnique: async ({ where, select }: any) => { const c = customers.find((x) => x.id === where.id); return c ? pick(c, select) : null; },
      create: async ({ data, select }: any) => { const now = new Date(); const c = { id: id('c'), ...data, updatedAt: now }; customers.push(c); return pick(c, select); },
      update: async ({ where, data }: any) => { const c = customers.find((x) => x.id === where.id); Object.assign(c, data); return c; },
      updateMany: async ({ where, data }: any) => {
        const hit = customers.filter((c) => c.id === where.id && c.dataSource === where.dataSource && (where.ownerName === null ? c.ownerName == null : true));
        for (const c of hit) Object.assign(c, data);
        return { count: hit.length };
      },
      deleteMany: async ({ where }: any) => { for (const i of where.id.in) customers.splice(customers.findIndex((c) => c.id === i), 1); },
    },
    customerRecord: {
      create: async ({ data }: any) => { const r = { id: id('r'), ...data }; records.push(r); return r; },
      findMany: async ({ where }: any) => records.filter((r) => r.kind === where.kind && (!where.data || r.data?.importBatchId === where.data.equals)),
      delete: async ({ where }: any) => { records.splice(records.findIndex((r) => r.id === where.id), 1); },
      deleteMany: async ({ where }: any) => { for (const cid of where.customerLeadId.in) for (let i = records.length - 1; i >= 0; i--) if (records[i].customerLeadId === cid) records.splice(i, 1); },
    },
    importBatch: {
      create: async ({ data }: any) => { const b = { id: id('b'), ...data }; batches.push(b); return b; },
      update: async ({ where, data }: any) => { const b = batches.find((x) => x.id === where.id); Object.assign(b, data); return b; },
      findUnique: async ({ where }: any) => batches.find((x) => x.id === where.id) ?? null,
    },
    employee: { findMany: async () => [{ id: OSMAN, code: 'Osman' }] },
    booking: { findMany: async () => [] },
    task: { findMany: async ({ where }: any) => tasks.filter((t) => where.customerLeadId.in.includes(t.customerLeadId)) },
    officeVisit: { findMany: async () => [] },
    appointment: { findMany: async () => [] },
  };
  return { prisma, customers, records, batches, tasks };
}

function fakeZoho(leads: any[], counts?: { Leads: number }) {
  return {
    coql: jest.fn(async (q: string) => ({ status: 200, body: { data: q.includes('where id > 0 ') ? (q.includes(' from Leads ') ? leads : []) : [], info: { more_records: false } } })),
    get: jest.fn(async (path: string) => {
      if (path.startsWith('/crm/v4/users')) return { status: 200, body: { users: [{ id: 'zm', full_name: 'Moonoy Admin' }, { id: 'zg', full_name: 'Grace' }] } };
      if (path === '/crm/v4/Leads/actions/count') return { status: 200, body: { count: counts?.Leads ?? leads.length } };
      if (path === '/crm/v4/Contacts/actions/count') return { status: 200, body: { count: 0 } };
      return { status: 404, body: null };
    }),
  };
}

const lead = (id: string, created: string, o: any = {}) => ({ id, Created_Time: created, Lead_Status: 'Active', Lead_Source: 'Facebook Ads', Owner: { id: 'zm' }, First_Name: 'A', Last_Name: id, ...o });
const audit = { log: jest.fn() } as any;

describe('the import', () => {
  it('takes the limit, oldest first; owners map to Osman, others unassigned; Online Lead; no follow-up date', async () => {
    const db = fakeDb();
    const z = fakeZoho([
      lead('L3', '2026-11-20T10:00:00+07:00', { Email: 'c@x.co' }),
      lead('L1', '2026-10-01T10:00:00+07:00', { Email: 'a@x.co' }),
      lead('L2', '2024-01-01T10:00:00+07:00', { Email: 'b@x.co', Owner: { id: 'zg' } }),
    ]);
    const res = await new ZohoImportService(db.prisma, z as any, audit).runImport('u1', 2);
    expect(res).toMatchObject({ created: 2, linked: 0, remaining: 1, ownerMissing: [] });
    const [first, second] = db.customers;
    expect(first.externalRecordId).toBe('zoho:Leads:L2'); // oldest first
    expect(first.ownerIds).toEqual([]); // Grace → unassigned
    expect(first.dataScope).toBe('legacy');
    expect(second.ownerIds).toEqual([OSMAN]); // Moonoy Admin → Osman
    expect(second.dataScope).toBe('operational');
    for (const c of db.customers) {
      expect(c.leadType).toBe('online');
      expect(c.onlineChannel).toBe('facebook');
      expect(c.nextFollowUpAt).toBeUndefined();
    }
    expect(db.records.filter((r) => r.kind === 'attribution')).toHaveLength(2);
  });

  it('the same person twice in Zoho becomes one customer; the later record joins it', async () => {
    const db = fakeDb();
    const z = fakeZoho([lead('L1', '2026-10-01T10:00:00+07:00', { Email: 'same@x.co' }), lead('L2', '2026-10-05T10:00:00+07:00', { Email: 'SAME@x.co' })]);
    const res = await new ZohoImportService(db.prisma, z as any, audit).runImport('u1', 50);
    expect(res).toMatchObject({ created: 1, linked: 1 });
    expect(db.records.find((r) => r.kind === 'zoho_link')?.data.zohoId).toBe('zoho:Leads:L2');
  });

  it('joining an existing customer fills only what is blank, never overwrites', async () => {
    const db = fakeDb({ customers: [{ id: 'old', email: null, phone: '0811111111', mobile: null, name: 'Existing' }] });
    const z = fakeZoho([lead('L1', '2026-10-01T10:00:00+07:00', { Phone: '+66811111111', Email: 'new@x.co', Mobile: '0899' })]);
    const res = await new ZohoImportService(db.prisma, z as any, audit).runImport('u1', 50);
    expect(res).toMatchObject({ created: 0, linked: 1 });
    expect(db.customers[0]).toMatchObject({ email: 'new@x.co', phone: '0811111111', mobile: '0899', name: 'Existing' });
    expect(db.customers[0].leadType).toBeUndefined(); // an existing customer keeps its own source and owner
  });

  it('a second run imports nothing twice', async () => {
    const db = fakeDb({ customers: [{ id: 'old', email: 'x@x.co' }] });
    const z = fakeZoho([lead('L1', '2026-10-01T10:00:00+07:00', { Email: 'x@x.co' }), lead('L2', '2026-10-02T10:00:00+07:00', { Email: 'y@x.co' })]);
    const svc = new ZohoImportService(db.prisma, z as any, audit);
    await svc.runImport('u1', 50);
    const again = await svc.runImport('u1', 50);
    expect(again).toMatchObject({ created: 0, linked: 0, alreadyImported: 2 });
    expect(db.records.filter((r) => r.kind === 'zoho_link')).toHaveLength(1);
  });

  it('the Zoho owner is kept as a record, never as owner_name (a named owner would hide the lead from "unassigned")', async () => {
    const db = fakeDb();
    const z = fakeZoho([lead('L1', '2024-01-01T10:00:00+07:00', { Owner: { id: 'zg' } })]);
    await new ZohoImportService(db.prisma, z as any, audit).runImport('u1', 50);
    expect(db.customers[0].ownerName).toBeNull();
    expect(db.customers[0].ownerIds).toEqual([]);
    expect(db.records.find((r) => r.kind === 'zoho_owner')?.data).toEqual({ name: 'Grace' });
  });

  it('the repair moves names written into owner_name into records, only on Zoho imports, once', async () => {
    const db = fakeDb({ customers: [
      { id: 'z1', dataSource: 'zoho_import', ownerName: 'Grace', ownerIds: [] },
      { id: 'v1', dataSource: 'venio_import', ownerName: 'Venio Seller', ownerIds: [] },
    ] });
    db.prisma.customerLead.findMany = async ({ where }: any) => db.customers.filter((c) => c.dataSource === where.dataSource && c.ownerName != null);
    db.prisma.customerRecord.findMany = async ({ where }: any) => db.records.filter((r) => r.kind === where.kind && where.customerLeadId.in.includes(r.customerLeadId));
    db.prisma.customerRecord.createMany = async ({ data }: any) => { for (const d of data) db.records.push({ id: `r${db.records.length}`, ...d }); return { count: data.length }; };
    db.prisma.customerLead.updateMany = async ({ where, data }: any) => { for (const c of db.customers) if (where.id.in.includes(c.id) && c.dataSource === where.dataSource) Object.assign(c, data); };
    const svc = new ZohoImportService(db.prisma, fakeZoho([]) as any, audit);
    expect(await svc.repairOwnerNames('u1')).toEqual({ moved: 1 });
    expect(db.customers.find((c) => c.id === 'z1').ownerName).toBeNull();
    expect(db.customers.find((c) => c.id === 'v1').ownerName).toBe('Venio Seller');
    expect(db.records.filter((r) => r.kind === 'zoho_owner')).toHaveLength(1);
    expect(await svc.repairOwnerNames('u1')).toEqual({ moved: 0 });
  });

  it('refuses when the records read do not match the Zoho count', async () => {
    const db = fakeDb();
    const z = fakeZoho([lead('L1', '2026-10-01T10:00:00+07:00')], { Leads: 2 });
    await expect(new ZohoImportService(db.prisma, z as any, audit).runImport('u1', 50)).rejects.toThrow(/not importing/);
    expect(db.customers).toHaveLength(0);
  });
});

describe('a large run', () => {
  it('above 200 records it continues in the background and the batch finishes as completed', async () => {
    const db = fakeDb();
    const leads = Array.from({ length: 250 }, (_, i) => lead(`L${String(i).padStart(3, '0')}`, `2026-10-01T10:${String(i % 60).padStart(2, '0')}:00+07:00`, { Email: `p${i}@x.co` }));
    const svc = new ZohoImportService(db.prisma, fakeZoho(leads) as any, audit);
    const res = await svc.runImport('u1', 100000);
    expect(res.running).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(db.batches[0].status).toBe('completed');
    expect(db.customers).toHaveLength(250);
  });
});

describe('undo', () => {
  it('removes what the batch created and linked; keeps a customer someone has given a task; puts filled blanks back', async () => {
    const db = fakeDb({ customers: [{ id: 'old', email: null, phone: '0811111111' }] });
    const z = fakeZoho([
      lead('L1', '2026-10-01T10:00:00+07:00', { Email: 'a@x.co' }),
      lead('L2', '2026-10-02T10:00:00+07:00', { Email: 'b@x.co' }),
      lead('L3', '2026-10-03T10:00:00+07:00', { Phone: '0811111111', Email: 'filled@x.co' }),
    ]);
    const svc = new ZohoImportService(db.prisma, z as any, audit);
    const res = await svc.runImport('u1', 50);
    const kept = db.customers.find((c) => c.externalRecordId === 'zoho:Leads:L2');
    db.tasks.push({ customerLeadId: kept.id });
    expect(db.customers.find((c) => c.id === 'old').email).toBe('filled@x.co');

    const u = await svc.undoImport('u1', res.batchId);
    expect(u).toMatchObject({ removed: 1, kept: [kept.id], unlinked: 1 });
    expect(db.customers.map((c) => c.id).sort()).toEqual(['old', kept.id].sort());
    expect(db.customers.find((c) => c.id === 'old').email).toBeNull();
    expect(db.batches[0].status).toBe('rolled_back');
  });
});

describe('guards', () => {
  const ctl = readFileSync(join(__dirname, '..', '..', 'src', 'integrations', 'zoho', 'zoho.controller.ts'), 'utf8').replace(/\r\n/g, '\n');
  it('importing and undoing are for administrators, and the import needs confirm: true', () => {
    expect(ctl).toMatch(/@Roles\('admin', 'super_admin'\)\n  @Post\('import'\)/);
    expect(ctl).toMatch(/@Roles\('admin', 'super_admin'\)\n  @Post\('import\/:batchId\/undo'\)/);
    expect(ctl).toMatch(/if \(body\?\.confirm !== true\) throw new BadRequestException/);
  });
  it('a new customer never carries a follow-up date, so no reminder job picks it up', () => {
    const c = customerFromZoho('Leads', { id: '1', Created_Time: '2026-10-01T00:00:00+07:00' }, { ownerIds: [], batchId: 'b', userId: 'u', now: new Date(), scope: 'operational' });
    expect(Object.keys(c)).not.toContain('nextFollowUpAt');
    expect(Object.keys(c)).not.toContain('lastContactedAt');
  });
});
