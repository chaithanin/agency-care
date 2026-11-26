import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ZohoRecord, buildIndex, buildReport, channelOf, classify, scopeOf, statusOf, zohoInternalDuplicates,
} from '../../src/integrations/zoho/zoho-import.rules';
import { ZohoImportService } from '../../src/integrations/zoho/zoho-import.service';

/**
 * Stage 1 of the Zoho → Online Lead import plan (approved 2026-11-26): the dry run.
 * Matching never uses a name; anything ambiguous goes to review; the report carries no PII; and
 * the run writes no customer.
 */
const rec = (o: Partial<ZohoRecord> = {}): ZohoRecord => ({
  module: 'Leads', id: 'z1', email: null, phones: [], leadSource: 'Facebook Ads', leadStatus: 'Active',
  ownerId: 'u1', ownerName: 'Moonoy Admin', createdTime: '2026-10-01T10:00:00+07:00', ...o,
});
const NOW = new Date('2026-11-26T08:00:00Z');

describe('matching — one key to exactly one customer, never a name', () => {
  const idx = buildIndex([
    { id: 'c1', email: 'ann@example.com', phone: '081 234 5678' },
    { id: 'c2', email: 'bob@example.com', phone: null, mobile: '+66 89 999 0000' },
    { id: 'c3', email: 'shared@example.com' }, { id: 'c4', email: 'shared@example.com' },
    { id: 'c5', externalRecordId: 'zoho:Leads:z9' },
  ]);

  it('the Zoho id first: a re-run updates, never duplicates', () => {
    expect(classify(rec({ id: 'z9', email: 'ann@example.com' }), idx)).toEqual({ outcome: 'update_existing', customerId: 'c5' });
  });
  it('email, case-insensitive', () => {
    expect(classify(rec({ email: 'ANN@Example.com' }), idx)).toEqual({ outcome: 'link_email', customerId: 'c1' });
  });
  it('phone, whatever its punctuation or country code', () => {
    expect(classify(rec({ phones: ['+66812345678'] }), idx)).toEqual({ outcome: 'link_phone', customerId: 'c1' });
    expect(classify(rec({ phones: [null, '089-999-0000'] }), idx)).toEqual({ outcome: 'link_phone', customerId: 'c2' });
  });
  it('email and phone pointing at two customers → review, nothing linked', () => {
    expect(classify(rec({ email: 'bob@example.com', phones: ['0812345678'] }), idx).outcome).toBe('review_conflict');
  });
  it('one key matching two customers → review', () => {
    expect(classify(rec({ email: 'shared@example.com' }), idx).outcome).toBe('review_multiple');
  });
  it('no key → new; no email and no phone → new, flagged', () => {
    expect(classify(rec({ email: 'new@example.com' }), idx).outcome).toBe('new');
    expect(classify(rec(), idx).outcome).toBe('new_no_contact');
  });
  it('CONTROL — the same NAME as a customer is not a match (records carry no name at all)', () => {
    expect(Object.keys(rec())).not.toContain('name');
    expect(classify(rec({ email: null, phones: ['not a phone'] }), idx).outcome).toBe('new_no_contact');
  });
  it('status Duplicated is not imported', () => {
    expect(classify(rec({ leadStatus: 'Duplicated', email: 'ann@example.com' }), idx).outcome).toBe('excluded_duplicated');
    expect(classify(rec({ module: 'Contacts', leadStatus: 'Duplicated', email: 'new2@example.com' }), idx).outcome).toBe('new');
  });
});

describe('the approved decisions', () => {
  it('channel from Lead_Source', () => {
    expect(channelOf('Facebook Ads')).toBe('facebook');
    expect(channelOf('FB : Harmonia City Garden')).toBe('facebook');
    expect(channelOf('LINE - Global Top Group')).toBe('line_official');
    expect(channelOf('Line OA')).toBe('line_official');
    expect(channelOf('WHATSAPP - GTG Zoho CRM-WA')).toBe('whatsapp');
    expect(channelOf('Google Ads - Marina')).toBe('google_ads');
    expect(channelOf('Website - Olympus')).toBe('other');
    expect(channelOf(null)).toBe('other');
  });
  it('ended statuses and open ones; no status is open', () => {
    expect(statusOf('Not Interested').status).toBe('ended');
    expect(statusOf('None Active').status).toBe('ended');
    expect(statusOf("Can't Contact").status).toBe('ended');
    expect(statusOf('Waiting for comment')).toEqual({ status: 'active', open: true });
    expect(statusOf(null).open).toBe(true);
  });
  it('operational = last 12 months AND open; otherwise legacy', () => {
    expect(scopeOf('2026-10-01T10:00:00+07:00', 'Active', NOW)).toBe('operational');
    expect(scopeOf('2025-10-01T10:00:00+07:00', 'Active', NOW)).toBe('legacy');
    expect(scopeOf('2026-10-01T10:00:00+07:00', 'None Active', NOW)).toBe('legacy');
    expect(scopeOf(null, 'Active', NOW)).toBe('legacy');
  });
  it('records sharing an email or phone inside Zoho are counted as groups', () => {
    expect(zohoInternalDuplicates([
      rec({ id: 'a', email: 'x@y.co' }), rec({ id: 'b', email: 'X@y.co', phones: ['0811111111'] }),
      rec({ id: 'c', phones: ['+66811111111'] }), rec({ id: 'd', email: 'other@y.co' }),
    ])).toEqual({ records: 3, groups: 1 });
  });
});

describe('the report', () => {
  it('carries counts and Zoho ids only — no name, email or phone', () => {
    const idx = buildIndex([{ id: 'c1', email: 'ann@example.com' }, { id: 'c2', email: 'ann2@example.com', phone: '0812345678' }]);
    const report = buildReport([
      rec({ id: 'r1', email: 'ann@example.com', phones: ['0812345678'], ownerName: 'Moonoy Admin' }),
      rec({ id: 'r2', email: 'fresh@example.com', phones: ['0899999999'] }),
    ], idx, new Map([['u1', true]]), NOW);
    const text = JSON.stringify(report);
    for (const pii of ['ann@example.com', 'fresh@example.com', '0812345678', '0899999999', '812345678']) expect(text).not.toContain(pii);
    expect(report.outcomes.review_conflict).toBe(1);
    expect(report.reviewIds.conflict).toEqual(['zoho:Leads:r1']);
    expect(report.byOwner[0]).toMatchObject({ name: 'Moonoy Admin', active: true, count: 2 });
  });
});

describe('the dry run writes no customer', () => {
  it('reads Zoho and customers; its only write is the report row', async () => {
    const page = (data: unknown[], more = false) => ({ status: 200, body: { data, info: { more_records: more } } });
    const zoho: any = {
      get: jest.fn(async (path: string) => {
        if (path.startsWith('/crm/v4/Leads')) return page([{ id: 'L1', Email: 'a@b.co', Lead_Status: 'Active', Created_Time: '2026-11-01T00:00:00+07:00', Owner: { id: 'u1', name: 'X' } }]);
        if (path.startsWith('/crm/v4/Contacts')) return page([{ id: 'C1', Phone: '0811111111', Created_Time: '2024-01-01T00:00:00+07:00' }]);
        if (path.startsWith('/crm/v4/users')) return { status: 200, body: { users: [{ id: 'u1', status: 'active' }] } };
        return { status: 404, body: null };
      }),
    };
    const writes: string[] = [];
    const deny = (name: string) => new Proxy({}, { get: (_t, op) => { if (['findMany', 'findFirst', 'findUnique', 'count'].includes(String(op))) return async () => []; return () => { writes.push(`${name}.${String(op)}`); throw new Error(`write to ${name}`); }; } });
    const prisma: any = {
      customerLead: deny('customerLead'), customerRecord: deny('customerRecord'), task: deny('task'),
      importBatch: { create: jest.fn(async () => ({})), findFirst: jest.fn() },
    };
    const svc = new ZohoImportService(prisma, zoho, { log: jest.fn() } as any);
    const report = await svc.dryRun('u1');
    expect(writes).toEqual([]);
    expect(prisma.importBatch.create).toHaveBeenCalledTimes(1);
    expect(prisma.importBatch.create.mock.calls[0][0].data).toMatchObject({ source: 'zoho_dry_run', status: 'dry_run' });
    expect(report.totals).toEqual({ leads: 1, contacts: 1, read: 2 });
    expect(report.scope).toEqual({ operational: 1, legacy: 1 });
  });

  it('managers may run it; the routes are above nothing that could shadow them', () => {
    const ctl = readFileSync(join(__dirname, '..', '..', 'src', 'integrations', 'zoho', 'zoho.controller.ts'), 'utf8').replace(/\r\n/g, '\n');
    expect(ctl).toMatch(/@Roles\('admin', 'super_admin', 'manager'\)\n  @Post\('dry-run'\)/);
    expect(ctl).toMatch(/@Roles\('admin', 'super_admin', 'manager'\)\n  @Get\('dry-run\/latest'\)/);
  });
});

describe('Contacts page: a seller sees only the contacts of their own customers (decision 6)', () => {
  it('non-managers are scoped by their employee id; none → nothing', () => {
    const ctl = readFileSync(join(__dirname, '..', '..', 'src', 'customer-lead', 'customer-lead.controller.ts'), 'utf8');
    expect(ctl).toMatch(/viewerEmployeeId: emp\?\.id \?\? '__none__'/);
    const svc = readFileSync(join(__dirname, '..', '..', 'src', 'customer-lead', 'customer-lead.service.ts'), 'utf8');
    expect(svc).toMatch(/ownerIds \?\? \[\]\)\.includes\(params\.viewerEmployeeId!\)/);
  });
});
