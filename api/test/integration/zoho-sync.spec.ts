import { IS_PUBLIC_KEY, ROLES_KEY } from '../../src/auth/guards';
import { ZohoController } from '../../src/integrations/zoho/zoho.controller';
import { ZohoImportService } from '../../src/integrations/zoho/zoho-import.service';
import { ZohoSyncService } from '../../src/integrations/zoho/zoho-sync.service';
import { parseWebhook, secretFrom, secretMatches } from '../../src/integrations/zoho/zoho-webhook.rules';
import {
  coqlParentRef, coqlWhere, durationSeconds, firstCursor, noteParentRef, pickFields, readSince, toActivityRow, when, zohoDateTime,
} from '../../src/integrations/zoho/zoho-history.rules';

/**
 * Zoho stages 3 and 4 (owner, 2026-11-27: "do Zoho stages 3 and 4"): the read-only activity
 * history, and the 30-minute one-way sync that is off until an administrator switches it on.
 */

describe('the history rules', () => {
  it('nests COQL conditions in pairs once there are more than two (Zoho refuses a flat a and b and c)', () => {
    expect(coqlWhere(['a'])).toBe('a');
    expect(coqlWhere(['a', 'b'])).toBe('a and b');
    expect(coqlWhere(['a', 'b', 'c'])).toBe('((a and b) and c)');
    expect(coqlWhere(['a', '', 'c'])).toBe('a and c');
  });

  it('writes the time COQL wants, in Bangkok time with its offset', () => {
    expect(zohoDateTime(new Date('2026-11-27T03:04:05.678Z'))).toBe('2026-11-27T10:04:05+07:00');
  });

  it('reads a little before the last run, and starts the first sync an hour before the last import', () => {
    expect(readSince(new Date('2026-11-27T10:00:00Z')).toISOString()).toBe('2026-11-27T09:50:00.000Z');
    expect(firstCursor(new Date('2026-11-26T15:00:00Z'))!.toISOString()).toBe('2026-11-26T14:00:00.000Z');
    expect(firstCursor(null)).toBeNull();
  });

  it('reads a call length written as seconds, mm:ss or hh:mm:ss', () => {
    expect(durationSeconds(95, null)).toBe(95);
    expect(durationSeconds('95', null)).toBe(95);
    expect(durationSeconds(null, '05:30')).toBe(330);
    expect(durationSeconds(null, '01:02:03')).toBe(3723);
    expect(durationSeconds(null, 'about five')).toBeNull();
  });

  it('a bare Zoho date is that day at Bangkok midnight', () => {
    expect(when('2026-11-20')!.toISOString()).toBe('2026-11-19T17:00:00.000Z');
    expect(when('not a date')).toBeNull();
  });

  it('finds the parent: What_Id for a lead, Who_Id for a contact, Contact_Name for a deal, Parent_Id for a note', () => {
    expect(coqlParentRef('Calls', 'Leads', { 'What_Id->Leads.id': '111' })).toBe('zoho:Leads:111');
    expect(coqlParentRef('Calls', 'Leads', { What_Id: { id: '112' } })).toBe('zoho:Leads:112');
    expect(coqlParentRef('Tasks', 'Contacts', { Who_Id: { id: '222' } })).toBe('zoho:Contacts:222');
    expect(coqlParentRef('Deals', 'Contacts', { Contact_Name: { id: '333' } })).toBe('zoho:Contacts:333');
    expect(noteParentRef({ $se_module: 'Leads', Parent_Id: { id: '444', name: 'x' } })).toBe('zoho:Leads:444');
    expect(noteParentRef({ Parent_Id: { id: '555', module: { api_name: 'Deals' } } })).toBe('zoho:Deals:555');
    // Zoho named no module (asking for named fields leaves $se_module out): the id alone is kept,
    // and the relink tries it as a lead, a contact and a deal (27 Nov: 0 of 1,538 notes had joined)
    expect(noteParentRef({ Parent_Id: { id: '556' } })).toBe('zoho:*:556');
    expect(noteParentRef({ Parent_Id: { name: 'x', id: '557' } })).toBe('zoho:*:557');
    expect(noteParentRef({ Parent_Id: null })).toBeNull();
    expect(coqlParentRef('Calls', 'Leads', { 'What_Id->Leads.id': 'not-an-id' })).toBeNull();
  });

  it('maps each module to one row; long text is cut, the owner name comes from Zoho users', () => {
    const names = new Map([['9', 'Moonoy Admin']]);
    const call = toActivityRow('Calls', {
      id: '1', Subject: 'Follow up', Call_Type: 'Outbound', Call_Start_Time: '2026-11-20T10:00:00+07:00', Call_Duration: '02:00',
      Call_Result: 'Interested', Description: 'x'.repeat(5000), Owner: { id: '9' }, Created_Time: '2026-11-20T09:00:00+07:00',
    }, 'zoho:Leads:7', names)!;
    expect(call).toMatchObject({ module: 'Calls', zohoId: '1', parentRef: 'zoho:Leads:7', title: 'Follow up', kind: 'Outbound', status: 'Interested', durationSec: 120, zohoOwner: 'Moonoy Admin' });
    expect(call.body!.length).toBe(4000);
    expect(call.occurredAt!.toISOString()).toBe('2026-11-20T03:00:00.000Z');
    const meeting = toActivityRow('Events', { id: '2', Event_Title: 'Show room', Start_DateTime: '2026-11-21T10:00:00+07:00', End_DateTime: '2026-11-21T11:30:00+07:00' }, null, names)!;
    expect(meeting).toMatchObject({ title: 'Show room', durationSec: 5400 });
    const deal = toActivityRow('Deals', { id: '3', Deal_Name: 'Unit A512', Stage: 'Closed Won', Amount: 3500000, Closing_Date: '2026-11-30' }, 'zoho:Contacts:8', names)!;
    expect(deal).toMatchObject({ title: 'Unit A512', status: 'Closed Won', amount: 3500000 });
    expect(toActivityRow('Notes', { Note_Content: 'no id' }, null, names)).toBeNull();
  });

  it('asks only for the optional fields the module has, never dropping the required ones', () => {
    const f = pickFields('Calls', new Set(['Subject', 'Call_Type', 'Call_Start_Time', 'Owner', 'Created_Time', 'Modified_Time']));
    expect(f).toEqual(['Subject', 'Call_Type', 'Call_Start_Time', 'Owner', 'Created_Time', 'Modified_Time']);
    expect(pickFields('Calls', null)).toContain('Description');
  });
});

// ─── the sync ────────────────────────────────────────────────────────────────────────────────

function fakeDb(seed: { customers?: any[]; conn?: any; batches?: any[] } = {}) {
  let n = 0;
  const id = (p: string) => `${p}${++n}`;
  const customers: any[] = (seed.customers ?? []).map((c) => ({ ...c }));
  const records: any[] = [];
  const batches: any[] = [...(seed.batches ?? [])];
  const raw: string[] = [];
  const rawArgs: unknown[][] = [];
  let conn: any = seed.conn === undefined
    ? { provider: 'zoho', status: 'active', syncEnabled: true, syncEnabledById: 'admin1', syncCursor: new Date('2026-11-27T02:00:00Z') }
    : seed.conn;
  const pick = (o: any, select?: any) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, o[k]])) : o);
  const prisma: any = {
    migrationsDone: true,
    integrationConnection: {
      findUnique: async () => conn,
      update: async ({ data }: any) => { conn = { ...conn, ...data }; return conn; },
      // the cross-instance claim: free when empty or lapsed
      updateMany: async ({ where, data }: any) => {
        if (!conn) return { count: 0 };
        if (where.OR) {
          // claim: free when empty or lapsed
          const lt = where.OR[1].syncRunningUntil.lt as Date;
          if (conn.syncRunningUntil && !(conn.syncRunningUntil < lt)) return { count: 0 };
        } else if ('syncRunningUntil' in where) {
          // renew / release: only the holder's own claim
          if (!conn.syncRunningUntil || conn.syncRunningUntil.getTime() !== where.syncRunningUntil.getTime()) return { count: 0 };
        }
        conn = { ...conn, ...data };
        return { count: 1 };
      },
    },
    customerLead: {
      findMany: async ({ select }: any = {}) => customers.map((c) => pick(c, select)),
      findUnique: async ({ where, select }: any) => { const c = customers.find((x) => x.id === where.id); return c ? pick(c, select) : null; },
      create: async ({ data, select }: any) => { const c = { id: id('c'), ...data }; customers.push(c); return pick(c, select); },
      update: async ({ where, data }: any) => { const c = customers.find((x) => x.id === where.id); Object.assign(c, data); return c; },
    },
    customerRecord: {
      create: async ({ data }: any) => { const r = { id: id('r'), ...data }; records.push(r); return r; },
      findMany: async ({ where }: any) => records.filter((r) => r.kind === where.kind),
    },
    importBatch: {
      create: async ({ data }: any) => { const b = { id: id('b'), createdAt: new Date(), ...data }; batches.push(b); return b; },
      update: async ({ where, data }: any) => { const b = batches.find((x) => x.id === where.id); Object.assign(b, data); return b; },
      findFirst: async ({ where }: any) => batches.filter((b) => b.source === where.source && b.status === where.status).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null,
    },
    employee: { findMany: async () => [{ id: 'emp-osman', code: 'Osman' }] },
    $executeRawUnsafe: jest.fn(async (sql: string, ...args: unknown[]) => { raw.push(sql); rawArgs.push(args); return 0; }),
    $queryRawUnsafe: jest.fn(async () => []),
  };
  return { prisma, customers, records, batches, raw, rawArgs, conn: () => conn };
}

/** A read-only fake: it has get and coql and nothing that could write to Zoho. */
function fakeZoho(o: { leads?: any[]; calls?: any[]; contactCalls?: any[]; failLeads?: boolean; contactsStatus?: number; byId?: Record<string, any> } = {}) {
  const queries: string[] = [];
  return {
    queries,
    coql: jest.fn(async (q: string) => {
      queries.push(q);
      // the webhook's read of ONE record by id
      const one = / from (Leads|Contacts) where id = (\d+) limit 1$/.exec(q);
      if (one) {
        const d = o.byId?.[`${one[1]}:${one[2]}`];
        return d ? { status: 200, body: { data: [d], info: { more_records: false } } } : { status: 204, body: null };
      }
      if (o.failLeads && q.includes(' from Leads ')) return { status: 500, body: null };
      const page1 = q.includes('id > 0');
      if (q.includes('Who_Id')) {
        if (o.contactsStatus) return { status: o.contactsStatus, body: { code: 'ERR' } };
        if (q.includes(' from Calls ') && page1) return { status: 200, body: { data: o.contactCalls ?? [], info: { more_records: false } } };
        return { status: 204, body: null };
      }
      if (q.includes(' from Leads ') && page1) return { status: 200, body: { data: o.leads ?? [], info: { more_records: false } } };
      if (q.includes(' from Calls ') && q.includes('What_Id->Leads.id') && page1) return { status: 200, body: { data: o.calls ?? [], info: { more_records: false } } };
      return { status: 204, body: null };
    }),
    get: jest.fn(async (path: string) => {
      if (path.startsWith('/crm/v4/users')) return { status: 200, body: { users: [{ id: 'zm', full_name: 'Moonoy Admin' }] } };
      if (path.startsWith('/crm/v4/settings/fields')) return { status: 200, body: { fields: [] } };
      return { status: 204, body: null };
    }),
  };
}

const audit = { log: jest.fn() } as any;
const lead = (lid: string, o: any = {}) => ({ id: lid, Created_Time: '2026-11-27T09:00:00+07:00', Modified_Time: '2026-11-27T09:30:00+07:00', Lead_Status: 'Active', Lead_Source: 'Facebook Ads', Owner: { id: 'zm' }, First_Name: 'New', Last_Name: lid, ...o });

function setup(db: ReturnType<typeof fakeDb>, z: ReturnType<typeof fakeZoho>) {
  const importer = new ZohoImportService(db.prisma, z as any, audit);
  return new ZohoSyncService(db.prisma, z as any, importer, audit);
}

describe('the 30-minute sync', () => {
  it('does nothing at all while the switch is off, or when the server says so', async () => {
    const off = fakeDb({ conn: { provider: 'zoho', status: 'active', syncEnabled: false } });
    const z = fakeZoho({ leads: [lead('L1', { Email: 'n@x.co' })] });
    await setup(off, z).scheduledSync();
    expect(z.coql).not.toHaveBeenCalled();

    const on = fakeDb();
    process.env.ZOHO_SYNC_DISABLED = 'true';
    try {
      await setup(on, z).scheduledSync();
      expect(z.coql).not.toHaveBeenCalled();
    } finally {
      delete process.env.ZOHO_SYNC_DISABLED;
    }
  });

  it('reads only what Zoho changed since the last run (less the overlap), and moves the cursor on', async () => {
    const db = fakeDb();
    const z = fakeZoho();
    const res = await setup(db, z).runSync('manual', 'admin1');
    expect(res.ok).toBe(true);
    const leadsQ = z.queries.find((q) => q.includes(' from Leads '))!;
    // cursor 02:00Z, less 10 minutes = 08:50 Bangkok
    expect(leadsQ).toContain(`(id > 0 and Modified_Time >= '2026-11-27T08:50:00+07:00')`);
    expect(db.conn().syncCursor.getTime()).toBeGreaterThan(new Date('2026-11-27T02:00:00Z').getTime());
    // a quiet half hour leaves no batch behind
    expect(db.batches).toHaveLength(0);
  });

  it('a new Zoho lead becomes an Online Lead under the person who switched the sync on — no follow-up date, no owner name', async () => {
    const db = fakeDb();
    const res = await setup(db, fakeZoho({ leads: [lead('L9', { Email: 'new@x.co' })] })).runSync('cron');
    expect(res.leads).toMatchObject({ read: 1, created: 1 });
    const c = db.customers[0];
    expect(c).toMatchObject({ leadType: 'online', dataSource: 'zoho_import', externalRecordId: 'zoho:Leads:L9', importedByUserId: 'admin1', ownerIds: ['emp-osman'], ownerName: null });
    expect(c.nextFollowUpAt).toBeUndefined();
    // the batch is what the review screen and Undo read
    expect(db.batches[0]).toMatchObject({ source: 'zoho_import', status: 'completed', createdCount: 1 });
    expect(c.importBatchId).toBe(db.batches[0].id);
  });

  it('a lead the import created only gets its blanks filled — past @updatedAt, so Undo still sees it as untouched', async () => {
    const db = fakeDb({ customers: [{ id: 'c1', name: 'Kept name', status: 'active', ownerIds: ['emp-seller'], email: null, phone: '0812345678', mobile: null, dataSource: 'zoho_import', externalRecordId: 'zoho:Leads:L1' }] });
    const res = await setup(db, fakeZoho({ leads: [lead('L1', { Email: 'filled@x.co', Phone: '0899999999', Lead_Status: 'Not Interested', Full_Name: 'Zoho name' })] })).runSync('cron');
    expect(res.leads).toMatchObject({ read: 1, created: 0, updated: 1 });
    // name, status, owner and the phone it had are never touched: no Prisma update at all
    expect(db.customers[0]).toMatchObject({ name: 'Kept name', status: 'active', ownerIds: ['emp-seller'], email: null, phone: '0812345678' });
    const i = db.raw.findIndex((q) => q.startsWith('UPDATE "customer_leads"'));
    expect(db.raw[i]).toBe(`UPDATE "customer_leads" SET "email" = COALESCE(NULLIF("email", ''), $2) WHERE "id" = $1`);
    expect(db.rawArgs[i]).toEqual(['c1', 'filled@x.co']);
  });

  it('a customer Agency Care had before (joined by a link) is never filled by the sync', async () => {
    const db = fakeDb({ customers: [{ id: 'c2', name: 'Own customer', email: null, phone: '0812345678', dataSource: 'manual' }] });
    db.records.push({ id: 'r1', customerLeadId: 'c2', kind: 'zoho_link', data: { zohoId: 'zoho:Leads:L2' } });
    const res = await setup(db, fakeZoho({ leads: [lead('L2', { Email: 'other@x.co' })] })).runSync('cron');
    expect(res.leads).toMatchObject({ read: 1, updated: 0 });
    expect(db.raw.some((q) => q.startsWith('UPDATE "customer_leads"'))).toBe(false);
  });

  it('a failed read does not move the cursor, so the next run reads the same window again', async () => {
    const db = fakeDb();
    const before = db.conn().syncCursor;
    const res = await setup(db, fakeZoho({ failLeads: true })).runSync('cron');
    expect(res.ok).toBe(false);
    expect(db.conn().syncCursor).toBe(before);
    expect(db.conn().lastSyncResult).toMatchObject({ ok: false });
  });

  it('one instance at a time: while another holds the claim nothing is read or written; a lapsed claim is taken over', async () => {
    const db = fakeDb();
    db.conn().syncRunningUntil = new Date(Date.now() + 60_000);
    const z = fakeZoho({ leads: [lead('L5', { Email: 'five@x.co' })] });
    await expect(setup(db, z).runSync('manual', 'admin1')).rejects.toThrow(/synced or imported right now/);
    expect(z.coql).not.toHaveBeenCalled();
    expect(db.customers).toHaveLength(0);

    db.conn().syncRunningUntil = new Date(Date.now() - 60_000);
    const res = await setup(db, z).runSync('manual', 'admin1');
    expect(res.leads.created).toBe(1);
    expect(db.conn().syncRunningUntil).toBeNull();
  });

  it('the server kill switch stops "Sync now" and the history load too, not only the schedule', async () => {
    process.env.ZOHO_SYNC_DISABLED = 'true';
    try {
      const db = fakeDb();
      const z = fakeZoho({ leads: [lead('L6', { Email: 'six@x.co' })] });
      await expect(setup(db, z).runSync('manual', 'admin1')).rejects.toThrow(/ZOHO_SYNC_DISABLED/);
      await expect(setup(db, z).loadHistory('admin1')).rejects.toThrow(/ZOHO_SYNC_DISABLED/);
      expect(z.coql).not.toHaveBeenCalled();
    } finally {
      delete process.env.ZOHO_SYNC_DISABLED;
    }
  });

  it('a run that fails part-way marks its batch failed, never leaves it "running"', async () => {
    const db = fakeDb();
    db.prisma.customerRecord.create = async () => { throw new Error('database went away'); };
    const res = await setup(db, fakeZoho({ leads: [lead('L7', { Email: 'seven@x.co', Ad_Campaign: 'C' })] })).runSync('cron');
    expect(res.ok).toBe(false);
    expect(db.batches[0]).toMatchObject({ status: 'failed' });
    expect(db.conn().syncCursor.toISOString()).toBe('2026-11-27T02:00:00.000Z');
  });

  it('a failed scheduled run throws, so the Cron Health page shows it; another run holding the claim does not', async () => {
    const failing = setup(fakeDb(), fakeZoho({ failLeads: true }));
    const errors = jest.spyOn((failing as any).logger, 'error').mockImplementation(() => undefined);
    await failing.scheduledSync();
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/ZohoSyncService\.scheduledSync failed: Zoho sync failed/));

    const busyDb = fakeDb();
    busyDb.conn().syncRunningUntil = new Date(Date.now() + 60_000);
    const busy = setup(busyDb, fakeZoho());
    const quiet = jest.spyOn((busy as any).logger, 'error').mockImplementation(() => undefined);
    const pause = jest.spyOn(busy as any, 'pause').mockResolvedValue(undefined);
    await busy.scheduledSync();
    expect(quiet).not.toHaveBeenCalled();
    // it waited twice for a short holder (a webhook) before letting the half hour go
    expect(pause).toHaveBeenCalledTimes(2);
  });

  it('the scheduled run waits out a webhook\'s short claim instead of skipping the half hour', async () => {
    const db = fakeDb();
    db.conn().syncRunningUntil = new Date(Date.now() + 60_000);
    const z = fakeZoho({ leads: [lead('L8', { Email: 'eight@x.co' })] });
    const svc = setup(db, z);
    // the webhook lets go while the run waits
    jest.spyOn(svc as any, 'pause').mockImplementation(async () => { db.conn().syncRunningUntil = null; });
    await svc.scheduledSync();
    expect(db.customers).toHaveLength(1);
    expect(db.conn().lastSyncResult).toMatchObject({ ok: true, trigger: 'cron' });
  });

  it('while a sync holds the claim, a review decision, an Undo and an import are refused — never two writers', async () => {
    const db = fakeDb();
    db.conn().syncRunningUntil = new Date(Date.now() + 60_000);
    const importer = new ZohoImportService(db.prisma, fakeZoho() as any, audit);
    await expect(importer.reviewDecide('admin1', 'zoho:Leads:1', { action: 'new' })).rejects.toThrow(/synced or imported right now/);
    await expect(importer.undoImport('admin1', 'b1')).rejects.toThrow(/synced or imported right now/);
    await expect(importer.runImport('admin1', 50)).rejects.toThrow(/synced or imported right now/);
    expect(importer.busy).toBe(false);
    // the sync's claim is untouched by the refusals
    expect(db.conn().syncRunningUntil.getTime()).toBeGreaterThan(Date.now());
  });

  it('switching on needs a finished import to start from', async () => {
    const db = fakeDb({ conn: { provider: 'zoho', status: 'active', syncEnabled: false, syncCursor: null } });
    const svc = setup(db, fakeZoho());
    await expect(svc.setEnabled('admin1', true)).rejects.toThrow(/Import from Zoho first/);
    db.batches.push({ id: 'b0', source: 'zoho_import', status: 'completed', createdAt: new Date('2026-11-26T15:00:00Z') });
    await svc.setEnabled('admin1', true);
    expect(db.conn()).toMatchObject({ syncEnabled: true, syncEnabledById: 'admin1' });
    expect(db.conn().syncCursor.toISOString()).toBe('2026-11-26T14:00:00.000Z');
  });
});

describe('the history', () => {
  it('reads activities on leads through What_Id and saves them keyed, then joins them to customers', async () => {
    const db = fakeDb();
    const z = fakeZoho({ calls: [{ id: '501', Subject: 'Intro call', Call_Type: 'Outbound', 'What_Id->Leads.id': '77' }] });
    const res = await setup(db, z).runSync('manual', 'admin1');
    expect(res.activities).toEqual({ Calls: 1 });
    const callsQ = z.queries.find((q) => q.includes(' from Calls ') && q.includes('What_Id'))!;
    expect(callsQ).toMatch(/^select .*'What_Id->Leads\.id' from Calls where \(\('What_Id->Leads\.id' is not null and id > 0\) and Modified_Time >= '/);
    const insert = db.raw.find((s) => s.includes('INSERT INTO "zoho_activities"'))!;
    expect(insert).toContain('ON CONFLICT ("module", "zoho_id") DO UPDATE');
    // every row is re-decided (an undone link or a moved activity never stays on the wrong customer)
    const relink = db.raw.find((s) => s.includes('COALESCE('))!;
    expect(relink).toContain('c."external_record_id" IN (x."lead_ref", x."contact_ref", x."parent_ref")');
    // a note with no module named is tried as a lead, a contact and a Zoho deal
    expect(relink).toContain("'zoho:Leads:' || substr(y.\"parent_ref\", 8)");
    expect(relink).toContain('d."zoho_id" = x."any_id"');
    expect(relink).toContain(`r."kind" = 'zoho_link'`);
    expect(relink).toContain('a."customer_lead_id" IS DISTINCT FROM t."cid"');
    expect(relink).not.toMatch(/customer_lead_id" IS NULL/);
  });

  it('if Zoho will not accept the contact-link query (400), the rest is still read and the page is told', async () => {
    const db = fakeDb();
    const res = await setup(db, fakeZoho({ contactsStatus: 400, calls: [{ id: '502', 'What_Id->Leads.id': '78' }] })).runSync('manual', 'admin1');
    expect(res.ok).toBe(true);
    expect(res.activities).toEqual({ Calls: 1 });
    expect(res.warnings.join(' ')).toMatch(/via contacts/);
  });

  it('any other failure of the contact-link read (rate limit, outage) fails the run and keeps the cursor', async () => {
    for (const status of [429, 500, 401]) {
      const db = fakeDb();
      const res = await setup(db, fakeZoho({ contactsStatus: status })).runSync('cron');
      expect(res.ok).toBe(false);
      expect(db.conn().syncCursor.toISOString()).toBe('2026-11-27T02:00:00.000Z');
    }
  });

  it('an activity on both a contact and a lead is saved once (two in one INSERT would fail every run)', async () => {
    const db = fakeDb();
    const res = await setup(db, fakeZoho({
      contactCalls: [{ id: '504', Subject: 'Both', Who_Id: { id: '90' } }],
      calls: [{ id: '504', Subject: 'Both', 'What_Id->Leads.id': '91' }],
    })).runSync('manual', 'admin1');
    expect(res.activities).toEqual({ Calls: 1 });
    const i = db.raw.findIndex((q) => q.includes('INSERT INTO "zoho_activities"'));
    // kept on its lead
    expect(db.rawArgs[i].slice(0, 3)).toEqual(['Calls', '504', 'zoho:Leads:91']);
  });

  it('never creates an Agency Care task or deal from Zoho', async () => {
    const db = fakeDb();
    db.prisma.task = { create: jest.fn() };
    db.prisma.booking = { create: jest.fn() };
    await setup(db, fakeZoho({ calls: [{ id: '503', Subject: 'Task-like', 'What_Id->Leads.id': '79' }] })).runSync('manual', 'admin1');
    expect(db.prisma.task.create).not.toHaveBeenCalled();
    expect(db.prisma.booking.create).not.toHaveBeenCalled();
  });
});

describe('who may do what', () => {
  it('RolesGuard lets managers past every list, so the three admin actions refuse a manager themselves', () => {
    const svc: any = { loadHistory: jest.fn(), setEnabled: jest.fn(), runSync: jest.fn() };
    const ctl = new ZohoController({} as any, {} as any, svc);
    const manager = { id: 'm1', role: 'manager', activeRole: 'manager' } as any;
    expect(() => ctl.loadHistory(manager, { confirm: true })).toThrow(/administrator/);
    expect(() => ctl.setSyncEnabled(manager, { enabled: true })).toThrow(/administrator/);
    expect(() => ctl.runSync(manager, { confirm: true })).toThrow(/administrator/);
    expect(svc.setEnabled).not.toHaveBeenCalled();
    const admin = { id: 'a1', role: 'admin', activeRole: 'admin' } as any;
    ctl.setSyncEnabled(admin, { enabled: true });
    expect(svc.setEnabled).toHaveBeenCalledWith('a1', true);
  });

  const roles = (m: keyof ZohoController) => Reflect.getMetadata(ROLES_KEY, ZohoController.prototype[m]);
  it('switching the sync, running it and loading the history are for administrators; managers may look', () => {
    expect(roles('setSyncEnabled')).toEqual(['admin', 'super_admin']);
    expect(roles('runSync')).toEqual(['admin', 'super_admin']);
    expect(roles('loadHistory')).toEqual(['admin', 'super_admin']);
    expect(roles('syncState')).toEqual(['admin', 'super_admin', 'manager']);
  });
});

// ─── real time: Zoho's webhook (owner, 2026-12-03) ───────────────────────────────────────────

describe('the webhook rules', () => {
  it('the secret is compared in constant time; a wrong, empty or unset one never matches', () => {
    expect(secretMatches('s3cret-value', 's3cret-value')).toBe(true);
    expect(secretMatches(' s3cret-value ', 's3cret-value')).toBe(true);
    expect(secretMatches('s3cret-valuE', 's3cret-value')).toBe(false);
    expect(secretMatches('short', 's3cret-value')).toBe(false); // a different length is just "no"
    expect(secretMatches('', 's3cret-value')).toBe(false);
    expect(secretMatches('anything', '')).toBe(false);
    expect(secretMatches('anything', undefined)).toBe(false);
    expect(secretMatches(123 as any, '123')).toBe(false);
  });

  it('takes the secret from the header, else from a `secret` body parameter', () => {
    expect(secretFrom({ 'x-webhook-secret': 'h' }, { secret: 'b' })).toBe('h');
    expect(secretFrom({}, { secret: 'b' })).toBe('b');
    expect(secretFrom({ 'x-webhook-secret': ['h1', 'h2'] }, {})).toBe('h1');
    expect(secretFrom({}, {})).toBeNull();
    expect(secretFrom({}, null)).toBeNull();
  });

  it('reads only which record: a digits-only id and Leads or Contacts', () => {
    expect(parseWebhook({ id: '5725767000012345678' })).toEqual({ module: 'Leads', id: '5725767000012345678' });
    expect(parseWebhook({ id: 5001, module: 'contacts' })).toEqual({ module: 'Contacts', id: '5001' });
    expect(parseWebhook({ id: ' 5001 ', module: 'Leads', Email: 'ignored@x.co' })).toEqual({ module: 'Leads', id: '5001' });
    expect(parseWebhook({ id: '5001 or 1=1' })).toHaveProperty('error');
    expect(parseWebhook({ id: '' })).toHaveProperty('error');
    expect(parseWebhook({})).toHaveProperty('error');
    expect(parseWebhook({ id: '5001', module: 'Deals' })).toHaveProperty('error');
  });
});

describe('the webhook', () => {
  const zohoLead = (zid: string, o: any = {}) => lead(zid, o);

  it('a new Zoho lead arrives at once, the same as the sync would make it - and the sync\'s own state is untouched', async () => {
    const db = fakeDb();
    const cursor = db.conn().syncCursor;
    // a lead made in Zoho just now - the case the webhook is for
    const z = fakeZoho({ byId: { 'Leads:5001': zohoLead('5001', { Email: 'now@x.co', Created_Time: new Date().toISOString() }) } });
    const out = await setup(db, z).fromWebhook({ module: 'Leads', id: '5001' });
    expect(out).toMatchObject({ status: 'applied', module: 'Leads', id: '5001', leads: { read: 1, created: 1 } });
    expect(z.queries).toEqual([expect.stringMatching(/^select .* from Leads where id = 5001 limit 1$/)]);
    expect(db.customers[0]).toMatchObject({
      leadType: 'online', dataSource: 'zoho_import', externalRecordId: 'zoho:Leads:5001', importedByUserId: 'admin1', email: 'now@x.co',
    });
    expect(db.customers[0].responseDueAt).toBeInstanceOf(Date); // answered within the hour, as a synced lead is
    expect(db.batches[0]).toMatchObject({ status: 'completed', fileName: 'zoho sync webhook', createdCount: 1 });
    // the 30-minute window and its "last run" are not the webhook's to move
    expect(db.conn().syncCursor).toBe(cursor);
    expect(db.conn().lastSyncResult).toBeUndefined();
    expect(db.conn().syncRunningUntil).toBeNull(); // claim given back
  });

  it('the same call twice changes nothing twice', async () => {
    const db = fakeDb();
    const z = fakeZoho({ byId: { 'Leads:5002': zohoLead('5002', { Email: 'twice@x.co' }) } });
    const svc = setup(db, z);
    await svc.fromWebhook({ module: 'Leads', id: '5002' });
    const again = await svc.fromWebhook({ module: 'Leads', id: '5002' });
    expect(again).toMatchObject({ status: 'applied', leads: { read: 1, created: 0 } });
    expect(db.customers).toHaveLength(1);
  });

  it('a record Zoho does not have writes nothing', async () => {
    const db = fakeDb();
    const out = await setup(db, fakeZoho()).fromWebhook({ module: 'Contacts', id: '404' });
    expect(out).toMatchObject({ status: 'not_found', module: 'Contacts' });
    expect(db.customers).toHaveLength(0);
    expect(db.batches).toHaveLength(0);
    expect(db.conn().syncRunningUntil).toBeNull();
  });

  it('obeys the server kill switch, the sync switch and the connection', async () => {
    const z = fakeZoho({ byId: { 'Leads:5003': zohoLead('5003', { Email: 'x@x.co' }) } });
    process.env.ZOHO_SYNC_DISABLED = 'true';
    try {
      expect(await setup(fakeDb(), z).fromWebhook({ module: 'Leads', id: '5003' })).toMatchObject({ status: 'disabled' });
    } finally {
      delete process.env.ZOHO_SYNC_DISABLED;
    }
    const off = fakeDb({ conn: { provider: 'zoho', status: 'active', syncEnabled: false } });
    expect(await setup(off, z).fromWebhook({ module: 'Leads', id: '5003' })).toMatchObject({ status: 'sync_off' });
    const gone = fakeDb({ conn: null });
    expect(await setup(gone, z).fromWebhook({ module: 'Leads', id: '5003' })).toMatchObject({ status: 'not_connected' });
    expect(z.coql).not.toHaveBeenCalled();
  });

  it('while another run holds the data it waits a little, then leaves the lead to the 30-minute sync', async () => {
    const db = fakeDb();
    db.conn().syncRunningUntil = new Date(Date.now() + 60_000);
    const z = fakeZoho({ byId: { 'Leads:5004': zohoLead('5004', { Email: 'later@x.co' }) } });
    const svc = setup(db, z);
    const pause = jest.spyOn(svc as any, 'pause').mockResolvedValue(undefined);
    const out = await svc.fromWebhook({ module: 'Leads', id: '5004' });
    expect(out).toMatchObject({ status: 'deferred' });
    expect(pause).toHaveBeenCalled();
    expect(z.coql).not.toHaveBeenCalled();
    expect(db.customers).toHaveLength(0);
  });

  it('two calls at once take turns on one server - both are applied, neither is lost', async () => {
    const db = fakeDb();
    const z = fakeZoho({ byId: { 'Leads:6001': zohoLead('6001', { Email: 'a@x.co' }), 'Leads:6002': zohoLead('6002', { Email: 'b@x.co' }) } });
    const svc = setup(db, z);
    const [a, b] = await Promise.all([svc.fromWebhook({ module: 'Leads', id: '6001' }), svc.fromWebhook({ module: 'Leads', id: '6002' })]);
    expect([a.status, b.status]).toEqual(['applied', 'applied']);
    expect(db.customers.map((c) => c.externalRecordId).sort()).toEqual(['zoho:Leads:6001', 'zoho:Leads:6002']);
  });

  it('a full queue is left to the sync rather than piling up', async () => {
    const svc = setup(fakeDb(), fakeZoho());
    (svc as any).webhookWaiting = 50;
    expect(await svc.fromWebhook({ module: 'Leads', id: '7001' })).toMatchObject({ status: 'deferred' });
  });

  it('the Settings page learns whether the webhook is set up and what this server last heard - never the secret', async () => {
    const db = fakeDb();
    const svc = setup(db, fakeZoho());
    process.env.ZOHO_WEBHOOK_SECRET = 'top-secret';
    try {
      await svc.fromWebhook({ module: 'Leads', id: '8001' });
      const st = await svc.state();
      expect(st.webhook).toMatchObject({ configured: true, path: '/api/integrations/zoho/webhook', lastOnThisServer: { status: 'not_found' } });
      expect(JSON.stringify(st)).not.toContain('top-secret');
    } finally {
      delete process.env.ZOHO_WEBHOOK_SECRET;
    }
    expect((await svc.state()).webhook.configured).toBe(false);
  });
});

describe('the webhook endpoint', () => {
  const fakeRes = () => {
    const r: any = { code: 0, body: null };
    r.status = (c: number) => { r.code = c; return r; };
    r.json = (b: unknown) => { r.body = b; return r; };
    return r;
  };
  const req = (body: any, headers: Record<string, string> = {}) => ({ body, headers, ip: '203.0.113.9' }) as any;
  const ctlWith = (sync: any) => {
    const ctl = new ZohoController({} as any, {} as any, sync);
    jest.spyOn((ctl as any).logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn((ctl as any).logger, 'error').mockImplementation(() => undefined);
    return ctl;
  };
  afterEach(() => { delete process.env.ZOHO_WEBHOOK_SECRET; });

  it('is closed (503) until the secret is configured', async () => {
    const sync = { fromWebhook: jest.fn() };
    const res = fakeRes();
    await ctlWith(sync).webhook(req({ id: '1', secret: 'x' }), res);
    expect(res.code).toBe(503);
    expect(sync.fromWebhook).not.toHaveBeenCalled();
  });

  it('refuses a wrong or missing secret (401) and a bad id (400) before touching anything', async () => {
    process.env.ZOHO_WEBHOOK_SECRET = 'top-secret';
    const sync = { fromWebhook: jest.fn() };
    const ctl = ctlWith(sync);
    const r1 = fakeRes(); await ctl.webhook(req({ id: '1', secret: 'wrong' }), r1);
    const r2 = fakeRes(); await ctl.webhook(req({ id: '1' }), r2);
    const r3 = fakeRes(); await ctl.webhook(req({ id: 'abc', secret: 'top-secret' }), r3);
    expect([r1.code, r2.code, r3.code]).toEqual([401, 401, 400]);
    expect(sync.fromWebhook).not.toHaveBeenCalled();
  });

  it('passes on only which record (body secret or header secret), and answers 200 with what happened', async () => {
    process.env.ZOHO_WEBHOOK_SECRET = 'top-secret';
    const sync = { fromWebhook: jest.fn(async (t: any) => ({ status: 'applied', ...t })) };
    const ctl = ctlWith(sync);
    const r1 = fakeRes();
    await ctl.webhook(req({ id: '5001', secret: 'top-secret', Email: 'payload@x.co', Last_Name: 'Ignored' }), r1);
    expect(sync.fromWebhook).toHaveBeenLastCalledWith({ module: 'Leads', id: '5001' });
    expect(r1).toMatchObject({ code: 200, body: { ok: true, status: 'applied' } });
    const r2 = fakeRes();
    await ctl.webhook(req({ id: '5002', module: 'Contacts' }, { 'x-webhook-secret': 'top-secret' }), r2);
    expect(sync.fromWebhook).toHaveBeenLastCalledWith({ module: 'Contacts', id: '5002' });
    expect(r2.code).toBe(200);
  });

  it('a failure answers 500, so it shows in Zoho\'s webhook log', async () => {
    process.env.ZOHO_WEBHOOK_SECRET = 'top-secret';
    const res = fakeRes();
    await ctlWith({ fromWebhook: jest.fn(async () => { throw new Error('db down'); }) }).webhook(req({ id: '9', secret: 'top-secret' }), res);
    expect(res).toMatchObject({ code: 500, body: { ok: false, status: 'failed' } });
  });

  it('is the one public, rate-limited route here; everything else still needs a login', () => {
    const isPublic = (m: keyof ZohoController) => Reflect.getMetadata(IS_PUBLIC_KEY, ZohoController.prototype[m]);
    expect(isPublic('webhook')).toBe(true);
    expect(isPublic('callback')).toBe(true);
    for (const m of ['syncState', 'runSync', 'setSyncEnabled', 'status'] as const) expect(isPublic(m)).toBeUndefined();
    const limits = Reflect.getMetadataKeys(ZohoController.prototype.webhook).filter((k) => String(k).startsWith('THROTTLER'));
    expect(limits.length).toBeGreaterThan(0);
  });
});
