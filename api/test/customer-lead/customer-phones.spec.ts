import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { applyCustomerPhonesMigrations, CUSTOMER_PHONES_STATEMENTS } from '../../src/customer-lead/customer-phones.migrations';
import {
  besideOwn, normalizePhone, numbersToKeep, orderPhones, ownFieldOf, phoneChangeNote, readPhoneInput, NOT_A_NUMBER,
} from '../../src/customer-lead/customer-phones.rules';
import { keepNumbers, keepNumbersFor, readStoredPhones } from '../../src/customer-lead/customer-phones.store';
import { readLeadGaps } from '../../src/customer-lead/lead-details.reader';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';
import { buildIndex, classify, zohoNumbers } from '../../src/integrations/zoho/zoho-import.rules';
import { ZohoImportService } from '../../src/integrations/zoho/zoho-import.service';
import { MetaWhatsAppService } from '../../src/integrations/meta/meta-whatsapp.service';
import type { Sight } from '../../src/common/customer-sight';

/**
 * #11 Several phone numbers per customer, including WhatsApp (owner's feedback and schema, 15 Dec 2026).
 *
 *   - one new table, `customer_phones`, created idempotently and additively; nothing existing changes;
 *   - the customer's Telephone and Mobile stay the main two and are never written from here;
 *   - the customer page adds, edits, marks primary and removes them, by the customer edit rule, in History;
 *   - every check for an existing customer by phone also reads them (the duplicate check, Zoho, WhatsApp);
 *   - Zoho and WhatsApp keep a number the customer does not have, once;
 *   - the Lead Registration list and "found elsewhere" include them.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');

// ─── a stand-in for the new table ─────────────────────────────────────────────────────────────

type Row = { id: string; customerLeadId: string; number: string; normalized: string; kind: string; label: string | null; isPrimary: boolean; source: string; createdById: string | null; createdAt: Date };

function phoneTable(seed: Partial<Row>[] = []) {
  let n = 0;
  const rows: Row[] = seed.map((r, i) => ({
    id: `p${i + 100}`, label: null, isPrimary: false, source: 'manual', createdById: null, kind: 'mobile', number: r.normalized ?? '',
    normalized: '', customerLeadId: '', createdAt: new Date(Date.UTC(2026, 11, 1, 0, i)), ...r,
  } as Row));
  const fits = (v: unknown, c: any): boolean => {
    if (c === undefined) return true;
    if (c && typeof c === 'object' && !(c instanceof Date)) {
      if (Array.isArray(c.in)) return c.in.includes(v);
      if ('not' in c) return v !== c.not;
      if ('contains' in c) return String(v).includes(c.contains);
    }
    return v === c;
  };
  const match = (r: any, w: any = {}): boolean =>
    Object.entries(w).every(([k, c]) => (k === 'OR' ? (c as any[]).some((o) => match(r, o)) : fits(r[k], c)));
  const pick = (r: any, select?: Record<string, boolean>) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, r[k]])) : { ...r });
  const unique = (d: any, except?: string) => rows.some((r) => r.customerLeadId === d.customerLeadId && r.normalized === d.normalized && r.id !== except);
  const t = {
    rows,
    findMany: jest.fn(async ({ where, select }: any = {}) => rows.filter((r) => match(r, where)).map((r) => pick(r, select))),
    findFirst: jest.fn(async ({ where, select }: any = {}) => { const r = rows.find((x) => match(x, where)); return r ? pick(r, select) : null; }),
    createMany: jest.fn(async ({ data, skipDuplicates }: any) => {
      let count = 0;
      for (const d of data) {
        if (unique(d)) { if (skipDuplicates) continue; throw Object.assign(new Error('unique'), { code: 'P2002' }); }
        rows.push({ id: `n${++n}`, label: null, isPrimary: false, createdById: null, createdAt: new Date(Date.UTC(2026, 11, 15, 0, n)), ...d });
        count++;
      }
      return { count };
    }),
    create: jest.fn(async ({ data }: any) => {
      if (unique(data)) throw Object.assign(new Error('unique'), { code: 'P2002' });
      const r = { id: `n${++n}`, label: null, isPrimary: false, createdById: null, createdAt: new Date(Date.UTC(2026, 11, 15, 0, n)), ...data };
      rows.push(r);
      return r;
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const r = rows.find((x) => x.id === where.id)!;
      if (data.normalized && unique({ ...r, ...data }, r.id)) throw Object.assign(new Error('unique'), { code: 'P2002' });
      return Object.assign(r, data);
    }),
    updateMany: jest.fn(async ({ where, data }: any) => { const hit = rows.filter((r) => match(r, where)); hit.forEach((r) => Object.assign(r, data)); return { count: hit.length }; }),
    delete: jest.fn(async ({ where }: any) => rows.splice(rows.findIndex((r) => r.id === where.id), 1)[0]),
    deleteMany: jest.fn(async ({ where }: any) => {
      const hit = rows.filter((r) => match(r, where));
      for (const h of hit) rows.splice(rows.indexOf(h), 1);
      return { count: hit.length };
    }),
  };
  return t;
}

// ─── the table ────────────────────────────────────────────────────────────────────────────────

describe('#11 the table: additive, idempotent, the model\'s mirror', () => {
  const sql = CUSTOMER_PHONES_STATEMENTS.join('\n');
  const file = SRC('customer-lead', 'customer-phones.migrations.ts');

  it('only creates, and only if missing: no ALTER, DROP, UPDATE, INSERT or DELETE is run', () => {
    expect(CUSTOMER_PHONES_STATEMENTS).toHaveLength(3);
    for (const s of CUSTOMER_PHONES_STATEMENTS) expect(s).toMatch(/^CREATE (TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS /);
    expect(sql).not.toMatch(/\b(ALTER|DROP|UPDATE\s+"|INSERT|DELETE\s+FROM|TRUNCATE)\b/i);
  });

  it('the unique (customer, number) index and the number index, as approved', () => {
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "customer_phones_customer_lead_id_normalized_key" ON "customer_phones"("customer_lead_id", "normalized")');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS "customer_phones_normalized_idx" ON "customer_phones"("normalized")');
    expect(sql).toMatch(/REFERENCES "customer_leads"\("id"\) ON DELETE CASCADE/);
  });

  it('every column of the Prisma model is in the table, and no other', () => {
    const schema = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
    const model = /model CustomerPhone \{([\s\S]*?)\n\}/.exec(schema)![1];
    const cols = [...model.matchAll(/^[ \t]+(\w+)[ \t]+(String|Boolean|DateTime)\??(?:[ \t][^\n]*?@map\("(\w+)"\))?/gm)].map((m) => m[3] ?? m[1]);
    const created = [...CUSTOMER_PHONES_STATEMENTS[0].matchAll(/^\s+"(\w+)" (TEXT|BOOLEAN|TIMESTAMP)/gm)].map((m) => m[1]);
    expect(created.sort()).toEqual(cols.sort());
    expect(cols.sort()).toEqual(['created_at', 'created_by_id', 'customer_lead_id', 'id', 'is_primary', 'kind', 'label', 'normalized', 'number', 'source', 'updated_at']);
    expect(model).toContain('@@unique([customerLeadId, normalized])');
    expect(model).toContain('@@index([normalized])');
    expect(model).toContain('onDelete: Cascade');
    // the customer keeps its own two numbers; the relation adds nothing to its table
    expect(/model CustomerLead \{[\s\S]*?\n\}/.exec(schema)![0]).toMatch(/phones\s+CustomerPhone\[\]/);
  });

  it('says how to undo it', () => {
    expect(file).toMatch(/To undo:[\s\S]*DROP INDEX IF EXISTS "customer_phones_normalized_idx";[\s\S]*DROP INDEX IF EXISTS "customer_phones_customer_lead_id_normalized_key";[\s\S]*DROP TABLE IF EXISTS "customer_phones";/);
  });

  it('runs every statement in order, and a failure reaches the caller', async () => {
    const ran: string[] = [];
    await applyCustomerPhonesMigrations({ $executeRawUnsafe: async (s: string) => { ran.push(s); } });
    expect(ran).toEqual(CUSTOMER_PHONES_STATEMENTS);
    await expect(applyCustomerPhonesMigrations({ $executeRawUnsafe: async () => { throw new Error('no'); } })).rejects.toThrow('no');
  });

  it('is started by one line, last, which logs "ready" and catches a failure', () => {
    const svc = SRC('prisma', 'prisma.service.ts');
    const body = svc.slice(svc.indexOf('private async applyPendingMigrations()'));
    const line = "await applyCustomerPhonesMigrations(this).then(() => this.logger.log('Customer phones table ready')).catch((e) => this.logger.error(`Customer phones table: ${(e as Error).message}`));";
    expect(body.split(line)).toHaveLength(2);
    // nothing but later start-up changes after it (the agency seller role column, 2026-12-22, is one)
    const after = body.slice(body.indexOf(line) + line.length).split('\n').map((l) => l.trim())
      .filter((l) => l && !l.startsWith('//') && !/^await apply\w+Migrations\(this\)\.then\(/.test(l));
    expect(after.join('\n')).toBe('}\n}');
  });
});

// ─── a number ─────────────────────────────────────────────────────────────────────────────────

describe('#11 a number, and what it is matched on', () => {
  it('every Thai way of writing one is the same key; a foreign one needs its country code', () => {
    for (const v of ['081-234-5678', '0812345678', '+66 81 234 5678', '66812345678', '0066812345678']) expect(normalizePhone(v)).toBe('+66812345678');
    expect(normalizePhone('+7 916 123 4567')).toBe('+79161234567');
    expect(normalizePhone('9161234567')).toBeNull(); // no country code: which country is not known
    expect(normalizePhone('1234')).toBeNull();
    expect(normalizePhone('081-234-5678, 089-876-5432')).toBeNull(); // two numbers are two rows
  });

  it('what somebody typed is checked: a whole number, a known kind, a short label, a yes or no', () => {
    expect(readPhoneInput({ number: ' 081 234 5678 ', kind: 'whatsapp', label: ' Work ', isPrimary: true }))
      .toEqual({ ok: { number: '081 234 5678', normalized: '+66812345678', kind: 'whatsapp', label: 'Work', isPrimary: true } });
    expect(readPhoneInput({ number: '0812345678' })).toEqual({ ok: { number: '0812345678', normalized: '+66812345678', kind: 'mobile', label: null, isPrimary: false } });
    expect(readPhoneInput({})).toEqual({ error: 'Enter the number' });
    expect(readPhoneInput({ number: '12' })).toEqual({ error: NOT_A_NUMBER });
    expect(readPhoneInput({ number: '0812345678', kind: 'fax' })).toMatchObject({ error: expect.stringMatching(/^The kind is one of Mobile, Telephone, WhatsApp, LINE, Other$/) });
    expect(readPhoneInput({ number: '0812345678', label: 'x'.repeat(41) })).toMatchObject({ error: expect.stringMatching(/at most 40/) });
    expect(readPhoneInput({ number: '0812345678', isPrimary: 'yes' })).toEqual({ error: 'Primary is yes or no' });
    // an edit takes only what was sent
    expect(readPhoneInput({ isPrimary: true }, true)).toEqual({ ok: { isPrimary: true } });
    expect(readPhoneInput({ label: '' }, true)).toEqual({ ok: { label: null } });
  });

  it('a number already the customer\'s Telephone or Mobile is named as such', () => {
    expect(ownFieldOf({ phone: '081-234-5678', mobile: null }, '+66812345678')).toBe('Telephone');
    expect(ownFieldOf({ phone: null, mobile: '0812345678 / 0898765432' }, '+66898765432')).toBe('Mobile');
    expect(ownFieldOf({ phone: '0811111111' }, '+66812345678')).toBeNull();
  });

  it('what an import keeps: not the customer\'s own two, not one stored, each once, only whole numbers', () => {
    const rows = numbersToKeep({ phone: '0811111111', mobile: null }, ['+66822222222'], [
      { number: '+66 81 111 1111', kind: 'whatsapp' }, // the Telephone
      { number: '082-222-2222', kind: 'mobile' }, // stored already
      { number: '0833333333', kind: 'whatsapp' },
      { number: '+66833333333', kind: 'mobile' }, // the same again: the first kind wins
      { number: 'n/a', kind: 'phone' },
      { number: null, kind: 'phone' },
    ], 'zoho');
    expect(rows).toEqual([{ number: '0833333333', normalized: '+66833333333', kind: 'whatsapp', label: null, source: 'zoho' }]);
  });

  it('beside Telephone and Mobile, a list does not repeat them; primary first, then oldest', () => {
    const a = { normalized: '+66811111111', isPrimary: false, createdAt: '2026-12-01' };
    const b = { normalized: '+66822222222', isPrimary: true, createdAt: '2026-12-02' };
    const c = { normalized: '+66833333333', isPrimary: false, createdAt: '2026-11-01' };
    expect(besideOwn({ phone: '0811111111' }, [a, b, c])).toEqual([b, c]);
    expect(orderPhones([a, b, c])).toEqual([b, c, a]);
  });

  it('History names the kind of number, never its digits or its label', () => {
    expect(phoneChangeNote('added', 'whatsapp')).toBe('Added a WhatsApp number');
    expect(phoneChangeNote('edited', 'other')).toBe('Edited an other number');
    expect(phoneChangeNote('removed', 'line')).toBe('Removed a LINE number');
    expect(phoneChangeNote('primary', 'mobile')).toBe('Marked a mobile number as primary');
  });
});

// ─── keeping what an import brings ────────────────────────────────────────────────────────────

describe('#11 keeping the numbers an import or a conversation brings', () => {
  it('once: a second run, or the same number again, writes nothing', async () => {
    const customerPhone = phoneTable();
    const db: any = { customerPhone };
    const nums = [{ number: '0833333333', kind: 'whatsapp' as const }, { number: '0844444444', kind: 'mobile' as const }];
    expect(await keepNumbers(db, 'c1', { phone: '0811111111' }, nums, 'zoho')).toEqual(['+66833333333', '+66844444444']);
    expect(await keepNumbers(db, 'c1', { phone: '0811111111' }, nums, 'zoho')).toEqual([]);
    expect(customerPhone.rows.map((r) => [r.customerLeadId, r.number, r.kind, r.source, r.isPrimary])).toEqual([
      ['c1', '0833333333', 'whatsapp', 'zoho', false], ['c1', '0844444444', 'mobile', 'zoho', false],
    ]);
    expect(customerPhone.createMany.mock.calls[0][0].skipDuplicates).toBe(true);
  });

  it('nothing is read when nothing could be new (the customer\'s own numbers, or none)', async () => {
    const customerPhone = phoneTable();
    expect(await keepNumbers({ customerPhone } as any, 'c1', { phone: '0811111111' }, [{ number: '+66811111111', kind: 'whatsapp' }], 'whatsapp')).toEqual([]);
    expect(await keepNumbers({ customerPhone } as any, 'c1', {}, [{ number: null, kind: 'phone' }], 'zoho')).toEqual([]);
    expect(customerPhone.findMany).not.toHaveBeenCalled();
  });

  it('never stops the caller: a missing table or a failed write keeps nothing and says so', async () => {
    const errors: unknown[] = [];
    expect(await keepNumbers({} as any, 'c1', {}, [{ number: '0833333333', kind: 'whatsapp' }], 'zoho', { onError: (e) => errors.push(e) })).toEqual([]);
    const broken = phoneTable();
    broken.createMany.mockRejectedValueOnce(new Error('relation "customer_phones" does not exist'));
    expect(await keepNumbers({ customerPhone: broken } as any, 'c1', {}, [{ number: '0833333333', kind: 'whatsapp' }], 'zoho', { onError: (e) => errors.push(e) })).toEqual([]);
    expect(errors).toHaveLength(2);
    expect(await readStoredPhones({} as any, ['c1'])).toBeNull();
  });

  it('keepNumbersFor reads the customer\'s Telephone and Mobile as they are now', async () => {
    const customerPhone = phoneTable();
    const db: any = { customerPhone, customerLead: { findUnique: async () => ({ phone: '+66 83 333 3333', mobile: null }) } };
    expect(await keepNumbersFor(db, 'c1', [{ number: '0833333333', kind: 'whatsapp' }], 'whatsapp')).toEqual([]);
    expect(await keepNumbersFor({ ...db, customerLead: { findUnique: async () => null } }, 'gone', [{ number: '0844444444', kind: 'whatsapp' }], 'whatsapp')).toEqual([]);
  });
});

// ─── Zoho ─────────────────────────────────────────────────────────────────────────────────────

describe('#11 Zoho: matched on the further numbers too, and keeps the ones that do not fit', () => {
  it('the four Zoho numbers, WhatsApp first so a number given twice is kept as WhatsApp', () => {
    expect(zohoNumbers({ Phone: '0811111111', Mobile: '0822222222', Whatsapp_Number: '0833333333', Phone_FB_Profile: '0844444444' })).toEqual([
      { number: '0833333333', kind: 'whatsapp' }, { number: '0822222222', kind: 'mobile' },
      { number: '0811111111', kind: 'phone' }, { number: '0844444444', kind: 'other', label: 'Facebook form' },
    ]);
  });

  it('a number stored for one customer joins its Zoho record to them; stored for two, nobody is guessed', () => {
    const customers = [{ id: 'c1', phone: '0811111111' }, { id: 'c2', phone: null }];
    const rec = { module: 'Leads' as const, id: 'z1', phones: ['+66 83 333 3333'] };
    expect(classify(rec, buildIndex(customers)).outcome).toBe('new');
    expect(classify(rec, buildIndex(customers, [{ customerLeadId: 'c2', normalized: '+66833333333' }]))).toEqual({ outcome: 'link_phone', customerId: 'c2' });
    expect(classify(rec, buildIndex(customers, [
      { customerLeadId: 'c2', normalized: '+66833333333' }, { customerLeadId: 'c1', normalized: '+66833333333' },
    ])).outcome).toBe('review_multiple');
    // the customers' own numbers match exactly as before
    expect(classify({ ...rec, phones: ['081-111-1111'] }, buildIndex(customers, [])).outcome).toBe('link_phone');
  });

  function zohoDb(customers: any[], phones = phoneTable()) {
    let n = 0;
    const records: any[] = [];
    const batches: any[] = [];
    const pick = (o: any, select?: any) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, o[k]])) : o);
    const prisma: any = {
      integrationConnection: { updateMany: async () => ({ count: 1 }), findUnique: async () => ({ id: 'z' }) },
      $executeRawUnsafe: async () => 0,
      customerPhone: phones,
      customerLead: {
        findMany: async ({ where, select }: any = {}) => customers.filter((c) => !where?.importBatchId || c.importBatchId === where.importBatchId).map((c) => pick(c, select)),
        findUnique: async ({ where, select }: any) => { const c = customers.find((x) => x.id === where.id); return c ? pick(c, select) : null; },
        create: async ({ data, select }: any) => { const c = { id: `c${++n}`, ...data, updatedAt: new Date() }; customers.push(c); return pick(c, select); },
        update: async ({ where, data }: any) => Object.assign(customers.find((x) => x.id === where.id), data),
        deleteMany: async () => ({ count: 0 }),
      },
      customerRecord: {
        create: async ({ data }: any) => { const r = { id: `r${++n}`, ...data }; records.push(r); return r; },
        findMany: async ({ where }: any) => records.filter((r) => r.kind === where.kind && (!where.data || r.data?.importBatchId === where.data.equals)),
        delete: async ({ where }: any) => { records.splice(records.findIndex((r) => r.id === where.id), 1); },
        deleteMany: async () => ({ count: 0 }),
      },
      importBatch: {
        create: async ({ data }: any) => { const b = { id: `b${++n}`, ...data }; batches.push(b); return b; },
        update: async ({ where, data }: any) => Object.assign(batches.find((x) => x.id === where.id), data),
        findUnique: async ({ where }: any) => batches.find((x) => x.id === where.id) ?? null,
      },
      employee: { findMany: async () => [] },
      booking: { findMany: async () => [] }, task: { findMany: async () => [] },
      officeVisit: { findMany: async () => [] }, appointment: { findMany: async () => [] },
    };
    return { prisma, customers, records, batches, phones };
  }
  const zoho = (leads: any[]) => ({
    coql: jest.fn(async (q: string) => ({ status: 200, body: { data: q.includes('where id > 0 ') && q.includes(' from Leads ') ? leads : [], info: { more_records: false } } })),
    get: jest.fn(async (path: string) => {
      if (path.startsWith('/crm/v4/users')) return { status: 200, body: { users: [] } };
      if (path === '/crm/v4/Leads/actions/count') return { status: 200, body: { count: leads.length } };
      if (path === '/crm/v4/Contacts/actions/count') return { status: 200, body: { count: 0 } };
      return { status: 404, body: null };
    }),
  });
  const lead = (id: string, o: any) => ({ id, Created_Time: '2026-12-01T10:00:00+07:00', Lead_Status: 'Active', Lead_Source: 'Facebook Ads', First_Name: 'A', Last_Name: id, ...o });
  const audit = { log: jest.fn() } as any;

  it('a new lead: Telephone and Mobile as before, the third number kept, source Zoho', async () => {
    const db = zohoDb([]);
    const res = await new ZohoImportService(db.prisma, zoho([lead('L1', { Phone: '0811111111', Mobile: '0822222222', Whatsapp_Number: '0833333333' })]) as any, audit).runImport('u1', 10);
    expect(res).toMatchObject({ created: 1 });
    expect(db.customers[0]).toMatchObject({ phone: '0811111111', mobile: '0822222222' });
    expect(db.phones.rows.map((r) => [r.customerLeadId, r.number, r.kind, r.source])).toEqual([[db.customers[0].id, '0833333333', 'whatsapp', 'zoho']]);
  });

  it('joined to an existing customer: their own numbers untouched, the rest kept, and Undo takes exactly those away', async () => {
    const db = zohoDb([{ id: 'old', name: 'Existing', email: 'x@x.co', phone: '0899999999', mobile: '0888888888' }],
      phoneTable([{ customerLeadId: 'old', normalized: '+66877777777', number: '087 777 7777', source: 'manual' }]));
    const svc = new ZohoImportService(db.prisma, zoho([lead('L1', { Email: 'x@x.co', Phone: '0811111111', Whatsapp_Number: '087-777-7777' })]) as any, audit);
    const res = await svc.runImport('u1', 10);
    expect(res).toMatchObject({ linked: 1, created: 0 });
    expect(db.customers[0]).toMatchObject({ phone: '0899999999', mobile: '0888888888' });
    expect(db.phones.rows.map((r) => [r.number, r.source])).toEqual([['087 777 7777', 'manual'], ['0811111111', 'zoho']]);
    const link = db.records.find((r) => r.kind === 'zoho_link');
    expect(link.data.addedPhones).toEqual(['+66811111111']);
    await svc.undoImport('u1', res.batchId);
    expect(db.phones.rows.map((r) => [r.number, r.source])).toEqual([['087 777 7777', 'manual']]);
  });

  it('a Zoho record whose number is one of a customer\'s further numbers joins that customer', async () => {
    const db = zohoDb([{ id: 'old', name: 'Existing', email: null, phone: null, mobile: null }],
      phoneTable([{ customerLeadId: 'old', normalized: '+66877777777', number: '0877777777', kind: 'whatsapp' }]));
    const res = await new ZohoImportService(db.prisma, zoho([lead('L1', { Mobile: '+66 87 777 7777' })]) as any, audit).runImport('u1', 10);
    expect(res).toMatchObject({ linked: 1, created: 0 });
    expect(db.records.find((r) => r.kind === 'zoho_link')).toMatchObject({ customerLeadId: 'old', data: { by: 'phone' } });
  });

  it('the sync keeps them too, for a record already here; the 30-minute run never stops for them', () => {
    const sync = strip(SRC('integrations', 'zoho', 'zoho-sync.service.ts'));
    expect(sync).toMatch(/const numbered = \(await this\.keepNumbers\(customerId, d\)\)\.length > 0;\s*if \(filled \|\| placed \|\| numbered\) res\.leads\.updated\+\+;/);
    expect(sync).toMatch(/keepNumbersFor\(this\.prisma, customerId, zohoNumbers\(d\), 'zoho'/);
  });
});

describe('#11 the other places that look for a customer by phone read them too', () => {
  it('Lead Ads forms: their match index carries the further numbers', () => {
    expect(strip(SRC('integrations', 'meta', 'meta-leads.service.ts'))).toMatch(/return buildIndex\(rows, await readAllPhoneKeys\(this\.prisma, /);
  });

  it('respond.io: read before the locked transaction (a failed read there would abort it), used in both passes', () => {
    const svc = strip(SRC('respondio', 'respondio-sync.service.ts'));
    const settle = svc.slice(svc.indexOf('async settle('), svc.indexOf('private async facts('));
    expect(settle).toMatch(/const stored = await this\.storedPhoneKeys\(\);\s*const first = await this\.customerIndex\(this\.prisma, stored\);/);
    expect(settle.indexOf('const stored = await this.storedPhoneKeys()')).toBeLessThan(settle.indexOf('$transaction'));
    expect(settle).toContain('const idx = await this.customerIndex(tx as never, stored);');
  });
});

// ─── WhatsApp ─────────────────────────────────────────────────────────────────────────────────

describe('#11 WhatsApp: a stored number finds its customer; a number the customer lost is kept', () => {
  const now = Math.floor(Date.now() / 1000);
  const hook = (from: string, id: string) => ({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '555' }, contacts: [{ wa_id: from, profile: { name: 'Ann' } }], messages: [{ id, from, timestamp: String(now), type: 'text', text: { body: 'hi' } }] } }] }],
  });
  function setup(customers: any[], phones = phoneTable()) {
    const messages: any[] = [];
    const prisma: any = {
      metaAsset: { findMany: async () => [{ metaId: '555' }] },
      waMessage: {
        findUnique: async ({ where }: any) => messages.find((m) => m.wamid === where.wamid) ?? null,
        findFirst: async ({ where }: any) => messages.find((m) => m.waId === where.waId && m.customerLeadId) ?? null,
        create: async ({ data }: any) => { messages.push({ id: `m${messages.length}`, ...data }); return data; },
      },
      customerLead: {
        findFirst: async ({ where }: any) => customers.find((c) => c.externalRecordId === where.externalRecordId) ?? null,
        findMany: async () => customers,
        findUnique: async ({ where }: any) => customers.find((c) => c.id === where.id) ?? null,
        create: async ({ data }: any) => { const c = { id: `n${customers.length}`, ...data }; customers.push(c); return { id: c.id }; },
      },
      customerRecord: { create: async ({ data }: any) => data },
      customerPhone: phones,
    };
    return { svc: new MetaWhatsAppService(prisma, { log: jest.fn() } as any, { systemToken: async () => 'S' } as any), messages, customers, phones };
  }

  it('a sender whose number is one of a customer\'s further numbers joins that customer, nothing is created', async () => {
    const { svc, messages, customers } = setup([{ id: 'c1', phone: '0822222222', mobile: null, externalRecordId: null }],
      phoneTable([{ customerLeadId: 'c1', normalized: '+66811111111', number: '081 111 1111', kind: 'whatsapp' }]));
    await svc.fromWebhook(hook('66811111111', 'w1'));
    expect(customers).toHaveLength(1);
    expect(messages[0].customerLeadId).toBe('c1');
  });

  it('a WhatsApp lead whose Telephone a seller changed: the WhatsApp number is kept, once', async () => {
    const { svc, phones } = setup([{ id: 'c1', phone: '0899999999', mobile: null, externalRecordId: 'meta:wa:66811111111' }]);
    await svc.fromWebhook(hook('66811111111', 'w1'));
    await svc.fromWebhook(hook('66811111111', 'w2'));
    expect(phones.rows.map((r) => [r.customerLeadId, r.number, r.normalized, r.kind, r.source])).toEqual([['c1', '+66811111111', '+66811111111', 'whatsapp', 'whatsapp']]);
  });

  it('a new sender becomes a lead with the number as its Telephone, and nothing more is stored', async () => {
    const { svc, customers, phones } = setup([]);
    await svc.fromWebhook(hook('66811111111', 'w1'));
    expect(customers[0].phone).toBe('+66811111111');
    expect(phones.rows).toHaveLength(0);
  });
});

// ─── the customer: page, duplicate check, list ───────────────────────────────────────────────

const MANAGER = { id: 'u-boss', role: 'manager', activeRole: 'manager' };
const SELLER = { id: 'u-sam', role: 'sales', activeRole: 'sales' };

function customerDb(leads: any[], phones = phoneTable(), extra: Record<string, any> = {}) {
  const pick = (o: any, select?: any) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, o[k]])) : { ...o });
  const where = (l: any, w: any = {}): boolean => Object.entries(w).every(([k, c]: [string, any]) => {
    if (k === 'OR') return c.some((o: any) => where(l, o));
    if (k === 'AND') return c.every((o: any) => where(l, o));
    if (c && typeof c === 'object' && Array.isArray(c.in)) return c.in.includes(l[k]);
    if (c && typeof c === 'object' && 'not' in c) return l[k] !== c.not;
    if (c && typeof c === 'object' && 'equals' in c) return String(l[k] ?? '').toLowerCase() === String(c.equals).toLowerCase();
    if (c && typeof c === 'object') return true;
    return l[k] === c;
  });
  const prisma: any = {
    customerPhone: phones,
    customerLead: {
      findUnique: async ({ where: w, select }: any) => { const l = leads.find((x) => x.id === w.id); return l ? pick(l, select) : null; },
      findFirst: async ({ where: w, select }: any) => { const l = leads.find((x) => where(x, w)); return l ? pick(l, select) : null; },
      findMany: async ({ where: w, select }: any = {}) => leads.filter((x) => where(x, w)).map((l) => pick(l, select)),
      update: async ({ where: w, data }: any) => Object.assign(leads.find((x) => x.id === w.id), data),
    },
    employee: { findFirst: async () => null, findMany: async () => [] },
    team: { findMany: async () => [] },
    booking: { findFirst: async () => null, findMany: async () => [] },
    officeVisit: { findMany: async () => [] }, unitRequest: { findMany: async () => [] },
    agency: { findMany: async () => [], findUnique: async () => null },
    user: { findMany: async () => [] },
    dealStage: { findMany: async () => [] },
    customerRecord: { findMany: async () => [], groupBy: async () => [] },
    metaLeadEvent: { findMany: async () => [] }, waMessage: { findMany: async () => [] }, respondIoContactLink: { findMany: async () => [] },
    $transaction: async (fn: any) => fn(prisma),
    ...extra,
  };
  const audit = { log: jest.fn() };
  const svc = new CustomerLeadService(prisma, {} as any, audit as any, {} as any, { emit: () => {} } as any);
  return { svc, prisma, audit, phones, leads };
}

describe('#11 the customer page: add, edit, mark primary and remove, by the customer edit rule', () => {
  const lead = () => ({ id: 'c1', name: 'Ann Lee', phone: '0811111111', mobile: '0822222222', ownerIds: ['e-sam'], closerIds: [], teamId: null, leadType: 'agency' });

  it('a number is added, by hand, by whoever may edit the customer; History names its kind only', async () => {
    const { svc, phones, audit } = customerDb([lead()]);
    const out = await svc.addPhone('c1', { number: '+66 83 333 3333', kind: 'whatsapp', label: 'Work' }, MANAGER);
    expect(out.phones).toEqual([expect.objectContaining({ number: '+66 83 333 3333', normalized: '+66833333333', kind: 'whatsapp', label: 'Work', isPrimary: false, source: 'manual' })]);
    expect(phones.rows[0].createdById).toBe('u-boss');
    const [, action, entity, id, meta] = audit.log.mock.calls[0];
    expect([action, entity, id]).toEqual(['update', 'customer_lead', 'c1']);
    expect(meta).toEqual({ changes: ['phones'], after: { name: 'Ann Lee' }, note: 'Added a WhatsApp number' });
    expect(JSON.stringify(meta)).not.toMatch(/333|Work/);
  });

  it('refused: not a number, the customer\'s Telephone or Mobile again, a number already there', async () => {
    const { svc, phones } = customerDb([lead()]);
    await expect(svc.addPhone('c1', { number: '12' }, MANAGER)).rejects.toThrow(NOT_A_NUMBER);
    await expect(svc.addPhone('c1', { number: '+66811111111' }, MANAGER)).rejects.toThrow("This number is already the customer's Telephone");
    await expect(svc.addPhone('c1', { number: '082-222-2222' }, MANAGER)).rejects.toThrow("This number is already the customer's Mobile");
    await svc.addPhone('c1', { number: '0833333333' }, MANAGER);
    await expect(svc.addPhone('c1', { number: '+66 83 333 3333' }, MANAGER)).rejects.toThrow("This number is already one of the customer's numbers");
    expect(phones.rows).toHaveLength(1);
  });

  it('somebody who may not edit the customer can change nothing', async () => {
    const { svc, phones } = customerDb([lead()], phoneTable([{ id: 'p1', customerLeadId: 'c1', normalized: '+66833333333', number: '0833333333' }]));
    await expect(svc.addPhone('c1', { number: '0844444444' }, SELLER)).rejects.toThrow(/only edit leads owned by you/);
    await expect(svc.updatePhone('c1', 'p1', { label: 'x' }, SELLER)).rejects.toThrow(/only edit leads owned by you/);
    await expect(svc.removePhone('c1', 'p1', SELLER)).rejects.toThrow(/only edit leads owned by you/);
    expect(phones.rows).toHaveLength(1);
    expect(phones.create).not.toHaveBeenCalled();
  });

  it('one primary at a time; edit and remove name their number of this customer only', async () => {
    const { svc, phones, audit } = customerDb([lead(), { ...lead(), id: 'c2' }], phoneTable([
      { id: 'p1', customerLeadId: 'c1', normalized: '+66833333333', number: '0833333333', isPrimary: true },
      { id: 'p2', customerLeadId: 'c1', normalized: '+66844444444', number: '0844444444', kind: 'whatsapp' },
      { id: 'p9', customerLeadId: 'c2', normalized: '+66855555555', number: '0855555555', isPrimary: true },
    ]));
    const after = await svc.updatePhone('c1', 'p2', { isPrimary: true }, MANAGER);
    expect(after.phones.map((p: any) => [p.id, p.isPrimary])).toEqual([['p2', true], ['p1', false]]);
    expect(phones.rows.find((r) => r.id === 'p9')!.isPrimary).toBe(true); // another customer's untouched
    expect(audit.log.mock.calls.at(-1)![4].note).toBe('Marked a WhatsApp number as primary');

    await svc.updatePhone('c1', 'p1', { number: '+66 86 666 6666', kind: 'line', label: 'Home' }, MANAGER);
    expect(phones.rows.find((r) => r.id === 'p1')).toMatchObject({ number: '+66 86 666 6666', normalized: '+66866666666', kind: 'line', label: 'Home' });
    expect(audit.log.mock.calls.at(-1)![4].note).toBe('Edited a LINE number');
    await expect(svc.updatePhone('c1', 'p1', { number: '0844444444' }, MANAGER)).rejects.toThrow(/already one of the customer's numbers/);
    await expect(svc.updatePhone('c1', 'p9', { label: 'x' }, MANAGER)).rejects.toThrow(/not one of this customer's/);

    const left = await svc.removePhone('c1', 'p1', MANAGER);
    expect(left.phones.map((p: any) => p.id)).toEqual(['p2']);
    expect(audit.log.mock.calls.at(-1)![4].note).toBe('Removed a LINE number');
    await expect(svc.removePhone('c1', 'p9', MANAGER)).rejects.toThrow(/not one of this customer's/);
  });

  it('editing the customer\'s Telephone or Mobile deletes nothing here', () => {
    const svc = SRC('customer-lead', 'customer-lead.service.ts');
    const update = svc.slice(svc.indexOf('  async update(id: string'), svc.indexOf('  async delete(id: string'));
    expect(update).not.toMatch(/customerPhone/);
    expect(update).toContain('await this.assertLeadAccess(id, user);');
    // and the routes use the same rule as PATCH :id
    for (const m of ['addPhone', 'updatePhone', 'removePhone']) {
      const body = svc.slice(svc.indexOf(`  async ${m}(`), svc.indexOf(`  async ${m}(`) + 200);
      expect(body).toContain('await this.assertLeadAccess(id, user);');
    }
    const ctl = SRC('customer-lead', 'customer-lead.controller.ts');
    expect(ctl).toContain("@Post(':id/phones')");
    expect(ctl).toContain("@Patch(':id/phones/:phoneId')");
    expect(ctl).toContain("@Delete(':id/phones/:phoneId')");
  });

  it('the customer page reads them with the customer, and whether the viewer may change them', async () => {
    const { svc } = customerDb([lead()], phoneTable([{ id: 'p1', customerLeadId: 'c1', normalized: '+66833333333', number: '0833333333', kind: 'whatsapp' }]));
    const c: any = await svc.get('c1', MANAGER);
    expect(c.phonesEditable).toBe(true);
    expect(c.phones).toEqual([expect.objectContaining({ id: 'p1', number: '0833333333', kind: 'whatsapp' })]);
    // a table that cannot be read leaves the page as it was
    const broken = customerDb([lead()], { findMany: async () => { throw new Error('missing'); } } as any);
    const b: any = await broken.svc.get('c1', MANAGER);
    expect(b.phones).toBeNull();
    expect(b.name).toBe('Ann Lee');
  });
});

describe('#11 the duplicate check reads the further numbers, and tells no more than before', () => {
  const other = { id: 'x1', name: 'Ann Lee', firstName: 'Ann', lastName: 'Lee', phone: '0899999999', mobile: null, ownerIds: ['e-other'], closerIds: [], teamId: null, agencyId: null, agencyName: null, ownerName: null, createdAt: new Date() };
  const stored = () => phoneTable([{ customerLeadId: 'x1', normalized: '+66833333333', number: '083-333-3333', kind: 'whatsapp' }]);
  const mine: Sight = { all: false, employeeIds: ['e-sam'], userIds: ['u-sam'], teamIds: [], dealLeadIds: [], dealAgencyIds: [] };

  it('same name and the last 4 digits of one of their further numbers: the same customer, blocked as before', async () => {
    const { svc } = customerDb([other], stored());
    const dup = await svc.checkDuplicate({ firstName: 'Ann', lastName: 'Lee', phone: '0833333333' });
    expect(dup.blocked).toBe(true);
    expect(dup.matches).toEqual([expect.objectContaining({ source: 'customer_lead', id: 'x1', displayName: 'Ann Lee', strong: true })]);
    // without the stored number it is only a name
    const before = await customerDb([other]).svc.checkDuplicate({ firstName: 'Ann', lastName: 'Lee', phone: '0833333333' });
    expect(before.blocked).toBe(false);
    expect(before.weakMatches.map((m: any) => m.id)).toEqual(['x1']);
  });

  it('the whole number: who has it, and their number only for a customer in the asker\'s sight', async () => {
    const { svc } = customerDb([other], stored());
    const seller = await svc.checkDuplicate({ firstName: 'Zed', phone: '+66 83 333 3333' }, mine);
    expect(seller.phoneDuplicates).toEqual([{ id: 'x1', name: 'Ann Lee', phone: '' }]);
    const boss = await svc.checkDuplicate({ firstName: 'Zed', phone: '+66 83 333 3333' }, { all: true } as Sight);
    expect(boss.phoneDuplicates).toEqual([{ id: 'x1', name: 'Ann Lee', phone: '0899999999' }]);
    // the customer being edited is not its own duplicate
    expect((await svc.checkDuplicate({ firstName: 'Zed', phone: '0833333333', excludeId: 'x1' })).phoneDuplicates).toEqual([]);
  });

  it('a lead create runs the same check, so it is refused the same way', async () => {
    const { svc } = customerDb([other], stored(), { customerDuplicateOverride: { findFirst: async () => null } });
    await expect(svc.create({ firstName: 'Ann', lastName: 'Lee', mobile: '083 333 3333' }, 'u-sam')).rejects.toThrow(/already registered/);
  });

  it('when the further numbers cannot be read, the check is exactly the old one', async () => {
    const { svc } = customerDb([other], { findMany: async () => { throw new Error('missing'); } } as any);
    const dup = await svc.checkDuplicate({ firstName: 'Ann', lastName: 'Lee', phone: '0899999999' });
    expect(dup.blocked).toBe(true);
  });
});

describe('#11 the Lead Registration list and "found elsewhere"', () => {
  const lead = (id: string, p: Record<string, unknown> = {}) => ({ id, phone: null, mobile: null, email: null, nationality: null, ...p });

  it('the reader returns each lead\'s further numbers, and a stored number is not also "found elsewhere"', async () => {
    const db: any = {
      customerPhone: phoneTable([
        { customerLeadId: 'a', normalized: '+66810000003', number: '+66810000003', kind: 'whatsapp', source: 'whatsapp' },
        { customerLeadId: 'b', normalized: '+66820000000', number: '082 000 0000', kind: 'mobile' },
      ]),
      customerRecord: { findMany: async () => [] }, metaLeadEvent: { findMany: async () => [] }, respondIoContactLink: { findMany: async () => [] },
      waMessage: { findMany: async () => [{ customerLeadId: 'a', waId: '66810000003' }, { customerLeadId: 'b', waId: '66830000000' }] },
    };
    const g = await readLeadGaps(db, [lead('a', { email: 'a@x.co' }), lead('b', { email: 'b@x.co' }), lead('c', { phone: '1', email: 'c@x.co', nationality: 'Thai' })]);
    expect(g.phones!.get('a')!.map((p) => p.number)).toEqual(['+66810000003']);
    expect(g.phones!.get('c')).toEqual([]);
    expect(g.contactFallbacks!.get('a')).toEqual([]); // the WhatsApp number is stored: it is theirs
    expect(g.contactFallbacks!.get('b')).toEqual([{ kind: 'phone', value: '+66830000000', from: 'WhatsApp' }]);
  });

  it('a list row carries them beside Telephone and Mobile; a search finds a customer by one', async () => {
    const leads = [
      { id: 'l1', name: 'Ann', primaryType: 'lead', phone: '0811111111', mobile: null, email: null, ownerIds: [], status: 'active', dealStages: [], createdAt: new Date(), updatedAt: new Date(), dataScope: 'operational' },
    ];
    const phones = phoneTable([
      { customerLeadId: 'l1', normalized: '+66833333333', number: '083 333 3333', kind: 'whatsapp' },
      { customerLeadId: 'l1', normalized: '+66811111111', number: '+66811111111', kind: 'mobile' }, // since typed into Telephone
    ]);
    const { svc, prisma } = customerDb(leads, phones, { auditLog: { findMany: async () => [] }, appointment: { findMany: async () => [] }, task: { findMany: async () => [] } });
    const scans: any[] = [];
    const findMany = prisma.customerLead.findMany;
    prisma.customerLead.findMany = async (a: any) => { scans.push(a); return findMany(a); };
    const r: any = await svc.list({ primaryType: 'lead' });
    expect(r.items[0].phones.map((p: any) => p.number)).toEqual(['083 333 3333']);
    await svc.list({ primaryType: 'lead', search: '083-333' }).catch(() => undefined);
    const searched = scans.find((a) => a.where?.OR);
    expect(searched.where.OR).toContainEqual({ id: { in: ['l1'] } });
  });
});
