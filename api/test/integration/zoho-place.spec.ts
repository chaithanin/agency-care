import { ROLES_KEY } from '../../src/auth/guards';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';
import { FEED_RECORD_KINDS, customerRecordTab } from '../../src/home/feed.rules';
import { PLACE_FIELDS, placeChange, placeFrom, placeShown, webPage } from '../../src/integrations/zoho/zoho-import.rules';
import { ZohoController } from '../../src/integrations/zoho/zoho.controller';
import { ZohoImportService } from '../../src/integrations/zoho/zoho-import.service';
import { ZohoSyncService } from '../../src/integrations/zoho/zoho-sync.service';

/**
 * City, country and first web page from Zoho (owner, 2026-12-08). A lead must arrive with or
 * without them, a place guessed from an IP address is not kept, and nothing but the customer's own
 * Zoho records is written.
 */

describe('what is kept', () => {
  it('a city and country somebody wrote', () => {
    expect(placeFrom({ City: '  Pattaya ', Country: 'Thailand', Lead_Source: 'Facebook Ads' })).toEqual({ city: 'Pattaya', country: 'Thailand' });
    expect(placeFrom({ City: 'พัทยา' })).toEqual({ city: 'พัทยา' });
    expect(placeFrom({ Country: 'Россия' })).toEqual({ country: 'Россия' });
    expect(placeFrom({})).toBeNull();
  });

  it('not a number, a placeholder, a paragraph or something that is not text', () => {
    for (const v of ['', '   ', '20150', '-', '-None-', 'N/A', 'unknown', '(not set)', 'x'.repeat(81), 7, null, ['Pattaya'], { name: 'Pattaya' }]) {
      expect(placeFrom({ City: v, Country: v })).toBeNull();
    }
  });

  it('on a tracked website visitor only the page: Zoho works the city and country out from the IP address', () => {
    expect(placeFrom({ City: 'Moscow', Country: 'Russia', First_Visited_URL: 'https://example.com/condo' })).toEqual({ page: 'https://example.com/condo' });
    for (const source of ['Chat', 'Live Chat', 'WebSite Visit']) expect(placeFrom({ City: 'Moscow', Country: 'Russia', Lead_Source: source })).toBeNull();
    // even when the page itself cannot be kept
    expect(placeFrom({ City: 'Moscow', First_Visited_URL: 'javascript:alert(1)' })).toBeNull();
  });

  it('a page address without its query and fragment, http(s) only', () => {
    expect(webPage('https://example.com/en/condo?gclid=abc&email=a@b.co#form')).toBe('https://example.com/en/condo');
    expect(webPage('http://example.com')).toBe('http://example.com/');
    expect(webPage('www.example.com/th')).toBe('https://www.example.com/th');
    expect(webPage(`https://example.com/${'a'.repeat(600)}`)).toBe('https://example.com/');
    for (const v of ['javascript:alert(1)', 'data:text/html,x', 'ftp://example.com/x', 'https://user:pass@example.com/', 'mailto:a@example.com', 'localhost/x', 'not a page', '', null, 5]) {
      expect(webPage(v)).toBeNull();
    }
  });
});

describe('where it is kept', () => {
  const place = { city: 'Pattaya', country: 'Thailand' };

  it('a Zoho record the import created gets a record of its own; a joined one keeps it inside its link', () => {
    expect(placeChange([], 'zoho:Leads:1', place)).toEqual({ create: { zohoId: 'zoho:Leads:1', ...place } });
    const link = { id: 'r1', kind: 'zoho_link', data: { zohoId: 'zoho:Leads:1', by: 'email', filled: { email: 'a@x.co' }, importBatchId: 'b1', place: null } };
    expect(placeChange([link], 'zoho:Leads:1', place)).toEqual({ id: 'r1', data: { ...link.data, place } });
    // another Zoho record's link is not this one's
    expect(placeChange([link], 'zoho:Leads:2', place)).toEqual({ create: { zohoId: 'zoho:Leads:2', ...place } });
  });

  it('the same again changes nothing, a new value replaces the old one, a blank never removes it', () => {
    const own = { id: 'r1', kind: 'zoho_place', data: { zohoId: 'zoho:Leads:1', ...place } };
    expect(placeChange([own], 'zoho:Leads:1', place)).toBeNull();
    expect(placeChange([own], 'zoho:Leads:1', { country: 'Thailand' })).toBeNull();
    expect(placeChange([own], 'zoho:Leads:1', { city: 'Bangkok' })).toEqual({ id: 'r1', data: { zohoId: 'zoho:Leads:1', city: 'Bangkok', country: 'Thailand' } });
  });

  it('shows the city and country of ONE Zoho record, and never an unsafe address', () => {
    expect(placeShown([])).toBeNull();
    expect(placeShown([{ kind: 'zoho_link', data: { zohoId: 'z', place: null } }])).toBeNull();
    expect(placeShown([
      { kind: 'zoho_link', data: { place: { country: 'Australia', page: 'https://example.com/a' } } },
      { kind: 'zoho_place', data: { city: 'Pattaya' } },
    ])).toEqual({ city: 'Pattaya', country: null, page: 'https://example.com/a' });
    expect(placeShown([{ kind: 'zoho_place', data: { page: 'javascript:alert(1)' } }])).toBeNull();
  });

  it('is data the record holds, not something a person did: it stays out of the activity feed', () => {
    expect(FEED_RECORD_KINDS).not.toContain('zoho_place');
    expect(customerRecordTab('zoho_place')).toBe('Zoho');
  });
});

// ─── the import, the sync, the webhook, a review decision and the one-off fill ───────────────

function setup(o: { customers?: any[]; records?: any[]; leads?: any[]; contacts?: any[]; refuse?: boolean; leadsCount?: number; reviewIds?: string[] } = {}) {
  let n = 0;
  const id = (p: string) => `${p}${++n}`;
  const customers: any[] = (o.customers ?? []).map((c) => ({ ...c }));
  const records: any[] = (o.records ?? []).map((r) => ({ ...r }));
  const batches: any[] = [{ id: 'b0', source: 'zoho_import', status: 'completed', createdAt: new Date(0), errors: { reviewIds: o.reviewIds ?? [] } }];
  let conn: any = { id: 'z', provider: 'zoho', status: 'active', syncEnabled: true, syncEnabledById: 'admin1', syncCursor: new Date('2026-12-08T02:00:00Z') };
  const pick = (x: any, select?: any) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, x[k]])) : x);
  const kindIs = (r: any, k: any) => (k?.in ? k.in.includes(r.kind) : r.kind === k);
  const customerUpdate = jest.fn();
  const prisma: any = {
    migrationsDone: true,
    integrationConnection: {
      findUnique: async () => conn,
      update: async ({ data }: any) => { conn = { ...conn, ...data }; return conn; },
      updateMany: async ({ where, data }: any) => {
        if (where.OR ? conn.syncRunningUntil && conn.syncRunningUntil > new Date() : conn.syncRunningUntil?.getTime() !== where.syncRunningUntil.getTime()) return { count: 0 };
        conn = { ...conn, ...data };
        return { count: 1 };
      },
    },
    customerLead: {
      findMany: async ({ where, select }: any = {}) => customers.filter((c) => !where?.importBatchId || c.importBatchId === where.importBatchId).map((c) => pick(c, select)),
      findUnique: async ({ where, select }: any) => { const c = customers.find((x) => x.id === where.id); return c ? pick(c, select) : null; },
      create: async ({ data, select }: any) => { const c = { id: id('c'), ...data, updatedAt: new Date() }; customers.push(c); return pick(c, select); },
      update: customerUpdate,
      deleteMany: async ({ where }: any) => { for (const i of where.id.in) customers.splice(customers.findIndex((c) => c.id === i), 1); },
    },
    customerRecord: {
      create: async ({ data }: any) => { const r = { id: id('r'), ...data }; records.push(r); return r; },
      createMany: jest.fn(async ({ data }: any) => { for (const d of data) records.push({ id: id('r'), ...d }); return { count: data.length }; }),
      update: jest.fn(async ({ where, data }: any) => Object.assign(records.find((r) => r.id === where.id), data)),
      findMany: async ({ where }: any) => records.filter((r) => kindIs(r, where.kind)
        && (!where.customerLeadId || r.customerLeadId === where.customerLeadId)
        && (!where.data || r.data?.importBatchId === where.data.equals)),
      delete: async ({ where }: any) => { records.splice(records.findIndex((r) => r.id === where.id), 1); },
      deleteMany: async ({ where }: any) => { for (let i = records.length - 1; i >= 0; i--) if (where.customerLeadId.in.includes(records[i].customerLeadId)) records.splice(i, 1); },
    },
    importBatch: {
      create: async ({ data }: any) => { const b = { id: id('b'), createdAt: new Date(), ...data }; batches.push(b); return b; },
      update: async ({ where, data }: any) => Object.assign(batches.find((b) => b.id === where.id), data),
      findUnique: async ({ where }: any) => batches.find((b) => b.id === where.id) ?? null,
      findMany: async () => batches.filter((b) => b.status === 'completed'),
    },
    employee: { findMany: async () => [{ id: 'emp-osman', code: 'Osman' }] },
    booking: { findMany: async () => [] }, task: { findMany: async () => [] }, officeVisit: { findMany: async () => [] }, appointment: { findMany: async () => [] },
    zohoActivity: { findMany: async () => [], count: async () => 0 },
    $executeRawUnsafe: async () => 0,
    $queryRawUnsafe: async () => [],
  };
  const asked: string[] = [];
  /** Zoho gives only the fields it was asked for, and refuses the whole read over one it does not have. */
  const answer = (fields: string[], rows: any[]) => {
    if (o.refuse && fields.some((f) => (PLACE_FIELDS as readonly string[]).includes(f))) return { status: 400, body: { code: 'INVALID_QUERY' } };
    if (!rows.length) return { status: 204, body: null };
    return { status: 200, body: { data: rows.map((r) => Object.fromEntries(['id', ...fields].filter((f) => f in r).map((f) => [f, r[f]]))), info: { more_records: false } } };
  };
  const of = (module: string) => (module === 'Leads' ? o.leads ?? [] : module === 'Contacts' ? o.contacts ?? [] : []);
  const zoho: any = {
    coql: jest.fn(async (q: string) => {
      asked.push(q);
      const m = /^select (.+) from (\w+) where (.+)$/.exec(q)!;
      const one = /^id = (\d+) /.exec(m[3]);
      return answer(m[1].split(', '), of(m[2]).filter((r) => !one || r.id === one[1]));
    }),
    get: jest.fn(async (path: string) => {
      asked.push(path);
      if (path.startsWith('/crm/v4/users')) return { status: 200, body: { users: [{ id: 'zm', full_name: 'Moonoy Admin' }] } };
      if (path.startsWith('/crm/v4/settings/fields')) return { status: 200, body: { fields: [] } };
      const count = /^\/crm\/v4\/(Leads|Contacts)\/actions\/count$/.exec(path);
      if (count) return { status: 200, body: { count: count[1] === 'Leads' ? o.leadsCount ?? of('Leads').length : of('Contacts').length } };
      const rec = /^\/crm\/v4\/(Leads|Contacts)\/(\d+)\?fields=(.+)$/.exec(path);
      return rec ? answer(rec[3].split(','), of(rec[1]).filter((r) => r.id === rec[2])) : { status: 204, body: null };
    }),
  };
  const audit: any = { log: jest.fn() };
  const importer = new ZohoImportService(prisma, zoho, audit);
  jest.spyOn((importer as any).logger, 'warn').mockImplementation(() => undefined);
  const sync = new ZohoSyncService(prisma, zoho, importer, audit);
  const places = () => records.filter((r) => r.kind === 'zoho_place');
  return { prisma, importer, sync, customers, records, places, asked, audit, customerUpdate, conn: () => conn };
}
const lead = (zid: string, o: any = {}) => ({
  id: zid, Created_Time: '2026-12-08T09:00:00+07:00', Modified_Time: '2026-12-08T09:30:00+07:00', Lead_Status: 'Active', Lead_Source: 'Facebook Ads',
  Owner: { id: 'zm' }, First_Name: 'New', Last_Name: zid, ...o,
});
const HERE = { City: 'Pattaya', Country: 'Thailand' };

describe('a lead arriving', () => {
  it('brings its city and country, by the sync, the webhook and the import alike', async () => {
    const runs: ((s: ReturnType<typeof setup>) => Promise<unknown>)[] = [
      (s) => s.sync.runSync('cron'), (s) => s.sync.fromWebhook({ module: 'Leads', id: '1' }), (s) => s.importer.runImport('admin1', 50),
    ];
    for (const run of runs) {
      const s = setup({ leads: [lead('1', { Email: 'a@x.co', ...HERE })] });
      await run(s);
      expect(s.customers).toHaveLength(1);
      expect(s.places()).toEqual([expect.objectContaining({ customerLeadId: s.customers[0].id, data: { zohoId: 'zoho:Leads:1', city: 'Pattaya', country: 'Thailand' } })]);
    }
  });

  it('a lead with none gets no empty record', async () => {
    const s = setup({ leads: [lead('1', { Email: 'a@x.co' })] });
    await s.sync.runSync('cron');
    expect(s.customers).toHaveLength(1);
    expect(s.places()).toHaveLength(0);
  });

  it('one that joins a customer keeps it inside the link, so Undo removes both', async () => {
    const s = setup({ customers: [{ id: 'own', email: 'a@x.co', phone: '1', mobile: '1', dataSource: 'manual' }], leads: [lead('1', { Email: 'a@x.co', ...HERE })] });
    const { batchId } = await s.sync.runSync('cron');
    expect(s.places()).toHaveLength(0);
    expect(s.records[0]).toMatchObject({ customerLeadId: 'own', kind: 'zoho_link', data: { zohoId: 'zoho:Leads:1', place: { city: 'Pattaya', country: 'Thailand' } } });
    await s.importer.undoImport('admin1', batchId!);
    expect(s.records).toHaveLength(0);
    expect(s.customers).toHaveLength(1);
  });

  it('Undo removes a created lead together with its place', async () => {
    const s = setup({ leads: [lead('1', { Email: 'a@x.co', ...HERE })] });
    const { batchId } = await s.sync.runSync('cron');
    await s.importer.undoImport('admin1', batchId!);
    expect(s.customers).toHaveLength(0);
    expect(s.records).toHaveLength(0);
  });

  it('a review decision keeps it too, as a new lead or a join', async () => {
    const twins = [{ id: 'a', email: 'a@x.co', phone: '1', mobile: '1' }, { id: 'b', email: 'a@x.co', phone: '1', mobile: '1' }];
    const asNew = setup({ customers: twins, leads: [lead('1', { Email: 'a@x.co', ...HERE })], reviewIds: ['zoho:Leads:1'] });
    const { customerId } = await asNew.importer.reviewDecide('m1', 'zoho:Leads:1', { action: 'new' });
    expect(asNew.places()).toEqual([expect.objectContaining({ customerLeadId: customerId, data: { zohoId: 'zoho:Leads:1', ...{ city: 'Pattaya', country: 'Thailand' } } })]);
    const joined = setup({ customers: twins, leads: [lead('1', { Email: 'a@x.co', ...HERE })], reviewIds: ['zoho:Leads:1'] });
    await joined.importer.reviewDecide('m1', 'zoho:Leads:1', { action: 'link', customerId: 'b' });
    expect(joined.records[0]).toMatchObject({ customerLeadId: 'b', kind: 'zoho_link', data: { place: { city: 'Pattaya', country: 'Thailand' } } });
  });

  it('arrives all the same when Zoho refuses these fields, and the sync page is told', async () => {
    const s = setup({ refuse: true, leads: [lead('1', { Email: 'a@x.co', ...HERE })] });
    const res = await s.sync.runSync('cron');
    expect(res).toMatchObject({ ok: true, leads: { created: 1 } });
    expect(res.warnings).toContain('Leads: Zoho refused City, Country, First_Visited_URL; read without them');
    expect(s.places()).toHaveLength(0);

    const hook = setup({ refuse: true, leads: [lead('1', { Email: 'a@x.co' })] });
    expect(await hook.sync.fromWebhook({ module: 'Leads', id: '1' })).toMatchObject({ status: 'applied', leads: { created: 1 } });
    const imp = setup({ refuse: true, leads: [lead('1', { Email: 'a@x.co' })] });
    expect(await imp.importer.runImport('admin1', 50)).toMatchObject({ created: 1 });
    const review = setup({ refuse: true, leads: [lead('1', { Email: 'a@x.co' })], reviewIds: ['zoho:Leads:1'] });
    expect(await review.importer.reviewDecide('m1', 'zoho:Leads:1', { action: 'new' })).toMatchObject({ ok: true });
  });

  it('the IP address and the browser position are never asked for', async () => {
    const s = setup({ leads: [lead('1', { Email: 'a@x.co' })], reviewIds: ['zoho:Leads:1'] });
    await s.sync.runSync('cron');
    await s.importer.reviewList();
    expect(s.asked.filter((q) => /Leads/.test(q)).length).toBeGreaterThan(1);
    expect(s.asked.join(' ')).not.toMatch(/\bip\b|ip_address|latitude|longitude|from_ip/i);
  });
});

describe('a lead already here, changed in Zoho', () => {
  const imported = { id: 'c1', name: 'Kept', email: 'a@x.co', phone: '1', mobile: '1', dataSource: 'zoho_import', externalRecordId: 'zoho:Leads:1' };

  it('gets its place updated without the customer being edited', async () => {
    const s = setup({ customers: [imported], records: [{ id: 'p1', customerLeadId: 'c1', kind: 'zoho_place', data: { zohoId: 'zoho:Leads:1', city: 'Bangkok' } }], leads: [lead('1', { Email: 'a@x.co', ...HERE })] });
    expect((await s.sync.runSync('cron')).leads).toMatchObject({ read: 1, created: 0, updated: 1 });
    expect(s.places()).toEqual([expect.objectContaining({ id: 'p1', data: { zohoId: 'zoho:Leads:1', city: 'Pattaya', country: 'Thailand' } })]);
    expect(s.customerUpdate).not.toHaveBeenCalled();
    expect(s.customers[0]).toEqual(imported);
    // the sync reads a 10-minute overlap again: the second time there is nothing to do
    expect((await s.sync.runSync('cron')).leads).toMatchObject({ read: 1, updated: 0 });
    expect(s.places()).toHaveLength(1);
  });

  it('on a joined customer only the link is written, the seller\'s fields never', async () => {
    const own = { id: 'own', email: null, phone: '1', mobile: null, dataSource: 'manual' };
    const s = setup({ customers: [own], records: [{ id: 'l1', customerLeadId: 'own', kind: 'zoho_link', data: { zohoId: 'zoho:Leads:1', by: 'phone', filled: {}, importBatchId: 'b0' } }], leads: [lead('1', { Email: 'new@x.co', ...HERE })] });
    await s.sync.runSync('cron');
    expect(s.records).toEqual([expect.objectContaining({ id: 'l1', data: { zohoId: 'zoho:Leads:1', by: 'phone', filled: {}, importBatchId: 'b0', place: { city: 'Pattaya', country: 'Thailand' } } })]);
    expect(s.customers[0]).toEqual(own);
  });
});

describe('"Fill existing leads"', () => {
  const start = (o: any = {}) => setup({
    customers: [
      { id: 'c1', dataSource: 'zoho_import', externalRecordId: 'zoho:Leads:1' },
      { id: 'c2', dataSource: 'zoho_import', externalRecordId: 'zoho:Leads:2' },
      { id: 'own', dataSource: 'manual' },
    ],
    records: [{ id: 'l1', customerLeadId: 'own', kind: 'zoho_link', data: { zohoId: 'zoho:Contacts:9', by: 'email', filled: { email: 'a@x.co' }, importBatchId: 'b0' } }],
    leads: [lead('1', HERE), lead('2'), lead('3', { ...HERE, Lead_Status: 'Duplicated' }), lead('4', { ...HERE, Lead_Source: 'Chat' })],
    contacts: [{ id: '9', Country: 'Australia' }],
    ...o,
  });

  it('saves the place of every customer here, creates and edits no customer, and counts what it did', async () => {
    const s = start();
    const before = JSON.stringify(s.customers);
    expect(await s.sync.fillPlaces('admin1')).toEqual({ read: 5, withPlace: 3, added: 1, updated: 1, unchanged: 0, notHere: 1, warnings: [] });
    expect(s.places()).toEqual([expect.objectContaining({ customerLeadId: 'c1', createdById: 'admin1', data: { zohoId: 'zoho:Leads:1', city: 'Pattaya', country: 'Thailand' } })]);
    // the link keeps everything its Undo needs
    expect(s.records.find((r) => r.id === 'l1').data).toEqual({ zohoId: 'zoho:Contacts:9', by: 'email', filled: { email: 'a@x.co' }, importBatchId: 'b0', place: { country: 'Australia' } });
    expect(JSON.stringify(s.customers)).toBe(before);
    expect(s.customerUpdate).not.toHaveBeenCalled();
    expect(s.conn().syncRunningUntil).toBeNull();
    // counts only in the history: no name, city or address
    expect(s.audit.log).toHaveBeenCalledWith('admin1', 'update', 'zoho_place', undefined, expect.objectContaining({ added: 1, updated: 1 }));
    expect(s.conn().syncCursor.toISOString()).toBe('2026-12-08T02:00:00.000Z'); // the sync's window is not its to move
  });

  it('run again, it finds nothing to do', async () => {
    const s = start();
    await s.sync.fillPlaces('admin1');
    const records = JSON.stringify(s.records);
    expect(await s.sync.fillPlaces('admin1')).toMatchObject({ added: 0, updated: 0, unchanged: 2 });
    expect(JSON.stringify(s.records)).toBe(records);
  });

  it('says so when Zoho refuses the fields or a read does not add up', async () => {
    const refused = await start({ refuse: true }).sync.fillPlaces('admin1');
    expect(refused).toMatchObject({ withPlace: 0, added: 0 });
    expect(refused.warnings).toHaveLength(2);
    expect((await start({ leadsCount: 10 }).sync.fillPlaces('admin1')).warnings).toEqual([expect.stringMatching(/Leads: read 4, Zoho counts 10/)]);
  });

  it('never runs beside another Zoho run, and not with the server\'s kill switch on', async () => {
    const s = start();
    s.conn().syncRunningUntil = new Date(Date.now() + 60_000);
    await expect(s.sync.fillPlaces('admin1')).rejects.toThrow(/synced or imported right now/);
    expect(s.conn().syncRunningUntil).not.toBeNull(); // the other run's claim is left alone
    process.env.ZOHO_SYNC_DISABLED = 'true';
    try {
      await expect(start().sync.fillPlaces('admin1')).rejects.toThrow(/ZOHO_SYNC_DISABLED/);
    } finally {
      delete process.env.ZOHO_SYNC_DISABLED;
    }
    expect(s.places()).toHaveLength(0);
  });

  it('a failure lets go of the claim, so the next sync is not blocked', async () => {
    const s = start();
    s.prisma.customerRecord.createMany.mockRejectedValueOnce(new Error('database went away'));
    await expect(s.sync.fillPlaces('admin1')).rejects.toThrow('database went away');
    expect(s.conn().syncRunningUntil).toBeNull();
    expect(await s.sync.fillPlaces('admin1')).toMatchObject({ added: 1, unchanged: 1 });
  });

  it('is for an administrator who confirms it', () => {
    const svc: any = { fillPlaces: jest.fn() };
    const ctl = new ZohoController({} as any, {} as any, svc);
    const as = (role: string) => ({ id: 'u1', role, activeRole: role }) as any;
    expect(Reflect.getMetadata(ROLES_KEY, ZohoController.prototype.fillPlaces)).toEqual(['admin', 'super_admin']);
    expect(() => ctl.fillPlaces(as('manager'), { confirm: true })).toThrow(/administrator/);
    expect(() => ctl.fillPlaces(as('admin'), {})).toThrow(/confirm: true/);
    expect(svc.fillPlaces).not.toHaveBeenCalled();
    ctl.fillPlaces(as('admin'), { confirm: true });
    expect(svc.fillPlaces).toHaveBeenCalledWith('u1');
  });
});

describe('the customer page', () => {
  const page = (records: any[]) => {
    const svc = Object.create(CustomerLeadService.prototype);
    svc.assertCustomerRecordAccess = jest.fn(async () => undefined);
    svc.prisma = {
      customerLead: { findUnique: async () => ({ id: 'c1', name: 'A', ownerIds: [] }) },
      dealStage: { findMany: async () => [] },
      zohoActivity: { findMany: async () => [], count: async () => 0 },
      customerRecord: { findMany: async ({ where }: any) => records.filter((r) => where.kind.in.includes(r.kind)) },
    };
    return svc as CustomerLeadService;
  };
  const records = [{ kind: 'zoho_place', data: { zohoId: 'zoho:Leads:1', city: 'Pattaya', page: 'https://example.com/condo' } }];
  const shown = { city: 'Pattaya', country: null, page: 'https://example.com/condo' };

  it('has the place in its details and on the Zoho tab', async () => {
    expect((await page(records).get('c1')).zohoPlace).toEqual(shown);
    expect((await page(records).zohoHistory('c1')).place).toEqual(shown);
    expect((await page([]).get('c1')).zohoPlace).toBeNull();
  });

  it('still opens when the place cannot be read', async () => {
    const svc = page(records);
    (svc as any).prisma.customerRecord.findMany = async () => { throw new Error('database'); };
    expect(await svc.get('c1')).toMatchObject({ id: 'c1', zohoPlace: null });
  });
});
